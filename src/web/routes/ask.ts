// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import { ZodError } from "zod";
import { leadingEmoji } from "../../emoji.js";
import { clockOf, todayIn } from "../../events/day-list.js";
import { listEventsFor } from "../../events/event.js";
import { groupDefaults, UnreachableAddressError } from "../../events/participation.js";
import { PollInputError } from "../../events/poll.js";
import { withinYear } from "../../events/range.js";
import { holdAction } from "../../held.js";
import { uuidv7 } from "../../ids.js";
import { findGroupForMember, listMembers } from "../../people/group.js";
import { type KnownPerson, listKnownPeople } from "../../people/known.js";
import { LimitReachedError } from "../../people/limits.js";
import {
  type AskBody,
  type AskDraft,
  askAsEvent,
  askDraft,
  discardAskDraft,
  findAskDraft,
  MAX_ASK_EMAILS,
  makesEvent,
  saveAskDraft,
  startAskDraft,
} from "../../plans/ask.js";
import type { PlanEventLike } from "../../plans/diff.js";
import { MAX_OPTION_EVENTS, MAX_OPTIONS, madeLike, timesWord } from "../../plans/plan.js";
import {
  addDays,
  colourKey,
  compareModel,
  dayLabel,
  weekBlocks,
  weekStart,
} from "../../plans/weeks.js";
import { askCountAssets } from "../ask-count.js";
import { askDragAssets } from "../ask-drag.js";
import { emojiAssets, emojiField } from "../emoji-field.js";
import { enterButton, type Html, html, ZONE_GUESS } from "../layout.js";
import {
  applyPick,
  type Chip,
  carriedFilter,
  givenName,
  NO_LEVERS,
  peoplePicker,
  pickerAction,
  readChips,
} from "../people-picker.js";
import { editorScript, PLAN_STYLE, statusLine } from "../plan-editor.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { shownOf, shows } from "../views.js";
import type { AuthDeps } from "./auth.js";
import { EVENTS_PATH, zoneOptions } from "./events.js";
import { lineList, PLANS_PATH, weeksHtml } from "./plans.js";

// Ask when (DESIGN §10 *Asking when*, rc46, A2): one page to ask when, simple by default.
// This is the page as a plain form — every form works without JavaScript (rc15) — and the
// Days calendar is drawn over it next. Every button saves the whole question first, then does
// its one thing, and the page after says "Saved": nothing typed is ever lost by a tap.

export const ASK_PATH = "/ask";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const LETTERS = "ABCDEFGHIJ";

/** One event as the form shows it: a day, a time from and to (none = all day), a last day. */
interface EventRow {
  readonly day: string;
  readonly from: string;
  readonly to: string;
  readonly last: string;
}

function rowOf(e: AskBody["options"][number][number]): EventRow {
  if (e.allDay) {
    const last = DAY.test(e.endLocal) ? addDays(e.endLocal, -1) : "";
    return { day: e.startLocal, from: "", to: "", last: last === e.startLocal ? "" : last };
  }
  return {
    day: e.startLocal.slice(0, 10),
    from: e.startLocal.slice(11, 16),
    to: e.endLocal.slice(11, 16),
    last: "",
  };
}

function eventOf(r: EventRow): AskBody["options"][number][number] {
  const day = DAY.test(r.day) ? r.day : "";
  if (TIME.test(r.from)) {
    const to = TIME.test(r.to) ? r.to : "";
    // rc58: a To earlier than From is the next day, as calendar apps read it.
    const endDay = day !== "" && to < r.from ? addDays(day, 1) : day;
    return {
      allDay: false,
      startLocal: day === "" ? "" : `${day}T${r.from}`,
      endLocal: day === "" || to === "" ? "" : `${endDay}T${to}`,
    };
  }
  const last = DAY.test(r.last) && r.last >= day ? r.last : day;
  return { allDay: true, startLocal: day, endLocal: day === "" ? "" : addDays(last, 1) };
}

const EMPTY_EVENT = eventOf({ day: "", from: "", to: "", last: "" });

function str(form: Record<string, unknown>, key: string): string {
  const v = form[key];
  return typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "";
}

/** The form as a body: what was typed, kept as typed; nothing here refuses. */
function bodyOf(form: Record<string, unknown>, before: AskBody): AskBody {
  const options = before.options.map((events, i) =>
    events.map((was, j) => {
      const name = str(form, `o${i}e${j}name`).slice(0, 200).trim();
      return {
        ...eventOf({
          day: str(form, `o${i}e${j}day`),
          from: str(form, `o${i}e${j}from`),
          to: str(form, `o${i}e${j}to`),
          last: str(form, `o${i}e${j}last`),
        }),
        // rc49: an event keeps its identity through every edit, and has its own name.
        ...(was.sid === undefined ? {} : { sid: was.sid }),
        title: name === "" ? null : name,
      };
    }),
  );
  const { emails, names, people } = fromChips(readChips(form, MAX_ASK_EMAILS));
  const text = (k: string, max: number) => str(form, k).slice(0, max);
  const opt = (k: string, max: number) => {
    const v = text(k, max).trim();
    return v === "" ? null : v;
  };
  return {
    title: text("title", 200),
    emoji: opt("emoji", 200),
    location: opt("location", 200),
    note: opt("note", 2000),
    tzid: opt("tzid", 64),
    options,
    emails,
    names,
    people,
    defaults: {
      from: TIME.test(str(form, "new_from")) ? str(form, "new_from") : null,
      hours: HOURS.includes(Number(str(form, "new_hours"))) ? Number(str(form, "new_hours")) : 2,
    },
  };
}

/** rc49: every event has an identity from when it is made; one made without gets one now. */
function withSids(body: AskBody, newId: () => string = uuidv7): AskBody {
  return {
    ...body,
    options: body.options.map((o) =>
      o.map((e) => (e.sid === undefined ? { ...e, sid: newId() } : e)),
    ),
  };
}

/** The question's people as chips (rc48): addresses as typed, then people chosen. */
function chipsOf(body: AskBody): Chip[] {
  const base = { editTier: "view", visibility: "FULL", ask: "" } as const;
  return [
    ...body.emails.map(
      (value): Chip => ({
        ...base,
        kind: "email",
        value,
        from: null,
        name: givenName(body.names?.[value] ?? ""),
      }),
    ),
    ...(body.people ?? []).map(
      (p): Chip => ({ ...base, kind: "person", value: p.id, from: p.from, name: "" }),
    ),
  ];
}

/** A picker's chips as a question's addresses and people chosen (rc48). */
export function fromChips(chips: readonly Chip[]): Pick<AskBody, "emails" | "names" | "people"> {
  const typed = chips.filter((c) => c.kind === "email");
  return {
    emails: typed.map((c) => c.value),
    names: Object.fromEntries(typed.filter((c) => c.name !== "").map((c) => [c.value, c.name])),
    people: chips.filter((c) => c.kind === "person").map((c) => ({ id: c.value, from: c.from })),
  };
}

/** Who the picker knows of, and the question's own group as a chip naming its members. */
interface AskPeople {
  readonly known: readonly KnownPerson[];
  readonly group: { readonly name: string; readonly members: readonly string[] } | null;
  /** The group's people, already asked through it. */
  readonly inGroup: ReadonlySet<string>;
}

