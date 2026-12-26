// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { z } from "zod";
import { keepAssets } from "../../src/web/problem-keep.js";

// The script on every signed-in page that keeps what a problem report may add (rc77 B4),
// extracted from the rendered assets and run without a document: what browsers get.

const assets = keepAssets().value;
export const keepSource = assets.slice(
  assets.indexOf("<script>") + "<script>".length,
  assets.lastIndexOf("</script>"),
);

const sandbox: { WhenDoWeKeep?: unknown } = {};
runInNewContext(keepSource, sandbox);
const fn = z.custom<(text: string) => unknown>((v) => typeof v === "function");
const api = z.object({ scrub: fn, address: fn }).parse(sandbox.WhenDoWeKeep);

export const keepScrub = (text: string): string => z.string().parse(api.scrub(text));
export const keepAddress = (address: string): string => z.string().parse(api.address(address));
