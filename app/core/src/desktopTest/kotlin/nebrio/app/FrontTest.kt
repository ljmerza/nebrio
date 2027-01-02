package nebrio.app

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.coroutines.CoroutineContext

/** The app knows that it is in front, however busy the device is while it starts. */
class FrontTest : Base() {
    /** Nothing that was launched runs before [go]. */
    private class Held : CoroutineDispatcher() {
        private val waiting = ConcurrentLinkedQueue<Runnable>()
        @Volatile private var open = false
        override fun dispatch(context: CoroutineContext, block: Runnable) { waiting += block; if (open) go() }
        fun go() { open = true; while (true) Dispatchers.Default.dispatch(kotlin.coroutines.EmptyCoroutineContext, waiting.poll() ?: return) }
    }

    @Test(timeout = 30_000) fun `coming to the front right after the start is seen, though no thread was free yet`() {
        val w = World().closing(); val held = Held(); val scope = CoroutineScope(SupervisorJob() + held); w.device.onScreenFlow.value = false
        val app = App(w.parts.platform, scope).closing(); app.start()
        w.device.onScreenFlow.value = true
        held.go()
        eventually("in front", 5) { app.inFront.value }
        scope.cancel()
    }
}
