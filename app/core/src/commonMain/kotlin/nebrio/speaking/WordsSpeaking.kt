package nebrio.speaking

import nebrio.manage.WordsCommon
import nebrio.model.device.HoldSend
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.SpeechFrame
import nebrio.model.speech.SpeechStatus

/** Speaking instead of typing. Whoever speaks wants to know who listens, where the sound goes, and whether the words are in the box. */
object WordsSpeaking {
    const val speak = "Dictate"
    const val stop = "Stop"
    const val drop = "Discard"
    const val ask = "What should recognise your speech?"
    const val askSays = "Asked once. You can change it in the settings."
    fun choice(c: SpeechChoice, desktop: Boolean = false) = when (c) { SpeechChoice.PhoneListener -> "${nebrio.platform.Here.This(desktop)}'s speech recognition"; SpeechChoice.PhoneOffline -> "${nebrio.platform.Here.This(desktop)}'s speech recognition, offline"; SpeechChoice.SessionServer -> "The computer the session is on" }
    /** Where the sound goes, beside each choice. */
    fun goes(c: SpeechChoice, desktop: Boolean = false) = when (c) { SpeechChoice.PhoneListener -> "What you say goes to the maker of ${nebrio.platform.Here.this_(desktop)}'s speech recognition."; SpeechChoice.PhoneOffline -> "What you say stays on ${nebrio.platform.Here.this_(desktop)}."
        SpeechChoice.SessionServer -> "What you say goes to your own computer and isn't kept there." }
    fun hands(desktop: Boolean): String = "If the computer${if (desktop) " your agents run on" else ""} can't, ${nebrio.platform.Here.this_(desktop)}'s speech recognition is used instead, offline if it can."
    const val onlyPhone = "Only phones have their own speech recognition."
    fun noPhoneListener(desktop: Boolean): String = "There is no speech recognition on ${nebrio.platform.Here.this_(desktop)} that Nebrio can use."
    fun noOffline(desktop: Boolean): String = "The speech recognition on ${nebrio.platform.Here.this_(desktop)} needs the internet."
    const val noMicrophone = "Nebrio finds no microphone here."
    const val microphoneRefused = "Allow the microphone for Nebrio in the system settings."
    const val couldNotBegin = "The microphone couldn't be opened. Another app may be using it."
    const val elsewhere = "You are dictating in another message box. Stop there first."
    const val pickServer = nebrio.manage.WordsManageFrame.chooseServer
    const val stillListening = "Still listening. Check the text when it is finished, then send."

    fun listens(c: SpeechChoice, server: String, desktop: Boolean = false) = when (c) { SpeechChoice.PhoneListener -> "${nebrio.platform.Here.This(desktop)} listens"; SpeechChoice.PhoneOffline -> "${nebrio.platform.Here.This(desktop)} listens, without the internet"; SpeechChoice.SessionServer -> "$server listens" }
    fun found(server: String) = "$server listens with a recogniser it had already."
    /** The settings' heading of all this, and of the servers under it. */
    const val speaking = "Dictation"
    const val whichListen = "Computers with speech recognition"
    const val starting = "Starting"
    const val listening = "Listening"
    const val finishing = "Finishing"
    fun took(why: String, now: String) = "$why $now now."
    const val maybeMissing = "The last seconds may be missing."
    fun stopped(why: String) = "$why What was heard is in the message box."
    const val nothingHeard = "Nothing was recognised."
    fun cutBeforeAnything(why: String) = "$why $nothingHeard"
    fun cantReach(server: String) = "Can't reach $server."
    const val nobodyChosen = "Not chosen yet."
    const val unfinished = "The final check didn't finish. Look for mistakes near the end."
    fun unreadable(server: String) = "No answer from $server in time."
    fun lost(server: String) = "The connection to $server was lost."
    fun removed(desktop: Boolean): String = nebrio.talk.Words.deviceRemoved(desktop)
    fun phoneFailed(desktop: Boolean): String = "The speech recognition on ${nebrio.platform.Here.this_(desktop)} stopped by itself."
    /** [kept]: words of it are in the box. */
    fun tooLong(kept: Boolean): String = "${nebrio.talk.WrittenNumbers.of(SpeechFrame.MaxSeconds / 60).replaceFirstChar(Char::uppercase)} minutes is the most for one dictation." + if (kept) " What was heard is in the message box." else ""

    // ---- holding Send
    /** The name of what holding Send does, as an action and as a choice in the settings. */
    fun hold(h: HoldSend): String = when (h) { HoldSend.SPEAK -> "Dictate"; HoldSend.SEND_LATER -> "Send later" }
    const val holdTitle = "Press and hold Send"
    const val holdSays = "A short press sends. Holding never does. With an empty message box, holding always dictates."
    /** For the grey words of an empty box: [key] is the name of the key that sends there, or its picture. */
    fun holdTo(key: String) = "Hold $key to dictate"
    /** The box's own grey words, then that it can be spoken into. */
    fun orSpeak(words: String?, key: String): String = listOfNotNull(words?.let { if (it.last() in ".?!") it else "$it." }, holdTo(key)).joinToString(" ")
    const val pressedEmpty = "Nothing to send yet. Hold the key to dictate."
    fun holdDoes(h: HoldSend): String = when (h) { HoldSend.SPEAK -> "What you say is added at the cursor."; HoldSend.SEND_LATER -> "You choose when it is sent." }
    /** A box whose words go at once or not at all. */
    const val notLater = "This can't be sent later."
    fun failed(w: SpeechFrame.Failed.Why, server: String) = when (w) {
        SpeechFrame.Failed.Why.CannotListen -> "$server can't listen just now."; SpeechFrame.Failed.Why.TooMany -> "$server already has as many dictations as it can handle. Try again in a moment."; SpeechFrame.Failed.Why.TooLong -> tooLong(false)
        SpeechFrame.Failed.Why.ListenerStopped -> "The recogniser on $server stopped by itself."; SpeechFrame.Failed.Why.TooSlow -> "$server can't keep up with speech."; SpeechFrame.Failed.Why.TooFast, SpeechFrame.Failed.Why.Unknown -> "$server had to stop listening." }
    fun language(name: String, server: String) = "$server doesn't understand $name."
    fun usePhone(desktop: Boolean): String = "Use ${nebrio.platform.Here.this_(desktop)} this time"
    const val goOn = "Use the computer anyway"

