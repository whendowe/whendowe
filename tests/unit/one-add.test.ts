// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { acceptInvite } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc73 S1 (DESIGN §10 *After the first answer*, *One Add on an event*): on an event already made,
// one button adds the addresses typed and the people ticked, on the terms beside it; the same for
// a guest who brings or suggests someone. An address that can't be read adds nobody and comes
// back marked, with everything as it was filled in.

const NOW = "2101-10-01T10:00:00.000Z";

const FIELDS = {
  title: "Party",
  description: null,
  location: null,
  allDay: false,
  startLocal: "2101-11-21T20:00",
  endLocal: "2101-11-21T23:00",
  tzid: "Europe/Prague",
};

/** Ann's party with Bea on it. Ann knows Cid and Dan from another event; Bea knows Dan. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const bea = ann.another();
  await addAccount(bea, "bea@example.org");
  await nameActive(bea, "bea@example.org");
  for (const name of ["cid", "dan"]) {
    const b = ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
  }
  await addAccount(ann, "ann@example.org");
  await nameActive(ann, "ann@example.org");
  const id = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const ids = {
    ann: await id("ann"),
    bea: await id("bea"),
    cid: await id("cid"),
    dan: await id("dan"),
  };
  const sees = (personId: string) => ({
    personId,
    editTier: "view" as const,
    visibility: "FULL" as const,
  });
  const make = (creatorId: string, people: readonly string[]) =>
    createEvent(ann.storage, {
      creatorId,
      group: null,
      fields: FIELDS,
      people: people.map(sees),
      now: NOW,
    });
  await make(ids.ann, [ids.cid, ids.dan]);
  await make(ids.bea, [ids.dan]);
  const event = await make(ids.ann, [ids.bea]);
  return { ann, bea, ids, path: `${EVENTS_PATH}/${event.id}`, eventId: event.id };
}

/** A form's POST, with every person ticked as its own `person` field, and so every `group`. */
async function send(
  b: Browser,
  path: string,
  fields: Record<string, string>,
  ticked: readonly string[] = [],
  groups: readonly string[] = [],
): Promise<Response> {
  const body = new URLSearchParams({ csrf: (await home(b)).csrf, ...fields });
  for (const person of ticked) body.append("person", person);
  for (const group of groups) body.append("group", group);
  return b.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
}
const text = async (b: Browser, path: string) => (await b.request(path)).text();
const adding = (page: string) => /<fieldset class="people">.*?<\/fieldset>/s.exec(page)?.[0] ?? "";
const taking = async (b: Browser, eventId: string) =>
  (
    await b.storage.query(
      stmt(
        `SELECT p.email, ep.edit_tier, ep.visibility FROM event_participation ep
           JOIN person p ON p.id = ep.person_id
         WHERE ep.canonical_event_id = ? ORDER BY p.email`,
        eventId,
      ),
    )
  ).map((r) => `${String(r.email)} ${String(r.edit_tier)} ${String(r.visibility)}`);
const people = async (b: Browser) =>
  (await b.storage.query(stmt("SELECT COUNT(*) AS n FROM person")))[0]?.n;

