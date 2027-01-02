// SPDX-License-Identifier: AGPL-3.0-or-later
import { serve } from "@hono/node-server";
import { createClient } from "@libsql/client";
import {
  accountLimitsOf,
  anyGoogleOAuthConfigured,
  type Config,
  capabilityConfigOf,
  loadConfig,
  mailCapOf,
  refuseUnsafe,
} from "../../src/config.js";
import type { StoragePort } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { cappedMailPort } from "../../src/mail/capped.js";
import { cloudflareRestMailPort } from "../../src/mail/cloudflare.js";
import { consoleMailPort } from "../../src/mail/console.js";
import { disabledMailPort, type MailPort } from "../../src/mail/port.js";
import { minutePass } from "../../src/minute.js";
import { hasOperator, makeSetupLink } from "../../src/people/setup.js";
import { NO_LIST_COPIES } from "../../src/privacy/list-copy.js";
import { runTick, tickFailureLog, tickLog, ticksDue } from "../../src/reconcile/tick.js";
import { calendarGrants, createApp, heldRunners, reconnectMailer } from "../../src/web/app.js";
import type { AuthDeps } from "../../src/web/routes/auth.js";
import type { OAuthRouteDeps } from "../../src/web/routes/oauth.js";
import { buildOAuthDeps, pushTickPorts, tokenCipherFor } from "../../src/web/routes/oauth-deps.js";
import { SETUP_COMMAND, SETUP_PATH } from "../../src/web/routes/setup.js";
import { link, removeSetupLinkFile, writeSetupLinkFile } from "./cli.js";
import { keyFromFile } from "./key-file.js";
import { besideDatabase, folderCopies } from "./list-copies.js";
import { nodePublicGet } from "./public-address.js";

// Node entry (DESIGN.md §8): the same Hono app object as the Cloudflare worker,
// served by @hono/node-server, with an in-process scheduler as the Node twin of the
// Worker's cron (§6): held actions, the purge pass, and the push tick (MVP-4 G2).
const config = await withKey(refuseUnsafe(loadConfig(process.env)));
const storage = sqliteStoragePort(createClient({ url: config.DATABASE_URL }));
const now = () => new Date().toISOString();

/**
 * rc60: TOKEN_ENCRYPTION_KEY, or else the key in KEY_FILE, made there on first start. Without
 * either, the instance runs with no calendar feeds or followed links, and says why — naming the
 * file, never the key.
 */
async function withKey(c: Config): Promise<Config> {
  if (c.TOKEN_ENCRYPTION_KEY !== undefined) return c;
  const got = await keyFromFile(c.KEY_FILE);
  if (!got.ok) {
    console.error(
      JSON.stringify({
        reason: "key_file_unavailable",
        file: c.KEY_FILE,
        why: got.reason,
        message: "Running without calendar feeds or followed links: no key to keep them under.",
      }),
    );
    return c;
  }
  if (got.made) console.log(JSON.stringify({ reason: "key_file_made", file: c.KEY_FILE }));
  return { ...c, TOKEN_ENCRYPTION_KEY: got.key };
}

/** The provider for this target, ALWAYS behind the cap (DESIGN §13 rc9). */
function buildMail(c: Config, s: StoragePort): MailPort {
  let inner: MailPort;
  switch (c.MAIL_PROVIDER) {
    case "disabled":
      // Sends nothing and prints nothing, never a token (src/mail/port.ts, rc60).
      return disabledMailPort;
    case "console":
      inner = consoleMailPort();
      break;
    case "cloudflare":
      if (
        c.MAIL_FROM_ADDRESS === undefined ||
        c.CLOUDFLARE_ACCOUNT_ID === undefined ||
        c.CLOUDFLARE_EMAIL_API_TOKEN === undefined
      ) {
        throw new Error(
          "MAIL_PROVIDER=cloudflare on Node needs MAIL_FROM_ADDRESS, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN",
        );
      }
      inner = cloudflareRestMailPort({
        accountId: c.CLOUDFLARE_ACCOUNT_ID,
        apiToken: c.CLOUDFLARE_EMAIL_API_TOKEN,
        from: { address: c.MAIL_FROM_ADDRESS, name: c.MAIL_FROM_NAME },
      });
      break;
  }
  return cappedMailPort(inner, s, {
    cap: mailCapOf(c),
    now,
  });
}

// Google connect: not configured at all → absent; half configured → buildOAuthDeps
// throws naming the missing keys (a deployment missing one of four secrets is a
// mistake, not a mode).
let oauth: OAuthRouteDeps | undefined;
if (anyGoogleOAuthConfigured(config)) {
  oauth = await buildOAuthDeps(config, storage);
}

