#!/bin/sh
# Has the job's next steps use Java 21, which the build service keeps ready on every system under a name that ends in the processor's.
set -eu
for home in "${JAVA_HOME_21_X64:-}" "${JAVA_HOME_21_ARM64:-}" "${JAVA_HOME_21_arm64:-}"; do
  if [ -n "$home" ]; then
    echo "JAVA_HOME=$home" >>"$GITHUB_ENV"
    echo "Java from $home"
    exit 0
  fi
done
echo "The build service keeps no Java 21 here" >&2
exit 1
