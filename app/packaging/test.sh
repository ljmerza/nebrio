#!/bin/sh
# Every test of the packages: sh packaging/test.sh
# Builds the app first, as the packages take it, and has Gradle write down what it is made of. Needs the JDK (JAVA_HOME), Node 24, gcc, dpkg, squashfs-tools,
# xdg-utils, desktop-file-utils, glib's gio, cpio, Python 3 and Xwayland.
# GRADLE_WORDS: what Gradle is called with; without it, no network and no more than a small computer has.
# shellcheck disable=SC2086
set -eu
cd "$(dirname "$0")/.."
./gradlew ${GRADLE_WORDS:---offline -Dorg.gradle.jvmargs=-Xmx3g --max-workers=4} :desktop:createDistributable :desktop:writeResolved \
  :desktop:test --tests 'nebrio.desktop.PackagedTest' --tests 'nebrio.desktop.SystemPartsTest'
# Only the build is wanted of it, and it would keep its memory.
./gradlew --offline --stop >/dev/null
cd packaging
# Two files at once: two of them start the real app, and pack all of it.
exec node --test --test-concurrency=2 'test/*.test.ts'
