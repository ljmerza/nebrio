# Numbers

Measured on this computer: Intel i5-11500, 126 GB of memory, Linux. **It wasn't quiet**: other people's work kept its load
between 8 and 21 the whole time, so times are more likely too long than too short. **There is no graphics card to be had
here**: everything is drawn by the processor.

## Size

| What | Bytes | |
|---|---|---|
| Desktop, the AppImage folder (its own Java inside) | 163,653,195 | 163.7 MB |
| The same, packed (`tar` and `gzip`) | 78,361,407 | 78.4 MB |
| The same as a `.deb` | 64,663,624 | 64.7 MB |
| Phone, debug APK | 51,951,006 | 52.0 MB |
| Phone, release APK (shrunk, unsigned) | 8,848,529 | 8.8 MB |

MB here is a million bytes; the app itself counts by 1,024. How: the sum of the files' own sizes. The `.deb` is made by `packaging/`. **Not built**: the `.rpm` needs `rpmbuild`, which isn't here. `.dmg` and `.msi` can only be made on macOS and Windows.

## Cold start

| What | Time |
|---|---|
| Desktop, the packaged app, 8 starts | 2.0 to 2.3 s (middle 2.1 s) |
| Phone under Robolectric, one start | 4.8 s by itself, 0.1 s after the other tests, **not a phone's number** |

- **Desktop, how**: `desktop/stage/Watch.java`, inside `desktop/stage/stage.py`, starts the packaged program with an
  empty home and watches the screen until the first words are drawn. "Cold" is a new process with nothing paired. The
  files were already in the computer's memory: a first start after a reboot will be slower.
  The eight: 2133, 2251, 2188, 2105, 2098, 2222, 2044, 2056 ms.
- **Phone, how**: `phone/.../DayTest.kt` prints it: from starting the activity to the first words. It is Android made up on
  a computer's Java, with Robolectric's own loading in it. Only a real phone can say
  (`adb shell am start -W io.github.ljmerza.nebrio.trial/nebrio.phone.PhoneActivity`).

## Memory

| What | Held |
|---|---|
| Desktop, 5 s after starting | 259 to 283 MB of the computer's memory |
| Desktop, the most it held during the day | 455 to 1392 MB over all runs, 542 in the last |
| Desktop, the day done, 25 s and more at rest | 334 to 388 MB over all runs, 360 to 379 in the last |
| of that, the app's own things after the day | 16 MB, in a heap of 60 MB |
| Phone, after its day, under Robolectric | 96 MB of heap alone, 260 MB after the other tests, **not a phone's number** |

- **Desktop, how**: `RealWindowTest` works the real window through its day (paired, a session read and written to,
  the terminal, the server gone and back, narrowed) and reads `VmRSS` from `/proc` five times a second. Then it leaves the app
  alone for a minute, reads on, and fails if the app still holds 600 MB. The test's own hands (reading the window's words,
  taking pictures) are in the same process, so the day's most is too high rather than too low.
  It runs the built classes with the packaged app's own memory settings, not the package itself.
- **Most of it isn't the app's**: it is Java, the drawing library and, here, the pictures drawn by the processor.
- **What keeps it low at rest**: what is drawn is freed only when Java collects, and with a small heap it seldom does by
  itself. So the packaged app collects every 10 s, hands freed memory back as often, and its heap stops at 768 MB
  (`memoryArgs` in `desktop/build.gradle.kts`). **While it is worked it can hold up to 1.4 GB for a moment.**
- **Phone, how**: its day prints the heap of the test's Java after a collection. Android, Robolectric and both made-up
  servers are in it.

To measure again: `./gradlew --offline --no-daemon :desktop:test --tests '*RealWindowTest' :phone:testDebugUnitTest
--tests '*DayTest'` and look for `NUMBERS` in the tests' output.
