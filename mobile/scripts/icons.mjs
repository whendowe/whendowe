// SPDX-License-Identifier: AGPL-3.0-or-later
// Draws the app's icons from the website's own face (src/web/icons/*.svg) into mobile/assets.
// The test build's are marked, with an ink ground and a TEST label, so the two are told apart on
// one phone. Run it from the repo root in the browser tier's pinned image, as scripts/icons.mjs is,
// so the same SVG always draws the same pixels:
//   podman run --rm --userns=keep-id -e HOME=/tmp -v "$PWD:/work" -w /work <image> node mobile/scripts/icons.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const icons = new URL("../../src/web/icons/", import.meta.url);
const out = new URL("../assets/", import.meta.url);
mkdirSync(out, { recursive: true });

const svg = (name) => readFileSync(new URL(name, icons), "utf8").replace(/<!--[\s\S]*?-->/g, "");
/** The drawing without its tomato ground: Android draws the ground as a layer of its own. */
const face = (name) => svg(name).replace(/<rect[\s\S]*?\/>/, "");
/** One colour, for themed icons, which keep only the shape: the white letters without their shadow. */
const mono = (name) =>
  face(name)
    .replace(/<polyline[^>]*stroke="#121212"[^>]*\/>/g, "")
    .replace(/<path[^>]*fill="#121212"[^>]*\/>/g, "");

// An adaptive icon is 108 units wide and a phone shows the middle 72, so the maskable drawing,
// which is made to be cut by a mask, is drawn at two thirds.
const SHOWN = 72 / 108;
const LABEL = `<div class="label">TEST</div>`;
const DRAWINGS = [
  { file: "icon.png", art: svg("icon.svg"), scale: 1, ground: "#c23a1f" },
  { file: "icon-test.png", art: face("icon.svg"), scale: 1, ground: "#121212", label: true },
  { file: "adaptive.png", art: face("icon-maskable.svg"), scale: SHOWN },
  { file: "adaptive-test.png", art: face("icon-maskable.svg"), scale: SHOWN, label: true },
  { file: "adaptive-mono.png", art: mono("icon-maskable.svg"), scale: SHOWN },
  { file: "splash.png", art: face("icon-maskable.svg"), scale: 1 },
];

const SIZE = 1024;
const browser = await chromium.launch();
for (const { file, art, scale, ground, label } of DRAWINGS) {
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  await page.setContent(`<!doctype html><style>
    html, body { margin: 0; width: ${SIZE}px; height: ${SIZE}px; background: ${ground ?? "transparent"}; }
    svg { position: absolute; inset: 0; margin: auto; display: block; width: ${SIZE * scale}px; height: ${SIZE * scale}px; }
    .label { position: absolute; left: 0; right: 0; bottom: ${61 - 58 * scale}%; text-align: center;
      font: 700 ${SIZE * scale * 0.13}px/1 "Noto Sans", sans-serif; letter-spacing: .08em; color: #ffcf3f; }
  </style>${art}${label ? LABEL : ""}`);
  const bytes = await page.screenshot({ type: "png", omitBackground: ground === undefined });
  await page.close();
  writeFileSync(new URL(file, out), bytes);
  console.log(`${file}, ${bytes.length} bytes`);
}
await browser.close();
