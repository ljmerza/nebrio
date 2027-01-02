package nebrio.desktop

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.platform.DeviceKey
import nebrio.platform.DeviceKeys
import nebrio.platform.DirectoryFileStore
import nebrio.platform.KeychainException
import nebrio.platform.KeychainLockedException
import nebrio.screens.apps.Kept
import java.io.IOException
import java.nio.file.Path
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/** What a keychain answered. */
sealed interface Answer {
    data class Found(val value: String) : Answer
    /** The keychain answered and has no such entry. */
    data object NotThere : Answer
    /** Done (stored, removed). */
    data object Done : Answer
    /** The keychain didn't answer: locked, its prompt dismissed, its program hung or refused. Nothing is lost. */
    data class Locked(val why: Trouble) : Answer
    /** There is no keychain here (its program or service is missing). */
    data class Unusable(val why: Trouble) : Answer
}

/** Why the keychain couldn't be used: the core's own five, which it words (never the program's own words). */
typealias Trouble = nebrio.model.connection.KeychainTrouble

/**
 * The system's keychain, reached by its own program: Secret Service through `secret-tool` (Linux), the login keychain
 * through `security` (macOS), Credential Manager through PowerShell and `advapi32` (Windows). A secret goes to the
 * program on its stdin, never in its arguments. Each value is text (the callers keep base64 in it).
 */
interface Keychain {
    /** Which keychain it is, for the debug log and the notes. */
    val name: String
    fun read(account: String): Answer
    fun write(account: String, label: String, value: String): Answer
    fun remove(account: String): Answer

    companion object {
        /** The name all this app keeps stands under (DESIGN.md §11.1). */
        const val Service = DesktopName

        fun forSystem(programs: Programs, timeoutMillis: Long = 60_000): Keychain = when (programs.system) {
            SystemKind.Linux -> SecretToolKeychain(programs, timeoutMillis)
            SystemKind.Mac -> MacKeychain(programs, timeoutMillis)
            SystemKind.Windows -> WindowsCredentials(programs, timeoutMillis)
        }
    }
}

/** What follows when the keychain's program gave no answer at all; null when it did. */
private fun noAnswer(r: Ran): Answer? = when (r) {
    is Ran.CouldNotStart -> Answer.Unusable(Trouble.Missing)
    is Ran.WasStopped -> Answer.Locked(Trouble.Silent)
    is Ran.Did, is Ran.SaysNo -> null
}

/**
 * Linux: the Secret Service (GNOME Keyring, KWallet's bridge, KeePassXC…) through `secret-tool`. `lookup` exits 1 with
 * nothing said both for "no such entry" and for a prompt that was dismissed, so an empty answer is checked with `search`:
 * an entry that is listed but can't be read is locked, not gone.
 */
class SecretToolKeychain(private val programs: Programs, private val timeoutMillis: Long) : Keychain {
    override val name = "Secret Service (secret-tool)"
    private fun attrs(account: String) = listOf("service", Keychain.Service, "account", account)

    override fun read(account: String): Answer {
        val r = programs.run("secret-tool", listOf("lookup") + attrs(account), timeoutMillis = timeoutMillis)
        noAnswer(r)?.let { return it }
        if (r.ok && r.text.isNotEmpty()) return Answer.Found(r.text.trim())
        if (r.err.isNotBlank()) return unanswered(r)
        // Nothing said: gone, or a prompt dismissed. Listed entries are there but locked.
        val s = programs.run("secret-tool", listOf("search") + attrs(account), timeoutMillis = timeoutMillis)
        noAnswer(s)?.let { return it }
        if (!s.ok && s.err.isNotBlank()) return unanswered(s)
        return if (s.text.lineSequence().any { it.trim() == "attribute.account = $account" }) Answer.Locked(Trouble.Locked) else Answer.NotThere
    }

    override fun write(account: String, label: String, value: String): Answer {
        val r = programs.run("secret-tool", listOf("store", "--label=$label") + attrs(account), value.toByteArray(Charsets.UTF_8), timeoutMillis)
        return noAnswer(r) ?: when {
            r.ok -> Answer.Done
            else -> unanswered(r)
        }
    }

    override fun remove(account: String): Answer {
        val r = programs.run("secret-tool", listOf("clear") + attrs(account), timeoutMillis = timeoutMillis)
        return noAnswer(r) ?: when {
            r.ok || r.err.isBlank() -> Answer.Done   // clearing what isn't there is done
            else -> unanswered(r)
        }
    }

