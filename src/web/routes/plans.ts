// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import { ZodError, z } from "zod";
import type { StoragePort } from "../../db/port.js";
import { emojiSchema, NOT_ONE_EMOJI } from "../../emoji.js";
import {
  type AnsweringShows,
  MAX_INVITEES,
  resolveInvitees,
  typedOf,
  UnreachableAddressError,
} from "../../events/participation.js";
import { type Answer, answerSchema } from "../../events/poll.js";
import { RESPONSE_RESEND_INTERVAL_MS, SIGNED_IN } from "../../events/response.js";
import { decidedEntries } from "../../feeds/feed.js";
import type { FeedEntry } from "../../feeds/ics.js";
import {
  dailyAgain,
  type HeldAction,
  type HeldRunner,
  heldOn,
  holdAction,
  holdDaily,
  undoHeld,
} from "../../held.js";
import { MailCapReachedError } from "../../mail/capped.js";
import type { MailPort } from "../../mail/port.js";
import type { CapabilityConfig } from "../../people/capability.js";
import { findGroupForMember, listGroupsFor, listMembers } from "../../people/group.js";
import { namingOf } from "../../people/known.js";
import { type AccountLimits, LimitReachedError, refuseWhenFull } from "../../people/limits.js";
import { normalizeEmail } from "../../people/person.js";
import type { PlanEventLike } from "../../plans/diff.js";
import { addVoteNote, listNotes, noteTouches, type PlanNote } from "../../plans/note.js";
import {
  type AgreedEvent,
  acceptPlan,
  addDraftEvent,
  agreedEvents,
  bringBack,
  castVote,
  clipDraft,
  discardDraft,
  goneSince,
  listPlans,
  overlaps,
  type Plan,
  type PlanEvent,
  type PlanEventInput,
  PlanInputError,
  questionStep,
  removeDraftEvent,
  retractVote,
  sendDraft,
  setDraftDetails,
  startDraft,
  suggestTime,
  timesWord,
  updateDraftEvent,
  withdrawPlan,
} from "../../plans/plan.js";
import {
  issueShareLink,
  removeGuest,
  shareLinkExpiry,
  turnOffShareLink,
} from "../../plans/share.js";
import {
  answeringThreadShows,
  answerThreadRequest,
  askThreadEveryone,
  createThread,
  deciders,
  decidesByConsensus,
  findThreadForMember,
  leaveThread,
  listThreadRequests,
  listUnsentThreadReceipts,
  memberName,
  setThreadEmoji,
  setThreadVerified,
  type ThreadAccess,
  ThreadInputError,
  type ThreadMember,
  type ThreadRequest,
  type UnsentThreadReceipt,
} from "../../plans/thread.js";
import {
  issueVoteLinks,
  revokeUndeliveredVoteLink,
  setThreadOwnAnswersOnly,
  VOTE_LINK_TTL_MS,
  type VoteLinkTimes,
  voteLinkTimes,
} from "../../plans/vote-link.js";
import {
  addDays,
  type Block,
  colourKey,
  colourMap,
  compareModel,
  dayKeys,
  dayLabel,
  type Line,
  lastDay,
  type Model,
  type Part,
  type Ribbon,
  spanText,
  weekBlocks,
  whenText,
  whoText,
} from "../../plans/weeks.js";
import {
  isSuppressed,
  type MailTrailEntry,
  mailTrailOf,
  mailTrailText,
  recordUnsentMail,
  type StoppedInPair,
  stoppedInPair,
  stoppedLine,
} from "../../privacy/suppression.js";
import { together } from "../change-words.js";
import { emojiAssets, emojiBefore, emojiField } from "../emoji-field.js";
import { heldWait } from "../held-reload.js";
import {
  answeringShowsLine,
  type CopiedLinks,
  cappedText,
  copiedLink,
  enterButton,
  type Html,
  html,
  madeLinksNote,
  NO_COPIES,
  ownAnswersForm,
  PLANS_PATH,
  plainLinkBox,
  SHARE_BUTTONS,
  shareBox,
  ZONE_GUESS,
} from "../layout.js";
import {
  askedLine,
  busyAssets,
  busyAttrs,
  busyClash,
  busyDay,
  PLAN_STYLE,
  planAssets,
  statusLine,
} from "../plan-editor.js";
import {
  type AppEnv,
  notVisible,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { viewAssets } from "../views.js";
import { clockLine, startTime, whenTime, type Zoned, zonesOf } from "../whose-clock.js";
import { appearanceSection, saveAppearance } from "./account.js";
import { keepCopy } from "./app-shell.js";
import {
  arrivalNote,
  EVENTS_PATH,
  mayLongHistory,
  verifiedField,
  verifyRefusal,
  visibleHistory,
} from "./events.js";
import {
  type AnswerView,
  type Asked,
  answerSwitch,
  applyAnswers,
  decidedLines,
  leadingOf,
  noteList,
  nothingOn,
  oneTime,
  optionsCalendar,
  optionsList,
  readAnswers,
  readAsked,
  readTook,
  sendResultMail,
  sendThreadReceipt,
  sendThreadRequestLink,
  sendVoteLink,
  sensitive,
  setAsked,
  threadVerifiedLine,
  timesOf,
  tookParam,
  undecided,
  type Views,
  voteUrl,
} from "./respond.js";
import { SHARE_PATH } from "./share.js";

// Plan pages (DESIGN §10 rc19, slices P2–P3): a thread, a plan, and your draft. Every read
// goes through findThreadForMember (no IDOR) and every write takes its access. Every
// action is a POST with a CSRF token; GET never mutates — the day panel, the editor, "See
// A" and the accept confirmation are all query parameters of a plain page, so everything
// works without JavaScript (rc15), and the week-row script (P4) only adds gestures.

export { PLANS_PATH };

export interface PlanRouteDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** Links in the paste-me message are built from this, never the Host header. */
  readonly publicBaseUrl: string;
  /** Vote links (rc26): sent only when the organizer asks. */
  readonly mail: MailPort;
  /** rc43: who may turn verifying on; absent, everyone may. */
  readonly capabilities?: CapabilityConfig;
  /** rc60: this instance sends no email (AuthDeps.noMail): vote links are copied, never mailed. */
  readonly noMail?: boolean;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
}

const threadPath = (t: string) => `${PLANS_PATH}/${t}`;
const planPath = (t: string, p: string) => `${PLANS_PATH}/${t}/p/${p}`;
const draftPath = (t: string) => `${PLANS_PATH}/${t}/draft`;

// --- loading --------------------------------------------------------------------------

interface View {
  readonly access: ThreadAccess;
  readonly plans: readonly Plan[];
  readonly agreed: readonly AgreedEvent[];
  readonly draft: Plan | null;
  readonly colours: ReadonlyMap<string, number>;
  readonly nameOf: (id: string) => string;
  readonly today: string;
  readonly csrf: string;
  /** Notes on days (rc28): public ones, and the viewer's own. */
  readonly notes: readonly PlanNote[];
  /** The organizer's: until when the shared link works, or null with none (rc25). */
  readonly shareUntil: string | null;
  /** A link made by this very request, shown once to copy; never stored (rc25). */
  readonly sharedUrl: string | null;
  /** rc42: receipts for votes that didn't go out, for the history. */
  readonly unsent: readonly UnsentThreadReceipt[];
  /** rc42: what everyone has been asked to agree to. */
  readonly requests: readonly ThreadRequest[];
  /** rc51: in a verified thread of two, mail that stopped and started again. */
  readonly trail: readonly MailTrailEntry[];
  /** rc51: the other of two stopped the viewer's email, and the thread's own plain link. */
  readonly stopped: { readonly who: StoppedInPair; readonly url: string } | null;
  /** rc43/rc60: why the viewer may not turn verifying on, or null if they may. */
  readonly verifyRefusal: string | null;
  /** rc82: what answering here shows of the viewer. */
  readonly shows: AnsweringShows;
  /** rc43: whether the viewer sees history older than 90 days, and the moment it's counted from. */
  readonly longHistory: boolean;
  readonly now: string;
  /** rc46: what the viewer pressed here that is waiting its minute, or ran in the last day. */
  readonly held: readonly HeldAction[];
  /** rc60: this instance sends no email, so vote links are only copied. */
  readonly noMail: boolean;
  /** rc62: vote links this very request made, shown once in their rows. */
  readonly copied: CopiedLinks;
  /** rc73: who here was given a vote link, and when; with any, the question went out. */
  readonly linked: ReadonlyMap<string, VoteLinkTimes>;
  /** rc73: this page answers a POST, so it doesn't show itself anew. */
  readonly posted: boolean;
  /** rc73: once nothing is on the table, the decided events as the viewer may see them. */
  readonly decided: readonly FeedEntry[];
  /** rc73: the page's times are in several zones, an agreed one having moved: each says its own. */
  readonly several: boolean;
}

async function load(deps: PlanRouteDeps, access: ThreadAccess, me: SignedIn): Promise<View> {
  const plans = await listPlans(deps.storage, access);
  const stopped = await stoppedInPair(
    deps.storage,
    { kind: "thread", id: access.thread.id },
    access.personId,
  );
  const agreed = await agreedEvents(deps.storage, access);
  const names = new Map(access.members.map((m) => [m.personId, memberName(m)]));
  const decided =
    questionStep(plans, false) === "in_calendars"
      ? await decidedEntries(deps.storage, {
          threadId: access.thread.id,
          personId: access.personId,
        })
      : [];
  return {
    access,
    plans,
    agreed,
    draft: plans.find((p) => p.status === "draft") ?? null,
    colours: colourMap([...agreed, ...plans.flatMap((p) => p.events)]),
    nameOf: (id) => names.get(id) ?? "someone",
    today: Temporal.Instant.from(deps.now())
      .toZonedDateTimeISO(access.thread.tzid)
      .toPlainDate()
      .toString(),
    csrf: me.csrfToken,
    notes: await listNotes(deps.storage, access),
    unsent: await listUnsentThreadReceipts(deps.storage, access),
    requests: await listThreadRequests(deps.storage, access, deps.now()),
    trail: await mailTrailOf(deps.storage, { kind: "thread", id: access.thread.id }),
    stopped:
      stopped === null
        ? null
        : {
            who: stopped,
            url: new URL(threadPath(access.thread.id), deps.publicBaseUrl).toString(),
          },
    verifyRefusal: await verifyRefusal(deps, access.personId),
    shows: await answeringThreadShows(deps.storage, access),
    noMail: deps.noMail === true,
    longHistory: await mayLongHistory(deps, access.personId),
    now: deps.now(),
    held: await heldOn(deps.storage, {
      actorId: access.personId,
      threadId: access.thread.id,
      now: deps.now(),
    }),
    shareUntil:
      access.thread.organizerId === access.personId
        ? await shareLinkExpiry(deps.storage, access, deps.now())
        : null,
    sharedUrl: null,
    copied: NO_COPIES,
    // Only the organizer's page asks: it says whether there is still something to send.
    linked:
      access.thread.organizerId === access.personId
        ? await voteLinkTimes(deps.storage, access)
        : new Map(),
    posted: false,
    decided,
    several: false,
  };
}

async function gate(
  c: Context<AppEnv>,
  deps: PlanRouteDeps,
  me: SignedIn,
): Promise<ThreadAccess | Response> {
  const threadId = c.req.param("thread") ?? "";
  const access = await findThreadForMember(deps.storage, threadId, me.personId);
  if (access !== null) return access;
  return notVisible(
    c,
    async (personId) => (await findThreadForMember(deps.storage, threadId, personId)) !== null,
  );
}

function str(form: Record<string, unknown>, key: string): string {
  const v = form[key];
  return typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "";
}

