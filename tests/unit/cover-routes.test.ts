// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { coverOfEvent } from "../../src/events/cover.js";
import { createEvent } from "../../src/events/event.js";
import { follow, followsFor } from "../../src/following/follow.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { orientationExif } from "../../src/people/picture-file.js";
import { EVENTS_PATH } from "../../src/web/layout.js";
import { addAccount, type Browser, browser, home } from "../property/one-browser.js";

// The picture on top of an event's page (DESIGN §10 *A picture and an emoji*, rc84 P1): the form
// for whoever may change its name, the band that links to all of it, the emoji's band without one;
// and not a trace of any of it for who sees only Busy.

const NOW = "2101-11-01T10:00:00.000Z";

const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const segment = (marker: number, data: readonly number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];
/** A JPEG the check takes, `w` by 40, as a phone made it: with where it was taken. */
function photo(w: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...orientationExif(1),
    ...segment(0xfe, [...new TextEncoder().encode("TAKEN-AT-50N-14E")]),
    ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    ...segment(0xc0, [8, ...be16(40), ...be16(w), 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...Array.from({ length: 40 }, () => 7),
    0xff,
    0xd9,
  ]);
}

/** Ann's event, with Bob, who sees only Busy, and Eva, who sees all and may only suggest. */
async function dinner(emoji: string | null = "🍲") {
  const ann = await browser({ now: () => NOW });
  await addAccount(ann, "ann@example.org");
  const [bob, eva] = [ann.another(), ann.another()];
  await addAccount(bob, "bob@example.org");
  await addAccount(eva, "eva@example.org");
  const idOf = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const { id } = await createEvent(ann.storage, {
    creatorId: await idOf("ann"),
    group: null,
    fields: {
      title: "Supper club",
      emoji,
      description: null,
      location: null,
      allDay: false,
      startLocal: "2101-11-21T18:00",
      endLocal: "2101-11-21T20:00",
      tzid: "Europe/Prague",
    },
    now: NOW,
    people: [
      { personId: await idOf("bob"), editTier: "edit", visibility: "BUSY" },
      { personId: await idOf("eva"), editTier: "propose", visibility: "FULL" },
    ],
  });
  const at = `${EVENTS_PATH}/${id}`;
  const send = async (b: Browser, fields: Record<string, string | Uint8Array<ArrayBuffer>>) => {
    const body = new FormData();
    body.set("csrf", (await home(b)).csrf);
    for (const [name, v] of Object.entries(fields))
      body.set(name, typeof v === "string" ? v : new File([v], "p.jpg", { type: "image/jpeg" }));
    return b.request(`${at}/picture`, { method: "POST", body });
  };
  const remove = async (b: Browser) =>
    b.request(`${at}/picture/remove`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrf: (await home(b)).csrf }).toString(),
    });
  const page = async (b: Browser, path = at) => (await b.request(path)).text();
  return { ann, bob, eva, id, at, send, remove, page, cover: () => coverOfEvent(ann.storage, id) };
}

it("without a picture the emoji is large in a band; with neither, the page is as it was", async () => {
  const d = await dinner();
  const page = await d.page(d.ann);
  expect(page).toContain(
    '<div class="top-emoji" aria-hidden="true"><span>🍲</span></div><h1>Supper club</h1>',
  );
  expect(page).toContain("<summary>Add a picture</summary>");
  const plain = await dinner(null);
  expect(await plain.page(plain.ann)).not.toMatch(/class="top-(emoji|cover)"/);
});

it("the band has the colour of the calendar it is from, as that person follows it", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { id: me } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const mine = { kind: "person", personId: me } as const;
  // The second calendar followed has the second colour.
  await follow(b.storage, mine, "https://dance.example/cal.ics", NOW);
  await follow(b.storage, mine, "https://wall.example/cal.ics", NOW);
  const wall = (await followsFor(b.storage, me)).find((f) => f.url.includes("wall"));
  expect(wall?.colour).toBe("f2");
  const event = await createEvent(b.storage, {
    creatorId: me,
    group: null,
    fields: {
      title: "Climbing",
      emoji: "🧗",
      description: null,
      location: null,
      allDay: true,
      startLocal: "2101-11-21",
      endLocal: "2101-11-22",
      tzid: null,
    },
    now: NOW,
    followedFrom: `${wall?.calendarId}/1`,
  });
  const text = await (await b.request(`${EVENTS_PATH}/${event.id}`)).text();
  expect(text).toContain('<div class="top-emoji wd-f2" aria-hidden="true">');
  expect(text).toContain(".wd-f2 { --fc: var(--f2); }");
});

it("an emoji its name begins with, as its calendar has it, is in the band and not in the name", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { id: me } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const event = await createEvent(b.storage, {
    creatorId: me,
    group: null,
    fields: {
      title: "🧗 Climbing",
      description: null,
      location: null,
      allDay: true,
      startLocal: "2101-11-21",
      endLocal: "2101-11-22",
      tzid: null,
    },
    now: NOW,
    followedFrom: "wall/1",
  });
  const text = await (await b.request(`${EVENTS_PATH}/${event.id}`)).text();
  expect(text).toMatch(/class="top-emoji"[^>]*><span>🧗<\/span><\/div><h1>Climbing/);
});

