// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import type { StoragePort } from "../../db/port.js";
import {
  answerRequest,
  type EventAccess,
  listVerifiedRequests,
  type RequestKind,
  type RequestLink,
  resolveRequestLink,
  type VerifiedRequest,
} from "../../events/event.js";
import {
  type AnsweringShows,
  answeringShows,
  BUSY_LABEL,
  canSee,
  listParticipants,
  titleFor,
} from "../../events/participation.js";
import { type Answer, answerSchema } from "../../events/poll.js";
import {
  type Arrival,
  type Attendance,
  acknowledge,
  addFeedback,
  answerProposal,
  attendanceSchema,
  type IssuedLink,
  MAILED_LINK,
  needsAcknowledgment,
  RESPONSE_TOKEN_TTL_MS,
  type ReceiptUnsent,
  type ResolvedLink,
  recordUnsentReceipt,
  resolveResponseLink,
  setAttendance,
  setOwnAnswersOnly,
} from "../../events/response.js";
import { decidedEntries } from "../../feeds/feed.js";
import { type FeedEntry, serializeFeed } from "../../feeds/ics.js";
import { MailCapReachedError } from "../../mail/capped.js";
import { type MailPort, mailText } from "../../mail/port.js";
import type { AccountLimits, LimitReachedError } from "../../people/limits.js";
import { findPersonById } from "../../people/person.js";
import { addVoteNote, listNotes, type PlanNote } from "../../plans/note.js";
import {
  castVote,
  goneSince,
  letterFor,
  listPlans,
  type Plan,
  type PlanEvent,
  PlanInputError,
  type QuestionStep,
  questionStep,
  retractVote,
} from "../../plans/plan.js";
import {
  answeringThreadShows,
  answerThreadRequest,
  decidesByConsensus,
  listThreadRequests,
  memberName,
  recordUnsentThreadReceipt,
  resolveThreadRequestLink,
  type ThreadAccess,
  type ThreadRequestLink,
} from "../../plans/thread.js";
import {
  type IssuedVoteLink,
  type ResolvedVoteLink,
  resolveVoteLink,
  setThreadOwnAnswersOnly,
  VOTE_LINK_TTL_MS,
} from "../../plans/vote-link.js";
import { dayKeys, dayLabel, spanText, whenText } from "../../plans/weeks.js";
import { retainLabel } from "../../privacy/retention.js";
import { isSuppressed, recordUnsentMail } from "../../privacy/suppression.js";
import { firstOn } from "../../recurrence.js";
import { whatComesNext } from "../after-answer.js";
import { stamp } from "../change-words.js";
import { answerComing, comingPart } from "../coming.js";
import {
  answeringShowsLine,
  type Html,
  html,
  namePicture,
  ownAnswersForm,
  PLANS_PATH,
  type Preview,
  renderPage,
} from "../layout.js";
import { askedLine, busyAssets, busyAttrs, busyClash, PLAN_STYLE } from "../plan-editor.js";
import type { AppEnv } from "../session.js";
import {
  CALENDAR_ICON,
  CALENDAR_STYLE,
  type CalendarDay,
  DAY,
  LIST_ICON,
  monthCalendar,
  shownOf,
  shows as showsDays,
  TABLE_ICON,
  timedName,
  viewSwitch as toggle,
  untilOn,
  type ViewLink,
  viewAssets,
} from "../views.js";
import { clockLine, whenTime, type Zoned, zonePlace, zonesOf } from "../whose-clock.js";
import { keepCopy } from "./app-shell.js";
import { describeRRule, EVENTS_PATH, formatWhen, verifiedLine } from "./events.js";

// Account-less responses (MVP-2 slice 2D; WORKFLOWS §2: responding never requires an
// account). The emailed link IS the person, for one event and one question:
//
//   GET  /respond?t=…   the page — renders, NEVER changes anything (mail scanners
//                       open every link; DESIGN §13)
//   POST /respond       the answer: vote / attendance, plus an optional note
//
// The link never signs anyone in. Everything shown is at the person's own visibility
// tier, re-checked on every request by resolveResponseLink. Token-bearing responses
// send no-referrer and no-store, like the sign-in pages.

export const RESPOND_PATH = "/respond";
/** A thread's vote link (rc26): the same rules, for plans. */
export const VOTE_PATH = "/vote";

/** `<link>/event.ics` (rc62): what a guest's link says was decided, as a calendar file. */
export const EVENT_ICS = "/event.ics";

/** An event's answer link, as it is emailed or copied (rc36). */
/** Answering a request everyone must agree to, by the link mailed to you (rc42). */
export const AGREE_PATH = "/agree";

