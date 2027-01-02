# Release build: shrunk, but nothing renamed, so whatever is found by name keeps working: the classes named in
# the manifest (activities, receivers, the service, the widget's provider, the application), the core's JSON written by
# hand (no reflection), OkHttp's and zxing's own rules, and the stack traces the debug log keeps read as written.
-dontobfuscate
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Components Android makes by name (AGP keeps manifest classes too; said here so it never depends on that).
-keep class nebrio.phone.PhoneProcess { <init>(); }
-keep class nebrio.phone.PhoneActivity { <init>(); }
-keep class nebrio.phone.PageActivity { <init>(); }
-keep class nebrio.phone.KeepAliveService { <init>(); }
-keep class nebrio.phone.AnswerReceiver { <init>(); }
-keep class nebrio.phone.InstallReceiver { <init>(); }
-keep class nebrio.phone.StartAgainReceiver { <init>(); }
-keep class nebrio.phone.WidgetProvider { <init>(); }

# The core and the look are written for the JVM too: names of the desktop's classes they never reach on Android.
-dontwarn java.awt.**
-dontwarn javax.swing.**
-dontwarn javax.imageio.**
-dontwarn javax.naming.**
-dontwarn java.lang.management.**
-dontwarn sun.**
