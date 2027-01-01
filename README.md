# WhenDoWe

One canonical event, projected into many calendars — with attribution.

People maintain several overlapping shared calendars (co-parenting, partner,
extended family). An event relevant to more than one must be *copied*, edits
don't propagate, and there's no record of who changed what. WhenDoWe makes an
event exist **once** and projects it into many calendars, with edits propagating
and full change attribution.

## Status

**M0 — Bootstrap.** Skeleton, verification gate, and both deployment targets
booting a hello page. See `DESIGN.md` §15 for the roadmap.

## How it works (short version)

- A provider-agnostic **canonical event store** is the source of truth
  (RFC 5545-native: wall-clock + TZID, verbatim RRULE).
- A **reconcile loop** continuously converges every projection (one per
  event × calendar) toward what canonical says — desired-state reconciliation,
  never event-driven push.
- Identity is explicit: every mirror carries the canonical UID in provider-side
  hidden metadata. Change attribution lives in an append-only change log.

Read `DESIGN.md` for the full design; `AGENTS.md` for the contributor/agent
operating manual.

## One codebase, two deployments

| Target | Stack | Run |
|---|---|---|
| Cloudflare (hosted) | Workers + D1 + Durable Objects + Cron | `npm run dev:cf` |
| Self-host | Node 22 + SQLite in Docker | `docker compose -f deploy/node/docker-compose.yml up -d` |

## Running your own

No mail provider needed. On any machine with Docker:

```sh
curl -O https://raw.githubusercontent.com/whendowe/whendowe/v0.1.0/deploy/node/docker-compose.yml
docker compose up -d
docker compose exec whendowe setup-link
```

`setup-link` prints a link, valid for 30 minutes, that makes you the instance's owner. Before
you hand out links, set `PUBLIC_BASE_URL` in the compose file to the address people will open.
The instance sends no email: invites and answer links are links you copy and send, and anyone
signed in can make a link to sign in on another device. If you lose every device, run
`docker compose exec whendowe sign-in-link you@example.org`.

The data lives in the `whendowe-data` volume and the key calendar feeds are kept under in
`whendowe-keys`: back up both, and keep them apart. Losing the key makes existing feed links stop
working. Where running a command in the container is awkward, set `SETUP_LINK_FILE` and the
link is written to that file too. To build the image from source, use
`deploy/node/compose.dev.yml`.

### Restoring a backup

A backup holds people and events that were deleted after it was made, and a restore brings them
back. WhenDoWe keeps a list of what was deleted in the last 35 days, but in the same database, so
the restore takes that back too. So take the list out first and give it back before the instance
starts. It also holds who asked for no more email, so that a restore doesn't start it again.

The list has ids, times and hashes in it, no names, addresses or events. A hash of an address can be
found by trying addresses, though, so keep the list as carefully as a backup.

These commands are in images made after 0.1.0. Stop the instance first, for a backup too, so
that nothing is written to the database file meanwhile.

```sh
# A backup.
docker compose stop
docker compose run --rm -T whendowe cat /data/whendowe.db > backup.db
docker compose start

# Restoring it.
docker compose stop
docker compose run --rm -T whendowe erased-list > erased.json
docker compose run --rm -T whendowe sh -c \
  'rm -f /data/whendowe.db-* && cat > /data/whendowe.db' < backup.db
docker compose run --rm -T whendowe erase-again < erased.json
docker compose start
```

`erase-again` also signs everyone out. A backup brings back sessions that were signed out after it,
phones that were disconnected and links that were used, and nothing says which. So everyone signs in
again, connects their phone app again, and needs a new invite if they hadn't joined yet. On an
instance without email, give each person a link with `sign-in-link`, yourself first.

Other things people took away after the backup are back, and only they can take them away again: tell
them its date. Someone who left a group or was taken off an event is in it again. Answer links,
shared links and calendar links that were replaced or turned off work again.

Look at `erased.json` before you go on: it must not be empty. If `erase-again` stops with an
error, leave the instance stopped, and run it again with the same list once the cause is gone.
Don't use a list that is older than the backup: the backup already knows all that is in it.

**On Cloudflare** the restore is D1's [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/),
which overwrites the database in place. From a checkout of the version the instance runs, with
Wrangler signed in:

1. Take the instance off its address and stop its cron, so that nobody sees or changes anything
   until the end.
2. `npx tsx scripts/erased-d1.ts erased-list <database id> erased.json`
3. `npx wrangler d1 time-travel restore <database name> --timestamp=<when>`. Keep the bookmark it
   prints: it undoes the restore.
4. Apply the migrations, if the restore went back past one.
5. `npx tsx scripts/erased-d1.ts erase-again <database id> erased.json`
6. Put the address and the cron back.

Try it once on an instance that doesn't matter: delete an account there, restore to before that,
and check that the account is gone. With `--local` in place of the id, both commands use
`npm run dev:cf`'s database.

