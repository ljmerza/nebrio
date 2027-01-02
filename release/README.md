# A release

One action makes, signs, tries and publishes a release: **Actions → Release → Run workflow**, on the main branch. It asks nothing, and either publishes a whole release or nothing.

## Once, before the first one

Until all of this is there, the action ends in its first minute and names what is missing.

**In the repository's files**

| File | What |
|---|---|
| `server/upkeep/releases.json` | `repository`: `owner/name`. `number`: the `id` that `https://api.github.com/repos/<owner>/<name>` answers. This is the one place for both; servers and installers read the same file |
| `release/owner.json`, `commitAddress` | the address your commits carry. The action refuses when a commit has another, before it is published for everybody |
| `release/owner.json`, `phoneCertificate` | which key signs the phone app, from the first release on: its certificate's SHA-256, 64 letters and digits, the letters small. How to make the key and read this from it is below |
| `package/maker.json` | `maintainer`: `Name <address>`, printed in the packages |
| `package/node.json` | the Node that the packages bring: `node package/src/node-copy.ts pin` writes it |

**On the code host**

1. The repository is public: servers fetch from it without a key.
2. *Settings → Environments*: one named `release`, with *Deployment branches* limited to `main`. The keys go into its secrets, not into the repository's: so no other branch and no other job can reach them. You may add yourself as a reviewer; each of the three signing jobs then waits for your yes.
3. *Settings → Actions → General → Workflow permissions*: *Read repository contents*.
4. *Settings → General → Releases*: *Enable release immutability*. The action never changes what is out; this holds everybody else to it too.

5. *Settings → Advanced Security*: *Private vulnerability reporting*. `SECURITY.md` leads people there.

**The keys**, in the environment `release`

| Secrets | Without them |
|---|---|
| `NEBRIO_SIGNING_STORE` (the key store of the phone app: `base64 -w0 phone.p12`), `NEBRIO_SIGNING_STORE_PASSWORD`, `NEBRIO_SIGNING_KEY_ALIAS`, `NEBRIO_SIGNING_KEY_PASSWORD` | there is no release |
| `NEBRIO_MAC_KEYS` (a `.p12` with both "Developer ID" keys, as base64), `NEBRIO_MAC_KEYS_PASSWORD`, `NEBRIO_MAC_INSTALLER_KEY`, `NEBRIO_MAC_PROGRAM_KEY` (the names of the two), `NEBRIO_MAC_NOTARY_ID`, `NEBRIO_MAC_NOTARY_TEAM`, `NEBRIO_MAC_NOTARY_PASSWORD` | with none, the files for Macs go out unsigned and the release says so; with only some, they are left out |
| `NEBRIO_WINDOWS_KEY` (a `.pfx` as base64), `NEBRIO_WINDOWS_KEY_PASSWORD` | the same for Windows |

**Making the phone app's key.** Once, on a computer of yours, with the JDK's `keytool`. It asks for a password; name and place can stay unknown.

```
keytool -genkeypair -keystore phone.p12 -storetype PKCS12 -alias nebrio -keyalg RSA -keysize 4096 -validity 20000
keytool -list -v -keystore phone.p12 -alias nebrio | sed -n 's/.*SHA256: //p' | tr -d ':' | tr 'A-F' 'a-f'
```

The second line prints what goes into `phoneCertificate`. The alias is `NEBRIO_SIGNING_KEY_ALIAS`, and the one password is both `..._PASSWORD`s. Keep the file and its password where you won't lose them, and never in the repository: Android takes an update only from the key that signed the app it has, so without this one everybody would have to take the app off and put it on anew. That is what this first release already asks of whoever has the older Nebrio's phone app, whose key was another.

**The two actions of others.** `release.yml` names each by a commit. Compare these once with what their maker published; if one is wrong, the first job that uses it ends, and nothing goes out:

```
git ls-remote --tags https://github.com/actions/upload-artifact v6.0.0
git ls-remote --tags https://github.com/actions/download-artifact v7.0.0
```

## Each time

1. Write the new number into `version.json`. It only grows; a number is used once.
2. Write what changed, for the people who use it, into `release/notes/<number>.md`. The apps show it as "What's new". What is missing or not signed is added by itself.
3. Commit, push to `main`, and run the action.

## When something doesn't work

- **A file for the desktop, or a server package, fails**: the release goes out without it, and says so in its list and its notes. The number isn't used again for it; it comes with the next one.
- **The server's archive, the phone app or `install-host.sh` fails**: nothing goes out. Mend it and run the action again, with the same number.
- **It breaks off while publishing**: a draft is left that nobody else sees. The next run takes it away.
- **Something bad went out**: publish the next number. Servers never go back to an older one.

## Trying it without publishing

`node release/test/run.ts` runs the whole workflow file against a repository, a build service and a code host that are all made up, on this computer. It needs Linux, Node 24, a JDK, `ANDROID_HOME` with the build tools and one platform, `dpkg-deb` and `zip`; it takes 5 to 12 minutes and sends nothing anywhere.
