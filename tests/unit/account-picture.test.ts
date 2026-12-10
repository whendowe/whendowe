// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { describe, expect, it } from "vitest";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import {
  keepAccountPicture,
  newPictureId,
  PICTURE_ID,
  pictureById,
} from "../../src/people/picture.js";
import { checkPicture } from "../../src/people/picture-file.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { EXPORT_PATH } from "../../src/web/routes/account.js";
import { loadMigrationSql } from "../conftest.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// rc68 R2 (DESIGN §10 *An account's picture*): uploaded on the account page, kept with its
// metadata removed, served at a random address, shown in the header and the menu, replaced,
// removed, exported and erased.

const WHERE_TAKEN = "TAKEN-AT-50.0755N-14.4378E";
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A small JPEG as a phone writes one: an EXIF block saying where it was taken. */
function photo(fill = 0x11): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xe1, [...ascii("Exif\0\0"), ...ascii(WHERE_TAKEN)]),
    ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    ...segment(0xc0, [8, ...be16(30), ...be16(40), 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...Array.from({ length: 40 }, () => fill),
    0xff,
    0xd9,
  ]);
}

const contains = (hay: Uint8Array, s: string) => Buffer.from(hay).includes(s);

async function upload(b: Browser, file: Uint8Array | string, name = "photo.jpg", csrf?: string) {
  const form = new FormData();
  form.set("csrf", csrf ?? (await home(b)).csrf);
  form.set("picture", new File([file], name, { type: "image/jpeg" }));
  return b.request("/account/picture", { method: "POST", body: form });
}

/** The picture id the header draws for the account in use, or null for the initial alone. */
async function headerPicture(b: Browser): Promise<string | null> {
  const { text } = await home(b);
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(text)?.[1] ?? "";
  return /<img src="\/picture\/([A-Za-z0-9_-]{22})" alt="" \/>/.exec(summary)?.[1] ?? null;
}