/** What a request asks, as a phrase: "stop verifying answers here". */
export function requestWhat(kind: RequestKind, retainDays: number | null): string {
  switch (kind) {
    case "unverify":
      return "stop verifying answers here";
    case "remove":
      return "remove it for good";
    case "shorten":
      return `keep it for ${retainLabel(retainDays ?? 0)} instead`;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function respondUrl(publicBaseUrl: string, token: string): URL {
  const url = new URL(RESPOND_PATH, publicBaseUrl);
  url.searchParams.set("t", token);
  return url;
}

/** A thread's vote link, as it is emailed or copied (rc36). */
export function voteUrl(publicBaseUrl: string, token: string): URL {
  const url = new URL(VOTE_PATH, publicBaseUrl);
  url.searchParams.set("t", token);
  return url;
}

export interface RespondRouteDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** Receipts on verified events and threads (rc42) go out through it. */
  readonly mail: MailPort;
  /** Links are built from this, never the Host header. */
  readonly publicBaseUrl: string;
  /** rc60: this instance sends no email (AuthDeps.noMail), so its pages promise none. */
  readonly noMail?: boolean;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
}

const tokenSchema = z.string().min(1).max(256);
const ATTENDANCE_LABEL: Record<Attendance, string> = {
  going: "I'm going",
  maybe: "Maybe",
  not_going: "Can't make it",
};
const ANSWER_LABEL: Record<Answer, string> = { yes: "Yes", ifneedbe: "If need be", no: "No" };

export function sensitive(c: Context<AppEnv>): void {
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
}

/**
 * These pages act as the link's person, not as any account signed in on this browser
 * (§13: the link is the identity, and never touches a session). A "Signed in as"
 * header here would suggest the answer goes out as that account, so they have none.
 */
export function linkPage(title: string, body: Html, preview: Preview | null = null): string {
  return renderPage(title, body, null, preview);
}

/** At most this many times in a card; the rest are counted. */
const PREVIEW_TIMES = 3;

/**
 * A question's card in a chat (§10 rc25): its name and the times on the table. A plan of
 * several events is its count and span, not its name, which may name a person.
 */
/**
 * The one time on the table, when that is all there is: one plan of one event (rc33).
 * The vote form, the chat's card and the email all ask about it as one question.
 */
export function oneTime(onTable: readonly Plan[]): PlanEvent | null {
  const [only, ...others] = onTable;
  const [e, ...more] = only?.events ?? [];
  return others.length === 0 && more.length === 0 ? (e ?? null) : null;
}

export function questionPreview(name: string, onTable: readonly Plan[], today: string): Preview {
  if (onTable.length === 0) return { title: name, description: "Nothing to answer any more." };
  const one = oneTime(onTable);
  if (one !== null)
    return { title: name, description: `Does this work for you? ${whenText(one, today)}` };
  const times = onTable.map((p) => {
    const [e, ...more] = p.events;
    return e !== undefined && more.length === 0
      ? whenText(e, today)
      : `${p.events.length} events, ${spanText(p.events, today)}`;
  });
  const rest = times.length - PREVIEW_TIMES;
  return {
    title: name,
    description: `Which of these work for you? ${times.slice(0, PREVIEW_TIMES).join(" · ")}${
      rest > 0 ? ` · and ${rest} more` : ""
    }`,
  };
}

export function deadLink(): string {
  return linkPage(
    "Link no longer works",
    html`<h1>This link no longer works</h1>
<p>It may have expired, or a newer one was sent to you. Ask the organizer to send it again.</p>`,
  );
}

function header(access: EventAccess): Html {
  const { event, participation } = access;
  const title = titleFor(event, participation);
  const when = html`<p>${whenTime(firstOn(event))}${event.status === "cancelled" ? " — cancelled" : ""}</p>${clockLine([event])}${
    event.rrule === null ? "" : html`<p>↻ ${describeRRule(event.rrule)}</p>`
  }`;
  const where =
    canSee(participation.visibility, "location") && event.location !== null
      ? html`<p>📍 ${event.location}</p>`
      : "";
  return html`<h1>${title}</h1>${verifiedLine(event)}${when}${where}`;
}

function respondPage(
  link: ResolvedLink,
  token: string,
  notice: Html | string,
  /** For a copied link (rc42): the name of whoever copied it, "someone" once they're gone. */
  givenBy: string | null,
  /** rc82: what answering from here shows of them. */
  shows: AnsweringShows,
): string {
  const { access, action } = link;
  const { event, participation } = access;
  // A vote link is a consent proposal's (rc13); an event-poll's links closed with it (rc35).
  const open =
    (action === "vote" && event.status === "proposed" && participation.responseKind === "accept") ||
    (action === "attend" && event.status === "scheduled");

  let question: Html | string = "";
  if (action === "vote" && open) {
    // A consent proposal (DESIGN §10 rc13): one time, agree or decline.
    const current = participation.responseState;
    question = html`<h2>Do you agree?</h2>
<p>${[
      ["accept", "I agree", current === "accepted"],
      ["decline", "I don't agree", current === "declined"],
    ].map(
      ([value, label, checked]) =>
        html`<label style="margin-right:.8em"><input type="radio" name="decision" value="${String(value)}" ${checked === true ? html`checked` : ""} /> ${String(label)}</label>`,
    )}</p>
<p class="muted">It goes ahead only when everyone asked agrees; one "no" turns it down.</p>`;
  } else if (action === "attend" && open) {
    question = html`<h2>Are you coming?</h2>
<p>${attendanceSchema.options.map(
      (a) =>
        html`<label style="margin-right:.8em"><input type="radio" name="attendance" value="${a}" ${participation.attendance === a ? html`checked` : ""} /> ${ATTENDANCE_LABEL[a]}</label>`,
    )}</p>${
      needsAcknowledgment(access)
        ? html`<p><label><input type="checkbox" name="ack" value="on" /> ${
            participation.responseState === "reack"
              ? "I've seen what changed"
              : "I've seen this (the organizer asked you to confirm)"
          }</label></p>`
        : ""
    }`;
  } else if (action === "vote" && event.status === "scheduled") {
    question =
      participation.responseKind === "accept"
        ? html`<p><strong>It's settled.</strong> The time is ${whenTime(firstOn(event))}.</p>`
        : html`<p><strong>Answering has closed.</strong> The time is ${whenTime(firstOn(event))}.</p>`;
  } else {
    question = html`<p><strong>There's nothing to answer here any more.</strong></p>`;
  }

  const form = open
    ? html`<form method="post" action="${RESPOND_PATH}">
  <input type="hidden" name="t" value="${token}" />
  ${question}
  <p><label>Anything to add? <span class="muted">(optional — e.g. "might be late")</span><br />
  <textarea name="note" rows="2" maxlength="500" style="width:100%"></textarea></label></p>
  <p><button type="submit">Send my answer</button></p>${answeringShowsLine(shows)}
</form>`
    : question;

  // rc42: only from a link mailed to them can a person change this here.
  const own =
    link.arrival?.via === "mailed" && access.event.verifiedAt === null
      ? ownAnswersForm({
          action: `${RESPOND_PATH}/own-answers`,
          hidden: { t: token },
          on: participation.ownAnswersOnly,
          where: "here",
        })
      : "";
  return linkPage(
    "Your answer",
    html`${notice}${header(access)}
${form}
${own}
<p class="muted">${
      givenBy === null ? "" : html`${givenBy} gave you this link, and your answer will say so. `
    }This link is just for you — please don't forward it. No account needed.</p>`,
  );
}

/** Who copied this link, for the page to say (rc42); null for a mailed or an older link. */
async function givenBy(storage: StoragePort, link: ResolvedLink): Promise<string | null> {
  if (link.arrival?.via !== "copied") return null;
  const people = await listParticipants(storage, link.access.event.id, null);
  const names = new Map(people.map((p) => [p.personId, p.shown.name]));
  return names.get(link.arrival.by ?? "") ?? "Someone";
}

/** rc42, rc82: what the mail that asks says of answering where answers are verified. */
const VERIFIED_MAIL =
  "Answers here are verified: they count only from your own email or signed in, and answering shows your email address to everyone asked.";

/** rc42: the line a verified thread's pages carry. */
export function threadVerifiedLine(t: Pick<ThreadAccess["thread"], "verifiedAt">): Html | string {
  return t.verifiedAt === null
    ? ""
    : html`<p class="wd-verified"><strong>Answers here are verified:</strong> each person's own email, or signed in.</p>`;
}

// --- A thread's vote link (DESIGN §10 rc26) ---------------------------------------------

/** Notes on days (rc28), attributed by the author's name in the thread; bodies escaped. */
export function noteList(
  notes: readonly PlanNote[],
  nameOf: (id: string) => string,
): Html | string {
  if (notes.length === 0) return "";
  const days = (n: PlanNote) =>
    n.firstDay === n.lastDay
      ? dayLabel(n.firstDay)
      : `${dayLabel(n.firstDay)} – ${dayLabel(n.lastDay)}`;
  return html`<ul class="notes">${notes.map(
    (n) =>
      html`<li><strong>${nameOf(n.authorId)}</strong> <span class="muted">on ${days(n)}:</span> <span style="white-space:pre-line">${n.body}</span></li>`,
  )}</ul>`;
}

/**
 * One plan on the table, as the link's person votes on it: a card, then the choices.
 * `personId` is "" for someone not in the thread yet (a shared link, rc25).
 */
type Voter = Pick<ThreadAccess, "members" | "personId"> & {
  /** The question's zone, which its times are in (rc73). */
  readonly tzid: string;
  /** Two people deciding together (rc26): a yes may agree it, and its button says so (rc46). */
  readonly consensus?: boolean;
  /** rc60: this instance sends no email, so agreeing a time emails nobody. */
  readonly noMail?: boolean;
  /** Today in that zone (rc78): a day of another year says it. */
  readonly today: string;
};

/** A vote form's value: an answer, or null to take one back (rc46). */
export type VoteValue = Answer | null;

function mineOf(voter: Voter, p: Plan, chosen: ReadonlyMap<string, VoteValue>): Answer | null {
  const typed = chosen.get(p.id);
  return typed !== undefined
    ? typed
    : (p.votes.find((v) => v.personId === voter.personId)?.answer ?? null);
}

/** The times of these options, every event of each, in their question's zone (rc73, rc78). */
export const timesOf = (plans: readonly Plan[], tzid: string): Zoned[] =>
  plans.flatMap((p) => p.events.map((e) => ({ ...e, tzid })));

/** An option of more events than this has the later ones behind a tap; one alone is not worth it. */
const DATES_OPEN = 6;

/**
 * rc78: every event of an option of several: when, its own name where it has one, and the place,
 * once when they share it. It is what they are asked to promise, so nothing is left out: the later
 * ones of a long list are under a line that says which days they are.
 */
function optionDates(voter: Voter, p: Plan): Html {
  const { today } = voter;
  const shared = new Set(p.events.map((e) => e.location)).size === 1;
  const place = shared ? (p.events[0]?.location ?? null) : null;
  const lines = (events: readonly PlanEvent[]) =>
    html`<ul class="dates">${events.map(
      (e) =>
        html`<li>${whenTime({ ...e, tzid: voter.tzid }, false, today)}${e.title === p.name ? "" : html` · ${e.title}`}${
          shared || e.location === null ? "" : html` · 📍 ${e.location}`
        }</li>`,
    )}</ul>`;
  const open = p.events.length > DATES_OPEN + 1 ? DATES_OPEN : p.events.length;
  const later = p.events.slice(open);
  return html`${lines(p.events.slice(0, open))}${
    later.length === 0
      ? ""
      : html`<details class="dates-more"><summary>${later.length} more, ${spanText(later, today)}</summary>${lines(later)}</details>`
  }${place === null ? "" : html`<p>📍 ${place}</p>`}`;
}

/**
 * A plan on the table: when, or its name and span, then who suggested it (rc65: no counts). With
 * `every`, all its events in place of their span (rc78); that has a list in it, so not in a <p>.
 */
function planSummary(access: Voter, p: Plan, every = false): Html {
  const [e, ...more] = p.events;
  const author = access.members.find((m) => m.personId === p.authorId);
  const what =
    e !== undefined && more.length === 0
      ? html`<strong>${whenTime({ ...e, tzid: access.tzid }, false, access.today)}</strong>${busyClash(p.events)}${e.location === null ? "" : html`<br />📍 ${e.location}`}${
          e.description === null ? "" : html`<br /><span class="muted">${e.description}</span>`
        }`
      : every
        ? html`<strong>${p.name}</strong> · ${p.events.length} events${busyClash(p.events)}${optionDates(access, p)}`
        : html`<strong>${p.name}</strong> · ${p.events.length} events, ${spanText(p.events, access.today)}${busyClash(p.events)}`;
  const listed = every && more.length > 0;
  return html`${what}${author === undefined ? "" : html`${listed ? "" : html`<br />`}<span class="muted small">from ${memberName(author)}</span>`}`;
}

/** An answer, or none yet: what a person's sticker is filled by (rc65). */
type Said = Answer | "none";

const SAID_ORDER: readonly Said[] = ["yes", "ifneedbe", "no", "none"];
const SAID_WORD: Record<Said, string> = {
  yes: "yes",
  ifneedbe: "if need be",
  no: "no",
  none: "not answered yet",
};

/** Who answers on a page: you first, as "you", then the others in the thread (rc65). */
function peopleOf(voter: Voter): {
  readonly personId: string;
  readonly name: string;
  readonly pictureId: string | null;
}[] {
  return [
    ...voter.members.filter((m) => m.personId === voter.personId),
    ...voter.members.filter((m) => m.personId !== voter.personId),
  ].map((m) => ({
    personId: m.personId,
    name: m.personId === voter.personId ? "you" : memberName(m),
    pictureId: m.shown.pictureId ?? null,
  }));
}

/** What someone said to an option: yours as you just chose it, theirs as saved. */
function saidBy(
  voter: Voter,
  p: Plan,
  chosen: ReadonlyMap<string, VoteValue>,
  personId: string,
): Said {
  return personId === voter.personId
    ? (mineOf(voter, p, chosen) ?? "none")
    : (p.votes.find((v) => v.personId === personId)?.answer ?? "none");
}

const comes = (a: Said) => a === "yes" || a === "ifneedbe";

/**
 * rc46: the option that leads, or null — most who can come, then most yeses. A tie leads
 * nothing: the page doesn't pick between two the answers haven't told apart (rc31).
 */
export function leadingOf<T>(
  options: readonly T[],
  score: (o: T) => readonly [number, number],
): T | null {
  const ranked = [...options].sort((a, b) => {
    const [ca, ya] = score(a);
    const [cb, yb] = score(b);
    return cb - ca || yb - ya;
  });
  const [first, second] = ranked;
  if (first === undefined || score(first)[0] === 0) return null;
  if (second !== undefined && score(second).join() === score(first).join()) return null;
  return first;
}

/**
 * rc65 (DESIGN §10 *What the others said*): under an option's buttons, how many can come and
 * a sticker per person, filled by their answer — yes, if need be, no, then not yet, with yours
 * as "you" and as you just chose it. Names are whole; each sticker says its answer to a
 * screen reader.
 */
function othersSaid(voter: Voter, p: Plan, chosen: ReadonlyMap<string, VoteValue>): Html {
  const people = peopleOf(voter).map((m) => ({
    name: m.name,
    pictureId: m.pictureId,
    said: saidBy(voter, p, chosen, m.personId),
  }));
  const can = people.filter((x) => comes(x.said)).length;
  return html`<div class="said"><p><strong>${can} of ${people.length} can come</strong></p><ul class="said-people">${SAID_ORDER.map(
    (a) =>
      people
        .filter((x) => x.said === a)
        .map(
          (x) =>
            html`<li class="a-${a}">${namePicture(x.pictureId)}${x.name}<span class="vh">: ${SAID_WORD[a]}</span></li>`,
        ),
  )}</ul></div>`;
}

/** rc65: a tap on your cell in the table moves your answer on, round to nothing again. */
const NEXT: Record<Said, Said> = { none: "yes", yes: "ifneedbe", ifneedbe: "no", no: "none" };
const CELL_WORD: Record<Answer, string> = { yes: "Yes", ifneedbe: "If need be", no: "No" };
const TAP_FOR: Record<Said, string> = {
  yes: "tap for yes",
  ifneedbe: "tap for if need be",
  no: "tap for no",
  none: "tap to take it back",
};

/** A cell of the table: the answer's word, or a dash that says "not answered yet". */
function cellWord(a: Said): Html {
  return a === "none"
    ? html`<span aria-hidden="true">–</span><span class="vh">${SAID_WORD.none}</span>`
    : html`${CELL_WORD[a]}`;
}

/**
 * rc65 (DESIGN §10 *What the others said*), the table: the options listed by letter, then
 * people down and letters across. Your row is your answer: each cell a submit that saves at
 * once and moves your answer on (nothing → yes → if need be → no → nothing); in a pair, a
 * cell whose tap would agree it says "Agree". Under each letter how many can come, the
 * leading option under the strongest rule. Undo for an answer just taken back sits under it.
 */
function othersTable(
  voter: Voter,
  onTable: readonly Plan[],
  chosen: ReadonlyMap<string, VoteValue>,
  took: ReadonlyMap<string, Answer>,
): Html {
  const letter = (p: Plan) => p.letter ?? letterFor(onTable.indexOf(p));
  const people = peopleOf(voter);
  const said = (p: Plan, personId: string) => saidBy(voter, p, chosen, personId);
  const count = (p: Plan, a: (s: Said) => boolean) =>
    people.filter((m) => a(said(p, m.personId))).length;
  const lead = leadingOf(onTable, (p) => [count(p, comes), count(p, (s) => s === "yes")]);
  const leads = (p: Plan) => (p === lead ? html` class="lead"` : "");
  const agrees = (p: Plan) => {
    const mine = mineOf(voter, p, chosen);
    return mine === null && agreesIt(voter, p, mine);
  };
  const myCell = (p: Plan) => {
    const now = said(p, voter.personId);
    return agrees(p)
      ? ownCell(p.id, now, `${letter(p)}: ${SAID_WORD.none}, tap to agree it`, "Agree")
      : ownCell(p.id, now, cellLabel(letter(p), now), cellWord(now));
  };
  const undo = onTable.flatMap((p) => {
    const back = took.get(p.id);
    return back === undefined || mineOf(voter, p, chosen) !== null
      ? []
      : [
          html`<p class="small">Took back your ${VOTE_WORD[back]} for ${letter(p)}. <button class="link" type="submit" name="plan_${p.id}" value="${back}">Undo</button></p>`,
        ];
  });
  return html`<ol class="opts">${onTable.map(
    (p) =>
      html`<li><span class="letter">${letter(p)}</span><span>${planSummary(voter, p)}</span></li>`,
  )}</ol><div class="said-scroll"><table class="said-table"><thead><tr><th scope="col"><span class="vh">Who</span></th>${onTable.map(
    (p) => html`<th scope="col"${leads(p)}><span class="letter">${letter(p)}</span></th>`,
  )}</tr></thead><tbody>${people.map(
    (m) =>
      html`<tr><th scope="row">${m.name}</th>${onTable.map((p) =>
        m.personId === voter.personId
          ? myCell(p)
          : html`<td class="a-${said(p, m.personId)}">${cellWord(said(p, m.personId))}</td>`,
      )}</tr>`,
  )}</tbody><tfoot><tr><th scope="row">Can come</th>${onTable.map(
    (p) => html`<td${leads(p)}>${count(p, comes)}</td>`,
  )}</tr></tfoot></table></div>${undo}${
    onTable.some(agrees)
      ? html`<p class="small muted">"Agree" is your yes: it agrees the time${voter.noMail === true ? "" : ", and emails you both"}.</p>`
      : ""
  }<!--wd:waiting--><p class="muted small">Each tap on your row moves your answer on, and is saved as you make it.</p>`;
}

/** Your own cell of the table (rc65): a submit that moves your answer on from `now`. */
function ownCell(planId: string, now: Said, label: string, word: Html | string): Html {
  return html`<td class="mine"><button type="submit" class="a-${now}" name="plan_${planId}" value="${NEXT[now]}" aria-label="${label}">${word}</button></td>`;
}

const cellLabel = (letter: string, now: Said) =>
  `${letter}: ${SAID_WORD[now]}, ${TAP_FOR[NEXT[now]]}`;

/**
 * rc66 P3 (DESIGN §10 *Answers wait for a connection*): what the service worker draws on a kept
 * answer page for an answer tapped offline — the same markup as the page's own, so it can't
 * drift. `cells` are your table cell for each answer, with `@L@` for the option's letter and
 * `@P@` for its plan; `lines` take the place of "Saved" under the list's buttons (at the
 * `wd:state` marks); `table` goes under the table, at its `wd:waiting` mark.
 */
export interface WaitingMarkup {
  readonly cells: Readonly<Record<string, string>>;
  readonly lines: Readonly<Record<string, string>>;
  readonly table: string;
}

export function waitingMarkup(): WaitingMarkup {
  const waiting = (what: string) =>
    html`<p class="small"><strong class="attn">Waiting to send:</strong> ${what}. It goes when you're back online.</p>`.toString();
  return {
    cells: Object.fromEntries(
      SAID_ORDER.map((a) => [a, ownCell("@P@", a, cellLabel("@L@", a), cellWord(a)).toString()]),
    ),
    lines: Object.fromEntries(
      SAID_ORDER.map((a) => [a, waiting(a === "none" ? "taking your answer back" : VOTE_WORD[a])]),
    ),
    table:
      html`<p class="small"><strong class="attn">Waiting to send.</strong> Your answers go when you're back online.</p>`.toString(),
  };
}

/** rc65, rc72: which way a page shows the options on the table. */
export type AnswerView = "list" | "table" | "calendar";

/** Where the options' calendar is (rc72): the weeks it shows and the day picked, if asked for. */
export interface CalendarAt {
  readonly weeks: string | null;
  readonly on: string | null;
}

/** What a request asks a page of options to show; nulls for what it doesn't say. */
export interface Asked extends CalendarAt {
  readonly view: AnswerView | null;
}

export const NOT_ASKED: Asked = { view: null, weeks: null, on: null };

/** `view`, `weeks` and `on` from a query or a form: a link can carry anything. */
export function readAsked(from: Readonly<Record<string, unknown>>): Asked {
  const { view, weeks, on } = from;
  return {
    view: view === "list" || view === "table" || view === "calendar" ? view : null,
    weeks: typeof weeks === "string" && showsDays(weeks) ? weeks : null,
    on: typeof on === "string" && DAY.test(on) && showsDays(on) ? on : null,
  };
}

/** Says in a link what it shows: the view and, for the calendar, where it is. */
export function setAsked(to: URLSearchParams, asked: Asked): void {
  if (asked.view === null) return;
  to.set("view", asked.view);
  if (asked.view !== "calendar") return;
  if (asked.weeks !== null) to.set("weeks", asked.weeks);
  if (asked.on !== null) to.set("on", asked.on);
}

/** Today's date in a question's zone. */
export const todayIn = (now: string, tzid: string): string =>
  Temporal.Instant.from(now).toZonedDateTimeISO(tzid).toPlainDate().toString();

/** What a page of options was asked to show, today in its zone, and the link to each view. */
export interface Views {
  /** A view asked for on this request wins over what this device remembers. */
  readonly asked: Asked;
  readonly today: string;
  readonly href: (asked: Asked) => string;
  /** rc75: a member's own page, whose calendar uses a wide screen; a guest's page doesn't. */
  readonly roomy?: boolean;
}

/** rc72: the calendar's icon, beside the others wherever several options are offered. */
function calendarLink(views: Views, current: boolean): ViewLink {
  return {
    view: "calendar",
    name: "Calendar",
    icon: CALENDAR_ICON,
    href: views.href({ ...NOT_ASKED, view: "calendar" }),
    current,
  };
}

/** rc65: icons beside the heading, plain links to the page in each view. */
export function answerSwitch(views: Views, view: AnswerView, several: boolean): Html {
  return toggle([
    {
      view: "list",
      name: "List",
      icon: LIST_ICON,
      href: views.href({ ...NOT_ASKED, view: "list" }),
      current: view === "list",
    },
    {
      view: "table",
      name: "Table",
      icon: TABLE_ICON,
      href: views.href({ ...NOT_ASKED, view: "table" }),
      current: view === "table",
    },
    ...(several ? [calendarLink(views, view === "calendar")] : []),
  ]);
}

/**
 * Where the calendar opens when no weeks are asked for (rc72): on today's, as every calendar
 * does; but if no option is in those, on the first one's still to come, else on the last one's.
 */
function opensOn(days: readonly string[], today: string): string {
  const inOrder = [...days].sort();
  const near = inOrder.find((d) => d >= today) ?? inOrder.at(-1) ?? today;
  const { start, end } = shownOf(today);
  return near >= start.toString() && near <= end.toString() ? today : near;
}

/**
 * An option on one of its days, in a few words (rc75): its time, or of several, that day's event
 * with when it starts.
 */
function optionOn(p: Plan, day: string): string {
  const e = p.events.find((x) => dayKeys(x).includes(day));
  if (e === undefined) return p.name;
  if (p.events.length > 1) return timedName(e, day, e.title);
  if (e.allDay) return "all day";
  return untilOn(e, day) ?? `${e.startLocal.slice(11, 16)}–${e.endLocal.slice(11, 16)}`;
}

/**
 * The options as a calendar (DESIGN §10 rc72): each one's letter on its days; a day, tapped,
 * lists its options under it with the list's answer buttons. An answer is a submit button here
 * as in the list and the table (rc46), so a form sends the one tapped and nothing else, however
 * many views and days draw it. The hidden fields bring the page back to the same weeks and day.
 */
export function optionsCalendar(
  voter: Voter,
  onTable: readonly Plan[],
  chosen: ReadonlyMap<string, VoteValue>,
  took: ReadonlyMap<string, Answer>,
  views: Views,
): Html {
  const onDays = new Map<string, Plan[]>();
  for (const p of onTable)
    for (const d of new Set(p.events.flatMap(dayKeys)))
      onDays.set(d, [...(onDays.get(d) ?? []), p]);
  const letter = (p: Plan) => p.letter ?? letterFor(onTable.indexOf(p));
  const roomy = views.roomy === true;
  const days = new Map<string, CalendarDay>();
  for (const [d, plans] of onDays)
    days.set(d, {
      marks: plans.map((p) => ({
        kind: "letter",
        letter: letter(p),
        ...(roomy ? { name: optionOn(p, d) } : {}),
      })),
      label: `${dayLabel(d)}: ${plans.map((p) => (roomy ? `${letter(p)} ${optionOn(p, d)}` : letter(p))).join(", ")}`,
      heading: html`${dayLabel(d)}`,
      rows: plans.map(
        (p) =>
          html`<li${mineOf(voter, p, chosen) === null ? html` class="waits"` : ""}><div class="opt"><span class="letter">${letter(p)}</span><span>${planSummary(voter, p)}</span></div>${answerCard(voter, p, chosen, took)}</li>`,
      ),
    });
  const { weeks, on } = views.asked;
  const m = weeks ?? on ?? opensOn([...days.keys()], views.today);
  const picked = on ?? (m === views.today ? m : null);
  return html`${CALENDAR_STYLE}<input type="hidden" name="weeks" value="${m}" /><input type="hidden" name="on" value="${picked ?? ""}" data-picked />${monthCalendar(
    {
      m,
      today: views.today,
      days,
      picked,
      href: (to, day) => views.href({ view: "calendar", weeks: to, on: day }),
      roomy,
    },
  )}${SAVED_AS_TAPPED}`;
}

/** The answer pages' view script, for the CSP's list of hashes (rc65; views.ts since rc72). */
export function answerViewAssets() {
  return viewAssets();
}

/**
 * One plan's answer buttons (rc46): each a submit that saves at once. Tapping the answer you
 * gave again takes it back. In a pair, a yes the other has already given agrees the time,
 * and the button says so before it is tapped.
 */
/** In a pair, whether this person's yes would agree the plan (rc26): the other said yes. */
function agreesIt(voter: Voter, p: Plan, mine: Answer | null): boolean {
  return (
    voter.consensus === true &&
    mine !== "yes" &&
    p.votes.some((v) => v.personId !== voter.personId && v.answer === "yes")
  );
}

function answerButtons(voter: Voter, p: Plan, mine: Answer | null): Html {
  const theyAgreed = agreesIt(voter, p, mine);
  return html`<div class="seg answer" role="group" aria-label="Your answer">${answerSchema.options.map(
    (a) =>
      html`<button type="submit" data-answer="${a}" name="plan_${p.id}" value="${mine === a ? "none" : a}" aria-pressed="${String(mine === a)}">${
        a === "yes" && theyAgreed ? "Yes, and agree it" : ANSWER_LABEL[a]
      }</button>`,
  )}</div>`;
}

/** Under a plan's buttons: saved, or not answered — and Undo right after taking one back. */
function answerState(
  p: Plan,
  mine: Answer | null,
  took: Answer | undefined,
  agrees: boolean,
  noMail = false,
): Html {
  const line = agrees
    ? html`<p class="small muted">Your yes agrees it${noMail ? "" : ", and emails you both"}.</p>`
    : "";
  // rc66 P3: the marks the service worker writes "Waiting to send" between, offline.
  return html`<!--wd:state ${p.id}-->${answerStateLine(p, mine, took)}<!--/wd:state-->${line}`;
}

function answerStateLine(p: Plan, mine: Answer | null, took: Answer | undefined): Html {
  if (took !== undefined && mine === null)
    return html`<p class="small">Took back your ${VOTE_WORD[took]}. <button class="link" type="submit" name="plan_${p.id}" value="${took}">Undo</button></p>`;
  return mine === null
    ? html`<p class="small"><strong class="attn">Not answered</strong></p>`
    : html`<p class="small muted">Saved: ${VOTE_WORD[mine]}. Tap it again to take it back.</p>`;
}

/** An option's answer buttons, whether it is saved, and what the others said (rc46, rc65). */
function answerCard(
  voter: Voter,
  p: Plan,
  chosen: ReadonlyMap<string, VoteValue>,
  took: ReadonlyMap<string, Answer>,
): Html {
  const mine = mineOf(voter, p, chosen);
  return html`${answerButtons(voter, p, mine)}${answerState(p, mine, took.get(p.id), agreesIt(voter, p, mine), voter.noMail)}${othersSaid(voter, p, chosen)}`;
}

const SAVED_AS_TAPPED = html`<p class="muted small">Each tap is saved as you make it.</p>`;

/**
 * The list: each option by its letter, with its buttons, under a line of its own (rc46, rc65). The
 * letters are the other views' (rc78), so "changes to A" names something here too.
 */
export function optionsList(
  voter: Voter,
  onTable: readonly Plan[],
  chosen: ReadonlyMap<string, VoteValue>,
  took: ReadonlyMap<string, Answer>,
): Html {
  return html`<ul class="stack" style="list-style:none;padding:0;margin:0">${onTable.map(
    (p, i) =>
      html`<li${mineOf(voter, p, chosen) === null ? html` class="waits"` : ""}><div class="opt"><span class="letter">${p.letter ?? letterFor(i)}</span><div>${planSummary(voter, p, true)}</div></div>${answerCard(voter, p, chosen, took)}</li>`,
  )}</ul>${SAVED_AS_TAPPED}`;
}

/**
 * The answer part of a vote form, after any name (rc46): every plan on the table has its
 * own buttons, and each tap is saved — there is no send for answers. One time on the table
 * is asked as one question (rc33). The note goes with a tap, or alone with its own button.
 * The first submit button is a disabled, hidden one, so Enter in a field submits nothing
 * rather than picking "Yes".
 */
export function answerPart(
  voter: Voter,
  onTable: readonly Plan[],
  note: Html,
  sendNote: Html,
  chosen: ReadonlyMap<string, VoteValue> = new Map(),
  /** A plan whose answer was just taken back, and what it was: for its Undo. */
  took: ReadonlyMap<string, Answer> = new Map(),
  /** rc65, rc72: the list, the table and the calendar, with a switch; null: the list alone. */
  views: Views | null = null,
): Html {
  const [only] = onTable;
  // One time: the note sits above the buttons, so it goes with the tap (rc33).
  if (only !== undefined && oneTime(onTable) !== null)
    return html`<h2>Does this work for you?</h2>
  <p>${planSummary(voter, only)}</p>
  ${note}
  <button type="submit" disabled hidden></button>${answerCard(voter, only, chosen, took)}${SAVED_AS_TAPPED}`;
  const heading = html`<h2>Which of these work for you?</h2>`;
  const list = optionsList(voter, onTable, chosen, took);
  if (views === null)
    return html`<button type="submit" disabled hidden></button>${heading}
  ${list}
  ${note}
  <p>${sendNote}</p>`;
  // rc72: one option has nothing to lay out by day, so no calendar, whatever a link asks.
  const several = onTable.length > 1;
  const asked = views.asked.view === "calendar" && !several ? null : views.asked.view;
  const view = asked ?? "list";
  const shown = (v: AnswerView) => html` data-view="${v}"${view === v ? "" : html` hidden`}`;
  return html`<button type="submit" disabled hidden></button><div data-views${asked === null ? "" : html` data-chosen`}><input type="hidden" name="view" value="${view}" />
  <div class="said-head">${heading}${answerSwitch(views, view, several)}</div>
  <div${shown("list")}>${list}</div>
  <div${shown("table")}>${othersTable(voter, onTable, chosen, took)}</div>${
    several
      ? html`
  <div${shown("calendar")}>${optionsCalendar(voter, onTable, chosen, took, views)}</div>`
      : ""
  }</div>
  ${note}
  <p>${sendNote}</p>${viewAssets()}`;
}

/**
 * A vote link works without a session, and may be opened where someone else is signed in:
 * busy times are the signed-in person's, so they show only when that is who it is for.
 */
function ownLink(c: Context<AppEnv>, access: ThreadAccess): boolean {
  return c.get("signedIn")?.personId === access.personId;
}

async function votePage(
  { storage, noMail = false }: Pick<RespondRouteDeps, "storage" | "noMail">,
  access: ThreadAccess,
  token: string,
  notice: Html | string,
  /** Whether the signed-in person is the one this link is for: then busy times show (rc41). */
  own: boolean,
  /** Who copied this link, for the page to say (rc42); null for a mailed or an older link. */
  givenBy: string | null,
  /** Whether this link was mailed to them: only then may it change their own switch (rc42). */
  mailed: boolean,
  /** A plan whose answer was just taken back (rc46), for its Undo. */
  took: ReadonlyMap<string, Answer>,
  /** rc65: the view asked for, or none for the list (or what this device remembers). */
  asked: Asked,
  now: string,
): Promise<string> {
  const plans = await listPlans(storage, access);
  const today = todayIn(now, access.thread.tzid);
  const ownSwitch =
    mailed && access.thread.verifiedAt === null
      ? ownAnswersForm({
          action: `${VOTE_PATH}/own-answers`,
          hidden: { t: token },
          on: access.members.find((m) => m.personId === access.personId)?.ownAnswersOnly === true,
          where: "here",
          noMail,
        })
      : "";
  const onTable = plans.filter((p) => p.status === "on_table");
  const names = new Map(access.members.map((m) => [m.personId, memberName(m)]));
  const notes = noteList(await listNotes(storage, access), (id) => names.get(id) ?? "someone");
  const decided =
    onTable.length === 0
      ? await decidedEntries(storage, { threadId: access.thread.id, personId: access.personId })
      : [];
  const gone = onTable.length === 0 ? goneSince(plans, access.personId) : 0;
  const over =
    onTable.length === 0
      ? decidedPart(questionStep(plans, false), decided, icsHref(VOTE_PATH, token), gone)
      : null;
  // rc73: whether they're coming to what was decided, changed from the same link.
  const coming =
    onTable.length === 0
      ? await comingPart(storage, access, {
          action: VOTE_PATH,
          hidden: { t: token },
          arrival: mailed ? MAILED_LINK : null,
          several: decided.length + gone > 1,
          zoned: zonesOf(decided).length > 1,
          noMail,
        })
      : "";
  const body =
    onTable.length === 0
      ? html`${
          over ??
          html`<p><strong>There's nothing to answer any more.</strong> What was decided is in the calendars of the people it's for.</p>`
        }${coming}`
      : html`<form class="stack" method="post" action="${VOTE_PATH}">
  <input type="hidden" name="t" value="${token}" />
  ${answeringShowsLine(await answeringThreadShows(storage, access))}${answerPart(
    { ...access, tzid: access.thread.tzid, consensus: decidesByConsensus(access), noMail, today },
    onTable,
    html`<p><label>Anything to add? <span class="muted">(optional — everyone asked sees it, e.g. "Thursday's bad next week")</span><br />
  <textarea name="note" rows="2" maxlength="500" class="wide"></textarea></label></p>`,
    html`<button type="submit">Add the note</button>`,
    new Map(),
    took,
    {
      asked,
      today,
      href: (to) => {
        const query = new URLSearchParams({ t: token });
        setAsked(query, to);
        return `${VOTE_PATH}?${query.toString()}`;
      },
    },
  )}
</form>`;
  return linkPage(
    "Your answer",
    // The plan pages' look (rc19), so a link page and a plan page answer alike.
    html`${PLAN_STYLE}<div class="pl"${busyAttrs(own ? access.thread.tzid : null)}>${notice}<h1>${access.thread.name}</h1>${threadVerifiedLine(access.thread)}
${over === null ? askedLine(questionStep(plans, false)) : ""}
${whatComesNext({ onTable, personId: access.personId, organizerId: access.thread.organizerId, members: access.members, consensus: decidesByConsensus(access) })}
${clockLine(onTable.length === 0 ? decided : timesOf(onTable, access.thread.tzid))}
${body}
${notes === "" ? "" : html`<h2>Notes</h2>${notes}`}
${ownSwitch}
<p class="muted">${
      givenBy === null ? "" : html`${givenBy} gave you this link, and your answer will say so. `
    }This link is just for you — please don't forward it. No account needed.</p></div>${own ? busyAssets() : ""}`,
    questionPreview(access.thread.name, onTable, today),
  );
}

/** A guest link's `.ics` (rc62): the same link, with `/event.ics` after its path. */
export function icsHref(path: string, token: string): string {
  const url = new URL(`${path}${EVENT_ICS}`, "http://placeholder");
  url.searchParams.set("t", token);
  return `${url.pathname}${url.search}`;
}

const isOn = (e: FeedEntry) => e.status === "scheduled";

/** rc73: decided, but all of it cancelled or deleted since: no longer "In calendars". */
export function nothingOn(entries: readonly FeedEntry[], gone: number): boolean {
  return entries.length + gone > 0 && !entries.some(isOn);
}

/**
 * What was decided and what became of it (rc62, rc73), at the reader's tier: "Decided: …", or
 * "Cancelled: …", with each cancelled one of several marked; and what was deleted for everyone
 * since. Null when there is none of it to show. `href`, on a member's page, links each event.
 */
export function decidedLines(
  entries: readonly FeedEntry[],
  gone: number,
  href?: (eventId: string) => string,
  /** rc73: the page's times are in several zones, so each says its own. */
  zoned: boolean = zonesOf(entries).length > 1,
): Html | null {
  const [only] = entries;
  if (only === undefined)
    return gone === 0
      ? null
      : html`<p class="decided"><strong>This isn't on any more.</strong></p>`;
  const when = (e: FeedEntry) =>
    html`${href === undefined ? whenTime(firstOn(e), zoned) : html`<a href="${href(e.id)}">${whenTime(firstOn(e), zoned)}</a>`}${canSee(e.visibility, "location") && e.location !== null ? html` · ${e.location}` : ""}`;
  const word = entries.some(isOn) ? "Decided:" : "Cancelled:";
  const what =
    entries.length === 1 && gone === 0
      ? html`<p class="decided"><strong>${word}</strong> ${when(only)}</p>`
      : html`<p class="decided"><strong>${word}</strong></p><ul>${entries.map(
          (e) =>
            html`<li>${entries.some(isOn) && !isOn(e) ? html`<strong>Cancelled:</strong> ` : ""}${canSee(e.visibility, "title") ? html`${e.title}, ` : ""}${when(e)}</li>`,
        )}</ul>`;
  return html`${what}${gone === 0 ? "" : html`<p class="muted">${gone === 1 ? "One other isn't" : `${gone} others aren't`} on any more.</p>`}`;
}

/**
 * What a guest's link leads with once its question is over (rc62): what was decided, and Add
 * to your calendar while any of it is on; or that it was withdrawn. Null for neither, as when
 * nothing decided is left that this link may see.
 */
export function decidedPart(
  step: QuestionStep,
  entries: readonly FeedEntry[],
  ics: string,
  gone = 0,
): Html | null {
  const lines = decidedLines(entries, gone);
  if (lines !== null)
    return html`${lines}${entries.some(isOn) ? html`<p><a href="${ics}" download="event.ics">Add to your calendar</a></p>` : ""}`;
  if (step === "withdrawn") return html`<p><strong>This question was withdrawn.</strong></p>`;
  return null;
}

/** The decided events still on as one `.ics` file (rc34's serializer), never kept by any cache. */
export function calendarFile(
  c: Context<AppEnv>,
  input: {
    readonly name: string;
    readonly publicBaseUrl: string;
    readonly entries: readonly FeedEntry[];
    readonly now: string;
  },
): Response {
  const entries = input.entries.filter(isOn);
  if (entries.length === 0) return c.text("Nothing here is on, or this link no longer works.", 404);
  const body = serializeFeed({
    name: input.name,
    host: new URL(input.publicBaseUrl).host,
    entries,
    now: input.now,
  });
  c.header("Content-Type", "text/calendar; charset=utf-8");
  c.header("Content-Disposition", 'attachment; filename="event.ics"');
  return c.body(body, 200);
}

/** Who copied this vote link, by their name in the thread (rc42); null for a mailed or older link. */
function voteGivenBy(link: ResolvedVoteLink): string | null {
  if (link.arrival?.via !== "copied") return null;
  const by = link.access.members.find((m) => m.personId === link.arrival?.by);
  return by === undefined ? "Someone" : memberName(by);
}

/** plan_<id> fields → answers, or null for "none" (take it back, rc46); anything else is ignored. */
export function readVotes(form: Record<string, unknown>): Map<string, VoteValue> {
  const votes = new Map<string, VoteValue>();
  for (const [key, value] of Object.entries(form)) {
    const id = /^plan_([0-9a-f-]{1,64})$/.exec(key)?.[1];
    if (id === undefined) continue;
    if (value === "none") {
      votes.set(id, null);
      continue;
    }
    const answer = answerSchema.safeParse(value);
    if (answer.success) votes.set(id, answer.data);
  }
  return votes;
}

/** `took=<plan id>:<answer>` on a page after a take-back (rc46): what its Undo gives again. */
export function readTook(value: string | undefined): Map<string, Answer> {
  const m = /^([0-9a-f-]{1,64}):(yes|ifneedbe|no)$/.exec(value ?? "");
  const answer = answerSchema.safeParse(m?.[2]);
  return m?.[1] === undefined || !answer.success ? new Map() : new Map([[m[1], answer.data]]);
}

/** The query that carries a take-back to the page after the redirect, or null for none. */
export function tookParam(recorded: readonly VoteReceiptLine[]): string | null {
  const back = recorded.find((l) => l.kind === "vote" && l.answer === null && l.previous !== null);
  return back?.kind === "vote" && back.previous !== null ? `${back.planId}:${back.previous}` : null;
}

export function readToken(value: unknown): string | null {
  const parsed = tokenSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface Answers {
  readonly votes: ReadonlyMap<string, VoteValue>;
  readonly note: string;
}

/** The votes and note a vote form sent, or null when it sent neither. */
export function readAnswers(form: Record<string, unknown>): Answers | null {
  const votes = readVotes(form);
  const note = typeof form.note === "string" ? form.note : "";
  return votes.size === 0 && note.trim() === "" ? null : { votes, note };
}

/** rc80: a yes that would have decided it, and couldn't yet: whoever organizes it made too much. */
export function undecided(why: LimitReachedError): string {
  const { when } = why;
  return when === null
    ? "Your answer is saved. It can't be decided, as it has more events than one account can make in a day."
    : `Your answer is saved. It isn't decided yet, as its organizer has made as many events as one account can in a day. Answer yes again after ${when}.`;
}

/**
 * Record a vote form's note and votes as this member: null when all went in, else why
 * not, for the page to say. The note first: a yes below may agree a time and leave
 * nothing on the table to note against.
 */
export async function applyAnswers(
  storage: StoragePort,
  access: ThreadAccess,
  answers: Answers,
  now: string,
  /** How these votes arrive (rc42). */
  arrival: Arrival | null,
  /** rc80: AuthDeps.limits, for the events a yes that decides makes. */
  limits: AccountLimits | undefined,
): Promise<{
  readonly refused: { readonly message: string; readonly status: 400 | 409 } | null;
  /** What went in, for a receipt (rc42). */
  readonly recorded: readonly VoteReceiptLine[];
  /** rc46: the plan a yes here agreed, for the result email; null for none. */
  readonly agreed: string | null;
}> {
  let closed = false;
  let full: LimitReachedError | null = null;
  let agreed: string | null = null;
  const recorded: VoteReceiptLine[] = [];
  if (answers.note.trim() !== "") {
    try {
      if ((await addVoteNote(storage, access, { body: answers.note, now })).kind === "closed")
        closed = true;
      else recorded.push({ kind: "note" });
    } catch (err) {
      if (err instanceof PlanInputError)
        return { refused: { message: err.message, status: 400 }, recorded, agreed: null };
      throw err;
    }
  }
  for (const [planId, answer] of answers.votes) {
    if (answer === null) {
      const back = await retractVote(storage, access, { planId, arrival });
      if (back.kind === "taken")
        recorded.push({ kind: "vote", planId, answer: null, previous: back.previous });
      if (back.kind === "closed" || back.kind === "forbidden") closed = true;
      continue;
    }
    const result = await castVote(storage, access, { planId, answer, now, arrival, limits });
    if (result.kind === "full") full = result.why;
    if (result.kind === "accepted" || result.kind === "recorded" || result.kind === "full")
      recorded.push({ kind: "vote", planId, answer, previous: null });
    if (result.kind === "accepted") agreed = planId;
    if (result.kind === "closed" || result.kind === "invalid" || result.kind === "forbidden")
      closed = true;
  }
  if (full !== null && agreed === null)
    return { refused: { message: undecided(full), status: 409 }, recorded, agreed };
  // A yes here that agreed a time replaced the rest of its question: not a refusal.
  return {
    refused:
      closed && agreed === null
        ? {
            message: "Something you answered was decided meanwhile. Your other answers are saved.",
            status: 409,
          }
        : null,
    recorded,
    agreed,
  };
}

/**
 * One line of a vote receipt: a vote on a plan, or a note (rc42). A vote of null is an answer
 * taken back (rc46), and `previous` says which.
 */
export type VoteReceiptLine =
  | {
      readonly kind: "vote";
      readonly planId: string;
      readonly answer: Answer | null;
      readonly previous: Answer | null;
    }
  | { readonly kind: "note" };

const VOTE_WORD: Record<Answer, string> = { yes: "yes", ifneedbe: "if need be", no: "no" };

/**
 * A receipt for votes in a verified thread (rc42), as sendEventReceipt is for an event:
 * one per answering POST, to the member they belong to, however they arrived. Plan names
 * and the thread's name, which everyone in it sees; a note is said to have been added,
 * never what it says. Opt-outs and the answerer's mail share apply; one that didn't go out
 * is recorded for the thread's history. Never throws.
 */
export async function sendThreadReceipt(
  deps: Pick<RespondRouteDeps, "storage" | "mail" | "publicBaseUrl">,
  access: ThreadAccess,
  input: {
    readonly recorded: readonly VoteReceiptLine[];
    readonly arrival: Arrival | null;
    readonly now: string;
  },
): Promise<void> {
  const { thread } = access;
  if (thread.verifiedAt === null || input.recorded.length === 0) return;
  const person = await findPersonById(deps.storage, access.personId);
  if (person === null) return;
  const unsent = (reason: ReceiptUnsent) =>
    recordUnsentThreadReceipt(deps.storage, {
      threadId: thread.id,
      personId: person.id,
      reason,
      now: input.now,
    });
  if (
    await isSuppressed(deps.storage, person.email, { senderId: person.id, groupId: thread.groupId })
  )
    return unsent("suppressed");
  const plans = await listPlans(deps.storage, access);
  const nameOf = (id: string) => plans.find((p) => p.id === id)?.name ?? "one of them";
  const how =
    input.arrival?.via === "session" ? "signed in as you" : "with the link emailed to you";
  try {
    await deps.mail.send({
      to: person.email,
      subject: `Your answer in "${thread.name}"`,
      cause: {
        kind: "from",
        senderId: person.id,
        groupId: thread.groupId,
        why: "an answer was given for you in a question whose answers are verified",
      },
      text: mailText([
        `An answer was given for you in "${thread.name}":`,
        "",
        ...input.recorded.map((line) =>
          line.kind === "note"
            ? "- You added a note"
            : line.answer === null
              ? `- "${nameOf(line.planId)}": took back ${line.previous === null ? "the answer" : VOTE_WORD[line.previous]}`
              : `- "${nameOf(line.planId)}": ${VOTE_WORD[line.answer]}`,
        ),
        "",
        `When: ${input.now.slice(0, 16).replace("T", " ")} UTC`,
        `How: ${how}`,
        "",
        `See it: ${new URL(`${PLANS_PATH}/${thread.id}`, deps.publicBaseUrl).toString()}`,
        "",
        "If this wasn't you, someone who can read your email, or a device still signed in as you, answered for you. Sign in, change the answer, and press Sign out everywhere else on your account page.",
        "",
        "Answers in this question are verified, so every answer sends a receipt like this one.",
      ]),
    });
  } catch (error) {
    await unsent(error instanceof MailCapReachedError ? "capped" : "failed");
  }
}

export function registerRespondRoutes(app: Hono<AppEnv>, deps: RespondRouteDeps): void {
  app.get(RESPOND_PATH, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const link = token === null ? null : await resolveResponseLink(deps.storage, token, deps.now());
    if (token === null || link === null) return c.html(deadLink(), 404);
    const notice =
      c.req.query("saved") === "1"
        ? html`<p><strong>Thanks — your answer is saved.</strong> You can change it any time with this link.</p>`
        : "";
    const shows = await answeringShows(deps.storage, link.access);
    return c.html(respondPage(link, token, notice, await givenBy(deps.storage, link), shows));
  });

  app.post(RESPOND_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const now = deps.now();
    // Resolved again on the POST: the tier, the participation and the link itself are
    // re-checked at the moment of acting, not trusted from when the page was rendered.
    const link = token === null ? null : await resolveResponseLink(deps.storage, token, now);
    if (token === null || link === null) return c.html(deadLink(), 404);
    const { access, action, arrival } = link;
    const copier = await givenBy(deps.storage, link);
    const shows = await answeringShows(deps.storage, access);
    const problem = (message: string, status: 400 | 409) =>
      c.html(
        respondPage(link, token, html`<p class="error">${message}</p>`, copier, shows),
        status,
      );

    let answered = false;
    // What this POST recorded, for its receipt (rc42): one receipt per answering POST.
    const lines: ReceiptLine[] = [];
    if (action === "vote" && access.participation.responseKind === "accept") {
      const decision =
        form.decision === "accept" || form.decision === "decline" ? form.decision : null;
      if (decision !== null) {
        answered = true;
        const result = await answerProposal(deps.storage, access, {
          answer: decision,
          now,
          arrival,
        });
        if (result.kind !== "recorded") return problem("This has already been settled.", 409);
        lines.push(decision);
      }
    } else {
      const attendance = attendanceSchema.safeParse(form.attendance);
      if (attendance.success) {
        answered = true;
        const result = await setAttendance(deps.storage, access, {
          attendance: attendance.data,
          now,
          arrival,
        });
        if (result.kind !== "recorded")
          return problem("This event can't take answers any more.", 409);
        lines.push(attendance.data);
      }
      if (form.ack === "on" && needsAcknowledgment(access)) {
        answered = true;
        const result = await acknowledge(deps.storage, access, { now, arrival });
        if (result.kind !== "recorded")
          return problem("This event can't take answers any more.", 409);
        lines.push("acknowledge");
      }
    }
    const note = typeof form.note === "string" ? form.note : "";
    if (!answered && note.trim() === "") return problem("Pick an answer first.", 400);
    if (note.trim() !== "") {
      const result = await addFeedback(deps.storage, access, { body: note, now, arrival });
      if (result.kind === "invalid") return problem(result.reason, 400);
      if (result.kind !== "recorded") return problem("This event can't take notes any more.", 409);
      lines.push("note");
    }
    await sendEventReceipt(deps, access, { answered: lines, arrival, now });
    // Post/redirect/get, so a refresh can't re-send a note. The Location carries the
    // same link the person was emailed; it is never logged (§13).
    const back = new URL(RESPOND_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    back.searchParams.set("saved", "1");
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });

  // rc42: "only my own email answers for me", from the person's own mailed link. The
  // domain refuses a copied link, whatever this page showed.
  app.post(`${RESPOND_PATH}/own-answers`, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const link = token === null ? null : await resolveResponseLink(deps.storage, token, deps.now());
    if (token === null || link === null) return c.html(deadLink(), 404);
    const saved = await setOwnAnswersOnly(deps.storage, link.access, {
      on: form.on === "1",
      arrival: link.arrival,
    });
    if (saved === "forbidden")
      return c.html(
        respondPage(
          link,
          token,
          html`<p class="error">Only a link sent to your own address can change that.</p>`,
          await givenBy(deps.storage, link),
          await answeringShows(deps.storage, link.access),
        ),
        403,
      );
    const back = new URL(RESPOND_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });

  // rc42: "only my own email answers for me" in a thread, from the person's own mailed vote
  // link. The domain refuses a copied link, whatever this page showed.
  app.post(`${VOTE_PATH}/own-answers`, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const link = token === null ? null : await resolveVoteLink(deps.storage, token, deps.now());
    if (token === null || link === null) return c.html(deadLink(), 404);
    const saved = await setThreadOwnAnswersOnly(deps.storage, link.access, {
      on: form.on === "1",
      arrival: link.arrival,
    });
    if (saved === "forbidden")
      return c.html(
        await votePage(
          deps,
          link.access,
          token,
          html`<p class="error">Only a link sent to your own address can change that.</p>`,
          ownLink(c, link.access),
          voteGivenBy(link),
          false,
          new Map(),
          NOT_ASKED,
          deps.now(),
        ),
        403,
      );
    const back = new URL(VOTE_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });

  app.get(AGREE_PATH, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const now = deps.now();
    const link = token === null ? null : await resolveRequestLink(deps.storage, token, now);
    if (token !== null && link === null) {
      const thread = await resolveThreadRequestLink(deps.storage, token, now);
      if (thread !== null)
        return c.html(await threadAgreePage(deps.storage, thread, token, "", now));
    }
    if (token === null || link === null) return c.html(deadLink(), 404);
    const requests = await listVerifiedRequests(deps.storage, link.access, now);
    return c.html(
      agreePage(
        link.access,
        requests.find((r) => r.id === link.requestId),
        token,
        "",
      ),
    );
  });

  app.post(AGREE_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const now = deps.now();
    const link = token === null ? null : await resolveRequestLink(deps.storage, token, now);
    const answer = form.answer === "yes" || form.answer === "no" ? form.answer : null;
    if (token !== null && link === null) {
      const thread = await resolveThreadRequestLink(deps.storage, token, now);
      if (thread !== null) {
        const page = async (message: string, status: 400 | 409) =>
          c.html(
            await threadAgreePage(
              deps.storage,
              thread,
              token,
              html`<p class="error">${message}</p>`,
              now,
            ),
            status,
          );
        if (answer === null) return page("Pick yes or no.", 400);
        const result = await answerThreadRequest(deps.storage, thread.access, {
          requestId: thread.requestId,
          answer,
          via: "mailed",
          now,
        });
        if (result.kind !== "recorded") return page("This was decided meanwhile.", 409);
        const back = new URL(AGREE_PATH, "http://placeholder");
        back.searchParams.set("t", token);
        return c.redirect(`${back.pathname}${back.search}`, 303);
      }
    }
    if (token === null || link === null) return c.html(deadLink(), 404);
    const again = async (message: string, status: 400 | 409) => {
      const requests = await listVerifiedRequests(deps.storage, link.access, now);
      return c.html(
        agreePage(
          link.access,
          requests.find((r) => r.id === link.requestId),
          token,
          html`<p class="error">${message}</p>`,
        ),
        status,
      );
    };
    if (answer === null) return again("Pick yes or no.", 400);
    const result = await answerRequest(deps.storage, link.access, {
      requestId: link.requestId,
      answer,
      via: "mailed",
      now,
    });
    if (result.kind !== "recorded") return again("This was decided meanwhile.", 409);
    if (
      result.outcome === "agreed" &&
      (await resolveRequestLink(deps.storage, token, now)) === null
    )
      return c.html(
        linkPage("Removed", html`<h1>Everyone agreed</h1><p>The event is removed for good.</p>`),
      );
    const back = new URL(AGREE_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });

  app.get(VOTE_PATH, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const link = token === null ? null : await resolveVoteLink(deps.storage, token, deps.now());
    if (token === null || link === null) return c.html(deadLink(), 404);
    // rc66 P2: kept on the phone it was opened on, for reading offline (DESIGN §10).
    keepCopy(c);
    const { access } = link;
    const notice =
      c.req.query("saved") === "1"
        ? html`<!--wd:said--><p><strong>Thanks — your answer is saved.</strong> You can change it any time with this link.</p><!--/wd:said-->`
        : "";
    return c.html(
      await votePage(
        deps,
        access,
        token,
        notice,
        ownLink(c, access),
        voteGivenBy(link),
        link.arrival?.via === "mailed",
        readTook(c.req.query("took")),
        readAsked(c.req.query()),
        deps.now(),
      ),
    );
  });

  // rc62: a GET that changes nothing, as long as the link works; its token is never logged.
  app.get(`${VOTE_PATH}${EVENT_ICS}`, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const now = deps.now();
    const link = token === null ? null : await resolveVoteLink(deps.storage, token, now);
    return calendarFile(c, {
      name: link?.access.thread.name ?? "",
      publicBaseUrl: deps.publicBaseUrl,
      entries:
        link === null
          ? []
          : await decidedEntries(deps.storage, {
              threadId: link.access.thread.id,
              personId: link.access.personId,
            }),
      now,
    });
  });

  app.post(VOTE_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const now = deps.now();
    // Resolved again on the POST: membership is re-checked at the moment of acting.
    const link = token === null ? null : await resolveVoteLink(deps.storage, token, now);
    if (token === null || link === null) return c.html(deadLink(), 404);
    const { access } = link;
    const answers = readAnswers(form);
    const refuse = async (message: string, status: 400 | 409) =>
      c.html(
        await votePage(
          deps,
          access,
          token,
          html`<p class="error">${message}</p>`,
          ownLink(c, access),
          voteGivenBy(link),
          link.arrival?.via === "mailed",
          new Map(),
          readAsked(form),
          now,
        ),
        status,
      );
    // rc73: an answer to what was decided, from the same page and link.
    const coming = await answerComing(deps.storage, access, form, {
      arrival: link.arrival,
      now,
      noMail: deps.noMail === true,
    });
    if (coming?.kind === "refused") return refuse(coming.message, coming.status);
    if (coming !== null) {
      await sendEventReceipt(deps, coming.access, {
        answered: [coming.attendance],
        arrival: link.arrival,
        now,
      });
      return c.redirect(`${VOTE_PATH}?t=${encodeURIComponent(token)}`, 303);
    }
    if (answers === null) return refuse("Tap an answer, or write a note first.", 400);
    const { refused, recorded, agreed } = await applyAnswers(
      deps.storage,
      access,
      answers,
      now,
      link.arrival,
      deps.limits,
    );
    await sendThreadReceipt(deps, access, { recorded, arrival: link.arrival, now });
    // rc46: two people just agreed it — both are told, one more layer of paper trail.
    if (agreed !== null) await sendResultMail(deps, access, { planId: agreed, how: "agreed" });
    if (refused !== null) return refuse(refused.message, refused.status);
    const back = new URL(VOTE_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    const took = tookParam(recorded);
    if (took === null) back.searchParams.set("saved", "1");
    else back.searchParams.set("took", took);
    // rc65: the page comes back in the view it was tapped in.
    setAsked(back.searchParams, readAsked(form));
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });
}