async function askPeople(deps: AuthDeps, me: SignedIn, draft: AskDraft): Promise<AskPeople> {
  const known = await listKnownPeople(deps.storage, me.personId);
  const membership =
    draft.groupId === null
      ? null
      : await findGroupForMember(deps.storage, draft.groupId, me.personId);
  if (membership === null) return { known, group: null, inGroup: new Set() };
  const members = (await listMembers(deps.storage, membership)).filter(
    (m) => m.personId !== me.personId,
  );
  return {
    known,
    group: { name: membership.group.name, members: members.map((m) => m.shown.name) },
    inGroup: new Set(members.map((m) => m.personId)),
  };
}

/** Lengths a tapped day can take (rc46: "New ones are 19:00, 2 h"). */
const HOURS = [1, 2, 3, 4, 5, 6];

/** A day tapped on the calendar, as an event of the defaults: a time and length, or all day. */
function tappedEvent(day: string, body: AskBody): AskBody["options"][number][number] {
  const from = body.defaults?.from ?? null;
  if (from === null) return eventOf({ day, from: "", to: "", last: "" });
  const start = Temporal.PlainDateTime.from(`${day}T${from}`);
  const end = start.add({ hours: body.defaults?.hours ?? 2 });
  // Past midnight is the next day: kept as a timed event that ends then.
  return {
    allDay: false,
    startLocal: `${day}T${from}`,
    endLocal: end.toString().slice(0, 16),
  };
}

/** A real calendar day, not only its shape: a drag's value is checked like any other. */
function isDate(s: string | undefined): s is string {
  if (s === undefined || !DAY.test(s)) return false;
  try {
    Temporal.PlainDate.from(s, { overflow: "reject" });
    return true;
  } catch {
    return false;
  }
}

/**
 * One end of an event moved by a drag (rc47), or the event as it was when the move would put
 * that end past the other: a drag never turns an event inside out.
 */
function movedEnd(
  e: AskBody["options"][number][number],
  which: string | undefined,
  day: string,
  hour: string | undefined,
): AskBody["options"][number][number] {
  if (hour === undefined) {
    if (!e.allDay || !DAY.test(e.startLocal) || !DAY.test(e.endLocal)) return e;
    if (which === "start") return day < e.endLocal ? { ...e, startLocal: day } : e;
    return day >= e.startLocal ? { ...e, endLocal: addDays(day, 1) } : e;
  }
  if (e.allDay || e.startLocal === "" || e.endLocal === "") return e;
  const at = Temporal.PlainDateTime.from(`${day}T${hour}:00`);
  if (which === "start") {
    const start = at.toString().slice(0, 16);
    return start < e.endLocal ? { ...e, startLocal: start } : e;
  }
  const end = at.add({ hours: 1 }).toString().slice(0, 16);
  return end > e.startLocal ? { ...e, endLocal: end } : e;
}

type AskEvent = AskBody["options"][number][number];

/**
 * An option of one event with no day yet, as a new question starts and "+ A time" adds. A name
 * typed into it is kept when a tap fills it.
 */
function isBlank(o: readonly AskEvent[]): boolean {
  return o.length === 1 && o.every((e) => e.startLocal === "");
}

/**
 * A time tapped or dragged on the calendar, as an option of one event. It goes into the first
 * option still blank — a new question starts with one, so the first tap fills A rather than
 * making B beside an empty A — and otherwise after the rest, while there is room.
 */
function withOption(body: AskBody, e: AskEvent): AskBody {
  const blank = body.options.findIndex(isBlank);
  if (blank >= 0)
    return {
      ...body,
      options: body.options.map((o, k) => (k === blank ? o.map((old) => ({ ...old, ...e })) : o)),
    };
  return body.options.length < MAX_OPTIONS ? { ...body, options: [...body.options, [e]] } : body;
}

/** The option a tap filled (the blank one) or added (the last), for its Undo; none if neither. */
function tappedInto(before: AskBody, after: AskBody): number | null {
  if (after.options.length > before.options.length) return after.options.length - 1;
  const i = before.options.findIndex((o, k) => isBlank(o) && !isBlank(after.options[k] ?? []));
  return i >= 0 ? i : null;
}

