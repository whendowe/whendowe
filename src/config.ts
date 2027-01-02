// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { DEFAULT_EVENT_PICTURES_PER_ACCOUNT } from "./events/cover.js";
import type { MailCap } from "./mail/capped.js";
import type { CapabilityConfig } from "./people/capability.js";
import { type AccountLimits, DEFAULT_LIMITS } from "./people/limits.js";
import { normalizeEmail } from "./people/person.js";

// Config comes from env, parsed and validated here (DESIGN.md §13).
// Platform adapters in deploy/ pass their env source in; domain code never
// reads process.env or Workers bindings directly.

/** Byte length of a base64 payload, or null if it isn't valid base64. */
function base64ByteLength(value: string): number | null {
  try {
    return atob(value).length;
  } catch {
    return null;
  }
}

// Bare z.url() is too loose for a redirect URI: `new URL()` happily parses
// "localhost:8080/cb" with protocol "localhost:", so a missing scheme would be
// accepted at boot and only surface as a rejected redirect_uri from Google.
const httpUrlSchema = z.string().refine(
  (value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  },
  { message: "must be an http(s) URL" },
);

// Google OAuth (§12) + the AES-256-GCM key wrapping the token columns (§13). The key
// also wraps calendar feed links (rc34), so it may be set without Google; Google may
// not be set without it.
// Declared once, then spread into configSchema as optional: the M0 hello-page
// targets and the test suites boot without Google credentials, and an instance
// with no calendar connected yet is a legitimate state. The key is length-checked
// at boot rather than at first encrypt — a truncated secret should fail the
// deploy, not the first user's connect flow.
const googleOAuthFields = {
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: httpUrlSchema,
  TOKEN_ENCRYPTION_KEY: z.string().refine((value) => base64ByteLength(value) === 32, {
    message: "must be base64-encoded 32 bytes (AES-256-GCM key)",
  }),
};

const googleOAuthSchema = z.object(googleOAuthFields);

