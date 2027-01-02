/** What a command and a script's name are compared by (DESIGN §10.31): a table of a hundred commands, and what may never become alike. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { likeCommand, likeKept, likeName } from "../src/alike.ts"
import { LIKE_KEPT } from "../src/limits.ts"

/** As written, and as compared. `=`: as it is. */
const TABLE: [string, string][] = [
  // Nothing to leave off.
  ["npm test", "="], ["npm run stall", "="], ["./build-all.sh", "="], ["make -j", "="], ["tail -f server.log", "="], ["cargo watch -x check", "="], ["go test ./...", "="], ["docker compose up", "="],
  ["git status --short", "="], ["ls -la src/", "="],
  // Blanks.
  ["npm   test", "npm test"], ["  npm test  ", "npm test"], ["npm\ttest", "npm test"], ["npm test   --   --watch", "npm test -- --watch"], ["make \t all", "make all"],
  // A folder gone to first.
  ["cd web && npm run stall", "npm run stall"], ["cd /srv/app && npm run stall", "npm run stall"], ["cd '/srv/my app' && npm run stall", "npm run stall"], ['cd "/srv/my app" && npm run stall', "npm run stall"],
  ["cd my\\ app && npm run stall", "npm run stall"], ["cd a && cd b && make", "make"], ["cd \"$HOME/app\" && make", "make"], ["cd web; npm run stall", "="], ["cd web || exit", "="], ["cd web", "="], ["cd web && ", "cd web &&"],
  ["(cd web && npm run stall)", "="], ["cd web && make && make install", "make && make install"], ["echo cd web && make", "="],
  // Variables in front.
  ["PORT=3000 npm run stall", "npm run stall"], ["A=1 B=2 make", "make"], ["NAME='two words' make", "make"], ['NAME="two words" make', "make"], ["NODE_ENV=production PORT=80 node server.js", "node server.js"],
  ["cd web && PORT=3000 npm run stall", "npm run stall"], ["PORT=3000 cd web && npm run stall", "npm run stall"], ["EMPTY= make", "make"], ["PORT=3000", "PORT=#"], ["env PORT=3000 make", "env PORT=# make"], ["make PORT=3000", "make PORT=#"],
  ["export A=1", "export A=#"], ["A-B=1 make", "A-B=# make"], ["1A=2 make", "#A=# make"],
  // Behind and into a file.
  ["npm run stall &", "npm run stall"], ["npm run stall&", "npm run stall"], ["npm run stall > dev.log", "npm run stall"], ["npm run stall >dev.log", "npm run stall"], ["npm run stall >> dev.log", "npm run stall"],
  ["npm run stall 2>&1", "npm run stall"], ["npm run stall > dev.log 2>&1", "npm run stall"], ["npm run stall > dev.log 2>&1 &", "npm run stall"], ["npm run stall &> dev.log", "npm run stall"], ["npm run stall &>> dev.log", "npm run stall"],
  ["npm run stall 2>/dev/null", "npm run stall"], ["npm run stall < /dev/null", "npm run stall"], ["npm run stall > 'my log.txt'", "npm run stall"], ["npm run stall >| dev.log", "npm run stall"],
  ["cd web && PORT=1 npm run stall > /tmp/a.log 2>&1 &", "npm run stall"], ["make > out.txt && cat out.txt", "="], ["make | tee make.log", "="], ["make > a.log | cat", "="], ["sleep 5 & wait", "sleep # & wait"], ["> out.txt", "="],
  // Numbers.
  ["sleep 30", "sleep #"], ["sleep 3600", "sleep #"], ["python3 -m http.server 8080", "python# -m http.server #"], ["gh run watch 1234567890", "gh run watch #"], ["curl http://127.0.0.1:5173/", "curl http://#.#.#.#:#/"],
  ["head -n 20 a1b2.txt", "head -n # a#b#.txt"], ["seq 1 10", "seq # #"], ["test -v 1.2.3", "test -v #.#.#"], ["job-007", "job-#"], ["kill -0 4711", "kill -# #"],
  // Signs inside quotes are no signs.
  ['echo "a > b"', "="], ["echo 'run &'", "="], ['echo "x" > "y z"', 'echo "x"'], ["grep '&&' file", "="], ['git commit -m "Fix #12 & more"', 'git commit -m "Fix ## & more"'], ["echo \"say \\\"hi\\\"\" &", "echo \"say \\\"hi\\\"\""],
  ["echo a\\&", "="], ["echo a\\ \\> b", "="], ["bash -c 'npm run stall &'", "="], ["echo it\\'s &", "echo it\\'s"],
  // What can't be taken apart for sure stays as it is, numbers and all.
  ["echo 'open 1", "="], ['echo "open 1', "="], ["for i in $(seq 1 10); do echo $i; done", "="], ["echo `date +1`", "="], ['echo "$(date +1)" > a.log', "="], ["cat <<EOF\n1\nEOF", "="], ["cat <<< 12", "="], ["make 1\nmake 2", "="],
  ["diff <(ls 1) <(ls 2)", "="], ["npm run stall # port 3000", "="], ["echo 5\\", "="], ["tee >(cat 1) 2", "="], ["cd $(git rev-parse --show-toplevel) && make 1", "="],
  // Other scripts, other letters.
  ["pytest -k \"slow and not net\"", "="], ["./run.sh && ./done.sh", "="], ["timeout 60 npm test 2> err.log", "timeout # npm test"], ["CI=1 npm test &", "npm test"],
  ["echo Grüße 12", "echo Grüße #"], ["make 建物 3", "make 建物 #"],
]