/** The one thing a button does after the save. */
function act(body: AskBody, action: string): AskBody {
  // rc46: a free day tapped on the calendar becomes an option, of the defaults.
  const add = /^add:(\d{4}-\d{2}-\d{2})$/.exec(action);
  if (add !== null) return withOption(body, tappedEvent(add[1] ?? "", body));
  const hour = /^addh:(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(action);
  if (hour !== null) {
    const start = Temporal.PlainDateTime.from(`${hour[1]}T${hour[2]}`);
    const end = start.add({ hours: body.defaults?.hours ?? 2 });
    return withOption(body, {
      allDay: false,
      startLocal: start.toString().slice(0, 16),
      endLocal: end.toString().slice(0, 16),
    });
  }
  // rc47: a drag along a week's empty days, one all-day option over them.
  const span = /^span:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(action);
  if (span !== null && isDate(span[1]) && isDate(span[2])) {
    const [a, z] = [span[1] ?? "", span[2] ?? ""].sort();
    return withOption(body, { allDay: true, startLocal: a ?? "", endLocal: addDays(z ?? "", 1) });
  }
  // rc47: an end dragged — an all-day event's first or last day, or a timed one's hour.
  const move = /^move:(\d+):(\d+):(start|end):(\d{4}-\d{2}-\d{2})(?:T([01]\d|2[0-3]):00)?$/.exec(
    action,
  );
  if (move !== null && isDate(move[4])) {
    const [i, j] = [Number(move[1]), Number(move[2])];
    const which = move[3];
    const day = move[4] ?? "";
    const hour = move[5];
    return {
      ...body,
      options: body.options.map((o, k) =>
        k !== i ? o : o.map((e, m) => (m === j ? movedEnd(e, which, day, hour) : e)),
      ),
    };
  }
  const remove = /^remove:(\d+)$/.exec(action);
  if (remove !== null)
    return { ...body, options: body.options.filter((_, k) => k !== Number(remove[1])) };
  if (action === "option" && body.options.length < MAX_OPTIONS)
    return { ...body, options: [...body.options, [EMPTY_EVENT]] };
  // rc49: "+ Like A", a copy of A — the same events, the same identities — to change.
  const [first] = body.options;
  if (action === "like" && first !== undefined && body.options.length < MAX_OPTIONS)
    return { ...body, options: [...body.options, first] };
  const and = /^and:(\d+)$/.exec(action);
  if (and !== null) {
    const i = Number(and[1]);
    return {
      ...body,
      options: body.options.map((o, k) =>
        k === i && o.length < MAX_OPTION_EVENTS ? [...o, EMPTY_EVENT] : o,
      ),
    };
  }
  const drop = /^drop:(\d+):(\d+)$/.exec(action);
  if (drop !== null) {
    const [i, j] = [Number(drop[1]), Number(drop[2])];
    return {
      ...body,
      options: body.options
        .map((o, k) => (k === i ? o.filter((_, m) => m !== j) : o))
        .filter((o) => o.length > 0),
    };
  }
  return body;
}

/**
 * Who asking would email, by name: the group's who see what it plans, then the people chosen,
 * then the addresses typed (as their given name, else the address). Not you.
 */
async function askedNames(
  deps: AuthDeps,
  me: SignedIn,
  draft: AskDraft,
): Promise<readonly string[]> {
  const membership =
    draft.groupId === null
      ? null
      : await findGroupForMember(deps.storage, draft.groupId, me.personId);
  const members =
    membership === null
      ? new Map<string, string>()
      : new Map(
          (await listMembers(deps.storage, membership)).map((m) => [m.personId, m.shown.name]),
        );
  const fromGroup =
    membership === null
      ? []
      : (await groupDefaults(deps.storage, membership))
          .filter((d) => d.visibility === "FULL" || d.visibility === "DETAILS")
          .map((d) => d.personId)
          .filter((id) => id !== me.personId);
  const chosen = [
    ...new Set((draft.body.people ?? []).map((p) => p.id).filter((id) => !fromGroup.includes(id))),
  ];
  const known =
    chosen.length === 0
      ? new Map<string, string>()
      : new Map(
          (await listKnownPeople(deps.storage, me.personId)).map((k) => [k.personId, k.shown.name]),
        );
  return [
    ...fromGroup.map((id) => members.get(id) ?? "someone"),
    ...chosen.map((id) => known.get(id) ?? "someone"),
    ...draft.body.emails.map((e) => {
      const given = givenName(draft.body.names?.[e] ?? "");
      return given === "" ? e : given;
    }),
  ];
}

/** "Ann", "Ann and Bob", "Ann, Bob and Cy", "Ann, Bob, Cy and 2 others": three named, then counted. */
function namesLine(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  const rest = names.length - 3;
  return `${names.slice(0, 3).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/**
 * What asking does, as one sentence written whole for each case (DESIGN §10 rc63 K1): never
 * assembled from fragments that don't fit together.
 */
function readBack(
  draft: AskDraft,
  asked: readonly string[],
  makes: boolean,
  noMail: boolean,
): Html {
  const n = draft.body.options.length;
  const title = draft.body.title.trim();
  if (n === 0)
    return html`<p class="readback">Tap a day or a time above: each one is asked about, as A, B, C.</p>`;
  // rc50: one time and nobody to ask is an event, made at once; the button keeps its name.
  if (makes)
    return title === ""
      ? html`<p class="readback" data-nobody>Nobody to ask, so this makes it an event now and tells nobody.</p>`
      : html`<p class="readback" data-nobody>Nobody to ask, so this makes “${title}” an event now and tells nobody.</p>`;
  if (asked.length === 0)
    return html`<p class="readback" data-nobody>Nobody added. You can ask, then share one link in your group chat.</p>`;
  const who = namesLine(asked);
  const letters = [...LETTERS.slice(0, n)];
  const question =
    n === 1
      ? html`whether <strong>A</strong> works`
      : html`which of <strong>${letters.slice(0, -1).join(", ")} or ${letters.at(-1) ?? ""}</strong> works`;
  const about = title === "" ? "" : html` for “${title}”`;
  const then = n === 1 ? "If it does, it happens." : "One of them will happen.";
  return noMail
    ? asked.length === 1
      ? html`<p class="readback">Gives ${who} a link to copy and send them, asking ${question}${about}. ${then}</p>`
      : html`<p class="readback">Gives ${who} each a link to copy and send them, asking ${question}${about}. ${then}</p>`
    : html`<p class="readback">Emails ${who} in a minute, asking ${question}${about}. ${then}</p>`;
}

/**
 * What the Days view shows, as `m` carries it: a month (`2026-12`), or five weeks from a day's
 * week (`2026-12-03`). Unasked, it opens on the first option's week, else today's (rc62), so
 * a phone's first screen is mostly days you can pick, not the start of the month.
 */
function monthOf(body: AskBody, asked: string | null, today: string): string {
  if (asked !== null && shows(asked)) return asked;
  const first = body.options.flat().find((e) => DAY.test(e.startLocal.slice(0, 10)));
  return (first?.startLocal ?? today).slice(0, 10);
}

/** rc62: whether a tapped day is on what `m` shows, so the view stays put; else it moves there. */
function onShown(m: string, day: string): boolean {
  if (!shows(m) || !shows(day) || !DAY.test(day)) return false;
  const { start, end } = shownOf(m);
  return start.toString() <= day && day <= end.toString();
}

/**
 * The Days view (rc46), drawn by the server so it works without JavaScript: one Monday-first
 * month in whole weeks, with week numbers. A free day is a button that adds an option of the
 * defaults; a day with options links to each one's card, the sheet. Moving a month is a button
 * too, so it saves first like every other.
 */
function daysView(body: AskBody, month: string, today: string): Html {
  const shown = shownOf(month);
  const { start, end } = shown;
  const onDay = new Map<string, number[]>();
  // rc47: an all-day event's first and last day carry a grip on its letter, for dragging.
  const grips = new Map<string, Grip>();
  body.options.forEach((events, i) => {
    events.forEach((e, j) => {
      const a = e.startLocal.slice(0, 10);
      if (!DAY.test(a)) return;
      const z = e.allDay && DAY.test(e.endLocal) ? addDays(e.endLocal, -1) : a;
      for (let d = a; d <= z; d = addDays(d, 1))
        onDay.set(d, [...new Set([...(onDay.get(d) ?? []), i])]);
      if (!e.allDay || z < a) return;
      if (!grips.has(`${a}|${i}`)) grips.set(`${a}|${i}`, { j, ends: a === z ? "both" : "start" });
      if (a !== z && !grips.has(`${z}|${i}`)) grips.set(`${z}|${i}`, { j, ends: "end" });
    });
  });
  const weeks: Html[] = [];
  for (let w = start; Temporal.PlainDate.compare(w, end) <= 0; w = w.add({ days: 7 })) {
    const cells: Html[] = [html`<span class="wk">${String(w.weekOfYear ?? "")}</span>`];
    for (let k = 0; k < 7; k++) {
      const d = w.add({ days: k });
      const key = d.toString();
      // Dimmed: another month's days, or in weeks (rc62) the days already gone.
      const out = (shown.month === null ? key < today : d.month !== shown.month.month)
        ? " out"
        : "";
      const here = onDay.get(key);
      const label = `${d.day}`;
      cells.push(
        here !== undefined
          ? html`<span class="day has${out}" data-day="${key}"><b>${label}</b>${here.map((i) => {
              const g = grips.get(`${key}|${i}`);
              return html`<a class="letter" href="#o${i}" style="--x:var(--o${i % 8})" aria-label="${timesWord(body.options) === "times" ? "Time" : "Option"} ${LETTERS[i] ?? ""}"${g === undefined ? "" : html` data-grip="${String(i)}:${String(g.j)}" data-ends="${g.ends}" draggable="false"`}>${LETTERS[i] ?? ""}</a>`;
            })}</span>`
          : body.options.length < MAX_OPTIONS
            ? html`<button class="day${out}${key === today ? " today" : ""}" type="submit" name="act" value="add:${key}" aria-label="Add ${key}" data-day="${key}">${label}</button>`
            : html`<span class="day${out}" data-day="${key}">${label}</span>`,
      );
    }
    weeks.push(html`<div class="wkrow">${cells}</div>`);
  }
  const _d = body.defaults;
  return html`<div class="days">
<div class="row nav"><button type="submit" name="act" value="month:${shown.prev}" aria-label="${shown.month === null ? "Earlier weeks" : "Earlier month"}">‹</button><strong>${shown.title}</strong><button type="submit" name="act" value="month:${shown.next}" aria-label="${shown.month === null ? "Later weeks" : "Later month"}">›</button></div>
<div class="wkrow head"><span></span>${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((x) => html`<span>${x}</span>`)}</div>
${weeks}
</div>`;
}

/**
 * What a tap makes (rc46), under either view, so every save carries it: a day tapped in Days
 * is this time and length (no time: all day); an hour tapped in Hours is this length.
 */
function newOnes(body: AskBody): Html {
  const d = body.defaults;
  return html`<p class="row wrap newones"><span class="muted">New ones are</span> <label><span class="vh">From</span><input type="time" name="new_from" value="${d === undefined ? "19:00" : (d.from ?? "")}" /></label> <label><span class="vh">For</span><select name="new_hours">${HOURS.map(
    (h) =>
      html`<option value="${String(h)}"${(d?.hours ?? 2) === h ? html` selected` : ""}>${String(h)} h</option>`,
  )}</select></label> <span class="muted small">(no time: a day you tap is all day)</span></p>`;
}

/** Which end of an event a grip holds (rc47): both, for a one-day or one-hour event. */
interface Grip {
  readonly j: number;
  readonly ends: "start" | "end" | "both";
}

/** Hours shown in the Hours view: a day's waking hours. Earlier or later: the option's fields. */
const FIRST_HOUR = 7;
const LAST_HOUR = 22;
/** Days at a time in the Hours view: wide enough cells on a phone (rc46). */
const HOURS_DAYS = 4;
/** And where there is room (rc75): a whole week. */
const WEEK_DAYS = 7;

/** The first day the Hours view shows: asked for, else the first option's, else today. */
function fromOf(body: AskBody, asked: string | null, today: string): string {
  if (asked !== null && DAY.test(asked)) return asked;
  const first = body.options.flat().find((e) => DAY.test(e.startLocal.slice(0, 10)));
  return (first?.startLocal ?? today).slice(0, 10);
}

/** Which options a timed event covers in this hour of this day; all-day ones aside. */
function inHour(body: AskBody, day: string, hour: number): number[] {
  const a = `${day}T${String(hour).padStart(2, "0")}:00`;
  const z = `${day}T${String(hour + 1).padStart(2, "0")}:00`;
  const out = new Set<number>();
  body.options.forEach((events, i) => {
    for (const e of events)
      if (!e.allDay && e.startLocal !== "" && e.startLocal < z && (e.endLocal || e.startLocal) > a)
        out.add(i);
  });
  return [...out];
}

/**
 * The Hours view (rc46): four days at a time as an hour grid, drawn by the server like Days;
 * on a wide screen their whole week, Monday first (rc75). The page draws the days of both, and
 * its style shows those that belong to the width, so it is right without a script.
 * A free hour is a button that adds an option starting then, of the chosen length; an hour
 * with options carries their letters, links to their cards. All-day options sit above.
 */
function hoursView(body: AskBody, from: string, today: string): Html {
  const first = addDays(from, 0); // a day typed past its month's end, as the day it is
  const monday = weekStart(first);
  const [last, sunday] = [addDays(first, HOURS_DAYS - 1), addDays(monday, WEEK_DAYS - 1)];
  const days: string[] = [];
  for (let d = monday; d <= sunday || d <= last; d = addDays(d, 1)) days.push(d);
  // Which width a day is only drawn at: before or after the four, or after the week.
  const width = (day: string) =>
    day > sunday ? " wd-narrow" : day < first || day > last ? " wd-wide" : "";
  const allDay = (day: string) => {
    const out = new Set<number>();
    body.options.forEach((events, i) => {
      for (const e of events)
        if (e.allDay && DAY.test(e.startLocal) && e.startLocal <= day && e.endLocal > day)
          out.add(i);
    });
    return [...out];
  };
  const letters = (is: readonly number[]) =>
    is.map(
      (i) =>
        html`<a class="letter" href="#o${i}" style="--x:var(--o${i % 8})" aria-label="${timesWord(body.options) === "times" ? "Time" : "Option"} ${LETTERS[i] ?? ""}">${LETTERS[i] ?? ""}</a>`,
    );
  const full = body.options.length >= MAX_OPTIONS;
  // rc47: a timed event's first and last hour on screen carry a grip, for dragging that end.
  const grips = new Map<string, { readonly start: Html[]; readonly end: Html[] }>();
  const grip = (at: string, i: number, j: number, ends: Grip["ends"]) => {
    const g = grips.get(at) ?? { start: [], end: [] };
    (ends === "end" ? g.end : g.start).push(
      html`<span class="grip" data-grip="${String(i)}:${String(j)}" data-ends="${ends}" aria-hidden="true"></span>`,
    );
    grips.set(at, g);
  };
  body.options.forEach((events, i) => {
    events.forEach((e, j) => {
      // An end typed before its start, or at it, has no ends to drag yet.
      if (e.allDay || e.endLocal <= e.startLocal) return;
      const first = `${e.startLocal.slice(0, 13)}:00`;
      let last: string;
      try {
        // As typed, the end may not be a real time yet: then it shows no grips.
        const lastMinute = Temporal.PlainDateTime.from(e.endLocal).subtract({ minutes: 1 });
        last = `${lastMinute.toString().slice(0, 13)}:00`;
      } catch {
        return;
      }
      if (first === last) grip(first, i, j, "both");
      else {
        grip(first, i, j, "start");
        grip(last, i, j, "end");
      }
    });
  });
  const rows: Html[] = [];
  for (let h = FIRST_HOUR; h <= LAST_HOUR; h++) {
    const hh = String(h).padStart(2, "0");
    rows.push(
      html`<div class="hrow"><span class="hr">${hh}</span>${days.map((day) => {
        const here = inHour(body, day, h);
        const hour = `${day}T${hh}:00`;
        const g = grips.get(hour);
        return here.length > 0
          ? html`<span class="hour has${width(day)}" data-at="${hour}">${g?.start ?? ""}${letters(here)}${g?.end ?? ""}</span>`
          : full
            ? html`<span class="hour${width(day)}" data-at="${hour}"></span>`
            : html`<button class="hour${width(day)}" type="submit" name="act" value="addh:${hour}" aria-label="Add ${day} ${hh}:00" data-at="${hour}"></button>`;
      })}</div>`,
    );
  }
  const nav = (when: string, start: string, end: string, step: number, unit: string) =>
    html`<div class="row nav ${when}"><button type="submit" name="act" value="from:${addDays(start, -step)}" aria-label="Earlier ${unit}">‹</button><strong>${dayLabel(start)} – ${dayLabel(end)}</strong><button type="submit" name="act" value="from:${addDays(start, step)}" aria-label="Later ${unit}">›</button></div>`;
  return html`<div class="hours">
${nav("wd-narrow", first, last, HOURS_DAYS, "days")}${nav("wd-wide", monday, sunday, WEEK_DAYS, "week")}
<div class="hrow head"><span></span>${days.map((day) => html`<span${day === today || width(day) !== "" ? html` class="${day === today ? "today" : ""}${width(day)}"` : ""}>${dayLabel(day)}</span>`)}</div>
<div class="hrow allday"><span class="hr">all day</span>${days.map((day) => html`<span class="hour${allDay(day).length > 0 ? " has" : ""}${width(day)}">${letters(allDay(day))}</span>`)}</div>
${rows}
<p class="muted small">Earlier or later than ${String(FIRST_HOUR)}:00–${String(LAST_HOUR + 1)}:00: set it <span class="wd-narrow">below</span><span class="wd-wide">beside this</span>.</p>
</div>`;
}

/** Days or Hours: two views of the same options (rc46). Switching saves first. */
function viewSwitch(view: "days" | "hours"): Html {
  return html`<div class="seg viewswitch" role="group" aria-label="View"><button type="submit" name="act" value="view:days" aria-pressed="${String(view === "days")}">Days</button><button type="submit" name="act" value="view:hours" aria-pressed="${String(view === "hours")}">Hours</button></div>`;
}

/** rc58: a To earlier than From ends on the next day; the sheet says so beside it. */
const nextDay = (r: EventRow) => TIME.test(r.from) && TIME.test(r.to) && r.to < r.from;

/** rc63 K2: an event as its one line — "Thu 5 Nov · 19:00–23:00", its own name before it. */
function eventLine(r: EventRow & { readonly name: string }): string {
  const name = r.name.trim() === "" ? "" : `${r.name.trim()} · `;
  if (!DAY.test(r.day)) return `${name}No day yet`;
  if (!TIME.test(r.from))
    return DAY.test(r.last)
      ? `${name}${dayLabel(r.day)} – ${dayLabel(r.last)} · all day`
      : `${name}${dayLabel(r.day)} · all day`;
  if (!TIME.test(r.to)) return `${name}${dayLabel(r.day)} · from ${r.from}`;
  return `${name}${dayLabel(r.day)} · ${r.from}–${r.to}${nextDay(r) ? " (next day)" : ""}`;
}

/**
 * One event: its line, opening its fields in place (rc63 K2). A `<details>`, so it opens
 * without JavaScript; sharing a name, the browser keeps one open at a time. Closed fields are
 * still in the form, so every button saves them. Remove is inside, never on the line.
 */
function eventRow(
  i: number,
  j: number,
  r: EventRow & { readonly name: string },
  many: boolean,
  title: string,
  open: boolean,
): Html {
  const k = `o${i}e${j}`;
  return html`<div class="ev">${j > 0 ? html`<p class="and">and</p>` : ""}<details class="evline" name="ev" id="${k}"${open ? html` open` : ""}><summary><span class="dots">${eventLine(r)}</span></summary><div class="row wrap">
<label>Name <span class="muted small">(optional)</span><br /><input name="${k}name" maxlength="200" value="${r.name}" placeholder="${title.trim() === "" ? "As the question" : title.trim()}" /></label>
<label>Day<br /><input type="date" name="${k}day" value="${r.day}" /></label>
<label>From <span class="muted small">(empty: all day)</span><br /><input type="time" name="${k}from" value="${r.from}" /></label>
<label>To${nextDay(r) ? html` <span class="muted small">(next day)</span>` : ""}<br /><input type="time" name="${k}to" value="${r.to}" /></label>
<label>Last day <span class="muted small">(all day, several days)</span><br /><input type="date" name="${k}last" value="${r.last}" /></label>
${many ? html`<button type="submit" name="act" value="drop:${i}:${j}">Remove</button>` : ""}</div></details></div>`;
}

/**
 * The page's one hint line (rc63 K3, rc46's "one changing hint line"): what the next tap does.
 * It stands for the hints each button had.
 */
function hintLine(b: AskBody, view: "days" | "hours"): Html {
  const unit = view === "hours" ? "hour" : "day";
  const any = b.options.some((o) => o.some((e) => drawn(e, b.title) !== null));
  if (!any)
    return html`<p class="hint">Tap ${view === "hours" ? "an" : "a"} ${unit} to add it.</p>`;
  if (b.options.length >= MAX_OPTIONS)
    return html`<p class="hint">That's ${String(MAX_OPTIONS)} ${timesWord(b.options)}, the most: + and adds to one of them.</p>`;
  return html`<p class="hint">Tap another ${unit} for another ${timesWord(b.options) === "times" ? "time" : "option"}, or + and to add to A.</p>`;
}

/**
 * Time zone, folded to its line once it has one (rc63 K3). Blank, it stays open: the zone
 * guess fills it with JavaScript, and without it the field must be in view to be typed.
 */
function zoneField(tzid: string): Html {
  const field = html`<p><label>Time zone<br /><input id="tzid" name="tzid" list="zones" value="${tzid}" placeholder="Europe/Prague" /></label></p>`;
  return tzid === ""
    ? field
    : html`<details class="more"><summary><span class="dots">Times are in ${tzid} · Change</span></summary>${field}</details>`;
}

/** The note, folded to "+ Add a note" until one is written (rc63 K3); a written one is shown. */
function noteField(note: string): Html {
  const field = html`<p><label>Note <span class="muted">(optional — everyone asked sees it)</span><br /><textarea name="note" rows="2" maxlength="2000" class="wide">${note}</textarea></label></p>`;
  return note === ""
    ? html`<details class="more"><summary><span class="dots">+ Add a note for everyone asked</span></summary>${field}</details>`
    : field;
}

/** An event as the week rows draw it (rc49), or null while its time is still being typed. */
function drawn(e: AskBody["options"][number][number], title: string): PlanEventLike | null {
  const ok = e.allDay
    ? DAY.test(e.startLocal) && DAY.test(e.endLocal)
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.startLocal) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.endLocal);
  if (!ok || e.endLocal <= e.startLocal || e.sid === undefined) return null;
  const named = e.title?.trim() || title.trim();
  return {
    sid: e.sid,
    title: named === "" ? "Untitled" : named,
    allDay: e.allDay,
    startLocal: e.startLocal,
    endLocal: e.endLocal,
    who: [],
  };
}

