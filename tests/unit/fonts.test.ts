// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { createApp } from "../../src/web/app.js";
import { CONTENT_SECURITY_POLICY } from "../../src/web/csp.js";
import { SPACE_GROTESK_BASE64, SPACE_GROTESK_FILE } from "../../src/web/fonts/space-grotesk.js";
import { html, renderPage } from "../../src/web/layout.js";
import { SPACE_GROTESK_URL } from "../../src/web/routes/fonts.js";
import { sessionCookie } from "../../src/web/session.js";

// The self-hosted font (DESIGN §10 *One look*, rc64 L2).

const FONTS = new URL("../../src/web/fonts/", import.meta.url);
const file = readFileSync(new URL("space-grotesk.woff2", FONTS));

it("is the upstream release's file, unmodified: Space Grotesk 2.0.0, the variable woff2", () => {
  // SpaceGrotesk-2.0.0.zip from github.com/floriankarsten/space-grotesk, release 2.0.0,
  // woff2/SpaceGrotesk[wght].woff2 (git blob 0c4d658 at tag 2.0.0). A new file is a review.
  expect(createHash("sha256").update(file).digest("hex")).toBe(
    "8e085aa438094f11487a836652edd5c054fa6a96f63fc7c282105ee3a4b08c07",
  );
});

it("the app carries the same bytes as the file, at an address named by their hash", () => {
  expect(Buffer.from(SPACE_GROTESK_BASE64, "base64").equals(file)).toBe(true);
  const hash = createHash("sha256").update(file).digest("hex").slice(0, 12);
  expect(SPACE_GROTESK_FILE).toBe(`space-grotesk-${hash}.woff2`);
  expect(SPACE_GROTESK_URL).toBe(`/fonts/space-grotesk-${hash}.woff2`);
});

it("its licence sits beside it: SIL OFL 1.1, with no Reserved Font Name", () => {
  const ofl = readFileSync(new URL("OFL.txt", FONTS), "utf8");
  expect(ofl.split(/\r?\n/)[0]).toBe(
    "Copyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk)",
  );
  expect(ofl).toContain("SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007");
  // A Reserved Font Name is declared in the copyright statement, before the licence text.
  const statement = ofl.slice(0, ofl.indexOf("SIL OPEN FONT LICENSE"));
  expect(statement).not.toMatch(/Reserved Font Name/i);
});

it("serves the font for a year, immutable, with the security headers", async () => {
  const res = await createApp().request(SPACE_GROTESK_URL);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("font/woff2");
  expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(Buffer.from(await res.arrayBuffer()).equals(file)).toBe(true);
});

it("any other name under /fonts is not found", async () => {
  const app = createApp();
  for (const path of [
    "/fonts/space-grotesk.woff2",
    "/fonts/space-grotesk-000000000000.woff2",
    "/fonts/OFL.txt",
    "/fonts/",
  ]) {
    expect((await app.request(path)).status, path).toBe(404);
  }
  expect((await app.request(SPACE_GROTESK_URL, { method: "POST" })).status).toBe(404);
});

it("serving the font reads no session and touches no storage", async () => {
  let calls = 0;
  const storage: StoragePort = {
    query: () => {
      calls += 1;
      return Promise.resolve([]);
    },
    batch: () => {
      calls += 1;
      return Promise.resolve();
    },
  };
  const app = createApp({
    auth: {
      storage,
      mail: { send: () => Promise.resolve() },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: true,
      now: () => "2026-12-05T08:00:00.000Z",
    },
  });
  const cookie = { headers: { cookie: `${sessionCookie(true)}=not-a-real-session` } };
  const res = await app.request(SPACE_GROTESK_URL, cookie);
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(calls).toBe(0);
  // The same cookie on a page does reach storage: the count above means something.
  await app.request("/", cookie);
  expect(calls).toBeGreaterThan(0);
});

it("fonts may come only from the app itself", () => {
  const fontSrc = CONTENT_SECURITY_POLICY.split("; ").filter((d) => d.startsWith("font-src"));
  expect(fontSrc).toEqual(["font-src 'self'"]);
});

it("every page preloads the font and swaps it in, from its own address and nowhere else", () => {
  const page = renderPage("Home", html`<h1>Hello</h1>`, null);
  expect(page).toContain(
    `<link rel="preload" href="${SPACE_GROTESK_URL}" as="font" type="font/woff2" crossorigin />`,
  );
  const face = /@font-face \{[^}]*\}/.exec(page)?.[0] ?? "";
  expect(face).toContain('font-family: "Space Grotesk"');
  expect(face).toContain(`src: url("${SPACE_GROTESK_URL}") format("woff2")`);
  expect(face).toContain("font-weight: 300 700");
  expect(face).toContain("font-display: swap");
  expect(page).not.toMatch(/fonts\.(googleapis|gstatic)|https?:\/\/[^"\s]*\.woff2/);
  // Headlines and the wordmark are in it; body text stays the system font.
  expect(page).toMatch(/h1, h2 \{ font-family: var\(--display\)/);
  expect(page).toMatch(/body \{ font: 16px\/1\.5 system-ui/);
});