// --- Everyone agrees, by the link mailed to you (rc42) ------------------------------------

function agreePage(
  access: EventAccess,
  request: VerifiedRequest | undefined,
  token: string,
  notice: Html | string,
): string {
  const { participation } = access;
  const mine = request?.answers.find((a) => a.personId === participation.personId);
  const body =
    request === undefined || request.outcome !== null
      ? html`<p><strong>This has been decided, or it lapsed.</strong> ${
          request?.outcome === "agreed"
            ? "Everyone agreed."
            : request?.outcome === "refused"
              ? "Someone said no, so it stays as it is."
              : "Not everyone answered in time, so it stays as it is."
        }</p>`
      : html`<p><strong>${request.askedBy?.name ?? "Someone"}</strong> asks everyone on it to agree to <strong>${requestWhat(request.kind, request.retainDays)}</strong>. It happens only if everyone says yes; one "no" keeps it as it is.</p>
${mine === undefined ? "" : html`<p class="muted">You said ${mine.answer}. You can change it until it's decided.</p>`}
<form method="post" action="${AGREE_PATH}">
  <input type="hidden" name="t" value="${token}" />
  <p><button type="submit" name="answer" value="yes">Yes, I agree</button> <button type="submit" name="answer" value="no">No</button></p>
</form>
<p class="muted">Until ${stamp(request.expiresAt, access.event.tzid)}. Still waiting for: ${request.waitingFor.map((w) => w.shown.name).join(", ") || "nobody"}.</p>`;
  return linkPage(
    "Everyone agrees",
    html`${notice}${header(access)}
${body}
<p class="muted">This link is just for you — please don't forward it. No account needed.</p>`,
  );
}

