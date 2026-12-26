// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import {
  APP_LINKS,
  type AppBuild,
  CONNECT_PATH,
  connectedSchema,
  MAX_PHONE_NAME,
} from "./contract";

// Connecting the phone's calendar (DESIGN §10 rc74 *How the app is let in*): PKCE, with the
// instance's own page in between. No React Native here: the random bytes and the hash are handed in.

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url without padding (RFC 4648 §5). */
export function base64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const four = [n >> 18, n >> 12, n >> 6, n].map((v) => LETTERS.charAt(v & 63));
    out += four.slice(0, Math.min(left, 3) + 1).join("");
  }
  return out;
}

export interface Connecting {
  /** The secret behind the page's challenge, used once. */
  readonly verifier: string;
  readonly page: string;
}

/** Long enough to find a mail and come back; the link in it doesn't last longer either. */
export const KEEP_MS = 60 * 60 * 1000;

/**
 * What waits for a page's answer. The page may ask to sign in first, which happens in the browser,
 * and Android may stop the app meanwhile: so it is written down, in Android's protected storage,
 * until it is used or too old.
 */
export const waitingSchema = z.object({
  origin: z.string(),
  verifier: z.string(),
  until: z.number(),
});

/** What was written down, when it is whole, this instance's and not too old. */
export function parseWaiting<T extends z.infer<typeof waitingSchema>>(
  schema: z.ZodType<T>,
  text: string | null,
  origin: string,
  now: number,
): T | null {
  if (text === null) return null;
  try {
    const kept = schema.parse(JSON.parse(text));
    return kept.origin === origin && now < kept.until ? kept : null;
  } catch {
    return null;
  }
}

export async function startConnecting(input: {
  readonly origin: string;
  readonly phone: string;
  readonly build: AppBuild;
  readonly randomBytes: (n: number) => Uint8Array;
  readonly sha256: (text: string) => Promise<Uint8Array>;
}): Promise<Connecting> {
  const verifier = base64url(input.randomBytes(32));
  const challenge = base64url(await input.sha256(verifier));
  const name = [...input.phone].slice(0, MAX_PHONE_NAME).join("");
  const query = new URLSearchParams({ challenge, name, build: input.build });
  return { verifier, page: `${input.origin}${CONNECT_PATH}?${query.toString()}` };
}

/** The instance's own page for it, where the person is agreeing already. */
export function isConnectPage(url: string, origin: string): boolean {
  return url === origin + CONNECT_PATH || url.startsWith(`${origin}${CONNECT_PATH}?`);
}

/** The code in the link the page answers with; null for any other link. */
export function codeIn(link: string, build: AppBuild): string | null {
  const [at, query] = link.split("?");
  if (at !== APP_LINKS[build] || query === undefined) return null;
  const code = query.split("&").find((p) => p.startsWith("code="));
  const read = connectedSchema.safeParse({ code: code?.slice("code=".length) });
  return read.success ? read.data.code : null;
}
