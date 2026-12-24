// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Answer } from "../events/poll.js";
import { letterFor, type Plan } from "../plans/plan.js";
import { memberName, type ThreadMember } from "../plans/thread.js";
import { type Html, html } from "./layout.js";
import { clockLine, whenTime } from "./whose-clock.js";

// What a guest is told around answering (DESIGN §10 rc73 *After asking*): once they have, what
// comes next; and, for a tap made before giving a name, the step that asks for it.

/**
 * What comes next, for someone who has answered: who decides, or in a pair that settles by
 * agreement (rc26), what makes it settled; and that this link will say. Nothing before an
 * answer, nor for the one who decides.
 */
export function whatComesNext(input: {
  readonly onTable: readonly Plan[];
  readonly personId: string;
  readonly organizerId: string;
  readonly members: readonly Pick<ThreadMember, "personId" | "shown">[];
  readonly consensus: boolean;
}): Html | "" {
  const { personId, members } = input;
  if (!input.onTable.some((p) => p.votes.some((x) => x.personId === personId))) return "";
  const nameOf = (id: string) => {
    const m = members.find((x) => x.personId === id);
    return m === undefined ? "The organizer" : memberName(m);
  };
  if (input.consensus) {
    const other = members.find((m) => m.personId !== personId);
    return html`<p class="muted">Once you and ${other === undefined ? "the other" : memberName(other)} both say yes to a time, that's it. This link will show the time.</p>`;
  }
  if (personId === input.organizerId) return "";
  return html`<p class="muted">${nameOf(input.organizerId)} decides. This link will show the time.</p>`;
}

const SAID: Record<Answer, string> = { yes: "yes", ifneedbe: "if need be", no: "no" };

/**
 * A tap, or a note, sent before the name: it is kept in this form, and the name sends both.
 * Nothing is saved until then. Works without a script: the tap was a POST, and this is its page.
 */
export function nameStep(input: {
  readonly action: string;
  /** What the form carries back beside the name: the link, the answers, the note, the view. */
  readonly hidden: readonly (readonly [string, string])[];
  readonly answers: ReadonlyMap<string, Answer | null>;
  readonly onTable: readonly Plan[];
  /** The question's zone, which its times are in. */
  readonly tzid: string;
  readonly name: string;
  /** Why the name given can't be used, or null. */
  readonly problem: string | null;
  readonly back: string;
}): Html {
  const said = input.onTable.flatMap((p, i) => {
    const answer = input.answers.get(p.id);
    if (answer === undefined || answer === null) return [];
    const [e, ...more] = p.events;
    const what =
      e !== undefined && more.length === 0
        ? whenTime({ ...e, tzid: input.tzid })
        : `${p.letter ?? letterFor(i)} · ${p.name}`;
    return [html`<li><strong>${SAID[answer]}</strong> to ${what}</li>`];
  });
  const times = input.onTable
    .filter((p) => (input.answers.get(p.id) ?? null) !== null && p.events.length === 1)
    .flatMap((p) => p.events.map((e) => ({ ...e, tzid: input.tzid })));
  return html`<h2>What's your name?</h2>
${input.problem === null ? "" : html`<p class="error">${input.problem}</p>`}
${said.length === 0 ? html`<p>Your note isn't sent yet: your name sends it.</p>` : html`<p>Your answer isn't sent yet: your name sends it.</p><ul>${said}</ul>${clockLine(times)}`}
<form class="stack" method="post" action="${input.action}">
  ${input.hidden.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}" />`)}
  <p><label>Your name <span class="muted">(everyone asked sees this)</span><br />
  <input name="name" value="${input.name}" maxlength="40" autocomplete="off" required autofocus /></label></p>
  <p><button class="primary" type="submit">${said.length === 0 ? "Send my note" : "Send my answer"}</button> <a href="${input.back}">Back without sending</a></p>
</form>`;
}