export const configSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATABASE_URL: z.string().min(1).default("file:data/whendowe.db"),
  // Resolved against the working directory by the Node migration runner; the
  // compiled dist/ layout and the tsx dev layout sit at different depths, so a
  // file-relative path would break one of them.
  MIGRATIONS_DIR: z.string().min(1).default("migrations"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // The origin every emailed link is built from (MVP-1). NEVER derived from the
  // request's Host header: a forged Host would make the app email real login links
  // pointing at an attacker's domain. Defaults to the local dev server.
  PUBLIC_BASE_URL: httpUrlSchema.default("http://localhost:8080"),

  // Outbound mail (DESIGN §13 rc9). `disabled` fails closed — see src/mail/port.ts.
  // `console` prints messages including tokens: development only, explicit opt-in.
  MAIL_PROVIDER: z.enum(["disabled", "console", "cloudflare"]).default("disabled"),
  MAIL_FROM_ADDRESS: z.email().optional(),
  MAIL_FROM_NAME: z.string().min(1).default("WhenDoWe"),
  // Defaults sit under the 3,000 sends/month Workers Paid includes, so the default
  // configuration cannot incur overage. Raising them is a deliberate config change.
  MAIL_DAILY_CAP: z.coerce.number().int().min(0).default(200),
  MAIL_MONTHLY_CAP: z.coerce.number().int().min(0).default(2500),
  // rc37/rc39: one sender's share of those caps, and a new account's smaller daily share
  // for its first days. Unset, they follow the caps (src/mail/capped.ts senderShareOf).
  MAIL_SENDER_DAILY_CAP: z.coerce.number().int().min(0).optional(),
  MAIL_SENDER_MONTHLY_CAP: z.coerce.number().int().min(0).optional(),
  MAIL_NEW_SENDER_DAILY_CAP: z.coerce.number().int().min(0).optional(),
  MAIL_NEW_SENDER_DAYS: z.coerce.number().int().min(0).optional(),
  // REST path only (Node self-host). The hosted Workers instance uses a binding and
  // has no mail credential at all.
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
  CLOUDFLARE_EMAIL_API_TOKEN: z.string().min(1).optional(),

  // rc43 capabilities: `all` (the default, so a self-hosted instance never meets a gate) or
  // `granted`, where only accounts an operator granted may use them. Operators by address,
  // comma-separated; none means no operator page.
  CAPABILITIES_DEFAULT: z.enum(["all", "granted"]).default("all"),
  OPERATOR_EMAILS: z.string().default(""),

  // rc80: who can make an account. `open` (the default): anyone. `invited`: only an address
  // someone already on the instance named, or one in OPERATOR_EMAILS (src/people/sign-up.ts).
  SIGN_UP: z.enum(["open", "invited"]).default("open"),

  // rc68: how many pictures one account keeps, its own and its groups' together. Groups are
  // free to make, so without a bound one account could keep a picture in each of thousands.
  PICTURES_PER_ACCOUNT: z.coerce.number().int().min(1).default(20),
  // rc84: and how many on top of events, counting those it uploaded that are still there.
  EVENT_PICTURES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_EVENT_PICTURES_PER_ACCOUNT),

  // rc80: what one account can make in any 24 hours, and how many calendars a person, or a group,
  // follows at once (src/people/limits.ts). Far above what someone does by hand.
  EVENTS_PER_ACCOUNT_PER_DAY: z.coerce.number().int().min(1).default(DEFAULT_LIMITS.events),
  QUESTIONS_PER_ACCOUNT_PER_DAY: z.coerce.number().int().min(1).default(DEFAULT_LIMITS.questions),
  GROUPS_PER_ACCOUNT_PER_DAY: z.coerce.number().int().min(1).default(DEFAULT_LIMITS.groups),
  // rc82: addresses named of people one shares nothing with yet.
  NEW_ADDRESSES_PER_ACCOUNT_PER_DAY: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_LIMITS.addresses),
  FOLLOWS_PER_OWNER: z.coerce.number().int().min(1).default(DEFAULT_LIMITS.follows),

  // rc71: where to write about this instance (the DSA contact point, DESIGN §13), an email
  // address or an https link. The directory names it for asking that a listing be removed;
  // unset, it says to ask whoever runs the instance.
  INSTANCE_CONTACT: z.union([z.email(), httpUrlSchema]).optional(),

  // The page saying what this instance does with people's data and who runs it (DESIGN §13). Every
  // page ends with a link to it, and every email someone else caused names it; unset, neither does.
  PRIVACY_URL: httpUrlSchema.optional(),

  // rc74: whether test builds of the phone app (whendowe-dev:) may be connected and signed in.
  // Off by default: any app on a phone can claim that link, and only testers need it.
  APP_TEST_BUILDS: z.enum(["off", "on"]).default("off"),

  // rc77: which version this is, a tag or a commit, for the log line of a page that failed. The
  // deployment sets it; unset, the line says "unknown". So does one that isn't a version, an empty
  // one too: a label is no reason not to start.
  APP_VERSION: z
    .string()
    .regex(/^[\w.+-]{1,64}$/)
    .optional()
    .catch(undefined),

  // rc60, Node only. Without TOKEN_ENCRYPTION_KEY, the key is generated into this file on first
  // start and read from it after (deploy/node/key-file.ts): keep it in a volume of its own.
  KEY_FILE: z.string().min(1).default("/keys/token-key"),
  // rc60, opt-in: while the instance has no owner, also write the setup link to this file
  // (mode 600), for setups where running setup-link in the container is awkward.
  SETUP_LINK_FILE: z.string().min(1).optional(),

  // rc79, Node only: a folder on another disk than the database, where the deletion list is
  // copied each hour (deploy/node/list-copies.ts). Unset, there is no copy, and the log says so.
  // A Worker has a bucket for them instead.
  ERASED_LIST_DIR: z.string().min(1).optional(),

  // rc53: Google's push notifications for connected calendars. Off by default: an instance
  // turns them on once Google accepts its PUBLIC_BASE_URL as a push address. Off, changes
  // made in Google are read every 6 hours.
  GOOGLE_PUSH_CHANNELS: z.enum(["off", "on"]).default("off"),

  GOOGLE_CLIENT_ID: googleOAuthFields.GOOGLE_CLIENT_ID.optional(),
  GOOGLE_CLIENT_SECRET: googleOAuthFields.GOOGLE_CLIENT_SECRET.optional(),
  GOOGLE_REDIRECT_URI: googleOAuthFields.GOOGLE_REDIRECT_URI.optional(),
  TOKEN_ENCRYPTION_KEY: googleOAuthFields.TOKEN_ENCRYPTION_KEY.optional(),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  return configSchema.parse(env);
}

/** Whether an address only means this machine: nobody else can open a link that starts with it. */
function onlyHere(url: URL): boolean {
  const { hostname } = url;
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    /^127\./.test(hostname) ||
    hostname === "0.0.0.0" ||
    hostname === "[::1]"
  );
}

const WRONG_ADDRESS =
  "PUBLIC_BASE_URL is not this instance's https address, and every link it hands out starts with it. Set it to the https address people open.";

/**
 * Refuse settings that are fine on one's own machine and unsafe on a real address; each
 * deployment calls it once, before it opens anything. Only what the settings themselves prove
 * is refused: an http address may be a home network, and no mail provider is a way to run
 * (rc60). The message names settings and never a value.
 */
export function refuseUnsafe<
  C extends Pick<Config, "PUBLIC_BASE_URL" | "MAIL_PROVIDER" | "GOOGLE_REDIRECT_URI">,