/** A thread's request, answered by the link mailed to you (rc42). */
async function threadAgreePage(
  storage: StoragePort,
  link: { readonly access: ThreadAccess; readonly requestId: string },
  token: string,
  notice: Html | string,
  now: string,
): Promise<string> {
  const { access } = link;
  const request = (await listThreadRequests(storage, access, now)).find(
    (r) => r.id === link.requestId,
  );
  const name = (id: string | null) => {
    const m = access.members.find((x) => x.personId === id);
    return m === undefined ? "Someone" : memberName(m);
  };
  const mine = request?.answers.find((a) => a.personId === access.personId);
  const body =
    request === undefined || request.outcome !== null
      ? html`<p><strong>This has been decided, or it lapsed.</strong> ${
          request?.outcome === "agreed"
            ? "Everyone agreed: answers here are no longer verified."
            : request?.outcome === "refused"
              ? "Someone said no, so it stays as it is."
              : "Not everyone answered in time, so it stays as it is."
        }</p>`
      : html`<p><strong>${name(request.askedById)}</strong> asks all of you to agree to <strong>stop verifying answers here</strong>. It happens only if everyone says yes; one "no" keeps it as it is.</p>
${mine === undefined ? "" : html`<p class="muted">You said ${mine.answer}. You can change it until it's decided.</p>`}
<form method="post" action="${AGREE_PATH}">
  <input type="hidden" name="t" value="${token}" />
  <p><button type="submit" name="answer" value="yes">Yes, I agree</button> <button type="submit" name="answer" value="no">No</button></p>
</form>
<p class="muted">Until ${stamp(request.expiresAt, access.thread.tzid)}. Still waiting for: ${request.waitingFor.map(name).join(", ") || "nobody"}.</p>`;
  return linkPage(
    "Everyone agrees",
    html`${notice}<h1>${access.thread.name}</h1>${threadVerifiedLine(access.thread)}
${body}
<p class="muted">This link is just for you — please don't forward it. No account needed.</p>`,
  );
}

