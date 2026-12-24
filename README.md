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
