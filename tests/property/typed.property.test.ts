// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { expect, test } from "vitest";
import { readingOf, readTyped, readTypedEvent } from "../../src/events/typed.js";
import { propertySettings } from "./budget.js";
import { loadTyped } from "./typed-script.js";

// What is typed beside Add (DESIGN §10 rc79, E1): whatever it is, the page's script understands
// what the server does, so what is shown is what is saved; and a time and a length put anywhere
// around a name are the ones understood.

const script = loadTyped();

const WORDS = [
  ..."at @ from v ve od for na h min am pm - – , ; . 0 1 2 6 7 12 13 24 59 60 90 2026".split(" "),
  ..."14:30 2:30 02:30 0:00 23:59 24:00 14:60 9:5 1:1 14:30, 2pm 12am 12pm 0pm 13pm 2:30pm".split(
    " ",
  ),
  ..."14:30-15:30 22:00–2am 2-4pm 2:30-4pm 14:30-14:30 9-17 14.30 1h 0h 1.5h 1,5h 24h 25h 1h30".split(
    " ",
  ),
  ..."1h30min 30min 0min 90min 999min 14h 29.10. 29. 10/29 3:2 5th 90s Dentist Zubař".split(" "),
  // Every word that says when, in both languages, in capitals too.
  ..."today Tomorrow tonight noon midnight monday tuesday wednesday thursday friday saturday".split(
    " ",
  ),
  ..."sunday every daily weekly monthly yearly dnes zítra zitra pozítří pozitri poledne".split(" "),
  ..."půlnoci pulnoci pondělí pondeli úterý utery středa streda středu stredu čtvrtek".split(" "),
  ..."ctvrtek PÁTEK patek sobota sobotu neděle nedele neděli nedeli každý kazdy každé".split(" "),
  ..."kazde každou kazdou denně denne týdně tydne měsíčně mesicne".split(" "),
  ..."january february March april may june july august september october november december".split(
    " ",
  ),
  ..."jan feb mar apr jun jul aug sep sept oct nov dec leden únor březen duben květen".split(" "),
  ..."červen červenec srpen září říjen listopad prosinec ledna února března dubna května".split(
    " ",
  ),
  ..."června července srpna října listopadu prosince".split(" "),
];

function drawText(tc: hegel.TestCase): string {
  const words = Array.from({ length: tc.draw(gs.integers({ minValue: 0, maxValue: 6 })) }, () =>
    tc.draw(gs.integers({ minValue: 0, maxValue: 9 })) > 0
      ? tc.draw(gs.sampledFrom(WORDS))
      : tc.draw(gs.text({ maxSize: 6 })),
  );
  return words.join(tc.draw(gs.sampledFrom([" ", " ", "  "])));
}

test("the page's script understands exactly what the server does", () => {
  // Each word by itself and beside a number, whatever is drawn below.
  for (const word of WORDS)
    for (const text of [word, `${word} 5`, `5 ${word}`, `at ${word}`, `x 14:30 ${word}`])
      expect(script.read(text), text).toEqual(readTyped(text));
  hegel.test((tc) => {
    const text = drawText(tc);
    const typed = readTyped(text);
    expect(script.read(text)).toEqual(typed);
    expect(script.reading(typed, "2026-10-29")).toBe(readingOf(typed, "2026-10-29"));
  }, propertySettings);
});

test("a time and a length are understood wherever they are, and leave the name as it was", () => {
  const two = (n: number) => String(n).padStart(2, "0");
  hegel.test((tc) => {
    const names = ["Dentist", "Zubař", "Dinner with Eva", "Room 12", "Tea for 6", "Oběd"];
    const name = tc.draw(gs.sampledFrom(names));
    const from = tc.draw(gs.integers({ minValue: 0, maxValue: 1439 }));
    const minutes = tc.draw(gs.integers({ minValue: 1, maxValue: 999 }));
    const time = `${two(Math.floor(from / 60))}:${two(from % 60)}`;
    const length = tc.draw(gs.sampledFrom([null, `${minutes}min`, `${minutes} min`]));
    const at = tc.draw(gs.sampledFrom(["", "at ", "v "]));
    const said = [`${at}${time}`, ...(length === null ? [] : [length])];
    const text = tc.draw(gs.booleans()) ? [name, ...said] : [...said, name];
    expect(readTyped(text.join(" "))).toEqual({
      title: name,
      times: { from, to: from + (length === null ? 60 : minutes) },
      sure: true,
    });
  }, propertySettings);
});

const EMOJI = ["🧗", "🇨🇿", "👍🏽", "👨‍👩‍👧", "1️⃣", "❤️"];
const PARTS = ["\u200D", "\uFE0F", "\u20E3", "🏽", "🇨", "❤", "1", "#", "a", " ", "\uD83E"];

test("the page's script takes the same emoji first as the server (rc84)", () => {
  hegel.test((tc) => {
    const first = Array.from({ length: tc.draw(gs.integers({ minValue: 0, maxValue: 3 })) }, () =>
      tc.draw(gs.sampledFrom([...EMOJI, ...PARTS])),
    );
    const text = `${first.join("")}${tc.draw(gs.sampledFrom(["", " "]))}${drawText(tc)}`;
    const typed = readTypedEvent(text);
    expect(script.readEvent(text)).toEqual(typed);
    expect(script.reading(typed, "2027-01-07")).toBe(readingOf(typed, "2027-01-07"));
  }, propertySettings);
});
