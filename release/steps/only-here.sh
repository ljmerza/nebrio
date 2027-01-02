# Read by whatever installs something: only a computer of the build service that is thrown away afterwards may be changed.
if [ "${GITHUB_ACTIONS:-}" != true ] || [ "${RUNNER_ENVIRONMENT:-}" != github-hosted ]; then
  echo "This installs and removes programs, so it runs on a throwaway computer of the build service and nowhere else. Nothing was done." >&2
  exit 1
fi
sum_of() { if command -v sha256sum >/dev/null; then sum_line=$(sha256sum <"$1"); else sum_line=$(shasum -a 256 <"$1"); fi; echo "${sum_line%% *}"; }
# The mark of a try: which file it was, and on which computer.
mark() { mkdir -p "$3"; sum_of "$1" >"$3/${1##*/}@$2"; echo "${1##*/} passed on $2"; }
# A server that was just installed answers within seconds (asked once a second, half a minute is ten times that), and is the version of this release.
runs() { # nebrio, by its path
  for second in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
    case $("$1" status --json 2>/dev/null) in *"\"version\":\"$version\""*) return 0 ;; esac
    sleep 1
  done
  echo "the server $version didn't answer within $second seconds" >&2
  exit 1
}
