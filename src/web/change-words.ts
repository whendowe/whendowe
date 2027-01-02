// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import type { Diff, FieldChange } from "../changelog.js";
import { dayLabel, whenText } from "../plans/weeks.js";

// An event's changes in words (DESIGN §10 rc73): "moved it from Tue 29 Dec, 19:00–21:00 to
// 20:30–22:30", never a field's own name or a stored value. Pure: the caller has already
// dropped every field the reader's tier can't see (canSeeField), and escapes what comes back.

/** The event's time right after the change: a change names only what differs. */
export interface TimeAfter {
  readonly allDay: boolean;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
}

/** "did" for the history ("moved it"), "would" for a proposal ("move it"). */
export type Tense = "did" | "would";

type Value = FieldChange["before"];

/** How the event's own settings are worded where they are set, so the history says the same. */
export interface ValueWords {
  readonly rrule: (rule: string) => string;
  readonly guestList: (value: Value) => string;
  readonly bringing: (value: Value) => string;
}

const TIME = ["startLocal", "endLocal", "allDay", "tzid"] as const;
const quoted = (v: Value) => `“${String(v)}”`;

/**
 * When something was done, on the event's clock, as the rest of the app writes it: "Tue 29 Dec
 * 19:05". An all-day event has no clock of its own (its zone is null), so only the day.
 */
export function stamp(at: string, tzid: string | null): string {
  const z = Temporal.Instant.from(at).toZonedDateTimeISO(tzid ?? "UTC");
  const day = dayLabel(z.toPlainDate().toString());
  return tzid === null ? day : `${day} ${z.toPlainTime().toString({ smallestUnit: "minute" })}`;
}

/**
 * Each history entry (newest first) with the event's time as that change left it, worked back
 * from the event now by undoing the later ones.
 */
export function withTimes<H extends { readonly change: Diff }>(
  now: TimeAfter,
  entries: readonly H[],
): (H & { readonly after: TimeAfter })[] {
  let t: TimeAfter = now;
  return entries.map((h) => {
    const after = timeWith(h.change, t, "after");
    t = timeWith(h.change, after, "before");
    return { ...h, after };
  });
}

function timeWith(change: Diff, t: TimeAfter, side: "before" | "after"): TimeAfter {
  const text = (field: "startLocal" | "endLocal", or: string) => {
    const v = change[field]?.[side];
    return typeof v === "string" ? v : or;
  };
  const tz = change.tzid === undefined ? t.tzid : change.tzid[side];
  return {
    startLocal: text("startLocal", t.startLocal),
    endLocal: text("endLocal", t.endLocal),
    allDay: change.allDay === undefined ? t.allDay : change.allDay[side] === 1,
    tzid: typeof tz === "string" ? tz : null,
  };
}

/** "from Tue 29 Dec, 19:00–21:00 to 20:30–22:30": the day again only when it changed. */
export function fromTo(a: TimeAfter, b: TimeAfter): string {
  const [from, to] = [whenText(a), whenText(b)];
  // The same words a year or more apart need the year.
  if (from === to)
    return `from ${from} (${a.startLocal.slice(0, 4)}) to ${to} (${b.startLocal.slice(0, 4)})`;
  const day = (t: TimeAfter) => t.startLocal.slice(0, 10);
  const oneDay = (t: TimeAfter) => !t.allDay && t.endLocal.slice(0, 10) === day(t);
  return oneDay(a) && oneDay(b) && day(a) === day(b)
    ? `from ${from} to ${to.slice(to.indexOf(", ") + 2)}`
    : `from ${from} to ${to}`;
}

/**
 * What a change did, a phrase for each thing it touched: ["moved it from … to …", "changed the
 * place from … to …"]. `after` is the event's time once it was made. A field this version
 * doesn't know is said to have changed, not how.
 */