    /** The program said why: no Secret Service at all is unusable; anything else is a keychain that didn't answer. */
    private fun unanswered(r: Ran): Answer {
        val e = r.err.lowercase()
        return when {
            "org.freedesktop.secrets" in e || "was not provided by any" in e || "autolaunch" in e || "no such interface" in e -> Answer.Unusable(Trouble.Missing)
            "locked" in e || "dismissed" in e || "prompt" in e -> Answer.Locked(Trouble.Locked)
            else -> Answer.Locked(Trouble.Refused)
        }
    }
}

/**
 * On a Mac the login keychain, by way of `security`. A list of processes shows everybody a program's arguments, so what
 * is written goes in by stdin (`security -i`); `-w` makes reading give the value and nothing else. What the exit code
 * means is the last byte of the Security framework's status ([Status], out of `SecBase.h`).
 */
class MacKeychain(private val programs: Programs, private val timeoutMillis: Long) : Keychain {
    override val name = "macOS keychain (security)"

    private enum class Status(value: Int) {
        ItemNotFound(-25300),
        /** Locked, and it may not ask the person now. */
        InteractionNotAllowed(-25308),
        /** The password asked for wasn't the right one. */
        AuthFailed(-25293),
        /** The person put the question for it away. */
        UserCanceled(-128);

        val exit = value and 0xff
    }
    private fun ended(r: Ran, vararg with: Status) = r is Ran.SaysNo && with.any { it.exit == r.exit }
    /** Why it didn't do it; [r]'s own words count too, since `security -i` ends well after a command that failed. */
    private fun unanswered(r: Ran): Answer {
        val shut = ended(r, Status.InteractionNotAllowed, Status.AuthFailed, Status.UserCanceled) || listOf("locked", "interaction", "canceled").any { r.err.contains(it, ignoreCase = true) }
        return Answer.Locked(if (shut) Trouble.Locked else Trouble.Refused)
    }

    override fun read(account: String): Answer {
        val r = programs.run("security", listOf("find-generic-password", "-s", Keychain.Service, "-a", account, "-w"), timeoutMillis = timeoutMillis)
        return noAnswer(r) ?: when {
            r.ok -> Answer.Found(r.text.trim())
            ended(r, Status.ItemNotFound) -> Answer.NotThere
            else -> unanswered(r)
        }
    }

    override fun write(account: String, label: String, value: String): Answer {
        require(value.none { it.isWhitespace() || it == '"' || it == '\\' }) { "keychain values are kept as plain base64" }
        val command = "add-generic-password -U -s ${Keychain.Service} -a ${quote(account)} -l ${quote(label)} -w $value\n"
        val r = programs.run("security", listOf("-i"), command.toByteArray(Charsets.UTF_8), timeoutMillis)
        return noAnswer(r) ?: if (r.ok && r.err.isBlank()) Answer.Done else unanswered(r)
    }

    override fun remove(account: String): Answer {
        val r = programs.run("security", listOf("delete-generic-password", "-s", Keychain.Service, "-a", account), timeoutMillis = timeoutMillis)
        return noAnswer(r) ?: if (r.ok || ended(r, Status.ItemNotFound)) Answer.Done else unanswered(r)
    }

    private fun quote(s: String): String = "\"" + s.replace("\\", "").replace("\"", "") + "\""
}

/**
 * Windows: Credential Manager through PowerShell and `advapi32`'s CredRead/CredWrite/CredDelete. The whole script goes on
 * stdin as one line (base64 inside, so no line of it is parsed apart), with the value inside it: nothing of it is on a
 * command line. Entries are kept on this computer only (`CRED_PERSIST_LOCAL_MACHINE`), never roaming with a profile.
 * The script answers `NB-OK <base64>`, `NB-NOTFOUND` or `NB-ERR <code>`.
 */
class WindowsCredentials(private val programs: Programs, private val timeoutMillis: Long) : Keychain {
    override val name = "Windows Credential Manager (PowerShell)"
    private fun target(account: String) = "${Keychain.Service}:$account"

    override fun read(account: String): Answer = answer(call("read", target(account), ""))
    override fun write(account: String, label: String, value: String): Answer = answer(call("write", target(account), value)).let { if (it is Answer.Found) Answer.Done else it }
    override fun remove(account: String): Answer = answer(call("remove", target(account), "")).let { if (it is Answer.Found || it is Answer.NotThere) Answer.Done else it }

