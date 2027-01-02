/**
 * Which programs' sign-ins lie open to whatever runs as this user (PROTOCOL §4.4, `atStake.signedIn`): their names, never a path or whose it is.
 *
 * Each row: where the program's own documentation says that it keeps the sign-in, below home (the same sources as list 1 in `names.ts`), and, where
 * that file is there without one too, what stands in it when there is one. A text is looked through here and goes nowhere. By the alphabet.
 */
import * as fs from "node:fs/promises"
import * as path from "node:path"

interface Row {
  program: string
  /** The first of them that is there counts. A last part with a `*` stands for any letters. */
  files: readonly string[]
  says?: RegExp
  /** The variable by which the tool itself is led elsewhere, and what of the first file it stands for. */
  moved?: readonly [variable: string, stands: string]
}

export const SIGN_INS: readonly Row[] = [
  { program: "AWS", files: [".aws/credentials", ".aws/sso/cache/*.json"], moved: ["AWS_SHARED_CREDENTIALS_FILE", ".aws/credentials"] },
  { program: "Azure", files: [".azure/msal_token_cache.json"], moved: ["AZURE_CONFIG_DIR", ".azure"] },
  { program: "Cargo", files: [".cargo/credentials.toml", ".cargo/credentials"], moved: ["CARGO_HOME", ".cargo"] },
  { program: "Cloudflare", files: [".config/.wrangler/config/default.toml", ".wrangler/config/default.toml"] },
  { program: "DigitalOcean", files: [".config/doctl/config.yaml"], says: /^\s*access-token:\s*["']?[^\s"']/m },
  { program: "Docker", files: [".docker/config.json"], says: /"(?:auth|identitytoken)"\s*:\s*"[^"]|"creds(?:Store|Helpers)"/, moved: ["DOCKER_CONFIG", ".docker"] },
  { program: "Fly", files: [".fly/config.yml"], says: /^\s*access_token:\s*["']?[^\s"']/m },
  { program: "Git", files: [".git-credentials", ".config/git/credentials"] },
  { program: "GitHub", files: [".config/gh/hosts.yml"], says: /^\s+(?:oauth_token|user):\s*\S/m, moved: ["GH_CONFIG_DIR", ".config/gh"] },
  { program: "GitLab", files: [".config/glab-cli/config.yml"], says: /^\s+token:\s*(?!null\b)["']?[^\s"']/m, moved: ["GLAB_CONFIG_DIR", ".config/glab-cli"] },
  { program: "Google Cloud", files: [".config/gcloud/credentials.db", ".config/gcloud/application_default_credentials.json"], moved: ["CLOUDSDK_CONFIG", ".config/gcloud"] },
  { program: "Kubernetes", files: [".kube/config"], says: /^\s*(?:- )?(?:client-key|client-key-data|exec|password|token|tokenFile):/m, moved: ["KUBECONFIG", ".kube/config"] },
  { program: "netrc", files: [".netrc"], says: /\bpassword\s+\S/ },
  { program: "npm", files: [".npmrc"], says: /_(?:auth|authToken|password)\s*=\s*\S/ },
  { program: "PyPI", files: [".pypirc"], says: /^\s*password\s*[:=]\s*\S/m },
  { program: "rclone", files: [".config/rclone/rclone.conf"], says: /^\s*(?:pass|secret_access_key|token)\s*=\s*\S/m, moved: ["RCLONE_CONFIG", ".config/rclone/rclone.conf"] },
  { program: "RubyGems", files: [".gem/credentials", ".local/share/gem/credentials"] },
  { program: "SSH", files: [".ssh/id_*"] },
  { program: "Terraform", files: [".terraform.d/credentials.tfrc.json"] },
  { program: "Vault", files: [".vault-token"] },
]

/** A settings file of a tool's: far more than any has. A longer one isn't read, and then it isn't known. */
const TEXT_MOST = 1024 * 1024

/** The names, and whether every place could be looked at. */
export async function signInsOf(home: string, environment: Readonly<Record<string, string | undefined>>): Promise<{ names: string[]; whole: boolean }> {
  let whole = true
  const found = await Promise.all(SIGN_INS.map(async (row) => {
    for (const file of row.files) {
      try {
        if (await lies(placeOf(row, file, home, environment), row.says)) return row.program
      } catch (e) {
        // Not there is known; one that this user can't read lies open to no session of theirs.
        if (!["EACCES", "ENOENT", "ENOTDIR", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "")) whole = false
      }
    }
    return undefined
  }))
  return { names: found.filter((n) => n !== undefined), whole }
}

function placeOf(row: Row, file: string, home: string, environment: Readonly<Record<string, string | undefined>>): string {
  const [variable, stands] = row.moved ?? []
  const to = variable === undefined ? undefined : environment[variable]?.split(path.delimiter)[0]
  if (!to || !path.isAbsolute(to) || (file !== stands && !file.startsWith(`${stands}/`))) return path.join(home, file)
  return path.join(to, file.slice(stands!.length))
}

async function lies(place: string, says: RegExp | undefined): Promise<boolean> {
  if (path.basename(place).includes("*")) {
    const [head, tail] = path.basename(place).split("*") as [string, string]
    return (await fs.readdir(path.dirname(place))).some((n) => n.startsWith(head) && n.endsWith(tail) && !n.endsWith(".pub"))
  }
  const st = await fs.stat(place)
  if (!st.isFile() || st.size === 0) return false
  if (says === undefined) return true
  if (st.size > TEXT_MOST) throw new Error("too long")
  return says.test(await fs.readFile(place, "utf8"))
}
