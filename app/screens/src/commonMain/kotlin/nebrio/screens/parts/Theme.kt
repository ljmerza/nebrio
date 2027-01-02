package nebrio.screens.parts

import androidx.compose.runtime.Composable
import atlas.AtlasIcon
import atlas.AtlasPlatform
import atlas.AtlasStrings
import atlas.AtlasTheme
import atlas.FontChoice
import atlas.Mark
import atlas.NoteKind
import atlas.Palette
import atlas.WorkState
import nebrio.home.SessionStateLine
import nebrio.home.WordsAlerts
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.toolServers
import nebrio.manage.WordsAccounts
import nebrio.talk.WordsTalkFrame

// The look's own few words, every one the core's. The screens word
// nothing themselves: ArchitectureTest.noWordsOfTheirOwn keeps it so.

/** The look's words (icons, marks, tags, close, back…) for both apps, from the core's frame words. */
object ScreenStrings : AtlasStrings {
    override fun icon(icon: AtlasIcon): String = when (icon) {
        AtlasIcon.Back -> WordsHomeFrame.iconBack
        AtlasIcon.Forward -> WordsHomeFrame.iconForward
        AtlasIcon.ArrowUp -> WordsHomeFrame.iconArrowUp
        AtlasIcon.ArrowDown -> WordsHomeFrame.iconArrowDown
        AtlasIcon.Close -> WordsHomeFrame.iconClose
        AtlasIcon.ChevronEnd -> WordsHome.open
        AtlasIcon.ChevronDown -> WordsHomeFrame.iconChevronDown
        AtlasIcon.CaretDown -> WordsHomeFrame.fold
        AtlasIcon.CaretEnd -> WordsHomeFrame.unfold
        AtlasIcon.Plus -> WordsHomeFrame.iconNewSession
        AtlasIcon.Check -> WordsHomeFrame.iconCheck
        AtlasIcon.Search -> WordsHomeFrame.iconSearch
        AtlasIcon.Sort -> WordsHomeFrame.iconOrder
        AtlasIcon.Gauge -> WordsHomeFrame.whatIsLeft
        AtlasIcon.Clock -> WordsHomeFrame.endedTitle
        AtlasIcon.Tokens -> WordsTalkFrame.bandTokens
        AtlasIcon.Tool -> nebrio.isolated.WordsIsolated.toolUses
        AtlasIcon.Timer -> WordsHomeFrame.iconTimer
        AtlasIcon.Calendar -> WordsHomeFrame.iconCalendar
        AtlasIcon.Shield -> WordsTalkFrame.bandSealed
        AtlasIcon.Filter -> WordsHomeFrame.filterTitle
        AtlasIcon.Tree -> nebrio.home.WordsHanging.agents
        AtlasIcon.Isolated -> WordsTalkFrame.bandSealed
        AtlasIcon.ModeEye -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.ReadOnly)
        AtlasIcon.ModePlan -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.PlanFirst)
        AtlasIcon.ModeHand -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.Ask)
        AtlasIcon.ModePadlock -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.RefuseUnasked)
        AtlasIcon.ModePencil -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.AcceptEdits)
        AtlasIcon.ModeBolt -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.OwnJudgement)
        AtlasIcon.ModeShieldOff -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.SkipAsking)
        AtlasIcon.ModeUnknown -> nebrio.talk.WordsFreedom.name(nebrio.model.accounts.Caution.Unknown)
        AtlasIcon.Edit -> WordsHomeFrame.iconEdit
        AtlasIcon.ListBullets -> WordsHomeFrame.iconListBullets
        AtlasIcon.Sizes -> WordsTalkFrame.bandModel
        AtlasIcon.Rack -> WordsHome.toolServers
        AtlasIcon.Stop -> WordsTalkFrame.iconStop
        AtlasIcon.Restart -> WordsHomeFrame.iconRestart
        AtlasIcon.Trash -> WordsAccounts.remove
        AtlasIcon.Computer -> WordsTalkFrame.bandComputer
        AtlasIcon.Attach -> WordsHomeFrame.iconAttach
        AtlasIcon.Mic -> WordsTalkFrame.iconDictate
        AtlasIcon.Image -> WordsHomeFrame.iconImage
        AtlasIcon.Camera -> WordsHomeFrame.iconCamera
        AtlasIcon.File -> WordsHomeFrame.iconFile
        AtlasIcon.Folder -> WordsTalkFrame.bandProject
        AtlasIcon.Place -> WordsTalkFrame.bandFolder
        AtlasIcon.Begin -> WordsTalkFrame.start
        AtlasIcon.Terminal -> WordsTalkFrame.iconTerminal
        AtlasIcon.Branch -> WordsHomeFrame.iconBranch
        AtlasIcon.Link -> WordsHomeFrame.iconLink
        AtlasIcon.Unlinked -> WordsHomeFrame.iconUnlinked
        AtlasIcon.Eye -> WordsHomeFrame.iconEye
        AtlasIcon.EyeOff -> WordsHomeFrame.iconEyeOff
        AtlasIcon.Bell -> WordsHomeFrame.iconNotifications
        AtlasIcon.Info -> WordsHomeFrame.iconInfo
        AtlasIcon.Warning -> WordsHomeFrame.iconWarning
        AtlasIcon.Error -> WordsHomeFrame.iconError
        AtlasIcon.More -> WordsHomeFrame.iconMore
        AtlasIcon.Copy -> WordsTalkFrame.menuCopy
        AtlasIcon.Sliders -> WordsHomeFrame.iconSettings
        AtlasIcon.Download -> WordsHomeFrame.iconDownload
        AtlasIcon.External -> WordsHomeFrame.iconExternal
    }
    override fun mark(mark: Mark): String = when (mark) {
        Mark.Working -> WordsHomeFrame.markState(SessionStateLine.Kind.Working)
        Mark.YoursNow -> WordsHomeFrame.markState(SessionStateLine.Kind.YoursNow)
        Mark.Resting -> WordsHomeFrame.markState(SessionStateLine.Kind.Resting)
        Mark.Refused -> WordsHomeFrame.markRefused
        Mark.Linked -> WordsHomeFrame.markLinked
        Mark.Looking -> WordsHomeFrame.markLooking
        Mark.Off -> WordsHomeFrame.markOff
        Mark.NotPaired -> WordsHomeFrame.markNotPaired
    }
    override fun tag(state: WorkState): String = when (state) {
        WorkState.Run -> WordsHomeFrame.tagRun
        WorkState.Ask -> WordsHomeFrame.tagAsk
        WorkState.Review -> WordsHomeFrame.tagReview
        WorkState.Stopped -> WordsHomeFrame.tagStopped
        WorkState.Idle -> WordsHomeFrame.tagIdle
        WorkState.Wait -> WordsHomeFrame.tagWait
        WorkState.End -> WordsHomeFrame.tagEnd
        WorkState.Err -> WordsHomeFrame.tagErr
        WorkState.Off -> WordsHomeFrame.tagOff
    }
    override fun tagShort(state: WorkState): String = when (state) {
        WorkState.Ask -> WordsHomeFrame.tagAskShort
        WorkState.Review -> WordsHomeFrame.tagReviewShort
        WorkState.Idle, WorkState.End -> WordsHomeFrame.tagDoneShort
        else -> tag(state)
    }
    override fun state(state: WorkState): String = when (state) {
        WorkState.Run -> WordsHome.working
        WorkState.Ask -> WordsAlerts.yoursNow
        WorkState.Review -> WordsHomeFrame.markState(SessionStateLine.Kind.Review)
        WorkState.Stopped -> WordsHomeFrame.markState(SessionStateLine.Kind.Stopped)
        WorkState.Idle -> WordsHome.restingNeutral
        WorkState.Wait -> WordsHomeFrame.workWait
        WorkState.End -> WordsHomeFrame.workEnd
        WorkState.Err -> WordsHomeFrame.workErr
        WorkState.Off -> WordsHomeFrame.markOff
    }
    override fun noteTag(kind: NoteKind): String = when (kind) {
        NoteKind.Info -> WordsHomeFrame.noteTagInfo; NoteKind.Warning -> WordsHomeFrame.noteTagWarning; NoteKind.Error -> WordsHomeFrame.tagErr
    }
    override fun noteKind(kind: NoteKind): String = when (kind) {
        NoteKind.Info -> WordsHomeFrame.iconInfo; NoteKind.Warning -> WordsHomeFrame.iconWarning; NoteKind.Error -> WordsHomeFrame.iconError
    }
    override val close = WordsHomeFrame.iconClose
    override val back = WordsHomeFrame.iconBack
    override val showSecret = WordsHomeFrame.iconEye
    override val hideSecret = WordsHomeFrame.iconEyeOff
    override val clearSearch = WordsHomeFrame.clearSearch
    override val busy = WordsHomeFrame.busy
    override val unread = WordsHomeFrame.markUnread
    override val folded = WordsHomeFrame.foldedState
    override val unfolded = WordsHome.open
    override val moreBeyond = WordsHomeFrame.moreBeyond
    override fun meter(label: String, usedPercent: Int, timePercent: Int?, spent: Boolean) =
        WordsHomeFrame.meter(label, usedPercent, timePercent, spent)
}

/**
 * The theme every app draws `:screens` in: the look's theme with the core's words. The app passes its fonts, motion,
 * haptics and Back ([platform]) and the person's font. [nebrio.screens.WholeApp] goes directly inside it, and puts the
 * person's own choices over it (text size, font, desktop scale: [nebrio.screens.Personal]).
 */
@Composable
fun ScreensTheme(font: FontChoice = FontChoice.Jakarta, platform: AtlasPlatform = AtlasPlatform(), palette: Palette = Palette(),
    pointing: atlas.Pointing = atlas.Pointing.Touch, content: @Composable () -> Unit) {
    AtlasTheme(ScreenStrings, palette = palette, font = font, platform = platform, pointing = pointing, content = content)
}