/** An option's events as the week rows draw them: those with a time to draw. */
function drawnOf(body: AskBody, o: AskBody["options"][number] | undefined): PlanEventLike[] {
  const events = (o ?? []).flatMap((e) => {
    const d = drawn(e, body.title);
    return d === null ? [] : [d];
  });
  // Longer than an option may be: Ask says so, and its weeks aren't drawn.
  return withinYear(events) ? events : [];
}

/**
 * Option i's week rows (rc49): compared with A when it was made like A, or A alone instead
 * when seeing A. On the Ask page hue is the option (rc46): every event drawn is in its colour.
 */
function optionModel(
  body: AskBody,
  i: number,
  today: string,
  opts: { readonly seeing: boolean; readonly selected: string | null },
) {
  const a = drawnOf(body, body.options[0]);
  const here = drawnOf(body, body.options[i]);
  const first = body.options[0];
  const like = i > 0 && first !== undefined && madeLike(first, body.options[i] ?? []);
  const model = compareModel({
    agreed: [],
    events: opts.seeing ? a : here,
    base: like && !opts.seeing ? a : null,
    nameOf: () => "",
  });
  const hue = opts.seeing ? 0 : i % 8;
  const colours = new Map([...a, ...here].map((e) => [colourKey(e), hue]));
  const blocks = weekBlocks(model, {
    today,
    colours,
    nameOf: () => "",
    selected: opts.selected,
    picked: null,
    agreedOnly: false,
    more: 0,
  });
  return { model, blocks, hue, like };
}

