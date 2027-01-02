package nebrio.demo

import nebrio.platform.PhoneListener

/**
 * The listener of the made-up phone. It hears nobody: whatever is said to it, it writes down [says]. Without it the demo's phone
 * would be one that can't listen, and its boxes couldn't show what every phone with a listener shows.
 */
object Listener : PhoneListener {
    const val says = "Water the pear trees first"
    /** It needs no internet, so nothing said in the demo would leave the phone. */
    override fun can(offline: Boolean, language: String?) = PhoneListener.Can.Yes
    override fun listen(offline: Boolean, language: String?, before: ByteArray?, on: (PhoneListener.Heard) -> Unit) = object : PhoneListener.Take {
        init { on(PhoneListener.Heard.Words(says)) }
        override fun stop() = on(PhoneListener.Heard.Done(says))
        override fun drop() {}
    }
}