>(c: C): C {
  const real = (address: string) => {
    const url = new URL(address);
    return url.protocol === "https:" && !onlyHere(url);
  };
  const problems: string[] = [];
  if (c.MAIL_PROVIDER === "console" && real(c.PUBLIC_BASE_URL))
    problems.push(
      "MAIL_PROVIDER prints sign-in links into the log, which is only for development. Set it to cloudflare to send email, or to disabled to copy each link yourself.",
    );
  // Google sends people back to this instance, so that address is one it is served at. With
  // another scheme in PUBLIC_BASE_URL, the sign-in cookie would go without Secure there too.
  if (
    c.GOOGLE_REDIRECT_URI !== undefined &&
    real(c.GOOGLE_REDIRECT_URI) &&
    !real(c.PUBLIC_BASE_URL)
  )
    problems.push(`${WRONG_ADDRESS} GOOGLE_REDIRECT_URI already has one.`);
  if (problems.length > 0)
    throw new Error(`Not starting, these settings are unsafe here:\n- ${problems.join("\n- ")}`);
  return c;
}

/**
 * Refuse to answer at a real https name while links still start with this machine's own
 * address. For Workers, where a request's address is the one it was routed by; on Node it is
 * the Host header, which anyone can write, so there it proves nothing.
 */
export function refuseLocalLinks(c: Pick<Config, "PUBLIC_BASE_URL">, servedAt: string): void {
  if (!onlyHere(new URL(c.PUBLIC_BASE_URL))) return;
  const at = new URL(servedAt);
  // An address in numbers is a developer's own network: a Worker is always reached by name.
  const numbers = /^[\d.]+$|^\[/.test(at.hostname);
  if (at.protocol === "https:" && !onlyHere(at) && !numbers) throw new Error(WRONG_ADDRESS);
}

/** The Google OAuth credentials, proven present. */
export type GoogleOAuthConfig = z.infer<typeof googleOAuthSchema>;

/**
 * Whether this instance has *any* Google OAuth setting.
 *
 * Lets an adapter distinguish "not configured, run without the connect flow" from
 * "half configured, fail loudly": pair it with requireGoogleOAuth(), which throws
 * on the partial case. A deployment missing one of four secrets is a mistake, not
 * a mode.
 */
export function anyGoogleOAuthConfigured(config: Config): boolean {
  // Not TOKEN_ENCRYPTION_KEY: Google needs it, but so do calendar feeds (rc34), so an
  // instance with the key and no Google is a mode of its own, not half a Google setup.
  return (
    config.GOOGLE_CLIENT_ID !== undefined ||
    config.GOOGLE_CLIENT_SECRET !== undefined ||
    config.GOOGLE_REDIRECT_URI !== undefined
  );
}

/**
 * Narrow a Config to the credentials the OAuth flow needs, or throw naming every
 * offending key at once. The message carries key names only — never the values
 * and never zod's received-value echo (§13/§14: secrets stay out of logs).
 */
export function requireGoogleOAuth(config: Config): GoogleOAuthConfig {
  const parsed = googleOAuthSchema.safeParse(config);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Google OAuth is not configured; missing or invalid: ${keys}`);
  }
  return parsed.data;
}

/** The mail cap and its shares as configured; an unset share follows the caps (rc37, rc39). */
export function mailCapOf(c: Config): MailCap {
  return {
    daily: c.MAIL_DAILY_CAP,
    monthly: c.MAIL_MONTHLY_CAP,
    ...(c.MAIL_SENDER_DAILY_CAP === undefined ? {} : { senderDaily: c.MAIL_SENDER_DAILY_CAP }),
    ...(c.MAIL_SENDER_MONTHLY_CAP === undefined
      ? {}
      : { senderMonthly: c.MAIL_SENDER_MONTHLY_CAP }),
    ...(c.MAIL_NEW_SENDER_DAILY_CAP === undefined
      ? {}
      : { newSenderDaily: c.MAIL_NEW_SENDER_DAILY_CAP }),
    ...(c.MAIL_NEW_SENDER_DAYS === undefined ? {} : { newSenderDays: c.MAIL_NEW_SENDER_DAYS }),
  };
}

/** What one account can make (DESIGN §10 rc80), for the app. */
export function accountLimitsOf(
  c: Pick<
    Config,
    | "EVENTS_PER_ACCOUNT_PER_DAY"
    | "QUESTIONS_PER_ACCOUNT_PER_DAY"
    | "GROUPS_PER_ACCOUNT_PER_DAY"
    | "NEW_ADDRESSES_PER_ACCOUNT_PER_DAY"
    | "FOLLOWS_PER_OWNER"
  >,
): AccountLimits {
  return {
    events: c.EVENTS_PER_ACCOUNT_PER_DAY,
    questions: c.QUESTIONS_PER_ACCOUNT_PER_DAY,
    groups: c.GROUPS_PER_ACCOUNT_PER_DAY,
    addresses: c.NEW_ADDRESSES_PER_ACCOUNT_PER_DAY,
    follows: c.FOLLOWS_PER_OWNER,
  };
}

/** The instance's capability settings (DESIGN §10 rc43), for the app. */
export function capabilityConfigOf(
  c: Pick<Config, "CAPABILITIES_DEFAULT" | "OPERATOR_EMAILS">,
): CapabilityConfig {
  return {
    default: c.CAPABILITIES_DEFAULT,
    operators: c.OPERATOR_EMAILS.split(",")
      .map((e) => e.trim())
      .filter((e) => e !== "")
      .map(normalizeEmail),
  };
}