/** The email asking a thread's members to agree (rc42). Everyone in it sees its name. */
export async function sendThreadRequestLink(
  mail: MailPort,
  input: {
    readonly link: ThreadRequestLink;
    readonly access: ThreadAccess;
    readonly from: string;
    readonly publicBaseUrl: string;
  },
): Promise<void> {
  const url = new URL(AGREE_PATH, input.publicBaseUrl);
  url.searchParams.set("t", input.link.token);
  const name = input.access.thread.name;
  await mail.send({
    to: input.link.email,
    subject: `Do you agree? "${name}"`,
    cause: {
      kind: "from",
      senderId: input.access.personId,
      groupId: input.access.thread.groupId,
      why: `${input.from} asked everyone in a question you're part of to agree`,
      about: { kind: "thread", id: input.access.thread.id, what: "request" },
    },
    text: mailText([
      `${input.from} asks everyone in "${name}" to agree to stop verifying answers there.`,
      "",
      'This happens only if everyone says yes. One "no" keeps it as it is, and so does not answering within 14 days.',
      "",
      "Answer here — no account needed:",
      url.toString(),
    ]),
  });
}

/**
 * The email asking someone to agree (rc42): written for their tier, as answer links are —
 * a BUSY inbox gets no title. Its link is theirs alone and is never copied.
 */
