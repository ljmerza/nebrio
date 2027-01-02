package nebrio.phone

import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The longest a test may take: one that waits for a server that never answers ends there, and says where it stood. It is
 * interrupted on its own thread (JUnit's own limit runs a test on another one, which Robolectric's main thread isn't).
 */
class Limit(private val seconds: Long = 90) : TestRule {
    override fun apply(base: Statement, description: Description) = object : Statement() {
        override fun evaluate() {
            val test = Thread.currentThread()
            val over = CountDownLatch(1)
            var stood: Array<StackTraceElement>? = null
            val guard = thread(isDaemon = true, name = "limit") { if (!over.await(seconds, TimeUnit.SECONDS)) { stood = test.stackTrace; test.interrupt() } }
            val failed = try { base.evaluate(); null } catch (t: Throwable) { t }
            over.countDown(); guard.join(); Thread.interrupted()
            stood?.let { at -> throw AssertionError("took longer than $seconds s", failed).also { it.stackTrace = at } }
            failed?.let { throw it }
        }
    }
}
