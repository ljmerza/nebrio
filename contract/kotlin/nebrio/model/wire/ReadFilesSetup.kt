/** Readers for files and folders (`ts/files.ts`) and an agent's setup (`ts/setup.ts`). */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.files.Access
import nebrio.model.files.FileEntry
import nebrio.model.files.FileView
import nebrio.model.files.FolderListing
import nebrio.model.files.FolderToStartIn
import nebrio.model.setup.CannotDo
import nebrio.model.setup.EnvItem
import nebrio.model.setup.EverydayChoice
import nebrio.model.setup.PluginItem
import nebrio.model.setup.RuleItem
import nebrio.model.setup.SettingItem
import nebrio.model.setup.SetupChange
import nebrio.model.setup.SetupFile
import nebrio.model.setup.SetupView
import nebrio.model.setup.SkillItem
import nebrio.model.setup.ToolServerItem

// ---- files

internal fun Val.readFileEntry(): FileEntry = obj {
    FileEntry(
        name = str("name", max = 1024),
        kind = enumWord("kind", V.entryKind),
        link = bool("link"),
        size = optLong("size", 0),
        modifiedAt = optAt("modifiedAt"),
        access = obj("access") {
            if (flag("open")) Access.Open else Access.Locked(enumWord("why", V.fileWhy))
        },
    )
}

internal fun Val.readFolderListing(): FolderListing = obj {
    FolderListing(
        path = str("path"),
        crumbs = list("crumbs", 100) { obj { str("name") to str("path") } },
        entries = req("entries").units(Limits.FOLDER_ENTRIES) { readFileEntry() },
        total = int("total", 0),
    )
}

internal fun Val.readFileView(): FileView = obj {
    when (val k = tag()) {
        "text" -> FileView.Text(long("size", 0), str("text"), bool("cut"), bool("markdown"), str("etag", max = 128))
        "picture" -> FileView.Picture(long("size", 0), str("mime"), str("etag", max = 128))
        "too_big" -> FileView.OverLimit(long("size", 0), long("viewLimit", 0), bool("downloadable"), long("downloadLimit", 0), str("etag", max = 128))
        "cant_show" -> FileView.CantShow(long("size", 0), optStr("mime"), bool("downloadable"), long("downloadLimit", 0), str("etag", max = 128))
        else -> {
            // Nothing can be fetched for a view only a newer server knows; its etag, if any, is kept as given.
            val etag = (json["etag"] as? JsonString)?.value ?: ""
            unknownKind("kind", k)
            FileView.Unrecognised(k, etag)
        }
    }
}

internal fun Val.readFolderToStartIn(): FolderToStartIn = obj {
    FolderToStartIn(
        path = str("path"),
        name = str("name"),
        latestUseAt = optAt("latestUseAt"),
        repository = optStr("repository"),
        hidden = bool("hidden"),
        computerMayAsk = bool("computerMayAsk"),
    )
}

// ---- setup

internal fun Val.readSetupFile(): SetupFile = obj {
    SetupFile(level = enumWord("level", V.level), path = str("path"), revision = str("revision", max = 64), state = enumWord("state", V.fileState))
}

internal fun Val.readEverydayChoice(): EverydayChoice = obj {
    EverydayChoice(
        key = word("key", V.everydayKey),
        model = optStr("model"),
        value = optStr("value"),
        choices = list("choices", 40) { str() },
        level = enumWord("level", V.level),
        counts = enumWord("counts", V.counts),
        off = optStr("off"),
    )
}

internal fun Val.readSettingItem(): SettingItem = obj {
    SettingItem(
        key = str("key"),
        valueJson = opt("value")?.jsonText(),
        hidden = bool("hidden"),
        description = optStr("description"),
        level = enumWord("level", V.level),
        counts = enumWord("counts", V.counts),
        risk = enumWord("risk", V.risk),
        // Absent: the server didn't say; the app then has its own words or none, as for false.
        unknownToApp = optBool("unknownToApp") ?: false,
    )
}

internal fun Val.readRuleItem(): RuleItem = obj {
    RuleItem(
        id = str("id"),
        list = word("list", V.ruleList),
        rule = req("rule").readShortText(),
        level = enumWord("level", V.level),
        wouldBeIgnored = bool("wouldBeIgnored"),
    )
}

internal fun Val.readEnvItem(): EnvItem = obj {
    EnvItem(
        name = str("name"),
        level = enumWord("level", V.level),
        wins = bool("wins"),
        value = obj("value") {
            when (val k = tag()) {
                "hidden" -> EnvItem.Value.Hidden
                "switch" -> EnvItem.Value.Switch(bool("on"), optObj("written") { EnvItem.Value.Written(str("on", min = 1, max = 40), str("off", max = 40)) })
                "empty" -> EnvItem.Value.Empty
                // A value this app can't show is shown as a hidden one: there is something, and it isn't shown.
                else -> { unknownKind("kind", k); EnvItem.Value.Hidden }
            }
        },
        risk = enumWord("risk", V.risk),
    )
}

internal fun Val.readToolServerItem(): ToolServerItem = obj {
    ToolServerItem(
        name = str("name"),
        definedAt = str("definedAt"),
        state = word("state", V.setupToolState),
        tools = list("tools", 500) { obj { str("name") to optStr("takes") } },
        approval = optWord("approval", V.approval),
        definitionJson = req("definition").jsonText(),
        canUndo = bool("canUndo"),
        signedIn = optBool("signedIn"),
    )
}