export async function sendRequestLink(
  mail: MailPort,
  input: {
    readonly link: RequestLink;
    readonly access: EventAccess;
    readonly kind: RequestKind;
    readonly retainDays: number | null;
    readonly from: string;
    readonly publicBaseUrl: string;
  },
): Promise<void> {
  const { link, access, from } = input;
  const url = new URL(AGREE_PATH, input.publicBaseUrl);
  url.searchParams.set("t", link.token);
  const titled = canSee(link.visibility, "title");
  const when = formatWhen(firstOn(access.event));
  const on = titled ? `"${access.event.title}" (${when})` : `an event on ${when}`;
  await mail.send({
    to: link.email,
    subject: titled ? `Do you agree? "${access.event.title}"` : `Do you agree? (${when})`,
    cause: {
      kind: "from",
      senderId: access.participation.personId,
      groupId: access.event.groupId,
      why: `${from} asked everyone on an event you're on to agree`,
      about: { kind: "event", id: access.event.id, what: "request" },
    },
    text: mailText([
      `${from} asks everyone on ${on} to agree to ${requestWhat(input.kind, input.retainDays)}.`,
      "",
      'Answers there are verified, so this happens only if everyone says yes. One "no" keeps it as it is, and so does not answering within 14 days.',
      "",
      "Answer here — no account needed:",
      url.toString(),
    ]),
  });
}

