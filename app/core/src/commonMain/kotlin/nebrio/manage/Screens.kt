package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import nebrio.platform.FileStore
import nebrio.connection.Persist
import nebrio.model.common.At
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView

/** A screen's mind: its own scope, ended with [close] (the screen left for good). */
abstract class ScreenMind(parent: CoroutineScope) : AutoCloseable {
    protected val scope: CoroutineScope = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]))
    override fun close() { scope.cancel() }
}

/** Server time → this phone's time, with the server's clock offset (PROTOCOL.md §1.4). */
fun ServerView.local(at: At): LocalAt = at - (picture?.clock?.millis ?: 0L)

/** The server's view as a flow, or a flow of null when it was forgotten. */
fun ServerLink.viewOrNull(key: ServerKey): StateFlow<ServerView?> = view(key) ?: fixed(null)

/** A screen's picture, made anew whenever something it is made of changes; there from the first moment. */
fun <A, R> CoroutineScope.picture(a: StateFlow<A>, f: (A) -> R): StateFlow<R> = a.map { f(it) }.stateIn(this, SharingStarted.Eagerly, f(a.value))

fun <A, B, R> CoroutineScope.picture(a: StateFlow<A>, b: StateFlow<B>, f: (A, B) -> R): StateFlow<R> =
    combine(a, b, f).stateIn(this, SharingStarted.Eagerly, f(a.value, b.value))

fun <A, B, C, R> CoroutineScope.picture(a: StateFlow<A>, b: StateFlow<B>, c: StateFlow<C>, f: (A, B, C) -> R): StateFlow<R> =
    combine(a, b, c, f).stateIn(this, SharingStarted.Eagerly, f(a.value, b.value, c.value))

fun <A, B, C, D, R> CoroutineScope.picture(a: StateFlow<A>, b: StateFlow<B>, c: StateFlow<C>, d: StateFlow<D>, f: (A, B, C, D) -> R): StateFlow<R> =
    combine(a, b, c, d, f).stateIn(this, SharingStarted.Eagerly, f(a.value, b.value, c.value, d.value))

/**
 * A small file of this piece's own (STORAGE.md §1: JSON, `format: 1`, written whole and atomically; a damaged one set
 * aside and started afresh).
 */
internal class Kept(private val files: FileStore, private val name: String, private val now: () -> LocalAt) {
    fun read(): nebrio.model.wire.JsonObject? {
        val bytes = try { files.read(name) } catch (_: Exception) { null } ?: return null
        return Persist.read(bytes) ?: damaged()
    }

    private fun damaged(): Nothing? { try { files.setAside(name, now()) } catch (_: Exception) { /* it is written over with the next change */ }; return null }

    fun write(vararg pairs: Pair<String, Any?>) {
        try { files.write(name, Persist.file(*pairs)) } catch (_: Exception) { /* kept again at the next change */ }
    }

    fun delete() { try { files.delete(name) } catch (_: Exception) { } }

    /** Reads with [parse]; a file of the wrong shape is set aside and null returned. */
    fun <T> load(parse: (nebrio.model.wire.JsonObject) -> T): T? {
        val o = read() ?: return null
        return try { parse(o) } catch (_: Persist.Broken) { damaged() } catch (_: IllegalArgumentException) { damaged() }
    }
}