/** "N changes from A", listed; or that it is the same as A. */
function changesFromA(model: ReturnType<typeof optionModel>["model"]): Html {
  const changes = model.lines.filter((l) => l.kind !== "warn" && l.primary);
  return model.changes === 0
    ? html`<span>Same as A — change something to make it a choice.</span>`
    : html`<details><summary>${String(model.changes)} change${model.changes > 1 ? "s" : ""} from A</summary>${lineList(changes)}</details>`;
}

/**
 * An option made like A (rc49), drawn as week rows of that option alone, its changes from A
 * marked and listed; "See A" draws A in its place instead. One option at a time, never two
 * layers blended (§10 *Plans*). The list of its events below stays the editor.
 */
function likeA(body: AskBody, i: number, today: string, seeing: boolean): Html {
  const { model, blocks } = optionModel(body, i, today, { seeing, selected: null });
  const letter = LETTERS[i] ?? "";
  const head = seeing
    ? html`<p class="row wrap"><span>Showing <strong>A</strong>, which ${letter} is like.</span> <button type="submit" name="act" value="see:">Back to ${letter}</button></p>`
    : html`<div class="row wrap">${changesFromA(model)} <button type="submit" name="act" value="see:${String(i)}">See A</button></div>`;
  return html`<div class="like">${head}${weeksHtml(
    blocks,
    { day: () => `#o${i}`, ribbon: () => `#o${i}` },
    { compareLetter: seeing ? null : "A", selColour: null, editing: false, hue: "option" },
  )}</div>`;
}

/** The option being edited on its week rows (rc49, A5b), and the event chosen in it. */
interface Editing {
  readonly i: number;
  readonly sid: string | null;
}

/**
 * The week-row editor behind an option's Edit (rc49, A5b; P4's): the option's week rows, one
 * of its events chosen. With JavaScript its first or last day is picked up and put down, or
 * dragged, and the script writes that event's own fields below and sends the form; a timed
 * one moves to the day tapped. Without it, those fields are the editor, as everywhere here.
 * Tapping another event chooses it: a button, so what was typed is saved first.
 */
function editWeeks(body: AskBody, editing: Editing, today: string): Html {
  const { i } = editing;
  const { model, blocks, hue, like } = optionModel(body, i, today, {
    seeing: false,
    selected: editing.sid,
  });
  const events = body.options[i] ?? [];
  const j = events.findIndex((e) => e.sid === editing.sid);
  const sel = events[j];
  const k = `o${i}e${j}`;
  const hint =
    sel === undefined
      ? "Its events show here once they have a day and a time. Tap one to move it."
      : sel.allDay
        ? "Tap its first or last day to pick it up, then tap where it goes. Or drag an end."
        : "Tap a day to move it there; its times are below.";
  return html`<div class="like edit">${like ? html`<div class="row wrap">${changesFromA(model)}</div>` : ""}