function strs(form: Record<string, unknown>, key: string): string[] {
  const v = form[key];
  if (typeof v === "string") return [v];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** A person-facing message for what a form got wrong, or null for a real failure. */
function problem(err: unknown): string | null {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Check the form.";
  if (err instanceof PlanInputError || err instanceof ThreadInputError) return err.message;
  if (err instanceof UnreachableAddressError || err instanceof LimitReachedError)
    return err.message;
  return null;
}

// --- small pieces ---------------------------------------------------------------------

const STATUS_WORD: Record<Plan["status"], string> = {
  draft: "not sent",
  on_table: "asking",
  accepted: "chosen",
  replaced: "replaced",
  withdrawn: "withdrawn",
};

const chip = (p: Plan) => html`<span class="letter">${p.letter ?? "·"}</span>`;
const statusBadge = (p: Plan) =>
  html`<span class="status ${p.status}">${STATUS_WORD[p.status]}</span>`;
/**
 * Whose colour a ribbon takes (rc64 L6): on the Ask page an option's (rc46, its hue is the
 * option); everywhere else the person's, or the title's, from the calendar colours --f1…--f6,
 * never an option's.
 */
export type Hue = "option" | "person";
export const tone = (hue: Hue, n: number): string =>
  hue === "option" ? `var(--o${n})` : `var(--f${(n % 6) + 1})`;
const colour = (v: View, e: { title: string; who: readonly string[] }) =>
  tone("person", v.colours.get(colourKey(e)) ?? 0);
const parts = (ps: readonly Part[]) =>
  ps.map((p) => (p.strong ? html`<strong>${p.text}</strong>` : p.text));

function instant(v: View, at: string | null): string {
  if (at === null) return "";
  const z = Temporal.Instant.from(at).toZonedDateTimeISO(v.access.thread.tzid);
  const k = z.toPlainDate().toString();
  return `${dayLabel(k)} ${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
}

/** An event of an option, or an agreed one, with the zone it is in. */
const zoned = (v: View, e: PlanEventLike): Zoned => ({
  ...e,
  tzid: e.tzid ?? v.access.thread.tzid,
});

/** rc73: when something is, for the reader's clock too (whose-clock.ts). */
const when = (v: View, e: PlanEventLike) => whenTime(zoned(v, e), v.several);

/** The view as a page showing these times draws it. */
const showing = (v: View, times: readonly Zoned[]): View => ({
  ...v,
  several: zonesOf(times).length > 1,
});

/** A ribbon has room for its start alone; a tap on its day has the rest. */
const ribbonTime = (v: View, model: Model) => (r: Ribbon) => {
  const on = onRibbon(v, model, r);
  return on === null ? (r.time ?? "") : startTime(on);
};

function onRibbon(v: View, model: Model, r: Ribbon): Zoned | null {
  const on = model.items.find((it) => it.kind === r.kind && it.e.sid === r.sid);
  return on === undefined ? null : zoned(v, on.e);
}

/** The events the week rows draw: a page of them says the zone of these, and of no others. */
function drawn(v: View, model: Model, blocks: readonly Block[]): Zoned[] {
  return blocks
    .flatMap((b) => (b.kind === "week" ? [b.row] : b.rows))
    .flatMap((row) => row.ribbons.map((r) => onRibbon(v, model, r)))
    .filter((e): e is Zoned => e !== null);
}

const ANSWER_WORD: Record<Answer, string> = { yes: "yes", ifneedbe: "if need be", no: "no" };

function tally(v: View, p: Plan): string {
  const n = (a: Answer) => p.votes.filter((x) => x.answer === a).length;
  const missing = v.access.members.length - p.votes.length;
  return `${n("yes")} yes, ${n("ifneedbe")} if need be, ${n("no")} no${missing > 0 ? `, ${missing} not answered` : ""}`;
}

function votesLine(v: View, p: Plan): Html {
  const names = new Map(v.access.members.map((m) => [m.personId, memberName(m)]));
  return html`<div class="votes">${v.access.members.map((m) => {
    const vote = p.votes.find((x) => x.personId === m.personId);
    return html`<span class="vote ${vote?.answer ?? "none"}">${memberName(m)} ${vote === undefined ? "·" : ANSWER_WORD[vote.answer]}${vote === undefined ? "" : arrivalNote(vote.arrival, m.personId, v.access.personId, names)}</span>`;
  })}</div>`;
}

function decideHint(v: View): string {
  if (decidesByConsensus(v.access)) return "Decided when both say yes";
  return v.access.thread.organizerId === v.access.personId
    ? "You decide, once the answers are in"
    : `${v.nameOf(v.access.thread.organizerId)} decides`;
}

export function lineList(lines: readonly Line[]): Html {
  return html`<ul class="wl">${lines.map((l) => html`<li class="${l.kind}">${parts(l.parts)}</li>`)}</ul>`;
}

// --- week rows ------------------------------------------------------------------------

export interface Links {
  readonly day: (key: string) => string;
  readonly ribbon: (r: Ribbon) => string;
  /**
   * (rc49) The Ask page's: a ribbon that is a button of its form, sending this action, so
   * choosing it saves what was typed first; null keeps it a link.
   */
  readonly act?: (r: Ribbon) => string | null;
  /** (rc73) A ribbon's time with its instant, on the pages that say whose clock it is. */
  readonly time?: (r: Ribbon) => Html | string;
}

function weekHtml(
  row: Extract<Block, { kind: "week" }>["row"],
  links: Links,
  compareLetter: string | null,
  selColour: string | null,
  hue: Hue,
): Html {
  const warn = row.lines.filter((l) => l.kind === "warn");
  const changes = row.lines.filter((l) => l.kind !== "warn");
  return html`<section class="week" id="w-${row.start}">
<div class="wh"><span><strong>Week ${row.number}</strong> · ${row.range}</span>${
    row.samePlan && compareLetter !== null
      ? html`<span class="st">same as ${compareLetter}</span>`
      : ""
  }</div>
<div class="wg" data-w="${row.start}">${row.days.map(
    (d, i) =>
      html`<a class="dh${d.today ? " today" : ""}${d.weekend ? " we" : ""}${d.selEnd ? " sel-end" : ""}${d.selMid ? " sel-mid" : ""}${d.picked ? " picked" : ""}" style="grid-column:${i + 1}${selColour === null ? "" : `;--ev:${selColour}`}" href="${links.day(d.key)}" data-k="${d.key}" aria-label="${dayLabel(d.key)}"><span>${d.dow}</span><b>${d.date}</b></a>`,
  )}${row.ribbons.map((r) => {
    const g = r.grips;
    const cls = `rib ${r.kind}${r.one ? ` one${r.right ? " right" : ""}` : ""}${r.selected ? ` sel${g?.start ? " gs" : ""}${g?.end ? " ge" : ""}` : ""}`;
    const style = `grid-column:${r.colStart} / ${r.colEnd};grid-row:${r.row};--x:${tone(hue, r.colour)}${g === null ? "" : `;--n:${g.n};--a:${g.a};--b:${g.b}`}`;
    const inner = html`${
      g?.start ? html`<span class="grip s" data-grip="start" aria-hidden="true"></span>` : ""
    }${g?.end ? html`<span class="grip e" data-grip="end" aria-hidden="true"></span>` : ""}<span class="t">${r.head ? "" : "‹ "}${
      r.time === null ? "" : html`<small>${links.time?.(r) ?? r.time}</small> `
    }${r.title}${r.who === null ? "" : html` <small class="who">${r.who}</small>`}${r.tail ? "" : " ›"}${
      r.badge === null ? "" : html`<span class="badge">${r.badge}</span>`
    }${r.kind === "agreed" ? html`<span class="lock" aria-hidden="true">✓</span>` : ""}</span>`;
    const act = links.act?.(r) ?? null;
    return act === null
      ? html`<a class="${cls}" style="${style}" href="${links.ribbon(r)}" data-sid="${r.sid}" data-kind="${r.kind}" data-k="${r.day}" aria-label="${r.aria}">${inner}</a>`
      : html`<button type="submit" name="act" value="${act}" class="${cls}" style="${style}" data-sid="${r.sid}" data-kind="${r.kind}" data-k="${r.day}" aria-label="${r.aria}">${inner}</button>`;
  })}</div>
${warn.length > 0 ? lineList(warn) : ""}
${
  changes.length > 0
    ? html`<details class="wch"><summary>${changes.length} change${changes.length > 1 ? "s" : ""}</summary>${lineList(changes)}</details>`
    : ""
}
</section>`;
}

export function weeksHtml(
  blocks: readonly Block[],
  links: Links,
  opts: {
    compareLetter: string | null;
    selColour: string | null;
    editing: boolean;
    /** Whose colour a ribbon is: the option's on the Ask page, the person's elsewhere. */
    hue: Hue;
  },
): Html {
  return html`<div class="weeks${opts.editing ? " editing" : ""}">${blocks.map((b) =>
    b.kind === "week"
      ? weekHtml(b.row, links, opts.compareLetter, opts.selColour, opts.hue)
      : html`<details class="fold"><summary><span><strong>${b.label}</strong></span><span class="muted">${b.summary} ▸</span></summary>${
          b.rows.length === 0
            ? html`<p class="hint">Too many weeks to show here.</p>`
            : b.rows.map((r) => weekHtml(r, links, opts.compareLetter, opts.selColour, opts.hue))
        }</details>`,
  )}</div>`;
}

/** What is on a day, row by row: what is agreed, and what the drawn plan does there. */
function dayRows(
  v: View,
  model: Model,
  day: string,
  letters: { here: string; base: string | null },
): Html {
  const items = model.items.filter((it) => dayKeys(it.e).includes(day));
  if (items.length === 0) return html`<p class="muted small">Nothing on this day.</p>`;
  return html`<ul class="rows">${items.map((it) => {
    const label =
      it.kind === "agreed"
        ? "agreed"
        : it.kind === "ghost"
          ? `only ${letters.base ?? "before"}`
          : (it.badge ?? (model.compared ? "in both" : letters.here));
    return html`<li class="${it.kind === "ghost" ? "gone" : ""}"><span class="sw${it.kind === "ghost" ? " stripe" : it.kind === "agreed" ? " muted" : ""}" style="--x:${colour(v, it.e)}"></span><span><strong>${it.e.title}</strong> <span class="w">${when(v, it.e)} · for ${whoText(it.e.who, v.nameOf)}</span></span><span class="w">${label}</span></li>`;
  })}</ul>`;
}

/** The plan this one is compared with: what it answers. */
function baseOf(v: View, p: Plan): Plan | null {
  return v.plans.find((x) => x.id === p.answersId && x.status !== "draft") ?? null;
}

/**
 * rc49: an option asked like A — sent with A in the same question, at the same moment, by the
 * same person — is "like A"; any later plan compared with A answers it.
 */
function likeBase(p: Plan, base: Plan): boolean {
  return (
    p.questionId === base.questionId &&
    p.authorId === base.authorId &&
    p.sentAt !== null &&
    p.sentAt === base.sentAt
  );
}

/** busyTz: the thread's zone, on the pages where you choose (rc41); null where you don't. */
function shell(body: Html, editor = false, busyTz: string | null = null): Html {
  return html`${editor ? "" : PLAN_STYLE}<div class="pl"${busyAttrs(busyTz)}>${body}</div>${editor ? planAssets() : ""}${busyTz === null ? "" : busyAssets()}`;
}

// --- the thread -----------------------------------------------------------------------

/** With more people than this, the grid folds to one bar per option (rc46). */
export const GRID_MAX_PEOPLE = 15;

/** How many can come to an option: a yes or an if need be (rc46). */
function canCome(p: Plan): number {
  return p.votes.filter((x) => x.answer !== "no").length;
}

/** The option that leads, or null (rc46): most who can come, then most yeses; a tie, none. */
function leading(options: readonly Plan[]): string | null {
  return (
    leadingOf(options, (p) => [canCome(p), p.votes.filter((x) => x.answer === "yes").length])?.id ??
    null
  );
}

/** An option's column head: its time for one event, else its name and how many events. */
function optionLabel(v: View, p: Plan): string {
  const [e, ...more] = p.events;
  return e !== undefined && more.length === 0
    ? whenText(e, v.today)
    : `${p.name} · ${p.events.length} events`;
}

const CELL: Readonly<Record<Answer, string>> = { yes: "Yes", ifneedbe: "If need be", no: "No" };

/**
 * Where it stands (rc46): people down, the options on the table across, each cell filled by
 * the answer — solid yes, grey if need be, empty no, dashed nothing yet — with how many can
 * come under each and the leading option outlined. Everyone in the thread already sees every
 * vote by name (the plan pages), so this shows nothing new, only all of it at once. With more
 * than GRID_MAX_PEOPLE it folds to a bar per option; the names are on each option's page.
 * rc73: above it, the options to answer (answersPart).
 */
function answersGrid(v: View, shows: Stands): Html | "" {
  const options = v.plans.filter((p) => p.status === "on_table");
  if (options.length === 0) return "";
  const lead = leading(options);
  const people = [
    ...v.access.members.filter((m) => m.personId === v.access.personId),
    ...v.access.members.filter((m) => m.personId !== v.access.personId),
  ];
  // rc50: an option you haven't answered carries the attention mark on its card.
  const label = (p: Plan) => {
    const [e, ...more] = p.events;
    return e !== undefined && more.length === 0
      ? whenTime(zoned(v, e), v.several, v.today)
      : optionLabel(v, p);
  };
  const head = (p: Plan) =>
    html`<a href="${planPath(v.access.thread.id, p.id)}">${chip(p)} <span${
      p.votes.some((x) => x.personId === v.access.personId) ? "" : html` class="attn"`
    }>${label(p)}</span></a>`;
  const waiting = people.filter(
    (m) => !options.some((p) => p.votes.some((x) => x.personId === m.personId)),
  );
  const answered = people.length - waiting.length;
  const waitingLine = html`${
    // rc73: with a shared link, only who has answered is known, never that everyone has.
    v.access.thread.sharedAt === null || answered === 0
      ? ""
      : html`<p class="small muted">${answered} answered so far</p>`
  }${
    waiting.length === 0
      ? ""
      : html`<p class="small muted">Not answered yet: ${waiting.map(memberName).join(", ")}</p>`
  }`;
  const section = (grid: Html) =>
    html`<section class="stands">${answersPart(v, options, shows, grid)}${waitingLine}${nudgeSection(v)}${chooseButton(v, options, lead)}</section>`;
  if (people.length > GRID_MAX_PEOPLE) {
    const n = people.length;
    const pct = (k: number) => `${Math.round((k / n) * 100)}%`;
    return section(
      html`<ul class="bars">${options.map((p) => {
        const yes = p.votes.filter((x) => x.answer === "yes").length;
        const maybe = p.votes.filter((x) => x.answer === "ifneedbe").length;
        return html`<li${p.id === lead ? html` class="lead"` : ""}>${head(p)}<span class="bar" role="img" aria-label="${yes} yes, ${maybe} if need be, of ${n}"><span class="y" style="width:${pct(yes)}"></span><span class="m" style="width:${pct(maybe)}"></span></span><span class="n">${canCome(p)}</span></li>`;
      })}</ul><p class="small muted">${n} people. Each ${timesWord(options.map((p) => p.events)) === "times" ? "time" : "option"}'s page has the names.</p>`,
    );
  }
  return section(
    html`<div class="scroll"><table class="answers"><thead><tr><th scope="col"><span class="vh">Who</span></th>${options.map(
      (p) => html`<th scope="col"${p.id === lead ? html` class="lead"` : ""}>${head(p)}</th>`,
    )}</tr></thead><tbody>${people.map((m) => {
      const me = m.personId === v.access.personId;
      return html`<tr><th scope="row">${memberName(m)}${me ? html` <span class="muted">you</span>` : ""}</th>${options.map(
        (p) => {
          const a = p.votes.find((x) => x.personId === m.personId)?.answer;
          return a === undefined
            ? html`<td class="a-none"><span aria-hidden="true">–</span><span class="vh">no answer yet</span></td>`
            : html`<td class="a-${a}">${CELL[a]}</td>`;
        },
      )}</tr>`;
    })}</tbody><tfoot><tr><th scope="row">Can come</th>${options.map(
      (p) => html`<td${p.id === lead ? html` class="lead"` : ""}>${canCome(p)}</td>`,
    )}</tr></tfoot></table></div>`,
  );
}

/** What the thread page was asked to show of its options (rc72), and an answer just taken back. */
interface Stands {
  readonly asked: Asked;
  readonly took: ReadonlyMap<string, Answer>;
}

/** This page showing its options one way (rc72). */
function standsHref(threadId: string, asked: Asked, took: string | null = null): string {
  const query = new URLSearchParams();
  if (took !== null) query.set("took", took);
  setAsked(query, asked);
  return `${threadPath(threadId)}?${query.toString()}`;
}

/**
 * rc73: a member answers here as a guest does on their link — the answer pages' list (rc46,
 * rc65), each tap saved, above where it stands. With several options, icons beside the heading
 * show the list with the grid under it, the grid alone, or the options' calendar (rc72): one of
 * each. Every answer is a submit button of its own form, so a tap sends itself and nothing else.
 */
function answersPart(v: View, options: readonly Plan[], shows: Stands, grid: Html): Html {
  const t = v.access.thread;
  const several = options.length > 1;
  const { asked } = shows;
  const view = several ? (asked.view ?? "list") : "list";
  const views: Views = { asked, today: v.today, href: (to) => standsHref(t.id, to), roomy: true };
  const voter = {
    ...v.access,
    tzid: t.tzid,
    consensus: decidesByConsensus(v.access),
    noMail: v.noMail,
    today: v.today,
  };
  const out = (...on: AnswerView[]) => (on.includes(view) ? "" : html` hidden`);
  const form = (back: AnswerView, body: Html) =>
    html`<form method="post" action="${threadPath(t.id)}/answers" data-view="${back}"${out(back)}><input type="hidden" name="csrf" value="${v.csrf}" /><input type="hidden" name="view" value="${back}" />${body}</form>`;
  const list = form("list", optionsList(voter, options, new Map(), shows.took));
  const stands = html`<h3>Where it stands</h3>${grid}`;
  if (!several)
    return html`<div${busyAttrs(t.tzid)}><h3>Does this work for you?</h3>${list}${stands}</div>${busyAssets()}`;
  const calendar = form("calendar", optionsCalendar(voter, options, new Map(), shows.took, views));
  return html`<div data-views="threadView"${asked.view === null ? "" : html` data-chosen`}${busyAttrs(t.tzid)}><div class="said-head"><h3>Which of these work for you?</h3>${answerSwitch(views, view, several)}</div>
${list}
<div data-view="list table"${out("list", "table")}>${stands}</div>
${calendar}</div>${viewAssets()}${busyAssets()}`;
}

/** What the page's one main button is (rc73), or null when nothing here waits for a press. */
type Main = "propose" | "share" | "send" | "choose";

/**
 * One main button at a time (rc73): to propose something while there is nothing to answer; then
 * to get the question out — Share a link while nobody but the organizer is in it, or, to people
 * named, their vote links while none has gone out; and once someone else's answer is in, Choose.
 * In between there is nothing to press, and a member who isn't the organizer has only answers.
 */
function mainOf(v: View): Main | null {
  const { thread: t, members, personId: me } = v.access;
  const options = v.plans.filter((p) => p.status === "on_table");
  if (options.length === 0) return v.agreed.length === 0 ? "propose" : null;
  if (t.organizerId !== me) return null;
  if (members.every((m) => m.personId === me))
    return t.verifiedAt === null && v.shareUntil === null ? "share" : null;
  if (options.some((p) => p.votes.some((x) => x.personId !== me))) return "choose";
  return v.linked.size > 0 || t.sharedAt !== null || v.stopped !== null ? null : "send";
}

/** `class="primary"` on the main button, for a button's tag; nothing on any other. */
const primary = (v: View, what: Main) => (mainOf(v) === what ? html` class="primary"` : "");

