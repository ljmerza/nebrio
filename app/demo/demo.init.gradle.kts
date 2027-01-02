// Adds the module `:demo` to the app's build, so that no file of the app has to know it. Once the app's own settings include it, this does nothing.
settingsEvaluated {
    if (rootDir.resolve("demo/build.gradle.kts").isFile && findProject(":demo") == null) include(":demo")
}
