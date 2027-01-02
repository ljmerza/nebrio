/**
 * Every number of this part, with its reason. Those of the contract name their place in
 * it; "own" marks a number the contract leaves to the server, with why it is what it is.
 */
export const KB = 1024
export const MB = 1024 * KB
export const GB = 1024 * MB
export const SECOND = 1000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export const FILES = {
  /** The largest photos phones make themselves (200 megapixels) reach some 30 MB; under 7 s on 40 Mbit/s. */
  viewBytes: 32 * MB,
  /** Characters. As long as a message may be, 40 pages, which a phone lays out in under a second. */
  textShown: 100_000,
  /** A system image or a film fits; on 40 Mbit/s it takes 7 minutes. */
  downloadBytes: 2 * GB,
  /** 100 screens of ten and about 100 kB; whoever has more searches. */
  entries: 1000,
  /** A disk that was asleep needs 5 to 8 s to answer; a question to the user never answers by itself. */
  computerAsksMs: 10 * SECOND,
  /** ts/files.ts: the parts of a path above a listing. Deeper than anybody's folders. */
  crumbs: 100,
  /** ts/frames.ts: the longest path a request holds, as long as Linux takes one (PATH_MAX). */
  path: 4096,
  /** Own: links followed on one path, as many as Linux follows before it says ELOOP. */
  links: 40,
  /** Own: how long it is taken to stand where the private places' links lead. A person who moves a folder doesn't notice a second. */
  reallyMs: SECOND,
  /** Own: bytes read and sent at once: one turn of the disk and of the line. */
  chunk: 64 * KB,
  /** Own: a file's first bytes, by which a picture is told: the longest mark (WebP's) ends at 12. */
  head: 16,
} as const

/** How far a folder is gone through before one yes may cover searching it. */
export const LOOK_INTO = {
  /** Own: a project without its fetched packages has a tenth of it. */
  entries: 20_000,
  /** Own: the hook that waits for it has a second in all (DESIGN §10.27), and the asks' part 0.7 of it. */
  ms: 500,
} as const

export const UPLOADS = {
  /** A photo as the camera wrote it (18 MB) or a log of 200,000 lines; on a mobile uplink of 5 Mbit/s 40 s. */
  bytes: 25 * MB,
  /** Two lines of a card. */
  name: 72,
  /** Of a longer name so much of its end, where number, date and version stand: `-03-04_0012.tar.gz.sha256` has 25. The middle goes. */
  nameEnd: 27,
  /** As long as a link to the conversation still leads somewhere: a chat that opens shows its pictures. */
  days: 90,
  /** Own: one that never came to its end: a phone without a network over night, and once more. */
  unfinishedDays: 2,
  /** Own: the longest name in a path. A home folder encrypted with eCryptfs holds 143 bytes of one, every other file system more. */
  pathNameBytes: 143,
  /** Own: the longest ending that is kept on a name too long or without a letter; `.mobileprovision` has 15. By it an agent knows how to open the file. */
  pathEnding: 15,
  /** Own: five messages, each with all the files it can carry (12); past that a broken app sends, and the disk fills. */
  newPerHour: 60,
  /** Own: two pieces a second: a resumed upload on a bad line stays far below it. */
  putsPerMinute: 120,
  /** Own: a second one of the same file while the first still arrives: a broken connection is noticed by then. */
  busySeconds: 5,
  /** Own: what is kept is looked through every hour; a day's rest more or less matters to nobody. */
  sweepMs: HOUR,
} as const

export const LINKS = {
  /** Used by the app itself at once: three tries on the slow way of 10 s. */
  ticketMs: 30 * SECOND,
  /** Own: pictures held for comparisons, all together: two sides of the largest (32 MB) for each of two pages. */
  ticketBytes: 128 * MB,
  /** A sitting: an afternoon's work on a page. Opening it again from the app is one tap. */
  webMs: 3 * HOUR,
  /** Own: links of one device: far more than are opened in a sitting; the oldest goes. */
  webPerDevice: 50,
  /** Own: browsers open six connections to one place: three pages at once behind one address. */
  webPerSource: 18,
  /** Own: four such addresses: phone and tablet, at home and on the way. */
  webConnections: 72,
  /** Own: a page's server may think so long, as a browser waits for one; a stranger holds no place for longer. */
  webIdleMs: MINUTE,
  /** Own: how soon an open WebSocket ends after its link or its device's pairing did: a person who took a device away looks whether it holds. */
  webLookMs: 2 * SECOND,
  /** The slow way's number: a request's head comes in one packet. */
  webHeadMs: 10 * SECOND,
  /** Own: a request with a body to a site: an upload of the largest attachment over a slow line. */
  webRequestMs: 10 * MINUTE,
  /** Own: a page fetches its parts one after the other within it. */
  webKeepAliveMs: 5 * SECOND,
} as const