/**
 * rc46: the one main button under where it stands — the organizer chooses the leading option.
 * It says it emails everyone; it is held a minute with Undo. None on a tie, and none while
 * a choice is already waiting its minute.
 */
function chooseButton(v: View, options: readonly Plan[], lead: string | null): Html | "" {
  const t = v.access.thread;
  const p = options.find((x) => x.id === lead);
  if (p === undefined || decidesByConsensus(v.access) || t.organizerId !== v.access.personId)
    return "";
  if (v.held.some((h) => h.kind === "choose" && h.takenAt === null)) return "";
  return html`<form method="post" action="${planPath(t.id, p.id)}/accept"><input type="hidden" name="csrf" value="${v.csrf}" /><button${primary(v, "choose")} type="submit">Choose ${p.letter ?? ""} · ${optionLabel(v, p)}</button></form>
<p class="small muted">${v.noMail ? "Everyone asked sees the result here." : "Choosing emails everyone asked the result."} You'll have a minute to undo it.</p>`;
}

/**
 * rc73: what the organizer can do about who hasn't answered every option on the table. By
 * email, a reminder to those of them whose last link is over an hour old, at most once a day;
 * or from when, and why not now. With no email, a line to paste. Null when there is nobody to
 * remind, or before the question went out (Email answer links, or their own links, do that).
 */
type Nudge =
  | { readonly kind: "email"; readonly people: readonly ThreadMember[] }
  | { readonly kind: "later"; readonly why: "reminded" | "linked"; readonly from: string }
  | { readonly kind: "copy"; readonly text: string };

function nudgeOf(v: View): Nudge | null {
  const { thread: t, members, personId: me } = v.access;
  const options = v.plans.filter((p) => p.status === "on_table");
  if (t.organizerId !== me || options.length === 0 || v.stopped !== null) return null;
  const waiting = members.filter(
    (m) =>
      m.personId !== me &&
      !m.guest &&
      options.some((p) => !p.votes.some((x) => x.personId === m.personId)),
  );
  if (v.noMail) {
    // The line says there is a link further up, so only while there is one that works.
    const works = [...v.linked.values()].some((l) => l.until > v.now);
    if (v.shareUntil === null && (waiting.length === 0 || !works)) return null;
    const whom = waiting.length === 0 ? "" : ` for ${together(waiting.map(memberName))}`;
    return {
      kind: "copy",
      text: `“${t.name}”: still waiting${whom === "" ? " for some answers" : whom}. The link is further up.`,
    };
  }
  if (v.linked.size === 0 || waiting.length === 0) return null;
  const ran = v.held.find((h) => h.kind === "remind" && h.takenAt !== null)?.takenAt ?? null;
  if (ran !== null) return { kind: "later", why: "reminded", from: dailyAgain(ran) };
  // When their link is an hour old: before that no other goes out (issueVoteLinks).
  const from = (m: ThreadMember) => {
    const made = v.linked.get(m.personId)?.madeAt;
    return made === undefined
      ? v.now
      : new Date(Date.parse(made) + RESPONSE_RESEND_INTERVAL_MS).toISOString();
  };
  const people = waiting.filter((m) => from(m) <= v.now);
  return people.length > 0
    ? { kind: "email", people }
    : { kind: "later", why: "linked", from: waiting.map(from).sort()[0] ?? v.now };
}

/** A moment as the page writes it, never a minute too early. */
const fromMinute = (v: View, at: string) =>
  instant(v, new Date(Math.ceil(Date.parse(at) / 60_000) * 60_000).toISOString());

/** Why a reminder can't go out now, and from when it can. */
const notYet = (v: View, n: Extract<Nudge, { kind: "later" }>) =>
  n.why === "reminded"
    ? `A reminder goes out at most once a day: the next can from ${fromMinute(v, n.from)}.`
    : `They got a link less than an hour ago. You can remind them from ${fromMinute(v, n.from)}.`;

/** rc73: under who hasn't answered, the reminder, never the page's main button. */
function nudgeSection(v: View): Html | "" {
  const n = nudgeOf(v);
  if (n === null) return "";
  if (n.kind === "copy")
    return html`<details class="nudge"><summary>Copy a reminder</summary>${shareBox("Reminder to paste", n.text)}</details>${
      // Whatever shows a link below brings the same script, which wires this box too.
      v.sharedUrl === null && v.copied.urls.size === 0 ? SHARE_BUTTONS : ""
    }`;
  if (v.held.some((h) => MAILS_LINKS.has(h.kind) && h.takenAt === null)) return "";
  if (n.kind === "later") return html`<p class="small muted">${notYet(v, n)}</p>`;
  const count = n.people.length;
  return html`<form method="post" action="${threadPath(v.access.thread.id)}/remind"><input type="hidden" name="csrf" value="${v.csrf}" /><button type="submit">Remind ${count} ${count === 1 ? "person" : "people"} by email</button></form>
<p class="small muted">${together(n.people.map(memberName))} ${count === 1 ? "hasn't" : "haven't"} answered everything. You'll have a minute to undo it, and can do it once a day.</p>`;
}

/** What is held that emails people here their vote links. */
const MAILS_LINKS: ReadonlySet<HeldAction["kind"]> = new Set(["vote_links", "remind"]);

function planRow(v: View, p: Plan): Html {
  const ans = baseOf(v, p);
  return html`<div class="msg ${p.status}${p.authorId === v.access.personId ? " mine" : ""}"><a href="${planPath(v.access.thread.id, p.id)}"><span class="t1">${chip(p)}<span>${p.name}</span></span>
<span class="t2">${v.nameOf(p.authorId)} · ${instant(v, p.sentAt)}${ans === null ? "" : ` · ${likeBase(p, ans) ? "like" : "answers"} ${ans.letter}`} · ${spanText(p.events, v.today)}</span>${
    p.status === "on_table" ? html`<span class="t2">${tally(v, p)}</span>` : ""
  }</a><span></span></div>`;
}

const UNSENT_REASON: Record<UnsentThreadReceipt["reason"], string> = {
  suppressed: "their address takes no mail from here",
  capped: "the email limit was reached",
  failed: "the email could not be sent",
};

function history(v: View): Html {
  const entries: { at: string; text: string }[] = [];
  for (const p of v.plans) {
    if (p.status === "draft" || p.sentAt === null) continue;
    const ans = baseOf(v, p);
    entries.push({
      at: p.sentAt,
      text: `${v.nameOf(p.authorId)} ${ans === null ? `asked about “${p.name}”` : `suggested “${p.name}”, answering “${ans.name}”`}.`,
    });
    if (p.decidedAt === null) continue;
    if (p.status === "accepted")
      entries.push({
        at: p.decidedAt,
        text:
          p.decidedBy === null
            ? `Both said yes to “${p.name}”: ${p.events.length} event${p.events.length > 1 ? "s" : ""} now agreed.`
            : `${v.nameOf(p.decidedBy)} chose “${p.name}”: ${p.events.length} event${p.events.length > 1 ? "s" : ""} now agreed.`,
      });
    if (p.status === "replaced") {
      const by = v.plans.find((x) => x.id === p.replacedBy);
      entries.push({
        at: p.decidedAt,
        text: `“${p.name}” was replaced: “${by?.name ?? "another one"}” settled the same time.`,
      });
    }
    if (p.status === "withdrawn")
      entries.push({ at: p.decidedAt, text: `${v.nameOf(p.authorId)} withdrew “${p.name}”.` });
  }
  // rc42: a receipt that didn't go out, to whom and why.
  for (const u of v.unsent)
    entries.push({
      at: u.at,
      text: `No receipt went to ${v.nameOf(u.personId)} for their answer: ${UNSENT_REASON[u.reason]}.`,
    });
  // rc51: mail that stopped and started again, and what then didn't go out.
  for (const t of v.trail) entries.push({ at: t.at, text: mailTrailText(t, v.nameOf(t.personId)) });
  // rc42: each step of asking everyone to agree.
  for (const r of v.requests) {
    entries.push({
      at: r.askedAt,
      text: `${v.nameOf(r.askedById ?? "")} asked everyone to agree to stop verifying answers here.`,
    });
    for (const a of r.answers)
      if (a.personId !== r.askedById)
        entries.push({
          at: a.at,
          text: `${v.nameOf(a.personId)} said ${a.answer} to stop verifying answers here (${a.via === "session" ? "signed in" : "by their emailed link"}).`,
        });
    if (r.outcome !== null && r.closedAt !== null)
      entries.push({
        at: r.closedAt,
        text:
          r.outcome === "agreed"
            ? "Everyone agreed to stop verifying answers here."
            : r.outcome === "refused"
              ? "Not everyone agreed to stop verifying answers here, so it stays as it is."
              : "Not everyone answered in 14 days, so it stays as it is.",
      });
  }
  entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  if (entries.length === 0) return html``;
  const { shown, note } = visibleHistory(entries, v.now, v.longHistory);
  return html`<h3 class="group-h">History</h3><ul class="list">${shown.map(
    (e) => html`<li><span class="muted small">${instant(v, e.at)}</span> ${e.text}</li>`,
  )}</ul>${note}`;
}

function startForm(
  v: View,
  label: string,
  opts: { from?: string; rest?: boolean; primary?: boolean; quiet?: boolean },
): Html {
  return html`<form method="post" action="${threadPath(v.access.thread.id)}/drafts">
<input type="hidden" name="csrf" value="${v.csrf}" />
${opts.from === undefined ? "" : html`<input type="hidden" name="from" value="${opts.from}" />`}
${opts.rest ? html`<input type="hidden" name="rest" value="1" />` : ""}
<button type="submit"${opts.primary ? html` class="primary"` : opts.quiet ? html` class="link"` : ""}>${label}</button></form>`;
}

/**
 * The message to paste with a shared link. One time is asked as one question (rc33), with
 * the time in words: not every chat draws the link's card. The link stays last.
 */
function pasteMessage(v: View, url: string): Html {
  const one = oneTime(v.plans.filter((p) => p.status === "on_table"));
  return one === null
    ? html`${v.access.thread.name}: which of these work for you? ${url}`
    : html`${v.access.thread.name}, ${whenText(one, v.today)}: does this work for you? ${url}`;
}

/**
 * The organizer's shared link (rc25, rc29): make one, see until when it works, replace it
 * or turn it off. A new link is shown once, on the page that made it; only its hash is kept.
 */
function shareSection(v: View): Html {
  const here = `${threadPath(v.access.thread.id)}/share`;
  const csrf = html`<input type="hidden" name="csrf" value="${v.csrf}" />`;
  const fresh =
    v.sharedUrl === null
      ? ""
      : html`<p>Paste this into your group chat:</p>
${shareBox("Message to paste", pasteMessage(v, v.sharedUrl))}${SHARE_BUTTONS}
<p class="muted small">It's shown only now. Lost it? Make a new one — the old one then stops working.</p>`;
  const live =
    v.shareUntil === null
      ? html`<p class="muted small">One link for the whole chat: anyone with it can answer, signed in or not. Once you share it, you decide which time it is.</p>
<form method="post" action="${here}">${csrf}<button${primary(v, "share")} type="submit">Share a link</button></form>`
      : html`<p class="muted small">Anyone with the link can answer until ${dayLabel(v.shareUntil.slice(0, 10))}, or until you decide.</p>
<div class="row"><form method="post" action="${here}">${csrf}<button type="submit">New link</button></form><form method="post" action="${here}/off">${csrf}<button class="link" type="submit">Turn the link off</button></form></div>`;
  const alone =
    v.access.members.length === 1
      ? html`<p><strong>Nobody has been asked yet.</strong> Share a link in your group chat: whoever opens it can answer.</p>`
      : "";
  return html`<section class="share" id="share"><h3 class="group-h">Share in a group chat</h3>${alone}${fresh}${live}</section>`;
}

/**
 * Once nothing is left to answer, the shared link still shows what was decided, as it is now
 * (rc62), for as long as it works: so the organizer can still turn it off here.
 */
function sharedStill(v: View): Html | string {
  if (v.shareUntil === null) return "";
  return html`<section class="share" id="share"><h3 class="group-h">Shared in a group chat</h3>
<p class="muted small">Until ${dayLabel(v.shareUntil.slice(0, 10))}, anyone with the link sees what was decided here, with its time and place as they are now.</p>
<form method="post" action="${threadPath(v.access.thread.id)}/share/off"><input type="hidden" name="csrf" value="${v.csrf}" /><button class="link" type="submit">Turn the link off</button></form></section>`;
}

/**
 * Who answered from the shared link and hasn't confirmed (rc30), for the organizer: each
 * can be removed, and the name is then free again.
 */
/** rc42: making a thread verified, for whoever decides it. One way for now. */
function verifyThreadForm(v: View): Html {
  if (v.verifyRefusal !== null)
    return html`<p class="wd-verify"><button type="button" disabled>Verify answers here</button> <span class="muted">${v.verifyRefusal}</span></p>`;
  return html`<details class="wd-verify"><summary>Verify answers here</summary>
<form method="post" action="${threadPath(v.access.thread.id)}/verify">
  <input type="hidden" name="csrf" value="${v.csrf}" />
  <p>From then on an answer counts only from a link sent to that person's own address, or signed in. Nobody can copy an answer link, links already copied stop working, and the shared link is turned off: anyone who joined by it stays listed and can't answer any more.</p>
  <p>Everyone asked then sees your email address, and each other person's once they answer, not only their name. Nobody removes anyone else. What is decided here is verified too. Turning it off again will need everyone asked to agree.</p>
  <p><button type="submit">Verify answers here</button></p>
</form></details>`;
}

/** rc42: the open request and your answer, or the way to ask; for members, not guests. */
function threadRequestSection(v: View): Html | string {
  const t = v.access.thread;
  const me = v.access.members.find((m) => m.personId === v.access.personId);
  if (me === undefined || me.guest) return "";
  const open = v.requests.find((r) => r.outcome === null);
  if (open !== undefined) {
    const mine = open.answers.find((a) => a.personId === v.access.personId);
    return html`<section class="wd-agree"><h3 class="group-h">Everyone agrees?</h3>
<p><strong>${v.nameOf(open.askedById ?? "")}</strong> asks all of you to agree to <strong>stop verifying answers here</strong>. It happens only if everyone says yes; one "no", or not answering by ${instant(v, open.expiresAt)}, keeps it as it is.</p>
<p class="muted small">Yes so far: ${open.answers
      .filter((a) => a.answer === "yes")
      .map((a) => v.nameOf(a.personId))
      .join(", ")}. Waiting for: ${open.waitingFor.map(v.nameOf).join(", ")}.</p>
${
  mine === undefined || mine.answer === "yes"
    ? html`<form method="post" action="${threadPath(t.id)}/agree"><input type="hidden" name="csrf" value="${v.csrf}" /><input type="hidden" name="request" value="${open.id}" />
<p>${mine === undefined ? "" : html`<span class="muted">You said yes. </span>`}<button type="submit" name="answer" value="yes">Yes, I agree</button> <button type="submit" name="answer" value="no">No</button></p></form>`
    : ""
}</section>`;
  }
  if (t.verifiedAt === null) return "";
  return html`<details class="wd-agree"><summary>Ask everyone to agree</summary>
<p class="small">Answers here are verified, so turning that off needs everyone asked to say yes, by their own email or signed in. Each is asked by email and has 14 days.</p>
<form method="post" action="${threadPath(t.id)}/ask"><input type="hidden" name="csrf" value="${v.csrf}" /><button type="submit">Stop verifying answers</button></form>
</details>`;
}

