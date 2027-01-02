# WhenDoWe — Design & Agent Bootstrap Brief

> **Status:** v1.0-rc84 (rc83 + §10 *A picture and an emoji*: an event, its group or its calendar can have a picture on top and an emoji, shown small in every list and in the calendar; owner decisions 2027-01-02) (rc83: rc82 + §9 *How long a page takes*: limits on how long the main pages of a busy account take, answer a tap, move while loading and wait for storage; owner decision 2026-12-31) (rc82: rc81 + §10 *Just for you, and what a name says*: following a calendar privately, answering in a verified event shows your email, someone added by address is shown as typed, and the people picker names places by the name used there; owner decisions 2026-12-30 and 31) (rc81: rc80 + §10 *The first lines of a long list*: twenty lines under a heading, and a link to the rest; owner decision 2026-12-30) (rc80: rc79 + §10 *Invited people, limits, and removing someone from a group*: an instance where only invited people make accounts, and anyone on it invites; a bound on what one account can make in a day; an organizer removes a member, with a message if they write one; owner decisions 2026-12-30) (rc79: rc78 + §10 *A calendar of your own* and *Restoring, and a calendar that can't be reached*: one field with Add and Ask when, hours beside the month, dragging over days or hours, a reminder, skipping one date, your own past kept, Google's events by name; a copy of the deletion list outside the database, opt-outs that survive a restore, and an end to trying again; owner decisions 2026-12-26) (rc78: rc77 + §10 *Every date, and one way in*: someone asked about an option of several events sees every one of them; one New event form, for your calendar or just for What's on; a group's page starts with what's next; the phone app's calendar is working or it isn't, and turning it on connects it; owner decisions 2026-12-26) (rc77: rc76 + §10 *Report a problem*: a page that fails says so with a code that is also in the log, and a report from inside the app gives a private link to it; asked for by the owner 2026-12-25) (rc76: rc75 + §10 *A year ahead*: Your events lists what is yours, asked and saved by month for a year, What's on reaches a year, and a Year view shows twelve small months; owner decisions 2026-12-25) (rc75: rc74 + §10 *Room on a wide screen*: from a tablet held sideways up, Ask shows a whole week of hours and has the options and people beside the calendar, the calendars show names and the picked day beside the month, and an event's page has its details on the left and its people on the right; smaller screens and guests' pages stay as they are) (rc74: rc73 + §10 *An app for the phone*: an Android app in TypeScript with Expo, showing the instance's own pages, with a WhenDoWe calendar on the phone that holds your events and turns what other apps add to it into saved events, and a place in the share menu; owner decisions 2026-12-24) (rc73: rc72 + §10 *After the first answer*: a cancelled event says so on every link, a yes to the chosen time is Going and names come along, settings pages for events and groups, one main button after asking and members answering on the question's page, the reader's own time beside the event's, a nudge for who hasn't answered, one word for each thing; owner decisions 2026-12-23) (rc72: rc71 + §10 *Papercuts before production*: a row's Going and Invite on a line of their own; Ask when with a What are you planning? field on home, and the Ask page's What asked for only when sending; What's on through the end of next month; a List and Calendar toggle on Your events, What's on, a group's page and an event's or question's options; owner decisions 2026-12-21) (rc71: rc70 + §10 *Around here*: the instance's directory of public calendars, opening discovery as WORKFLOWS v1.4 allows — an organizer adds their own by putting a code in it, a member suggests one and a curator approves it, no crawlers; curators are the operators and whom they name, with a log only they see; Show what's around here in What's on adds listed calendars you don't follow, unranked; browsing and following tell nobody) (rc70: rc69 + §10 *Who reads your answer*: Tell, one event at a time — a tell is a permission to read your Going or Maybe, given to everyone on a closed event or people on it, or on an open event to people you know and your groups; the reply comes back; told events in What's on with who you know is going, Follow this calendar and a With people I know filter; nothing recorded, mailed or kept after the event; owner decisions 2026-12-07 and 2026-12-19) (v1.0-rc69: rc68 + §10 *Who sees what of an event*: two settings for an event's editors — who sees who's coming (everyone on it, those who answered Going or Maybe, or only its editors) and bringing someone (anyone coming may, guests suggest and the organizers approve, or off); a line instead of Busy, set for the event and chosen or Busy per audience, and a line of your own that wins in your own feed and Google calendar, with a default per group; owner decisions 2026-12-17) (v1.0-rc68: rc67 + §10 *An account's picture*: a photo uploaded on the account page, checked and stripped of its metadata on the server, made smaller in the browser when scripts run, kept in the database and served by the instance under a random address; shown in the avatar and beside your name for others; a different one, or none, per group; removable by you and by an operator; replaces rc67's Gravatar plan; owner decision 2026-12-08) (v1.0-rc67: rc66 + §10 *The header and home*: the icon's face beside the wordmark; who you are as an avatar with its initial and own colour, the address beside it when several accounts share the browser, and a tidier account menu (amends rc18's header); Needs you drawn in sun; a picture from Gravatar planned for later, fetched and stored by the instance; owner decisions 2026-12-07) (v1.0-rc66: rc65 + §10 *Works offline*: an installable web app — a manifest and a service worker — that keeps copies of home and the answer pages and queues answers tapped offline, sending them when the network is back; only what can be sent twice is queued, refusals are shown, and signing out clears the phone; §17 records the tree of instances it is the first edge of; owner decisions 2026-12-06) (v1.0-rc65: rc64 + §10 *What the others said*: on the answer pages each option shows how many can come and who said what, as a list of name stickers or as a table whose own row is your answers, switched by a small icon toggle; owner decisions 2026-12-06) (v1.0-rc64: rc63 + §10 *One look*: the whole app in one visual language — editorial structure (bold headlines and date numerals, hairlines, lists as lines) and stickers only for actions and state; tomato for actions, sun for what needs you, forest for yes, other colours for calendars, groups and people, and options outlined in a reserved set of colours on a light tint (amends rc46); Space Grotesk self-hosted under the SIL OFL with `font-src 'self'`; a soft dark theme; owner decisions 2026-12-04 and 2026-12-05) (v1.0-rc63: rc62 + §10 *The Ask page, shorter*: an event is one line until you open it, in place and without JavaScript; one hint line for the page; Time zone, Note and Their name folded to a line each; the read-back sentence written whole for each case, naming up to three people; every control at least 44 px; done is what a phone's first screen shows, not a pixel count; owner decisions 2026-12-04) (v1.0-rc62: rc61 + §10 *One list, and fewer steps*: home is one list — what needs you, then 14 days of your events, the dashed options of open questions and what's on, then Later — with All, Mine and What's on as filters and the old Plans and What's on pages redirecting; Going and Invite on each followed row, Going with Undo, Invite a short "Who's coming?" step; a guest's link leads with what was decided, with an `.ics`; the person who added someone sees the address they typed, until that person has a name of their own, and their name is a default the person's own replaces (amends rc21); copy links in the people list; the Ask calendar on today's week; home signed out and empty; owner decisions 2026-11-30 and 2026-12-03) (v1.0-rc61: rc60 + §10 *Saving an event from a page*: a bookmarklet, Add to WhenDoWe, reads the page you are on — schema.org Event data, then Facebook's page data, then Open Graph — and opens `GET /save` with what it read; the server never fetches the page; saving is a POST, and a saved event is a maybe in What's on with Going, Invite people and Remove; owner decisions 2026-11-30) (v1.0-rc60: rc59 + §10 *Running without email*: a self-hosted instance with no mail is a mode of its own, with no passwords — every link that would be emailed is copied instead, verifying needs email so it is unavailable there; the first owner claims the instance with a 30-minute setup link printed by `setup-link` in the container, never logged, and only while there is no operator; operators also from a table; the ways in are a copied invite, Sign in on another device, `sign-in-link` from a shell, or Google; the image public, a compose file that runs it, the encryption key generated into a volume of its own; owner decisions 2026-11-27) (v1.0-rc59: rc58 + §10 *Following calendars*, before F3: how Going works — one event of yours per followed event, a POST from its sheet; it follows everything Going copied through the same edit as yours, until any revision of yours; a change from the source in the history as "changed it in <calendar>", an `inbound_sync` row by `calendar:<id>`, so no CHECK changes; a cancelled source says so on your event and changes nothing; What's on shows what you're going to as "You're going", never as a clash with itself; a unique index on owner and source) (v1.0-rc58: rc57 + §10 *Following calendars*: Free tonight? becomes what's on when you're free — the next two weeks of what you follow at whatever time, what overlaps anything of yours left out unless clashes are shown, overlaps by instant so no zone to keep, Google's busy times taken out by the page's script since the page never waits for Google, a followed event's sheet a page of its own; and §10 *Asking when*: in the sheet, a To earlier than From is the next day, so an event past midnight survives a save; owner decisions 2026-11-22) (v1.0-rc57: rc56 + following calendars as built: where the address is checked, a feed's rules, Google's missing ETag, the files) (v1.0-rc56: rc55 + §10 *Following calendars*: follow an iCal link — a Google Calendar embed or share link turned into its public iCal address — for yourself or, by organizers, for a group; a followed event is never yours, never busy and never in your calendar unless you go; a Free tonight? page of your free evenings with what's on; Going makes it an ordinary event of yours that follows its source until you change it, and Invite people starts an Ask; links fetched safely (https only, no private addresses, size, time and redirect limits) every 6 hours with ETag, once however many follow them; pages without a calendar come later; and §10 *Google Calendar, both ways*: a date of a series deleted in Google is not going that day, and stays deleted; owner decisions 2026-11-21) (v1.0-rc55: rc54 + §10 *Google Calendar, both ways*: push notifications are coalesced by giving each one a read that starts after it arrived — those during a tick are one more read when it ends — and never by a read that has just run, which could miss the change the notification tells of; found building T3b) (v1.0-rc54: rc53 + §10 *Google Calendar, both ways* and §14, before T2: the tick's emails about a change from Google by someone who can't edit are held actions of a kind of their own, `google_notice`, due at once, which the minute's pass sends, since the connection's Durable Object has no mail; at most one a day per person per event; "an event" where the title isn't theirs to see; and two log reasons, `inbound_proposed` and `inbound_put_back`) (v1.0-rc53: rc52 + §10 *Google Calendar, both ways*, MVP-5: an edit to a WhenDoWe event made in Google comes back — title, time, place and description, nothing else of the copy; applied for an editor, a proposal for a proposer, put back with an email for a viewer, never silently; two changes at once merged per field, the later write winning only a same-field collision, both kept in the history; one occurrence changed in Google still put back; echo detection's nonce layer matches the nonce together with the etag its write made, since Google keeps the nonce through a person's edit; Google's push channels instead of polling, with a 6-hour backstop, the endpoint checking each channel's secret and coalescing pokes, §12 updated; owner decisions 2026-11-19) (v1.0-rc52: rc51 + §10 *Google Calendar, one way*: the two columns G3 added, `calendar_connection.reconnect_mailed_at` and `account_deletion.calendar_copies`, recorded in its SQL sketch as built; likewise rc24's `account_deletion.suppress`, rc13's `event_participation.response_state_at`, rc36's `feed_token.made_by`, and MVP-1's `group_invite` table, which no sketch had; no change in behaviour) (v1.0-rc51: rc50 + §10 *Mail that stops*: an opt-out stays silent everywhere except a verified event or thread of exactly two people, where the history records when someone stopped the other's email and took it back, and each email that then didn't go out, never saying which scope; the other person sees "isn't receiving email about this" and Copy link, the plain address of the event, which needs signing in, so verifying holds; the opt-out page warns first and offers "can send me the link"; Start them again from the account page or the opt-out page; sign-in comes back to the page that asked for it; owner decisions 2026-11-18) (v1.0-rc50: rc49 + §10 *Asking when*: A6 decided and split in three — the four-step status line on every page of a question, where Decided is a choice waiting its minute and In calendars is a choice that has run; the brand colour on actions only, one attention colour for what waits for you, and busy time as hatching; and Ask as the starting point, a lone time with nobody to ask made as an event at once, the poll and plan links retired and a "New repeating event" link kept until Ask has repeats; owner decisions 2026-11-17) (v1.0-rc49: rc48 + §10 *Asking when*: options of several events, decided before A5 — each event in an option has a name of its own, optional, the question's title when left empty, so "dinner Friday and a hike Saturday" can be said; each event keeps an identity from when it is made, and "+ Like A" makes an option as a copy of A with the same identities, so what it changes from A is worked out by identity as plans are (rc19), never by position or look; an option made like A is drawn as week rows with its changes from A marked, one option at a time, "See A" for the other; the identities are kept when it is asked, and the thread's pages draw the option as "like A" with the same changes; A5 is built in two slices, the drawing first and the P4 editor behind Edit second; owner decisions 2026-11-17) (v1.0-rc48: rc47 + §10 *Asking when*: the people picker as built — one component, `src/web/people-picker.ts`, on the Ask page, the event form and the group page, its chips plain form fields so it works without JavaScript; tapping a chip opens its levers in place; several addresses pasted at once become chips, a malformed one marked and nothing sent while it is; suggestions from `src/people/known.ts`, one row per person you share a group, event or thread with now, under their handle there and never an address they don't show, re-checked when the form is sent so no other person's id works; a question or event has at most the one group it was started from, and another group adds its members as people; "Ask when" on a group's page; owner decisions 2026-11-16) (v1.0-rc47: rc46 + §10 *Asking when* and §9: dragging on the Ask page is a script of its own, `src/web/ask-drag.ts`, that turns a finished drag into the same POST a button makes — it keeps no state and decides nothing the server doesn't check; in the Days view a drag along a week makes a span of whole days, and in the Hours view, where time runs down the page and a downward drag scrolls, a span is stretched from an option's end grip; its coverage is measured in the browser tier as the picker's is, with its own ratchet-only thresholds) (v1.0-rc46: rc45 + §10 *Asking when*: one page to ask when, simple by default and growing in place; an action that mails other people waits a minute, with Undo — lettered options with "or" between them and "+ and" inside one, so an option can be several events; mixed kinds in one question; Days and Hours views of the same options, with real navigation in time; three verbs (tap empty to add, tap a thing for its sheet, drag to stretch) with the sheet as the one editor and no lasting modes; predictability as the first rule — everything saved as you go and saying so, mail and the irreversible named on their buttons, Undo for the rest, one meaning per colour; colour split into channels (letters for options, fill for answers, line for changes, hatching for busy); answers saved per tap and taken back by tapping again; an answers grid as the result; a people picker suggesting people you already know; owner decisions 2026-11-15) (v1.0-rc45: rc44 + §10 *Google Calendar, one way* and §11: a copy deleted in Google is recorded on that person's projection, `unsubscribed_at`, not as a `change_log` row — a `change_log` row bumps the event's revision, so one person deleting their own copy would turn someone else's edit in progress into a conflict, which is why rc12 kept per-person facts out of it; the event's history shows it from the projection, as it shows answers from their own rows; and `unsubscribed_at` tells "deleted in Google, never put back" from "removed by us", which the one `deleted` state could not; owner decision 2026-11-15) (v1.0-rc44: rc43 + §10 *Capabilities*: `calendar_sync` covers Google's busy times too — without it the picker fetches none and says so in one line, and the busy-times page shows its ticks disabled, kept for when it is granted again; your WhenDoWe events shade the picker for everyone; owner decision 2026-11-14) (v1.0-rc43: rc42 + §10 *Capabilities*: an instance may give some features to some accounts only — turning verifying on, connecting Google Calendar, and history older than 90 days — granted by its operators on an operator page, one switch per account, never expiring; participating is never gated, losing one stops new use and never deletes, and an instance with no operators gives everyone everything; a gated control shows disabled with one neutral line; owner decisions 2026-11-14) (v1.0-rc42: rc41 + §10 *Who really answered*: every answer records how it arrived — signed in, by the person's emailed link, or by a link an organizer copied, and who copied it — and the history says so; a person can refuse copied links for themselves; an event or thread can be *verified*: answers only by each person's own email or signed in, a mailed receipt for every answer, nobody removed or deleted without everyone agreeing, and verifying turned off only when everyone agrees; a group invite joins, and signs in only an address that has never signed in; owner decisions 2026-11-12) (v1.0-rc41: rc40 + §10 *Busy times while you pick*, MVP-4: every picker that chooses a time for you shades when you are already busy — your agreed WhenDoWe events, and with Google connected the busy times of calendars you tick, through a fourth permission, `calendar.freebusy`, that returns times and never what the events are; only you see them, nothing is stored, the page never waits for Google; seeing what they are comes later, opt-in; built before the sending side; owner decision 2026-11-09) (v1.0-rc40: rc39 + §10 *Google Calendar, one way*, MVP-4: connecting asks for three narrow permissions — events, the calendar list, and calendars the app made — never full calendar access, so a leaked token can't share or delete calendars; you choose the calendar, a new WhenDoWe one by default; it holds what your feed holds, and an event can be kept out of both; each copy says where to change it and that edits made in Google aren't kept until MVP-5; a copy deleted in Google is not put back; one Google connection per account; disconnecting asks whether to remove the copies; the calendar client goes to Production unverified before the household lives on it; owner decisions 2026-11-08) (v1.0-rc39: rc38 + §13 *Each account has its own share of the mail cap*: for its first week after it first signs in, an account's daily share is smaller — 20 by default — as GitHub, Slack and Gmail limit new senders, since abuse mostly comes from fresh accounts; the monthly share is unchanged; reached, the refusal says why and when it lifts; owner 2026-11-07) (v1.0-rc38: rc37 + rc37 + §10 *Plans*: a thread has no member limit — the 20 guarded no mail, since every limit that bounds mail is per form, per day or per sender, and it stopped a group of more than 19 from starting a plan at all and a shared link's 21st person from answering; what bounds a thread is what bounds an event: addresses typed into one form, guests a day through a shared link, and its sender's share of the mail cap, which ships first; owner decision 2026-11-07, whendowe#102) (v1.0-rc37: rc36 + rc36 + §13 *Each account has its own share of the mail cap*: every other mail limit is per group, event or question, and anyone may make another, so mail someone else caused also reserves from its sender's share — by default a quarter of the daily cap and a fifth of the monthly one — in the same atomic statement; reaching it refuses that sender's mail only; `mail_send` learns the sender, kept no longer than the counts; settings, not constants; drafted 2026-11-07, awaiting owner decisions) (v1.0-rc36: rc35 + §10 *Group calendar links and copyable answer links*, MVP-3's second slice: invite-only views are what adding people already is, and an organizer may copy someone's answer link instead of emailing it; an unlisted view is a group calendar link — a page and a feed from one secret, at details or busy only, never naming anyone, made by organizers, labelled, as many as wanted, never showing more than the organizer who keeps it sees, moving to the next organizer when they go, listed for every member; owner decisions 2026-11-07) (v1.0-rc35: rc34 + §10 *Polls are one-event plans*: P6d closes the event-polls still open — a migration withdraws them as their creators would, attributed in their history — instead of waiting until none is open, since nobody can reliably check and staging's are test data; owner 2026-11-06) (v1.0-rc34: rc33 + §10 *Calendar feeds*, MVP-3's first slice: a secret link per person, and per person per group, that a calendar app subscribes to; it holds agreed events at your tier and no one's addresses, never expires, and is replaced by making a new one; it is shown again to its owner, so it is stored encrypted beside its hash; rendered on request with an ETag instead of stored in the artifact store (§5 deviation); owner decisions 2026-11-06) (v1.0-rc33: rc32 + §10 *Polls are one-event plans*: a poll may offer one time — "Pizza Thursday at 7, who's in?" — and one time on the table is answered in one tap, each answer its own button; someone it doesn't suit suggests another time; owner 2026-11-04) (v1.0-rc32: rc31 + §10 *Shared links*: a fifth principle, least surprise — what happens is what someone would expect without being told why we couldn't know better; so when a guest's answers move to an account, the later answer to a time wins, not always the guest's; owner 2026-11-03) (v1.0-rc31: rc30 + §10 *Shared links*: tap count is a proxy for easy decisions, not the rule; the rule is four principles — don't ask for what you have, don't assume what is uncertain, easy decisions are simple, hard decisions have more levers; owner 2026-11-03) (v1.0-rc30: rc29 + §10 *Shared links*, before L2: confirming by email signs in and moves a guest's answers in one step, from the sign-in link itself on any device; signed in over a claim, the move is one POST; where both answered, the guest's answer wins, since moving it is choosing it; the account takes the guest's place in the thread, and its name if the account wasn't there yet; the claim link is shown once after claiming; the organizer sees who's a guest and can remove one; owner decisions 2026-11-03) (v1.0-rc29: rc28 + §10 *Shared links*, before L1: a thread with a live shared link is decided by its organizer, however few members it has, so the first guest's yes can't settle it for a chat that hasn't looked yet; a poll may start with nobody in it but its creator, to be shared; a claimed name is the guest's handle in that thread; this browser remembers a guest's claims, one question each, in a cookie the server never links, and never offers a name from one question in another; signed in over a claim, the page offers to move its answers, never silently; the audience the link serves — answering in two taps without an account — is the reason; owner decisions 2026-11-02) (v1.0-rc28: rc27 + §10: home lists every open question in one list, "Finding a time" — event-polls and threads with something on the table alike — and threads with nothing on the table are on the plans page; a vote can carry a note, which is a public note on the days of the times on the table (P5's `plan_note`, its first use), shown attributed on the thread, the plan and the vote link; owner decisions 2026-11-01) (rc27 + §10: home lists every open question in one list, "Finding a time" — event-polls and threads with something on the table alike — and threads with nothing on the table are on the plans page; a vote can carry a note, which is a public note on the days of the times on the table (P5's `plan_note`, its first use), shown attributed on the thread, the plan and the vote link; owner decisions 2026-11-01) (v1.0-rc27: rc26 + §10 *Polls are one-event plans*: a thread remembers the group it was started from, which the result and the mail need; accepted events carry that group as their provenance and its retention period; the members who see only busy time are the group's members at the time the thread was started) (v1.0-rc26: rc25 + §10 *Polls are one-event plans*, before P6: a new poll is a thread whose candidates are one-event plans on the table in one question — the poll form, title, place and notes kept; deciding as for plans, so two people agree the moment both say yes; anyone in it may suggest another time; voting by emailed link without an account, one link per person per thread; a group's members who see only busy time get the result, not a vote; open event-polls run on until they close, then their code goes (expand/contract) — no data migration) (v1.0-rc25: rc24 + the core restated: **agreeing on a date** is the product, and calendars are where agreed events end up (owner, 2026-11-01); §10 *Shared links*: one link to paste in a group chat, where an account votes at once and anyone else claims a name, then confirms it by email or keeps a link for it; link previews that show title and time, and nothing for sealed; no messaging-app bots, a share button instead; §16: mail stays request-scoped in the MVP without precluding a consented, paid mailing list later; §15: polls as one-event plans (P6) and shared links come straight after R5, ahead of MVP-3) (v1.0-rc24: rc23 + §10 *People who never signed up*, before R5: the opt-out link is keyed by address, not person, because invites and sign-in links go to addresses with no person yet; every send passes one mail-port wrapper that drops mail an opt-out covers and adds the link, so no email can forget it; an opt-out covers mail other people cause, never sign-in links or the deletion email, and can be from one person, one group or everyone; your account page lists them and undoes them; deleting everything also opts out from everyone; `person.signed_in_at` says who has signed in) (v1.0-rc23: rc22 + §10 *Retention*: the periods a group or event may choose — 1, 3 or 6 months, 1 year (the default) or 2 years — set by the group's organizers and the event's editors; a group's change applies to events made from it afterwards, and the page says so; notes on plans go 12 months after their last day; the pass runs hourly and expired rows go a day after they expire; and sealed groups lose their rc number, which two renumberings showed is a promise the roadmap can't keep) (v1.0-rc22: rc21 + §10 *Privacy basics*: deleting an account waits 7 days, during which you are signed out everywhere and an email says when it will happen, with a link to keep the account or to delete it at once; nothing of the account is kept to restore it afterwards — the export is your copy; owner decision 2026-10-31) (v1.0-rc21: rc20 + §10/§13 *Privacy basics*, before MVP-3: other people see a handle, never an email address, unless a person turns it on for that group, event or thread (off by default, GDPR Art. 25(2)); handles per account, changeable per group, event and thread; leaving and deleting events, garbage-collecting events nobody can edit, deleting an account (its attribution becomes "a former member", one per container), and a data export; past events purged after 12 months by default, per group; expired tokens purged; an opt-out link in every email for people who never signed up; an erasure ledger so a restore can't bring erased data back; security headers, an anonymous sub-cap on sign-in mail, and no platform invocation logs; no instance hosts groups whose membership reveals special-category data until sealed groups and explicit consent; owner decisions 2026-10-31 after a threat review) (v1.0-rc20: rc19 + §13/§15: "Sign in with Google" pulled forward from MVP-4 — `openid email` only, no offline access, nothing from Google stored; it lands on the same person a magic link to that address does, and only for addresses Google is authoritative for (`@gmail.com`, Workspace); one callback shared with calendar connect, the flow's purpose sealed in the flow cookie; the trial runs on the existing Testing-mode client, so only its test users can use it, and a separate sign-in client published to Production comes before anyone else is invited; owner decision 2026-10-31) (v1.0-rc19: rc18 + §10 *Plans*: several events proposed, compared and accepted as one, before MVP-3 — threads with members and an organizer; plan states draft / on the table / accepted / replaced / withdrawn; answering a plan with a plan, compared by event identity (`sid`); `who` an event is for; two people decide by consensus, more by the organizer after voting; accepting replaces the alternatives and writes the plan's events as ordinary scheduled events; the week-row view with events as per-week pieces; and polls as one-event plans as the direction; owner decisions from the plans prototype, 2026-10-24…30) (v1.0-rc18: rc17 + §13: several accounts signed in on one browser — the session cookie carries up to four sessions, every page's header names the account in use, and switching is one POST that writes nothing to storage; accounts are never linked on the server; a form from a stale tab can't act as the wrong account; a page another signed-in account can see offers the switch, without revealing anything to an account set that can't; owner decision after staging testing with three addresses, whendowe#54) (v1.0-rc17: rc16 + §9: property tests for the UI — Hegel properties over the picker's shipped logic, including that whatever it writes the server's own parser accepts unchanged, and a Hegel state machine that drives the real picker in Chromium against a model; the pages' scripts get coverage measured in the browser tier, mapped back to `picker.ts`, with ratchet-only thresholds; and CODEOWNERS widened to the browser tier and the coverage thresholds, which now help define green) (v1.0-rc16: rc15 + §9: a browser test tier — Playwright drives the pages' own scripts in Chromium, at phone width and with JavaScript off, and compares each page against committed reference screenshots so a PR shows its visual diff; its own command and CI job, and part of the Definition of Done) (v1.0-rc15: rc14 + §10: events are center-stage and groups are an address book — an event names its people directly, people can be added to and removed from an existing event, joining a group never adds you to its earlier events, and home is "your events"; owner decision after the first staging use) (v1.0-rc14: rc13 + §18: the Worker bundle is a published artifact of its own — an OCI artifact on ghcr carrying the bundled script, the migrations it expects and the wrangler template, pinned by digest, so the deployments repo never needs product source; and a pre-Workers-Paid instance mode in §13/§18 — mail only to verified destination addresses via Email Routing on the `notify.` subdomain, enforced by the binding's recipient allowlist) (v1.0-rc13: rc12 + MVP-2 slice 2E planned in §10: response requests — accept/acknowledge states, lifecycle as built, material change = time/date/location; link actions name the phase; `event_change_proposal` for the propose tier with §8 `proposal.ts`; whole-series RRULE; history attribution shown to every tier by owner decision) (v1.0-rc12: rc11 + §10: responses — votes, attendance, feedback — are attributed rows of their own, not change_log rows, because change_log's revision key serialises edits; `event_feedback` and `response_token` sketched; §13 token links as built: re-answerable vote/attend links, 14-day expiry, rotate-on-resend by replacement, no session) (v1.0-rc11: rc10 + MVP-2 layout in §8 — `src/events/`, `routes/events.ts`, `routes/respond.ts`; the event lifecycle as a single status column in §10; and §16's one recorded exception: migration 0005 rebuilds `canonical_event`, allowed only because nothing has ever been deployed) (v1.0-rc10: rc9 + §8 entries for `src/web/layout.ts` and `src/web/session.ts`, recorded before MVP-1 slice C) (v1.0-rc9: rc8 + mail provider decided: Cloudflare Email Service, sending from `notify.whendowe.org`, behind an app-enforced hard cap — §8 entries for `src/mail/cloudflare.ts` and `src/mail/capped.ts`) (v1.0-rc8: rc7 + §8 layout for MVP-1, recorded before the code: `src/people/`, `src/ids.ts`, `src/mail/console.ts`, `src/web/routes/{auth,groups}.ts`) (v1.0-rc7: rc6 + roadmap re-sequenced people-first after an owner review: Ring 0 widened from "the household" to small groups of people who know each other; two-way Google sync is MVP scope; edit tier split from visibility tier; WORKFLOWS §9 deltas folded in — multi-person, account-less responses; §17 single-vs-multi resolved; provider-neutrality made a hard constraint) (v1.0-rc6: rc5 + M1 as-built corrections to §8: `src/crypto/` and `src/oauth/` were introduced during M1 but never documented; `src/web/routes/` contents named; `src/web/escape.ts`; `src/providers/google-event.ts`; `src/recurrence.ts` — undocumented since the M1 recurrence spike; and a `scripts/` directory. Plus §13: the deployments repo is *credential*-human-only — the boundary is credential access, not repo write access, so instance config may be agent-authored and owner-merged) (rc4 + M0 as-built corrections: change_log id in SQLite dialect, fake provider filename, publish-not-deploy workflow comment, Hegel FFI mechanism) (rc3 + security hardening: token-link semantics, ICS/HTML injection, OAuth state/PKCE, supply-chain cooldown & ignore-scripts, agent privilege model, backup-tail deletion promise) (v0.9 + artifact-store port seam for feeds/pages; v0.7 + scheduling economics: cron fan-out vs DO alarms; v0.6 + platform pivot: TypeScript intersection contract — one codebase targeting Cloudflare Workers/D1/Durable Objects free tier *and* Node/Docker self-host; SQLite dialect; Hegel-based verification; earlier history in companions/git). **Name:** WhenDoWe — repo `github.com/whendowe/whendowe`, domain `whendowe.org` (Cloudflare-registered), package name `whendowe`.
> **Audience:** the coding agent bootstrapping this repo, and future human contributors.

---

## 1. Purpose of this document

This is two things at once:

1. **An executable bootstrap brief.** §6–§10 are concrete enough that an agent can initialise the repo, add the license, lay out the skeleton, and wire the verification harness from them directly.
2. **The design record.** §3–§5 and §11–§16 capture *why*, so implementation choices don't drift.

An agent picking this up should: read §2–§5 for context, follow §8–§10 to scaffold, then work the roadmap in §15 one milestone at a time, treating §9 (the verification gate) as the Definition of Done for **every** change and §16 as hard constraints.

**Document map.** This file has one companion: **`WORKFLOWS.md`** (personas, user stories, the north-star vision, and the response/consensus primitive — what people agree on and who sees it). Division of labor: DESIGN.md owns *how truth converges*; WORKFLOWS.md owns *what M3+ must do for people*. Commercial planning is kept out of this repo: it changes no scope here, and where it constrains a decision (e.g. provider priority, CLA timing) the owner states the constraint in the issue or PR. **Precedence note:** WORKFLOWS.md §9 lists schema/scope deltas *pending integration* into this file — where they conflict with §2's out-of-scope list or §17 (notably: visibility tiers, the proposal/response lifecycle, multi-person, account-less responses), WORKFLOWS.md reflects the owner's newer intent. The agent reads this file before M0 and WORKFLOWS.md before starting M3.

---

## 2. Problem & MVP scope

**Problem.** People maintain several overlapping shared calendars (co-parenting, partner, extended family, a friend group's game night). An event relevant to more than one must be *copied*, edits don't propagate to the copies, and there's no record of who changed what — so calendars silently disagree. We want an event to exist **once** and be projected into many calendars, with edits propagating and full change attribution.

**Audience (MVP):** the first ~100 people — the owner's household and friends, deliberately a diverse mix: households coordinating kids, and ad-hoc groups such as a D&D table. Small groups of people who know each other (WORKFLOWS Ring 0). Not a public sign-up product yet.

**In scope (MVP):**
- **People without a calendar:** persons, magic-link login, groups, email invites. A person with zero calendar connections is a full participant (WORKFLOWS §2 account-less rule).
- A provider-agnostic **canonical event store** (the source of truth), created and edited in WhenDoWe's own UI.
- **Responses:** accept, acknowledge, slot votes, attendance intent (going / maybe / not going) and feedback — all deliverable by token link without an account.
- **Per-person edit tier** (`edit` / `propose` / `view`) and **visibility tier** (`FULL` / `DETAILS` / `BUSY` / `HIDDEN`) — two independent axes (WORKFLOWS §3).
- Change attribution ("who changed what, when").
- Single events and whole-series recurrence.
- **Read-only ICS feeds** per person and per group — calendar presence for every calendar app, no OAuth.
- **Shared views:** unlisted (anyone with the link) or invite-only (specific people by email). (rc36: invite-only is adding people to an event, whose answer links can be copied as well as emailed; unlisted is a group calendar link — §10 *Group calendar links and copyable answer links*.)
- **Two-way Google sync:** projection into each person's Google calendar, *and* edits made there flow back, gated by that person's edit tier (§11).

**Out of scope (deferred behind seams — see §5):**
- Two-way Apple (CalDAV) and Microsoft (Graph) — ICS feeds cover them read-only meanwhile, and the provider port must not preclude them (§16). Discoverable public pages / capacity-limited RSVP / booking (Rings 1–2; rc71: an instance's directory of calendars, for its accounts, is the one exception, WORKFLOWS v1.4). Importing a person's existing native events (§11). Per-instance recurrence overrides. Multi-*tenant* (org) hosting. Google OAuth verification — the MVP stays within the unverified-app cap (§12).

**Phasing:** the earlier Phase 1 (one-way) / Phase 2 (bidirectional) split survives as an *internal* sequence (§15 MVP-4 and MVP-5), not as a release boundary: both ship before the first 100. Rationale (owner): "I need to remember to log in to a different app to change this thing I have in my calendar" is the friction that kills apps like this.

**Demo moment (MVP success):** a group agrees a time without anyone creating an account; the confirmed event appears in each member's own calendar; one member moves it *in their Google calendar*; everyone's copy follows, or — if they may only propose — it becomes a proposal the group can accept; the change log shows who did what.

---

## 3. Architectural principles

1. **Desired-state reconciliation, not event-driven propagation.** A worker continuously drives each projection toward "what canonical says it should be." Never "on edit, push everywhere."
2. **Idempotency & convergence.** Re-running reconcile must be a no-op when state already matches. This is the central invariant and the reason echoes and partial failures are survivable: you converge, you don't replay.
3. **Everything is a projection of a canonical event.** Calendars are output targets today; ICS feeds and public pages are just more output types later. Sources are inputs. The canonical store is the convergence point.
4. **Identity is explicit, never fuzzy.** Every mirror carries the canonical UID in provider-side hidden metadata. Never match events by title/time.
5. **Types are a hard gate; invariants are property-tested.** Strict type-checking blocks merges; reconcile invariants are verified with property-based tests (§9).

---

## 4. Core concepts (glossary)

- **CanonicalEvent** — the source of truth, modelled RFC 5545-natively: wall-clock DTSTART/DTEND + TZID, verbatim RRULE, EXDATEs, and override children (RECURRENCE-ID) — see §10. Stable UID, monotonic `revision`, provider-agnostic fields, an `origin`.
- **CalendarConnection** — one connected external calendar: OAuth tokens, target calendar id, incremental sync cursor.
- **Projection** — one row per (CanonicalEvent × CalendarConnection). The identity map *and* the echo detector: holds the provider event id, etag, last-pushed content hash, a small ring of recent write-nonces, the canonical revision it was last synced to, a visibility profile, and a state.
- **VisibilityProfile** — which fields a projection mirrors. MVP: `FULL` only.
- **Reconcile loop** — the worker that converges projections to desired state.
- **Echo** — a change notification caused by our own write, which must not be mistaken for a user edit.
- **ChangeLog** — append-only record of accepted changes; doubles as attribution feed and merge base.

---

## 5. Extensibility seams — build the *shape* now, defer the *feature*

| Seam (build now) | MVP implementation | Deferred behind it |
|---|---|---|
| **Provider port** (`CalendarProvider` interface: `list_changes`, `upsert`, `delete`, `find_by_metadata`, later `watch`) | `GoogleCalendarProvider` only | CalDAV (Apple), Microsoft Graph |
| **Source-agnostic canonical + `origin` field** | `user_edit`, `imported_from_calendar` | `ics_import`, `public_page`, `venue_feed` |
| **`project(event, profile) -> fields`** routed on every push | `FULL` (identity) only | `PUBLIC`, `INVITED`, `CONFIRMED` (per-audience views) |
| **Polymorphic subscription target** | target is always a `CalendarConnection` | public ICS feed, public event page, notified person |
| **RFC 5545-native recurrence model** (wall-clock+TZID, RRULE, EXDATE, `event_override` table) | whole-series only; EXDATEs empty, override table empty | per-instance overrides & cancellations; ICS import/export becomes serialization |
| **Deployment adapters** (`deploy/` — Hono app + storage port are platform-blind) | Cloudflare Workers/D1/DO (hosted, free tier) **and** Node/Docker/SQLite (self-host) | other runtimes (Bun, Deno), managed Postgres via a third driver if scale ever demands |
| **Artifact-store port** (write-once published artifacts: ICS/RSS feeds, public pages — a *projection whose provider is a file*) | port defined, unused — (rc34) feeds are rendered on request instead (§10 *Calendar feeds*), so its first driver will be public pages | R2 driver (CF) / filesystem driver (Node); feeds regenerate on change via normal reconcile, subscribers read CDN-cached artifacts — publishing at ~zero marginal cost; later ActivityPub as a push adapter |

Rule: getting these shapes right is cheap now and expensive later; building the deferred features now is expensive and easy to add later behind a stable seam. Do the former, not the latter.

---

## 6. Tech stack (pinned)

**The intersection contract (governs everything below).** One codebase targets **two deployments**: **Cloudflare Workers** (Workers + D1 + Durable Objects + Cron Triggers — free tier covers household scale, no VPS to run) and **plain Node in Docker** (self-host on any VPS — the AGPL/community story). Rule: every component is designed against the **weaker** guarantee of the two platforms:

- **Storage:** SQLite dialect only; atomicity = statement-list `batch()` (D1 has no interactive transactions).
- **Concurrency:** structural single-writer per connection (Durable Object on CF; single process on Node) — never row locks (SQLite has none).
- **Scheduling:** chunked ticks — Cron Trigger + DO alarms on CF; in-process scheduler on Node. No long-lived daemon assumptions.
- **Mail:** HTTPS transactional email API (raw SMTP is unavailable from Workers).
- **Economics:** a steady-state reconcile tick performs **zero writes** — D1's free tier caps daily writes, so the idempotent no-op path is economically load-bearing, not just elegant (verified by a §9 property).

Domain code imports neither `wrangler`/binding APIs nor Node APIs directly; the adapters in `deploy/` (§8) are the only platform-aware files.

**Language & runtime:** TypeScript, `strict` plus `noUncheckedIndexedAccess`. Node 22 LTS locally / workerd on Cloudflare. npm.

**Application:**
- **Hono** — HTTP layer, runtime-agnostic by design: the same app object serves under workerd and `@hono/node-server`. Server-rendered views + **HTMX**; no SPA; views render typed view-models only (§16).
- **zod** — all I/O boundary schemas and typed view-models (runtime validation where agent code is riskiest), including the parsed-env config.
- **Drizzle ORM + drizzle-kit** — typed SQL over the storage port; migrations are **generated as plain `.sql` files** (§16 portability constraint) and applied by `wrangler d1 migrations` or a ten-line Node runner.
- **Storage drivers:** D1 binding (CF) and better-sqlite3-wrapped-async or libsql (Node). The port interface is **async-only** — better-sqlite3 is synchronous and must be wrapped; a sync-shaped port would fork the adapters' code shape immediately.
- **Google Calendar via plain REST (`fetch`)** — no SDK; the official Node client is Node-bound and oversized for workerd, and OAuth refresh is two fetches. The `CalendarProvider` port hides this entirely.
- **Recurrence:** our own stepping through the dates of the deliberately small validated RRULE subset, **in floating (naive) time only**, + **temporal-polyfill** for localisation via `tzid`. No step ever sees a zone, which is exactly the §10 wall-clock model. Pinned by the §9 DST/round-trip properties, and by one that compares its dates with rrule.js's. *Amended 2026-12-30:* rrule.js did the stepping until then, and is now only what the tests compare with. It took each date one by one, which was most of the time a page with many series took, and it lost dates where a plain weekday stands beside a numbered one.
- **Mail:** HTTPS transactional API (e.g. Resend) behind a tiny mail port; needed from M3 (WORKFLOWS §9 delta 10).

**Verification toolchain (the gate — §9):**
- **tsc `--noEmit`** — blocking type gate. The `Action` ADT is a discriminated union checked with `never`-exhaustiveness (arguably stronger than the Python equivalent).
- **Biome** — lint + format, one fast tool.
- **vitest** — test runner. **Hegel (`@hegeldev/hegel`)** for property-based testing: Hypothesis internals (choice-sequence generation and shrinking) exposed over the Hegel protocol. Beta with semver-shifted versioning — **pin the minor**. As-built (verified at M0): the native Rust core (`libhegel`) is driven **in-process via FFI**, with prebuilt binaries bundled in the npm package (Linux amd64/arm64, macOS arm64, Windows amd64/arm64) — nothing downloaded or compiled at install time, which also keeps it compatible with `ignore-scripts=true` (§18). The devcontainer remains the canonical environment for contributors and agents. **fast-check is the documented fallback** — only tests may depend on the PBT library, never domain code, so swapping costs a test directory, not the core.
- **@cloudflare/vitest-pool-workers** — adapter/contract tests against real D1/DO bindings inside workerd. Hegel cannot run there (native core); pure-core tests don't need to.

Rationale: free hosting (CF) and `docker compose up` self-hosting are both first-class from one codebase. TypeScript is the price of the intersection; it is paid back by exhaustiveness-checked ADTs and by Hegel retaining Hypothesis-quality shrinking — the two pillars of the verification strategy.

---

## 7. License

**Recommendation: GNU AGPL-3.0-or-later.** It fits the intended model (open source; revenue from hosting + support) and prevents a third party from running a closed, modified hosted version — the network-use clause forces them to share modifications. This is the standard choice for "open but defended" server software.

**Tradeoff to accept consciously:** AGPL deters some corporate contributors/users and blocks *you* from later shipping closed proprietary extensions served over the network. If max adoption matters more than defence, Apache-2.0 (permissive) or an open-core split (AGPL core + separately licensed add-ons, requires a CLA so you own copyright) are the alternatives.

**Agent action:** add the verbatim GNU AGPL-3.0 text as `LICENSE`, add `SPDX-License-Identifier: AGPL-3.0-or-later` headers to source files, and state the license in `README` and `package.json`.

---

## 8. Repository skeleton

```
whendowe/
  LICENSE                      # AGPL-3.0 verbatim
  README.md
  AGENTS.md                    # canonical agent operating manual (short; binding)
  CLAUDE.md                    # one-line import of AGENTS.md (no duplicated rules)
  CODEOWNERS                   # owner review required: tests/property/**, tests/browser/**, coverage thresholds, .github/**, migrations/**, *.md design docs, AGENTS.md
  .github/workflows/
    ci.yml                     # npm run check (both-driver contract matrix)
    deploy.yml                 # PUBLISHES artifacts (§18): ghcr image + Worker bundle on main; release on tag v*.
                               # Never deploys — promotion lives in whendowe/deployments.
    soak.yml                   # nightly: npm run soak, the picker's state machine at that budget, and the mutation tests in three parts with one report (§9)
    mobile.yml                 # (rc74) the phone app: types and tests, the test build, and a run on an emulated phone; only when mobile/ or the contract changes
  .devcontainer/               # identical env for owner, contributors, cloud agents (Hegel needs Linux)
  DESIGN.md                    # this document
  WORKFLOWS.md                 # user stories, north star, response primitive (companion)
  SECURITY.md                  # how to report a vulnerability (private vulnerability reporting)
  CONTRIBUTING.md              # what contributions are accepted, for now
  package.json                 # deps, npm scripts (check/soak/dev)
  package-lock.json
  tsconfig.json                # strict + noUncheckedIndexedAccess
  biome.json
  drizzle.config.ts
  .env.example                 # config keys, no secrets
  migrations/                  # plain .sql — applied by wrangler d1 migrations OR the node runner
  scripts/                     # developer/agent helpers; never part of the build or the gate
    watch-pr-checks.sh         # stream PR check results until they settle (gh + jq)
    browser.sh                 # the browser tier in the pinned image (§9 rc16)
    mutate-changed.sh          # StrykerJS over the src/ files a branch changes
    mutation-night.ts          # the nightly mutation tests: one part of src/, from its last results, saved at the time limit
    mutation-report.ts, mutation-plan.mjs # which files are in which part, and the one summary: how far it got, and what no test noticed
    erased-d1.ts               # erased-list and erase-again for a D1 database, run from a checkout (README *Restoring a backup*)
    font-module.mjs, icons.mjs # (rc64, rc66) write the font and icon modules under src/web/ from their source files
  src/
    config.ts                  # zod-parsed env
    host-cookie.ts             # the name of a cookie only this host can set, `__Host-…` over https (§13)
    ids.ts                     # UUIDv7 for text primary keys, generated in app code (schema.ts convention)
    apart.ts                   # (rc78) a pass over many accounts, calendars or events: one that throws is logged by its kind, and the rest go on
    minute.ts                  # (rc78) the scheduled pass, each minute, the same for the Worker's cron and the Node server's timer
    app-api/                   # (rc74) the phone app's part: what it may ask, and with what
      contract.ts              # the zod schemas of what the app and an instance say to each other, and nothing else; the app has a copy
      code.ts                  # one-time codes for the app: hashed, two minutes, tied to the app that asked by PKCE
      device.ts                # connected phones: from a code to a key, which phone a key is, its day of use, Disconnect
      events.ts                # GET /api/app/events' answer: your own feed's entries as a phone's calendar needs them
      saved.ts                 # what a phone added as saved events, once each: read, planned and written in a few calls
      sign-in.ts               # Continue in the app's code: one per account, apart from the phones'
    emoji.ts                   # (rc84) pure: exactly one emoji, or none; the one a typed name begins with
    recurrence.ts              # validated RRULE subset + occurrence expansion (floating steps + temporal)
    crypto/
      base64.ts                # base64 / base64url over the btoa/atob globals (platform-blind)
      tokens.ts                # AES-GCM cipher for the *_enc columns; key-id prefix = rotation without migration (§13)
    db/
      schema.ts                # Drizzle schema (SQLite dialect)
      port.ts                  # async storage port (query/batch) — the ONLY way domain code touches storage
      d1.ts                    # driver: D1 binding
      sqlite.ts                # driver: better-sqlite3 (async-wrapped) / libsql
    people/                    # MVP-1 (§15): identity is domain code, not web code
      person.ts                # person repository; email normalisation; one person per verified email
      tokens.ts                # opaque bearer tokens: random bytes out, only SHA-256 hashes stored
      login.ts                 # magic links: single-use, short-lived, issued per email (sign-up = sign-in)
      session.ts               # sessions + CSRF tokens
      accounts.ts              # a browser's accounts (rc18): the cookie's token list, pure — add, switch, sign out, prune
      group.ts                 # groups: an address book of people with default tiers (§10 rc15)
      invite.ts                # email invites into a group
      capability.ts            # what an account may use where the instance limits it (rc43): grants, the instance default, the operator list
      limits.ts                # (rc80) what one account can make in a day: counted in the batch that makes it
      sign-up.ts               # (rc80) who can make an account: anyone, or whoever someone already here named
      setup.ts                 # (rc60) the setup link and claiming an instance with no operator; sign-in links made from a shell or another device
      known.ts                 # (rc48) who you already know: people you share a group, event or thread with now, as they are shown there
      picture-file.ts          # (rc68) pure: an uploaded file's bytes -> a JPEG, PNG or WebP with its metadata removed, or why not; never decodes the image
      picture.ts               # (rc68) pictures: the account's and a group's, upload and remove, the per-account bound, which one shows where, by random id
      problem.ts               # (rc77) a problem report: the facts it may hold, in words and as text, sealed into the form; kept 30 days, with the day's limits
      problem-tab.ts           # (rc77) what only the browser tab knows: its window, last steps and script errors, by kind
      problem-added.ts         # (rc77) what the reporter ticked to add, pictures too: kept, taken out again, exported
      problem-list.ts          # (rc77) the reports as operators see them, never who sent one
      scrub.ts                 # (rc77) pure: takes out of a text whatever lets someone in
    events/                    # MVP-2 (§15): events, who takes part, polls and responses
      event.ts                 # canonical events: create/edit with optimistic revision + change_log; lifecycle
      participation.ts         # who takes part, per event: added by email or copied from a group (rc15)
      poll.ts                  # what a poll asks: answers (yes / if-need-be / no) and validating the times offered; (rc35) the event-poll path is gone
      proposal.ts              # propose tier: a pending change an editor accepts or rejects (MVP-2, rc13)
      response.ts              # accept / acknowledge / attendance / feedback, incl. account-less token links
      suggestion.ts            # (rc69) people a guest suggests bringing, waiting for an editor; the person suggested hears nothing until invited
      tell.ts                  # (rc70) who else may read someone's answer: tells, Take back, the reply back, and the one read check
      typed.ts                 # (rc79) pure: what is typed beside Add -> a title, a time and a length, or not sure
      day-list.ts              # (rc62) pure: your events, open options and what's on -> Needs you, 14 days by day, by month for a year, Later; (rc76) which days of the year have something
      range.ts                 # the years and time zones an event may have, and which stored times a list can hold
      hour-grid.ts             # (rc79) pure: where things go in days of hours: side by side, over midnight, on a day the clocks change
    plans/                     # Plans (§10 rc19): several events proposed and accepted as one
      thread.ts                # threads and their members; the access gate (findThreadForMember)
      plan.ts                  # drafts, sending, votes, deciding, accept (writes canonical events), withdraw
      ask.ts                   # (rc46) an unsent Ask when question, saved as you go; asking turns it into a thread
      share.ts                 # shared links, guests and claim links (§10 rc25)
      vote-link.ts             # (rc26) voting by emailed link without an account: one per person per thread, only the hash stored
      diff.ts                  # pure: match plan events by sid -> same / changed / only in one
      weeks.ts                 # pure view-model: week rows, events as per-week pieces, folding, colours
      note.ts                  # notes on days: attributed, public or private (P5)
    privacy/                   # rc21 (§10 *Privacy basics*): what is kept, for how long, and how it goes
      retention.ts             # pure: which rows are due — past events, expired tokens, containers nobody can edit
      purge.ts                 # the purge pipeline: chunked hard deletes + the erasure ledger (the only DELETE path)
      erasure.ts               # deleting an account: own rows removed, attribution moved to per-container tombstones
      deleting.ts              # (rc79) deleting an event in one step, with Undo: marked and hidden at once, purged once Undo is over
      export.ts                # a person's data as one JSON document (Art. 15/20)
      list-copy.ts             # (rc79) the deletion list, copied each hour outside the database: a new file each time, a week of them kept
      restore.ts               # (rc78) the deletion list taken out before a restore and given back after: what was deleted since goes again, and (rc79) opt-outs stand
      suppression.ts           # opt-out for addresses that never signed up: hashed, checked before any add or send; the mail-port wrapper that drops and footers (rc24)
    feeds/                     # MVP-3 (§10 rc34): calendar feeds, read-only, by secret link
      ics.ts                   # pure: events at a tier -> RFC 5545 text; TEXT escaping, folding, VTIMEZONE
      feed.ts                  # feed links (hashed for lookup, encrypted to show again), and which events a feed holds; (rc36) group calendar links, capped by their keeper
      busy.ts                  # (rc41) busy times while you pick: the range asked for, your agreed events as times only, Google's spans as wall clock; nothing stored
    following/                 # (rc56) calendars you follow: what's on, beside what you're in
      link.ts                  # pure: a pasted link -> the https: address to fetch (webcal:, a Google embed or share link -> its public iCal address), or why not
      read.ts                  # pure: RFC 5545 text -> the events in the window kept: unfolding, TEXT unescaping, TZID / UTC / dates; series through recurrence.ts
      fetch.ts                 # the safe fetch over a port: https: only, each redirect checked, size and time caps, no credentials; the address check is the deployment's
      follow.ts                # follow and stop, for you or a group; the 6-hour turn; a fetch's events against what's kept, writing only what changed
      whats-on.ts              # (rc58) what's on from what you and your groups follow, each event once, and which overlap your busy times: to the end of next month (rc72), then counted by month for the year (rc76)
      going.ts                 # (rc59) Going: a followed event made yours, and yours following it until you change it
      directory.ts             # (rc71) the instance's directory: listings, suggestions, an organizer's code, curators, the log; the one Around here check
      organizer.ts             # (rc71) an organizer's calendar in the directory: the code to put in it, found by the instance's own reads, and their listing
      saved.ts                 # (rc61) events saved from a page: save, update, remove, Going; a maybe in What's on
    oauth/
      pkce.ts                  # RFC 7636 verifier/challenge (S256 only) + state nonce (§13)
      authorize.ts             # Google authorization request URL (§12)
      flow-cookie.ts           # in-flight flow: an ENCRYPTED COOKIE, not an oauth_state table; names its purpose, connect or sign-in (§13)
      http.ts                  # minimal fetch surface + zod-validated JSON — no SDK (§6)
      token-exchange.ts        # authorization code -> tokens (connect) or an ID token (sign-in); revoking a grant (rc21 R3)
      primary-calendar.ts      # account/calendar identity for a new connection (§10); (rc41) the calendars that can count as busy, and Google's free/busy lookup
      identity.ts              # sign-in: the ID token's claims -> an address Google is authoritative for (§13 rc20)
      grant-place.ts           # the place a person's Google tokens can be bound to: whose they are, and which of the two (§13)
    providers/
      base.ts                  # CalendarProvider port
      google.ts                # REST via fetch
      google-event.ts          # Google event resource -> ProviderEvent (pure mapping, §12)
      fake.ts                  # fault-injecting simulator (§9)
    reconcile/
      actions.ts               # Action ADT — discriminated union (§9 functional core)
      decide.ts                # pure decide(projection, canonical, incoming) -> Action
      desired.ts               # desired-state policy, incl. deletion model (§10)
      echo.ts                  # 3-layer echo detection
      project.ts               # project(event, profile) -> fields
      conflict.ts              # conflict resolution policy
      tick.ts                  # one chunked reconcile tick — orchestration over the ports
      left-alone.ts            # (rc79) an event Google refused for a day: what its page says is in the calendar instead
      watch.ts                 # (rc53) push channels: make, renew within a day of expiry, stop; and which connection a notification is for
    web/
      app.ts                   # Hono app (shared by both deployments)
      escape.ts                # HTML escaping — provider/event text is untrusted input (§13)
      csp.ts                   # (rc21) security headers on every response; inline scripts allowed by hash, never 'unsafe-inline'
      layout.ts                # the shared page shell every route renders into (escapes its inputs)
      picker.ts                # the date/time picker: a script over the plain form fields (rc15)
      plan-editor.ts           # the week-row editor: tap to pick up / put down, drag; writes the plain fields (rc19)
      ask-drag.ts              # (rc47) the Ask page's drag: turns a finished drag into the form's own POST; no state of its own
      add-typed.ts             # (rc79) one field, Add and Ask when: the script that says what Add will save, by the rules of events/typed.ts
      whats-on-busy.ts         # (rc58) the What's on page's script: asks GET /busy and takes out, or marks, what overlaps Google's busy times; no state of its own
      bookmarklet.ts           # (rc61) Add to WhenDoWe: reads the page it is pressed on (schema.org Event, Facebook's page data, Open Graph) and opens GET /save; never fetches
      views.ts                 # (rc65, rc72) the toggle of icons between a page's views, and the calendar beside a list of days; (rc76) the year of small months
      failed-page.ts           # (rc77) a page that failed: its short code, the one log line with it, and the form that reports it; the page for an address with nothing there
      page-pattern.ts          # (rc77) the address as the routes write it, "/event/:id": what a log line and a report say in place of the address
      privacy-link.ts          # the Privacy link at the foot of every page, when the instance names its privacy page (§13)
      hours.ts                 # (rc79) Your events' calendar in hours: its links, its blocks and where it opens
      emoji-field.ts           # (rc84) the emoji's field beside a name, with a few to tap
      steps.ts                 # (rc77) the last steps, kept in the tab by every page's script; clean-script.ts is its part that does what people/scrub.ts does
      problem-tab.ts           # (rc77) the last steps on the report's form and page
      problem-more.ts          # (rc77) Add more: the ticks, reading them, and what was added on the report's page; more-script.ts is its script
      problem-about.ts         # (rc77) the event, question or group a report is about, as its reporter may see it
      coming.ts                # (rc73) once a question is decided, whether you're coming, on a vote link or a shared link: three buttons, and who's coming
      after-answer.ts          # (rc73) what a guest is told after answering, and the step that asks a name for an answer already tapped
      whose-clock.ts           # (rc73) the one line saying whose time zone a page is in, and its script: the reader's own time beside each, worked out in the page
      ask-count.ts             # (rc73) the Ask button's script: counts the addresses typed and not added yet
      held-reload.ts           # (rc73) while a choice waits its minute: the question's page looks again, and shows itself anew once it has happened
      change-words.ts          # (rc73) pure: an event's changes in words ("moved it from Tue 29 Dec …"), never a field's own name
      settings-page.ts         # (rc73) the frame of a settings page: yours first, then everyone's, and why a form was refused
      people-picker.ts         # (rc48) the people picker: chips as plain form fields, read and drawn; one component for Ask, events and groups
      picture-shrink.ts        # (rc68) the account and group pages' script: the chosen photo's middle square drawn at 256 px and sent as JPEG; no state of its own
      fonts/                   # (rc64) Space Grotesk's Latin and Latin Extended woff2 files and their OFL.txt, pinned to an upstream release
      mark.ts                  # (rc84) the emoji in its calendar's ring, or the dot: one drawing for the month, the lists and the hours
      offline.ts               # (rc66) the service worker's source and its registration script: copies of pages that opt in, the answer queue
      icons/                   # (rc66) the app icon: its two SVGs and the PNGs drawn from them
      session.ts               # session middleware: cookie -> this browser's accounts, the active one on the request context; CSRF check (rc18)
      page-mark.ts             # the mark that a form signing someone in was sent from its own page (§13)
      routes/                  # OAuth, events UI (HTMX)
        oauth.ts               # POST connect + POST sign-in (GET never mutates); one GET callback for both: state, PKCE, purpose; (rc41) choosing whose busy times count, and Google's busy times for GET /busy
        oauth-deps.ts          # config + storage port -> route dependencies
        hooks.ts               # (rc53) POST /hooks/google: a push notification — check the channel and its secret, coalesce, start the read; no session, no CSRF
        auth.ts                # magic-link request + confirm (GET renders, POST acts — §13), sign-out
        groups.ts              # create group, invite, accept invite
        group-settings.ts      # (rc73) a group's settings: yours, then what its organizers set for everyone; the POSTs are in groups.ts and feeds.ts
        group-remove.ts        # (rc80) removing someone from a group: the page that says what happens, and the POST that does what was ticked
        home.ts                # (rc62) home: the one list and its filters; the old Plans and What's on pages redirect here
        events.ts              # create/view/edit; the people on an event; polls; history
        event-settings.ts      # (rc73) an event's settings: yours, then what its editors set for everyone; the POSTs are in events.ts
        respond.ts             # token-link responses: vote / attend / acknowledge with no account (MVP-2)
        plans.ts               # threads, plans, drafts and their editor forms (rc19)
        ask.ts                 # (rc46) the Ask when page: Days view, lettered options, the sheet, Undo
        share.ts               # the shared-link page: vote signed in, or claim a name; Open Graph tags (rc25)
        account.ts             # your handle, export, delete your account; the opt-out page for email recipients (rc21)
        sessions.ts            # (rc60) where you're signed in, and Sign out beside each
        app-connect.ts         # (rc74) GET/POST /app/connect, Connect this phone; the account page's connected phones, and Disconnect
        app-continue.ts        # (rc74) GET/POST /app/continue, Continue in the app; POST /app/session, its code for a session's cookie
        app-api.ts             # (rc74) /api/app/*: the code for a key, and the two calls a key can make; no cookie, no session
        following.ts           # (rc56) the calendars you and your groups follow: paste a link, rename, recolour, stop
        whats-on.ts            # (rc58) what's on when you're free, and a followed event's sheet: Invite people starts an Ask
        directory.ts           # (rc71) the directory page: suggest, add your own with a code; the curators' page and its log
        organize.ts            # (rc71) an organizer's page: a code for a calendar they run, those waiting, and the calendars they listed
        save.ts                # (rc61) GET /save renders what the bookmarklet read as a form; the POST saves it to What's on
        operator.ts            # the operator page (rc43): who has which capability; grant and revoke by address; (rc60) the database's operators
        setup.ts               # (rc60) the setup link's page: Make me the owner (GET renders, POST acts), and the address check
        feeds.ts               # GET /feed/<token>.ics (ETag, 304); POST make / replace a feed link (rc34); (rc36) GET /c/<token> and /c/<token>.ics, a group calendar link's page and feed; (rc41) GET /busy, the picker's busy times
        fonts.ts               # (rc64) GET /fonts/<name>-<hash>.woff2: the self-hosted font, immutable
        app-shell.ts           # (rc66) GET /app.webmanifest, /sw.js, the icons and the offline page
        problem.ts             # (rc77) Report a problem: the form, sending it, the report by its private link, as a page or as text; adding to it, taking out of it and deleting it
        picture.ts             # (rc68) GET /picture/<id>: a stored picture, immutable, never logged; the upload and remove POSTs live on the account and group pages
    changelog.ts               # append + diff
    held.ts                    # (rc46) a minute to take it back: hold an action, Undo it, the pass that runs what is due; (rc54) also the reconcile tick's emails, held due at once
    mail/
      port.ts                  # HTTPS mail port (invites, token links — MVP-1)
      console.ts               # development adapter: prints the message, never sends
      cloudflare.ts            # Cloudflare Email Service: Workers binding (hosted) + REST (Node self-host)
      capped.ts                # hard send cap: an atomic per-day/per-month slot reservation before every send, within its sender's share (rc37)
  deploy/
    cloudflare/
      wrangler.jsonc           # bindings: D1, DO, cron
      worker.ts                # entry: Hono fetch + scheduled handler
      connection-do.ts         # Durable Object per connection: serialization + retry alarms ONLY
      list-copies.ts           # (rc79) the copies of the deletion list, in a private R2 bucket when one is bound
      public-address.ts        # (rc57) a followed link's host is public: asked of DNS over HTTPS, as a Worker has no resolver
    node/
      server.ts                # @hono/node-server + in-process scheduler
      list-copies.ts           # (rc79) the copies of the deletion list, in the folder the operator names
      public-address.ts        # (rc57) a followed link's host is public: checked in the lookup the connection itself uses, so a second answer can't differ
      migrate.ts               # applies migrations/ as wrangler does, tracked in the same table
      cli.ts                   # (rc60) setup-link and sign-in-link: print a link to the terminal that ran them, never to the log
      key-file.ts              # (rc60) the encryption key, generated on first start into its own volume when unset
      Dockerfile
      docker-compose.yml       # app + sqlite volume (+ litestream backup); (rc60) runs the published image, the file self-hosters download
      compose.dev.yml          # (rc60) builds the image from source, for developing it
  tests/
    unit/
    property/                  # Hegel: invariants + simulation state machine (plain vitest)
    contract/                  # storage-port contract suite — MUST pass on BOTH drivers
    workers/                   # vitest-pool-workers: adapter tests in workerd
    browser/                   # Playwright: page scripts in Chromium, JS on/off, reference screenshots,
                               #   the picker state machine, script coverage (§9 rc16–rc17), and how long pages take (rc83)
    conftest.ts
  mobile/                      # (rc74) the phone app: Expo, with a package.json and lock file of its own; mobile/README.md says how it is built
    app.config.ts              # its name, id and links, for a release or a test build
    src/
      App.tsx                  # which screen shows, and what they share
      screens/                 # the app's own four: the address, the pages (the website), settings, signing in
      contract.ts              # a copy of src/app-api/contract.ts; a test holds the two to be the same
      address.ts, instance.ts  # which instance: what may be typed, and whether a WhenDoWe answers there
      connect.ts, sign-in.ts   # PKCE for the calendar's key, and for a session by way of the browser
      share.ts, share-waiting.ts  # what another app shared, and keeping it until somebody is signed in
      use-*.ts                 # connecting, sharing and signing in, as the screens use them
      keep.ts, kept.ts         # what is kept between runs, and where
      sync/                    # no Android here: what a sync writes (plan.ts, pure), its order (run.ts), the two calls (api.ts)
      calendar/                # the phone's calendar: the only code that touches it, and when a sync runs
    tests/
      unit/, property/         # property: the sync through any order of what may happen
      emulator/                # the app on an emulated phone, against a real instance
```

---

## 9. Static analysis & test harness — the verification gate

A single command must run the whole gate; CI and the agent both use it — `npm run check`:

```
biome check .
tsc --noEmit                       # strict; blocking
vitest run                         # unit + property (Hegel) + contract suite vs sqlite driver
vitest run --project workers       # adapter/contract tests in workerd vs D1/DO bindings
```

CI runs the storage-port **contract suite against both drivers** (sqlite locally, D1 via the workers pool) — this matrix is what stops the two deployment adapters drifting apart silently.

**Browser tier (rc16).** The route tests check the HTML the server returns; nothing in
`npm run check` runs a page's own script. Since rc15 the forms carry real client logic (the time
picker), so a second command covers it — `npm run test:browser`:

- **What runs:** Playwright, headless Chromium, at phone width (390 px) and desktop width. The
  pages come from the app itself through the same in-process harness the route tests use (signed-in
  person, in-memory storage), written out and opened as files: the real markup and the real script,
  with no server, network or database in the loop.
- **What it asserts:** that driving a page — tapping days, choosing lengths — leaves the **plain
  fields** holding what the server parses (the script's only output, rc15), and that the page
  raises no script error. Every form is also loaded **with JavaScript disabled** and must show its
  plain fields complete and submittable: rc15's "works without JavaScript" rule, enforced.
- **What it looks like — visual diffs.** Each page state the tier drives is also compared against
  a **committed reference screenshot** (`toHaveScreenshot`), in light and dark, at both widths. A
  render that changes without its reference changing fails the job, which uploads the expected,
  actual and diff images as a CI artifact. A change *meant* to alter the look updates the
  references in the same PR, so the PR's own file view shows the before and after side by side —
  the visual diff from the previous version is part of review, not a separate tool. References are
  only ever produced by the pinned image (`npm run test:browser:update` runs it), because fonts and
  anti-aliasing differ between machines; the clock is frozen and the data fixed, so "today" and
  the current month never move a pixel. They contain example data only — this repo is public.
- **Where it runs:** its own CI job in the official Playwright image, pinned by digest to the
  same version as the `@playwright/test` dev dependency. It is not inside `npm run check`, which
  must stay runnable wherever Node runs; the browsers are a separate runtime of several hundred MB.

**UI properties and script coverage (rc17).** The picker is the most complex code a person
touches directly, and example tests cover only the cases someone thought of. Its logic ships
as a script inside the page (rc15), so it gets the same property treatment as the core, in two
layers:

- **Its pure logic, under Hegel in `tests/property/`.** These run the script exactly as it
  ships, extracted from the rendered assets, and need no browser. Targets:
  - *Calendar shape:* for any month from 1900 to 2200, the grid is whole Monday-to-Sunday weeks,
    consecutive, holding exactly that month's days; week numbers equal an independent ISO-8601
    reference.
  - *Pick round-trip:* any pick → plain fields → the same pick. The end is always the start
    plus the length in wall-clock minutes, and the summary names an end day exactly when the
    end falls on a later date.
  - *Poll round-trip:* any set of options → numbered rows → the same options. Rows are sorted,
    distinct, and at most the server's limit.
  - *Client–server agreement:* whatever the picker writes, **the server's own form parser**
    accepts, and reads as the same event or the same candidates. This is the property that
    stops the two halves drifting apart. The script, being unconstrained, would otherwise be
    free to produce what the server refuses: an identical candidate twice, an end before its
    start, an eleventh option.
- **The real page, as a Hegel state machine in the browser tier.** This is the §9 draw-loop shape,
  in Chromium. One property draws a sequence of user actions and applies each to the page
  through Playwright *and* to a small model of what the form should hold. The actions are: tap a
  day, switch the poll kind, add a time to a day, remove a time through the chooser, "Same
  again, +1 week", change the start or the length, and move between months. After every step:
  - the plain fields equal the model's rows;
  - the rows are sorted, distinct and within the limit;
  - every ×N badge and option letter agrees with the model;
  - the page has raised no script error.

  Shrinking yields the shortest sequence of taps that fails, which is pinned as a plain
  Playwright test. The browser tier's runner is Node, so Hegel runs there as it does under
  vitest. If its native core cannot run in the pinned image, the state machine uses fast-check
  (the §6 fallback) and says so where it is defined. Gate and soak apply as they do above. The
  gate budget is small (tens of sequences of tens of steps), so the browser job stays in
  minutes. `npm run soak` gains a browser run with the same machine at a large budget.

**Coverage of the pages' scripts.** The core's coverage (vitest, v8, thresholds in its config)
cannot see the picker. Its script is a string, and vitest attributes coverage only to modules
it loads and transforms itself. A `vm` script named after `picker.ts`, as a path or a `file:`
URL, still shows nothing: this was verified before rc17. So the script's coverage is measured
where all of it runs, DOM code included: **in the browser tier.**

- Chromium's JavaScript coverage records which ranges of each page script ran, across every
  browser test: the scenarios, the no-JavaScript checks and the state machine.
- The script is a literal with no interpolation (rc15's no-backslash, no-backtick,
  no-dollar-brace rule, already tested), so its offsets map one-to-one onto `picker.ts` with a
  fixed offset. A small converter in `tests/browser/` turns the ranges into line and function
  counts, with no new dependency.
- The tier writes an lcov report and a text summary for that file, uploads the report as a CI
  artifact, and fails the `browser` job when coverage falls below its thresholds.
- **Ratchet-only, as everywhere:** each threshold starts at the first measured value, and is
  raised as tests land, never lowered.
- **The Ask page's drag (rc47)** is measured the same way: `src/web/ask-drag.ts` holds its
  script as a literal under the same rule, the converter maps it onto that file, and it has
  thresholds of its own beside the picker's, starting at its first measured value. Each script
  is reported and enforced separately, so a well-covered one can't hide a poorly covered one.

The pure-logic properties above still run under vitest; they just don't count toward this
number. Their coverage would need the script loaded as a real module, which is a build change
for another day.

**How long a page takes (rc83).** Owner decision, 2026-12-31: a baseline, so that nothing gets slow
enough to annoy without the gate saying so. It is a floor, not a goal to work towards.
- **Measured on a busy account** (`tests/browser/busy-account.ts`): 150 events, some of them weekly, 8
  open questions of 5 times each, 3 groups and a followed calendar with 400 events. Its main pages, and
  a guest's question, are opened in Chromium with its processor slowed four times and a slow phone's
  connection (150 ms, 1.6 Mbit/s). Each storage call waits 5 ms, as it does over a network. The figure
  is the middle one of several, since a single one says little on a shared machine.

| | At most | |
|---|---|---|
| The main content is there | 2.5 s | Largest Contentful Paint |
| The page answers a tap | 200 ms | from the tap to the next picture |
| The page stays where it is while it loads | 0.1 | Cumulative Layout Shift |
| Times a page waits for storage | each page its own number | calls that overlap count once |

- **The first three are the limits web browsers' makers call good.** They aren't raised to get green.
- **The last is the steady one:** it is the same on every machine, and says when a page starts to read
  one thing after another. Each page's number is what it takes now, and is only lowered. A page that
  has to read more says why in the PR that raises it.
- **No page is wider than the screen**, on a phone or a desktop. What is wider scrolls in its own box.

**What defines green is protected.** The browser tier's tests, reference screenshots and
configuration (`tests/browser/**`, where the picker's coverage thresholds and the limits on pages'
speed live) and the core's coverage thresholds (`vitest.config.ts`) join
CODEOWNERS. A weakened state machine, a silenced screenshot or a lowered threshold would turn
the gate green as surely as a loosened `tests/property/` test.

**Definition of Done for every change:** `npm run check` is green, and so is the browser tier
in CI. No merge with type errors, lint errors, or failing tests. No `any`, no `@ts-expect-error`/`as`-cast without an inline justification.

**Property-test targets (Hegel) — these are the heart of correctness:**
- *Idempotency:* reconciling an already-synced projection performs no write.
- *Convergence:* from any starting state, reconcile reaches desired state in finite steps.
- *Echo suppression:* a read-back of our own write (matching nonce/etag/hash) never mutates canonical.
- *Stale-echo suppression:* a read-back of an **older** write (nonce earlier in the ring, superseded by a newer push) is still suppressed — it must not be applied inbound, or canonical oscillates between old and new content.
- *No duplicate mirrors:* re-running reconcile after a simulated crash between the provider write and the bookkeeping update adopts the existing provider event (found via its `canonical_uid` metadata) instead of creating a second one. The fake provider should be able to inject this crash.
- *No cascade:* deleting one projection/mirror never deletes the canonical event or other projections.
- *Cancel/restore round-trip:* cancel then restore re-converges to mirrors present with identical content (new provider ids permitted); no change_log history is lost.
- *Visibility integrity:* a projection never contains a field its profile excludes (forward-looking; trivially true for `FULL`).
- *Wall-clock stability:* every expanded occurrence of a recurring event has the same local time-of-day in its TZID, across DST transitions (generate rrules straddling transitions).
- *Time-model round-trip:* canonical → provider/ICS representation → canonical is the identity on the supported RRULE subset.
- *Steady-state zero-write:* a reconcile tick over fully-synced projections issues no storage writes (no `updated_at` churn). Correctness twin of *Idempotency*; economically load-bearing on D1's free write budget (§6).
- *Accounts on a browser (rc18, §13):* a draw-loop over one browser's cookie and the session table — sign in as a drawn person, switch, sign out, sign out of all, a session revoked or expired elsewhere, a form submitted from a tab rendered before a switch. After every step: at most four accounts, at most one per person, the active one first; a revoked or expired session never comes back; a form verifies only for the account it was rendered for; switching and page views issue no storage writes.

**Fake provider:** `providers/fake.ts` implements the `CalendarProvider` port in memory. All reconcile/property tests run against it — fast, deterministic, and they never touch the real Google API. (This is a second payoff of the port abstraction.)

**Deterministic simulation harness — catching distributed-systems bugs in-process.** The failure modes that matter here (duplicate-create crash window, stale-echo oscillation — §11) live in *interleavings* of crashes, delayed notifications, and reordering. They are made testable by construction:

1. **Functional core, imperative shell.** Each reconcile step is a pure function `decide(projection, canonical, incoming) -> Action`, where `Action` is an exhaustive tagged union of frozen dataclasses (`CreateMirror | AdoptOrphan | Push | SuppressEcho | ApplyInbound | DeleteMirror | Noop`). a `switch` with a `never`-exhaustiveness check guarantees every case is handled; effects (provider calls, storage writes) live in a thin interpreter. Pure decisions are what Hegel exercises cheaply — and they run under plain vitest, which is required: Hegel's native core cannot run inside workerd.
2. **The fake provider is a fault-injecting simulator, not a stub.** Change notifications go into an explicit outbox that tests drain *on command* — later, reordered, or duplicated (this reproduces stale echoes). Every effect boundary has a crash hook: "raise after the provider state mutates but before returning the result" (this reproduces the duplicate-create window). The clock and nonce generator are injected. No threads, no sleeps: concurrency is modeled as interleaving choices made by the test.
3. **A Hegel draw-loop state machine** drives the simulator: one property draws a sequence of actions (`tc.draw` over an action generator, in a loop) and applies each to model + system. Actions: edit canonical; edit a mirror externally; run one reconcile tick; deliver one pending notification (the draw chooses which); crash mid-push then restart from persisted state. This hand-rolled shape is deliberate: Hypothesis-style **choice-sequence shrinking** shrinks correctly through arbitrary imperative loops (the reason for Hegel over fast-check), and it depends only on the stable `draw` primitive, insulating the suite from beta API churn. Invariants after every step, plus a **quiescence check** (run ticks to fixpoint, then assert):
   - ≤1 provider event per (connection, `canonical_uid`) — catches duplicate creates;
   - quiesced canonical equals the last genuine write, and `revision` growth is bounded by the count of genuine edits — catches echo oscillation (symptom: revision climbs without external edits);
   - the §9 property list above holds throughout.

When Hegel finds a failing interleaving it shrinks it to a minimal action sequence, replayable by seed — turning would-be production incidents into pinned regression tests. The simple per-method property tests above still run against the same fake with faults disabled.

**Gate vs soak.** The stateful suite lives in `tests/property/` and runs in `npm run check` with a modest budget (small step/example counts) so the gate stays fast on every change. A separate `npm run soak` target runs the *same* state machine with a large step count and high example count — nightly or pre-release. Bug-finding power scales with the number of interleavings explored; the gate must not pay that cost on every commit. Any failure found in soak gets its shrunken sequence pinned as an explicit regression test that then runs in the fast gate.

**Mutation testing** (StrykerJS) runs in the same nightly workflow, as a report and never a gate: it breaks the code on purpose and lists what no test noticed. It runs in three parts side by side, each with a third of `src/`'s files, and one summary covers them. Each part keeps its progress between nights (rc78) and tests only what changed since, so a run that is cut short is carried on by the next, and it says how far it got: a part of `src/` is never read as the whole.

---

## 10. Database schema (SQLite dialect — identical on D1 and plain SQLite)

One dialect, two homes (§6 intersection contract): the same plain-`.sql` migrations run on Cloudflare D1 and on a SQLite file. Conventions: `text` PKs holding UUIDv7 **generated in app code** (no DB-side generation); enums as `text` + CHECK. **Time columns are ISO-8601 `text`**: instants as UTC with `Z` suffix (`created_at`, `token_expiry`, `retry_at`, …); RFC 5545 wall-clock fields as zone-less local `YYYY-MM-DDTHH:MM:SS` (`start_local`, `end_local`, `recurrence_id`), where the instant is *derived* via `tzid` — see the time-model note below. (ISO-8601 sorts lexicographically, so index/range semantics survive.) JSON lives in `text` columns (SQLite's JSON functions apply); booleans are `integer` 0/1; `created_at`/`updated_at` are set by app code — no `now()` defaults. Atomicity is the statement-list `batch()`, never an interactive transaction. Token columns are encrypted at rest (§13).

```sql
CREATE TABLE calendar_connection (
    id                 text PRIMARY KEY,
    owner_id           text NOT NULL,                 -- account that owns the connection
    provider           text NOT NULL DEFAULT 'google',-- seam: provider port
    account_email      text NOT NULL,
    calendar_id        text NOT NULL,                 -- the external calendar this targets
    access_token_enc   text NOT NULL,
    refresh_token_enc  text NOT NULL,
    token_expiry       text,
    sync_token         text,                          -- incremental cursor (nullable -> full sync)
    watch_channel      text,                          -- nullable; for later webhook support
    status             text NOT NULL DEFAULT 'active',-- 'active' | 'auth_error' | 'disconnected'
                                                      -- auth_error: revoked/expired grant (§12);
                                                      -- (rc79) or nothing worked for three days:
                                                      -- then failing_since stays set;
                                                      -- worker skips its projections until reconnected
    failing_since      text,                          -- (rc79) since when nothing has worked, null while it
    failed_at          text,                          -- does; when that was last seen; and, without a key,
    retry_at           text,                          -- when to try next (§12)
    created_at         text NOT NULL,
    updated_at         text NOT NULL,
    UNIQUE (owner_id, provider, calendar_id)          -- one connection per target calendar;
                                                      -- a duplicate would double-mirror every event
);

CREATE TABLE canonical_event (
    id           text PRIMARY KEY,
    revision     integer NOT NULL DEFAULT 1,           -- monotonic; bumped on every accepted change
    origin       text NOT NULL,                        -- 'user_edit' | 'imported_from_calendar' (seam)
    owner_id     text NOT NULL,
    title        text NOT NULL,
    description  text,
    location     text,
    -- RFC 5545-native time model. Wall-clock + TZID is the AUTHORITATIVE representation;
    -- UTC instants are derived, never stored as truth.
    start_local  text NOT NULL,                   -- DTSTART: naive wall-clock
    end_local    text NOT NULL,                   -- DTEND: naive wall-clock, same tzid
    tzid         text,                                 -- IANA TZID; NULL only when all_day
    all_day      integer NOT NULL DEFAULT 0,       -- DATE-valued DTSTART/DTEND semantics
    rrule        text,                                 -- verbatim RFC 5545 RRULE (validated subset, see note)
    exdates      text NOT NULL DEFAULT '[]',          -- EXDATE: cancelled occurrences as local datetimes.
                                                       -- empty until a date is skipped (rc79 S1)
    status       text NOT NULL DEFAULT 'active',       -- 'active' | 'cancelled'
    created_at   text NOT NULL,
    updated_at   text NOT NULL
);

CREATE TABLE event_override (                          -- RFC 5545 override components (RECURRENCE-ID).
                                                       -- MVP: table EXISTS but stays EMPTY (seam, §5/§16) —
                                                       -- inbound instance edits are skipped in §11, and the
                                                       -- UI creates none. Phase 3 fills it; schema never moves.
    id                 text PRIMARY KEY,
    canonical_event_id text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    recurrence_id      text NOT NULL,             -- original occurrence DTSTART, wall-clock in parent tzid
    field_overrides    text NOT NULL,                 -- sparse {field: value}; unlisted fields inherit parent
    created_at         text NOT NULL,
    updated_at         text NOT NULL,
    UNIQUE (canonical_event_id, recurrence_id)
);

-- Why RFC 5545-native, from day one (consequences, not aspirations):
-- 1. DST correctness by construction. "Weekly 09:00" is stored as wall-clock + TZID, which is
--    what it means. Expansion iterates the rrule on naive local datetimes and localises each
--    occurrence (zoneinfo); there is no UTC-instant drift to guard against, because no UTC
--    instant is authoritative. Push to Google as dateTime + timeZone + RRULE — near-identity.
-- 2. The instance-override problem (§11) gets a real home: an inbound per-instance edit is a
--    legitimate write to event_override, not a misread series edit. MVP still skips them;
--    the upgrade is "start accepting rows", not a migration.
-- 3. ICS import/export (§15 post-M5) becomes serialization, not translation.
-- Semantics split, per the RFC: EXDATE = occurrence cancelled; event_override row = occurrence
-- modified. Cancellation of an overridden occurrence removes the row AND adds the EXDATE.
-- Validated RRULE subset at the zod boundary: FREQ in {DAILY,WEEKLY,MONTHLY,YEARLY},
-- INTERVAL, BYDAY, COUNT|UNTIL. Reject everything else loudly; widen deliberately, with tests.
-- Range queries ("events this week") expand in the app layer at MVP scale; if it ever matters,
-- add DERIVED instant columns (clearly non-authoritative) for indexing — never the reverse.

CREATE TABLE projection (
    id                     text PRIMARY KEY,
    canonical_event_id     text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    calendar_connection_id text NOT NULL REFERENCES calendar_connection(id) ON DELETE CASCADE,
    visibility_profile     text NOT NULL DEFAULT 'FULL',
    provider_event_id      text,                        -- null until first create
    provider_etag          text,
    last_pushed_hash       text,                        -- hash of the FILTERED fieldset we last pushed
    recent_write_nonces    text NOT NULL DEFAULT '[]', -- ring of last ~5 nonces; echo detection (§11)
    base_revision          integer,                     -- canonical revision last synced to this mirror
    state                  text NOT NULL DEFAULT 'pending_create',
                                                        -- pending_create|synced|pending_update|pending_delete|deleted|error
    last_error             text,
    retry_at               text,                 -- next retry for 'error' rows (capped backoff, §12)
    unsubscribed_at        text,                 -- (rc45) the copy was deleted in the provider: for this
                                                 -- person, never put back; null = we may (re)create it
    failing_since          text,                 -- (rc79) since when this copy has failed, null when it hasn't;
    failing_hash           text,                 -- what it should be then ('' = gone): a change starts it again
    created_at             text NOT NULL,
    updated_at             text NOT NULL,
    UNIQUE (canonical_event_id, calendar_connection_id)
);
CREATE INDEX projection_state_idx ON projection(state);     -- worker scans by state
CREATE INDEX projection_event_idx ON projection(canonical_event_id);

-- Deletion model — record intents, interpret later (UX intentionally deferred, §17):
-- 1. No user action ever hard-DELETEs a row. User acts are appended FACTS: 'cancel',
--    'remove_from_calendar(X)', 'restore', 'purge_request' — change_log rows (actor + diff)
--    plus status flips. History is never destroyed by the act it records.
-- 2. INTERPRETATION is a pure policy: desired(canonical, projection) -> Present(fields) | Absent.
--    Reconcile converges mirrors to it. Every candidate deletion UX is just a policy variant:
--    instant vanish (cancelled -> Absent), grace period (Present with "CANCELLED:" transform for
--    30 days, then Absent), trash-with-restore, per-calendar unsubscribe (Absent for one
--    projection). Swapping policies touches no schema and no sync machinery.
-- 3. HARD DELETE is a separate, explicit purge pipeline (the §13 data-deletion path), permitted
--    only when every projection is 'deleted' — otherwise provider-side events would be orphaned
--    as unmanaged copies (the disease this project cures). The ON DELETE CASCADE FKs are a
--    row-hygiene backstop *inside* purge, never a code path reachable from user action.
-- 4. Undo is free: 'restore' flips status back and reconcile recreates mirrors. New provider
--    event ids are fine — identity is the canonical UID (§3.4), not the provider id.
-- 5. (rc21) The purge pipeline now has callers: deleting an event, garbage collection of events
--    nobody can edit, retention, and account erasure (§10 *Privacy basics*). Each user act still
--    only records intent; src/privacy/purge.ts is the one place that issues DELETE.

CREATE TABLE change_log (                                -- append-only
    id                 integer PRIMARY KEY AUTOINCREMENT, -- (bigserial was a Postgres-ism;
                                                          --  this is the §6 SQLite dialect)
    canonical_event_id text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    revision           integer NOT NULL,
    actor              text NOT NULL,                    -- connection id / user id / 'system'
    source             text NOT NULL,                    -- 'ui' | 'inbound_sync'
    diff               text NOT NULL,                   -- {field: {before, after}}
    created_at         text NOT NULL,
    UNIQUE (canonical_event_id, revision)               -- one accepted change per revision; makes
                                                        -- the log a true serialization of history
);
CREATE INDEX change_log_event_idx ON change_log(canonical_event_id, revision);
```


### Event lifecycle (rc11)

`canonical_event.status` is the single lifecycle column, WORKFLOWS §5's state machine verbatim:
`draft | proposed | scheduled | declined | withdrawn | cancelled`. One column with one CHECK, so an
impossible pair (say, "cancelled" and "draft" at once) is unrepresentable rather than ruled out in
code. The original `active` value means `scheduled`. Migration 0005 replaces the M0 constraint by
rebuilding the table — see the one-time exception in §16.

### People, groups & participation (rc7 — folded from WORKFLOWS §9)

A sketch, not a migration: each table lands as a plain `.sql`, additive migration in the milestone that first needs it (§15), and is refined there. Recorded here so the shape is agreed before code.

```sql
CREATE TABLE person (                      -- MVP-1. A person exists with zero calendar connections.
    id          text PRIMARY KEY,
    email       text NOT NULL UNIQUE,      -- verified; the identity key across login methods
    display_name text,
    created_at  text NOT NULL
);
-- calendar_connection.owner_id → person.id (MVP-1; replaces the M1a placeholder owner 'self').

CREATE TABLE person_group (                -- MVP-1. A reusable set of people: a household, a D&D table.
    id text PRIMARY KEY, name text NOT NULL, created_by text NOT NULL REFERENCES person(id),
    created_at text NOT NULL
);
CREATE TABLE group_member (                -- MVP-1. Per-member DEFAULTS, copied onto new events
    group_id text NOT NULL REFERENCES person_group(id),   -- (WORKFLOWS §9 delta 6 "role templates").
    person_id text NOT NULL REFERENCES person(id),
    default_edit_tier text NOT NULL,       -- edit | propose | view
    default_visibility text NOT NULL,      -- FULL | DETAILS | BUSY | HIDDEN
    UNIQUE (group_id, person_id)
);
CREATE TABLE group_invite (               -- MVP-1 D2, as built (rc52 records it). Following it is a sign-in (§13)
    id          text PRIMARY KEY,
    group_id    text NOT NULL REFERENCES person_group(id) ON DELETE CASCADE,
    email       text NOT NULL,
    token_hash  text NOT NULL UNIQUE,      -- the emailed token's hash only
    invited_by  text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    edit_tier   text NOT NULL,             -- the defaults the member joins with, as on group_member
    visibility  text NOT NULL,
    expires_at  text NOT NULL,
    accepted_at text,
    created_at  text NOT NULL
);

CREATE TABLE event_participation (        -- MVP-2. The input desired() was always missing (§10 policy).
    canonical_event_id text NOT NULL REFERENCES canonical_event(id),
    person_id          text NOT NULL REFERENCES person(id),
    edit_tier          text NOT NULL,      -- edit | propose | view     (what they may CHANGE)
    visibility         text NOT NULL,      -- FULL | DETAILS | BUSY | HIDDEN (what they SEE)
    response_kind      text NOT NULL,      -- none | ack | accept | slot_vote
    response_state     text,               -- per kind; facts also appended to change_log
    attendance         text,               -- going | maybe | not_going | NULL — any tier
    UNIQUE (canonical_event_id, person_id)
);
-- Candidate slots + votes: WORKFLOWS §9 delta 3, unchanged (MVP-2).

-- rc12: responses are attributed rows of their own, NOT change_log rows (see below).
-- event_participation gains responded_at (when attendance was last stated).
-- …and response_state_at (when response_state last changed: "seen ✓ 14:02"; rc52 records it).
CREATE TABLE event_feedback (              -- MVP-2. Append-only notes: "might be late".
    id                 text PRIMARY KEY,   -- UUIDv7
    canonical_event_id text NOT NULL REFERENCES canonical_event(id),
    person_id          text NOT NULL REFERENCES person(id),
    body               text NOT NULL,      -- short; escaped on render like every event field
    created_at         text NOT NULL
);
CREATE TABLE response_token (              -- MVP-2. The account-less surface (§13 token links).
    token_hash         text PRIMARY KEY,   -- SHA-256 of the 256-bit token; the token is never stored
    canonical_event_id text NOT NULL REFERENCES canonical_event(id),
    person_id          text NOT NULL REFERENCES person(id),
    action             text NOT NULL,      -- vote | attend — one action × one event × one person
    expires_at         text NOT NULL,
    created_at         text NOT NULL,
    UNIQUE (canonical_event_id, person_id, action)   -- issuing again REPLACES: rotate on resend
);
```

**Responses are not change_log rows (rc12).** `change_log` is the revision history of an
event's *fields*, keyed `UNIQUE(canonical_event_id, revision)` — that key is what serialises
concurrent edits (§11). Writing a vote, an attendance change or a feedback note there would
bump the revision on every response, turning each one into an edit conflict for whoever is
editing the event at that moment. So responses live in their own attributed rows
(`slot_response`, `event_participation.attendance` + `responded_at`, `event_feedback`), each
carrying actor and time; lifecycle transitions that change the event — confirming a poll's
time, and in 2E accepting a proposal — remain change_log rows. The UI presents both as one
attributed trail (WORKFLOWS §3's "one UI list, one attribution trail" is kept at the view,
not the table).

### Events are center-stage; groups are an address book (rc15 — MVP-2 slice 2F)

Owner decision, 2026-10-24, after the first use of staging. Through rc14 an event was created
*inside* a group, its participants were the group's members at that moment, the event list lived
on the group page, and the only invite was into a group. Copying at creation was right —
participation is per event — but the hierarchy around it was not: a person added to a group
later saw none of its earlier events, and an event for "these three people" needed a group
first.

- **The event is the primary object.** Home for a signed-in person is **Your events**: every
  event they take part in except at `HIDDEN`, soonest first, each rendered at *their* visibility
  tier.
  - **One list of what is still being decided** (rc28, owner: "there should be a single
    list"). Above the events, "Finding a time" lists every open question the person is in:
    event-polls still voting (until P6d) and threads with a plan on the table, each with how
    many wait for their vote. Home has no separate list of threads. Threads with nothing on
    the table, and "Start planning", are on the plans page, linked from the list.
- **An event names its people directly.** Creating one takes email addresses, each with an edit
  tier and a visibility (default `view` + `FULL`) and the optional accept / acknowledge request
  (rc13). An address with no person yet gets one: a person exists with zero connections (§2). A
  group is optional — "add the people from ‹group›" fills the list with its members at their
  default tiers. That is a **copy**, as before, never a live link.
- **People are added to and removed from an existing event by its `edit` participants.**
  `propose` and `view` participants cannot: who an event is for is not a field proposal. The
  creator cannot be removed, and an event always keeps at least one `edit` participant. Adding
  mails the person a link to the event (the rc12 token link: respond with no account; signing in
  shows the rest). Removing deletes their participation and their response tokens. Adds are
  bounded per event per day, like group invites.
- **Membership changes are attributed, but are not revisions.** The rc12 reasoning applies: a
  `change_log` row bumps the revision, so adding someone would turn a concurrent field edit into a
  conflict. They are append-only rows of their own, shown in the event's one attributed trail:

```sql
CREATE TABLE event_participant_change (     -- MVP-2 slice 2F
    id                 text PRIMARY KEY,    -- UUIDv7
    canonical_event_id text NOT NULL REFERENCES canonical_event(id),
    person_id          text NOT NULL REFERENCES person(id),   -- who was added or removed
    action             text NOT NULL,       -- added | removed
    actor_id           text NOT NULL REFERENCES person(id),
    created_at         text NOT NULL
);
```

- **Joining a group never adds you to its earlier events**, by design: an event's people list is
  its truth, and a group is only a way to fill it. The group page lists the events its members
  share with you, not "the group's events". *(rc78: the next one first.)*
- `canonical_event.group_id` stays (no table rebuild, §16) as provenance — "created from this
  group" — and drives no access decision.
- **Picking a time (owner-reviewed mockup, 2026-10-24).** Both the event form and the poll form
  pick days on one Monday-first month calendar, always drawn in whole weeks (the neighbouring
  months' days at the edges, still pickable), then a start time and a length; an all-day stretch
  is a first and a last tap. A poll's options are all of one kind — times on days, or stretches of
  days — and may overlap. (rc46: kinds may now be mixed, and the picker becomes the Days and Hours
  views of §10 *Asking when*.) **Every form works without JavaScript:** the picker is drawn over the
  plain date fields and writes into them, so the server reads one shape either way.
- **Mail.** Each added person is one capped send (§13). The participation is written first and is
  the truth; if the send fails — a reached cap, or a pre-Paid instance's recipient allowlist — the
  person adding sees which addresses were not mailed, and can resend from the event page.

### Response requests, change proposals and series (rc13 — MVP-2 slice 2E)

**Response requests.** When creating an event the organizer may ask individual participants
to **agree** (`response_kind = 'accept'`) or to **acknowledge** (`'ack'`); everyone else is
`'none'` (or `'slot_vote'` on a poll). `response_state` holds the answer:

| kind | states |
|---|---|
| `accept` | `pending` → `accepted` \| `declined`; after a material change: `reack` |
| `ack` | `pending` → `acknowledged`; after a material change: `reack` |

`response_state` has no CHECK constraint (the column predates these values, and SQLite can't
add one without a rebuild — §16); the app validates it with zod at the boundary.

Lifecycle, WORKFLOWS §5 as built:
- An event with **any** `accept` participant is created `proposed`; it becomes `scheduled` when
  the last of them accepts, and `declined` the moment one declines. Its creator may **withdraw**
  it while it is `proposed`. With no `accept` participant it is `scheduled` at once (§5 "skip
  straight to scheduled").
- `ack` never gates: the event exists immediately; the request is a "needs your
  acknowledgment" flag, and the organizer sees "seen ✓" with its time (US-4).
- A **material change** to a `scheduled` event — time, date or location; *not* the title or the
  notes (WORKFLOWS §10, owner default) — applies immediately (last-write-wins, US-7 MVP) and
  sets every `accepted` / `acknowledged` participant back to `reack`.
- **Cancel / restore** (US-9): editors move `scheduled → cancelled` and back, attributed in
  change_log. `desired()` already makes `cancelled` Absent; rc40 keeps it so: a cancelled event
  leaves Google calendars, as it leaves feeds (§10 *Google Calendar, one way*).
- Every transition that changes the event (accept-to-schedule, decline, withdraw, cancel,
  restore, confirm) is a change_log row; the answers themselves are participation state
  (rc12).

**Link actions name the phase, not the widget.** `response_token.action` keeps its two values
(no table rebuild): `vote` answers a *proposed* event — slot votes on a poll, accept/decline on a
consent proposal — and `attend` answers a *scheduled* one — attendance and acknowledgment.

**Change proposals (the `propose` tier).** A `propose` participant's edit does not apply; it
becomes a pending proposal an `edit` participant accepts or rejects:

```sql
CREATE TABLE event_change_proposal (       -- MVP-2 slice 2E-2
    id                 text PRIMARY KEY,   -- UUIDv7
    canonical_event_id text NOT NULL REFERENCES canonical_event(id),
    proposed_by        text NOT NULL REFERENCES person(id),
    base_revision      integer NOT NULL,   -- the revision the proposer saw
    fields             text NOT NULL,      -- JSON: the full proposed field set
    status             text NOT NULL,      -- pending | accepted | rejected | withdrawn | superseded
    decided_by         text REFERENCES person(id),
    decided_at         text,
    created_at         text NOT NULL
);
```
Accepting applies the fields through the ordinary optimistic edit at `base_revision`; if the
event moved on since, the proposal is `superseded` and the proposer is told — never silently
merged. The inbound-sync path (§11) reuses this table in MVP-4.

**Series.** Events may carry an RRULE from the supported subset (`src/recurrence.ts`), created
and edited as a whole series; pages show the next occurrences. Editing a single occurrence stays
parked behind the `event_override` seam (WORKFLOWS US-8: swaps are ordinary events).

**History attribution (owner decision, 2026-10-17).** Each history entry names its author to
every tier that can see the event, including `DETAILS` and `BUSY`, which don't see the
participant list: attribution is the product. What an entry *changed* is still filtered per
tier (§9 visibility integrity).

The two tier columns are deliberately independent: a D&D player is `view` + `FULL` (sees everything, cannot reschedule); a grandparent is `view` + `BUSY`; a co-parent is `propose` or `edit` + `FULL`. Every tier, including `view`, can acknowledge, state attendance and leave feedback — "decided by the organizer" never means "participants have no voice".

### Plans (rc19 — before MVP-3)

Owner direction, 2026-10-24…30, worked out in a clickable prototype over twelve rounds of
use on a phone (WORKFLOWS §3 *Plan*, US-16–US-18). People rarely agree one event at a time:
co-parents agree the next two months of weeks, a game table agrees a rhythm until Christmas,
a family agrees how the holidays go. Today that happens in a messaging app by retyping dates.
A **plan** is several events proposed as one; people answer a plan with a plan of their own,
compare the two at a glance, vote, and accept one **as a whole**.

**Where plans live.** People plan *in* a **thread** with a name ("Kiddo's weeks"), its
members, and one time zone for every timed event in it. A thread is like an event in rc15: it
names its people directly (by email, or copied from a group's members), and joining a group
adds nobody to a thread. Every member sees every plan put on the table and the thread's
history; a **draft** is seen only by its author. The thread's creator is its **organizer**.

**A thread has no member limit** (rc38, owner decision 2026-11-07, whendowe#102). Until rc38
one held at most 20. The 20 guarded no mail: every limit that bounds mail is per form, per day
or per sender, and none of them depends on how many people a thread already has. What it did do
was stop a group of more than 19 from starting a plan at all, and turn away a shared link's 21st
person as "full". A thread is bounded the way an event is:
- **Addresses typed into one form:** at most 50, the bound on people named on a new event and on a day's adds to one (rc15). A group's members
  are copied, not typed, and are not counted against it.
- **Guests through a shared link:** 50 a question a day (rc25), as now.
- **Mail:** each vote link draws on its sender's share of the cap (§13 rc37). The share is
  built before the limit goes, so a thread started from a large group can't spend the
  instance's day. Where the share runs out partway, the rest get no mail and the page says
  so, as for a reached cap now; their links can still be copied (rc36).
- Pages list every member, and the tallies count them. That is linear and cheap at hundreds;
  an audience beyond that is Ring 1 (WORKFLOWS §1), with pages of its own.

**Plan states** (the words are the UI's, owner-approved 2026-10-30):

| status | meaning | UI |
|---|---|---|
| `draft` | being drawn; at most one per author per thread | "Your draft · not sent" |
| `on_table` | sent; members vote on it | "on the table" |
| `accepted` | settled as a whole; its events are scheduled | "accepted" |
| `replaced` | an alternative to it was accepted | "replaced" — "Replaced by “X”, which settled the same time." |
| `withdrawn` | its author took it back | "withdrawn" |

**Answering, and what a plan is compared with.** "Suggest changes…" (on your own plan:
"Change it…") copies a plan on the table into your draft; sending it puts a new plan on the
table that **answers** the first (`answers_id`; default name "Mara's changes to A"). A plan
is always compared with the plan it answers, and a draft with the plan it was copied from —
the flow picks the comparison, so nobody has to. "Plan the rest…" starts a draft from a
*replaced* plan with only the events that don't overlap what is now agreed ("the rest of A").
Nobody edits anyone else's plan, ever.

**Events keep their identity across copies.** Each plan event carries a `sid`: copied events
keep it, new ones get a fresh one. The diff between two plans matches events **by `sid`
only** — never by title or time (§3.4, applied to plans) — and sorts each into *same*,
*changed* (time, title and/or who: "moved Sat 26 → Sun 27", "renamed", "now for Mara (was
Adam)"), *only in the base* ("left out") or *only in this one* ("new"). Events identical to
agreed ones are left out of the base, so a plan the rest of whose time is settled shows only
what is still open. The diff is a pure function in `src/plans/diff.ts`, property-tested
(§9): it partitions both sides, a plan diffed with itself is all *same*, and swapping sides
swaps *only in the base* with *only in this one*.

**Who an event is for.** Each plan event has `who`: a set of the thread's members, empty for
everyone (choosing every member is stored as empty). It is part of the plan — copied,
diffed and accepted like time and title. Colour follows the person when an event is for
exactly one, and otherwise the title, the same colour in every plan of the thread.

**Deciding** (owner decision, 2026-10-25):
- **Two members: consensus.** A plan is accepted the moment both have said yes. Sending a
  plan records its author's yes. Not while the thread has a live shared link (rc29, *Shared
  links*): then the organizer decides, however few members it has.
- **More than two: the organizer decides, after voting.** Members vote yes / if need be /
  no on each plan on the table; the organizer sees the tally and accepts one, after a
  confirmation that names it. The organizer may accept before every vote is in; the
  confirmation says who hasn't voted.
- Voting is guarded by the status in the same statement, as for polls (§10 rc12): a vote
  racing an accept lands before it or not at all.

**Accepting replaces its alternatives.** The plans that are alternatives to the accepted one
— the other plans on the table **in the same question** (a question is the chain of plans
that answer each other: `question_id` is the root's id) **or whose time overlaps it** (first
start to last end) — become `replaced`, in the same batch. Plans for other weeks stay on the
table. The overlap half is the prototype's rule; the question half is what lets one-event
plans for different days be alternatives (polls, below).

**An accepted plan's events become ordinary events.** Accepting writes each plan event as a
`scheduled` canonical event (`origin = 'user_edit'`, the thread's organizer as owner, one
change_log row each), for every member at `FULL`: `edit` for whoever may decide (both in a
pair, the organizer in a group), `view` for everyone else. They are on everyone's Your
events at once, and in feeds and calendars when MVP-3/4 land: what is agreed is what is in
calendars, and **undecided time is shown as nothing** (owner decision) — plans on the table
never project anywhere. `plan_event.canonical_event_id` records the link; the thread draws
"what is agreed" from those canonical events, so a later edit or cancellation on the event
page is what the thread shows. Agreed time is settled: no plan can change it ("Suggest
changes…" exists only on plans on the table); changing an agreed event is an ordinary event
edit. One batch, guarded by a per-accept `decision_id`: the plan's status flip, its
alternatives' replacement, the events, their participation and their history land together
or not at all, and a second accept racing the first writes nothing.

**Drafts are scratch.** A draft's rows are written as the author draws (no JavaScript
needed: each change is a POST), and "Discard" deletes them. That hard delete is allowed
because a draft was never shown to anyone and nothing refers to it; a sent plan is never
deleted. "Keep only these days" / "Drop these days" clip whole-day stretches to a range of
days and keep or drop timed events by their day.

```sql
CREATE TABLE plan_thread (                 -- Plans P1. What people are planning: "Kiddo's weeks"
    id           text PRIMARY KEY,         -- UUIDv7
    name         text NOT NULL,
    organizer_id text NOT NULL REFERENCES person(id),
    tzid         text NOT NULL,            -- the zone of every timed event in the thread
    created_at   text NOT NULL
);
CREATE TABLE plan_thread_member (
    thread_id  text NOT NULL REFERENCES plan_thread(id),
    person_id  text NOT NULL REFERENCES person(id),
    created_at text NOT NULL,
    PRIMARY KEY (thread_id, person_id)
);
CREATE TABLE plan (
    id          text PRIMARY KEY,          -- UUIDv7
    thread_id   text NOT NULL REFERENCES plan_thread(id),
    author_id   text NOT NULL REFERENCES person(id),
    name        text NOT NULL,             -- blank at send = "Mara's changes to A" / "Plan B"
    message     text,
    answers_id  text REFERENCES plan(id),  -- the plan it answers: what it is compared with (rc49: or the option it was made like)
    rest_of     integer NOT NULL DEFAULT 0,-- 1 = "the rest of" a replaced plan (Plan the rest…)
    question_id text NOT NULL,             -- root of the answers chain; its own id if it answers none
    status      text NOT NULL,             -- draft | on_table | accepted | replaced | withdrawn (CHECK)
    replaced_by text REFERENCES plan(id),
    decided_by  text REFERENCES person(id),-- the organizer who accepted it; NULL for consensus
    decision_id text,                      -- per-accept nonce guarding the accept batch
    sent_at     text,
    decided_at  text,                      -- accepted, replaced or withdrawn at
    created_at  text NOT NULL,
    updated_at  text NOT NULL
);
CREATE UNIQUE INDEX plan_one_draft ON plan (thread_id, author_id) WHERE status = 'draft';
CREATE TABLE plan_event (
    plan_id            text NOT NULL REFERENCES plan(id) ON DELETE CASCADE,  -- cascade: drafts only
    sid                text NOT NULL,      -- identity across copies (UUIDv7 when first drawn)
    title              text NOT NULL,
    all_day            integer NOT NULL,   -- §10 wall clock; end EXCLUSIVE when all day
    start_local        text NOT NULL,
    end_local          text NOT NULL,      -- timed events use the thread's tzid
    who                text NOT NULL DEFAULT '[]',  -- JSON member ids, sorted; [] = everyone
    canonical_event_id text REFERENCES canonical_event(id),  -- set when the plan is accepted
    PRIMARY KEY (plan_id, sid)
);
CREATE TABLE plan_vote (                   -- attributed rows, as slot_response (rc12)
    plan_id      text NOT NULL REFERENCES plan(id),
    person_id    text NOT NULL REFERENCES person(id),
    answer       text NOT NULL,            -- yes | ifneedbe | no (CHECK)
    responded_at text NOT NULL,
    PRIMARY KEY (plan_id, person_id)
);
CREATE TABLE plan_note (                   -- Plans P5. Notes need no agreement, only attribution
    id         text PRIMARY KEY,           -- UUIDv7
    thread_id  text NOT NULL REFERENCES plan_thread(id),
    author_id  text NOT NULL REFERENCES person(id),
    first_day  text NOT NULL,              -- inclusive dates: a note is "on" days, not at times
    last_day   text NOT NULL,
    body       text NOT NULL,              -- escaped on render like every event field
    private    integer NOT NULL DEFAULT 0, -- 1 = only its author sees it
    created_at text NOT NULL
);
```
The thread's history ("Adam put “Rest of November” on the table", "Both said yes to …",
"… was replaced") is derived from these rows' `sent_at` / `decided_at` / `replaced_by`
columns; it needs no log table of its own.

**The view: weeks, not months** (owner: "weeks matter, months don't"). A plan is drawn as a
vertical list of **week rows**, Monday first, each event a labelled ribbon in its colour; the
agreed weeks are muted and folded; each week says what changed in it ("N changes ▾") and the
plan's header counts them all. Only one plan is drawn at a time — comparison is the written
list of changes plus "See A" to show the answered plan in place, never two layers blended
(Gleicher 2011; L'Yi, Jo & Seo 2020). The view-model draws **an event as one span cut into
per-week pieces** (first/last flags per piece): nothing about an event stops at a week
boundary, and while one is being edited, its weeks and the week either side never fold.
- **Editing a stretch** works three ways, all writing the same plain form fields (rc15
  rule: every form works without JavaScript): the event's own form (dates, times, who);
  with the script, **tap an end to pick it up, tap it again to put it back, tap any day in
  any week to put it down there** (ends that cross swap), which works wherever dragging
  doesn't; and **dragging** an end's grip or the whole ribbon, by the finger's movement.
  Anything hit-tested is positioned from the model's days, never from a ribbon's box.
- **A plan with one event** is drawn as a card with its time and "Suggest another time",
  not as week rows — the light case of the same model.
- No plan view ever draws undecided time into the agreed calendar.

**Polls are one-event plans** (rc26, before P6; the direction since rc19). A poll's candidates
are one-event plans on the table together in one question, under the same votes and the same
deciding rule. Confirming a candidate is accepting its plan, which replaces the rest.

- **A new poll is a thread.** "Find a time" makes a thread named after the poll, with the
  poll's people as its members and one plan per offered time. All the plans are on the table
  in one question (`question_id` = the first one's id), sent by the poll's creator. There is
  no draft step: the poll form is the draft. The form and its picker stay as built (§9
  rc17), and a poll offers 1–10 times (2–10 before rc33).
- **One time is a question too (rc33, owner 2026-11-04).** "Pizza Thursday at 7, who's in?"
  is a poll of one time. Getting an answer to one question is worth having on its own, and
  anyone it doesn't suit already has the way out: suggesting another time. Wherever one time
  (one plan of one event) is on the table, each answer is its own button, so answering is
  one tap (§10 *Shared links*, rc31: easy decisions are simple); the note, if any, goes with
  it. Two or more times keep a mark each and a send (rc46: no longer — each tap is saved, §10
  *Asking when*). Enter in a field never picks an
  answer.
- **What the poll says about itself goes with each time.** A poll has a place and notes as
  well as a title, so `plan_event` gains `location` and `description`. They are copied to
  every candidate, and onto the event when one is accepted. Plans drawn on the week rows
  leave them empty, as now.
- **Deciding follows the plans rule.**
  - Two people: a time is agreed the moment both say yes to it. Sending records the
    creator's yes to every time offered, so the other person's first yes decides it. "If need
    be" never decides.
  - More than two: everyone votes, and the organizer accepts one time, the way polls are
    confirmed today.
  - Accepting a time replaces the other times in the same question.
- **Anyone in the thread may suggest another time.** It becomes a new one-event plan in the
  same question, drawn as a card with its time ("Suggest another time", §10 *Plans* above),
  with no week rows.
- **Voting without an account comes back** (WORKFLOWS §2). Each person gets one link per
  thread, emailed by the organizer ("Email vote links", as for polls).
  - The link can be used again to change the answer. It lasts 14 days or until the question
    closes, and re-issuing it replaces the old one (§13 token links).
  - It shows the plans on the table in that thread and records `plan_vote` rows. It never
    signs anyone in.
  - The email counts as `from` the organizer, through the thread's group if there is one
    (§10 rc24).
- **Who votes, and who gets the result.**
  - A thread's members see every plan in it, so they see the title, time and place: at
    least `DETAILS`.
  - A poll made from a group takes as members those whose usual terms in the group show
    `DETAILS` or more. Members who see only busy time (`BUSY`) aren't asked; they get the
    accepted event at their usual terms.
  - People named by address on the poll are members.
  - As for plans, accepted events go out at `FULL`, with `edit` for whoever may decide and
    `view` for the rest.
  - **A thread remembers the group it was started from** (rc27): `plan_thread.group_id`.
    It is how accepting finds the `BUSY` members, and how a vote link's email names the group
    (§10 rc24). Those members are the group's members who had joined by the time the thread
    was started: joining later adds nobody to it (rc15). Accepted events take the group as
    their provenance (`group_id`, so they're on the group page) and its retention period. A
    thread started without a group has none, as now.
- **A vote can carry a note** (rc28, owner: "there should be ability to add note"). Event-polls
  let a voter add one ("Thursday's bad next week, actually"), and so do plans.
  - It is a `plan_note` (P5): public, attributed to its author, on the days from the first to
    the last time on the table in the thread when it was written. Notes need no agreement, so
    a note never changes a vote or a plan.
  - It is written from the vote link and from the thread's vote form, with the votes or alone.
    At most 500 characters, as event feedback; it is escaped on render.
  - It is shown, attributed by the author's name in the thread, on the thread page, on every
    plan whose days it touches, and on the vote link's page.
  - Removed with everything else of its author when they leave or are erased (rc21), and
    12 months after its last day (rc23), as every plan note. Private notes and notes drawn on
    the week rows are the rest of P5.
- **Polls made before rc26 are closed by P6d (rc35).** rc26 let an open event-poll run on
  until it was confirmed or cancelled, and removed the event-poll code once none was open. On
  the one instance there is, staging, only test users made them, and nobody can reliably check
  that none is open. So P6d closes them itself (owner, 2026-11-06):
  - **A migration withdraws every open event-poll.** It touches events that are `proposed` and
    have candidate times. Events that are `proposed` because they wait for agreement (rc13) have
    none and are left alone.
  - It is the same change as the creator withdrawing it (`withdrawProposal`): status
    `withdrawn`, the revision bumped, and a `change_log` row attributed to the creator. So the
    event's history says what happened and who it belonged to.
  - A withdrawn poll is closed everywhere. Its vote links answer as closed (rc12), and it drops
    out of home and out of everyone's events.
  - The event-poll code and `slot_response` writes go in the same PR (§16 expand/contract). The
    candidate and vote rows stay until the event is purged, and go with it. Dropping their
    tables is a later contract migration, once no running version reads them.
  - Confirmed event-polls stay what they always were: ordinary events with a history.
  - An instance made after this has no event-polls, so the migration finds nothing there.
- **Not here:**
  - Holding the open times as tentative events in calendars, which US-13 used to promise.
    Undecided time stays out of calendars (§10 *Plans*, owner decision).
  - Pages for an audience in the thousands. A thread has no member limit (rc38), but an
    audience that size is Ring 1 (WORKFLOWS §1).

```sql
-- rc26, additive (§16)
ALTER TABLE plan_thread ADD COLUMN group_id text REFERENCES person_group(id) ON DELETE SET NULL; -- rc27
ALTER TABLE plan_event ADD COLUMN location    text;  -- a poll's place, copied to each time
ALTER TABLE plan_event ADD COLUMN description text;  -- and its notes; escaped on render
CREATE TABLE plan_vote_token (             -- the account-less vote link: one person × one thread
    token_hash text PRIMARY KEY,           -- SHA-256; never the token
    thread_id  text NOT NULL REFERENCES plan_thread(id) ON DELETE CASCADE,
    person_id  text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    expires_at text NOT NULL,              -- 14 days
    created_at text NOT NULL,
    UNIQUE (thread_id, person_id)          -- re-issuing REPLACES: rotate on resend
);
```

### Shared links (rc25 — after R5, before MVP-3)

Owner decisions, 2026-11-01. **The core is agreeing on a date** — it is in the name. Calendars
are where agreed events end up, which is necessary but not the product. Many groups agree in a
messaging app (WhatsApp, Discord, Messenger), not over email, so the agreeing has to work from
a link pasted there.

- **One link for a question.** A poll's or a plan's page offers *Share*: one link for the whole
  question, pasted into the group's own chat (the phone's share sheet where there is one, copy
  otherwise, and the short message plans already offer). It is separate from the per-person
  links (§13 token links), which stay.
- **Signed in, it's one tap.** Accounts are the primary flow: whoever opens the link signed in
  votes at once and joins the question at the link's tier (`view` + `DETAILS`; the organizer
  can lower it, never raise it).
- **Not signed in: claim a name, then vote.** The person picks a name. A name already claimed in
  this question can't be claimed again, so nobody overwrites someone else's answer. That makes a
  guest: a person whose address is `<id>@guest.invalid` (RFC 6761, like tombstones), who is
  never mailed and can't sign in. After voting, the page offers two ways to keep the answer:
  - **Confirm with email.** A magic link; on confirming, the guest's rows move to the person
    for that address, an existing account included.
  - **Keep this link.** A claim link, shown once to copy, that changes this name's answers in
    this question. It's for staying pseudonymous. A passkey can stand in for both later (it
    comes with sealed groups' keyring).
  Guests are marked as such to the organizer ("Mara · not confirmed"). The organizer can remove
  a guest; the name is then free again.
- **Limits.** A shared link works until its question closes or for 30 days, whichever is
  first, and the organizer can turn it off (re-issuing it kills the old one). At most 50 guests
  a day per question. It never shows anyone's address or anything above `DETAILS`.
- **Previews.** A chat app fetches a pasted link to draw a card. Every link page (shared or per
  person) carries Open Graph tags: for a normal event, its **title and time**, never the place,
  notes or people; for a sealed one only *"You're invited to vote"*. The fetch is a GET, so it
  can't vote or claim a name (§13: GET never mutates).
- **No messaging-app bots.** WhatsApp has no API for ordinary groups. Discord and Telegram do,
  but each is an adapter to maintain. The investment goes into the page the link opens: fast,
  usable at phone width without JavaScript, and nothing to install.
- **What stays the same.** A guest is a person, so retention, leaving and garbage collection
  apply unchanged. A guest with no answers left is collected. A guest has no address, so R5's
  opt-out has nothing to do for them.

**Who the link is for (rc29, owner 2026-11-02).** Most people who plan will have accounts
and use the handles they keep for each group. A shared link is for their audience: the people
in the chat who only need to say "yes, I'm going" in two taps, without an account. None of the
rules below gives the guest path anything an account lacks.

**Simple, not simpler (rc31, owner 2026-11-03).** Two taps is a proxy that holds for easy
decisions, not the rule itself. Counting taps everywhere invites shortcuts that guess for people.
The rule is five principles, applied to every page an answerer sees:
- **Don't ask for what you have.** A claim, a cookie or an account that already says who
  someone is means the name isn't asked again.
- **Don't assume what is uncertain.** No tap is saved by guessing: an unmarked time is
  unanswered, never a "no"; a name is never guessed or suggested; nothing merges or moves without a
  tap that asked for it.
- **Easy decisions are simple.** One time on the table, yes or no: that is where taps are
  counted, and where the fewest win.
- **Hard decisions have more levers.** Several times, several events, a counter-proposal: the
  page offers the marks, notes and *Suggest changes…* the choice needs, rather than
  flattening it into one button.
- **Least surprise (rc32).** We can't always know what someone knows (they move between
  logins, links and devices), but what happens should mostly be what they'd expect, without a
  hint explaining why we couldn't have known for technical reasons. Where the honest rule needs
  that hint, the rule is wrong.

- **A live shared link means the organizer decides.** Consensus is for two people who both
  know they are the whole question. A thread whose link is still live has members nobody has
  met yet, so the first guest's yes would settle it before the rest of the chat has looked.
  While the link is live, the thread decides as threads of more than two do: everyone votes and
  the organizer accepts one (*Plans*, Deciding), whatever the member count. Turning the link
  off, or its expiry, doesn't hand the decision back: who decides is fixed from the moment a
  link was made, so it can't change between two votes. The thread's page says who decides.
- **A poll can start with nobody else in it.** "Find a time" no longer needs anyone to ask: a
  poll of the creator alone is made to be shared, and its page opens on the Share step. It is
  an ordinary thread of one member until someone joins. Without a shared link it decides as
  before.
- **A claimed name is the guest's handle in this thread** (§10 *Privacy basics*:
  `plan_thread_member.handle`). It is unique among the thread's handles, guests and accounts
  alike, compared ignoring case and surrounding spaces. Anyone in the thread sees the name;
  nobody sees an address, because a guest has none.
- **This browser remembers its claims, one question each.** Without it a guest who opens the
  chat link again finds their own name taken. A claim's token — the same one *Keep this link*
  shows — is kept in a cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, sent only to the shared-link
  pages, living as long as the link (at most 30 days), at most 8 claims with the oldest dropped.
  It can do nothing the claim link can't.
  - The server reads only the claim for the question being opened and never records which
    claims share a browser — no row, no log line — as for accounts on a browser (§13 rc18).
  - Opening the link again shows *"You're Mara · Not you?"*. *Not you?* forgets the claim on
    this device (a POST). A claim whose question closed or whose guest was removed is dropped.
  - **A name from one question is never offered in another.** Suggesting earlier names would
    show the next person on a shared phone the names used in other chats, and join a person's
    pseudonyms across groups that may not know each other — the separation the claim link
    exists for. Someone who wants one name everywhere has an account and its handle.
  - It is set only when someone claims a name, to give them what they asked for, so it needs
    no consent banner (ePrivacy Art. 5(3)).
- **Signed in over a claim.** Someone who claimed "Mara" and later opens the link signed in votes
  as their account; the page offers to move Mara's answers to it (L2's confirm, without the
  email, since the account already proves an address). Nothing merges silently.

**Moving a guest's answers (rc30, owner 2026-11-03).** Confirming by email and signing in over
a claim both end in one move, with the same rules.
- **The email link moves them itself.** *Confirm with email* sends the ordinary sign-in link
  (15 minutes, single use, the sign-in mail limits), which carries the guest: the login token
  names the guest (`login_token.guest_id`). Using it (the link's page has a button: a POST, §13)
  signs in as that address, making the person if there is none, and moves the guest's answers
  in the same step, on whatever device opens the mail. Asking for the link was the guest's say,
  so there's no second tap. *Signed in over a claim*, the move is one POST on the shared page.
  *(Amended, as built: the link's page names the guest and the question, and has a button to make
  the answers yours and another that only signs in. A guest's votes don't move to someone who takes
  answers only from their own email (rc42); what the guest wrote does. In a verified question the
  account's own answer stands.)*
- **The later answer wins (rc32; rc30 had the guest's always win).** Where the guest and the
  account both answered a time, whichever answered it last is kept (`plan_vote.responded_at`;
  a tie goes to the guest, since moving is choosing), and every other answer of both is kept.
  Someone who answered on a phone as a guest, then on a laptop as their account, then clicked
  the mail, keeps what they said last. The guest's notes become the account's.
- **The account takes the guest's place.** Not yet in the thread, the account joins it under
  the guest's name, the name the chat knows; already in it, it keeps its own handle and the
  guest's name is freed. Anything else the guest had become — the organizer after a hand-over,
  a participant of an event the thread accepted — passes to the account the same way, the
  account's own row kept where both have one. Then the guest is deleted, with its claim.
- **Nothing to move, nothing moved.** A guest the organizer removed or the collector took is
  gone; the email link then only signs in. A guest is moved to an account at most once.
- **Keep this link** is shown once, right after a name is claimed: the claim's token in a link
  to the shared-link pages, opening this question as that name on any device. It's the same
  token the cookie holds.
- **The organizer sees who's a guest**, "Mara · not confirmed", and can remove one (a POST); the
  name is then free and the guest's answers go with them.

```sql
-- rc25, additive (§16)
CREATE TABLE share_link (                  -- one per question; re-issuing replaces it
    token_hash  text PRIMARY KEY,          -- SHA-256; never the token
    thread_id   text NOT NULL UNIQUE REFERENCES plan_thread(id) ON DELETE CASCADE,
    created_by  text NOT NULL REFERENCES person(id),
    expires_at  text NOT NULL,
    created_at  text NOT NULL
);
CREATE TABLE guest_claim (                 -- "keep this link": changes one guest's answers in one question
    token_hash  text PRIMARY KEY,
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    thread_id   text NOT NULL REFERENCES plan_thread(id) ON DELETE CASCADE,
    created_at  text NOT NULL
);
ALTER TABLE person ADD COLUMN guest_at text;   -- set on a guest; null for everyone else
ALTER TABLE plan_thread ADD COLUMN shared_at text; -- rc29: when a link was first made; set, the organizer decides
ALTER TABLE login_token ADD COLUMN guest_id text REFERENCES person(id) ON DELETE SET NULL; -- rc30: the guest this link moves
```
Shared links hang off a plan thread because polls become one-event plans first (P6). A shared
link for a poll as built today is not offered.

**Not in this first cut, deliberately:** voting on a plan without an account (members sign in
by magic link; the token-link rule returns with polls-as-plans, rc26 above); mail when a
plan is put on the table (the page offers a short message to paste instead); adding or
removing members after a thread starts; repeat patterns as a way to draw a plan.

### Privacy basics (rc21 — before MVP-3)

Owner decisions, 2026-10-31, after a threat review of the design and a reading of the GDPR. The
reference point is a community whose members range from out to very private: everything here is
also simply right for families and friends. Encryption of what is stored ("sealed" groups and
events) is designed separately (§15 *Sealed groups and events*).

**Other people see a handle, not an address.** GDPR Art. 25(2): by default, personal data is not
made available to others without the person acting.
- Every account has a **handle** (`person.display_name`), asked for at first sign-in and changeable
  any time. A person may use a **different handle in each group, event and thread**; the most
  specific one wins: the container's own, else the account's.
- **A question started from a group names its people as the group does**, and so does the event it
  becomes: the handle each uses in the group is copied in, as it is for the group's events.
- **An email address is shown only to its owner**, unless they turn on *show my email to these
  people* for one group, event or thread. Off by default, including for every existing member when
  this ships. Organizers and editors get no exception: they typed an address to invite someone, and
  from then on see the handle. *(Amended by rc62: the one person who added an address sees it, for
  that person, until that person sets a handle of their own — §10 One list, and fewer steps.)*
- Someone added by email who has never signed in has no handle yet. The person who added them may
  give one ("Mara"); it is stored as that container's handle until they set their own. Without
  one, others see "Guest" plus a number, never any part of the address.
- Events created from a group **copy** the member's handle and setting, as tiers are copied (rc15).
- Mail names the sender by handle, never by address.
- This touches every list of people: group and thread members, an event's "Taking part", poll
  voters, history entries, and the header's "This is visible to …" (which names *your own*
  accounts, so it keeps addresses).

**Leaving and deleting.** All of these are POSTs with the active account's CSRF token, confirmed on
a page that says what will happen, and each records intent; the purge pipeline deletes (point 5
of the deletion model above).
- **Leave** an event, a group or a thread: your participation, responses, votes, feedback, notes
  and tokens in it go, as removal by an editor does today (rc15). Your past changes in its
  history stay attributed to you (WORKFLOWS US-12: they happened).
- **Delete an event**: any `edit` participant. A past event is deleted at once. An upcoming
  scheduled one must be **cancelled first**, so its people are told through the ordinary cancel
  (rc13); then it can be deleted.
- **Nobody left to edit it.** Events and editors are many-to-many. An event with no `edit`
  participant left is garbage-collected, and so is a thread with no members and a group with no
  members. A person whose leaving would do that is warned first ("3 events will be deleted for
  7 people; make someone else an editor?"). A thread's organizer role, and a group's, passes to
  the longest-standing member when the organizer leaves.
- **Delete your account.** Everything above for every container you are in, then: sessions
  revoked, calendar connections revoked at Google and their tokens deleted (MVP-4: its mirrors in
  your own calendar are removed first, unless you choose to keep them, rc40), suppression of your address *not* added unless you ask.
  **Attribution in other people's history becomes "a former member"**: each container where you
  appear gets its own tombstone person, so an erased person can't be followed from one event to
  another.
- **Deleting an account waits 7 days** (rc22). The confirmation page asks for the address, as
  now, and offers the export first. Confirming then:
  - **signs the account out everywhere**, the session that asked included. A stolen session can
    ask for deletion but can't stay to see it through, or cancel it;
  - **emails the address**: when the account will be deleted, with one link whose page (GET
    renders, POST acts) offers *keep my account* and *delete it now*. The link proves the inbox,
    as a sign-in link does, so it has no more power than signing in. It is single-use and lasts
    until the deletion;
  - changes nothing anyone else sees. Groups, events and history stay as they were until the day.
  Signing in during the 7 days works, so the export stays reachable; every page then says when
  the account will be deleted, with *keep my account* beside it. Signing in alone doesn't cancel.
  On the day, the cron's purge pass deletes it exactly as above. If the email can't be sent (the
  daily cap), the request still stands and the page says so.
  - *Why a wait:* a mistaken deletion, or one made from someone else's session, can be undone
    completely while nothing has happened yet. *Why not longer:* GDPR Art. 12(3) gives a month to
    act on an erasure request, and the backup tail comes after it. Someone who needs it gone now
    uses *delete it now*.
  - *Nothing is kept to restore an account afterwards.* A restorable copy would have to hold the
    link from each "a former member" back to the person — the very link deletion cuts — and
    whoever reads their mailbox could bring it back. The export, offered before confirming, is
    the person's own copy.
- **Export your data** (Art. 15/20): one JSON document of your account, your memberships, the
  events and plans you take part in at your own tier, your responses and what you wrote. ICS is
  added when MVP-3's serializer exists. A GET: it reads.

**Retention.** Storage limitation (Art. 5(1)(e)).
- **Past events are purged 12 months after they end** by default. A group sets its own period, and
  events created from it copy it; an event's editors may change it. A series counts as past when
  its last occurrence is; an endless series is never past until it is cancelled or given an end.
- **Choosing a period** (rc23). The choices are **1, 3 or 6 months, 1 year (the default) or
  2 years** (30, 90, 180, 365, 730 days): a short list says what the group means better than a
  number field, and nothing is kept for ever *(rc79: but an event only you are on)*. A group's organizers set it on the group page; an
  event's editors set it on the event page, with a separate POST — it isn't a change to the
  event, so it makes no revision, no history line and no sync. A group's change applies to the
  events made from it **afterwards**: its organizers may not edit the earlier ones, and the page
  says so ("events already made keep theirs"). Shortening a period can make an event due at the
  next pass; that is deleting it, which its editors can already do.
- Plans that were never accepted are purged 12 months after their last day. Accepted plans
  became ordinary events (rc19) and follow them. **Notes on a plan** (P5) go 12 months after
  their own last day, whatever becomes of the plan (rc23).
- **A question goes as a whole** (owner, 2027-01-02): its name, its people, its notes and its links,
  12 months after the last day any of its options had, or after the last thing that happened in it
  when that is later or it has no days. The events it became are ordinary events and keep their own
  period. An answer, a note or a new option counts as something happening; looking doesn't. An
  option answered or changed after its own day goes 12 months after that instead, so that it can still
  say its question was in use. A guest who took back their answer stays while the question can be
  answered, and in a verified one until it goes (rc42).
- **Expired rows go a day after they expire:** sign-in links (they hold every address ever
  typed into the form, including ones typed by someone else), sessions, answer links, invites,
  and `mail_send` rows older than the month the cap needs. The day is kept on purpose: the
  hourly sign-in cap counts recent links, expired or not. Past that cap, one more link goes out
  whenever no emailed one still works, so nobody waits longer than a link lasts.
- **A copy in Google Calendar stays there** (owner, 2026-12-30). An event whose period is over, or that
  nobody can edit any more, is deleted here whatever calendars hold a copy. The copies are then the
  person's own: WhenDoWe forgets them and never touches them again, so disconnecting or deleting the
  account later leaves them too. Whoever *left* the event has their copy taken out first, as
  leaving always does.
- **When it runs** (rc23): on the every-minute cron, once an hour, after the deletions that are
  due. A pass removes at most 50 events and 50 plans, so a backlog drains over hours rather than
  in one long run, and when nothing is due it only reads (§11's zero-write rule). Each piece of the
  minute's work stands alone, and each account in it (rc78): one that fails is logged by its reason
  and tried again, and the rest still run.
- **The backup tail.** D1 Time Travel keeps 30 days (7 on the free plan). Every purge appends the
  ids it removed — never addresses or content — to an **erasure ledger**, kept for 35 days. A
  restore rolls the ledger back too, so whoever runs the instance **takes it out first**, and gives
  it back after, before the instance serves again (rc78): two commands, in the README. With it go
  the accounts waiting out their 7 days. If the database is lost altogether, the newest deletions
  are known only from a copy of that list kept elsewhere (rc79: written each hour, with the
  opt-outs in it). The privacy policy states the window (§13).

**People who never signed up** (Art. 14: their address came from someone else).
- **Their address goes when nothing uses it any more** (owner, 2027-01-02): no event, question, group
  or waiting invite holds them. The same hourly pass takes them, with the name typed for them. An
  opt-out stays, as it is a hash and not the address. Anyone who has ever signed in has an account,
  which only they delete.
- Every email carries a short notice of who added them and why they got it, and an **opt-out
  link**. Its page (GET renders, POST acts) offers *stop emailing this address*, and, if the
  address has never signed in, *delete everything about it* at once. An address that has signed in
  is an account; deleting it needs signing in, as above.
- An opt-out is kept as a hash of the normalised address, checked before any add or send. Adding
  that address afterwards says "couldn't add this address" without saying why.
- **As built** (rc24, owner decisions 2026-11-01). The link is keyed by **address**, not
  person: an invite or a sign-in link goes to an address no person has yet, and an opt-out has
  to work there too.
  - **An opt-out covers mail other people cause**: invites, answer links, and what comes later
    (MVP notifications). **Never mail the address asks for itself**: sign-in links and the
    deletion email. Opting out never stops anyone signing in. A sign-in link someone else asked
    for is already bounded by the per-address hourly cap and the anonymous share (§13 rc21).
  - **It can be narrow.** The page offers *stop emails from {name}* (whoever caused this
    one), *from “{group}”* (when it came through a group) and *from anyone on WhenDoWe*.
    Someone tired of one organizer can still hear from everyone else.
  - **One seam.** Every send goes through a wrapper on the mail port, ahead of the cap. Each
    message says what caused it: *its own request* (sign-in, deletion), or *from* a person,
    perhaps through a group, with a *why* ("dm invited you to “Thursday Table”"). The
    wrapper drops a message any matching opt-out covers, with no error, so a dropped send
    costs none of the cap. To the rest it adds the footer *"You got this because {why}.
    Don't want these? {link}"*. No caller can forget the check or the link.
  - **A token per email, for 90 days.** Every email gets its own link, so opting out from an
    old one works while a newer one exists. It's stored as a hash, beside the address, the
    sender and the group, which is what the page offers. The rows go when they expire (§10
    *Retention*'s sweep) or when the address opts out of everything. An expired link says so,
    and says that the newest email has a working one.
  - Addresses are checked when they're added: group invites, people added to an event, events
    and polls made by email, and plan thread members. An opt-out from everyone, from the
    person adding, or from the group they're added to, refuses with "couldn't add this
    address".
  - **Your account page lists the opt-outs on your address**, and you can undo each one.
    Signing in is never blocked, so they can always be reached.
  - **Deleting everything also opts out from everyone**: without it, the next invite would
    bring the address back. It erases at once, with no 7-day wait, since nobody signed in to be
    warned: the person, if one exists, as an account is erased (tombstones, the ledger); then
    the invites, sign-in links, opt-out tokens and waiting suggestions (rc69) for the address. An
    account's erasure deletes the same.
  - **Who has signed in** is `person.signed_in_at`, set by the first session. People added by
    address and answering by link have none. The migration fills it from existing sessions.
  - An opt-out from a person goes when that person's account is erased; one from a group goes
    with the group.
  - Deleting your account offers *"also stop anyone emailing this address"*, unchecked.

```sql
-- rc21, all additive (§16)
ALTER TABLE person ADD COLUMN erased_at text;   -- set on tombstones; their email is '<id>@erased.invalid'
                                                -- (RFC 6761: can never receive mail or sign in)
ALTER TABLE group_member        ADD COLUMN handle text;
ALTER TABLE group_member        ADD COLUMN show_email integer NOT NULL DEFAULT 0;
ALTER TABLE event_participation ADD COLUMN handle text;
ALTER TABLE event_participation ADD COLUMN show_email integer NOT NULL DEFAULT 0;
ALTER TABLE plan_thread_member  ADD COLUMN handle text;
ALTER TABLE plan_thread_member  ADD COLUMN show_email integer NOT NULL DEFAULT 0;
ALTER TABLE person_group    ADD COLUMN retain_days integer NOT NULL DEFAULT 365;
ALTER TABLE canonical_event ADD COLUMN retain_days integer NOT NULL DEFAULT 365;
CREATE TABLE mail_suppression (            -- opt-outs; no address is stored. rc24: scoped
    address_hash text NOT NULL,            -- SHA-256 of the normalised address
    scope        text NOT NULL,            -- all | group | person (CHECK)
    scope_id     text NOT NULL DEFAULT '', -- the group, or the person who sent; '' for all
    created_at   text NOT NULL,
    PRIMARY KEY (address_hash, scope, scope_id)
);
CREATE TABLE opt_out_token (               -- rc24: the link in every email, one per send, keyed by address
    token_hash text PRIMARY KEY,           -- SHA-256 of the token; never the token itself
    email      text NOT NULL,              -- normalised; no person may exist yet
    sender_id  text REFERENCES person(id) ON DELETE CASCADE, -- who caused the email; null = its own request
    group_id   text REFERENCES person_group(id) ON DELETE SET NULL, -- the group it came through, if any
    created_at text NOT NULL,
    expires_at text NOT NULL               -- 90 days
);
CREATE INDEX opt_out_token_email_idx ON opt_out_token (email);
ALTER TABLE person ADD COLUMN signed_in_at text; -- rc24: the first session; null = never signed in
CREATE TABLE account_deletion (            -- rc22: requested, waiting 7 days; goes with the person
    person_id    text PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
    requested_at text NOT NULL,
    erase_after  text NOT NULL,            -- requested_at + 7 days; the purge pass deletes then
    token_hash   text NOT NULL UNIQUE      -- the emailed link: keep, or delete now
);
ALTER TABLE account_deletion ADD suppress integer NOT NULL DEFAULT 0; -- rc24, as built (rc52 records it): also opt the address out from everyone once erased
CREATE TABLE erasure_ledger (              -- ids only; 35 days; taken out before a restore, re-applied after
    kind      text NOT NULL,               -- person | event | group | thread
    id        text NOT NULL,
    erased_at text NOT NULL,
    PRIMARY KEY (kind, id)
);
```

The purge pass runs on the existing cron, chunked and bounded per run like a reconcile tick. With
nothing due it writes nothing (§16 zero-write steady state).

### Calendar feeds (rc34 — MVP-3, slice F)

A person subscribes to WhenDoWe from any calendar app, and agreed events appear there. There is
no OAuth and nothing to connect. This is MVP-3's first slice: the feeds. Unlisted and invite-only
views come after it. Owner decisions, 2026-11-06.

- **A feed is a secret link, one per person.** A calendar app can't sign in, so the URL is the
  key, as for a token link (§13). It is `/feed/<token>.ics`, with the token in the path rather
  than a query string, because some calendar apps drop a query string when they subscribe.
  - The token is 256 random bits. Its SHA-256 is stored for the lookup, as for every token here
    (`people/tokens.ts`). It is also stored encrypted with the token cipher (§13, a key from the
    environment, never in D1), so the page that made the link can show it again. You subscribe
    on one device today and on another next month, and making a new link to do that would break
    the first subscription. Least surprise (rc32) decides.
  - It never expires. A calendar that goes quiet because a link expired fails silently, and
    nobody would think to look. **New link** replaces it at once (`POST`; the old link answers
    404 from then on). That is the step after a leak.
  - Making a link is a `POST` from your account page, or from a group's page for a group feed.
    GET never mutates, so no page makes a link by being looked at.
  - A feed link never creates a session, never signs anyone in, and never shows anything but the
    feed.
- **Two kinds of feed, both per person.**
  - **Your feed:** every event you take part in.
  - **A group's feed:** the events made from that group (their provenance, `group_id`, rc27) that
    you take part in. It is a subset of your feed, useful as a calendar of its own, with its own
    colour. Joining a group never adds you to its earlier events (rc15), so they aren't in its feed
    either.
  - Every member who asks gets their own link to a group's feed, and sees each event at **their
    own** tier. No link to a group is shared by its members. Leaving a group, or being removed
    from it, deletes your link to its feed.
  - Who is in a feed is worked out each time it is read. Removing someone from an event takes it
    out of their feeds on the next fetch, with no write to any feed.
- **What a feed holds: agreed events, at your tier.**
  - Events that are `scheduled`, where your participation isn't `HIDDEN`.
  - An event cancelled in the last 30 days stays in the feed with `STATUS:CANCELLED`, so a
    calendar that already has it takes it out. After that it is simply left out.
  - Open questions are not in feeds: polls, threads and times on the table. They change by the
    hour, and Google reads a feed only every few hours. rc26 already dropped holding open times in
    calendars.
  - Each tier sees exactly what `canSee` gives it (`events/participation.ts`, the single source of
    "who sees what"):
    - `FULL`: title, time, place and notes.
    - `DETAILS`: the same without the notes.
    - `BUSY`: the time, as `SUMMARY:Busy` with no place, notes or link.
  - No feed lists people. There are no `ATTENDEE` or `ORGANIZER` lines, because other people are
    handles, never addresses (rc21). The event's page lists them for whoever may see them.
  - `UID` is the event's id and the instance's host, so it is stable across renames and re-times
    (§16: never identify an event by title or time). `SEQUENCE` is its revision. A `FULL` or
    `DETAILS` entry carries a `URL` to the event's page.
  - Times: an event with a time and no repeat is written in UTC. An event that repeats keeps its
    `TZID`, because its wall-clock time must survive daylight-saving changes. Every `TZID` used
    has its `VTIMEZONE`, with transitions taken from the platform's own zone data. An all-day
    event is a `VALUE=DATE`.
- **Rendered on request, not stored.** `GET /feed/<token>.ics` builds the calendar from the
  database every time it is fetched, with an `ETag` over the body, so an unchanged feed answers
  `304`. Feeds are small, and calendar apps poll them hourly at most. A stored file would need a
  second write path, kept in step with every edit, for no saving that matters here.
  - This is a deviation from §5, which planned feeds as files in the artifact store, rebuilt on
    change. The store stays the seam for public pages, which are fetched by people, not polled
    by calendars.
  - The response carries `Cache-Control: private, max-age=900` and `Referrer-Policy: no-referrer`.
- **Serializing is an injection surface (§13).** Every text value is escaped by RFC 5545 TEXT
  rules and folded at 75 octets. A title holding a newline must never become a forged property
  line.
- **The page says how long it takes.** Under the link it says "Google Calendar checks a feed every
  few hours. Apple Calendar and others check more often." An event added now reaching Google
  hours later is the platform's pace, and it is stated rather than hidden (§15).
  - Next to the link: **Copy**, **Open in your calendar app** (a `webcal://` link), and **Add to
    Google Calendar** (Google's add-by-URL link, which hands the link to Google, the point of it).
- **Privacy (rc21).**
  - Deleting your account deletes your feed links.
  - The export lists which feeds you have (yours, and which groups'), never the tokens.
  - A feed fetch writes nothing, so no "last fetched" is kept.
  - Like every token, a feed's is never logged. The path of `/feed/` requests is not logged.
- **Verified (§9):**
  - A property test generates random events with hostile text at every tier. It checks that the
    feed contains no field the tier may not see. It also checks that every line of the output,
    unfolded, is one of the properties the serializer writes. So no input can add a line.
  - The ICS a feed serves is parsed back by an independent ICS parser in the tests. It must give
    the same events, times and fields.
  - Contract tests cover the lookup: an unknown, replaced or left-group token is 404, and a
    removed participant's event is gone on the next fetch.

```sql
CREATE TABLE feed_token (                  -- rc34. One link per person, per feed.
    token_hash  text PRIMARY KEY,          -- SHA-256 of the 256-bit token, for the lookup
    token_enc   text NOT NULL,             -- the token, encrypted (§13 cipher): shown again to its owner
    person_id   text NOT NULL REFERENCES person(id),
    group_id    text REFERENCES person_group(id),  -- NULL: your feed
    created_at  text NOT NULL
);
-- Deleted by the code that ends what it serves: leaving or removal from a group (group.ts),
-- erasure (erasure.ts). One link per person per feed; making a new one REPLACES it. NULLs are distinct in a
-- UNIQUE constraint, so your own feed gets a partial index of its own.
CREATE UNIQUE INDEX feed_token_group_idx ON feed_token (person_id, group_id) WHERE group_id IS NOT NULL;
CREATE UNIQUE INDEX feed_token_own_idx ON feed_token (person_id) WHERE group_id IS NULL;
```

### Group calendar links and copyable answer links (rc36 — MVP-3, slice U)

The second half of MVP-3. DESIGN §2 promised "shared views: unlisted (anyone with the link) or
invite-only (specific people by email)". Owner decisions, 2026-11-07:

- **Invite-only is what we already have.** Adding someone to an event by email (rc15) is an
  invite-only view: they see it at the tier they were given, answer by link without an account,
  and subscribe to it once they sign in (rc34). A second way to grant the same access would mean a
  second set of rules for who sees what, so there isn't one.
- **An answer link can be copied as well as emailed.** An organizer can give someone their link in
  a chat instead of by email.
  - Next to each person on an event (response links, rc12), and on a poll thread (vote links,
    rc26), there is **Copy their link**. It is a POST. It makes a new link for that person, shows it
    once to copy, and replaces any link they had, exactly as a resend does. Links are stored as
    hashes only, so an old one can't be shown again.
  - The page says what a copied link is: "This link answers as Ann. Send it only to her." With
    email, the address decides who gets a link; with Copy, the organizer does. A link sent to the
    wrong person lets them answer as Ann, for that one event or thread and nothing else. It never
    signs anyone in (§13), which is what keeps that bounded.
  - Copying is not mail, so it isn't capped, and the person's opt-outs (rc24) don't stop it. An
    opt-out stops *email*, and the organizer is handing the link over themselves.
  - A copied link ends when whoever copied it leaves the event or question, is removed from it, or
    deletes their account: whoever holds it reads and answers by it. One that was mailed is its
    reader's own, and goes on working, as does one copied by somebody still there.
  - Someone still needs an email address to be added, because that is what a person is here
    (rc7). People with no address, like a grandparent who only looks, are what the group calendar
    link below is for.
- **A group calendar link shows a group's schedule to people who aren't in it.** Grandparents, a
  babysitter, a band's website: they want to see what's coming without joining.
  - **It shows a group's calendar, never one event.** A single event shared with strangers invites
    answering it, which is RSVP. That is Ring 2 (WORKFLOWS), and it brings capacity, strangers and
    spam with it. A single event is shared with the people on it, as now.
  - **It opens as a page and as a feed, from one secret.** `/c/<token>` is a read-only page of what
    is coming, and `/c/<token>.ics` is the same events as a calendar feed (rc34's serializer, ETag
    and 304). The page links to the feed: **Open in your calendar app** and **Add to Google
    Calendar**, as on the feed section. So a grandparent can look or subscribe with the same link.
  - **Each link has a tier, chosen when it is made:** *details* (title, time, place) or *busy only*
    (the time, as "Busy"). Never notes, and never anyone's name, handle or address: to someone
    holding a link, nobody in the group is anybody.
  - **A link never shows more than its maker sees.** It holds the group's agreed events (§10 rc34:
    scheduled, and cancelled in the last 30 days) that the organizer who made it takes part in and
    may see, each at the lower of the link's tier and the organizer's own. You can't publish what
    you can't see. Since rc15 groups are address books, so "made from the group" alone isn't a safe
    rule: an event's people may have changed since it was made.
  - **Several links per group, each with a label:** "Grandparents · details", "Babysitter · busy
    only". So if one leaks, only that one is replaced, and different audiences can have different
    tiers. There is no cap (owner, 2026-11-07).
  - **Only organizers make, replace and stop them.** A link publishes the whole group's schedule,
    so it's the group's decision, not one member's. **New link** replaces one, and the old link
    answers 404 from then on. **Stop sharing** removes one. Links never expire, for the reason feeds
    don't (rc34): a calendar that goes quiet is a failure nobody notices.
  - **Every member sees that they exist.** The group page lists each link's label, tier and when it
    was made, to everyone in the group, so nobody's schedule is published without them being able
    to see it. Organizers also see the links themselves (stored encrypted beside their hash, as for
    feeds, so they can be shown again) and the buttons.
  - **When its maker stops being an organizer, a link moves** (owner, 2026-11-07). If they leave
    the group or are erased, each of their links moves to the organizer who remains, or who takes
    over (`leaveGroup` hands the role to the longest-standing member), and is capped by that
    person's view from then on. The group page says "made by a former member, now kept by Petr":
    it names only the group's members (rc21), and whoever made it has gone. If the group is
    deleted, its links go with it.
  - **Nothing about it is findable or previewed.** The page carries `noindex` and
    `Referrer-Policy: no-referrer`. Its link preview (Open Graph, rc25) names only the group, never
    an event, because a preview in a chat is how a link spreads. Sealed groups (to be designed)
    never have these links.
  - **Privacy (rc21):** a link adds nothing to keep about anyone. Its row goes with its group. The
    export of the organizer who keeps a link lists it (label and tier, never the token).
- **One table, two features.** Feeds and group calendar links share `feed_token`, the serializer
  and the route code: a `kind` says which. They stay two features with two names on the pages,
  because they answer different questions: "my events in my calendar" and "our schedule for people
  outside".
- **Verified (§9):** the rc34 property tests run over both kinds. Contract tests cover:
  - the maker's cap: an event they don't take part in, or see only as busy;
  - the move when the maker leaves or is erased;
  - each tier, and that no name or address ever appears;
  - replacing and stopping a link;
  - that a member who isn't an organizer can see a link exists but can't make or read one.
  - Route tests cover the copied answer link (a fresh one on every Copy, the old one dead) and its
    warning.

```sql
-- rc36: feed_token holds group calendar links too.
ALTER TABLE feed_token ADD kind  text NOT NULL DEFAULT 'feed';   -- feed | shared
ALTER TABLE feed_token ADD label text;                           -- shared: "Grandparents"
ALTER TABLE feed_token ADD tier  text;                           -- shared: DETAILS | BUSY
ALTER TABLE feed_token ADD made_by text REFERENCES person(id) ON DELETE SET NULL; -- shared: "made by a former member" (rc52 records it)
-- person_id: for a feed, whose; for a shared link, the organizer who keeps it (the cap).
-- The one-per-person indexes become one-per-person *feed*; shared links have no limit.
DROP INDEX feed_token_group_idx;
DROP INDEX feed_token_own_idx;
CREATE UNIQUE INDEX feed_token_group_idx ON feed_token (person_id, group_id)
  WHERE kind = 'feed' AND group_id IS NOT NULL;
CREATE UNIQUE INDEX feed_token_own_idx ON feed_token (person_id)
  WHERE kind = 'feed' AND group_id IS NULL;
```

### Google Calendar, one way (rc40 — MVP-4)

Agreed events appear in a Google calendar you choose, within about a minute, and change there
when they change here. This is the feed (rc34) without Google's lag of hours, and the first half
of Google sync: no event is read back from Google until MVP-5 (busy times are, rc41 below, but only to shade your picker). Owner decisions, 2026-11-08.

- **Connecting is its own step, opt-in, after signing in.** Signing in with Google (rc20) never
  touches a calendar. Connecting asks Google for three permissions, the fewest that do the job
  (§12, §13 *Least scope*), so a leaked token can do as little as possible.
- **You choose the calendar.** After Google says yes, the page lists the calendars you can write
  to, and **Make a new WhenDoWe calendar**, which is the default. A new one gets its own colour
  in Google and can be hidden there in one click. Your main calendar is on the list for whoever
  wants everything in one place; Google's "find a time" usually checks only that one.
- **One Google connection per account.** Someone with a work and a personal calendar uses two
  accounts and switches between them (rc18). The limit lives in the connect route, not the
  schema, so allowing several later needs no migration (a connection row and a mirror per event
  per connection are already the shape).
- **What goes there: exactly what your feed holds** (rc34): agreed events you are in, at your
  tier — `BUSY` as "Busy" with no place, notes or link — and nothing still being decided. Leaving
  an event, being removed from it, or its being cancelled removes it from Google.
  One rule for both, so the feed and the sync never disagree.
- **Not in my calendar.** An event's page offers **Don't put this in my calendar**, and undoing
  it. It takes the event out of your synced calendar and your feeds, for you only, and changes
  nothing for anyone else (`event_participation.in_calendar`, below).
- **What an event says in Google.** Its description begins with one line: "From WhenDoWe — change
  it there: <link>. Edits made here in Google aren't kept yet." Google's `source` field carries
  the same link. A `BUSY` copy has neither, since a link would name the event. Every copy carries
  its canonical id in `extendedProperties.private` (§12), invisible in Google, which is how a
  copy is recognised later.
- **Edits made in Google, until MVP-5.** No event is read back yet, so an edit made in Google
  stays until the event next changes here, which overwrites it; the description line says so,
  since an overwrite nobody was told about looks like a bug. A copy **deleted** in Google is
  found when the next update reaches it, and from then on that event is not put back for you
  (the §10 deletion model's unsubscribe: for you only, never anyone else's copy). It is
  recorded on your projection as `unsubscribed_at` (rc45), not as a `change_log` row: a
  `change_log` row bumps the event's revision, and one person deleting their own copy must not
  turn someone else's edit in progress into a conflict (the rc12 rule for per-person facts).
  The event's history shows it from there, attributed to you, as it shows answers from their
  own rows. `deleted` alone means only that no copy exists; `unsubscribed_at` says it must not
  come back, so an event removed by us and later restored is pushed again, and one deleted in
  Google is not.
- **Within about a minute.** The scheduled tick (§11) pushes what changed, retries a failure with
  capped backoff (§12) and writes nothing when nothing changed (§6). A change is not pushed from
  the request that made it: one path, one place where it can fail.
- **When Google stops answering for you** — access revoked, or the grant expired — the
  connection becomes `auth_error`, every page shows **Reconnect Google Calendar**, and one email
  says so. It is mail to your own address, like a sign-in link, so it takes nothing from your
  share (rc37). Reconnecting to the same calendar takes the old copies over by their canonical
  id instead of making duplicates.
- **Disconnecting asks what to do with the copies.** "Also remove the 23 WhenDoWe events from
  your Google calendar?" — **Remove them** or **Keep them**; for a calendar WhenDoWe made,
  **Delete the WhenDoWe calendar** as well. Either way the grant is revoked at Google and the
  tokens deleted. Kept copies keep their canonical id, so reconnecting adopts them. Deleting your
  account (rc22) asks the same, with **Remove them** chosen; if Google no longer answers, the
  page says to remove them in Google yourself.

```sql
-- rc40
ALTER TABLE calendar_connection ADD made_by_us integer NOT NULL DEFAULT 0; -- offer "delete the calendar"
ALTER TABLE event_participation ADD in_calendar integer NOT NULL DEFAULT 1; -- "Don't put this in my calendar"
-- as built in G3 (rc52 records them)
ALTER TABLE calendar_connection ADD reconnect_mailed_at text;     -- the one email per loss; reconnecting clears it
ALTER TABLE account_deletion ADD calendar_copies text NOT NULL DEFAULT 'remove'; -- remove | keep | calendar (delete the one WhenDoWe made)
```

### Google Calendar, both ways (rc53 — MVP-5)

An edit made to a WhenDoWe event in Google comes back here, and from here to everyone else, as
if it had been made here. This is the second half of rc40: until now Google only received.
Owner decisions, 2026-11-19: merge what doesn't collide, and the later write wins what does;
all four fields come back; people who can't edit propose or are told, never silently; Google's
push notifications instead of polling.

- **What comes back: title, time, place and description.** Time is start, end, all-day and
  zone. Anything else Google holds on a copy — its colour, reminders, guests, a video link —
  stays on that copy and is nobody else's business. The line WhenDoWe puts at the top of the
  description (rc40) is ours: it is taken off before comparing and put back on the next push. A
  field the copy doesn't show (a `BUSY` copy has no place or notes, and "Busy" is not a title)
  never comes back: it wasn't there to edit.
- **Who it comes from decides what it does** (§11, WORKFLOWS §3), by the edit tier of the person
  whose calendar it is:
  - **`edit`**: it is applied as the same change made here would be, with everything that
    follows from one — the history names them and says "in Google", and a material change asks
    again (rc13).
  - **`propose`**: it becomes their proposal (WORKFLOWS §5), their copy is put back until it is
    accepted, and one email says so: "You moved “Handover” in Google. It's a proposal now,
    waiting for Petr."
  - **`view`**: their copy is put back, and one email says the change wasn't kept, with a link to
    leave a note on the event. Never silent: a copy that changes back by itself reads as the app
    being broken.
  - **How those emails go (rc54).** The tick that reads the change has no mail: it runs in the
    connection's own Durable Object, which holds no mail binding or cap. So it records the email
    as a held action (rc46) of its own kind, `google_notice`, due at once, and the minute's pass —
    which already sends held mail on both targets, through the cap and the opt-out wrapper —
    sends it. No migration: a held action's kind is checked by the app (rc46). It is mail the
    person caused, to their own address, so no opt-out stops it and it takes nothing from anyone's
    share, as the reconnect email (rc40). **At most one a day per person per event**: someone who
    keeps moving their copy in Google is told once, and their copy is still put back each time.
    Where they can't see the title (`BUSY`), the email says "an event" and its day, never the
    title. A proposal waits for the event's editors, named as the proposer sees them (rc21).
- **Two changes at once are merged.** A change from Google is based on the revision its copy last
  had (`projection.base_revision`). If the event has moved on since, the fields each side
  changed are compared: different fields both apply — one moved the time, the other fixed the
  place — and only a field both changed is a collision, where the later write wins, by when it
  arrived here. The history keeps both: the overwritten change stays in it, with "replaced by
  …" after it. What a copy last held is read from `change_log` at its base revision, so no second
  copy of the event's fields is kept.
- **One occurrence of a repeating event.** Changing a single occurrence in Google isn't kept yet
  (§11: whole series only, rc13): that date is put back to what the series gives it, and the
  copy's description line says a change to one date isn't kept (rc55). Changing the whole
  series in Google comes back as above. **Deleting one date in Google is not going that day**
  (rc56, owner 2026-11-21): it stays deleted, for that person only, and the rest of the series
  is untouched — what someone deleting it would expect.
- **Deleting a copy in Google** stays what rc45 made it: you stop getting that event, for you
  only.
- **Telling our own writes from theirs.** A copy keeps the write-nonce WhenDoWe last stamped on
  it even after a person edits it in Google, since Google keeps the hidden properties the
  canonical id lives in. So the nonce ring (§11) holds each write's nonce *with the etag that
  write made*, and only a read-back matching both is an echo. Rings written before rc53 hold
  nonces alone; they are read as holding no pairs, so the first read after this treats a copy as
  edited only if its etag also differs from the last one recorded.
- **Google tells us; we don't keep asking.** Each connection's calendar has a push channel
  (`events.watch`). A notification says only "something changed on this calendar": it carries no
  event, and it starts the same incremental read (§11 PULL) a poll would. So an edit in Google
  shows here within a minute or so, and a quiet calendar costs nothing.
  - **The endpoint** is `POST /hooks/google`. Google signs nothing, so the channel's own secret
    is the only proof: every notification must name a channel we made and carry its token,
    compared in constant time against the hash we keep. Anything else is answered 404, and
    nothing is read, so a forged flood can't spend Google's quota or ours. Notifications for one
    connection are coalesced (rc55): each gets a read that starts after it arrived, and those
    that arrive while a tick is running are one more read when it ends. Not "a read that has just
    run": a change made a few seconds into a read isn't in it, and its notification, arriving
    just after, would be answered by that read and the change left for the backstop.
  - **Channels expire.** The regular tick replaces any channel within a day of its expiry — a new
    one first, then the old one stopped — and makes one for a connection that has none.
    Disconnecting stops it. An account without `calendar_sync` (rc43) has none.
  - **A slow backstop.** Google doesn't promise every notification arrives, so each connection is
    also read once every 6 hours, in a turn of its own worked out from its id, as
    `connectionsToTick` shares out minutes — so the backstop keeps no clock and writes nothing
    to remember it. The read is incremental: a quiet one costs a request and writes at most the
    new cursor Google returns, and only when it differs (§6).
  - **Deploying it** needs the instance's own HTTPS domain for the endpoint, never `workers.dev`.
    Google has required that domain to be verified in Search Console; whether it still does is
    checked when it is deployed (the deployments repo's launch checklist).
- **What a copy says.** Its description line becomes "From WhenDoWe — change it here or there:
  <link>." For an occurrence, it adds "Change single occurrences there."
- **Slices, one PR each:** (1) reading back — the incremental read, classification, echo
  detection, and an editor's change applied and merged, run by the backstop so it works before
  push; built in two, the pure decisions and merge first, then the read in the tick; (2) people who can't edit — proposals, put-backs and their emails; (3) push — channels,
  the endpoint, renewal and stopping (migration first); (4) the 410 full resync with its reverse
  diff (§12), occurrences put back, and the copy's new line.
- **Verified (§9):**
  - a property: for any interleaving of edits here and in Google on one event, every copy
    converges to canonical, fields changed on one side only are never lost, and a steady state
    writes nothing;
  - an editor's change, a proposer's and a viewer's, each from Google, read the same on both
    targets; an echo of our own push is never applied;
  - the endpoint refuses an unknown channel, a wrong token and a stopped channel, and many pokes
    make one read.

```sql
-- rc53, additive (§16). watch_channel (§10 sketch) becomes the channel's id.
ALTER TABLE calendar_connection ADD watch_token_hash  text;  -- the channel's secret, hashed
ALTER TABLE calendar_connection ADD watch_resource_id text;  -- Google's id for it, to stop it
ALTER TABLE calendar_connection ADD watch_expires_at  text;  -- renewed within a day of this
```

### Busy times while you pick (rc41 — MVP-4)

While you choose times, the picker shades when you are already busy, so you see what you are
committed to before you propose or vote. This was half the reason for connecting Google, and
it needs nothing from the sending side above. Owner decision, 2026-11-09: busy times first;
seeing *what* those things are is useful but optional, and comes later.

- **Where.** Every picker that chooses a time for you: a new event, a new poll, a plan's week
  rows, and voting on a poll or a plan. Days with something show a mark; a chosen day lists its
  busy times on the day timeline (rc15's voter preview, the start-time list).
- **Only you see them.** They shade your own picker and nobody else's. Showing someone's free/busy
  to others (WORKFLOWS: grandparents) is a separate decision about sharing, not this.
- **Your WhenDoWe events count, Google or not.** Agreed events you are in — the feed's set, rc34 —
  shade the picker for everyone signed in. Nothing else on this list needs a connection.
- **From Google: times only.** Connecting asks for a fourth permission, `calendar.freebusy` (§12),
  and the picker asks Google's free/busy lookup for the weeks on screen. Google answers with start
  and end times and nothing else — no title, place, notes or attendees ever reach WhenDoWe — and
  leaves out events marked "free" and invitations you declined. Only for an account with
  `calendar_sync` (rc44, §10 *Capabilities*); without it the picker shows "Showing Google
  busy times isn't available to this account." and your WhenDoWe events only.
- **Nothing is stored.** Busy times are fetched when the picker shows a range and dropped after the
  response; no table holds them and nothing logs them (§13, §14). The page renders first and the
  busy times follow in their own request, so a slow or failing Google never holds up a page; the
  picker works without them, and without JavaScript, as before.
- **That request is a GET, so it writes nothing** (§13): an expired access token is refreshed for
  that request only and not saved, and a refused grant is not marked `auth_error` there — the
  tick (§11) finds it and says so. The picker shows "Couldn't load your Google busy times".
- **You choose which calendars count.** Connecting, after choosing where events go, lists your
  calendars with a tick each: the ones you own ticked, the ones you only subscribe to (holidays,
  a shared team calendar) not. The account page changes it later. The calendar WhenDoWe made is
  never on the list — everything in it came from WhenDoWe and already counts. Only the calendar
  ids are kept, in `busy_calendar`, deleted with the connection.
- **Later, opt-in (rc79): seeing what they are.** Titles next to the busy times, for you only, behind its
  own switch, fetched and dropped the same way. It needs no new permission (`calendar.events`
  can read them), which is why it is off unless you turn it on.
- **As built, B1–B3.** Where the text above leaves a choice, this
  is what was chosen:
  - *The request (B1).* `GET /busy` takes the days on screen and the asker's zone, at most 62
    days. It answers `{busy}`, each entry either whole days or a wall-clock span in that zone, to
    the minute. An event being edited is left out of its own form's busy times.
  - *Choosing (B2).* Only ids in Google's own calendar list are kept, at most 50; the calendar
    WhenDoWe made is dropped, a calendar of your own that events go into stays listed. A
    reconnect keeps the ticks. "The account page" is home, as for `calendar_sync` (rc43): its
    "Google Calendar connected" line links to *Choose whose busy times count*. The export lists
    the ticks per connection; erasing an account deletes them.
  - *Google's part (B3).* The lookup asks from the first day's midnight to the midnight after the
    last, in the asker's zone, and runs alongside your WhenDoWe events, not after them. A
    calendar Google can't read (deleted, unshared) is skipped; any other failure keeps your
    WhenDoWe busy times and says so. The answer gains `google`: `shown`, `unavailable` or
    `failed`, and has none when there was nothing to ask.
  - *The line.* "Isn't available" is shown only to an account that has a Google connection; one
    that never connected already sees the disabled connect button and its line on home. The
    event and poll forms put the line under the calendar; plan pages and voting put it under the
    heading, and across several requests a failure outweighs unavailable.

```sql
-- rc41
CREATE TABLE busy_calendar (
    connection_id text NOT NULL REFERENCES calendar_connection(id) ON DELETE CASCADE,
    calendar_id   text NOT NULL,                  -- a Google calendar whose busy times count
    PRIMARY KEY (connection_id, calendar_id)
);
```

### Who really answered (rc42 — before the first real proposals)

Privacy (rc21, sealed groups) is about who can *see*. This is the other question: who really
*said* it. The two are independent — a D&D night needs neither, a surprise party needs the first,
two parents agreeing the holidays need the second. Found in the security review of 2026-11-11: an
organizer can copy anyone's answer link (rc36) and the answer is recorded as that person's, with
nothing to tell it from one they gave themselves; and a group invite is a seven-day sign-in link
for an account that may already hold a great deal. Owner decisions, 2026-11-12.

**What identity means here.** A person is an email address (rc7). The most the app can ever show
is that an answer came from someone who controls that address, or that Google account — never a
legal person. So there are two levels and no more: *any link* and *their own email*. It follows
that "no email, no sign-in, and a record you can trust" cannot all be had at once, and the pages
say so where it matters.

- **Every answer records how it arrived — always, everywhere.**
  - An answer link is `mailed` (we sent it to the person's address) or `copied` (an organizer took
    it, rc36), and a copied link remembers who copied it. Each answer — attendance, an
    acknowledgement or acceptance, a plan vote, a feedback note — stores how its latest state
    arrived: `session`, `mailed`, `copied`, or `shared` for a shared link's guest (rc25).
    (Event polls and their slot votes went in rc35; a vote is a plan vote.)
  - As built (slices 1a, 1b; owner, 2026-11-12): the yes that making a poll, suggesting a time
    or sending a draft gives its author is `session`, since all three need one. Answering
    signed in on a shared link's page is `session` too — it is the account's own answer; only a
    guest with a claimed name is `shared`. A guest's answer that moves to an account (rc30) keeps
    `shared`: a label changes only with a new answer. A note left with a vote (`plan_note`) is not
    an answer and carries no label.
  - The history says it, to everyone who can see the entry (attribution is the product, 2E):
    "Jana said yes · by the link Adam copied for her", "… · by her emailed link". A signed-in
    answer says nothing extra. Answers from before rc42 say nothing either: it wasn't recorded.
  - The answer page says it to the person answering, for a copied link: "Adam gave you this
    link, and your answer will say so." And the organizer's page says "by the link you copied for
    them", never just the answer. Once whoever copied it is erased, both say "someone".
  - Nothing here stops anything. A casual group never meets it unless someone looks.
- **A person can say "only my own email answers for me".**
  - A switch on each event and thread you are on, with a default per group (`group_member`, like
    the tiers, copied onto what is made from the group). While it is on there is no **Copy their
    link** for you there — the organizer sees "Ann takes answers only from her own email" and can
    still resend by mail — and a copied link already out stops working.
  - It is set and unset by the person only: signed in, or from a mailed link. Never from a copied
    link, and never by an organizer.
- **An event or a thread can be verified.** One switch that makes the rule above hold for
  everyone on it and adds what a disagreement needs. The header says so on every page: "Answers
  here are verified: each person's own email, or signed in."
  - *Answers count only from a mailed link or a signed-in session.* No **Copy their link**, and no
    shared link (rc25), so no guests. Nobody needs an account: tapping the link in your own mail is
    enough. Someone who won't even do that stays "sent on the 3rd · not answered", and silence is
    never an answer.
  - *A receipt for every answer.* Each answer mails the person who gave it — by whichever way it
    arrived, signed in included: what they answered, to which event or question, when, and how,
    with a link to it. Titles and names only, as all mail (§16). This is how someone finds out an
    answer was given for them — by whoever reads their inbox, or an old shared tablet still signed
    in — and the receipts are each person's own copy of the record, in their own mailbox, which
    doesn't depend on trusting whoever runs the instance. A receipt honours suppression (rc24) and
    the mail cap (rc37, the answerer's share); the answer is recorded either way, and the history
    says when no receipt went out.
  - *Everyone on it is an equal for what protects the record.* Nobody removes another person or
    lowers their tiers; people leave by themselves (rc21). Cancelling stays possible — it is
    recorded and can be restored (rc11) — but removing an event for good needs everyone, as
    lowering does below. Erasure is unchanged: it is a person's right, and what they said becomes
    "a former member" (rc21).
  - *Retention is unchanged, except who may shorten it.* The event is still purged when its period
    ends (rc21, rc23: two years at most — nothing is kept for ever), and the receipts outlive it.
    An editor may lengthen the period; shortening it is removing sooner, so it needs everyone.
  - *An agreement is to a version.* Already so (rc13): a change after someone accepted asks them
    again. In a verified event the history also names the revision each acceptance was given to.
  - *The address is shown, not only the name.* A display name is whatever was typed, so a name
    alone proves nothing. In a verified event or thread every participant sees the address each
    answer belongs to. This is a stated exception to rc21, which otherwise shows addresses to
    nobody: the page for turning verifying on says so, and so does the mail that adds someone
    ("your address is shown to the others here"). Sealed groups, when designed, decide their own.
    *(Amended by rc82: a person's address is shown once they have answered there.)*
  - *Turning it on.* When the event or thread is made; later, by anyone who may edit the event or
    decide the thread; and from birth for anything made from a group whose organizers set the
    group's default. Turning it on later kills copied links and the shared link. Answers already
    given stay, with their labels; a guest stays listed and can no longer answer.
  - *Turning it off needs everyone.* Anyone on it may ask. Each other person answers yes or no, by
    mailed link or signed in. All yes: it is off from then on, and earlier answers keep "given
    while verified". Any no ends the request, and it lapses after 14 days. One request at a time,
    every step in the history. If someone refuses for ever, the way out is a new event; the old one
    stays as the record. Removing for good, and shortening the retention period, use the same
    request.
- **An invite joins; it signs in only someone new.**
  - For an address that has never signed in (`person.signed_in_at`, rc24), nothing changes: the
    link joins the group and signs them in. There is nothing else in that account to protect.
  - For an account that has signed in before: already signed in as that address on this browser,
    accepting joins as now. Otherwise the POST joins the group — which the organizer asked for,
    and which shows the link's holder nothing the invite page didn't — and the page says "You've
    joined Thursday Table. Sign in to see it", with the usual ways to sign in. So one click still
    does what an invite is for, and a forwarded or week-old invite never opens an existing account.
  - A session records how it was made (`magic`, `google`, `invite`), for the history's "signed in"
    entries and the account page's list. It is a record, not a gate: an invite proves the inbox as
    a mailed answer link does, which is the bar a verified event sets.
- **The history is the log.** The event's and the thread's history page is where all of this is
  read, and it is also the troubleshooting view; there is no separate export — the page prints,
  and the receipts are the copy people hold. An instance may limit, per account, how far back the
  page shows and who may turn verifying on (capabilities, their own rc); a limit hides and never
  deletes. The labels and the personal switch are never limited: seeing that someone answered for
  you is safety, not a feature.
- **What it does not do.** Someone who fully controls another person's inbox can answer as them;
  the receipt goes to that same inbox. A passkey — a key in the person's own phone — is the next
  step up, for sign-in and as a third level; it comes with sealed groups' keyring (rc25), and it is
  why no native app is needed for this. Whether a link was *opened* is not recorded: a GET never
  mutates (§13).
- **As built, slices 2–6** (#10–#20, owner-merged 2026-11-12…14). Where the text above leaves a
  choice, this is what was chosen:
  - *Invites (2).* "Never signed in" means no person with that address has `signed_in_at`; a
    person added to an event by address who never signed in still counts as new. Accepting
    while already signed in as that account on this browser joins at once. `session.via` is
    written by every sign-in and read by nothing yet.
  - *The personal switch (3).* Turning it on deletes the person's links not known to be mailed:
    copied ones, and links from before rc42 recorded how they were made. They stay gone if it is
    turned off again. The group default is copied onto an event made from the group, onto an
    event you are added to later by address if it came from your group, onto a thread started
    from the group, and onto a thread joined by its shared link signed in. An agreed plan's
    events take each member's switch; a group member who sees only busy time (rc27) takes their
    group default. A copied link's page never offers the switch, and the domain refuses it from
    one.
  - *Verified (4).*
    - An event is verified by a checkbox when it is made, later by any editor, or from birth by
      the group's organizers' default (`person_group.default_verified`, one switch for events
      and threads). A thread is verified by whoever decides it (`deciders`).
    - Verifying an event is a revision every tier sees, as a status is (`verified: 0 → 1`).
      Verifying deletes the links not known to be mailed, and a thread's shared link, so turning
      it off later can't revive them.
    - On a verified event the personal switch isn't shown (it adds nothing), the remove buttons
      and the delete link are gone, an editor removing themselves is leaving, and retention may
      be set longer or to the same period, never shorter — checked in the statement too.
    - Addresses are shown wherever a name is: people, answers, notes, requests, history,
      proposals and who added whom (`shownEmailSql`). A group's HIDDEN members are participants,
      so theirs are shown too: one rule for everyone on it. A thread's member line shows
      addresses wherever they are shown, which it never did before.
    - "Nobody lowers another's tiers" needs no code yet: nothing changes a tier after someone is
      added.
    - In a verified thread a guest stays listed under "Not confirmed", can't answer, and isn't
      removed. What a verified thread agrees is a verified event. *(Amended, owner 2027-01-02: its
      organizer can remove a guest, a name typed on a shared link, with no account. Their answers
      there count for nothing, so what the others agreed stands. Nobody with an account is removed.)*
  - *Receipts (5).* One per answering POST, listing each thing it recorded (an attendance and a
    note in one form are one receipt with two lines; a thread's lists each plan and the answer).
    Nothing on a GET or a refused answer. Sent as mail the answerer caused, so their share of the
    cap and their opt-outs apply: someone who opted out of everything gets none. A receipt that
    didn't go out is a `receipt_unsent` row — `suppressed`, `capped` or `failed` — shown in the
    history to everyone who sees its people; sent ones leave no row.
  - *Everyone agrees (6).*
    - Asking is the asker's own yes. Everyone who sees it must say yes — on a thread every
      member with an address, since a guest can't answer — including someone added meanwhile;
      someone who left is not waited for. Alone, asking decides it.
    - A yes may become a no while it is open, which ends it; for the asker, that is withdrawing.
    - A request past its 14 days reads as lapsed and is closed as such the next time anyone asks.
    - Its mailed links have their own table, `verified_request_token`: `response_token`'s action
      check can't widen without a rebuild (§16).
    - Agreed, stopping verifying is a revision attributed to the asker, beside "Everyone agreed
      to …" in the history; removing for good is the ordinary purge, which waits for calendar
      copies (rc21); keeping it less long is offered only shorter periods.
    - A thread is only ever asked to stop verifying: it has no retention of its own and isn't
      removed for good.
- **Slices, one PR each:** (1) link origin and the answer labels; (2) the invite rule and the
  session's `via`; (3) the personal switch; (4) verified: the switch, its rules for links, guests,
  removal and tiers, and the header; (5) receipts; (6) the everyone-agrees request.
- **Verified (§9):**
  - a property over answers: in a verified event or thread, and for a person with the switch on,
    no sequence of copies, shared-link claims, resends and answers leaves an answer whose arrival
    is `copied` or `shared`; and an arrival label never changes without a new answer;
  - contract tests: each arrival label on each kind of answer; Copy refused, and a live copied
    link dead, once the switch or verifying is on; the switch unsettable by an organizer or from a
    copied link; removal, tier-lowering and the shared link refused when verified; the request's
    every outcome (all yes, one no, lapse, a person added meanwhile must agree too), and that
    lowering never rewrites a label;
  - receipts: one per answering POST, none on a GET, the suppressed and capped cases recorded;
  - invites: a new address is signed in; an existing account is joined and not signed in; the
    link is single-use in both.

```sql
-- rc42. Nullable = "before rc42, not recorded".
ALTER TABLE response_token      ADD origin    text;                        -- mailed | copied
ALTER TABLE response_token      ADD issued_by text REFERENCES person(id);  -- copied: by whom
ALTER TABLE plan_vote_token     ADD origin    text;
ALTER TABLE plan_vote_token     ADD issued_by text REFERENCES person(id);
-- On every answer row (plan_vote, event_feedback):
--   answered_via    text                          -- session | mailed | copied | shared
--   answered_via_by text REFERENCES person(id)    -- copied: who copied the link
-- event_participation holds two answers, so two pairs: attendance_via(_by) for attendance,
-- response_state_via(_by) for accepting and acknowledging.
-- As built (0028, 0029): every *_by and issued_by is ON DELETE SET NULL, so erasing whoever
-- copied a link leaves "someone".
ALTER TABLE event_participation ADD own_answers_only integer NOT NULL DEFAULT 0;
ALTER TABLE plan_thread_member  ADD own_answers_only integer NOT NULL DEFAULT 0;
ALTER TABLE group_member        ADD default_own_answers_only integer NOT NULL DEFAULT 0;
ALTER TABLE canonical_event     ADD verified_at text;                      -- null = not verified
ALTER TABLE plan_thread         ADD verified_at text;
ALTER TABLE person_group        ADD default_verified integer NOT NULL DEFAULT 0;
ALTER TABLE session             ADD via text;                              -- magic | google | invite
CREATE TABLE verified_request (             -- "stop verifying" / "remove for good": everyone agrees
    -- As built (0036): also retain_days (the period a `shorten` asks for); asked_by is
    -- ON DELETE SET NULL; partial unique indexes allow one open request per event and per thread.
    id                 text PRIMARY KEY,
    canonical_event_id text REFERENCES canonical_event(id) ON DELETE CASCADE,
    thread_id          text REFERENCES plan_thread(id) ON DELETE CASCADE,   -- exactly one of the two
    kind               text NOT NULL,       -- unverify | remove | shorten (with the new period)
    asked_by           text NOT NULL REFERENCES person(id),
    asked_at           text NOT NULL,
    expires_at         text NOT NULL,       -- asked_at + 14 days
    closed_at          text,
    outcome            text                 -- agreed | refused | lapsed
);
CREATE TABLE verified_request_answer (
    request_id  text NOT NULL REFERENCES verified_request(id) ON DELETE CASCADE,
    person_id   text NOT NULL REFERENCES person(id),
    answer      text NOT NULL,              -- yes | no
    answered_at text NOT NULL,
    answered_via text NOT NULL,             -- session | mailed
    PRIMARY KEY (request_id, person_id)
);
-- As built: the request's mailed links (0036), and receipts that didn't go out (0035).
CREATE TABLE verified_request_token (
    token_hash  text PRIMARY KEY,           -- only the hash
    request_id  text NOT NULL REFERENCES verified_request(id) ON DELETE CASCADE,
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    expires_at  text NOT NULL,              -- the request's own expiry
    UNIQUE (request_id, person_id)
);
CREATE TABLE receipt_unsent (
    id                 text PRIMARY KEY,
    canonical_event_id text REFERENCES canonical_event(id) ON DELETE CASCADE,
    thread_id          text REFERENCES plan_thread(id) ON DELETE CASCADE,   -- exactly one
    person_id          text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    reason             text NOT NULL,       -- suppressed | capped | failed
    created_at         text NOT NULL
);
```

### Capabilities (rc43 — an instance gives some features to some accounts)

rc42 left per-account limits to their own rc: how far back history shows and who may turn
verifying on. This is that rc, made general enough for an instance that runs a closed beta
beside open sign-up, and invisible to one that doesn't. Why an instance limits anything, and for
whom, is the instance's business and lives with it (§18), never here. Owner decisions,
2026-11-14.

- **A capability is a switch on one account.** Three exist:

  | Capability | What it lets the account do | Checked against |
  |---|---|---|
  | `verify` | turn verifying on: the checkbox on a new event, poll or plan; "Verify answers here"; a group's "verify new events" default | whoever turns it on |
  | `calendar_sync` | connect Google Calendar (rc40), and see its busy times while picking (rc41, rc44) | the connecting account; the account picking |
  | `long_history` | see an event's or thread's history older than 90 days | whoever is looking |

- **Participating is never gated.** Anyone may answer on a verified event or thread, get its
  receipts, and take part in asking everyone to agree (rc42). The answer labels, the personal
  switch ("only my own email") and the last 90 days of history are never limited: seeing that
  someone answered for you is safety, not a feature.
- **A group's default counts as its organizer's.** An event made from a group whose organizers
  set "verify new events" is verified whatever its creator holds: the organizer who set it held
  `verify` then. The default keeps working if that organizer later loses it, as anything already
  verified does.
- **Losing a capability stops new use and never deletes.**
  - `verify`: what is verified stays verified; turning it off still needs everyone (rc42).
  - `calendar_sync`: copies stop being sent or updated and the ones in Google stay; the account
    page says why, and disconnecting (and removing the copies, rc40) still works.
    - Google's busy times stop too (rc44): the picker fetches none and says so in its one line,
      and "Choose whose busy times count" shows its ticks disabled and refuses a change. The
      ticks stay in `busy_calendar`, so granting it again brings the same calendars back. Your
      WhenDoWe events still shade the picker: they need no connection (rc41).
  - `long_history`: older entries are hidden again, never removed; retention decides what goes.
- **A gated control shows disabled, with one line**: "Turning verifying on isn't available to
  this account." No price, no plan name: the instance decides what, if anything, it says
  elsewhere.
- **Who has them.** The instance sets a default:
  - `all` — every account has every capability. The default when nothing is configured, so a
    self-hosted instance never meets a gate.
  - `granted` — only accounts an operator has granted.
- **Operators.** An instance names its operators by address in its own configuration
  (`OPERATOR_EMAILS`, §18). With none, there is no operator page. (rc60: operators may also be
  kept in a table, the first made by the setup link — §10 *Running without email*.)
  - An operator signed in as that address sees an operator page listing every account that
    holds a capability, and grants or revokes one by address. Granting to an address with no
    account yet creates the person, as an invite does, so a beta can be offered before the first
    sign-in.
  - It shows addresses and capabilities only, never events, groups or anything said in them.
  - Every grant and revoke is a row with who did it and when, shown on the page.
  - POST only, CSRF on every form; the page says it is an operator page in its header.
  - Grants don't expire. Changing the default to `all` gives everyone everything at once.
- **Later, not now.** Capabilities carried by invites — an operator's, or one user's to another
  — are a natural next step, kept out so that at the start one person decides.
- **Slices, one PR each:** (1) the capability store, the instance default, the operator list
  and page; (2) `verify` at every place it is turned on; (3) `calendar_sync` at connecting and
  sending; (4) `long_history` on both history pages.
- **Verified (§9):**
  - contract: a grant and a revoke are each one logged change; with the default `all` every
    check passes, with `granted` only granted accounts' do; revoking deletes nothing it gated;
  - routes: every gated control is disabled with its line and its POST refused without the
    capability; participating is never refused for want of one; the operator page is a 404 for
    everyone but listed operators, and a 404 with no operators configured;
  - history: the 90-day boundary, on each side, for both history pages.
- **As built, slices 1–4** (#23–#26, owner-merged 2026-11-14). Where the text above leaves a
  choice, this is what was chosen:
  - *The store (1).* Absent configuration is `all` with no operators, so tests and a
    self-hosted instance meet no gate. `OPERATOR_EMAILS` is comma-separated and normalised as
    sign-in normalises an address. On `all` the operator page still works, and says grants
    change nothing until the instance gives capabilities only to granted accounts.
  - *`verify` (2).* Checked on making an event, poll or plan with the box ticked, on "Verify
    answers here" for events and threads, and on turning a group's default on; turning the
    default off is never refused. A refused POST is a 403 with the line.
  - *`calendar_sync` (3).* "Connect Google Calendar", and "Reconnect" after `auth_error`, show
    disabled with the line, and the connect POST is refused. It is checked again at Google's
    callback, before the code is exchanged, and at the calendar choice, where the grant waiting
    in the cookie is revoked at Google: a flow begun before a revoke can't finish. "The account
    page" is home, where the connection is shown: it says the events already there stay and
    are no longer updated.
    - **Sending is not gated yet, because nothing sends:** the push tick is MVP-4's G2, which
      must check `calendar_sync` for the connection's owner before each push, and without it
      leave the copies as they are (§15).
  - *`long_history` (4).* The event page's and the thread page's History. The cut is the
    viewer's now less 90 × 24 hours; an entry exactly that old still shows. The line shows only
    when something was hidden.

```sql
-- rc43
CREATE TABLE account_capability (
    person_id  text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    capability text NOT NULL,               -- verify | calendar_sync | long_history
    granted_at text NOT NULL,
    granted_by text REFERENCES person(id) ON DELETE SET NULL,
    PRIMARY KEY (person_id, capability)
);
CREATE TABLE capability_change (            -- the operator page's log
    id         text PRIMARY KEY,
    person_id  text REFERENCES person(id) ON DELETE SET NULL,
    capability text NOT NULL,
    action     text NOT NULL,               -- granted | revoked
    actor_id   text REFERENCES person(id) ON DELETE SET NULL,
    created_at text NOT NULL
);
-- Instance configuration, not tables: CAPABILITIES_DEFAULT = all | granted; OPERATOR_EMAILS.
```

### Asking when (rc46 — the common path at plan-editor quality)

Owner decisions, 2026-11-15, from a reviewed mockup. The owner would rather ask a simple
"when can we meet" question in Rallly than here: the plan editor (P4) is careful work, but
the path everyone walks — ask, answer, see where it stands, decide — had none of that care.
Adding a person was a bare text box. This section brings that path up to the plan editor's
standard. It changes pages, not the model: a question is still a thread whose options are
plans on the table in one question (§10 *Polls are one-event plans*).

**Predictability is the first rule here** (owner: a power-user tool, used by someone
forgetful and inattentive, ADHD included). It sits beside the §10 *Shared links* principles:
- **A tap does the same thing every time**, or the screen shows why not where you tap. No
  mode outlasts the one action it was opened for.
- **Everything is saved when you do it, and says so.** There is no unsaved state to lose by
  walking away.
- **What sends mail or can't be undone says so on its button** ("Ask 6 people by email").
  Everything else offers Undo right after it.
- **One colour, one meaning** on a screen (below).
- **Nothing changes by itself.** No relettering, no switching views for you.

**One starting point: Ask when.** New event, new poll and new plan become one page, simple by
default, which grows in place.
- **Options are lettered: A, B, C.** "or" is written between options and "and" inside one. A
  read-back sentence above the button says what will happen: "Asking emails 6 people one
  question: does A, B or C suit for Pizza at ours? One of them will happen."
- **"+ and" on every option** gives it another event: "dinner Friday *and* a hike Saturday" is
  one option, and if it is chosen all of it happens. It is on the row from the first option,
  so the multi-event plan is found by using the page, not by reading about it. It is the one
  thing here no competitor has.
- **An option with several events is a list**, with the week-row editor (P4) behind its Edit.
  Options after the first are drawn as week rows with their changes from the first marked —
  one option at a time, "See A" for the other, never two layers blended (§10 *Plans*).
  - *Decided (rc49; owner decisions 2026-11-17).* **Each event in an option has a name of
    its own**, optional: left empty, it is the question's title ("What"), so a question of
    one event looks as before, and "Dinner" *and* "Hike" can be one option. Asking writes each
    event under its own name; the thread keeps the question's title.
  - **Each event keeps an identity** (its `sid`, as in plans) from when it is made, through
    every edit. **"+ Like A"**, beside "+ A time", makes a new option as a copy of A: the same
    events with the same identities. What it changes from A — moved, renamed, new, left out —
    is then worked out by identity, as for plans (rc19: never by how an event looks, and never
    by its position in the list, which a removed event would shift). An option made any
    other way shares nothing with A, and no changes are drawn for it. Two options the same
    are refused as before.
  - *Decided (owner, 2026-12-25).* **An option covers at most a year**, from its first start to its
    last end, as its page draws every week of it; so does a plan. *As built:* between options there
    may be more: a fold of over 53 weeks gives its dates and draws no rows. An event's year, wherever a person
    gives it, is from 1900 to 2200, as in the picker (§9 rc17), and its time zone is an IANA name,
    never a bare offset. What is stored or followed from outside those years never costs a list the
    rest: it is left out, and its own page still opens.
  - **Drawn:** an option made like A is drawn as week rows of that option alone, its changes
    from A marked on the line channel (solid outline new, dashed and struck gone; below), with
    "N changes from A" listed above and "See A" to show A in its place. The list of its
    events, the sheet, stays the editor.
  - **Asked,** the identities are kept in the thread's plans, so the thread, the plan pages
    and the vote link draw an option made like A as "like A", with the same changes. That is
    `answers_id` naming A: what a plan is compared with (§10 *Plans*), worded "like A" for an
    option asked in the same question rather than "answers A".
  - **Two slices** (owner): A5a the names, the identities, "+ Like A" and the drawing; A5b the
    week-row editor (P4: pick up and put down, drag) behind an option's Edit.
- **One option of one event with one time, and nobody to ask,** is still an event, made at
  once.
  - *Decided (rc50; owner decisions 2026-11-17).* Nobody to ask is no addresses, nobody
    chosen and no group with anyone else in it. The read-back says it makes the event and
    tells nobody, and the button keeps its name; the event is made as the event form makes
    one, from the group if there is one, and the page after is the event's.
  - **Ask is the starting point.** Home and a group's page lose "Find a time (poll)" and
    "Start planning"; "New event" becomes a quieter "New repeating event", to the old form,
    until the Ask page has repeats (its "+" link, a later slice). The old pages' routes stay
    for links already out and drafts already started. The page and its button keep the one name, "Ask when" (owner: better than "Create").
- **Mixing kinds is allowed:** "a weekend away, or just a dinner?" is one question. This
  replaces the 2026-10-24 rule that a poll's options are all of one kind.
- **A four-step status line** on every page of a question: Draft, Asking, Decided, In
  calendars, with "nobody has been told" while it is a draft. It is a status, not tabs.
  - *Decided (rc50; owner decisions 2026-11-17).* **The pages:** the Ask page, the thread
    page, each plan page, the vote link and the shared link's page — a question started from
    the old plan form included.
  - **Draft** is an unsent question: nobody has been told. **Asking** is a question with
    options on the table and nothing chosen. **Decided** is a choice waiting its minute
    ("Choosing A — in about a minute · Undo"); a held action changes nothing anyone else sees,
    so only the person who pressed it sees Decided, and everyone else still sees Asking.
    **In calendars** is a choice that has run: the option is accepted and its events are
    written, so feeds and Google copies follow from them. Two yeses that agree an option are
    not held, so they go straight to In calendars.
  - A question whose options were all withdrawn shows "Withdrawn" in place of a step.
- **Fewer levers on the page.** Place, note and repeats are "+" links. Who can change it,
  verified answers and the time zone are under "More options".

**Two views of the same options.** Switching views changes how they are drawn, never what they
are.
- **Days:** the Monday-first month in whole weeks, with week numbers (rc15). For evenings and
  for stretches of days. New options take a start and length set once ("New ones are 19:00,
  2 h"); "All day" makes them whole days.
- **Hours:** four days at a time as an hour grid, for "lunch or dinner, and which day". Hour
  rows are at least 44 px. An option in a range not on screen stays in the list with a link
  to it.
- **Moving in time:** earlier and later, a strip of months that shows how many options each
  holds, and the month title to jump to a date. No question assumes the next few weeks.

**Three verbs, the same in both views.**
- **Tap empty time: add** an option there. A bar confirms it, with Undo.
- **Tap a thing: open its sheet.** A tap never removes anything.
- **Drag: stretch.** Dragging across empty days or hours makes a span; dragging an end resizes
  it. A drag that starts downwards scrolls the page, so a stretch across a week boundary is
  made in the sheet. Dragging is on trial: if it proves too quirky, it changes.
  - *As built (rc47).* The drag is a script of its own, `src/web/ask-drag.ts`, over the page
    the server draws. It keeps no state: when a drag ends on a different cell from where it
    started, it submits the form with an action naming the span, exactly as a button would,
    and the server checks and saves it like any other change and redraws the page. A drag
    that ends where it began is a tap, and does what a tap does. Without JavaScript nothing
    changes: tapping and the sheet do everything a drag does.
  - *Days view:* a drag along a week's row across empty days adds one option spanning those
    whole days, all day. Dragging an option's first or last day moves that end. The row lets
    the page scroll up and down, so a drag that starts downwards scrolls, as above.
  - *Hours view:* time runs down the page, so a drag down empty hours would fight scrolling
    and scrolling wins: empty hours are tapped, never dragged *(rc79: with a finger, held and
    then dragged)*. An option on screen shows a
    grip at its start and its end, and dragging a grip up or down moves that end by whole
    hours; the grip alone holds the drag, so the rest of the grid scrolls as before.
  - The same gestures with a mouse, a finger or a pen: no input gets a gesture another lacks.
- **The sheet is the editor.** It holds start, end, all day or a time, which option it is
  part of ("A, B, C or its own") and Remove. Every gesture is a shortcut for something the
  sheet can do, and the sheet shows the result. Without JavaScript the sheet is the plain form
  (rc15), and the Hours grid falls back to the list with date and time fields.
  - *(rc58)* An event can end after midnight: a tapped day whose length runs past it, an end
    grip dragged into the next day, an evening from a followed calendar. The sheet gives a
    time as one day with From and To, so a **To earlier than From is the next day**, as
    calendar apps read it, and the sheet says "(next day)" beside it. A To equal to From is a
    moment with no length. Saving the sheet keeps the end where it was; before rc58 it put
    the end back on the start's day, before the start.
- **"+ and" opens the sheet** for a new event already part of that option.
- **While a sheet is open, a tap outside only closes it.** It never also adds something.
- A second tap on a day no longer removes it, as the 2026-10-24 picker did: removing is in the
  sheet, with Undo.

**A minute to take it back** (owner, 2026-11-15: "let's do the email-hold right away"). An
action that sends mail to other people waits a minute before it happens. That covers asking
people, choosing an option, and reminders. Its button says it sends mail,
and once pressed the page shows "Choosing A — in about a minute · Undo".
- **The whole action waits, not only its mail.** Undoing a choice after its events were written,
  the other options replaced and calendars updated would be a second, riskier action. A held
  action changes nothing anyone else sees until it happens, so Undo just deletes it.
- **It is stored, not kept in a page.** Closing the tab doesn't cancel it. The person who
  pressed it sees it on the page and on home until it happens, and only they can undo it.
- **The scheduled pass runs it**, every minute on both targets: the Worker's cron
  (`* * * * *`) and the Node scheduler (§6). So it happens one to two minutes after the press.
  Running it is the same domain call the button makes today, with that button's checks made
  again when it runs. If something changed meanwhile, the checks refuse it and the person sees
  why, as for a stale form.
- **Undo is there exactly as long as undoing is possible** (owner, 2026-11-15). The pass takes
  an action by claiming it in one statement; from then on Undo is gone, and the page says
  "Sending…". The pass runs each minute, so the page says "in about a minute", never a
  countdown it can't keep. Undo pressed in the same moment the pass claimed it finds nothing to
  delete, and says "Too late — it was already sent", with what happened.
- **At most once.** Claiming deletes nothing but marks the row taken, in one guarded
  statement, so overlapping passes can't both run it. A crash after the claim loses the action
  rather than sending it twice.
- **What happened is shown to the person who pressed it**, on the page it was pressed from,
  for a day ("Emailed 4 vote links; 1 not sent: the daily mail limit was reached"). Then the
  purge pass removes the row (§10 *Privacy basics*: purge is the one delete path).
- **A pass with nothing held reads and writes nothing more** (§6 economics): one indexed read
  of what is due.
- **The first held action is "Email vote links"** (A0). The others — asking from the *Ask when*
  page, choosing, reminders, asking everyone to agree — are held as their slices reach them.
- **A yes that agrees it is not held** (owner, 2026-11-16). It is an answer, and answers are
  saved per tap; its button says before the tap that it agrees it and emails you both.
- **Mail not caused by a person** (sign-in links, the deletion email, receipts) is not held.

**Colour: one channel per kind of information.** Colour can carry one thing per screen, so
each kind of information has a channel of its own:

| What | Channel |
|---|---|
| Which option | Its letter and position. Letters are kept once given, even when one is removed |
| An answer | Fill: solid = yes, grey = if need be, empty = no, dashed = nothing yet |
| What changed | Line: solid outline = new, dashed and struck = gone |
| Busy time | Hatching |
| An action | The one brand colour, used for nothing else |
| Needs you | One attention colour, used for nothing else |

Hue goes to what the screen is about. On the Ask page it is the option. In week rows it is the
person (as P4). In the answers grid it is nothing, so the fill carries the result. Every colour
pair that must be told apart also differs in lightness. *(Amended by rc64: a yes is filled in
forest, in the answers grid too; see §10 One look.)*
- *Decided (rc50; owner decisions 2026-11-17).* **The brand colour is on actions only:** the
  main button and a pressed choice of view. What uses it today for anything else — a plan's
  status, the day picked, your own messages, a picked-up end, the confirm box — takes the
  neutral ink or a line instead.
- **One attention colour** marks what waits for you: an option you haven't answered, on its
  card and in the week rows' header, and a question on home that waits for your answer.
- **Busy time is hatching** in the neutral ink, on the week rows' days and in the picker,
  replacing the dot; what it says to a screen reader is unchanged.

**Answering.**
- One card per option, three buttons of at least 48 px each, and what the others said under
  each.
- **Each tap is saved at once** and says "Saved". The send step that rc33 kept for two or
  more times goes.
- **Tapping your current answer again takes it back** to not answered, with Undo. No
  `plan_vote` row means not answered.
- **When a tap would decide** — two people, and your yes agrees it (rc26) — the button says
  so before you tap ("Yes, and agree it"), and a line under it says it emails you both.
- An option still waiting for your answer is marked with the attention colour.

**Where it stands: the answers grid.** People down the side, options across, each cell filled
as above. A "can come" count is under each option, and the leading option has the strongest
outline. Those who haven't answered are listed, not hidden.
- With many people (about 15 and up) the grid folds to one bar per option in the same fills;
  tapping an option shows the names.
- The one main button chooses the leading option, by letter ("Choose A · Thu 19 Nov,
  19:00") and says that it emails everyone. It is held a minute with Undo, and runs as
  accepting does today, with its checks made again. Reminding the people who haven't answered
  says it sends mail.

**The result email** (owner, 2026-11-16). Whenever an option is agreed — chosen by the
organizer, or agreed by two people's yeses — everyone the accepted events go to is emailed,
`BUSY` members included, except whoever opted out (§10 rc24; the one mail seam drops them).
Two people who just agreed are emailed too: one more layer of paper trail.
- It says who chose what and when — "dm chose A · Thu 19 Nov, 19:00 for Pizza at ours", or
  "You and lea agreed …" — with the place, and that it is now in their WhenDoWe events and
  calendar. Each copy is at its reader's tier: a `BUSY` member reads only the time.
- A person who has signed in gets a link to the event. One who never has gets none: the page
  would only ask them to sign in.
- It is mail someone caused, `from` the organizer (or the one whose yes agreed it), through
  the thread's group if any (rc24), and it counts against that person's share of the cap
  (rc37). One that can't be sent is reported to the chooser beside what happened, never
  retried.

**The people picker.** One component for questions, events and groups.
- **Chips:** each person or group is a chip, and a group chip names its members.
- **Paste many:** several addresses pasted at once become chips. A malformed one is marked in
  place.
- **Suggestions come from people you already know:** anyone who shares a group, event or
  thread with you, shown by the handle they use there, with the place named (§10 *Privacy
  basics*: never an address unless they show it there). They can be filtered by group. At
  community scale this pool is expected to need narrowing; that is decided when it does.
- **Tap a chip for that person's levers:** edit tier, visibility, asked to agree. They are no
  longer three dropdowns under every address.
- *As built (rc48; owner decisions 2026-11-16).* One component, `src/web/people-picker.ts`,
  on all three pages at once: the Ask page, the new-event form (and an event's "Add someone"),
  and a group's invite form.
  - *Chips are form fields.* Each chip is hidden inputs in the page's own form, and adding
    or removing one is a button that posts it. On the Ask page that saves, as every button
    does. On the new-event form nothing is saved: the form comes back with its chips, as a
    refused form already comes back with what was typed. It works without JavaScript.
  - *Tapping a chip opens it in place* (a disclosure, not a sheet over the page): its levers
    and Remove. An event's chip has all three levers; a group invite's has its default edit
    tier and visibility (rc15); a question's has none, since everyone asked sees what it
    says (rc26), so it shows where the person came from and Remove.
  - *Paste many:* one field takes addresses separated by spaces, commas or new lines. Each
    becomes a chip. A malformed one stays as a chip, marked, so it can be fixed or removed,
    and the form sends nothing while any chip is marked. The limits stay those of each form
    (rc38).
  - *Suggestions* come from `src/people/known.ts`: everyone you share a group, an event you
    take part in or a thread with now, not yourself and not anyone already chosen. One row
    per person, under the handle they use in the place you most recently shared, with the
    places named ("lea · Family, Pizza night"; rc82: only those where they use that handle). Buttons
    filter them by group. An address is shown only where that person shows it (rc21). Choosing one
    puts their person id in the form, never their address, and the server checks again when the form
    is sent that you still share somewhere with them, so no other person's id works. An opt-out
    still refuses when the form is sent (rc24), as it does for a typed address.
  - *Groups:* a question or event keeps at most the one group it was started from (rc27),
    shown as a chip naming its members. Choosing another group adds its members as person
    chips, each saying which group it came from.
  - *Ask from a group:* a group's page has "Ask when", which starts a question asked of
    that group.

**What the model needs.**
- **A draft question with several options** (settled for A2, 2026-11-16). Today a person has
  one draft plan per thread (`plan_one_draft`), and a poll has no draft step. An unsent
  question is therefore kept apart from plans, in a table of its own, so nothing about how
  plans work changes and the migration only adds:
```sql
CREATE TABLE ask_draft (                    -- rc46: an Ask when question nobody has been asked yet
    id          text PRIMARY KEY,           -- UUIDv7
    author_id   text NOT NULL REFERENCES person(id),
    group_id    text REFERENCES person_group(id),  -- the group it is asked of, if any (rc27)
    body        text NOT NULL,              -- JSON: title, place, note, tzid, the options (each
                                            -- with its events, in order, lettered by position),
                                            -- the people named by address; zod-checked on read
    created_at  text NOT NULL,
    updated_at  text NOT NULL               -- every save; what "untouched" counts from
);
CREATE INDEX ask_draft_author ON ask_draft (author_id, updated_at);
```
  - Each change on the page is one save of the whole body, and says "Saved".
  - **Asking** turns it into a thread and its options into plans on the table in one question,
    as a poll is made today (§10 *Polls are one-event plans*), then deletes the draft — in one
    batch, so a question is never both asked and still a draft.
  - **Unsent drafts are listed on home**, so a forgotten one is found again.
  - **A draft untouched for 90 days is removed** by the purge pass (owner to confirm the
    period). Deleting an account removes its drafts; the export includes them.
  - A draft is only ever its author's: no one else can see it, by any link.
- **Held actions** need a table of their own. It is the first slice (A0), with its migration
  first:
```sql
CREATE TABLE held_action (                  -- rc46: an action that mails people, waiting a minute
    id         text PRIMARY KEY,            -- UUIDv7
    actor_id   text NOT NULL REFERENCES person(id),  -- who pressed it; only they see or undo it
    thread_id  text REFERENCES plan_thread(id),      -- what it acts on, where it is shown
    kind       text NOT NULL,               -- vote_links | choose; checked by the app (zod) when read
    args       text NOT NULL DEFAULT '{}',  -- JSON, parsed per kind with zod when it runs
    due_at     text NOT NULL,               -- pressed + 60 s
    taken_at   text,                        -- claimed by a pass: Undo is gone from here on
    outcome    text,                        -- what happened, shown to the actor for a day
    created_at text NOT NULL
);
CREATE INDEX held_action_due ON held_action (due_at) WHERE taken_at IS NULL;
```
  The kind is not a CHECK in the table (rc46, 2026-11-16): SQLite can't change a CHECK in
  place, so each new kind would rebuild the table. Migration 0041 rebuilds it once without
  it, copying every row — allowed by §16's second exception, for transient tables only; the
  app parses the kind on every read, and refuses one it doesn't know.
  Leaving a thread and deleting an account remove their own held actions with the rest of
  their rows (§10 *Privacy basics*).
- **Taking an answer back** is deleting your own `plan_vote` row, by the same rules as
  answering. In a verified question it is mailed a receipt like any answer (rc42).
- **Nothing else changes in the schema:** mixed options, several events in an option and the
  two views are already plans, `plan_event` rows and drawing.

### Mail that stops (rc51 — said, where silence would hide it)

rc24 made an opt-out silent: whoever caused the mail is never told, and adding the address again
says only "couldn't add this address". Most of the time that is right — someone tired of an
organizer owes them no explanation. It is wrong in one place: two people settling something in a
verified event or thread (rc42), where one of them stops the other's email and the other keeps
sending into nothing while the record says "sent on the 3rd · not answered". There, "they don't
want my email" is part of what happened, and the record is what the two of them are relying on.
Owner decisions, 2026-11-18.

- **Where it is said.** In an event or a thread that is verified and has **exactly two people**
  on it — counted at the moment anything is recorded or shown, so a third person joining stops it
  and the third leaving brings it back. Everywhere else rc24 is unchanged and an opt-out stays
  silent. No capability of its own: verifying needs `verify` (rc43), so this is where `verify`
  already is. Being told, warned, and taking it back are never gated (rc43, participating).
- **What counts as stopped.** An opt-out (rc24), of any scope, that drops mail the other person
  causes about this event or thread — the same test the mail wrapper makes, asked of the
  event's or thread's group and the other person. **The scope is never shown**: not whether it
  was everyone, the group or the person, only that "Ann isn't receiving email about this".
- **The history records it**, to everyone who sees its people, like `receipt_unsent` (rc42):
  - "Ann stopped emails about this · 18 Nov", when an opt-out or a change of one takes Ann from
    receiving this mail to not; "Ann gets emails about this again · 20 Nov" when it goes back.
    Only changes are recorded: a second opt-out that covers the same mail adds nothing, and
    undoing one of two leaves her stopped.
  - Each email the other person caused that didn't go out: "An answer link to Ann didn't go out:
    she isn't receiving email about this." The message's cause (rc24's *from a person, through a
    group, why*) gains what it is *about* — an event or a thread — so the wrapper, which already
    drops it, records it.
  - Entries stay when a third person joins; nothing new is recorded while there are three.
- **What the other person sees.** On Ann's name, wherever the people are listed: "Ann isn't
  receiving email about this", and where she chose links (below), "… and asked for the link
  instead". Resending by mail is not offered for her. In its place **Copy link** — the event's or
  thread's own address, with no token in it. Opening it needs signing in as Ann: signed out, it
  offers the sign-in page and comes back to the event after; signed in as someone else, it says
  whose it is, with the account switch (rc18). An answer given that way is a signed-in answer
  (`session`), so verifying holds — copied answer links stay refused (rc42). A sign-in link is
  mail her address asks for itself, which no opt-out stops (rc24).
- **Ann is told first.** The opt-out page (rc24), before its buttons, when the choice would stop
  mail in a verified event or thread of two that she is on: "In a verified plan with only one
  other person, they'll see in its history that you stopped these emails, and when." When the
  email's own sender is that other person, it names them. It lists no other names or titles: the
  page opens from a link in an email, which may have been forwarded.
  - A second button there: **"Stop emails — {name} can send me the link"**. It is the same
    opt-out, recorded as preferring links, which changes only what the other person reads.
- **Taking it back.** From the account page's list (rc24), and from the opt-out page of any email
  still within its 90 days, which now says "You've stopped these emails" and offers **Start them
  again**. Taking it back is recorded as above. Someone holding a forwarded email can do this too;
  the worst it does is send Ann's own mail to Ann's own inbox.
- **Sign-in comes back to the page.** Today it lands on home. The sign-in form takes a `next`
  path — a path on this instance only (it starts with one `/`, never `//` or a scheme); anything
  else is home — kept with the login token rather than in the emailed link, and used when the
  link is redeemed. Google sign-in carries it in its encrypted flow cookie (§13). For every page
  that asks someone to sign in, not only this one.
- **Erasure.** Rows go with their event or thread, and with the person they are about (rc21).
  Erasing the other person leaves them as "a former member", as everything else does.
- **Slices, one PR each:** (1) the trail — the table, the changes on opting out and taking it
  back, what a message is about, the unsent lines and the history (migration first); (2) the
  opt-out page — the warning, "can send me the link", Start them again; (3) the line on the name,
  Copy link, and sign-in's `next` (migration first).
- **Verified (§9):**
  - a property over sequences of opt-outs, undos, joins and leaves on a verified event: while
    there are two, the stopped/again entries alternate and match whether the wrapper would drop
    the other person's mail; with three, or unverified, nothing is recorded;
  - contract: the pages read the same for each scope; a dropped email in a verified event of two
    is one row, and elsewhere none; Copy link carries no token; an answer after signing in from it
    is `session`;
  - routes: `next` refuses `//host`, schemes and anything not a path, and lands on home.

```sql
-- rc51, additive (§16).
ALTER TABLE mail_suppression ADD prefers_links integer NOT NULL DEFAULT 0;
ALTER TABLE login_token      ADD next_path     text;     -- a local path, checked when written and read
CREATE TABLE mail_trail (         -- only in a verified event or thread of two
    id                 text PRIMARY KEY,
    canonical_event_id text REFERENCES canonical_event(id) ON DELETE CASCADE,
    thread_id          text REFERENCES plan_thread(id) ON DELETE CASCADE,   -- exactly one
    person_id          text NOT NULL REFERENCES person(id) ON DELETE CASCADE, -- whose email
    kind               text NOT NULL,   -- stopped | stopped_links | again | unsent
    what               text,            -- unsent: invite | answer_link | vote_link | request | …
    caused_by          text REFERENCES person(id) ON DELETE SET NULL,       -- unsent: whose mail
    created_at         text NOT NULL
);
```

---

### Following calendars (rc56 — what's on, beside what you're in)

Some calendars aren't yours to agree on: a dance school's classes and socials, a venue's
programme, a club's fixtures. Following one shows what's on beside what you're in, so "I have a
free evening, what should I do?" has an answer that isn't scrolling an events feed. The core
stays agreeing on a date (rc25): a followed event is something you may go to, and going with
others is an ordinary Ask. Owner decisions, 2026-11-21.

- **What can be followed: an iCal link** (`webcal:`, or `https:` serving `text/calendar`). A
  Google Calendar embed or share link is turned into its public iCal address — the `src` or
  `cid` it names, `https://calendar.google.com/calendar/ical/<id>/public/basic.ics` — so the dance
  school's embed page works as pasted. Nothing is signed in to read it: only public calendars
  *(rc82: or a private address, followed just for yourself)*.
  Pages without a calendar (event listings, forums) are a later layer on the same model — events
  pulled out of the page, marked as less certain — and are not in this slice.
- **Who follows.** You follow a calendar for yourself, and a group's organizers can follow one
  for the group, which every member then sees. Each followed calendar has a name (the
  calendar's own, changeable) and a colour of its own, never an option's letter colour (rc46).
  A link is fetched once however many follow it.
- **Never yours unless you go.** A followed event is not an event of yours: it is not in your
  Google calendar or your feeds, it doesn't count as busy, and nobody is asked anything about
  it. It is shown as what it is — from the calendar it came from, with that calendar's link.
- **What's on when you're free** *(rc58, in place of rc56's evenings; owner, 2026-11-22: "I
  don't want to over-focus on evenings")*. A page of what's on in the next two weeks, from the
  calendars you and your groups follow, by day, today first, at whatever time it is. No
  window to set, so no zone to keep:
  - What overlaps anything of yours, an event you're in or your busy time (rc41), is left
    out. **Show what clashes** shows those too, dimmed, each saying "You have something then".
    It is a link, so it works without JavaScript.
  - An overlap is between instants, so it needs no zone. Days and times are drawn in the
    calendar's own zone, as it lists them. An all-day event is days, not instants: it clashes
    with a whole day of yours and nothing shorter. A timed one clashes with a whole day of yours
    on its own date. A time a feed gives with no zone at all is read as UTC.
  - Cancelled events aren't shown. A calendar you and a group both follow lists each event once,
    in your own follow's colour.
  - *Google's busy times:* the page never waits for Google (rc41). It is drawn with your
    WhenDoWe events. Its script then asks `GET /busy` and takes out what overlaps Google's busy
    times, or marks it when clashes are shown. A line says it did. Without JavaScript, a line
    says Google's busy times aren't counted.
  - A followed event is shown only to someone who follows its calendar, themselves or through a
    group. To anyone else it is not found.

  A followed event's sheet is a page of its own: its title, time, place, description and link
  (a link only if it is `https:` or `http:`), and its calendar's name. It offers:
  - **Going** — it becomes an ordinary event of yours, just you, linked to where it came from.
    It reaches your calendar and feed like any other event of yours. While you haven't changed
    it yourself, it follows its source: a moved time moves it, and a cancelled source says so on
    it (never deleting it: it's yours now). Once you edit it, it is only yours.
    *(rc59, before F3)* How:
    - Going makes one scheduled event, yours alone, nobody asked, with the followed event's
      title, place, description and time. One occurrence of a series is one event, not a
      series. It is a POST from the sheet. Afterwards the sheet says "You're going" and links to
      your event instead of offering Going again. Two taps at once make one event:
      `(owner_id, followed_from)` is unique.
    - *Following its source* is everything Going copied, not only the time: a fetch that changes
      the followed event changes yours the same way, as an edit would. It goes through the same
      optimistic edit, so your calendar, feed and Google copy follow too.
    - *Changed by you* is any revision of yours: an edit here or in Google (rc53), cancelling it,
      anything that bumps its revision. `followed_until` holds the revision the source last
      wrote. The event follows while its revision is still that one, and never again once it
      isn't. Nothing else is stored.
    - The history shows a change from the source as "changed it in <calendar>", with the
      calendar's name as you follow it. It is a `change_log` row with source `inbound_sync`,
      taken in from outside as an edit made in Google is (rc53), and actor `calendar:<id>`, so
      `change_log`'s CHECK stays as it is. A calendar nobody follows any more is "its calendar".
    - A cancelled source changes nothing on your event. While you follow its calendar, your
      event's page says "<calendar> cancelled this. It's still yours: cancel or delete it if
      you're not going." An event that simply drops out of the feed says nothing: it may only
      have ended.
    - Stopping following a calendar keeps the events you went to and stops them following.
      Following it again later doesn't pick them up again.
    - On What's on, an event you're going to is shown, never left out as a clash with itself. It
      says "You're going" and links to your event. The page's script leaves it alone too, since
      your Google copy of it is one of Google's busy times.
    - Built in two slices: (a) Going, the sheet and What's on, with the migration; (b) following
      the source: the fetch's changes, the history line and the cancelled note.
  - **Invite people** — Ask (rc46) with that time as its one option and the event's title,
    place and link filled in, so "who's coming to Thursday's social?" is one step.
- **Fetching a link someone typed is the risk** (SSRF): `https:` only (`webcal:` is read as
  `https:`), the address resolved and refused if it is private, loopback or link-local, at most
  2 MB and 10 seconds, at most 3 redirects each checked the same way, and nothing sent but a
  plain GET with no cookies or credentials. What comes back is data (§13): escaped everywhere,
  and its series expanded by the same recurrence code as everything else (`recurrence.ts`); a
  feed that doesn't parse is shown as "couldn't read this calendar", never half-applied.
  - *(rc57, as built)* Where the address is checked is the deployment's: on Node, in the DNS
    lookup the connection itself uses, so the name can't answer differently a moment later; a
    Worker has no resolver, so it asks DNS over HTTPS and refuses the same ranges.
  - *(rc57)* A feed's rule is read into the recurrence subset where it means the same: `WKST`
    is dropped when it can't change a date (one `BYDAY`, or `INTERVAL=1`), and a UTC `UNTIL`
    becomes the series' own wall clock. One event the code can't read (a rule outside the
    subset, say) is left out, and the calendar says how many were (`followed_calendar.left_out`);
    only a feed with nothing readable is "couldn't read". Every rule in the dance school's
    calendar (1,245 events) is weekly with one `BYDAY`, so all of it fits.
- **How often.** Each followed link is fetched every 6 hours, in a turn worked out from its id
  as the Google backstop is (rc53), and only while someone follows it; with the `ETag` and
  `Last-Modified` it last gave, so an unchanged calendar costs a request and writes nothing
  (§6). One turn a week leaves those two out and reads the calendar whole: "unchanged" is about
  the file, and a calendar nobody edits would otherwise never show the months that have come into
  reach since it was read. The same events again still write nothing. *(rc57)* Google's public
  calendars send neither, and a 600 kB body each time, so what a
  fetch brings is compared with what is kept and only a difference is written; `fetched_at` is
  when that last happened. Following a link fetches it at once. Events more than 60 days ahead
  *(rc76: 366)* or already past are not kept.
- **Retention.** A followed calendar's events are a cache: kept while it is followed, deleted
  when nobody follows it any more, and never in an export as yours. An event you went to is
  yours, under your retention (rc23).
- **Slices, one PR each:** (1) following an iCal link, for you and for a group — the tables, the
  safe fetch and its schedule, the Google link turned into its iCal address (migration first);
  (2) what's on when you're free (rc58), with the sheet and Invite people; (3) Going, and following the source until
  you change it.

```sql
-- rc56, additive (§16).
CREATE TABLE followed_calendar (            -- one row per link, however many follow it
    id            text PRIMARY KEY,
    url           text NOT NULL UNIQUE,      -- normalised https: address
    name          text,                      -- the calendar's own (X-WR-CALNAME)
    etag          text,
    last_modified text,
    fetched_at    text,
    status        text NOT NULL DEFAULT 'ok', -- ok | unreadable | refused
    left_out      integer NOT NULL DEFAULT 0, -- (rc57) events in the last fetch it couldn't read
    created_at    text NOT NULL
);
CREATE TABLE calendar_follow (              -- who follows it: a person, or a group
    id          text PRIMARY KEY,
    calendar_id text NOT NULL REFERENCES followed_calendar(id) ON DELETE CASCADE,
    person_id   text REFERENCES person(id) ON DELETE CASCADE,
    group_id    text REFERENCES person_group(id) ON DELETE CASCADE,  -- exactly one of the two
    name        text,                        -- what this follower calls it
    colour      text NOT NULL,
    created_at  text NOT NULL
);
CREATE TABLE followed_event (               -- the cache: replaced on each changed fetch
    calendar_id text NOT NULL REFERENCES followed_calendar(id) ON DELETE CASCADE,
    uid         text NOT NULL,               -- the feed's UID (and RECURRENCE-ID, if any)
    title       text NOT NULL,
    location    text,
    description text,
    url         text,
    start_local text NOT NULL, end_local text NOT NULL, tzid text, all_day integer NOT NULL,
    status      text NOT NULL,               -- confirmed | cancelled
    PRIMARY KEY (calendar_id, uid)
);
ALTER TABLE canonical_event ADD followed_from text;  -- calendar_id + uid it was gone to from
ALTER TABLE canonical_event ADD followed_until text; -- the revision after which it is only yours
-- rc59, additive: one event per person per followed event; "<calendar_id>/<uid>", the
-- calendar's id first (a UUID, no "/"), as a UID may hold "/". followed_until holds a number.
CREATE UNIQUE INDEX canonical_event_followed_uq ON canonical_event (owner_id, followed_from)
    WHERE followed_from IS NOT NULL;
```

### Running without email (rc60 — a self-hosted instance, useful out of the box)

A friend who runs `docker compose up` on a workstation, a VPS or a home server should be greeted
by something they can use, with no mail provider to set up first. Today they meet a dead end: mail
defaults to `disabled`, sign-in is "Email me a sign-in link", and the published image is private.
rc60 makes an instance with no mail a first-class mode: **every link that would have been emailed
is shown to someone who copies it into a chat instead.** There are no passwords: a forgotten one
needs a reset, and without mail a reset is someone handing out a link anyway, so that path has to
exist whatever else does, and a password would be a second way in beside it with its own attack
surface (and a hash that costs more CPU than a free Worker gives a request, §6). Passkeys remain
the next step up (rc42 *What it does not do*). Owner decisions, 2026-11-27.

- **An instance with no mail.** `MAIL_PROVIDER=disabled` — still the default — stops meaning "every
  send fails" and starts meaning "this instance sends no email". Nothing is queued, nothing is
  retried and nothing says it failed: there was nothing to send. Each kind of mail becomes:

  | Mail | Without mail |
  |---|---|
  | a sign-in link you ask for | not offered: the sign-in page lists the ways in (below) |
  | a group invite | made as now (rc42: it signs in only someone who never signed in, for 7 days) and shown once to the inviter as **Copy invite link** |
  | an answer link (events) or a vote link (threads) | **Copy link** in place of Email, as rc36 already offers beside it; the Ask page's held "Email vote links" becomes the thread's list of people, each with Copy link |
  | results, changes, proposals, put-backs, reconnect | not sent; the pages already show each of them |
  | the deletion email (rc22) | not sent: the 7-day wait, which the account page can cancel, is the only path |
  | receipts on a verified event or thread (rc42) | — verifying is unavailable (below) |

  - **Verifying needs email.** A receipt in the person's own inbox is what makes a verified answer
    worth relying on (rc42), so on an instance without mail every place verifying is turned on
    shows disabled with the line "Verifying needs email, which this instance doesn't send", as a
    missing capability does (rc43). Nothing is verified there to begin with.
  - **Opt-outs and the mail caps (rc24, rc21, rc37)** have nothing to act on and are left as they
    are: no page links to an opt-out, and no slot is ever reserved.
- **The ways in.** With mail off, sign-in is by link and every link is single-use:
  1. **The setup link** — the first owner only (below).
  2. **A group invite**, copied by whoever invited you: anyone in a group may invite, as by email.
  3. **"Sign in on another device"** on the account page: a POST that makes a sign-in link for
     the account it is pressed in, shown once, valid 15 minutes like an emailed one. The page says
     "Anyone with this link can sign in as you until it's used". A QR code is later: it needs a
     dependency or hand-written encoder, and a link pastes into a chat to yourself just as well.
  4. **`sign-in-link <address>`** from a shell in the container — for an existing account that
     has lost every device, the operator's included. 15 minutes, single-use.
  5. **Sign in with Google**, if the instance has configured it (rc20). Unchanged.

  The sign-in page, with mail off, says "This instance doesn't send email" and lists 2, 3 and 4
  in words a friend can act on: ask whoever invited you for a new link; or open *Sign in on another
  device* where you are signed in; or ask whoever runs this instance.
- **The first owner: a setup link from a shell, never from the log.** Tokens are never logged
  (§13/§14): container logs reach log viewers and shippers, and anyone reading them could claim
  the instance. So:
  - **While the instance has no operator**, every page a signed-out visitor opens says "This
    instance has no owner yet", and the server logs one line at start-up, with no token in it:
    `No owner yet. For your setup link, run: docker compose exec whendowe setup-link`.
  - **`setup-link`** prints the link to the terminal that ran it, nowhere else. Being able to run
    a command in the container is the proof of being the one who runs it.
    - Valid **30 minutes**, single-use, only the SHA-256 stored (§13). Running it again makes a
      new one and the old one stops working.
    - **Refused once there is an operator**, saying so; from then on `sign-in-link` is the shell's
      only door, and it opens only existing accounts. An instance with `OPERATOR_EMAILS` set is
      never without one, so the hosted instance never offers setup.
  - **The link's page** (GET renders, POST acts): your name, the address you're known by, and
    **Make me the owner**. The POST, in one batch (§6), consumes the token only if it is unexpired
    and unused *and* no operator exists, creates the person, makes them an operator and signs them
    in (`session.via = 'setup'`). Two tabs racing it get one owner.
  - **The address check.** The page compares the address it was opened at with `PUBLIC_BASE_URL`,
    from which every link is built (never from the request's Host, §13). If they differ it says
    so, and shows the line to set in the compose file; links copied before that would point to the
    wrong place. It does not refuse: `localhost` while trying it out is the common case.
  - **`SETUP_LINK_FILE`** (opt-in, unset by default): also write the link to that file, mode 600,
    for setups where running a command in the container is awkward (a NAS panel). The file is
    deleted when the link is used or replaced.
- **Operators from the database too.** rc43 names operators only in `OPERATOR_EMAILS`. An instance
  also keeps an operator list in a table; the operator page shows both, can add and remove
  database operators by address (logged like a grant), and never removes the last one. Anyone in
  either list is an operator.
- **An address is still who you are.** People are still keyed by address (§10 *People, groups & participation*), whoever
  typed it — yourself on the setup page, an inviter in an invite. On an instance without mail
  nobody checked that the address is yours, so: **turning mail or Google sign-in on later** makes
  an address a way in; the operator page says that before either is configured, and that each
  account's address should be checked with its person first. Accounts without any address are a
  later rc, if friends ask for them: they touch how people are found everywhere.
- **Copied sign-in links and who they sign in.** An invite copied into a chat can be opened by
  anyone who can read that chat, as an email can by anyone who reads the inbox (rc42). What limits
  it: a group invite signs in only someone who never signed in; every link works once; and a used
  link's page says when it was used, so a friend whose link was taken finds out and asks again.
  `session.via` records how each session was made (`invite`, `device`, `console`, `setup`), for
  the account page's list of where you're signed in.
- **Out of the box.** What a friend does:
  ```
  curl -O https://raw.githubusercontent.com/whendowe/whendowe/v0.1.0/deploy/node/docker-compose.yml
  docker compose up -d
  docker compose exec whendowe setup-link
  ```
  - **The published image is public**, and the compose file names a release tag. Making the
    package public and cutting the first `v*` tag are the owner's, not a slice.
  - **The compose file runs the image** and keeps the data in a volume; building from source moves
    to a second file for development (`compose.dev.yml`). `PUBLIC_BASE_URL` is in it, set to
    `http://localhost:8080`, with a comment on when to change it.
  - **The encryption key makes itself.** Calendar feeds need
    `TOKEN_ENCRYPTION_KEY` (rc34). Unset on Node, the server generates one on first start into
    `KEY_FILE` (default `/keys/token-key`, mode 600) and reads it on every start after. It is a
    **separate volume** from the database's, so a copy of the database — a backup, or litestream
    later — never holds the safe and its combination together (§13). The page for feeds says,
    once, that losing that volume makes existing feed links stop working. On Cloudflare the key is
    still a secret; nothing is generated there.
  - **The container runs as an unprivileged user**, not root.
  - Google stays optional: without its settings, nothing on any page offers it (as now).
- **What it is not.** Not open sign-up: with no mail, nobody can make an account without a link
  from someone already in. Not multi-tenant (§16). Mail can be configured later and every rule
  above returns to email; nothing made without mail needs migrating.
- **Slices, one PR each:**
  1. **Setup** — the setup token and database operators (migration first), `setup-link` and
     `sign-in-link`, the setup page and the start-up line, the address check, `SETUP_LINK_FILE`.
  2. **Links instead of mail** — the no-mail mode at every send in the table above, Copy invite
     link, verifying unavailable, the sign-in page's ways in.
  3. **Sign in on another device**, and the account page's list of sessions by how they were made.
  4. **Out of the box** — the generated key and its volume, the image-only compose file and
     `compose.dev.yml`, the unprivileged user, the README's three lines.
- **Verified (§9):**
  - contract: a setup token works once, within 30 minutes, and only while there is no operator —
    two claims at once make one owner; `setup-link` refuses with an operator and with
    `OPERATOR_EMAILS`; `sign-in-link` signs in only an existing account; the last operator can't
    be removed;
  - routes, with mail off: no route sends or reserves a slot; every row of the table shows its
    link or its line; verifying's controls are disabled and their POSTs refused; the sign-in page
    has no email form; a used link's page says when;
  - logs: no start-up or request line contains a token (a test reads what the server logged);
  - the Node image: first start writes the key file, the second reads the same key; the
    container's user is not root.

```sql
-- rc60, additive (§16).
CREATE TABLE setup_token (          -- at most one live: making one deletes the others
    id          text PRIMARY KEY,
    token_hash  text NOT NULL UNIQUE,
    expires_at  text NOT NULL,
    consumed_at text,
    created_at  text NOT NULL
);
CREATE TABLE instance_operator (    -- beside OPERATOR_EMAILS (rc43); either makes an operator
    person_id  text PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
    added_at   text NOT NULL,
    added_by   text REFERENCES person(id) ON DELETE SET NULL   -- null: the setup link
);
ALTER TABLE login_token ADD via text;   -- null: mailed · device · console
-- session.via (rc42) gains device | console | setup; it is free text, so no CHECK changes.
```

### Saving an event from a page (rc61 — Add to WhenDoWe)

Most of what's on isn't in a calendar anyone publishes: it is one Facebook event, one Meetup, one
gig on a venue's page. rc56 follows calendars and left "pages without a calendar" for later. rc61
is that later, one event at a time: **a bookmarklet, "Add to WhenDoWe", pressed on the page you
are reading, saves its event to What's on**, as a maybe beside what you follow. Owner decisions,
2026-11-30 (owner: "I already use wallabag with its thing").

- **Your browser reads the page, never the server.** The instance does not fetch the page, for
  two reasons:
  - **Facebook refuses it, technically and contractually.** It shows a login wall or an empty
    script shell to a server, and its terms forbid automated collection without permission.
    The bookmarklet reads only the page the person has open, signed in as themselves, when they
    press it: it is that person copying their own screen. The same holds for any site.
  - **No SSRF.** A link typed in is not fetched (rc56 *Fetching a link someone typed is the
    risk*), because nothing is fetched at all.
- **What it reads, in order; the first that gives a start time wins:**
  1. **schema.org `Event` data** in the page's `application/ld+json` scripts: `name`,
     `startDate`, `endDate`, `location` (its `name` and `address`), `description` and `url`.
     Meetup, Eventbrite and many venue sites carry it.
  2. **Facebook's own page data:** the start and end instants and the place name, from the data
     its scripts embed in the page. This reader is the brittle one: Facebook changes its pages
     without notice. When it stops working, the next reader still fills in the title and the
     link, and the person types the time.
  3. **Open Graph tags** (`og:title`, `og:description`, `og:url`) or the page's own title, and
     the address it was read at. These have no time.
  *(rc84: and the picture, loaded by the browser on that page, never by the server.)*

  Whatever it reads, it is a suggestion, shown in a form the person checks before anything is
  saved. Nothing is saved by the press alone.
- **How it reaches the instance.** The bookmarklet opens `GET /save` on the instance in a new
  tab, with what it read in the query string. Opening a tab is a navigation the page's own CSP
  doesn't govern, where posting from Facebook's page would be.
  - `GET /save` renders and changes nothing (§13): a form with the title, day, start and end,
    place, description and link filled in, and **Save to What's on**, a POST with the CSRF token
    (rc18). Signed out, the page asks you to sign in, then to press the bookmarklet again.
  - Each field is capped before it goes in the query string (the title at 200 characters, the
    description at 1,000), so the address stays short enough for every browser.
  - A time the page gave as an instant is shown in the browser's zone, which the bookmarklet
    sends with it, and saved in that zone, as an event made on the Ask page is. A start with no
    end gets an end two hours later, shown in the form like any other field. A date with no
    time is all day.
  - The query string carries the event's details into the browser's history. It is never
    logged (§13/§14) and the page sends `Referrer-Policy: no-referrer`.
- **A saved event is a maybe in What's on.** It is yours alone, not a group's, in What's on
  beside what you follow, with "Saved" for its calendar's name, its own colour and the site's
  host ("from facebook.com"). Like a followed event (rc56 *Never yours unless you go*) it is
  not in your calendar or feeds, isn't busy, and asks nobody anything. *(rc78: New event can make
  one too, typed instead of read from a page.)* Its sheet is the
  followed event's sheet, with **Remove** as well:
  - **Going** makes it an ordinary event of yours, as for a followed event (rc59), and removes
    the saved one in the same batch. There is no source to follow afterwards: nothing ever
    fetched it. A second tap finds nothing to remove and says the event is yours already.
  - **Invite people** starts an Ask (rc46) with its time as the one option and its title,
    place and link filled in.
  - Saving the same page with the same start time again updates the saved event instead of
    making a second.
- **What is read is data** (§13): checked by zod at the POST like every form, the link kept
  only if it is `https:` or `http:`, and escaped everywhere it is drawn.
- **Getting the bookmarklet.** What's on has an "Add to WhenDoWe" link to drag to the
  bookmarks bar, with one line on how. Its script names the instance by `PUBLIC_BASE_URL`,
  never by the request's Host (§13). The script is written in TypeScript like the page scripts
  and checked by the gate. The browser tier runs it against fixture pages: one with
  schema.org data, one shaped like Facebook's, one with Open Graph tags only, and one with
  nothing. It never runs against Facebook itself.
  - On a phone, where bookmarklets are awkward, a share target is a later slice: sharing a
    page to WhenDoWe gives only its title and link, which `GET /save` already accepts.
- **Retention.** A saved event is yours: it is in your export and goes with your account. It
  is removed once it has ended, by the purge pipeline (rc21), as a followed event drops out of
  the cache.
- **Slices, one PR each:** V1 the table, `GET /save` and its POST, saved events in What's on
  and their sheet (Going, Invite people, Remove), the export and the purge (migration first);
  V2 the bookmarklet, its readers, its fixtures and the link to drag on What's on.

```sql
-- rc61, additive (§16).
CREATE TABLE saved_event (                -- an event saved from a page; yours, a maybe in What's on
    id          text PRIMARY KEY,
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    title       text NOT NULL,
    location    text,
    description text,
    url         text,                      -- the page it was saved from: https: or http: only
    start_local text NOT NULL, end_local text NOT NULL, tzid text, all_day integer NOT NULL,
    created_at  text NOT NULL
);
-- Saving the same page at the same start again updates the row (above).
CREATE UNIQUE INDEX saved_event_page_uq ON saved_event (person_id, url, start_local)
    WHERE url IS NOT NULL;
```

### One list, and fewer steps (rc62 — the flow from asking to going)

The owner walked the main flows on a fresh instance with no mail (2026-11-30: "focus on UX, smooth
user flow"). The bugs went in a fix PR (#109). What is left is shape, not bugs: what you're in, what
you're asking, and what's on live on three pages (home, Plans, What's on), each with its own list;
making a followed event yours takes two taps and a long page; a guest who voted never sees what was
decided. rc62 is the design for those. Owner decisions, 2026-11-30 ("I don't like that making an
external event into my event or plan takes several clicks. I also wonder if we could unify the list
view of plans, events and what's-on into a single list"), with the proposals as written below.

- **One list, on home.** Home (`/`) is one list, and Plans and What's on are filters of it. The
  list is drawn on the server; it needs no script.
  - **Needs you**, first, and only when something does. Each line says what it wants:
    - a question waiting for your vote ("Board games? · vote");
    - a question you started that everyone has answered ("Board games? · everyone answered, choose");
    - a request waiting for your answer (rc13: agree, acknowledge);
    - an unsent draft (rc46). A draft with no title is named by its first option ("Fri 4 Dec?"),
      and one with no option and nobody in it isn't listed. It is still removed by the purge after
      90 days (rc46).
    - Questions waiting only for others are one folded line below: "3 questions waiting for
      others".
  - **Then by day, today first, for 14 days.** Each day's heading is "Today", "Tomorrow" or
    "Fri 4 Dec". Under it, at their times, all-day first:
    - **Your events**, solid, in your colour (rc46 colour channels), at your tier (`canSee`), as
      home lists them now. A cancelled one says so.
    - **The options of open questions you're in**, dashed, one line on each day an option has:
      its letter, the question's name and your answer if you gave one ("B · Board games? · you:
      yes"). It links to the question. An option of several events is a line on each of their
      days.
    - **What's on**, muted, in its calendar's colour: followed events (rc56/rc58), and events
      saved from a page (rc61) once those land. Each row has **Going** and **Invite** (below).
      What you're going to shows as your event, never twice.
  - **Later:** your own events after the 14 days, folded, then **Past**, folded, as now.
    Options and What's on stop at 14 days; a question's later options are on its page.
  - **Filters**, as links: **All · Mine · What's on** (`/`, `/?show=mine`, `/?show=on`). Mine
    is your events and open questions; What's on is only what you follow and saved. They are
    GETs and change nothing.
  - **Clashes are named.** In All, a followed event that overlaps something of yours stays in
    the list, dimmed, and says what with: "Clashes with Board games". In What's on, rc58's rule
    stands: clashes are left out unless **Show what clashes**, and then named the same way. The
    page's script still takes out or marks what overlaps Google's busy times (rc58), saying
    "Busy in Google".
  - **The old pages redirect.** `GET /whats-on` redirects to `/?show=on` and `GET /plans` to
    `/?show=mine`, keeping any query, so links already sent and bookmarks still work. Starting a
    plan (`/plans/new`), a question's page and a followed event's sheet stay where they are.
  - Groups stay an address book (rc15): a group's page lists its events as now.
- **Going and Invite on each row, without leaving the list.** Both are plain forms, so they work
  without JavaScript.
  - **Going** is the sheet's Going (rc59), posted from the row. It comes back to the same place
    in the list with a line: "You're going to Thursday social · Undo". The row is now your
    event. **Undo** is a POST that deletes the event Going made, only while it is still
    unchanged by you (its revision still `followed_until`); after any change of yours, it isn't
    offered. The sheet still has Going too.
  - **Invite** opens a short step, "Who's coming?", in place of starting an Ask draft and showing
    the whole Ask page. `GET` renders it and makes nothing. It shows the event (title, time,
    place, link), the people picker (rc48), and three ways on:
    - **Ask them**: a POST that asks the people picked in one go, with the event's time as the
      one option and its title, place and link filled in: an Ask (rc46) sent with no draft.
      They're asked "Are you coming?", a poll of one (rc29).
    - **Share in a group chat**: a POST that makes the same question with a shared link (rc25)
      and lands on its share step.
    - **More options…**: the Ask page as today, with a draft made from the event, for more
      times or anything else.
- **A guest's link after deciding says what was decided.** Today a vote link (rc26) or a
  shared link (rc25) opened after the question is decided shows the options and nothing about
  the result. Once decided, its page leads with it: "Decided: Fri 4 Dec, 19:00–21:00 · Café
  Lisboa", at the tier that link sees, and **Add to your calendar**, a `.ics` of that one event
  (`<link>/event.ics`, rc34's serializer). It is a GET and changes nothing; it works as long as
  the link does, and is never logged (§13/§14). Withdrawn: "This question was withdrawn". The
  organizer can turn a shared link off after deciding too. On the question's page, a change to the
  decided event is told only to those still on that event.
- **The person who added someone sees the address they typed.** An amendment to rc21 *Other
  people see a handle, not an address*. Today an organizer who invites `ann@example.org` sees
  "Guest 4821" from then on, and can't tell their own invitees apart. Now:
  - The person who added an address sees that address, for that person, until that person has
    a name of their own: a handle they set in that place, their group nickname copied in with
    the group (rc21), or their account's name. It is an address they typed, so it shows them
    nothing new. Someone picked from the suggestions was not typed, so the adder sees what
    everyone sees.
  - Everyone else still sees a name, never any part of the address (rc21). The person's own
    names come first *(rc82: once they have answered there)*, so the order is: the handle they set
    in that place (or their group nickname), then their account's name, then the name the adder gave
    ("Mara"), then "Guest" and a number. The adder's name is a default: the person's own name always
    replaces it.
  - The people picker asks for a name beside each new address, so a name is given when it's
    easiest.
  - Who added an address is stored where it isn't yet: a group invite already has
    `invited_by`; an event's participation and a thread's member get `added_by`. It is set only
    when the address was typed, and while it is set, that row's `handle` is the adder's name, not
    the person's. It becomes null when the person sets a handle there or their group nickname
    is copied in (from then on the handle is theirs). *(rc82: when the adder's account goes it
    becomes the person's own id, so the name given is still a given one.)*
    Rows from before are null, and keep showing the handle they have. So `added_by` says who
    added an address only for as long as the name there is still the adder's (owner decision
    2026-12-03).
- **All the copy links on one page.** Copying someone's link (rc36) shows it on a page of its
  own, then Back, then the next. Now the people list has **Copy their link** on each person, and
  pressing it comes back to the same list with that person's link shown in their row, ready to
  copy; the others keep their buttons. It is still a POST, and still replaces their old link,
  as rc36 says. **Make links for everyone without one** makes links, in one POST, only for
  people who have never had one, so no link already sent stops working, and shows them all in
  their rows. A link shown is shown once (only hashes are kept, rc36).
  - The list's anchor lands below the sticky header (`scroll-margin-top`).
- **The Ask page's calendar opens on today's week**, not on the 1st of the month, so a phone's
  first screen is mostly days you can pick. A draft reopened opens on its first option's week.
- **Home when there's nothing yet, and signed out.**
  - Signed out, home says what WhenDoWe is in one line ("Agree on a date with the people you
    do things with, without anyone installing anything") and offers **Sign in**. The lines left
    from MVP-1 ("One canonical event…", "Milestone: MVP-1") go.
  - "Google credentials are not configured" is shown to nobody but an operator, on the operator
    page. Connecting Google Calendar moves from home to the account page; the reconnect banner
    stays on every page (rc40).
  - Signed in with an empty list, it offers three starts: **Ask when** (the page's one primary
    button), **Follow a calendar** and, once rc61 lands, **Add to WhenDoWe**.
  - After following a calendar, the page says "Following Swing Wings" and links to **See
    what's on**.
- **Not in rc62:** the Ask page itself (71 controls and 1,750 px on a phone; the read-back's
  grammar) gets its own pass and its own docs PR, after these slices.
- **Slices, one PR each** (only U4 has a migration, first in its PR): U1 the one list — Needs you, by day, Later, the
  dashed options, the filters and the redirects · U2 Going and Invite on each row — Undo, the
  "Who's coming?" step · U3 a guest's link after deciding, and its `.ics` · U4 the address you
  typed, and the picker's name field (migration first) · U5 the copy links on one page · U6 the calendar on
  today's week, home empty and signed out, the Google lines, See what's on. rc61's saved events
  join the list as What's on rows; if V1 lands before U1, they land on What's on and move with
  it.

```sql
-- rc62, additive (§16): who typed a person's address, so the adder sees it; null once the
-- person names themselves there (their handle is then their own) or the adder's account goes (rc82: then it is their own id).
ALTER TABLE event_participation ADD COLUMN added_by text REFERENCES person(id) ON DELETE SET NULL;
ALTER TABLE plan_thread_member  ADD COLUMN added_by text REFERENCES person(id) ON DELETE SET NULL;
```

### The Ask page, shorter (rc63 — its own pass, after rc62)

rc62 left the Ask page for a pass of its own. Measured at phone width (390 px) in the browser
tier's pinned image, on its fixture (two options, three events, two people), it is **2,715 px
and 91 controls**, 45 of them under the 44 px touch target rc46 asks for. Where the length goes:

- **Every event is a whole form.** Name, Day, From, To, Last day and Remove, about 250 px each,
  repeating what the calendar above it already shows. Three events are a third of the page.
- **Things you rarely change are always open:** Time zone, the Note, "Their name", and a hint
  under nearly every button ("another event, in this option", "another option to choose
  between; Like A starts as a copy of A, its changes shown").
- **The read-back sentence doesn't read.** It is built from parts, and some of them don't fit
  together: "does A or B suit for “Session 17”?"; with nobody added, "Asking emails nobody yet —
  add people below one question: …"; with no option, "does nothing yet suit for this?". A
  second line under the button says again when the email goes.

None of this changes what the page does, only how much of it is open at once. rc46's rules
stand: the sheet is the canonical editor and the no-JS form, every button saves, and what sends
mail says so on its button.

- **An event is one line until you open it.** "Thu 5 Nov · 19:00–23:00", with its name before
  it when it has one of its own. Tapping the line opens that event's fields in place, as a
  `<details>`, so it works without JavaScript; one event open at a time with JavaScript, all
  closed after a save (owner, 2026-12-04). A new event, from a tap on the calendar or "+ and", is open. An event
  whose fields don't validate is open, with the reason, as now.
  - Remove is inside the open event, never on the line (rc46: no destructive control beside a
    constructive one), with Undo (rc46).
- **One hint line for the page, not one per button** (rc46's "one changing hint line"). It
  says what the next tap does: "Tap a day to add it as an option", then "Tap another day for
  another option, or + and to add to A". "+ and", "+ A time" and "+ Like A" lose their own
  hints.
- **Rarely changed things fold into one line each:**
  - Time zone: "Times are in Europe/Prague · Change", opening the field.
  - Note: "+ Add a note for everyone asked", opening the box; a note already written stays open.
  - Their name (rc62 U4): "+ Their name, for one address", opening the field; a name already
    typed stays open.
- **The read-back is written whole, for each case**, never assembled from fragments. It names
  up to three people, then counts. "Works" for now (owner, 2026-12-04); the wording across the
  question's pages gets a review of its own for clarity and consistency later. With mail:
  - two or more options: "Emails Ann and Bob in a minute, asking which of A or B works for
    “Session 17”. One of them will happen."
  - one option: "Emails Ann and Bob in a minute, asking whether A works for “Session 17”. If it
    does, it happens."
  - nobody yet: "Nobody to ask yet: add people below, or a group." What the button does then
    is unchanged.
  - no option yet: "Tap a day or a time above: each one is an option, A, B, C."
  - nobody to ask and one time: as rc50, "Nobody to ask, so this makes “Session 17” an event
    now and tells nobody."
  - without mail (rc60): "Gives Ann and Bob each a link to copy and send them, asking …"
  - The line under the button goes; "in a minute" carries it, and Undo is offered after.
- **Every control is at least 44 px tall** on a phone, Remove and the people chips' controls
  included. A link is a link only where it goes somewhere; an action is a button.
- **Done is what a phone's first screen shows** (owner, 2026-12-04: a pixel count is a proxy,
  as two taps are). On the fixture at phone width, the first screen shows What, the calendar
  and option A's events, each as its line; the people and the button come right after the
  options, not after every field. Each K PR reports the fixture's height and control count
  before and after, as information, not a budget.
- **Not in rc63:** repeats on the Ask page (its "+" link, rc50), and anything that changes
  what a question is. The answers grid and the thread page keep rc46's design.
- **Slices, one PR each, no migrations:** K1 the read-back, written whole · K2 an event as a
  line, opened in place · K3 the hint line, and Time zone, Note and Their name folded · K4 44 px
  everywhere.

### One look (rc64 — the whole app in the plan editor's language, with a voice of its own)

The plan editor has a visual system: colour tokens, tiles, cards, the 44 px controls, a dark
theme (`.pl` in `plan-editor.ts`). Every other page — home, events, following, the account page,
the header — is browser-default HTML: bevelled grey buttons, raw fields, blue underlined links.
It reads as two apps bolted together (owner, 2026-12-04). rc64 gives the whole app one look, and
one with some personality ("I would like the app to be pretty too").

It was chosen on a design canvas from a calm version, four colour schemes and three distinct
directions (paper planner, editorial, sticker), each drawn on Home, the guest's answer page and
the plan editor (owner decisions 2026-12-04 and 2026-12-05). What was chosen is a hybrid: **the
editorial direction carries the structure, and the sticker direction marks what you act on.**

- **Structure is typography.** Big date numerals, bold headlines, hairline rules between rows,
  small-caps labels over sections. A list is a list of lines — a date numeral, the title, a
  calendar's dot and its name — not a stack of cards. The plan editor keeps its week rows (rc19)
  and is drawn in the same type and lines as every other page.
- **Stickers are for what you act on, and for state — nothing else.** A 2 px outline and a hard
  3 px offset shadow, and a slight tilt on the small ones, on: the page's one main button; the
  option letters; the answer you chose, which is pressed into its shadow; status stickers
  ("your turn", "draft", "it's on", "coming"); and the event bars in the plan editor, which are
  thick enough to tap (rc46's 44 px). Not on cards, headings or lists.
- **Colour has fixed meanings**, as rc46 and rc50 set them, with one change to how options
  are drawn:
  - Tomato is the brand colour, on actions only (rc50).
  - Sun yellow is the one attention colour: what waits for you (rc50).
  - Forest means yes: going, coming, agreed, the answer chosen. That includes a yes in the
    organizer's answers grid and its folded bars, as in the answer pages' table (rc65): the fill
    still carries the answer (solid forest = yes, grey = if need be, empty = no, dashed = nothing
    yet), and nothing else in the grid takes a hue. *Amends rc46*, whose grid filled yes in ink
    (owner, 2026-12-07).
  - Calendars, groups and people own the colours they are given: a calendar's dot in a list,
    a person's bar in the week rows (rc19, P4), a followed calendar's colour (rc56).
  - **Options keep their hue, lightly** (owner, 2026-12-05, chosen against ink-only letters,
    a bare outline and a solid fill). An option's letter is a sticker outlined and lettered in
    the option's colour, on a light tint of it (about 16% of the colour over the page; in dark,
    a deep wash of it), never a solid fill. The option colours are a reserved set that
    calendars, groups and people cannot be given, and none of them is tomato, forest or sun, so
    an option never reads as a calendar, an action or a yes (rc56 already keeps a followed
    calendar off an option's colour). *Amends rc46*: the hue is drawn as outline and tint
    instead of a solid letter, and `--o0`…`--o7` are retuned away from tomato, forest and sun;
    letters and positions are kept as rc46 says.
  - Colour is never the only signal: every coloured thing also has a name or a letter beside
    it, and every pair that must be told apart differs in lightness too (rc46).
- **Type.**
  - **Space Grotesk** for headlines, date numerals, the wordmark and option letters: bold,
    tracked tight. No italics anywhere (it has none).
  - **The phone's own system font for everything else**, so Space Grotesk is the one font
    shipped (owner, 2026-12-05).
- **Light:** warm paper (#f3f0e8), ink (#121212), grey text (#5f5b55); tomato #c23a1f, forest
  #1f6f43, sun #ffcf3f.
- **Dark is not high contrast** (owner, 2026-12-05): warm charcoal (#22201d) and cream text
  (#ddd5c8), about 11:1, never black on white inverted. Hairlines and outlines have their own
  dimmer tones, so rules don't glare; the accents are muted. A coloured fill's outline is a
  translucent dark edge, a deeper tone of the fill itself, never a separate grey. Dark follows the
  device setting, as now.
- **Every control is at least 44 px tall on a phone** (rc63), and every text colour passes 4.5:1
  on its background, in both themes.

**The font, self-hosted.**
- Space Grotesk is under the SIL Open Font License 1.1 ("Copyright 2020 The Space Grotesk
  Project Authors"), with no Reserved Font Name. Shipping it inside an AGPL app is allowed; the
  font stays OFL. It is a new dependency, so it needs the owner's review and a one-line
  justification, like any other.
- The files come from the upstream release, pinned to a version, and sit in `src/web/fonts/`
  with the licence's `OFL.txt` beside them. Nothing is fetched at run time or at build time, and
  no npm package is involved.
- Its Latin and Latin Extended subsets are served by `GET /fonts/<name>-<hash>.woff2`, with
  `Cache-Control: public, max-age=31536000, immutable`; the hash is of the file, so a new file
  is a new address. Both deployments carry the same bytes: the app imports the files as data, as
  the Worker bundle and the Node image already carry everything else.
- The security policy (rc21) gains `font-src 'self'`. Nothing else is loaded from elsewhere.
- `font-display: swap`: a page never waits for the font; until it arrives, the system font shows.
- Czech is covered: a browser test renders "Příliš žluťoučký kůň úpěl ďábelské ódy" and its
  capitals in Space Grotesk, as a reference screenshot.

**Done** is: no page shows a browser-default control or link style; the plan editor and every
other page read as one app; light and dark both, at phone and desktop width. Each slice updates
the reference screenshots of the pages it changes, and says in its PR what changed on each.

- **Not in rc64:** a scheme picker or an instance's own accent colour (the tokens make it cheap
  later); motion; a home-screen icon; the wording review rc63 left for later.
- **Slices, one PR each, no migrations:**
  - L1 one set of tokens: the colours above move to `:root` in `layout.ts`, `.pl` uses them,
    and plain buttons, fields, links, rules and the header are styled on every page, in light
    and dark, still in the system font.
  - L2 Space Grotesk: the files and their licence, the font route, `font-src 'self'`, and
    headlines, numerals, the wordmark and option letters set in it.
  - L3 stickers and colour meanings: the main button, status stickers, option letters outlined
    in their colour on a light tint (the rc46 amendment), the pressed answer.
  - L4 home and What's on as lists of lines.
  - L5 the Ask page and the answer and shared-link pages.
  - L6 the event and thread pages and the plan editor: event bars, by person.
  - L7 the rest: following, account, groups, operator, sign-in, setup.

### What the others said (rc65 — on the answer pages, who can come, by name)

rc46 put "what the others said" under each option's buttons, but the answer pages (the mailed
answer link, rc42, and the shared link, rc25) show it as one grey line of counts above the
buttons ("from dm · 3 yes · 1 if need be · 0 no"), and the owner did not notice it was there
(2026-12-06). Someone answering wants to see at a glance how many can come and who.

It was chosen on a design canvas against a bar of counts, a bar with a segment per person, and
the one table Doodle and Framadate show (Rallly shows a table on a wide screen and a list with a
tap-through breakdown on a phone). The owner liked the table but found it cramped on a phone,
and liked the stickers next; both are kept, with a toggle between them, as a file manager
switches between a list and a grid (owner decisions 2026-12-06). *Amends rc46's* "what the
others said under each" on the answer pages; the thread page's *Where it stands* grid (rc46) is
unchanged.

**Two views, one toggle.** Beside the heading "Which of these work for you?" a small toggle of
two icons — a list and a table — switches the view. Each icon is named for screen readers
("List", "Table"), the chosen one is pressed in tomato, as a choice of view is (rc50), and each
is a 44 px target even where it is drawn smaller (rc63). The list is the default; the choice is
kept on this device. Without the page's script the two icons are plain links to the same page
in the other view: a GET that only chooses what is shown. With one option on the table ("Does
this work for you?") there is nothing to compare, so there is no toggle and the list shows.

**The list: each person a sticker.** *(rc78: each option has its letter here too, and one of several
events lists them all.)* Under each option's answer buttons:
- **"4 of 6 can come"**, in bold. Can come is yes and if need be, as in rc46's grid.
- **A sticker per person, filled by their answer:** forest for yes, grey for if need be,
  outlined for no, dashed for not answered yet — the fills of rc46's channel table. Ordered yes,
  if need be, no, not yet; your own is "you". You count the stickers and read who they are, and
  every sticker says its answer to a screen reader ("Bob: if need be").
- **No key.** The fills are the answer colours the buttons above already use, and a key made
  the page busier, not clearer (owner, 2026-12-06).
- **Names are never cut short.** A sticker holds the whole name and the stickers wrap onto more
  lines; a name longer than the line breaks between words inside its sticker, as a bar's label
  does (rc64). Two people both shown as "Kateřina N…" would defeat the point.
- The grey line of counts above the buttons goes; "from dm" stays, on its own line.

**The table: people down, options across, your row is your answers.**
- **Columns are the options' letters** (rc46), so a column never has to hold a plan of four
  events. The options are listed above the table, each letter with what it is and who
  suggested it.
- **Rows are the people**, you first, then the others; each cell is filled as the stickers are,
  with its word ("Yes", "If need be", "No", "–"). Under each column, how many can come; the
  leading option has the strongest rule, as in rc46.
- **Your row is your answer.** Each of your cells is a submit button that saves at once, and a
  tap moves it on: nothing → yes → if need be → no → nothing (owner, 2026-12-06: it cycles).
  Taking an answer back has its Undo, under the table (rc46). In a pair deciding together
  (rc26), a cell whose next tap would agree it says so ("Agree") and the line under the table
  says it emails you both. Each cell's name says what a tap does ("A: yes, tap for if need be").
- **On a phone** the cells stay at least 44 px wide; with more options than fit, the table
  scrolls sideways in its own box with the names column held in place, never the page.

**Who sees the names.** Everyone in the question already sees every answer by name, on the
plan pages and in *Where it stands* (rc46); the mailed answer link is a member's own page. The
shared link (rc25) shows the same page to anyone who holds it, so the names of who answered
what now show there too, as Doodle and Rallly show them: what a person is called here is what
they or the organizer typed for this question, and never an address (rc25). A sealed question
(§15) decides its own, as it does for the rest of the page.

**Done** is: on the mailed and the shared answer pages, at phone width, each option shows how
many can come and every person's answer by name without a tap; the table answers in its own
row; long names show whole; both views work without the page's script; and reference
screenshots show both views, with long names and with a plan of several events.

- **Not in rc65:** the toggle on the thread page, where *Where it stands* stays as rc46 drew it;
  an option's names folded behind a tap for very large groups; remembering the view across
  devices.
- **Slices, one PR each, no migrations:**
  - O1 the list: "N of M can come" and the name stickers under each option's buttons, on both
    answer pages, replacing the line of counts.
  - O2 the table and the toggle: the lettered options, the table, your row that cycles, and the
    icon toggle that switches and remembers.

### Works offline (rc66 — an installable app whose answers wait for a connection)

The owner asked for an app that works offline (2026-12-06), and saw where it leads: a phone that
keeps working while disconnected holds a copy of the data and acts on it, which makes it a
distributed system in miniature. This is that miniature, built first because it needs no trust
between servers: the phone is a leaf under its instance, and the rules it follows here are the
ones a home server under a public one would follow later (§17 *A tree of instances*).

**An installable web app, not a native one.** The same pages, made installable with a manifest
and a service worker. Nothing moves to the client: pages are still rendered by the server, every
form still works without the page's script (§9), and without a service worker — an old browser,
scripts off, a private window — the app is exactly what it is today.

**The rules of the edge** (the phone and its instance; written so they hold for any child and
parent):
- **The instance decides.** The phone never decides anything on its own: it keeps copies of
  pages and a queue of what was tapped, and the instance's answer is the truth when it comes.
- **Only what can be sent twice is queued.** An answer is "set this option to yes" (rc46), and
  the table's cycle sends the answer it moves to (rc65), so sending one again changes nothing. A
  note or a name is new each time it is sent, so it is never queued (below).
- **A refusal is shown, never swallowed.** "This was decided meanwhile", a dead link or an account
  switched in another tab come back as they would online, on the page the answer was for.
- **The phone only ever asks.** It sends what was queued when it is online again; the instance
  never reaches out to it.

**Installing.**
- `GET /app.webmanifest`: the name, the icon, `display: standalone`, the start page `/` and the
  page's own colours (paper and tomato, rc64). Every page links it.
- **The icon** is a smiling face made of the letters W D W — two W eyes over a D turned on its side
  for a mouth — white with the ink shadow stickers carry, on tomato (the owner's drawing). It is
  drawn in two sizes, each from its own SVG into the PNGs phones ask for and committed with them:
  the face fills 90% of the square for browsers, desktops and Apple's touch icon, whose rounded
  corners leave the eyes whole, and 64% for the maskable icon, so a phone's circle or other shape
  keeps all of it inside the safe zone. The owner sees it in the PR before it ships (owner
  decisions 2026-12-06).
- No install button of our own. Browsers offer installing an app with a manifest, and a phone's
  "Add to Home Screen" works without one.

**The service worker** (`GET /sw.js`, scope `/`):
- One fixed script, served from the instance itself with `Cache-Control: no-cache`, so a new
  release reaches phones on their next visit. Its caches are named for the release, and a new
  one drops the old ones' copies when it takes over.
- It is registered by a small inline script on every page, allowed by hash as every page script is
  (§13 rc21). The policy gains `worker-src 'self'` and `manifest-src 'self'`; scripts stay by hash.
- It never logs, and never sends anything anywhere but this instance.

**Reading offline.**
- **Only pages that say so are kept.** A page opts in with a response header naming it a copy to
  keep; the service worker keeps nothing else, so a new page is offline-safe only by deciding to
  be. In rc66 they are home (rc62) and the answer pages: the mailed answer link (rc42), the shared
  link (rc25) and a thread's own page (rc46). They are kept as they were last opened online.
- **A copy says it is one.** Opened offline, a kept page shows a line at its top: "Offline — a
  copy from Sat 6 Dec, 14:05". The service worker writes it at a fixed place in the layout; the
  page is otherwise the copy, as it was.
- **Anything else, offline,** is one fixed page: "You're offline. This needs a connection", with
  a link home if home is kept.
- **Answer pages carry their token in their address**, and are sent `no-store` today so that no
  browser keeps them (§13). Keeping one on the phone it was opened on is a deliberate exception:
  the link is already in that phone's mail, and the copy is only ever served to that phone. It
  is limited by what follows.
- **Copies go** when the instance says the link no longer works (the next visit online), when a
  question is decided (its page is kept again as decided), after 14 days unopened (a setting),
  and all at once on signing out: every sign-out sends `Clear-Site-Data: "cache", "storage"`,
  and so does "Not you?" on a shared link (rc29). A shared device signs out, as it does now.

**Answers wait for a connection.**
- **What is queued:** a tap on an answer — a button that posts `plan_<id>` with the link's or the
  form's own fields (`t`, `c`, `csrf`, `view`) and nothing typed. A form that also carries a
  note or a name (a guest's first answer, which claims a name, rc30) is not queued: offline it says
  "Your note needs a connection; your answer is waiting" and keeps the answer only. Organizer
  actions — choosing an option, editing, inviting — always need a connection.
- **Tapped offline,** the answer is kept on the phone and the page comes back as its copy, with
  the tapped answer pressed and "Waiting to send" under it in place of "Saved" (rc46). Tapping again
  replaces it: the queue holds one answer per option, the last one tapped.
- **Sent** when the phone is online again: when the service worker is woken for it, or when any
  page of the app is next opened. Answers go oldest first, one request each, as the taps would
  have gone. A sent answer's page is fetched afresh and kept.
- **Refused** answers come off the queue and their page says why, once, the next time it is open
  (as online). A failed send that is not a refusal — no network, a server error — stays queued.
- **Two devices** each queue their own taps; whichever reaches the instance last is the answer,
  as two taps online would be. Nothing merges.

**Testing.** Service workers do not run in pages opened from files, as the browser tier's fixtures
are (§9 rc16), so these tests serve the fixture pages, `/sw.js` and the manifest from a small
local server inside the browser tier's own image. Its tests go offline with the browser's
network switch, never with a mock of the service worker.

**Done** is: the owner installs the app on a phone, opens home and an answer page, turns on
airplane mode, opens the app again and sees both as copies, taps answers and sees them waiting;
turning the network back on, they are saved and the page says so, and an answer to a question
decided meanwhile says it wasn't. Signed out, nothing of theirs is left on the phone. Scripts
off, every page works as before.

- **Not in rc66:** notes and names offline (they need an id made on the phone, so a second send
  is recognised); organizer actions offline; push notifications; an install button; a home
  server or any instance acting as a client of another (§17).
- **Slices, one PR each, no migrations:**
  - P1 installable: the manifest, the icon, the service worker serving only the offline page, its
    registration, the two policy sources, `Clear-Site-Data` on signing out, and the browser tier's
    local server.
  - P2 reading offline: pages that opt in are kept and served as copies, with the line saying so,
    and dropped as above.
  - P3 answers wait for a connection: the queue, "Waiting to send", sending when online, refusals
    on their page.

### The header and home (rc67 — the logo, an avatar for who you are, and what needs you)

The owner looked at the header and home after rc66 (2026-12-07): the logo should be on the page,
the account chooser is "kinda ugly", and "Needs you" is hard to tell from the rest of home. Owner
decisions, 2026-12-07, with the proposals as written below.

**The logo in the header.**
- The icon's face (rc66, the 90% drawing) sits before the wordmark, 32 px, as part of the link
  home. The link's name stays "WhenDoWe": the face is decoration to a screen reader.
- It is inline SVG in the layout, drawn from the same file as the icon, so it costs no request,
  shows offline, and fits the policy (`img-src 'self' data:`) as it stands.
- Pages without the account header (sign-in, the offline page, the token-link pages) show the face
  and the wordmark at their top, the same way.

**Who you are, as an avatar** (*amends rc18*'s header, keeping what rc18 and whendowe#54 ask: every
signed-in page says who you are, and switching is easy).
- **The avatar** is a circle with the account's initial: the first letter of its name, or of its
  address when it has no name. Its colour is the account's own, from the people colours (rc64), so
  it is never tomato, forest, sun or an option's colour. It comes from the account's address, which
  never changes, so it is the same on every page and every device. *(Amended 2026-12-07, before H2
  shipped: the proposal said the person's id. Ids are random, so the example pages the screenshots
  are taken from drew every avatar in a new colour on each run; an address is as stable and is
  fixed in the examples. Owner decision.)*
- **The address beside it.** With one account on this browser, the avatar stands alone; its
  accessible name is "Signed in as *address*". With several accounts on this browser, the address
  is shown beside the avatar at both widths, as rc18 has it now: that is when confusing them costs
  something (whendowe#54).
- **Tapping it opens the menu**, plain HTML as now (`<details>` with POST forms), so it works
  without JavaScript:
  - the account in use, large: avatar, name, address;
  - **Your name and account**;
  - every other account on this browser: its avatar, name and address, and **Switch**;
  - **Add another account**, **Sign out of *address***, **Sign out of all accounts on this
    browser**.
  Every control is at least 44 px (rc63). What switching, adding and signing out do is unchanged
  (rc18).
- **Not in rc67: a picture.** A person's own picture comes later, in its own round, as an opt-in
  on the account page. **Gravatar**: the instance fetches the picture once, stores it, and serves it
  from itself; the browser never asks Gravatar, because its address is a hash of the email that is
  easy to match back to the address, and every page view would tell it who is using the app. The
  instance re-fetches it now and then; turning it off deletes the copy. It needs a table, a
  migration and a bounded outside fetch (a timeout, a size limit, an image check). An uploaded
  picture may follow if people ask. *(Replaced by rc68, 2026-12-08: a photo the person uploads, and no Gravatar;
  §10 An account's picture.)*

**What needs you, in sun** (rc62's **Needs you**, drawn so it stands apart).
- Needs you is a box tinted sun, the colour that means "waits for you" (rc50, rc64), with its
  heading inside. It stays first after Ask when, which already leads home (rc62), and is shown only
  when something needs you, as now.
- "Questions waiting for others" stays a folded line, under the box, not in it.
- Nothing else on home takes the sun tint.

- **Not in rc67:** pictures (above); telling people what you're going to, which the owner is
  thinking over ("Tell, one event at a time", 2026-12-07); filters beyond All, Mine and What's on.
- **Slices, one PR each, no migrations:** H1 the logo in the header and at the top of pages without
  one · H2 the avatar and its menu · H3 Needs you in sun. Each updates the reference screenshots it
  changes.
- **Done** is: the owner sees the face beside the wordmark on every page, knows which account is in
  use from the header alone, switches from the menu, and finds what needs them first on home; on a
  phone and a desktop, light and dark, with scripts on and off.

### An account's picture (rc68 — a photo you upload, kept by the instance)

rc67 planned a picture from Gravatar for later. The owner chose an uploaded photo instead
(2026-12-08: "a simple account/alias picture"; a photo was chosen over an emoji or a set of
drawings). *Amends rc67's* "Not in rc67: a picture": there is no Gravatar, so the instance
fetches nothing from anywhere else for a picture and needs no bounded outside fetch.

**Where it is set.** On *Your name and account*, under the name, as an opt-in: **Picture**, a
file field and **Upload**, and **Remove picture** once there is one. It belongs to the account,
so each account on a browser has its own (rc18). The page says who will see it: everyone who
sees your name, except in a group where you chose otherwise (below).

**A different picture in a group** (owner, 2026-12-09), as rc21 lets the name differ by place.
On a group's page, beside the members, **Your picture in this group** has three choices:
- **Your account's picture** (the default, and what every existing member has): the account's
  picture, or the initial without one;
- **Its own picture**, uploaded there exactly as on the account page;
- **No picture here**: the initial in this group, even when the account has a picture.
The group's choice holds wherever you are shown as that group's: its members, and the events and
questions that belong to it (their `group_id`). Everywhere else the account's picture is shown.
The header and the account menu show the account's picture always: they say which account is in
use, not how a group sees you. Leaving a group, or being removed, deletes its picture with the
membership; deleting the group deletes them all. On the events and questions of the group they are
still on, someone who was shown there without their account's picture then has none (`no_picture` on
`event_participation` and `plan_thread_member`), so the account's picture never appears beside the
name they used in the group.
- *Why per group and not per event or thread:* a group is where people keep seeing each other,
  so it is where a different face matters; events and questions of a group follow it. Per event
  can follow if people ask.
- *A bound.* Groups are free to make, so an account holds at most `PICTURES_PER_ACCOUNT` pictures
  (a setting, default 20, as the mail limits are), the account's own included. Reaching it says so, and Remove on
  any of them frees one.

**What it replaces.** The picture fills the avatar's circle (rc67) wherever the avatar is drawn,
cropped to the circle by the page, not by the server. Without one, the avatar is the initial in
its colour, as now. In the header, an avatar with a picture keeps the account's colour as a thin
ring, so two accounts with similar photos still differ at a glance.

**What is accepted, checked on the server, which never decodes the image.**
- JPEG, PNG or WebP, known by the file's first bytes, never by its name or the type the browser
  sent. Nothing else: no SVG (it can carry script), no GIF, and nothing animated (an APNG's
  `acTL`, an animated WebP's `ANIM`).
- **At most 512 KB, and at most 4096 px on a side**, read from the header (PNG `IHDR`, JPEG's
  frame header, WebP's `VP8`/`VP8L`/`VP8X`). The side limit stops a small file that would
  unpack into an enormous image in every viewer's browser. The request is refused before its
  body is read past the limit (`src/web/body-limit.ts`, which every form passes; rc78).
- **Metadata is taken out before it is stored.** A phone photo can carry where it was taken.
  The server walks the file's structure and keeps only what draws the image, and how: JPEG
  segments other than `APPn` and `COM`, except the `APP0` JFIF header, an `APP2` colour profile
  and `APP14` Adobe's colour flag; PNG's critical chunks and the colour chunks (`tRNS`, `gAMA`,
  `cHRM`, `sRGB`, `iCCP`, `sBIT`, `cICP`); WebP's image chunks and its colour profile, never
  `EXIF` or `XMP`. A file it can't walk to the end is refused, not stored as it came. This is a
  small pure module with property tests, not a library. *(Amended 2026-12-09, before R1:)*
  - *Which way up.* A phone stores a portrait photo sideways and says so in its EXIF block, the
    same block that holds where it was taken. Dropping the block would show the photo on its
    side, so a JPEG whose EXIF says it is turned gets a new EXIF block of its own, holding that
    one value and nothing else. The browser-made copy (below) is drawn upright and needs none.
  - *Colour profiles stay,* in all three: a phone's wide-colour photo looks dull without its own.
    A profile describes the screen's colours, not the person.
  - *What follows the image's end is dropped,* not refused: some phones put a short video, or a
    second picture, after the photo (a "motion photo"), and it is not the picture.
- Refusals say why and what to do: "That photo is larger than 512 KB. With scripts on, this page
  makes it smaller for you; without them, choose a smaller copy."

**Made smaller in the browser, when scripts run.** Phone photos are several megabytes. With the
page's script, choosing a file crops its middle square and draws it at 256 px, sent as JPEG: the
upload is small, and a redrawn image carries no metadata at all. The server checks it exactly as
any other upload. Without scripts the form still works (rc15), for photos within the limits.
The script is a fixed string allowed by its hash (§13).

**Kept by the instance, in its database.** One row for the account and one per group that has
its own, on both targets, through the storage port (§6): no second store, and D1's row limit is
well above the size limit. "No picture here" is a flag on the membership, not a row.

```sql
CREATE TABLE picture (
    id          text PRIMARY KEY,          -- random, 128 bits; new on every upload
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    group_id    text,                      -- NULL: the account's own picture
    type        text NOT NULL CHECK (type IN ('image/jpeg','image/png','image/webp')),
    bytes       blob NOT NULL,             -- metadata already removed
    created_at  text NOT NULL,
    -- a group's picture goes with the membership: leaving, removal and deleting the group
    FOREIGN KEY (group_id, person_id) REFERENCES group_member(group_id, person_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX picture_account_uq ON picture (person_id) WHERE group_id IS NULL;
CREATE UNIQUE INDEX picture_group_uq ON picture (person_id, group_id) WHERE group_id IS NOT NULL;
ALTER TABLE group_member ADD no_picture integer NOT NULL DEFAULT 0;
```

**Served by the instance.** `GET /picture/{id}` answers with the bytes and the stored type,
`X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`,
`Cross-Origin-Resource-Policy: same-origin`, and `Cache-Control: private, max-age=604800,
immutable`. The policy needs no change (`img-src 'self'`).
- *The id is the permission.* It is random and changes on every upload, so it can't be guessed,
  and it is written only where your name is shown to someone allowed to see it. Checking a
  session on every picture would fail on the answer links, which have none (rc12), and cost a
  read per face. The price: someone who saw it keeps the address until you upload another or
  remove it, and a copy may stay in their browser for up to a week.
- The path holds a capability, so it is never logged, like a token (§14).
- The offline worker (rc66) keeps the pictures of the pages it keeps, and drops them on sign-out
  with the rest.

**Removing it**, on the account page or the group's, is a POST that deletes the row at once; its address then answers 404. Deleting
the account deletes it with the person (cascade, at the purge). The export (§10 *Privacy basics*)
includes it, as a `data:` URL. An instance's operators (rc43) can remove anyone's picture from
the operator page, by address: the way an instance answers a report of an offensive picture
(the DSA's notice and action, §13).

**Where others see it.** Beside your name where people are listed: a group's members, an event's
Taking part, and the answer pages' name stickers (rc65), as a small round picture before the
name. People without a picture get nothing new there; their stickers stay as they are.

- **Not in rc68:** Gravatar; cropping by hand (the middle square is used); a picture per event or
  thread *(rc84: an event, a question and a group can have one)*.
- **Slices, one PR each:** R1 the check — type, size, sides, animation, metadata out — pure, with
  property tests · R2 the table (migration first, with `group_id` and `no_picture` already in it),
  upload, remove, serving, the header and menu, export and deletion · R3 made smaller in the
  browser · R4 beside your name for others · R5 your picture in a group · R6 the operator's
  remove. Each updates the reference screenshots it changes.
- **Done** is: the owner uploads a photo from their phone and sees it in the header and the menu
  on every page and in another browser; a photo taken with location on is stored without it;
  Remove brings the initial back; with scripts off a small photo uploads and a large one is
  refused saying why; others in a group see it beside the owner's name; and in a second group
the owner shows a different photo, or none, while the first group still sees the first.

### Who sees what of an event (rc69 — who's coming, bringing someone, and a line instead of Busy)

The owner (2026-12-17), thinking about who's going and the scenes events happen in: the organizer
of an event should have a few clear choices, and so should the person who answers. The commonest
event is "let's meet for a beer" or the D&D evening: private, everyone sees everyone, and "let me
ask another friend" just works. Tighter settings are what an organizer reaches for when that
stops working. And outside an event, "Busy" says too little and the title too much: the owner's
own shared calendar says "Dancing out of town".

rc69 gives an event's editors two settings and everyone a line of their own. It changes nothing
about who an event is for in WORKFLOWS' sense: people are still added one by one, by name or
address, never by a link anyone can use. Telling people what you're going to ("Tell, one event at
a time", 2026-12-07) builds on this later; scenes and their moderation are their own round.

**Who sees who's coming**, an event setting its editors choose, on the event's page and folded on
the new-event form:
- **Everyone on it** — today's rule, and the default for new and existing events.
- **Those who answered** — Going or Maybe. Until you answer, you see how many are coming, not
  who. Saying Not going hides them again.
- **Only its editors** — the guest list is the organizers'. Guests see how many are coming.

It sits on top of the visibility tiers (`canSee`, §9 visibility integrity), not in them: a `FULL` guest still
sees the notes and sees people only as far as this setting allows; `DETAILS` and `BUSY` see no
people, as now. *Why a setting and not a tier:* `DETAILS` already hides people, but it hides the
notes with them ("ring twice", "bring a dish"), which a guest of a party with a private list
still needs.
- **Editors are always shown, and always see everyone.** The people who organize an event are
  not a secret from its guests, and they can't organize people they can't see.
- **Everywhere a person is named, the same rule.** Taking part, the answer page reached by a link,
  pictures beside names, and the history. *Amends rc13's* history attribution (owner decision
  2026-10-17: every entry names its author to every tier): an entry by someone you may not see
  says "someone", and what it changed is filtered as before. An editor's entries keep their name.
- **You always see yourself,** and the count includes you.
- Questions (polls, threads, Ask when) keep rc65's rule: everyone in a question sees every answer
  by name. A question asks people to agree; an event's guest list is a different thing.

**Bringing someone**, an event setting its editors choose:
- **Anyone coming may bring someone** — the default, for new and existing events (owner,
  2026-12-17: still in staging, so existing events change too). Anyone who answered Going or
  Maybe adds a person the way an editor does: the people picker, a name and an address, or a
  link to copy where the instance sends no mail (rc60). *Amends rc15's* "people are added by an
  event's `edit` participants" for this case only: removing people, and the tiers they get,
  stay with editors.
- **Guests suggest, the organizers approve.** A guest's addition waits on the event's page, for
  its editors only, as "Lea suggests: Tom". **Invite** adds Tom then, as if an editor had typed
  him, and mails him as any addition does; **No thanks** deletes the suggestion. **The person
  suggested hears nothing** until an editor invites them, and nothing at all if not: a declined
  suggestion leaves no trace for them, so it can neither spam nor embarrass them. Suggestions
  wait in the page, not in Needs you, and send no mail: an editor looks when they want to.
- **Off** — only editors add people.

What someone brought gets: `view`, at the visibility of whoever brought them (never more than
theirs), and the event's own two settings like everyone else. Bringing counts toward the
event's adds per day (rc15), and each suggestion toward the same bound, so a guest can't flood an
organizer. *Who brought whom is not kept* (owner, 2026-12-17: when bringing is open there's no
need to track it): the addition is attributed in the history as any other, under the rule above,
and `added_by` keeps its rc62 meaning only. A suggestion records who suggested it until it is
decided, and is deleted then.
- *As built.* Someone suggested by name, from the people the guest knows, is shown to the editors by
  name only, before and after Invite (`guest_suggestion.picked`): nobody there typed the address. An
  invited suggestion has the view of the guest who made it, and an editor gives nobody more than
  their own. Where a guest doesn't see who is on the event, suggesting someone who already is
  answers as it does for anyone.
- *When a membership ends*, how the group's events show in the person's own calendar stays as it was:
  the group's default becomes the choice on each of its events they are still on.

**A line instead of Busy.** Wherever an event shows as only busy time, it can show a line of its
own instead — "Dancing out of town", "Rehearsal" — never the title, place or notes.
- **The event's line**, set by its editors: what people who see it as busy time see. It is shown
  to `BUSY` participants, and on group calendar links (rc36) of the new tier below.
- **Each audience chooses Busy or the line** (owner, 2026-12-17): a grandparent's link can say
  "Dance weekend" while the babysitter's says "Busy". On a person, the `BUSY` tier gains a lever,
  **Show the line**, on by default. On a group calendar link, **line** joins *details* and *busy*
  as a tier: the line where the event has one, "Busy" where it doesn't. Existing busy links stay
  busy.
- **Your own line wins in your own calendar** (owner: "both, mine is winning"). Your feed and your
  Google calendar (rc34, rc40) are where your calendar goes outside WhenDoWe, to people WhenDoWe
  can't see. Each event you're on offers **In my calendar as**: *as it is* (your tier, as now), *a
  line* — yours, or the event's if you wrote none — or *Busy*. Beside **Don't put this in my
  calendar**, which stays.
- **A default per group** (owner, 2026-12-17): on a group's page, **In my calendar, its events
  show as** the same three, with a line of your own ("Rehearsal" for everything in the band). An
  event of that group (its `group_id`) takes it unless the event says otherwise.
- A line is plain text, as long as a title may be; escaped on every page and as RFC 5545 TEXT in a
  feed. A line copy in Google is like a `BUSY` copy: the line as its summary, no place, notes or
  link (rc40).

Resolution, one function used by every view, the feed and the sync (as `canSee` is, §9 visibility
integrity):
- in your own feed and Google: the event's *in my calendar as* → the group's default → *as it
  is*; and the line: yours on the event → yours for the group → the event's → "Busy";
- to anyone else: their tier; at `BUSY` with the lever on, or on a *line* link, the event's line,
  or "Busy" without one.

```sql
-- rc69
ALTER TABLE canonical_event ADD people_shown text NOT NULL DEFAULT 'everyone'; -- everyone | answered | editors
ALTER TABLE canonical_event ADD bringing text NOT NULL DEFAULT 'anyone';       -- anyone | suggest | off
ALTER TABLE canonical_event ADD busy_line text;                                -- the event's line; NULL: "Busy"
ALTER TABLE event_participation ADD shows_line integer NOT NULL DEFAULT 1;     -- at BUSY: the line, or "Busy"
ALTER TABLE event_participation ADD calendar_as text;                          -- as_is | line | busy; NULL: the group's default
ALTER TABLE event_participation ADD own_line text;                             -- your line for this event
ALTER TABLE group_member ADD calendar_as text;                                 -- your default for the group's events
ALTER TABLE group_member ADD own_line text;
-- feed_token.tier (rc36) gains 'LINE' beside 'DETAILS' and 'BUSY'; the column has no CHECK.
CREATE TABLE guest_suggestion (           -- waits for an editor; deleted when decided
    id                 text PRIMARY KEY,
    canonical_event_id text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    email              text NOT NULL,      -- never mailed while it waits; shown to editors only if the guest typed it
    name               text,               -- the name the guest gave, as the picker asks
    suggested_by       text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    created_at         text NOT NULL,
    picked             integer NOT NULL DEFAULT 0,  -- 1: chosen by name, so its address is shown to nobody
    UNIQUE (canonical_event_id, email)
);
```
- *No `CHECK` on the new text columns,* as `feed_token.tier` has none: zod checks them at every
  read and write (§16), and a later value needs no table rebuild. The visibility tiers keep their
  four values: a fifth would rebuild three tables for what the lever does.
- *Privacy.* A suggestion holds an address someone else typed, for someone who hasn't agreed to
  anything, so it lives only until an editor decides, goes with the event, and is in neither
  person's export (it is the event's, like a pending addition). A suggester's account going
  deletes their suggestions.

- **Not in rc69:** telling people you're going (Tell); scenes, applying to join, and moderation;
  a different line per audience (one line, and each audience chooses it or Busy); open events
  anyone can answer (WORKFLOWS Ring 2).
- **Slices, one PR each:** V1 the migration · V2 the event's line, the `BUSY` lever and the *line*
  link tier · V3 *in my calendar as*, per event and per group, in the feed and Google · V4 who sees
  who's coming, everywhere a person is named · V5 bringing someone · V6 guests suggest, editors
  approve. Each updates the reference screenshots it changes.
- **Done** is: on a private-list event a guest sees the notes, the editors and how many are
  coming, and after answering Maybe sees everyone; a guest brings a friend who then has the event
  at that guest's visibility; on a suggest-only event the friend hears nothing until an editor
  invites them; the owner's Google calendar says "Dancing out of town" for an event whose page
  says where; and a grandparent's link shows the event's line while the babysitter's shows Busy.

### Who reads your answer (rc70 — Tell, one event at a time)

"Who else is coming?" is the question people ask before they go, and a shared calendar doesn't
answer it: it lacks discoverability. The owner (2026-12-07, 2026-12-19) chose **Tell, one event at
a time**, and named what it is: **a tell is a permission to read your answer.** Your answer to
an event already has readers — its organizers always, and its other guests as *who sees who's
coming* allows (rc69). A tell adds readers you choose. It reveals you, never the event: a reader
must already be able to see the event, or the event must be public.

- **What is read: your Going or Maybe.** You can tell once you've answered one of them; a reader
  sees which. Saying Not going takes you out of their view rather than showing "not going" — a
  tell is about coming — and nobody ever learns that you didn't tell them.
- **Whom you can tell:**
  - *On a closed event* (one you were invited to): **everyone on it**, or particular people on
    it. A reader has to be on the event; telling someone who isn't is bringing or suggesting
    (rc69), not telling.
  - *On an open event* — your own event made by Going on a followed calendar's event (rc59) or
    on one saved from a page (rc61): **people you know** (the rc48 picker) and **your groups**.
    The event is public; what the tell adds is you.
  - A group as a reader means its members as they are when they look: someone who leaves stops
    seeing it, someone who joins starts. You can tell only groups you are in, and a tell to a
    group ends if you leave it.
- **Telling, and taking it back.** On the event's page, beside your answer, **Tell…** lists who
  reads your answer besides its defaults — "Bea · Band" — each with **Take back**, and adds more
  with the people picker. You can tell more people until the event ends. Only you see whom you
  told; a reader never learns who else was.
- **The reply comes back.** When someone you told answers Going or Maybe themselves, their
  answer is readable by you: a tell is answered with theirs, so telling isn't shouting into a
  void. It is a tell of theirs like any other, which they see and can take back.
- **Nothing records it.** Tells are not in the event's history (rc12's rule for per-person facts),
  are never mailed and are not in Needs you: a tell asks its reader for nothing. When the event
  is over, its tells go, by the purge pipeline (rc21). Your export lists whom you told, never who
  told you.

**What a reader sees.**
- *On an event they're on:* the teller named in its Taking part with their answer and "told
  you", even where its guest list is hidden from them (rc69 V4: `namesFor` gains the grant).
  Only the answer: the teller's notes stay as the event shows notes.
- *In What's on:* "Lea and Tom are going, Ana maybe" on the event's row — on a followed event
  they see anyway, on their own event if they're going too, and otherwise as **a told event**:
  - a row on its day from the teller's own copy (title, time, place, the link it came from),
    since an open invitation says where anyway. Never the teller's own description: a followed
    event shows its calendar's text, and one saved from a page the page's link;
  - **Going**, which makes it an event of theirs as Going on a followed event does (rc59), and
    tells the teller back; **Not for me**, which hides it for them only, untold;
  - **Follow this calendar**, where it came from a calendar they don't follow: calendars travel
    through people who go to their events, and nothing decides for anyone. *(rc82: not from one
    the teller follows privately.)*
  - A told event is not an event of the reader's, exactly as a followed one isn't (rc56): not in
    their calendar or feeds, not busy, nobody asked.
- **Names only, never counts of the unseen.** "Lea and Tom are going" names whoever's answer
  this reader may read; nothing counts or hints at answers they may not.
- **With people I know**, a filter in What's on beside its others: rows where someone whose
  answer you may read is going. A lever, not a ranking: the list stays in order of time.

```sql
-- rc70
CREATE TABLE answer_reader (               -- who else may read someone's answer to an event
    id                 text PRIMARY KEY,
    canonical_event_id text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    person_id          text NOT NULL REFERENCES person(id) ON DELETE CASCADE,  -- whose answer
    reader_kind        text NOT NULL,      -- person | group | event (everyone on it)
    reader_person_id   text REFERENCES person(id) ON DELETE CASCADE,
    reader_group_id    text REFERENCES person_group(id) ON DELETE CASCADE,
    created_at         text NOT NULL
);
CREATE UNIQUE INDEX answer_reader_person_uq ON answer_reader (canonical_event_id, person_id, reader_person_id)
    WHERE reader_kind = 'person';
CREATE UNIQUE INDEX answer_reader_group_uq ON answer_reader (canonical_event_id, person_id, reader_group_id)
    WHERE reader_kind = 'group';
CREATE UNIQUE INDEX answer_reader_event_uq ON answer_reader (canonical_event_id, person_id)
    WHERE reader_kind = 'event';
CREATE TABLE told_hidden (                 -- "Not for me" on a told event, for this reader only
    person_id          text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    canonical_event_id text NOT NULL REFERENCES canonical_event(id) ON DELETE CASCADE,
    PRIMARY KEY (person_id, canonical_event_id)
);
```
- *Read checks are made when read, never copied:* a reader on a closed event must still be on it;
  a group reader must still be in the group, and so must the teller; an answer that is no longer
  Going or Maybe is read by nobody new. `reader_kind` is zod-checked, as rc69's settings are.
- *One rule, as `canSee` and `namesFor` are:* `src/events/tell.ts` answers "may this person
  read that person's answer here", and every page, What's on and the picker ask it.

- **Not in rc70:** *Go together* — a small question with the people going, from a told event
  (Ask, rc46), its own round; a group's page as a lens on what its members are going to; telling
  communities beyond your groups, and remembering "the usual people"; an instance-wide directory
  of calendars (*Around here* in What's on), which opens discovery (WORKFLOWS Ring 2) and waits
  for its own amendment and rc71; telling someone on another instance (§17).
- **Slices, one PR each:** T1 the migration · T2 telling on a closed event: Tell, Take back, the
  reply, and the reader in Taking part · T3 telling on an open event: people and groups, What's
  on's names and told rows, Going, Not for me and Follow this calendar · T4 *With people I know*,
  the export and the purge. Each updates the reference screenshots it changes.
- **Done** is: on a private-list party, a guest the owner told sees the owner coming and nobody
  else; a friend the owner told about a dance social they don't follow sees it in What's on with
  the owner's name, follows its calendar from there, says Going, and the owner sees them going
  too; taking a tell back takes the owner out of that friend's view; and after the event, no
  tell is left.

### Around here (rc71 — the instance's directory of calendars)

Following (rc56) and Tell (rc70) let a calendar travel between people who know each other, one
person at a time. Someone new in town, or the only one of their friends who dances, has nobody
to hear it from. The owner (2026-12-19) opened discovery for that one need, before the rest of
Ring 2 (WORKFLOWS v1.4 §2, US-22): **an instance keeps a directory of public calendars, and
What's on can show what's on around here.** It lists calendars, never people, and never anyone's
answers.

- **Who sees it: the instance's accounts.** The directory and Around here are for anyone signed
  in, and 404 for everyone else. A public page of it, for people without an account, is Ring 2's
  *public pages* and still waits.
- **How a calendar gets in.** Each listing has the calendar's link, a name, an area (free text,
  "Brno") and up to three topics ("dance", "climbing"), all shown as data (§13). It is listed in
  one of two ways:
  - *Its organizer adds it.* Anyone can claim to be the organizer, so they show it: the
    directory gives them a short code, such as `whendowe-7KQ2-M9XD`, to put in the calendar's
    description, or in any event's description, for a while. When a fetch finds the code, the
    calendar is listed at once as **added by its organizer**, and no curator is asked. They can
    take the code out again afterwards. A code goes after 7 days unfound. The organizer can
    change the listing's name, area and topics, and remove it, at any time. A calendar that another
    organizer has already listed stays theirs, until a curator removes the listing.
  - *A member suggests it.* The suggestion waits for a curator, who approves or declines it.
    It is listed as **suggested by a member**, never with the member's name. A member has at most
    10 suggestions waiting, and a link already listed or waiting can't be suggested again.
  - *Nothing else.* No crawler, no import from event sites: an organizer who never heard of the
    instance couldn't opt out.
- **Curators.** The instance's operators (rc43, rc60) are curators, and they can name others by
  address on the operator page, logged as a grant is. A curators' page lists what waits, with
  **Approve** and **Decline**, and every listing, with **Remove**. Removing is at once; nothing is
  voted on and nothing is delisted automatically.
  - *The log*, seen only by curators: what was listed, declined or removed, by which curator or by
    its organizer, and when, with the calendar's link and name. Nothing else: who asked for a
    removal is never in it, and a request to remove arrives outside the app, to the contact the
    directory names (the DSA contact point, §13), as the operator's picture removal does (rc68).
  - A waiting suggestion holds who made it, so they can see and withdraw it; a decision drops
    that, so the log never says who suggested what.
- **Fetching.** A listed calendar is a `followed_calendar` like any other, fetched in the same
  6-hour turn with the same safe fetch (rc56), once for the whole instance however many follow
  it. A listing keeps it fetched while nobody follows it, and so does a waiting suggestion or code,
  so a curator sees what the calendar holds before approving it. A calendar that can't be read is shown
  to curators as such and stays listed; Around here leaves out what it can't read.
- **Around here, in What's on.** **Show what's around here** sits beside *Show what clashes* and,
  like it, is a link that adds rows rather than narrowing them, and keeps the page's other
  settings (rc70's *With people I know* among them):
  - It adds the next two weeks of listed calendars you don't follow, by day, on the days you're
    free, as the page's clash rules say, each event once, in order of time. Nothing is ranked,
    and no row says how many people follow or go.
  - A row says the calendar's name and "around here". Its sheet offers **Going** (rc59),
    **Follow this calendar** and **Not for this calendar**, which hides that calendar from your
    Around here, for you only. People you know who told you they're going are named as on any
    row (rc70).
  - A listed calendar you follow is simply yours: shown as a followed one, never twice.
- **Private.** Browsing the directory, turning on Around here and following tell nobody
  anything, and nothing counts them. A listed calendar's events are not events of yours, as a
  followed one's aren't (rc56).
- **Removing a listing** takes it out of the directory and Around here at once. Whoever follows
  it keeps following it, since following is by link and is theirs; and events anyone went to
  stay theirs.
- **Retention and the export.** A calendar neither followed nor listed loses its cached events
  as now (rc56). The log keeps a year, then goes by the retention pass; a code goes after 7 days.
  Your export lists the calendars you added as organizer, your waiting suggestions, and the
  calendars you hid from Around here. Deleting an account deletes its waiting suggestions and
  hidden calendars; a calendar it added stays listed, as listed by a curator.

```sql
-- rc71
CREATE TABLE directory_listing (           -- a calendar in the instance's directory
    calendar_id  text PRIMARY KEY REFERENCES followed_calendar(id) ON DELETE CASCADE,
    name         text NOT NULL,
    area         text,
    topics       text NOT NULL DEFAULT '[]',  -- JSON array, at most 3, zod-checked
    added_by     text NOT NULL,             -- organizer | member (suggested, then approved)
    organizer_id text REFERENCES person(id),  -- who proved it, while their account lasts
    listed_at    text NOT NULL
);
CREATE TABLE directory_request (           -- a suggestion waiting for a curator, or a code waiting in a feed
    id          text PRIMARY KEY,
    kind        text NOT NULL,              -- suggest | claim
    calendar_id text NOT NULL REFERENCES followed_calendar(id) ON DELETE CASCADE,
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    name        text NOT NULL,
    area        text,
    topics      text NOT NULL DEFAULT '[]',
    code        text,                       -- claim only
    created_at  text NOT NULL
);
CREATE UNIQUE INDEX directory_suggest_uq ON directory_request (calendar_id) WHERE kind = 'suggest';
CREATE UNIQUE INDEX directory_claim_uq ON directory_request (calendar_id, person_id) WHERE kind = 'claim';
CREATE TABLE directory_curator (           -- beside the operators, who are curators anyway
    person_id  text PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
    created_at text NOT NULL
);
CREATE TABLE directory_hidden (            -- Not for this calendar, in your Around here
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    calendar_id text NOT NULL REFERENCES followed_calendar(id) ON DELETE CASCADE,
    PRIMARY KEY (person_id, calendar_id)
);
CREATE TABLE directory_log (               -- the curators' log; kept a year
    id           text PRIMARY KEY,
    at           text NOT NULL,
    action       text NOT NULL,             -- listed | approved | declined | removed | changed
    actor        text NOT NULL,             -- curator | organizer
    actor_id     text REFERENCES person(id),  -- the curator or organizer, while their account lasts
    calendar_url text NOT NULL,
    name         text NOT NULL
);
```
- *As built elsewhere:* deletes are explicit in the purge (`EVENT_CHILDREN`'s rule, rc70 T4),
  never left to the cascade; `organizer_id` and `actor_id` are cleared there when an account
  goes. `kind`, `added_by`, `action` and `actor` are zod-checked.
- *One check:* `src/following/directory.ts` answers "is this calendar listed for this person's
  Around here", and What's on, the sheet and the directory ask it, as `tell.ts` is the one read
  check.
- *The code* is found by the fetch already made, never by a fetch of its own: `read.ts` reads
  `X-WR-CALDESC` beside the events' descriptions, and a fetch that brings no change finds nothing
  new.

- **Not in rc71:** directories shared between instances (§17 *A tree of instances*), curated at
  each end; a public page of the directory; pages without a calendar (rc56's later layer);
  following a topic or an area rather than a calendar; any ranking or "popular".
- **Slices, one PR each:** D1 the migration · D2 curators, suggesting and the curators' page with
  its log, and a listing keeping its calendar fetched · D3 an organizer's code, adding and
  removing their own · D4 Around here in What's on: the toggle, the rows, the sheet, Not for this
  calendar · D5 the export, the purge and the log's year. Each updates the reference screenshots
  it changes.
- **Done** is: the owner's own dance school is added by its organizer with a code, and a friend
  who doesn't follow it sees its social in Around here, follows it and says Going; a
  member's suggestion waits until a curator approves it and never shows who made it; removing it
  takes it out of Around here at once while its followers keep it; and nobody can tell who
  browsed, followed or suggested.

### Papercuts before production (rc72 — the row's buttons, Ask when, a calendar beside the list)

Before staging becomes production, the owner used it and named three papercuts (2026-12-21):
"invite/going buttons are not on the same line", "ask-when button feels … lonely? And on the next
page it kinda forcefully wants you to specify the name before you do anything else, maybe we could
have the name input on the front page directly", and "we already have user be able to switch
between list view and calendar view on some pages. Could that be more prevalent?", and then
"could we get What's on to show ~current and the end of next month instead?" Owner decisions the
same day, as written below.

- **A row's buttons on a line of their own.** On a phone, **Going** and **Invite** (rc62) flow
  after a row's text and break wherever it ends: alone on the next line, after "Clashes with …",
  or before "Busy in Google". Now every row's buttons sit together on a second line under its
  text, left-aligned, in the same place on every row; whatever the row says about itself
  ("Clashes with …", "Busy in Google", "You're going") stays on the text's line, before them. A
  row with nothing to press keeps its one line. *Amends rc62's* rows; what the buttons do is
  unchanged.
- **Ask when, with what it's for.** The button no longer stands alone at the top of home: beside
  it, a field **What are you planning?** ("Board games at ours"), optional. **Ask when** starts
  the question with that as its title (rc46's *What*), so the Ask page opens with it filled.
  - On the Ask page, *What* is no longer required while you pick: it was one form with every
    day tap and button, so the browser refused all of them until a name was typed. It is asked
    for when the question is **sent**, on the page, beside the field, with what was picked kept;
    a draft may stay unnamed, as home already lists one by its first option ("Fri 4 Dec?", rc62).
  - Without a script it is the same form, posting the name with **Ask when**.
- **What's on reaches to the end of next month.** In place of rc58's next two weeks, What's on
  (`?show=on`) shows from now to the last day of next month, by day, under the same rules: what
  clashes left out or dimmed, With people I know, what's around here. On 21 December that is
  through 31 January; on 1 December, through 31 January too.
  - A followed calendar's events are kept that far: 62 days ahead in place of rc56's 60, enough
    for the longest such window (from the 1st of a 31-day month whose next month has 31).
  - The busy times it is checked against, yours and Google's (rc41, rc58), cover the same days.
    They are asked for as UTC days with a day either side (rc58: an event's own date may be a
    day off UTC's), so the longest window is 64 days of `GET /busy`: one request may now ask for
    up to 64 days in place of B1's 62. Google's free/busy lookup documents no limit on its range.
  - Home's **All** keeps its 14 days (rc62): what's on beyond them is on What's on.
  - *Amends rc58's* two weeks, rc56's 60 days and B1's 62 days.
- **A calendar beside the list, wherever there is a list of days.** The answer page's toggle
  (rc65: two icons, a list and a table) is the pattern: a small toggle of **List** and
  **Calendar** icons beside the page's heading, the chosen one pressed in tomato (rc50), each a
  44 px target (rc63). The list is the default; the choice is kept on this device, per page; and
  without the page's script the icons are plain links to the same page in the other view — a GET
  that only chooses what is shown (§13). Nothing switches views by itself (rc46).
  - *The calendar* is a month of weeks, Monday first, opening on today's week (rc62's rule for
    the Ask calendar), with ‹ › to the month before and after. Each day shows its number and up
    to three marks — a dot in its calendar's or group's colour, an option's letter sticker
    (rc46) — and "+2" for more. Tapping a day lists that day's rows under the calendar, the same
    rows, buttons and links as the list. Days before today are muted. It is drawn on the server.
  - *Where:*
    - **Your events** (home's All and Mine, rc62): what the list holds, by month — your
      events, the options on the table, and under All what's on. Later months show what is
      planned then; what's on, under All, reaches only its 14 days.
    - **What's on** (rc58): this month and next, the two it reaches, under the page's settings
      (what clashes, With people I know, what's around here); what clashes is dimmed as in the
      list.
    - **A group's page** (rc15): the group's events, by month.
    - **An event's or a question's options:** where several times are offered — the thread page
      and the answer pages — a third icon beside List and Table, **Calendar**: each option's
      letter on its days, and tapping a day lists those options with their answer buttons.
      With one option there is no toggle, as now (rc65).
  - Not in rc72: a week or hours view of home *(rc79: hours, on Your events)*; dragging in these
    calendars *(rc79)* (the Ask page's calendar stays the only one that edits, rc46); remembering the choice across devices.
- **Slices, one PR each, no migration:** P1 a row's buttons on their own line · P2 Ask when's
  field, and *What* asked for only when sending · W1 What's on to the end of next month · C1 the calendar and its toggle, on Your events
  · C2 on What's on · C3 on a group's page · C4 on the options. Each updates the reference
  screenshots it changes.
- **Done** is: on a phone every row's buttons are on one line in the same place; a question is
  started from home with its name and its days picked in any order; What's on shows through the
  end of next month; and each of those four pages
  shows the same days as a calendar, with and without a script.

### After the first answer (rc73 — what an organizer and a friend run into, before production)

Before inviting real people, the owner asked for "a thorough review to identify rough edges,
places where things don't flow or where features are confusing or clash" (2026-12-23). The app was
walked from an empty instance, with email off: set up, ask, share one link, answer as a friend,
choose, move the event, cancel it, and ask a group. Answering as a friend works. What follows the
first answer doesn't, mostly on the organizer's side. Owner decisions the same day: a yes to the
chosen time counts as Going; "if need be" becomes Maybe; an event's and a group's settings move to
pages of their own; the words below; time zones for guests and a nudge before production.

**What was wrong or misleading.**
- **A cancelled event says so on every link.** After choosing, a vote link and a shared link lead
  with "Decided: …" (rc62). When that event is cancelled they said only "This is decided". Now:
  "Cancelled: Tue 29 Dec, 19:00–21:00", with no *Add to your calendar*. An option of several
  events marks each cancelled one. Deleted for everyone, it says "This isn't on any more". Restored,
  it is back to "Decided". With email off, the organizer's page says, once cancelled, that nobody is
  told and offers a line to copy ("Board games at ours on Tue 29 Dec is cancelled").
- **A question with a live shared link never says everyone answered.** The app knows only who has
  opened it. Home and the question say "3 answered so far", with choosing offered as before. Only a
  question asked of named people alone can say "everyone answered". *Amends rc62's* home line.
- **Times and history read the same everywhere.** The event page, the event link and an event's
  history write times as the rest of the app does ("Tue 29 Dec, 19:00–21:00"), in the event's zone,
  never `2026-12-29 19:00`, UTC, or a field's own name (`startLocal`). History says "Ann moved it
  from Tue 29 Dec, 19:00–21:00 to 20:30–22:30".
- **No page promises an email on an instance that sends none** (rc60).
- **"New repeating event" is "New event".** The form makes both, and with only *Ask when* beside it
  nobody could tell where to put a date already known. *Amends rc46.* *(rc78: What's on has the
  same button, and the form asks which of the two it is for.)*
- **The question's page once chosen** leads with "Decided: …" and a link to the event, not with the
  options that lost.

**A yes to the chosen time is Going.** We were told already, so we don't ask again.
- When an option is accepted, by choice or by agreement, each person's answer to it becomes their
  attendance of its events, in the same batch: yes is **Going**, if need be is **Maybe**, no is
  **Can't make it**. Who didn't answer it stays unanswered. An option whose event names people
  sets it only for those named; for one that names nobody, everyone who answered.
- It carries when and how the answer was given (rc42: signed in, mailed, copied, shared, and by whom
  copied), so a copied link's answer still says so. It is an answer they gave, so it makes no
  receipt and no mail of its own.
- Moving the event later changes nobody's attendance, as today.
- **They can change it from the link they have.** Once decided, a vote link and a shared link's
  claimed name show, under the time, "You're going" with **Going · Maybe · Can't make it**, saved
  per tap as answers are, and who's coming as rc69's setting lets them see it. Someone who opens the
  shared link and never answered sees the time and no buttons, as a decided question takes no new
  names. A verified event keeps rc42's rules for which links count.
- **The name they gave comes along.** An event made from a question shows each person by the name
  the question showed, a name they typed themselves included; it was only copied when the
  organizer had typed it. *Amends rc62's* "a handle of their own stays here", for this one step,
  from a question to its event: the same people already know them by it. Nothing is copied
  between any other places (rc21).

**Settings on pages of their own.** An event's or a group's page is for what people come to it for.
- **An event's page**, in this order: what, when and where; what it asks of you (agree, seen, a
  proposed change); **Are you coming?**; who's coming, and adding, bringing or suggesting someone;
  notes; Edit, Cancel, Settings; history; Leave.
- **`GET /events/:id/settings`**: who sees who's coming, bringing someone, the line instead of Busy,
  verifying, and how long it is kept, for its editors; for everyone on it, their own: in my calendar
  as, keeping it out of my calendar, how I appear here, and only my own email. Yours come first,
  then the event's, which say they are for everyone. Delete it for everyone stays last.
- **A group's page**: its events (rc78: the next one first), its people, inviting (organizers),
  Settings, Leave.
  **`GET /groups/:id/settings`**: your picture here, its feed, its events in your calendar, how you
  appear, only my own email; then the group's: sharing outside it, verifying, how long events are
  kept.
- The same forms, the same POSTs, and the same checks of who may do what: nothing is removed and no
  permission changes. A POST from a settings page comes back to its section there. Links already
  out to a section on the old page still land on a page that links to Settings.
- **One Add on an event.** Adding someone to an event already made took two buttons: *Add* made a
  chip, *Add them* added it, and any other button on the page lost it. Now one button adds the
  addresses typed and the people ticked under *People you know*, with the terms beside it, and says
  if it sends mail. The same for bringing and suggesting someone. An address it can't read adds
  nobody and comes back marked. Chips stay where a form has a step that sends (the Ask page, the
  new-event form, an invite). *Amends rc48.*

**After asking.**
- **One main button at a time** (rc50's brand colour): with nobody but you in it, **Share a link**;
  once an answer is in, **Choose …**. *Propose a plan* is a quiet link, "Suggest something else",
  since it opens an empty editor.
- **The Ask page says it's fine to ask nobody yet**: "Nobody added. You can ask, then share one link
  in your group chat." It no longer reads as a refusal.
- **A member answers as easily as a guest.** Signed in, the question's page has the answer pages'
  list (rc46, rc65) above *Where it stands*: each option, its three buttons, saved per tap. The page
  per option stays, for notes and for suggesting another time.
- **While a choice waits its minute** the organizer's home says "Choosing A · Undo is on its page" in
  place of "choose", and the question's page reloads itself once it has happened. Everyone else
  still sees Asking (rc50).
- **After a guest answers**, the page says what comes next: "Ann decides. This link will show the
  time." In a question that settles by agreement it says that instead.
- **A tap on Yes before the name is kept**: the page asks for the name, and giving it sends both.
- **The count on Ask counts typed addresses** not yet added, as asking already includes them.
- **Home shows every option that waits for you**, beyond its 14 days too, under the last day shown.

**Whose clock.** Times are written on the event's clock, and nothing on a guest's page said which.
- Every page that shows a question's or an event's times names the zone once ("Times are in
  Prague"), unless all of them are all-day. With the page's script, a reader whose clock agrees at
  every time shown doesn't see that line; one whose clock differs sees their own time beside each:
  "19:00–21:00 · 13:00–15:00 for you", with the day when it differs.
- It is the browser's own zone, worked out in the page. It is never sent or stored.

**Nudging who hasn't answered.** On the question's page, beside who hasn't answered; the organizer's
alone.
- **With email: "Remind 2 people by email".** Only those who haven't answered every option on the
  table, each their own vote link (rc26). Held a minute with Undo like all mail to others (rc46),
  under the same caps, opt-outs and hourly limit as *Email vote links*, which stays for the first
  time. At most once a day for a question: the held action, kept for a day, is what says so, and the
  page says when it can be sent again.
- **Without: "Copy a reminder"**, a line to paste in the chat: "“January climb”: still waiting for
  Dan and Cat. The link is further up." It holds no link, since only hashes of links are kept (rc36)
  and a new one would stop the old. With a shared link out and nobody named, it leaves out names.
- Nothing is sent by itself: no automatic reminders.

**The words.** One word for each thing, on every page, in mail and in link previews:

| Word | For | Not |
|---|---|---|
| **Ask** | the button and the act | a noun |
| **question** | what is asked, until it's decided; mostly its own name with "Asking" beside it | plan, poll, thread |
| **times** | the options, when each is one event; **options** when one has several | plans, on the table |
| **answer** | what people do | vote |
| **event** | what's in calendars once decided | plan |
| **plan** | only what the editor of several events makes, as for a family's weeks | anything else |

- **"Step 2 of 4" is the organizer's** (rc46). Everyone else sees "Asking", "Decided" or
  "Cancelled"; "In calendars" is no longer said to someone whose calendar it isn't in.
- Only what people read changes: routes, tables, stored values and code names stay.

**Done** is: a friend whose event is cancelled reads that on the link they have; two people who said
yes are Going without being asked again, under the names they gave; on a phone, a new organizer is
led from Ask to Share to Choose by one main button each; a member answers every time on one page; an
event's page answers "am I coming, and who is" before any setting; a friend in New York reads the
Prague evening right; and every form works without a script.

- **Not in rc73:** an "answer by" date and "do this again" (wanted, after production); pages that use
  a tablet's or a PC's width (after these, on Ask, the calendars and the event page); how a guest
  gets an account on an instance without email; reminders before an event; an address shown only to
  who is coming; places and a waiting list.
- **Slices, one PR each, no migration:** F1 what was wrong or misleading · G1 a yes is Going, and the
  name comes along · S1 an event's settings page and one Add · S2 a group's settings page · A1 after
  asking · T1 whose clock · N1 the nudge · L1 the words. L1 is last, as it touches every page. Each
  updates the reference screenshots it changes.

### An app for the phone (rc74 — the same pages, and a calendar of its own on the phone)

Most events people hear of, they meet on a phone, where a bookmarklet (rc61) is awkward. Facebook's
app offers *Add to calendar* and lists the calendars on the phone, and the owner asked for WhenDoWe
to be one of them (2026-12-24). Owner decisions the same day: a real app, Android first and iPhone
later; TypeScript, in one codebase; Expo; first for the owner, then family and friends as testers;
friends can always use the website instead. The website stays the way in for everyone (rc66): the
app adds only what a website can't do on a phone.

**What it is.**
- **The website, inside.** The app shows the instance's own pages, so no page is written twice and a
  new release of the instance reaches it at once. Links to anywhere else open in the browser.
- **Everything the website does, the app does** (owner, 2026-12-24: "a fully featured app mirroring the
  web"). Most of it comes with the pages. What an embedded page can't do by itself, the app does for
  it, so that nobody has to leave for the browser and find their way back:
  - *Signing in and connecting with Google*, which Google refuses in an embedded page, opens in the
    phone's browser and comes back to the app signed in. **Continue in the app**, a page of the
    instance shown there once signed in, makes a one-time code by POST, tied to the app that asked by
    the same PKCE as *Connect this phone*; the app exchanges it for an ordinary session, `via`
    `app`, listed and revocable like any other. The browser keeps its own session. One code waits
    per account, and it is of a kind of its own: a code for a session and one for a calendar key
    can't be exchanged for each other. Signing out anywhere ends a code still waiting.
    *As built:* the same way serves every sign-in, as an emailed link also opens in the browser: the
    app's own **Sign in** screen stands in place of the website's sign-in page and opens the
    browser. The secret behind it is kept in the phone's protected storage for up to an hour, since
    Android may stop the app meanwhile. The code is exchanged from a page in the app, so the cookie
    lands there and the app never reads it. *Connecting Google Calendar* doesn't come back to the
    app: it says why, and opens the account page in the browser.
  - *Links to the instance* from mail or a chat open in the app where Android lets it, and answer as
    they do in the browser. Which links Android gives an app depends on the instance's address, so
    this is offered in settings, not promised. *Not built yet:* they open in the browser.
  - *Copy, the phone's own share sheet, choosing a picture, saving an `.ics`, the back button, and
    pages kept offline (rc66)* work as in the phone's browser.
  - A list of the website's features, checked on the emulated phone, is part of the tests. *Not built
    yet:* the emulated phone checks signing in, sharing and the calendar.
- **You say which instance.** The first screen asks for its address (`https://` only, except in test
  builds) and checks that a WhenDoWe answers there. No address is built in.
- **A calendar named WhenDoWe on the phone**, made by the app and stored on the phone, with no account
  at Google or anywhere else. It needs the phone's calendar permission, asked for when it is
  turned on, with one line on why; the rest of the app works without it. *(rc78: turning it on goes
  straight on to* Connect this phone*, below; until both are done it isn't working, and says so.)*
  - *From WhenDoWe to the phone:* your events as your own feed has them (rc34), at the same tier and
    with the same line or Busy (rc69).
  - *From the phone to WhenDoWe:* an event another app or you add to that calendar becomes a **saved
    event** (rc61): a maybe in What's on, yours alone, asking nobody anything.
- **In the share menu**, for a link from any app: it opens the save form with the link and any
  title filled in. A share carries no time, so the person types it. The app never fetches the link.
  Signed out, the share waits in the app's memory for up to an hour and its form opens after signing
  in; none of it is sent before.

**Rules that keep people's calendars safe.**
- The app reads and writes **only the calendar it made**, found by the id it kept. The phone's
  permission covers every calendar; the code never lists the events of another, and a test holds it
  to that.
- **An entry someone added is never deleted before the instance has said it is saved.** Offline, or
  refused, it stays and is tried again.
- **Changing one of WhenDoWe's own entries on the phone changes nothing here**: the next sync puts it
  back. **Deleting one** hides it on that phone, and only there. Neither ever touches the event
  (§16: a mirror deletion never cascades). Changing events from the phone's calendar is not in rc74.
- **Going on a saved event leaves one entry, not two**: once the instance no longer lists what was
  added, its entry goes and the event's own takes its place.
- What to write is worked out by one pure function, from the instance's list, the calendar's
  entries and what the app remembers. A property test runs it through any order of adding, changing,
  deleting, going, failing half-way and running twice: it settles, writes nothing once settled, never
  makes a second entry for one event, and never loses an entry the instance hasn't got.
- It runs when the app opens, on a button, and in the background when Android allows,
  which it doesn't promise to do at any set time. The app says when it last ran.

**How the app is let in.** The pages inside use the ordinary sign-in. The calendar part has a key of
its own that can do two things only, and never opens a page:
- **Connect this phone** is a page of the instance. `GET /app/connect` shows what the phone will be able
  to do and the phone's name; the POST, with the CSRF token, makes a one-time code, good for two
  minutes, and hands it to the app. The app exchanges it with the secret whose hash it gave at the
  start (PKCE, S256), so an app that only picks up the code can't use it. PKCE does not stop an app
  that opens the page itself, with a challenge of its own, and also claims the app's link, as any
  Android app may. Against that there is the person: the page says what is being let in and to go
  on only if they just asked for it, and the account page lists it, to end it. To try on a phone:
  handing the code over by an `intent://` link that names the app's package, so that Android gives
  it to that app alone.
- **Test builds** of the app have a link of their own (`whendowe-dev:`), and are let in only where the
  instance sets `APP_TEST_BUILDS=on`. It is off unless set.
- **The key** is random, kept only as a hash here and in the phone's protected storage there. It is
  listed on the account page beside *Where you're signed in*, with **Disconnect**. It ends after 180
  days without use, on Disconnect, when the account's deletion is asked for, and with the account;
  and when the app is signed out, in it or from the account page: the phone remembers the sign-in
  that Connect was pressed in. A sign-in that ran out by itself ends no phone, so signing the app out
  later takes the account's phones that no working sign-in stands for, as one of them may be this one.
  Using it writes at most once a day. An account has at most ten phones connected.
- With the key comes `account`, a mark of the account: a hash that says nothing about it, the same
  each time, so that the app knows whether it was connected again to the same one.
- **What Disconnect does, and what it keeps.** The key stops working at once, and the phone's row
  goes, its name and when it was used with it. Nothing on the phone can be reached from here: the app
  learns of it the next time it asks. *Kept, because they are yours:* the events you saved from the
  phone, in What's on, until you remove them, go to them, or they are over. *Kept, so that the same
  phone connected again adds nothing twice:* for each entry the phone added, the random id the phone
  gave it and the day its event is over, with no title, place or phone's name. It goes two or three
  days after that day, so an event a year ahead is remembered for a year; or with the account, if
  that is sooner. The export lists it.
- `GET /api/app/events`: your events, and which of the entries the account's phones added still stand
  as saved events. It changes nothing, answers 304 when nothing changed, and is never cached by
  anything between. An event no phone's calendar could hold is left out, so it never costs the list.
- `POST /api/app/saved`: up to 50 entries, each with a random UUID the phone made for it. The same id
  again updates what it made before instead of making a second; one that became an event, or was
  removed, stays so. One that is over is refused, by itself. Entries belong to the account, not to
  one connection. An account's phones add at most 2000 between them, counting those still kept.
- The two read only `Authorization: Bearer`, never a cookie, so there is no CSRF to guard; a cookie
  alone gets 401. Every body is checked by zod with the limits the save form has. Neither the key
  nor any event's content is logged (§14).
- `src/app-api/contract.ts` holds the zod schemas of both, with no platform's code in it. The app is
  a project of its own, so it has a copy, and a test holds the two to be the same.

```sql
-- rc74, additive (§16).
CREATE TABLE app_device (              -- a phone let in to the calendar part
    id            text PRIMARY KEY,    -- UUIDv7
    person_id     text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    name          text NOT NULL,       -- "Pixel 9", as the phone calls itself; editable before connecting
    key_hash      text UNIQUE,         -- null until the code is exchanged
    code_hash     text UNIQUE,         -- the one-time code; null once used
    challenge     text,                -- PKCE S256
    code_until    text,
    created_at    text NOT NULL,
    used_on       text,                -- the day it was last used
    session_id    text                 -- the sign-in Connect was pressed in; no foreign key, it ends first
);                                     -- and an index on person_id
CREATE TABLE app_entry (               -- what a person's phones added, and what it became
    person_id     text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    entry_id      text NOT NULL,       -- the phone's own id for it, a random UUID
    saved_id      text REFERENCES saved_event(id) ON DELETE SET NULL,  -- null: gone to, removed or over
    keep_until    text NOT NULL,       -- the day its event is over; a gone one goes after it
    PRIMARY KEY (person_id, entry_id)
);                                     -- and an index on saved_id
CREATE TABLE app_sign_in (             -- Continue in the app: a code waiting to be used
    person_id     text PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
    code_hash     text NOT NULL UNIQUE,
    challenge     text NOT NULL,       -- PKCE S256
    code_until    text NOT NULL
);
-- session.via (rc42, rc60) gains app; it is free text, so no CHECK changes.
```

**How it is built.**
- **Expo** (React Native; both MIT), in `mobile/`, with its own `package.json` and lock file, so the
  server gains no dependency. Built with Gradle on GitHub, with no account at Expo and none of its
  cloud. Packages follow the 7-day rule. Nothing that needs Google's services on the phone, so
  F-Droid stays possible. No analytics and no crash reporting to anyone.
- `org.whendowe.app`; test builds are `org.whendowe.app.dev`, so both fit on one phone.
- **Signing.** Builds from CI are signed with a throwaway key that is not a secret. The real key is made
  by the owner, never by an agent, before anyone else installs the app, and is kept outside the repo.
- **Test builds update by themselves** (owner, 2026-12-25: not "getting a new apk every time we fix
  something"). When `mobile/` changes on `main` and its checks pass, on the emulated phone too, the
  build is published as a pre-release on GitHub, tagged `app-test-…`. Obtainium, or anything that
  follows GitHub's releases, finds it there. The app itself never looks for updates or installs any.
  - They are signed with **a test key of their own**, neither the public one nor the real one, as whoever
    has the key can make an update a phone accepts. The owner makes it with a script, which puts it in
    a GitHub environment that only `main` can use, and keeps a copy: without it, the next build needs
    the app installed anew.
  - A job of its own signs the finished APK, and runs none of the app's or its packages' code. Without
    the key it publishes nothing.
- **Checks:** a workflow of its own, run when `mobile/` or the contract changes: types, unit and property
  tests, the build, and a run on an emulated phone against a real instance started beside it.
- **On an iPhone**, later: the same code, less the parts Android alone has.

**Not in rc74:** notifications (owner: they don't matter for now); changing or answering events from the
phone's calendar; widgets; screens drawn by the app in place of the website's; an iPhone build; any
store.

**Done** is: on the owner's phone, an event added from Facebook's *Add to calendar* to WhenDoWe shows in
What's on with its time; Going there leaves one entry; an event agreed on the website appears in the
phone's own calendar app; a link shared from any app opens the save form; and Disconnect on the
website stops it all.

- **Slices:** M0 the app with the website in it and the calendar made, to try Facebook with, first of
  all · M1 the server's part (migration first) · M2 connecting and the sync · M3 the share menu ·
  M4 the rest of what the website does: Google by way of the browser, links, files, offline · M5 a
  build to install. Each is run on an emulated phone as it is made. Going public with it, testers first, is decided after the
  owner has used it.

### Room on a wide screen (rc75 — Ask, the calendars and an event's page beside themselves)

Owner decisions, 2026-12-25, on drafts drawn at a PC's size: they are at the end.

Every page is one column as wide as a large phone's, on every screen. Reading and answering are
comfortable that way, and nothing is wrong with it at any size. But where someone compares days, a
tablet or a PC shows no more than a phone: Hours shows four days, the Days calendar pushes the
options, the people and **Ask** down the page, a month shows only dots, and an event's page is as
long as on a phone (the owner's review, 2026-12-23, findings 17 and 18).

**One place where it starts.** From about the width of a tablet held sideways (960 px), four kinds
of page use the room.
- **Below it nothing changes**, on any page. A phone, a tablet held upright, half a PC's screen and
  a PC zoomed in until it is as narrow as those all get today's page.
- **No column is narrower than a phone's.** A side column is as wide as a phone's page, so whatever
  fits a phone fits there, a long name and an option of many events included.
- **It is the same page.** The server draws it once and the page's style lays it out; no script, no
  second address, and nothing asks what device it is. Turning a tablet changes it in place.
- **What comes first is read first.** A page keeps rc63's and rc73's order. Columns are read left to
  right, then the next row, and the Tab key, a screen reader and the eye go the same way.
- **A very wide screen stops at two comfortable columns**, in the middle.

**Ask.** What and Where share the first line. Under them, the calendar on the left; on the right the
options, the people and **Ask**, so a day tapped shows as an option beside it, and what asking does
is in view with the days it is about. The days stay in view while a longer list of options and people
beside them scrolls, on a screen tall enough to hold them.
- **Hours shows a whole week**, Monday to Sunday: the week of the first option, or today's; ‹ › move
  by a week. *Amends rc46's* four days, which narrower screens keep, from the first option's day.
  Tapping, the grips (rc47) and saving are the same on seven days as on four.

**The calendars** (rc72: Your events, What's on, a group's events, and a question's options on its own
page). The list stays one column.
- **The calendar grows out of the column to both sides**, and the rest of the page stays where it is,
  so choosing Calendar or List moves no button out from under the pointer.
- **A day says what is on it**: each of its marks (rc72: up to three, then "+2") with its time and
  name beside it, "19:00 Game night", over two lines at most and then "…". The time is its start on the
  event's own clock, as on its row; all day has none, and an event of several days has it on its first
  day only. An option of one event says its time alone, since its name is the question's.
  The whole name is in the day's rows, and a screen reader hears the names with the date, at every
  size. A name shows only what its row does: Busy, or its line, for who sees no more (rc69).
- **The picked day is beside the month**, not under it.
- What's on's script (rc58) takes a name out with its dot when Google says you're busy.

**An event's page.** Its name across the top. Then two columns: on the left when, where, what it asks
of you and **Are you coming?**; on the right who is taking part, and adding, bringing, suggesting or
telling someone. Under them, notes with Edit, Cancel and Settings on the left, history and Leave on
the right.
- With nobody to show (someone who sees only a time), it stays one column.

**One column, on purpose.** Guests' pages: the answer links and shared links (rc25, rc46), the options'
calendar on them included. Settings pages, forms, home's list, a group's page around its calendar, the
plan editor, and the question's page around its calendar.

**Done** is: on a tablet held sideways or a PC, an organizer sees the whole week they are choosing
from, and taps an evening and watches it become an option without losing sight of the calendar;
someone looking at their month reads what is on without tapping each day; someone opening an event sees
when it is and who is coming together; a person who uses the keyboard, zooms in or has scripts off
gets the same page in the same order; long names stay readable in both themes; and a phone shows what
it showed before.

- **Decided** (owner, 2026-12-25), each with the way it doesn't go:
  1. *It starts at a tablet held sideways.* Held upright it stays one column, not two narrower than a
     phone's.
  2. *Only the calendar grows out of the column*, so the heading and List and Calendar stay put; not
     the whole page with it.
  3. *Names of events in the days come with their times*, though a long name is cut sooner.
  4. *An event's notes stay under its people*, the order phones have. When many take part, the left is
     empty beside the end of their list.
- **Hours shows Monday to Sunday**, as Days has its weeks, not seven days from the first option's. The
  owner saw it in the drafts and wasn't asked.
- **Not in rc75:** a layout for a tablet held upright; hours or weeks in the calendars of rc72; the plan
  editor's weeks side by side; a menu down the side; settings pages; dragging between days in Hours.
- **Slices, one PR each, no migration:** B1 where wide starts, and the layout the pages share · B2 Ask ·
  B3 the calendars · B4 an event's page. Each updates the reference screenshots it changes: those at
  the PC's size (1280 × 900), which the tests already take. No new size is added to them; a tablet
  held sideways, one held upright, a very wide screen and a PC zoomed in are checked by
  where things are, not by pictures.

### A year ahead (rc76 — the list by month, and twelve months on one page)

The owner, 2026-12-25: "I probably want to see year ahead instead of just month/14 days, as I would
like to use the app to plan my year." And an event saved from the phone months ahead is hard to
find: What's on has it at the very end of its list, and neither its calendar nor Your events has it.

**How far.** This month and the eleven after it, so on 25 December through 30 November. It is the
same everywhere below, and is called *the year* here.

**Your events** (home's All and Mine).
- **The list goes on by month.** After the 14 days by day (rc62), each month of the year with
  anything in it has a heading and its rows, each with its date. They are not folded: *Later*
  (rc62) now holds only what is after the year. *Past* stays as it is.
- **In those months:** your events, the options of open questions you're in, and what you saved
  (rc61, rc74). *Amends rc62 and rc73*, where a later option showed only while it waited for you.
- **An event that repeats is one line in each month**, with how many dates it has there and the
  first: "Choir · 4 times, from Tue 5 Jan". The 14 days still show each date.
- **From calendars you follow, only the 14 days**, as now, so weekly classes don't bury your plans.
- **The calendar** (rc72) has the same: what you saved is on its day however far ahead.

**What's on.**
- **It reaches the whole year.** The days through the end of next month are listed as now (rc72).
  Each month after them is one line with how much is on, "March · 14 events", and opens that month
  by day, on a page of its own address, with the same settings (what clashes, With people I know,
  what's around here).
- **What you saved is not folded away:** it is listed under its month's line. *Saved, further
  ahead* goes, being this; what you saved for after the year is under *Later*, folded, as in Your events.
- **What you saved is never left out for clashing.** You chose it, so it stays, dimmed, and says what
  it clashes with. *Amends rc58* for saved events alone.
- **Its calendar** turns month by month through the year.

**Year, a third view** beside List and Calendar on those two pages: twelve small months, the days that
have something marked.
- It shows what the page's calendar would show in each month. In Your events, that is what you
  follow for 14 days only.
- **The month is what you tap**, not its days, which are too small for a finger: it opens in
  Calendar. Its link says the month and how many days have something, for a screen reader too.
- Two months side by side on a phone, four from where wide starts (rc75). Days before today are muted.
- It is drawn on the server and needs no script. The choice is kept on the device, as the others are.
- One month's page of What's on has no year of its own: Year there leads to the page that has it.

**Busy times.**
- **Yours** are checked for the whole year.
- **Google's** are asked for only for the days a page lists, at most 64 at a time (rc72). Google
  documents no limit on the range, and this relies on none. The Year view doesn't ask, and says that
  Google's busy times aren't counted in it.

**What is kept.** A followed calendar's events are kept 366 days ahead in place of rc72's 62. The other
bounds stay: 2000 events from one calendar and 2 MB read. Past 2000 the furthest are left out, and
Calendars you follow says so, as now. The number kept grows about six times for a calendar of weekly
classes, and nothing for one that only publishes its next few weeks. An instance fills up as each
calendar is next read whole, not at once.

**Done** is: the owner opens Year and sees which months are full; taps one and sees what is in it;
an event added from Facebook for next summer is in Your events, under its month, without looking for
it; What's on lists a concert ten months ahead; and with scripts off all of it is there.

- **Decided** (owner, 2026-12-25): the list by month and a Year view; your events, open questions and
  what you saved for the whole year; calendars you follow for the year in What's on only.
- **Not asked, for the owner to say otherwise:** a repeating event as one line in each month; What's
  on's later months as lines that open; what you saved never left out for clashing.
- **Not in rc76:** Year on a group's page; the year in the Ask page's calendar; school holidays or
  public holidays; printing; more than a year.
- **Slices, one PR each, no migration:** Y1 your list by month, with what you saved in it and on the
  calendar · Y2 What's on for the year, and 366 days kept · Y3 the Year view.

### Report a problem (rc77 — what went wrong, in a link)

The owner, 2026-12-25: "a way to file bug reports from inside of an app", and "I would rather share
specific link to a problem where you could see session and logs directly, instead of current 'I
describe it, you try to reproduce it'".

**What is missing today.** A page that fails says only "Internal Server Error", on an empty page. The
log then has the error as it was thrown, which may quote what someone typed (§14), and not which page
it was. Nothing connects what a person saw with a line in the log.

**When a page fails.**
- It is a WhenDoWe page: "Something went wrong. It's our fault, not yours", **Report this problem**, and
  a short code such as `K7QM-2XRD`. A page you were opening has **Try again**. After something you sent
  there is none, as it can't know what was saved: it says that it may not have been, and to look
  before sending it again.
- One log line has the same code: when, the method, the page's *pattern* (`/event/:id`, never the
  address), the kind of error, the version, and where in our own code it happened. Never the error's
  own words, an id, an address or a query string.
- A GET still writes nothing (§13). What the report needs is encrypted into the form's hidden field with
  the token cipher (§13), good for a day. It is stored only if the person sends the report. An instance
  with no encryption key can carry only the code, and takes reports only from someone signed in.

**Reporting.** **Report a problem** is in the account menu on every page, in the app too since
it shows the same pages, and on every page that failed, for someone without an account as well.
- It asks one thing: "What happened, and what did you expect?" At most 2000 characters.
- Under it is **What is sent with it**, written out in full before anything is sent:
  - the page's pattern, the time, the code if there is one, the instance's version;
  - the browser and system, the window's size, light or dark, the text size, the time zone;
  - your last 20 steps: the pattern of each page, when, and how it was answered;
  - errors of the pages' own scripts;
  - if you sync a calendar: whether it is connected, when Google last renewed access to it, and the last
    failure's kind. When it was last read is stored nowhere, since a tick that changes nothing writes
    nothing (§11).
- **Not sent unless you add it:** events' names, people's names, addresses, ids, or what you typed elsewhere.
  The form says so, and says that the words you write are sent as you write them.
- **The steps stay in the browser tab** until the report is sent: nothing on the server follows what
  anyone does. They go when the tab closes, and at sign-out.
- Without scripts there are no steps and no window size; the rest works.

**Adding more.** Owner, 2026-12-25: the reporter "should be able to easily divulge more than just
screenshot". Under what is sent is **Add more, if it helps**, a tick for each, all off every time:
- **The page as I saw it:** its words, events' and people's names included.
- **The event** (or question, or group) **it is about,** when the page was one: what is stored of it, its
  history, and what the calendar sync last did with it.
- **Where I was, exactly:** the steps with their real addresses in place of patterns.
- **Pictures:** up to three, treated as pictures are in rc68 (type checked, metadata removed). With
  scripts a large one is made smaller first, whole, and shown as it will be sent. One account's
  reports together keep at most `PICTURES_PER_ACCOUNT`; past that the rest of the report is kept and
  the page says the pictures weren't.

- It is offered only to someone signed in: without an account nobody could take it out again.
- Each tick opens to show what it adds, before sending. **Add everything** ticks all but the pictures.
- It adds only what the reporter can see themselves, at their own tier (§9): a report shows its reader
  nothing that the reporter couldn't have told them. Other people's email addresses are left out unless
  the reporter sees them on that page.
- **Never, ticked or not:** what lets someone in. Sign-in, answer, share and feed links lose their token,
  and form keys, cookies and calendar credentials are not read at all.
- What was added can be taken out again, or more of it added, from the report's own page by the
  reporter, signed in as themselves; the link alone can't change anything.
- If the event changed after the form showed it, nothing is sent and the form shows it again.
- When names are in it, the page beside the link says so: "This has names of events and people in it."
- Names stay as long as the report does. Someone named in another person's report who deletes their
  account is still named in it until it goes, at most 30 days after it was sent (owner, 2026-12-27).
  The privacy page has to say so.
- Without scripts, the page's words and the steps aren't offered; the event and the pictures are.

**The link.** After sending, the page shows the report as it was stored and **a private link** to copy,
`/problem/<token>`.
- Whoever has the link can read that report and nothing else. It signs nobody in. Only its hash is
  stored, the page is `no-referrer` and `no-store`, and the token is never logged (§13).
- The same address with `.txt` is the report as plain text, for a person or a coding agent helping with
  it. What the reporter wrote is data there, marked as theirs, and never instructions.
- The report and its link go after 30 days, or when the reporter deletes it, signed in, or with their
  account. One sent without an account stays its 30 days, since the link alone can't change anything.

**Who sees it.** The reporter, whoever they give the link to, and the instance's operators (rc43,
rc60), who have a list of reports on the operator page, which doesn't say who sent
them. The form says that before it is sent. Nothing is sent to WhenDoWe's makers, to GitHub or to any other service.

**Limits.** 10 reports a day from one account; 20 a day altogether from people without one, who can
report only from a page that failed. Past that it says so and shows the text to copy.

**What it is not.** No recording of the screen or of what is on a page: it would hold other people's
names and events. No error-tracking service: a third party would hold the same (§13).

```sql
-- rc77, additive (§16).
CREATE TABLE problem_report (
  id          text PRIMARY KEY,           -- UUIDv7
  person_id   text REFERENCES person (id) ON DELETE CASCADE,   -- NULL: someone without an account
  token_hash  text NOT NULL UNIQUE,       -- SHA-256 of the link's token
  code        text,                       -- the failed page's code, as in the log
  words       text NOT NULL,              -- what the reporter wrote
  facts       text NOT NULL,              -- JSON, checked by zod: exactly what the form showed
  added       text,                       -- (B4 adds it) JSON, checked by zod: what the reporter ticked; NULL: nothing
  created_at  text NOT NULL,
  expires_at  text NOT NULL
);
CREATE TABLE problem_picture (            -- (B4)
  id          text PRIMARY KEY,
  report_id   text NOT NULL REFERENCES problem_report (id) ON DELETE CASCADE,
  type        text NOT NULL,
  data        blob NOT NULL               -- metadata removed (rc68)
);
CREATE INDEX problem_picture_report_ix ON problem_picture (report_id);
CREATE INDEX problem_report_expires_ix ON problem_report (expires_at);
CREATE INDEX problem_report_person_ix ON problem_report (person_id, created_at);
```

**Done** is: a page made to fail in a test shows a code, and the one log line has the same code and
none of the event's words; the owner reports a problem from the phone, pastes the link, and whoever
opens it can say which page, which version and which steps without asking; what is stored is what the
form showed; with nothing ticked, an event's title used on the way there is nowhere in the report; with
everything ticked it is, and still no token is.

- **Decided** (owner, 2026-12-25): names can be in a report, but not by default, and the reporter can
  easily add more than a picture; other people's reports go only to whoever runs the instance.
- **Chosen here, for the owner to say otherwise:** 30 days; 20 steps; the limits.
- **Not in rc77:** what the app does outside its pages (its calendar sync on the phone), which
  needs the app's own part and is the next one to add; a mail to operators; answering a report.
- **Slices, one PR each:** B1 the failed page, its code and its log line, no migration · B2 the report,
  its link and its end (the table) · B3 the steps, and the operators' list · B4 Add more.

### Every date, and one way in (rc78 — an option's events, a new event, a group's page, the app's calendar)

Owner decisions, 2026-12-26, after using what is built.

**Someone asked sees every date.** An option of several events was shown to a guest as its name, how
many events it has, and its first and last day, so they were asked to say yes to evenings they
couldn't see.
- On the emailed link and on the shared link, such an option lists **every one of its events**: the day,
  the time, its title if that differs from the question's, and the place. None is left out. A long
  list may fold its later part, which opens in place.
- *(rc79)* The question's own page lists them too: a member answers there and nowhere else. A date says
  its year when it isn't this one, so that "Tue 5 Jan", read in December, can't be last January.
- **Several options are lettered in the list**, A, B, as they are in the table and the calendar, so "B"
  means the same in every view and in the chat. *Amends rc65*, whose list had no letters.
- As the list now shows their times, the page says whose clock they are on (rc73).

**One form for a new event.** An event of your own had a form; one only to keep in mind could be
made from a web page or from the phone (rc61, rc74), and not simply typed in.
- **New event** is the same button on Your events and on What's on, and opens the same form.
- The form asks where the event goes: **In my calendar** or **Just in What's on**. Opened from Your
  events, the first is chosen; from What's on, the second. Either can be changed.
- **Just in What's on** makes a saved event (rc61): a maybe that only you see, with no people in it. Its
  Going and Invite people are how it becomes more than that, as for any saved event.
- **In my calendar** makes an event as the form does now.
- `/save` stays, for the bookmark and the phone app, which come with something already read.

**A group's page starts with what's next.** Its events were in the order of their first dates, so a
choir that began last year stood above Friday's dinner.
- **The next event is first**, then the others by date. One that repeats stands at its next date.
- **Past events are folded** under them, the newest first.
- It is still the events you may see, each at your tier (rc15), and the calendar beside the list (rc72)
  is unchanged.

**The app's calendar works, or it doesn't.** In rc74 the phone's calendar was turned on in one step and
connected to an account in another. Between the two it was on, yet what was added to it stayed
on the phone.
- There is **one state: working**, which is on and connected, **or not**. Every screen of the app that
  mentions the calendar says the same one.
- **Turning it on goes straight on to connecting.** The instance's page still asks before it lets the
  phone in, exactly as in rc74; only the search for a second button goes.
- Stopping half-way leaves it not working, and said to be.
- The calendar is made once the account has agreed. What connecting needs to finish is kept in the
  phone's protected storage for up to an hour, so that Android closing the app doesn't lose it.

**Lists say whose clock a time is on**, as event pages do since rc73. A page of events names its zone
once, "Times are in Prague, unless one says otherwise", and a time on another clock names its own.
Today is read in the zone most of your events are in, as no zone is stored for an account.

**Before production.** Every request has a size limit, generous for a form and set apart for pictures.
An instance refuses to start with settings that are unsafe on a real address, such as mail that is
printed to the log.

**The nightly mutation run** keeps its progress from one night to the next, and says how far it got (§9).

**Done** is: a friend asked about a course of six evenings reads all six, with their times, on the link they
were sent; the owner types a concert into What's on without it entering
their calendar; a group's page opens on what the group does next; and someone who turns on the app's
calendar either has it working at the end or is told, wherever they look, that it isn't.

- **Decided** (owner, 2026-12-26): all of the above.
- **Left to the slices:** how long a list is before it folds, and the words for a calendar that isn't
  working.
- **Slices, one PR each:** G1 every date, and the letters · W1 a new event from What's on · N1 a group's
  page · A1 the app's calendar. The nightly run is a change of its own.

### A calendar of your own (rc79 — adding on a day, hours, dragging, skipping a date, your past)

Owner decisions, 2026-12-26, for living in WhenDoWe as one's own calendar, after a review of what
is built with that in mind.

**Adding is one field and two buttons, side by side: Add, then Ask when.** Ask when was the one main
button on Your events (rc62, rc72), and New event a link under the page.
- **Add** puts what is typed in your calendar. **Ask when** starts a question with it, as now.
- **A time and a length in what is typed are understood**: "dentist 14:30 1h". What was understood is
  shown before Add is pressed. Where it isn't sure, or the page's script isn't there to show it, Add
  opens the New event form (rc78) filled in, and nothing is saved until that is sent.
- **Every day of the calendar can be tapped**, an empty one too, and what is typed goes on that day.
- People, repeating and the rest stay on the form, a tap away.
- An event nobody else is on is **deleted in one step**, with Undo.

**Hours, beside the month.** The month is for days; Your events' calendar gets an hour grid as well.
- It is the Ask page's (rc46, rc75), with its words, **Days** and **Hours**: the whole week from a
  tablet held sideways up, four days at a time on a phone, where seven columns would leave no room
  for a name or a finger. It opens at the first start of the days shown from 6:00 on, or at 7:00: a call in
  the small hours is a scroll up, and shouldn't open a whole week on an empty night. Where fewer fit
  side by side than there are, yours come before a maybe, and a count opens the day.
- What has no hours, all-day events and those of several days, is in a row above them.
- It shows what the month shows: yours, a maybe as a maybe, an option by its letter, your busy times.
- An empty hour can be tapped, as an empty day can. *Amends rc72*, which had no hours here.

**Dragging makes one event as long as the drag.** In Days across days, an all-day event from the
first to the last; in Hours down the hours, one from the first to the last, on into the next day if
the drag goes there.
- **With a mouse, drag. With a finger, hold, then drag.** The hold is what tells a drag from
  scrolling, so a finger can cross weeks and hours too. *Amends rc47*, where an empty hour could only
  be tapped, and where every input had the same gesture. Ask's Hours gets the same drag; along a week
  in its Days a finger still needs no hold.
- **Letting go saves nothing.** The field opens with the days or hours in it, for a name, then Add
  or Ask when. Leaving it leaves no trace.
- The form does all of it without dragging, and without JavaScript (rc47's rule).

**A reminder, set once**, in the phone app: before all of your events, an hour, ten minutes, a day, or
never. The app writes it on the entries in the phone's own calendar (rc74), and the phone rings, with
no connection too. A maybe never rings, and nor does an event you aren't going to. To try on a phone
first: that its calendar app rings for a calendar another app made.

**What you add in the phone's calendar is yours, or a maybe**: a choice in the app, a maybe until
changed. *Amends rc74*, where it was always a maybe: right for a concert, wrong for the dentist.

**Your own past stays.** An event that only you are on is kept until you delete it, or your account.
- One with anyone else on it goes after its period, as now, for they didn't choose to be kept. So
  does one from a group, and what was only a maybe.
- The event's settings say which it is. Adding someone puts it under a period again, and says so.
  *Amends rc23*, by which nothing is kept for ever.

**Skip one date of what repeats.** An event's page lists its next dates, each with **Skip**. A skipped
date is on no page, feed or calendar, and isn't busy; it stays in the list, with **Put back**.
- It takes who may change the event, is for everyone on it, and is in its history.
- It is kept in `exdates`, there since the first schema (§10). **Nothing else about one date can be
  changed**: to move one, skip it and add an event. *Amends §16*, which had no such change at all.

**Your Google events by name.** rc41 left room for it: beside your busy times, for you only.
- Off until you turn it on, for the calendars you tick. No new permission (rc41).
- Names are fetched for the days on screen and dropped. None is stored, logged, or shown to anyone
  else, and the page doesn't wait for them.

**Not in rc79:** tasks, which may come, and are left alone on purpose; moving one date of a series;
hours on What's on or a group's page; the year with its shape, search, and moving in from Google,
each to be decided on its own.

**Done** is: the owner adds the dentist by typing it on a tapped day, a trip by dragging over its days
and a rehearsal by dragging over its hours; is reminded by the phone; skips one week of a class; and
finds last year's dentist still there.

- **Left to the slices:** the words that are understood, and in which languages; how long the hold is;
  what a phone shows while something is dragged past the screen's edge.
- **Slices, one PR each:** E1 one field, two buttons, any day · E2 deleting in one step · E3 the reminder,
  and yours or a maybe · then production comes first if it is ready · H1 hours · H2 dragging · K1 your
  own past · S1 skipping a date · N1 Google's names.

### Restoring, and a calendar that can't be reached (rc79 — before production)

Owner decisions, 2026-12-26, on what the review before production left open.

**A copy of the deletion list outside the database.** rc78's commands take the list out before a
restore. If the database is lost altogether there is nothing to take it from.
- **Once an hour** the instance writes the list as a new file, named by its time, **somewhere else than
  the database**: on Node in a folder the operator names, on Cloudflare in a private R2 bucket.
- **It never writes over an earlier one**: a database that came back empty would replace the only
  good list. Files older than a week are deleted, once a new one is written. Restoring takes the
  newest from before the loss. One that can't be written is tried again the next minute, and logged.
- An instance with nowhere set doesn't write it, and says so in its log when it starts. The README
  says what is then lost.
- This is a write each hour with nothing changed, outside the database, so §16's rule stands.

**"Stop emailing me" survives a restore.** The list carries the opt-outs too (rc24), and giving it back
makes them what they were when it was taken: one made since the backup is there again, one taken
back since stays taken back.
- They are hashes of addresses, and someone who tries addresses can tell whether one is in it. So
  the file is kept as carefully as a backup.

**Trying again has an end.** A refused grant ends a connection at once (rc40). Any other failure was
tried again for ever, the last ones an hour apart, and could hold up deleting the account.
- **Deleting an account waits for Google a day at most**, whatever is wrong: rc40's rule for the copies
  now covers an unreadable key and anything else. After it the account goes, and what couldn't be
  removed or revoked is left at Google, as the page said it might be.
- **One event Google keeps refusing for a day**, while others go through, is left alone until it
  changes. Its page tells the person whose calendar it is what is there instead: it isn't in your
  Google calendar, or is there as it was before, or is still there though it should be gone.
- **A calendar nothing has worked with for three days is stopped**, as a refused grant is: it isn't
  tried again, every page of its owner's shows **Reconnect Google Calendar**, and one email says so.
  Both say it couldn't be reached, not that Google refused. Longer than for an event, since it asks
  its person to do something: a weekend without a connection shouldn't.
- **Disconnecting with *Remove them* ends then too**, leaving at Google what couldn't be removed; and
  a key that can't be read no longer stops anyone from disconnecting.
- **Only time spent trying counts.** Neither limit runs while the instance is off, and an event's
  doesn't while the calendar itself is down. Anything that works starts the calendar's again; a
  change to an event, or reconnecting, starts the event's.
- **How often:** a minute after the first failure, then twice as long each time, an hour at the most.
  A calendar without a key that can be used waits the same way, instead of being tried every minute.
- *Owner decision, 2026-12-28:* a day and three days. Both were a week, which was far too long.
- *Amends §12*, where a failed copy was retried from `retry_at` without end.

**Slices, one PR each:** Q1 opt-outs in the list, and an account's day · Q2 the hourly copy, with a step for
each kind of instance · Q3 a day or three, then stop. *All three built, 2026-12-28.*

### Invited people, limits, and removing someone from a group (rc80 — before production)

Owner decisions, 2026-12-30: invited people only, whose guests need nobody's approval, and organizers
who can remove a member and write to them. Production starts small, and may grow to friends of friends
nobody here knows, so what one account can make has a bound, and nobody waits for the operator.

**Who can make an account.** `SIGN_UP` is `open` (as until now, and the default) or `invited`.
- **Invited means that someone already on the instance named the address**: put it on an event or a
  question, or invited it to a group. That is all it takes: a friend's guests sign in, make events of
  their own and bring theirs, and the operator approves nobody. An address in `OPERATOR_EMAILS`, and
  one an operator gave a capability to (rc43), counts too.
- **Someone who answered by a shared link** (rc30) and confirms with their email counts as named by
  whoever shared it.
- **The sign-in page says the same to everyone:** *If someone here has added this address, a sign-in
  link is on its way.* It never says whether that is so, since that would tell anyone who is on the
  instance. To an address nobody named, nothing is sent.
- **Sign in with Google** follows the same rule. There the address is proven, so it is told plainly:
  *This instance is for people someone here has added.*
- Answering never needed an account, and still doesn't.

**What one account can make.** The limits count what one account made in the last day, inside the
statement that makes it, as the mail cap does. They are far above what a person does by hand, and are
settings.

| | Default | Setting |
|---|---|---|
| Events a day | 100 | `EVENTS_PER_ACCOUNT_PER_DAY` |
| Questions a day | 50 | `QUESTIONS_PER_ACCOUNT_PER_DAY` |
| Groups a day | 10 | `GROUPS_PER_ACCOUNT_PER_DAY` |
| Calendars followed, at once | 20 for a person, 20 for a group | `FOLLOWS_PER_OWNER` |

- Reaching one refuses that one thing and says when it lifts. What was typed stays in the form.
- Events a phone adds (rc74) keep the limit they have.
- *As built.* What was made is counted, not what is there: something deleted, left or handed over
  still counts for its day. A question's events count when it is decided, for its organizer. Of
  invitations to a group, only one still open names its address. The count is rows of its own,
  which go after a day and with the account:

```sql
-- rc80, additive (§16)
CREATE TABLE account_made (                -- what an account made in the last day: never which
    id          text PRIMARY KEY,
    person_id   text NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    kind        text NOT NULL CHECK (kind IN ('events','questions','groups')),
    n           integer NOT NULL,          -- how many at once
    created_at  text NOT NULL
);
CREATE INDEX account_made_person_idx ON account_made (person_id, kind, created_at);
```

**Removing someone from a group.** Until now only leaving ended a membership, though rc68 speaks of
being removed.
- **An organizer removes a member**, from the members list, on a page of its own that says what
  happens. Not another organizer, and not themselves: that is leaving.
- **It does what leaving does**: their link to the group's feed, their nickname and picture go, and
  they are on nothing made from the group afterwards. An invitation still open for them ends too. They
  come back only by a new invitation.
- **Events and questions they are already on stay as they are**, unless the organizer says otherwise:
  the page lists the group's coming ones that this organizer may remove them from, each with a box to
  tick. None is ticked beforehand.
- **The group's calendar links** (rc36) may be known to them. The page offers to make new ones, and
  says that everyone who uses the old one has to add the new one. Not ticked beforehand either.
- **Telling them is the organizer's choice.** The page has a message field, empty. Left empty, nothing
  is sent and nothing says it to them: the group is no longer among theirs. With something written,
  one email goes out: that they are no longer in the group, and the message, marked as the organizer's
  words and with their name. It counts against the organizer's share, an opt-out stops it (rc24), and
  the page says whether it went. Without email (rc60) there is no field, and it says to tell them
  yourself.
- **Nothing is kept about it**: not the message, not who removed whom, not that it happened. The other
  members aren't told, and see a list without them.

**Not in rc80:** stopping an account for the whole instance; a limit on how many people an account may
invite over its life.

**Slices, one PR each:** L1 events, questions, groups and followed calendars per account · I1
`SIGN_UP=invited` · G1 removing someone from a group. *All three built, 2026-12-30.*

### The first lines of a long list (rc81 — before production)

Owner decision, 2026-12-30: twenty lines, then a link to the rest. Someone on hundreds of events has a
home page that still opens, and quickly.

- **Each heading of Your events draws its first 20 lines**, then **and 12 more**: each of the 14 days,
  each month, *Later*, *Past*, *Needs you*, and the questions waiting for others. So does each day of
  its calendar, and of a group's.
- **The link opens the same page with that heading's lines all drawn**, and the others as they were. It
  is an ordinary link, so it works without a script.
- **Nothing is hidden without saying so:** the counts, the calendar's marks and the year are of
  everything. What you just said you're going to is drawn wherever it comes.
- **Not in What's on:** it lists what you chose to follow, and its script counts the lines on the page.
- **Left for later:** something nicer than a link.

**Slices, one PR each:** the lines · the dates of a series stepped through by our own code (§6).

### Just for you, and what a name says (rc82 — before production)

Owner decisions, 2026-12-30 and 31. A calendar's address can be a key to the whole calendar, and an
email address or a name can say more than its owner meant. Each is shown to those it is meant for.

**Following a calendar just for yourself.** Some calendar addresses are private: whoever has one can
read everything in that calendar. Google calls its own *Secret address in iCal format*.
- **A private address that is recognised** (Google's, at first) is not refused. The page says: *This is
  a private address: anyone who has it can read the whole calendar. You can follow it just for
  yourself*, with **Follow privately**. It can't be followed for a group.
- **Any other link has a box, *Just for me***, not ticked: most private addresses can't be told from
  public ones. It can be changed later on the calendar's own line, except for a recognised one.
  Someone who followed the calendar through you before that keeps following it.
- **What private means:** only you see its events in What's on. It can't be suggested for the directory
  or claimed there. Your own page names it and its site, without the rest of the address.
- **Going still works** (rc59), and makes an ordinary event of yours with its title, time and place. If
  others are on that event, or you tell someone you're going (rc70), they see that much, and neither the
  calendar's name nor its address. There is no **Follow this calendar** on it.
- **Any other told event keeps Follow this calendar**, while the teller still follows it and not
  privately, or it is in the directory. Following works by the calendar's id. The address itself is
  shown to whoever pasted it, and to everyone signed in when the directory lists it (rc71).
  *(Amended before F2: so a follow keeps who pasted its address. Anyone else who has the calendar,
  by its id or as a member of a group that follows it, sees the site it is on, in their export too.
  Your own follows from before count as pasted by you. Who pasted a group's wasn't kept, so those
  show the site alone until an organizer pastes the address again.)*
- **Follows from before:** one of your own with a recognised private address becomes private. A group's
  stays, since its members use it: its address is no longer shown, and its organizers are told on the
  group's page why, with **Stop following**.
- Your export has the address, as it is yours. Nothing logs it.

**In a verified event or question, answering shows your email.** This amends rc42, which shows
everyone's address from the start.
- **An address is shown once that person has answered there**, from their own email or signed in. Until
  then they are named as in any other event (rc21).
- **The page says so before they answer**, beside the buttons: *Answering shows your email address to
  everyone here.* So does the mail that asks them.
- **Verifying turned on later** shows nobody's address by itself. An answer given before stays, and its
  page says that answering again shows the address.
- Whoever makes it or turns verifying on is told the same there, and shows their own by doing so.

**Someone you add by typing an address** is shown as you typed them. This amends rc62.
- Until that person has answered there, or chosen a name there, you see the address and the name you
  gave. Everyone else sees the name you gave, or "Guest" and a number. Their account's name and picture
  come with their answer.
- So adding an address says nothing about whether it has an account here.
- *(Amended before A1, 2027-01-01, where the lines above left it open:)*
  - **Answered there** means from their own email or signed in, as for an address in what is verified.
    An answer by a copied link doesn't count: whoever copied it may have given it.
  - **In a group you are both in**, its events and questions show them by their own name from the
    start, also when you type their address: everyone in the group knows them by it.
  - **Picking them again changes nothing.** Someone you know only as they were typed is picked for
    another event or question under the same name, until they answer there. You see their address
    there only if you typed it. The same goes for someone a guest suggests (rc69).
  - **What a question decides** keeps the name they had in it: their own if they answered there.
  - **Removed before answering**, they keep the name they had in the event's history and beside what
    was written in their name. It is kept with the line that says they were removed, and goes with the
    event or with their account.
  - **If the account of whoever typed the address goes**, the name given stays until they answer, and
    nobody is shown the address. `added_by` then holds the person's own id, as it does where someone
    who didn't type the address picked them.
- **New addresses an account can name in a day** have a limit, `NEW_ADDRESSES_PER_ACCOUNT_PER_DAY`, 100
  by default. People you already share something with don't count. It works as rc80's limits do.
  *(Before A2: an address counts wherever it is named: an event, a question, a suggestion or a group
  invite. Naming one again the same day counts again, so the count needs no list of addresses.)*
  *(With A2: a form that names more than there is room for is refused whole, as typed, and nobody of
  it is added. Someone a guest suggests counts for the guest, and not again for the editor who
  invites them. `account_made.kind` loses its CHECK, by §16's second exception.)*

**The people picker names places by the name used there.** This amends rc48. Someone may go by one name
in a group and another elsewhere (rc21). Their line shows the name from the place you most recently
shared, and only the places where they use that same name. Filtered by a group, it shows the name they
use in that group.

```sql
-- rc82, additive (§16). Only a person's own follow is ever private.
ALTER TABLE calendar_follow ADD private integer NOT NULL DEFAULT 0;
ALTER TABLE calendar_follow ADD pasted_by text REFERENCES person(id) ON DELETE SET NULL;  -- who is shown the address
ALTER TABLE event_participant_change ADD shown_as text;  -- on a removal: the name of someone still shown as typed
-- and account_made.kind takes 'addresses', and has no CHECK any more (A2)
```

**Not in rc82:** telling a private address by looking at the calendar; following a Google calendar you
are signed in to, without its address.

**Slices, one PR each:** F1 the migration and following privately · F2 told events, and where an address
is shown · V1 addresses in what is verified · A1 someone added by address · A2 the limit on new
addresses · K1 the people picker.

### A picture and an emoji (rc84 — telling events apart at a glance)

Owner, 2027-01-02: every event looks alike, where Facebook's have an image on top. Events get **a
picture** and **an emoji**, falling back to their group's and to the calendar they come from, and
both are shown, small, wherever events are listed.

**Two things, each optional.**
- **Picture:** wide, on top of the event's page. Uploaded as an account's picture is (rc68).
- **Emoji:** one, in a field of its own beside the name, with a few to tap. The phone's own keyboard
  has the rest, so there is no picker to load. The server keeps exactly one emoji, or refuses.
- Both belong to an event (all of a series at once), a question, a group, a calendar you follow and a
  saved event. A question's go with it to the event it becomes, and a saved event's when you go.
- **Typed first in a name, an emoji is taken as the emoji**: "🧗 climbing 18:00" beside Add, and
  likewise in the name of a followed event, where the page draws it as the mark and the rest as the
  name. Nothing that was stored before is rewritten.

**Falling back, each on its own.** The event's, or else its group's, or else its calendar's. So an
event with an emoji and no picture can have its group's picture on top and its own emoji by its name.

**Where they are shown, the same way everywhere.**
- **On top of a page:** the event's, the question's, the group's, and the pages people answer on, with
  or without an account. The band is as wide as Facebook's (1.91 to 1); the picture is kept whole and a
  tap shows all of it, as a poster is taller than the band. With an emoji and no picture, a lower band
  in its calendar's colour, the emoji large on it. With neither, nothing: the page is as it was.
- **In a list:** the same at thumbnail size at the end of the row, on Your events, What's on, a group's
  page and *Needs you* alike. With neither, the row is as it was.
- **In the month, the hours and before a name in a list: the mark.** The emoji in a ring of its
  calendar's colour, in place of the dot; yours has the ink's ring, as its dot is ink today. With no
  emoji, the small picture in the ring; with neither, the dot. An option keeps its letter (rc46).
  Where a day has more than fit, the first with an emoji, or else the first, and how many more: a plain
  haircut in the morning shouldn't hide the evening's climbing.
- The mark and the picture say nothing that isn't there in words: screen readers pass over them, but
  for a picture's description, which its form asks for and doesn't need.

**Who sets them, and who sees them.**
- Whoever may change an event's name; a question's organizer; a group's organizers; for a calendar,
  whoever follows it, for themselves, or a group's organizers for the group's follow. Changing an
  event's is in its history.
- **They are yours to put on, not the source's.** Giving an event you follow and go to a picture or an
  emoji isn't an edit of it: it goes on following its calendar (rc59), and no one is asked to look again
  (rc13). It is marking it, where a new name or time would be changing it.
- **Whoever sees the name sees both.** Someone who sees only *Busy*, or its line (rc69), sees neither.
- A group's are seen by everyone invited to its events, in the group or not. The form says so.

**Bringing the picture along with an event saved from a page.** *Amends rc61*, whose bookmarklet reads
words only. It also reads the address of the page's picture (schema.org `image`, `og:image`).
- **Still nothing is fetched by the server.** The browser, on that page, loads the picture, makes it
  small, and hands it over in the part of the address after `#`, which browsers never send to any
  server. The save page draws it on a canvas, clears the address, and asks **Keep this picture**. Only
  Save sends it, as an upload like any other. The content policy is unchanged.
- **A site can refuse its picture to a script.** Then the page says so: copy the picture and paste it,
  or choose a file. Pasting works on every form with a picture. Without scripts there is the file field.
- Signing in on the way loses the picture, and the page says so.

**Kept as an account's picture is** (rc68): the same types, the same check that never decodes, metadata
taken out, a random address that is the permission, never logged, served with the same headers.
- The browser makes two: at most 1200 px on the longer side, and a small one for lists. Without scripts
  there is only the one sent, within rc68's limits, and lists draw that, loaded as it is scrolled to.
- **A bound:** `EVENT_PICTURES_PER_ACCOUNT` (default 50), counting what an account uploaded. Reaching it
  says so, and removing any frees one.
- **It goes with what it belongs to**, at the same moment: an event's with the event, at its period's
  end too. Replaced, the old one goes at once. An account's deletion leaves those on events that stay,
  as it leaves the event's words, and forgets who uploaded them. The export has those you uploaded.
- An instance's operators can remove any, by the address of the page it is on (§13, notice and action).
- Lists read one more id per row, never the bytes, within §9's limits (rc83).

```sql
-- rc84, additive (§16). On canonical_event, plan_thread, person_group, calendar_follow, saved_event:
--   ADD emoji text
CREATE TABLE cover (                          -- the picture on top of something, and its small copy
    id          text PRIMARY KEY,             -- random, 128 bits; new on every upload
    event_id    text REFERENCES canonical_event(id) ON DELETE CASCADE,   -- exactly one of these five
    thread_id   text REFERENCES plan_thread(id) ON DELETE CASCADE,
    group_id    text REFERENCES person_group(id) ON DELETE CASCADE,
    follow_id   text REFERENCES calendar_follow(id) ON DELETE CASCADE,
    saved_id    text REFERENCES saved_event(id) ON DELETE CASCADE,
    uploaded_by text REFERENCES person(id) ON DELETE SET NULL,
    type        text NOT NULL CHECK (type IN ('image/jpeg','image/png','image/webp')),
    bytes       blob NOT NULL,                -- metadata already removed
    small_id    text UNIQUE,                  -- the small copy's own address; NULL when none was sent
    small_type  text CHECK (small_type IN ('image/jpeg','image/png','image/webp')),
    small       blob,
    described   text,                         -- what the picture shows, for who can't see it
    created_at  text NOT NULL
);
```

**In other calendars, later and apart.** An emoji before the name in Google Calendar and in feeds is a
slice of its own: a name changed in Google comes back (rc53), so what was put before it must be taken
off again, and an emoji removed there must not look like a renaming. Until then those have the name alone.

**Small pictures of your own instead of an emoji: last,** once emoji have been in use. A group's people
add square pictures and use them as marks. Google and email can't show them, so there is only the name.

**Not in rc84:** pictures read from a followed calendar's feed; pictures in emails, or in the card a chat
draws for a link (rc25); cropping by hand; a colour for a group.

- **Slices, one PR each:** E1 the emoji, its field and what is typed (migration first) · E2 the mark, in the
  month, the lists and the hours · P1 a picture on an event: the table, uploading, the band · P2 on groups,
  questions, followed calendars and the pages people answer on · P3 small, in the lists · B1 the picture from
  a page · G1 the emoji in Google and feeds · S1 small pictures of your own.
- **Done** is: the owner sees in their month which evening is climbing without reading it; a group's next
  event has the group's picture with nobody adding one; an event saved from Facebook arrives with its
  picture, or says why not; a guest sees it on the page they answer on; someone shown *Busy* sees none of it.

## 11. Core reconcile loop

**Worker tick (runs on a schedule; see §12 poll-first):**

```
for each calendar_connection:
    PULL: changes, new_cursor = provider.list_changes(connection.sync_token)
          (on cursor-expired error -> full resync)
    for each changed provider_event in changes:
        classify_and_apply(connection, provider_event)   # see below
    connection.sync_token = new_cursor

for each projection where state in ('pending_create','pending_update','pending_delete')
                       or (state = 'error' and retry_at <= now()):
    PUSH: reconcile_projection(projection)               # see below
```
(The selector must respect `retry_at` — scanning plain `state != synced` would re-hammer every
errored projection each tick, defeating the §12 backoff.)

**PUSH — `reconcile_projection`:**
```
if projection.state == 'pending_delete':
    provider.delete(projection.provider_event_id)        # 404/410 = already gone -> still success
    projection.state = 'deleted'
    return

# Crash-window recovery: if we're about to CREATE (no provider_event_id) it is possible a
# previous tick crashed after the provider accepted the write but before we stored result.id.
# Blind create would duplicate the event. So first look for an orphan by identity metadata:
if projection.provider_event_id is None:
    existing = provider.find_by_metadata(canonical_uid=canonical_event.id)   # Google:
    if existing: adopt it (store id/etag) instead of creating                # privateExtendedProperty
# (This is lookup by explicit identity, not fuzzy matching — consistent with §3.4.)

fields = project(canonical_event, projection.visibility_profile)   # FULL = identity in MVP
h = hash(fields)
if h == projection.last_pushed_hash and projection.state == synced:
    return                                   # already matches -> no-op (idempotency)
nonce = new_nonce()
result = provider.upsert(
    projection.provider_event_id, fields,
    metadata={canonical_uid: canonical_event.id, write_nonce: nonce},
)
projection.provider_event_id = result.id
projection.provider_etag     = result.etag
projection.last_pushed_hash  = h
push nonce onto projection.recent_write_nonces (keep last ~5)
projection.base_revision     = canonical_event.revision
projection.state             = 'synced'
```
*PUSH never decides whether a mirror should exist.* Existence comes from the desired-state policy (§10 deletion model) setting projection states; reconcile only converges to them. This keeps deletion semantics swappable without touching this loop.

**PULL classification — `classify_and_apply`:**
```
if provider_event.recurring_event_id is not None:
    return            # an INSTANCE of a recurring series. In Google, instances inherit the
                      # series' extendedProperties, so the canonical_uid lookup below would
                      # succeed and a per-instance tweak would be misapplied as a series edit.
                      # MVP: skip + log 'skipped_instance_edit' (§14). The designed upgrade is
                      # NOT cleverer sync-loop handling — it's accepting the edit as a row in
                      # event_override / an EXDATE (§10), at which point this branch routes
                      # there instead of returning.

uid = provider_event.metadata.get(canonical_uid)
if uid is None:
    return            # native event we don't manage (unless this connection imports natives - future)
projection = lookup(uid, connection)

if provider_event.is_deleted:
    interpret via desired-state policy (§10 deletion model):
        default policy -> unsubscribe (projection.state = 'deleted', unsubscribed_at = now)
                                             # rc45: the record and its attribution ARE the
                                             # projection row, not a change_log fact, which
                                             # would bump the revision for everyone
        a stricter policy may instead restore (mark pending_update -> next PUSH recreates)
    # Either way: NEVER delete canonical or sibling projections
    return

if is_echo(provider_event, projection):      # see echo detection
    refresh stored etag/markers; return      # our own write reflected back

# genuine external edit:
if projection not editable (read-only profile/role):
    leave as pending_update -> next PUSH reverts it      # or surface as proposal (future)
    return
apply_inbound_edit(projection, provider_event)           # -> conflict resolution + canonical update
```

**Echo detection (3 layers, cheapest first) — `is_echo`:**
1. **Write-nonce, with the etag that write made (rc53):** the read-back's (nonce, etag) pair ∈ `projection.recent_write_nonces` → echo. Not the nonce alone: Google keeps `extendedProperties.private` when a person edits the event there — it must, or `canonical_uid` couldn't find the copy again — so a person's edit carries the nonce of our last write, and a nonce-only test would discard every edit made in Google after it. The etag changes with their edit, so the pair tells them apart, and a stale read-back of an earlier write still matches its own pair.
2. **ETag:** provider etag == `projection.provider_etag` → echo.
3. **Content hash:** hash(incoming fields normalised to our set) == `projection.last_pushed_hash` → echo.
Any one true → suppress.

*Why a nonce **ring**, not a single nonce:* two pushes in quick succession (content A then B) can deliver the notification for A *after* B's bookkeeping has overwritten the stored nonce, etag, and hash. With a single nonce, all three layers miss, the stale read-back of A is classified as an external edit, canonical flips back to A, reconcile re-pushes A… and the system oscillates. Membership in a small ring of recent nonces suppresses these stale echoes; layer 3 stays a fallback for notifications where the provider strips metadata.

**Concurrency & failure windows:**
- **One writer per connection — structural, not locked.** SQLite has no row locks and D1 no interactive transactions, so serialization is architectural (§6): on Cloudflare, a **Durable Object per `calendar_connection`** owns every PULL/PUSH for that connection and its `retry_at` alarms — and holds **no domain data** (§16); on Node, the single scheduler process provides the identical guarantee. Overlapping ticks are impossible by construction, not prevented by locks.
- **Regular ticks are cron fan-out; DO alarms are for retry backoff ONLY.** Each `setAlarm()` bills as a row written — alarm-per-tick polling would spend the entire free-tier daily write budget on scheduling. The cron handler fans out to connection DOs; an alarm is set only when a projection enters `error` with a `retry_at`.
- **Optimistic canonical updates.** Bump revisions with `UPDATE … SET revision = revision + 1 WHERE id = :id AND revision = :expected`; on zero rows, re-read and retry. Pairs with the `change_log` UNIQUE constraint (§10) to serialize history.
- **Batch atomicity.** Commit `connection.sync_token = new_cursor` in the same statement-list `batch()` as that batch's inbound applies — the platforms' shared unit of atomicity. A crash mid-batch then re-delivers the whole batch — which is safe because:
- **Inbound apply is idempotent too.** Re-applying an inbound edit whose fields already match canonical must be a no-op (empty diff → no revision bump, no change_log row). Same convergence invariant as PUSH, in the other direction.
- **Steady-state ticks write nothing.** A fully-synced projection takes the no-op path without touching storage. On D1's free tier the daily write budget is the scarce resource: this is the §6 economic invariant, enforced by the §9 zero-write property.

**Inbound edits are gated by the editor's edit tier** (rc7; WORKFLOWS §3). The `projection not editable` branch above generalises to the owner of the projection's connection:
- **`edit`** → `apply_inbound_edit` (below).
- **`propose`** → the edit becomes a *proposal* (WORKFLOWS §5 lifecycle) attributed to them; their mirror is marked `pending_update` so the next PUSH reverts it to canonical until the proposal is accepted. They receive a token-link email: "proposed — waiting for …".
- **`view`** → mirror marked `pending_update` (revert); they receive "this change wasn't applied — leave feedback → [link]". A *silent* revert is not acceptable: it reads as the app being broken.
In every case the inbound change is a change_log fact (actor = the connection's person). Deletion is the exception and is unaffected by tier: an inbound delete is always an unsubscribe for that person only (§10 deletion model), recorded as the projection's `unsubscribed_at` (rc45).

**Inbound edit / conflict (`apply_inbound_edit`):** map provider fields → canonical. Policy (rc53, §10 *Google Calendar, both ways*): the incoming edit is based on `projection.base_revision`; if canonical advanced, the fields each side changed are compared — different fields both apply, and only a same-field collision falls to the later write, by arrival here, the overwritten change kept in the history. The fields the copy last held are read from `change_log` at its base revision. On accept: bump `canonical_event.revision`, append a `change_log` row (actor, source, field-level diff), then let reconcile drive all *other* projections.

---

## 12. Google integration constraints

- **Scopes (rc40, rc41):** `calendar.events` (events on calendars you can write to), `calendar.calendarlist.readonly` (the list you choose from), `calendar.app.created` (making, and later deleting, a WhenDoWe calendar) and, rc41, `calendar.freebusy` (busy times only, for the picker — §10 *Busy times while you pick*; the free/busy lookup does not accept `calendar.events`). Not `.../auth/calendar`, which could also share and delete every calendar the account has. Every Calendar scope is **sensitive**, none restricted, so the narrow set costs no more to verify than the broad one: public use needs OAuth/brand verification (consent screen + demo video) but **not** the CASA security assessment.
- **MVP stays in "testing" mode:** your own OAuth client, ≤100 test users → no verification, no cost. **Gotcha:** in testing mode refresh tokens expire after **7 days**. Mitigation: re-consent occasionally for the tiny private group, or flip the app to unverified "production" (users click through the warning screen) for long-lived tokens.
  - **rc40:** before MVP-4's acceptance ("the household lives on it") the calendar client is **published to Production, unverified**: a weekly reconnect fails that test. Google allows it — people see "Google hasn't verified this app" once, and at most 100 users can ever grant it — and verification comes before user 101 (§15 *Later*). It is configuration, on the launch checklist, together with Workers Paid (§13 rc14: a pre-Paid instance can mail only verified addresses) when the instance is opened to friends and family.
- **Sign-in shares the client during the trial (rc20):** "Sign in with Google" runs on this same Testing-mode client until it moves to its own Production client, so the test-user list admits people to both. See §13 *Sign in with Google*.
- **Push, with a slow backstop (rc53).** Each connection's calendar has a push channel (`events.watch`), and a notification starts the same incremental `list_changes` a poll would; §10 *Google Calendar, both ways* has the endpoint, its checks, coalescing and renewal. Each connection is also read every 6 hours, since delivery isn't promised. *Before rc53:* poll-first, no webhooks — superseded because on Cloudflare inbound HTTP is the cheap native primitive while polling spends cron, subrequests (50 per invocation on the free plan) and D1 reads. Prerequisites kept from then: channel renewal (channels expire, about weekly), the instance's own HTTPS domain for the endpoint — `whendowe.org`, never `workers.dev` — which Google has required to be verified in Search Console (checked at deployment), and validation of the channel id and token on every notification plus coalescing per connection: forged pokes can't corrupt data (identity + echo layers hold), but each would otherwise trigger a quota-burning `list_changes`, so unauthenticated pokes are a DoS vector.
- **Incremental sync:** use `events.list` sync tokens. On `410 GONE` (token expired), do a full resync — which is **not** just "replay everything": deletions that occurred while the cursor was dead never appear as `is_deleted` changes. Full resync = list all events, classify each as usual, **and** diff the other direction: any live projection on this connection whose `provider_event_id` is absent from the listing has been deleted provider-side → route it through the same inbound-deletion handling in §11. (Note: Google's `privateExtendedProperty` filter needs an exact key=value, so "list managed events" can't be wildcarded — list all, partition by presence of `canonical_uid` in the returned metadata.)
- **Provider metadata:** stamp canonical UID and write-nonce into `extendedProperties.private` (`canonical_uid`, `write_nonce`). Note: `events.list` supports filtering by `privateExtendedProperty` — this is what makes the duplicate-create recovery in §11 possible.
- **Rate limits & retries:** on 429/`rateLimitExceeded`/5xx, exponential backoff with jitter inside the tick; after N attempts set `state='error'` + `last_error` + `retry_at` (capped backoff). Error projections are retried from `retry_at` (rc79: for a day at most, and a calendar for three, §10 *Restoring, and a calendar that can't be reached*), never dropped — convergence includes recovering from transient provider failure. Hard 4xx (invalid field, revoked token) should not retry blindly; a revoked/expired grant sets `connection.status='auth_error'` (the worker then skips that connection's projections) and surfaces in the UI for reconnect.

---

## 13. Security & privacy

- **Encrypt OAuth tokens at rest** (the `*_enc` columns) with WebCrypto AES-GCM — key from env/wrangler secret, never committed, and **never stored in D1** (Time Travel keeps 30 days of DB history; the backups must not contain the safe *and* its combination). Version-prefix ciphertexts (key id byte) so key rotation needs no migration. The refresh tokens are the crown jewels: whoever can read prod secrets can read every user's calendar — which is why the deployments repo (§18) is **credential-human-only**, 2FA-enforced, minimal-membership. The boundary that matters is *credential access*, not repository write access: secrets, API tokens and Environment approvals are the owner's alone, and no agent ever holds a provider credential. Instance *configuration* may be authored by an agent as a PR and merged by the owner, reviewed exactly as product changes are — CI reads credentials from Environment secrets the agent cannot see. An agent that can propose a config diff but never read a token does not widen the blast radius this rule exists to contain. A value may also be bound to its place, what it is for and whose it is, as GCM's additional data: it then opens only there. Both kinds are read; a version that reads them comes before one that writes them, so an instance can go back a version. A calendar link kept to be shown again is shown only if it is the one its row is found by.
- **OAuth flow:** validate `state` on the callback (login-CSRF) and use PKCE. Agents reliably forget `state`; it is gate-worthy.
- **A form that signs someone in comes from its own page.** Signed out there is no session for a CSRF token to come from, so the forms of a sign-in link, a group invite and the setup link carry a mark that their page also put in a cookie of the same browser. Without it nothing is used and nobody is signed in: the link's own page is shown, which names the account and asks.
- **Token links (the account-less surface, WORKFLOWS §2/§9):** the link is the identity, so: single-purpose scope (one action × one event × one person), short expiry, invalidate-on-use for one-shot actions, rotate on resend. (rc12, as built in `response_token`: only the SHA-256 is stored; vote and attend links are *re-answerable* rather than one-shot — people change their minds — so they live until expiry (14 days) or until the action closes, e.g. a poll is confirmed; re-issuing replaces the row, killing the old link; a link never creates a session or an account; the person's tier is re-checked on every use, so removing someone from an event kills their links too.) (rc36: an organizer may also **copy** a person's link instead of emailing it — a POST that issues a fresh one and shows it once, replacing the old, with "this link answers as them" on the page; §10 *Group calendar links and copyable answer links*.) (rc42: a link records whether it was mailed or copied, and by whom; every answer records how it arrived; a person, or a verified event or thread, refuses copied links — §10 *Who really answered*.) **GET never mutates** — the link renders a page; the action is a POST button (email security scanners follow every link and would otherwise "respond" on the user's behalf). Never log URL query strings.
- **All calendar content is untrusted input, both directions.** Inbound titles/descriptions are authored by arbitrary calendar-sharers: escape on HTML render (no raw HTML from event fields), and escape per **RFC 5545 TEXT rules when serializing ICS** — an unescaped newline in a title is a forged `ORGANIZER:`/`ATTENDEE:` line in the feed. Feeds are serializers with injection semantics.
- **Visibility tiers are an authorization system**, not presentation: the §9 visibility-integrity property must hold at the web/view-model layer too. Every event/response route authorizes against the requester's participation row; view-models are built per-tier. `/event/{id}` returning FULL fields to any authenticated person is an IDOR, not a styling bug.
- **Sessions & CSRF:** cookies HttpOnly + Secure + SameSite=Lax; CSRF tokens on all HTMX mutations.
  Over https the cookies that decide who a browser signs in as (the session, the mark in the forms
  that sign someone in, and the Google flow) are named `__Host-…`, which a browser takes only from
  the host itself. Otherwise another host of the same domain, staging beside production for one,
  could sign a visitor in to an account of its own. Their plain names are not read there. An
  instance on http can't use the prefix and keeps the plain names.
- **Several accounts on one browser (rc18, owner decision, whendowe#54).** A person is one verified address (§10), so someone with a work and a personal address, or a household sharing a laptop, holds several accounts. They stay **separate people**. A browser can be signed in to several of them at once, and every page says which one is in use.
  - *The cookie, not the database.* The session cookie carries up to **four** session tokens, the active one first. Each is an ordinary `session` row with its own fixed 30-day expiry. There is no new table and no migration, and **the server never records which accounts share a browser**: no row, no log line, nothing that links one address to another. The link exists only in that browser's cookie.
  - *Reading it.* The middleware resolves every token in the cookie with one parameterised read of fixed arity, and never writes. A token that is unknown, expired or revoked is dropped from the cookie on the next response. That is a cookie rewrite, not a storage write.
  - *Every page says who you are.* The shared layout (§8 `layout.ts`) puts the active address in the page header on every signed-in page, at both widths. *(rc67: drawn as an avatar, with the address beside it when several accounts share the browser, and always in the avatar's accessible name and its menu; §10 The header and home.)* A menu lists the other accounts on this browser as switch buttons, then **Add another account**, **Sign out** and **Sign out of all accounts on this browser**. The menu is plain HTML (`<details>` with POST forms), so it works without JavaScript (rc15).
  - *Adding.* **Add another account** opens sign-in, which is allowed while signed in. Confirming a magic link in this browser adds that account and makes it active. Signing in again as an account already here replaces its token and revokes the old session. A fifth account is refused, saying "sign out of one first", rather than silently dropping one.
  - *Switching* is `POST /auth/switch` naming the target by its session id (a row id, not a credential), with the active account's CSRF token. It only reorders the cookie: **no storage write** (§6). GET never mutates.
  - *A stale tab can't act as the wrong account.* Every form carries the CSRF token of the account it was rendered for, and is checked against the account active when it arrives. After a switch in another tab, an old form fails that check. It is refused with "You switched to *X* in another tab; nothing was changed", never applied as *X*.
  - *Signing out* ends only the active account: its session is revoked and the next account becomes active. *Sign out of all* revokes every session in the cookie and clears it, the step for a shared device. *Sign out everywhere else*, on the account page, is for someone who thinks another person is signed in as them: at once it ends every other session of the active account, disconnects every phone but the one connected in this session, and withdraws a link for another device or a code for the app that is still waiting. This browser stays signed in, and the page offers the button only when there is another session or a phone.
  - *A page you can't see.* An event, poll or group page the active account may not see, while another account on this browser **can**, says "This is visible to *Y*, also signed in here" and offers the switch. Otherwise it is the ordinary not-found page, plus "You're signed in as *X*" and **Add another account**. The response is the same whether or not the thing exists, as far as the accounts in this cookie can tell. The check covers only accounts whose sessions the browser already holds, so it reveals nothing to anyone who couldn't open the page by switching (no IDOR).
  - *Unchanged:* token links (rc12) never create or touch sessions, and a magic link signs in exactly one address. (rc42: a group invite signs in only an address that has never signed in; for an existing account it joins the group and asks for a sign-in — §10 *Who really answered*.)
- **Sign in with Google (rc20, owner decision 2026-10-31).** A second way to prove an address, next to the magic link, which stays.
  - *Scopes:* `openid email`, nothing else. No `access_type=offline`; `prompt=select_account`, so someone with several Google accounts picks one (rc18). The access token is never used and **nothing from Google is stored** — no token, no `sub`. Google's answer proves the address; the session is ours, as for a magic link.
  - *The identity* is the ID token in the token-endpoint response. It comes over TLS straight from Google, in exchange for our client secret and the PKCE verifier, so the TLS server check stands in for checking its signature (OpenID Connect Core §3.1.3.7). Its claims are still checked: `iss` is Google, `aud` is our client id, `exp` has not passed, `email_verified` is true.
  - *Which addresses.* Google is authoritative only for the addresses it hosts: `@gmail.com`, and Workspace accounts (the `hd` claim is present). For any other address, `email_verified` only means Google checked it once, when the account was made, and someone who has since lost that mailbox (an old job's address) still holds the Google account. Such an address is refused with "use the email link for this address", and the page offers the link.
  - *Same person.* The address is normalised as for magic links and goes through the same find-or-create, so Google and a link to one address land on one person (§15 MVP-1). Sign-up is sign-in, as with links.
  - *Adding an account* works as confirming a magic link does (rc18): the account is added and made active; a browser with four others is refused before anything is created.
  - *One callback.* Calendar connect and sign-in share the redirect URI `/oauth/google/callback`. The encrypted flow cookie names the purpose: `connect` with the person who started it, or `sign-in` with none. The callback dispatches on it. Without the key a purpose can't be changed, so neither flow's callback can be replayed as the other. State and PKCE are checked exactly as for connect. Starting is a POST (GET never mutates). Signed out there is no session to carry a CSRF token, as with the magic-link request; login CSRF is the callback's to stop, and `state` does.
  - *The trial, in Testing mode.* Sign-in uses the calendar's OAuth client, which stays in Testing (§12), so only its listed test users (≤100) can sign in with Google. Google refuses anyone else with `access_denied`; the callback says so and points to the email link. On a pre-Paid instance (rc14) it is also how a test user gets in without being on the mail allowlist.
  - *Before inviting anyone who isn't a test user,* sign-in moves to a **second OAuth client, in its own Cloud project, published to Production**. `openid email` aren't sensitive scopes, so it needs no verification and has no user cap, and the calendar client's test-user list stays the calendar's alone (§15 MVP-4). It is configuration, not a slice: the instance names a sign-in client id and secret beside the calendar ones, and the step sits on the launch checklist.
- **Deletion promise includes the backup tail:** purge (§10 deletion model) plus D1 Time Travel's 30-day history window — state this in the privacy policy rather than over-promising instant erasure. (rc22: an account goes 7 days after it is asked for, or at once from the emailed link; the backup tail follows.) (rc21: the erasure ledger keeps a restore from bringing purged rows back, if it is taken out before the restore; §10 *Privacy basics*.)
- **Privacy basics (rc21).** Addresses hidden by default, leaving and deleting, account erasure, export, retention and opt-outs are specified in §10 *Privacy basics*. The legal frame, for the privacy policy and the paperwork on the launch checklist:
  - The operator is the **controller** (running a service for others is not household use). Cloudflare is a processor under its standard DPA; transfers rely on the EU-US Data Privacy Framework. A **production D1 database is created with the `eu` jurisdiction**: it can only be set at creation, and it fixes where the data is stored, not who can be compelled to produce it.
  - Before launch: a privacy notice (Art. 13/14), a record of processing (Art. 30), a written breach procedure (Art. 33/34: the supervisory authority within 72 hours), and the DSA basics for a hosting service (contact point, terms, a way to report illegal content).
  - **The notice is the instance's own page**, which `PRIVACY_URL` names. Set, every page of the app has a *Privacy* link at its foot, also the pages people answer on without an account and one that failed; and every email another person caused ends with a line naming it, under the link that stops such emails. An email you asked for yourself has no such line. Unset, neither is there. What the page says is for whoever runs the instance to write.
  - **Special-category data.** A group whose membership reveals someone's sex life, health or beliefs is Art. 9 data, which needs explicit consent (or a non-profit body processing its own members' data, Art. 9(2)(d): a community's own instance). **Until sealed groups** (§15, and an explicit-consent step on joining one) no instance offers itself to such a community. That rc also brings the impact assessment (Art. 35) the Czech supervisory authority's list requires for such data.
- **Security headers (rc21).** Every response carries `Content-Security-Policy` (scripts by hash: the pages' inline scripts are fixed strings), `frame-ancestors 'none'` (no clickjacking of Accept or Remove), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin` (no-referrer where a token is on the page, as now).
- **The service worker (rc66).** The policy adds `worker-src 'self'` and `manifest-src 'self'`; scripts stay by hash, and the worker is a fixed file served from the instance, never from elsewhere. It keeps only pages that opt in, never logs, and talks only to its own instance. Token-link pages, `no-store` to browsers, are kept by it on the phone that opened them, and dropped on sign-out by `Clear-Site-Data` (§10 *Works offline*).
- **Anonymous mail has its own sub-cap (rc21).** Sign-in links are requested by people with no session, so a script asking for links to many addresses could spend the whole daily cap and stop every invite and answer link. Sign-in sends reserve from a smaller share of the daily cap of their own; the rest is kept for mail that a signed-in person caused. A rate-limiting rule at the edge on `POST /auth/sign-in` is instance configuration, on the launch checklist.
- **Each account has its own share of the mail cap (rc37).** The cap bounds the bill, not who spends it. Every other limit is per target — invites per group, adds per event, guests per question, answer links per person per hour — and anyone may make another group, event or thread, so one account could spend the whole day's mail, stopping everyone else's invites and answer links and spending the `notify.` domain's reputation. An event title is 200 characters of whatever its maker likes, so that mail is a message. Hence:
  - **Mail someone else caused also reserves from its sender's share**, in the same atomic statement as the caps (`cause.kind = "from"`, whose `senderId` every such send already carries, rc24). By default a sender's share is a quarter of the daily cap and a fifth of the monthly one: 50 a day and 500 a month at the defaults. A real organizer setting up a group and its first event fits in a day; one account can spend at most a quarter of a day, and a fifth of a month, however many groups, events and threads it makes.
  - **Mail to your own address:** sign-in links never count against you (they draw on the anonymous share, rc21). The email sent when you ask for your account to be deleted does count, as mail you cause to others does (amended 2026-12-30). With your share used up the deletion stands, and the page says that the email couldn't be sent, as it does when the cap is reached (§10 rc22). Mail an opt-out drops reserves no slot at all, as now.
  - **Reaching your share refuses your send loudly**, as the cap does, and nothing is queued. The message says it is your share that is used up, not the instance's, when it comes back, and that copying the link (§10 rc36) still works. Nobody else's mail is affected.
  - **`mail_send` learns the sender** (`sender_id`, a person, `ON DELETE SET NULL`). It is the first column in that table that says who, and it says only who caused a send and when, never to whom or what. Rows go when the month after them begins (§10 *Retention*), so nothing about a sender outlives the counts it exists for; erasure nulls it at once. The export (§10 *Privacy basics*) shows how many mails you caused this month.
  - **A new account's daily share is smaller for its first week** (rc39, owner 2026-11-07): 20 a day by default, for 7 days from `person.signed_in_at`, which is set once, at the first sign-in (rc24). Abuse mostly comes from fresh accounts, which is why GitHub limits a new organization's invitations, Slack a new workspace's, and Gmail a new account's sending; a real organizer's first plan fits, and a larger first group still has its links to copy (rc36). The monthly share is unchanged. Reaching it says that new accounts send less in their first week, and on which day that lifts. Settings `MAIL_NEW_SENDER_DAILY_CAP` and `MAIL_NEW_SENDER_DAYS`, refused at start-up if the share is larger than the ordinary one.
  - **Settings, not constants** (§16): `MAIL_SENDER_DAILY_CAP` and `MAIL_SENDER_MONTHLY_CAP`, refused at start-up if larger than the caps they share. Raising one organizer's share is the later product decision §16 anticipates, not this one.
  - **It is a bound, not a wall.** Accounts are free, so four accounts can still empty a day; each costs an address and a sign-in from the anonymous share, which the edge rule on `POST /auth/sign-in` also limits. Not now, until there is abuse to measure: counting opt-outs from people who never signed up against the sender who caused them.
- **No platform invocation logs (rc21).** The Worker's observability keeps the app's own structured lines and turns off Workers Logs' automatic invocation logs, which record each request's URL — including sign-in and answer-link tokens — and client metadata. That is "never log URL query strings" applied to the platform, not only to the code.
- **Outbound mail is capped in the app, not trusted to the bill** (rc9, owner decision). Provider: Cloudflare Email Service (Workers Paid: 3,000/month included, then metered; no provider-side hard spend cap). Every send first reserves a slot with ONE atomic statement — insert only if today's and this month's counts are under their caps — and sends only if a row came back. A count-then-send check would race across concurrent Workers isolates and overshoot. Defaults sit under the included allowance (200/day, 2,500/month), so the default configuration cannot incur overage; a reached cap refuses the send loudly rather than queueing it. Slots count *attempts*, so a failed send still consumes one — conservative by design. Mail is sent from the `notify.` subdomain so automated mail never shares reputation or SPF lookups with the apex domain's human mail. **Before Workers Paid** (rc14) an instance may still send, but only to *verified destination addresses*, which Cloudflare allows on every plan once Email Routing is enabled — on the `notify.` subdomain only, never the apex, whose MX belongs to the domain's human mail. The instance's `send_email` binding then carries an `allowed_destination_addresses` allowlist, so the platform, not the app, refuses any other recipient. That makes a pre-Paid instance a single-tester instance by construction: invites to anyone else fail to send, loudly, and the allowlist comes off together with the move to Workers Paid.
- **An instance without mail (rc60)** hands out sign-in links by copying instead of mailing them: a group invite, Sign in on another device, and `sign-in-link`/`setup-link` from a shell in the container, which print to that terminal only and never to the log. §10 *Running without email*.
- **Saving from a page (rc61)** never fetches the page: the bookmarklet reads it in the person's own browser and opens `GET /save`, which only renders. What it read is untrusted data, checked by zod at the POST and escaped where drawn; the page sends `no-referrer`, and its query string is never logged. §10 *Saving an event from a page*.
- **Pictures (rc68)** are untrusted files. The server never decodes one: it checks the type by its first bytes, the size and the sides from the header, refuses anything animated, and stores only the image data, with every metadata chunk removed. It serves them with their stored type, `nosniff` and a `default-src 'none'` policy, under a random address that is the only permission and is never logged. §10 *An account's picture*.
- **Config via env**, parsed and validated by a zod schema (`src/config.ts`); `.env.example` documents keys with no real values; on Cloudflare, secrets via `wrangler secret`.
- **Least scope:** request only the calendar scopes actually used (rc40: the three in §12, chosen so a leaked token can't share or delete someone's calendars; rc41 adds `calendar.freebusy`, so the picker receives times and never what the events are).
- **Data deletion path:** support deleting a connection and purging its data (Google's user-data policy requires deletion on request; also just correct).
- **Logging hygiene:** do not log event titles/descriptions or tokens at info level (see §14).

---

## 14. Observability

- **Structured logging.** Every reconcile decision logs a reason: `pushed`, `skipped_unchanged`, `echo_suppressed`, `inbound_applied`, (rc54) `inbound_proposed` and `inbound_put_back` — a change from Google by someone who may only propose, or only view (§10 rc53) — `inbound_delete_unsubscribed`, `skipped_instance_edit`, `adopted_orphan`, `removed`, `gone_in_provider`, `retry_scheduled`, `error` — with ids, not event content. This vocabulary should map 1:1 onto the `Action` ADT (§9): every decision the pure core can make is a loggable reason, so the logs are a trace of decisions, not prose.
- **A failed page (rc77)** logs one line, `page_failed`: its code, the method, the page's pattern, the kind of error, the version and where in our code. Never the error's own message, which may quote what someone typed. §10 *Report a problem*.
- The **`change_log` is the audit trail**; it also backs the "who changed this" UI later. No separate audit system needed for MVP.

---

## 15. Implementation roadmap

- **M0 — Bootstrap.** Repo (project renamed — §17), LICENSE, skeleton (§8), `npm run check` green on an empty skeleton, CI running the gate with the both-drivers contract matrix, and **both deploy targets boot a hello page** (`wrangler dev` and `docker compose up`). Proving the dual-deploy seam is M0 scope — it is the riskiest assumption and the cheapest moment to test it. (Agent starts here.)
- **M1a — Google connect & read** *(done, rc7)*. OAuth connect (PKCE, state, encrypted flow cookie, encrypted token storage), `listChanges` + event mapping, the recurrence spike (soak-verified). The original M1 clause "materialise canonical events" is withdrawn: canonical events are *created in WhenDoWe*, and importing a person's native events stays deferred (§2, §11).

**Re-sequenced people-first (rc7).** Rationale: canonical events need people and a UI to exist before a sync engine has anything to sync, and a usable app is easier to conceptualise and show than a sync engine without one. Each milestone ends in something a person can use; acceptance tests in WORKFLOWS §4.

The new milestones are labelled **MVP-1…MVP-5**, deliberately *not* reusing M2–M5: roughly 70 existing references in these docs and in code comments ("upsert lands in M2") mean the original milestones, and renumbering would have made every one of them silently wrong. They stay valid via this mapping:

| original | meaning | now |
|---|---|---|
| M1 | Read | **M1a** (done); "materialise" withdrawn |
| M2 | Project, one-way | **MVP-4** |
| M3 (M3a/M3b) | Manage: people, UI, responses | **MVP-1** + **MVP-2** |
| M4 | Bidirectional | **MVP-5** |
| M5 | Hardening | after the MVP |


- **MVP-1 — People.** `person`, magic-link login, sessions + CSRF, groups, email invites; the mail port with a console adapter for development and an HTTPS provider for real use. Email deliverability (SPF/DKIM/DMARC, `whendowe/deployments`) is a *blocker* here, not polish. One person per verified email address — a later "Sign in with Google" with the same address must land on the same person. Closes the M1a gap where the connect route has no authenticated owner. *Accept: a D&D group exists (US-14).*
- **MVP-2 — Events & responses.** Create/edit events (single + whole-series), per-person edit and visibility tiers, the proposal lifecycle, accept / acknowledge / slot vote / attendance / feedback by token link, the change log visible in the UI. *Accept: "when do we play?" is answered without anyone installing anything.* Slices: 2A domain · 2B event pages · 2C polls · 2D account-less responses · 2E-1 agreement & acknowledgment requests, cancel/restore · 2E-2 change proposals (propose tier) · 2E-3 recurring series · 2F events center-stage, groups as an address book (rc15).
- **Plans (rc19) — before MVP-3** (owner direction, 2026-10-24: ICS and unlisted views wait). Several events proposed, compared and accepted as one (§10 *Plans*, WORKFLOWS US-16–US-18). Slices: P1 schema and domain (threads, plans, `sid`, `who`, the diff, votes, deciding, accept) · P2 thread and plan pages (week rows, the change list, vote, accept, withdraw) · P3 drafts (Suggest changes…, Plan the rest…, the event forms, keep/drop days, send) · P4 the week-row editor script (tap to pick up and put down, drag) · P5 notes · P6 polls as one-event plans (additive migration first). *Accept: Adam and Mara agree two months of weeks on their phones without retyping a date.*
- **Google sign-in (rc20) — pulled forward from MVP-4** (owner, 2026-10-31). One slice, §13 *Sign in with Google*, on the existing Testing-mode client. Moving it to its own Production client is configuration before inviting non-test users. *Accept: a test user signs in with Google and lands on the account their magic link gives them.*
- **Privacy basics (rc21) — before MVP-3** (owner, 2026-10-31). §10 *Privacy basics* and the rc21 bullets in §13. Slices: R1 handles and who sees an address (migration first) · R2 leave, delete an event, garbage collection, the purge pipeline and its ledger · R3 delete your account (tombstones) and export · R3b (rc22) the 7-day wait: sign-out everywhere, the email and its keep/delete-now page, the banner, and the cron's purge pass with its first job · R4 retention and expiry purges on the cron · R4b (rc23) choosing a period, for a group and for an event · R5 (rc24) opt-out for people who never signed up: the table and `signed_in_at` (migration first), the mail wrapper and its footer, the page, and the checks where addresses are added · S security headers, the sign-in sub-cap and the logging change. *Accept: a member of a group sees only handles; someone deletes their account, is told when it will happen, and after it appears in the history they leave behind as "a former member"; nothing older than the retention period remains, a restore included.*
- **Agreeing first (rc25) — after R5, before MVP-3** (owner, 2026-11-01: "the core is agree on a date"). P6 polls as one-event plans, which brings voting without an account back (WORKFLOWS §2): P6a schema and domain (a poll as a thread, deciding with one-event plans, `location`/`description`, the vote-link table; migration first) · P6b the poll form making a thread, the cards, voting, suggesting another time · P6c vote links by email · P6d removing the event-poll path, (rc35) with a migration that withdraws any event-poll still open · (rc28) one list of open questions on home, and notes with votes — P5's first slice · L1 shared links: the link, a signed-in vote, claiming a name, guests (migration first); (rc29) the organizer deciding while a link is live, a poll of one, the claimed name as handle, the claim cookie · L2 confirming a guest by email and the claim link; (rc30) the email link moving the answers itself, (rc32) the later answer winning, removing a guest · L3 previews and the share button. *Accept: an organizer pastes one link into a WhatsApp group; people vote from it, signed in or not, and the card in the chat shows the title and time.*
- **Sealed groups and events (to be designed; its rc is numbered when its docs PR lands) — after rc21.** Three privacy levels: public, normal, and *sealed* — "this is on the DL, we're sending private links". What is sealed is encrypted in the browser and the server stores ciphertext; stage 1 carries the key in a private link (`#key`), stage 2 keeps it in a keyring unlocked by a passkey (WebAuthn PRF), with recovery by another member. Plus explicit consent on joining a sealed group (§13 rc21). Its own docs PR first.
- **MVP-3 — Feeds & sharing.** Read-only ICS feed per person and per group (rc34: specified in §10 *Calendar feeds* — a secret link per person and per group, agreed events at your tier, rendered on request rather than through the §5 artifact store; Google polls subscribed feeds slowly — hours — which is stated to users, not hidden); unlisted and invite-only views (rc36: §10 *Group calendar links and copyable answer links* — invite-only is adding people, whose links can be copied; unlisted is a group calendar link, page and feed, capped by its keeper); `project()` tiers enforced in every output (§9 visibility integrity becomes load-bearing). *Accept: a player subscribes from an iPhone.*
- **MVP-4 — Google one-way.** "Sign in with Google" on its own Production client if not moved already (built in rc20, §13; basic scopes only — must not consume the sensitive-scope user cap, §12), calendar connection as a *separate*, opt-in grant, token refresh, the reconcile loop and PUSH (§11). rc40 specifies it: §10 *Google Calendar, one way* — three narrow scopes, a calendar you choose, your feed's events, edits in Google overwritten until MVP-5 and said so, deletes there an unsubscribe, an explicit choice on disconnect. rc41 adds §10 *Busy times while you pick*. Slices, one PR at a time: G1 connect, choose the calendar, the narrow scopes · B1 (rc41) your WhenDoWe events in the picker · B2 the fourth scope, `busy_calendar` and choosing what counts (migration first) · B3 Google's busy times in the picker, for accounts with `calendar_sync` (rc44), and the busy-times page disabled without it · G2 the push tick on both targets, which pushes nothing for an account without `calendar_sync` (rc43) · G3 disconnect, account deletion's choice, the reconnect banner and email, Don't put this in my calendar. *Accept: the owner's household lives on it.*
- **Asking when (rc46) — before the rest of MVP-4** (owner, 2026-11-15: A1 and its follow-ups first, then G2 part 4 and G3). §10 *Asking when*. Slices, one PR at a time: A0 the held minute — `held_action`, its pass on both targets, Undo, and "Email vote links" held (migration first) · A1 answering saved per tap, taken back by tapping again, and the answers grid where it stands · A2 the draft question (migration first) and the Ask page in the Days view — lettered options, the sheet, Undo, "+ and", the read-back and the status line · A3 the Hours view and dragging · A4 the people picker · A5 options of several events on the Ask page, with their changes drawn (P4's editor and diff) — A5a each event's own name, its identity, "+ Like A" and the changes from A drawn, A5b the week-row editor behind Edit (rc49) · A6 in three (rc50): A6a the status line on the remaining pages, A6b the colour channels, A6c Ask as the starting point — a lone time with nobody to ask made as an event, the old links retired. *Accept: the owner asks a group when to meet here rather than in Rallly.*
- **Mail that stops (rc51) — before showing it to people** (owner, 2026-11-18). §10 *Mail that stops*. Slices, one PR at a time: M1 the trail — `mail_trail`, the changes on opting out and taking it back, what a message is about, the unsent lines in the history (migration first) · M2 the opt-out page — the warning, "can send me the link", Start them again · M3 the line on the name, Copy link, and sign-in's `next` (migration first).
- **MVP-5 — Google two-way.** PULL classification, echo detection, tier-gated inbound edits (§11), inbound deletes as unsubscribe, conflict policy, 410 full resync with the reverse diff. rc53 specifies it: §10 *Google Calendar, both ways* — title, time, place and description come back; merged per field, the later write winning a collision; proposals and put-backs, never silent; push channels with a 6-hour backstop. Slices, one PR at a time: T1a the pure decisions and merge · T1b the read in the tick · T2 people who can't edit · T3 push (migration first) · T4 the 410 resync, occurrences put back, the copy's new line. *Accept: a member moves an event in Google and the group follows or receives a proposal (US-15).*
- **Following calendars (rc56) — after MVP-5** (owner, 2026-11-21: "I have a free evening, what should I do?"). §10 *Following calendars*. Slices, one PR at a time: F1 following an iCal link, for you and a group, the safe fetch and its schedule (migration first) · F2 what's on when you're free (rc58), with Invite people · F3 Going, following the source until you change it — *(rc59)* in two: (a) Going, with the migration; (b) following the source. Pages without a calendar, events extracted from them, come later. *Accept: the owner finds a free evening's dance social here instead of on Facebook.*
- **Running without email (rc60) — for friends who self-host** (owner, 2026-11-27: "`docker compose up` and get greeted by something immediately useful"). §10 *Running without email*. Slices, one PR at a time: S1 setup — the setup token and database operators (migration first), `setup-link`, `sign-in-link`, the setup page · S2 links instead of mail · S3 Sign in on another device · S4 out of the box — the generated key, the image-only compose file, the unprivileged user. Owner, not a slice: make the image public and cut the first `v*` tag. *Accept: a friend runs the three README lines and has an instance with themselves as owner and a group invite copied to someone else.*
- **Saving an event from a page (rc61) — Add to WhenDoWe** (owner, 2026-11-30: Facebook events, and any page with one, without the server fetching anything). §10 *Saving an event from a page*. Slices, one PR at a time: V1 saved events — the table, `GET /save` and its POST, What's on and the sheet (migration first) · V2 the bookmarklet and its readers, tested on fixture pages. *Accept: on a Facebook event page, Add to WhenDoWe opens a form with its title, time and place; saving it shows it in What's on, and Going puts it in your calendar.*
- **One list, and fewer steps (rc62) — the flow from asking to going** (owner, 2026-11-30: "making an external event into my event or plan takes several clicks … unify the list view of plans, events and what's-on"). §10 *One list, and fewer steps*. Slices, one PR at a time: U1 the one list, its filters and the redirects · U2 Going and Invite on each row · U3 a guest's link after deciding, and its `.ics` · U4 the address you typed (migration first) · U5 the copy links on one page · U6 the calendar on today's week, home empty and signed out. Then the Ask page's own pass, its own docs PR first. *Accept: from home, going to a followed event is one tap and never leaves the list, and asking two people to another is one short step, not the whole Ask page.*
- **The Ask page, shorter (rc63)** (the pass rc62 left for later; owner decisions 2026-12-04: K1 first, "works" in the read-back for now with the wording reviewed later, one event open at a time). §10 *The Ask page, shorter*. Slices, one PR at a time, no migrations: K1 the read-back, written whole · K2 an event as a line, opened in place · K3 the hint line, and Time zone, Note and Their name folded · K4 44 px everywhere. *Accept: on a phone, the Ask fixture's first screen shows What, the calendar and option A's events as lines; every control is at least 44 px tall; and the read-back reads as a sentence in every case.*
- **One look (rc64)** (owner, 2026-12-04: "I would like the app to be pretty too"; direction, colours and font chosen 2026-12-05). §10 *One look*. Slices, one PR at a time, no migrations: L1 one set of tokens and plain controls styled on every page · L2 Space Grotesk, self-hosted (a dependency: owner review) · L3 stickers and colour meanings, options outlined on a light tint of their reserved colour (amends rc46) · L4 home and What's on · L5 the Ask page and the answer pages · L6 the event and thread pages and the plan editor · L7 the rest. *Accept: no page shows a browser-default control; the plan editor and the rest read as one app, in light and dark; Czech renders in Space Grotesk.*
- **What the others said (rc65)** (owner, 2026-12-06: "I think people voting should see what others voted for"; the list, the table and the toggle chosen on a canvas the same day). §10 *What the others said*. Slices, one PR at a time, no migrations: O1 the list of name stickers under each option · O2 the table whose own row answers, and the icon toggle. *Accept: someone answering from a link sees, without a tap, how many can come to each option and who said what; long names show whole; and both views work without the page's script.*
- **Works offline (rc66)** (owner, 2026-12-06: "maybe having an app/offline client could be nice", and the tree of instances it leads to, §17). §10 *Works offline*. Slices, one PR at a time, no migrations: P1 installable, with the browser tier's local server · P2 reading offline · P3 answers wait for a connection. *Accept: on the owner's phone in airplane mode the installed app shows home and an answer page as copies and keeps the answers tapped there, which are saved when the network is back; signed out, nothing of theirs is left.*
- **The header and home (rc67)** (owner, 2026-12-07: "I want the logo on the page", "the login chooser is kinda ugly. Let's use a google-style avatar with a switcher", and Needs you "a little hard to distinguish from the rest"). §10 *The header and home*. Slices, one PR at a time, no migrations: H1 the logo · H2 the avatar and its menu · H3 Needs you in sun. *Accept: on a phone and a desktop, light and dark, the face is beside the wordmark on every page, the header alone says which account is in use, switching works from the menu with scripts off, and Needs you stands apart at the top of home.*
- **An account's picture (rc68)** (owner, 2026-12-08: "a simple account/alias picture", an uploaded photo). §10 *An account's picture*. Slices, one PR at a time: R1 the check · R2 the table (migration first), upload, remove, serving, the header and menu · R3 made smaller in the browser · R4 beside your name for others · R5 your picture in a group · R6 the operator's remove. *Accept: the owner's phone photo shows as their avatar on every page and beside their name for the group, without the place it was taken; another group sees another photo, or none.*
- **Who sees what of an event (rc69)** (owner, 2026-12-17: an organizer's few choices — who sees who's coming, whether guests may bring someone — and "Dancing out of town" instead of Busy). §10 *Who sees what of an event*. Slices, one PR at a time: V1 the migration · V2 the event's line · V3 in my calendar as · V4 who sees who's coming · V5 bringing someone · V6 suggestions. *Accept: a private-list party shows its guests the notes and a count, and the list once they answer; a guest brings a friend; a suggested friend hears nothing until invited; the owner's Google calendar shows their own line.*
- **Who reads your answer (rc70)** (owner, 2026-12-19: "tell is a permission for people other than the organizer to read the response to an event"). §10 *Who reads your answer*. Slices, one PR at a time: T1 the migration · T2 telling on a closed event · T3 telling on an open event and What's on · T4 With people I know, the export and the purge. *Accept: a guest told on a private-list party sees the teller and nobody else; a friend told about a social sees it in What's on, follows its calendar, goes, and the teller sees them going; Take back removes the teller from their view; nothing is left after the event.*
- **Around here (rc71)** (owner, 2026-12-19: "a way to have ~server wide agregation of calendar feeds", organizers adding their own, opt-out for the rest; WORKFLOWS v1.4). §10 *Around here*. Slices, one PR at a time: D1 the migration · D2 curators, suggesting, the curators' page and log · D3 an organizer's code · D4 Around here in What's on · D5 the export, the purge and the log's year. *Accept: an organizer lists their calendar with a code; a member without its calendars finds it in Around here, follows it and goes; a suggestion waits for a curator and never names its suggester; a removal is at once and followers keep it.*
- **Papercuts before production (rc72)** (owner, 2026-12-21: the row's buttons, a lonely Ask when that forces a name first, "switch between list view and calendar view … more prevalent", and What's on "~current and the end of next month"). §10 *Papercuts before production*. Slices, one PR at a time: P1 a row's buttons on their own line · P2 Ask when's field · W1 What's on to the end of next month · C1 the calendar on Your events · C2 on What's on · C3 on a group's page · C4 on the options. *Accept: every row's buttons in one place on a phone; a question started from home with its name; the four pages as a calendar, with and without a script.*
- **After the first answer (rc73)** (owner, 2026-12-23: a review "to identify rough edges, places where things don't flow or where features are confusing or clash"). §10 *After the first answer*. Slices, one PR at a time: F1 what was wrong or misleading · G1 a yes is Going · S1 an event's settings page and one Add · S2 a group's settings page · A1 after asking · T1 whose clock · N1 the nudge · L1 the words. *Accept: the owner walks the same path again on staging, from asking to cancelling, with a friend's phone on the shared link, and neither is misled or stuck.* Then production.
- **An app for the phone (rc74)** (owner, 2026-12-24: "Having whendowe as one of those could be nice", of the calendars Facebook offers to add an event to). §10 *An app for the phone*. Beside the way to production, not before it. Slices: M0 the app and its calendar · M1 the server's part · M2 connecting and the sync · M3 the share menu · M4 the rest of what the website does · M5 a build to install. *Accept: the owner adds a Facebook event from their phone and goes to it, with one entry in the phone's calendar, and never needs the browser for anything the website does.*
- **Room on a wide screen (rc75)** (the owner's review, 2026-12-23, findings 17 and 18: a big screen shows no more than a large phone; owner decisions 2026-12-25 on drafts). §10 *Room on a wide screen*. After rc73, not before production. Slices, one PR at a time: B1 where wide starts · B2 Ask · B3 the calendars · B4 an event's page. *Accept: on a PC and a tablet held sideways, the owner asks for an evening with the week, the options and the people in one view, reads their month without tapping its days, and sees an event and who's coming together; on a phone nothing moved.*
- **A year ahead (rc76)** (owner, 2026-12-25: "I would like to use the app to plan my year"). §10 *A year ahead*. After rc75, not before production. Slices, one PR at a time: Y1 your list by month, with what you saved · Y2 What's on for the year · Y3 the Year view. *Accept: the owner sees next summer's saved event under its month in Your events, a concert ten months ahead in What's on, and which months are full in Year; with scripts off too.*
- **Report a problem (rc77)** (owner, 2026-12-25: "share specific link to a problem where you could see session and logs directly"). §10 *Report a problem*. Slices, one PR at a time: B1 the failed page and its code · B2 the report and its link · B3 the steps and the operators' list · B4 Add more. *Accept: the owner reports a problem from the phone and pastes a link that says which page, version and steps, and holds an event's or person's name only if they ticked it.*
- **Every date, and one way in (rc78)** (owner decisions, 2026-12-26). §10 *Every date, and one way in*. Slices, one PR at a time: G1 every date of an option · W1 a new event from What's on · N1 a group's next one first · A1 one state for the app's calendar. *Accept: a guest reads every evening of a course on the link they were sent; the owner types an event into What's on alone; a group's page opens on its next event; and the app's calendar is working once turned on, or says on every screen that it isn't.*
- **A calendar of your own (rc79)** (owner decisions, 2026-12-26: "I would actually like to use this as a calendaring app"). §10 *A calendar of your own*. Slices, one PR at a time: E1 one field, two buttons, any day · E2 deleting in one step · E3 the reminder, and yours or a maybe · H1 hours · H2 dragging · K1 your own past · S1 skipping a date · N1 Google's names. Beside the way to production, not before it. *Accept: the owner adds a dentist on a tapped day, a trip and a rehearsal by dragging, is reminded by the phone, skips one week of a class, and finds last year's dentist still there.*
- **Restoring, and a calendar that can't be reached (rc79)** (owner decisions, 2026-12-26). §10, the section of that name. Before production. Slices: Q1 opt-outs in the list, and an account's day · Q2 the hourly copy outside the database · Q3 a day or three, then stop. *Accept: a lost database is restored from a backup and the newest copy, with everyone deleted still gone and every opt-out standing; an account whose Google key can't be read is gone a day after its day.*
- **A picture and an emoji (rc84)** (owner, 2027-01-02: "one thing I feel like is still missing is something that visually distinguishes the events"). §10 *A picture and an emoji*. Beside the way to production, not before it. Slices, one PR at a time: E1 the emoji · E2 the mark · P1 a picture on an event · P2 on groups, questions and followed calendars · P3 small, in the lists · B1 from a page · G1 Google and feeds · S1 your own small pictures. *Accept: the owner tells their evenings apart in the month without reading them, and an event saved from a page has its picture on top.*
- **→ Public MVP: the first ~100.**
- **Later:** Microsoft Graph and CalDAV two-way; Google OAuth verification (required before user 101 — start it before it is needed); hardening of whole-series recurrence end to end.

After the MVP, per-instance overrides are "start accepting rows into `event_override`/`exdates`" (no migration), and the first *sourcing* feature (subscribe-and-import an ICS feed) and first *sharing* feature (emit a read-only ICS feed) are each one adapter plus serialization of an already-5545-shaped canonical.

---

## 16. Non-goals & anti-patterns (hard constraints — do NOT do)

- **Mail is request-scoped in the MVP, never a broadcast channel** (rc25). No free-form message body (titles and names only, as now), no "send to everyone", no HTML, no tracking. **And nothing may preclude a consented mailing list later** (a possible paid feature):
  - No code may assume every address was added by someone else. Subscribing yourself is a different legal basis (consent, double opt-in), and gets a column when it exists.
  - Transactional and bulk mail never share a stream or a sending domain. Cloudflare Email Service is for transactional mail only, so bulk mail would have a provider of its own behind the mail port.
  - Mail limits are settings, not constants, each account's share of the cap among them (§13 rc37). Raising them for an organizer is a product decision, not a code change.
- **No event-driven push.** Reconcile/desired-state only.
- **Never identify events by title/time.** Identity is the canonical UID in `extendedProperties`.
- **A mirror deletion must never cascade** to deleting the canonical event or sibling projections — it's an unsubscribe.
- **No per-instance recurrence overrides** in MVP (whole-series + single events only). *(rc79: one date can be skipped, in `exdates`; `event_override` stays empty.)* The *schema* for them exists (`event_override`, `exdates` — §10) as a seam; it stays empty. The constraint is behavioral: no code path writes it yet.
- **No multi-tenant / OAuth-verification path** in MVP. *Multi-person* is MVP scope (§2); multi-*tenant* means orgs, seats and admins over people and is not. Isolation between unrelated groups comes from participation — you see an event because you participate in it — not from a tenant id.
- **No provider-specific concept in domain code.** Google is the first two-way provider, not the model. Identity metadata, sync cursors, and change classification go through the `CalendarProvider` port in provider-neutral terms, so Microsoft Graph and CalDAV are new adapters, never a refactor (§5). Google-only shortcuts belong in `src/providers/google*.ts` alone.
- **Never show an email address to anyone but its owner** unless that person turned it on for that group, event or thread (§10 *Privacy basics*, rc21). This includes mail, history and every list of people.
- **No business logic in views/templates.** Build a typed (zod) view-model; views only render its fields.
- **Compute the push hash over the FILTERED fieldset**, per projection — not over raw canonical (matters once profiles exist).
- **One recorded exception to expand/contract (rc11): migration 0005 rebuilds `canonical_event`** to widen its status CHECK, which SQLite cannot alter in place. It is safe for exactly one reason: **no instance has ever been deployed**, so no data and no running version depend on the old shape. The moment a first instance is deployed, the additive-first rule binds without exception — a later change of this kind ships as a new column plus a contract step, never as a rebuild.
- **A second recorded exception (rc46, owner 2026-11-16): a table that holds only transient rows may be rebuilt** to change a CHECK, until the first real users. That is `held_action` (migration 0041): its rows live a minute while waiting and a day after they run, nothing else refers to them, and the rebuild copies every row. And `account_made` (rc82, migration 0073): its rows are counts that live a day, nothing refers to them, and every row is copied. Both lose their CHECK, so neither needs it again. Nothing else qualifies: a table that holds anything a person would miss is rebuilt never. This is to be revisited before the first real user (owner: "we might need to revisit that before we have first real user"); it is on the launch checklist.
- **Migrations are plain `.sql` files** — applied identically by `wrangler d1 migrations` and the Node runner; no programmatic migrations, ever.
- **The storage port is async-only, SQLite-dialect-only, and uses no D1-exclusive features** in domain code; better-sqlite3's sync API never leaks past its driver.
- **Durable Objects hold no domain data** — serialization + alarms only; all state lives in D1/SQLite.
- **A steady-state reconcile tick performs zero writes** (§6 economics, §9 property). Corollary: regular ticks are scheduled by cron fan-out, never by per-tick DO alarms (each `setAlarm` bills as a write — §11).
- **No platform imports in domain code** — `deploy/` adapters are the only platform-aware files.
- **No new dependency** without a one-line justification; keep the surface small. PBT library usage is confined to `tests/` (Hegel primary, fast-check fallback — §6).

---

## 17. Open decisions (owner: you)

- **Who is the controller, and when to incorporate** (rc21). Today the owner, as a private person. Incorporating ring-fences liability for a breach, which scales with how sensitive the data is, not with revenue: decide it before the first sealed group goes live. Commercial detail is kept out of this repo.

- **A tree of instances** (direction, owner 2026-12-06; not a decision yet). Instances as nodes in a tree with one kind of edge: the child is the authority for what it creates, connects out and never in, and only sends what can be sent twice; the parent gives what the child can't — a public front door for links, mail, and someone answerable for it. A home server behind a home network would reach outside guests through a public instance; an organisation would run its own node, isolated by being its own node rather than by a tenant id (§16), with its own Google client. Pairing gives a child a key its parent can revoke, which cuts it and everything under it; mail and reach are a budget per edge, as each account's share of the cap is now (§13 rc37). Several roots may exist, joined only by plain links, which already work anywhere. rc66 builds the smallest edge, a phone under its instance, to prove the edge's rules first. Commercial detail is kept out of this repo.

- ~~Project name~~ — **resolved: WhenDoWe** (`whendowe.org`, `github.com/whendowe/whendowe`). It states the product's question. M0 pre-flight: verify `whendowe.org` in Google Search Console now (needed later for the OAuth consent screen branding and the push-notification endpoint — §12) and reserve the `whendowe` npm name.
- **Confirm AGPL-3.0** vs Apache-2.0 vs open-core (§7).
- ~~Single-user MVP vs multi-account~~ — **resolved (rc7): multi-person from MVP-1** (WORKFLOWS §9 delta 1), magic-link login first and "Sign in with Google" when Google arrives (MVP-4; built early, rc20). Not multi-tenant (§16).
- ~~Deploy/hosting target~~ — **resolved (§6):** dual-target intersection contract; Cloudflare free tier hosts the primary instance, Node/Docker is the self-host build. Both are gate-verified from M0.
- **Recurrence expansion approach** — rrule.js-floating + temporal-polyfill (default) vs hand-rolled expansion of the validated subset. Decide via the M1 spike against the §9 DST/round-trip properties; pin before M2. *Settled 2026-12-30: our own (§6).*
- **Deletion UX** — instant vanish vs visible-cancelled grace period vs trash-with-restore vs per-calendar unsubscribe presentation. *Safely deferred:* it's a desired-state policy + UI choice (§10 deletion model), not a data-model decision. Experiment in M3 without migrations.

---

## 18. Delivery & agent operations (GitOps)

**Two repos: product vs instances.**
- **`whendowe/whendowe` — the product (public-ready from commit one).** App, deploy *adapters* (wrangler template, Dockerfile, compose), migrations, CI. Its CI **never deploys — it publishes**: green gate → versioned artifacts (the Node image `ghcr.io/whendowe/whendowe:<tag>`, the Worker bundle `ghcr.io/whendowe/whendowe-worker:<tag>`, tagged releases). Nothing instance-specific ever enters this repo or its history: no account/database IDs, no zones, no secrets (history is forever; it will be open-sourced). Schema + code stay one atomic PR because migrations live here, with the code.
- **`whendowe/deployments` — private instance registry (GitOps).** One directory per instance (`staging/`, `prod/`, later `customer-x/`): a product **version pin** + instance identity (vars, D1 ids, domain) + secret references. Its CI performs migrate-then-deploy against the instance's target. Promotion = PRs changing pins: staging auto-bumps via bot PR on new builds; production is an owner-reviewed pin change (the Environment approval lives here). **A new paid deployment — on-prem bundle or dedicated Cloudflare account — is one new directory**, which is how a paid on-prem or dedicated offering would be run.

Privilege separation inside the product repo remains: branch protection (no direct pushes to `main`, owner included) and **CODEOWNERS** on the verifier surface. Issues + Actions in the product repo orchestrate *development*; the deployments repo orchestrates *operation*.

**Protect the verifier, delegate the doer.** Agents may merge anything on green CI *except* changes to the things that define "green": `tests/property/**`, `tests/browser/**` (rc17), the coverage thresholds in `vitest.config.ts`, `.github/workflows/**`, `migrations/**`, `AGENTS.md`, and the design docs require owner review (CODEOWNERS). This is the load-bearing human-in-the-loop control for agent-driven development: the failure mode is not bad code (the gate catches it) but a weakened gate.

**Pipeline (git is the only deploy path):**
- Product repo: PR → `npm run check` (CI matrix, both storage drivers) → merge to `main` → **publish** build artifacts. Tag `v*` → release artifacts. No deploy step exists here.
- Deployments repo: bot PR bumps `staging/` pin on each main build → auto migrate-then-deploy to staging (staging subdomain of whendowe.org). `prod/` (and `customer-*/`) pins change only via owner-reviewed PRs. Rollback = revert the pin (Workers versions provide the fast path). Staging may run before the account moves to Workers Paid, in §13's single-tester mail mode (Email Routing on `notify.`, recipient allowlist on the binding); production and any instance that invites real people may not.
- **The Worker bundle is an artifact, not a checkout** (rc14). The deployments repo must not build from product source: a build there would be a second, unpinned author of what runs, and it would need read access to this repo. So the publish step builds the Worker once (`wrangler deploy --dry-run --outdir`) and pushes an OCI artifact to ghcr holding exactly three things: the bundled script, the `migrations/` directory of the same commit, and the wrangler template (bindings, Durable Object classes and their migration tags, crons). An instance pins it **by digest** (the tag is for humans); migrations ship inside it, so migrate-then-deploy always applies the migrations the pinned code expects, never newer or older ones. The instance supplies only identity — database id, routes, vars, binding restrictions — as an overlay on the template, and the deploy job refuses an overlay that names a binding the template does not declare. Read access is granted to the deployments repo on the package itself, so its CI pulls with its own `GITHUB_TOKEN` and holds no token to this repo.
- Self-hosters need neither repo's CI: they pin `ghcr.io/whendowe/whendowe:<tag>` in the published compose file — that is their GitOps. (rc60: the image is public, and that compose file runs it with no mail and no secrets to set — §10 *Running without email*.)
- **No dashboard configuration, ever.** `wrangler.jsonc` + `migrations/` are the sole truth; resource bootstrap (D1 create, R2 bucket, DNS) lives in an idempotent documented script in `deploy/cloudflare/`. No drift because there is no second author.
- **Migrations are expand/contract** (migration and deploy are not atomic on D1): additive first, code second, destructive cleanup only when no running version needs the old shape. Append-only; never edit an applied migration.

**Environment parity:** the devcontainer is the canonical toolchain for the owner, contributors, and cloud agents alike (also solves Hegel's Linux/macOS-only constraint). Dependency updates via Renovate with grouped PRs **and a minimum-release-age cooldown (~7 days)** — never auto-ingest a package in its first, most-likely-compromised hours; gate-relevant packages (Hegel, vitest, wrangler, drizzle) route through CODEOWNERS. `.npmrc` sets `ignore-scripts=true` (kills the dominant npm-worm vector). GitHub secret-scanning push protection on from day one; gitleaks in CI. The Cloudflare API token in CI is least-privilege: this Worker + this D1 only. **Agent privilege model:** any agent exposed to external content (public issues, PRs from strangers — adversarial input by definition once the repo is public) runs with repo-write at most: no secrets, no deployments-repo access, ever. The CODEOWNERS-protected verifier is the backstop against a socially-engineered agent.
