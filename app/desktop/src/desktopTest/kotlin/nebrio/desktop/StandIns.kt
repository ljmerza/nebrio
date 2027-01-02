package nebrio.desktop

import java.io.File
import java.nio.file.Files

/**
 * Bash scripts in place of the system's own programs, in a folder that lives as long as the test. `<state>/<name>.mode`
 * says how one behaves: as the real one, failing, never ending, or telling what isn't so. What it was called with lies
 * in `<state>/<name>.calls`, what it was fed in `<state>/<name>.stdin`. [programs] knows no other folder, so nothing
 * real is ever started.
 */
class Substitutes : AutoCloseable {
    val root: File = Files.createTempDirectory("nebrio-desktop-test").toFile()
    val bin = File(root, "bin").apply { mkdirs() }
    val state = File(root, "state").apply { mkdirs() }

    fun programs(system: SystemKind = SystemKind.Linux, timeout: Long = 5_000) =
        Programs(listOf(bin), system, mapOf("STANDIN_STATE" to state.absolutePath, "PATH" to "/usr/bin:/bin"), timeout)

    /** A stand-in [name] running [body] (bash), after the common head (state, mode, calls). */
    fun script(name: String, body: String): File {
        val f = File(bin, name)
        f.writeText("#!/bin/bash\nPATH=/usr/bin:/bin\nS=\"\$STANDIN_STATE\"\nmode=\$(cat \"\$S/$name.mode\" 2>/dev/null || echo ok)\n" +
            "printf '%s\\n' \"\$*\" >> \"\$S/$name.calls\"\n$body\n")
        f.setExecutable(true)
        return f
    }

    fun mode(name: String, mode: String) = File(state, "$name.mode").writeText(mode)
    fun calls(name: String): List<String> = File(state, "$name.calls").takeIf { it.exists() }?.readLines() ?: emptyList()
    fun stdin(name: String): String = File(state, "$name.stdin").takeIf { it.exists() }?.readText() ?: ""
    /** Everything the stand-ins were given as arguments, all together. */
    fun allArguments(): String = state.listFiles()!!.filter { it.name.endsWith(".calls") }.joinToString("\n") { it.readText() }

    /** `secret-tool`, keeping entries as files. Modes: ok, locked, nodaemon, hang, lie (keeps something else), garble (reads back garbage). */
    fun secretTool() = script("secret-tool", """
        op=${'$'}1; shift
        args=(); for a in "${'$'}@"; do case "${'$'}a" in --label=*) ;; *) args+=("${'$'}a");; esac; done
        f="${'$'}S/kc_$(printf '%s_' "${'$'}{args[@]}" | tr -c 'A-Za-z0-9_' '_')"
        case "${'$'}mode" in
          hang) sleep 600; exit 0;;
          nodaemon) echo "secret-tool: The name org.freedesktop.secrets was not provided by any .service files" >&2; exit 1;;
          locked)
            if [ "${'$'}op" = search ] && [ -f "${'$'}f" ]; then echo "[/org/freedesktop/secrets/collection/login/1]"; echo "attribute.service = ${'$'}{args[1]}"; echo "attribute.account = ${'$'}{args[3]}"; exit 0; fi
            if [ "${'$'}op" = store ]; then cat > /dev/null; echo "secret-tool: Cannot create an item in a locked collection" >&2; exit 1; fi
            exit 1;;
        esac
        case "${'$'}op" in
          store) cat > "${'$'}f"; cp "${'$'}f" "${'$'}S/secret-tool.stdin"; if [ "${'$'}mode" = lie ]; then echo "nb1.AAAA.0000000000000000" > "${'$'}f"; fi; exit 0;;
          lookup) [ -f "${'$'}f" ] || exit 1; if [ "${'$'}mode" = garble ]; then echo "not what was kept"; else cat "${'$'}f"; fi; exit 0;;
          search) if [ -f "${'$'}f" ]; then echo "[/1]"; echo "attribute.account = ${'$'}{args[3]}"; fi; exit 0;;
          clear) rm -f "${'$'}f"; exit 0;;
        esac
        exit 2
    """.trimIndent())

