package nebrio.platform

/**
 * What a sentence calls the device the app is on: "this phone" or "this computer". The one the sessions run on is called by its
 * name, or "the computer"; where a sentence speaks of both, the other one is told apart by more than that.
 */
object Here {
    /** Whether this device shows its clock in twelve hours ("4:10 PM"); the app sets it from the device as it starts and each time it comes to the front. */
    @Volatile var twelveHours: Boolean = false
    fun This(desktop: Boolean) = if (desktop) "This computer" else "This phone"
    fun this_(desktop: Boolean) = if (desktop) "this computer" else "this phone"
    fun The(desktop: Boolean) = if (desktop) "This computer" else "The phone"
    fun the(desktop: Boolean) = if (desktop) "this computer" else "the phone"
}
