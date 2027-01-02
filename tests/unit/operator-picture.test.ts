// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { coverOfEvent, keepEventCover } from "../../src/events/cover.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { keepAccountPicture, keepGroupPicture, pictureUrl } from "../../src/people/picture.js";
import { OPERATOR_PATH } from "../../src/web/routes/operator.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc68 R6 (DESIGN §10 *An account's picture*): an instance's operators remove anyone's picture
// from the operator page, by address — the way an instance answers a report of an offensive
// picture. Every picture the account has goes, its own and its groups'; nobody else's does;
// the page never shows them; and nobody but an operator can do it.

const NOW = "2101-12-01T09:00:00.000Z";
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];

/** A small JPEG that passes the check; `fill` makes each one different. */
function photo(fill: number): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    ...segment(0xc0, [8, ...be16(30), ...be16(40), 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...Array.from({ length: 40 }, () => fill),
    0xff,
    0xd9,
  ]);
}

/**
 * An instance whose operator is op@example.org, on their own phone. Lea has an account picture
 * and another for a group; Mara has one too.
 */
async function setUp() {
  const op = await browser({
    now: () => NOW,
    capabilities: { default: "all", operators: ["op@example.org"] },
  });
  await addAccount(op, "op@example.org");
  await nameActive(op, "op@example.org");
  const lea = op.another();
  await addAccount(lea, "lea@example.org");
  await nameActive(lea, "lea@example.org");
  const person = async (email: string) =>
    (await findOrCreatePerson(op.storage, email, { now: NOW })).id;
  const ids = { lea: await person("lea@example.org"), mara: await person("mara@example.org") };
  const group = await createGroup(op.storage, { name: "Table", creatorId: ids.lea, now: NOW });
  const kept = [
    await keepAccountPicture(
      op.storage,
      ids.lea,
      { type: "image/jpeg", bytes: photo(1) },
      { now: NOW, limit: 20 },
    ),
    await keepGroupPicture(
      op.storage,
      ids.lea,
      group.id,
      { type: "image/jpeg", bytes: photo(2) },
      { now: NOW, limit: 20 },
    ),
    await keepAccountPicture(
      op.storage,
      ids.mara,
      { type: "image/jpeg", bytes: photo(3) },
      { now: NOW, limit: 20 },
    ),
  ];
  const [leas, leasInGroup, maras] = kept.map((k) => (k.kind === "kept" ? k.id : ""));
  return {
    op,
    lea,
    pictures: { lea: [leas ?? "", leasInGroup ?? ""], mara: maras ?? "" },
  };
}

const remove = async (b: Browser, email: string, csrf?: string) =>
  b.request(`${OPERATOR_PATH}/pictures`, post({ csrf: csrf ?? (await home(b)).csrf, email }));
const status = async (b: Browser, id: string) => (await b.request(pictureUrl(id))).status;

it("an operator removes every picture an address has, its own and its group's, and only those", async () => {
  const { op, pictures } = await setUp();
  for (const id of [...pictures.lea, pictures.mara]) expect(await status(op, id)).toBe(200);
  const page = await (await op.request(OPERATOR_PATH)).text();
  expect(page).toContain(`action="${OPERATOR_PATH}/pictures"`);
  expect(page).toContain("Remove their pictures");
  // The page never shows a picture.
  expect(page).not.toContain("/picture/");

  const res = await remove(op, " Lea@Example.org ");
  expect(res.status).toBe(200);
  const said = await res.text();
  expect(said).toContain("Removed lea@example.org's 2 pictures.");
  expect(said).not.toContain("/picture/");
  for (const id of pictures.lea) expect(await status(op, id)).toBe(404);
  expect(await status(op, pictures.mara)).toBe(200);

  // Again: nothing left, and it says so.
  expect(await (await remove(op, "lea@example.org")).text()).toContain(
    "lea@example.org has no picture.",
  );
  // One picture is one, not "1 pictures".
  expect(await (await remove(op, "mara@example.org")).text()).toContain(
    "Removed mara@example.org's picture.",
  );
  expect(await status(op, pictures.mara)).toBe(404);
});

it("an address with no account, or no address at all, removes nothing and says why", async () => {
  const { op, pictures } = await setUp();
  const nobody = await remove(op, "nobody@example.org");
  expect(nobody.status).toBe(200);
  expect(await nobody.text()).toContain("No account has the address nobody@example.org.");
  const wrong = await remove(op, "not an address");
  expect(wrong.status).toBe(400);
  expect(await wrong.text()).toContain("That isn't an email address.");
  for (const id of [...pictures.lea, pictures.mara]) expect(await status(op, id)).toBe(200);
});

it("nobody but an operator removes a picture, and an operator's form needs its CSRF token", async () => {
  const { op, lea, pictures } = await setUp();
  // Lea is signed in but no operator: the page and its POST don't exist for her.
  expect((await lea.request(OPERATOR_PATH)).status).toBe(404);
  expect((await remove(lea, "mara@example.org")).status).toBe(404);
  expect((await remove(lea, "lea@example.org")).status).toBe(404);
  // The operator's own browser, with a wrong token.
  expect((await remove(op, "lea@example.org", "not-the-token")).status).toBe(403);
  for (const id of [...pictures.lea, pictures.mara]) expect(await status(op, id)).toBe(200);
});

it("an operator removes the picture on top of an event by its page's address (rc84)", async () => {
  const { op, lea } = await setUp();
  const person = (await findOrCreatePerson(op.storage, "lea@example.org", { now: NOW })).id;
  const fields = {
    title: "Dinner",
    description: null,
    location: null,
    allDay: true,
    startLocal: "2101-12-24",
    endLocal: "2101-12-25",
    tzid: null,
  };
  const event = await createEvent(op.storage, { creatorId: person, group: null, fields, now: NOW });
  const access = await findEventForParticipant(op.storage, event.id, person);
  if (access === null) throw new Error("hers");
  await keepEventCover(
    op.storage,
    access,
    { whole: { type: "image/jpeg", bytes: photo(4) }, small: null, described: null },
    { now: NOW, limit: 50 },
  );
  const id = (await coverOfEvent(op.storage, event.id))?.id ?? "";
  const take = async (b: Browser, page: string) =>
    b.request(`${OPERATOR_PATH}/covers`, post({ csrf: (await home(b)).csrf, page }));
  const at = `https://whendowe.example/events/${event.id}`;
  expect((await take(lea, at)).status).toBe(404);
  expect((await take(op, "https://whendowe.example/groups/x")).status).toBe(400);
  expect(await status(op, id)).toBe(200);
  expect(await (await take(op, `${at}?from=home#top`)).text()).toContain(
    "Removed the picture on top of that page.",
  );
  expect(await status(op, id)).toBe(404);
  expect(await (await take(op, at)).text()).toContain("There is no picture on top of that page.");
});