**If the database is lost altogether**, there is no list to take out, only a copy the instance made
earlier. Give it a place to keep them, somewhere else than the database. It then writes one an hour,
between 20 and 30 minutes past, and never writes over an earlier one. Copies older than a week are
deleted.

- **On Node**, set `ERASED_LIST_DIR` to a folder on another disk. In the compose file:

  ```yaml
      environment:
        ERASED_LIST_DIR: /lists
      volumes:
        - /mnt/other-disk/whendowe-lists:/lists   # the user with id 1000 must be able to write to it
  ```

- **On Cloudflare**, bind a private R2 bucket of its own as `ERASED_LISTS`.

With neither, the instance says `no_list_copies` in its log when it starts. If a copy can't be written,
the log says `list_copy_failed`, and it tries again in the next minutes and the next hour.

To restore, take the newest copy from before the loss, not the newest of all: an instance that ran
on with an empty database has written empty lists since. Copies are named by their hour in UTC, such
as `erased-2026-12-27T21Z.json`. Leave out the step that runs `erased-list`, and give `erase-again` the copy.
On Cloudflare, `npx wrangler r2 object get <bucket>/erased-2026-12-27T21Z.json --remote --file erased.json`
fetches one. What was deleted between the copy and the loss, about an hour at most, comes back.

Without a copy, `erase-again` can't help. Run `sign-out-everyone` in its place, with the instance
still stopped, so that nobody is signed in by what the backup brought back. On Cloudflare that is
`npx tsx scripts/erased-d1.ts sign-out-everyone <database id>`. Then:

- Accounts that asked to be deleted before the backup are still deleted, on their day.
- Accounts that asked after it, or chose *delete it now*, are back, and so are events deleted
  after it. Nothing in WhenDoWe knows which. Tell the people on the instance the date of the
  backup, and that whoever deleted something after it has to do so again.
- Whoever stopped their email after it gets email again, until they stop it once more.

Don't restore a backup older than 35 days, since the list goes back no further, and delete
backups when they get that old: until then they hold what people deleted.

### Who can make an account

Anyone who opens the sign-in page can, unless the instance is started with `SIGN_UP=invited`. Then
only someone it already knows: an address that somebody with an account put on an event or a
question, or invited to a group, and those in `OPERATOR_EMAILS`. Nobody has to approve them, and
they can add others the same way. The sign-in page says the same whoever asks, so it never tells
who is on the instance; if a link that should have gone out didn't, the log says
`sign_in_link_not_sent`. People can still answer without an account, by a link they were sent.

The first account needs naming too: put your address in `OPERATOR_EMAILS`, or use `setup-link`.

### Your privacy page

If people other than you use the instance, they should be able to read who runs it and what happens
to their data. Write that page yourself, anywhere on the web, and set `PRIVACY_URL` to its address.
Every page then ends with a *Privacy* link, and so does every email one person causes another to get.

### What one account can make

So that no single account can fill an instance, each makes at most 100 events, 50 questions and 10
groups in any 24 hours, and a person, or a group, follows at most 20 calendars at once. In the same
time an account adds, suggests or invites at most 100 new addresses; people it already shares an
event, a question or a group with don't count. The settings are `EVENTS_PER_ACCOUNT_PER_DAY`,
`QUESTIONS_PER_ACCOUNT_PER_DAY`, `GROUPS_PER_ACCOUNT_PER_DAY`, `NEW_ADDRESSES_PER_ACCOUNT_PER_DAY`
and `FOLLOWS_PER_OWNER`. Someone who reaches one is told when there is room again.

### The phone app's test builds

A test build of the phone app can only be connected to an instance started with
`APP_TEST_BUILDS=on`. Leave it off on an instance other people use.

## Development

```sh
npm ci            # devcontainer recommended (Hegel requires Linux/macOS)
npm run check     # THE GATE: biome + tsc + vitest + workers-pool tests
npm run test:browser         # the browser tier, in the pinned Playwright image (podman/docker)
npm run test:browser:update  # same, rewriting the reference screenshots after a deliberate change
npm run soak:browser         # the poll picker's state machine at soak budget
npm run dev:node  # Node target locally
npm run dev:cf    # Cloudflare target locally (wrangler dev)
```

`npm run check` must be green for every change — see `AGENTS.md` for the
Definition of Done and the rules around the verifier surface.

> **Note for NixOS hosts:** some dev tools ship dynamically-linked binaries
> (biome, workerd) that need a glibc environment — use the devcontainer, or run
> the gate in a container:
> `podman run --rm -v "$PWD:/work" -w /work --userns=keep-id docker.io/library/node:22-bookworm npm run check`

## License

[AGPL-3.0-or-later](LICENSE). WhenDoWe is open source; the network-use clause
keeps hosted forks open.