const auth: AuthDeps = {
  storage,
  mail: buildMail(config, storage),
  publicBaseUrl: config.PUBLIC_BASE_URL,
  secureCookies: new URL(config.PUBLIC_BASE_URL).protocol === "https:",
  now,
  // Calendar feed links (rc34): only with a key to keep them under.
  feedCipher:
    config.TOKEN_ENCRYPTION_KEY === undefined
      ? undefined
      : await tokenCipherFor(config.TOKEN_ENCRYPTION_KEY),
  // Capabilities (rc43): who may use what, and the operators who decide.
  capabilities: capabilityConfigOf(config),
  // rc80: whether anyone makes an account here, or only whom someone here named.
  signUp: config.SIGN_UP,
  // rc80: what one account can make in a day, and follow at once.
  limits: accountLimitsOf(config),
  // rc60: an instance with no mail provider sends no email; its links are copied instead.
  noMail: config.MAIL_PROVIDER === "disabled",
  picturesPerAccount: config.PICTURES_PER_ACCOUNT,
  eventPicturesPerAccount: config.EVENT_PICTURES_PER_ACCOUNT,
  appTestBuilds: config.APP_TEST_BUILDS === "on",
  ...(config.INSTANCE_CONTACT === undefined ? {} : { contact: config.INSTANCE_CONTACT }),
  ...(config.PRIVACY_URL === undefined ? {} : { privacyUrl: config.PRIVACY_URL }),
  // rc60: the setup link is used, so SETUP_LINK_FILE goes. Failing to remove it changes nothing:
  // a used link opens no door.
  onClaimed: async () => {
    if (config.SETUP_LINK_FILE !== undefined)
      await removeSetupLinkFile(config.SETUP_LINK_FILE).catch(() => undefined);
  },
};
/** A followed link's GET (rc57): every address the name has checked in the connection's lookup. */
const publicGet = nodePublicGet();
// rc53: Google's push notifications (routes/hooks.ts) ask for a connection to be read; the
// minute's loop below reads them, so this process stays the only writer. A set: any number of
// pokes before the next minute are one read.
const poked = new Set<string>();
const app = createApp({
  auth,
  oauth,
  publicGet,
  version: config.APP_VERSION,
  ...(config.GOOGLE_PUSH_CHANNELS === "on"
    ? {
        poke: (connectionId: string) => {
          poked.add(connectionId);
          return Promise.resolve();
        },
      }
    : {}),
});

// The pass, each minute, the same one as the Worker's cron (src/minute.ts). Here each
// connection's push tick runs one after another (§11): this one process is the single writer
// for every connection, as a Durable Object is on Workers.
// Passes never overlap: the next is scheduled when this one is done.
const PASS_INTERVAL_MS = 60_000;
const tickPorts =
  oauth === undefined
    ? undefined
    : pushTickPorts(oauth, {
        publicBaseUrl: config.PUBLIC_BASE_URL,
        capabilities: capabilityConfigOf(config),
        pushChannels: config.GOOGLE_PUSH_CHANNELS === "on",
      });
/** Every connection due this minute, in turn; one failing doesn't stop the rest. */
async function pushTicks(at: string): Promise<void> {
  if (tickPorts === undefined) return;
  const due = await ticksDue(storage, at, Number.POSITIVE_INFINITY);
  // Poked since the last minute: read now, whether or not it is their turn (rc53).
  const asked = new Set(poked);
  poked.clear();
  for (const id of asked)
    if (!due.some((d) => d.connectionId === id)) due.push({ connectionId: id, pull: true });
  for (const { connectionId: id, pull: turn } of due) {
    const pull = turn || asked.has(id);
    try {
      const line = tickLog(id, await runTick(tickPorts, id, { pull }));
      if (line !== null) console.log(JSON.stringify(line));
    } catch (error) {
      console.error(JSON.stringify(tickFailureLog(id, error)));
    }
  }
}

const work = {
  storage,
  runners: heldRunners(auth),
  calendars: calendarGrants(oauth),
  mailReconnects: reconnectMailer(auth),
  pushTicks,
  publicGet,
  listCopies:
    config.ERASED_LIST_DIR === undefined ? undefined : folderCopies(config.ERASED_LIST_DIR),
};
if (config.ERASED_LIST_DIR === undefined) console.log(JSON.stringify(NO_LIST_COPIES));
else if (besideDatabase(config.ERASED_LIST_DIR, config.DATABASE_URL))
  console.log(
    JSON.stringify({
      reason: "list_copies_beside_database",
      message:
        "ERASED_LIST_DIR is in the database's own folder. Unless another disk is mounted there, losing one loses both.",
    }),
  );

async function everyMinute(): Promise<void> {
  await minutePass(work, now());
  setTimeout(() => void everyMinute(), PASS_INTERVAL_MS).unref();
}
setTimeout(() => void everyMinute(), PASS_INTERVAL_MS).unref();

// rc60: an instance with no operator says how to claim it. The line names a command or a file,
// never a token: the setup link is printed only to the terminal that runs setup-link
// (deploy/node/cli.ts), or written to SETUP_LINK_FILE when that is set.
if (!(await hasOperator(storage, auth.capabilities))) {
  const file = config.SETUP_LINK_FILE;
  let inFile = false;
  if (file !== undefined) {
    const made = await makeSetupLink(storage, auth.capabilities, { now: now() });
    if (made.ok)
      inFile = await writeSetupLinkFile(file, link(config.PUBLIC_BASE_URL, SETUP_PATH, made.token))
        .then(() => true)
        .catch(() => false);
  }
  console.log(
    JSON.stringify({
      reason: "no_owner",
      message: inFile
        ? `No owner yet. Your setup link is in ${file}, for 30 minutes. For a new one, run: ${SETUP_COMMAND}`
        : `No owner yet. For your setup link, run: ${SETUP_COMMAND}`,
    }),
  );
}

// As a container's first process, Node has no default handler for the stop signal: without
// these, `docker compose down` waits its 10 seconds and kills it. Every write is one SQL
// statement or batch, so exiting between them leaves nothing half-done.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0));

serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(
    JSON.stringify({
      reason: "listening",
      port: info.port,
      milestone: "MVP-1",
      mail: config.MAIL_PROVIDER,
      connect_flow: oauth === undefined ? "disabled" : "enabled",
    }),
  );
});
