/**
 * A terminal as the serializer should see it. On the other screen a row keeps the cells beyond the right edge when the terminal is made narrower, and
 * the serializer would draw those too, on the rows below: here a row ends where the terminal does.
 */
import type { IBuffer, IBufferLine, Terminal } from "@xterm/headless"

export function forSerializing(term: Terminal): Terminal {
  const buffer = {
    get active() { return cutToWidth(term.buffer.active, term.cols) },
    get normal() { return cutToWidth(term.buffer.normal, term.cols) },
    get alternate() { return cutToWidth(term.buffer.alternate, term.cols) },
  }
  return new Proxy(term, { get: (t, key) => (key === "buffer" ? buffer : Reflect.get(t, key, t)) })
}

function cutToWidth(b: IBuffer, cols: number): IBuffer {
  return new Proxy(b, {
    get(t, key) {
      if (key === "getLine") return (y: number) => lineOf(t.getLine(y), cols)
      const v: unknown = Reflect.get(t, key, t)
      return typeof v === "function" ? v.bind(t) : v
    },
  })
}

function lineOf(l: IBufferLine | undefined, cols: number): IBufferLine | undefined {
  if (!l || l.length <= cols) return l
  return {
    isWrapped: l.isWrapped,
    length: cols,
    getCell: (x, cell) => (x < cols ? l.getCell(x, cell) : undefined),
    translateToString: (trimRight, from, to = cols) => l.translateToString(trimRight, from, Math.min(to, cols)),
  }
}
