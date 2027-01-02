// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import { ZodError, z } from "zod";
import type { StoragePort } from "../../db/port.js";
import { marked } from "../../emoji.js";
import {
  coverOfEvent,
  DEFAULT_EVENT_PICTURES_PER_ACCOUNT,
  DESCRIBED_MAX,
  describeEventCover,
  keepEventCover,
  removeEventCover,
} from "../../events/cover.js";
import {
  busyOf,
  type Dated,
  eventsBetween,
  type InstantOf,
  instants,
  todayIn,
} from "../../events/day-list.js";
import {
  answerRequest,
  askEveryone,
  busyLineSchema,
  type CanonicalEvent,
  canDelete,
  createEvent,
  deleteEvent,
  deletesAlone,
  type EventAccess,
  type EventFieldsInput,
  editEvent,
  eventFieldsSchema,
  findEventForParticipant,
  groupDefaultVerified,
  type HistoryEntry,
  listHistory,
  listVerifiedRequests,
  requestKindSchema,
  setBringing,
  setBusyLine,
  setCancelled,
  setEventRetention,
  setPeopleShown,
  setVerified,
  type TransitionResult,
  type VerifiedRequest,
  withdrawProposal,
} from "../../events/event.js";
import {
  addParticipant,
  answeringShows,
  BUSY_LABEL,
  canSee,
  canSeeField,
  leaveEvent,
  listParticipantChanges,
  listParticipants,
  mayBring,
  maySuggest,
  namesFor,
  othersAfterLeaving,
  type ParticipantView,
  type RemoveResult,
  removeParticipant,
  resolveInvitees,
  SOMEONE,
  seesEveryone,
  setCalendarAs,
  setInCalendar,
  setShowsLine,
  TAKES_PEOPLE,
  titleFor,
  typedOf,
  UnreachableAddressError,
} from "../../events/participation.js";
import { MAX_CANDIDATES, PollInputError, validateCandidates } from "../../events/poll.js";
import {
  type ChangeProposal,
  decideProposal,
  listProposals,
  proposeChange,
  withdrawChange,
} from "../../events/proposal.js";
import {
  type Arrival,
  type Attendance,
  acknowledge,
  actionFor,
  addFeedback,
  answerProposal,
  attendanceSchema,
  issueResponseLinks,
  listRequests,
  listResponses,
  listUnsentReceipts,
  needsAcknowledgment,
  RESPONSE_TOKEN_TTL_MS,
  type ReceiptUnsent,
  revokeUndeliveredLink,
  SIGNED_IN,
  setAttendance,
  setOwnAnswersOnly,
} from "../../events/response.js";
import { MAX_SKIPPED, nextDates, type SeriesDate, setSkipped } from "../../events/skip.js";
import {
  decideSuggestion,
  listSuggestions,
  type Suggestion,
  suggestGuest,
} from "../../events/suggestion.js";
import { isOpen, listTells, mayTell, takeBack, tellOn, toldBy } from "../../events/tell.js";
import { readingOf, readTypedEvent, type TypedEvent } from "../../events/typed.js";
import type { Busy } from "../../feeds/busy.js";
import { calendarNameFor, cancelledBy } from "../../following/going.js";
import { SAVED, saveEvent } from "../../following/saved.js";
import { clashDays, clashes, type OnEvent } from "../../following/whats-on.js";
import type { HeldRunner } from "../../held.js";
import { MailCapReachedError } from "../../mail/capped.js";
import { type MailPort, mailText } from "../../mail/port.js";
import { appearanceIn } from "../../people/appearance.js";
import {
  type CapabilityConfig,
  EVERYTHING,
  hasCapability,
  recentHistory,
  UNAVAILABLE,
  VERIFY_NEEDS_MAIL,
} from "../../people/capability.js";
import {
  type Bringing,
  bringingSchema,
  type CalendarAs,
  calendarAsSchema,
  findGroupForMember,
  type GroupMembership,
  listGroupsFor,
  listMembers,
  type PeopleShown,
  peopleShownSchema,
} from "../../people/group.js";
import {
  givenBySuggester,
  type KnownAddress,
  knownAddresses,
  listKnownPeople,
  type Naming,
  namingOf,
} from "../../people/known.js";
import { type AccountLimits, LimitReachedError, refuseWhenFull } from "../../people/limits.js";
import { findPersonById, type Given, normalizeEmail, type Shown } from "../../people/person.js";
import { PICTURE_REFUSALS } from "../../people/picture-file.js";
import { createPollThread } from "../../plans/plan.js";
import { findThreadForMember, ThreadInputError } from "../../plans/thread.js";
import { dayLabel, shortDay, spanText, whenText } from "../../plans/weeks.js";
import { undoDelete } from "../../privacy/deleting.js";
import { retainDaysSchema } from "../../privacy/retention.js";
import {
  mailTrailOf,
  mailTrailText,
  type StoppedInPair,
  stoppedInPair,
  stoppedLine,
} from "../../privacy/suppression.js";
import { leftAlone } from "../../reconcile/left-alone.js";
import { firstOn, formatRRule, parseRRule, type RRuleSubset } from "../../recurrence.js";
import { ADD_PATH } from "../add-typed.js";
import { bodyLimit } from "../body-limit.js";
import {
  changeWords,
  stamp,
  type TimeAfter,
  together,
  type ValueWords,
  withTimes,
} from "../change-words.js";
import { coverForm, topBand, topOf } from "../cover.js";
import { emojiAssets, emojiBefore, emojiField } from "../emoji-field.js";
import { hoursFrom, hoursReach } from "../hours.js";
import {
  answeringShowsLine,
  BUSY_PATH,
  type CopiedLinks,
  cappedText,
  copiedLink,
  EVENTS_PATH,
  type Html,
  html,
  madeLinksNote,
  NO_COPIES,
  plainLinkBox,
  SHARE_BUTTONS,
  shareBox,
  WHATS_ON_VIEW,
  who,
  ZONE_GUESS,
} from "../layout.js";
import { markOf } from "../mark.js";
import {
  ADDING_NOBODY,
  type Adding,
  addingChips,
  addingRefusal,
  applyPick,
  type Chip,
  carriedFilter,
  chipsRefusal,
  type Levers,
  leversValid,
  NO_LEVERS,
  oneAdd,
  peoplePicker,
  pickerAction,
  readAdding,
  readChips,
  unreadable,
} from "../people-picker.js";
import { pickerAssets } from "../picker.js";
import {
  type AppEnv,
  notVisible,
  page,
  rejectedPage,
  requireSignedIn,
  verifyFormCsrf,
} from "../session.js";
import { backTo, DAY, type Mark, shownOf, shows } from "../views.js";
import { clockLine, type ListClock, timeIn, whenTime } from "../whose-clock.js";
import { saveAppearance } from "./account.js";
import { eventSettingsPage, eventSettingsPath, type SettingsSection } from "./event-settings.js";
import { COVER_BODY_LIMIT, COVERS_FULL, receivedPicture, receivedSmall } from "./picture.js";
// A cycle (plans.ts links back to events), safe: both are read only inside handlers.
import { PLANS_PATH } from "./plans.js";
import {
  requestWhat,
  respondUrl,
  sendEventReceipt,
  sendRequestLink,
  sendResponseLink,
} from "./respond.js";
// The same cycle, and as safe: read only inside a handler.
import { sheetPath } from "./whats-on.js";

// Event pages (MVP-2 slice 2B). Every read goes through findEventForParticipant (no
// IDOR), and every rendering goes through canSee / canSeeField — the single rule for
// what each visibility tier may see — INCLUDING the change history, where a diff of a
// hidden field would leak it (WORKFLOWS US-6).

export { EVENTS_PATH };

/** Why someone is still on an event after an editor asked to take them off it. */
export const NOT_REMOVED: Record<Exclude<RemoveResult["kind"], "removed" | "forbidden">, string> = {
  creator: "Whoever created the event can't be removed from it.",
  last_editor: "Someone has to be able to edit the event; add another editor first.",
  awaited: "The event is waiting for their agreement. Withdraw it instead.",
  not_taking_part: "They aren't taking part.",
  verified:
    "Answers here are verified, so nobody removes anyone else. People can leave by themselves.",
};

export interface EventRouteDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** Always the capped port; response links go out through it. */
  readonly mail: MailPort;
  /** Links are built from this, never the Host header. */
  readonly publicBaseUrl: string;
  /** rc43: who may turn verifying on; absent, everyone may. */
  readonly capabilities?: CapabilityConfig;
  /** rc60: this instance sends no email (AuthDeps.noMail): links are copied, never mailed. */
  readonly noMail?: boolean;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
  /** rc84: how many pictures on top of events an account has uploaded (AuthDeps). */
  readonly eventPicturesPerAccount?: number;
}

/**
 * rc43: the history this viewer sees — the last 90 days, or all of it with `long_history` —
 * and the one line when anything older was hidden. Shared by the event and thread pages.
 */
export function visibleHistory<T extends { readonly at: string }>(
  entries: readonly T[],
  now: string,
  long: boolean,
): { readonly shown: readonly T[]; readonly note: Html | "" } {
  const { shown, hidden } = recentHistory(entries, now, long);
  return {
    shown,
    note: hidden === 0 ? "" : html`<p class="muted">${UNAVAILABLE.long_history}</p>`,
  };
}

/** rc43: whether this viewer sees history older than 90 days. */
export function mayLongHistory(
  deps: { readonly storage: StoragePort; readonly capabilities?: CapabilityConfig },
  personId: string,
): Promise<boolean> {
  return hasCapability(deps.storage, deps.capabilities ?? EVERYTHING, personId, "long_history");
}

/**
 * Why this account may not turn verifying on, or null if it may (anyone may take part in a
 * verified one). rc43: without the `verify` capability; rc60: on an instance with no email.
 */
export async function verifyRefusal(
  deps: {
    readonly storage: StoragePort;
    readonly capabilities?: CapabilityConfig;
    readonly noMail?: boolean;
  },
  personId: string,
): Promise<string | null> {
  if (deps.noMail === true) return VERIFY_NEEDS_MAIL;
  return (await hasCapability(deps.storage, deps.capabilities ?? EVERYTHING, personId, "verify"))
    ? null
    : UNAVAILABLE.verify;
}

/** An event's title at your tier (`canSee`), else its line or "Busy" (rc69, `titleFor`). */
export function titleAt(access: EventAccess): string {
  return titleFor(access.event, access.participation);
}

/**
 * What it is marked with and its name beside that (rc84 E2). Whoever doesn't see its name has
 * neither: "Busy", or its line, and no mark, its group's or its calendar's no more than its own.
 */
export function markedAt(access: EventAccess): {
  readonly emoji: string | null;
  readonly name: string;
} {
  const { event, participation, inheritedEmoji } = access;
  if (!canSee(participation.visibility, "title")) return { emoji: null, name: titleAt(access) };
  return marked({
    name: event.title,
    own: event.emoji,
    sourced: event.followedFrom !== null,
    inherited: inheritedEmoji ?? null,
  });
}

/** Its emoji in its ring, before a line about it; nothing without one: yours has no dot there. */
export function lineMark(access: EventAccess): Html | "" {
  const { emoji } = markedAt(access);
  return emoji === null ? "" : markOf({ emoji, colour: null, off: isOff(access) });
}

/** Cancelled, declined or withdrawn: still in the lists, saying so, but nothing is on then. */
export const isOff = ({ event }: EventAccess): boolean =>
  event.status === "cancelled" || event.status === "declined" || event.status === "withdrawn";

/** Its mark on a day of a calendar (rc72): one that's off is drawn so, and says why in words. */
export function eventMark(access: EventAccess): Mark {
  const { emoji, name } = markedAt(access);
  const mark = { kind: "dot", colour: null, emoji } as const;
  return isOff(access)
    ? { ...mark, name, off: statusText(access) }
    : { ...mark, name: `${name} ${statusText(access)}`.trim() };
}

/**
 * Its title in a list, a link to it: struck through when it's off, which its words say too. The
 * name `beside` its mark is without an emoji the mark has already.
 */
export function titleLink(access: EventAccess, beside = false): Html {
  const title = beside ? markedAt(access).name : titleAt(access);
  return html`<a href="${EVENTS_PATH}/${access.event.id}">${isOff(access) ? html`<s>${title}</s>` : title}</a>${statusBadge(access)}`;
}

/** One of your scheduled events in the days, by name, as a busy time (rc62). */
export interface NamedBusy {
  readonly name: string;
  readonly busy: Busy;
}

/** Your scheduled events in the days, as busy times with their names (rc62). */
export function namedBusy(
  soon: readonly { readonly access: EventAccess; readonly when: Dated }[],
  at: InstantOf = instants(),
) {
  return soon
    .filter((s) => s.access.event.status === "scheduled")
    .map((s): NamedBusy => ({ name: titleAt(s.access), busy: busyOf(s.when, at) }));
}

/** What of yours a followed event clashes with, by name, each once (rc62). */
export function clashNames(e: OnEvent, yours: readonly NamedBusy[]): string[] {
  return [...new Set(yours.filter((b) => clashes(e, [b.busy])).map((b) => b.name))];
}

/**
 * The same for one however far ahead, from all your events (rc76). Only your dates around its own
 * (clashDays) are looked at: a year of every series would be a lot to work out each time.
 */
export function namesNear(e: OnEvent, events: readonly EventAccess[], now: string): string[] {
  const days = clashDays(e, now);
  return days === null ? [] : clashNames(e, namedBusy(eventsBetween(events, days.from, days.to)));
}

/** "Clashes with Board games", or, with nothing of yours to name, "with something of yours". */
export function clashText(names: readonly string[]): string {
  return `Clashes with ${names.length === 0 ? "something of yours" : names.join(", ")}`;
}

/** rc60: where an emailing button would have been pressed, on an instance with no email. */
const NO_MAIL_COPY_INSTEAD =
  "This instance doesn't send email. Copy each person's own link instead, and send it to them.";

/**
 * How an answer arrived, said after it (DESIGN §10 rc42): nothing for a signed-in answer or
 * one from before this was recorded; otherwise the emailed link, or the link someone copied
 * and who. Shown to everyone who sees the answer — attribution is the product (2E).
 */
export function arrivalNote(
  arrival: Arrival | null,
  subjectId: string,
  viewerId: string,
  names: ReadonlyMap<string, string>,
): Html | string {
  if (arrival === null || arrival.via === "session") return "";
  const mine = subjectId === viewerId;
  if (arrival.via === "mailed")
    return html` <span class="muted">· by ${mine ? "your" : "their"} emailed link</span>`;
  if (arrival.via === "shared") return html` <span class="muted">· by a shared link</span>`;
  const by = arrival.by === viewerId ? "you" : (names.get(arrival.by ?? "") ?? "someone");
  return html` <span class="muted">· by the link ${by} copied for ${mine ? "you" : "them"}</span>`;
}

/** Everyone on the event by id, for naming who copied a link (a name is the same to anyone). */
async function namesOn(deps: EventRouteDeps, eventId: string): Promise<Map<string, string>> {
  const people = await listParticipants(deps.storage, eventId, null);
  return new Map(people.map((p) => [p.personId, p.shown.name]));
}
/** A poll's own path, for one made with people by email alone (DESIGN rc15). */
export const POLLS_PATH = "/polls";

/** A group page's answer when the active account isn't in the group (§13 rc18). */
const groupNotVisible = (c: Context<AppEnv>, deps: EventRouteDeps, groupId: string) =>
  notVisible(
    c,
    async (personId) => (await findGroupForMember(deps.storage, groupId, personId)) !== null,
  );

/** An event or poll page's answer when the active account may not see it (§13 rc18). */
const eventNotVisible = (c: Context<AppEnv>, deps: EventRouteDeps, eventId: string) =>
  notVisible(c, async (personId) => {
    const access = await findEventForParticipant(deps.storage, eventId, personId);
    return access !== null && access.participation.visibility !== "HIDDEN";
  });

function notFound(c: Context<AppEnv>): string {
  return page(c, "Not found", html`<h1>Not found</h1><p><a href="/groups">Your groups</a></p>`);
}

/**
 * For mail, where nothing can be worked out: "Thu 20 Oct, 19:00–23:00 · Europe/Prague" (rc73), or
 * "Mon 24 Oct, all day", with no zone of its own. A page has whenTime and one line instead.
 */
export function formatWhen(
  e: Pick<CanonicalEvent, "allDay" | "startLocal" | "endLocal" | "tzid">,
): string {
  return e.allDay || e.tzid === null ? whenText(e) : `${whenText(e)} · ${e.tzid}`;
}

/** "(cancelled)", "(waiting for agreement)", … — empty for an ordinary scheduled event. */
function statusText(access: EventAccess): string {
  const label: Record<string, string> = {
    cancelled: "cancelled",
    declined: "declined",
    withdrawn: "withdrawn",
    proposed: "waiting for agreement",
  };
  const text = label[access.event.status] ?? "";
  return text === "" ? "" : `(${text})`;
}

function statusBadge(access: EventAccess): Html | string {
  const text = statusText(access);
  return text === "" ? "" : html` <span class="muted">${text}</span>`;
}

// --- Series (slice 2E-3) ---------------------------------------------------------------

const UNIT: Record<RRuleSubset["freq"], string> = {
  DAILY: "day",
  WEEKLY: "week",
  MONTHLY: "month",
  YEARLY: "year",
};
const WEEKDAY: Record<string, string> = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
  SU: "Sunday",
};
const ORDINAL: Record<string, string> = {
  "1": "first",
  "2": "second",
  "3": "third",
  "4": "fourth",
  "-1": "last",
  "-2": "second to last",
  "-3": "third to last",
  "-4": "fourth to last",
};

