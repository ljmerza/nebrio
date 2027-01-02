package nebrio.screens.manage

import atlas.Atlas
import atlas.AtlasIcon
import atlas.LinkRow
import atlas.Note
import atlas.NoteKind
import atlas.Text
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import nebrio.manage.LicenceText
import nebrio.manage.LicencesPicture
import nebrio.manage.WordsLicences
import nebrio.screens.parts.Quiet

/** What others made that is in the app: each by name with its licence, and all of it as one text at the end. */
@Composable
internal fun LicencesPage(p: LicencesPicture, host: ManageNav) {
    PageFrame(WordsLicences.title, onBack = host::leave, state = host.list(Place.Licences)) {
        p.says?.let { item("says") { Note(NoteKind.Info, it) } }
        if (p.parts.isNotEmpty()) item("intro") { Quiet(WordsLicences.intro) }
        items(p.parts) { LinkRow(it.name, { host.go(Place.LicenceText(it)) }, subtitle = it.licence) }
        if (p.whole) item("whole") { LinkRow(WordsLicences.whole, { host.go(Place.LicenceText(null)) }, icon = AtlasIcon.File) }
    }
}

/** One text whole, a paragraph an entry: a long one is drawn only where it is looked at. */
@Composable
internal fun LicenceTextPage(t: LicenceText, host: ManageNav, place: Place.LicenceText) {
    PageFrame(t.title, onBack = host::leave, state = host.list(place)) {
        if (t.copyright.isNotEmpty()) item("whose") { t.copyright.forEach { Text(it, style = Atlas.type.strong) } }
        t.from?.let { item("from") { Quiet(WordsLicences.from(it)) } }
        t.note?.let { item("note") { Text(it) } }
        t.says?.let { item("says") { Note(NoteKind.Info, it) } }
        items(t.paragraphs.size, key = { it }) { Text(t.paragraphs[it]) }
    }
}