function guestsSection(v: View): Html | string {
  const guests = v.access.members.filter((m) => m.guest);
  if (guests.length === 0 || v.access.thread.organizerId !== v.access.personId) return "";
  const here = `${threadPath(v.access.thread.id)}/guests/remove`;
  // rc42: in a verified thread a guest stays listed, can't answer, and isn't removed.
  if (v.access.thread.verifiedAt !== null)
    return html`<section class="guests" id="guests"><h3 class="group-h">Not confirmed</h3>
<p class="muted small">They answered from the shared link before answers here were verified, and can't answer any more: ${guests.map(memberName).join(", ")}.</p></section>`;
  return html`<section class="guests" id="guests"><h3 class="group-h">Not confirmed</h3>
<p class="muted small">They answered from the shared link without an account. Removing one takes their answers with them and frees the name.</p>
${guests.map(
  (m) =>
    html`<div class="row"><span><strong>${memberName(m)}</strong> · not confirmed</span><form method="post" action="${here}"><input type="hidden" name="csrf" value="${v.csrf}" /><input type="hidden" name="guest" value="${m.personId}" /><button class="link" type="submit">Remove ${memberName(m)}</button></form></div>`,
)}</section>`;
}

/**
 * Each member's own vote link, for the organizer to send in a chat instead of by email
 * (rc36). Members with an address only: a guest has the shared link and their claim link.
 */
function ownLinksSection(v: View): Html | string {
  const t = v.access.thread;
  const others = v.access.members.filter((m) => !m.guest && m.personId !== v.access.personId);
  const open = v.plans.some((p) => p.status === "on_table");
  if (!open || others.length === 0 || t.organizerId !== v.access.personId) return "";
  // rc73: with no email, copying is how the question gets out: one person's link, or everyone's.
  const copyable = others.filter((m) => !m.ownAnswersOnly);
  const out = v.noMail && mainOf(v) === "send" ? (copyable.length > 1 ? "copy-all" : "copy") : null;
  const copyForm = (path: string, person: string | null, label: Html | string) =>
    html`<form method="post" action="${threadPath(t.id)}/links/${path}#links"><input type="hidden" name="csrf" value="${v.csrf}" />${person === null ? "" : html`<input type="hidden" name="person" value="${person}" />`}<button class="${path === out ? "primary" : "link"}" type="submit">${label}</button></form>`;
  return html`<section class="links" id="links"><h3 class="group-h">Their own links</h3>
<p class="muted small">Each answers as that person. ${v.noMail ? "This instance doesn't send email: copy each one and send it to them." : "Copy one to send in a chat instead of by email."}</p>
${others.map((m) => {
  const name = memberName(m);
  if (m.ownAnswersOnly)
    return html`<div class="row"><span><strong>${name}</strong> <span class="muted">· ${v.noMail ? "answers only signed in" : "takes answers only from their own email"}</span></span></div>`;
  const url = v.copied.urls.get(m.personId);
  return html`<div class="row"><span><strong>${name}</strong></span>${copyForm("copy", m.personId, html`Copy ${name}'s link`)}</div>${
    url === undefined ? "" : copiedLink(name, url, VOTE_LINK_TTL_MS / (24 * 60 * 60 * 1000))
  }`;
})}${v.copied.note === null ? "" : html`<p class="notice">${v.copied.note}</p>`}${
  copyable.length > 1
    ? html`<p>${copyForm("copy-all", null, "Make links for everyone without one")} <span class="muted small">A link already made keeps working.</span></p>`
    : ""
}${v.copied.urls.size > 0 ? SHARE_BUTTONS : ""}</section>`;
}

const chooseArgs = z.object({ planId: z.string() });

/** The option a held choice is for, or null for anything else held. */
export function chosenPlan(h: HeldAction): string | null {
  return h.kind === "choose" ? (chooseArgs.safeParse(h.args).data?.planId ?? null) : null;
}

/**
 * Where the question stands for this viewer (rc50): Decided only for their own waiting choice.
 * The steps are the organizer's (rc73), and In calendars is said only while something decided
 * (`entries`, theirs) is on for them.
 */
function stepLine(
  v: View,
  entries: readonly FeedEntry[] = v.decided,
  gone: number = goneSince(v.plans, v.access.personId),
): Html {
  const organizes = v.access.thread.organizerId === v.access.personId;
  const step = questionStep(
    v.plans,
    v.held.some((h) => h.kind === "choose" && h.outcome === null),
  );
  if (step === "in_calendars" && nothingOn(entries, gone)) return askedLine("cancelled");
  const theirs = step !== "in_calendars" || entries.some((e) => e.status === "scheduled");
  return organizes && theirs ? statusLine(step) : askedLine(step);
}

/** What a held action is called on the page, as "<what> — in about a minute". */
function heldWhat(v: View, h: HeldAction): string {
  switch (h.kind) {
    case "vote_links":
      return "Emailing answer links";
    case "remind":
      return "Emailing a reminder";
    case "choose": {
      const id = chooseArgs.safeParse(h.args).data?.planId;
      const p = v.plans.find((x) => x.id === id);
      return p === undefined ? "Choosing" : `Choosing ${p.letter ?? ""} · ${optionLabel(v, p)}`;
    }
    case "google_notice": // rc54: never a thread's; named for completeness
      return "Emailing you about a change in Google";
  }
}

/**
 * rc46: the viewer's held actions here. Undo is offered exactly while undoing is possible:
 * once a pass has taken one it says "Sending…", then what happened, for a day.
 */
function heldSection(v: View): Html | "" {
  if (v.held.length === 0) return "";
  const t = v.access.thread;
  return html`<ul class="rows held">${v.held.map((h) =>
    h.takenAt === null
      ? html`<li><span><strong>${heldWhat(v, h)}</strong> — in about a minute</span><form method="post" action="${threadPath(t.id)}/held/${h.id}/undo"><input type="hidden" name="csrf" value="${v.csrf}" /><button type="submit">Undo</button></form></li>`
      : h.outcome === null
        ? html`<li><span><strong>${heldWhat(v, h)}</strong> — sending…</span></li>`
        : html`<li><span><strong>${heldWhat(v, h)}:</strong> ${h.outcome}</span></li>`,
  )}</ul>`;
}

/**
 * rc73: once nothing is on the table, the question's page leads with what the last choice
 * decided, each event a link, or that it was cancelled. Earlier ones are under What is agreed.
 */
function decidedLead(v: View): Html | null {
  if (questionStep(v.plans, false) !== "in_calendars") return null;
  const last = v.plans
    .filter((p) => p.status === "accepted")
    .reduce((a, b) => ((b.decidedAt ?? "") >= (a.decidedAt ?? "") ? b : a));
  const ids = new Set(last.events.map((e) => e.canonicalEventId));
  const entries = v.decided.filter((e) => ids.has(e.id));
  const gone = goneSince([last], v.access.personId);
  const lines = decidedLines(entries, gone, (id) => `${EVENTS_PATH}/${id}`, v.several);
  // The lead says Decided, or Cancelled, itself: only the organizer's step is said beside it.
  const said =
    lines !== null &&
    (nothingOn(entries, gone) || v.access.thread.organizerId !== v.access.personId);
  return html`${said ? "" : stepLine(v, entries, gone)}${lines ?? ""}`;
}

function threadPage(
  v: View,
  day: string | null,
  shows: Stands,
  notice: string | null = null,
): Html {
  const t = v.access.thread;
  const main = mainOf(v);
  const mineReplaced = v.plans.filter(
    (p) =>
      p.status === "replaced" &&
      p.authorId === v.access.personId &&
      p.events.some((e) => !v.agreed.some((a) => overlaps(a, e))),
  );
  const model = compareModel({ agreed: v.agreed, events: [], base: null, nameOf: v.nameOf });
  const blocks = weekBlocks(model, {
    today: v.today,
    colours: v.colours,
    nameOf: v.nameOf,
    selected: null,
    picked: day,
    agreedOnly: true,
    more: 0,
  });
  const eventOf = (sid: string) => v.agreed.find((a) => a.sid === sid)?.eventId ?? "";
  const onDay = day === null ? [] : v.agreed.filter((a) => dayKeys(a).includes(day));
  const onTable = v.plans.filter((p) => p.status === "on_table");
  // Nothing left for the organizer to decide, so not that they do once the answers are in.
  const over =
    onTable.length === 0 &&
    v.plans.some((p) => p.status !== "draft") &&
    !decidesByConsensus(v.access);
  const times = [...v.decided, ...timesOf(onTable, t.tzid), ...drawn(v, model, blocks)];
  const shown = showing(v, times);
  const groups: [string, Plan[]][] = [
    [
      timesWord(onTable.map((p) => p.events)) === "times" ? "Times" : "Options",
      onTable.slice().reverse(),
    ],
    ["Chosen", v.plans.filter((p) => p.status === "accepted").reverse()],
    [
      "Replaced or withdrawn",
      v.plans.filter((p) => p.status === "replaced" || p.status === "withdrawn").reverse(),
    ],
  ];
  return shell(
    html`<div class="head"><div><div class="l1">${emojiBefore(t.emoji, t.name)}${t.name}</div><div class="l2">${v.access.members
      // An address only where shown: its owner chose to (rc21), or the thread is verified (rc42).
      .map((m) => (m.shown.email === null ? memberName(m) : `${memberName(m)} (${m.shown.email})`))
      .join(", ")}${over ? "" : ` · ${decideHint(v)}`}</div></div><span></span></div>
${decidedLead(shown) ?? stepLine(v)}
${clockLine(times)}
${
  v.stopped === null
    ? ""
    : html`<p class="attn">${stoppedLine(v.nameOf(v.stopped.who.personId), v.stopped.who)}</p>
${plainLinkBox(v.nameOf(v.stopped.who.personId), v.stopped.url)}${SHARE_BUTTONS}`
}
${answersGrid(shown, shows)}
${
  mineReplaced.length > 0
    ? html`<h3>Yours, replaced</h3><div class="choose">${mineReplaced.map((p) =>
        startForm(v, `Plan the rest of “${p.name}”`, { from: p.id, rest: true }),
      )}</div>`
    : ""
}
<div class="row">${
      // rc73: beside a question that is out or decided, a quiet way to suggest something else.
      v.draft === null
        ? main === "propose"
          ? startForm(v, "Suggest a plan", { primary: true })
          : startForm(v, "Suggest something else", { quiet: true })
        : html`<a${main === "propose" ? html` class="btn primary"` : ""} href="${draftPath(t.id)}">Back to your draft</a>`
    }${
      onTable.length > 0 &&
      t.organizerId === v.access.personId &&
      v.access.members.length > 1 &&
      // rc51: the only other person stopped this mail; Copy link is above instead.
      v.stopped === null &&
      // rc60: no email; each member's own link is copied below instead.
      !v.noMail &&
      // rc73: for the first time; from then on, a reminder to who hasn't answered.
      v.linked.size === 0 &&
      !v.held.some((h) => h.kind === "vote_links" && h.takenAt === null)
        ? html`<form method="post" action="${threadPath(t.id)}/links"><input type="hidden" name="csrf" value="${v.csrf}" /><button${primary(v, "send")} type="submit">Email answer links</button></form>`
        : ""
    }</div>
${notice === null ? "" : html`<p class="notice">${notice}</p>`}
${heldSection(v)}${heldWait({ held: v.held, now: v.now, href: threadPath(t.id), posted: v.posted })}
${threadVerifiedLine(t)}${onTable.length > 0 ? answeringShowsLine(v.shows) : ""}
${t.verifiedAt !== null || t.organizerId !== v.access.personId ? "" : onTable.length > 0 ? shareSection(v) : sharedStill(v)}
${guestsSection(v)}
${t.verifiedAt === null ? ownLinksSection(v) : ""}
${t.verifiedAt === null && deciders(v.access).includes(v.access.personId) ? verifyThreadForm(v) : ""}
${threadRequestSection(v)}
${groups.map(([title, ps]) =>
  ps.length === 0 ? "" : html`<h3 class="group-h">${title}</h3>${ps.map((p) => planRow(v, p))}`,
)}
<h3 class="group-h">What is agreed</h3>
${v.agreed.length > 0 ? "" : html`<p class="muted small">${v.plans.some((p) => p.status === "accepted") ? "Nothing now that you're part of." : "Nothing yet. What is decided shows here, and in everyone's events."}</p>`}
${
  v.agreed.length === 0
    ? ""
    : weeksHtml(
        blocks,
        {
          day: (k) => `${threadPath(t.id)}?day=${k}#w-${k}`,
          ribbon: (r) => `${EVENTS_PATH}/${eventOf(r.sid)}`,
          time: ribbonTime(v, model),
        },
        { compareLetter: null, selColour: null, editing: false, hue: "person" },
      )
}
${
  day === null
    ? ""
    : html`<section class="sheet"><div class="spread"><h3>${dayLabel(day)}</h3><a class="x" href="${threadPath(t.id)}" aria-label="Close">×</a></div>${
        onDay.length === 0
          ? html`<p class="muted small">Nothing agreed on this day.</p>`
          : html`<ul class="rows">${onDay.map(
              (a) =>
                html`<li><span class="sw muted" style="--x:${colour(v, a)}"></span><span><a href="${EVENTS_PATH}/${a.eventId}"><strong>${a.title}</strong></a> <span class="w">${when(shown, a)} · for ${whoText(a.who, v.nameOf)}</span></span><span class="w">agreed</span></li>`,
            )}</ul>`
      }</section>`
}
${v.notes.length === 0 ? "" : html`<h3 class="group-h">Notes</h3>${noteList(v.notes, v.nameOf)}`}
${history(v)}`,
  );
}

/** rc84: the question's emoji, its organizer's to set; open with why when it was refused. */
function threadEmojiForm(v: Pick<View, "access" | "csrf">, refused: string | null): Html | string {
  const t = v.access.thread;
  if (t.organizerId !== v.access.personId) return "";
  return html`<details id="emoji"${refused === null ? "" : html` open`}><summary>The question's emoji</summary>
<form method="post" action="${threadPath(t.id)}/emoji#emoji"><input type="hidden" name="csrf" value="${v.csrf}" />
${refused === null ? "" : html`<p class="error" role="alert">${NOT_ONE_EMOJI}</p>`}
${emojiField(refused ?? t.emoji ?? "", "The event it becomes has it too.")}
<p><button type="submit">Save</button></p>
</form>${emojiAssets()}</details>`;
}

// --- a plan ---------------------------------------------------------------------------

interface PlanQuery {
  readonly day: string | null;
  readonly see: boolean;
  readonly confirm: boolean;
  readonly sent: boolean;
  readonly more: number;
  /** rc46: the answer just taken back, for its Undo. */
  readonly took: Answer | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function planQuery(c: Context<AppEnv>): PlanQuery {
  const day = c.req.query("day") ?? "";
  const more = Number.parseInt(c.req.query("more") ?? "0", 10);
  return {
    day: DAY.test(day) ? day : null,
    see: c.req.query("see") === "base",
    confirm: c.req.query("confirm") === "1",
    sent: c.req.query("sent") === "1",
    more: Number.isFinite(more) && more > 0 && more < 52 ? more : 0,
    took: answerSchema.safeParse(c.req.query("took")).data ?? null,
  };
}

function header(
  v: View,
  focus: Plan,
  base: Plan | null,
  model: Model,
  opts: { seeing: boolean; here: string },
): Html {
  const t = v.access.thread;
  const onTable = v.plans.filter((p) => p.status === "on_table").length;
  const isDraft = focus.status === "draft";
  const l1 = opts.seeing
    ? html`${base === null ? "" : chip(base)}<span>${base === null ? "" : `${v.nameOf(base.authorId)}: ${base.name}`}</span>`
    : isDraft
      ? html`<span>Your draft${focus.name === "" ? "" : `: ${focus.name}`}</span>`
      : html`${chip(focus)}<span>${v.nameOf(focus.authorId)}: ${focus.name}</span>`;
  const like = !isDraft && base !== null && likeBase(focus, base);
  const word = isDraft ? (focus.restOf ? "the rest of" : "changes to") : like ? "like" : "answers";
  const l2 = opts.seeing
    ? html`<span>${like ? "Showing the one this is like." : "Showing the one this answers."}</span> <a href="${opts.here}">Back to ${isDraft ? "your draft" : focus.letter}</a>`
    : html`<span>${base === null ? "compared with what is agreed" : `${word} ${base.letter} · ${v.nameOf(base.authorId)}: ${base.name}`}</span>${statusBadge(focus)}`;
  const all = model.lines.filter((l) => l.kind !== "warn" && l.primary);
  const settled = model.settled > 0 ? ", apart from what is agreed since" : "";
  const l3 =
    base === null || opts.seeing
      ? ""
      : html`<div class="l3">${
          all.length > 0
            ? html`<details><summary><span class="dots">${model.changes} change${model.changes > 1 ? "s" : ""} from ${base.letter}${settled}</span></summary>${lineList(all)}</details>`
            : html`<span>Same as ${base.letter}${settled}</span>`
        }<a class="btn small" href="${opts.here}${opts.here.includes("?") ? "&" : "?"}see=base">See ${base.letter}</a></div>`;
  // rc50: the week rows' header carries the attention mark while this option waits for you.
  const waits =
    !opts.seeing &&
    focus.status === "on_table" &&
    !focus.votes.some((x) => x.personId === v.access.personId);
  return html`<div class="head${waits ? " waits" : ""}"><div><div class="l1">${l1}</div><div class="l2">${l2}</div></div>
