# The lists the contract rests on

Each list says from where it is taken, by which rule something is on it, and why each entry is there. All are sorted by the alphabet but part 19, whose tables follow the lists of PROTOCOL they speak of; no order
decides anything. They were written without a network, from what the tools' makers document. Whoever adds to one opens the named page once more, notes
its date beside the entry in the code, and adds what is new by the same rule. An entry is taken off only with a reason.
"recorded" as a source means: seen on the real program.

## 1. Places that are never opened (DESIGN §6.5)

Rule: what a tool says of itself decides. If its documentation names a place where it keeps keys, a sign-in, a wallet, mail, messages or a browser's profile, or if an agent or Nebrio has private state there, the place is here
there. Where the tool keeps such things in one file of a folder that holds nothing else of the kind, the file is closed; everywhere else the whole folder, since what a tool puts beside its keys tomorrow isn't known today. Paths are under the home folder unless they begin with `/`, and are compared
without regard to letter case, after every link was followed. A tool's own variable that moves the place (`GNUPGHOME`, `CLAUDE_CONFIG_DIR`…) moves the entry with it, for as far as the server sees it. One place to a row, by the alphabet.

**What the list can't know** is closed by a second rule. No list of tools is ever whole, and a tool nobody named here keeps its key in the same kind of place as all the others: under a name with a dot, straight under the home folder. So whatever lies
under such a name stays closed and no yes is offered for it (`kept_shut`), listed or not, even where a session was once started in the home folder itself. The one exception is a session's own folder: where one was started in `~/.dotfiles`, a yes for `~/.dotfiles` can be asked for as for any other. A place of the table isn't opened even then.

| Place | Holds | From |
|---|---|---|
| `.android` | the key a phone is unlocked for testing with; keys apps are signed with while trying | developer.android.com, "Android Debug Bridge", "Sign your app" |
| `.aws` | keys and sessions of Amazon's command line | AWS CLI user guide, configuration files |
| `.azure` | tokens of Azure's command line | Azure CLI, configuration |
| `.bitcoin` | a wallet | Bitcoin Core documentation, data directory |
| `.bundle/config` | passwords for sources of packages | Bundler, `bundle config` |
| `.cache/huggingface/stored_tokens` | tokens | huggingface_hub documentation, "Environment variables" |
| `.cache/huggingface/token` | a token | huggingface_hub documentation, "Environment variables" |
| `.cargo/credentials` | a token for package registries | The Cargo Book, configuration |
| `.cargo/credentials.toml` | a token for package registries, under its newer name | The Cargo Book, configuration |
| `.claude` | Claude Code's sign-in, conversations, settings (and each account's folder), but its `plans/` as §6.5 says | recorded: Claude Code |
| `.claude.json` | Claude Code's account and settings | recorded: Claude Code |
| `.codex` | Codex's sign-in, conversations, settings (and each account's folder) | recorded: Codex |
| `.composer/auth.json` | sign-ins for sources of packages | Composer documentation, "Authentication for privately hosted packages" |
| `.config/.wrangler` | a sign-in at Cloudflare | Cloudflare, Wrangler documentation |
| `.config/1Password` | a password store | 1Password's help on where data lies |
| `.config/Bitwarden` | a password store | Bitwarden's help, "Data storage" |
| `.config/Bitwarden CLI` | a password store | Bitwarden's help, "Data storage" |
| `.config/BraveSoftware` | a browser's profile: cookies, passwords | Chromium documentation, "User Data Directory"; the maker's help |
| `.config/chromium` | a browser's profile | Chromium documentation, "User Data Directory" |
| `.config/composer/auth.json` | sign-ins for sources of packages | Composer documentation, as above |
| `.config/containers/auth.json` | sign-ins of image registries | containers-auth.json(5) |
| `.config/discord` | a messenger's sign-in and messages | Electron documentation, `userData` |
| `.config/doctl` | a token of DigitalOcean's command line | doctl documentation, configuration |
| `.config/evolution` | mail accounts | GNOME Evolution help |
| `.config/filezilla` | passwords for servers | FileZilla wiki, configuration files |
| `.config/gcloud` | keys of Google's command line | gcloud CLI, "Managing configurations" |
| `.config/gh` | a sign-in at GitHub | GitHub CLI manual, environment |
| `.config/git/credentials` | passwords for repositories | Git documentation, `git-credential-store` |
| `.config/github-copilot` | Copilot's sign-in and state: never read | recorded: Copilot |
| `.config/glab-cli` | a sign-in at GitLab | GitLab CLI documentation |
| `.config/google-chrome` | a browser's profile | Chromium documentation, "User Data Directory" |
| `.config/hcloud` | tokens of Hetzner's command line | hcloud documentation, contexts |
| `.config/helm/registry` | sign-ins of image registries | Helm documentation, "Use OCI-based registries" |
| `.config/hub` | the token hub signs in to GitHub with | hub(1), "GitHub OAuth authentication" (hub.github.com/hub.1.html): the token is saved in `~/.config/hub` |
| `.config/keepassxc` | a password store's settings and what it opened last | KeePassXC user guide |
| `.config/microsoft-edge` | a browser's profile | Chromium documentation, "User Data Directory"; the maker's help |
| `.config/mozilla` | a browser's profile | Mozilla support, "Profiles" |
| `.config/nebrio-host` | Nebrio's own (STORAGE §2.1) | this contract |
| `.config/netlify` | a token of Netlify's command line | Netlify CLI documentation, "Get started" |
| `.config/op` | a password tool's sign-in | 1Password CLI documentation |
| `.config/opera` | a browser's profile | Chromium documentation, "User Data Directory"; the maker's help |
| `.config/rclone` | sign-ins of storage services | rclone documentation, `config file` |
| `.config/remmina` | sign-ins at other computers' screens | Remmina wiki, where files lie |
| `.config/Signal` | a messenger's key and messages | Electron documentation, `userData` |
| `.config/Slack` | a messenger's sign-in | Electron documentation, `userData` |
| `.config/sops` | keys of encrypted files | SOPS documentation |
| `.config/stripe` | keys of Stripe's command line | Stripe CLI documentation, `login` |
| `.config/vivaldi` | a browser's profile | Chromium documentation, "User Data Directory"; the maker's help |
| `.copilot` | Copilot's sign-in and state: never read | recorded: Copilot |
| `.databrickscfg` | tokens | Databricks documentation, configuration profiles |
| `.dbt` | passwords of databases | dbt documentation, `profiles.yml` |
| `.docker` | sign-ins of image registries | Docker documentation, `docker login` |
| `.electrum` | a wallet | Electrum documentation, data directory |
| `.ethereum` | a wallet's keys | go-ethereum documentation, data directory |
| `.fly` | a token of Fly's command line | flyctl documentation |
| `.gem/credentials` | a key for publishing packages | RubyGems guides, "Publishing your gem" |
| `.gemini` | an agent's sign-in and state | Gemini CLI documentation, configuration |
| `.git-credentials` | passwords for repositories | Git documentation, `git-credential-store` |
| `.gnupg` | keys | GnuPG manual, configuration files |
| `.kaggle` | a key | Kaggle API documentation, "API credentials" |
| `.kube` | keys of clusters | Kubernetes documentation, kubeconfig |
| `.librewolf` | a browser's profile | LibreWolf documentation, profiles |
| `.local/share/com.vercel.cli` | a token of Vercel's command line | Vercel documentation, "Global configuration" |
| `.local/share/evolution` | mail | GNOME Evolution help |
| `.local/share/gem/credentials` | a key for publishing packages | RubyGems guides, as above |
| `.local/share/keyrings` | the system's keychain | GNOME Keyring documentation |
| `.local/share/kwalletd` | the system's keychain | KWallet documentation |
| `.local/share/nebrio` | the older Nebrio's data, never read | the older Nebrio's own files |
| `.local/share/nebrio-desktop` | Nebrio's own (DESIGN §11.1) | this contract |
| `.local/share/nebrio-host` | Nebrio's own (STORAGE §2.1) | this contract |
| `.local/share/remmina` | sign-ins at other computers' screens | Remmina wiki, where files lie |
| `.local/state/nebrio` | the older Nebrio's data, never read | the older Nebrio's own files |
| `.local/state/nebrio-host` | Nebrio's own (STORAGE §2.1) | this contract |
| `.m2/settings-security.xml` | the password the others are covered with | Maven documentation, "Password encryption" |
| `.m2/settings.xml` | passwords for sources of packages | Maven documentation, settings reference |
| `.mc` | keys of storage services | MinIO client documentation, configuration file |
| `.mozilla` | browser profiles | Mozilla support, "Profiles" |
| `.oci` | keys of Oracle's command line | OCI documentation, configuration file |
| `.password-store` | the store of `pass` | pass(1) |
| `.pki` | certificates and keys of programs built on NSS | NSS documentation, shared database |
| `.pulumi/credentials.json` | tokens | Pulumi documentation, `pulumi login` |
| `.purple` | a messenger's accounts, passwords in clear | Pidgin documentation, "Plain text passwords" |
| `.putty` | keys and hosts | PuTTY documentation, where settings are stored |
| `.s3cfg` | keys of a storage service | s3cmd documentation |
| `.snowflake` | passwords and keys of a database service | Snowflake CLI documentation, `connections.toml` |
| `.ssh` | keys and hosts | ssh(1), FILES |
| `.step` | keys of a certificate authority's tool | step documentation, `STEPPATH` |
| `.subversion/auth` | passwords for repositories | Version Control with Subversion, "Caching credentials" |
| `.terraform.d` | tokens of Terraform | Terraform CLI documentation, `login` |
| `.thunderbird` | mail | Mozilla support, "Profiles" |
| `.var/app` | the private data of packaged programs, browsers and mail among them | Flatpak documentation, data locations |
| `.vault-token` | a token of Vault | Vault documentation, `login` |
| `.vnc` | the password for this computer's screen | TigerVNC, vncpasswd(1) |
| `.wrangler` | a sign-in at Cloudflare | Cloudflare, Wrangler documentation |
| `.Xauthority` | the key to this computer's screen | xauth(1) |
| `/etc` | the system's own: beyond what a device may reach in any case (`out_of_reach`) | Filesystem Hierarchy Standard 3.0 |
| `/proc` | what every process on the computer runs with: beyond a device's reach in any case | proc(5) |
| `/root` | the administrator's own home: beyond a device's reach in any case | Filesystem Hierarchy Standard 3.0 |
| `/run` | sockets and keys of what runs: beyond a device's reach in any case | Filesystem Hierarchy Standard 3.0 |
| `/sys` | the kernel's own: beyond a device's reach in any case | sysfs(5) |
| `/var` | what the system's programs keep: beyond a device's reach in any case | Filesystem Hierarchy Standard 3.0 |
| `AppData/Local` | under a Windows home seen from WSL: browser profiles, sign-ins | Microsoft, "Known folders" |
| `AppData/Roaming` | under a Windows home seen from WSL: browser profiles, sign-ins | Microsoft, "Known folders" |
| `Library/Application Support` | on a Mac: browser profiles, password stores, wallets, Nebrio's own | Apple, "File System Programming Guide" |
| `Library/Containers` | on a Mac: programs' private data | Apple, "File System Programming Guide" |
| `Library/Cookies` | on a Mac: sign-ins of pages | Apple, "File System Programming Guide" |
| `Library/Group Containers` | on a Mac: programs' private data | Apple, "File System Programming Guide" |
| `Library/Keychains` | on a Mac: keychains | Apple, Keychain Services |
| `Library/Mail` | on a Mac: mail | Apple, "File System Programming Guide" |
| `Library/Messages` | on a Mac: messages | Apple, "File System Programming Guide" |
| `Library/Safari` | on a Mac: the browser's history and sign-ins | Apple, "File System Programming Guide" |
| `Maildir` | mail | maildir(5); Dovecot documentation, mail location |
| `NTUSER.DAT` | under a Windows home seen from WSL: the registry of the user | Microsoft, "Registry hives" |
| `snap/chromium` | a packaged browser's profile | Snapcraft documentation, data locations |
| `snap/firefox` | a packaged browser's profile | Snapcraft documentation, data locations |
| `snap/thunderbird` | mail | Snapcraft documentation, data locations |