<p class="small muted" data-hint>${hint}</p>
<div data-plan-editor data-sel="${sel === undefined ? "" : (editing.sid ?? "")}" data-grab="" data-form="ask" data-kind="${sel?.allDay ? "days" : "time"}" data-from="${k}day" data-to="${k}last" data-day="${k}day">${weeksHtml(
    blocks,
    {
      day: () => `#o${i}`,
      ribbon: () => `#o${i}`,
      act: (r) => (r.kind === "plan" ? `edit:${String(i)}:${r.sid}` : null),
    },
    {
      compareLetter: like ? "A" : null,
      selColour: `var(--o${hue})`,
      editing: sel !== undefined,
      hue: "option",
    },
  )}</div>
<p><button type="submit" name="act" value="edit:">Done</button></p></div>`;
}

/** Right after a day was tapped (rc46): what it became, and Undo. */
function addedBar(b: AskBody, added: number | null): Html | "" {
  if (added === null) return "";
  const e = b.options[added]?.[0];
  if (e === undefined) return "";
  const last = e.allDay && DAY.test(e.endLocal) ? addDays(e.endLocal, -1) : e.startLocal;
  const when = e.allDay
    ? last > e.startLocal
      ? `${dayLabel(e.startLocal)} – ${dayLabel(last)}`
      : dayLabel(e.startLocal.slice(0, 10))
    : `${dayLabel(e.startLocal.slice(0, 10))}, ${e.startLocal.slice(11, 16)}`;
  return html`<p class="undo">Added ${when} as ${LETTERS[added] ?? ""} <button type="submit" name="act" value="remove:${String(added)}">Undo</button></p>`;
}

function askPage(
  draft: AskDraft,
  me: SignedIn,
  input: {
    readonly asked: readonly string[];
    /** rc50: asking makes an event at once (one time, nobody to ask). */
    readonly makesEvent: boolean;
    readonly saved: boolean;
    readonly problem: string | null;
    readonly month: string;
    readonly today: string;
    readonly view: "days" | "hours";
    /** The first day the Hours view shows. */
    readonly from: string;
    /** An option just added by tapping a day (rc46): its Undo. */
    readonly added: number | null;
    readonly people: AskPeople;
    /** The group the suggestions are narrowed to. */
    readonly filter: string | null;
    /** rc49: the option made like A that is showing A instead. */
    readonly seeing: number | null;
    /** rc49 (A5b): the option being edited on its week rows. */
    readonly editing: Editing | null;
    /** rc60: this instance sends no email; asking gives you each person's link to copy. */
    readonly noMail: boolean;
  },
): Html {
  const b = draft.body;
  const [first] = b.options;
  const options = b.options.map(
    (events, i) =>
      html`${i > 0 ? html`<p class="or">or</p>` : ""}<fieldset class="option" id="o${i}"><legend><span class="letter" style="--x:var(--o${i % 8})">${LETTERS[i] ?? "?"}</span>${i > 0 && first !== undefined && madeLike(first, events) ? " like A" : ""}</legend>
${
  input.editing?.i === i
    ? editWeeks(b, input.editing, input.today)
    : i > 0 && first !== undefined && madeLike(first, events)
      ? likeA(b, i, input.today, input.seeing === i)
      : ""
}
${events.map((e, j) => eventRow(i, j, { ...rowOf(e), name: e.title ?? "" }, events.length > 1 || b.options.length > 1, b.title, input.added === i || drawn(e, b.title) === null))}
<p class="row wrap">${events.length < MAX_OPTION_EVENTS ? html`<button type="submit" name="act" value="and:${i}">+ and</button>` : ""}${
        input.editing?.i === i
          ? ""
          : html` <button type="submit" name="act" value="edit:${String(i)}">Edit on the weeks</button>`
      }</p>
