/**
 * Work an agent wants done on the computer itself while "always" is on (PROTOCOL §11.3, DESIGN §10.30, SAFETY TS-126, TS-136): the words of
 * Claude Code's own dialog and the ask `outside` on the devices. Only "once" and "no", each time anew. Need and reason are the agent's claim.
 */
import type { Ask } from "../../codec/src/index.ts"
import { clean, cut } from "../../conversations/src/index.ts"
import { digestOf, type AskFrame } from "./ask-build.ts"
import { OUTSIDE_REASON_MAX, OUTSIDE_TASK_MAX, OUTSIDE_TYPE_MAX, SHORT_ACTION, TASK_IN_TERMINAL } from "./numbers.ts"
import type { Decided, OutsideNeed } from "./ports.ts"
import { short } from "./util.ts"

export type Outside = Extract<Decided, { kind: "outside" }>
export type OutsideAsk = Extract<Ask, { kind: "outside" }>

const NEEDS: Record<OutsideNeed, string> = { docker: "Docker", home_network: "the home network", real_folder: "the real folder", sign_in: "a sign-in" }

/** One line for cards and lists. */
function inShort(o: Outside): string {
  if (o.what === "workflow") return "Wants to run a workflow on your computer: its agents can't be isolated"
  if (o.what === "more_work") return "Wants to give more to do to a sub-agent that isn't isolated"
  return `Wants to run a sub-agent on your computer, not isolated${o.need ? `: it says it needs ${NEEDS[o.need]}` : ""}`
}

export function outsideAsk(f: AskFrame, o: Outside): OutsideAsk {
  const task = clean(o.task, false)
  const reason = o.reason === undefined ? undefined : clean(o.reason)
  const type = o.helperType === undefined ? undefined : clean(o.helperType)
  const whole = task.text.length <= OUTSIDE_TASK_MAX
  return {
    kind: "outside",
    id: f.id,
    sessionId: f.sessionId,
    ...(f.helper ? { helper: f.helper } : {}),
    openedAt: f.openedAt,
    announceAt: f.announceAt,
    silence: f.silence,
    leftStack: false,
    short: short(inShort(o), SHORT_ACTION),
    // Only part of it: nobody can say yes to what they haven't read.
    answers: whole ? ["allow_once", "refuse"] : ["refuse"],
    digest: digestOf({ kind: "outside", what: o.what, need: o.need ?? null, reason: o.reason ?? null, type: o.helperType ?? null, task: o.task }),
    what: o.what,
    ...(o.need ? { need: o.need } : {}),
    ...(reason ? { reason: cut(reason.text, OUTSIDE_REASON_MAX).text } : {}),
    ...(type ? { helperType: cut(type.text, OUTSIDE_TYPE_MAX).text } : {}),
    task: whole ? task.text : task.text.slice(0, OUTSIDE_TASK_MAX),
    whole,
    cleaned: task.cleaned || reason?.cleaned === true,
  }
}

/** What the gate's question begins with, whatever it is about: by it the dialog is known again. */
export const OUTSIDE_BEGINS = "NOT isolated:"

/** What Claude Code's own dialog says. */
export function terminalWords(o: Outside): string {
  const begins = `${o.task.length} characters) begins: ${short(o.task, TASK_IN_TERMINAL).text}`
  if (o.what === "workflow") {
    return `${OUTSIDE_BEGINS} the agents of this workflow would run on your computer, not in isolated sessions, with all their tools. A yes lets them, this once. The workflow (${begins}`
  }
  const yes = "A yes gives it all its tools and everything the agent itself may do, this once."
  if (o.what === "more_work") {
    return `${OUTSIDE_BEGINS} this gives more to do to a sub-agent that runs on your computer, or to one Nebrio doesn't know. ${yes} The message (${begins}`
  }
  const claim = `The agent says it needs ${o.need ? NEEDS[o.need] : "that"}${o.reason ? `, and why: ${short(o.reason, OUTSIDE_REASON_MAX).text.replace(/[.\s]+$/, "")}` : ""}.`
  return `${OUTSIDE_BEGINS} this sub-agent would run on your computer. ${claim} ${yes} Its task (${begins}`
}
