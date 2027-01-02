pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "nebrio-apps"
// core: the connection and the three minds, nothing drawn. look: colours, words and pieces. screens: what both apps draw. phone and desktop: each app.
include(":core", ":look", ":screens", ":phone", ":desktop")
// together: the app's real core and the real server beside the app (..) on one test bed.
include(":together")
