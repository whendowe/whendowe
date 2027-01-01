// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  type EditTier,
  editTierSchema,
  type Visibility,
  visibilitySchema,
} from "../people/invite.js";
import { type KnownPerson, lineOf } from "../people/known.js";
import { handleSchema, normalizeEmail } from "../people/person.js";
import { enterButton, type Html, html } from "./layout.js";

// The people picker (DESIGN §10 *Asking when*, rc48): one component wherever people are named —
// the Ask page, a new event or poll, a group's invites (an event already made has one Add
// instead, at the end of this file, rc73). Each chosen
// person is a chip, and a chip is plain fields in the page's own form, so it works without
// JavaScript: adding or removing one is a button that posts the form (`pp`), and the page comes
// back with its chips — saved on the Ask page, where every button saves, and not saved anywhere
// else. Tapping a chip opens it in place (a <details>) for its levers and Remove.
//
// Fields: `pc_I` is the chip ("e:" + an address as typed, or "p:" + a person id from the
// suggestions — never their address), `pt_I` / `pv_I` / `pa_I` its levers, `pg_I` the group
// it came from, `pn_I` the name given for an address (rc62). `email` takes any number of
// addresses pasted at once, each becoming a chip with the levers chosen beside it (`editTier`,
// `visibility`, `newAsk`) and, for one address alone, the name beside it (`newName`). Those
// names are the ones the one-address forms always used, so posting one address there still
// works as it did.

/** The most chips any one form reads, whatever its own limit. */
const MAX_FIELDS = 100;

type ShownVisibility = "FULL" | "DETAILS" | "BUSY";
export type AskFor = "accept" | "ack";

export interface Chip {
  readonly kind: "email" | "person";
  /** The address as typed (trimmed), or a person id. */
  readonly value: string;
  readonly editTier: EditTier;
  /** HIDDEN is never offered; each form decides whether a posted one is refused (leversValid). */
  readonly visibility: Visibility;
  readonly ask: AskFor | "";
  /** The group whose people were added at once, if it came that way. */
  readonly from: string | null;
  /**
   * rc62: for a typed address, the name the adder gave ("" for none) — what the others see
   * until the person has a name of their own. Never one for someone picked.
   */
  readonly name: string;
}

/** Which levers a chip opens to: a question's have none (rc26). */
export interface Levers {
  /** Edit tier and visibility: an event's people, a group invite's defaults. */
  readonly terms: boolean;
  /** What they're asked (an event being made). */
  readonly asking: boolean;
}

export const NO_LEVERS: Levers = { terms: false, asking: false };

function field(form: Record<string, unknown>, key: string): string {
  const v = form[key];
  return typeof v === "string" ? v : "";
}

/** A name given for an address: a handle (rc21), or "" when there is none or it isn't one. */
export function givenName(raw: string): string {
  const parsed = handleSchema.safeParse(raw.replace(/\s+/g, " "));
  return parsed.success ? parsed.data : "";
}

function askOf(raw: string): AskFor | "" {
  return raw === "accept" || raw === "ack" ? raw : "";
}

/** Split pasted text into addresses: spaces, commas, semicolons or new lines between them. */
export function splitAddresses(text: string): string[] {
  return text.split(/[\s,;]+/).filter((e) => e !== "");
}

const keyOf = (c: Pick<Chip, "kind" | "value">) =>
  c.kind === "email" ? `e:${c.value.toLowerCase()}` : `p:${c.value}`;

