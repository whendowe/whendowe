// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { type Dated, daysOf, type InstantOf, instants, plusDays, wallMs } from "./day-list.js";

// Where things go in an hour grid (DESIGN §10 rc79, *Hours, beside the month*): a column for each
// day, what has hours as a block in it, beside what it overlaps, and what has none, whole days and
// what takes a day or more, in a row above them.
// Pure: it places what it is given and reads nothing. One grid has one clock, `zone`, its reader's
// as far as their events tell it (clockOf): a call at 20:00 in New York is at 02:00 the next day in
// Prague's. A date alone is that date anywhere.

/** Minutes a block is drawn for at least, so that there is something to read and to tap. */
export const SHORTEST = 30;
/** Lines above the hours, and side by side if not told otherwise: as many as a day of the month. */
const MOST = 3;
/** Where a grid opens with nothing in it: in the morning, where Ask's hours begin. */
const MORNING = 7;
/** What starts before this hour doesn't say where it opens. */
const EARLY = 6;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;

/** Something in the grid: where not all fit, those that come `first` are placed before the others. */
interface Ranked {
  readonly first?: boolean;
}

/** A place in a day's column: minutes from its midnight, by the clock on the wall. */
interface Spot {
  readonly from: number;
  readonly to: number;
  /** Which of `lanes` side by side it is in, from 0. */
  readonly lane: number;
  readonly lanes: number;
}

export interface Block<T> extends Spot {
  readonly row: T;
  /** When it is by the grid's clock. */
  readonly shown: Dated;
  /** It began on the day before; it goes on into the next. */
  readonly before: boolean;
  readonly after: boolean;
}

/** Where more is on at once than there are lanes: how many, in place of their blocks. */
export interface More extends Spot {
  readonly more: number;
}

/** A row above the hours, on one of its days: on the same line on each of them. */
export interface Above<T> {
  readonly row: T;
  readonly shown: Dated;
  readonly line: number;
  readonly before: boolean;
  readonly after: boolean;
}

export interface Column<T> {
  readonly day: string;
  readonly above: readonly Above<T>[];
  /** How many more there are above than lines for them. */
  readonly aboveMore: number;
  /** In the order they start, so that reading and the Tab key go down the day. */
  readonly blocks: readonly (Block<T> | More)[];
  /** The minutes things start at on this day, the counted ones too. */
  readonly starts: readonly number[];
}

/** A wall clock in `tzid` as `zone` has it, as a number (wallMs). */
function wallIn(local: string, tzid: string | null, zone: string | null, at: InstantOf): number {
  const wall = wallMs(local);
  if (tzid === null || zone === null || tzid === zone) return wall;
  const ms = at(local, tzid);
  // Most other zones show the same: Berlin's clock is Prague's.
  if (at(local, zone) === ms) return wall;
  const there = Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
  return ms + there.offsetNanoseconds / 1e6;
}

const localOf = (wall: number) => new Date(wall).toISOString().slice(0, 16);

/** When something is, by the grid's clock. */
function shownAt(when: Dated, zone: string | null, at: InstantOf): Dated {
  if (when.allDay) return when;
  const { startLocal, endLocal, tzid } = when;
  const start = wallIn(startLocal, tzid, zone, at);
  const end = wallIn(endLocal, tzid, zone, at);
  // As the clocks go back, one may end at an hour before the one it began at: it is as long as it is.
  const long = end > start ? 0 : at(endLocal, tzid) - at(startLocal, tzid);
  const until = long > 0 ? start + long : end;
  return { ...when, startLocal: localOf(start), endLocal: localOf(until), tzid: zone };
}

/** The first lane, or line, that is free: `taken` has where each one's last ends. */
function firstFree(taken: number[], from: number, to: number): number {
  const free = taken.findIndex((until) => until <= from);
  const lane = free < 0 ? taken.length : free;
  taken[lane] = to;
  return lane;
}

type Placed<T> = Omit<Block<T>, "lane" | "lanes">;

const overlap = (a: Placed<unknown>, b: Placed<unknown>) => a.from < b.to && b.from < a.to;

/**
 * Lanes for more than fit: those that come `first`, then the others, each by its start, in the first
 * lane with room, or in none of the `fit` there are. None of the others is in one while it overlaps
 * a first one that isn't: what is yours is never only counted beside a maybe.
 */
function byRank<T extends Ranked>(cluster: readonly Placed<T>[], fit: number) {
  const lanes: Placed<T>[][] = Array.from({ length: fit }, () => []);
  const left: Placed<T>[] = [];
  const first = cluster.filter((b) => b.row.first === true);
  for (const b of [...first, ...cluster.filter((b) => b.row.first !== true)]) {
    const passed = b.row.first !== true && left.some((l) => l.row.first === true && overlap(l, b));
    const lane = passed ? undefined : lanes.find((on) => !on.some((o) => overlap(o, b)));
    (lane ?? left).push(b);
  }
  return { lanes, left: left.sort((a, b) => a.from - b.from) };
}

/**
 * Blocks that overlap, directly or through others, beside each other, each as wide as the next. With
 * `abreast` 1 there is only room for one, and for a number beside it saying how many more there are.
 */
