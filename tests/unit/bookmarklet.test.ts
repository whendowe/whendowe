// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { z } from "zod";
import { bookmarkletSource, READERS_SOURCE } from "../../src/web/bookmarklet.js";
import { CONTENT_SECURITY_POLICY } from "../../src/web/csp.js";
import { WHATS_ON_VIEW } from "../../src/web/layout.js";
import { formOf, SAVE_PATH } from "../../src/web/routes/save.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Add to WhenDoWe's readers (DESIGN §10 rc61): the very text the bookmarklet runs, on what it
// takes from a page. A page is anyone's: many events, nested ones, and data that isn't quite
// data. The press itself, on whole pages, is driven in tests/browser/bookmarklet.spec.ts.

const said = z.object({
  title: z.string(),
  start: z.string(),
  end: z.string(),
  place: z.string(),
  about: z.string(),
  url: z.string(),
});
const sandbox: Record<string, unknown> = { URL, URLSearchParams };
runInNewContext(
  `(function () { "use strict"; ${READERS_SOURCE}\nglobalThis.read = read; globalThis.saveAddress = saveAddress; })()`,
  sandbox,
);
const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function");
const api = z.object({ read: fn, saveAddress: fn }).parse(sandbox);

const NOW = Date.parse("2026-11-21T12:00:00Z");
interface Taken {
  readonly href?: string;
  readonly canonical?: string;
  readonly title?: string;
  readonly meta?: Record<string, string>;
  /** Objects are written as JSON; a string is a script's text as it is. */
  readonly ld?: readonly unknown[];
  readonly data?: readonly unknown[];
}
const scripts = (list: readonly unknown[] = []) =>
  list.map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
const read = (p: Taken) =>
  said.parse(
    api.read({
      href: "https://venue.example/gig",
      canonical: "",
      title: "Gig – Venue",
      meta: {},
      now: NOW,
      ...p,
      ld: scripts(p.ld),
      data: scripts(p.data),
    }),
  );
const save = (e: Partial<z.infer<typeof said>>, zone = "Europe/Prague") =>
  z
    .string()
    .parse(
      api.saveAddress(
        "https://whendowe.example/save",
        { title: "", start: "", end: "", place: "", about: "", url: "", ...e },
        zone,
      ),
    );

const GIG = {
  "@context": "https://schema.org",
  "@type": "MusicEvent",
  name: "Gig",
  startDate: "2026-11-26T19:00:00+01:00",
  endDate: "2026-11-26T22:00:00+01:00",
  location: {
    "@type": "Place",
    name: "Old Mill",
    address: { "@type": "PostalAddress", streetAddress: "River 1", addressLocality: "Brno" },
  },
  description: "<p>Doors at seven &amp; music at&nbsp;eight.</p><p>Come&#33;</p>",
  url: "https://venue.example/gig?utm_source=x#top",
};

it("reads a schema.org event: its times, its place with the address, its text without markup", () => {
  expect(read({ ld: [GIG] })).toEqual({
    title: "Gig",
    start: "2026-11-26T19:00+01:00",
    end: "2026-11-26T22:00+01:00",
    place: "Old Mill, River 1, Brno",
    about: "Doors at seven & music at eight.\nCome!",
    url: "https://venue.example/gig",
  });
});