/** "Every 2 weeks on Tuesday, Thursday, until 30 Jun 2102" — a stored rule, in words. */
export function describeRRule(rrule: string): string {
  let rule: RRuleSubset;
  try {
    rule = parseRRule(rrule);
  } catch {
    return "Repeats";
  }
  const n = rule.interval ?? 1;
  const unit = UNIT[rule.freq];
  const days = (rule.byday ?? []).map((entry) => {
    const m = /^(-?\d)?([A-Z]{2})$/.exec(entry);
    const day = WEEKDAY[m?.[2] ?? ""] ?? entry;
    return m?.[1] === undefined ? day : `the ${ORDINAL[m[1]] ?? m[1]} ${day}`;
  });
  return [
    n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`,
    days.length === 0 ? "" : ` on ${days.join(", ")}`,
    rule.count === undefined ? "" : `, ${rule.count} times`,
    rule.until === undefined ? "" : `, until ${shortDay(rule.until)} ${rule.until.slice(0, 4)}`,
  ].join("");
}

/**
 * One line for a list on the clock given, at the viewer's tier; its year too, given `now`, when
 * it isn't this one.
 */
export function eventSummary(
  access: EventAccess,
  clock: ListClock,
  now: string | null = null,
): Html {
  const event = firstOn(access.event);
  // In a list, the day as every other list shows it ("Fri 4 Dec, 19:00–21:00").
  const first = dayLabel(event.startLocal.slice(0, 10));
  const year = event.startLocal.slice(0, 4);
  const when =
    now === null || year === now.slice(0, 4)
      ? whenText(event)
      : whenText(event).replace(first, `${first} ${year}`);
  const repeats = event.rrule === null ? "" : ` · ↻ ${describeRRule(event.rrule)}`;
  return html`${lineMark(access)}${titleLink(access, true)} <span class="muted">· ${timeIn(event, when, clock)}${repeats}</span>`;
}

interface FormValues {
  readonly title: string;
  /** As typed: one emoji, or "" for none. */
  readonly emoji: string;
  readonly description: string;
  readonly location: string;
  readonly allDay: boolean;
  /** datetime-local values, "YYYY-MM-DDTHH:mm". */
  readonly start: string;
  readonly end: string;
  readonly tzid: string;
  /** A rule without its UNTIL ("" = doesn't repeat), and that UNTIL as a date. */
  readonly repeat: string;
  readonly until: string;
}

function repeatValues(rrule: string | null): Pick<FormValues, "repeat" | "until"> {
  if (rrule === null) return { repeat: "", until: "" };
  const { until, ...rest } = parseRRule(rrule);
  return { repeat: formatRRule(rest), until: until?.slice(0, 10) ?? "" };
}

function valuesFrom(event: CanonicalEvent): FormValues {
  // All-day: show the last day inclusively, as people expect.
  const end = event.allDay
    ? `${Temporal.PlainDate.from(event.endLocal).subtract({ days: 1 }).toString()}T00:00`
    : event.endLocal.slice(0, 16);
  return {
    title: event.title,
    emoji: event.emoji ?? "",
    description: event.description ?? "",
    location: event.location ?? "",
    allDay: event.allDay,
    start: event.allDay ? `${event.startLocal}T00:00` : event.startLocal.slice(0, 16),
    end,
    tzid: event.tzid ?? "",
    ...repeatValues(event.rrule),
  };
}

type Vis = EventAccess["participation"]["visibility"];

/**
 * A field the form sent back as it was: a browser sends a textarea's lines ended its own way, and
 * a one-line field without them, which isn't a change anyone made.
 */
function asItWas(typed: string | null, was: string | null, lineEnd: "" | "\n"): string | null {
  const plain = (text: string | null) => (text ?? "").replace(/\r\n?|\n/g, lineEnd).trim();
  return plain(typed) === plain(was) ? was : typed;
}

/**
 * Saving the edit form at the viewer's tier: eventForm doesn't render a field they can't
 * see (an `edit` or `propose` + DETAILS member must not read the notes in a textarea), so
 * it keeps the event's current value rather than being blanked.
 */
function withHidden(fields: EventFieldsInput, access: EventAccess): EventFieldsInput {
  const vis = access.participation.visibility;
  const { event } = access;
  return {
    ...fields,
    title: canSee(vis, "title")
      ? (asItWas(fields.title, event.title, "") ?? fields.title)
      : event.title,
    emoji: canSee(vis, "title") ? fields.emoji : event.emoji,
    location: canSee(vis, "location")
      ? asItWas(fields.location, event.location, "")
      : event.location,
    description: canSee(vis, "description")
      ? asItWas(fields.description, event.description, "\n")
      : event.description,
  };
}

function str(form: Record<string, unknown>, key: string): string {
  const v = form[key];
  return typeof v === "string" ? v : "";
}

function readForm(form: Record<string, unknown>): FormValues {
  return {
    title: str(form, "title"),
    emoji: str(form, "emoji"),
    description: str(form, "description"),
    location: str(form, "location"),
    allDay: form.allDay === "on",
    start: str(form, "start"),
    end: str(form, "end"),
    tzid: str(form, "tzid"),
    repeat: str(form, "repeat"),
    until: str(form, "until"),
  };
}

/** "Until" is the last day: the rule's UNTIL is that day's end, local (§10). */
function toRRuleText(v: FormValues): string | null {
  if (v.repeat === "") return null;
  return v.until === "" ? v.repeat : `${v.repeat};UNTIL=${v.until.replaceAll("-", "")}T235959`;
}

/** Form values → domain input. All-day: date parts, end made EXCLUSIVE (+1 day). */
function toFields(v: FormValues): EventFieldsInput {
  const text = (s: string) => (s.trim() === "" ? null : s);
  const rrule = toRRuleText(v);
  if (v.allDay) {
    const startDate = v.start.slice(0, 10);
    let endExclusive = v.end.slice(0, 10);
    try {
      endExclusive = Temporal.PlainDate.from(endExclusive).add({ days: 1 }).toString();
    } catch {
      // Leave as typed; eventFieldsSchema reports it as an invalid date.
    }
    return {
      title: v.title,
      emoji: v.emoji,
      description: text(v.description),
      location: text(v.location),
      allDay: true,
      startLocal: startDate,
      endLocal: endExclusive,
      tzid: null,
      rrule,
    };
  }
  return {
    title: v.title,
    emoji: v.emoji,
    description: text(v.description),
    location: text(v.location),
    allDay: false,
    startLocal: v.start,
    endLocal: v.end,
    tzid: v.tzid === "" ? null : v.tzid,
    rrule,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ZodError) return error.issues[0]?.message ?? "Please check the form.";
  if (error instanceof PollInputError) return error.message;
  if (error instanceof ThreadInputError) return error.message;
  if (error instanceof UnreachableAddressError) return error.message;
  if (error instanceof LimitReachedError) return error.message;
  return "Please check the form.";
}

export function zoneOptions(): Html {
  const zones =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return html`<datalist id="zones">${zones.map((z) => html`<option value="${z}"></option>`)}</datalist>`;
}

const REPEATS: readonly (readonly [string, string])[] = [
  ["", "Doesn't repeat"],
  ["FREQ=DAILY", "Every day"],
  ["FREQ=WEEKLY", "Every week"],
  ["FREQ=WEEKLY;INTERVAL=2", "Every 2 weeks"],
  ["FREQ=MONTHLY", "Every month"],
  ["FREQ=YEARLY", "Every year"],
];

/**
 * The whole series is edited at once (DESIGN §10 rc13). A rule the presets don't cover
 * — one that came from a calendar — is offered as itself, so saving keeps it.
 */
function repeatInputs(v: FormValues): Html {
  const options: (readonly [string, string])[] = REPEATS.some(([value]) => value === v.repeat)
    ? [...REPEATS]
    : [...REPEATS, [v.repeat, describeRRule(v.repeat)]];
  return html`<p><label>Repeats<br /><select name="repeat">${options.map(
    ([value, label]) =>
      html`<option value="${value}" ${value === v.repeat ? html`selected` : ""}>${label}</option>`,
  )}</select></label>
  <label>until <span class="muted">(optional, the last day)</span> <input type="date" name="until" value="${v.until}" /></label></p>`;
}

function eventForm(
  action: string,
  csrf: string,
  v: FormValues,
  extra: Html | string,
  error: string | null,
  submit: string,
  vis: Vis = "FULL",
  /** Who it's for: after the what and when, before the button (a new event only). */
  people: Html | string = "",
  /** The event being edited, whose own time the picker doesn't count as busy (rc41). */
  editing: Pick<CanonicalEvent, "id" | "rrule"> | null = null,
): Html {
  return html`${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${action}" data-picker="event" data-busy="${BUSY_PATH}"${editing === null ? "" : html` data-busy-except="${editing.id}"`}>
  <input type="hidden" name="csrf" value="${csrf}" />
  ${extra}
  ${canSee(vis, "title") ? html`<p><label>Title<br /><input name="title" required maxlength="200" value="${v.title}" style="width:100%" /></label></p>${emojiField(v.emoji)}` : ""}
  ${canSee(vis, "location") ? html`<p><label>Where<br /><input name="location" maxlength="500" value="${v.location}" style="width:100%" /></label></p>` : ""}
  <div data-picker-plain>
  <p><label><input type="checkbox" name="allDay" ${v.allDay ? html`checked` : ""} /> All day</label></p>
  <p><label>Starts<br /><input type="datetime-local" name="start" required value="${v.start}" /></label></p>
  <p><label>Ends <span class="muted">(for all-day events: the last day)</span><br /><input type="datetime-local" name="end" required value="${v.end}" /></label></p>
  </div>
  <p><label>Time zone<br /><input id="tzid" name="tzid" list="zones" value="${v.tzid}" placeholder="Europe/Prague" /></label></p>
  ${zoneOptions()}
  <div class="mine-only">${repeatInputs(v)}</div>
  ${canSee(vis, "description") ? html`<p><label>Notes <span class="muted">(only people who see full details see these)</span><br /><textarea name="description" rows="4" style="width:100%">${v.description}</textarea></label></p>` : ""}
  ${people}
  <p><button type="submit">${submit}</button>${editing === null || editing.rrule === null ? "" : html` <span class="muted">Changes every date.</span>`}</p>
</form>
${ZONE_GUESS}
${emojiAssets()}
${pickerAssets()}`;
}

type Request = "accept" | "ack";
const REQUESTS: readonly Request[] = ["accept", "ack"];
const REQUEST_LABEL: Record<Request, string> = { accept: "must agree", ack: "please acknowledge" };

/**
 * On create: who must agree and who should acknowledge (DESIGN §10 rc13). One select
 * per fellow member; field names carry the person id, validated against the group by
 * createEvent itself.
 */
async function requestsFieldset(
  deps: EventRouteDeps,
  membership: GroupMembership,
  meId: string,
  chosen: ReadonlyMap<string, Request>,
): Promise<Html | string> {
  const others = (await listMembers(deps.storage, membership)).filter((m) => m.personId !== meId);
  if (others.length === 0) return "";
  return html`<fieldset style="margin-bottom:1em"><legend>Ask people <span class="muted">(optional)</span></legend>
<p class="muted">If anyone must agree, the event waits — and only they and you see it — until all of them do. "Please acknowledge" never holds it up.</p>
${others.map(
  (m) => html`<p><label>${who(m.shown)}
  <select name="req_${m.personId}">
    <option value="">—</option>
    ${REQUESTS.map((r) => html`<option value="${r}" ${chosen.get(m.personId) === r ? html`selected` : ""}>${REQUEST_LABEL[r]}</option>`)}
  </select></label></p>`,
)}
</fieldset>`;
}

function readRequests(form: Record<string, unknown>): Map<string, Request> {
  const requests = new Map<string, Request>();
  for (const [key, value] of Object.entries(form)) {
    const id = /^req_([0-9a-f-]{36})$/.exec(key)?.[1];
    if (id !== undefined && (value === "accept" || value === "ack")) requests.set(id, value);
  }
  return requests;
}

// --- Where a new event goes: your calendar, or What's on alone (DESIGN §10 rc78) --------

/** Yours, in your calendar; or a maybe in What's on that only you see, as from /save (rc61). */
type Goes = "calendar" | "whats-on";

const goesOf = (value: unknown): Goes => (value === "whats-on" ? value : "calendar");

/** The New event form as What's on opens it: the same form, with the other choice made. */
export const NEW_IN_WHATS_ON = `${EVENTS_PATH}/new?to=whats-on`;

/** What a new event's form holds beside its fields. */
interface NewEventForm {
  readonly goes: Goes;
  readonly values: FormValues;
  readonly people: PickerState;
  readonly asks: ReadonlyMap<string, Request>;
  readonly verified: boolean;
  readonly peopleShown: PeopleShown;
}

/** What is filled in that an event just in What's on can't have, in words; empty when nothing. */
function mineOnly(form: Omit<NewEventForm, "goes" | "asks">): string[] {
  return [
    form.values.repeat === "" ? "" : "repeat",
    form.people.chips.length === 0 ? "" : "have people",
    form.verified ? "be verified" : "",
    form.peopleShown === "everyone" ? "" : "say who sees who's coming",
  ].filter((t) => t !== "");
}

/** Why it can't be just in What's on yet, or null. Said, never dropped. */
function mineOnlyRefusal(form: Omit<NewEventForm, "goes" | "asks">): string | null {
  const cannot = mineOnly(form);
  if (cannot.length === 0) return null;
  const last = cannot.at(-1) ?? "";
  const list = cannot.length === 1 ? last : `${cannot.slice(0, -1).join(", ")} or ${last}`;
  return `An event just in What's on can't ${list}. Take that out, or choose In my calendar.`;
}

/**
 * The choice, first in the form. What an event just in What's on can't have is out of the way
 * while that is chosen, by style alone, so with no script too; but anything already filled in
 * there stays in view, as the POST will refuse it.
 */
function goesFieldset(form: NewEventForm): Html {
  const choice = (value: Goes, label: string, about: string) =>
    html`<p><label><input type="radio" name="to" value="${value}"${form.goes === value ? html` checked` : ""} /> ${label}</label><br /><span class="muted">${about}</span></p>`;
  return html`<style>
  .goes { border: 0; margin: 0; padding: 0; }
  .goes > legend { padding: 0; font-weight: 600; }
  .goes > p { margin: 8px 0; }
${
  mineOnly(form).length > 0
    ? ""
    : html`  form:has([name=to][value=whats-on]:checked) .mine-only:not(:has(:invalid)) { display: none; }
`
}</style><fieldset class="goes"><legend>Save it</legend>
${choice("calendar", "In my calendar", "An event of yours: it can repeat, and have people.")}
${choice("whats-on", "Just in What's on", "Something you might go to. Only you see it, it isn't in your calendar, and it can't repeat or have people.")}
</fieldset>`;
}

// --- People named on a new event, by email (DESIGN rc15) -------------------------------

/** People on one form, at most: enough for a small group, and the most one form takes. */
const PEOPLE_ROWS = 20;

interface PickerState {
  readonly chips: readonly Chip[];
  readonly filter: string | null;
}

const NO_PEOPLE: PickerState = { chips: [], filter: null };

/** The group's other members: in through the group, so never suggested again. */
async function othersInGroup(
  deps: EventRouteDeps,
  membership: GroupMembership | null,
  meId: string,
) {
  return membership === null
    ? []
    : (await listMembers(deps.storage, membership)).filter((m) => m.personId !== meId);
}

/** The people picker (rc48) on a new event or poll: the group it is for as a chip, if any. */
async function pickerFor(
  deps: EventRouteDeps,
  meId: string,
  membership: GroupMembership | null,
  state: PickerState,
  levers: Levers,
  lead: string,
): Promise<Html> {
  const members = await othersInGroup(deps, membership, meId);
  return peoplePicker({
    chips: state.chips,
    known: await listKnownPeople(deps.storage, meId),
    levers,
    filter: state.filter,
    lead,
    group:
      membership === null
        ? null
        : { name: membership.group.name, members: members.map((m) => m.shown.name) },
    exclude: new Set(members.map((m) => m.personId)),
  });
}

/** A picker button pressed (rc48), or null: the chips it leaves. Nothing is created by it. */
async function picked(
  deps: EventRouteDeps,
  form: Record<string, unknown>,
  meId: string,
  chips: readonly Chip[],
  exclude: readonly string[],
): Promise<PickerState | null> {
  const action = pickerAction(form);
  if (action === null) return null;
  return applyPick({
    chips,
    action,
    known: await listKnownPeople(deps.storage, meId),
    max: PEOPLE_ROWS,
    filter: carriedFilter(form),
    exclude: new Set(exclude),
  });
}

/** Why the chips can't be sent yet, or null. */
async function peopleRefusal(
  deps: EventRouteDeps,
  meId: string,
  chips: readonly Chip[],
): Promise<string | null> {
  return chipsRefusal(chips, await listKnownPeople(deps.storage, meId));
}

/** How someone chosen is named until they answer: as typed, or as they are known (rc62, rc82). */
function typedAs(chip: Chip, known: KnownAddress | undefined): { readonly typed?: Given } {
  if (chip.kind === "email") return { typed: { name: chip.name === "" ? null : chip.name } };
  return known?.typed === undefined ? {} : { typed: known.typed };
}

/**
 * rc82: what naming these people counts, and why they can't all be named today, if they can't:
 * told before the first of them is, so the form comes back whole.
 */
async function namingFor(
  deps: Pick<EventRouteDeps, "storage" | "now" | "limits">,
  meId: string,
  chips: readonly Chip[],
  addresses: ReadonlyMap<string, KnownAddress>,
): Promise<{ readonly one: Naming["one"]; readonly full: string | null }> {
  const emails = chips.flatMap((c) =>
    c.kind === "email" ? c.value : (addresses.get(c.value)?.email ?? []),
  );
  const by = { personId: meId, now: deps.now(), limits: deps.limits };
  const naming = await namingOf(deps.storage, by, emails);
  try {
    await refuseWhenFull(deps.storage, naming.all);
    return { one: naming.one, full: null };
  } catch (error) {
    if (!(error instanceof LimitReachedError)) throw error;
    return { one: naming.one, full: error.message };
  }
}

/**
 * The chips' people, created if new, and what each was asked. Call once the form is otherwise
 * valid. A person chosen from the suggestions is checked again here: only someone you still
 * share a group, event or thread with is found, and their address is used for mail alone.
 */
async function invitees(
  deps: EventRouteDeps,
  meId: string,
  chips: readonly Chip[],
  from: { readonly senderId: string; readonly groupId: string | null },
) {
  const addresses = await knownAddresses(
    deps.storage,
    meId,
    chips.filter((c) => c.kind === "person").map((c) => c.value),
  );
  const rows = chips.map((c) => {
    const known = addresses.get(c.value);
    const email = c.kind === "email" ? c.value : known?.email;
    if (email === undefined)
      throw new PollInputError(
        "Someone chosen is no longer someone you share a group, event or question with: remove them first.",
      );
    return {
      email,
      editTier: c.editTier,
      visibility: c.visibility,
      ask: c.ask,
      // rc62: a typed address, with the name given beside it; someone picked was not typed, and
      // keeps the name given them where they are known only by that (rc82).
      ...typedAs(c, known),
    };
  });
  const by = { personId: meId, now: deps.now(), limits: deps.limits };
  const naming = await namingOf(
    deps.storage,
    by,
    rows.map((r) => r.email),
  );
  const people = await resolveInvitees(deps.storage, rows, {
    now: deps.now(),
    from,
    naming: naming.all,
  });
  const asked = new Map<string, Request>();
  for (const row of rows) {
    const person = people.find((p) => p.email === normalizeEmail(row.email));
    if (person !== undefined && row.ask !== "") asked.set(person.personId, row.ask);
  }
  return { people, asked };
}

const leadAlone = (noMail: boolean) =>
  noMail
    ? "Who is it for? They can answer from a link you copy for them, with no account."
    : "Who is it for? Creating it emails nobody: from its page you can email everyone a link to answer, with no account.";
const leadFor = (m: GroupMembership) =>
  `Everyone in ${m.group.name} takes part, on their usual terms. Add anyone else here.`;
const pollAlone = (noMail: boolean) =>
  `Who are you finding a time with? Add them here and they answer from ${noMail ? "a link you copy for them" : "an emailed link"}, no account needed — or leave this empty and share one link in your group chat.`;
const pollLeadFor = (m: GroupMembership) =>
  `Everyone in ${m.group.name} who sees the group's events is asked; anyone who sees only busy time gets the result. Add anyone else here.`;

const EMPTY: FormValues = {
  title: "",
  emoji: "",
  description: "",
  location: "",
  allDay: false,
  start: "",
  end: "",
  tzid: "",
  repeat: "",
  until: "",
};

/**
 * What was typed beside Add (rc79), as the form's values: on the day picked, all day with no
 * time in it. With no day picked, a time is on today, for the form to have something to change.
 */
function typedValues(
  typed: TypedEvent,
  day: string | null,
  today: string,
  tzid: string,
): FormValues {
  const { title, times } = typed;
  const values = { ...EMPTY, title, emoji: typed.emoji ?? "", tzid };
  if (times === null)
    return day === null
      ? values
      : { ...values, allDay: true, start: `${day}T00:00`, end: `${day}T00:00` };
  const midnight = Temporal.PlainDate.from(day ?? today).toPlainDateTime();
  const at = (minutes: number) => midnight.add({ minutes }).toString().slice(0, 16);
  return { ...values, start: at(times.from), end: at(times.to) };
}

/**
 * Your events' calendar on `day`, in the weeks or month it was picked in, `m`; or in its hours, at
 * the days they showed, when it was picked there (rc79).
 */
function calendarOn(day: string, m: string, mine: boolean, asked: string): string {
  const from = hoursFrom(asked);
  if (from !== null) {
    const { first, last } = hoursReach(from);
    const there = day >= first && day <= last ? from : day;
    return `/?${mine ? "show=mine&" : ""}view=calendar&hours=${there}`;
  }
  const shown = shows(m) ? shownOf(m) : null;
  const here = shown !== null && day >= shown.start.toString() && day <= shown.end.toString();
  return `/?${mine ? "show=mine&" : ""}view=calendar&m=${here ? m : day}&day=${day}#cal-day`;
}

// --- Attendance & notes (slice 2D) -------------------------------------------------

const ATTENDANCE_LABEL: Record<Attendance, string> = {
  going: "Going",
  maybe: "Maybe",
  not_going: "Can't make it",
};

/**
 * Attendance and notes, at the viewer's tier. Who said what is participant-list
 * information: names and everyone's notes for tiers that see participants; counts
 * plus your OWN notes for everyone else. In parts, as the page puts who's coming between
 * them (rc73); `sendLinks` emails everyone on it their link, for its editors.
 */
async function responsesSection(
  deps: EventRouteDeps,
  access: EventAccess,
  csrf: string,
  /** rc51: the other of two stopped this mail, so it isn't offered; Copy link is instead. */
  stopped: StoppedInPair | null,
  /** rc69: whom this viewer may see named; the counts are everyone's. */
  named: (personId: string) => boolean,
): Promise<{
  readonly coming: Html | string;
  readonly notes: Html;
  readonly sendLinks: Html | "";
}> {
  const { event, participation } = access;
  const names = canSee(participation.visibility, "participants");
  const responses = await listResponses(deps.storage, access);
  const arrivalNames = await namesOn(deps, event.id);
  const via = (arrival: Arrival | null, subjectId: string) =>
    arrivalNote(arrival, subjectId, participation.personId, arrivalNames);
  const count = (a: Attendance) => responses.attendance.filter((r) => r.attendance === a).length;
  const notes = names
    ? responses.feedback.filter((f) => named(f.personId))
    : responses.feedback.filter((f) => f.personId === participation.personId);
  const answered = responses.attendance.filter((r) => named(r.personId));
  const scheduled = event.status === "scheduled";
  const open = scheduled || event.status === "proposed";

  const shows = answeringShowsLine(await answeringShows(deps.storage, access));
  const attendanceForm = scheduled
    ? html`<form method="post" action="${EVENTS_PATH}/${event.id}/attendance">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p>${attendanceSchema.options.map(
    (a) =>
      html`<label style="margin-right:.8em"><input type="radio" name="attendance" value="${a}" ${participation.attendance === a ? html`checked` : ""} /> ${ATTENDANCE_LABEL[a]}</label>`,
  )} <button type="submit">Save</button></p>${shows}
</form>`
    : "";
  const tally = scheduled
    ? html`<p class="muted">${count("going")} going · ${count("maybe")} maybe · ${count("not_going")} can't make it</p>${
        names && answered.length > 0
          ? html`<ul>${answered.map((r) => html`<li>${who(r.shown)}: ${ATTENDANCE_LABEL[r.attendance]}${via(r.arrival, r.personId)}</li>`)}</ul>`
          : ""
      }`
    : "";
  const noteForm = open
    ? html`<form method="post" action="${EVENTS_PATH}/${event.id}/feedback">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><label>Add a note <span class="muted">(e.g. "might be late")</span><br /><textarea name="note" rows="2" maxlength="500" style="width:100%"></textarea></label></p>
  <p><button type="submit">Add note</button></p>
</form>`
    : "";
  const action = actionFor(access);
  const sendLinks =
    // rc60: with no email, each person's own link is copied from Taking part instead.
    participation.editTier === "edit" && action !== null && stopped === null && deps.noMail !== true
      ? html`<form method="post" action="${EVENTS_PATH}/${event.id}/links">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><button type="submit">${action === "attend" ? "Email everyone a link to say if they're coming" : "Email a link to agree or decline"}</button>
  <span class="muted">No account needed to answer.</span></p>
</form>`
      : "";
  const coming = scheduled ? html`<h2>Are you coming?</h2>${attendanceForm}${tally}` : "";
  const notesPart = html`<h2>Notes</h2>
${notes.length === 0 ? html`<p class="muted">No notes yet.</p>` : html`<ul>${notes.map((n) => html`<li><span class="muted">${stamp(n.at, event.tzid)}</span> · ${who(n.shown)}: <span style="white-space:pre-wrap">${n.body}</span>${via(n.arrival, n.personId)}</li>`)}</ul>`}
${noteForm}`;
  return { coming, notes: notesPart, sendLinks };
}

// --- Agreement & acknowledgment (slice 2E-1) -----------------------------------------

const GIVEN_STATES: ReadonlySet<string> = new Set(["accepted", "declined", "acknowledged"]);
const STATE_LABEL: Record<string, string> = {
  pending: "not answered yet",
  accepted: "agreed ✓",
  declined: "declined",
  acknowledged: "seen ✓",
  reack: "asked to look again",
};

function button(
  eventId: string,
  path: string,
  csrf: string,
  label: string,
  fields: Record<string, string> = {},
  /** Beside the button, on its line. */
  note: Html | string = "",
): Html {
  return html`<form method="post" action="${EVENTS_PATH}/${eventId}/${path}" style="display:inline-block;margin:0 .5em .5em 0">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}" />`)}
  <button type="submit">${label}</button>${note}
</form>`;
}

/** rc79 E2: deleting in one step, for an event nobody else is on. Home then offers Undo. */
export function deleteButton(event: CanonicalEvent, csrf: string): Html {
  const every = event.rrule === null ? "" : html` <span class="muted">Deletes every date.</span>`;
  return button(event.id, "delete", csrf, "Delete the event", {}, every);
}

/**
 * What this person is asked to do, who stands where (names only for tiers that see
 * participants — their own line always); and, apart, as the page puts them by Edit (rc73),
 * the organizer's lifecycle buttons.
 */
async function requestsSection(
  deps: EventRouteDeps,
  access: EventAccess,
  csrf: string,
  /** rc69: whom this viewer may see named. */
  named: (personId: string) => boolean,
  /** rc79 E2: nobody else is on it, so there is nobody to cancel it for: it is deleted. */
  only: boolean,
): Promise<{ readonly asked: Html; readonly organizer: readonly Html[] }> {
  const { event, participation } = access;
  const me = participation.personId;
  const names = canSee(participation.visibility, "participants");
  const requests = (await listRequests(deps.storage, access)).filter(
    (r) => (names && named(r.personId)) || r.personId === me,
  );
  const namesById = await namesOn(deps, event.id);

  const mine: Html[] = [];
  const shows = answeringShowsLine(await answeringShows(deps.storage, access));
  if (event.status === "proposed" && participation.responseKind === "accept") {
    mine.push(html`<p><strong>You're asked to agree to this.</strong></p>${shows}
${button(event.id, "answer", csrf, "Agree", { answer: "accept" })}${button(event.id, "answer", csrf, "Decline", { answer: "decline" })}`);
  }
  if (needsAcknowledgment(access)) {
    const again = participation.responseState === "reack";
    mine.push(html`<p><strong>${again ? "This changed since you last saw it — please look again." : "You're asked to acknowledge this."}</strong></p>${shows}
${button(event.id, "acknowledge", csrf, again ? "I've seen the change" : "Seen it")}`);
  }
  const organizer: Html[] = [];
  if (event.status === "proposed" && event.ownerId === me) {
    organizer.push(button(event.id, "withdraw", csrf, "Withdraw it"));
  }
  if (participation.editTier === "edit" && event.status === "scheduled" && !only) {
    const every = event.rrule === null ? "" : html` <span class="muted">Cancels every date.</span>`;
    organizer.push(button(event.id, "cancel", csrf, "Cancel the event", {}, every));
  }
  if (participation.editTier === "edit" && event.status === "cancelled") {
    organizer.push(button(event.id, "restore", csrf, "Restore the event"));
  }
  if (only) organizer.push(deleteButton(event, csrf));
  const list =
    requests.length === 0
      ? ""
      : html`<h2>Asked</h2><ul>${requests.map(
          (r) =>
            html`<li>${who(r.shown)}: ${REQUEST_LABEL[r.kind]} — ${STATE_LABEL[r.state] ?? r.state}${
              r.at === null ? "" : html` <span class="muted">${stamp(r.at, event.tzid)}</span>`
            }${
              // Only on an answer they gave: "asked to look again" is ours, not theirs.
              GIVEN_STATES.has(r.state) ? arrivalNote(r.arrival, r.personId, me, namesById) : ""
            }</li>`,
        )}</ul>`;
  return { asked: html`${mine}${list}`, organizer };
}

interface PollFormValues extends FormValues {
  readonly slots: readonly { readonly start: string; readonly end: string }[];
  /** rc42: a verified poll. */
  readonly verified: boolean;
}

const POLL_ROWS = 5;

function readPollForm(form: Record<string, unknown>): PollFormValues {
  const slots = Array.from({ length: MAX_CANDIDATES }, (_, i) => ({
    start: str(form, `start_${i}`),
    end: str(form, `end_${i}`),
  }));
  return { ...readForm(form), slots, verified: form.verified === "on" };
}

function pollForm(
  action: string,
  csrf: string,
  v: PollFormValues,
  error: string | null,
  people: Html | string = "",
): Html {
  const shown = Math.max(POLL_ROWS, v.slots.filter((s) => s.start !== "" || s.end !== "").length);
  const slots = Array.from(
    { length: Math.min(shown, MAX_CANDIDATES) },
    (_, i) => v.slots[i] ?? { start: "", end: "" },
  );
  return html`${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${action}" data-picker="poll" data-max="${MAX_CANDIDATES}" data-busy="${BUSY_PATH}">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><label>What<br /><input name="title" required maxlength="200" value="${v.title}" style="width:100%" /></label></p>
  ${emojiField(v.emoji)}
  <p><label>Where<br /><input name="location" maxlength="500" value="${v.location}" style="width:100%" /></label></p>
  <p><label>Time zone<br /><input id="tzid" name="tzid" list="zones" value="${v.tzid}" placeholder="Europe/Prague" /></label></p>
  ${zoneOptions()}
  <h2>Times</h2>
  <div data-picker-plain>
  <p><label><input type="checkbox" name="allDay" ${v.allDay ? html`checked` : ""} /> All day</label></p>
  <p class="muted">One time asks who's in; a few let people choose. Leave the rows you don't need empty. For whole days, "ends" is the last day.</p>
  ${slots.map(
    (
      slot,
      i,
    ) => html`<p><label>Starts <input type="datetime-local" name="start_${i}" value="${slot.start}" /></label>
  <label>Ends <input type="datetime-local" name="end_${i}" value="${slot.end}" /></label></p>`,
  )}
  </div>
  <p><label>Notes <span class="muted">(everyone asked sees these)</span><br /><textarea name="description" rows="3" style="width:100%">${v.description}</textarea></label></p>
  ${people}
  <p><button type="submit">Ask</button></p>
</form>
${ZONE_GUESS}
${emojiAssets()}
${pickerAssets()}`;
}

/** Poll form → domain input: shared fields once, a time pair per filled row. */
/**
 * The event form's fields as the server reads them, before validation. Exported for
 * the client–server agreement properties (DESIGN §9 rc17): whatever the picker writes
 * into the plain fields must survive exactly this.
 */
export function eventInputFromForm(form: Record<string, unknown>): EventFieldsInput {
  return toFields(readForm(form));
}

/** The poll form's fields as the server reads them, before validation (as above). */
export function pollInputFromForm(form: Record<string, unknown>) {
  return toPollInput(readPollForm(form));
}

function toPollInput(v: PollFormValues) {
  const filled = v.slots.filter((s) => s.start !== "" || s.end !== "");
  const times = filled.map((s) => {
    const f = toFields({ ...v, start: s.start, end: s.end });
    return { startLocal: f.startLocal, endLocal: f.endLocal };
  });
  const base = toFields({ ...v, start: "", end: "" });
  return {
    fields: {
      title: base.title,
      emoji: base.emoji,
      description: base.description,
      location: base.location,
      allDay: base.allDay,
      tzid: base.tzid,
    },
    candidates: times,
  };
}

function editHeading(proposing: boolean): Html {
  return proposing
    ? html`<h1>Propose a change</h1>
<p class="muted">Nothing changes yet: someone who can edit this event will accept it or turn it down.</p>`
    : html`<h1>Edit event</h1>`;
}

/** An event's own settings in the history, in the words of the forms that set them (rc73). */
export const VALUE_WORDS: ValueWords = {
  rrule: describeRRule,
  guestList: (v) => {
    const shown = peopleShownSchema.safeParse(v);
    return shown.success ? PEOPLE_SHOWN_WORDS[shown.data].toLowerCase() : "something else";
  },
  bringing: (v) => {
    const bringing = bringingSchema.safeParse(v);
    return bringing.success ? BRINGING_WORDS[bringing.data].toLowerCase() : "something else";
  },
};

/** What a proposal would do, as list items, minus every field this tier can't see. */
function changeList(event: CanonicalEvent, vis: Vis, change: HistoryEntry["change"]): Html {
  const seen = Object.entries(change).filter(([field]) => canSeeField(vis, field));
  return html`<ul>${changeWords(Object.fromEntries(seen), event, VALUE_WORDS, "would").map(
    (w) => html`<li>${w}</li>`,
  )}</ul>`;
}

const OUTCOME: Record<Exclude<ChangeProposal["status"], "pending" | "withdrawn">, string> = {
  accepted: "was accepted",
  rejected: "was turned down",
  superseded: "wasn't decided before the event changed — propose it again if it still matters",
};

/**
 * Change proposals (slice 2E-2): editors decide what is pending; a proposer sees what
 * became of theirs, so a rejection or a supersede is never silent. Nobody else sees any.
 */
async function proposalsSection(
  deps: EventRouteDeps,
  access: EventAccess,
  csrf: string,
): Promise<Html | string> {
  const { event, participation } = access;
  const vis = participation.visibility;
  const { pending, mine } = await listProposals(deps.storage, access);
  const forEditor = pending.map(
    (p) => html`<li><strong>${who(p.proposer)}</strong> proposes:
${p.change === null ? "" : changeList(event, vis, p.change)}
${button(event.id, "proposal", csrf, "Accept", { proposal: p.id, decision: "accept" })}${button(event.id, "proposal", csrf, "Reject", { proposal: p.id, decision: "reject" })}</li>`,
  );
  let own: Html | string = "";
  if (mine !== null) {
    const { status } = mine;
    if (status === "pending") {
      own = html`<p>You proposed a change — waiting for someone who can edit to accept it.</p>
${mine.change === null ? "" : changeList(event, vis, mine.change)}
${button(event.id, "proposal/withdraw", csrf, "Withdraw my change", { proposal: mine.id })}`;
    } else if (status !== "withdrawn") {
      const by =
        status === "superseded" || mine.decidedBy === null ? "" : ` by ${mine.decidedBy.name}`;
      own = html`<p class="muted">Your change ${OUTCOME[status]}${by}.</p>`;
    }
  }
  if (forEditor.length === 0 && own === "") return "";
  return html`<h2>Proposed changes</h2>${forEditor.length === 0 ? "" : html`<ul>${forEditor}</ul>`}${own}`;
}

/** How many of a series' next dates are shown, and how many more are folded under them. */
const NEXT_DATES = 5;
const LATER_DATES = 20;

const NOT_SKIPPED = {
  invalid: ["That isn't a date of this event to come.", 400],
  closed: ["This changed while you were looking — here it is as it stands now.", 409],
  full: [`${MAX_SKIPPED} dates of this are skipped already, the most there can be.`, 409],
} as const;

/** One date of a series in its list (rc79): its editors skip it or put it back. */
function seriesDate(event: CanonicalEvent, d: SeriesDate, editor: boolean): Html {
  const when = whenTime({ ...d, allDay: event.allDay, tzid: event.tzid });
  const said = d.skipped ? html`<span class="muted"><s>${when}</s> · skipped</span>` : when;
  if (!editor) return html`<li>${said}</li>`;
  const [name, does] = d.skipped ? ["back", "Put back"] : ["skip", "Skip"];
  return html`<li id="d${d.day}" style="display:flex;justify-content:space-between;align-items:center;gap:16px"><span>${said}</span><button type="submit" name="${name}" value="${d.day}" style="flex:none">${does}<span class="wd-sr"> ${dayLabel(d.day)}</span></button></li>`;
}

/**
 * How a series repeats and its next dates — time, so every tier that sees the event. Everyone
 * sees which are skipped; whoever may change the event skips them here (rc79).
 */
function seriesSection(access: EventAccess, now: string, csrf: string): Html | string {
  const { event, participation } = access;
  if (event.rrule === null) return "";
  const repeats = html`<p>↻ ${describeRRule(event.rrule)}</p>`;
  const dates = event.status === "scheduled" ? nextDates(event, now, NEXT_DATES + LATER_DATES) : [];
  if (dates.length === 0) return repeats;
  let on = 0;
  const first = dates.filter((d) => on < NEXT_DATES && (d.skipped || ++on > 0));
  const later = dates.slice(first.length);
  const editor = participation.editTier === "edit";
  const list = (some: readonly SeriesDate[]) =>
    html`<ul>${some.map((d) => seriesDate(event, d, editor))}</ul>`;
  const lists = html`<p class="muted">Next:</p>${list(first)}${
    later.length === 0 ? "" : html`<details><summary>Later dates</summary>${list(later)}</details>`
  }`;
  return html`${repeats}${
    editor
      ? html`<form method="post" action="${EVENTS_PATH}/${event.id}/dates"><input type="hidden" name="csrf" value="${csrf}" />${lists}</form>`
      : lists
  }`;
}

/**
 * rc73: once it is cancelled on an instance that sends no email, its editors read that nobody
 * was told, with a line to paste in the chat. Not when nobody else is on it.
 */
function tellCancelled(access: EventAccess, alone: boolean): Html | string {
  const { event, participation } = access;
  if (event.status !== "cancelled" || participation.editTier !== "edit" || alone) return "";
  const title = titleAt(access);
  const line =
    event.rrule === null
      ? `${title} on ${spanText([event])} is cancelled`
      : `${title}, ${describeRRule(event.rrule).replace(/^./, (c) => c.toLowerCase())}, is cancelled`;
  return html`<section id="tell-cancelled"><p>Nobody has been told: this instance doesn't send email. A line for the people on it:</p>
${shareBox("Message to paste", line)}${SHARE_BUTTONS}</section>`;
}

/** rc42: the line every page of a verified event carries, under its title. */
export function verifiedLine(event: CanonicalEvent): Html | string {
  return event.verifiedAt === null
    ? ""
    : html`<p class="wd-verified"><strong>Answers here are verified:</strong> each person's own email, or signed in.</p>`;
}

/** rc42: why a receipt didn't go out, in the history's words. */
const UNSENT_WHY: Record<ReceiptUnsent, string> = {
  suppressed: "their address takes no mail from here",
  capped: "the email limit was reached",
  failed: "the email could not be sent",
};

/**
 * rc42: what everyone on a verified event is being asked to agree to, and your answer to it.
 * Shown to everyone who sees the event; asking is on its settings page (rc73).
 */
function requestSection(
  access: EventAccess,
  requests: readonly VerifiedRequest[],
  csrf: string,
): Html | string {
  const { event, participation } = access;
  const open = requests.find((r) => r.outcome === null);
  if (open !== undefined) {
    const mine = open.answers.find((a) => a.personId === participation.personId);
    return html`<section class="wd-agree" id="agree"><h2>Everyone agrees?</h2>
<p><strong>${open.askedBy === null ? "Someone" : who(open.askedBy)}</strong> asks everyone on it to agree to <strong>${requestWhat(open.kind, open.retainDays)}</strong>. It happens only if everyone says yes; one "no", or not answering by ${stamp(open.expiresAt, event.tzid)}, keeps it as it is.</p>
<p class="muted">Yes so far: ${open.answers
      .filter((a) => a.answer === "yes")
      .map((a) => a.shown.name)
      .join(", ")}. Waiting for: ${open.waitingFor.map((w) => w.shown.name).join(", ")}.</p>
${
  mine === undefined || mine.answer === "yes"
    ? html`<form method="post" action="${EVENTS_PATH}/${event.id}/agree">
  <input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="request" value="${open.id}" />
  <p>${mine === undefined ? "" : html`<span class="muted">You said yes. </span>`}<button type="submit" name="answer" value="yes">Yes, I agree</button> <button type="submit" name="answer" value="no">No</button></p>
</form>`
    : ""
}</section>`;
  }
  return "";
}

/** rc42: a request's steps, for the history. */
function requestHistory(
  requests: readonly VerifiedRequest[],
  tzid: string | null,
): { at: string; entry: Html }[] {
  const at = (s: string) => html`<span class="muted">${stamp(s, tzid)}</span> · `;
  return requests.flatMap((r) => {
    const what = requestWhat(r.kind, r.retainDays);
    const steps = [
      {
        at: r.askedAt,
        entry: html`${at(r.askedAt)}${r.askedBy === null ? "someone" : who(r.askedBy)} asked everyone to agree to ${what}`,
      },
      ...r.answers
        .filter((a) => a.personId !== r.askedById)
        .map((a) => ({
          at: a.at,
          entry: html`${at(a.at)}${who(a.shown)} said ${a.answer} to ${what} <span class="muted">· ${a.via === "session" ? "signed in" : "by their emailed link"}</span>`,
        })),
    ];
    if (r.outcome !== null && r.closedAt !== null)
      steps.push({
        at: r.closedAt,
        entry: html`${at(r.closedAt)}${
          r.outcome === "agreed"
            ? `Everyone agreed to ${what}.`
            : r.outcome === "refused"
              ? `Not everyone agreed to ${what}, so it stays as it is.`
              : `Not everyone answered in 14 days, so it stays as it is.`
        }`,
      });
    return steps;
  });
}

/** rc42: why a verified event isn't deleted for good by one editor. */
function verifiedKeeps(eventId: string): Html {
  return html`<h1>Answers here are verified</h1>
<p>So it stays as the record until everyone on it agrees to remove it: you can ask them from <a href="${eventSettingsPath(eventId, "verifying")}">its settings</a>. You can cancel it, and you can leave it.</p>
<p><a href="${EVENTS_PATH}/${eventId}">← Back</a></p>`;
}

/**
 * rc42: on a new event, poll or plan, whether it is verified; fixed when its group's
 * organizers say so. A poll or plan verified has no shared link, so no guests.
 */
export function verifiedField(
  checked: boolean,
  groupDefault: boolean,
  what: "event" | "poll" | "plan" = "event",
  /** Why this account may not turn verifying on (verifyRefusal); if so, the box shows disabled. */
  refusal: string | null = null,
): Html {
  const these = what === "event" ? "Events" : "Questions";
  if (groupDefault)
    return html`<p class="muted">${these} from this group are verified: answers count only from each person's own email, or signed in. Everyone on it sees your email address from the start, and each other person's once they answer.</p>`;
  if (refusal !== null)
    return html`<p><label><input type="checkbox" name="verified" disabled /> Verified: answers count only from each person's own email, or signed in</label><br />
  <span class="muted">${refusal}</span></p>`;
  return html`<p><label><input type="checkbox" name="verified"${checked ? html` checked` : ""} /> Verified: answers count only from each person's own email, or signed in</label><br />
  <span class="muted">Everyone on it sees your email address from the start, and each other person's once they answer. Nobody can remove anyone else.${what === "event" ? "" : " It can't be shared by a link."}</span></p>`;
}

/** The page's one Add form (rc73) as it is drawn: what is in it, and what its POST did. */
interface AddForm {
  readonly adding: Adding;
  readonly said: { readonly text: string; readonly refused: boolean } | null;
  /** rc69: links for the people a guest just brought, with no mail to send them: shown once. */
  readonly brought: Html | string;
}

const NOT_ADDING: AddForm = { adding: ADDING_NOBODY, said: null, brought: "" };

/** Whom this viewer sees on the event (rc69, rc70), whatever they are doing on it. */
async function seenOn(storage: StoragePort, access: EventAccess): Promise<ReadonlySet<string>> {
  const { event, participation } = access;
  const everyone = await listParticipants(storage, event.id, participation.personId);
  const named = namesFor(access, everyone, await toldBy(storage, event.id, participation.personId));
  return new Set(everyone.map((p) => p.personId).filter(named));
}

/**
 * One Add (rc73): an editor's Add, or a guest's Bring someone or Suggest someone (rc69), never
 * two of them. Null for whoever adds nobody. What its POST did is said here, where it returns.
 */
async function addSection(
  deps: EventRouteDeps,
  access: EventAccess,
  /** Whom this viewer sees on it: nobody else is left out of the picker, which would name them. */
  people: readonly ParticipantView[],
  form: AddForm,
  csrf: string,
): Promise<Html | null> {
  const { event, participation } = access;
  const way =
    participation.editTier === "edit"
      ? TAKES_PEOPLE.has(event.status) && people.length > 0
        ? "add"
        : null
      : maySuggest(event, participation)
        ? "suggest"
        : mayBring(event, participation)
          ? "bring"
          : null;
  if (way === null) return null;
  const noMail = deps.noMail === true;
  // Until it's agreed, someone added is asked nothing, so nothing is sent (issueResponseLinks).
  const mails = !noMail && actionFor(access) === "attend";
  const words = {
    add: {
      lead: noMail
        ? "Each can answer by a link you copy for them, no account needed."
        : mails
          ? "Each gets an email with a link to answer, no account needed."
          : "Nobody is emailed until it's agreed.",
      button: mails ? "Add and email them a link" : "Add them",
      note: "",
    },
    bring: {
      lead: noMail
        ? "You'll get a link to send them; they answer with it, no account needed."
        : mails
          ? "Each gets an email with a link to answer, no account needed."
          : "Nobody is emailed until it's agreed.",
      button: mails ? "Bring them and email them a link" : "Bring them",
      note: "They see what you see of it, and can't change it.",
    },
    suggest: {
      lead: "The organizers decide whether to invite them.",
      button: "Suggest them",
      note: "Nobody you suggest hears of it unless the organizers invite them.",
    },
  }[way];
  const { adding, said } = form;
  const heading =
    way === "bring"
      ? html`<h2 id="bring">Bring someone</h2>`
      : way === "suggest"
        ? html`<h2 id="suggest">Suggest someone</h2>`
        : "";
  return html`${heading}
<form method="post" action="${EVENTS_PATH}/${event.id}/${way === "suggest" ? "suggestions" : "people"}#${way}"${way === "add" ? html` id="add"` : ""}>
  <input type="hidden" name="csrf" value="${csrf}" />
  ${said === null ? "" : html`<p class="${said.refused ? "error" : "notice"}">${said.text}</p>`}
  ${oneAdd({
    adding,
    known: await listKnownPeople(deps.storage, participation.personId),
    exclude: new Set(people.map((p) => p.personId)),
    terms: way === "add",
    ...words,
    marked: unreadable(adding).length > 0,
  })}
</form>${form.brought}`;
}

/** One edit in the trail, already filtered to the fields this viewer may see. */
function historyEntry(
  h: HistoryEntry & {
    readonly fields: [string, HistoryEntry["change"][string]][];
    readonly after: TimeAfter;
  },
  /** rc59: the followed calendars that changed it, by actor, as this viewer follows them. */
  calendars: ReadonlyMap<string, string | null>,
  /** rc73: the event's zone, which its history is told in. */
  tzid: string | null,
): Html {
  const words = together(changeWords(Object.fromEntries(h.fields), h.after, VALUE_WORDS));
  // rc59: a change from where it was gone to, followed while it was still the source's.
  if (calendars.has(h.actorId))
    return html`<span class="muted">${stamp(h.at, tzid)}</span> · changed it in ${calendars.get(h.actorId) ?? "its calendar"}: ${words}`;
  return html`<span class="muted">${stamp(h.at, tzid)}</span> · ${h.actor === null ? "someone" : who(h.actor)} ${
    h.revision === 1
      ? "created it"
      : h.proposedBy !== null
        ? `accepted ${h.proposedBy.name}'s change: ${words}`
        : h.source === "inbound_sync"
          ? `changed it in Google: ${words}` // rc53: taken in from their calendar
          : words
  }`;
}

/**
 * Who takes part. An `edit` participant also adds people by email and removes them
 * (DESIGN rc15): never the creator, and never someone a proposal still waits on.
 */
function peopleSection(
  access: EventAccess,
  people: readonly ParticipantView[],
  csrf: string,
  /** The form that adds more (rc73), for an editor while it takes people. */
  add: Html | string,
  /** rc51: the other of two who stopped this viewer's email, and this page's plain link. */
  stopped: { readonly who: StoppedInPair; readonly url: string } | null,
  /** rc60: this instance sends no email, so a link is only ever copied. */
  noMail: boolean,
  /** rc62: links this very request made, each shown once in its row, and what it says of them. */
  copied: CopiedLinks,
  /** rc69: how many more are on it than this viewer may see named. */
  unnamed: number,
  /** rc70: who told this viewer they're coming. */
  told: ReadonlySet<string> = new Set(),
): Html {
  const { event } = access;
  const editing = access.participation.editTier === "edit";
  const removable = (p: ParticipantView) =>
    editing &&
    // rc42: on a verified event people leave by themselves; nobody removes another.
    event.verifiedAt === null &&
    p.personId !== event.ownerId &&
    !(event.status === "proposed" && p.responseKind === "accept");
  // Their own answer link, to send in a chat instead of by email (rc36).
  const copyable = (p: ParticipantView) =>
    editing &&
    event.verifiedAt === null &&
    actionFor(access) !== null &&
    p.personId !== access.participation.personId &&
    p.visibility !== "HIDDEN";
  // rc42: someone who takes answers only from their own email has no link to copy.
  const linkable = people.filter((p) => copyable(p) && !p.ownAnswersOnly);
  const linkForm = (path: string, person: string | null, label: string) =>
    html`<form method="post" action="${EVENTS_PATH}/${event.id}/people/${path}#people" style="display:inline"><input type="hidden" name="csrf" value="${csrf}" />${person === null ? "" : html`<input type="hidden" name="person" value="${person}" />`}<button type="submit">${label}</button></form>`;
  const copiedIn = (p: ParticipantView) => {
    const url = copied.urls.get(p.personId);
    return url === undefined
      ? ""
      : copiedLink(p.shown.name, url, RESPONSE_TOKEN_TTL_MS / (24 * 60 * 60 * 1000));
  };
  const stoppedShown = stopped !== null && people.some((p) => p.personId === stopped.who.personId);
  return html`<h2 id="people">Taking part</h2><ul>${people.map(
    (p) =>
      html`<li>${who(p.shown)}${p.editTier === "edit" ? html` <span class="muted">· can edit</span>` : ""}${told.has(p.personId) ? html` <span class="muted">· told you</span>` : ""}${
        editing && p.visibility === "BUSY" && event.busyLine !== null
          ? html` <span class="muted">· sees “${p.showsLine ? event.busyLine : BUSY_LABEL}”</span> <form method="post" action="${EVENTS_PATH}/${event.id}/people/line#people" style="display:inline"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="person" value="${p.personId}" /><input type="hidden" name="shows" value="${p.showsLine ? "0" : "1"}" /><button type="submit">${p.showsLine ? "Show Busy" : "Show the line"}</button></form>`
          : ""
      }${
        removable(p)
          ? html` <form method="post" action="${EVENTS_PATH}/${event.id}/people/remove" style="display:inline"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="person" value="${p.personId}" /><button type="submit">Remove</button></form>`
          : ""
      }${
        copyable(p) && p.ownAnswersOnly
          ? html` <span class="muted">· ${noMail ? "answers only signed in" : "takes answers only from their own email"}</span>`
          : copyable(p)
            ? html` ${linkForm("link", p.personId, "Copy their link")}`
            : ""
      }${copiedIn(p)}${
        stopped !== null && stopped.who.personId === p.personId
          ? html`<br /><span class="attn">${stoppedLine(p.shown.name, stopped.who)}</span>
${plainLinkBox(p.shown.name, stopped.url)}`
          : ""
      }</li>`,
  )}</ul>${
    unnamed === 0
      ? ""
      : html`<p class="muted">And ${unnamed} more on it. ${
          event.peopleShown === "answered"
            ? "You'll see who once you say Going or Maybe."
            : "Only its organizers see who."
        }</p>`
  }${copied.note === null ? "" : html`<p class="notice">${copied.note}</p>`}${linkable.length > 1 ? html`<p>${linkForm("links", null, "Make links for everyone without one")} <span class="muted small">A link already made keeps working.</span></p>` : ""}${copied.urls.size > 0 || stoppedShown ? SHARE_BUTTONS : ""}
${add}`;
}

const PEOPLE_SHOWN_WORDS: Record<PeopleShown, string> = {
  everyone: "Everyone on it",
  answered: "Those who answered Going or Maybe",
  editors: "Only its organizers",
};

/** The three choices of who sees who's coming (rc69), as radios named `people_shown`. */
export function peopleShownChoices(current: PeopleShown): Html {
  return html`${peopleShownSchema.options.map(
    (v) =>
      html`<p><label><input type="radio" name="people_shown" value="${v}"${current === v ? html` checked` : ""} /> ${PEOPLE_SHOWN_WORDS[v]}</label></p>`,
  )}<p class="muted">Its organizers always see everyone. Everyone sees its organizers, and how many are coming.</p>`;
}

/** On the new-event form, folded: it is rarely changed (rc69, as rc63 folds the Ask page's). */
function peopleShownFolded(current: PeopleShown): Html {
  return html`<details${current === "everyone" ? "" : html` open`}><summary>Who sees who's coming: ${PEOPLE_SHOWN_WORDS[current].toLowerCase()}</summary>
${peopleShownChoices(current)}
</details>`;
}

/** How an editor reads a suggestion: a name, or the address the guest typed with none. */
const suggestedName = (s: Suggestion): string => s.name ?? (s.picked ? "Someone" : s.email);

/**
 * Guests' suggestions (rc69 V6), for the event's editors only: who suggested whom, and Invite or
 * No thanks. Nothing here is mailed or put in Needs you: an editor looks when they want to.
 */
async function suggestionsSection(
  deps: EventRouteDeps,
  access: EventAccess,
  everyoneOn: readonly ParticipantView[],
  csrf: string,
): Promise<Html | string> {
  const waiting = await listSuggestions(deps.storage, access);
  if (waiting.length === 0) return "";
  const nameOf = new Map(everyoneOn.map((p) => [p.personId, p.shown.name]));
  const decide = (id: string, path: "invite" | "decline", label: string) =>
    html`<form method="post" action="${EVENTS_PATH}/${access.event.id}/suggestions/${path}#suggestions" style="display:inline"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="suggestion" value="${id}" /><button type="submit">${label}</button></form>`;
  return html`<h2 id="suggestions">Suggested</h2>
<ul>${waiting.map(
    (s) =>
      html`<li>${nameOf.get(s.suggestedBy) ?? "Someone"} suggests <strong>${suggestedName(s)}</strong>${s.name === null || s.picked ? "" : html` <span class="muted">· ${s.email}</span>`} ${decide(s.id, "invite", "Invite")} ${decide(s.id, "decline", "No thanks")}</li>`,
  )}</ul>
<p class="muted">They hear nothing until you invite them, and nothing at all if you don't.</p>`;
}

/**
 * Who reads your answer (DESIGN §10 rc70): your tells on this event, each with Take back, and
 * telling more — everyone on it, or people on it you can see. Shown once you've answered Going
 * or Maybe, and while you have tells to take back.
 */
async function tellSection(
  deps: EventRouteDeps,
  access: EventAccess,
  visible: readonly ParticipantView[],
  csrf: string,
): Promise<Html | string> {
  const tells = await listTells(deps.storage, access);
  const may = mayTell(access) && TAKES_PEOPLE.has(access.event.status);
  if (!may && tells.length === 0) return "";
  const me = access.participation.personId;
  // rc70: an open event is told to people you know and your groups; any other to people on it.
  const open = isOpen(access.event);
  const candidates = open
    ? (await listKnownPeople(deps.storage, me)).map((k) => ({
        personId: k.personId,
        name: k.shown.name,
      }))
    : visible.map((p) => ({ personId: p.personId, name: p.shown.name }));
  const groups = open ? await listGroupsFor(deps.storage, me) : [];
  const nameOf = new Map([
    ...candidates.map((p): [string, string] => [p.personId, p.name]),
    ...groups.map((g): [string, string] => [g.id, g.name]),
  ]);
  const toldPeople = new Set(tells.flatMap((t) => (t.readerId === null ? [] : [t.readerId])));
  const toldGroups = new Set(tells.flatMap((t) => (t.groupId === null ? [] : [t.groupId])));
  const toldEveryone = open || tells.some((t) => t.kind === "event");
  const others = candidates.filter((p) => p.personId !== me && !toldPeople.has(p.personId));
  const otherGroups = groups.filter((g) => !toldGroups.has(g.id));
  const back = (id: string) =>
    html`<form method="post" action="${EVENTS_PATH}/${access.event.id}/tell/back#tell" style="display:inline"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="tell" value="${id}" /><button type="submit">Take back</button></form>`;
  return html`<h2 id="tell">Who reads your answer</h2>
<p class="muted">${open ? "Only you are on it: whoever you tell sees it in What's on, with you going." : "Besides its organizers, and its guests as it shows them."} Nothing else of yours, only that you're coming; and only for as long as you are.</p>
${
  tells.length === 0
    ? ""
    : html`<ul>${tells.map(
        (t) =>
          html`<li>${t.kind === "event" ? "Everyone on it" : (nameOf.get(t.readerId ?? t.groupId ?? "") ?? "Someone")} ${back(t.id)}</li>`,
      )}</ul>`
}${
  may && (!toldEveryone || others.length > 0 || otherGroups.length > 0)
    ? html`<form method="post" action="${EVENTS_PATH}/${access.event.id}/tell#tell">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${toldEveryone ? "" : html`<p><label><input type="checkbox" name="everyone" value="1" /> Everyone on it</label></p>`}
  ${otherGroups.map((g) => html`<p><label><input type="checkbox" name="group" value="${g.id}" /> ${g.name} <span class="muted">· the group</span></label></p>`)}
  ${others.map((p) => html`<p><label><input type="checkbox" name="person" value="${p.personId}" /> ${p.name}</label></p>`)}
  <p><button type="submit">Tell…</button></p>
</form>`
    : ""
}`;
}

export const BRINGING_WORDS: Record<Bringing, string> = {
  anyone: "Anyone coming may bring someone",
  suggest: "Guests suggest, the organizers invite",
  off: "Only its organizers add people",
};

/** An event Google refused for a day (rc79), to the person whose calendar it is. */
const LEFT_ALONE = {
  missing: html`This isn't in your Google calendar: Google refused it for a day. It's tried again when the event changes.`,
  old: html`Your Google calendar shows this as it was before: Google refused the change for a day. It's tried again when the event changes.`,
  still: html`This is still in your Google calendar: Google refused to remove it for a day. You can delete it there yourself.`,
} as const;

/**
 * An event's page, for what people come to it for (rc73): what and when, what it asks of you,
 * whether you're coming, who is, and its notes. Its settings are a page of their own.
 */
async function eventPage(
  c: Context<AppEnv>,
  deps: EventRouteDeps,
  access: EventAccess,
  csrf: string,
  notice: string | null = null,
  /** Its one Add form (rc73), when the page is drawn again by its POST. */
  adding: AddForm = NOT_ADDING,
  /** rc62: answer links just made, shown once in their rows. */
  copied: CopiedLinks = NO_COPIES,
  /** rc84: why the picture sent for its top was refused. */
  refused: { readonly why: string; readonly described: string } | null = null,
): Promise<string> {
  const { event, participation } = access;
  const vis = participation.visibility;
  const see = (part: Parameters<typeof canSee>[1]) => canSee(vis, part);
  // Its own emoji, or its group's or its calendar's; the band has it, and then the name hasn't.
  const mark = markedAt(access);
  const [everyoneOn, top] = await Promise.all([
    see("participants") ? listParticipants(deps.storage, event.id, participation.personId) : [],
    // rc84: who sees only Busy isn't shown that there is anything.
    see("title") ? topOf(deps.storage, event.id, participation.personId) : null,
  ]);
  // rc69: who sees who's coming. A tier that sees people sees everyone, or — on an event that
  // shows its guest list only to those who answered, or only to its editors — its editors and
  // themselves; anyone else is "someone", and only counted. A tier that sees no people keeps
  // rc13's rule: the history names its authors to everyone.
  // rc70: whose answers this viewer reads because they told them, whatever the guest list.
  const told = see("participants")
    ? await toldBy(deps.storage, event.id, participation.personId)
    : new Set<string>();
  const named = see("participants") ? namesFor(access, everyoneOn, told) : () => true;
  const people = everyoneOn.filter((p) => named(p.personId));
  const unnamed = everyoneOn.length - people.length;
  const shownIf = (personId: string, shown: Shown): Shown => (named(personId) ? shown : SOMEONE);
  const edits = withTimes(event, await listHistory(deps.storage, access))
    .map((entry) => ({
      ...entry,
      actor: entry.actor === null ? null : shownIf(entry.actorId, entry.actor),
      proposedBy:
        entry.proposedBy === null || entry.proposedById === null
          ? entry.proposedBy
          : shownIf(entry.proposedById, entry.proposedBy),
    }))
    .map((entry) => ({
      ...entry,
      // The integrity rule applied to history: drop every field this tier can't see.
      fields: Object.entries(entry.change).filter(([field]) => canSeeField(vis, field)),
    }))
    .filter((entry) => entry.fields.length > 0);
  // Who was added and removed names people: only for a tier that sees them.
  const peopleChanges = see("participants")
    ? (await listParticipantChanges(deps.storage, access)).map((h) => ({
        ...h,
        person: shownIf(h.personId, h.person),
        actor: shownIf(h.actorId, h.actor),
      }))
    : [];
  const unsent = see("participants")
    ? (await listUnsentReceipts(deps.storage, access)).map((u) => ({
        ...u,
        shown: shownIf(u.personId, u.shown),
      }))
    : [];
  // rc51: in a verified event of two, mail that stopped and started again, to everyone on it.
  const trail = see("participants")
    ? (await mailTrailOf(deps.storage, { kind: "event", id: event.id })).filter((t) =>
        named(t.personId),
      )
    : [];
  const nameOf = new Map(people.map((p) => [p.personId, p.shown.name]));
  // rc51: in a verified event of two, whether the other stopped this viewer's email.
  const stopped = see("participants")
    ? await stoppedInPair(deps.storage, { kind: "event", id: event.id }, participation.personId)
    : null;
  const requests = (await listVerifiedRequests(deps.storage, access, deps.now())).map((r) => ({
    ...r,
    askedBy:
      r.askedBy === null || r.askedById === null ? r.askedBy : shownIf(r.askedById, r.askedBy),
    answers: r.answers.map((a) => ({ ...a, shown: shownIf(a.personId, a.shown) })),
    waitingFor: r.waitingFor.map((w) => ({ ...w, shown: shownIf(w.personId, w.shown) })),
  }));
  // rc59: an event gone to from a followed calendar — the calendar's changes in its history, by
  // the name this viewer follows it under, and whether it cancelled the event.
  const calendars = new Map<string, string | null>();
  for (const h of edits) {
    if (!h.actorId.startsWith("calendar:") || calendars.has(h.actorId)) continue;
    const name = await calendarNameFor(
      deps.storage,
      participation.personId,
      h.actorId.slice("calendar:".length),
    );
    calendars.set(h.actorId, name);
  }
  const cancelledFrom =
    event.status === "cancelled"
      ? null
      : await cancelledBy(deps.storage, participation.personId, event.id);
  // One attributed trail, newest first (DESIGN rc15): edits and people changes together.
  const history = [
    ...edits.map((h) => ({ at: h.at, entry: historyEntry(h, calendars, event.tzid) })),
    // rc42: a receipt that didn't go out is in the history, for everyone who sees it.
    ...unsent.map((u) => ({
      at: u.at,
      entry: html`<span class="muted">${stamp(u.at, event.tzid)}</span> · No receipt went to ${who(u.shown)} for their answer: ${UNSENT_WHY[u.reason]}`,
    })),
    ...requestHistory(requests, event.tzid),
    ...trail.map((t) => ({
      at: t.at,
      entry: html`<span class="muted">${stamp(t.at, event.tzid)}</span> · ${mailTrailText(t, nameOf.get(t.personId) ?? "Someone who has left")}`,
    })),
    ...peopleChanges.map((h) => ({
      at: h.at,
      entry: html`<span class="muted">${stamp(h.at, event.tzid)}</span> · ${
        h.actorId === h.personId
          ? html`${who(h.person)} ${h.action === "added" ? "joined" : "left"}`
          : html`${who(h.actor)} ${h.action === "added" ? "added" : "removed"} ${who(h.person)}`
      }`,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const recent = visibleHistory(
    history,
    deps.now(),
    await mayLongHistory(deps, participation.personId),
  );
  const only = await deletesAlone(deps.storage, access);
  const { asked, organizer } = await requestsSection(deps, access, csrf, named, only);
  const answers = await responsesSection(deps, access, csrf, stopped, named);
  const add = await addSection(deps, access, people, adding, csrf);
  const change =
    participation.editTier === "edit" &&
    (event.status === "scheduled" || event.status === "cancelled")
      ? "Edit"
      : participation.editTier === "propose" && event.status === "scheduled"
        ? "Propose a change"
        : null;
  // rc79: Google refused it for a day, so it is left as it is there until it changes.
  const alone = await leftAlone(deps.storage, event.id, participation.personId);
  // rc75: on a wide screen the event beside its people, then its notes beside its history; one
  // after another below that, and with nobody to show. The parts are plain blocks, in rc73's order.
  const [two, part, end] =
    people.length === 0
      ? ["", "", ""]
      : [html`<div class="wd-two wd-roomy"><div>`, html`</div><div>`, html`</div></div>`];

  return page(
    c,
    titleFor(event, participation),
    html`<p>${event.groupId === null ? html`<a href="${backTo("/", c.req.header("referer"))}">← Your events</a>` : html`<a href="${backTo(`/groups/${event.groupId}`, c.req.header("referer"))}">← Back to the group</a>`}</p>
${top === null ? "" : topBand(top, mark.emoji)}<h1>${top?.cover == null ? mark.name : html`${emojiBefore(mark.emoji, event.title)}${titleFor(event, participation)}`}${statusBadge(access)}</h1>
${verifiedLine(event)}
${notice === null ? "" : html`<p class="error">${notice}</p>`}
${add !== null || adding.said === null ? "" : html`<p class="error">${adding.said.text}</p>`}
${
  cancelledFrom === null
    ? ""
    : html`<p class="attn">${cancelledFrom} cancelled this. It's still yours: ${only ? "delete" : "cancel or delete"} it if you're not going.</p>`
}
${alone === null ? "" : html`<p class="attn">${LEFT_ALONE[alone]}</p>`}
${two}<p>${whenTime(firstOn(event))}</p>${clockLine([event])}
${seriesSection(access, deps.now(), csrf)}
${see("location") && event.location !== null ? html`<p>📍 ${event.location}</p>` : ""}
${see("description") && event.description !== null ? html`<p style="white-space:pre-wrap">${event.description}</p>` : ""}
${deps.noMail === true ? tellCancelled(access, see("participants") && everyoneOn.length < 2) : ""}
${asked}
${await proposalsSection(deps, access, csrf)}
${requestSection(access, requests, csrf)}
${answers.coming}${part}
${people.length === 0 ? "" : peopleSection(access, people, csrf, participation.editTier === "edit" ? (add ?? "") : "", stopped === null ? null : { who: stopped, url: new URL(`${EVENTS_PATH}/${event.id}`, deps.publicBaseUrl).toString() }, deps.noMail === true, copied, unnamed, told)}
${answers.sendLinks}
${await suggestionsSection(deps, access, everyoneOn, csrf)}
${participation.editTier === "edit" ? "" : (add ?? "")}
${await tellSection(deps, access, people, csrf)}${part}
${answers.notes}
<div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 16px">
${change === null ? "" : html`<a href="${EVENTS_PATH}/${event.id}/edit">${change}</a>`}
${organizer}
<a href="${eventSettingsPath(event.id)}">Settings</a>
</div>${change === "Edit" && top !== null ? coverForm({ event, cover: top.cover, csrf, refused }) : ""}${part}
<h2>History</h2>
<ul>${recent.shown.map((h) => html`<li>${h.entry}</li>`)}</ul>${recent.note}
${only ? "" : html`<p class="muted"><a href="${EVENTS_PATH}/${event.id}/leave">Leave this event</a></p>`}${end}`,
  );
}

/**
 * rc69 (DESIGN §10 *In my calendar as*): how events go into your own feed and Google calendar —
 * as they are, as a line, or Busy — for one event or as a group's default. Shared by the event's
 * settings and the group page. `group` is the event's group's default, offered as the first choice;
 * null where there is none to follow (a group page, or an event of no group of yours).
 */
export function calendarAsChoices(input: {
  readonly current: CalendarAs | null;
  readonly line: string | null;
  /** The line's placeholder: on an event, what it shows without one of yours (its line, or Busy). */
  readonly fallback: string;
  readonly group: { readonly as: CalendarAs | null; readonly line: string | null } | null;
}): Html {
  const checked = input.current ?? (input.group === null ? "as_is" : "");
  const choice = (value: CalendarAs | "", label: Html | string) =>
    html`<p><label><input type="radio" name="as" value="${value}"${checked === value ? html` checked` : ""} /> ${label}</label></p>`;
  const groupWords = (g: { readonly as: CalendarAs | null; readonly line: string | null }) =>
    g.as === "busy" ? "Busy" : g.as === "line" ? `“${g.line ?? input.fallback}”` : "as it is";
  return html`${input.group === null ? "" : choice("", `As for the group: ${groupWords(input.group)}`)}
  ${choice("as_is", "As it is")}
  ${choice("line", html`A line: <input name="line" maxlength="200" value="${input.line ?? ""}" placeholder="${input.fallback}" aria-label="Your line" />`)}
  ${choice("busy", "Busy")}`;
}

/** How the event's people see this person: mail names them this way, never by address. */
async function nameIn(storage: StoragePort, access: EventAccess, personId: string) {
  const a = await appearanceIn(storage, { kind: "event", id: access.event.id }, personId);
  return a?.shown.name ?? "Someone";
}

export function registerEventRoutes(app: Hono<AppEnv>, deps: EventRouteDeps): void {
  /** The new-event page, for a group (its members included) or for people by email alone. */
  const newEventPage = async (
    c: Context<AppEnv>,
    csrf: string,
    meId: string,
    membership: GroupMembership | null,
    form: NewEventForm,
    error: string | null,
    note: Html | string = "",
  ) =>
    page(
      c,
      "New event",
      membership === null
        ? html`<p>${form.goes === "whats-on" ? html`<a href="${WHATS_ON_VIEW}">← What's on</a>` : html`<a href="/">← Your events</a>`}</p>
<h1>New event</h1>
${note}${eventForm(EVENTS_PATH, csrf, form.values, goesFieldset(form), error, "Create event", "FULL", html`<div class="mine-only">${await pickerFor(deps, meId, null, form.people, { terms: true, asking: true }, leadAlone(deps.noMail === true))}${verifiedField(form.verified, false, "event", await verifyRefusal(deps, meId))}${peopleShownFolded(form.peopleShown)}</div>`)}`
        : html`<p><a href="/groups/${membership.group.id}">← ${membership.group.name}</a></p>
<h1>New event for ${membership.group.name}</h1>
${eventForm(`/groups/${membership.group.id}/events`, csrf, form.values, "", error, "Create event", "FULL", html`${await requestsFieldset(deps, membership, meId, form.asks)}${await pickerFor(deps, meId, membership, form.people, { terms: true, asking: true }, leadFor(membership))}${verifiedField(form.verified, await groupDefaultVerified(deps.storage, membership.group.id), "event", await verifyRefusal(deps, meId))}${peopleShownFolded(form.peopleShown)}`)}`,
    );

  const createEventFrom = async (c: Context<AppEnv>, groupId: string | null) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership =
      groupId === null ? null : await findGroupForMember(deps.storage, groupId, me.personId);
    if (groupId !== null && membership === null) return c.html(notFound(c), 404);
    // A group's event is the group's: its form has no such choice.
    const goes = membership === null ? goesOf(form.to) : "calendar";
    const values = readForm(form);
    const asks = readRequests(form);
    const chips = readChips(form, PEOPLE_ROWS);
    const verified = form.verified === "on";
    const shown = peopleShownSchema.safeParse(form.people_shown ?? "everyone");
    const peopleShown = shown.success ? shown.data : "everyone";
    const again = async (
      error: string | null,
      status: 200 | 400 | 403 = 400,
      people: PickerState = { chips, filter: carriedFilter(form) },
    ) =>
      c.html(
        await newEventPage(
          c,
          me.csrfToken,
          me.personId,
          membership,
          { goes, values, people, asks, verified, peopleShown },
          error,
        ),
        status,
      );
    // A picker button (rc48): the form again with its chips; nothing is created.
    const others = (await othersInGroup(deps, membership, me.personId)).map((m) => m.personId);
    const pick = await picked(deps, form, me.personId, chips, others);
    if (pick !== null) return again(null, 200, pick);
    if (!leversValid(form, false)) return again("Choose what each person can change and see.");
    if (!shown.success) return again("Choose who sees who's coming.");
    if (goes === "whats-on") {
      const people = { chips, filter: null };
      const cannot = mineOnlyRefusal({ values, people, verified, peopleShown });
      if (cannot !== null) return again(cannot);
      try {
        const uid = await saveEvent(deps.storage, {
          personId: me.personId,
          event: { ...toFields(values), url: null },
          now: deps.now(),
        });
        if (uid === null) return again("It's over already, so What's on wouldn't show it.");
        return c.redirect(`${sheetPath({ calendarId: SAVED, uid })}&saved=1`, 303);
      } catch (error) {
        if (!(error instanceof ZodError)) throw error;
        return again(errorMessage(error));
      }
    }
    const refusal = await peopleRefusal(deps, me.personId, chips);
    if (refusal !== null) return again(refusal);
    // rc43: a group's default verifies it whatever the creator holds; asking to needs `verify`.
    const unverifiable = verified ? await verifyRefusal(deps, me.personId) : null;
    if (unverifiable !== null) return again(unverifiable, 403);
    try {
      const fields = toFields(values);
      // Fully valid BEFORE anyone is created for an address: a refused form creates no one.
      eventFieldsSchema.parse(fields);
      const making = { personId: me.personId, now: deps.now(), limits: deps.limits };
      await refuseWhenFull(deps.storage, { ...making, kind: "events" });
      const { people, asked } = await invitees(deps, me.personId, chips, {
        senderId: me.personId,
        groupId: membership?.group.id ?? null,
      });
      const event = await createEvent(deps.storage, {
        creatorId: me.personId,
        group: membership,
        fields,
        now: deps.now(),
        limits: deps.limits,
        requests: new Map([...asks, ...asked]),
        people,
        verified,
        peopleShown,
      });
      return c.redirect(`${EVENTS_PATH}/${event.id}`, 303);
    } catch (error) {
      return again(errorMessage(error));
    }
  };

  const NOTHING: NewEventForm = {
    goes: "calendar",
    values: EMPTY,
    people: NO_PEOPLE,
    asks: new Map<string, Request>(),
    verified: false,
    peopleShown: "everyone",
  };

  app.get(`${EVENTS_PATH}/new`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    return c.html(
      await newEventPage(
        c,
        me.csrfToken,
        me.personId,
        null,
        { ...NOTHING, goes: goesOf(c.req.query("to")) },
        null,
      ),
    );
  });

  app.post(EVENTS_PATH, (c) => createEventFrom(c, null));

  // rc79 E1: Add, beside Ask when. It saves what the page's script showed (`read`), when that is
  // what is understood here too; anything else opens the form, filled in, and saves nothing.
  app.post(ADD_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const picked = str(form, "day");
    const day = DAY.test(picked) && shows(picked) ? picked : null;
    const typed = readTypedEvent(str(form, "title").trim().slice(0, 200));
    const tzid = str(form, "tzid");
    const values = typedValues(typed, day, todayIn(deps.now(), tzid), tzid);
    const shown =
      day !== null &&
      typed.sure &&
      form.more === undefined &&
      str(form, "read") === readingOf(typed, day);
    let error: string | null = null;
    if (shown) {
      try {
        await createEvent(deps.storage, {
          creatorId: me.personId,
          group: null,
          fields: toFields(values),
          now: deps.now(),
          limits: deps.limits,
        });
        return c.redirect(
          calendarOn(day, str(form, "m"), form.show === "mine", str(form, "hours")),
          303,
        );
      } catch (e) {
        if (!(e instanceof ZodError || e instanceof LimitReachedError)) throw e;
        error = errorMessage(e);
      }
    }
    const note =
      day === null && typed.times !== null
        ? html`<p>No day was picked, so this is on today: choose the day.</p>`
        : "";
    const filled = { ...NOTHING, values };
    return c.html(await newEventPage(c, me.csrfToken, me.personId, null, filled, error, note));
  });

  app.get("/groups/:groupId/events/new", async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("groupId"), me.personId);
    if (membership === null) return groupNotVisible(c, deps, c.req.param("groupId"));
    return c.html(await newEventPage(c, me.csrfToken, me.personId, membership, NOTHING, null));
  });

  app.post("/groups/:groupId/events", (c) => createEventFrom(c, c.req.param("groupId")));

  app.get(`${EVENTS_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    // HIDDEN means "no projection at all" (WORKFLOWS §3): indistinguishable from absent.
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    return c.html(await eventPage(c, deps, access, me.csrfToken));
  });

  // rc73: its settings, on a page of their own; not there for whoever the event isn't there for.
  app.get(`${EVENTS_PATH}/:id/settings`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    return c.html(await eventSettingsPage(c, deps, access, me.csrfToken));
  });

  app.get(`${EVENTS_PATH}/:id/edit`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    const proposing = access.participation.editTier === "propose";
    if (access.participation.editTier === "view")
      return c.html(page(c, "Not allowed", html`<h1>You can't edit this event</h1>`), 403);
    if (proposing && access.event.status !== "scheduled")
      return c.html(
        page(
          c,
          "Not now",
          html`<h1>Changes can't be proposed right now</h1><p>Only an event that's on can be changed. <a href="${EVENTS_PATH}/${access.event.id}">Back to the event</a></p>`,
        ),
        409,
      );
    if (access.event.status === "proposed")
      return c.html(
        page(
          c,
          "Not now",
          html`<h1>This is waiting for agreement</h1><p>It can be changed once it's settled. <a href="${EVENTS_PATH}/${access.event.id}">Back to it</a></p>`,
        ),
        409,
      );
    const { event } = access;
    const vis = access.participation.visibility;
    return c.html(
      page(
        c,
        canSee(vis, "title") ? `Edit ${event.title}` : "Edit",
        html`<p><a href="${EVENTS_PATH}/${event.id}">← ${titleFor(event, access.participation)}</a></p>
${editHeading(proposing)}
${eventForm(`${EVENTS_PATH}/${event.id}`, me.csrfToken, valuesFrom(event), html`<input type="hidden" name="revision" value="${event.revision}" />`, null, proposing ? "Propose this change" : "Save", vis, "", event)}
${
  proposing || !canSee(vis, "title")
    ? ""
    : html`<h2>Picture</h2><p class="muted">Saved on its own: save what you changed above first.</p>${coverForm({ event, cover: await coverOfEvent(deps.storage, event.id), csrf: me.csrfToken })}`
}`,
      ),
    );
  });

  // rc84: the picture on top of its page, for whoever may change its name. A file, or with one
  // there already, only what it shows.
  const pictureRefused = async (
    c: Context<AppEnv>,
    why: string,
    described: string,
    status: 400 | 413,
  ) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await findEventForParticipant(
      deps.storage,
      c.req.param("id") ?? "",
      me.personId,
    );
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id") ?? "");
    const refused = { why, described };
    return c.html(
      await eventPage(c, deps, access, me.csrfToken, null, NOT_ADDING, NO_COPIES, refused),
      status,
    );
  };
  /** The event, the form and who sent it, when they may; or what to answer. */
  const marking = async (c: Context<AppEnv>) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(
      deps.storage,
      c.req.param("id") ?? "",
      me.personId,
    );
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    return access.participation.editTier === "edit" &&
      access.event.status !== "proposed" &&
      canSee(access.participation.visibility, "title")
      ? { form, access }
      : c.html(page(c, "Not allowed", html`<h1>You can't edit this event</h1>`), 403);
  };
  app.post(
    `${EVENTS_PATH}/:id/picture`,
    bodyLimit({
      maxSize: COVER_BODY_LIMIT,
      onError: (c) => pictureRefused(c, PICTURE_REFUSALS["too-large"], "", 413),
    }),
    async (c) => {
      const by = await marking(c);
      if (by instanceof Response) return by;
      const { form, access } = by;
      const typed = str(form, "described").trim().slice(0, DESCRIBED_MAX);
      const described = typed === "" ? null : typed;
      const there = () => c.redirect(`${EVENTS_PATH}/${access.event.id}`, 303);
      const nothingChosen = !(form.picture instanceof File) || form.picture.size === 0;
      if (nothingChosen && (await coverOfEvent(deps.storage, access.event.id)) !== null) {
        await describeEventCover(deps.storage, access, described);
        return there();
      }
      const whole = await receivedPicture(form);
      if (!whole.ok) return pictureRefused(c, whole.why, typed, 400);
      const small = await receivedSmall(form);
      const kept = await keepEventCover(
        deps.storage,
        access,
        { whole, small, described },
        {
          now: deps.now(),
          limit: deps.eventPicturesPerAccount ?? DEFAULT_EVENT_PICTURES_PER_ACCOUNT,
        },
      );
      if (kept === "kept") return there();
      return kept === "full"
        ? pictureRefused(c, COVERS_FULL, typed, 400)
        : c.html(page(c, "Not allowed", html`<h1>You can't edit this event</h1>`), 403);
    },
  );
  app.post(`${EVENTS_PATH}/:id/picture/remove`, async (c) => {
    const by = await marking(c);
    if (by instanceof Response) return by;
    await removeEventCover(deps.storage, by.access, deps.now());
    return c.redirect(`${EVENTS_PATH}/${by.access.event.id}`, 303);
  });

  app.post(`${EVENTS_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);

    const seen = Number.parseInt(str(form, "revision"), 10);
    const values = readForm(form);
    const proposing = access.participation.editTier === "propose";
    const vis = access.participation.visibility;
    const editForm = (error: string, v: FormValues, revision: number) =>
      page(
        c,
        canSee(vis, "title") ? `Edit ${access.event.title}` : "Edit",
        html`${editHeading(proposing)}
${eventForm(`${EVENTS_PATH}/${access.event.id}`, me.csrfToken, v, html`<input type="hidden" name="revision" value="${revision}" />`, error, proposing ? "Propose this change" : "Save", vis, "", access.event)}`,
      );

    let result: Awaited<ReturnType<typeof editEvent>> | Awaited<ReturnType<typeof proposeChange>>;
    try {
      const input = {
        // Fields this tier can't see aren't in the form; they keep their current values.
        fields: withHidden(toFields(values), access),
        now: deps.now(),
        // The revision the person SAW, from the form — not the one re-read just now.
        expectedRevision: Number.isInteger(seen) ? seen : -1,
      };
      // The propose tier's edit doesn't apply: it waits for an editor (slice 2E-2).
      result = proposing
        ? await proposeChange(deps.storage, access, input)
        : await editEvent(deps.storage, access, { ...input, actorId: me.personId });
    } catch (error) {
      return c.html(editForm(errorMessage(error), values, seen), 400);
    }
    switch (result.kind) {
      case "updated":
      case "unchanged":
      case "proposed":
        return c.redirect(`${EVENTS_PATH}/${access.event.id}`, 303);
      case "forbidden":
        return c.html(page(c, "Not allowed", html`<h1>You can't edit this event</h1>`), 403);
      case "closed":
        return c.html(
          await eventPage(c, deps, access, me.csrfToken, "Only an event that's on can be changed."),
          409,
        );
      case "limit":
        return c.html(
          editForm(
            "You've proposed changes to this event too many times.",
            values,
            access.event.revision,
          ),
          400,
        );
      case "conflict": {
        // Show the CURRENT version; their typed change is lost on purpose rather than
        // silently overwriting someone else's. The message says so.
        const fresh = await findEventForParticipant(deps.storage, access.event.id, me.personId);
        const current = fresh ?? access;
        return c.html(
          editForm(
            "Someone else changed this event while you were editing. This is the current version — please make your change again.",
            valuesFrom(current.event),
            current.event.revision,
          ),
          409,
        );
      }
    }
  });

  /** The new-poll page, for a group (its members included) or for people by email alone. */
  const newPollPage = async (
    c: Context<AppEnv>,
    csrf: string,
    meId: string,
    membership: GroupMembership | null,
    values: PollFormValues,
    people: PickerState,
    error: string | null,
  ) =>
    page(
      c,
      "Find a time",
      membership === null
        ? html`<p><a href="/">← Your events</a></p>
<h1>Find a time</h1>
${pollForm(POLLS_PATH, csrf, values, error, html`${await pickerFor(deps, meId, null, people, NO_LEVERS, pollAlone(deps.noMail === true))}${verifiedField(values.verified, false, "poll", await verifyRefusal(deps, meId))}`)}`
        : html`<p><a href="/groups/${membership.group.id}">← ${membership.group.name}</a></p>
<h1>Find a time with ${membership.group.name}</h1>
${pollForm(`/groups/${membership.group.id}/polls`, csrf, values, error, html`${await pickerFor(deps, meId, membership, people, NO_LEVERS, pollLeadFor(membership))}${verifiedField(values.verified, await groupDefaultVerified(deps.storage, membership.group.id), "poll", await verifyRefusal(deps, meId))}`)}`,
    );

  const createPollFrom = async (c: Context<AppEnv>, groupId: string | null) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership =
      groupId === null ? null : await findGroupForMember(deps.storage, groupId, me.personId);
    if (groupId !== null && membership === null) return c.html(notFound(c), 404);
    const values = readPollForm(form);
    const chips = readChips(form, PEOPLE_ROWS);
    const again = async (
      error: string | null,
      status: 200 | 400 | 403 = 400,
      people: PickerState = { chips, filter: carriedFilter(form) },
    ) =>
      c.html(
        await newPollPage(c, me.csrfToken, me.personId, membership, values, people, error),
        status,
      );
    const others = (await othersInGroup(deps, membership, me.personId)).map((m) => m.personId);
    const pick = await picked(deps, form, me.personId, chips, others);
    if (pick !== null) return again(null, 200, pick);
    if (!leversValid(form, false)) return again("Choose what each person can change and see.");
    const refusal = await peopleRefusal(deps, me.personId, chips);
    if (refusal !== null) return again(refusal);
    const unverifiable = values.verified ? await verifyRefusal(deps, me.personId) : null;
    if (unverifiable !== null) return again(unverifiable, 403);
    try {
      const input = toPollInput(values);
      validateCandidates(input.fields, input.candidates); // as above: valid before anyone is created
      const making = { personId: me.personId, now: deps.now(), limits: deps.limits };
      await refuseWhenFull(deps.storage, { ...making, kind: "questions" });
      const { people } = await invitees(deps, me.personId, chips, {
        senderId: me.personId,
        groupId: membership?.group.id ?? null,
      });
      // A poll is a thread of one-event plans (rc26).
      const { threadId } = await createPollThread(deps.storage, {
        creatorId: me.personId,
        group: membership,
        fields: input.fields,
        candidates: input.candidates,
        people: people.map((p) => p.personId),
        typed: typedOf(people),
        verified: values.verified,
        now: deps.now(),
        limits: deps.limits,
      });
      // Nobody else in it yet: it was made to be shared, so it opens on that step (rc29).
      const made = await findThreadForMember(deps.storage, threadId, me.personId);
      const alone = made?.members.length === 1;
      return c.redirect(`${PLANS_PATH}/${threadId}${alone ? "#share" : ""}`, 303);
    } catch (error) {
      return again(errorMessage(error));
    }
  };

  const NO_POLL: PollFormValues = { ...EMPTY, slots: [], verified: false };

  app.get(`${POLLS_PATH}/new`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    return c.html(await newPollPage(c, me.csrfToken, me.personId, null, NO_POLL, NO_PEOPLE, null));
  });

  app.post(POLLS_PATH, (c) => createPollFrom(c, null));

  app.get("/groups/:groupId/polls/new", async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("groupId"), me.personId);
    if (membership === null) return groupNotVisible(c, deps, c.req.param("groupId"));
    return c.html(
      await newPollPage(c, me.csrfToken, me.personId, membership, NO_POLL, NO_PEOPLE, null),
    );
  });

  app.post("/groups/:groupId/polls", (c) => createPollFrom(c, c.req.param("groupId")));

  // Leaving and deleting (DESIGN §10 rc21). GET says what will happen; POST does it.
  const visible = async (c: Context<AppEnv>, personId: string) => {
    const access = await findEventForParticipant(deps.storage, c.req.param("id") ?? "", personId);
    return access === null || access.participation.visibility === "HIDDEN" ? null : access;
  };
  /** rc73: the settings page again, with why its form was refused said in the form's section. */
  const settingsAgain = async (
    c: Context<AppEnv>,
    me: { readonly csrfToken: string },
    access: EventAccess,
    at: SettingsSection,
    text: string,
    status: 200 | 400 | 403 | 409,
  ) => c.html(await eventSettingsPage(c, deps, access, me.csrfToken, { at, text }), status);
  /** rc73: the event's page again, with what its Add form did said in the form. */
  const addAgain = async (
    c: Context<AppEnv>,
    me: { readonly csrfToken: string },
    access: EventAccess,
    form: Partial<AddForm>,
    status: 200 | 400 | 409 | 422 | 429 | 503,
  ) =>
    c.html(
      await eventPage(c, deps, access, me.csrfToken, null, { ...NOT_ADDING, ...form }),
      status,
    );
  const titleOf = (access: EventAccess) => titleFor(access.event, access.participation);
  const confirmPage = (
    c: Context<AppEnv>,
    title: string,
    body: Html,
    action: string,
    button: string,
    csrf: string,
  ) =>
    page(
      c,
      title,
      html`<h1>${title}</h1>${body}
<form method="post" action="${action}">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><button type="submit">${button}</button> <a href="${action.replace(/\/(leave|delete)$/, "")}">Keep it</a></p>
</form>`,
    );

  app.get(`${EVENTS_PATH}/:id/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await visible(c, me.personId);
    if (access === null) return c.html(notFound(c), 404);
    const after = await othersAfterLeaving(deps.storage, access);
    const lastEditor = access.participation.editTier === "edit" && after.editors === 0;
    return c.html(
      confirmPage(
        c,
        `Leave “${titleOf(access)}”?`,
        html`<p>Your answers and notes here go, and it leaves your events. What you changed stays in its history under your name.</p>${
          lastEditor
            ? html`<p class="error">Nobody else can edit it, so leaving deletes it${
                after.people > 0
                  ? ` for the ${after.people} other ${after.people === 1 ? "person" : "people"} on it too`
                  : ""
              }. To keep it for them, make someone else an editor first.</p>`
            : ""
        }`,
        `${EVENTS_PATH}/${access.event.id}/leave`,
        lastEditor ? "Leave and delete it" : "Leave",
        me.csrfToken,
      ),
    );
  });

  app.post(`${EVENTS_PATH}/:id/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await visible(c, me.personId);
    if (access === null) return c.html(notFound(c), 404);
    const left = await leaveEvent(deps.storage, access, { now: deps.now() });
    if (left.kind === "awaited")
      return c.html(
        page(
          c,
          "Answer first",
          html`<h1>It's waiting for your answer</h1><p>This won't happen unless you agree. Decline it instead of leaving: then everyone knows.</p><p><a href="${EVENTS_PATH}/${access.event.id}">← Back</a></p>`,
        ),
        409,
      );
    return c.redirect("/", 303);
  });

  app.get(`${EVENTS_PATH}/:id/delete`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await visible(c, me.personId);
    if (access === null) return c.html(notFound(c), 404);
    const only = await deletesAlone(deps.storage, access);
    const allowed = only ? "deleted" : canDelete(access, deps.now());
    if (allowed === "forbidden")
      return c.html(page(c, "Not allowed", html`<h1>Only its editors can delete it</h1>`), 403);
    if (allowed === "verified")
      return c.html(page(c, "Not now", verifiedKeeps(access.event.id)), 409);
    if (allowed === "upcoming")
      return c.html(
        page(
          c,
          "Cancel it first",
          html`<h1>Cancel it first</h1><p>It's still ahead, and its people think it's on. Cancel it so they're told; then you can delete it.</p><p><a href="${EVENTS_PATH}/${access.event.id}">← Back</a></p>`,
        ),
        409,
      );
    return c.html(
      confirmPage(
        c,
        only ? `Delete “${titleOf(access)}”?` : `Delete “${titleOf(access)}” for everyone?`,
        only
          ? html`<p>Nobody else is on it. You can undo this for ten minutes.</p>`
          : html`<p>It goes from everyone's events, with its answers, notes and history. This can't be undone.</p>`,
        `${EVENTS_PATH}/${access.event.id}/delete`,
        "Delete it",
        me.csrfToken,
      ),
    );
  });

  app.post(`${EVENTS_PATH}/:id/delete`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await visible(c, me.personId);
    if (access === null) return c.html(notFound(c), 404);
    const result = await deleteEvent(deps.storage, access, deps.now());
    switch (result.kind) {
      case "deleted":
        return c.redirect("/", 303);
      case "undoable":
        return c.redirect(`/?deleted=${encodeURIComponent(access.event.id)}`, 303);
      case "forbidden":
        return c.html(page(c, "Not allowed", html`<h1>Only its editors can delete it</h1>`), 403);
      case "upcoming":
        return c.html(page(c, "Cancel it first", html`<h1>Cancel it first</h1>`), 409);
      case "mirrored":
        return c.html(
          page(c, "Deleting", html`<h1>It will be gone once it's out of everyone's calendars</h1>`),
          202,
        );
      case "verified":
        return c.html(page(c, "Not now", verifiedKeeps(access.event.id)), 409);
      default: {
        const unreachable: never = result;
        return unreachable;
      }
    }
  });

  // rc79 E2: Undo, offered on home right after. Whose it is, and whether it is in time, is checked
  // in the statement; anything else is told apart from nothing.
  app.post(`${EVENTS_PATH}/:id/delete/undo`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const id = c.req.param("id");
    return (await undoDelete(deps.storage, id, me.personId, deps.now()))
      ? c.redirect(`${EVENTS_PATH}/${id}`, 303)
      : c.html(
          page(
            c,
            "Not found",
            html`<h1>There's nothing to undo</h1><p>Either it's back already, or it was deleted more than ten minutes ago and is gone.</p><p><a href="/">Your events</a></p>`,
          ),
          404,
        );
  });

  // "You appear here as…" (§10 rc21): participation is the access check.
  // rc69: the event's line instead of Busy. Editors only; an edit, with a revision.
  app.post(`${EVENTS_PATH}/:id/line`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    const line = busyLineSchema.safeParse(typeof form.line === "string" ? form.line : "");
    if (!line.success)
      return settingsAgain(c, me, access, "line", "Keep the line to 200 characters.", 400);
    if (!TAKES_PEOPLE.has(access.event.status))
      return settingsAgain(c, me, access, "line", "This event can't be changed now.", 409);
    const saved = await setBusyLine(deps.storage, access, line.data, deps.now());
    if (saved === "forbidden")
      return settingsAgain(c, me, access, "line", "Only the event's editors can change this.", 403);
    return c.redirect(eventSettingsPath(access.event.id, "line"), 303);
  });

  // rc70: tell everyone on it, or people on it, that you're coming. Not an edit: no history.
  app.post(`${EVENTS_PATH}/:id/tell`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody({ all: true });
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    if (!mayTell(access) || !TAKES_PEOPLE.has(access.event.status))
      return c.html(
        page(
          c,
          "Not yet",
          html`<h1>Say Going or Maybe first</h1><p>A tell lets people read that you're coming.</p>`,
        ),
        403,
      );
    const picked = form.person;
    const people = (Array.isArray(picked) ? picked : picked === undefined ? [] : [picked]).filter(
      (v): v is string => typeof v === "string",
    );
    const chosenGroups = form.group;
    const groups = (
      Array.isArray(chosenGroups) ? chosenGroups : chosenGroups === undefined ? [] : [chosenGroups]
    ).filter((v): v is string => typeof v === "string");
    const readers = [
      ...(form.everyone === "1" ? [{ kind: "event" as const }] : []),
      ...people.map((personId) => ({ kind: "person" as const, personId })),
      ...groups.map((groupId) => ({ kind: "group" as const, groupId })),
    ];
    if (readers.length === 0)
      return c.html(await eventPage(c, deps, access, me.csrfToken, "Choose whom to tell."), 400);
    // Only people this guest may see on it (rc69 V4), so a tell can't probe who else is there.
    const everyoneOn = await listParticipants(deps.storage, access.event.id, me.personId);
    const named = namesFor(
      access,
      everyoneOn,
      await toldBy(deps.storage, access.event.id, me.personId),
    );
    if (!isOpen(access.event) && people.some((id) => !named(id)))
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "You can tell only people on it."),
        403,
      );
    for (const reader of readers)
      if ((await tellOn(deps.storage, access, reader, { now: deps.now() })) === "forbidden")
        return c.html(
          await eventPage(c, deps, access, me.csrfToken, "You can tell only people on it."),
          403,
        );
    return c.redirect(`${EVENTS_PATH}/${access.event.id}#tell`, 303);
  });

  // rc70: take a tell back — only your own.
  app.post(`${EVENTS_PATH}/:id/tell/back`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    if (typeof form.tell === "string") await takeBack(deps.storage, access, form.tell);
    return c.redirect(`${EVENTS_PATH}/${access.event.id}#tell`, 303);
  });

  // rc69 V6: a guest suggests people for the editors to invite. Nobody suggested is told.
  app.post(`${EVENTS_PATH}/:id/suggestions`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const known = await listKnownPeople(deps.storage, me.personId);
    const adding = readAdding(form, await c.req.parseBody({ all: true }));
    const chips = addingChips(adding, known, await seenOn(deps.storage, access));
    const refusal = addingRefusal(adding, chips, known, PEOPLE_ROWS, "suggested");
    if (refusal !== null)
      return addAgain(c, me, access, { adding, said: { text: refusal, refused: true } }, 400);
    const addresses = await knownAddresses(
      deps.storage,
      me.personId,
      chips.filter((t) => t.kind === "person").map((t) => t.value),
    );
    const naming = await namingFor(deps, me.personId, chips, addresses);
    if (naming.full !== null) {
      const text = `${naming.full} Nobody was suggested.`;
      return addAgain(c, me, access, { adding, said: { text, refused: true } }, 429);
    }
    const notices: string[] = [];
    let status: 200 | 409 | 422 | 429 = 200;
    for (const chip of chips) {
      const knownAs = known.find((k) => k.personId === chip.value)?.shown.name ?? "Someone";
      const label = chip.kind === "email" ? normalizeEmail(chip.value) : knownAs;
      const email = chip.kind === "email" ? label : addresses.get(chip.value)?.email;
      if (email === undefined) {
        notices.push(`Couldn't suggest ${label}.`);
        status = 422;
        continue;
      }
      const name = chip.kind === "email" ? (chip.name === "" ? null : chip.name) : knownAs;
      const result = await suggestGuest(deps.storage, access, {
        email,
        name,
        picked: chip.kind === "person",
        naming: naming.one(email),
        now: deps.now(),
      });
      if (result === "forbidden")
        return c.html(
          page(
            c,
            "Not allowed",
            html`<h1>Only those coming suggest people, once they've said Going or Maybe</h1>`,
          ),
          403,
        );
      if (result === "rate_limited" || result instanceof LimitReachedError) {
        notices.push(
          result === "rate_limited"
            ? "Too many people added or suggested today. Please try again tomorrow."
            : result.message,
        );
        status = 429;
        break;
      }
      // Said only to someone who sees everyone on it: to anyone else it would tell who is.
      const sees = seesEveryone(access.event, access.participation);
      if (result === "again" || (result === "already" && sees)) {
        notices.push(`${label} is already on it, or suggested.`);
        status = 409;
        continue;
      }
      notices.push(
        `Suggested ${label}. The organizers decide; nobody hears of it unless they invite them.`,
      );
    }
    const said = { text: notices.join(" "), refused: status !== 200 };
    return addAgain(c, me, access, { said }, status);
  });

  // rc69 V6: an editor invites someone suggested — added as an editor adds anyone, at view and
  // the suggester's visibility — or says no thanks. Either way the suggestion is gone.
  app.post(`${EVENTS_PATH}/:id/suggestions/:decision`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const decision = c.req.param("decision");
    if (decision !== "invite" && decision !== "decline") return c.html(notFound(c), 404);
    if (access.participation.editTier !== "edit")
      return c.html(
        page(c, "Not allowed", html`<h1>Only the event's organizers decide suggestions</h1>`),
        403,
      );
    const decided = await decideSuggestion(
      deps.storage,
      access,
      typeof form.suggestion === "string" ? form.suggestion : "",
    );
    if (decided === null || decision === "decline")
      return c.redirect(`${EVENTS_PATH}/${access.event.id}#suggestions`, 303);
    const suggester = (await listParticipants(deps.storage, access.event.id, null)).find(
      (p) => p.personId === decided.suggestedBy,
    );
    const label = suggestedName(decided);
    const given = decided.picked
      ? await givenBySuggester(deps.storage, decided.suggestedBy, decided.email)
      : { name: decided.name };
    const added = await addParticipant(deps.storage, access, {
      email: decided.email,
      editTier: "view",
      visibility: suggester?.visibility ?? "FULL",
      within: suggester?.visibility ?? access.participation.visibility,
      // Chosen by name, nobody typed their address, so no one is shown it (rc62, rc82). A new
      // address was counted for whoever suggested it, so it isn't again for who invites them.
      ...(given === undefined ? {} : { typed: given }),
      now: deps.now(),
    });
    if (added.kind !== "added")
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          added.kind === "already"
            ? `${label} is already taking part.`
            : added.kind === "rate_limited"
              ? "Too many people added to this event today. Please try again tomorrow."
              : `Couldn't invite ${label}.`,
        ),
        409,
      );
    if (deps.noMail === true)
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          `Invited ${label}. To ask them, copy their link in Taking part and send it to them.`,
        ),
      );
    const issued = await issueResponseLinks(deps.storage, access, {
      now: deps.now(),
      only: added.personId,
    });
    const link = issued.kind === "issued" ? issued.links[0] : undefined;
    if (link === undefined)
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          `Invited ${label}. There's nothing to ask them yet.`,
        ),
      );
    try {
      await sendResponseLink(deps.mail, {
        link,
        access,
        from: await nameIn(deps.storage, access, me.personId),
        publicBaseUrl: deps.publicBaseUrl,
      });
    } catch (error) {
      await revokeUndeliveredLink(deps.storage, link);
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          error instanceof MailCapReachedError
            ? `Invited ${label}, but couldn't email them. ${cappedText(error, deps.now(), true)}`
            : `Invited ${label}, but couldn't email them. Use "Email everyone a link" to try again later.`,
        ),
        503,
      );
    }
    return c.redirect(`${EVENTS_PATH}/${access.event.id}#people`, 303);
  });

  // rc79: one date of a series, skipped or put back, by whoever may change the event.
  app.post(`${EVENTS_PATH}/:id/dates`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const skipped = typeof form.skip === "string";
    const day = str(form, skipped ? "skip" : "back");
    const result = await setSkipped(deps.storage, access, { day, skipped, now: deps.now() });
    // Back at the date itself, which opens the later dates when it is one of them.
    if (result === "done") return c.redirect(`${EVENTS_PATH}/${access.event.id}#d${day}`, 303);
    if (result === "forbidden")
      return c.html(page(c, "Not allowed", html`<h1>That isn't yours to do</h1>`), 403);
    const [why, status] = NOT_SKIPPED[result];
    const fresh = await findEventForParticipant(deps.storage, access.event.id, me.personId);
    return c.html(await eventPage(c, deps, fresh ?? access, me.csrfToken, why), status);
  });

  // rc69: bringing someone. Editors only; an edit, with a revision.
  app.post(`${EVENTS_PATH}/:id/bringing`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    const bringing = bringingSchema.safeParse(form.bringing);
    if (!bringing.success)
      return settingsAgain(c, me, access, "bringing", "Choose who may bring someone.", 400);
    if (!TAKES_PEOPLE.has(access.event.status))
      return settingsAgain(c, me, access, "bringing", "This event can't be changed now.", 409);
    const saved = await setBringing(deps.storage, access, bringing.data, deps.now());
    if (saved === "forbidden")
      return settingsAgain(
        c,
        me,
        access,
        "bringing",
        "Only the event's editors can change this.",
        403,
      );
    return c.redirect(eventSettingsPath(access.event.id, "bringing"), 303);
  });

  // rc69: who sees who's coming. Editors only; an edit, with a revision.
  app.post(`${EVENTS_PATH}/:id/people-shown`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    const shown = peopleShownSchema.safeParse(form.people_shown);
    if (!shown.success)
      return settingsAgain(c, me, access, "whos-coming", "Choose who sees who's coming.", 400);
    if (!TAKES_PEOPLE.has(access.event.status))
      return settingsAgain(c, me, access, "whos-coming", "This event can't be changed now.", 409);
    const saved = await setPeopleShown(deps.storage, access, shown.data, deps.now());
    if (saved === "forbidden")
      return settingsAgain(
        c,
        me,
        access,
        "whos-coming",
        "Only the event's editors can change this.",
        403,
      );
    return c.redirect(eventSettingsPath(access.event.id, "whos-coming"), 303);
  });

  // rc69: someone at BUSY is shown the line, or "Busy". Editors only; not an edit.
  app.post(`${EVENTS_PATH}/:id/people/line`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    if (typeof form.person !== "string" || (form.shows !== "0" && form.shows !== "1"))
      return c.html(page(c, "Not saved", html`<h1>Choose whom, and what they see</h1>`), 400);
    const saved = await setShowsLine(deps.storage, access, form.person, form.shows === "1");
    if (saved === "forbidden")
      return c.html(
        page(c, "Not allowed", html`<h1>Only the event's editors can change this</h1>`),
        403,
      );
    return c.redirect(`${EVENTS_PATH}/${access.event.id}#people`, 303);
  });

  // Retention (DESIGN §10 rc23): editors only. Not an edit — no revision, history or sync.
  app.post(`${EVENTS_PATH}/:id/retention`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return eventNotVisible(c, deps, c.req.param("id"));
    const days = retainDaysSchema.safeParse(form.retain_days);
    if (!days.success)
      return settingsAgain(c, me, access, "kept", "Choose one of the periods.", 400);
    const saved = await setEventRetention(deps.storage, access, days.data);
    if (saved === "forbidden")
      return settingsAgain(c, me, access, "kept", "Only the event's editors can change this.", 403);
    if (saved === "verified")
      return settingsAgain(
        c,
        me,
        access,
        "kept",
        "Answers here are verified, so it can be kept longer but not shorter: that will need everyone to agree.",
        409,
      );
    return c.redirect(eventSettingsPath(access.event.id, "kept"), 303);
  });

  app.post(`${EVENTS_PATH}/:id/me`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const id = access.event.id;
    return saveAppearance(c, deps.storage, { kind: "event", id }, eventSettingsPath(id, "appear"));
  });

  // rc42: asking everyone on a verified event to agree, and answering.
  app.post(`${EVENTS_PATH}/:id/ask`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const kind = requestKindSchema.safeParse(form.kind);
    const days = retainDaysSchema.safeParse(form.retain_days);
    const refuse = async (why: string, status: 200 | 400 | 409) =>
      settingsAgain(c, me, access, "verifying", why, status);
    if (!kind.success) return refuse("Choose what to ask.", 400);
    const now = deps.now();
    const asked = await askEveryone(deps.storage, access, {
      kind: kind.data,
      ...(days.success ? { retainDays: days.data } : {}),
      now,
    });
    switch (asked.kind) {
      case "forbidden":
        return c.html(notFound(c), 404);
      case "not_verified":
        return refuse("Answers here aren't verified, so this needs nobody else's agreement.", 409);
      case "open":
        return refuse(
          "Everyone is already being asked something; that has to be decided first.",
          409,
        );
      case "invalid":
        return refuse("Choose a shorter period than it has now.", 400);
      case "asked":
        break;
    }
    if (asked.outcome === "agreed" && kind.data === "remove") return c.redirect("/", 303);
    const from =
      (await appearanceIn(deps.storage, { kind: "event", id: access.event.id }, me.personId))?.shown
        .name ?? "Someone";
    let failed = 0;
    for (const link of asked.links) {
      try {
        await sendRequestLink(deps.mail, {
          link,
          access,
          kind: kind.data,
          retainDays: days.success ? days.data : null,
          from,
          publicBaseUrl: deps.publicBaseUrl,
        });
      } catch {
        failed += 1;
      }
    }
    if (failed > 0)
      return refuse(
        `Asked. ${failed} of the emails couldn't be sent; they can still answer here, signed in.`,
        200,
      );
    return c.redirect(eventSettingsPath(access.event.id, "verifying"), 303);
  });

  app.post(`${EVENTS_PATH}/:id/agree`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const answer = form.answer === "yes" || form.answer === "no" ? form.answer : null;
    if (answer === null)
      return c.html(await eventPage(c, deps, access, me.csrfToken, "Pick yes or no."), 400);
    const result = await answerRequest(deps.storage, access, {
      requestId: str(form, "request"),
      answer,
      via: "session",
      now: deps.now(),
    });
    if (result.kind !== "recorded")
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "This was decided meanwhile."),
        409,
      );
    const still = await findEventForParticipant(deps.storage, access.event.id, me.personId);
    return c.redirect(still === null ? "/" : `${EVENTS_PATH}/${access.event.id}`, 303);
  });

  // rc42: making the event verified, by an editor.
  app.post(`${EVENTS_PATH}/:id/verify`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const unverifiable = await verifyRefusal(deps, me.personId);
    if (unverifiable !== null) return settingsAgain(c, me, access, "verifying", unverifiable, 403);
    if ((await setVerified(deps.storage, access, deps.now())) === "forbidden")
      return settingsAgain(
        c,
        me,
        access,
        "verifying",
        "Only people who can edit it verify it.",
        403,
      );
    return c.redirect(eventSettingsPath(access.event.id, "verifying"), 303);
  });

  // rc42: the person's own switch, signed in. A mailed link sets it too (respond.ts).
  app.post(`${EVENTS_PATH}/:id/own-answers`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    await setOwnAnswersOnly(deps.storage, access, { on: form.on === "1", arrival: SIGNED_IN });
    return c.redirect(eventSettingsPath(access.event.id, "own-answers"), 303);
  });

  // rc69: "In my calendar as" — as it is, a line, or Busy; a fact about you only.
  app.post(`${EVENTS_PATH}/:id/calendar-as`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const as =
      form.as === "" ? { success: true as const, data: null } : calendarAsSchema.safeParse(form.as);
    const line = busyLineSchema.safeParse(typeof form.line === "string" ? form.line : "");
    if (!as.success) return settingsAgain(c, me, access, "in-my-calendar", "Choose one.", 400);
    if (!line.success)
      return settingsAgain(
        c,
        me,
        access,
        "in-my-calendar",
        "Keep your line to 200 characters.",
        400,
      );
    await setCalendarAs(deps.storage, access, as.data, line.data);
    return c.redirect(eventSettingsPath(access.event.id, "in-my-calendar"), 303);
  });

  // rc40 (G3): "Don't put this in my calendar", or put it back — a fact about you only.
  app.post(`${EVENTS_PATH}/:id/in-calendar`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    if (form.in !== "0" && form.in !== "1")
      return settingsAgain(c, me, access, "in-my-calendar", "Choose one.", 400);
    await setInCalendar(deps.storage, access, form.in === "1");
    return c.redirect(eventSettingsPath(access.event.id, "in-my-calendar"), 303);
  });

  app.post(`${EVENTS_PATH}/:id/attendance`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const attendance = attendanceSchema.safeParse(form.attendance);
    if (!attendance.success)
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "Pick one of the answers."),
        400,
      );
    const now = deps.now();
    const result = await setAttendance(deps.storage, access, {
      attendance: attendance.data,
      now,
      arrival: SIGNED_IN,
    });
    if (result.kind !== "recorded")
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "This event isn't taking answers."),
        409,
      );
    await sendEventReceipt(deps, access, { answered: [attendance.data], arrival: SIGNED_IN, now });
    return c.redirect(`${EVENTS_PATH}/${access.event.id}`, 303);
  });

  app.post(`${EVENTS_PATH}/:id/feedback`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const now = deps.now();
    const result = await addFeedback(deps.storage, access, {
      body: str(form, "note"),
      now,
      arrival: SIGNED_IN,
    });
    switch (result.kind) {
      case "recorded":
        await sendEventReceipt(deps, access, { answered: ["note"], arrival: SIGNED_IN, now });
        return c.redirect(`${EVENTS_PATH}/${access.event.id}`, 303);
      case "invalid":
        return c.html(await eventPage(c, deps, access, me.csrfToken, result.reason), 400);
      case "closed":
      case "forbidden":
        return c.html(
          await eventPage(c, deps, access, me.csrfToken, "This event isn't taking notes."),
          409,
        );
    }
  });

  // People on an existing event (DESIGN rc15, slice 2F): its `edit` participants add by
  // email and remove. The participation is written first and is the truth; the mail
  // that follows can fail, and the page then says so.
  app.post(`${EVENTS_PATH}/:id/people`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const known = await listKnownPeople(deps.storage, me.personId);
    const adding = readAdding(form, await c.req.parseBody({ all: true }));
    const chips = addingChips(adding, known, await seenOn(deps.storage, access));
    const refusal = leversValid(form, false)
      ? addingRefusal(adding, chips, known, PEOPLE_ROWS, "added")
      : "Please try again.";
    if (refusal !== null)
      return addAgain(c, me, access, { adding, said: { text: refusal, refused: true } }, 400);
    const addresses = await knownAddresses(
      deps.storage,
      me.personId,
      chips.filter((t) => t.kind === "person").map((t) => t.value),
    );

    const naming = await namingFor(deps, me.personId, chips, addresses);
    if (naming.full !== null) {
      const text = `${naming.full} Nobody was added.`;
      return addAgain(c, me, access, { adding, said: { text, refused: true } }, 429);
    }

    type Status = 200 | 409 | 422 | 429 | 503;
    const outcomes: { status: Status; notice: string | null }[] = [];
    const broughtLinks: Html[] = [];
    const toCopyFor: string[] = [];
    for (const chip of chips) {
      // Someone chosen from the suggestions is named as they are shown, never by address.
      const label =
        chip.kind === "email"
          ? normalizeEmail(chip.value)
          : (known.find((k) => k.personId === chip.value)?.shown.name ?? "Someone");
      const email = chip.kind === "email" ? label : addresses.get(chip.value)?.email;
      if (email === undefined) {
        outcomes.push({ status: 422, notice: `Couldn't add ${label}.` });
        continue;
      }
      const added = await addParticipant(deps.storage, access, {
        email,
        editTier: chip.editTier,
        visibility: chip.visibility,
        ...typedAs(chip, addresses.get(chip.value)),
        naming: naming.one(email),
        now: deps.now(),
      });
      if (added.kind === "forbidden")
        return c.html(
          page(
            c,
            "Not allowed",
            html`<h1>Only its organizers add people${access.event.bringing === "anyone" ? ", and those coming once they've said Going or Maybe" : ""}</h1>`,
          ),
          403,
        );
      if (added.kind === "closed")
        return c.html(
          await eventPage(
            c,
            deps,
            access,
            me.csrfToken,
            "This event is over; it takes no one new.",
          ),
          409,
        );
      if (added.kind === "already") {
        outcomes.push({ status: 409, notice: `${label} is already taking part.` });
        continue;
      }
      if (added.kind === "rate_limited") {
        outcomes.push({
          status: 429,
          notice: "Too many people added to this event today. Please try again tomorrow.",
        });
        break;
      }
      if (added.kind === "full") {
        outcomes.push({ status: 429, notice: added.why.message });
        break;
      }
      if (added.kind !== "added") {
        // Unreachable (an opt-out, rc24).
        outcomes.push({ status: 422, notice: `Couldn't add ${label}.` });
        continue;
      }
      // rc69: a guest who brought someone, with no mail to send: their link, once, right here —
      // they may not be in the list this guest sees, so not in its rows.
      if (deps.noMail === true && access.participation.editTier !== "edit") {
        const issued = await issueResponseLinks(deps.storage, access, {
          now: deps.now(),
          only: added.personId,
          brought: true,
          copy: true,
        });
        const link = issued.kind === "issued" ? issued.links[0] : undefined;
        if (link !== undefined)
          broughtLinks.push(
            copiedLink(
              label,
              respondUrl(deps.publicBaseUrl, link.token).toString(),
              RESPONSE_TOKEN_TTL_MS / (24 * 60 * 60 * 1000),
            ),
          );
        outcomes.push({
          status: 200,
          notice:
            link === undefined
              ? `Brought ${label}. There's nothing to ask them yet.`
              : `Brought ${label}. Send them the link below.`,
        });
        continue;
      }
      // rc60: nothing is emailed; their own link is copied from Taking part when wanted.
      if (deps.noMail === true) {
        outcomes.push({ status: 200, notice: null });
        toCopyFor.push(label);
        continue;
      }
      const issued = await issueResponseLinks(deps.storage, access, {
        now: deps.now(),
        only: added.personId,
        brought: true,
      });
      const link = issued.kind === "issued" ? issued.links[0] : undefined;
      if (link === undefined) {
        outcomes.push({
          status: 200,
          notice: `Added ${label}. There's nothing to ask them yet, so no email was sent.`,
        });
        continue;
      }
      try {
        await sendResponseLink(deps.mail, {
          link,
          access,
          from: await nameIn(deps.storage, access, me.personId),
          publicBaseUrl: deps.publicBaseUrl,
        });
        outcomes.push({ status: 200, notice: null });
      } catch (error) {
        // Withdraw the unsent link so "Email everyone a link" isn't throttled for them.
        await revokeUndeliveredLink(deps.storage, link);
        outcomes.push({
          status: 503,
          notice:
            error instanceof MailCapReachedError
              ? `Added ${label}, but couldn't email them. ${cappedText(error, deps.now(), true)}`
              : `Added ${label}, but couldn't email them. Use "Email everyone a link" to try again later.`,
        });
      }
    }
    // One sentence for all of them (rc73), not one each.
    const copyLinks =
      toCopyFor.length === 0
        ? []
        : [
            `Added ${together(toCopyFor)}. To ask them, copy ${toCopyFor.length === 1 ? "their link in Taking part and send it to them" : "each one's link in Taking part and send it to them"}.`,
          ];
    const notices = [
      ...copyLinks,
      ...outcomes.flatMap((o) => (o.notice === null ? [] : [o.notice])),
    ];
    if (notices.length === 0) return c.redirect(`${EVENTS_PATH}/${access.event.id}#people`, 303);
    const status = outcomes.find((o) => o.status !== 200)?.status ?? 200;
    if (broughtLinks.length > 0) {
      // Their links are on this page: keep it out of caches and Referer headers (rc36).
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
    }
    const said = { text: notices.join(" "), refused: status !== 200 };
    const brought = html`${broughtLinks}${broughtLinks.length > 0 ? SHARE_BUTTONS : ""}`;
    return addAgain(c, me, access, { said, brought }, status);
  });

  app.post(`${EVENTS_PATH}/:id/people/remove`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    const removed = await removeParticipant(deps.storage, access, {
      personId: str(form, "person"),
      now: deps.now(),
    });
    const refused = (notice: string, status: 403 | 409) =>
      eventPage(c, deps, access, me.csrfToken, notice).then((body) => c.html(body, status));
    switch (removed.kind) {
      case "removed":
        // Removing yourself leaves a page you can no longer see.
        return c.redirect(
          str(form, "person") === me.personId ? "/" : `${EVENTS_PATH}/${access.event.id}`,
          303,
        );
      case "forbidden":
        return c.html(
          page(c, "Not allowed", html`<h1>Only people who can edit it remove people</h1>`),
          403,
        );
      default:
        return refused(NOT_REMOVED[removed.kind], 409);
    }
  });

  // Copy one person's answer link instead of emailing it (rc36): a fresh link, shown once,
  // replacing theirs. A POST, so a page that shows it can't be made by looking.
  app.post(`${EVENTS_PATH}/:id/people/link`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    // Before anything about the person: a guest may not be allowed to see them named.
    if (access.participation.editTier !== "edit")
      return c.html(
        page(c, "Not allowed", html`<h1>Only people who can edit it copy links</h1>`),
        403,
      );
    const personId = str(form, "person");
    if (access.event.verifiedAt !== null)
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          "Answers here are verified, so links are only emailed, never copied.",
        ),
        409,
      );
    const them = (await listParticipants(deps.storage, access.event.id, me.personId)).find(
      (p) => p.personId === personId,
    );
    if (them?.ownAnswersOnly === true)
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          deps.noMail === true
            ? `${them.shown.name} takes answers only from their own email, and this instance doesn't send email, so they answer signed in.`
            : `${them.shown.name} takes answers only from their own email. You can still send them their link by email.`,
        ),
        409,
      );
    const issued = await issueResponseLinks(deps.storage, access, {
      now: deps.now(),
      only: personId,
      copy: true,
    });
    if (issued.kind === "forbidden")
      return c.html(
        page(c, "Not allowed", html`<h1>Only people who can edit it copy links</h1>`),
        403,
      );
    const link =
      issued.kind === "issued" ? issued.links.find((l) => l.personId === personId) : undefined;
    if (link === undefined)
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "They have nothing to answer here."),
        409,
      );
    // The link is on this page: keep it out of caches and Referer headers.
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.html(
      await eventPage(c, deps, access, me.csrfToken, null, NOT_ADDING, {
        urls: new Map([[personId, respondUrl(deps.publicBaseUrl, link.token).toString()]]),
        note: null,
      }),
    );
  });

  // rc62: a link for each person who has none that still works, all shown in their rows.
  // A link already made, mailed or copied, is never replaced (the `missing` issue).
  app.post(`${EVENTS_PATH}/:id/people/links`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    if (access.event.verifiedAt !== null)
      return c.html(
        await eventPage(
          c,
          deps,
          access,
          me.csrfToken,
          "Answers here are verified, so links are only emailed, never copied.",
        ),
        409,
      );
    const issued = await issueResponseLinks(deps.storage, access, {
      now: deps.now(),
      copy: true,
      missing: true,
    });
    if (issued.kind === "forbidden")
      return c.html(
        page(c, "Not allowed", html`<h1>Only people who can edit it copy links</h1>`),
        403,
      );
    if (issued.kind === "closed")
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "They have nothing to answer here."),
        409,
      );
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.html(
      await eventPage(c, deps, access, me.csrfToken, null, NOT_ADDING, {
        urls: new Map(
          issued.links.map((l) => [l.personId, respondUrl(deps.publicBaseUrl, l.token).toString()]),
        ),
        note: madeLinksNote(issued.links.length, issued.throttled),
      }),
    );
  });

  app.post(`${EVENTS_PATH}/:id/links`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
    if (access === null || access.participation.visibility === "HIDDEN")
      return c.html(notFound(c), 404);
    // rc60: the button isn't offered; a POST anyway issues nothing.
    if (deps.noMail === true)
      return c.html(await eventPage(c, deps, access, me.csrfToken, NO_MAIL_COPY_INSTEAD), 409);
    const issued = await issueResponseLinks(deps.storage, access, { now: deps.now() });
    if (issued.kind === "forbidden")
      return c.html(page(c, "Not allowed", html`<h1>Only the organizers can send these</h1>`), 403);
    if (issued.kind === "closed")
      return c.html(
        await eventPage(c, deps, access, me.csrfToken, "This event has nothing to ask right now."),
        409,
      );

    let sent = 0;
    let failed = 0;
    let capped: MailCapReachedError | null = null;
    for (const link of issued.links) {
      if (capped !== null) {
        // The cap was reached: don't even try, but withdraw the link so a later retry
        // isn't throttled for someone who never got it.
        await revokeUndeliveredLink(deps.storage, link);
        failed += 1;
        continue;
      }
      try {
        await sendResponseLink(deps.mail, {
          link,
          access,
          from: await nameIn(deps.storage, access, me.personId),
          publicBaseUrl: deps.publicBaseUrl,
        });
        sent += 1;
      } catch (error) {
        await revokeUndeliveredLink(deps.storage, link);
        failed += 1;
        if (error instanceof MailCapReachedError) capped = error;
      }
    }
    const parts = [
      `Sent to ${sent} ${sent === 1 ? "person" : "people"}.`,
      issued.throttled > 0 ? `${issued.throttled} already got a link in the last hour.` : "",
      failed === 0
        ? ""
        : capped === null
          ? `Couldn't send to ${failed} — please try again later.`
          : `Couldn't send to ${failed}. ${cappedText(capped, deps.now(), true)}`,
    ].filter((p) => p !== "");
    return c.html(
      await eventPage(c, deps, access, me.csrfToken, parts.join(" ")),
      failed > 0 ? 503 : 200,
    );
  });

  /** The shared shape of the lifecycle buttons: resolve, act, redirect or explain. */
  const lifecycle = (
    path: string,
    act: (
      access: EventAccess,
      form: Record<string, unknown>,
      now: string,
    ) => Promise<TransitionResult | { readonly kind: "invalid" }>,
  ) =>
    app.post(`${EVENTS_PATH}/:id/${path}`, async (c) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      const access = await findEventForParticipant(deps.storage, c.req.param("id"), me.personId);
      if (access === null || access.participation.visibility === "HIDDEN")
        return c.html(notFound(c), 404);
      const result = await act(access, form, deps.now());
      const fresh = async () =>
        (await findEventForParticipant(deps.storage, access.event.id, me.personId)) ?? access;
      switch (result.kind) {
        case "done":
          // The person may no longer be a party (e.g. a declined proposal they weren't
          // asked about): back to the event if they can still see it, else the group.
          return (await findEventForParticipant(deps.storage, access.event.id, me.personId)) ===
            null
            ? c.redirect(
                access.event.groupId === null ? "/groups" : `/groups/${access.event.groupId}`,
                303,
              )
            : c.redirect(`${EVENTS_PATH}/${access.event.id}`, 303);
        case "forbidden":
          return c.html(page(c, "Not allowed", html`<h1>That isn't yours to do</h1>`), 403);
        case "invalid":
          return c.html(
            await eventPage(c, deps, await fresh(), me.csrfToken, "There's nothing to do here."),
            400,
          );
        case "closed":
          return c.html(
            await eventPage(
              c,
              deps,
              await fresh(),
              me.csrfToken,
              "This changed while you were looking — here it is as it stands now.",
            ),
            409,
          );
      }
    });

  lifecycle("answer", async (access, form, now) => {
    const answer = form.answer === "accept" || form.answer === "decline" ? form.answer : null;
    if (answer === null) return { kind: "invalid" };
    const result = await answerProposal(deps.storage, access, {
      answer,
      now,
      arrival: SIGNED_IN,
    });
    if (result.kind !== "recorded") return result;
    await sendEventReceipt(deps, access, { answered: [answer], arrival: SIGNED_IN, now });
    return { kind: "done", status: result.status };
  });
  lifecycle("acknowledge", async (access, _form, now) => {
    const result = await acknowledge(deps.storage, access, { now, arrival: SIGNED_IN });
    if (result.kind === "recorded") {
      await sendEventReceipt(deps, access, { answered: ["acknowledge"], arrival: SIGNED_IN, now });
      return { kind: "done", status: access.event.status };
    }
    return result.kind === "invalid" ? { kind: "invalid" } : result;
  });
  lifecycle("withdraw", (access, _form, now) => withdrawProposal(deps.storage, access, { now }));
  lifecycle("proposal", async (access, form, now) => {
    const decision =
      form.decision === "accept" || form.decision === "reject" ? form.decision : null;
    if (decision === null || typeof form.proposal !== "string") return { kind: "invalid" };
    const result = await decideProposal(deps.storage, access, {
      proposalId: form.proposal,
      decision,
      now,
    });
    switch (result.kind) {
      case "accepted":
      case "rejected":
        return { kind: "done", status: access.event.status };
      // The event moved on since it was proposed: the page, re-read, shows it as it is.
      case "superseded":
        return { kind: "closed" };
      default:
        return result;
    }
  });
  lifecycle("proposal/withdraw", async (access, form, now) => {
    if (typeof form.proposal !== "string") return { kind: "invalid" };
    const result = await withdrawChange(deps.storage, access, { proposalId: form.proposal, now });
    return result.kind === "withdrawn" ? { kind: "done", status: access.event.status } : result;
  });
  lifecycle("cancel", (access, _form, now) =>
    setCancelled(deps.storage, access, { cancelled: true, now }),
  );
  lifecycle("restore", (access, _form, now) =>
    setCancelled(deps.storage, access, { cancelled: false, now }),
  );
}

