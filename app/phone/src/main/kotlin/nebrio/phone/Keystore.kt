package nebrio.phone

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import nebrio.platform.DeviceKey
import nebrio.platform.DeviceKeys
import nebrio.model.connection.KeychainTrouble
import nebrio.platform.KeychainException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.KeyStoreException
import java.security.PrivateKey
import java.security.ProviderException
import java.security.UnrecoverableKeyException
import java.security.spec.ECGenParameterSpec

/**
 * Android's key store as the app uses it (CS-6): the place keys are made and kept, never leaving it.
 *
 * - [strongBox]: the phone has a separate secure chip (`FEATURE_STRONGBOX_KEYSTORE`, Android 9+): keys are made there
 *   first, and in the ordinary secure hardware when the chip says it can't ([StrongBoxUnavailableException]).
 * - No key asks for a fingerprint or the screen lock (AS-18, CS-38): the phone's own lock is the protection.
 * - The store not answering (its daemon busy or restarting: [KeyStoreException], [ProviderException]) is tried again
 *   three times over a second ([Pauses]), then thrown as the core's [KeychainException] (`Silent`); a phone with no key store at all is
 *   `Missing`. The core says it (its keychain card, worded for a phone), waits, goes on when the app is opened or the
 *   phone unlocked, and never discards anything.
 */
class KeystoreAccess(
    val provider: String = "AndroidKeyStore",
    val strongBox: Boolean,
    private val pauses: List<Long> = Pauses,
) {
    /** The specs keys were made with, newest last (for tests and the debug log: which chip was used). */
    val made = java.util.Collections.synchronizedList(mutableListOf<KeyGenParameterSpec>())

    fun store(): KeyStore = KeyStore.getInstance(provider).also { it.load(null) }

    /** Runs [work] against the store, tried again while the store doesn't answer; then the core's [KeychainException]. */
    suspend fun <T> answering(work: (KeyStore) -> T): T = withContext(Dispatchers.IO) {
        var last: Exception? = null
        for (i in 0..pauses.size) {
            val ks = try { store() } catch (e: KeyStoreException) {
                // No such provider: this phone has no key store the app can use.
                if (e.cause is java.security.NoSuchAlgorithmException || e.message?.contains("not found") == true) throw KeychainException(KeychainTrouble.Missing).also { it.initCause(e) }
                last = e; null
            } catch (e: Exception) { if (!notAnswering(e)) throw e; last = e; null }
            if (ks != null) try { return@withContext work(ks) } catch (e: Exception) {
                if (!notAnswering(e)) throw e
                last = e
            }
            if (i < pauses.size) delay(pauses[i])
        }
        throw (last as? KeychainException ?: KeychainException(KeychainTrouble.Silent)).also { if (it !== last) it.initCause(last) }
    }

    /**
     * Makes a key by [build] (with StrongBox when there is one, without when the chip refuses it). StrongBox is set only
     * where Android has it (API 28+, always so here: the app's oldest is 29).
     */
    fun <T> make(build: (strongBox: Boolean) -> KeyGenParameterSpec, generate: (KeyGenParameterSpec) -> T): T {
        if (strongBox) {
            try {
                val spec = build(true)
                return generate(spec).also { made += spec }
            } catch (e: Exception) {
                if (!isStrongBoxRefusal(e)) throw e
            }
        }
        val spec = build(false)
        return generate(spec).also { made += spec }
    }

    companion object {
        /** Each twice the one before: a daemon that restarts is back within a second, and a person waiting on a screen notices no more. */
        val Pauses = listOf(150L, 300L, 600L)

        /** Every key of the app's begins so. */
        const val AliasPrefix = "nebrio-phone-"

        fun notAnswering(e: Throwable): Boolean = when (e) {
            is KeychainException -> true
            is KeyStoreException -> true
            is ProviderException -> e !is StrongBoxUnavailableException
            is java.io.IOException -> true
            else -> e.cause?.let { it !== e && notAnswering(it) } ?: false
        }

        /** The secure chip can't make this key (StrongBoxUnavailableException, API 28+; or a provider saying so). */
        fun isStrongBoxRefusal(e: Throwable): Boolean =
            e is StrongBoxUnavailableException || e.cause is StrongBoxUnavailableException ||
                (e is ProviderException && e.message?.contains("StrongBox", ignoreCase = true) == true)
    }
}

/**
 * The installation's one device key (CS-6): EC P-256 in Android's key store, signing only, never exportable, no user
 * check, and the one thing this phone is known by. Read from the store each time it is asked for: a store that stops answering is the core's to wait for.
 */
class KeystoreKeys(private val access: KeystoreAccess) : DeviceKeys {
    private val making = Mutex()

    override suspend fun keyPair(alias: String): DeviceKey = making.withLock {
        existing(alias) ?: access.answering { _ ->
            access.make({ sb -> spec(alias, sb) }) { spec ->
                val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, access.provider)
                gen.initialize(spec)
                val kp = gen.generateKeyPair()
                DeviceKey(alias, kp.public, kp.private)
            }
        }
    }

    override suspend fun existing(alias: String): DeviceKey? {
        return access.answering { ks ->
            val key = try { ks.getKey(alias, null) } catch (_: UnrecoverableKeyException) { null } as? PrivateKey
            val cert = ks.getCertificate(alias)
            if (key == null || cert == null) null else DeviceKey(alias, cert.publicKey, key)
        }
    }

    override suspend fun delete(alias: String) {
        access.answering { ks -> if (ks.containsAlias(alias)) ks.deleteEntry(alias) }
    }

    private fun spec(alias: String, strongBox: Boolean): KeyGenParameterSpec =
        KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            // Two uses, two digests. In a handshake Android's TLS has already made the digest and wants it signed as it is, which the key store calls
            // NONE (its documentation of setDigests says so of keys for TLS). The certificate the key makes for itself, to pair with, is signed whole, and a P-256 key goes with
            // SHA-256: the only pair TLS 1.3 has for this curve (RFC 8446 §4.2.3), and one a security chip signs with. Any other digest is refused.
            .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false)
            .apply { if (strongBox) setIsStrongBoxBacked(true) }   // API 28+ (always here: minSdk 29)
            .build()
}

/** Whether this phone has the separate secure chip (Android 9+, always so where the app runs). */
fun hasStrongBox(context: android.content.Context): Boolean =
    context.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_STRONGBOX_KEYSTORE)

