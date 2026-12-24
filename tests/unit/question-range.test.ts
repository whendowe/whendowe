// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, listPlans } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { PLANS_PATH } from "../../src/web/layout.js";
import { addAccount, browser, nameActive } from "../property/one-browser.js";

// A question that stores an option in a year no option may have now (DESIGN §10): its page, its
// links and home show the others. A question draws each week from its first day to its last, so
// before such an option was left out, its page was never done.

const NOW = "2027-01-04T10:00:00.000Z";

for (const [name, start, end, allDay] of [
  ["a year of five digits", "+012000-01-01T10:00:00", "+012000-01-01T11:00:00", 0],
  ["the last day", "+275760-09-12", "+275760-09-13", 1],
  ["a year before any", "-000100-01-01T10:00:00", "2027-01-20T11:00:00", 0],
  ["the year 9998", "9998-12-30T10:00:00", "9998-12-30T11:00:00", 0],
] as const)
  it(`an option in ${name} costs the question nothing but itself`, async () => {
    const b = await browser({ now: () => NOW });
    await addAccount(b, "ann@example.org");
    await nameActive(b, "ann@example.org");
    const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
    // Three, so that the organizer chooses.
    const others = ["bob@example.org", "cat@example.org"];
    const people = await Promise.all(
      others.map(async (email) => (await findOrCreatePerson(b.storage, email, { now: NOW })).id),
    );
    const { threadId, planIds } = await createPollThread(b.storage, {
      creatorId: ann.id,
      group: null,
      fields: {
        title: "Picnic",
        description: null,
        location: null,
        allDay: false,
        tzid: "Europe/Prague",
      },
      candidates: [
        { startLocal: "2027-01-16T10:00", endLocal: "2027-01-16T11:00" },
        { startLocal: "2027-01-17T10:00", endLocal: "2027-01-17T11:00" },
      ],
      people,
      now: NOW,
    });
    const odd = planIds[1] ?? "";
    const access = await findThreadForMember(b.storage, threadId, ann.id);
    if (access === null) throw new Error("access");
    const token = (issued: unknown) => /"token":"([^"]+)"/.exec(JSON.stringify(issued))?.[1] ?? "";
    const share = token(await issueShareLink(b.storage, access, { now: NOW }));
    const vote = token(await issueVoteLinks(b.storage, access, { now: NOW }));
    await b.storage.batch([
      stmt(
        "UPDATE plan_event SET start_local = ?, end_local = ?, all_day = ? WHERE plan_id = ?",
        start,
        end,
        allDay,
        odd,
      ),
    ]);
    const thread = `${PLANS_PATH}/${threadId}`;
    for (const path of [
      "/",
      "/?view=calendar",
      thread,
      `${thread}/p/${planIds[0]}`,
      `/s?t=${share}`,
      `/vote?t=${vote}`,
    ]) {
      const res = await b.request(path);
      expect([path, res.status]).toEqual([path, 200]);
      const text = await res.text();
      expect(text, path).toContain("Picnic");
      expect(text, path).toContain("16 Jan");
    }
    expect((await b.request(`${thread}/p/${odd}`)).status).toBe(200);
    const plans = await listPlans(b.storage, access);
    expect(plans.map((p) => p.events.length)).toEqual([1, 0]);
    // It can't become an event; the other still can.
    expect(await acceptPlan(b.storage, access, { planId: odd, now: NOW })).toEqual({
      kind: "closed",
    });
    expect(await b.storage.query(stmt("SELECT id FROM canonical_event"))).toEqual([]);
    const chosen = await acceptPlan(b.storage, access, { planId: planIds[0] ?? "", now: NOW });
    expect(chosen.kind).toBe("accepted");
  });
