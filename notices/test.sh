#!/bin/sh
# Every test of the notices, on the real products too: sh notices/test.sh
# Builds both apps first (some minutes the first time). Needs Node 24, the JDK (JAVA_HOME), Android's tools (ANDROID_HOME), and what Gradle fetched before; it uses no network.
# GRADLE_WORDS: what Gradle is called with; without it, no network and no more than a small computer has.
# shellcheck disable=SC2086
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../app"
./gradlew ${GRADLE_WORDS:---offline -Dorg.gradle.jvmargs=-Xmx3g --max-workers=4} :desktop:createDistributable :desktop:writeResolved
./gradlew ${GRADLE_WORDS:---offline -Dorg.gradle.jvmargs=-Xmx3g --max-workers=4} :phone:assembleRelease :phone:resolvedParts
./gradlew --offline --stop >/dev/null

cd "$here"
npm run --silent types
NEBRIO_BUILT=1 exec node --test --test-concurrency=2 'test/*.test.ts'