describe("an account's picture", () => {
  it("is uploaded, kept without where it was taken, and drawn in the header on every page", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    expect(await headerPicture(b)).toBeNull();

    const res = await upload(b, photo());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/account");

    const id = await headerPicture(b);
    expect(id).toMatch(PICTURE_ID);
    // The menu shows it too, and every page has the header.
    const groups = await (await b.request("/groups")).text();
    expect(groups.match(new RegExp(`/picture/${id}`, "g"))?.length).toBe(2);
    // The account's colour stays as the ring.
    expect(groups).toMatch(/class="wd-av wd-f[1-6] wd-pic" aria-hidden="true">M<img/);

    const served = await b.request(`/picture/${id}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(served.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(served.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
    const bytes = new Uint8Array(await served.arrayBuffer());
    expect(contains(bytes, WHERE_TAKEN)).toBe(false);
    const checked = checkPicture(photo());
    expect(checked.ok && [...checked.bytes]).toEqual([...bytes]);
  });

  it("is served by its address alone: no session, no write, and nothing else answers", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    await upload(b, photo());
    const id = await headerPicture(b);

    const stranger = b.another();
    const before = stranger.writes;
    expect((await stranger.request(`/picture/${id}`)).status).toBe(200);
    expect(stranger.writes).toBe(before);

    for (const other of [newPictureId(), "x", `${id}x`, "../account"]) {
      const res = await stranger.request(`/picture/${encodeURIComponent(other)}`);
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("a new upload replaces it under a new address; Remove brings the initial back", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    await upload(b, photo(0x11));
    const first = await headerPicture(b);
    await upload(b, photo(0x22));
    const second = await headerPicture(b);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect((await b.request(`/picture/${first}`)).status).toBe(404);

    const account = await (await b.request("/account")).text();
    expect(account).toContain('action="/account/picture/remove"');
    const res = await b.request("/account/picture/remove", post({ csrf: (await home(b)).csrf }));
    expect(res.status).toBe(303);
    expect(await headerPicture(b)).toBeNull();
    expect((await b.request(`/picture/${second}`)).status).toBe(404);
    expect(await (await b.request("/account")).text()).not.toContain("/account/picture/remove");
  });

  it("each account on a browser has its own", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    await upload(b, photo());
    const mara = await headerPicture(b);
    await addAccount(b, "lea@example.org");
    // Lea in use has none; Mara's is beside her Switch in the menu.
    expect(await headerPicture(b)).toBeNull();
    const { text } = await home(b);
    expect(text).toMatch(
      new RegExp(
        `wd-pic" aria-hidden="true">M<img src="/picture/${mara}" alt="" /></span><span class="wd-id">`,
      ),
    );
  });

  it("is refused, saying why, when it isn't a still photo within the limits", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    const cases: [Uint8Array | string, number, string][] = [
      [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        400,
        "isn't a JPEG, PNG or WebP",
      ],
      ["", 400, "Choose a photo to upload first."],
      [photo().subarray(0, 60), 400, "looks damaged"],
      [new Uint8Array(600 * 1024), 413, "larger than 512 KB"],
    ];
    for (const [file, status, says] of cases) {
      const res = await upload(b, file);
      expect(res.status).toBe(status);
      const page = await res.text();
      const error = /<p class="error">([^<]*)<\/p>/.exec(page)?.[1] ?? "";
      expect(error.replaceAll("&#39;", "'")).toContain(says);
      // The account page again, with its forms.
      expect(page).toContain('action="/account/picture"');
    }
    expect(await headerPicture(b)).toBeNull();
  });

  it("needs the form's CSRF token and a signed-in account", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    const res = await upload(b, photo(), "photo.jpg", "not-the-token");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await headerPicture(b)).toBeNull();

    const nobody = b.another();
    const form = new FormData();
    form.set("picture", new File([photo()], "photo.jpg"));
    const signedOut = await nobody.request("/account/picture", { method: "POST", body: form });
    expect(signedOut.status).not.toBe(200);
    const rows = await b.storage.query({ sql: "SELECT count(*) AS n FROM picture", params: [] });
    expect(rows[0]?.n).toBe(0);
  });

  it("is in the export as a data: URL, and goes with the account", async () => {
    const b = await browser();
    await addAccount(b, "mara@example.org");
    const before = await (await b.request(EXPORT_PATH)).text();
    expect(JSON.parse(before).account.picture).toBeNull();
    await upload(b, photo());
    const id = await headerPicture(b);
    const exported = JSON.parse(await (await b.request(EXPORT_PATH)).text());
    const served = Buffer.from(await (await b.request(`/picture/${id}`)).arrayBuffer());
    expect(exported.account.picture).toBe(`data:image/jpeg;base64,${served.toString("base64")}`);

    const person = await b.storage.query({
      sql: "SELECT id FROM person WHERE email = ?",
      params: ["mara@example.org"],
    });
    await eraseAccount(b.storage, String(person[0]?.id), { now: new Date().toISOString() });
    expect((await b.another().request(`/picture/${id}`)).status).toBe(404);
  });
});

describe("the pictures an account keeps", () => {
  it("adding one needs a free place, counting its groups'; replacing its own never does", async () => {
    const client = createClient({ url: ":memory:" });
    for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
    const storage = sqliteStoragePort(client);
    const now = "2026-12-10T10:00:00Z";
    const jpeg = { type: "image/jpeg", bytes: Uint8Array.from([1, 2, 3]) } as const;
    await storage.batch([
      {
        sql: "INSERT INTO person (id, email, created_at) VALUES ('p', 'p@example.org', ?)",
        params: [now],
      },
    ]);
    // Two groups with a picture of their own, as R5 will make them.
    for (const g of ["g1", "g2"]) {
      await storage.batch([
        {
          sql: "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, ?, 'p', ?)",
          params: [g, g, now],
        },
        {
          sql: "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, 'p', 'organizer', ?)",
          params: [g, now],
        },
        {
          sql: "INSERT INTO picture (id, person_id, group_id, type, bytes, created_at) VALUES (?, 'p', ?, 'image/jpeg', ?, ?)",
          params: [newPictureId(), g, jpeg.bytes, now],
        },
      ]);
    }
    // At a limit of 2 the groups' fill it: no account picture can be added.
    expect((await keepAccountPicture(storage, "p", jpeg, { now, limit: 2 })).kind).toBe("full");
    // At 3 there is a place; then replacing it needs none.
    const first = await keepAccountPicture(storage, "p", jpeg, { now, limit: 3 });
    expect(first.kind).toBe("kept");
    const second = await keepAccountPicture(storage, "p", jpeg, { now, limit: 3 });
    expect(second.kind).toBe("kept");
    if (first.kind === "kept") expect(await pictureById(storage, first.id)).toBeNull();
    const count = await storage.query({ sql: "SELECT count(*) AS n FROM picture", params: [] });
    expect(count[0]?.n).toBe(3);
  });
});