// --- The email ---------------------------------------------------------------------------

/** What an answering POST did, in the receipt's words (rc42). */
export const RECEIPT_LINE = {
  going: "You're going",
  maybe: "Maybe",
  not_going: "You can't make it",
  accept: "You agree",
  decline: "You don't agree",
  acknowledge: "You've seen it",
  note: "You added a note",
} as const;
export type ReceiptLine = keyof typeof RECEIPT_LINE;

/**
 * A receipt for an answer on a verified event (DESIGN §10 rc42): mailed to the person the
 * answer belongs to, however it arrived — signed in included — so someone who didn't give
 * it finds out. Titles and names only, as all mail (§16): a note says it was added, not
 * what it says; a BUSY inbox gets no title. It honours their opt-outs and their share of
 * the mail cap; the answer stands either way, and a receipt that didn't go out is recorded
 * for the event's history. Never throws: an answer must not fail for its receipt.
 */
export async function sendEventReceipt(
  deps: Pick<RespondRouteDeps, "storage" | "mail" | "publicBaseUrl">,
  access: EventAccess,
  input: {
    readonly answered: readonly ReceiptLine[];
    readonly arrival: Arrival | null;
    readonly now: string;
  },
): Promise<void> {
  const { event, participation } = access;
  if (event.verifiedAt === null || input.answered.length === 0) return;
  const person = await findPersonById(deps.storage, participation.personId);
  if (person === null) return;
  const from = { senderId: person.id, groupId: event.groupId };
  const unsent = (reason: ReceiptUnsent) =>
    recordUnsentReceipt(deps.storage, {
      eventId: event.id,
      personId: person.id,
      reason,
      now: input.now,
    });
  if (await isSuppressed(deps.storage, person.email, from)) return unsent("suppressed");
  const titled = canSee(participation.visibility, "title");
  const when = formatWhen(firstOn(event));
  const what = titled ? `"${event.title}" (${when})` : `an event on ${when}`;
  const how =
    input.arrival?.via === "session" ? "signed in as you" : "with the link emailed to you";
  try {
    await deps.mail.send({
      to: person.email,
      subject: titled ? `Your answer to "${event.title}"` : `Your answer (${when})`,
      cause: {
        kind: "from",
        senderId: person.id,
        groupId: event.groupId,
        why: "an answer was given for you on an event whose answers are verified",
      },
      text: mailText([
        `An answer was given for you to ${what}:`,
        "",
        ...input.answered.map((line) => `- ${RECEIPT_LINE[line]}`),
        "",
        `When: ${input.now.slice(0, 16).replace("T", " ")} UTC`,
        `How: ${how}`,
        "",
        `See it: ${new URL(`${EVENTS_PATH}/${event.id}`, deps.publicBaseUrl).toString()}`,
        "",
        "If this wasn't you, someone who can read your email, or a device still signed in as you, answered for you. Sign in, change the answer, and press Sign out everywhere else on your account page.",
        "",
        "Answers on this event are verified, so every answer sends a receipt like this one.",
      ]),
    });
  } catch (error) {
    await unsent(error instanceof MailCapReachedError ? "capped" : "failed");
  }
}