export function changeWords(
  change: Diff,
  after: TimeAfter,
  words: ValueWords,
  tense: Tense = "did",
): string[] {
  const v = (did: string, would: string) => (tense === "did" ? did : would);
  const changed = v("changed", "change");
  const out: string[] = [];
  /** Something with a value or none: set, taken off, or changed. */
  const text = (field: string, what: string, say: (v: Value) => string) => {
    const c = change[field];
    if (c === undefined) return;
    if (c.before === null) out.push(`${v("added", "add")} ${what}: ${say(c.after)}`);
    else if (c.after === null) out.push(`${v("removed", "remove")} ${what}: ${say(c.before)}`);
    else out.push(`${changed} ${what} from ${say(c.before)} to ${say(c.after)}`);
  };
  if (change.status !== undefined) out.push(statusWords(change.status));
  if (TIME.some((f) => change[f] !== undefined)) {
    const b = timeWith(change, after, "before");
    const a = timeWith(change, after, "after");
    const moved = (["startLocal", "endLocal", "allDay"] as const).some((f) => change[f]);
    if (moved) out.push(`${v("moved", "move")} it ${fromTo(b, a)}`);
    // Becoming all-day drops the zone, which isn't a change of its own.
    if (b.tzid !== a.tzid && b.tzid !== null && a.tzid !== null)
      out.push(`${changed} its time zone from ${b.tzid} to ${a.tzid}`);
  }
  if (change.title !== undefined)
    out.push(
      `${v("renamed", "rename")} it from ${quoted(change.title.before)} to ${quoted(change.title.after)}`,
    );
  text("emoji", "the emoji", String);
  const pic = change.picture;
  if (pic !== undefined)
    out.push(
      pic.after === null
        ? `${v("removed", "remove")} the picture`
        : pic.before === null
          ? `${v("added", "add")} a picture`
          : `${changed} the picture`,
    );
  text("location", "the place", String);
  text("description", "the notes", quoted);
  const r = change.rrule;
  const rule = (x: Value) => words.rrule(String(x)).replace(/^./, (c) => c.toLowerCase());
  if (r !== undefined)
    out.push(
      r.before === null
        ? `${v("made", "make")} it repeat: ${rule(r.after)}`
        : r.after === null
          ? `${v("stopped", "stop")} it repeating (it was ${rule(r.before)})`
          : `${changed} how it repeats from ${rule(r.before)} to ${rule(r.after)}`,
    );
  const skip = change.skipped;
  if (skip !== undefined)
    out.push(
      skip.after === null
        ? `put back ${dayLabel(String(skip.before))}`
        : `${v("skipped", "skip")} ${dayLabel(String(skip.after))}`,
    );
  text("line", "the line shown instead of Busy", quoted);
  if (change.guestList !== undefined)
    out.push(`${changed} who sees who's coming to: ${words.guestList(change.guestList.after)}`);
  if (change.bringing !== undefined)
    out.push(`${changed} bringing someone to: ${words.bringing(change.bringing.after)}`);
  if (change.verified !== undefined)
    out.push(
      change.verified.after === 1 ? "turned on verified answers" : "turned off verified answers",
    );
  if (Object.keys(change).some((f) => !KNOWN.has(f))) out.push(`${changed} something else`);
  return out;
}

const KNOWN: ReadonlySet<string> = new Set([
  ...TIME,
  "status",
  "title",
  "emoji",
  "picture",
  "location",
  "description",
  "rrule",
  "skipped",
  "line",
  "guestList",
  "bringing",
  "verified",
]);

/** A lifecycle step (WORKFLOWS §5), as its actor's doing: whoever's answer settled it. */
function statusWords({ before, after }: FieldChange): string {
  switch (after) {
    case "cancelled":
      return "cancelled it";
    case "scheduled":
      return before === "cancelled" ? "restored it" : "agreed, so it's on";
    case "declined":
      return "didn't agree, so it's off";
    case "withdrawn":
      return "withdrew it";
    case "proposed":
      return "asked for agreement";
    default:
      return "changed whether it's on";
  }
}

/** "renamed it", "moved it and renamed it", "moved it, renamed it and changed the notes". */
export function together(phrases: readonly string[]): string {
  const last = phrases.at(-1) ?? "";
  return phrases.length < 2 ? last : `${phrases.slice(0, -1).join(", ")} and ${last}`;
}
