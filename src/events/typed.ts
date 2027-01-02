// SPDX-License-Identifier: AGPL-3.0-or-later

// What is typed beside Add (DESIGN §10 rc79, *A calendar of your own*): "dentist 14:30 1h" is
// "dentist", from 14:30, for an hour. Only times and lengths in figures are understood, which are
// written the same in English and Czech: 14:30, 2pm, 2:30 pm, 14:30-16:00, 1h, 1.5h, 1h30, 90 min.
// A time with no length is an hour, as the New event form starts with; with neither, it is all day.
//
// Whatever might mean something else is not guessed at: another day ("tomorrow", "5 March"), a
// time in words, two times, "at 7", "2:30", which is the middle of the night. It is then not
// `sure`, and Add opens the form instead of saving.
//
// An emoji first is the event's emoji (rc84): "🧗 climbing 18:00" is 🧗, "climbing", at 18:00.
//
// The page shows what was understood before Add is pressed, by a script of its own
// (web/add-typed.ts), which reads the text by these same rules. Add saves only when the two agree
// (readingOf), and tests/property/typed.property.test.ts holds them to each other.

import { leadingEmoji } from "../emoji.js";

export interface Typed {
  /** What it is called: what was typed, less the time and the length understood. */
  readonly title: string;
  /** In minutes from the day's midnight; past 1440 is the day after. Null when all day. */
  readonly times: { readonly from: number; readonly to: number } | null;
  /** Nothing in it could mean something else, so it can be saved as shown. */
  readonly sure: boolean;
}

const DAY_MINUTES = 1440;
const HOUR = 60;

/** Before a time, and dropped with it: "dentist at 14:30", "zubař v 14:30". */
const AT = ["at", "@", "from", "v", "ve", "od"];
/** Before a length: "for 1h", "na 90 min". */
const FOR = ["for", "na"];

/** Words that say another day, a time, or that it repeats: the form is where those are said. */
const SAYS_WHEN = new Set(
  `today tomorrow tonight noon midnight monday tuesday wednesday thursday friday saturday sunday
  every daily weekly monthly yearly
  dnes zítra zitra pozítří pozitri poledne půlnoci pulnoci pondělí pondeli úterý utery středa streda
  středu stredu čtvrtek ctvrtek pátek patek sobota sobotu neděle nedele neděli nedeli
  každý kazdy každé kazde každou kazdou denně denne týdně tydne měsíčně mesicne`.split(/\s+/),
);

/** Months, which say a date beside a number: "5 March", "Nov 5th", "29. října". */
const MONTHS = new Set(
  `january february march april may june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec
  leden únor březen duben květen červen červenec srpen září říjen listopad prosinec
  ledna února března dubna května června července srpna října listopadu prosince`.split(/\s+/),
);

const NUMBER = /^[0-9]+$/;
const STARTS_WITH_NUMBER = /^[0-9]/;
/** "29.10.", "3:2", "10/29", "2-4", "29." and "14h20x": figures that may be a date or a time. */
const MAY_SAY_WHEN = /^[0-9]+([:.,/–-][0-9]|\.$|h|min|am|pm)/;

/** "14:30," as "14:30", in small letters. */
const plain = (word: string | undefined) => (word ?? "").toLowerCase().replace(/[,;]+$/, "");

/** A time's minutes; -1 for what looks like one and can't be relied on; null for anything else. */
function timeOf(word: string): number | null {
  const m = /^([0-9]{1,2})(:[0-9]{2})?(am|pm)?$/.exec(word);
  if (m === null || (m[2] === undefined && m[3] === undefined)) return null;
  const [hours, half] = [m[1] ?? "", m[3]];
  const hour = Number(hours);
  const minute = Number((m[2] ?? ":00").slice(1));
  if (minute > 59) return -1;
  if (half !== undefined)
    return hour < 1 || hour > 12 ? -1 : ((hour % 12) + (half === "pm" ? 12 : 0)) * HOUR + minute;
  // "2:30" is written for the afternoon as often as for the night.
  if (hour > 23 || (hours.length === 1 && hour >= 1 && hour <= 6)) return -1;
  return hour * HOUR + minute;
}

