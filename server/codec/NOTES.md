# `codec`: what goes over the wire

Reads every frame an app sends, refuses what isn't one, hands requests to their handlers, and writes everything the server sends. It knows no sockets, files,
sessions or agents. All others use is in `src/index.ts`; `src/testing/index.ts` gives the samples to any part's tests, and
`workedMs` to those that say "it takes no time".

| | |
|---|---|
| `inbound.ts`, `requests.ts`, `rules.ts` | what comes in; which causes each request may be refused with; what the types can't say |
| `write.ts`, `guards.ts` | what goes out, and what is held there |
| `dispatch.ts`, `once.ts`, `yeses.ts` | running a request, a repeated one, one that needs a yes |
| `features.ts` | which part and setting go with which feature |
| `log.ts` | the only lines about a frame that may stand in a log |

## To know

- A `WriteError` names the place and never the value; nothing was sent then. The writer holds what the text of the contract says and the samples keep to: trust under
  the digest of its words, no `stop` for an isolated session that ended, `awaited` with the state that follows from it, parts and settings only with their feature.
- Not held here, but left to whoever makes it: `allow_always` only beside a rule, the board's order, `more` only for a day of more than 500,
  masking and cutting of a `ShortText`.
- `refuse(…)` takes only the causes listed for the request. Some have more than their own `Refusals:` line, where the contract's §5 or §11.17 says so.
- An unknown image word is refused in a start, a schedule and a preset; in `sealed.image.build` it is passed over.
- A yes is bound to the request's fields and to the kind, sentence, command and warning shown. At most 100 are open for a device, in memory.
- The order of requests is the live core's, not kept here.
- `NEBRIO_LONG_RUN=1 node --test server/codec/test/damaged.test.ts` reads a million damaged frames (six to seven minutes).
