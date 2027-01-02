package nebrio.talk

/** Which files are shown as pictures, by the ending of their names: for a link, a step's file, an attachment and the viewer alike. */
object Pictures {
    /** What Android's ImageDecoder and Skia both read (their documentation of 2026), and SVG, which the app draws itself. */
    val endings: Set<String> = sortedSetOf("bmp", "gif", "heic", "heif", "jpeg", "jpg", "png", "svg", "webp")

    fun named(name: String): Boolean = name.substringAfterLast('.', "").lowercase() in endings
}
