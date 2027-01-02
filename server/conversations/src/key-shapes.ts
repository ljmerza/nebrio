/**
 * What issued keys look like, one kind on a line, by the alphabet. The list only ever grows.
 *
 * **Source**: the rules of gitleaks (`public/gitleaks-gitleaks.toml`, MIT, named in the notices); where another stands behind, that one.
 * **What is taken**: every rule there whose key begins with, or holds, characters its issuer always puts there: three with a sign among them, or
 * four. **What isn't**: rules that need a service's name beside the key (what is named secret and what looks random is covered by `guard.ts`), and
 * rules for one kind of file.
 * **How much must follow**: half of the shortest the issuer makes, at least 8 characters and at most 16, for a key cut short is still one, and no
 * word goes on so long. A shape of capitals and digits alone must be whole, since headings are written so.
 */

/** What may follow, by the characters a kind uses. */
const HEX = "[0-9A-Fa-f]"
const LETTERS = "[0-9A-Za-z]"
const WORD = String.raw`[\w-]`
const DOTTED = String.raw`[\w.=-]`
const BASE64 = "[0-9A-Za-z+/=_-]"

const SHAPES: readonly (readonly [begins: string, goesOn: string])[] = [
  ["4b1d", String.raw`[0-9A-Za-z]{38}\b`], // ClickHouse Cloud; whole, since a commit may begin so
  ["_gitlab_session=", `${LETTERS}{16,}`],
  ["A3-[A-Z0-9]{6}-", "[A-Z0-9]{5,11}(?:-[A-Z0-9]{5}){3,4}"], // 1Password, secret key
  ["(?:A3T[A-Z0-9]|ABIA|ACCA|AKIA|ASIA)", String.raw`[A-Z0-9]{16}\b`], // AWS
  ["ABSK", `${BASE64}{16,}`], // Amazon Bedrock
  ["AGE-SECRET-KEY-1", "[02-9AC-HJ-NP-Z]{16,}"], // age
  ["AIza", `${WORD}{16,}`], // Google Cloud
  ["AKCp", `${LETTERS}{16,}`], // Artifactory
  ["API-", String.raw`[A-Z0-9]{26}\b`], // Octopus Deploy
  ["api_org_", "[A-Za-z]{16,}"], // Hugging Face, an organisation's
  ["bedrock-api-key-", `${BASE64}{16,}`],
  ["CLOJARS_", `${LETTERS}{16,}`],
  ["cmVmd", `${LETTERS}{16,}`], // Artifactory, a reference
  ["dapi", `${HEX}{16,}`], // Databricks
  ["do[oprt]_v1_", `${HEX}{16,}`], // DigitalOcean
  [String.raw`dp\.(?:ct|pt|sa|scim|st)\.`, `${DOTTED}{16,}`], // Doppler; the other letters from its page on token formats
  [String.raw`dt0c01\.`, `${DOTTED}{16,}`], // Dynatrace
  ["duffel_(?:live|test)_", `${DOTTED}{16,}`],
  ["EAA[ACM]", `${WORD}{16,}`], // Facebook pages, Square
  ["eyJrIjoi", `${BASE64}{16,}`], // Grafana, its older keys
  ["EZ[AT]K", `${LETTERS}{16,}`], // EasyPost
  ["fio-u-", `${DOTTED}{16,}`], // Frame.io
  ["FLW(?:PUB|SEC)K_TEST-", `${LETTERS}{8,}`], // Flutterwave
  ["(?:fm1[ar]|fm2|fo1)_", `${BASE64}{16,}`], // Fly.io
  ["gh[oprsu]_", `${LETTERS}{16,}`], // GitHub
  ["github_pat_", String.raw`\w{16,}`],
  ["gl(?:agent|cbt|dt|ffct|ft|imt|oas|pat|ptt|rt|soat)-", `${DOTTED}{10,}`], // GitLab
  ["glc_", `${BASE64}{16,}`], // Grafana Cloud
  ["glsa_", String.raw`\w{16,}`], // Grafana, a service's account
  ["GR1348941", `${WORD}{10,}`], // GitLab, registering a runner
  ["hf_", "[A-Za-z]{16,}"], // Hugging Face
  ["HRKU-AA", `${WORD}{16,}`], // Heroku
  [String.raw`hv[bs]\.`, `${WORD}{16,}`], // Vault
  ["ico-", `${LETTERS}{16,}`], // Infracost
  ["lin_api_", `${LETTERS}{16,}`], // Linear
  ["LTAI", `${LETTERS}{10,}`], // Alibaba Cloud
  ["npm_", `${LETTERS}{16,}`],
  ["ntn_", `${LETTERS}{16,}`], // Notion
  ["ops_eyJ", `${BASE64}{16,}`], // 1Password, a service's account
  ["p8e-", `${LETTERS}{16,}`], // Adobe
  ["pat[0-9A-Za-z]{14}\\.", `${HEX}{16,}`], // Airtable
  [String.raw`(?:pat|sat)\.[\w-]{22}\.`, `${DOTTED}{16,}`], // Harness
  ["pk_(?:live|test)_", `${LETTERS}{8,}`], // Stripe, the key a page may show: https://docs.stripe.com/keys
  ["PMAK-", `${WORD}{16,}`], // Postman
  ["pnu_", `${LETTERS}{16,}`], // Prefect
  ["pplx-", `${LETTERS}{16,}`], // Perplexity
  ["pscale_(?:oauth|pw|tkn)_", `${DOTTED}{16,}`], // PlanetScale
  ["pul-", `${HEX}{16,}`], // Pulumi
  ["pypi-", `${WORD}{16,}`],
  ["rdme_", `${LETTERS}{16,}`], // ReadMe
  ["(?:rk|sk)_(?:live|prod|test)_", `${LETTERS}{8,}`], // Stripe
  ["rubygems_", `${HEX}{16,}`],
  ["s-s4t2(?:af|ud)-", `${HEX}{16,}`], // Intra 42
  [String.raw`SG\.`, `${DOTTED}{16,}`], // SendGrid
  ["sgp_", String.raw`\w{16,}`], // Sourcegraph
  ["sha256~", `${WORD}{16,}`], // OpenShift
  ["shippo_(?:live|test)_", `${HEX}{16,}`],
  ["shp(?:at|ca|pa|ss)_", `${HEX}{16,}`], // Shopify
  ["sk-", `${WORD}{16,}`], // Anthropic, OpenAI and others
  ["sm_[aps]at_", `${LETTERS}{8,}`], // SettleMint
  ["sntry[su]_", `${BASE64}{16,}`], // Sentry
  ["sq0atp-", `${WORD}{11,}`], // Square
  ["tk-us-", `${WORD}{16,}`], // Scalingo
  [String.raw`v1\.0-`, `${HEX}{16,}`], // Cloudflare, the origin's
  ["xapp-", `${WORD}{8,}`], // Slack, an app's
  ["xkeysib-", `${WORD}{16,}`], // Brevo
  ["xox[a-z](?:[.]xox[bp])?-", `${WORD}{8,}`], // Slack
  ["ZXlK", `${BASE64}{16,}`], // a web token in base64
]