<a class="btn" href="${threadPath(t.id)}">${t.name}${onTable > 0 ? ` (${onTable})` : ""}</a>${l3}</div>`;
}

/** A plan with one event, against at most one: a card, not week rows (§10 rc19). */
function oneEventCard(v: View, plan: Plan, base: Plan | null): Html | null {
  const [e, ...more] = plan.events;
  if (e === undefined || more.length > 0 || (base !== null && base.events.length > 1)) return null;
  const was = base?.events[0];
  return html`<div class="card"><span class="sw" style="--x:${colour(v, e)}"></span><span class="when">${when(v, e)}</span><span><strong>${e.title}</strong> · for ${whoText(e.who, v.nameOf)}</span>${
    e.location === null ? "" : html`<span class="small">at ${e.location}</span>`
  }${
    was !== undefined && was.sid === e.sid && whenText(was) !== whenText(e)
      ? html`<span class="muted small">was ${when(v, was)}</span>`
      : ""
  }${e.description === null ? "" : html`<p class="small notes">${e.description}</p>`}</div>`;
}

/** Another time for a one-event plan on the table (rc26): its own times, prefilled. */
function suggestForm(v: View, p: Plan): Html | string {
  const [e, ...more] = p.events;
  if (e === undefined || more.length > 0) return "";
  const kind = e.allDay ? "date" : "datetime-local";
  const end = e.allDay ? addDays(e.endLocal, -1) : e.endLocal;
  return html`<details class="suggest"><summary>Suggest another time</summary>
<form method="post" action="${planPath(v.access.thread.id, p.id)}/suggest"><input type="hidden" name="csrf" value="${v.csrf}" />
<p><label>${e.allDay ? "From" : "Starts"} <input type="${kind}" name="start" required value="${e.startLocal}" /></label>
<label>${e.allDay ? "To (the last day)" : "Ends"} <input type="${kind}" name="end" required value="${end}" /></label></p>
<p><button type="submit">Suggest it</button> <span class="small muted">It's asked next to this one, with your yes.</span></p></form></details>`;
}

function planSheet(
  v: View,
  p: Plan,
  base: Plan | null,
  q: PlanQuery,
  model: Model,
  link: string,
): Html {
  const t = v.access.thread;
  const here = planPath(t.id, p.id);
  const csrf = html`<input type="hidden" name="csrf" value="${v.csrf}" />`;
  if (q.day !== null)
    return html`<div class="spread"><h3>${dayLabel(q.day)}</h3><a class="x" href="${here}" aria-label="Close">×</a></div>${busyDay(q.day)}${dayRows(v, model, q.day, { here: p.letter ?? "", base: base?.letter ?? null })}`;
  const mine = p.votes.find((x) => x.personId === v.access.personId)?.answer ?? null;
  const yes = p.votes.filter((x) => x.answer === "yes").length;
  const about = html`<details class="about"><summary><strong>${v.nameOf(p.authorId)}</strong>${p.message === null ? ` · ${instant(v, p.sentAt)}` : html`: “${p.message}”`} <span class="small muted">${yes}/${v.access.members.length} yes</span></summary>
<p class="small muted">${instant(v, p.sentAt)} · ${p.events.length} event${p.events.length > 1 ? "s" : ""}, ${spanText(p.events)}</p>${votesLine(v, p)}</details>`;
  const sent = q.sent
    ? html`<div class="notice"><p>Sent, with your yes. ${
        decidesByConsensus(v.access)
          ? "It's decided once you both say yes."
          : t.organizerId === v.access.personId
            ? "You decide once everyone has answered."
            : `${v.nameOf(t.organizerId)} decides once everyone has answered.`
      }</p><p class="small">To let them know, paste this where you usually talk:</p>
${shareBox("Message to paste", html`${t.name}: I've suggested “${p.name}” (${spanText(p.events)}). Have a look: ${link}`, 3)}${SHARE_BUTTONS}</div>`
    : "";
  if (p.status === "accepted")
    return html`${about}<p class="small muted">${p.decidedBy === null ? "Both said yes to it" : `${v.nameOf(p.decidedBy)} chose it`}, ${instant(v, p.decidedAt)}. Its events are in everyone's events.</p>`;
  if (p.status === "replaced" || p.status === "withdrawn") {
    const by = v.plans.find((x) => x.id === p.replacedBy);
    return html`${about}<p class="small muted">${
      p.status === "withdrawn"
        ? `Withdrawn by ${v.nameOf(p.authorId)}.`
        : `Replaced by “${by?.name ?? "another one"}”, which settled the same time.`
    }</p>${p.status === "replaced" ? html`<div class="row">${startForm(v, "Plan the rest…", { from: p.id, rest: true, primary: true })}</div>` : ""}`;
  }
  const organizer = !decidesByConsensus(v.access) && t.organizerId === v.access.personId;
  if (q.confirm && organizer) {
    const notAnswered = v.access.members.filter(
      (m) => !p.votes.some((x) => x.personId === m.personId),
    );
    return html`${about}<div class="confirm"><p><strong>Choose “${p.name}”${p.events.length > 1 ? " as a whole" : ""}?</strong> ${tally(v, p)}${
      notAnswered.length > 0 ? ` (not yet: ${notAnswered.map(memberName).join(", ")})` : ""
    }. Anything else asked for the same time is replaced by it.</p>
<p class="small">${v.noMail ? "Everyone asked sees the result here." : "Choosing emails everyone asked the result."} You'll have a minute to undo it.</p>
<div class="row"><form method="post" action="${here}/accept">${csrf}<button class="primary" type="submit">${v.noMail ? "Yes, choose it" : "Yes, choose it and email everyone"}</button></form><a class="btn" href="${here}">Cancel</a></div></div>`;
  }
  // rc46: each tap is saved; your answer tapped again takes it back. In a pair, a yes the
  // other has given already agrees the time, and the button says so.
  const theyAgreed =
    decidesByConsensus(v.access) &&
    p.votes.some((x) => x.personId !== v.access.personId && x.answer === "yes");
  const voteButton = (a: Answer, label: string) =>
    html`<button type="submit" data-answer="${a}" name="answer" value="${mine === a ? "none" : a}" aria-pressed="${mine === a ? "true" : "false"}">${
      a === "yes" && theyAgreed && mine !== "yes" ? "Yes, and agree it" : label
    }</button>`;
  const agreesLine =
    theyAgreed && mine !== "yes"
      ? html`<p class="small muted">Your yes agrees it${v.noMail ? "" : ", and emails you both"}.</p>`
      : "";
  const state =
    q.took !== null && mine === null
      ? html`<p class="small">Took back your ${ANSWER_WORD[q.took]}. <button class="link" type="submit" name="answer" value="${q.took}">Undo</button></p>`
      : mine === null
        ? html`<p class="small"><strong class="attn">Not answered</strong></p>`
        : html`<p class="small muted">Saved: ${ANSWER_WORD[mine]}. Tap it again to take it back.</p>`;
  return html`${sent}${about}${busyClash(p.events, true)}
<form method="post" action="${here}/vote">${csrf}<div class="seg answer" role="group" aria-label="Your answer">${voteButton("yes", "Yes")}${voteButton("ifneedbe", "If need be")}${voteButton("no", "No")}</div>${answeringShowsLine(v.shows)}${state}${agreesLine}</form>
<details class="suggest"><summary>Add a note</summary><form method="post" action="${threadPath(t.id)}/notes">${csrf}<input type="hidden" name="back" value="${p.id}" />
<p><textarea name="note" rows="2" maxlength="500" class="wide" aria-label="Note" placeholder="Thursday's bad next week"></textarea></p>
<p><button type="submit">Add it</button> <span class="small muted">Everyone asked sees it, on the days asked about.</span></p></form></details>
${suggestForm(v, p)}
<div class="spread"><div class="row">${organizer ? html`<a class="btn primary" href="${here}?confirm=1">Choose…</a>` : ""}${startForm(
    v,
    p.authorId === v.access.personId ? "Change it…" : "Suggest changes…",
    { from: p.id },
  )}${
    p.authorId === v.access.personId
      ? html`<form method="post" action="${here}/withdraw">${csrf}<button class="link" type="submit">Withdraw</button></form>`
      : ""
  }</div><span class="small muted">${decideHint(v)}</span></div>`;
}

/** The notes on any of a plan's days (rc28). */
function planNotes(v: View, p: Plan): Html | string {
  const first = p.events.map((e) => e.startLocal.slice(0, 10)).sort()[0];
  const last = p.events.map(lastDay).sort().at(-1);
  if (first === undefined || last === undefined) return "";
  const on = v.notes.filter((n) => noteTouches(n, first, last));
  return on.length === 0
    ? ""
    : html`<h3 class="group-h">Notes on these days</h3>${noteList(on, v.nameOf)}`;
}

function planPage(
  v: View,
  p: Plan,
  q: PlanQuery,
  deps: PlanRouteDeps,
  notice: string | null,
): Html {
  const t = v.access.thread;
  const here = planPath(t.id, p.id);
  const base = baseOf(v, p);
  const seeing = q.see && base !== null;
  const model = compareModel({
    agreed: v.agreed,
    events: seeing && base !== null ? base.events : p.events,
    base: seeing ? null : (base?.events ?? null),
    nameOf: v.nameOf,
  });
  const card = seeing ? null : oneEventCard(v, p, base);
  const blocks = weekBlocks(model, {
    today: v.today,
    colours: v.colours,
    nameOf: v.nameOf,
    selected: null,
    picked: q.day,
    agreedOnly: false,
    more: q.more,
  });
  const link = `${deps.publicBaseUrl}${here}`;
  // A card is its option's one time, and what that was (oneEventCard).
  const times =
    card === null
      ? drawn(v, model, blocks)
      : [...p.events, ...(base?.events ?? [])].map((e) => zoned(v, e));
  return shell(
    html`${header(v, p, base, model, { seeing, here })}
${stepLine(v)}
${clockLine(times)}
${notice === null ? "" : html`<p class="notice error">${notice}</p>`}
${
  card ??
  html`${weeksHtml(
    blocks,
    {
      day: (k) => `${here}?day=${k}${seeing ? "&see=base" : ""}#w-${k}`,
      ribbon: (r) => `${here}?day=${r.day}${seeing ? "&see=base" : ""}`,
      time: ribbonTime(v, model),
    },
    { compareLetter: base?.letter ?? null, selColour: null, editing: false, hue: "person" },
  )}<a class="btn small" href="${here}?more=${q.more + 1}">Show another week</a>`
}
<section class="sheet">${planSheet(showing(v, times), p, base, q, model, link)}</section>
${planNotes(v, p)}`,
    false,
    t.tzid,
  );
}

// --- your draft -----------------------------------------------------------------------

interface DraftQuery extends PlanQuery {
  readonly e: string | null;
  readonly add: string | null;
  readonly kind: "days" | "time";
  readonly range: boolean;
  /** "end" for a stretch just drawn: it starts with its end picked up (P4). */
  readonly grab: "start" | "end" | null;
}

function draftQuery(c: Context<AppEnv>): DraftQuery {
  const add = c.req.query("add") ?? "";
  return {
    ...planQuery(c),
    e: c.req.query("e") ?? null,
    add: DAY.test(add) ? add : null,
    kind: c.req.query("kind") === "days" ? "days" : "time",
    range: c.req.query("range") === "1",
    grab: c.req.query("grab") === "end" ? "end" : c.req.query("grab") === "start" ? "start" : null,
  };
}

const LENGTHS = [30, 60, 90, 120, 180, 240, 300, 360, 480];

function lengthLabel(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  if (r === 0) return `${h} h`;
  return r === 30 ? `${h}½ h` : `${h} h ${r} min`;
}

function minutesOf(e: Pick<PlanEvent, "startLocal" | "endLocal">): number {
  return Temporal.PlainDateTime.from(e.startLocal)
    .until(Temporal.PlainDateTime.from(e.endLocal))
    .total({ unit: "minutes" });
}

/**
 * One event's form: what it is, a time on a day or whole days, who it is for. Plain
 * fields only — the week-row script writes these same fields when an end is picked up
 * and put down, or dragged.
 */
function editor(
  v: View,
  e: PlanEvent | null,
  defaults: { day: string; kind: "days" | "time" },
): Html {
  const t = v.access.thread;
  const csrf = html`<input type="hidden" name="csrf" value="${v.csrf}" />`;
  const allDay = e === null ? defaults.kind === "days" : e.allDay;
  const from = e === null ? defaults.day : e.startLocal.slice(0, 10);
  const to = e === null ? defaults.day : addDays(e.endLocal, -1);
  const day = e === null ? defaults.day : e.startLocal.slice(0, 10);
  const start = e === null || e.allDay ? "19:00" : e.startLocal.slice(11, 16);
  const len = e === null || e.allDay ? 120 : minutesOf(e);
  const lengths = LENGTHS.includes(len) ? LENGTHS : [...LENGTHS, len].sort((a, b) => a - b);
  const action = e === null ? `${draftPath(t.id)}/events` : `${draftPath(t.id)}/events/${e.sid}`;
  const clash = e !== null && v.agreed.some((a) => overlaps(a, e));
  const ev = e === null ? tone("person", 0) : colour(v, e);
  return html`<form method="post" action="${action}" class="ed" id="editor" style="--ev:${ev}" data-sid="${e?.sid ?? ""}">${csrf}${enterButton()}
<div class="spread"><h3>${e === null ? "A new event" : "Change this event"}</h3><a class="x" href="${draftPath(t.id)}" aria-label="Close">×</a></div>
<div class="eh"><span class="dot"></span><input name="title" value="${e?.title ?? ""}" placeholder="What is it? e.g. Session 15" aria-label="What is it" maxlength="200" required /></div>
<div class="kind" role="radiogroup" aria-label="Kind"><label><input type="radio" name="kind" value="time"${allDay ? "" : html` checked`} /> A time on a day</label><label><input type="radio" name="kind" value="days"${allDay ? html` checked` : ""} /> Whole days</label></div>
<div class="stretch row"><label class="f">From<input type="date" name="from" value="${from}" /></label><label class="f">To<input type="date" name="to" value="${to}" /></label></div>
<div class="timed row"><label class="f">Day<input type="date" name="day" value="${day}" /></label><label class="f">Starts<input type="time" name="start" value="${start}" /></label><label class="f">Length<select name="length">${lengths.map(
    (m) => html`<option value="${m}"${m === len ? html` selected` : ""}>${lengthLabel(m)}</option>`,
  )}</select></label></div>
${
  e === null
    ? ""
    : html`<div class="mv"><span class="lbl">Move</span>${[
        [-7, "‹ week", "a week earlier"],
        [-1, "‹ day", "a day earlier"],
        [1, "day ›", "a day later"],
        [7, "week ›", "a week later"],
      ].map(
        ([n, label, aria]) =>
          html`<button type="submit" name="shift" value="${n}" aria-label="Move it ${aria}">${label}</button>`,
      )}</div>`
}
<div class="whorow" role="group" aria-label="Who it is for"><span class="lbl">Who</span>${v.access.members.map(
    (m) =>
      html`<label><input type="checkbox" name="who" value="${m.personId}"${e?.who.includes(m.personId) ? html` checked` : ""} /> ${memberName(m)}</label>`,
  )}<span class="small muted">none ticked: everyone</span></div>
${clash ? html`<p class="small error">Overlaps something already agreed.</p>` : ""}
${
  e === null
    ? ""
    : html`<p class="small muted" data-hint>${
        e.allDay
          ? "Tap its first or last day to pick it up, then tap where it goes. Or drag an end."
          : "Change the day, the start or the length."
      }</p>`
}
<div class="row"><button class="primary" type="submit">${e === null ? "Add it" : "Save"}</button>${
    e === null
      ? html`<a class="btn" href="${draftPath(t.id)}">Cancel</a>`
      : html`<a class="btn" href="${draftPath(t.id)}">Done</a>`
  }</div>
</form>${
    e === null
      ? ""
      : html`<div class="row"><form method="post" action="${draftPath(t.id)}/events/${e.sid}/again">${csrf}<button type="submit">Copy it a week later</button></form>
<form method="post" action="${draftPath(t.id)}/events/${e.sid}/remove">${csrf}<button type="submit" class="link">Remove</button></form></div>`
  }`;
}