/** Chips in the order given, each once (an address in any case is one address). */
export function uniqueChips(chips: readonly Chip[]): Chip[] {
  const seen = new Set<string>();
  return chips.filter((c) => {
    const k = keyOf(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The chips a form carries, then whatever was pasted, at most `max`. Nothing here refuses. */
export function readChips(form: Record<string, unknown>, max: number): Chip[] {
  const chips: Chip[] = [];
  for (let i = 0; i < MAX_FIELDS; i++) {
    const raw = field(form, `pc_${i}`);
    const kind = raw.startsWith("e:") ? "email" : raw.startsWith("p:") ? "person" : null;
    const value = raw.slice(2).trim().slice(0, 320);
    if (kind === null || value === "") continue;
    const tier = editTierSchema.safeParse(form[`pt_${i}`]);
    const vis = visibilitySchema.safeParse(form[`pv_${i}`]);
    const from = field(form, `pg_${i}`).slice(0, 64);
    chips.push({
      kind,
      value,
      editTier: tier.success ? tier.data : "view",
      visibility: vis.success ? vis.data : "FULL",
      ask: askOf(field(form, `pa_${i}`)),
      from: from === "" ? null : from,
      name: kind === "email" ? givenName(field(form, `pn_${i}`)) : "",
    });
  }
  const tier = editTierSchema.safeParse(form.editTier);
  const vis = visibilitySchema.safeParse(form.visibility);
  const pasted = splitAddresses(field(form, "email"));
  // A name beside the field is for one address: with several, each chip takes its own.
  const newName = pasted.length === 1 ? givenName(field(form, "newName")) : "";
  for (const value of pasted)
    chips.push({
      kind: "email",
      value: value.slice(0, 320),
      editTier: tier.success ? tier.data : "view",
      visibility: vis.success ? vis.data : "FULL",
      ask: askOf(field(form, "newAsk")),
      from: null,
      name: newName,
    });
  return uniqueChips(chips).slice(0, max);
}

/**
 * Whether every lever the form carries is one on the list: a value that isn't is refused, never
 * read as a default, since a default could see more than was meant. HIDDEN only where allowed.
 */
export function leversValid(form: Record<string, unknown>, allowHidden: boolean): boolean {
  const ok = (key: string, check: (v: string) => boolean) => {
    const v = field(form, key);
    return v === "" || check(v);
  };
  const tier = (v: string) => editTierSchema.safeParse(v).success;
  const vis = (v: string) =>
    visibilitySchema.safeParse(v).success && (allowHidden || v !== "HIDDEN");
  const ask = (v: string) => askOf(v) !== "";
  if (!ok("editTier", tier) || !ok("visibility", vis) || !ok("newAsk", ask)) return false;
  for (let i = 0; i < MAX_FIELDS; i++)
    if (!ok(`pt_${i}`, tier) || !ok(`pv_${i}`, vis) || !ok(`pa_${i}`, ask)) return false;
  return true;
}

/**
 * The picker button pressed, if it was one. Enter is the form's own button (enterButton) — but
 * with an address and the name for it both typed and not added yet, it is Add, as Enter in that
 * name means it.
 */
export function pickerAction(form: Record<string, unknown>): string | null {
  const v = field(form, "pp");
  if (v !== "") return v;
  const waiting = field(form, "email").trim() !== "" && field(form, "newName").trim() !== "";
  return field(form, "enter") !== "" && waiting ? "add" : null;
}

export interface Picked {
  readonly chips: Chip[];
  /** The group the suggestions are narrowed to. */
  readonly filter: string | null;
}

const inGroup = (k: KnownPerson, groupId: string) =>
  k.places.some((p) => p.kind === "group" && p.id === groupId);

/**
 * What a picker button does. Only people you know can be picked, and a group's people only
 * through a group you are in, so nothing here adds anyone the suggestions didn't offer.
 */
export function applyPick(input: {
  readonly chips: readonly Chip[];
  readonly action: string;
  readonly known: readonly KnownPerson[];
  readonly max: number;
  /** The filter shown when the button was pressed: kept unless the button changes it. */
  readonly filter: string | null;
  /** Already in some other way (the question's own group): never added again. */
  readonly exclude: ReadonlySet<string>;
}): Picked {
  const { chips, action, known, max, filter, exclude } = input;
  const person = (personId: string, from: string | null): Chip => ({
    kind: "person",
    value: personId,
    editTier: "view",
    visibility: "FULL",
    ask: "",
    from,
    name: "",
  });
  const rm = /^rm:(\d+)$/.exec(action);
  if (rm !== null) {
    const i = Number(rm[1]);
    return { chips: chips.filter((_, j) => j !== i), filter };
  }
  const pick = /^pick:(.+)$/.exec(action)?.[1];
  if (pick !== undefined) {
    const k = known.find((x) => x.personId === pick);
    // rc82: picked from a group's people, by the name used there, the chip goes by it too.
    const from = k !== undefined && filter !== null && inGroup(k, filter) ? filter : null;
    return {
      chips:
        k !== undefined && !exclude.has(pick)
          ? uniqueChips([...chips, person(pick, from)]).slice(0, max)
          : [...chips],
      filter,
    };
  }
  const group = /^group:(.+)$/.exec(action)?.[1];
  if (group !== undefined)
    return {
      chips: uniqueChips([
        ...chips,
        ...known
          .filter((k) => inGroup(k, group) && !exclude.has(k.personId))
          .map((k) => person(k.personId, group)),
      ]).slice(0, max),
      filter: group,
    };
  const narrowed = /^filter:(.*)$/.exec(action)?.[1];
  if (narrowed !== undefined)
    return { chips: [...chips], filter: narrowed === "" ? null : narrowed.slice(0, 64) };
  return { chips: [...chips], filter };
}

/** Why a chip can't be sent, or null: an address that isn't one, someone you no longer know. */
export function chipProblem(chip: Chip, known: readonly KnownPerson[]): string | null {
  if (chip.kind === "person")
    return known.some((k) => k.personId === chip.value)
      ? null
      : "no longer someone you share a group, event or question with";
  return isAddress(chip.value) ? null : "not an email address";
}

function isAddress(value: string): boolean {
  try {
    normalizeEmail(value);
    return true;
  } catch {
    return false;
  }
}

/** The refusal for a form with marked chips, or null when every chip can be sent. */
export function chipsRefusal(chips: readonly Chip[], known: readonly KnownPerson[]): string | null {
  const bad = chips.filter((c) => chipProblem(c, known) !== null);
  if (bad.length === 0) return null;
  const typed = bad.filter((c) => c.kind === "email").map((c) => c.value);
  const gone = bad.some((c) => c.kind === "person");
  return [
    typed.length === 0 ? "" : `Not an email address: ${typed.join(", ")}.`,
    gone ? "Someone chosen is no longer someone you share a group, event or question with." : "",
    "Fix or remove the marked people first.",
  ]
    .filter((t) => t !== "")
    .join(" ");
}

/** The address typed (and the name given it), or the person as the suggestions show them. */
function chipName(chip: Chip, known: readonly KnownPerson[]): string {
  if (chip.kind === "email") return chip.name === "" ? chip.value : `${chip.name} · ${chip.value}`;
  // rc82: one who came with a group is named as there, as the chip says which group it was.
  const k = known.find((x) => x.personId === chip.value);
  return k === undefined ? "Someone" : lineOf(k, chip.from).shown.name;
}

function groupName(id: string, known: readonly KnownPerson[]): string | null {
  for (const k of known)
    for (const p of k.places) if (p.kind === "group" && p.id === id) return p.name;
  return null;
}

const TIERS: readonly (readonly [EditTier, string])[] = [
  ["view", "can't change it"],
  ["propose", "can propose changes"],
  ["edit", "can edit it"],
];
const SEES: readonly (readonly [ShownVisibility, string])[] = [
  ["FULL", "sees everything"],
  ["DETAILS", "sees title, time and place"],
  ["BUSY", "sees only that the time is taken"],
];
const ASKS: readonly (readonly [AskFor | "", string])[] = [
  ["", "asked nothing"],
  ["accept", "must agree"],
  ["ack", "please acknowledge"],
];

function select(
  name: string,
  label: string,
  choices: readonly (readonly [string, string])[],
  chosen: string,
): Html {
  return html`<select name="${name}" aria-label="${label}">${choices.map(
    ([v, l]) => html`<option value="${v}" ${v === chosen ? html`selected` : ""}>${l}</option>`,
  )}</select>`;
}

export interface PickerView {
  readonly chips: readonly Chip[];
  readonly known: readonly KnownPerson[];
  readonly levers: Levers;
  readonly filter: string | null;
  readonly lead: string;
  /** The one group it was started from, shown as a chip naming its members (rc27). */
  readonly group: { readonly name: string; readonly members: readonly string[] } | null;
  /** People not to suggest: already in through the group, or already in it. */
  readonly exclude: ReadonlySet<string>;
  /** rc63 K3: "Their name" for a new address folded to its line (the Ask page). */
  readonly foldName?: boolean;
}

const NEW_NAME = html`<p><label>Their name <span class="muted">(optional, for one address: the others see it instead of the address)</span><br /><input type="text" name="newName" maxlength="40" autocomplete="off" /></label></p>`;

const PICKER_STYLE = html`<style>
  /* rc64 L5: a section under a firm rule, its legend a small-capitals label. */
  .people { border: 0; border-top: 1px solid var(--rule); margin: 0; padding: 8px 0 0; }
  .people > legend { padding: 0 8px 0 0; font-size: .75rem; font-weight: 600; line-height: 16px; letter-spacing: .14em;
    text-transform: uppercase; color: var(--muted); }
  .people .chips { list-style: none; padding: 0; margin: .5em 0; display: flex; flex-wrap: wrap; gap: .4em; }
  .people .chip { border: 1px solid var(--line); border-radius: 1em; padding: .15em .7em; }
  .people .chip[open], .people .chip details[open] { border-radius: .5em; }
  .people .chip summary { cursor: pointer; }
  .people .chip.bad { border-color: var(--bad); border-style: dashed; }
  .people .chip .why { color: var(--bad); }
  .people .chip details > :not(summary) { margin: .4em 0; }
  .people .known { list-style: none; padding: 0; }
  .people .known li { margin: .25em 0; }
  .people .known label { display: flex; align-items: center; gap: 8px; min-height: 44px; }
  .people textarea[aria-invalid] { border: 2px dashed var(--bad); }
</style>`;

/**
 * The picker: chips, the field to paste into, and suggestions from people you know. It begins
 * with enterButton, so that in any form Enter is that form's button and none of the picker's.
 */
export function peoplePicker(v: PickerView): Html {
  const chosen = new Set(v.chips.filter((c) => c.kind === "person").map((c) => c.value));
  const chips = v.chips.map((c, i) => {
    const why = chipProblem(c, v.known);
    const from = c.from === null ? null : groupName(c.from, v.known);
    return html`<li class="chip${why === null ? "" : " bad"}"><details><summary>${chipName(c, v.known)}${
      from === null ? "" : html` <span class="muted">· from ${from}</span>`
    }${why === null ? "" : html` <span class="why">· ${why}</span>`}</summary>
${
  v.levers.terms
    ? html`<p>${select(`pt_${i}`, `Can change it (${chipName(c, v.known)})`, TIERS, c.editTier)} ${select(`pv_${i}`, `Sees (${chipName(c, v.known)})`, SEES, c.visibility)}${
        v.levers.asking
          ? html` ${select(`pa_${i}`, `Asked (${chipName(c, v.known)})`, ASKS, c.ask)}`
          : ""
      }</p>`
    : ""
}${
  c.kind === "email"
    ? html`<p><label>Their name <span class="muted">(the others see it instead of the address)</span><br /><input type="text" name="pn_${i}" maxlength="40" value="${c.name}" autocomplete="off" /></label></p>`
    : ""
}<p><button type="submit" name="pp" value="rm:${i}">Remove</button></p></details><input type="hidden" name="pc_${i}" value="${c.kind === "email" ? "e:" : "p:"}${c.value}" />${
      c.from === null ? "" : html`<input type="hidden" name="pg_${i}" value="${c.from}" />`
    }</li>`;
  });
  const groupChip =
    v.group === null
      ? ""
      : html`<li class="chip"><details><summary>${v.group.name} <span class="muted">· ${v.group.members.length} ${v.group.members.length === 1 ? "person" : "people"}</span></summary><p class="small">${v.group.members.length === 0 ? "Nobody else yet." : v.group.members.join(", ")}</p></details></li>`;
  const groups = new Map<string, string>();
  for (const k of v.known)
    for (const p of k.places) if (p.kind === "group") groups.set(p.id, p.name);
  const shown = v.known.filter(
    (k) =>
      !chosen.has(k.personId) &&
      !v.exclude.has(k.personId) &&
      (v.filter === null || inGroup(k, v.filter)),
  );
  const filterName = v.filter === null ? null : (groups.get(v.filter) ?? null);
  const suggestions =
    v.known.length === 0
      ? ""
      : html`<h3>People you know</h3>
${
  groups.size === 0
    ? ""
    : html`<p class="row wrap"><button type="submit" name="pp" value="filter:" aria-pressed="${String(v.filter === null)}">Everyone</button>${[
        ...groups,
      ].map(
        ([id, name]) =>
          html` <button type="submit" name="pp" value="filter:${id}" aria-pressed="${String(v.filter === id)}">${name}</button>`,
      )}<input type="hidden" name="pp_filter" value="${v.filter ?? ""}" /></p>`
}${
  filterName !== null && shown.length > 0
    ? html`<p><button type="submit" name="pp" value="group:${v.filter ?? ""}">+ Everyone from ${filterName} (${shown.length})</button></p>`
    : ""
}${
  shown.length === 0
    ? html`<p class="muted small">Everyone here is already in.</p>`
    : html`<ul class="known">${shown.map((k) => {
        const line = lineOf(k, v.filter);
        return html`<li><button type="submit" name="pp" value="pick:${k.personId}">+ ${line.shown.name}</button>${
          line.shown.email === null ? "" : html` <span class="muted">${line.shown.email}</span>`
        } <span class="muted small">· ${line.places.join(", ")}</span></li>`;
      })}</ul>`
}`;
  return html`${PICKER_STYLE}${enterButton()}<fieldset class="people"><legend>People</legend>
<p class="muted">${v.lead}</p>
${v.chips.length === 0 && v.group === null ? "" : html`<ul class="chips">${groupChip}${chips}</ul>`}
<p><label>Add by email <span class="muted">(several at once: spaces, commas or new lines between them)</span><br /><textarea name="email" rows="2" style="width:100%"></textarea></label></p>
${v.foldName === true ? html`<details class="more"><summary><span class="dots">+ Their name, for one address</span></summary>${NEW_NAME}</details>` : NEW_NAME}
<p class="row wrap">${
    v.levers.terms
      ? html`${select("editTier", "Can change it (new)", TIERS, "view")} ${select("visibility", "Sees (new)", SEES, "FULL")} ${
          v.levers.asking ? select("newAsk", "Asked (new)", ASKS, "") : ""
        } `
      : ""
  }<button type="submit" name="pp" value="add">Add</button></p>
${suggestions}
</fieldset>`;
}

/** The filter a form carried, for a page drawn again after a button that wasn't the picker's. */
export function carriedFilter(form: Record<string, unknown>): string | null {
  const f = field(form, "pp_filter").slice(0, 64);
  return f === "" ? null : f;
}

// --- One Add on an event already made (DESIGN §10 *After the first answer*, rc73) --------------
//
// There, one button adds the addresses typed and the people ticked, on the terms beside it.
// Nothing waits as a chip, since no later step would send it, so no other button on the page can
// lose it. Fields: `email`, `newName`, `editTier` and `visibility` as above, and `person` and
// `group`, the id of each person and each whole group ticked. Who a group stands for is worked
// out when the form is sent, not when it was drawn. A refused form comes back as it was filled in.

export interface Adding {
  /** The addresses as typed, whatever is between them. */
  readonly typed: string;
  readonly name: string;
  readonly ticked: readonly string[];
  /** Groups ticked whole. */
  readonly groups: readonly string[];
  readonly editTier: EditTier;
  readonly visibility: Visibility;
}

export const ADDING_NOBODY: Adding = {
  typed: "",
  name: "",
  ticked: [],
  groups: [],
  editTier: "view",
  visibility: "FULL",
};

/** What a one-Add form was sent with; `all` is the same form, with every value of each field. */
export function readAdding(form: Record<string, unknown>, all: Record<string, unknown>): Adding {
  const tier = editTierSchema.safeParse(form.editTier);
  const vis = visibilitySchema.safeParse(form.visibility);
  const ids = (key: string) => {
    const v = all[key];
    return (Array.isArray(v) ? v : [v]).filter(
      (id): id is string => typeof id === "string" && id !== "",
    );
  };
  return {
    typed: field(form, "email"),
    name: field(form, "newName"),
    ticked: ids("person"),
    groups: ids("group"),
    editTier: tier.success ? tier.data : ADDING_NOBODY.editTier,
    visibility: vis.success ? vis.data : ADDING_NOBODY.visibility,
  };
}

/**
 * Everyone it names, each once, on its terms: the addresses, the people ticked, and whoever is
 * now in a group ticked — as far as you know them through it, and leaving out who is `on` already.
 */
export function addingChips(
  a: Adding,
  known: readonly KnownPerson[],
  on: ReadonlySet<string>,
): Chip[] {
  const typed = splitAddresses(a.typed);
  const chip = (kind: Chip["kind"], value: string, name = ""): Chip => ({
    kind,
    value: value.slice(0, 320),
    editTier: a.editTier,
    visibility: a.visibility,
    ask: "",
    from: null,
    name,
  });
  return uniqueChips([
    ...typed.map((t) => chip("email", t, typed.length === 1 ? givenName(a.name) : "")),
    ...a.ticked.map((id) => chip("person", id)),
    ...a.groups.flatMap((g) =>
      known
        .filter((k) => inGroup(k, g) && !on.has(k.personId))
        .map((k) => chip("person", k.personId)),
    ),
  ]);
}

/** What was typed that isn't an address. */
export function unreadable(a: Adding): string[] {
  return splitAddresses(a.typed).filter((value) => !isAddress(value));
}

/** Why none of them is added (or suggested: `done`), or null when every one can be. */
export function addingRefusal(
  a: Adding,
  chips: readonly Chip[],
  known: readonly KnownPerson[],
  max: number,
  done: "added" | "suggested",
): string | null {
  const typed = unreadable(a);
  const gone = chips.some((c) => c.kind === "person" && chipProblem(c, known) !== null);
  // Left since it was drawn, or nobody but you is in it now.
  const empty = a.groups.some((g) => !known.some((k) => inGroup(k, g)));
  const why = [
    typed.length === 0 ? "" : `Not an email address: ${typed.join(", ")}.`,
    gone ? "Someone ticked is no longer someone you share a group, event or question with." : "",
    empty ? "A group ticked no longer has anyone you share it with." : "",
    chips.length > max ? `That's ${chips.length} people, and at most ${max} go at once.` : "",
  ].filter((t) => t !== "");
  if (why.length > 0) return `${why.join(" ")} Nobody was ${done}.`;
  if (chips.length > 0) return null;
  if (a.groups.length > 0) return "Everyone in the groups ticked is on it already.";
  return known.length === 0
    ? "Type an email address first."
    : "Type an email address, or tick someone you know.";
}

/** People you know, unfolded, up to this many; past it, a tap away. */
const KNOWN_SHOWN = 8;

/** The form's fields and its one button. The caller's form carries the rest. */
export function oneAdd(v: {
  readonly adding: Adding;
  readonly known: readonly KnownPerson[];
  /** On it already: never offered. */
  readonly exclude: ReadonlySet<string>;
  /** What they may change and see: an editor's to choose. */
  readonly terms: boolean;
  readonly lead: string;
  readonly button: string;
  readonly note: string;
  /** Some address in it can't be read: the field is marked. */
  readonly marked: boolean;
}): Html {
  const { adding } = v;
  const ticked = new Set(adding.ticked);
  const offered = v.known.filter((k) => !v.exclude.has(k.personId));
  const groups = new Map<string, { readonly name: string; readonly count: number }>();
  for (const k of offered)
    for (const p of k.places)
      if (p.kind === "group")
        groups.set(p.id, { name: p.name, count: (groups.get(p.id)?.count ?? 0) + 1 });
  return html`${PICKER_STYLE}<fieldset class="people"><legend>People</legend>
<p class="muted">${v.lead}</p>
<p><label>By email <span class="muted">(several at once: spaces, commas or new lines between them)</span><br /><textarea name="email" rows="2" style="width:100%"${v.marked ? html` aria-invalid="true"` : ""}>${adding.typed}</textarea></label></p>
<p><label>Their name <span class="muted">(optional, for one address: the others see it instead of the address)</span><br /><input type="text" name="newName" maxlength="40" value="${adding.name}" autocomplete="off" /></label></p>
${
  offered.length === 0
    ? ""
    : html`<details${offered.length <= KNOWN_SHOWN || ticked.size + adding.groups.length > 0 ? html` open` : ""}><summary>People you know</summary>
<ul class="known">${[...groups].map(
        ([id, g]) =>
          html`<li><label><input type="checkbox" name="group" value="${id}"${adding.groups.includes(id) ? html` checked` : ""} /> <span>Everyone in ${g.name} (${g.count})</span></label></li>`,
      )}${offered.map(
        (k) =>
          html`<li><label><input type="checkbox" name="person" value="${k.personId}"${ticked.has(k.personId) ? html` checked` : ""} /> <span>${k.shown.name}${
            k.shown.email === null ? "" : html` <span class="muted">${k.shown.email}</span>`
          } <span class="muted small">· ${lineOf(k).places.join(", ")}</span></span></label></li>`,
      )}</ul></details>`
}
${v.terms ? html`<p>${select("editTier", "Can change it", TIERS, adding.editTier)} ${select("visibility", "Sees", SEES, adding.visibility)}</p>` : ""}
<p><button type="submit">${v.button}</button>${v.note === "" ? "" : html` <span class="muted">${v.note}</span>`}</p>
</fieldset>`;
}