    /** Whether a server can listen, as the settings show it for each. null: it doesn't say. */
    fun standing(s: SpeechStatus?, server: String): String = when (val x = s?.state) {
        null -> "$server hasn't said whether it can listen."
        is SpeechStatus.State.Ready -> when (x.by) { SpeechStatus.State.Ready.By.Found -> "Can listen, with a recogniser it had already."; SpeechStatus.State.Ready.By.Own -> "Can listen, with the recogniser Nebrio brought."; SpeechStatus.State.Ready.By.Unknown -> "Can listen." }
        is SpeechStatus.State.CanFetch -> "Can't listen yet. For that it needs a recogniser, a download of ${WordsCommon.size(x.bytes)}."
        is SpeechStatus.State.Fetching -> when (x.step) { SpeechStatus.State.Fetching.Step.Downloading -> "Downloading, ${WordsCommon.size(x.got)} of ${WordsCommon.size(x.bytes)}"; SpeechStatus.State.Fetching.Step.Checking -> "Checking"
            SpeechStatus.State.Fetching.Step.Unpacking -> "Unpacking"; SpeechStatus.State.Fetching.Step.Unknown -> "In progress" }
        is SpeechStatus.State.Failed -> when (x.why) { SpeechStatus.State.Failed.Why.DownloadFailed -> "The download failed."; SpeechStatus.State.Failed.Why.WrongFile -> "The download was the wrong file, and was deleted."
            SpeechStatus.State.Failed.Why.DiskFull -> "There is too little room on its disk."; SpeechStatus.State.Failed.Why.DidNotStart -> "The recogniser is there, but doesn't start."; else -> "The recogniser isn't ready, and why isn't known." }
        is SpeechStatus.State.Cannot -> when (x.why) { SpeechStatus.State.Cannot.Why.TooLittleMemory -> "It has too little memory to listen."; SpeechStatus.State.Cannot.Why.TooLittleDisk -> "It has too little room on its disk to listen."
            SpeechStatus.State.Cannot.Why.WrongKind -> "There is no recogniser for a computer like this."; SpeechStatus.State.Cannot.Why.Unknown -> "It can't listen." }
        is SpeechStatus.State.Unrecognised -> "Can't listen. Why, a newer app can say."
    }
    fun cannot(s: SpeechStatus?, server: String) = if (s == null) standing(null, server) else "$server can't listen just now."

    // ---- a computer's own recogniser
    fun on(server: String) = "Speech recognition on $server"
    const val looked = "Up to date."
    const val fetch = nebrio.home.WordsHomeFrame.iconDownload
    const val fetching = "The computer is downloading it."
    const val fetchStopped = "Canceled."
    fun fetchLabel(bytes: Long, again: Boolean) = (if (again) "Download again, " else "Download recogniser, ") + WordsCommon.size(bytes)
    fun removeLabel(bytes: Long) = "Delete, ${WordsCommon.size(bytes)}"
    const val removeTitle = "Delete the recogniser?"
    fun removeSays(server: String, bytes: Long) = "$server then can't listen until you download it again. That frees ${WordsCommon.size(bytes)} on its disk."
    const val remove = "Delete"
    const val gone = "Deleted from the computer."
    const val keep = "Cancel"
    const val notReached = "Not reached so far."

    // ---- the test
    const val testTitle = "Compare speech recognition"
    const val testSays = "Press one, read the sentence aloud, then stop. Nothing is kept of it."
    fun first(ms: Long?) = if (ms == null) "nothing came" else "first words after ${seconds(ms)}"
    fun done(ms: Long?) = if (ms == null) "never got done" else "done ${seconds(ms)} after you stopped"
    fun wrong(n: Int, of: Int) = if (n == 0) "every word right" else "$n of $of words wrong"
    private fun seconds(ms: Long) = "%.1f s".format(java.util.Locale.ROOT, ms / 1000.0)
    private val sentences = mapOf(
        "en" to "On Thursday morning the weather was clear, so we walked along the river and counted seventeen herons before breakfast.",
        "de" to "Am Donnerstagmorgen war das Wetter klar, also gingen wir am Fluss entlang und zählten siebzehn Reiher vor dem Frühstück.",
        "fr" to "Jeudi matin le temps était clair, alors nous avons marché le long de la rivière et compté dix-sept hérons avant le petit déjeuner.",
        "es" to "El jueves por la mañana el tiempo estaba claro, así que caminamos junto al río y contamos diecisiete garzas antes del desayuno.",
        "it" to "Giovedì mattina il tempo era sereno, così abbiamo camminato lungo il fiume e contato diciassette aironi prima di colazione.",
        "nl" to "Donderdagochtend was het weer helder, dus liepen we langs de rivier en telden zeventien reigers voor het ontbijt.",
    )
    /** The sentence, and the language it is in. */
    fun sentence(language: String?): Pair<String, String> { val l = language?.substringBefore('-')?.lowercase(); return sentences[l]?.let { it to l!! } ?: (sentences.getValue("en") to "en") }
}