export const FOLDERS = {
  /** The app checks the same as the person types. */
  name: 72,
  /** ts/connection.ts, `allowedFolders`: ten screens of ten. Whoever has more no longer looks whether each is still wanted. */
  allowed: 100,
  /** Own: of a path in a question: eight lines on a phone. */
  pathShown: 400,
  /** Own: one screen of the chooser. */
  recent: 10,
  /** Own: the projects of a very busy projects folder; whoever has more types. */
  projects: 500,
  /** Own: names from elsewhere: twenty screens. */
  elsewhere: 200,
  /** Own: a search between two keys (pauses of 400 ms). */
  searchMs: 400,
  /** Own: names looked at in that time, from a disk that has them in memory. */
  searched: 5000,
  /** Own: how deep it is searched: `~/work/client/project`. */
  depth: 3,
  /** Own: from three letters on one may be wrong: of two, one alone would be right, and half of all names have it. */
  slipFrom: 3,
  /** Own: a host's name (RFC 1035: 253) and a short way; a longer one says nothing on a card. */
  repositoryLetters: 300,
  /** Own: a repository's settings read for its name; they have some hundred bytes. */
  settingsBytes: 64 * KB,
} as const

export const LOOK = {
  /** PROTOCOL §9, NS-3: 2 s in all. A look's own time; its thread is ended `graceMs` later, whatever it is doing. */
  lookMs: 1800,
  graceMs: 200,
  /** PROTOCOL §4.4: what is at stake is found out within 2 s, the start of a thread and all else included. */
  stakeMs: 2 * SECOND,
  stakeJobMs: 1_500,
  /** 16 folders, 2,000 files, 200 commits: nobody reads more than 2,000 names. */
  places: 16,
  files: 2000,
  /** ts/changes.ts: a branch's name. Own: a commit's first line: two rows of a phone's page. */
  branch: 255,
  firstLine: 200,
  commits: 200,
  /** PROTOCOL §10.1: a session's own changes; and a project's last commits. */
  changesShown: 500,
  projectCommits: 20,
  /** PROTOCOL §10.1, §1.7: a side larger than what can be viewed isn't read. */
  side: FILES.viewBytes,
  /** NS-3: an object, a look: as the largest file that can be viewed; three of them. */
  objectBytes: 32 * MB,
  lookBytes: 96 * MB,
  /** 100 screens of 50 lines. */
  diffLines: 5000,
  /** ts/changes.ts: characters, as much as is shown of a file. */
  diffCharacters: FILES.textShown,
  /** ts/changes.ts: stretches in one comparison. */
  diffHunks: 1000,
  /** Lines shown around a change, as every tool that compares does. */
  around: 3,
  /** ts/changes.ts: names of a commit's files. */
  commitPaths: 100,
  /** PROTOCOL §10.1: at most every 2 s, and every 10 s while nothing told. */
  gapMs: 2 * SECOND,
  everyMs: 10 * SECOND,
  /** PROTOCOL §10.1: a connection's targets. Phone, tablet, a window and one to spare. */
  followed: 4,
  /** Own: a refusal for too many followed: closing a page takes a moment. */
  followedRetrySeconds: 30,
  /** Own: targets looked at for all connections together: four devices with four each. */
  targets: 16,
  /** Own: a look takes at most a fifth of the time, so a large folder doesn't hold the computer. */
  rest: 5,
  /** Own: what comes in a burst (an agent writes three files) is looked at together. */
  joinMs: 100,
  /** Own: folders watched for one target; the rest is found by the look every 10 s. */
  watched: 64,
  /** DESIGN §9.1: the session card's facts, at most every 30 s for a folder; own: folders remembered, some more than a list shows. */
  factsMs: 30 * SECOND,
  factsKept: 200,
  /** Own: how long an answer waits for the conversation to be read; a request has 9 s in all. */
  newsMs: 3 * SECOND,
  /** Own: how long a look waits for a thread. */
  waitMs: 3 * SECOND,
  /** Own: two threads: one for what a person waits for, one for what is kept up to date. */
  threads: 2,
  /** Own: a thread that doesn't begin in this time never will; one without work goes after half a minute. */
  threadStartMs: 5 * SECOND,
  threadIdleMs: 30 * SECOND,
} as const