/**
 * One response-link email, written for the RECIPIENT's tier: a BUSY member's inbox gets
 * no title, exactly as their calendar wouldn't. Plain text; the title is user-written,
 * the same accepted phishing surface as group names in invites (groups.ts).
 */
export async function sendResponseLink(
  mail: MailPort,
  input: {
    readonly link: IssuedLink;
    readonly access: EventAccess;
    readonly from: string;
    readonly publicBaseUrl: string;
  },
): Promise<void> {
  const { link, access, from } = input;
  const url = respondUrl(input.publicBaseUrl, link.token);
  const titled = canSee(link.visibility, "title");
  const title = access.event.title;
  const days = RESPONSE_TOKEN_TTL_MS / (24 * 60 * 60 * 1000);
  const when = formatWhen(firstOn(access.event));
  // A vote link asks to agree (rc13): an event-poll's vote links went with them (rc35).
  const [subject, ask] =
    link.action === "vote"
      ? titled
        ? [
            `${from} asks you to agree: "${title}"`,
            `${from} proposes "${title}" (${when}) and asks whether you agree.`,
          ]
        : [
            `${from} asks you to agree (${when})`,
            `${from} proposes something for ${when} and asks whether you agree.`,
          ]
      : titled
        ? [
            `Are you coming to "${title}"?`,
            `${from} would like to know whether you're coming to "${title}" (${when}).`,
          ]
        : [
            `Are you coming? (${when})`,
            `${from} would like to know whether you're coming (${when}).`,
          ];
  await mail.send({
    to: link.email,
    subject,
    // The sender is whoever asked; never the title here, which a BUSY inbox mustn't see.
    cause: {
      kind: "from",
      senderId: access.participation.personId,
      groupId: access.event.groupId,
      why: `${from} added this address to an event on WhenDoWe`,
      about: { kind: "event", id: access.event.id, what: "answer_link" },
    },
    text: mailText([
      ask,
      "",
      "Answer here — no account, nothing to install:",
      url.toString(),
      "",
      `This link is just for you and works for ${days} days; you can change your answer with it any time.`,
      // rc42: the stated exception to rc21, said in the mail that adds someone.
      ...(access.event.verifiedAt === null ? [] : ["", VERIFIED_MAIL]),
    ]),
  });
}

const resultRowSchema = z.object({
  person_id: z.string(),
  email: z.string(),
  signed_in_at: z.string().nullable(),
  visibility: z.enum(["FULL", "DETAILS", "BUSY"]),
  event_id: z.string(),
  title: z.string(),
  all_day: z.number(),
  start_local: z.string(),
  end_local: z.string(),
  location: z.string().nullable(),
});

/** What became of one result email (rc46): for the chooser to read. */
export interface ResultMailed {
  readonly sent: number;
  /** Not mailed because they opted out (rc24): told apart, so "sent" is never a guess. */
  readonly optedOut: number;
  readonly failed: number;
  readonly capped: MailCapReachedError | null;
}

/**
 * The result email (DESIGN §10 *Asking when*, rc46, owner 2026-11-16): once an option is
 * agreed — chosen by the organizer, or agreed by two people's yeses — everyone its events
 * went to is told, at their own tier (only when, at BUSY), the one who decided included: one more layer of paper
 * trail. Opt-outs drop through the mail seam (rc24); it counts against the decider's share
 * (rc37). Someone who has signed in gets a link to the event; one who never has gets none,
 * as the page would only ask them to sign in. A reached cap stops the rest. Never throws.
 */
export async function sendResultMail(
  deps: Pick<RespondRouteDeps, "storage" | "mail" | "publicBaseUrl" | "now">,
  access: ThreadAccess,
  input: { readonly planId: string; readonly how: "chose" | "agreed" },
): Promise<ResultMailed> {
  const plan = (await listPlans(deps.storage, access)).find((p) => p.id === input.planId);
  if (plan === undefined || plan.status !== "accepted")
    return { sent: 0, optedOut: 0, failed: 0, capped: null };
  const rows = (
    await deps.storage.query({
      sql: `SELECT ep.person_id, p.email, p.signed_in_at, ep.visibility, e.id AS event_id, e.title,
                   e.all_day, e.start_local, e.end_local, e.location
            FROM plan_event pe
              JOIN canonical_event e ON e.id = pe.canonical_event_id
              JOIN event_participation ep ON ep.canonical_event_id = e.id
              JOIN person p ON p.id = ep.person_id
            WHERE pe.plan_id = ? AND ep.visibility <> 'HIDDEN' AND p.erased_at IS NULL
            ORDER BY e.start_local, e.id`,
      params: [input.planId],
    })
  ).map((r) => resultRowSchema.parse(r));
  const byPerson = new Map<string, z.infer<typeof resultRowSchema>[]>();
  for (const r of rows) byPerson.set(r.person_id, [...(byPerson.get(r.person_id) ?? []), r]);
  const me = access.members.find((m) => m.personId === access.personId);
  const decider = me === undefined ? "Someone" : memberName(me);
  const thread = access.thread.name;
  // One event is named by its time ("Sat 17 Dec, 19:00–21:00"); several by the plan's name.
  const [only, ...more] = plan.events;
  const what = only !== undefined && more.length === 0 ? whenText(only) : `"${plan.name}"`;
  let sent = 0;
  let optedOut = 0;
  let failed = 0;
  let capped: MailCapReachedError | null = null;
  for (const [personId, events] of byPerson) {
    const [first] = events;
    if (first === undefined) continue;
    // The mail seam drops these too; asked here first, so what the chooser reads is true.
    if (
      await isSuppressed(deps.storage, first.email, {
        senderId: access.personId,
        groupId: access.thread.groupId,
      })
    ) {
      // rc51: as the seam would have, a verified plan of two records it.
      await recordUnsentMail(deps.storage, {
        to: first.email,
        senderId: access.personId,
        about: { kind: "thread", id: access.thread.id, what: "result" },
        now: deps.now(),
      });
      optedOut += 1;
      continue;
    }
    if (capped !== null) {
      failed += 1;
      continue;
    }
    const lines = events.map((e) => {
      const when = whenText({
        allDay: e.all_day === 1,
        startLocal: e.start_local,
        endLocal: e.end_local,
      });
      return e.visibility === "BUSY"
        ? `- ${BUSY_LABEL}, ${when}`
        : `- ${e.title}, ${when}${e.location === null ? "" : `, ${e.location}`}`;
    });
    // Someone who sees only that they're busy (rc27) is told when, never what it is: the
    // question's name is the event's title.
    const busyOnly = events.every((e) => e.visibility === "BUSY");
    const times =
      events.length === 1
        ? whenText({
            allDay: first.all_day === 1,
            startLocal: first.start_local,
            endLocal: first.end_local,
          })
        : `${events.length} times`;
    const lead = busyOnly
      ? input.how === "agreed"
        ? `${times}: agreed.`
        : `${decider} chose ${times}.`
      : input.how === "agreed"
        ? `${what} is agreed for "${thread}": both of you said yes.`
        : personId === access.personId
          ? `You chose ${what} for "${thread}".`
          : `${decider} chose ${what} for "${thread}".`;
    const link =
      first.signed_in_at === null
        ? []
        : [
            "",
            `See it: ${new URL(`${EVENTS_PATH}/${first.event_id}`, deps.publicBaseUrl).toString()}`,
          ];
    try {
      await deps.mail.send({
        to: first.email,
        subject: `Decided: ${busyOnly ? times : `"${thread}"`}`,
        cause: {
          kind: "from",
          senderId: access.personId,
          groupId: access.thread.groupId,
          why: `${decider} decided a question you're part of on WhenDoWe`,
          about: { kind: "thread", id: access.thread.id, what: "result" },
        },
        text: mailText([
          lead,
          "",
          ...lines,
          // rc73: the zone, once, unless every one of them is all day.
          ...(events.every((e) => e.all_day === 1)
            ? []
            : [`Times are in ${zonePlace(access.thread.tzid)}.`]),
          "",
          "It is in your WhenDoWe events, and in your calendar if you have added your WhenDoWe feed or connected Google Calendar.",
          ...link,
        ]),
      });
      sent += 1;
    } catch (error) {
      if (error instanceof MailCapReachedError) capped = error;
      failed += 1;
    }
  }
  return { sent, optedOut, failed, capped };
}

/**
 * One vote-link email (rc26). The thread's name is user-written: the same accepted
 * phishing surface as an event title. Everyone in a thread sees its name, so it goes
 * in. `from` is the organizer as the thread shows them — never their account name.
 */
export async function sendVoteLink(
  mail: MailPort,
  input: {
    readonly link: IssuedVoteLink;
    readonly access: ThreadAccess;
    readonly from: string;
    readonly publicBaseUrl: string;
    /** What the link asks about: one time is asked as one question (rc33). */
    readonly onTable: readonly Plan[];
    /** rc73: asked before, and not all answered. */
    readonly reminder?: boolean;
  },
): Promise<void> {
  const { link, access, from } = input;
  const one = oneTime(input.onTable);
  const url = voteUrl(input.publicBaseUrl, link.token);
  const name = access.thread.name;
  const days = VOTE_LINK_TTL_MS / (24 * 60 * 60 * 1000);
  const reminder = input.reminder === true;
  const subject = one === null ? `When can you make "${name}"?` : `Can you make "${name}"?`;
  await mail.send({
    to: link.email,
    subject: reminder ? `Reminder: ${subject}` : subject,
    cause: {
      kind: "from",
      senderId: access.personId,
      groupId: access.thread.groupId,
      why: `${from} added this address to a question on WhenDoWe`,
      about: { kind: "thread", id: access.thread.id, what: "vote_link" },
    },
    text: mailText([
      ...(reminder ? [`${from} is still waiting for your answer.`, ""] : []),
      one === null
        ? `${from} is finding a time for "${name}" and would like to know which times work for you.`
        : `${from} would like to know whether you can make "${name}" on ${whenText(one)}${one.allDay ? "" : ` (${zonePlace(access.thread.tzid)} time)`}.`,
      "",
      "Answer here — no account, nothing to install:",
      url.toString(),
      "",
      `This link is just for you and works for ${days} days; you can change your answer with it any time.${reminder ? " It takes the place of any you had before." : ""}`,
      ...(access.thread.verifiedAt === null ? [] : ["", VERIFIED_MAIL]),
    ]),
  });
}