**On a Mac, judged without being touched** (SAFETY CS-48). Some places aren't closed, but the first program that touches one makes the computer ask its user, who may not be there. So whether they open is told by the path alone,
until a person opens one. A place is here because Apple has a key for the words an app says when the computer asks about it; a place without one isn't.

| Under home, or from the root | Holds | From |
|---|---|---|
| `Desktop` | what lies on the desktop | Apple, Bundle Resources, `NSDesktopFolderUsageDescription` |
| `Documents` | documents | Apple, Bundle Resources, `NSDocumentsFolderUsageDescription` |
| `Downloads` | what was fetched | Apple, Bundle Resources, `NSDownloadsFolderUsageDescription` |
| `Library/CloudStorage` | other services' files, kept in step by their own programs | Apple, Bundle Resources, `NSFileProviderDomainUsageDescription`; File Provider |
| `Library/Mobile Documents` | iCloud Drive | Apple, Bundle Resources, `NSFileProviderDomainUsageDescription`; Apple Platform Security, "Controlling app access to files in macOS" |
| `Music` | the media library lies in it | Apple, Bundle Resources, `NSAppleMusicUsageDescription` |
| `Pictures` | the photo library lies in it | Apple, Bundle Resources, `NSPhotoLibraryUsageDescription`; Photos User Guide, on the system library |
| `/Volumes` | disks that are plugged in, and folders of other computers | Apple, Bundle Resources, `NSRemovableVolumesUsageDescription`, `NSNetworkVolumesUsageDescription` |

**How far this can be trusted.** The tables were put together without a network, from the documentation named in it as its author knows it. Parts of it, and of part 2, were set beside the rules of `gitleaks` (MIT): the file names those rules know as holding a key are in, and how keys begin (`server/conversations/src/key-shapes.ts`) follows them. So the notice of `gitleaks` goes along with whatever ships them
(`notices/by-hand/gitleaks.json`). Collections under the GPL aren't fetched, compared with or copied from: an entry comes from the documentation of the tool it is about, or not at all. Nothing that was closed before Change 8 is open now.