/** The same where what the issuer always writes stands further in, or is an address. */
const INSIDE: readonly string[] = [
  String.raw`\b(?:authress|ext|sc|scauth)_[0-9A-Za-z]{5,30}\.[0-9a-z]{4,6}\.acc[_-][0-9a-z-]{10,32}\.[\w+/=-]{16,}`, // Authress
  String.raw`\b[0-9A-Za-z]{14}\.atlasv1\.[\w=-]{16,}`, // HashiCorp Terraform
  String.raw`\b[0-9A-Za-z]{6}_[0-9A-Za-z]{29}_mmk\b`, // MaxMind
  String.raw`\b\d{15,16}[%|][\w-]{16,}`, // Facebook
  String.raw`\bs\.[0-9A-Za-z]{24}\b`, // Vault, its older ones
  String.raw`\bhooks\.slack\.com/(?:services|triggers|workflows)/[\w+/-]{16,}`, // Slack: whoever has the address may write
  String.raw`\b[0-9a-z]{1,63}\.webhook\.office\.com/webhookb2/[\w@/-]{16,}`, // Microsoft Teams: the same
  String.raw`(?<![\w.~-])[\w.~]{3}\dQ~[\w.~-]{16,}`, // Azure
]

export const KEY_SHAPES: readonly RegExp[] = [
  ...SHAPES.map(([begins, goesOn]) => new RegExp(`${/^\w/.test(begins) || begins.startsWith("(") ? "\\b" : ""}(?:${begins})${goesOn}`, "g")),
  ...INSIDE.map((shape) => new RegExp(shape, "g")),
]
