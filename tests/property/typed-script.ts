// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { z } from "zod";
import type { Typed, TypedEvent } from "../../src/events/typed.js";
import { addTypedAssets } from "../../src/web/add-typed.js";

// The page's own reading of what is typed beside Add (src/web/add-typed.ts), taken from the
// rendered assets and run without a document: exactly what browsers get.

const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function");
const typedSchema = z.object({
  title: z.string(),
  times: z.object({ from: z.number(), to: z.number() }).nullable(),
  sure: z.boolean(),
});

const typedEventSchema = typedSchema.extend({ emoji: z.string().nullable() });

export function loadTyped() {
  const assets = addTypedAssets().value;
  const source = assets.slice(assets.indexOf("<script>") + 8, assets.lastIndexOf("</script>"));
  const sandbox: { WhenDoWeTyped?: unknown } = {};
  runInNewContext(source, sandbox);
  const api = z
    .object({ read: fn, readEvent: fn, reading: fn, said: fn, movedTo: fn })
    .parse(sandbox.WhenDoWeTyped);
  return {
    read: (text: string): Typed => typedSchema.parse(api.read(text)),
    readEvent: (text: string): TypedEvent => typedEventSchema.parse(api.readEvent(text)),
    reading: (typed: Typed, day: string) => z.string().parse(api.reading(typed, day)),
    movedTo: (text: string, at: string) => z.string().parse(api.movedTo(text, at)),
    said: (typed: Typed, day: string, year: string) => z.string().parse(api.said(typed, day, year)),
  };
}