function draftSheet(
  v: View,
  d: Plan,
  base: Plan | null,
  q: DraftQuery,
  error: string | null,
): Html {
  const t = v.access.thread;
  const here = draftPath(t.id);
  const csrf = html`<input type="hidden" name="csrf" value="${v.csrf}" />`;
  const err = error === null ? "" : html`<p class="error">${error}</p>`;
  if (q.see && base !== null)
    return html`<p class="small muted">Showing ${base.letter}, which your draft ${d.restOf ? "plans the rest of" : "changes"}. <a href="${here}">Back to your draft</a></p>`;
  const sel = d.events.find((e) => e.sid === q.e) ?? null;
  if (sel !== null) return html`${err}${editor(v, sel, { day: v.today, kind: "time" })}`;
  if (q.add !== null) return html`${err}${editor(v, null, { day: q.add, kind: q.kind })}`;
  if (q.range)
    return html`<div class="spread"><h3>Select days</h3><a class="x" href="${here}" aria-label="Cancel">×</a></div>${err}
<form method="post" action="${here}/clip" class="ed">${csrf}
<div class="row"><label class="f">First day<input type="date" name="first" value="${q.day ?? v.today}" required /></label><label class="f">Last day<input type="date" name="last" value="${q.day ?? v.today}" required /></label></div>
<div class="row"><button class="primary" type="submit" name="keep" value="1">Keep only these days</button><button type="submit" name="keep" value="0">Drop these days</button></div></form>`;
  if (q.day !== null) {
    const day = q.day;
    const on = <E extends PlanEventLike>(es: readonly E[]): E[] =>
      es.filter((e) => dayKeys(e).includes(day));
    const back =
      base === null ? [] : on(base.events).filter((e) => !d.events.some((x) => x.sid === e.sid));
    return html`<div class="spread"><h3>${dayLabel(day)}</h3><a class="x" href="${here}" aria-label="Close">×</a></div>${err}${busyDay(day)}
${on(v.agreed).map(
  (e) =>
    html`<p class="small muted"><span class="sw muted" style="--x:${colour(v, e)}"></span> Decided already: ${e.title}. Settled, so not part of a plan.</p>`,
)}
<div class="choose">${on(d.events).map(
      (e) =>
        html`<a class="btn" href="${here}?e=${e.sid}#w-${e.startLocal.slice(0, 10)}"><span class="sw" style="--x:${colour(v, e)}"></span><span><strong>${e.title}</strong> <span class="muted small">${when(v, e)}</span></span></a>`,
    )}${back.map(
      (e) =>
        html`<form method="post" action="${here}/bring/${e.sid}">${csrf}<button type="submit"><span class="sw stripe" style="--x:${colour(v, e)}"></span><span>Bring back <strong>${e.title}</strong> <span class="muted small">${whenText(e)}</span></span></button></form>`,
    )}
<a class="btn" href="${here}?add=${day}&kind=time"><span>+</span><span>A time on this day</span></a>
<a class="btn" href="${here}?add=${day}&kind=days"><span>+</span><span>Whole days from here</span></a></div>`;
  }
  return html`${err}<p class="small muted">Tap a day to add an event there; tap an event to change it.${
    base === null ? "" : ` “See ${base.letter}” shows the one you are answering.`
  }</p>
<form method="post" action="${here}/details" class="ed">${csrf}
<input class="wide" name="name" value="${d.name}" placeholder="Name it (optional), e.g. First week only" aria-label="Name of the plan" maxlength="120" />
<textarea name="message" rows="2" placeholder="A message (optional)" aria-label="Message" maxlength="1000">${d.message ?? ""}</textarea>
<div class="spread"><div class="row"><button class="primary" type="submit" name="after" value="send"${d.events.length === 0 ? html` disabled` : ""}>Send</button><button type="submit" name="after" value="save">Save</button><a class="btn" href="${here}?range=1">Select days…</a></div></div>
</form>
<form method="post" action="${here}/discard">${csrf}<button class="link small" type="submit">Discard this draft</button></form>`;
}

function draftPage(v: View, d: Plan, q: DraftQuery, error: string | null): Html {
  const t = v.access.thread;
  const here = draftPath(t.id);
  const base = v.plans.find((x) => x.id === d.answersId && x.status !== "draft") ?? null;
  const seeing = q.see && base !== null;
  const model = compareModel({
    agreed: v.agreed,
    events: seeing && base !== null ? base.events : d.events,
    base: seeing ? null : (base?.events ?? null),
    nameOf: v.nameOf,
  });
  const sel = seeing ? null : (d.events.find((e) => e.sid === q.e) ?? null);
  const blocks = weekBlocks(model, {
    today: v.today,
    colours: v.colours,
    nameOf: v.nameOf,
    selected: sel?.sid ?? null,
    picked: q.day ?? q.add,
    agreedOnly: false,
    more: q.more,
  });
  const times = drawn(v, model, blocks);
  const dayLink = (k: string) =>
    seeing
      ? `${here}?see=base`
      : sel !== null
        ? `${here}?e=${sel.sid}&day=${k}#w-${k}`
        : `${here}?day=${k}#w-${k}`;
  return shell(
    html`${header(v, d, base, model, { seeing, here })}
${stepLine(v)}
${clockLine(times)}
<div data-plan-editor data-sel="${sel?.sid ?? ""}" data-grab="${q.grab ?? ""}">
${weeksHtml(
  blocks,
  {
    day: dayLink,
    ribbon: (r) =>
      r.kind === "plan" && !seeing
        ? `${here}?e=${r.sid}#w-${r.day}`
        : `${here}?day=${r.day}#w-${r.day}`,
    time: ribbonTime(v, model),
  },
  {
    compareLetter: base?.letter ?? null,
    selColour: sel === null ? null : colour(v, sel),
    hue: "person",
    editing: sel !== null,
  },
)}</div>
<a class="btn small" href="${here}?more=${q.more + 1}">Show another week</a>
<section class="sheet">${draftSheet(showing(v, times), d, base, q, error)}</section>`,
    true,
    t.tzid,
  );
}

// --- starting a thread ----------------------------------------------------------------

const EMAIL_ROWS = 8;

async function newThreadForm(
  deps: PlanRouteDeps,
  me: SignedIn,
  values: { name: string; tzid: string; emails: readonly string[]; verified?: boolean },
  error: string | null,
): Promise<Html> {
  const groups = await listGroupsFor(deps.storage, me.personId);
  return html`${PLAN_STYLE}<div class="pl"><h1>Start planning</h1>
