package nebrio.talk

import nebrio.platform.*
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The log of a session's screens (VS-19): by kind and length only. The interface has no place for words: every value is a
 * number, so no command, prompt, question, reply or menu word can reach it. In the app it writes into the one debug log
 * ([nebrio.manage.AppDebugLog], kind `talk`).
 */
fun interface TalkLog {
    fun note(kind: String, vararg numbers: Pair<String, Long>)
}

/** A log kept in memory: what tests read. */
class MemoryTalkLog : TalkLog {
    val lines = CopyOnWriteArrayList<String>()
    override fun note(kind: String, vararg numbers: Pair<String, Long>) {
        lines += kind + numbers.joinToString("") { " ${it.first}=${it.second}" }
    }
}

