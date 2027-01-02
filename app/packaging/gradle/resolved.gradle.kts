import org.gradle.api.internal.artifacts.DefaultModuleIdentifier
import java.security.MessageDigest

/**
 * What Gradle resolved for an app, for its notices, in the form `nebrio-resolved-1` (described in the notices' `src/gradle.ts`): each published part with
 * its files' sums, what it needs, and the licences its POM or that one's parents name. The app's own modules aren't anybody else's and
 * aren't in it. A part whose POM can't be had (no network) stands there without a licence, and the notices then stop the release and name it.
 *
 * Both apps take it in by one line, apply(from = rootProject.file("packaging/gradle/resolved.gradle.kts")):
 * `:phone:resolvedParts` writes `phone/build/notices/resolved.json` of what the release has, `:desktop:writeResolved` writes `desktop/build/resolved.json`.
 */
val onPhone = plugins.hasPlugin("com.android.application")
val taskName = if (onPhone) "resolvedParts" else "writeResolved"
tasks.register(taskName) {
    description = "The published parts in the app, with their licences and sums, for its notices."
    val out = layout.buildDirectory.file(if (onPhone) "notices/resolved.json" else "resolved.json")
    val config = if (onPhone) "releaseRuntimeClasspath" else "runtimeClasspath"
    val all = configurations
    val handler = dependencies
    outputs.file(out)
    // What is resolved can change without a file here changing (a BOM, a repository), and it takes seconds.
    outputs.upToDateWhen { false }
    doLast {
        fun poms(ids: Collection<ModuleComponentIdentifier>): Map<ModuleComponentIdentifier, org.w3c.dom.Element> =
            handler.createArtifactResolutionQuery().forComponents(ids).withArtifacts(org.gradle.maven.MavenModule::class.java, org.gradle.maven.MavenPomArtifact::class.java)
                .execute().resolvedComponents.mapNotNull { c ->
                    val file = c.getArtifacts(org.gradle.maven.MavenPomArtifact::class.java).filterIsInstance<org.gradle.api.artifacts.result.ResolvedArtifactResult>().firstOrNull()?.file ?: return@mapNotNull null
                    val reader = javax.xml.parsers.DocumentBuilderFactory.newInstance().apply { setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }.newDocumentBuilder()
                    (c.id as ModuleComponentIdentifier) to reader.parse(file).documentElement
                }.toMap()
        fun org.w3c.dom.Element.children(name: String) = (0 until childNodes.length).map { childNodes.item(it) }.filterIsInstance<org.w3c.dom.Element>().filter { it.tagName == name }
        fun org.w3c.dom.Element.word(name: String) = children(name).firstOrNull()?.textContent?.trim().orEmpty()
        val known = HashMap<ModuleComponentIdentifier, org.w3c.dom.Element>()
        fun parent(pom: org.w3c.dom.Element) = pom.children("parent").firstOrNull()?.let { p ->
            org.gradle.internal.component.external.model.DefaultModuleComponentIdentifier.newId(DefaultModuleIdentifier.newId(p.word("groupId"), p.word("artifactId")), p.word("version"))
        }
        val incoming = all.getByName(config).incoming
        val parts = incoming.resolutionResult.allComponents.filter { it.id is ModuleComponentIdentifier }
        var asked: List<ModuleComponentIdentifier> = parts.map { it.id as ModuleComponentIdentifier }
        while (asked.isNotEmpty()) {
            val got = poms(asked); known += got
            asked = got.values.mapNotNull(::parent).filter { it !in known }.distinct()
        }
        fun <T> up(id: ModuleComponentIdentifier, read: (org.w3c.dom.Element) -> T?): T? {
            var at: ModuleComponentIdentifier? = id
            while (at != null) { val pom = known[at] ?: return null; read(pom)?.let { return it }; at = parent(pom) }
            return null
        }
        val files = incoming.artifactView { componentFilter { it is ModuleComponentIdentifier } }.artifacts.artifacts.groupBy { it.id.componentIdentifier }
        val report = parts.sortedBy { it.id.displayName }.map { part ->
            val id = part.id as ModuleComponentIdentifier
            linkedMapOf(
                "group" to id.group, "name" to id.module, "version" to id.version,
                "url" to up(id) { p -> p.word("url").takeIf { it.isNotEmpty() && "\${" !in it } }.orEmpty(),
                "licences" to up(id) { p -> p.children("licenses").firstOrNull()?.children("license")?.map { l -> mapOf("name" to l.word("name").ifEmpty { l.word("url") }, "url" to l.word("url")) }?.takeIf { it.isNotEmpty() } }.orEmpty(),
                "needs" to part.dependencies.filterIsInstance<org.gradle.api.artifacts.result.ResolvedDependencyResult>().filter { !it.isConstraint }.mapNotNull { d -> (d.selected.id as? ModuleComponentIdentifier)?.displayName }.distinct().sorted(),
                "files" to files[id].orEmpty().map { it.file }.distinct().map { f -> mapOf("path" to f.absolutePath,
                    "sha256" to MessageDigest.getInstance("SHA-256").digest(f.readBytes()).joinToString("") { b -> "%02x".format(b) }) },
            )
        }
        val without = parts.map { it.id }.filter { it !in known }
        if (without.isNotEmpty()) logger.warn("$taskName: no POM could be had for ${without.size} parts, so their licences are missing: ${without.joinToString()}")
        out.get().asFile.apply { parentFile.mkdirs() }.writeText(groovy.json.JsonOutput.prettyPrint(groovy.json.JsonOutput.toJson(linkedMapOf("form" to "nebrio-resolved-1", "configuration" to config, "parts" to report))))
    }
}
