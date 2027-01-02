/**
 * One server as the tests run it: the real storage on a temporary folder, the real live core with made-up apps, the
 * sessions' stand-in feeding the core's picture, this part's desk serving its requests, and its hook listener on a
 * loopback port the system picks.
 */
import path from "node:path"
import type { LiveCore } from "../../../live/src/index.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import { createDesk, type DeskOptions, type DeskServer } from "../../src/desk.ts"
import { systemTimer, type Clock, type Timer } from "../../src/util.ts"
import { DEVICES, deviceName, FakeApp, FakeClaude, FakeSessions, LogSpy, makeCore, ManualTime, openStorage, removeDir, tempDir } from "./world.ts"

export const HOOK_KEY = "testkeytestkeytestkeytestkey2345"

export interface Rig {
  dir: string
  time: ManualTime | undefined
  clock: Clock & Timer
  storage: ServerStorage
  core: LiveCore
  sessions: FakeSessions
  server: DeskServer
  claude: FakeClaude
  app: FakeApp
  log: LogSpy
  /** Another app on another device. */
  appOn(deviceId: string): FakeApp
  /** The server stops and starts again on the same state folder (what is kept on disk stays, the open questions among it). */
  restart(more?: Partial<DeskOptions>): Promise<void>
  close(): Promise<void>
}

export interface RigOptions extends Partial<DeskOptions> {
  manual?: boolean
  dir?: string
}

export async function makeRig(o: RigOptions = {}): Promise<Rig> {
  const dir = o.dir ?? tempDir("rig")
  const time = o.manual ? new ManualTime() : undefined
  const clock: Clock & Timer = time ?? { now: () => Date.now(), after: systemTimer.after }
  const log = new LogSpy()
  const rig = {} as Rig
  let apps: FakeApp[] = []

  async function start(more: Partial<DeskOptions> = {}): Promise<void> {
    const storage = await openStorage(path.join(dir, "state"), clock)
    const core = makeCore(storage, clock)
    const sessions = rig.sessions ?? new FakeSessions()
    sessions.clock = clock
    sessions.picture = core.picture
    for (const k of sessions.list()) core.picture.setSession(structuredClone(k.summary))
    const { manual: _m, dir: _d, ...deskOptions } = o
    const server = createDesk({
      sessions,
      stores: { kept: storage.kept, refusedCalls: storage.refusedCalls, remembered: storage.remembered, waiting: storage.waiting },
      tell: (n) => core.tell(n),
      deviceName,
      computerName: () => "attic-box",
      // Nothing of this computer's own settings is looked at.
      ruleFiles: () => ({}),
      managedFolder: path.join(dir, "managed"),
      clock,
      timer: clock,
      log: log.log,
      ...deskOptions,
      ...more,
      hooks: { key: HOOK_KEY, ...(deskOptions.hooks ?? {}), ...(more.hooks ?? {}) },
    })
    core.serve(server.handlers)
    core.offer(...server.features)
    const at = await server.listenHooks({ port: 0 })
    Object.assign(rig, { storage, core, sessions, server, claude: new FakeClaude(at) })
    apps = []
    rig.app = rig.appOn(DEVICES.pixel)
  }

  Object.assign(rig, {
    dir,
    time,
    clock,
    log,
    appOn(deviceId: string) {
      const a = new FakeApp(rig.core, deviceId)
      apps.push(a)
      return a
    },
    async restart(more?: Partial<DeskOptions>) {
      await rig.server.stop()
      rig.core.stop()
      await rig.storage.idle()
      rig.sessions.forgetParts()
      await start(more)
    },
    async close() {
      await rig.server.stop()
      rig.core.stop()
      await rig.storage.idle()
      if (!o.dir) removeDir(dir)
    },
  })
  await start()
  return rig
}

export { DEVICES }