    /** macOS `security`: find/delete by arguments, `-i` reading `add-generic-password` from stdin. Modes: ok, locked, putaway (its question answered with Cancel), hang, quietfail. */
    fun security() = script("security", """
        case "${'$'}mode" in
          hang) sleep 600; exit 0;;
          locked) cat > /dev/null; echo "security: SecKeychainSearchCopyNext: User interaction is not allowed." >&2; exit 36;;
          putaway) cat > /dev/null; exit 128;;
        esac
        acct=""; svc=""; prev=""
        if [ "${'$'}1" = "-i" ]; then
          line=$(cat); printf '%s' "${'$'}line" > "${'$'}S/security.stdin"
          if [ "${'$'}mode" = quietfail ]; then echo "security: SecKeychainItemCreateFromContent: The user name or passphrase you entered is not correct." >&2; exit 0; fi
          eval "set -- ${'$'}line"
        fi
        op=${'$'}1; shift
        while [ ${'$'}# -gt 0 ]; do case "${'$'}1" in -s) svc=${'$'}2; shift;; -a) acct=${'$'}2; shift;; -l) shift;; -w) val=${'$'}2; [ -n "${'$'}val" ] && shift;; esac; shift; done
        f="${'$'}S/mac_${'$'}{svc}_$(printf '%s' "${'$'}acct" | tr -c 'A-Za-z0-9_' '_')"
        case "${'$'}op" in
          add-generic-password) printf '%s' "${'$'}val" > "${'$'}f"; exit 0;;
          find-generic-password) [ -f "${'$'}f" ] || { echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2; exit 44; }; cat "${'$'}f"; echo; exit 0;;
          delete-generic-password) [ -f "${'$'}f" ] || exit 44; rm -f "${'$'}f"; exit 0;;
        esac
        exit 2
    """.trimIndent())

    /** Windows `powershell` reading the one line from stdin, decoding the script and answering as it would. Modes: ok, hang, error, lie. */
    fun powershell() = script("powershell", """
        line=$(cat); printf '%s' "${'$'}line" > "${'$'}S/powershell.stdin"
        [ "${'$'}mode" = hang ] && { sleep 600; exit 0; }
        inner=$(printf '%s' "${'$'}line" | sed -n "s/.*FromBase64String('\([^']*\)').*/\1/p")
        script=$(printf '%s' "${'$'}inner" | base64 -d)
        printf '%s' "${'$'}script" > "${'$'}S/powershell.script"
        t=$(printf '%s\n' "${'$'}script" | sed -n "s/^\${'$'}t = .*FromBase64String('\([^']*\)').*/\1/p" | base64 -d)
        v=$(printf '%s\n' "${'$'}script" | sed -n "s/^\${'$'}v = .*FromBase64String('\([^']*\)').*/\1/p" | base64 -d)
        op=$(printf '%s\n' "${'$'}script" | sed -n "s/^switch ('\([a-z]*\)').*/\1/p")
        [ "${'$'}mode" = error ] && { echo "NB-ERR 1312"; exit 0; }
        f="${'$'}S/win_$(printf '%s' "${'$'}t" | tr -c 'A-Za-z0-9_' '_')"
        case "${'$'}op" in
          write) printf '%s' "${'$'}v" > "${'$'}f"; echo "NB-OK "; exit 0;;
          read) [ -f "${'$'}f" ] || { echo "NB-NOTFOUND"; exit 0; }; if [ "${'$'}mode" = lie ]; then echo "NB-OK ###"; else echo "NB-OK $(base64 -w0 < "${'$'}f")"; fi; exit 0;;
          remove) [ -f "${'$'}f" ] || { echo "NB-NOTFOUND"; exit 0; }; rm -f "${'$'}f"; echo "NB-OK "; exit 0;;
        esac
        echo "nothing understood" >&2; exit 3
    """.trimIndent())

    override fun close() { root.deleteRecursively() }
}
