# What waits beside a session until the server asks how much it wrote (door/count.py): a small shell, so that a session at rest costs two megabytes
# and not a runtime. `ask` is a pipe in a folder only the server and this container reach; a line in it is the number of the count and the most files.
# $1: the program that counts, $2: the folder both write in, the rest: what is counted.
program=$1
out=$2
shift 2
cd "$out" || exit 1
rm -f ask
mkfifo -m 622 ask || exit 1
exec 3<>ask
while read -r n most <&3; do
  case "$n$most" in '' | *[!0-9]*) continue ;; esac
  python3 -I -S -c "$program" "$out" "$n" "$most" "$@"
done