it("finds it in an array, an @graph, or inside another thing; by any kind of event", () => {
  const page = { "@type": "WebPage", name: "Not this" };
  for (const ld of [
    [[page, GIG]],
    [{ "@context": "https://schema.org", "@graph": [page, GIG] }],
    [{ "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: GIG }] }],
    [{ ...GIG, "@type": ["Thing", "http://schema.org/Festival"] }],
    [page, { ...GIG, "@type": "schema:SocialEvent" }],
    [{ ...GIG, "@type": ["Thing", "TheaterEvent"] }],
  ])
    expect(read({ ld }).start, JSON.stringify(ld).slice(0, 80)).toBe("2026-11-26T19:00+01:00");
  for (const type of ["BroadcastEvent", "PublicationEvent", "Eventually", "Article"])
    expect(read({ ld: [{ ...GIG, "@type": type }] }).start, type).toBe("");
});

it("of several, takes this page's own; else the one it is titled for; else the next to come", () => {
  const at = (name: string, startDate: string, url?: string) => ({
    "@type": "Event",
    name,
    startDate,
    ...(url === undefined ? {} : { url }),
  });
  const past = at("Past", "2026-10-01T19:00:00Z", "/past");
  const later = at("Later", "2026-12-24", "/later");
  const next = at("Next", "2026-11-28T19:00:00Z", "/next");
  const list = [past, later, next];
  const href = "https://venue.example/programme";
  expect(read({ ld: [list], href, title: "Programme" })).toMatchObject({
    title: "Next",
    url: "https://venue.example/next",
  });
  expect(read({ ld: [list], href, title: "Later – Venue" }).title).toBe("Later");
  expect(read({ ld: [list], href: "https://venue.example/past?fbclid=1" }).title).toBe("Past");
  expect(read({ ld: [list], href, canonical: "/later", title: "" }).title).toBe("Later");
  // One with no start can't be it, however well it fits.
  expect(read({ ld: [[at("Gig", ""), next]], title: "Gig" }).title).toBe("Next");
});

it("reads JSON a site has half broken, and skips what isn't any", () => {
  const good = JSON.stringify(GIG);
  for (const source of [
    `<!-- ${good} -->`,
    `/*<![CDATA[*/${good}/*]]>*/`,
    good.replace("Doors", "Doors\n\tat"),
    good.replace("}}", "},}"),
    `${good};`,
  ])
    expect(read({ ld: [source] }).start, source.slice(0, 40)).toBe("2026-11-26T19:00+01:00");
  expect(read({ ld: ["{ nope", "", "null", "[]", "3", '"x"', good] }).title).toBe("Gig");
  expect(read({ ld: ["{ nope"] })).toMatchObject({ title: "Gig – Venue", start: "" });
  // Never evaluated.
  expect(read({ ld: ['globalThis.pwned = 1, {"@type":"Event"}'] }).start).toBe("");
  expect(sandbox.pwned).toBeUndefined();
  // As deep as you like: it gives up, and the page's title is still there.
  expect(read({ ld: [`${"[".repeat(5000)}${"]".repeat(5000)}`] }).title).toBe("Gig – Venue");
});

it("passes dates on as GET /save reads them, with an offset and without", () => {
  const form = (startDate: unknown, endDate?: unknown) => {
    const url = new URL(save(read({ ld: [{ "@type": "Event", name: "E", startDate, endDate }] })));
    const f = formOf((k) => url.searchParams.get(k) ?? undefined);
    return [f.day, f.from, f.to, f.last];
  };
  expect(form("2026-11-26T18:00:00Z")).toEqual(["2026-11-26", "19:00", "21:00", ""]);
  expect(form("2026-11-26T13:00-0500", "2026-11-26T16:00-0500")).toEqual([
    "2026-11-26",
    "19:00",
    "22:00",
    "",
  ]);
  // No offset: the page's own clock.
  expect(form("2026-11-26T19:00", "2026-11-26T22:00:00")).toEqual([
    "2026-11-26",
    "19:00",
    "22:00",
    "",
  ]);
  expect(form("2026-11-26 9:30", "2026-11-26 11:00")).toEqual(["2026-11-26", "09:30", "11:00", ""]);
  expect(form("2026-11-26", "2026-11-28")).toEqual(["2026-11-26", "", "", "2026-11-28"]);
  expect(form({ "@value": "2026-11-26" })).toEqual(["2026-11-26", "", "", ""]);
  expect(form(["2026-11-26"])).toEqual(["2026-11-26", "", "", ""]);
  // Whole days written as times.
  expect(form("2026-11-26T00:00:00+01:00", "2026-11-27T23:59:59+01:00")).toEqual([
    "2026-11-26",
    "",
    "",
    "2026-11-27",
  ]);
  expect(form("Thu, 26 Nov 2026 19:00:00 +0100")).toEqual(["2026-11-26", "19:00", "21:00", ""]);
  for (const no of ["2026-11", "2026", "TBA", "next week at 7", 20261126, null, {}, []])
    expect(form(no), String(no)).toEqual(["", "", "", ""]);
});

it("reads a place however it is written", () => {
  const place = (location: unknown) => read({ ld: [{ ...GIG, location }] }).place;
  expect(place("Old Mill, Brno")).toBe("Old Mill, Brno");
  expect(place({ "@type": "Place", name: "Old Mill", address: "Old Mill, River 1" })).toBe(
    "Old Mill, River 1",
  );
  expect(place({ "@type": "Place", address: { addressLocality: "Brno" } })).toBe("Brno");
  const online = { "@type": "VirtualLocation", name: "Stream" };
  expect(place([online, { "@type": "Place", name: "Old Mill" }])).toBe("Old Mill");
  expect(place(online)).toBe("Stream");
  for (const none of [undefined, null, 7.5, [], {}]) expect(place(none)).toMatch(/^(7\.5)?$/);
});

const ID = "1234567890123456";
const EVENT_PAGE = `https://www.facebook.com/events/${ID}/?acontext=%7B%22x%22%3A1%7D&__cft__[0]=abc`;
/** The shape of Facebook's page data: the event in pieces, beside one it suggests. */
const FACEBOOK = [
  { require: [["Other", "nothing", [], []]] },
  {
    require: [
      {
        data: {
          suggested: {
            node: {
              __typename: "Event",
              id: "9999999999999999",
              name: "Somebody else's",
              start_timestamp: 1795800000,
              event_place: { contextual_name: "Elsewhere" },
              event_description: { text: "Not this" },
            },
          },
          event: { __typename: "Event", id: ID, name: "Autumn jam" },
        },
      },
      { data: { start_timestamp: 1795716000, end_timestamp: 1795726800, tz_display_name: "CET" } },
      {
        event: {
          id: ID,
          event_place: { __typename: "Page", id: "77", contextual_name: "Old Mill" },
          one_line_address: "River 1, Brno",
          event_description: { text: "Bring an instrument." },
        },
      },
    ],
  },
];

it("reads Facebook's page data: this event's pieces, and nothing of another's", () => {
  const page = { href: EVENT_PAGE, title: "(2) Autumn jam | Facebook", data: FACEBOOK };
  expect(read(page)).toEqual({
    title: "Autumn jam",
    start: new Date(1795716000_000).toISOString(),
    end: new Date(1795726800_000).toISOString(),
    place: "Old Mill, River 1, Brno",
    about: "Bring an instrument.",
    url: `https://www.facebook.com/events/${ID}/`,
  });
  // One date of several is its own event, at its own time.
  const date = "2222222222222222";
  const dated = read({
    ...page,
    href: `https://m.facebook.com/events/old-mill/${ID}/?event_time_id=${date}`,
    data: [...FACEBOOK, { id: date, start_timestamp: 1796320800 }],
  });
  expect(dated.start).toBe(new Date(1796320800_000).toISOString());
  expect(dated.url).toBe(`https://www.facebook.com/events/${ID}/?event_time_id=${date}`);
});

it("when Facebook's data has changed, or is the last page's, still gives the title and link", () => {
  const url = `https://www.facebook.com/events/${ID}/`;
  const blank = { start: "", end: "", place: "", about: "", url };
  const title = "(2) Autumn jam | Facebook";
  const og = { "og:title": "The page before", "og:url": "https://www.facebook.com/events/5" };
  for (const data of [[], [{ start_timestamp: 1795716000 }], ["{"], [{ [ID]: { begins: 1 } }]])
    expect(read({ href: EVENT_PAGE, title, data, meta: og })).toEqual({
      ...blank,
      title: "Autumn jam",
    });
  // Only on Facebook's own hosts.
  expect(read({ href: `https://notfacebook.com/events/${ID}`, data: FACEBOOK }).start).toBe("");
});

it("else what the page says of itself, or its title and address; no time", () => {
  const none = { start: "", end: "", place: "" };
  expect(
    read({
      meta: {
        "og:title": "Jam &#8211; tonight",
        "og:description": "At the mill",
        "og:url": "/jam?utm_campaign=x",
        description: "Not this",
      },
    }),
  ).toEqual({
    ...none,
    title: "Jam – tonight",
    about: "At the mill",
    url: "https://venue.example/jam",
  });
  expect(read({ href: "https://venue.example/x?id=1&gclid=2#frag" })).toEqual({
    ...none,
    title: "Gig – Venue",
    about: "",
    url: "https://venue.example/x?id=1",
  });
  expect(
    read({ href: "about:blank", title: "", meta: { "og:url": "javascript:alert(1)" } }),
  ).toEqual({ ...none, title: "", about: "", url: "" });
  // What an event leaves out, the page fills in; another site's link isn't this page's.
  const ld = [{ "@type": "Event", startDate: "2026-11-26", url: "https://tickets.example/1" }];
  expect(read({ ld, meta: { "og:description": "At the mill" } })).toMatchObject({
    title: "Gig – Venue",
    about: "At the mill",
    url: "https://venue.example/gig",
  });
});

it("cuts each field and the whole address, never through a character", () => {
  const url = new URL(save({ title: "t".repeat(300), about: "a".repeat(3000), place: "Hall" }));
  expect(url.searchParams.get("title")).toBe(`${"t".repeat(199)}…`);
  expect(url.searchParams.get("about")).toHaveLength(1000);
  expect(url.searchParams.get("tz")).toBe("Europe/Prague");
  const long = save({
    title: "日".repeat(300),
    place: "本".repeat(900),
    about: "😀".repeat(2000),
    start: "2026-11-26",
    url: `https://venue.example/${"%20".repeat(600)}`,
  });
  expect(long.length).toBeLessThanOrEqual(7000);
  expect(long).not.toContain("%EF%BF%BD");
  const kept = new URL(long).searchParams;
  expect(kept.get("title")).toHaveLength(200);
  expect(kept.get("start")).toBe("2026-11-26");
  expect(kept.get("url")).toContain("https://venue.example/");
  expect(
    new URL(save({ url: `https://venue.example/${"x".repeat(3000)}` })).searchParams.has("url"),
  ).toBe(false);
  // Nothing in a value can become another parameter, or another address.
  const odd = new URL(save({ title: "a&start=2026-01-01#x", place: "?tz=UTC" }));
  expect(odd.origin + odd.pathname).toBe("https://whendowe.example/save");
  expect(odd.searchParams.get("start")).toBeNull();
  expect(odd.hash).toBe("");
});

it("names the instance by its configured address, and carries no comments", () => {
  const source = bookmarkletSource("https://whendowe.example/");
  expect(source).toContain('var TO="https://whendowe.example/save";');
  expect(source).not.toMatch(/^\s*\/\//m);
  expect(source).not.toMatch(/\beval\b|new Function|innerHTML|document\.write/);
});

it("is on What's on to drag, for the configured address whatever Host asked; the policy stays shut", async () => {
  const b = await browser({ now: () => "2026-11-21T12:00:00.000Z" });
  await addAccount(b, "ann@example.org");
  for (const path of [WHATS_ON_VIEW, `${WHATS_ON_VIEW}&known=1`]) {
    const res = await b.request(path, { headers: { host: "evil.example" } });
    const text = await res.text();
    const href = /<div class="add-bm" id="add"><a href="javascript:([^"]+)">Add to WhenDoWe</.exec(
      text,
    )?.[1];
    const source = decodeURIComponent((href ?? "").replaceAll("&#39;", "'"));
    expect(source, path).toMatch(/^\(function\(\)\{"use strict";/);
    expect(source).toMatch(/var TO="https?:\/\/[^"]+\/save";/);
    expect(source).not.toContain("evil.example");
    expect(text).toContain("drag this to your bookmarks bar");
    expect(text).toContain("Pressing it here does nothing.");
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
  }
  expect(CONTENT_SECURITY_POLICY).not.toMatch(
    /unsafe-hashes|javascript:|script-src[^;]*unsafe-inline/,
  );
});

it("the intro leads down to it, by a plain link: with nothing on, and with only what you saved", async () => {
  const b = await browser({ now: () => "2026-11-21T12:00:00.000Z" });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const save = (day: string) =>
    b.request(SAVE_PATH, post({ csrf, title: "Gig", day, url: "https://venue.example/gig" }));
  const leads = async (path: string) => {
    const text = await (await b.request(path)).text();
    const intro = /<p class="muted intro">.*?<\/p>/s.exec(text)?.[0] ?? "";
    expect(intro, path).toContain(
      'Calendars you follow</a> · <a href="#add">Add an event from a page</a></p>',
    );
    // One place to land, in neither view's box, so it is there whichever is shown.
    expect(text.split('id="add"'), path).toHaveLength(2);
    expect(text).toContain("scroll-margin-top");
    return text;
  };
  await leads(WHATS_ON_VIEW);
  // Only one further ahead: its month is under the empty text, and this under that.
  await save("2027-03-04");
  const ahead = await leads(WHATS_ON_VIEW);
  expect(ahead.indexOf('id="add"')).toBeGreaterThan(ahead.indexOf(">March 2027 · 1 event<"));
  await save("2026-11-26");
  for (const path of [WHATS_ON_VIEW, `${WHATS_ON_VIEW}&view=calendar`, `${WHATS_ON_VIEW}&known=1`])
    await leads(path);
});
