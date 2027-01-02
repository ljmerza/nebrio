#!/bin/sh
# Installs the signed phone app on an emulated phone: release/steps/try-phone.sh <file> <folder for the marks> [<the app of the release before>]
set -eu
[ $# -ge 2 ] || { echo "release/steps/try-phone.sh <file> <folder> [<file>]" >&2; exit 64; }
. release/steps/only-here.sh
app=io.github.ljmerza.nebrio
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' version.json)
image='system-images;android-35;default;x86_64'
tools=$ANDROID_HOME/cmdline-tools/latest/bin
# A phone starts in 1 to 2 minutes here; asked every 5 seconds, three times that.
LOOKS=72

# The service's computers have the processor's help for this, and only root may use it at first.
sudo chmod 666 /dev/kvm
yes 2>/dev/null | "$tools/sdkmanager" --install emulator platform-tools "$image" >/dev/null
echo no | "$tools/avdmanager" create avd --force --name nebrio --package "$image"
"$ANDROID_HOME/emulator/emulator" -avd nebrio -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect &
phone=$!
trap 'kill "$phone" 2>/dev/null || :' EXIT
adb=$ANDROID_HOME/platform-tools/adb
looks=0
until [ "$("$adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do
  looks=$((looks + 1))
  [ "$looks" -le "$LOOKS" ] || { echo "the emulated phone didn't start" >&2; exit 1; }
  sleep 5
done

is_there() { "$adb" shell dumpsys package "$app" | grep -q "versionName=$version"; }
starts() {
  "$adb" shell monkey -p "$app" -c android.intent.category.LAUNCHER 1 >/dev/null
  # A start takes 2 to 5 s; whoever falls over does it by then.
  sleep 20
  [ -n "$("$adb" shell pidof "$app")" ] || { echo "the app started and ended by itself" >&2; "$adb" logcat -d -b crash | tail -n 40 >&2; exit 1; }
}
if [ -n "${3:-}" ]; then
  "$adb" install "$3"
  echo "The app of the release before is there; the new one goes over it."
fi
"$adb" install -r "$1"
is_there || { echo "the phone doesn't have $version" >&2; exit 1; }
starts
"$adb" uninstall "$app"
mark "$1" android "$2"
