/** Names of Nebrio's own that this part puts on a computer, on the network or in an environment (DESIGN §10.1, §11.1, §11.2; STORAGE §1). */
export const HOST = "nebrio-host"
/** The app's Android package. */
export const ANDROID_PACKAGE = "io.github.ljmerza.nebrio"
/** The build to try, as `app/phone/build.gradle.kts` names it: an app of its own beside the one in use. A file with any other id is never sent to a phone. */
export const TRIAL_PACKAGE = `${ANDROID_PACKAGE}.trial`
/**
 * The name of a line in the app's own manifest (`app/phone/src/main/AndroidManifest.xml`). The older Nebrio's phone app has the same package and higher
 * numbers, but not this: without it a file is never offered, for it would be taken for a newer one, and no phone can put it over this app.
 */
export const PHONE_MARK = "nebrio.phone.app"
/** Set by the service that runs the server: it can be started again by itself. */
export const SERVICE_VARIABLE = "NEBRIO_SERVICE"
/** What is said to the places that updates come from. No name of a computer or a person. */
export const USER_AGENT = HOST
export const SERVER_LOG_FILE = `log/${HOST}.log`
export const DEBUG_LOG_FILE = "log/debug.log"
export const APP_LOGS_PATH = "/v1/app-logs"
/** The files of a release (DESIGN §11.2). */
export const MANIFEST_FILE = "nebrio-release.json"
export const serverArchive = (version: string): string => `${HOST}-${version}.tar.gz`
export const fileForPhone = (version: string): string => `nebrio-phone-${version}.apk`
/** The build to try as it lies in the state folder; no release has it. */
export const trialForPhone = (version: string): string => `nebrio-phone-trial-${version}.apk`
/** `phoneApp` of any version. */
export const FILE_FOR_PHONE = /^nebrio-phone-(\d+\.\d+\.\d+)\.apk$/
