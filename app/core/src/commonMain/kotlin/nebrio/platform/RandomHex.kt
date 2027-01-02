package nebrio.platform

import java.security.SecureRandom

/** [bytes] random bytes, two signs each: something to be told apart by that nobody can guess and nothing else has. */
internal fun SecureRandom.hex(bytes: Int): String = ByteArray(bytes).also(::nextBytes).joinToString("") { "%02x".format(it) }