function together<T extends Ranked>(
  cluster: readonly Placed<T>[],
  abreast: number,
): (Block<T> | More)[] {
  const taken: number[] = [];
  const all = cluster.map((b) => ({ ...b, lane: firstFree(taken, b.from, b.to) }));
  if (taken.length <= abreast) return all.map((b) => ({ ...b, lanes: taken.length }));
  const one = abreast === 1;
  const lanes = one ? 2 : abreast;
  // The last lane has what is left over: one on its own as itself, several at once as a number.
  const last = lanes - 1;
  const placed = byRank(cluster, last);
  const runs: { rest: Placed<T>[]; from: number; to: number }[] = [];
  for (const b of placed.left) {
    const run = runs.at(-1);
    if (run === undefined || run.to <= b.from) runs.push({ rest: [b], from: b.from, to: b.to });
    else {
      run.rest.push(b);
      run.to = Math.max(run.to, b.to);
    }
  }
  const drawn: (Block<T> | More)[] = placed.lanes.flatMap((on, lane) =>
    on.map((b) => ({ ...b, lane, lanes })),
  );
  for (const { rest, from, to } of runs) {
    if (rest.length === 1 && !one) drawn.push(...rest.map((b) => ({ ...b, lane: last, lanes })));
    else drawn.push({ more: rest.length, from, to, lane: last, lanes });
  }
  return drawn.sort((a, b) => a.from - b.from || a.lane - b.lane);
}

/** A day's blocks, side by side where they overlap as they are drawn. */
function inLanes<T extends Ranked>(
  blocks: readonly Placed<T>[],
  abreast: number,
): (Block<T> | More)[] {
  const out: (Block<T> | More)[] = [];
  let cluster: Placed<T>[] = [];
  let until = 0;
  for (const b of [...blocks].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (b.from >= until) {
      out.push(...together(cluster, abreast));
      cluster = [];
    }
    cluster.push(b);
    until = Math.max(until, b.to);
  }
  return [...out, ...together(cluster, abreast)];
}

/** The part of a time on `day`, in its column. */
function partOn<T>(row: T, shown: Dated, day: string): Placed<T> {
  const midnight = wallMs(day);
  const [start, end] = [wallMs(shown.startLocal), wallMs(shown.endLocal)];
  const from = Math.max(0, Math.floor((start - midnight) / MINUTE_MS));
  const to = Math.min(DAY_MINUTES, Math.floor((end - midnight) / MINUTE_MS));
  // One too short to draw, late in the evening, is drawn up from midnight.
  const drawn = Math.min(from, DAY_MINUTES - SHORTEST);
  return {
    row,
    shown,
    from: drawn,
    to: Math.max(to, drawn + SHORTEST),
    before: start < midnight,
    after: end > midnight + DAY_MS,
  };
}

/**
 * The columns of `days`, which are in order and next to each other. Give it what is on two days
 * either side as well: by another clock it may be on these. At most `abreast` are side by side.
 */
export function hourGrid<T extends Ranked & { readonly when: Dated }>(
  rows: readonly T[],
  days: readonly string[],
  zone: string | null,
  at: InstantOf = instants(),
  abreast: number = MOST,
): Column<T>[] {
  const [first, last] = [days[0], days.at(-1)];
  if (first === undefined || last === undefined) return [];
  const blocks = new Map<string, Placed<T>[]>(days.map((d) => [d, []]));
  const above: { row: T; when: Dated; on: string[]; starts: number; ends: number }[] = [];
  for (const row of rows) {
    const when = shownAt(row.when, zone, at);
    const on = daysOf(when, first, last);
    const [start, end] = [wallMs(when.startLocal), wallMs(when.endLocal)];
    if (!when.allDay && end - start < DAY_MS) {
      for (const d of on) blocks.get(d)?.push(partOn(row, when, d));
      continue;
    }
    const starts = on[0];
    if (starts === undefined) continue;
    const from = wallMs(starts);
    above.push({ row, when, on, starts: from, ends: from + on.length * DAY_MS });
  }
  const lines: number[] = [];
  const bars = above
    .sort((a, b) => a.starts - b.starts || b.ends - a.ends)
    .map((a) => ({ ...a, line: firstFree(lines, a.starts, a.ends) }));
  return days.map((day) => {
    const here = bars.filter((b) => b.on.includes(day));
    const shown = here.filter((b) => b.line < MOST).sort((a, b) => a.line - b.line);
    return {
      day,
      above: shown.map(({ row, when, line }) => ({
        row,
        shown: when,
        line,
        before: when.startLocal.slice(0, 10) < day,
        after: daysOf(when, day, plusDays(day, 1)).length > 1,
      })),
      aboveMore: here.length - shown.length,
      blocks: inLanes(blocks.get(day) ?? [], abreast),
      starts: (blocks.get(day) ?? []).filter((b) => !b.before).map((b) => b.from),
    };
  });
}

/**
 * The hour a grid of these days opens at: the first anything on them starts in from 6:00 on, else in
 * the morning. What starts in the small hours doesn't decide: it would open a week on an empty night.
 */
export function opensAt<T>(columns: readonly Column<T>[]): number {
  const starts = columns.flatMap((c) => c.starts).filter((m) => m >= EARLY * 60);
  return starts.length === 0 ? MORNING : Math.floor(Math.min(...starts) / 60);
}