## 2. Files whose name says that they hold a secret (DESIGN §6.5)

Rule: closed wherever they lie, by name alone, without regard to letter case; judged by the last part of the path. What is inside isn't looked at, so a name is on the list only if the tool that gives it uses it for that.

| Name or ending | Why | From |
|---|---|---|
| `*.asc` | a key or an encrypted text; a public key in this form can't be told from a private one by name | GnuPG manual |
| `*.env` | variables with keys, by general custom | the dotenv convention (12factor.net/config) |
| `*.gpg` | a key or an encrypted text; a public key in this form can't be told from a private one by name | GnuPG manual |
| `*.jks` | a key store | Oracle, `keytool` |
| `*.kdb` | a password database | KeePass documentation |
| `*.kdbx` | a password database | KeePass documentation |
| `*.key` | a private key | OpenSSL documentation |
| `*.keystore` | a key store | Oracle, `keytool` |
| `*.kubeconfig` | keys of clusters | Kubernetes documentation |
| `*.mobileprovision` | for signing | Apple developer documentation |
| `*.ovpn` | a VPN's profile with its key | OpenVPN manual |
| `*.p12` | a key store | RFC 7292 |
| `*.p8` | for signing | Apple developer documentation |
| `*.pem` | a private key; certificates are closed with it, since the name doesn't tell which | OpenSSL documentation |
| `*.pfx` | a key store | RFC 7292 |
| `*.pgp` | a key or an encrypted text; a public key in this form can't be told from a private one by name | GnuPG manual |
| `*.ppk` | a private key | PuTTY documentation |
| `*.publishsettings` | a sign-in for publishing | Microsoft, Azure documentation |
| `*.secret` | says so itself | — |
| `*.secrets` | says so itself | — |
| `*.tfstate` | holds values of secrets in clear | Terraform documentation, "Sensitive data in state" |
| `*.tfstate.backup` | holds values of secrets in clear | Terraform documentation, "Sensitive data in state" |
| `*.tfvars` | holds values of secrets in clear | Terraform documentation, "Sensitive data in state" |
| `*_history` | what was typed in a shell or console | bash(1), Python, Node, MySQL and PostgreSQL documentation |
| `.*_history` | what was typed in a shell or console | bash(1), Python, Node, MySQL and PostgreSQL documentation |
| `.authinfo` | passwords for hosts | Emacs, auth-source |
| `.boto` | keys of cloud services | boto documentation, configuration |
| `.curlrc` | may hold a password for a host | curl(1) |
| `.cvspass` | passwords for repositories | cvs(1) |
| `.dev.vars` | variables with keys | Cloudflare Workers documentation, secrets |
| `.dockercfg` | registry sign-ins | Docker and Kubernetes documentation |
| `.dockerconfigjson` | registry sign-ins | Docker and Kubernetes documentation |
| `.env` | variables with keys, by general custom | the dotenv convention (12factor.net/config) |
| `.env.*` | variables with keys, by general custom | the dotenv convention (12factor.net/config) |
| `.envrc` | variables with keys, set on entering the folder; it also runs by itself | direnv(1) |
| `.fetchmailrc` | passwords for mail | fetchmail(1) |
| `.hgrc` | may hold passwords for repositories | hgrc(5), `auth` |
| `.histfile` | what was typed in a shell | zsh, its set-up for new users |
| `.htpasswd` | passwords of a web server | Apache httpd documentation |
| `.lesshst` | what was looked for in a pager | less(1) |
| `.mbsyncrc` | passwords for mail | mbsync(1) |
| `.msmtprc` | passwords for mail | msmtp(1) |
| `.my.cnf` | passwords of a database | MySQL documentation, option files |
| `.mylogin.cnf` | passwords of a database | MySQL documentation, option files |
| `.netrc` | passwords for hosts | GNU inetutils manual; curl documentation |
| `.npmrc` | tokens for package registries | npm documentation |
| `.offlineimaprc` | passwords for mail | OfflineIMAP documentation |
| `.pgpass` | passwords of a database | PostgreSQL documentation, libpq |
| `.pypirc` | tokens for package registries | PyPA, "The .pypirc file" |
| `.rclone.conf` | sign-ins of storage services | rclone documentation |
| `.terraformrc` | tokens | Terraform CLI documentation, configuration file |
| `.vault_pass` | the password of encrypted files | Ansible documentation, managing vault passwords |
| `.vault_pass.txt` | the password of encrypted files | Ansible documentation, managing vault passwords |
| `.viminfo` | what was typed and yanked in the editor | Vim documentation, `viminfo` |
| `.wgetrc` | may hold a password for a host | GNU Wget manual, startup file |
| `.yarnrc.yml` | tokens for package registries | Yarn documentation |
| `_netrc` | passwords for hosts | GNU inetutils manual; curl documentation |
| `auth.json` | sign-ins, under one name for several tools | Composer documentation; containers-auth.json(5); recorded: Codex |
| `client_secret*.json` | keys of cloud services | AWS and Google Cloud documentation |
| `ConsoleHost_history.txt` | what was typed in a shell | PowerShell, about_PSReadLine |
| `credentials` | keys of cloud services | AWS and Google Cloud documentation |
| `credentials.*` | keys of cloud services | AWS and Google Cloud documentation |
| `database.yml` | holds a password by its framework's design | Rails guides, security and configuration |
| `fish_history` | what was typed in a shell | fish documentation, "Searchable command history" |
| `gradle.properties` | may hold passwords for sources of packages | Gradle documentation, build environment |
| `htpasswd` | passwords of a web server | Apache httpd documentation |
| `id_dsa` | a private key | ssh-keygen(1) |
| `id_ecdsa` | a private key | ssh-keygen(1) |
| `id_ecdsa_sk` | a private key | ssh-keygen(1) |
| `id_ed25519` | a private key | ssh-keygen(1) |
| `id_ed25519_sk` | a private key | ssh-keygen(1) |
| `id_rsa` | a private key | ssh-keygen(1) |
| `keystore.properties` | passwords of a key store | developer.android.com, "Sign your app" |
| `kubeconfig` | keys of clusters | Kubernetes documentation |
| `lesshst` | what was looked for in a pager | less(1) |
| `local_settings.py` | holds a password by its framework's design | Django documentation, settings |
| `main.shada` | what was typed and yanked in the editor | Neovim documentation, `shada` |
| `master.key` | the key a project's secrets are locked with | Rails guides, security and configuration |
| `nuget.config` | passwords for sources of packages | Microsoft, NuGet reference |
| `pg_service.conf` | passwords of a database | PostgreSQL documentation, libpq |
| `rclone.conf` | sign-ins of storage services | rclone documentation |
| `secret.*` | says so itself | — |
| `secrets.*` | says so itself | — |
| `service-account*.json` | keys of cloud services | AWS and Google Cloud documentation |
| `settings-security.xml` | the password the others are covered with | Maven documentation |
| `ssh_host_*_key` | a computer's own private key | sshd(8) |
| `terraform.rc` | tokens | Terraform CLI documentation, configuration file |
| `wp-config.php` | holds a password by its framework's design | WordPress documentation |