test("a table of a hundred commands: what is left off, what stays", () => {
  assert.ok(TABLE.length >= 100, `${TABLE.length}`)
  assert.equal(new Set(TABLE.map(([c]) => c)).size, TABLE.length)
  for (const [command, want] of TABLE) assert.equal(likeCommand(command), want === "=" ? command : want, command)
})

test("taken apart once more it is the same, and never empty", () => {
  for (const [command] of TABLE) {
    const like = likeCommand(command)
    assert.notEqual(like, "", command)
    // The sign for a number begins a remark when it stands alone: then nothing more is taken off.
    if (!/(^|\s)#/.test(like)) assert.equal(likeCommand(like), like, command)
  }
})

test("different work stays different: another script, folder, file or option is never alike", () => {
  const all = ["npm test", "npm run test", "npm test -- a", "npm test -- b", "make a", "make b", "./a.sh", "./b.sh", "node a.js", "node a.js --once", "echo '1", "echo '2"]
  assert.equal(new Set(all.map(likeCommand)).size, all.length)
})

test("a script's name: its blanks and numbers, and nothing left off", () => {
  assert.deepEqual(["Print proofs", " Print   proofs ", "Part 3 of 12", "Don't print 3", "A=1 build > all", "cd web && make"].map(likeName), ["Print proofs", "Print proofs", "Part # of #", "Don't print #", "A=# build > all", "cd web && make"])
})

test("as it is kept: short ones whole; a secret in it is covered, a long one cut, and two that differ there stay two", () => {
  assert.equal(likeKept("npm test"), "npm test")
  const [a, b] = ["deploy --token pearplumpear", "deploy --token sloequincefig"].map(likeKept)
  assert.notEqual(a, b)
  assert.ok(!a.includes("pearplumpear") && a.startsWith("deploy --token ⟦hidden⟧"), a)
  const long = "x ".repeat(LIKE_KEPT)
  assert.notEqual(likeKept(`${long}a`), likeKept(`${long}b`))
  assert.ok(likeKept(`${long}a`).length < LIKE_KEPT + 50)
  assert.equal(likeKept(`${long}a`), likeKept(`${long}a`))
})
