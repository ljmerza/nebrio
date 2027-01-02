package nebrio.screens.manage

import nebrio.manage.SetupRow
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.wire.OpenWeb
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s

const val Choirbook = "/home/priya/code/choirbook"

/** Answers for the routes the fixtures' default answers don't cover, so every page has something real to show. */
fun Bench.stock(): Bench {
    answer("files.list") { ok("files.list.answer") }
    answer("files.open") { req ->
        when {
            req.s("path")!!.endsWith("big.log") -> ok("files.open.answer~too-big-to-view")
            req.s("path")!!.endsWith(".log") -> jobj("kind" to jstr("text"), "size" to jnum(9000), "text" to jstr(longLog()), "cut" to jbool(false), "markdown" to jbool(false), "etag" to jstr("\"l\""))
            else -> ok("files.open.answer")
        }
    }
    answer("files.view_private") { jobj("view" to jobj("kind" to jstr("text"), "size" to jnum(120), "text" to jstr(Plan), "cut" to jbool(false), "markdown" to jbool(true), "etag" to jstr("\"p\""))) }
    return this
}

val Plan = "# Plan\n\n1. Read the importer and its tests.\n2. Make `parse_row` accept a missing **price** column.\n3. Run `npm test` and fix what breaks.\n\n> Nothing is pushed until you say so.\n\n```\nnpm test -- importer\n```\n"

fun longLog(): String = (1..120).joinToString("\n") { i -> "2026-12-14 09:${(i % 60).toString().padStart(2, '0')}:00 importer: row $i read from /home/priya/code/choirbook/data/2026-12-orders-with-a-rather-long-name.csv" }

/** Every page of the pane, by a short name (the gallery's file names), as the layout test and the gallery walk them. */
fun Bench.places(): List<Pair<String, Place>> = listOf(
    "folder" to Place.Folder(key, Choirbook, null),
    "file-markdown" to Place.File(key, "$Choirbook/README.md"),
    "file-log" to Place.File(key, "$Choirbook/importer.log"),
    "file-too-big" to Place.File(key, "$Choirbook/big.log"),
    "plan" to Place.Private(key, true, AgentKind.ClaudeCode, "PLAN.md", null),
    "downloads" to Place.Downloads,
    "web" to Place.Web(key, OpenWeb.Target.Folder("$Choirbook/site")),
    "agents-claude" to Place.Agents(key, AgentKind.ClaudeCode),
    "agents-codex" to Place.Agents(key, AgentKind.Codex),
    "usage" to Place.Usage(null),
    "sign-in" to Place.SigningIn(key),
    "providers" to Place.Providers(key),
    "provider-new" to Place.ProviderEntry(key, null),
    "provider-change" to Place.ProviderEntry(key, ProviderId("pv-or")),
    "setup" to Place.Setup(key, AgentKind.ClaudeCode),
    "setup-settings" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.Settings),
    "setup-rules" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.Rules),
    "setup-env" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.Env),
    "setup-tool-servers" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.ToolServers),
    "setup-plugins" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.Plugins),
    "setup-skills" to Place.Setup(key, AgentKind.ClaudeCode, SetupRow.Section.Skills),
    "update" to Place.Update(key, nebrio.model.accounts.KeptCurrent.ClaudeCode),
    "update-codex" to Place.Update(key, nebrio.model.accounts.KeptCurrent.Codex),
    "update-copilot" to Place.Update(key, nebrio.model.accounts.KeptCurrent.Copilot),
    "health" to Place.Health(key),
    "report" to Place.Report(null),
    "settings" to Place.Settings,
    // The person's own choices.
    "choices" to Place.Choices,
    "licences" to Place.Licences,
    "licence-text" to Place.LicenceText(nebrio.manage.LicencePart("Tidewater 1.4", "Apache-2.0", listOf("Copyright 2019 The Tidewater authors"), listOf(nebrio.manage.LicenceFile("licences/tidewater.txt")), "maven:relay.basalt:tidewater", "Changed by nobody here.")),
    // The connection log and a server's page are Home's now (one of each): the joined layout test draws them.
)
