package nebrio.manage

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import nebrio.manage.testing.Bed
import nebrio.testing.Base
import org.junit.Assert.assertEquals
import org.junit.Test

class DoingTest : Base() {
    @Test fun `CS-62 a press that ends while its page is drawn is on its way in the whole of that drawing`() {
        val b = Bed().closing()
        val scope = CoroutineScope(Dispatchers.Default)
        java.io.Closeable { scope.cancel() }.closing()
        val doing = Doing(scope, b.link, b.key)
        doing.take("name")
        val drawn = doing.still()
        assertEquals(Press.OnItsWay, drawn.of("name"))
        doing.put("name", Press.Done("Renamed."))
        assertEquals("the button and what stands beside it are of one moment", Press.OnItsWay, drawn.of("name"))
        assertEquals(Press.Done("Renamed."), doing.still().of("name"))
        assertEquals(Press.Ready, drawn.of("another"))
    }
}
