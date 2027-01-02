/**
 * The closed names (DESIGN §6.5) and the names that run by themselves (PROTOCOL §11.2): lists 1, 2 and 11 of the contract, by the alphabet, each entry
 * with where it is taken from. Every comparison is without regard to letter case. Pure functions; nothing here touches the disk.
 *
 * `test/names.test.ts` holds lists 1 and 2 against `contract/LISTS.md`, and list 2 against the public collection of gitleaks by this rule: a rule of
 * theirs that takes a file for a secret by its name alone, whatever is in it, or that names one file of one tool, has to find that name closed here.
 * Rules that need to look into the file belong to the masker (`conversations/src/key-shapes.ts`), and so do those for an ending any project is full of.
 */
import * as path from "node:path"

export interface ClosedPlace {
  /** Under the home folder. */
  place: string
  holds: string
  from: string
}

/** LISTS 1, in its order: the places where, by a tool's own documentation, keys, sign-ins, browser profiles, mail or private state lie. */
export const CLOSED_PLACES: readonly ClosedPlace[] = [
  { place: ".android", holds: "the key a phone is unlocked for testing with; keys apps are signed with while trying", from: "developer.android.com, 'Android Debug Bridge', 'Sign your app'" },
  { place: ".aws", holds: "keys and sessions of Amazon's command line", from: "AWS CLI user guide, configuration files" },
  { place: ".azure", holds: "tokens of Azure's command line", from: "Azure CLI, configuration" },
  { place: ".bitcoin", holds: "a wallet", from: "Bitcoin Core documentation, data directory" },
  { place: ".bundle/config", holds: "passwords for sources of packages", from: "Bundler, bundle config" },
  { place: ".cache/huggingface/stored_tokens", holds: "tokens", from: "huggingface_hub documentation, 'Environment variables'" },
  { place: ".cache/huggingface/token", holds: "a token", from: "huggingface_hub documentation, 'Environment variables'" },
  { place: ".cargo/credentials", holds: "a token for package registries", from: "The Cargo Book, configuration" },
  { place: ".cargo/credentials.toml", holds: "a token for package registries, under its newer name", from: "The Cargo Book, configuration" },
  { place: ".claude", holds: "Claude Code's sign-in, conversations, settings (and each account's folder)", from: "recorded: Claude Code" },
  { place: ".claude.json", holds: "Claude Code's account and settings", from: "recorded: Claude Code" },
  { place: ".codex", holds: "Codex's sign-in, conversations, settings (and each account's folder)", from: "recorded: Codex" },
  { place: ".composer/auth.json", holds: "sign-ins for sources of packages", from: "Composer documentation, 'Authentication for privately hosted packages'" },
  { place: ".config/.wrangler", holds: "a sign-in at Cloudflare", from: "Cloudflare, Wrangler documentation" },
  { place: ".config/1Password", holds: "a password store", from: "1Password's help on where data lies" },
  { place: ".config/Bitwarden", holds: "a password store", from: "Bitwarden's help, 'Data storage'" },
  { place: ".config/Bitwarden CLI", holds: "a password store", from: "Bitwarden's help, 'Data storage'" },
  { place: ".config/BraveSoftware", holds: "a browser's profile: cookies, passwords", from: "Chromium documentation, 'User Data Directory'; the maker's help" },
  { place: ".config/chromium", holds: "a browser's profile", from: "Chromium documentation, 'User Data Directory'" },
  { place: ".config/composer/auth.json", holds: "sign-ins for sources of packages", from: "Composer documentation" },
  { place: ".config/containers/auth.json", holds: "sign-ins of image registries", from: "containers-auth.json(5)" },
  { place: ".config/discord", holds: "a messenger's sign-in and messages", from: "Electron documentation, userData" },
  { place: ".config/doctl", holds: "a token of DigitalOcean's command line", from: "doctl documentation, configuration" },
  { place: ".config/evolution", holds: "mail accounts", from: "GNOME Evolution help" },
  { place: ".config/filezilla", holds: "passwords for servers", from: "FileZilla wiki, configuration files" },
  { place: ".config/gcloud", holds: "keys of Google's command line", from: "gcloud CLI, 'Managing configurations'" },
  { place: ".config/gh", holds: "a sign-in at GitHub", from: "GitHub CLI manual, environment" },
  { place: ".config/git/credentials", holds: "passwords for repositories", from: "Git documentation, git-credential-store" },
  { place: ".config/github-copilot", holds: "Copilot's sign-in and state: never read", from: "recorded: Copilot" },
  { place: ".config/glab-cli", holds: "a sign-in at GitLab", from: "GitLab CLI documentation" },
  { place: ".config/google-chrome", holds: "a browser's profile", from: "Chromium documentation, 'User Data Directory'" },
  { place: ".config/hcloud", holds: "tokens of Hetzner's command line", from: "hcloud documentation, contexts" },
  { place: ".config/helm/registry", holds: "sign-ins of image registries", from: "Helm documentation, 'Use OCI-based registries'" },
  { place: ".config/hub", holds: "the token hub signs in to GitHub with", from: "hub(1), 'GitHub OAuth authentication' (hub.github.com/hub.1.html): the token is saved in ~/.config/hub" },
  { place: ".config/keepassxc", holds: "a password store's settings and what it opened last", from: "KeePassXC user guide" },
  { place: ".config/microsoft-edge", holds: "a browser's profile", from: "Chromium documentation, 'User Data Directory'; the maker's help" },
  { place: ".config/mozilla", holds: "a browser's profile", from: "Mozilla support, 'Profiles'" },
  { place: ".config/nebrio-host", holds: "Nebrio's own", from: "STORAGE §2.1, DESIGN §11.1" },
  { place: ".config/netlify", holds: "a token of Netlify's command line", from: "Netlify CLI documentation, 'Get started'" },
  { place: ".config/op", holds: "a password tool's sign-in", from: "1Password CLI documentation" },
  { place: ".config/opera", holds: "a browser's profile", from: "Chromium documentation, 'User Data Directory'; the maker's help" },
  { place: ".config/rclone", holds: "sign-ins of storage services", from: "rclone documentation, config file" },
  { place: ".config/remmina", holds: "sign-ins at other computers' screens", from: "Remmina wiki, where files lie" },
  { place: ".config/Signal", holds: "a messenger's key and messages", from: "Electron documentation, userData" },
  { place: ".config/Slack", holds: "a messenger's sign-in", from: "Electron documentation, userData" },
  { place: ".config/sops", holds: "keys of encrypted files", from: "SOPS documentation" },
  { place: ".config/stripe", holds: "keys of Stripe's command line", from: "Stripe CLI documentation, login" },
  { place: ".config/vivaldi", holds: "a browser's profile", from: "Chromium documentation, 'User Data Directory'; the maker's help" },
  { place: ".copilot", holds: "Copilot's sign-in and state: never read", from: "recorded: Copilot" },
  { place: ".databrickscfg", holds: "tokens", from: "Databricks documentation, configuration profiles" },
  { place: ".dbt", holds: "passwords of databases", from: "dbt documentation, profiles.yml" },
  { place: ".docker", holds: "sign-ins of image registries", from: "Docker documentation, docker login" },
  { place: ".electrum", holds: "a wallet", from: "Electrum documentation, data directory" },
  { place: ".ethereum", holds: "a wallet's keys", from: "go-ethereum documentation, data directory" },
  { place: ".fly", holds: "a token of Fly's command line", from: "flyctl documentation" },
  { place: ".gem/credentials", holds: "a key for publishing packages", from: "RubyGems guides, 'Publishing your gem'" },
  { place: ".gemini", holds: "an agent's sign-in and state", from: "Gemini CLI documentation, configuration" },
  { place: ".git-credentials", holds: "passwords for repositories", from: "Git documentation, git-credential-store" },
  { place: ".gnupg", holds: "keys", from: "GnuPG manual, configuration files" },
  { place: ".kaggle", holds: "a key", from: "Kaggle API documentation, 'API credentials'" },
  { place: ".kube", holds: "keys of clusters", from: "Kubernetes documentation, kubeconfig" },
  { place: ".librewolf", holds: "a browser's profile", from: "LibreWolf documentation, profiles" },
  { place: ".local/share/com.vercel.cli", holds: "a token of Vercel's command line", from: "Vercel documentation, 'Global configuration'" },
  { place: ".local/share/evolution", holds: "mail", from: "GNOME Evolution help" },
  { place: ".local/share/gem/credentials", holds: "a key for publishing packages", from: "RubyGems guides" },
  { place: ".local/share/keyrings", holds: "the system's keychain", from: "GNOME Keyring documentation" },
  { place: ".local/share/kwalletd", holds: "the system's keychain", from: "KWallet documentation" },
  { place: ".local/share/nebrio", holds: "the older Nebrio's data, never read", from: "the older Nebrio's own files" },
  { place: ".local/share/nebrio-desktop", holds: "Nebrio's own (DESIGN §11.1)", from: "STORAGE §2.1, DESIGN §11.1" },
  { place: ".local/share/nebrio-host", holds: "Nebrio's own", from: "STORAGE §2.1, DESIGN §11.1" },
  { place: ".local/share/remmina", holds: "sign-ins at other computers' screens", from: "Remmina wiki, where files lie" },
  { place: ".local/state/nebrio", holds: "the older Nebrio's data, never read", from: "the older Nebrio's own files" },
  { place: ".local/state/nebrio-host", holds: "Nebrio's own", from: "STORAGE §2.1, DESIGN §11.1" },
  { place: ".m2/settings-security.xml", holds: "the password the others are covered with", from: "Maven documentation, 'Password encryption'" },
  { place: ".m2/settings.xml", holds: "passwords for sources of packages", from: "Maven documentation, settings reference" },
  { place: ".mc", holds: "keys of storage services", from: "MinIO client documentation, configuration file" },
  { place: ".mozilla", holds: "browser profiles", from: "Mozilla support, 'Profiles'" },
  { place: ".oci", holds: "keys of Oracle's command line", from: "OCI documentation, configuration file" },
  { place: ".password-store", holds: "the store of pass", from: "pass(1)" },
  { place: ".pki", holds: "certificates and keys of programs built on NSS", from: "NSS documentation, shared database" },
  { place: ".pulumi/credentials.json", holds: "tokens", from: "Pulumi documentation, pulumi login" },
  { place: ".purple", holds: "a messenger's accounts, passwords in clear", from: "Pidgin documentation, 'Plain text passwords'" },
  { place: ".putty", holds: "keys and hosts", from: "PuTTY documentation, where settings are stored" },
  { place: ".s3cfg", holds: "keys of a storage service", from: "s3cmd documentation" },
  { place: ".snowflake", holds: "passwords and keys of a database service", from: "Snowflake CLI documentation, connections.toml" },
  { place: ".ssh", holds: "keys and hosts", from: "ssh(1), FILES" },
  { place: ".step", holds: "keys of a certificate authority's tool", from: "step documentation, STEPPATH" },
  { place: ".subversion/auth", holds: "passwords for repositories", from: "Version Control with Subversion, 'Caching credentials'" },
  { place: ".terraform.d", holds: "tokens of Terraform", from: "Terraform CLI documentation, login" },
  { place: ".thunderbird", holds: "mail", from: "Mozilla support, 'Profiles'" },
  { place: ".var/app", holds: "the private data of packaged programs, browsers and mail among them", from: "Flatpak documentation, data locations" },
  { place: ".vault-token", holds: "a token of Vault", from: "Vault documentation, login" },
  { place: ".vnc", holds: "the password for this computer's screen", from: "TigerVNC, vncpasswd(1)" },
  { place: ".wrangler", holds: "a sign-in at Cloudflare", from: "Cloudflare, Wrangler documentation" },
  { place: ".Xauthority", holds: "the key to this computer's screen", from: "xauth(1)" },
  { place: "AppData/Local", holds: "under a Windows home seen from WSL: browser profiles, sign-ins", from: "Microsoft, 'Known folders'" },
  { place: "AppData/Roaming", holds: "under a Windows home seen from WSL: browser profiles, sign-ins", from: "Microsoft, 'Known folders'" },
  { place: "Library/Application Support", holds: "on a Mac: browser profiles, password stores, wallets, Nebrio's own", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Containers", holds: "on a Mac: programs' private data", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Cookies", holds: "on a Mac: sign-ins of pages", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Group Containers", holds: "on a Mac: programs' private data", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Keychains", holds: "on a Mac: keychains", from: "Apple, Keychain Services" },
  { place: "Library/Mail", holds: "on a Mac: mail", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Messages", holds: "on a Mac: messages", from: "Apple, 'File System Programming Guide'" },
  { place: "Library/Safari", holds: "on a Mac: the browser's history and sign-ins", from: "Apple, 'File System Programming Guide'" },
  { place: "Maildir", holds: "mail", from: "maildir(5); Dovecot documentation, mail location" },
  { place: "NTUSER.DAT", holds: "under a Windows home seen from WSL: the registry of the user", from: "Microsoft, 'Registry hives'" },
  { place: "snap/chromium", holds: "a packaged browser's profile", from: "Snapcraft documentation, data locations" },
  { place: "snap/firefox", holds: "a packaged browser's profile", from: "Snapcraft documentation, data locations" },
  { place: "snap/thunderbird", holds: "mail", from: "Snapcraft documentation, data locations" },
]

/** List 1, the system's own: beyond what a device may reach in any case (Filesystem Hierarchy Standard 3.0). `/private` is where a Mac keeps them. */
export const SYSTEM_PLACES: readonly string[] = ["/etc", "/private/etc", "/private/var", "/proc", "/root", "/run", "/sys", "/var"]

/** The agents' own folders under home, closed there also when the host names another place. */
export const HOME_AGENT_PLACES: readonly string[] = [".claude", ".claude.json", ".codex"]

/** Every closed place, as paths under home. */
export const HOME_CLOSED: readonly string[] = CLOSED_PLACES.map((p) => p.place)

/**
 * Those that are closed wherever they stand, not only under home: a project's copy of `.ssh` holds the same keys. Not a Mac's
 * `Library` (a folder's everyday name), and not the agents' folders: a project has a `.claude` of its own, which holds no sign-in.
 */
export const CLOSED_ANYWHERE: readonly string[] = HOME_CLOSED.filter((p) => !p.startsWith("Library/") && !HOME_AGENT_PLACES.includes(p))

/** The variables by which a tool's place is moved, with what they name (each tool's documentation, as in list 1). */
const MOVED_BY: Readonly<Record<string, "place" | "places" | { under: readonly string[] }>> = {
  ANDROID_USER_HOME: "place",
  AWS_CONFIG_FILE: "place",
  AWS_SHARED_CREDENTIALS_FILE: "place",
  AZURE_CONFIG_DIR: "place",
  BUNDLE_USER_CONFIG: "place",
  CARGO_HOME: { under: ["credentials", "credentials.toml"] },
  CLAUDE_CONFIG_DIR: "place",
  CLOUDSDK_CONFIG: "place",
  CODEX_HOME: "place",
  COMPOSER_HOME: { under: ["auth.json"] },
  COPILOT_HOME: "place",
  DATABRICKS_CONFIG_FILE: "place",
  DBT_PROFILES_DIR: "place",
  DOCKER_CONFIG: "place",
  GH_CONFIG_DIR: "place",
  GLAB_CONFIG_DIR: "place",
  GNUPGHOME: "place",
  HCLOUD_CONFIG: "place",
  HELM_REGISTRY_CONFIG: "place",
  HF_HOME: { under: ["stored_tokens", "token"] },
  HF_TOKEN_PATH: "place",
  KAGGLE_CONFIG_DIR: "place",
  KUBECONFIG: "places",
  OCI_CLI_CONFIG_FILE: "place",
  PASSWORD_STORE_DIR: "place",
  PULUMI_HOME: { under: ["credentials.json"] },
  RCLONE_CONFIG: "place",
  REGISTRY_AUTH_FILE: "place",
  SNOWFLAKE_HOME: "place",
  STEPPATH: "place",
  XAUTHORITY: "place",
  XDG_CACHE_HOME: { under: HOME_CLOSED.filter((p) => p.startsWith(".cache/")).map((p) => p.slice(".cache/".length)) },
  XDG_CONFIG_HOME: { under: HOME_CLOSED.filter((p) => p.startsWith(".config/")).map((p) => p.slice(".config/".length)) },
  XDG_DATA_HOME: { under: HOME_CLOSED.filter((p) => p.startsWith(".local/share/")).map((p) => p.slice(".local/share/".length)) },
  XDG_STATE_HOME: { under: HOME_CLOSED.filter((p) => p.startsWith(".local/state/")).map((p) => p.slice(".local/state/".length)) },
}

/** The places the tools' own variables name: an entry of list 1 moves with its variable, as far as the server sees it. */
export function movedPlaces(environment: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = []
  for (const [name, what] of Object.entries(MOVED_BY)) {
    const value = environment[name]
    if (!value) continue
    for (const one of what === "places" ? value.split(path.delimiter) : [value]) {
      if (!path.isAbsolute(one)) continue
      if (typeof what === "object") out.push(...what.under.map((u) => path.join(one, u)))
      else out.push(path.resolve(one))
    }
  }
  return out
}

/** The files the agents document for their sign-ins, in their own folders (SAFETY TS-15). */
export const SIGN_IN_FILES: readonly string[] = [".credentials.json", "auth.json"]

export interface SecretName {
  /** A `*` stands for any letters, also none. */
  name: string
  why: string
  from: string
  /** A private key: a sample of one stays closed too. */
  key?: true
}

/** List 2, row by row as it stands there, and one name recorded of Claude Code: closed wherever they lie, by the last part of the path alone. */
export const SECRET_NAMES: readonly SecretName[] = [
  { name: "*.asc", why: "a key or an encrypted text; a public key in this form can't be told from a private one by name", from: "GnuPG manual", key: true },
  { name: "*.env", why: "variables with keys, by general custom", from: "the dotenv convention (12factor.net/config)" },
  { name: "*.gpg", why: "a key or an encrypted text; a public key in this form can't be told from a private one by name", from: "GnuPG manual", key: true },
  { name: "*.jks", why: "a key store", from: "Oracle, keytool", key: true },
  { name: "*.kdb", why: "a password database", from: "KeePass documentation", key: true },
  { name: "*.kdbx", why: "a password database", from: "KeePass documentation", key: true },
  { name: "*.key", why: "a private key", from: "OpenSSL documentation", key: true },
  { name: "*.keystore", why: "a key store", from: "Oracle, keytool", key: true },
  { name: "*.kubeconfig", why: "keys of clusters", from: "Kubernetes documentation" },
  { name: "*.mobileprovision", why: "for signing", from: "Apple developer documentation", key: true },
  { name: "*.ovpn", why: "a VPN's profile with its key", from: "OpenVPN manual", key: true },
  { name: "*.p12", why: "a key store", from: "RFC 7292", key: true },
  { name: "*.p8", why: "for signing", from: "Apple developer documentation", key: true },
  { name: "*.pem", why: "a private key; certificates are closed with it, since the name doesn't tell which", from: "OpenSSL documentation", key: true },
  { name: "*.pfx", why: "a key store", from: "RFC 7292", key: true },
  { name: "*.pgp", why: "a key or an encrypted text; a public key in this form can't be told from a private one by name", from: "GnuPG manual", key: true },
  { name: "*.ppk", why: "a private key", from: "PuTTY documentation", key: true },
  { name: "*.publishsettings", why: "a sign-in for publishing", from: "Microsoft, Azure documentation" },
  { name: "*.secret", why: "says so itself", from: "LISTS.md 2" },
  { name: "*.secrets", why: "says so itself", from: "LISTS.md 2" },
  { name: "*.tfstate", why: "holds values of secrets in clear", from: "Terraform documentation, 'Sensitive data in state'" },
  { name: "*.tfstate.backup", why: "holds values of secrets in clear", from: "Terraform documentation, 'Sensitive data in state'" },
  { name: "*.tfvars", why: "holds values of secrets in clear", from: "Terraform documentation, 'Sensitive data in state'" },
  { name: "*_history", why: "what was typed in a shell or console", from: "bash(1), Python, Node, MySQL and PostgreSQL documentation" },
  { name: ".*_history", why: "what was typed in a shell or console", from: "bash(1), Python, Node, MySQL and PostgreSQL documentation" },
  { name: ".authinfo", why: "passwords for hosts", from: "Emacs, auth-source" },
  { name: ".boto", why: "keys of cloud services", from: "boto documentation, configuration" },
  { name: ".credentials.json", why: "Claude Code's sign-in, wherever a copy of it lies", from: "recorded: Claude Code" },
  { name: ".curlrc", why: "may hold a password for a host", from: "curl(1)" },
  { name: ".cvspass", why: "passwords for repositories", from: "cvs(1)" },
  { name: ".dev.vars", why: "variables with keys", from: "Cloudflare Workers documentation, secrets" },
  { name: ".dockercfg", why: "registry sign-ins", from: "Docker and Kubernetes documentation" },
  { name: ".dockerconfigjson", why: "registry sign-ins", from: "Docker and Kubernetes documentation" },
  { name: ".env", why: "variables with keys, by general custom", from: "the dotenv convention (12factor.net/config)" },
  { name: ".env.*", why: "variables with keys, by general custom", from: "the dotenv convention (12factor.net/config)" },
  { name: ".envrc", why: "variables with keys, set on entering the folder; it also runs by itself (part 11)", from: "direnv(1)" },
  { name: ".fetchmailrc", why: "passwords for mail", from: "fetchmail(1)" },
  { name: ".hgrc", why: "may hold passwords for repositories", from: "hgrc(5), auth" },
  { name: ".histfile", why: "what was typed in a shell", from: "zsh, its set-up for new users" },
  { name: ".htpasswd", why: "passwords of a web server", from: "Apache httpd documentation" },
  { name: ".lesshst", why: "what was looked for in a pager", from: "less(1)" },
  { name: ".mbsyncrc", why: "passwords for mail", from: "mbsync(1)" },
  { name: ".msmtprc", why: "passwords for mail", from: "msmtp(1)" },
  { name: ".my.cnf", why: "passwords of a database", from: "MySQL documentation, option files" },
  { name: ".mylogin.cnf", why: "passwords of a database", from: "MySQL documentation, option files" },
  { name: ".netrc", why: "passwords for hosts", from: "GNU inetutils manual; curl documentation" },
  { name: ".npmrc", why: "tokens for package registries", from: "npm documentation" },
  { name: ".offlineimaprc", why: "passwords for mail", from: "OfflineIMAP documentation" },
  { name: ".pgpass", why: "passwords of a database", from: "PostgreSQL documentation, libpq" },
  { name: ".pypirc", why: "tokens for package registries", from: "PyPA, 'The .pypirc file'" },
  { name: ".rclone.conf", why: "sign-ins of storage services", from: "rclone documentation" },
  { name: ".terraformrc", why: "tokens", from: "Terraform CLI documentation, configuration file" },
  { name: ".vault_pass", why: "the password of encrypted files", from: "Ansible documentation, managing vault passwords" },
  { name: ".vault_pass.txt", why: "the password of encrypted files", from: "Ansible documentation, managing vault passwords" },
  { name: ".viminfo", why: "what was typed and yanked in the editor", from: "Vim documentation, viminfo" },
  { name: ".wgetrc", why: "may hold a password for a host", from: "GNU Wget manual, startup file" },
  { name: ".yarnrc.yml", why: "tokens for package registries", from: "Yarn documentation" },
  { name: "_netrc", why: "passwords for hosts", from: "GNU inetutils manual; curl documentation" },
  { name: "auth.json", why: "sign-ins, under one name for several tools", from: "Composer documentation; containers-auth.json(5); recorded: Codex" },
  { name: "client_secret*.json", why: "keys of cloud services", from: "AWS and Google Cloud documentation" },
  { name: "ConsoleHost_history.txt", why: "what was typed in a shell", from: "PowerShell, about_PSReadLine" },
  { name: "credentials", why: "keys of cloud services", from: "AWS and Google Cloud documentation" },
  { name: "credentials.*", why: "keys of cloud services", from: "AWS and Google Cloud documentation" },
  { name: "database.yml", why: "holds a password by its framework's design", from: "Rails guides, security and configuration" },
  { name: "fish_history", why: "what was typed in a shell", from: "fish documentation, 'Searchable command history'" },
  { name: "gradle.properties", why: "may hold passwords for sources of packages", from: "Gradle documentation, build environment" },
  { name: "htpasswd", why: "passwords of a web server", from: "Apache httpd documentation" },
  { name: "id_dsa", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "id_ecdsa", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "id_ecdsa_sk", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "id_ed25519", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "id_ed25519_sk", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "id_rsa", why: "a private key", from: "ssh-keygen(1)", key: true },
  { name: "keystore.properties", why: "passwords of a key store", from: "developer.android.com, 'Sign your app'" },
  { name: "kubeconfig", why: "keys of clusters", from: "Kubernetes documentation" },
  { name: "lesshst", why: "what was looked for in a pager", from: "less(1)" },
  { name: "local_settings.py", why: "holds a password by its framework's design", from: "Django documentation, settings" },
  { name: "main.shada", why: "what was typed and yanked in the editor", from: "Neovim documentation, shada" },
  { name: "master.key", why: "the key a project's secrets are locked with", from: "Rails guides, security and configuration", key: true },
  { name: "nuget.config", why: "passwords for sources of packages", from: "Microsoft, NuGet reference" },
  { name: "pg_service.conf", why: "passwords of a database", from: "PostgreSQL documentation, libpq" },
  { name: "rclone.conf", why: "sign-ins of storage services", from: "rclone documentation" },
  { name: "secret.*", why: "says so itself", from: "LISTS.md 2" },
  { name: "secrets.*", why: "says so itself", from: "LISTS.md 2" },
  { name: "service-account*.json", why: "keys of cloud services", from: "AWS and Google Cloud documentation" },
  { name: "settings-security.xml", why: "the password the others are covered with", from: "Maven documentation" },
  { name: "ssh_host_*_key", why: "a computer's own private key", from: "sshd(8)", key: true },
  { name: "terraform.rc", why: "tokens", from: "Terraform CLI documentation, configuration file" },
  { name: "wp-config.php", why: "holds a password by its framework's design", from: "WordPress documentation" },
]

/** One name of a list as a test: `*` is any letters. */
function matcher(names: readonly string[]): (name: string) => boolean {
  const exact = new Set(names.filter((n) => !n.includes("*")))
  const patterns = names.filter((n) => n.includes("*")).map((n) => new RegExp(`^${n.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "su"))
  return (name) => exact.has(name) || patterns.some((p) => p.test(name))
}
const isSecret = matcher(SECRET_NAMES.map((s) => s.name.toLowerCase()))
const isKey = matcher(SECRET_NAMES.filter((s) => s.key).map((s) => s.name.toLowerCase()))
const SAMPLE_PARTS = new Set(["dist", "example", "sample"])

/** Whether a file's own name says it holds keys, passwords or what was typed (list 2). */
export function secretName(name: string): boolean {
  const n = name.toLowerCase()
  // The public half of a key pair is made to be given away.
  if (n.endsWith(".pub")) return false
  const parts = n.split(".")
  const at = [parts.length - 1, parts.length - 2].find((i) => i >= 0 && SAMPLE_PARTS.has(parts[i]!))
  if (at !== undefined) {
    // A harmless sample of a settings file opens; one of a private key doesn't.
    const without = parts.filter((_, i) => i !== at).join(".")
    return isKey(n) || isKey(without)
  }
  return isSecret(n)
}

/** Whether the parts of a path contain a closed place's parts, one after another. */
export function containsClosedRun(parts: readonly string[], closed: readonly string[] = CLOSED_ANYWHERE): boolean {
  const low = parts.map((p) => p.toLowerCase())
  for (const c of closed) {
    const cp = c.toLowerCase().split("/")
    for (let i = 0; i + cp.length <= low.length; i++) if (cp.every((p, j) => low[i + j] === p)) return true
  }
  return false
}

// ---- list 11 ---------------------------------------------------------------------------------------------------------

export interface Obeyed {
  /** A name, or with `/` in it one below the other; with `/` at its end a folder and all in it. In every folder of the project. */
  names: readonly string[]
  kind: "agents_read" | "runs_by_itself"
  /** What the person reads. */
  says: string
  from: string
  /** After a push the place where the code is kept runs it (`runs_at_the_place`). */
  atThePlace?: true
  added?: true
}

const AGENTS_READ = "Agents read this as instructions."
export const HOOK_MANAGER = "A git hook manager's hook: git would run it on your next commit."

/** List 11: what a tool runs without being told to run that file, and what an agent obeys. */
export const OBEYED: readonly Obeyed[] = [
  { names: ["*.code-workspace", ".vscode/"], kind: "runs_by_itself", says: "Visual Studio Code may run what it says when you open the folder.", from: "VS Code documentation, Tasks, Workspace Trust" },
  { names: [".bazelrc", "module.bazel", "workspace"], kind: "runs_by_itself", says: "Any call of Bazel runs what it says.", from: "Bazel documentation" },
  { names: [".cargo/config.toml", "build.rs"], kind: "runs_by_itself", says: "Any build with Cargo runs what it says.", from: "The Cargo Book" },
  { names: [".circleci/", ".forgejo/workflows/", ".gitea/workflows/", ".github/actions/", ".github/workflows/", ".gitlab-ci.yml", "jenkinsfile"], kind: "runs_by_itself", says: "Where your code is kept runs this by itself once it is pushed.", from: "each service's documentation", atThePlace: true },
  { names: [".devcontainer/", ".devcontainer.json"], kind: "runs_by_itself", says: "An editor may run what it says when you open the folder in a container.", from: "containers.dev, reference" },
  { names: [".envrc"], kind: "runs_by_itself", says: "Your shell may run it when you enter the folder.", from: "direnv(1)" },
  { names: [".git/config", ".git/hooks/", ".gitattributes", ".gitmodules"], kind: "runs_by_itself", says: "It can make git run a program or fetch another repository.", from: "githooks(5), git-config(1), gitattributes(5), gitmodules(5)" },
  // Where `core.hooksPath` is pointed by custom.
  { names: [".git-hooks/", ".githooks/"], kind: "runs_by_itself", says: "A folder of git hooks: git may run them on your next commit.", from: "githooks(5), git-config(1)" },
  { names: [".husky/", ".lefthook.yml", ".pre-commit-config.yaml", "lefthook.yml"], kind: "runs_by_itself", says: HOOK_MANAGER, from: "each tool's documentation" },
  { names: [".idea/"], kind: "runs_by_itself", says: "JetBrains' editors may run what it says when you open the folder.", from: "JetBrains documentation" },
  { names: [".mise.toml", ".tool-versions", "mise.toml"], kind: "runs_by_itself", says: "Your shell may do what it says when you enter the folder.", from: "mise and asdf documentation" },
  { names: [".npmrc", ".pnpmfile.cjs", ".yarnrc.yml", "package.json"], kind: "runs_by_itself", says: "Installing the project's packages can run what it says.", from: "npm, pnpm and Yarn documentation" },
  { names: ["build.gradle", "build.gradle.kts", "gradle/wrapper/", "gradlew", "gradlew.bat", "settings.gradle", "settings.gradle.kts"], kind: "runs_by_itself", says: "Any call of Gradle runs it, and so may an editor that opens the folder.", from: "Gradle documentation" },
  { names: ["cmakelists.txt", "gnumakefile", "justfile", "makefile", "rakefile", "taskfile.yml"], kind: "runs_by_itself", says: "The project's build runs what it says.", from: "each tool's documentation" },
  { names: ["conftest.py", "setup.py", "sitecustomize.py"], kind: "runs_by_itself", says: "Python's tools run it without being told to.", from: "pytest, setuptools and Python documentation" },
  { names: [".agents/", ".codex/", "agents.md", "agents.override.md"], kind: "agents_read", says: AGENTS_READ, from: "Codex's documentation, Custom instructions with AGENTS.md, Skills" },
  { names: [".claude/", ".mcp.json", "claude.local.md", "claude.md"], kind: "agents_read", says: AGENTS_READ, from: "recorded: Claude Code" },
  { names: [".github/copilot-instructions.md", ".github/instructions/"], kind: "agents_read", says: AGENTS_READ, from: "GitHub documentation, custom instructions" },
  { names: [".nebrio/"], kind: "agents_read", says: "Nebrio reads the project's list of what must not be changed here.", from: "PROTOCOL §11.2" },
]

const OBEYED_TESTS = OBEYED.map((o) => ({
  o,
  tests: o.names.map((n) => {
    const folder = n.endsWith("/")
    const parts = (folder ? n.slice(0, -1) : n).split("/").map((p) => matcher([p]))
    return (path: readonly string[]): boolean => {
      const last = path.length - parts.length
      for (let i = folder ? 0 : last; i >= 0 && i <= last; i++) if (parts.every((t, j) => t(path[i + j]!))) return true
      return false
    }
  }),
}))

/** Which entries of list 11 a file of a project falls under, by its path from the project's top. */
export function obeyedBy(file: string): Obeyed[] {
  const parts = file.toLowerCase().split("/")
  return OBEYED_TESTS.filter((x) => x.tests.some((t) => t(parts))).map((x) => x.o)
}

// ---- a Mac's places --------------------------------------------------------------------------------------------------

/**
 * Where touching can make a Mac ask its user, and with which of its questions (`CS-48`). In are the places for which Apple's reference "Information Property
 * List" (developer.apple.com/documentation/bundleresources/information-property-list) has a key with the words of that question, and none besides:
 * a place without one is opened without anybody being asked. `~/` is the home folder.
 */
export const MAC_ASKS_BEFORE: readonly (readonly [place: string, key: string])[] = [
  ["/Volumes", "NSNetworkVolumesUsageDescription, NSRemovableVolumesUsageDescription"],
  ["~/Desktop", "NSDesktopFolderUsageDescription"],
  ["~/Documents", "NSDocumentsFolderUsageDescription"],
  ["~/Downloads", "NSDownloadsFolderUsageDescription"],
  ["~/Library/CloudStorage", "NSFileProviderDomainUsageDescription"], // of other makers' drives
  ["~/Library/Mobile Documents", "NSFileProviderDomainUsageDescription"], // of iCloud's
  ["~/Music", "NSAppleMusicUsageDescription"], // the media library lies in it
  ["~/Pictures", "NSPhotoLibraryUsageDescription"], // and here the photo library
]
/**
 * On a Mac programs keep what is theirs under `Library`, which its Finder doesn't show (Apple, 'File System Programming Guide'): the same as a name with a
 * dot elsewhere. But for these two, which hold the person's own files: iCloud Drive's and those of other such services.
 */
export const MAC_PROGRAMS_OWN = "Library"
export const MAC_PERSONS_OWN: readonly string[] = ["Library/CloudStorage", "Library/Mobile Documents"]

/** Pictures by their opening bytes (PROTOCOL `files.view_private`: PNG, JPEG, GIF, WebP). */
export function pictureMime(b: Uint8Array): string | null {
  const text = (from: number, to: number): string => String.fromCharCode(...b.subarray(from, to))
  if (b.length >= 8 && text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png"
  if (b.length >= 3 && text(0, 3) === "\xff\xd8\xff") return "image/jpeg"
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return "image/gif"
  if (b.length >= 12 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp"
  return null
}
