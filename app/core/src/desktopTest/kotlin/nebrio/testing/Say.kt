/** JUnit's own assertions in the order that reads well in Kotlin (kotlin.test isn't among this build's parts). */
package nebrio.testing.say

import org.junit.Assert

fun assertEquals(expected: Any?, actual: Any?, message: String? = null) = Assert.assertEquals(message, expected, actual)
fun assertTrue(ok: Boolean, message: String? = null) = Assert.assertTrue(message, ok)
fun assertFalse(no: Boolean, message: String? = null) = Assert.assertFalse(message, no)
fun assertNull(x: Any?, message: String? = null) = Assert.assertNull(message, x)
fun <T : Any> assertNotNull(x: T?, message: String? = null): T { Assert.assertNotNull(message, x); return x!! }
inline fun <reified T> assertIs(x: Any?, message: String? = null): T = x as? T ?: throw AssertionError("${message ?: ""} not a ${T::class.simpleName}: $x")
fun fail(message: String): Nothing = throw AssertionError(message)
