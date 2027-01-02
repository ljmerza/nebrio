package nebrio.phone

import android.security.keystore.KeyProperties
import kotlinx.coroutines.runBlocking
import nebrio.model.connection.KeychainTrouble
import nebrio.platform.KeychainException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.Signature

/** The installation key in Android's key store, and what happens when it misbehaves. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class KeystoreTest {
    private fun access(strongBox: Boolean = false) = KeystoreAccess(KeysInMemory.Name, strongBox, pauses = listOf(5, 5))

    @Before fun setUp() { KeysInMemory.fresh() }
    @After fun tearDown() = KeysInMemory.fresh()

    @Test fun `CS-6 the device key is EC P-256, for signing only, asks for no fingerprint, and is made once`() = runBlocking {
        val keys = KeystoreKeys(access())
        val k = keys.keyPair(Identity.KeyAlias)
        val spec = KeysInMemory.asked.single()
        assertEquals(Identity.KeyAlias, spec.keystoreAlias)
        assertEquals(KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY, spec.purposes)
        assertEquals("secp256r1", (spec.algorithmParameterSpec as java.security.spec.ECGenParameterSpec).name)
        assertFalse("no fingerprint or screen lock asked", spec.isUserAuthenticationRequired)
        assertEquals("signed whole with SHA-256, or what the handshake has made as it is; nothing else", setOf(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256), spec.digests.toSet())
        // It signs, and what it signs checks with its public key.
        val sig = Signature.getInstance("SHA256withECDSA").apply { initSign(k.privateKey); update("hello".toByteArray()) }.sign()
        assertTrue(Signature.getInstance("SHA256withECDSA").apply { initVerify(k.publicKey); update("hello".toByteArray()) }.verify(sig))
        // Asked again, the same key; nothing new made.
        assertEquals(k.publicKey, keys.keyPair(Identity.KeyAlias).publicKey)
        assertEquals(1, KeysInMemory.asked.size)
        // A fresh reader (the app started again) finds it in the store.
        assertEquals(k.publicKey, KeystoreKeys(access()).existing(Identity.KeyAlias)!!.publicKey)
    }

    @Test fun `made in the secure chip where there is one, in the ordinary hardware when the chip refuses`() = runBlocking {
        KeystoreKeys(access(strongBox = true)).keyPair("a")
        assertTrue(KeysInMemory.asked.single().isStrongBoxBacked)
        KeysInMemory.mood = KeysInMemory.Mood.NoChip
        val acc = access(strongBox = true)
        KeystoreKeys(acc).keyPair("b")
        assertFalse(KeysInMemory.asked.last().isStrongBoxBacked)
        assertFalse(acc.made.last().isStrongBoxBacked)
        KeystoreKeys(access(strongBox = false)).keyPair("c")
        assertFalse("no chip, not asked", KeysInMemory.asked.last().isStrongBoxBacked)
    }

    @Test fun `a key gone is no key, and pairing again is what the core says`() = runBlocking {
        KeystoreKeys(access()).keyPair(Identity.KeyAlias)
        KeysInMemory.lose(Identity.KeyAlias)
        assertNull(KeystoreKeys(access()).existing(Identity.KeyAlias))
    }

    @Test fun `deleting the key takes it from the store`() = runBlocking {
        val keys = KeystoreKeys(access())
        keys.keyPair(Identity.KeyAlias)
        keys.delete(Identity.KeyAlias)
        assertFalse(Identity.KeyAlias in KeysInMemory.aliases)
        assertNull(keys.existing(Identity.KeyAlias))
    }

    @Test fun `a store that doesn't answer is tried again, then the core is told it hung, and no key is made or taken away`() = runBlocking {
        val keys = KeystoreKeys(access())
        val k = keys.keyPair(Identity.KeyAlias)
        KeysInMemory.mood = KeysInMemory.Mood.Silent
        val before = KeysInMemory.opens
        try { keys.existing(Identity.KeyAlias); fail() } catch (e: KeychainException) { assertEquals(KeychainTrouble.Silent, e.trouble) }
        assertEquals("once, and again after each pause", 3, KeysInMemory.opens - before)
        try { keys.keyPair("new"); fail() } catch (e: KeychainException) { assertEquals(KeychainTrouble.Silent, e.trouble) }
        KeysInMemory.mood = KeysInMemory.Mood.Answers
        assertEquals("the key is still there, and no other", setOf(Identity.KeyAlias), KeysInMemory.aliases.toSet())
        assertEquals(k.publicKey, keys.existing(Identity.KeyAlias)!!.publicKey)
    }

    @Test fun `a busy store is said even for a key read before, and the same key is there when it answers again`() = runBlocking {
        val keys = KeystoreKeys(access())
        val k = keys.keyPair(Identity.KeyAlias)
        KeysInMemory.mood = KeysInMemory.Mood.Silent
        try { keys.existing(Identity.KeyAlias); fail() } catch (e: KeychainException) { assertEquals(KeychainTrouble.Silent, e.trouble) }
        try { keys.keyPair(Identity.KeyAlias); fail() } catch (e: KeychainException) { assertEquals(KeychainTrouble.Silent, e.trouble) }
        KeysInMemory.mood = KeysInMemory.Mood.Answers
        assertEquals(k.publicKey, keys.keyPair(Identity.KeyAlias).publicKey)
        assertEquals("nothing made again", 1, KeysInMemory.asked.size)
    }

    @Test fun `what counts as the store not answering, and as the chip refusing`() {
        assertTrue(KeystoreAccess.notAnswering(java.security.KeyStoreException()))
        assertTrue(KeystoreAccess.notAnswering(java.security.ProviderException()))
        assertTrue(KeystoreAccess.notAnswering(RuntimeException(java.security.KeyStoreException())))
        assertFalse(KeystoreAccess.notAnswering(android.security.keystore.StrongBoxUnavailableException()))
        assertFalse(KeystoreAccess.notAnswering(IllegalArgumentException()))
        assertTrue(KeystoreAccess.isStrongBoxRefusal(android.security.keystore.StrongBoxUnavailableException()))
    }
}