One name to a row, by the alphabet of its signs. What part 1 says of `gitleaks` holds here too.

**Harmless samples stay open:** a name of the list with one of these parts as an ending or before its ending (`.env.example`, `credentials.sample.json`):

| Part | Said to mark a file without anybody's own values | Where that is said |
|---|---|---|
| `dist` | `phpunit.xml.dist`, handed around beside one's own `phpunit.xml` | PHPUnit documentation, the XML configuration file |
| `example` | `.env.example`, kept with the project while `.env` isn't | Laravel documentation, configuration |
| `sample` | the hooks git puts into a new repository, off until they are renamed | githooks(5) |

Other words for the same (`template`, `default`) stand here only once a source says so of them; a file so named is as closed as the one it is modelled on. People need to read them. A sample of a private key (`id_rsa.example`) isn't among them: only names of settings files.

**The public half of a key pair** stays open where its name says so: `*.pub`. It is made to be given away. `authorized_keys` and `known_hosts` lie in `.ssh`, which is closed as a whole.

## 3. What never becomes a held session (DESIGN §9.2)

Rule: a call of the agent's program that, by its documented command line, holds no conversation in this terminal. Everything else is held.

**Claude Code** (code.claude.com/docs/en/cli-reference, recorded, which puts the words of the installed help, of the reference into one list): options, then first words.

| Entry | Seen on |
|---|---|
| `--background` | public CLI reference, read 2026-12-24 (names no version) |
| `--bg` | public CLI reference, read 2026-12-24 (names no version) |
| `--desktop` | public CLI reference, read 2026-12-24 (names no version) |
| `--help`, `-h` | 2.1.357, its `--help` |
| `--init-only` | public CLI reference, read 2026-12-24 (names no version) |
| `--print`, `-p` | public CLI reference, read 2026-12-24 (names no version) |
| `--version`, `-v` | public CLI reference, read 2026-12-24 (names no version); `--version` also recorded on 2.1.345 |
| `accept-program` | 2.1.357, its `--help` |
| `agents` | 2.1.357, its `--help` |
| `attach` | 2.1.357, its `--help` |
| `auth` | 2.1.357, its `--help` |
| `auto-mode` | 2.1.357, its `--help` |
| `daemon` | public CLI reference, read 2026-12-24 (names no version) |
| `doctor` | 2.1.357, its `--help` |
| `gateway` | 2.1.357, its `--help` |
| `import` | 2.1.357, its `--help` |
| `install` | 2.1.357, its `--help` |
| `kill` | 2.1.357, its `--help` |
| `logs` | 2.1.357, its `--help` |
| `mcp` | 2.1.357, its `--help` |
| `plugin` | 2.1.357, its `--help` |
| `plugins` | 2.1.357, its `--help` |
| `purge` | 2.1.357, its `--help` |
| `rc` | public CLI reference, read 2026-12-24 (names no version) |
| `remote-control` | public CLI reference, read 2026-12-24 (names no version) |
| `respawn` | 2.1.357, its `--help` |
| `rm` | 2.1.357, its `--help` |
| `self-hosted-agent-proxy` | public CLI reference, read 2026-12-24 (names no version) |
| `self-hosted-runner` | public CLI reference, read 2026-12-24 (names no version) |
| `setup-token` | 2.1.357, its `--help` |
| `stop` | 2.1.357, its `--help` |
| `ultrareview` | 2.1.357, its `--help` |
| `update` | 2.1.357, its `--help` |
| `upgrade` | 2.1.357, its `--help` |

`attach` shows a job that the server already knows. `remote-control` and its short form `rc` hold no conversation typed in this terminal: they let another place type.

**Codex** (recorded): options, then first words.

| Entry | Seen on |
|---|---|
| `--help`, `-h` | clap, the parser its source builds on, gives every command both |
| `--remote` | 0.164.0 |
| `--version`, `-V` | `--version` on 0.163.0 and 0.164.0; `-V` is clap's short form of it |
| `a` | 0.164.0, its source (`rust-v0.164.0`) |
| `agents` | 0.164.0, its source (`rust-v0.164.0`) |
| `app` | 0.164.0, its source (`rust-v0.164.0`) |
| `app-server` | 0.164.0, its source (`rust-v0.164.0`) |
| `apply` | 0.164.0, its source (`rust-v0.164.0`) |
| `archive` | 0.164.0, its source (`rust-v0.164.0`) |
| `cloud` | 0.164.0, its source (`rust-v0.164.0`) |
| `cloud-tasks` | 0.164.0, its source (`rust-v0.164.0`) |
| `completion` | 0.164.0, its source (`rust-v0.164.0`) |
| `debug` | 0.164.0, its source (`rust-v0.164.0`) |
| `delete` | 0.164.0, its source (`rust-v0.164.0`) |
| `doctor` | 0.164.0, its source (`rust-v0.164.0`) |
| `e` | 0.164.0, its source (`rust-v0.164.0`) |
| `exec` | 0.164.0, its source (`rust-v0.164.0`) |
| `exec-server` | 0.164.0, its source (`rust-v0.164.0`) |
| `execpolicy` | 0.164.0, its source (`rust-v0.164.0`), hidden from its help |
| `features` | 0.164.0, its source (`rust-v0.164.0`) |
| `help` | 0.164.0, its source (`rust-v0.164.0`) |
| `login` | 0.164.0, its source (`rust-v0.164.0`) |
| `logout` | 0.164.0, its source (`rust-v0.164.0`) |
| `mcp` | 0.164.0, its source (`rust-v0.164.0`) |
| `migrate-nfs-db` | 0.164.0, its source (`rust-v0.164.0`); not in 0.163.0 |
| `migrate-rollouts` | 0.164.0, its source (`rust-v0.164.0`) |
| `plugin` | 0.164.0, its source (`rust-v0.164.0`) |
| `queue` | 0.164.0, its source (`rust-v0.164.0`) |
| `remote-control` | 0.164.0, its source (`rust-v0.164.0`) |
| `responses-api-proxy` | 0.164.0, its source (`rust-v0.164.0`), hidden from its help |
| `review` | 0.164.0, its source (`rust-v0.164.0`) |
| `sandbox` | 0.164.0, its source (`rust-v0.164.0`) |
| `stdio-to-uds` | 0.164.0, its source (`rust-v0.164.0`), hidden from its help |
| `tcp-tunnel` | 0.164.0, its source (`rust-v0.164.0`), hidden from its help |
| `unarchive` | 0.164.0, its source (`rust-v0.164.0`) |
| `update` | 0.164.0, its source (`rust-v0.164.0`) |

`resume` and `fork` are held. `a` and `e` are the short forms of `apply` and `exec`, `cloud-tasks` the other name of `cloud`.

A word is here only when an installed program's help, its published source or its maker's reference shows it. A first word that isn't here is taken for a prompt, as the agents themselves do, and is held. What a new version adds is looked for before every release.

