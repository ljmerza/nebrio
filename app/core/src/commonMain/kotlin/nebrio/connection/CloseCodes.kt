package nebrio.connection

/**
 * Why the server closes a live connection, a terminal or a take (PROTOCOL.md §3.6), in the order of who acts next: with
 * 41xx the app comes again by itself, with 42xx it does something first, with 43xx the person must. A code this app
 * doesn't know is read as its hundred says ([kind]).
 */
object CloseCodes {
    const val Done = 1000
    /** A frame of the app's was over the limit: not sent again ([nebrio.sending.Requests.tooLargeOn]). */
    const val FrameTooLarge = 1009
    /** Something broke there, or a frame came it can't go on from: nothing more is read into it. */
    const val Broke = 1011
    const val Restarting = 4110
    const val FellBehind = 4120
    const val SilentTooLong = 4130
    const val CredentialReplaced = 4210
    const val CertificateNeeded = 4220
    const val TooManyConnections = 4230
    const val WayInOff = 4310
    const val VersionsApart = 4320
    /** This device was removed: beside `device_unknown` the only word that ends a pairing (CS-8). */
    const val Removed = 4330

    enum class Kind { ComesAgain, SomethingFirst, PersonMust }

    fun kind(code: Int): Kind = when (code) {
        in 4200..4299 -> Kind.SomethingFirst
        in 4300..4399 -> Kind.PersonMust
        else -> Kind.ComesAgain
    }
}