it("one button adds the addresses typed and the people ticked, all on the terms beside it", async () => {
  const { ann, ids, path, eventId } = await setUp();
  const form = adding(await text(ann, path));
  expect(form.match(/<button/g)).toHaveLength(1);
  expect(form).toContain('<button type="submit">Add and email them a link</button>');
  // Someone you know, by name and place and never by an address they don't show.
  expect(form).toContain(`<input type="checkbox" name="person" value="${ids.cid}" /> <span>cid `);
  expect(form).not.toContain("cid@example.org");
  expect(form).not.toContain(ids.bea); // on it already
  const before = ann.sent.length;
  const res = await send(
    ann,
    `${path}/people`,
    { email: "eva@example.org\nfil@example.org", editTier: "propose", visibility: "DETAILS" },
    [ids.cid, ids.dan],
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${path}#people`);
  const added = ["cid", "dan", "eva", "fil"];
  expect(await taking(ann, eventId)).toEqual([
    "ann@example.org edit FULL",
    "bea@example.org view FULL",
    ...added.map((n) => `${n}@example.org propose DETAILS`),
  ]);
  expect(
    ann.sent
      .slice(before)
      .map((m) => m.to)
      .sort(),
  ).toEqual(added.map((n) => `${n}@example.org`));
});

it("an address it can't read adds nobody, and the form comes back marked as it was filled in", async () => {
  const { ann, ids, path, eventId } = await setUp();
  const [before, mails, known] = [await taking(ann, eventId), ann.sent.length, await people(ann)];
  const res = await send(
    ann,
    `${path}/people`,
    {
      email: "eva@example.org, <nope>",
      newName: "Eva & co",
      editTier: "edit",
      visibility: "BUSY",
    },
    [ids.cid],
  );
  expect(res.status).toBe(400);
  const page = await res.text();
  expect(page).toContain(
    '<p class="error">Not an email address: &lt;nope&gt;. Nobody was added.</p>',
  );
  const form = adding(page);
  expect(form).toContain('aria-invalid="true">eva@example.org, &lt;nope&gt;</textarea>');
  expect(form).toContain('name="newName" maxlength="40" value="Eva &amp; co"');
  expect(form).toContain(`value="${ids.cid}" checked />`);
  expect(form).toContain(`value="${ids.dan}" />`);
  expect(form).toContain('<option value="edit" selected>');
  expect(form).toContain('<option value="BUSY" selected>');
  // Said inside the form, where its POST comes back to.
  expect(page).toMatch(/<form [^>]*#add" id="add">\s*<input [^>]*>\s*<p class="error">/);
  expect(await taking(ann, eventId)).toEqual(before);
  expect(ann.sent.length).toBe(mails);
  expect(await people(ann)).toBe(known);
});

it("nothing typed or ticked, too many, or terms off the list: nobody is added, and it says why", async () => {
  const { ann, path, eventId, ids } = await setUp();
  const before = await taking(ann, eventId);
  const refused = async (fields: Record<string, string>, ticked: readonly string[] = []) => {
    const res = await send(ann, `${path}/people`, fields, ticked);
    expect(res.status).toBe(400);
    return res.text();
  };
  expect(await refused({})).toContain("Type an email address, or tick someone you know.");
  const many = Array.from({ length: 20 }, (_, i) => `p${i}@example.org`).join(" ");
  const over = await refused({ email: many }, [ids.cid]);
  expect(over).toContain("That&#39;s 21 people, and at most 20 go at once. Nobody was added.");
  expect(over).toContain("p19@example.org</textarea>");
  for (const [lever, value] of [
    ["editTier", "owner"],
    ["visibility", "HIDDEN"],
  ] as const)
    expect(await refused({ email: "eva@example.org", [lever]: value })).toContain(
      "Please try again.",
    );
  expect(await taking(ann, eventId)).toEqual(before);
});

it("only someone you still share somewhere with, whatever id the form carries", async () => {
  const { ann, path, eventId } = await setUp();
  const stranger = await findOrCreatePerson(ann.storage, "stranger@example.org", { now: NOW });
  const res = await send(ann, `${path}/people`, { email: "eva@example.org" }, [stranger.id]);
  expect(res.status).toBe(400);
  const page = await res.text();
  expect(page).toContain(
    "Someone ticked is no longer someone you share a group, event or question with. Nobody was added.",
  );
  expect(page).not.toContain("stranger@example.org");
  expect((await taking(ann, eventId)).join()).not.toMatch(/stranger|eva/);
});

it("a guest brings by the same one button: no terms to choose, and no more than they see", async () => {
  const { ann, bea, ids, path, eventId } = await setUp();
  await send(bea, `${path}/attendance`, { attendance: "going" });
  const form = adding(await text(bea, path));
  expect(form.match(/<button/g)).toHaveLength(1);
  expect(form).toContain('<button type="submit">Bring them and email them a link</button>');
  expect(form).not.toContain("<select");
  expect(form).toContain(`value="${ids.dan}" />`);
  const bad = await send(bea, `${path}/people`, { email: "nope" }, [ids.dan]);
  expect(bad.status).toBe(400);
  expect(await bad.text()).toMatch(
    /<h2 id="bring">Bring someone<\/h2>\s*<form [^>]*#bring">\s*<input [^>]*>\s*<p class="error">Not an email address: nope\. Nobody was added\.<\/p>/,
  );
  const res = await send(
    bea,
    `${path}/people`,
    { email: "eva@example.org", editTier: "edit", visibility: "FULL" },
    [ids.dan],
  );
  expect(res.status).toBe(303);
  expect(await taking(ann, eventId)).toEqual([
    "ann@example.org edit FULL",
    "bea@example.org view FULL",
    "dan@example.org view FULL",
    "eva@example.org view FULL",
  ]);
});

it("a guest suggests by one button; nobody hears of it, and a bad address suggests nobody", async () => {
  const { ann, bea, ids, path, eventId } = await setUp();
  await send(ann, `${path}/bringing`, { bringing: "suggest" });
  await send(bea, `${path}/attendance`, { attendance: "maybe" });
  const waiting = async () =>
    (
      await ann.storage.query(
        stmt("SELECT name FROM guest_suggestion WHERE canonical_event_id = ?", eventId),
      )
    ).length;
  const bad = await send(bea, `${path}/suggestions`, { email: "eva@example.org nope" }, [ids.dan]);
  expect(bad.status).toBe(400);
  const page = await bad.text();
  expect(page).toContain("Not an email address: nope. Nobody was suggested.");
  expect(adding(page)).toContain(`value="${ids.dan}" checked />`);
  expect(await waiting()).toBe(0);
  const before = ann.sent.length;
  const res = await send(bea, `${path}/suggestions`, { email: "eva@example.org" }, [ids.dan]);
  expect(res.status).toBe(200);
  const said = await res.text();
  expect(said).toContain("Suggested eva@example.org.");
  expect(said).toContain("Suggested dan.");
  expect(adding(said)).toContain('<button type="submit">Suggest them</button>');
  expect(await waiting()).toBe(2);
  expect(ann.sent.length).toBe(before);
});

it("the button promises mail only when some is sent: not before everyone has agreed", async () => {
  const { ann, ids } = await setUp();
  const waits = await createEvent(ann.storage, {
    creatorId: ids.ann,
    group: null,
    fields: { ...FIELDS, title: "Trip" },
    people: [{ personId: ids.bea, editTier: "view", visibility: "FULL" }],
    requests: new Map([[ids.bea, "accept" as const]]),
    now: NOW,
  });
  const path = `${EVENTS_PATH}/${waits.id}`;
  const form = adding(await text(ann, path));
  expect(form).toContain('<button type="submit">Add them</button>');
  expect(form).toContain("Nobody is emailed until it&#39;s agreed.");
  const before = ann.sent.length;
  const res = await send(ann, `${path}/people`, { email: "eva@example.org" });
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('<p class="notice">Added eva@example.org.');
  expect(ann.sent.length).toBe(before);
});

/** A group of this person's, with these people in it (each invited and joined). */
async function group(b: Browser, name: string, emails: readonly string[]): Promise<string> {
  const made = await b.request(GROUPS_PATH, post({ csrf: (await home(b)).csrf, name }));
  const path = made.headers.get("location") ?? "";
  for (const email of emails) await joins(b, path, email);
  return path.split("/").at(-1) ?? "";
}
async function joins(b: Browser, path: string, email: string): Promise<void> {
  const before = b.sent.length;
  await send(b, `${path}/invites`, { email, editTier: "view", visibility: "FULL" });
  const t = /\/invite\?t=([A-Za-z0-9_-]+)/.exec(b.sent.at(before)?.text ?? "")?.[1] ?? "";
  await acceptInvite(b.storage, t, NOW);
}

it("a whole group is one tick: whoever is in it when it is sent, each once, on the same terms", async () => {
  const { ann, ids, path, eventId } = await setUp();
  const band = await group(ann, "Band", ["bea@example.org", "cid@example.org", "gus@example.org"]);
  const form = adding(await text(ann, path));
  // Bea is on it already, so it is two; the group comes before the people.
  const box = `<input type="checkbox" name="group" value="${band}" /> <span>Everyone in Band (2)</span>`;
  expect(form).toContain(box);
  expect(form.indexOf(box)).toBeLessThan(form.indexOf('name="person"'));
  // Hal joins after the page was drawn; Cid is ticked by name too.
  await joins(ann, `${GROUPS_PATH}/${band}`, "hal@example.org");
  const before = ann.sent.length;
  const res = await send(ann, `${path}/people`, { visibility: "DETAILS" }, [ids.cid], [band]);
  expect(res.status).toBe(303);
  expect(await taking(ann, eventId)).toEqual([
    "ann@example.org edit FULL",
    "bea@example.org view FULL",
    "cid@example.org view DETAILS",
    "gus@example.org view DETAILS",
    "hal@example.org view DETAILS",
  ]);
  expect(
    ann.sent
      .slice(before)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["cid@example.org", "gus@example.org", "hal@example.org"]);
  // All of them on it: the group isn't offered, and ticked from an old page it adds nobody.
  expect(adding(await text(ann, path))).not.toContain('name="group"');
  const again = await send(ann, `${path}/people`, {}, [], [band]);
  expect(again.status).toBe(400);
  expect(await again.text()).toContain("Everyone in the groups ticked is on it already.");
});

it("a group past the limit is refused with how many it would be, and the tick kept", async () => {
  const { ann, path, eventId } = await setUp();
  const choir = await group(
    ann,
    "Choir",
    Array.from({ length: 20 }, (_, i) => `c${i}@example.org`),
  );
  const before = await taking(ann, eventId);
  const res = await send(ann, `${path}/people`, { email: "eva@example.org" }, [], [choir]);
  expect(res.status).toBe(400);
  const page = await res.text();
  expect(page).toContain("That&#39;s 21 people, and at most 20 go at once. Nobody was added.");
  expect(adding(page)).toContain(`name="group" value="${choir}" checked />`);
  expect(adding(page)).toContain("eva@example.org</textarea>");
  expect(await taking(ann, eventId)).toEqual(before);
});

it("only a group you are in: someone else's, or one left, adds nobody and names nobody", async () => {
  const { ann, bea, path, eventId } = await setUp();
  const beas = await group(bea, "Bea's choir", ["gus@example.org"]);
  const before = await taking(ann, eventId);
  expect(adding(await text(ann, path))).not.toContain(beas);
  const res = await send(ann, `${path}/people`, { email: "eva@example.org" }, [], [beas]);
  expect(res.status).toBe(400);
  const page = await res.text();
  expect(page).toContain(
    "A group ticked no longer has anyone you share it with. Nobody was added.",
  );
  expect(page).not.toMatch(/gus|choir/);
  expect(await taking(ann, eventId)).toEqual(before);
});

it("a guest brings, or suggests, a whole group of theirs the same way", async () => {
  const { ann, bea, path, eventId } = await setUp();
  const choir = await group(bea, "Choir", ["gus@example.org", "hal@example.org"]);
  await send(bea, `${path}/attendance`, { attendance: "going" });
  expect(adding(await text(bea, path))).toContain("Everyone in Choir (2)");
  expect((await send(bea, `${path}/people`, {}, [], [choir])).status).toBe(303);
  expect((await taking(ann, eventId)).slice(2)).toEqual([
    "gus@example.org view FULL",
    "hal@example.org view FULL",
  ]);
  await send(ann, `${path}/bringing`, { bringing: "suggest" });
  const trio = await group(bea, "Trio", ["ivo@example.org", "gus@example.org"]);
  const res = await send(bea, `${path}/suggestions`, {}, [], [trio]);
  expect(res.status).toBe(200);
  const waiting = await ann.storage.query(
    stmt("SELECT email FROM guest_suggestion WHERE canonical_event_id = ?", eventId),
  );
  expect(waiting.map((r) => r.email)).toEqual(["ivo@example.org"]);
});
