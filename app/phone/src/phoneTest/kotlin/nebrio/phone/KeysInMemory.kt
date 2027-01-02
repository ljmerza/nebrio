package nebrio.phone

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.StrongBoxUnavailableException
import okhttp3.tls.HeldCertificate
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.InvalidAlgorithmParameterException
import java.security.Key
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyPairGeneratorSpi
import java.security.KeyStoreException
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.security.spec.ECGenParameterSpec
import java.util.Collections
import java.util.Date
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

/**
 * A key store for tests, which Robolectric hasn't: reached through Java's own interfaces under [Name], as the app reaches
 * Android's. It keeps the keys in memory and what was asked of them ([asked]), and has the moods a real one can have.
 */
object KeysInMemory {
    const val Name = "KeysInMemory"
    enum class Mood { Answers, /** Its process is busy or gone. */ Silent, /** The separate secure chip takes no key; the rest answers. */ NoChip }

    private class Kept(val key: Key, val certificate: Certificate?)
    private val keys = ConcurrentHashMap<String, Kept>()
    private val opened = AtomicInteger()

    @Volatile var mood = Mood.Answers
    val asked = CopyOnWriteArrayList<KeyGenParameterSpec>()
    val aliases: Set<String> get() = keys.keys.toSet()
    /** How often the store was opened. */
    val opens: Int get() = opened.get()

    /** Empty and in a good mood, and known to Java. */
    fun fresh() { keys.clear(); asked.clear(); opened.set(0); mood = Mood.Answers; known() }
    fun known() { Security.removeProvider(Name); Security.addProvider(Shop()) }

    /** Android removed the key. */
    fun lose(alias: String) { keys.remove(alias) }
    /** Somebody else's key, made before the app came. */
    fun plant(alias: String) { keys[alias] = Kept(SecretKeySpec(ByteArray(16), "AES"), null) }

    private fun answer() { if (mood == Mood.Silent) throw KeyStoreException("no answer") }
    private fun take(spec: KeyGenParameterSpec?): KeyGenParameterSpec {
        if (mood == Mood.Silent) throw java.security.ProviderException("no answer")
        val s = spec ?: throw IllegalStateException("asked for a key without saying which")
        if (mood == Mood.NoChip && s.isStrongBoxBacked) throw StrongBoxUnavailableException()
        asked += s
        return s
    }
    private fun wanted(spec: AlgorithmParameterSpec?) = spec as? KeyGenParameterSpec ?: throw InvalidAlgorithmParameterException("Android's own kind of spec")

    /** Hands its parts out itself: by name Java would look for them with another loader than the test's. */
    private class Shop : Provider(Name, 1.0, "keys kept in memory") {
        init {
            offer("KeyStore", Name) { Shelf() }
            offer("KeyPairGenerator", "EC") { Pairs() }
            offer("KeyGenerator", "AES") { Sealing() }
        }
        private fun offer(kind: String, name: String, make: () -> Any) = putService(object : Service(this, kind, name, "$kind.$name", null, null) {
            override fun newInstance(constructorParameter: Any?): Any = make()
        })
    }

    private class Shelf : KeyStoreSpi() {
        override fun engineLoad(stream: InputStream?, password: CharArray?) { opened.incrementAndGet(); if (mood == Mood.Silent) throw IOException("no answer") }
        override fun engineGetKey(alias: String, password: CharArray?): Key? { answer(); return keys[alias]?.key }
        override fun engineGetCertificate(alias: String): Certificate? = keys[alias]?.certificate
        override fun engineGetCertificateChain(alias: String): Array<Certificate>? = engineGetCertificate(alias)?.let { arrayOf(it) }
        override fun engineDeleteEntry(alias: String) { answer(); keys.remove(alias) }
        override fun engineAliases() = Collections.enumeration(keys.keys.toList())
        override fun engineContainsAlias(alias: String) = keys.containsKey(alias)
        override fun engineIsKeyEntry(alias: String) = keys.containsKey(alias)
        override fun engineIsCertificateEntry(alias: String) = false
        override fun engineSize() = keys.size
        override fun engineGetCreationDate(alias: String): Date? = null
        override fun engineGetCertificateAlias(cert: Certificate): String? = null
        // The app never puts a key in from outside: every key is made in the store.
        override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<out Certificate>?) = throw UnsupportedOperationException()
        override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<out Certificate>?) = throw UnsupportedOperationException()
        override fun engineSetCertificateEntry(alias: String, cert: Certificate) = throw UnsupportedOperationException()
        override fun engineStore(stream: OutputStream?, password: CharArray?) = throw UnsupportedOperationException()
    }

    private class Pairs : KeyPairGeneratorSpi() {
        private var spec: KeyGenParameterSpec? = null
        override fun initialize(keysize: Int, random: SecureRandom?) = throw UnsupportedOperationException()
        override fun initialize(params: AlgorithmParameterSpec?, random: SecureRandom?) { spec = wanted(params) }
        override fun generateKeyPair(): KeyPair {
            val s = take(spec)
            val pair = KeyPairGenerator.getInstance("EC").run { initialize(s.algorithmParameterSpec ?: ECGenParameterSpec("secp256r1")); generateKeyPair() }
            keys[s.keystoreAlias] = Kept(pair.private, HeldCertificate.Builder().keyPair(pair).commonName("a test's key").build().certificate)
            return pair
        }
    }

    private class Sealing : KeyGeneratorSpi() {
        private var spec: KeyGenParameterSpec? = null
        override fun engineInit(random: SecureRandom?) = throw UnsupportedOperationException()
        override fun engineInit(keysize: Int, random: SecureRandom?) = throw UnsupportedOperationException()
        override fun engineInit(params: AlgorithmParameterSpec?, random: SecureRandom?) { spec = wanted(params) }
        override fun engineGenerateKey(): SecretKey {
            val s = take(spec)
            return SecretKeySpec(ByteArray(s.keySize / 8).also(SecureRandom()::nextBytes), "AES").also { keys[s.keystoreAlias] = Kept(it, null) }
        }
    }
}