// --- Telling someone about their change in Google (DESIGN §10 rc53, rc54) ------------------

const noticeArgsSchema = z.object({
  eventId: z.string(),
  outcome: z.enum(["proposed", "put_back"]),
  /** The time was among what they changed: "moved" rather than "changed". */
  moved: z.boolean().default(false),
});

/** "Petr", "Petr and Ann", or past two, the editors as a group (rc54: named as they see them). */
function waitingFor(names: readonly string[]): string {
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0] ?? ""} and ${names[1] ?? ""}`;
  return "the people who can edit it";
}

/**
 * The email for a change someone made in Google that isn't theirs to make here (rc54), sent by
 * the minute's pass from the held action the tick recorded. To their own address, mail they
 * caused (like the reconnect email), so no opt-out stops it. Where the title isn't theirs to
 * see, it says "an event" and when. What it says is the held action's outcome, for a day.
 */
export function googleNoticeRunner(deps: EventRouteDeps): HeldRunner {
  return async ({ actorId, args }) => {
    const parsed = noticeArgsSchema.safeParse(args);
    if (!parsed.success) return "Nothing to tell.";
    const { eventId, outcome, moved } = parsed.data;
    const [access, person] = await Promise.all([
      findEventForParticipant(deps.storage, eventId, actorId),
      findPersonById(deps.storage, actorId),
    ]);
    if (access === null || person === null) return "The event is gone, so nobody was emailed.";
    const { event, participation } = access;
    const what = canSee(participation.visibility, "title")
      ? `“${event.title}”`
      : `an event on ${formatWhen(firstOn(event))}`;
    const verb = moved ? "moved" : "changed";
    const url = new URL(`${EVENTS_PATH}/${event.id}`, deps.publicBaseUrl).toString();
    let subject: string;
    let text: string;
    if (outcome === "proposed") {
      // Names only, in mail: the same to anyone.
      const editors = (await listParticipants(deps.storage, event.id, null))
        .filter((p) => p.editTier === "edit" && p.personId !== actorId)
        .map((p) => p.shown.name)
        // Alphabetical: people added in the same instant have no order of their own.
        .sort((a, b) => a.localeCompare(b));
      subject = `Your change to ${what} is waiting`;
      text = mailText([
        `You ${verb} ${what} in Google. It's a proposed change now, waiting for ${waitingFor(editors)}.`,
        "",
        `Until it's accepted, your calendar shows it as it is: ${url}`,
      ]);
    } else {
      subject = `Your change to ${what} wasn't kept`;
      text = mailText([
        `You ${verb} ${what} in Google, but only the people who can edit it change it, so your calendar shows it as it was again.`,
        "",
        `To suggest something, leave a note on it: ${url}`,
      ]);
    }
    await deps.mail.send({ to: person.email, subject, text, cause: { kind: "self" } });
    return "Emailed you about your change in Google.";
  };
}
