package nebrio.phone

import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import nebrio.model.device.OwnerAskedBy
import nebrio.platform.OwnerHand
import nebrio.platform.OwnerHand.Answer
import kotlin.coroutines.resume

/**
 * The owner made sure of by the phone (TS-19, TS-31): Android's own question for a finger, a face, or the screen lock's
 * code. A phone with neither has nobody to make sure of: [can] is false, the screens offer nothing that needs it, and a
 * question asked all the same is a no. So the phone never falls back to words, which anyone holding it could press.
 */
class PhoneOwner(private val context: Context, private val bridge: ActivityBridge) : OwnerHand {
    private val flow = MutableStateFlow(read())
    val can: StateFlow<Boolean> get() = flow
    override val how: OwnerAskedBy get() = OwnerAskedBy.Fingerprint

    /** With the app out of view a screen lock can have come or gone, so this is asked anew each time. */
    fun recheck() { flow.value = read() }

    private fun read(): Boolean = try {
        context.getSystemService(KeyguardManager::class.java).isDeviceSecure ||
            Build.VERSION.SDK_INT >= 30 && context.getSystemService(BiometricManager::class.java).canAuthenticate(Allowed) == BiometricManager.BIOMETRIC_SUCCESS
    } catch (_: Exception) { false }

    override suspend fun sure(title: String): Answer {
        recheck()
        if (!flow.value) return Answer.No
        return withContext(Dispatchers.Main.immediate) {
            val a = bridge.activity ?: return@withContext Answer.No
            suspendCancellableCoroutine { k ->
                fun end(x: Answer) { if (k.isActive) k.resume(x) }
                val stop = CancellationSignal()
                k.invokeOnCancellation { stop.cancel() }
                try {
                    val b = BiometricPrompt.Builder(a).setTitle(title).setConfirmationRequired(true)
                    // Android 11 (API 30)+ names what is allowed; Android 10 has the one switch for the screen lock.
                    if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(Allowed) else @Suppress("DEPRECATION") b.setDeviceCredentialAllowed(true)
                    b.build().authenticate(stop, a.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) = end(Answer.Yes)
                        // Too many wrong fingers, or given up: over. A single wrong one comes to onAuthenticationFailed and may be followed by another.
                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) = end(Answer.No)
                    })
                } catch (_: Exception) { end(Answer.No) }
            }
        }
    }

    private companion object {
        const val Allowed = BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    }
}