</fieldset>`,
  );
  // rc75: on a wide screen, What and Where on one line (ask-top), then the calendar (ask-when)
  // beside the options, the people and Ask (ask-rest); below that, the three one after another.
  return html`${PLAN_STYLE}<div class="pl ask" data-ask-drag>
${statusLine("draft", input.saved ? html` · <span class="muted">Saved</span>` : "")}
${input.problem === null ? "" : html`<p class="error">${input.problem}</p>`}
<form method="post" action="${ASK_PATH}/${draft.id}" id="ask">
<input type="hidden" name="csrf" value="${me.csrfToken}" />
<input type="hidden" name="m" value="${input.month}" />
<input type="hidden" name="v" value="${input.view}" />
<input type="hidden" name="d" value="${input.from}" />
${input.seeing === null ? "" : html`<input type="hidden" name="s" value="${String(input.seeing)}" />`}
${input.editing === null ? "" : html`<input type="hidden" name="x" value="${String(input.editing.i)}" /><input type="hidden" name="e" value="${input.editing.sid ?? ""}" />`}
${enterButton()}
<button type="submit" name="act" value="save" hidden data-drag-act></button>
<div class="ask-top wd-roomy">
<div><p><label>What<br /><input name="title" maxlength="200" value="${b.title}" class="wide" /></label></p>
${emojiField(b.emoji ?? "")}</div>
<p><label>Where <span class="muted">(optional)</span><br /><input name="location" maxlength="200" value="${b.location ?? ""}" class="wide" /></label></p>
</div>
<div class="ask-when">
<div class="row spread"><h2>When could it be</h2>${viewSwitch(input.view)}</div>
${input.view === "hours" ? hoursView(b, input.from, input.today) : daysView(b, input.month, input.today)}
${hintLine(b, input.view)}
${newOnes(b)}
${addedBar(b, input.added)}
</div>
<div class="ask-rest">
${options}
${b.options.length < MAX_OPTIONS ? html`<p class="row wrap"><button type="submit" name="act" value="option">+ A time</button>${b.options.length > 0 ? html`<button type="submit" name="act" value="like">+ Like A</button>` : ""}</p>` : ""}
${zoneField(b.tzid ?? "")}
${zoneOptions()}
${ZONE_GUESS}
<h2>Who</h2>
${peoplePicker({
  chips: chipsOf(b),
  known: input.people.known,
  levers: NO_LEVERS,
  filter: input.filter,
  lead: "Who are you asking? Everyone asked sees the whole question.",
  foldName: true,
  group: input.people.group,
  exclude: input.people.inGroup,
})}
${noteField(b.note ?? "")}
${readBack(draft, input.asked, input.makesEvent, input.noMail)}
<p class="small muted" data-typed hidden>The addresses typed above are asked too.</p>
<noscript><p class="small muted">Addresses typed above and not added yet are asked too.</p></noscript>
<div class="row wrap"><button class="primary" type="submit" name="act" value="ask" data-asked="${String(input.asked.length)}" data-by="${input.noMail ? "" : " by email"}">${
    input.asked.length === 0
      ? "Ask"
      : `Ask ${input.asked.length} ${input.asked.length === 1 ? "person" : "people"}${input.noMail ? "" : " by email"}`
  }</button><button type="submit" name="act" value="save">Save</button></div>