internal fun Val.readPluginItem(): PluginItem = obj {
    val brings = obj("brings") { listOf(int("commands", 0), int("skills", 0), int("helpers", 0), int("toolServers", 0)) }
    PluginItem(
        id = str("id"),
        name = str("name"),
        marketplace = str("marketplace"),
        version = optStr("version"),
        on = bool("on"),
        builtin = bool("builtin"),
        commands = brings[0],
        skills = brings[1],
        helpers = brings[2],
        toolServers = brings[3],
        contextTokens = optLong("contextTokens", 0),
        updateAvailable = bool("updateAvailable"),
        options = list("options", 100) { obj { PluginItem.Option(str("key"), opt("value")?.jsonText(), bool("sensitive")) } },
    )
}

internal fun Val.readSkillItem(): SkillItem = obj {
    SkillItem(name = str("name"), state = word("state", V.skillState), fixedBy = optWord("fixedBy", V.fixedBy), contextTokens = optLong("contextTokens", 0))
}

internal fun Val.readSetupView(): SetupView = obj {
    SetupView(
        agent = enumWord("agent", V.agent),
        version = optStr("version"),
        account = str("account"),
        folder = optStr("folder"),
        files = list("files", 10) { readSetupFile() },
        everyday = list("everyday", 50) { readEverydayChoice() },
        settings = list("settings", 2000) { readSettingItem() },
        rules = list("rules", 2000) { readRuleItem() },
        env = list("env", 500) { readEnvItem() },
        toolServers = list("toolServers", 200) { readToolServerItem() },
        plugins = list("plugins", 500) { readPluginItem() },
        skills = list("skills", 1000) { readSkillItem() },
        leftOut = int("leftOut", 0),
        undo = obj("undo") { if (flag("possible")) str("says") else null },
        cannot = opt("cannot")?.list(50) { obj { CannotDo(str("change", max = 40), str("says", max = 500)) } },
        accountName = optStr("accountName", min = 1, max = 36),
        follows = opt("follows")?.list(10) { enumWord(V3.sharedPart) } ?: emptyList(),
        marketplaces = opt("marketplaces")?.list(100) { obj { SetupView.Marketplace(str("name", min = 1, max = 200), opt("source")?.readShortText(), optAt("updatedAt")) } },
    )
}

/** A change, as an app sends it; read back only by tests and fakes. */
internal fun Val.readSetupChange(): SetupChange = obj {
    when (tag()) {
        "set_setting" -> SetupChange.SetSetting(str("key"), req("value").jsonText())
        "remove_setting" -> SetupChange.RemoveSetting(str("key"))
        "set_everyday" -> SetupChange.SetEveryday(str("key"), nullable("value")?.str(), optStr("model"))
        "add_rule" -> SetupChange.AddRule(word("list", V.ruleList), str("rule", max = 2000), bool("keepAsTyped"))
        "change_rule" -> SetupChange.ChangeRule(str("id"), str("rule", max = 2000), bool("keepAsTyped"))
        "move_rule" -> SetupChange.MoveRule(str("id"), word("toList", V.ruleList))
        "remove_rule" -> SetupChange.RemoveRule(str("id"))
        "set_env" -> SetupChange.SetEnv(str("name", max = 200), optStr("value", max = 10000), bool("keep"))
        "remove_env" -> SetupChange.RemoveEnv(str("name", max = 200))
        "tool_server_put" -> SetupChange.ToolServerPut(str("name"), req("definition").jsonText())
        "tool_server_switch" -> SetupChange.ToolServerSwitch(str("name"), bool("on"), optWord("scope", V2.toolServerScope))
        "tool_server_remove" -> SetupChange.ToolServerRemove(str("name"))
        "tool_server_approve" -> SetupChange.ToolServerApprove(str("name"), bool("approve"))
        "tool_server_sign_in" -> SetupChange.ToolServerSignIn(str("name"))
        "tool_server_sign_out" -> SetupChange.ToolServerSignOut(str("name"))
        "plugin_install" -> SetupChange.PluginInstall(str("id"), str("marketplace"), optWord("scope", V2.pluginScope))
        "plugin_update" -> SetupChange.PluginUpdate(str("id"))
        "plugin_switch" -> SetupChange.PluginSwitch(str("id"), bool("on"))
        "plugin_remove" -> SetupChange.PluginRemove(str("id"))
        "plugin_option" -> SetupChange.PluginOption(str("id"), str("key"), req("value").jsonText())
        "marketplace_add" -> SetupChange.MarketplaceAdd(str("source"))
        "marketplace_remove" -> SetupChange.MarketplaceRemove(str("name"))
        "skill_set" -> SetupChange.SkillSet(str("name"), word("state", V.skillState))
        "replace_text" -> SetupChange.ReplaceText(str("text", max = 1_000_000))
        "marketplace_update" -> SetupChange.MarketplaceUpdate(optStr("name"))
        "tool_server_add" -> SetupChange.ToolServerAdd(str("name", min = 1, max = 200), word("scope", V2.toolServerScope), req("form").readToolServerForm())
        "approvals_forget" -> SetupChange.ApprovalsForget
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a change of a kind this app never sends")
    }
}