## 4. Tools that only look (PROTOCOL §6.4)

Rule: by the agent's documentation the tool can neither change a file nor run a command nor send anything out of the computer.

**Claude Code** (code.claude.com/docs/en/tools-reference): `Glob`, `Grep`, `NotebookRead`, `Read`. Not `Bash` (even for `ls`: what a command does isn't told by its name), not `WebFetch` and `WebSearch` (they send words out), not `LSP` (it starts a program the folder names), no tool of an MCP server, whatever it says of itself.

**Codex**: none. It asks for commands and changes, and those aren't look-ups.

## 5. The agents' own updaters (PROTOCOL §6.11)

Rule: only what the maker documents as the way to update that very installation, recognised by the program's real path after every link.

| Program | Installed by | Updated by | By itself in the background |
|---|---|---|---|
| Claude Code | its own installer | `claude update` | yes, unless `DISABLE_AUTOUPDATER` |
| Claude Code | npm, global | `claude update` | yes, where the npm folder is writable |
| Claude Code | Homebrew, WinGet | the person: `claude update` only prints what to run | only with `CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE` |
| Claude Code | apt, dnf, apk | the person, with the system's own tool: it needs raised rights | no |
| Codex | npm, its installer, Homebrew | `codex update` | not known: `cannot_tell` |
| Copilot CLI | its script, npm, Homebrew | `copilot update`, without an argument | yes, unless `autoUpdate` is off |

"The person" means: the switch can't be turned on, and the exact command for that installation stands ready to copy.

Copilot is taken for GitHub's only if its real path is one of `npm-loader.js` beside a package named `@github/copilot`, `@github/copilot-<system>-<processor>/copilot`, `Caskroom/copilot-cli` or `Caskroom/copilot-cli@prerelease`, or if the file itself holds both marks of recorded: Copilot. Anything else of that name, Visual Studio Code's stand-in
and Amazon's program among them, is never run and nothing is said of it.

## 6. Settings and variables that are refused (PROTOCOL §6.8, SAFETY AS-14)

Rule: refused, whatever is confirmed, is what lets an agent act without ever asking, tells it that it is boxed in, or by its plain name skips, bypasses or fakes a check. By name: a setting or variable that holds, as whole words between its capitals, dots or underscores, one of `bypass`, `dangerous`, `dangerously`, `fake`, `insecure`, `skip`, `unsafe`, or that begins with `disable` or `no` and goes on
to `check`, `permission`, `prompt`, `sandbox`, `verification` or `verify`. Moving away from one is always allowed. One exception, since it only makes the agent stricter: `permissions.disableBypassPermissionsMode`; setting it to `"disable"` just saves, taking it out asks. The rule reaches names nobody has listed.

By documentation, besides what the rule finds: `IS_SANDBOX`; `permissions.defaultMode` `bypassPermissions`; `CLAUDE_CODE_SANDBOXED`; Codex `approval_policy` `never`, `sandbox_mode` `danger-full-access`, `notice.hide_full_access_warning`; Node's `NODE_TLS_REJECT_UNAUTHORIZED`.

The installed programs are searched for further names once for every new version; what is found is kept with the version it was found in. A name found so that the rule doesn't catch asks, as every unknown setting does, until somebody has judged it.

## 7. The ready lists of places (DESIGN §10.15, PROTOCOL §11.13)

Rule: a name is on a ready list when the registry's or code host's own documentation says that its usual tool fetches from there, reading needs no sign-in, and the door can hold it to fetching. Each is `fetch_only`, on port 443. A mirror, a company's registry or a
documentation site isn't here: the person adds what their work needs. What is missing wasn't looked for with real work yet.

| List | Name | Fetched there | From |
|---|---|---|---|
| `packages` | `files.pythonhosted.org` | the files of Python packages | PyPI documentation, "Index API" |
| `packages` | `index.crates.io` | which versions a crate has | The Cargo Book, "Registry Index" |
| `packages` | `proxy.golang.org` | Go modules | go.dev, "Go Modules Reference", module proxies |
| `packages` | `pypi.org` | which files a Python package has | PyPI documentation, "Index API" |
| `packages` | `registry.npmjs.org` | npm packages and what versions they have | npm documentation, "registry" |
| `packages` | `static.crates.io` | the files of crates | The Cargo Book; crates.io, data access |
| `packages` | `sum.golang.org` | the sums Go compares modules with | go.dev, "Go Modules Reference", checksum database |
| `project_code` | `codeberg.org` | the project's own repository | Codeberg documentation |
| `project_code` | `github.com` | the project's own repository | GitHub documentation, "About remote repositories" |
| `project_code` | `gitlab.com` | the project's own repository | GitLab documentation, clone with HTTPS |

## 8. Sites where anybody can put data (`anybody_can_put`; DESIGN §10.15, SAFETY TS-59)

Rule: somebody with a free account, or none, can put a text or a file there that others or they themselves read again. The mark is a warning and shuts nothing, so in doubt a site is on it. A name covers what ends in it.

| Kind | Names |
|---|---|
| Boxes for files, and storage rented by anybody | `amazonaws.com`, `backblazeb2.com`, `blob.core.windows.net`, `box.com`, `drive.google.com`, `dropbox.com`, `r2.cloudflarestorage.com`, `storage.googleapis.com`, `transfer.sh` |
| Code hosts | `bitbucket.org`, `codeberg.org`, `git.sr.ht`, `github.com`, `githubusercontent.com`, `gitlab.com`, `huggingface.co` |
| Messages and hooks | `api.telegram.org`, `discord.com`, `hooks.slack.com`, `ntfy.sh`, `webhook.site` |
| Notes and documents | `docs.google.com`, `notion.so`, `pastebin.com`, `readthedocs.io` |
| Pages and programs of anybody | every ending of the private part of the list of 10 (`github.io`, `pages.dev`, `vercel.app`…) |
| Registries, for publishing | `docker.io`, `ghcr.io`, `pypi.org`, `quay.io`, `registry.npmjs.org`: not marked where they are `fetch_only`, since the door lets no publishing through |

From: each site's own page on what a free account may do. A code host is marked also where it is `fetch_only`, because what is fetched from there anybody may have written.

## 9. Carriers with many sites at one address (`shared_address`; DESIGN §10.15, SAFETY TS-58)

Rule: a carrier that publishes the ranges of addresses it serves its customers' sites from. The ranges come with each release, taken from the page named, and are compared with where the name points when it is put on a list.

| Carrier | Where it publishes its ranges |
|---|---|
| Amazon CloudFront | `ip-ranges.amazonaws.com`, entries of the service `CLOUDFRONT` |
| Cloudflare | `www.cloudflare.com/ips` |
| Fastly | `api.fastly.com/public-ip-list` |
| Google Cloud | `www.gstatic.com/ipranges/cloud.json` |

A carrier that publishes none isn't known, so the absence of the mark promises nothing, and the form doesn't say that it does.

## 10. Endings under which anybody can register (DESIGN §10.15, SAFETY TS-61)

The Public Suffix List (publicsuffix.org), both its parts, whole and unchanged, in the state of the day of the release; its licence, the Mozilla Public License 2.0, is among the notices. It is compared by the rules its own page gives, exceptions and stars included.

## 11. Files that run by themselves or that agents obey (`runs_by_itself`, `agents_read`; PROTOCOL §10.3, §11.2)

Rule for the first: a tool that people use on a project, by its own documentation, runs what the file says without being told to run that file: on opening the folder, on entering it, or beside a command that is typed for something else. Rule for the second: an agent's documentation says it reads the file as
instructions, settings or tools. A new or changed one is marked and starts left out. The look at the end of an isolated session (`Finding.kind`) and the marks of a copy's work (`WorkMark`) both go by these two tables, so a file is never called one thing here and another there. What a person starts by name (a script, a test) is not here. Compared in every folder of the project, without regard to letter case.

| Name | What runs it | From |
|---|---|---|
| `*.code-workspace`, `.vscode/` | Visual Studio Code: tasks on opening, settings that name programs | VS Code documentation, "Tasks", "Workspace Trust" |
| `.bazelrc`, `WORKSPACE`, `MODULE.bazel` | any call of Bazel | Bazel documentation |
| `.cargo/config.toml`, `build.rs` | any build with Cargo | The Cargo Book |
| `.circleci/`, `.forgejo/workflows/`, `.gitea/workflows/`, `.github/workflows/`, `.github/actions/`, `.gitlab-ci.yml`, `Jenkinsfile` | the code host, with its rights, after a push | each service's documentation |
| `.devcontainer/`, `.devcontainer.json` | an editor that opens the folder in a container | containers.dev, reference |
| `.envrc` | direnv, on entering | direnv(1) |
| `.git-hooks/`, `.githooks/` | `git`, where the person has pointed `core.hooksPath` there, as is the custom | githooks(5), git-config(1) |
| `.git/hooks/`, `.git/config`, `.gitattributes`, `.gitmodules` | `git`: hooks, filters, programs named in settings, other repositories | githooks(5), git-config(1), gitattributes(5), gitmodules(5) |
| `.husky/`, `.lefthook.yml`, `.pre-commit-config.yaml`, `lefthook.yml` | `git commit` through these tools | each tool's documentation |
| `.idea/` | JetBrains' editors: run and start-up tasks | JetBrains documentation |
| `.mise.toml`, `.tool-versions`, `mise.toml` | mise and asdf, on entering | each tool's documentation |
| `.npmrc`, `.pnpmfile.cjs`, `.yarnrc.yml`, `package.json` | installing: scripts, and which program installs | npm, pnpm and Yarn documentation |
| `CMakeLists.txt`, `GNUmakefile`, `Justfile`, `Makefile`, `Rakefile`, `Taskfile.yml` | a build typed by habit | each tool's documentation |
| `build.gradle`, `build.gradle.kts`, `gradle/wrapper/`, `gradlew`, `gradlew.bat`, `settings.gradle`, `settings.gradle.kts` | any call of Gradle, and editors that read the project | Gradle documentation |
| `conftest.py`, `setup.py`, `sitecustomize.py` | pytest, installing, every start of Python | pytest, setuptools and Python documentation |

| Name | Read by | From |
|---|---|---|
| `.agents/`, `.codex/`, `AGENTS.md`, `AGENTS.override.md` | Codex | Codex's documentation, "Custom instructions with AGENTS.md" and "Skills" |
| `.claude/`, `.mcp.json`, `CLAUDE.md`, `CLAUDE.local.md` | Claude Code | recorded: Claude Code |
| `.github/copilot-instructions.md`, `.github/instructions/` | Copilot | GitHub documentation, custom instructions |
| `.nebrio/` | Nebrio: the project's own protected list | PROTOCOL §11.2 |

## 12. Where a new install looks for the projects folder (PROTOCOL §10.7, `nebrio setup`)

Rule: the folders that systems and editors, by their documentation, make or name for projects. Those that exist are offered, however their capital letters are set: `~/projects` is there for whoever has it, and none is made beside it. First comes the one under which most of the agents' own conversations of the last 30 days were held, by the folder names in the agents' own history (names only, no conversation is read): that is where agents work here. Without any conversation, the one
whose repository changed last; of equal ones those that hold something, then the alphabet, where the case doesn't count, as in every list here. None is looked into for which the computer would first ask its user. The person confirms or types another; with `--yes` the first offered is taken, and `~/Projects` is made only where none of them is there.

| Folder | From |
|---|---|
| `AndroidStudioProjects` | Android Studio, default place of a project |
| `Developer` | Apple: the Finder's own folder for it in the home folder |
| `go/src` | Go documentation, `GOPATH` |
| `IdeaProjects`, `PhpstormProjects`, `PycharmProjects`, `WebstormProjects` | JetBrains, default place of a project |
| `Projects`, or what `XDG_PROJECTS_DIR` in `user-dirs.dirs` names | freedesktop.org, xdg-user-dirs |
| `source/repos` | Visual Studio, default place of a project |

## 13. Tools that change a file (activity, PROTOCOL `activity.report`; what an agent changed, DESIGN §9.1)

Rule: by the agent's documentation the tool's work is to change a file named in its call. A command that changes files isn't one, since it doesn't say so.

**Claude Code**: `Edit`, `NotebookEdit`, `Write`. **Codex**: `apply_patch` and its items of the kind `fileChange`.

## 14. Variables a new agent doesn't inherit (DESIGN §9.2, §10.27)

Rule: some variables tell a program who started it: an agent, a berth, a terminal. A new session that inherits one believes it belongs to an old one. `COLUMNS` and `LINES` are here for the same reason: left by an outer terminal, they win over the new one's own size, and the agent draws for a window that isn't there. Taken out of what the server hands on, by the alphabet; everything else the person set stays.

**Claude Code** (recorded):

| Entry | Seen on |
|---|---|
| `CLAUDECODE` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_AFK_COUNTDOWN_MS` | the program's own list of its settings, read from it and not tried: with it a form nobody answers goes on by itself |
| `CLAUDE_AFK_TIMEOUT_MS` | the same |
| `CLAUDE_CODE_CHILD_NOTES_DIR` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_CHILD_SESSION` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_ENTRYPOINT` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_EXECPATH` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_MESSAGING_SOCKET` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_MESSAGING_TOKEN` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_PERSONS_COREDUMP_FILTER` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_SESSION_ATTENDED` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_SESSION_ID` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_EFFORT` | 2.1.357, in the environment of a tool's process (Linux) |
| `CLAUDE_JOB_DIR` | public reference (code.claude.com/docs/en/env-vars; names no version), not in a process |
| `CLAUDE_PID` | 2.1.357, in the environment of a tool's process (Linux) |

**Nebrio**, which the berth then sets anew:

| Entry | Seen on |
|---|---|
| every name that begins `NEBRIO_` (the berth then puts its own `NEBRIO_BERTH` and `NEBRIO_SESSION_KEY` there, and `NEBRIO_STATE` where the server's state folder isn't the usual one; STORAGE §3) | 1.0.0, this contract |

**Terminals** (tmux(1), screen(1); recorded):

| Entry | Seen on |
|---|---|
| `COLUMNS` | node-pty 1.1.0, its own list of what it takes out |
| `LINES` | node-pty 1.1.0, its own list of what it takes out |
| `STY` | node-pty 1.1.0, its own list of what it takes out |
| `TMUX` | node-pty 1.1.0, its own list of what it takes out |
| `TMUX_PANE` | node-pty 1.1.0, its own list of what it takes out |
| `WINDOW` | node-pty 1.1.0, its own list of what it takes out |

## 15. The makers' pages for signing in (SAFETY TS-97, PROTOCOL §11.5)

Rule: a host that the maker's own documentation names for signing in to its program. Only `https`, the host whole and equal, no other port. An address at any other host isn't offered to open; the terminal shows it as it is.

| Agent | Hosts | From |
|---|---|---|
| Claude Code | `claude.ai`, `claude.com`, `platform.claude.com` | code.claude.com, "Authentication" and "Network configuration" |
| Codex | `auth.openai.com` | developers.openai.com, Codex, "Authentication" |

## 16. Tools of a sub-agent that only reads (DESIGN §10.30, SAFETY TS-133)

Rule: by the agent's documentation the tool changes nothing on the computer and starts nothing there. Reading web pages is among it, which is what sets this list apart from part 4. A sub-agent stays an ordinary one only when every tool of its is here, and it is held to these.

**Claude Code** (code.claude.com/docs/en/tools-reference): `Glob`, `Grep`, `NotebookRead`, `Read`, `TodoWrite` (its own list in the conversation), `WebFetch`, `WebSearch`. Not `Bash`, not `LSP` (it starts a program the folder names), not `Agent`, `Skill` or `Workflow` (they start others), no tool of an MCP server, no name that isn't here.

`SubagentHandback` is let through besides: with it a sub-agent in auto mode hands its report over, and it does nothing on the computer. Held back, such a sub-agent could never end.

**Types judged by name as well**, since they have `Bash` though they are told only to look: `claude-code-guide`, `Explore`, `Plan`; and `web-fetch`. Only the agent's own of that name: one that a person or a project made under it is judged by its tools.

**Codex**: none; its sub-agents aren't turned.

## 17. Addresses of other apps that a web page may lead to (PROTOCOL §6.9, SAFETY CS-37)

Rule: an address with a standard of its own that only opens a form or a place in another app, where the person still has to press to send or call. None that starts a program, opens a file, comes back to Nebrio or carries a command. Only in pages of `web.open`, only by a tap, only after the whole address was shown.

| Begins with | Opens | From |
|---|---|---|
| `geo:` | a place on a map | RFC 5870 |
| `mailto:` | a mail, not sent | RFC 6068 |
| `sms:` | a message, not sent | RFC 5724 |
| `tel:` | a number, not called | RFC 3966 |

## 18. The makers' addresses an agent that isn't read is held to (DESIGN §10.32, SAFETY TS-157)

Rule: a name the agent itself needs, signed in with its maker's plan, to answer and to stay signed in. Whole names, port 443, no `*`. Nothing for statistics, updates, pages or files. A name goes from here when the agent works without it.

| Agent | Entry | For |
|---|---|---|
| Codex | `auth.openai.com` | signing in and renewing |
| Codex | `chatgpt.com` | the model's answers with a plan |

## 19. Words the server and the app say alike

Rule: where Claude Code has a word for a thing, that is the word, here too; only what Claude Code doesn't have gets a word of its own. In a session of Codex, Codex's word stands. One thing has one name wherever a person reads it, on a card, in a notification, in the terminal, in a sentence the server makes (`says`) and in the guide. Each word here says what happens or what the person can do, in the fewest words that can't be taken for something else.
`{agent}`, `{server}` stand for the name; a time is said as in DESIGN §4. Whoever needs a sentence that isn't here builds it from these words and adds it.

### 19.1 How a session stands (`SessionState`, PROTOCOL §6.10)

| Word on the wire | The heading of its group | On the card, where nothing better is known |
|---|---|---|
| `asks_you` | Needs input | what it asks, in the agent's words |
| `under_way` | Working | what it works on; "Waits for 2 commands", "2 sub-agents work" |
| `at_rest`, `outcome`: `done` | Completed | Completed |
| `at_rest`, `computer_went_down` | Completed | Cut off by a restart |
| `at_rest`, `failed` | Completed | Failed |
| `at_rest`, `stopped_unanswered` (read, never written) | Completed | Waited too long for you |
| `at_rest`, `stopped` | Completed | Stopped |

The groups stand in this order: Needs input, Ready for review (at rest, with an open pull request the person hasn't seen to), Working, Completed. What failed or was stopped stands in the group Completed and says so itself, by a sign and the word, never by its colour alone. One that ended stands under History with the same words.
The small filled tag at the top of a session's own page, and nothing else, has shorter ones: INPUT, REVIEW, WORKING, DONE, FAILED, STOPPED. For the ear it says the state as everywhere. Nowhere beside "Needs input" does a time say since when; the exact one is in the details, under Session.

### 19.2 How a computer is reached (`Reachability`, DESIGN §5.3)

| State | Said |
|---|---|
| `Connected` | nothing; asked for: "Connected", and by which way |
| `Connecting` | Connecting to {server} |
| `DisconnectedByPerson` | Disconnected |
| `Offline` | Can't reach {server} |
| `Reconnecting` | Connection lost, trying again |
| `Unpaired` | Pairing ended |
| `VersionsApart` | Needs an update first |

### 19.3 A stopped session, and whether it starts again (`WhatNext`, PROTOCOL §6.10)

The person asks one thing: must I do something? So the sentence begins with that. A session "continues", and what the person does with one that stopped or ended is "Resume", as in Claude Code.

| State | Said | Buttons |
|---|---|---|
| `by_itself`, `at` | Continues at 14:20 by itself. | Keep it stopped |
| `by_itself`, no `at` | Continues by itself when the limit resets. | Keep it stopped |
| `ready` | {what the server says}, then the end of the offer: "Resume it by Sunday 11:00." | Resume now |
| `if_arranged` | {what the server says} | Resume automatically |
| `something_first` | First: sign in. Then it continues. (After `pay`, `key`, `address`, `hold`: "Then resume it.") | the errand's own |
| `not_from_here` | Only its own terminal can resume it. | none |

What the server says for these two (`says`): as many sentences as there are things to do.

| When | Sentence |
|---|---|
| nothing is left to look at first: what stood in the way was put right, or its time passed by more than 8 hours | Nothing is in its way any more. |
| words stand in its terminal's box | A line somebody began is still in its terminal, and resuming would run into it. Finish or clear that line there. |
| it was stopped 3 times within the hour | It was stopped three times within an hour. Look at what stops it before you resume it. |
| any `if_arranged` | It won't continue by itself unless you turn that on here. Then it does, as soon as nothing stands in its way. |

In the chat, once it has: "The limit reset, and it continued"; after a provider's silence "Its provider answers again, and it continued"; after a sign-in "You are signed in again, and it continued". When stands beside it, by the clock of whoever reads it, so the sentence has no time of its own. Where nobody knows what was over (an outage without a word), only "Continued".

### 19.4 What an agent lacks (`AccountHindrance`, PROTOCOL §6.10)

Whoever reads it has work waiting, and what helps is another thing for each cause. So no two begin alike: where the person can end it, the sentence is that errand; where somebody else must, it names them; where only time does, it names the moment. That the agent doesn't reply is left out, since the card stands there for nothing else.

| Trouble | Said |
|---|---|
| `held` | Contact support about the account for {agent}. (`organisation`: "Your organisation has turned {agent} off."; `plan_over`: "Renew the plan for {agent}.") |
| `other` | {agent} says: “…” (without words: "See what {agent} says in its terminal: the cause isn't known here.") |
| `pay` | Add to the balance for {agent}. (`own_cap`: "Raise your spending limit for {agent}."; `extra_use`: "Allow more extra usage for {agent}."; `prepaid`: "Add credit for {agent}.") |
| `sign_in` | Sign in to {agent}. |
| `wait`, `endsAt` | {agent}: usage limit reached. Resets at 14:20. (another day: "Resets Tuesday 09:00") |
| `wait`, no `endsAt` | {agent}: usage limit reached. When it resets isn't known. (`service`: "The maker's service doesn't answer {agent}.") |

### 19.5 An ask and how it ended (`AskReply`, `SettledOutcome`)

The person approves or denies, as in Claude Code. "Always allow" adds a permission rule, and where the rule goes stands under it. In the sentence after it the device is named: "Approved on Priya's phone".

| Reply | Button | Afterwards |
|---|---|---|
| `allow_always` | Always allow | Always allowed |
| `allow_lookups` | Allow reading in {folder} for this session | Reading allowed |
| `allow_once` | Approve ("Approve all 3") | Approved |
| `answer` | Send | Answered |
| `approve_plan` | Approve plan | Plan approved |
| `decline` | Skip | Skipped |
| `keep_planning` | Keep planning | Kept planning |
| `refuse` | Deny | Denied |

Ended without a reply: `gone` "No longer asked"; `stopped_unanswered`, which is read and never written, "No answer in time, so it stopped". What a mode or a rule refused before anybody was asked is "denied unseen". What only the computer can answer: "Approve or deny it at the computer." The agent reads, after a denial: "Denied by the person: this call doesn't run." A message is answered with "Reply". On a notification "Approve" and "Deny" stay whole.

Side by side stands what denies on the left and what approves on the right, of one size; for a tool's question in the app "Always allow" stands between the two, as "Always" on its key and whole for a screen reader; it opens what it reaches before anything is done. On a card are the two alone.

### 19.6 From when a change holds (`turnUnderway`)

| Word | Said |
|---|---|
| `follows` | From here on. |
| `keeps_old` | Takes effect from the next turn. |

### 19.7 Something newer than the app

On a row or a label: "Needs a newer app". Where there is room for a sentence: "{server} sent something that came after this app was made. A newer app can show it." Never the word on the wire, never "unknown", never a number of a version. The other way round, a server that is behind: "{server} is too old for this. Update Nebrio there."

### 19.8 A computer's battery

From `runsShort` "Getting low", from `runsOut` "About to run out", with the time left where it is known: "attic-box: about to run out, some 15 minutes left".

### 19.9 What stays closed, and what is over

| When | Said |
|---|---|
| a file closed by name | At the computer it opens normally. From afar it stays shut: a name like this often means a password or key inside. |
| a closed place | At the computer it opens normally. From afar it stays shut: programs keep their keys and sign-ins here. |
| a pairing code used, lapsed or replaced (`code_spent`) | The computer has moved on from this code. Have it show a new one, then scan that. |
| the browser's warning before the pairing page | see PROTOCOL §2.3 |

## 20. Variables that say where Claude Code goes and with what (DESIGN §10.37, SAFETY TS-165)

Rule: only the one place of DESIGN §10.37 gives a session any of these; every other start is without them, and what the server inherited of them is taken out. Those that aren't given are said empty (the ones that say a model only where a key is given: for a subscription they stay the person's) in the file of `--settings`, which stands above the person's and the folder's: Claude Code takes an empty value for none. A name of the same form that isn't here
is found by the last look before a start. By the alphabet. Settings that name a program whose words become a sign-in are said empty beside them: `apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `gcpAuthRefresh`; in an isolated session also `otelHeadersHelper` and `proxyAuthHelper`, which add lines to what is sent and get no sign-in.

| Entry | Says |
|---|---|
| `ANTHROPIC_API_KEY` | what it signs with |
| `ANTHROPIC_AUTH_TOKEN` | what it signs with |
| `ANTHROPIC_AWS_BASE_URL` | where it goes |
| `ANTHROPIC_BASE_URL` | where it goes |
| `ANTHROPIC_BEDROCK_BASE_URL` | where it goes |
| `ANTHROPIC_BEDROCK_MANTLE_BASE_URL` | where it goes |
| `ANTHROPIC_CUSTOM_HEADERS` | what is added to each request |
| `ANTHROPIC_DEFAULT_HAIKU_MODEL` | which model |
| `ANTHROPIC_DEFAULT_OPUS_MODEL` | which model |
| `ANTHROPIC_DEFAULT_SONNET_MODEL` | which model |
| `ANTHROPIC_FOUNDRY_BASE_URL` | where it goes |
| `ANTHROPIC_FOUNDRY_RESOURCE` | where it goes |
| `ANTHROPIC_MODEL` | which model |
| `ANTHROPIC_SMALL_FAST_MODEL` | which model |
| `ANTHROPIC_UNIX_SOCKET` | where it goes |
| `ANTHROPIC_VERTEX_BASE_URL` | where it goes |
| `CLAUDE_CODE_API_BASE_URL` | where it goes |
| `CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR` | what it signs with |
| `CLAUDE_CODE_CUSTOM_OAUTH_URL` | where it goes |
| `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` | what it signs with |
| `CLAUDE_CODE_OAUTH_TOKEN` | what it signs with |
| `CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR` | what it signs with |
| `CLAUDE_CODE_SESSION_ACCESS_TOKEN` | what it signs with |
| `CLAUDE_CODE_SKIP_ANTHROPIC_AWS_AUTH` | a cloud instead |
| `CLAUDE_CODE_SKIP_BEDROCK_AUTH` | a cloud instead |
| `CLAUDE_CODE_SKIP_FOUNDRY_AUTH` | a cloud instead |
| `CLAUDE_CODE_SKIP_MANTLE_AUTH` | a cloud instead |
| `CLAUDE_CODE_SKIP_VERTEX_AUTH` | a cloud instead |
| `CLAUDE_CODE_USE_ANTHROPIC_AWS` | a cloud instead |
| `CLAUDE_CODE_USE_BEDROCK` | a cloud instead |
| `CLAUDE_CODE_USE_FOUNDRY` | a cloud instead |
| `CLAUDE_CODE_USE_MANTLE` | a cloud instead |
| `CLAUDE_CODE_USE_VERTEX` | a cloud instead |
