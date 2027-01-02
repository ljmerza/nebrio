package nebrio.connection

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.model.connection.KeychainTrouble
import nebrio.platform.Clock
import nebrio.platform.KeychainException

/** The keychain said no ([trouble]); thrown by [Keychain.ask] only. */
internal class KeychainProblem(val trouble: KeychainTrouble) : Exception("keychain " + trouble.name.lowercase())

/**
 * Every question to the keychain (a desktop's) or the protected store (a phone's) goes
 * through [ask], which is ready for every no: a [KeychainException] keeps its kind, any other exception is a refusal, and
 * no answer within [Timings.keychainMillis] on the app's clock is [KeychainTrouble.Silent].
 *
 * The call runs apart from the caller, on a thread of its own, so a keychain that blocks its thread holds nobody else's;
 * its late answer is dropped. Most answers come at once: only one that takes longer than [quickMillis] of real time puts
 * its wait on the app's clock (so a test's clock moved by hours meanwhile can't time out a keychain that answers), and
 * once that wait has passed, a last [graceMillis] of real time is given before it counts as hung.
 */
internal object Keychain {
    private val apart = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** A keychain that is open answers within some hundredths of a second: so much is waited for without a word on the screen. */
    internal const val quickMillis = 250L
    /** Any answer that was only held up by a busy computer comes in this time. */
    internal const val graceMillis = 1_000L

    suspend fun <T> ask(clock: Clock, timings: Timings, block: suspend () -> T): T {
        val began = clock.now()
        val work = apart.async { block() }
        try {
            if (withTimeoutOrNull(quickMillis) { work.join() } == null) {
                try { clock.deadline(began + timings.keychainMillis) { work.join() } }
                catch (_: ClockTimeoutException) {
                    if (withTimeoutOrNull(graceMillis) { work.join() } == null) throw KeychainProblem(KeychainTrouble.Silent)
                }
            }
            return work.await()
        } catch (e: KeychainProblem) { work.cancel(); throw e }
        catch (e: CancellationException) { work.cancel(); throw e }
        catch (e: KeychainException) { throw KeychainProblem(e.trouble) }
        catch (e: Exception) { throw KeychainProblem(KeychainTrouble.Refused) }
    }

    /** [ask], for a question whose no changes nothing (deleting): false when the keychain said no. */
    suspend fun tryTo(clock: Clock, timings: Timings, block: suspend () -> Unit): Boolean =
        try { ask(clock, timings, block); true } catch (e: CancellationException) { throw e } catch (_: Exception) { false }
}
