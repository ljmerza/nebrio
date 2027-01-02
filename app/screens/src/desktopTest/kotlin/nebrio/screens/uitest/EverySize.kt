package nebrio.screens.uitest

/**
 * Whether every page is drawn in every size, text size and font, and the pictures of all pages are made: NEBRIO_EVERY_SIZE=1. That takes twenty minutes
 * and up to 10 GB, so it is for whoever changed how pages are laid out. Without it each page is looked at where room is scarcest.
 */
val everySize: Boolean = System.getenv("NEBRIO_EVERY_SIZE") == "1"
