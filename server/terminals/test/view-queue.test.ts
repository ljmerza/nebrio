/** The order one viewer is given things in: a picture, then what was written since it was taken. Every order of the two is forced; no processes. */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ViewQueue } from "../src/view-queue.ts"

const queue = (): { q: ViewQueue<string>; got: string[] } => {
  const got: string[] = []
  return { q: new ViewQueue<string>((s) => void got.push(s)), got }
}

describe("what one viewer of a terminal is given", () => {
  it("gives nothing before a picture was asked for", () => {
    const { q, got } = queue()
    q.offer("a")
    assert.deepEqual(got, [])
  })

  it("keeps what is written while a picture is being taken, and gives it right after it, in its order", () => {
    const { q, got } = queue()
    const p = q.takePicture(["begun"])
    q.offer("a")
    q.offer("b")
    assert.equal(got.length, 0)
    assert.equal(q.pictureTaken(p, () => got.push("PICTURE")), true)
    q.offer("c")
    assert.deepEqual(got, ["PICTURE", "begun", "a", "b", "c"])
  })

  it("gives only the newest of two pictures, and nothing of what stands in it already", () => {
    const { q, got } = queue()
    const first = q.takePicture()
    q.offer("in the second picture")
    const second = q.takePicture()
    q.offer("after it")
    assert.equal(q.pictureTaken(first, () => got.push("FIRST")), false)
    assert.equal(q.pictureTaken(second, () => got.push("SECOND")), true)
    assert.equal(q.pictureTaken(second, () => got.push("AGAIN")), false)
    assert.deepEqual(got, ["SECOND", "after it"])
  })

  it("gives one that fell behind nothing until its next picture, not even the picture that was on its way", () => {
    const { q, got } = queue()
    const p = q.takePicture()
    q.offer("a")
    q.fallBehind()
    assert.equal(q.pictureTaken(p, () => got.push("LATE")), false)
    q.offer("b")
    assert.equal(q.stage, "behind")
    const next = q.takePicture()
    q.pictureTaken(next, () => got.push("PICTURE"))
    q.offer("c")
    assert.deepEqual(got, ["PICTURE", "c"])
  })

  it("stops in the middle of what waited when that itself puts the viewer behind", () => {
    const got: string[] = []
    const q: ViewQueue<string> = new ViewQueue((s) => {
      got.push(s)
      if (s === "a") q.fallBehind()
    })
    const p = q.takePicture(["a", "b"])
    q.pictureTaken(p, () => got.push("PICTURE"))
    assert.deepEqual(got, ["PICTURE", "a"])
  })

  it("gives everything at once to a viewer that has the terminal from its first byte", () => {
    const { q, got } = queue()
    q.goLive()
    q.offer("a")
    assert.deepEqual(got, ["a"])
  })
})