it("an editor puts one on top, says what it shows, and takes it off", async () => {
  const d = await dinner();
  const sent = await d.send(d.ann, {
    picture: photo(1000),
    small: photo(320),
    described: "  A table with <soup>  ",
  });
  expect([sent.status, sent.headers.get("location")]).toEqual([303, d.at]);
  const cover = await d.cover();
  expect(cover).toMatchObject({ described: "A table with <soup>" });
  expect(cover?.smallId).not.toBeNull();
  const url = `/picture/${cover?.id}`;
  const page = await d.page(d.ann);
  expect(page).toContain(
    `<a class="top-cover" href="${url}"><img src="${url}" alt="A table with &lt;soup&gt;" /><span class="wd-sr">See all of the picture</span></a><h1><span aria-hidden="true">🍲</span> Supper club</h1>`,
  );
  expect(page).not.toContain('class="top-emoji"');
  expect(page).toContain("added a picture");
  // Served as an account's is, with what the phone wrote in it taken out.
  const file = await d.ann.request(url);
  expect(file.headers.get("content-type")).toBe("image/jpeg");
  expect(new TextDecoder("latin1").decode(await file.arrayBuffer())).not.toContain("TAKEN-AT");

  // No file: only what it shows is changed.
  expect((await d.send(d.ann, { described: "Soup" })).status).toBe(303);
  expect(await d.cover()).toEqual({ ...cover, described: "Soup" });

  // A "small" copy that isn't small is not kept as one.
  await d.send(d.ann, { picture: photo(900), small: photo(900) });
  expect(await d.cover()).toMatchObject({ smallId: null, described: null });
  expect((await d.ann.request(url)).status).toBe(404);

  expect((await d.remove(d.ann)).status).toBe(303);
  expect(await d.cover()).toBeNull();
  expect(await d.page(d.ann)).toContain("removed the picture");
});

it("says why one is refused, with what was typed, and keeps the one there was", async () => {
  const d = await dinner();
  await d.send(d.ann, { picture: photo(1000) });
  const was = await d.cover();
  const gif = new TextEncoder().encode("GIF89a and the rest");
  const refused = await d.send(d.ann, { picture: gif, described: "Soup" });
  expect(refused.status).toBe(400);
  const page = await refused.text();
  expect(page).toContain('<details class="cover-form" id="picture" open>');
  expect(page).toMatch(/<p class="error">That file isn(?:'|&#39;)t a JPEG, PNG or WebP photo\./);
  expect(page).toMatch(/name="described"[^>]* value="Soup"/);
  const long = await d.send(d.ann, { picture: new Uint8Array(800 * 1024) });
  expect(long.status).toBe(413);
  expect(await long.text()).toContain("larger than 512 KB");
  expect(await d.cover()).toEqual(was);
});

it("the edit page has the form too; with no file and none there, it asks for one", async () => {
  const d = await dinner();
  expect(await d.page(d.ann, `${d.at}/edit`)).toContain(`action="${d.at}/picture#picture"`);
  const res = await d.send(d.ann, { described: "Soup" });
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("Choose a photo to upload first.");
});

it("who sees only Busy sees no band, no form and no line of history, and can't change it", async () => {
  const d = await dinner();
  const without = await d.page(d.bob);
  await d.send(d.ann, { picture: photo(1000), described: "Soup" });
  const page = await d.page(d.bob);
  // From the event's name on; above it is only the header, and the page's styles.
  const body = (text: string) => text.slice(text.indexOf("<h1>"));
  const words = body(page).replace(/<(script|style)>.*?<\/\1>/gs, "");
  for (const trace of ["picture", "cover", "🍲", "Soup"])
    expect(words.toLowerCase(), trace).not.toContain(trace.toLowerCase());
  for (const trace of ['class="top-', "/picture/"])
    expect(page.replace(/<script>.*?<\/script>/gs, ""), trace).not.toContain(trace);
  // The same page as before there was one.
  expect(body(page)).toBe(body(without));
  expect(await d.page(d.bob, `${d.at}/edit`)).not.toContain("/picture");
  for (const res of [await d.send(d.bob, { picture: photo(900) }), await d.remove(d.bob)])
    expect(res.status).toBe(403);
  expect(await d.cover()).toMatchObject({ described: "Soup" });
});

it("who may only suggest changes sees it, and has no form for it", async () => {
  const d = await dinner();
  await d.send(d.ann, { picture: photo(1000) });
  const page = await d.page(d.eva);
  expect(page).toContain('class="top-cover"');
  expect(page).not.toContain('cover-form" id');
  expect((await d.send(d.eva, { picture: photo(900) })).status).toBe(403);
  expect((await d.remove(d.eva)).status).toBe(403);
});
