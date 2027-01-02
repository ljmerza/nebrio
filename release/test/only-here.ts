/**
 * Loaded into every Node that a made-up job starts: the names of the code host and of Node's makers lead to the made-up host of the test, and every other name leads
 * nowhere, so that nothing a test runs can reach the network.
 */
const place = process.env.NEBRIO_TEST_HOST
const real = globalThis.fetch
const LED = ["api.github.com", "nodejs.org", "release-assets.githubusercontent.com"]
globalThis.fetch = ((input: string | URL | Request, how?: RequestInit) => {
  const u = new URL(input instanceof Request ? input.url : String(input))
  if (u.hostname === "127.0.0.1") return real(input, how)
  if (place && LED.includes(u.hostname)) return real(`${place}/${u.hostname}${u.pathname}${u.search}`, how)
  return Promise.reject(new TypeError(`a test asked for ${u.hostname}, and nothing goes out of here`))
}) as typeof fetch