/** "14:30-16:00" as its two times; -1 when it can't be relied on; null when it isn't two times. */
function spanOf(word: string): { readonly from: number; readonly to: number } | -1 | null {
  const parts = word.split(/[–-]/);
  if (parts.length !== 2) return null;
  const [a, z] = [parts[0] ?? "", parts[1] ?? ""];
  const [from, to] = [timeOf(a), timeOf(z)];
  if (from === null || to === null) return null;
  // "2:30-4pm": which half of the day the first is in isn't said.
  const halves = [a, z].filter((t) => t.endsWith("m")).length;
  if (from < 0 || to < 0 || from === to || halves === 1) return -1;
  return { from, to: to < from ? to + DAY_MINUTES : to };
}

/** A length's minutes, and whether it is whole hours, which minutes may follow: "1h 30min". */
function lengthOf(word: string): { readonly minutes: number; readonly whole: boolean } | null {
  const hours = /^([0-9]{1,2})([.,]5)?h$/.exec(word);
  if (hours !== null)
    return {
      minutes: Number(hours[1]) * HOUR + (hours[2] === undefined ? 0 : 30),
      whole: hours[2] === undefined,
    };
  const both = /^([0-9]{1,2})h([0-5][0-9])(min)?$/.exec(word);
  if (both !== null) return { minutes: Number(both[1]) * HOUR + Number(both[2]), whole: false };
  const minutes = /^([0-9]{1,3})min$/.exec(word);
  return minutes === null ? null : { minutes: Number(minutes[1]), whole: false };
}

export function readTyped(text: string): Typed {
  const words = text.split(" ").filter((w) => w !== "");
  const whole = words.join(" ");
  const unclear: Typed = { title: whole, times: null, sure: false };
  const title: string[] = [];
  let span: { readonly from: number; readonly to: number } | null = null;
  let start: number | null = null;
  let length: number | null = null;
  /** The word before was a length of whole hours. */
  let hoursJust = false;
  let sure = true;
  const drop = (before: readonly string[]) => {
    if (before.includes(plain(title.at(-1)))) title.pop();
  };
  for (let i = 0; i < words.length; i++) {
    const own = plain(words[i]);
    const next = plain(words[i + 1]);
    // "2 pm", "90 min", "1 h": a figure and its unit, written apart.
    const apart = /^[0-9:.,]+$/.test(own) && /^(am|pm|h|min)$/.test(next);
    let word = apart ? own + next : own;
    let used = apart ? 2 : 1;
    // "14:30 - 16:00"
    const then = plain(words[i + 2]);
    if ((next === "-" || next === "–") && timeOf(own) !== null && timeOf(then) !== null) {
      word = `${own}-${then}`;
      used = 3;
    }
    const minutes = lengthOf(word);
    if (minutes !== null) {
      if (length === null) {
        drop(FOR);
        length = minutes.minutes;
      } else if (hoursJust && word.endsWith("min") && minutes.minutes < HOUR)
        length += minutes.minutes;
      else return unclear;
      hoursJust = minutes.whole;
      i += used - 1;
      continue;
    }
    hoursJust = false;
    const time = timeOf(word);
    const two = spanOf(word);
    if (time !== null || two !== null) {
      if (time === -1 || two === -1 || start !== null || span !== null) return unclear;
      drop(AT);
      start = time;
      span = two;
      i += used - 1;
      continue;
    }
    const before = plain(title.at(-1));
    if (
      SAYS_WHEN.has(own) ||
      MAY_SAY_WHEN.test(own) ||
      (NUMBER.test(own) && AT.includes(before)) ||
      (MONTHS.has(own) && (STARTS_WITH_NUMBER.test(before) || STARTS_WITH_NUMBER.test(next)))
    )
      sure = false;
    title.push(words[i] ?? "");
  }
  if (length !== null && (length === 0 || length > DAY_MINUTES || start === null)) return unclear;
  if (start !== null) span = { from: start, to: start + (length ?? HOUR) };
  return { title: title.join(" "), times: span, sure: sure && title.length > 0 };
}

/** What was typed beside Add, with the emoji it begins with (rc84) taken from the name. */
export interface TypedEvent extends Typed {
  readonly emoji: string | null;
}

export function readTypedEvent(text: string): TypedEvent {
  const { emoji, name } = leadingEmoji(text);
  return { ...readTyped(name), emoji };
}

/** What was understood, on a day, in one line: the page's script sends the one it showed. */
export function readingOf(typed: Typed & Partial<TypedEvent>, day: string): string {
  const { times, emoji } = typed;
  const named = emoji == null ? typed.title : `${emoji} ${typed.title}`;
  return `${day}|${times === null ? "" : `${times.from}-${times.to}`}|${named}`;
}
