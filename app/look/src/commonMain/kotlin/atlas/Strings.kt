package atlas

/**
 * The few words the library needs itself. The library holds no words for people: the app fills this
 * in (in its own language) and hands it to [AtlasTheme]. Every other word comes from the caller of a piece.
 */
interface AtlasStrings {
    /** What a screen reader says for an icon shown on its own. */
    fun icon(icon: AtlasIcon): String
    /** What a screen reader says for a state mark. */
    fun mark(mark: Mark): String
    /** The one word on a state's tag. */
    fun tag(state: WorkState): String
    /** The shortest word for it: on the tag at the top of the page that is about it, where there is little room. */
    fun tagShort(state: WorkState): String = tag(state)
    /** The state in plain words, read aloud with the tag ("Working", "Your turn"…). */
    fun state(state: WorkState): String
    /** The word on a note's tag (INFO, WARN, ERR). */
    fun noteTag(kind: NoteKind): String
    /** A note's kind read aloud ("Information", "Warning", "Error"). */
    fun noteKind(kind: NoteKind): String

    /** Closes a pop-up, note or toast. */
    val close: String
    /** Goes back a screen. */
    val back: String
    /** Shows a secret's characters. */
    val showSecret: String
    /** Hides a secret's characters again. */
    val hideSecret: String
    /** Empties a search box. */
    val clearSearch: String
    /** Said while a button is busy. */
    val busy: String
    /** Said for an unread point. */
    val unread: String
    /** A group heading's state when folded. */
    val folded: String
    /** A group heading's state when open. */
    val unfolded: String
    /** Said when a band has more beyond its edge. */
    val moreBeyond: String
    /** A meter read aloud: [label], how full in percent, and where its time has got to in percent (or null). */
    fun meter(label: String, usedPercent: Int, timePercent: Int?, spent: Boolean): String
}
