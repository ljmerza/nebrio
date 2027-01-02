package nebrio.isolated

/** The numbers of isolated sessions this side keeps to. */
object IsolatedLimits {
    /** Further folders one may read, and may change: the question before the start names each, four of them with what it means. */
    const val READ_FOLDERS = 8
    /** Changing is the graver right: only as many as the question explains one by one. */
    const val WRITE_FOLDERS = 4
    /** Minutes a start runs unless said otherwise: a task a person describes in a few lines. */
    const val MINUTES = 30
    /** The most one may run: half a working day. */
    const val MINUTES_MOST = 240
    /** Minutes after its last word until it finishes by itself: to notice (5) and to write an answer (2 to 5). */
    const val FINISH = 10
    /** Minutes given with one press: an errand; four of them make an hour. */
    const val MORE_MINUTES = 15
    /** Lists one start or preset may name; the server refuses more. */
    const val LISTS_IN_A_START = 10
    /** Single places one start or preset may name, and those one list may hold; the server refuses more (PROTOCOL.md §9). */
    const val NAMES_IN_A_START = 50
    const val NAMES_IN_A_LIST = 100
}