export const BEFORE = {
  /** Text files over 2 MB are made by programs; a hundred of the largest. */
  fileBytes: 2 * MB,
  sessionBytes: 200 * MB,
  /** 7 days after it ends. A listed session is noted daily, so a day more is at least the seven. */
  daysAfter: 7 + 1,
  /** Own: an agent's tool waits for the copy no longer than one notices. */
  waitMs: 300,
  /** Own: files noted of one session, ten times what a view lists; and folders it began in. */
  files: 5000,
  folders: 64,
} as const

export const WORK = {
  /** PROTOCOL §9: gives up after 5 s; its thread is ended `LOOK.graceMs` later. */
  readMs: 4800,
  /** Own: a request has 9 s in all: bringing gives up by itself before that, and puts back what it did. */
  bringMs: 7500,
  /** Own: putting back isn't stopped half way because time is up; no disk takes so long for 2,000 files. */
  undoMs: MINUTE,
  /** Own: writing 2 GB at 20 MB/s, a slow disk's speed. */
  copyMs: 2 * MINUTE,
  /** Own: two million files taken away one by one at 10,000 a second; the next start goes on with the rest. */
  removeMs: 4 * MINUTE,
  /** Own: 200 MB compared and written. */
  patchMs: MINUTE,
  /** PROTOCOL §9: 2,000 files, 200 commits. */
  files: 2000,
  commits: 200,
  /** Own: files named beyond the 2,000, so that marked ones can come first; the rest is only counted. */
  named: 20_000,
  /** Own: more commits than this and nothing can be brought: no session writes them. */
  commitsAll: 5000,
  /** A large project without its fetched packages is under 1 GB. */
  copyBytes: 2 * GB,
  patchBytes: 200 * MB,
  /** Own: the largest single file carried as one of git's objects: it is held in memory whole. */
  objectBytes: 512 * MB,
  /** Own: what is inflated or read in one look at a copy's work: eight looks at a project, in a thread of `REPO.threadMb` that holds one object at a time. */
  lookBytes: 512 * MB,
  /** Own: looking once more after something moved, to say how it stands now. */
  againMs: 2 * SECOND,
  /** Own: a long job's thread is ended so long after its own end: it takes away what it had made. */
  overMs: 5 * SECOND,
  /** ts/sealed-work.ts: names in `sameFiles` and `notBrought`; ts/isolated.ts: `closed`. */
  listed: 100,
  /** Own: making the repository for a push; reading where the code is kept; reading lock files. */
  outgoingMs: 20 * SECOND,
  placeMs: 2 * SECOND,
  packagesMs: 10 * SECOND,
  /** ts/isolated.ts: the session's own commit messages, whole; own: each no longer than a page a person reads, all of them no more than a quarter of a frame. */
  messages: 200,
  messageBytes: 64 * KB,
  messagesBytes: MB,
  /** From one lock file at most 5,000 entries, 20 MB: twice the largest one meets. */
  packages: 5000,
  lockBytes: 20 * MB,
  /** Own: what one crate builds on, and all of them together; past it, it isn't known. */
  buildsOn: 500,
  buildsOnAll: 100_000,
  /** Own: files one package may have (one for each kind of computer), and letters in a line of a lock file. */
  lockFiles: 300,
  lockLine: 4000,
  /** Own: branches of the place known here, to see that a name is free. */
  branchesKnown: 2000,
  /** ts/sealed-work.ts, PROTOCOL §11.2: the project's list: 80 letters a line. */
  protectedLines: 200,
  protectedBytes: 16 * KB,
  /** ts/sealed-work.ts: marks on one file, and letters of the project's own line. */
  marks: 8,
  ruleLetters: 500,
  /** Letters of names in a yes: half of the longest text asked about; what doesn't fit is counted. */
  namesInYes: 1500,
  /** The sample of `busy`: a bringing is over by then. */
  busySeconds: 10,
  /** ts/frames.ts: the longest name of a branch. */
  branch: 200,
  /** Own: how long the server waits at its own end for what is under way; the next start undoes the rest. */
  stopMs: 2 * SECOND,
  /** Own: how long a job waits for a thread: a request's 9 s hold this and the reading. */
  waitMs: SECOND,
} as const