<p class="muted">Name what you are planning, and who plans it with you. With two of you, a plan is decided when you both say yes; with more, you decide after everyone has answered.</p>
${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${PLANS_PATH}" class="ed">
<input type="hidden" name="csrf" value="${me.csrfToken}" />
<label class="f">What are you planning?<input class="wide" name="name" value="${values.name}" placeholder="Kiddo's weeks, Christmas 2026, Thursday Table" maxlength="80" required /></label>
<label class="f">Time zone<input id="tzid" name="tzid" value="${values.tzid}" placeholder="Europe/Prague" /></label>
<fieldset><legend>Who plans with you</legend>
${Array.from(
  { length: EMAIL_ROWS },
  (_, i) =>
    html`<p><input class="wide" type="email" name="email" value="${values.emails[i] ?? ""}" placeholder="their email" aria-label="Email ${i + 1}" /></p>`,
)}
${
  groups.length === 0
    ? ""
    : html`<label class="f">Or everyone from a group<select name="group"><option value="">—</option>${groups.map(
        (g) => html`<option value="${g.id}">${g.name} (${g.memberCount})</option>`,
      )}</select></label>`
}
</fieldset>
${verifiedField(values.verified === true, false, "plan", await verifyRefusal(deps, me.personId))}
<div class="row"><button class="primary" type="submit">Start</button><a class="btn" href="${PLANS_PATH}">Cancel</a></div>
</form>
${ZONE_GUESS}</div>`;
}

// --- reading an event off a form ------------------------------------------------------

function shiftDate(k: string, n: number): string {
  return DAY.test(k) && n !== 0 ? addDays(k, n) : k;
}

/** The editor's plain fields as a plan event: whole days are inclusive on the form. */
function readEvent(form: Record<string, unknown>): PlanEventInput {
  const shiftRaw = Number.parseInt(str(form, "shift"), 10);
  const shift = [-7, -1, 1, 7].includes(shiftRaw) ? shiftRaw : 0;
  const who = strs(form, "who");
  const title = str(form, "title");
  if (str(form, "kind") === "days") {
    let from = str(form, "from");
    let to = str(form, "to") || from;
    if (DAY.test(from) && DAY.test(to) && to < from) [from, to] = [to, from];
    return {
      title,
      allDay: true,
      startLocal: shiftDate(from, shift),
      endLocal: DAY.test(to) ? addDays(to, 1 + shift) : to,
      who,
    };
  }
  const day = shiftDate(str(form, "day"), shift);
  const start = str(form, "start");
  const minutes = Number.parseInt(str(form, "length"), 10);
  let endLocal = "";
  try {
    endLocal = Temporal.PlainDateTime.from(`${day}T${start}`)
      .add({ minutes: Number.isFinite(minutes) && minutes > 0 && minutes <= 10080 ? minutes : 120 })
      .toString({ smallestUnit: "minute" });
  } catch {
    // An invalid day or time: the event schema below says so, with its own message.
  }
  return { title, allDay: false, startLocal: `${day}T${start}`, endLocal, who };
}

// --- routes ---------------------------------------------------------------------------

export function registerPlanRoutes(app: Hono<AppEnv>, deps: PlanRouteDeps): void {
  const notFound = (c: Context<AppEnv>) =>
    c.html(
      page(c, "Not found", html`<h1>Not found</h1><p><a href="${PLANS_PATH}">Your events</a></p>`),
      404,
    );

  /** Signed in, a valid CSRF token, and a member of the thread — or the response saying why not. */
  async function posting(
    c: Context<AppEnv>,
  ): Promise<{ me: SignedIn; access: ThreadAccess; form: Record<string, unknown> } | Response> {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody({ all: true });
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    return { me, access, form };
  }

  async function renderDraft(
    c: Context<AppEnv>,
    access: ThreadAccess,
    me: SignedIn,
    q: DraftQuery,
    error: string | null,
    status: 200 | 400 | 409,
  ) {
    const v = await load(deps, access, me);
    if (v.draft === null) return c.redirect(threadPath(access.thread.id), 303);
    return c.html(page(c, "Your draft", draftPage(v, v.draft, q, error)), status);
  }

  app.get(`${PLANS_PATH}/new`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    return c.html(
      page(
        c,
        "Start planning",
        await newThreadForm(deps, me, { name: "", tzid: "", emails: [] }, null),
      ),
    );
  });

  app.post(PLANS_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody({ all: true });
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const values = {
      name: str(form, "name"),
      tzid: str(form, "tzid").trim(),
      emails: strs(form, "email")
        .map((e) => e.trim())
        .filter((e) => e !== ""),
      verified: form.verified === "on",
    };
    const again = async (error: string, status: 400 | 403 = 400) =>
      c.html(page(c, "Start planning", await newThreadForm(deps, me, values, error)), status);
    const unverifiable = values.verified ? await verifyRefusal(deps, me.personId) : null;
    if (unverifiable !== null) return again(unverifiable, 403);
    const bad = values.emails.filter((e) => {
      try {
        normalizeEmail(e);
        return false;
      } catch {
        return true;
      }
    });
    if (bad.length > 0) return again(`Not an email address: ${bad.join(", ")}`);
    // No limit on members (rc38); addresses typed at once are bounded as for an event.
    if (values.emails.length > MAX_INVITEES)
      return again(`At most ${MAX_INVITEES} addresses at once.`);
    const memberIds: string[] = [];
    const groupId = str(form, "group");
    if (groupId !== "") {
      const membership = await findGroupForMember(deps.storage, groupId, me.personId);
      if (membership === null) return again("Choose one of your groups.");
      for (const m of await listMembers(deps.storage, membership)) memberIds.push(m.personId);
    }
    try {
      const making = { personId: me.personId, now: deps.now(), limits: deps.limits };
      await refuseWhenFull(deps.storage, { ...making, kind: "questions" });
      const naming = await namingOf(deps.storage, making, values.emails);
      const people = await resolveInvitees(
        deps.storage,
        // rc62: every address here was typed (this form has no names: a guest name for now).
        values.emails.map((email) => ({
          email,
          editTier: "view",
          visibility: "FULL",
          typed: { name: null },
        })),
        {
          now: deps.now(),
          from: { senderId: me.personId, groupId: groupId === "" ? null : groupId },
          naming: naming.all,
        },
      );
      memberIds.push(...people.map((p) => p.personId));
      const thread = await createThread(deps.storage, {
        groupId: groupId === "" ? null : groupId,
        name: values.name,
        tzid: values.tzid === "" ? "UTC" : values.tzid,
        creatorId: me.personId,
        memberIds,
        typed: typedOf(people),
        verified: values.verified,
        now: deps.now(),
        limits: deps.limits,
      });
      return c.redirect(threadPath(thread.id), 303);
    } catch (err) {
      const message = problem(err);
      if (message === null) throw err;
      return again(message);
    }
  });

  const renderThread = async (
    c: Context<AppEnv>,
    access: ThreadAccess,
    me: SignedIn,
    notice: string | null = null,
    status: 200 | 400 | 403 | 409 | 503 = 200,
    sharedUrl: string | null = null,
    copied: CopiedLinks = NO_COPIES,
    /** rc72: how it shows its options; a refused answer comes back where it was tapped. */
    asked: Asked = readAsked(c.req.query()),
    /** rc84: the emoji typed, when it was refused. */
    refusedEmoji: string | null = null,
  ) => {
    const posted = c.req.method !== "GET";
    const v = { ...(await load(deps, access, me)), sharedUrl, copied, posted };
    const day = c.req.query("day") ?? "";
    const id = access.thread.id;
    const appearance = await appearanceSection(
      deps.storage,
      { kind: "thread", id },
      me,
      `${threadPath(id)}/me`,
      "question",
    );
    const own =
      access.thread.verifiedAt !== null
        ? ""
        : ownAnswersForm({
            action: `${threadPath(id)}/own-answers`,
            hidden: { csrf: me.csrfToken },
            on: access.members.find((m) => m.personId === access.personId)?.ownAnswersOnly === true,
            where: "here",
            noMail: deps.noMail === true,
          });
    return c.html(
      page(
        c,
        access.thread.name,
        html`${threadPage(v, DAY.test(day) ? day : null, { asked, took: readTook(c.req.query("took")) }, notice)}${threadEmojiForm(v, refusedEmoji)}${appearance}${own}
<p class="muted"><a href="${threadPath(id)}/leave">Leave this question</a></p>`,
      ),
      status,
    );
  };

  app.get(`${PLANS_PATH}/:thread`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    // rc66 P2: a thread's own page is kept on the phone for reading offline (DESIGN §10).
    keepCopy(c);
    return renderThread(c, access, me);
  });

  // An answer from the thread page (rc72, rc73), its list or its calendar: saved as
  // a tap on the answer pages is (rc46), and back to the same view.
  app.post(`${PLANS_PATH}/:thread/answers`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const { access, me } = r;
    const asked = readAsked(r.form);
    const refuse = (message: string, status: 400 | 409) =>
      renderThread(c, access, me, message, status, null, NO_COPIES, asked);
    const answers = readAnswers(r.form);
    if (answers === null) return refuse("Tap an answer first.", 400);
    const now = deps.now();
    const { refused, recorded, agreed } = await applyAnswers(
      deps.storage,
      access,
      answers,
      now,
      SIGNED_IN,
      deps.limits,
    );
    await sendThreadReceipt(deps, access, { recorded, arrival: SIGNED_IN, now });
    if (agreed !== null) await sendResultMail(deps, access, { planId: agreed, how: "agreed" });
    if (refused !== null) return refuse(refused.message, refused.status);
    return c.redirect(standsHref(access.thread.id, asked, tookParam(recorded)), 303);
  });

  // A note with a vote (rc28): from the plan page, back to it.
  app.post(`${PLANS_PATH}/:thread/notes`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const back = str(r.form, "back");
    const v = await load(deps, r.access, r.me);
    const p = v.plans.find((x) => x.id === back);
    const here =
      p === undefined ? threadPath(r.access.thread.id) : planPath(r.access.thread.id, p.id);
    const again = (why: string, status: 400 | 409) =>
      p === undefined
        ? renderThread(c, r.access, r.me, why, status)
        : c.html(page(c, p.name, planPage(v, p, planQuery(c), deps, why)), status);
    try {
      const added = await addVoteNote(deps.storage, r.access, {
        body: str(r.form, "note"),
        now: deps.now(),
      });
      if (added.kind === "closed") return again("There's nothing to add a note to right now.", 409);
    } catch (err) {
      const message = problem(err);
      if (message === null) throw err;
      return again(message, 400);
    }
    return c.redirect(here, 303);
  });

  // Vote links by email (rc26): the organizer asks; each member gets their own. rc46: held
  // for a minute with Undo; the scheduled pass sends them (voteLinksRunner below).
  app.post(`${PLANS_PATH}/:thread/links`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    if (r.access.thread.organizerId !== r.access.personId)
      return renderThread(c, r.access, r.me, "Only the organizer sends answer links.", 403);
    // rc60: the button isn't offered; a POST anyway holds nothing.
    if (deps.noMail === true)
      return renderThread(
        c,
        r.access,
        r.me,
        "This instance doesn't send email. Copy each person's own link instead, and send it to them.",
        409,
      );
    const onTable = (await listPlans(deps.storage, r.access)).filter(
      (p) => p.status === "on_table",
    );
    if (onTable.length === 0)
      return renderThread(c, r.access, r.me, "There's nothing to answer here right now.", 409);
    await holdAction(deps.storage, {
      actorId: r.access.personId,
      threadId: r.access.thread.id,
      kind: "vote_links",
      now: deps.now(),
    });
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  // rc73: a reminder by email, to who hasn't answered: held like the links, once a day.
  app.post(`${PLANS_PATH}/:thread/remind`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const { access, me } = r;
    const refuse = (message: string, status: 403 | 409 = 409) =>
      renderThread(c, access, me, message, status);
    if (access.thread.organizerId !== access.personId)
      return refuse("Only the organizer sends reminders.", 403);
    if (deps.noMail === true)
      return refuse("This instance doesn't send email. Copy a reminder instead.");
    const v = await load(deps, access, me);
    const n = nudgeOf(v);
    if (n === null || n.kind === "copy") return refuse("There's nobody to remind by email here.");
    if (n.kind === "later") return refuse(notYet(v, n));
    // Asked of the storage too, so two presses at once hold one.
    await holdDaily(deps.storage, {
      actorId: access.personId,
      threadId: access.thread.id,
      kind: "remind",
      now: deps.now(),
    });
    return c.redirect(threadPath(access.thread.id), 303);
  });

  // rc46: Undo, while no pass has taken it. Too late, the page says so beside what happened.
  app.post(`${PLANS_PATH}/:thread/held/:id/undo`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const undone = await undoHeld(deps.storage, {
      id: c.req.param("id"),
      actorId: r.access.personId,
    });
    return renderThread(
      c,
      r.access,
      r.me,
      undone === "undone"
        ? "Undone. Nobody was emailed."
        : undone === "too_late"
          ? "Too late — it was already sent."
          : null,
      undone === "too_late" ? 409 : 200,
    );
  });

  // The shared link (rc25): the organizer makes it, replaces it, or turns it off.
  app.post(`${PLANS_PATH}/:thread/share`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const issued = await issueShareLink(deps.storage, r.access, { now: deps.now() });
    if (issued.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only the organizer shares a link.", 403);
    if (issued.kind === "closed")
      return renderThread(c, r.access, r.me, "There's nothing to answer here right now.", 409);
    if (issued.kind === "verified")
      return renderThread(
        c,
        r.access,
        r.me,
        "Answers here are verified, so there is no shared link: everyone answers by their own email or signed in.",
        409,
      );
    // The page carries the link: never cached, never sent on as a referrer (§13).
    sensitive(c);
    const url = new URL(SHARE_PATH, deps.publicBaseUrl);
    url.searchParams.set("t", issued.token);
    const fresh = await findThreadForMember(deps.storage, r.access.thread.id, r.me.personId);
    return renderThread(c, fresh ?? r.access, r.me, null, 200, url.toString());
  });

  app.post(`${PLANS_PATH}/:thread/share/off`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const off = await turnOffShareLink(deps.storage, r.access);
    if (off.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only the organizer turns the link off.", 403);
    return renderThread(c, r.access, r.me, "The link is off. Anyone who already joined stays in.");
  });

  // Removing a guest (rc30): the organizer's, a POST; the name is then free again.
  // Copy one member's vote link instead of emailing it (rc36): fresh, shown once.
  app.post(`${PLANS_PATH}/:thread/links/copy`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const personId = typeof r.form.person === "string" ? r.form.person : "";
    const them = r.access.members.find((m) => m.personId === personId);
    if (them?.ownAnswersOnly === true)
      return renderThread(
        c,
        r.access,
        r.me,
        deps.noMail === true
          ? `${memberName(them)} takes answers only from their own email, and this instance doesn't send email, so they answer signed in.`
          : `${memberName(them)} takes answers only from their own email. You can still email them their link.`,
        409,
      );
    const issued = await issueVoteLinks(deps.storage, r.access, {
      now: deps.now(),
      only: personId,
      copy: true,
    });
    if (issued.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only the organizer copies answer links.", 403);
    if (issued.kind === "closed")
      return renderThread(c, r.access, r.me, "There's nothing to answer here right now.", 409);
    const link = issued.links.find((l) => l.personId === personId);
    const member = r.access.members.find((m) => m.personId === personId);
    if (link === undefined || member === undefined)
      return renderThread(c, r.access, r.me, "They have no link of their own here.", 409);
    sensitive(c);
    return renderThread(c, r.access, r.me, null, 200, null, {
      urls: new Map([[personId, voteUrl(deps.publicBaseUrl, link.token).toString()]]),
      note: null,
    });
  });

  // rc62: a vote link for each member who has none that still works, all shown in their rows.
  app.post(`${PLANS_PATH}/:thread/links/copy-all`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    if (r.access.thread.verifiedAt !== null)
      return renderThread(
        c,
        r.access,
        r.me,
        "Answers here are verified, so links are only emailed.",
        409,
      );
    const issued = await issueVoteLinks(deps.storage, r.access, {
      now: deps.now(),
      copy: true,
      missing: true,
    });
    if (issued.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only the organizer copies answer links.", 403);
    if (issued.kind === "closed")
      return renderThread(c, r.access, r.me, "There's nothing to answer here right now.", 409);
    sensitive(c);
    return renderThread(c, r.access, r.me, null, 200, null, {
      urls: new Map(
        issued.links.map((l) => [l.personId, voteUrl(deps.publicBaseUrl, l.token).toString()]),
      ),
      note: madeLinksNote(issued.links.length, issued.throttled),
    });
  });

  app.post(`${PLANS_PATH}/:thread/guests/remove`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const guest = typeof r.form.guest === "string" ? r.form.guest : "";
    const removed = await removeGuest(deps.storage, r.access, guest);
    if (removed.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only the organizer removes someone.", 403);
    if (removed.kind === "gone")
      return renderThread(c, r.access, r.me, "They aren't a guest here any more.", 409);
    if (removed.kind === "verified")
      return renderThread(
        c,
        r.access,
        r.me,
        "Answers here are verified, so nobody removes anyone else.",
        409,
      );
    const fresh = await findThreadForMember(deps.storage, r.access.thread.id, r.me.personId);
    return renderThread(
      c,
      fresh ?? r.access,
      r.me,
      `${removed.name} is removed, with their answers. The name is free again.`,
    );
  });

  // Leaving (DESIGN §10 rc21). GET says what will happen; POST does it.
  app.get(`${PLANS_PATH}/:thread/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    const others = access.members.length - 1;
    const id = access.thread.id;
    return c.html(
      page(
        c,
        "Leave",
        html`<h1>Leave “${access.thread.name}”?</h1>
<p>Your drafts, answers and notes here go, and whatever you asked or suggested that isn't decided yet is withdrawn. What was agreed stays: those are ordinary events now.</p>
${
  others === 0
    ? html`<p class="error">You're the last one here, so leaving deletes it.</p>`
    : access.thread.organizerId === me.personId
      ? html`<p>Someone else will organize it: whoever has been here longest.</p>`
      : ""
}
<form method="post" action="${threadPath(id)}/leave">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <p><button type="submit">${others === 0 ? "Leave and delete it" : "Leave"}</button> <a href="${threadPath(id)}">Stay</a></p>
</form>`,
      ),
    );
  });

  app.post(`${PLANS_PATH}/:thread/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    await leaveThread(deps.storage, access, deps.now());
    return c.redirect(PLANS_PATH, 303);
  });

  // rc42: the person's own switch, signed in. A mailed vote link sets it too (respond.ts).
  app.post(`${PLANS_PATH}/:thread/own-answers`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    await setThreadOwnAnswersOnly(deps.storage, r.access, {
      on: r.form.on === "1",
      arrival: SIGNED_IN,
    });
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  app.post(`${PLANS_PATH}/:thread/emoji`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const { access, me } = r;
    const typed = str(r.form, "emoji");
    const emoji = emojiSchema.safeParse(typed);
    if (!emoji.success) {
      const asked = readAsked(c.req.query());
      return renderThread(c, access, me, null, 400, null, NO_COPIES, asked, typed);
    }
    if ((await setThreadEmoji(deps.storage, access, emoji.data)) === "forbidden")
      return renderThread(c, access, me, "Only whoever asked it sets its emoji.", 403);
    return c.redirect(threadPath(access.thread.id), 303);
  });

  // rc42: asking everyone in a verified thread to agree, and answering.
  app.post(`${PLANS_PATH}/:thread/ask`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const asked = await askThreadEveryone(deps.storage, r.access, { now: deps.now() });
    switch (asked.kind) {
      case "forbidden":
        return renderThread(c, r.access, r.me, "Only its members ask.", 403);
      case "not_verified":
        return renderThread(c, r.access, r.me, "Answers here aren't verified.", 409);
      case "open":
        return renderThread(
          c,
          r.access,
          r.me,
          "Everyone is already being asked; that has to be decided first.",
          409,
        );
      case "asked":
        break;
    }
    const me = r.access.members.find((m) => m.personId === r.me.personId);
    const from = me === undefined ? "Someone" : memberName(me);
    let failed = 0;
    for (const link of asked.links) {
      try {
        await sendThreadRequestLink(deps.mail, {
          link,
          access: r.access,
          from,
          publicBaseUrl: deps.publicBaseUrl,
        });
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) {
      const fresh = await findThreadForMember(deps.storage, r.access.thread.id, r.me.personId);
      return renderThread(
        c,
        fresh ?? r.access,
        r.me,
        `Asked. ${failed} of the emails couldn't be sent; they can still answer here, signed in.`,
      );
    }
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  app.post(`${PLANS_PATH}/:thread/agree`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const answer = r.form.answer === "yes" || r.form.answer === "no" ? r.form.answer : null;
    if (answer === null) return renderThread(c, r.access, r.me, "Pick yes or no.", 400);
    const result = await answerThreadRequest(deps.storage, r.access, {
      requestId: str(r.form, "request"),
      answer,
      via: "session",
      now: deps.now(),
    });
    if (result.kind === "forbidden")
      return renderThread(c, r.access, r.me, "Only its members answer.", 403);
    if (result.kind === "closed")
      return renderThread(c, r.access, r.me, "This was decided meanwhile.", 409);
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  // rc42: making a thread verified, by whoever decides it.
  app.post(`${PLANS_PATH}/:thread/verify`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const unverifiable = await verifyRefusal(deps, r.me.personId);
    if (unverifiable !== null) return renderThread(c, r.access, r.me, unverifiable, 403);
    if ((await setThreadVerified(deps.storage, r.access, deps.now())) === "forbidden")
      return renderThread(c, r.access, r.me, "Only whoever decides it verifies it.", 403);
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  // "You appear here as…" (§10 rc21): membership (gate) is the access check.
  app.post(`${PLANS_PATH}/:thread/me`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    const id = access.thread.id;
    return saveAppearance(c, deps.storage, { kind: "thread", id }, threadPath(id));
  });

  app.get(`${PLANS_PATH}/:thread/p/:plan`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    const v = await load(deps, access, me);
    const p = v.plans.find((x) => x.id === c.req.param("plan"));
    if (p === undefined) return notFound(c);
    if (p.status === "draft") return c.redirect(draftPath(access.thread.id), 303);
    return c.html(page(c, p.name, planPage(v, p, planQuery(c), deps, null)));
  });

  app.get(`${PLANS_PATH}/:thread/draft`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await gate(c, deps, me);
    if (access instanceof Response) return access;
    return renderDraft(c, access, me, draftQuery(c), null, 200);
  });

  // Start a draft: blank, "Suggest changes…" (from), or "Plan the rest…" (from + rest).
  app.post(`${PLANS_PATH}/:thread/drafts`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const from = str(r.form, "from");
    const rest = str(r.form, "rest") === "1";
    const replace = str(r.form, "replace") === "1";
    const result = await startDraft(deps.storage, r.access, {
      fromId: from === "" ? null : from,
      rest,
      replace,
      now: deps.now(),
    });
    const t = r.access.thread.id;
    switch (result.kind) {
      case "started":
        return c.redirect(draftPath(t), 303);
      case "invalid":
        return notFound(c);
      case "has_draft":
        return c.html(
          page(
            c,
            "You have a draft",
            html`${PLAN_STYLE}<div class="pl"><div class="confirm"><p><strong>You have an unsent draft.</strong> Start over ${from === "" ? "with a blank plan" : "from this one"} instead?</p>
<div class="row"><form method="post" action="${threadPath(t)}/drafts"><input type="hidden" name="csrf" value="${r.me.csrfToken}" />${
              from === "" ? "" : html`<input type="hidden" name="from" value="${from}" />`
            }${rest ? html`<input type="hidden" name="rest" value="1" />` : ""}<input type="hidden" name="replace" value="1" /><button class="primary" type="submit">Start over</button></form>
<a class="btn" href="${draftPath(t)}">Keep my draft</a></div></div></div>`,
          ),
          409,
        );
    }
  });

  app.post(`${PLANS_PATH}/:thread/p/:plan/vote`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const planId = c.req.param("plan");
    const now = deps.now();
    // rc46: your answer tapped again takes it back, with Undo on the page after.
    if (str(r.form, "answer") === "none") {
      const back = await retractVote(deps.storage, r.access, { planId, arrival: SIGNED_IN });
      if (back.kind === "taken") {
        await sendThreadReceipt(deps, r.access, {
          recorded: [{ kind: "vote", planId, answer: null, previous: back.previous }],
          arrival: SIGNED_IN,
          now,
        });
        return c.redirect(`${planPath(r.access.thread.id, planId)}?took=${back.previous}`, 303);
      }
      if (back.kind === "none") return c.redirect(planPath(r.access.thread.id, planId), 303);
      const v = await load(deps, r.access, r.me);
      const p = v.plans.find((x) => x.id === planId);
      if (p === undefined) return notFound(c);
      return c.html(
        page(c, p.name, planPage(v, p, planQuery(c), deps, "This isn't being asked any more.")),
        409,
      );
    }
    const answer = answerSchema.safeParse(str(r.form, "answer"));
    if (!answer.success) return c.redirect(planPath(r.access.thread.id, planId), 303);
    const result = await castVote(deps.storage, r.access, {
      planId,
      answer: answer.data,
      now,
      arrival: SIGNED_IN,
      limits: deps.limits,
    });
    const recorded = ["recorded", "accepted", "full"].includes(result.kind);
    if (recorded)
      await sendThreadReceipt(deps, r.access, {
        recorded: [{ kind: "vote", planId, answer: answer.data, previous: null }],
        arrival: SIGNED_IN,
        now,
      });
    // rc46: two people just agreed it — both are told, one more layer of paper trail.
    if (result.kind === "accepted") await sendResultMail(deps, r.access, { planId, how: "agreed" });
    if (!recorded || result.kind === "full") {
      const v = await load(deps, r.access, r.me);
      const p = v.plans.find((x) => x.id === planId);
      if (p === undefined) return notFound(c);
      const why =
        result.kind === "full" ? undecided(result.why) : "This isn't being asked any more.";
      return c.html(page(c, p.name, planPage(v, p, planQuery(c), deps, why)), 409);
    }
    return c.redirect(planPath(r.access.thread.id, planId), 303);
  });

  app.post(`${PLANS_PATH}/:thread/p/:plan/suggest`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const planId = c.req.param("plan");
    const again = async (why: string, status: 400 | 409) => {
      const v = await load(deps, r.access, r.me);
      const p = v.plans.find((x) => x.id === planId);
      if (p === undefined) return notFound(c);
      return c.html(page(c, p.name, planPage(v, p, planQuery(c), deps, why)), status);
    };
    const start = str(r.form, "start");
    const end = str(r.form, "end");
    // Whole days are inclusive on the form, exclusive when stored.
    const endLocal = DAY.test(start) && DAY.test(end) ? addDays(end, 1) : end;
    try {
      const result = await suggestTime(deps.storage, r.access, {
        planId,
        startLocal: start,
        endLocal,
        now: deps.now(),
      });
      if (result.kind === "suggested")
        return c.redirect(`${planPath(r.access.thread.id, result.planId)}?sent=1`, 303);
      return again(
        result.kind === "same"
          ? "That time is already being asked."
          : "This isn't being asked any more.",
        409,
      );
    } catch (err) {
      const message = problem(err);
      if (message === null) throw err;
      return again(message, 400);
    }
  });

  app.post(`${PLANS_PATH}/:thread/p/:plan/accept`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const planId = c.req.param("plan");
    // rc46: choosing emails everyone, so it is held a minute with Undo (chooseRunner below).
    // The checks are made now, to refuse at once, and again when it runs.
    const v = await load(deps, r.access, r.me);
    const p = v.plans.find((x) => x.id === planId);
    if (p === undefined || p.status === "draft") return notFound(c);
    const organizer =
      !decidesByConsensus(r.access) && r.access.thread.organizerId === r.access.personId;
    if (!organizer || p.status !== "on_table")
      return c.html(
        page(
          c,
          p.name,
          planPage(
            v,
            p,
            planQuery(c),
            deps,
            organizer ? "This isn't being asked any more." : "Only the organizer chooses here.",
          ),
        ),
        organizer ? 409 : 403,
      );
    await holdAction(deps.storage, {
      actorId: r.access.personId,
      threadId: r.access.thread.id,
      kind: "choose",
      args: { planId },
      now: deps.now(),
    });
    return c.redirect(threadPath(r.access.thread.id), 303);
  });

  app.post(`${PLANS_PATH}/:thread/p/:plan/withdraw`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    const planId = c.req.param("plan");
    await withdrawPlan(deps.storage, r.access, { planId, now: deps.now() });
    return c.redirect(planPath(r.access.thread.id, planId), 303);
  });

  // The draft's own forms. Each answers by redirecting back to the draft (GET renders).
  const draftEdit = async (
    c: Context<AppEnv>,
    act: (r: {
      me: SignedIn;
      access: ThreadAccess;
      form: Record<string, unknown>;
    }) => Promise<string>,
    onError: (form: Record<string, unknown>) => Partial<DraftQuery> = () => ({}),
  ) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    try {
      return c.redirect(await act(r), 303);
    } catch (err) {
      const message = problem(err);
      if (message === null) throw err;
      return renderDraft(c, r.access, r.me, { ...draftQuery(c), ...onError(r.form) }, message, 400);
    }
  };

  app.post(`${PLANS_PATH}/:thread/draft/events`, (c) =>
    draftEdit(
      c,
      async ({ access, form }) => {
        const result = await addDraftEvent(deps.storage, access, {
          ...readEvent(form),
          now: deps.now(),
        });
        const here = draftPath(access.thread.id);
        if (result.kind === "full") throw new PlanInputError("A plan holds at most 60 events.");
        if (result.kind !== "saved") return threadPath(access.thread.id);
        // A stretch just drawn starts with its end picked up: the next tap says where it ends.
        return `${here}?e=${result.sid}${str(form, "kind") === "days" ? "&grab=end" : ""}`;
      },
      (form) => {
        const day = str(form, "kind") === "days" ? str(form, "from") : str(form, "day");
        return {
          add: DAY.test(day) ? day : null,
          kind: str(form, "kind") === "days" ? "days" : "time",
        };
      },
    ),
  );

  app.post(`${PLANS_PATH}/:thread/draft/events/:sid`, (c) =>
    draftEdit(
      c,
      async ({ access, form }) => {
        const sid = c.req.param("sid");
        const result = await updateDraftEvent(deps.storage, access, {
          ...readEvent(form),
          sid,
          now: deps.now(),
        });
        const here = draftPath(access.thread.id);
        return result.kind === "saved" ? `${here}?e=${sid}` : here;
      },
      () => ({ e: c.req.param("sid") }),
    ),
  );

  app.post(`${PLANS_PATH}/:thread/draft/events/:sid/remove`, (c) =>
    draftEdit(c, async ({ access }) => {
      await removeDraftEvent(deps.storage, access, { sid: c.req.param("sid"), now: deps.now() });
      return draftPath(access.thread.id);
    }),
  );

  app.post(`${PLANS_PATH}/:thread/draft/events/:sid/again`, (c) =>
    draftEdit(c, async ({ access }) => {
      const here = draftPath(access.thread.id);
      const d = (await listPlans(deps.storage, access)).find((p) => p.status === "draft");
      const e = d?.events.find((x) => x.sid === c.req.param("sid"));
      if (e === undefined) return here;
      const later = (k: string) =>
        e.allDay ? addDays(k, 7) : `${addDays(k.slice(0, 10), 7)}${k.slice(10)}`;
      const result = await addDraftEvent(deps.storage, access, {
        title: e.title,
        allDay: e.allDay,
        startLocal: later(e.startLocal),
        endLocal: later(e.endLocal),
        who: e.who,
        now: deps.now(),
      });
      if (result.kind === "full") throw new PlanInputError("A plan holds at most 60 events.");
      return result.kind === "saved" ? `${here}?e=${result.sid}` : here;
    }),
  );

  app.post(`${PLANS_PATH}/:thread/draft/bring/:sid`, (c) =>
    draftEdit(c, async ({ access }) => {
      const result = await bringBack(deps.storage, access, {
        sid: c.req.param("sid"),
        now: deps.now(),
      });
      const here = draftPath(access.thread.id);
      if (result.kind === "full") throw new PlanInputError("A plan holds at most 60 events.");
      return result.kind === "saved" ? `${here}?e=${result.sid}` : here;
    }),
  );

  app.post(`${PLANS_PATH}/:thread/draft/clip`, (c) =>
    draftEdit(
      c,
      async ({ access, form }) => {
        await clipDraft(deps.storage, access, {
          first: str(form, "first"),
          last: str(form, "last"),
          keep: str(form, "keep") !== "0",
          now: deps.now(),
        });
        return draftPath(access.thread.id);
      },
      () => ({ range: true }),
    ),
  );

  app.post(`${PLANS_PATH}/:thread/draft/details`, (c) =>
    draftEdit(c, async ({ access, form }) => {
      const here = draftPath(access.thread.id);
      const saved = await setDraftDetails(deps.storage, access, {
        name: str(form, "name"),
        message: str(form, "message"),
        now: deps.now(),
      });
      if (saved.kind === "no_draft") return threadPath(access.thread.id);
      if (str(form, "after") !== "send") return here;
      const sent = await sendDraft(deps.storage, access, { now: deps.now() });
      if (sent.kind === "empty") throw new PlanInputError("Add an event before sending.");
      return sent.kind === "sent" ? `${planPath(access.thread.id, sent.planId)}?sent=1` : here;
    }),
  );

  app.post(`${PLANS_PATH}/:thread/draft/discard`, async (c) => {
    const r = await posting(c);
    if (r instanceof Response) return r;
    await discardDraft(deps.storage, r.access);
    return c.redirect(threadPath(r.access.thread.id), 303);
  });
}

