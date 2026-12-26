// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { findOrCreatePerson } from "../../src/people/person.js";
import { NO_LEVERS, peoplePicker } from "../../src/web/people-picker.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Enter in a field presses its form's first submit button, whichever that is. A form with any
// before its main one, as the people picker's are, begins with enterButton (layout.ts), which
// does what the main one does.

const NOW = "2101-12-01T09:00:00.000Z";
const NIGHT = {
  title: "Dentist",
  location: "",
  description: "",
  start: "2101-12-20T14:30",
  end: "2101-12-20T15:30",
  tzid: "Europe/Prague",
};

const SUBMIT = /<button\b[^>]*type="submit"[^>]*>/;

/** What Enter in a field of this form sends beside its fields: its first submit button. */
function entered(form: string): Record<string, string> {
  const tag = SUBMIT.exec(form)?.[0] ?? "";
  const name = / name="([^"]*)"/.exec(tag)?.[1];
  return name === undefined ? {} : { [name]: / value="([^"]*)"/.exec(tag)?.[1] ?? "" };
}

/** The page's form that posts to `action`. */
function formTo(page: string, action: string): string {
  const at = page.indexOf(`action="${action}"`);
  expect(at, action).toBeGreaterThan(-1);
  return page.slice(at, page.indexOf("</form>", at));
}

async function mara() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const { csrf } = await home(b);
  const made = await b.request(GROUPS_PATH, post({ csrf, name: "Table" }));
  return { b, csrf, group: made.headers.get("location") ?? "" };
}

const text = async (b: Browser, path: string) => (await b.request(path)).text();
const titles = (b: Browser) =>
  b.storage.query({ sql: "SELECT title FROM canonical_event", params: [] });

it("Enter in a new event's title creates it, for a group too, and with someone added already", async () => {
  const { b, csrf, group } = await mara();
  const alone = formTo(await text(b, `${EVENTS_PATH}/new`), EVENTS_PATH);
  const made = await b.request(EVENTS_PATH, post({ csrf, ...NIGHT, ...entered(alone) }));
  expect(made.status).toBe(303);
  expect(await titles(b)).toEqual([{ title: "Dentist" }]);

  const forGroup = formTo(await text(b, `${group}/events/new`), `${group}/events`);
  expect(
    (await b.request(`${group}/events`, post({ csrf, ...NIGHT, ...entered(forGroup) }))).status,
  ).toBe(303);

  // With a chip, the first of the picker's own buttons is Remove.
  const again = await b.request(
    EVENTS_PATH,
    post({ csrf, ...NIGHT, email: "lea@example.org", pp: "add" }),
  );
  const chipped = formTo(await again.text(), EVENTS_PATH);
  expect(chipped).toContain('name="pc_0" value="e:lea@example.org"');
  const sent = await b.request(
    EVENTS_PATH,
    post({ csrf, ...NIGHT, pc_0: "e:lea@example.org", ...entered(chipped) }),
  );
  expect(sent.status).toBe(303);
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  expect(
    await b.storage.query({
      sql: "SELECT count(*) AS n FROM event_participation WHERE person_id = ?",
      params: [lea.id],
    }),
  ).toEqual([{ n: 1 }]);
});

it("Enter after an address and the name for it adds them, and creates nothing", async () => {
  const { b, csrf } = await mara();
  const form = formTo(await text(b, `${EVENTS_PATH}/new`), EVENTS_PATH);
  const res = await b.request(
    EVENTS_PATH,
    post({ csrf, ...NIGHT, email: "lea@example.org", newName: "Lea", ...entered(form) }),
  );
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("<summary>Lea · lea@example.org</summary>");
  expect(await titles(b)).toEqual([]);
});

it("Enter saves a question, and sends a group's invites", async () => {
  const { b, csrf, group } = await mara();
  const draft = (await b.request(ASK_PATH, post({ csrf }))).headers.get("location") ?? "";
  const asked = await b.request(
    draft,
    post({ csrf, title: "Climb", ...entered(formTo(await text(b, draft), draft)) }),
  );
  expect(asked.headers.get("location")).toContain("saved=1");
  expect(await text(b, draft)).toContain('value="Climb"');

  const invites = `${group}/invites`;
  const before = b.sent.length;
  await b.request(
    invites,
    post({ csrf, email: "lea@example.org", ...entered(formTo(await text(b, group), invites)) }),
  );
  expect(b.sent.slice(before).map((m) => m.to)).toEqual(["lea@example.org"]);
});

it("the picker's own buttons are never what Enter presses, whichever form it is in", () => {
  const chip = {
    kind: "email",
    value: "lea@example.org",
    editTier: "view",
    visibility: "FULL",
    ask: "",
    from: null,
    name: "",
  } as const;
  for (const chips of [[], [chip]]) {
    const view = { chips, known: [], levers: NO_LEVERS, filter: null, lead: "", group: null };
    const drawn = String(peoplePicker({ ...view, exclude: new Set() }));
    expect(entered(drawn)).toEqual({ enter: "1" });
    // Not in the way of a screen reader or the Tab key.
    const tag = SUBMIT.exec(drawn)?.[0] ?? "";
    expect(tag).toContain('tabindex="-1"');
    expect(tag).toContain('aria-hidden="true"');
  }
});

it("every form written with a field and several submit buttons has its main one first, or Enter's", () => {
  const dir = new URL("../../src/web/", import.meta.url).pathname;
  const forms = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) =>
      (readFileSync(join(dir, f), "utf8").match(/<form\b[\s\S]*?<\/form>/g) ?? []).map((form) => ({
        f,
        form,
      })),
    )
    .filter(({ form }) => /<input\b(?![^>]*type="(?:hidden|checkbox|radio)")/.test(form))
    .filter(({ form }) => form.split('type="submit"').length > 2);
  // The Ask page's and the plan editor's, at least: what is looked for is there.
  expect(forms.length).toBeGreaterThan(2);
  for (const { f, form } of forms) {
    const first = SUBMIT.exec(form)?.[0] ?? "";
    const enters = form.indexOf("{enterButton()}");
    const main = first.includes('class="primary"');
    expect(main || (enters > -1 && enters < form.search(SUBMIT)), `${f}: ${first}`).toBe(true);
  }
});
