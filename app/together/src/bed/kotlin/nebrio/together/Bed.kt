package nebrio.together

import org.junit.After
import org.junit.Rule
import org.junit.rules.Timeout

/** What a test starts, it ends: each app first, then each computer, also when the test failed. */
abstract class Bed {
    @get:Rule val limit: Timeout = Timeout.seconds(240)
    private val open = ArrayList<AutoCloseable>()

    fun host(has: Computer = Computer(), before: (Host) -> Unit = {}): Host = Host(has).also { open += it; before(it) }.start()
    fun phone(name: String = "Test phone", desktop: Boolean = false): Phone = Phone(name, desktop).also { open += it }

    /** Each server's contract readers took every message that passed. */
    @After fun end() {
        val faults = open.filterIsInstance<Host>().filter { it.running }.flatMap { h -> runCatching { h.faults() }.getOrDefault(emptyList()) }
        val failed = open.sortedBy { if (it is Phone) 0 else 1 }.mapNotNull { runCatching { it.close() }.exceptionOrNull() }
        failed.firstOrNull()?.let { throw it }
        if (faults.isNotEmpty()) throw AssertionError("not as the contract has it:\n" + faults.distinct().joinToString("\n"))
    }
}