/**
 * rc46: emailing vote links, as the scheduled pass runs it a minute after the press. The
 * button's checks are made again — the person may have left, the plans may be decided — and
 * the line it returns is what the organizer reads on the thread. rc73: as a reminder, the same
 * only to those who still haven't answered every option on the table.
 */
export function voteLinksRunner(deps: PlanRouteDeps, reminder = false): HeldRunner {
  return async ({ actorId, threadId, now }) => {
    const access =
      threadId === null ? null : await findThreadForMember(deps.storage, threadId, actorId);
    if (access === null) return "You're no longer in this question, so nobody was emailed.";
    const issued = await issueVoteLinks(deps.storage, access, { now, unanswered: reminder });
    if (issued.kind === "forbidden")
      return "You're no longer the organizer here, so nobody was emailed.";
    if (issued.kind === "closed") return "Nothing is being asked any more, so nobody was emailed.";
    if (reminder && issued.links.length + issued.throttled === 0)
      return "Everyone has answered meanwhile, so nobody was emailed.";
    const me = access.members.find((m) => m.personId === access.personId);
    const from = me === undefined ? "Someone" : memberName(me);
    const onTable = (await listPlans(deps.storage, access)).filter((p) => p.status === "on_table");
    let sent = 0;
    let optedOut = 0;
    let failed = 0;
    let capped: MailCapReachedError | null = null;
    for (const link of issued.links) {
      // The mail seam would drop it silently; asked here first, so "sent" is true (rc24), and
      // the link they'll never get is withdrawn like an undelivered one.
      if (
        await isSuppressed(deps.storage, link.email, {
          senderId: access.personId,
          groupId: access.thread.groupId,
        })
      ) {
        // rc51: as the seam would have, a verified plan of two records it.
        await recordUnsentMail(deps.storage, {
          to: link.email,
          senderId: access.personId,
          about: { kind: "thread", id: access.thread.id, what: "vote_link" },
          now,
        });
        await revokeUndeliveredVoteLink(deps.storage, link);
        optedOut += 1;
        continue;
      }
      if (capped === null) {
        try {
          await sendVoteLink(deps.mail, {
            link,
            access,
            from,
            publicBaseUrl: deps.publicBaseUrl,
            onTable,
            reminder,
          });
          sent += 1;
          continue;
        } catch (error) {
          if (error instanceof MailCapReachedError) capped = error;
        }
      }
      // Not delivered: withdraw it, so a retry isn't throttled for someone who never got it.
      await revokeUndeliveredVoteLink(deps.storage, link);
      failed += 1;
    }
    return [
      `Sent to ${sent} ${sent === 1 ? "person" : "people"}.`,
      optedOut === 0
        ? ""
        : `${optedOut} opted out of email from here, so ${optedOut === 1 ? "wasn't" : "weren't"} sent one.`,
      issued.throttled > 0 ? `${issued.throttled} already got a link in the last hour.` : "",
      failed === 0
        ? ""
        : capped === null
          ? `Couldn't send to ${failed} — please try again later.`
          : `Couldn't send to ${failed}. ${cappedText(capped, now, true)}`,
    ]
      .filter((p) => p !== "")
      .join(" ");
  };
}

/**
 * rc46: choosing an option, as the scheduled pass runs it a minute after the press: accept it
 * as the organizer — the button's checks made again — then email everyone the result.
 */
export function chooseRunner(deps: PlanRouteDeps): HeldRunner {
  return async ({ actorId, threadId, args, now }) => {
    const planId = chooseArgs.safeParse(args).data?.planId;
    const access =
      threadId === null || planId === undefined
        ? null
        : await findThreadForMember(deps.storage, threadId, actorId);
    if (access === null || planId === undefined)
      return "You're no longer in this question, so nothing was chosen.";
    const result = await acceptPlan(deps.storage, access, { planId, now, limits: deps.limits });
    if (result.kind === "full") return `${result.why.message} Nothing was chosen.`;
    if (result.kind === "forbidden")
      return "You're no longer the one who decides here, so nothing was chosen.";
    if (result.kind !== "accepted")
      return "That isn't being asked any more, so nothing was chosen.";
    // rc60: an instance without mail tells nobody by email; the plan's page shows the result.
    if (deps.noMail === true) return "Chosen. Everyone asked sees the result here.";
    const mailed = await sendResultMail(deps, access, { planId, how: "chose" });
    return [
      `Chosen. Emailed ${mailed.sent} ${mailed.sent === 1 ? "person" : "people"} the result.`,
      mailed.optedOut === 0
        ? ""
        : `${mailed.optedOut} opted out of email from here, so ${mailed.optedOut === 1 ? "wasn't" : "weren't"} told.`,
      mailed.failed === 0
        ? ""
        : mailed.capped === null
          ? `Couldn't email ${mailed.failed}.`
          : `Couldn't email ${mailed.failed}. ${cappedText(mailed.capped, now, false)}`,
    ]
      .filter((x) => x !== "")
      .join(" ");
  };
}