    private fun call(op: String, target: String, value: String): Ran {
        val script = Script.replace("@OP@", op).replace("@TARGET@", b64(target)).replace("@VALUE@", b64(value))
        val line = "\$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(script)}')); Invoke-Expression \$s\n"
        return programs.run("powershell", listOf("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "-"), line.toByteArray(Charsets.UTF_8), timeoutMillis)
    }

    private fun answer(r: Ran): Answer {
        noAnswer(r)?.let { return it }
        val l = r.text.lineSequence().map { it.trim() }.firstOrNull { it.startsWith("NB-") } ?: return Answer.Locked(Trouble.Refused)
        return when {
            l.startsWith("NB-OK") -> {
                val v = l.removePrefix("NB-OK").trim()
                try { Answer.Found(String(Base64.getDecoder().decode(v), Charsets.UTF_8)) } catch (_: IllegalArgumentException) { Answer.Locked(Trouble.Lying) }
            }
            l == "NB-NOTFOUND" -> Answer.NotThere
            else -> Answer.Locked(Trouble.Refused)
        }
    }

    private fun b64(s: String) = Base64.getEncoder().encodeToString(s.toByteArray(Charsets.UTF_8))

    companion object {
        /** The PowerShell run for each call; @OP@, @TARGET@ and @VALUE@ are put in (the last two as base64). */
        val Script = """
${'$'}ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NebrioCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredReadW(string target, int type, int flags, out IntPtr cred);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredWriteW(ref CREDENTIAL cred, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr p);
  public static string Read(string t) {
    IntPtr p;
    if (!CredReadW(t, 1, 0, out p)) { int e = Marshal.GetLastWin32Error(); return e == 1168 ? "NB-NOTFOUND" : "NB-ERR " + e; }
    try {
      CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      byte[] b = new byte[c.CredentialBlobSize];
      Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
      return "NB-OK " + Convert.ToBase64String(b);
    } finally { CredFree(p); }
  }
  public static string Write(string t, string v) {
    byte[] b = System.Text.Encoding.UTF8.GetBytes(v);
    IntPtr blob = Marshal.AllocHGlobal(b.Length);
    try {
      Marshal.Copy(b, 0, blob, b.Length);
      CREDENTIAL c = new CREDENTIAL();
      c.Type = 1; c.TargetName = t; c.CredentialBlobSize = b.Length; c.CredentialBlob = blob; c.Persist = 2; c.UserName = "${Keychain.Service}";
      if (!CredWriteW(ref c, 0)) return "NB-ERR " + Marshal.GetLastWin32Error();
      return "NB-OK ";
    } finally { Marshal.FreeHGlobal(blob); }
  }
  public static string Remove(string t) {
    if (!CredDeleteW(t, 1, 0)) { int e = Marshal.GetLastWin32Error(); return e == 1168 ? "NB-NOTFOUND" : "NB-ERR " + e; }
    return "NB-OK ";
  }
}
"@
${'$'}t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('@TARGET@'))
${'$'}v = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('@VALUE@'))
switch ('@OP@') {
  'read'   { [Console]::Out.WriteLine([NebrioCred]::Read(${'$'}t)) }
  'write'  { [Console]::Out.WriteLine([NebrioCred]::Write(${'$'}t, ${'$'}v)) }
  'remove' { [Console]::Out.WriteLine([NebrioCred]::Remove(${'$'}t)) }
}
""".trimStart()
    }
}

/** Something the keychain did: kept for the tests and the debug log. The person is told by the core. */
data class KeychainEvent(val trouble: Trouble, val doing: Doing) {
    enum class Doing { Reading, Keeping, Removing }
}

/**
 * Where there is no keychain at all: one file only the person can read (0600, in a folder of theirs alone), holding the same
 * sealed values. It also remembers which entries went to a keychain ([gaveAway]), without their values: a keychain that is
 * away for a while is then told apart from one that never was, and nothing is made anew beside what lies in it.
 */
class KeyFile(private val folder: Path) {
    private val store by lazy { DirectoryFileStore(folder) }
    val path: String get() = folder.resolve(Name).toString()

    /** What the file holds; a file that can't be read is said, never taken for an empty one and written over. */
    private fun all(): Map<String, String> {
        val bytes = try { store.read(Name) } catch (_: IOException) { throw KeychainException(Trouble.Refused) } ?: return emptyMap()
        val o = try { Json.parse(bytes.decodeToString()) as? JsonObject } catch (_: Exception) { null } ?: throw KeychainException(Trouble.Lying)
        return o.members.mapValues { (_, v) -> (v as? JsonString)?.value ?: throw KeychainException(Trouble.Lying) }
    }
    private fun write(all: Map<String, String>) = try { Kept.write(store, Name, all) } catch (_: IOException) { throw KeychainException(Trouble.Refused) }

    @Synchronized fun read(account: String): String? = all()[account]?.takeIf { it != InKeychain }
    @Synchronized fun keep(account: String, sealed: String) = write(all() + (account to sealed))
    @Synchronized fun remove(account: String) { val a = all(); if (account in a) write(a - account) }
    @Synchronized fun gaveAway(account: String) { val a = all(); if (a[account] != InKeychain) write(a + (account to InKeychain)) }
    @Synchronized fun isInKeychain(account: String): Boolean = all()[account] == InKeychain
    /** Whether anything secret lies in the file now. */
    @Synchronized fun holdsAny(): Boolean = try { all().values.any { it != InKeychain } } catch (_: KeychainException) { true }

    companion object {
        private const val Name = "keys.json"
        private const val InKeychain = "in the keychain"
    }
}

/**
 * The one door to the keychain for this computer's key: one call at a time (so a locked keychain asks to be unlocked
 * once, not once per connection), off the main thread, each value sealed with a check so a keychain that gives back something
 * other than what it was given is caught rather than used. A no is thrown as the core's [KeychainException] with its
 * trouble, and the core says it (Home's keychain card, the pairing's failure) and goes on by itself when [state] becomes
 * null again. What happened is also on [events].
 *
 * Only where there is no keychain at all ([Trouble.Missing]) does a new value go to [file] instead, and [inFile] says so to
 * the person (DESIGN.md §11.1). A keychain that is locked, refuses, hangs or lies is waited for, never worked round.
 */
class KeychainDoor(val keychain: Keychain, private val file: KeyFile) {
    private val mutex = Mutex()
    /** One or two for each computer that is paired: far more than anybody has. */
    private val eventsFlow = MutableSharedFlow<KeychainEvent>(extraBufferCapacity = 64)
    private val stateFlow = MutableStateFlow<Trouble?>(null)
    val events: SharedFlow<KeychainEvent> get() = eventsFlow
    /** What was wrong when it was last asked; null: it gives what it holds. */
    val state: StateFlow<Trouble?> get() = stateFlow
    private val inFileFlow = MutableStateFlow(false)
    /** The key lies in a file and not in a keychain: said to the person. */
    val inFile: StateFlow<Boolean> get() = inFileFlow
    val filePath: String get() = file.path

    /** Looks once, at the start, whether a file holds them already. */
    suspend fun look() = call { inFileFlow.value = file.holdsAny() }

    sealed interface Got {
        data class Bytes(val bytes: ByteArray) : Got
        data object NotThere : Got
        data class No(val why: Trouble) : Got
    }

    suspend fun read(account: String): Got = call {
        val filed = try { file.read(account) } catch (e: KeychainException) { return@call no(e.trouble) }
        if (filed != null) return@call unseal(account, filed)?.let { Got.Bytes(it) } ?: no(Trouble.Lying)
        when (val a = keychain.read(account)) {
            is Answer.Found -> unseal(account, a.value)?.let { ok(); Got.Bytes(it) } ?: no(Trouble.Lying)
            Answer.NotThere -> { ok(); Got.NotThere }
            is Answer.Locked -> no(a.why)
            // No keychain, and none ever took this entry: it was never kept.
            is Answer.Unusable -> if (a.why == Trouble.Missing && !file.isInKeychain(account)) Got.NotThere else no(a.why)
            Answer.Done -> no(Trouble.Lying)
        }
    }

    /**
     * Keeps [bytes] under [account] and reads them back: only what comes back whole counts as kept. True: in the keychain;
     * false: in the file, since there is no keychain.
     */
    suspend fun keep(account: String, label: String, bytes: ByteArray): Boolean = call {
        val sealed = seal(account, bytes)
        when (val w = keychain.write(account, label, sealed)) {
            is Answer.Locked -> fail(w.why)
            is Answer.Unusable -> {
                try { file.keep(account, sealed); if (file.read(account) != sealed) fail(Trouble.Lying) } catch (e: KeychainException) { fail(e.trouble) }
                ok(); inFileFlow.value = true
                return@call false
            }
            else -> Unit
        }
        when (val back = keychain.read(account)) {
            is Answer.Found -> if (back.value != sealed) fail(Trouble.Lying)
            Answer.NotThere -> fail(Trouble.Lying)
            is Answer.Locked -> fail(back.why)
            is Answer.Unusable -> fail(back.why)
            Answer.Done -> fail(Trouble.Lying)
        }
        try { file.gaveAway(account) } catch (e: KeychainException) { fail(e.trouble) }
        ok()
        true
    }

    /** Removes [account]; a keychain that can't is told of, and nothing else happens (the core goes on). */
    suspend fun remove(account: String): Boolean = call {
        val filed = try { (file.read(account) != null).also { file.remove(account) } } catch (_: KeychainException) { return@call false }
        if (filed) { inFileFlow.value = file.holdsAny(); return@call true }
        when (val a = keychain.remove(account)) {
            is Answer.Locked -> { told(a.why, KeychainEvent.Doing.Removing); false }
            is Answer.Unusable -> { told(a.why, KeychainEvent.Doing.Removing); false }
            else -> true
        }
    }

    private suspend fun <T> call(f: () -> T): T = withContext(Dispatchers.IO) { mutex.withLock { f() } }

    private fun ok() { stateFlow.value = null }
    private fun told(t: Trouble, doing: KeychainEvent.Doing) {
        stateFlow.value = t
        eventsFlow.tryEmit(KeychainEvent(t, doing))
    }
    private fun no(t: Trouble): Got { told(t, KeychainEvent.Doing.Reading); return Got.No(t) }
    private fun fail(t: Trouble): Nothing { told(t, KeychainEvent.Doing.Keeping); throw troubleOf(t) }

    companion object {
        private const val Mark = "nb1"

        /** The core's exception for [t] (its own subclass for a locked keychain). */
        fun troubleOf(t: Trouble): KeychainException = if (t == Trouble.Locked) KeychainLockedException() else KeychainException(t)

        /** `nb1.<base64>.<check>`: only letters, digits, `+/=.`, so no keychain tool and no quoting can bend it. */
        fun seal(account: String, bytes: ByteArray): String {
            val b = Base64.getEncoder().encodeToString(bytes)
            return "$Mark.$b.${check(account, b)}"
        }

        fun unseal(account: String, value: String): ByteArray? {
            val parts = value.trim().split('.')
            if (parts.size != 3 || parts[0] != Mark || parts[2] != check(account, parts[1])) return null
            return try { Base64.getDecoder().decode(parts[1]) } catch (_: IllegalArgumentException) { null }
        }

        private fun check(account: String, b64: String): String =
            MessageDigest.getInstance("SHA-256").digest("$Mark|$account|$b64".toByteArray()).take(8).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}

/**
 * The installation's one key (CS-6), EC P-256, kept behind the same door: made in software (Java reaches no protected
 * hardware here), its PKCS#8 and public key sealed together, and held in memory once read, since each read of the keychain
 * runs a program and may ask the person. A key that can't be read is the core's [KeychainException], never "gone"; one that
 * comes back as something that isn't a key is [Trouble.Lying].
 */
class DesktopKeys(private val door: KeychainDoor) : DeviceKeys {
    /** The keychain as last found, so what waits for it goes on once it opens. */
    override val keychain: StateFlow<Trouble?> get() = door.state
    override val inFile: Boolean get() = door.inFile.value
    private val held = ConcurrentHashMap<String, DeviceKey>()
    private val making = Mutex()

    override suspend fun keyPair(alias: String): DeviceKey = making.withLock {
        existingOrNull(alias) ?: run {
            val gen = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
            val kp = gen.generateKeyPair()
            door.keep(account(alias), "Nebrio device key", pack(kp.private.encoded, kp.public.encoded))
            DeviceKey(alias, kp.public, kp.private).also { held[alias] = it }
        }
    }

    override suspend fun existing(alias: String): DeviceKey? = existingOrNull(alias)

    private suspend fun existingOrNull(alias: String): DeviceKey? {
        held[alias]?.let { return it }
        return when (val g = door.read(account(alias))) {
            is KeychainDoor.Got.Bytes -> unpack(alias, g.bytes)?.also { held[alias] = it } ?: throw KeychainException(Trouble.Lying)
            KeychainDoor.Got.NotThere -> null
            is KeychainDoor.Got.No -> throw KeychainDoor.troubleOf(g.why)
        }
    }

    override suspend fun delete(alias: String) {
        held.remove(alias)
        door.remove(account(alias))
    }

    private fun account(alias: String) = "key:$alias"

    private fun pack(priv: ByteArray, pub: ByteArray): ByteArray =
        byteArrayOf((priv.size shr 8).toByte(), priv.size.toByte()) + priv + pub

    private fun unpack(alias: String, b: ByteArray): DeviceKey? = try {
        val n = ((b[0].toInt() and 0xff) shl 8) or (b[1].toInt() and 0xff)
        val kf = KeyFactory.getInstance("EC")
        val priv = kf.generatePrivate(PKCS8EncodedKeySpec(b.copyOfRange(2, 2 + n)))
        val pub = kf.generatePublic(X509EncodedKeySpec(b.copyOfRange(2 + n, b.size)))
        DeviceKey(alias, pub, priv)
    } catch (_: Exception) { null }
}