<p class="discard"><button type="submit" name="act" value="discard">Throw this question away</button></p>
</div>
</form></div>${emojiAssets()}${askDragAssets()}${askCountAssets()}${input.editing === null ? "" : editorScript()}`;
}

/** rc49: which option made like A is showing A, if that is still one. */
function seeingOf(value: string | undefined, body: AskBody): number | null {
  const i = Number.parseInt(value ?? "", 10);
  const [first] = body.options;
  const o = body.options[i];
  return Number.isInteger(i) &&
    i > 0 &&
    first !== undefined &&
    o !== undefined &&
    madeLike(first, o)
    ? i
    : null;
}

/**
 * rc49 (A5b): the option being edited, if it is still there, and its event chosen — by
 * identity, never by position. No event named: its first with a time to draw. An event named
 * that is no longer in the option closes the editor, rather than edit something else.
 */
function editingOf(x: string | undefined, sid: string | undefined, body: AskBody): Editing | null {
  const i = Number.parseInt(x ?? "", 10);
  const o = body.options[i];
  if (!Number.isInteger(i) || o === undefined) return null;
  const drawable = drawnOf(body, o);
  if (sid === undefined || sid === "") return { i, sid: drawable[0]?.sid ?? null };
  if (!o.some((e) => e.sid === sid)) return null;
  return { i, sid: drawable.some((e) => e.sid === sid) ? sid : (drawable[0]?.sid ?? null) };
}

/** Where option i is after an action that removes an option, or null if it was that one. */
function optionAfter(i: number, action: string, before: AskBody): number | null {
  const remove = /^remove:(\d+)$/.exec(action);
  const drop = /^drop:(\d+):\d+$/.exec(action);
  const k = Number(remove?.[1] ?? drop?.[1] ?? -1);
  const gone = remove !== null || (drop !== null && before.options[k]?.length === 1);
  if (!gone) return i;
  if (k === i) return null;
  return k < i ? i - 1 : i;
}

/** The editor after a button: opened or closed by Edit and Done, else carried, if still there. */
function editingNext(
  form: Record<string, unknown>,
  action: string,
  before: AskBody,
  after: AskBody,
  seeing: boolean,
): Editing | null {
  const edit = /^edit:(\d*)(?::(.+))?$/.exec(action);
  if (edit !== null) return editingOf(edit[1], edit[2], after);
  if (seeing) return null;
  const i = Number.parseInt(str(form, "x"), 10);
  if (!Number.isInteger(i)) return null;
  const now = optionAfter(i, action, before);
  if (now === null) return null;
  // Its chosen event removed from the list: the editor stays, on the option's first.
  const sid = str(form, "e");
  const dropped =
    action.startsWith(`drop:${String(i)}:`) &&
    !(after.options[now] ?? []).some((e) => e.sid === sid);
  return editingOf(String(now), dropped ? "" : sid, after);
}

function addedOf(value: string | undefined, body: AskBody): number | null {
  const i = Number.parseInt(value ?? "", 10);
  return Number.isInteger(i) && i >= 0 && i < body.options.length ? i : null;
}

/** What a refused Ask says, or null for an error that isn't a refusal. */
export function askProblem(err: unknown): string | null {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Check the form.";
  if (err instanceof PollInputError || err instanceof UnreachableAddressError) return err.message;
  if (err instanceof LimitReachedError) return err.message;
  return null;
}

export function registerAskRoutes(app: Hono<AppEnv>, deps: AuthDeps): void {
  const notFound = (c: Context<AppEnv>) =>
    c.html(page(c, "Not found", html`<h1>Not found</h1><p><a href="/">Your events</a></p>`), 404);

  // Starting writes a draft, so it is a POST (§13: GET never mutates).
  app.post(ASK_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const group = str(form, "group");
    const draft = await startAskDraft(deps.storage, {
      authorId: me.personId,
      groupId: group === "" ? null : group,
      now: deps.now(),
    });
    if (draft === null) return notFound(c);
    // A new question starts with one time to fill in, and (rc72 P2) the name typed on home, its
    // emoji taken from it as beside Add (rc84).
    const { emoji, name } = leadingEmoji(str(form, "title"));
    await saveAskDraft(deps.storage, {
      id: draft.id,
      authorId: me.personId,
      body: withSids({
        ...draft.body,
        title: name.slice(0, 200),
        emoji,
        options: [[EMPTY_EVENT]],
      }),
      now: deps.now(),
    });
    return c.redirect(`${ASK_PATH}/${draft.id}`, 303);
  });

  app.get(`${ASK_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const draft = await findAskDraft(deps.storage, {
      id: c.req.param("id"),
      authorId: me.personId,
    });
    if (draft === null) return notFound(c);
    // A new draft has no zone until its form is sent: the one your events are in, then.
    const zone = draft.body.tzid ?? clockOf(await listEventsFor(deps.storage, me.personId));
    const today = todayIn(deps.now(), zone);
    return c.html(
      page(
        c,
        "Ask when",
        askPage(draft, me, {
          asked: await askedNames(deps, me, draft),
          makesEvent: await makesEvent(deps.storage, draft, me.personId),
          saved: c.req.query("saved") === "1",
          problem: null,
          month: monthOf(draft.body, c.req.query("m") ?? null, today),
          today,
          view: c.req.query("v") === "hours" ? "hours" : "days",
          from: fromOf(draft.body, c.req.query("d") ?? null, today),
          added: addedOf(c.req.query("added"), draft.body),
          people: await askPeople(deps, me, draft),
          filter: (c.req.query("f") ?? "").slice(0, 64) || null,
          seeing: seeingOf(c.req.query("s"), draft.body),
          editing: editingOf(c.req.query("x"), c.req.query("e"), draft.body),
          noMail: deps.noMail === true,
        }),
      ),
    );
  });

  app.post(`${ASK_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const id = c.req.param("id");
    const draft = await findAskDraft(deps.storage, { id, authorId: me.personId });
    if (draft === null) return notFound(c);
    const action = str(form, "act");
    if (action === "discard") {
      await discardAskDraft(deps.storage, { id, authorId: me.personId });
      return c.redirect("/", 303);
    }
    // Every button saves first: nothing typed is lost by any tap.
    const before = bodyOf(form, draft.body);
    const typed = act(before, action);
    // A picker button (rc48) changes who is asked; the rest of the form is saved with it.
    const pick = pickerAction(form);
    let filter = carriedFilter(form);
    let body = typed;
    if (pick !== null) {
      const people = await askPeople(deps, me, draft);
      const picked = applyPick({
        chips: chipsOf(typed),
        action: pick,
        known: people.known,
        max: MAX_ASK_EMAILS,
        filter,
        exclude: people.inGroup,
      });
      body = { ...typed, ...fromChips(picked.chips) };
      filter = picked.filter;
    }
    body = withSids(body);
    const now = deps.now();
    await saveAskDraft(deps.storage, { id, authorId: me.personId, body, now });
    if (action !== "ask") {
      // The view, month and days stay where they were shown; a tap's Undo comes back too.
      const q = new URLSearchParams({ saved: "1" });
      const view = /^view:(days|hours)$/.exec(action)?.[1] ?? str(form, "v");
      if (view === "hours") q.set("v", "hours");
      const month = /^month:(\d{4}-\d{2}(?:-\d{2})?)$/.exec(action)?.[1] ?? str(form, "m");
      const from = /^from:(\d{4}-\d{2}-\d{2})$/.exec(action)?.[1] ?? str(form, "d");
      const tapped = /^(?:addh?|span):(\d{4}-\d{2}-\d{2})/.exec(action)?.[1];
      const into = tapped === undefined ? null : tappedInto(before, typed);
      if (tapped !== undefined && into !== null) {
        // rc62: the view stays where it was if the day is on it, else opens on its week.
        q.set("m", onShown(month, tapped) ? month : tapped);
        q.set("added", String(into));
      } else if (shows(month)) q.set("m", month);
      if (view === "hours" && DAY.test(from)) q.set("d", from);
      if (filter !== null) q.set("f", filter);
      // rc49: "See A" is a view of one option, kept like the month until "Back"; the editor
      // behind Edit (A5b) is kept the same way until "Done". One at a time: each ends the other.
      const see = /^see:(\d*)$/.exec(action);
      const edit = /^edit:(\d*)(?::(.+))?$/.exec(action);
      const seeing = edit === null ? seeingOf(see === null ? str(form, "s") : see[1], body) : null;
      const editing = editingNext(form, action, draft.body, body, see !== null);
      if (seeing !== null) q.set("s", String(seeing));
      if (editing !== null) {
        q.set("x", String(editing.i));
        if (editing.sid !== null) q.set("e", editing.sid);
      }
      return c.redirect(
        `${ASK_PATH}/${id}?${q.toString()}${editing === null ? "" : `#o${editing.i}`}`,
        303,
      );
    }
    const saved: AskDraft = { ...draft, body, updatedAt: now };
    const asking = { id, authorId: me.personId, now, limits: deps.limits };
    let asked: Awaited<ReturnType<typeof askDraft>>;
    try {
      // rc72 P2: picking never needs a name; sending does, asked for here, with the rest kept.
      if (body.title.trim() === "")
        throw new PollInputError("Give it a name before asking: what are you planning?");
      // rc50: one time and nobody to ask is made as an event, and the page after is its own.
      if (await makesEvent(deps.storage, saved, me.personId)) {
        const made = await askAsEvent(deps.storage, asking);
        if (made === null) return notFound(c);
        return c.redirect(`${EVENTS_PATH}/${made.eventId}`, 303);
      }
      asked = await askDraft(deps.storage, asking);
    } catch (err) {
      const message = askProblem(err);
      if (message === null) throw err;
      const today = todayIn(now, body.tzid);
      return c.html(
        page(
          c,
          "Ask when",
          askPage(saved, me, {
            asked: await askedNames(deps, me, saved),
            makesEvent: await makesEvent(deps.storage, saved, me.personId),
            saved: true,
            problem: message,
            month: monthOf(body, str(form, "m"), today),
            today,
            view: str(form, "v") === "hours" ? "hours" : "days",
            from: fromOf(body, str(form, "d"), today),
            added: null,
            people: await askPeople(deps, me, saved),
            filter,
            seeing: seeingOf(str(form, "s"), body),
            editing: editingOf(str(form, "x"), str(form, "e"), body),
            noMail: deps.noMail === true,
          }),
        ),
        400,
      );
    }
    if (asked === null) return notFound(c);
    // Emailing them waits a minute with Undo (A0): the thread page shows it. rc60: with no
    // email nothing is held; the thread page lists each person's own link to copy.
    if (deps.noMail !== true)
      await holdAction(deps.storage, {
        actorId: me.personId,
        threadId: asked.threadId,
        kind: "vote_links",
        now,
      });
    return c.redirect(
      `${PLANS_PATH}/${asked.threadId}${deps.noMail === true ? "#links" : ""}`,
      303,
    );
  });
}