export const SEALED = {
  /** ts/sealed-work.ts: what is said of a list that couldn't be read. */
  listSays: 300,
  /** Own: letters of a session's name, and of a branch's, in a sentence: what a list's line shows. */
  name: 120,
  branchSaid: 80,
  /** Own: works remembered as they were last read, so that a yes needn't wait for a second look: more than anybody has open. */
  worksSeen: 8,
  /** ts/common.ts: files named in `realFolder`; own: of them in the sentence. */
  sameFiles: 20,
  sameFilesSaid: 3,
} as const

export const PUSH = {
  /** 60 s carry 37 MB at 5 Mbit/s; a pull request is one small call. */
  pushMs: 60 * SECOND,
  pullMs: 30 * SECOND,
  /** To read a pull request's text and change it. */
  proposalMs: 10 * MINUTE,
  /** Own: a push's request has 100 s in all; the pull request gets what is left, and no less than a quick answer needs. */
  wholeMs: 95 * SECOND,
  leastMs: 5 * SECOND,
  /** Own: asking a program for the settings or whether somebody is signed in: a proposal has 9 s in all; asking the place for a branch: the slow way. */
  settingsMs: 5 * SECOND,
  askMs: 10 * SECOND,
  /** ts/isolated.ts: a draft's title and text. */
  title: 256,
  text: 60_000,
  /** ts/isolated.ts: the author's name with the address; a program's own words in a sentence, which has room for 500. */
  author: 300,
  words: 200,
  /** Own: with `nebrio/` before it and a number behind it a line of 42 letters: what a phone held upright shows of a branch without breaking it. */
  nameLetters: 32,
  /** ts/isolated.ts: files marked in a proposal. */
  marked: 2000,
  /** Own: what is read of a program's output; a push or a pull request says a few lines. */
  outputBytes: 64 * KB,
} as const

/**
 * What the reader of repositories takes of one before it gives up: a folder of the person's can hold anything (NS-3). All own:
 * each is far above what repositories have, and low enough that nothing made to be enormous fills the computer.
 */
export const REPO = {
  /** The list of files (`index`): of two million files. */
  indexBytes: 256 * MB,
  /** Files of a commit named one by one; further ones are only counted. */
  commitFiles: 20_000,
  /** Commits walked to say how far two branches are apart, and to find where a session began. */
  apart: 50_000,
  beganApart: 20_000,
  /** Files that differ, at which a look stops counting. */
  changed: 100_000,
  /** Lines of one `.gitignore`, letters of one, and its size. */
  ignoreLines: 5000,
  ignoreLetters: 1000,
  ignoreBytes: MB,
  /** One object made from another, and so on: git itself makes 50 at most. */
  chain: 4096,
  /** Kept between looks: objects read often, commits counted, files' ids and numbers of lines. */
  cacheBytes: 32 * MB,
  commitsKept: 2000,
  filesKept: 20_000,
  /** Folders inside each other in the list of files, parents of one commit: no path is that deep, no merge that wide. */
  folders: 1000,
  parents: 1000,
  /** A reference's name; a commit's first line as it is read, of which a page shows far less. */
  refLetters: 1024,
  firstLineBytes: 4000,
  /** What keeping an object costs beside its bytes, about. */
  objectRest: 200,
  /** Git's own: a file with a zero byte among its first 8,000 is binary. Git LFS's own: a pointer is smaller than 1 KB. */
  binaryBytes: 8000,
  pointerBytes: KB,
  /** References, the settings, the packed references, where a shallow copy ends, a line that names a place. */
  refs: 20_000,
  configBytes: MB,
  configLines: 20_000,
  packedRefsBytes: 32 * MB,
  shallowBytes: 4 * MB,
  lineBytes: 8 * KB,
  /** A file written less than this ago may be written again within one tick of the disk's clock. */
  stillMs: 2 * SECOND,
  /** Counted or compared for a list; larger ones are listed without numbers. */
  countBytes: 5 * MB,
  /** Pairs of files compared to find what moved, and their size. */
  pairs: 100,
  alikeBytes: 512 * KB,
  /** Lines compared in full, edits followed, and lines of a stretch that is still split. Past them the comparison is rougher, never wrong. */
  roughLines: 400_000,
  edits: 1000,
  splitLines: 4000,
  /** Commands of a session that count for what changed while they ran: the latest. */
  windows: 500,
  /** Names of commits' files in one answer, and of one commit remembered between looks. A frame has 4 MiB. */
  namesBytes: MB,
  namesKept: 16 * KB,
  /** A thread's memory in MB: the largest index and what is inflated in one look. */
  threadMb: 384,
  threadYoungMb: 48,
} as const
