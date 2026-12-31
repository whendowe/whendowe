// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PlanEventLike } from "../plans/diff.js";
import type { QuestionStep } from "../plans/plan.js";
import { BUSY_PATH, type Html, html } from "./layout.js";

// The week-row editor (DESIGN §10 rc19): the plan pages' styles and, with JavaScript, the
// script that lets a stretch be picked up and put down or dragged (slice P4).
//
// The styles are ported from the owner-reviewed prototype
// (v12, 2026-10-30): a sticky header naming the plan and what it answers, week rows with
// events as labelled ribbons, and a sticky sheet for the tapped day, the editor or the
// actions. Scoped under .pl; light and dark through light-dark(), like the picker.

export const PLAN_STYLE = html`<style>
  /* rc64: the colours are the page's own (layout.ts :root), the option hues included. */
  .pl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; font-size: 1rem; line-height: 1.45; }
  .pl p { margin: 0; }
  .pl h1 { margin: 0; font-size: 1.3rem; }
  .pl h2 { margin: 0; font-size: 1.1rem; }
  .pl h3 { margin: 0; font-size: 1rem; }
  .pl h1, .pl h2, .pl h3 { line-height: round(1.45em, 1px); }
  .pl a { color: inherit; }
  .pl button, .pl .btn { font: inherit; font-size: .95rem; font-weight: 600; padding: .45rem .9rem; cursor: pointer; border-radius: 999px;
    border: 1.5px solid var(--edge); background: transparent; color: var(--fg); text-decoration: none; display: inline-block; line-height: 1.3; }
  .pl .primary { background: var(--accent); color: var(--on); border: 2px solid var(--fill-edge); font-weight: 700; border-radius: 12px; box-shadow: 3px 3px 0 var(--shadow); }
  .pl .primary:active { transform: translate(3px, 3px); box-shadow: none; }
  .pl .link { background: none; border: 0; padding: 0; text-decoration: underline; }
  .pl button:disabled { opacity: .5; cursor: default; }
  /* The button rules above set display; hidden must still hide: Share… and Copy until the
     script finds the browser can do them, and the shared pages' Enter guard. */
  .pl [hidden] { display: none !important; }
  .pl .share-box { display: grid; gap: 8px; }
  .pl input, .pl textarea, .pl select { font: inherit; padding: .35rem .4rem; color: var(--fg); background: var(--card);
    border: 1px solid var(--line); border-radius: 6px; }
  .pl textarea, .pl .wide { width: 100%; box-sizing: border-box; }
  .pl form { margin: 0; }
  .pl .muted { color: var(--muted); opacity: 1; }
  .pl .small { font-size: .85rem; }
  .pl .stack { display: grid; gap: 12px; }
  /* rc64 L5: the options to answer are sections under a firm rule, not a stack of boxes. */
  .pl h2 + ul.stack { gap: 0; }
  .pl h2 + ul.stack > li { padding-top: 12px; padding-bottom: 12px; border-top: 1px solid var(--rule); }
  /* rc65: the same list, inside the list view of an answer page with a list/table switch. */
  .pl [data-view=list] > ul.stack { gap: 0; }
  .pl [data-view=list] > ul.stack > li { padding-top: 12px; padding-bottom: 12px; border-top: 1px solid var(--rule); }
  /* rc72: a day's options under the calendar, as the list has them; the weekday row isn't .head. */
  .pl [data-view=calendar] .one { list-style: none; margin: 0; padding: 0; }
  .pl [data-view=calendar] .one > li { padding-top: 12px; padding-bottom: 12px; border-top: 1px solid var(--rule); }
  .pl [data-view=calendar] .day { margin: 12px 0 8px; }
  /* A picked day's rows land below the thread page's sticky head, not under it. */
  .pl #cal-day { scroll-margin-top: 7rem; }
  .pl .cal .wkrow.head { position: static; padding: 0; border: 0; }
  .pl .opt { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: start; margin-bottom: 8px; }
  /* rc78: every event of an option, a line each; the later ones of a long list behind a tap. */
  .pl .dates { list-style: none; margin: 4px 0; padding: 0; display: grid; gap: 4px; }
  .pl .dates-more > summary { padding: 10px 0; line-height: 24px; cursor: pointer; }
  .pl .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pl .spread { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .pl .notice { padding: 8px 10px; border-radius: 8px; background: var(--tile); }
  .pl .error { color: var(--bad); font-weight: 700; }
  .pl label.f { display: grid; gap: 2px; font-size: .85rem; font-weight: 700; }

  .pl .head { position: sticky; top: 0; z-index: 2; background: var(--paper); padding: 6px 0; border-bottom: 1px solid var(--line);
    display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; align-items: center; }
  .pl .head.waits { padding-left: 12px; }
  .pl li.waits { padding-left: 12px; }
  .pl .head .l1 { font-weight: 700; display: flex; gap: 6px; align-items: center; min-width: 0; }
  .pl .head .l2 { font-size: .85rem; color: var(--muted); display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
  .pl .head .l3 { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: start; gap: 8px; font-size: .85rem; font-weight: 700; }
  .pl .head .l3 details { min-width: 0; }
  .pl .head .l3 summary { cursor: pointer; }
  /*
   * A dotted underline, drawn as a pattern: 2 px dots 4 px apart just under the text, a little
   * lighter than it, on each line it wraps to. Chromium's own "underline dotted" came out a shade
   * different from one paint to the next under load, so a page with it never held still for a
   * screenshot.
   */
  .pl .dots { background: linear-gradient(to right, color-mix(in srgb, currentColor 80%, transparent) 50%, transparent 50%)
    0 calc(100% - 3px) / 4px 2px repeat-x; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  /* Smaller text, smaller dots, as the browser drew them: 1 px, 2 px apart. */
  .pl .head .l3 .dots { background-size: 2px 1px; background-position: 0 100%; }
  .pl .head .l3 ul { font-weight: 400; }
  /* rc64 L3: a status is a sticker, tilted a little; it's on is forest, as yes is. */
  .pl .status { display: inline-block; font-size: .75rem; font-weight: 700; line-height: 1.3; padding: 0 8px; border-radius: 999px;
    border: 2px solid var(--edge); background: var(--paper); color: var(--fg); white-space: nowrap; transform: rotate(-4deg); }
  .pl .status.accepted { background: var(--ok); color: var(--on); border-color: var(--fill-edge); }
  .pl .status.replaced, .pl .status.withdrawn { color: var(--muted); border-color: var(--line); } .pl .status.draft { border-style: dashed; }
  .pl .letter, .pl .dh b { font-family: var(--display); }
  /* rc64 L3 (amends rc46): an option's letter is outlined and lettered in its colour (--x, set
     where it is drawn), on a light tint of it; a letter with no colour of its own is in ink. */
  .pl .letter { --x: var(--fg); display: inline-grid; place-items: center; box-sizing: border-box; width: 1.35rem; height: 1.35rem;
    border-radius: 6px; border: 2px solid var(--x); color: var(--x); background: color-mix(in srgb, var(--x) 16%, var(--paper));
    box-shadow: 2px 2px 0 var(--shadow); transform: rotate(-5deg); font-weight: 700; font-size: .78rem; text-decoration: none; flex: 0 0 auto; }

  .pl .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 4px; padding: 3px; border-radius: 999px; border: 1px solid var(--line); }
  .pl .seg button { border: 0; border-radius: 999px; padding: .35rem; background: transparent; font-size: .9rem; }
  /* rc50: your answer is fill, in the neutral ink; only a choice of view is an action's colour. */
  .pl .seg button[aria-pressed=true] { background: var(--fg); color: var(--paper); font-weight: 700; }
  .pl .seg.viewswitch button[aria-pressed=true] { background: var(--accent); color: var(--on); }
  /* rc64 L3: your answer is three stickers, at least 48 px (rc46); the one you chose is pressed
     into its shadow, forest for yes (forest means yes), ink for the others (rc50). */
  .pl .seg.answer { border: 0; padding: 0 3px 3px 0; gap: 8px; }
  .pl .seg.answer button { min-height: 48px; border: 2px solid var(--edge); border-radius: 12px; background: var(--paper);
    box-shadow: 3px 3px 0 var(--shadow); font-weight: 700; }
  .pl .seg.answer button[aria-pressed=true] { transform: translate(3px, 3px); box-shadow: none; border-color: var(--fill-edge);
    background: var(--fg); color: var(--paper); }
  .pl .seg.answer button[aria-pressed=true][data-answer=yes] { background: var(--ok); color: var(--on); }
  /* rc65: under an option's buttons, who can come — a sticker per person, filled by their
     answer: forest yes, grey if need be, outlined no, dashed not yet. Names wrap, never cut. */
  .pl .said { margin-top: 12px; }
  .pl .said p { margin: 0 0 8px; }
  .pl ul.said-people { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .pl .said-people li { position: relative; max-width: 100%; box-sizing: border-box; padding: 4px 12px; border: 2px solid var(--edge);
    border-radius: 16px; line-height: 1.3; overflow-wrap: break-word; }
  .pl .said-people .a-yes { background: var(--ok); color: var(--on); border-color: var(--fill-edge); font-weight: 700; }
  .pl .said-people .a-ifneedbe { background: color-mix(in srgb, var(--fg) 22%, var(--paper)); font-weight: 700; }
  .pl .said-people .a-no { background: var(--paper); }
  .pl .said-people .a-none { border-style: dashed; border-color: var(--muted); color: var(--muted); }
  /* rc65 O2: two icons beside the heading switch between the list and the table; the view
     shown is pressed in tomato (rc50), each a 44 px target around a smaller drawing (rc63). */
  .pl .said-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .pl .said-head h2, .pl .said-head h3 { margin: 0; }
  .pl .views { display: flex; flex: 0 0 auto; }
  .pl .views a { display: inline-grid; place-items: center; width: 44px; height: 44px; color: var(--fg); }
  .pl .views svg { box-sizing: border-box; width: 32px; height: 32px; padding: 4px; border: 2px solid var(--edge); border-radius: 8px;
    background: var(--paper); }
  .pl .views a[aria-current=true] svg { background: var(--accent); color: var(--on); border-color: var(--fill-edge); }
  /* The table: options by letter above it, people down, letters across; your row's cells are
     the stickers you tap, at least 44 px; the names column holds while the table scrolls. */
  .pl .opts { list-style: none; padding: 0; margin: 0 0 12px; display: grid; gap: 8px; }
  .pl .opts li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: start; }
  .pl .said-scroll { overflow-x: auto; margin: 0 -4px; }
  .pl .said-table { border-collapse: separate; border-spacing: 4px; }
  .pl .said-table th { font-weight: 400; text-align: left; padding: 0 4px; }
  .pl .said-table thead th { text-align: center; padding: 2px 0 6px; border-bottom: 1px solid var(--line); }
  .pl .said-table thead th.lead { border-bottom: 3px solid var(--fg); }
  .pl .said-table th[scope=row] { position: sticky; left: 0; z-index: 1; background: var(--paper); max-width: 8rem;
    overflow-wrap: break-word; }
  .pl .said-table td { box-sizing: border-box; min-width: 44px; height: 44px; padding: 2px 6px; text-align: center; font-size: .85rem;
    line-height: 1.2; border: 2px solid var(--edge); border-radius: 8px; }
  .pl .said-table .a-yes { background: var(--ok); color: var(--on); border-color: var(--fill-edge); font-weight: 700; }
  .pl .said-table .a-ifneedbe { background: color-mix(in srgb, var(--fg) 22%, var(--paper)); color: var(--fg); font-weight: 700; }
  .pl .said-table .a-no { background: var(--paper); color: var(--fg); }
  .pl .said-table .a-none { border-style: dashed; border-color: var(--muted); color: var(--muted); }
  .pl .said-table td.mine { padding: 0 3px 3px 0; border: 0; background: none; }
  .pl .said-table td.mine button { box-sizing: border-box; width: 100%; min-width: 44px; min-height: 44px; padding: 2px 6px;
    font: inherit; font-size: .85rem; line-height: 1.2; border: 2px solid var(--edge); border-radius: 8px; box-shadow: 3px 3px 0 var(--shadow); }
  .pl .said-table td.mine button.a-none { color: var(--fg); background: var(--paper); }
  .pl .said-table tfoot th { font-weight: 700; }
  .pl .said-table tfoot td { border: 0; font-family: var(--display); font-weight: 700; font-size: 1.1rem; }
  .pl .said-table tfoot td.lead { text-decoration: underline 3px; text-underline-offset: 4px; }

  .pl .weeks { display: grid; gap: 8px; }
  /* rc64 L6: a week is a section under a firm rule and its days numerals on a hairline, as on
     the Ask page; an event bar is a sticker in its person's colour, at least 44 px to tap. */
  .pl .week { scroll-margin-top: 150px; border: 0; border-top: 1px solid var(--rule); border-radius: 0; padding: 8px 0; background: transparent;
    display: grid; gap: 6px; }
  .pl .wh { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: .85rem; padding: 0 2px; }
  .pl .st { font-size: .72rem; font-weight: 700; color: var(--muted); white-space: nowrap; }
  .pl .wg { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; grid-auto-rows: minmax(1.7rem, auto); }
  .pl .dh { position: relative; padding: 2px 0; border-radius: 6px; border: 0; border-bottom: 1px solid var(--line); background: transparent;
    font-size: 11px; line-height: 13px; display: grid; place-items: center; min-height: 44px; color: var(--muted); text-decoration: none; grid-row: 1; }
  .pl .dh b { font-size: .92rem; color: var(--fg); }
  .pl .dh.we b { font-weight: 800; }
  .pl .dh.today { box-shadow: inset 0 0 0 2px var(--fg); }
  .pl .dh.picked { outline: 3px solid var(--fg); outline-offset: 1px; }
  .pl .dh.sel-end { background: var(--ev); } .pl .dh.sel-end, .pl .dh.sel-end b { color: var(--on); }
  .pl .dh.sel-mid { background: color-mix(in srgb, var(--ev) 35%, var(--tile)); }
  .pl .dh.grab { outline: 3px dashed var(--fg); outline-offset: 2px; z-index: 1; animation: pl-held 1s ease-in-out infinite alternate; }
  @keyframes pl-held { to { outline-offset: 4px; } }
  @media (prefers-reduced-motion: reduce) { .pl .dh.grab { animation: none; } }
  /* Busy (rc41): hatching in the neutral ink (rc50), so no option's colour claims it. */
  .pl .dh.busy { background-image: repeating-linear-gradient(135deg, color-mix(in srgb, var(--fg) 30%, transparent) 0 1.5px, transparent 1.5px 6px); }
  .pl .clash { font-weight: 700; }
  .pl span.clash::before { content: " · "; font-weight: 400; }
  .pl .rib { box-sizing: border-box; display: block; min-width: 0; min-height: 44px; padding: 14px 8px; border-radius: 8px; font-size: 13px; line-height: 16px;
    overflow: hidden; overflow-wrap: break-word; position: relative; text-decoration: none; color: var(--fg); }
  /* A bar's label breaks only between words (a word longer than the bar is the one exception),
     at two lines at most, then "…" (owner, 2026-12-05). The whole title is its aria-label. */
  .pl .rib:not(.one) .t { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  /* A ribbon that is a button (rc49, the Ask page: choosing one saves the form first). */
  .pl button.rib { font: inherit; font-size: 13px; line-height: 16px; border: 0; background: none; text-align: left; width: 100%; cursor: pointer; }
  .pl .rib small { font-weight: 400; font-size: .7rem; }
  .pl .rib.plan { background: color-mix(in srgb, var(--x) 16%, var(--paper)); border: 2px solid var(--x); padding: 12px 8px; font-weight: 700;
    box-shadow: 2px 2px 0 var(--shadow); }
  .pl .rib.agreed { background: color-mix(in srgb, var(--x) 10%, var(--tile)); color: var(--muted); }
  .pl .rib.ghost { border: 1.5px dashed var(--muted); color: var(--muted); text-decoration: line-through; }
  .pl .rib .badge { display: inline-block; margin-left: 4px; font-size: .6rem; font-weight: 800; text-transform: uppercase; letter-spacing: .04em;
    padding: 0 4px; border-radius: 4px; background: var(--fg); color: var(--paper); text-decoration: none; vertical-align: 1px; white-space: nowrap; }
  .pl .rib.ghost .badge { background: var(--muted); }
  .pl .rib .lock { margin-left: 4px; font-size: .7rem; }
  .pl .rib.one { --w: calc((100% - 6px) / 3); white-space: nowrap; text-overflow: ellipsis; border-left: 0; padding-left: 8px; }
  .pl .rib.one.plan { background: linear-gradient(90deg, color-mix(in srgb, var(--x) 24%, var(--card)) 0 var(--w), transparent var(--w)); box-shadow: inset 4px 0 var(--x); }
  /* A one-day bar shows its day as a third of the bar: no sticker outline around the rest. */
  .pl .rib.one.plan, .pl .rib.one.right.plan { border: 0; padding: 14px 8px; }
  .pl .rib.one.right { text-align: right; padding: 14px 8px 14px 6px; }
  .pl .rib.one.right.plan { background: linear-gradient(270deg, color-mix(in srgb, var(--x) 24%, var(--card)) 0 var(--w), transparent var(--w)); box-shadow: inset -4px 0 var(--x); }
  .pl .rib.one.agreed { background: linear-gradient(90deg, color-mix(in srgb, var(--x) 10%, var(--tile)) 0 var(--w), transparent var(--w)); }
  .pl .rib.one.right.agreed { background: linear-gradient(270deg, color-mix(in srgb, var(--x) 10%, var(--tile)) 0 var(--w), transparent var(--w)); }
  .pl .rib.one.ghost { border: 0; border-left: 1.5px dashed var(--muted); }
  .pl .rib.one.right.ghost { border-left: 0; border-right: 1.5px dashed var(--muted); }
  .pl .rib:focus-visible, .pl .dh:focus-visible { outline: 3px solid var(--fg); }
  .pl .rib.sel { outline: 3px solid var(--fg); outline-offset: 1px; touch-action: none; }
  /* A grip is drawn 14 px wide, leaving the label room, and is still 24 px to grab. */
  .pl .grip { position: absolute; top: 0; bottom: 0; width: 14px; cursor: ew-resize; display: grid; place-items: center; }
  .pl .grip::before { content: ""; position: absolute; top: 0; bottom: 0; }
  .pl .grip.s::before { left: 0; right: -10px; } .pl .grip.e::before { left: -10px; right: 0; }
  .pl .grip::after { content: ""; width: 5px; height: 70%; min-height: 12px; border-radius: 3px; background: var(--fg); }
  .pl .rib.sel { --cw: calc((100% - (var(--n) - 1) * 3px) / var(--n)); }
  .pl .grip.s { left: calc(var(--a) * (var(--cw) + 3px)); }
  .pl .grip.e { left: calc((var(--b) + 1) * (var(--cw) + 3px) - 3px - 14px); }
  .pl .grip.on::after { width: 9px; height: 100%; background: var(--fg); }
  .pl .rib.sel.gs { padding-left: 16px; } .pl .rib.sel.ge { padding-right: 16px; }
  .pl .rib.sel.one { padding-left: calc(var(--cw) + 8px); padding-right: 6px; }
  .pl .rib.sel.one.right { padding-left: 6px; padding-right: calc(var(--cw) + 8px); }
  .pl .editing .rib:not(.sel), .pl .editing .wl { opacity: .35; }
  .pl .dragging, .pl .dragging * { user-select: none; -webkit-user-select: none; }
  .pl .wl { list-style: none; margin: 0; padding: 0 2px; display: grid; gap: 2px; font-size: .85rem; }
  .pl .wl li { padding-left: 1.2rem; text-indent: -1.2rem; }
  .pl .wl li::before { display: inline-block; width: 1.2rem; text-indent: 0; font-weight: 800; }
  .pl .wl li.add::before { content: "+"; } .pl .wl li.chg::before { content: "↷"; } .pl .wl li.rm::before { content: "−"; }
  .pl .wl li.warn::before { content: "!"; color: var(--bad); }
  .pl .wch summary { font-size: .72rem; font-weight: 700; cursor: pointer; padding: 2px 8px; border-radius: 999px; background: var(--hi); width: fit-content; }
  .pl details.fold > summary { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 2px 8px; cursor: pointer; list-style: none;
    border: 0; border-top: 1px dashed var(--line); border-radius: 0; padding: 12px 0; font-size: .85rem; }
  .pl details.fold > summary::-webkit-details-marker { display: none; }
  .pl details.fold[open] > summary { margin-bottom: 8px; }
  .pl details.fold[open] { display: grid; gap: 8px; }

  .pl .sheet { position: sticky; bottom: 0; z-index: 2; background: var(--card); border: 1px solid var(--line); border-radius: 14px 14px 10px 10px;
    padding: 8px 12px; display: grid; gap: 8px; box-shadow: 0 -4px 14px rgb(0 0 0 / .08); max-height: 60vh; overflow: auto; }
  .pl .sheet > * { min-width: 0; }
  .pl .x { border: 0; background: none; padding: 2px 6px; font-size: 1.2rem; line-height: 1; color: var(--muted); text-decoration: none; }
  .pl .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .pl .rows li { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 8px; align-items: center; font-size: .92rem; }
  .pl .rows li .w { color: var(--muted); font-size: .85rem; }
  /* What you pressed has no swatch, so no column for one (rc73). */
  .pl .rows.held li { grid-template-columns: minmax(0, 1fr) auto; }
  .pl .rows li.gone strong { text-decoration: line-through; }
  .pl .sw { display: inline-block; width: 20px; height: 8px; border-radius: 3px; flex: 0 0 auto; background: var(--x); }
  .pl .sw.stripe { background: none; border: 1.5px dashed var(--x); box-sizing: border-box; }
  .pl .sw.muted { background: color-mix(in srgb, var(--x) 30%, var(--tile)); height: 12px; }
  .pl .choose { display: grid; gap: 6px; }
  .pl .choose > a, .pl .choose button { display: block; text-align: left; width: 100%; box-sizing: border-box; }
  /* A letter or a swatch, then the words. Words alone take the whole width (rc73). */
  .pl .choose > a:has(> span + span), .pl .choose button:has(> span + span) { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 8px; align-items: center; }
  .pl blockquote { margin: 0; padding-left: 10px; border-left: 3px solid var(--line); font-style: italic; font-size: .92rem; }
  .pl .votes { display: flex; flex-wrap: wrap; gap: 4px; font-size: .8rem; }
  .pl .vote { padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); }
  .pl .vote.yes { border-color: var(--ok); color: var(--ok); font-weight: 700; }
  .pl .vote.no { border-color: var(--bad); color: var(--bad); }
  .pl .vote.ifneedbe { border-style: dashed; }
  .pl .vote.none { color: var(--muted); }
  .pl .confirm { padding: 8px 10px; border-radius: 8px; border: 2px solid var(--fg); background: var(--tile); display: grid; gap: 8px; }
  .pl .paste { font-family: ui-monospace, monospace; font-size: .8rem; }

  .pl .ed { display: grid; gap: 8px; }
  .pl .ed .eh { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: center; }
  .pl .ed .eh input { width: 100%; box-sizing: border-box; font-weight: 700; }
  .pl .dot { width: 14px; height: 14px; border-radius: 4px; background: var(--ev); }
  .pl .kind { display: flex; gap: 12px; flex-wrap: wrap; font-size: .9rem; }
  .pl .ed:has(input[name=kind][value=days]:checked) .timed, .pl .ed:has(input[name=kind][value=time]:checked) .stretch { display: none; }
  .pl .mv { display: grid; grid-template-columns: 3rem repeat(4, minmax(0, 1fr)); align-items: center; gap: 6px; }
  .pl .mv .lbl, .pl .whorow .lbl { font-size: .85rem; font-weight: 700; }
  .pl .mv button { padding: 0; height: 2.1rem; font-size: .85rem; }
  .pl .whorow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .pl .whorow .lbl { width: 3rem; }
  .pl .whorow label { padding: .2rem .6rem; font-size: .85rem; border-radius: 999px; border: 1px solid var(--line); }
  .pl .whorow label:has(input:checked) { background: var(--fg); color: var(--paper); border-color: var(--fg); }

  /* rc64 L6: the thread's plans are lines; yours has the ink rule. */
  .pl .msg { border: 0; border-top: 1px solid var(--line); border-radius: 0; background: transparent; display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  .pl .msg.mine { border-top: 2px solid var(--fg); }
  .pl .msg.replaced, .pl .msg.withdrawn { opacity: .8; border-style: dashed; }
  .pl .msg > a { display: grid; gap: 2px; padding: 8px 10px; min-width: 0; text-decoration: none; }
  .pl .msg .t1 { font-weight: 700; display: flex; gap: 6px; align-items: center; min-width: 0; overflow-wrap: anywhere; }
  .pl .msg .t2 { font-size: .82rem; color: var(--muted); }
  .pl .msg .side { display: grid; align-content: center; padding: 6px; }
  .pl .msg .side a { font-size: .8rem; padding: .3rem .5rem; }
  /* rc62: a link to #links lands below the sticky head, not under it. */
  .pl .links { scroll-margin-top: 7rem; }
  .pl .group-h { margin-top: 6px; font-size: .8rem; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .pl .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: .9rem; }
  .pl .list li { padding: 5px 10px; border-radius: 8px; background: var(--tile); }
  .pl .card { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; background: var(--card); display: grid; gap: 4px; }
  .pl .card .when { font-weight: 700; font-size: 1.05rem; }
  .pl .card .notes { white-space: pre-line; margin: 0; }

  /* rc46: where it stands. Fill says the answer: solid forest yes (rc64, as everywhere), grey if
     need be, empty no, dashed nothing yet; the leading option has the strongest outline. */
  /* positioned, so that the words for screen readers in its cells scroll with it, not the page. */
  .pl .stands .scroll { overflow-x: auto; position: relative; }
  .pl .answers { border-collapse: separate; border-spacing: 4px; font-size: .85rem; }
  .pl .answers th { font-weight: 400; text-align: left; white-space: nowrap; padding: 0 4px; }
  .pl .answers thead th + th { vertical-align: bottom; border: 1px solid var(--line); border-radius: 8px; padding: 4px 6px; white-space: normal; min-width: 5.5rem; }
  .pl .answers thead th a { color: inherit; text-decoration: none; display: grid; gap: 2px; }
  .pl .answers td { text-align: center; border-radius: 6px; padding: .45rem .3rem; min-width: 4.5rem; }
  .pl .answers .a-yes { background: var(--ok); color: var(--on); font-weight: 700; }
  .pl .answers .a-ifneedbe { background: color-mix(in srgb, var(--fg) 22%, transparent); }
  .pl .answers .a-no { border: 1px solid var(--muted); }
  .pl .answers .a-none { border: 1px dashed var(--line); color: var(--muted); }
  .pl .answers tfoot td { font-weight: 700; font-size: 1rem; }
  .pl .answers .lead { outline: 3px solid var(--fg); outline-offset: -3px; }
  .pl .bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .pl .bars li { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 2fr) 2rem; gap: 8px; align-items: center; font-size: .85rem; }
  .pl .bars li.lead { font-weight: 700; }
  .pl .bars a { color: inherit; text-decoration: none; display: flex; gap: 4px; align-items: center; }
  .pl .bar { display: flex; height: 14px; border: 1px solid var(--muted); border-radius: 4px; overflow: hidden; }
  .pl .bar .y { background: var(--ok); } .pl .bar .m { background: color-mix(in srgb, var(--fg) 22%, transparent); }
  .pl .bars .n { text-align: right; }
  /* rc46: Ask when, the plain page. */
  .pl .askstatus { font-size: .85rem; }
  .pl.ask .discard { margin-top: 1.5rem; }
  /* rc64 L5: an option is a section under a firm rule, not a card; its letter, larger, sits
     on the rule like a tab. */
  .pl.ask .option { border: 0; border-top: 1px solid var(--rule); border-radius: 0; margin: 0; padding: 4px 0 8px; display: grid; gap: 6px; }
  .pl.ask .option legend { padding: 0 8px 0 0; }
  .pl.ask .option legend .letter { width: 32px; height: 32px; border-radius: 8px; font-size: 16px; }
  .pl.ask .or, .pl.ask .and { margin: 2px 0; font-size: .75rem; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  .pl.ask .or { text-align: center; }
  .pl.ask .row.wrap { flex-wrap: wrap; align-items: end; gap: 8px; }
  .pl.ask .days { display: grid; gap: 4px; }
  .pl.ask .days .nav { flex-wrap: nowrap; justify-content: space-between; align-items: center; text-align: center; }
  .pl.ask .days .nav button { min-width: 44px; min-height: 44px; }
  .pl.ask .wkrow { display: grid; grid-template-columns: 1.4rem repeat(7, minmax(0, 1fr)); gap: 4px; }
  .pl.ask .wkrow.head span, .pl.ask .wk { font-size: .7rem; color: var(--muted); text-align: center; align-self: center; }
  .pl.ask .wkrow.head span { font-size: 10px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; line-height: 16px;
    padding-bottom: 4px; border-bottom: 1px solid var(--line); align-self: end; }
  /* rc64 L5: a day is its numeral on a hairline, not a tile. */
  .pl.ask .day { min-height: 46px; border-radius: 0; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: inherit;
    font: inherit; font-family: var(--display); font-size: 18px; font-weight: 600; line-height: 22px;
    display: flex; flex-wrap: wrap; gap: 2px; align-items: center; justify-content: center; padding: 2px; }
  .pl.ask .day.out { background: transparent; border: 0; border-bottom: 1px dashed var(--line); color: var(--muted); }
  .pl.ask .day.today { outline: 2px solid var(--fg); outline-offset: -2px; }
  .pl.ask .day.has b { width: 100%; text-align: center; font-weight: 400; font-size: 13px; line-height: 16px; color: var(--muted); }
  .pl.ask .spread { justify-content: space-between; align-items: center; }
  .pl.ask .viewswitch button { min-height: 40px; padding: 0 14px; }
  .pl.ask .hours { display: grid; gap: 3px; }
  .pl.ask .hours .nav { flex-wrap: nowrap; justify-content: space-between; align-items: center; text-align: center; }
  .pl.ask .hours .nav button { min-width: 44px; min-height: 44px; }
  .pl.ask .hrow { display: grid; grid-template-columns: 2.6rem repeat(4, minmax(0, 1fr)); gap: 3px; }
  .pl.ask .hrow.head span { font-size: .75rem; text-align: center; color: var(--muted); }
  .pl.ask .hrow.head .today { color: var(--fg); font-weight: 700; }
  .pl.ask .hr { font-size: .7rem; color: var(--muted); align-self: center; }
  .pl.ask .hour { min-height: 44px; border-radius: 6px; border: 0; background: var(--tile); display: flex; flex-wrap: wrap;
    gap: 2px; align-items: center; justify-content: center; padding: 2px; }
  .pl.ask .undo { border-radius: 10px; padding: 6px 12px; background: var(--fg); color: var(--paper); }
  .pl.ask .undo button { background: transparent; color: var(--paper); border-color: currentColor; font-weight: 700; }
  .pl.ask .readback { border-radius: 10px; padding: 10px 12px; background: var(--tile); }
  .pl.ask .hint { margin: .4em 0; }
  .pl.ask details.more > summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
  .pl.ask details.evline > summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
  .pl.ask details.evline[open] > summary { margin-bottom: 8px; }
  /*
   * rc63 K4: on a phone every control on the Ask page is at least 44 px tall. An action is a
   * button, never a link. In Days, an option's letter stays small to see, and its tap area
   * reaches up to 44 px inside its own day, never over the week above. In Hours a letter keeps
   * its size: the drag grips sit above and below it in the same hour. The week rows' ribbons
   * (rc49) are left as they are: they stack, and a larger tap area would cover the next.
   */
  @media (max-width: 640px), (pointer: coarse) {
    .pl.ask button:not(.rib), .pl.ask input:not([type=checkbox]):not([type=radio]), .pl.ask select,
    .pl.ask .people .chip summary, .pl.ask .dh { min-height: 44px; box-sizing: border-box; }
    .pl.ask .people .chip summary { padding: 10px 0; } /* not flex: that hides its ▶ */
    .pl.ask .day a.letter { position: relative; }
    .pl.ask .day a.letter::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 44px; }
  }
  /* rc75: with room (layout.ts), the calendar beside the options, the people and Ask, a column as
     wide as a phone's page; and Hours a whole week. */
  @media (width >= 60rem) {
    .pl.ask #ask, .pl.ask .ask-top { display: grid; grid-template-columns: minmax(0, 1fr) 22rem; gap: 16px 32px; align-items: start; }
    .pl.ask .ask-top { grid-column: 1 / -1; }
    /* A's letter level with the calendar's heading. */
    .pl.ask .ask-rest { overflow-wrap: anywhere; padding-top: 8px; }
    .pl.ask .ask-when > .spread { margin-bottom: 8px; }
    .pl.ask .hrow { grid-template-columns: 2.6rem repeat(7, minmax(0, 1fr)); }
    .pl.ask .day { min-height: 64px; }
  }
  /* The days stay beside a longer list of options and people; Hours is taller than most screens. */
  @media (width >= 60rem) and (height >= 44rem) {
    .pl.ask .ask-when:has(.days) { position: sticky; top: 16px; }
  }
  .pl .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>`;

// The week-row editor script (slice P4). Progressive enhancement, never a replacement:
// the draft page works with plain links and forms, and this only adds gestures that
// write the same plain fields and submit the same form.
//
// - Tap an end of the selected stretch (or its grip) to pick it up; tap it again to
//   put it back; tap any other day, in any week, to put it down there (ends that cross
//   swap). Middle days do nothing while no end is held. A timed event moves to the
//   tapped day. This works wherever dragging doesn't (owner, 2026-10-30).
// - Drag a grip to move that end, or the ribbon to move the whole stretch, by the
//   finger's movement in days. The preview only toggles classes: nothing the finger is
//   on is ever re-rendered, so phones keep delivering the gesture (the prototype's v9
//   lesson: a detached touch target stops receiving moves).
// - Days are found from the week row under the pointer, never from a ribbon's box.
//
// Like the picker, the script is a literal inside the `html` tag: no backtick, no
// dollar-brace, no backslash. Its pure logic is published as globalThis.WhenDoWePlanEditor
// for the unit tests, which run exactly this code.
const EDITOR_SCRIPT = html`<script>
(function () {
  "use strict";
  /* ---------- pure: whole days as "YYYY-MM-DD" keys, in UTC ---------- */
  var MS = 86400000;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isDay(k) {
    if (typeof k !== "string" || k.length !== 10 || k.charAt(4) !== "-" || k.charAt(7) !== "-") return false;
    var d = new Date(k + "T00:00:00Z");
    return !isNaN(d.getTime()) && iso(d) === k;
  }
  function iso(d) { return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function addDays(k, n) { return iso(new Date(Date.parse(k + "T00:00:00Z") + n * MS)); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / MS); }
  function ordered(a, z) { return a <= z ? { start: a, end: z } : { start: z, end: a }; }

  /*
   * One tap on day k while a whole-day stretch start..end (inclusive) is selected and
   * "grab" names the end held (or null). Returns the next state; commit says the
   * stretch changed and the form should be sent.
   */
  function tap(state, k) {
    if (!state.grab) {
      if (k === state.end) return { start: state.start, end: state.end, grab: "end", commit: false };
      if (k === state.start) return { start: state.start, end: state.end, grab: "start", commit: false };
      return { start: state.start, end: state.end, grab: null, commit: false };
    }
    var held = state.grab === "start" ? state.start : state.end;
    if (k === held) return { start: state.start, end: state.end, grab: null, commit: false };
    var r = state.grab === "start" ? ordered(k, state.end) : ordered(state.start, k);
    return { start: r.start, end: r.end, grab: null, commit: true };
  }

  /* A drag of one end (or the whole stretch: "body") by delta days, from where it began. */
  function dragged(orig, which, delta) {
    if (which === "body") return { start: addDays(orig.start, delta), end: addDays(orig.end, delta) };
    if (which === "start") return ordered(addDays(orig.start, delta), orig.end);
    return ordered(orig.start, addDays(orig.end, delta));
  }

  globalThis.WhenDoWePlanEditor = { addDays: addDays, daysBetween: daysBetween, isDay: isDay, tap: tap, dragged: dragged };
  if (typeof document === "undefined") return;

  /* ---------- the page ---------- */
  var root = document.querySelector("[data-plan-editor]");
  /* The Ask page (rc49) names its own form and fields on the root; a plan draft's are these. */
  function named(a, d) { return (root && root.getAttribute(a)) || d; }
  var form = document.getElementById(named("data-form", "editor"));
  var sheet = document.querySelector(".pl .sheet");
  var head = document.querySelector(".pl .head");
  var sel = root ? root.getAttribute("data-sel") : "";

  function sheetTop() { return sheet ? sheet.getBoundingClientRect().top : window.innerHeight; }
  function headBottom() { return head ? head.getBoundingClientRect().bottom : 0; }

  /* Keep the event being edited in sight: just above the sheet, never under the header. */
  function reveal() {
    var rib = document.querySelector(".pl .rib.sel");
    if (!rib) return;
    var r = rib.getBoundingClientRect();
    var limit = sheetTop() - 72;
    if (r.bottom > limit) window.scrollBy(0, r.bottom - limit);
    else if (r.top < headBottom() + 8) window.scrollBy(0, r.top - headBottom() - 8);
  }
  reveal();

  if (!root || !form || !sel) return;
  var field = function (name) { return form.querySelector("[name=" + name + "]"); };
  var kind = root.getAttribute("data-kind");
  var kindDays = form.querySelector("input[name=kind][value=days]");
  var allDay = kind ? kind === "days" : !!(kindDays && kindDays.checked);
  var from = field(named("data-from", "from")), to = field(named("data-to", "to")), dayField = field(named("data-day", "day"));
  var hint = root.querySelector("[data-hint]") || form.querySelector("[data-hint]");
  /* An empty last day is the first: the Ask page leaves it empty for one day. */
  var state = { start: from ? from.value : "", end: to && to.value ? to.value : from ? from.value : "", grab: null };
  var g0 = root.getAttribute("data-grab");
  if (allDay && (g0 === "start" || g0 === "end")) state.grab = g0;
  if (allDay && !(isDay(state.start) && isDay(state.end))) allDay = false;

  function paint(range) {
    var cells = root.querySelectorAll(".dh[data-k]");
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i], k = c.getAttribute("data-k");
      var inside = range && k >= range.start && k <= range.end;
      var isEnd = range && (k === range.start || k === range.end);
      c.classList.toggle("sel-end", !!(inside && isEnd));
      c.classList.toggle("sel-mid", !!(inside && !isEnd));
      c.classList.toggle("grab", !!(range && state.grab && k === (state.grab === "start" ? range.start : range.end)));
    }
    var grips = root.querySelectorAll(".rib.sel .grip");
    for (var j = 0; j < grips.length; j++)
      grips[j].classList.toggle("on", grips[j].getAttribute("data-grip") === state.grab);
    if (hint && allDay) {
      hint.textContent = state.grab
        ? "Picked up its " + (state.grab === "start" ? "first" : "last") + " day: tap the day it should move to, or tap it again to leave it."
        : "Tap its first or last day to pick it up, then tap where it goes. Or drag an end.";
    }
  }
  function send() {
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.submit();
  }
  function commit(range) {
    from.value = range.start;
    to.value = range.end;
    paint(range);
    send();
  }
  if (allDay) paint(state);

  /* ---------- taps ---------- */
  var eatClick = false;
  document.addEventListener("click", function (ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    if (eatClick) { ev.preventDefault(); ev.stopPropagation(); return; }
    var grip = t.closest(".pl .rib.sel .grip");
    if (grip && allDay) {
      ev.preventDefault();
      var which = grip.getAttribute("data-grip");
      state.grab = state.grab === which ? null : which;
      paint(state);
      return;
    }
    if (t.closest(".pl .rib.sel")) { ev.preventDefault(); return; }
    var cell = t.closest(".pl .dh[data-k]");
    if (!cell || !root.contains(cell)) return;
    var k = cell.getAttribute("data-k");
    ev.preventDefault();
    if (!allDay) {
      if (dayField && dayField.value !== k) { dayField.value = k; send(); }
      return;
    }
    var next = tap(state, k);
    state.grab = next.grab;
    if (next.commit) commit(next);
    else paint(state);
  }, true);

  /* ---------- drags ---------- */
  function dayAt(x, y) {
    var top = sheetTop() - 4;
    if (y > top) y = top;
    var rows = root.querySelectorAll(".wg[data-w]");
    var best = null, bestDist = Infinity;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i].getBoundingClientRect();
      if (r.height === 0) continue;
      var dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (dist < bestDist) { best = { row: rows[i], rect: r }; bestDist = dist; }
    }
    if (!best) return null;
    var col = Math.floor(((x - best.rect.left) / (best.rect.width + 3)) * 7);
    if (col < 0) col = 0;
    if (col > 6) col = 6;
    return addDays(best.row.getAttribute("data-w"), col);
  }

  var drag = null;
  function onMove(x, y) {
    if (!drag) return;
    if (!drag.moving && Math.abs(x - drag.x) + Math.abs(y - drag.y) < 6) return;
    drag.moving = true;
    drag.dy = y - drag.lastY;
    drag.lastX = x; drag.lastY = y;
    root.classList.add("dragging");
    var k = dayAt(x, y);
    if (!k) return;
    drag.range = dragged(drag.orig, drag.which, daysBetween(drag.d0, k));
    paint(drag.range);
  }
  /* Scroll only when the finger is at the sheet's edge (or the header's) and moving toward it. */
  function edgeScroll() {
    if (!drag || !drag.moving) return;
    var step = 0;
    if (drag.lastY > sheetTop() - 12 && drag.dy > 0) step = 8;
    else if (drag.lastY < headBottom() + 12 && drag.dy < 0) step = -8;
    if (step !== 0) {
      window.scrollBy(0, step);
      onMove(drag.lastX, drag.lastY);
    }
    drag.raf = window.requestAnimationFrame(edgeScroll);
  }
  function end() {
    if (!drag) return;
    var d = drag;
    drag = null;
    root.classList.remove("dragging");
    if (d.raf) window.cancelAnimationFrame(d.raf);
    if (!d.moving) return;
    eatClick = true;
    setTimeout(function () { eatClick = false; }, 0);
    if (d.range && (d.range.start !== state.start || d.range.end !== state.end)) commit(d.range);
    else paint(state);
  }
  root.addEventListener("pointerdown", function (ev) {
    if (!allDay || ev.button > 0) return;
    var t = ev.target;
    if (!(t instanceof Element)) return;
    var rib = t.closest(".rib.sel");
    if (!rib) return;
    var grip = t.closest(".grip");
    var d0 = dayAt(ev.clientX, ev.clientY);
    if (!d0) return;
    drag = { which: grip ? grip.getAttribute("data-grip") : "body", d0: d0, orig: { start: state.start, end: state.end },
      x: ev.clientX, y: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, dy: 0, moving: false, range: null, raf: 0 };
    try { rib.setPointerCapture(ev.pointerId); } catch (e) { /* capture is a nicety */ }
    drag.raf = window.requestAnimationFrame(edgeScroll);
  });
  /* The ribbon is a link: a mouse would start dragging the link itself and cancel ours. */
  var selRibs = root.querySelectorAll(".rib.sel");
  for (var s = 0; s < selRibs.length; s++) selRibs[s].setAttribute("draggable", "false");
  root.addEventListener("dragstart", function (ev) {
    if (ev.target instanceof Element && ev.target.closest(".rib.sel")) ev.preventDefault();
  });
  root.addEventListener("pointermove", function (ev) { onMove(ev.clientX, ev.clientY); });
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  document.addEventListener("touchmove", function (ev) { if (drag && drag.moving) ev.preventDefault(); }, { passive: false });
})();
</script>`;

// Busy times while you choose (DESIGN §10 rc41): a plan's week rows, its day sheet, and
// voting on a plan or a poll. The page carries data-busy (where to ask) and data-busy-tz
// (the thread's zone, which every timed event in it is in) only when it is the signed-in
// person choosing for themselves; this asks for the days on screen and then marks:
//
// - each day (.dh[data-k]) with something on: a dot, and ", busy 18:00–20:00" in its label;
// - [data-busy-day="YYYY-MM-DD"]: "You're busy: 18:00–20:00" for the day the sheet shows;
// - [data-busy-spans]: a vote option's events, "t:start/end" or "d:first/afterLast"
//   separated by spaces, as "You're busy then" and the like when they clash.
//
// Advice only: until an answer comes, or if none does, nothing changes. Times are compared
// as "YYYY-MM-DDTHH:MM" strings, which sort as the wall clock does in one zone.
// Like the editor's, the script is a literal inside the html tag: no backtick, dollar-brace
// or backslash. Its pure logic is published as globalThis.WhenDoWePlanBusy for unit tests.
const BUSY_SCRIPT = html`<script>
(function () {
  "use strict";
  var MS = 86400000, MAX_DAYS = 62, MAX_ASKS = 6;
  var DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
  var MINUTE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isDay(k) {
    if (typeof k !== "string" || !DATE.test(k)) return false;
    var d = new Date(k + "T00:00:00Z");
    return !isNaN(d.getTime()) && iso(d) === k;
  }
  function iso(d) { return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function addDays(k, n) { return iso(new Date(Date.parse(k + "T00:00:00Z") + n * MS)); }
  function isMinute(t) { return typeof t === "string" && MINUTE.test(t) && isDay(t.slice(0, 10)); }

  /** The server's busy items as [a, z) wall-clock intervals; anything malformed is skipped. */
  function spans(items) {
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (b) {
      if (!b || typeof b !== "object") return;
      var a, z;
      if (b.allDay === true) {
        if (!isDay(b.from) || !isDay(b.to)) return;
        a = b.from + "T00:00"; z = addDays(b.to, 1) + "T00:00";
      } else {
        if (!isMinute(b.start) || !isMinute(b.end)) return;
        a = b.start; z = b.end;
      }
      if (z > a) out.push({ a: a, z: z });
    });
    return out;
  }
  function meets(list, a, z) { return list.some(function (s) { return s.a < z && s.z > a; }); }
  /** "18:00–20:00, all day": what is on day k, clipped to it, earliest first; "" if nothing. */
  function dayText(list, k) {
    var a = k + "T00:00", z = addDays(k, 1) + "T00:00", seen = {};
    return list.filter(function (s) { return s.a < z && s.z > a; })
      .map(function (s) { return { a: s.a < a ? a : s.a, z: s.z > z ? z : s.z }; })
      .sort(function (x, y) { return x.a < y.a ? -1 : x.a > y.a ? 1 : x.z < y.z ? -1 : x.z > y.z ? 1 : 0; })
      .map(function (s) {
        return s.a === a && s.z === z ? "all day" : s.a.slice(11) + "–" + (s.z === z ? "24:00" : s.z.slice(11));
      })
      .filter(function (t) { if (seen[t]) return false; seen[t] = true; return true; })
      .join(", ");
  }
  /** One event as "t:start/end" (timed) or "d:first/afterLast" (whole days); null if malformed. */
  function wanted(item) {
    var kind = item.slice(0, 2), parts = item.slice(2).split("/");
    if (parts.length !== 2) return null;
    if (kind === "t:" && isMinute(parts[0]) && isMinute(parts[1]) && parts[1] > parts[0])
      return { days: false, a: parts[0], z: parts[1] };
    if (kind === "d:" && isDay(parts[0]) && isDay(parts[1]) && parts[1] > parts[0])
      return { days: true, a: parts[0], z: parts[1] };
    return null;
  }
  function wantedAll(attr) {
    var out = [];
    String(attr).split(" ").forEach(function (item) { var w = wanted(item); if (w) out.push(w); });
    return out;
  }
  /** What a vote option says, given its data-busy-spans; "" when it meets nothing. */
  function clashText(list, attr) {
    var ws = wantedAll(attr);
    if (ws.length === 1 && ws[0].days) {
      var n = 0;
      for (var k = ws[0].a; k < ws[0].z; k = addDays(k, 1)) if (meets(list, k + "T00:00", addDays(k, 1) + "T00:00")) n++;
      return n === 0 ? "" : "You're busy on " + n + " of these days";
    }
    var hit = ws.filter(function (w) { return w.days ? meets(list, w.a + "T00:00", w.z + "T00:00") : meets(list, w.a, w.z); }).length;
    if (hit === 0) return "";
    return ws.length === 1 ? "You're busy then" : "You're busy during " + hit + " of these events";
  }
  /** The days to ask for, first to last, in requests of at most MAX_DAYS days each. */
  function asks(keys) {
    var days = keys.filter(isDay).sort(), out = [];
    if (days.length === 0) return out;
    for (var k = days[0]; k <= days[days.length - 1] && out.length < MAX_ASKS; k = addDays(k, MAX_DAYS)) {
      var to = addDays(k, MAX_DAYS - 1);
      out.push({ from: k, to: to < days[days.length - 1] ? to : days[days.length - 1] });
    }
    return out;
  }

  /** Google's part of the answers (rc41, rc44): the line saying why it is missing, or "". */
  function googleNote(states) {
    if (states.indexOf("failed") !== -1) return "Couldn't load your Google busy times.";
    if (states.indexOf("unavailable") !== -1) return "Showing Google busy times isn't available to this account.";
    return "";
  }

  globalThis.WhenDoWePlanBusy = {
    spans: spans, dayText: dayText, clashText: clashText, asks: asks, googleNote: googleNote,
  };
  if (typeof document === "undefined") return;

  var box = document.querySelector("[data-busy][data-busy-tz]");
  if (!box || typeof fetch !== "function") return;
  var url = box.getAttribute("data-busy"), tz = box.getAttribute("data-busy-tz");
  var cells = box.querySelectorAll(".dh[data-k]");
  var days = box.querySelectorAll("[data-busy-day]");
  var options = box.querySelectorAll("[data-busy-spans]");
  var keys = [];
  for (var i = 0; i < cells.length; i++) keys.push(cells[i].getAttribute("data-k"));
  for (var j = 0; j < days.length; j++) keys.push(days[j].getAttribute("data-busy-day"));
  for (var o = 0; o < options.length; o++) {
    wantedAll(options[o].getAttribute("data-busy-spans")).forEach(function (w) {
      keys.push(w.a.slice(0, 10));
      keys.push(w.days ? addDays(w.z, -1) : w.z.slice(0, 10));
    });
  }
  Promise.all(asks(keys).map(function (r) {
    var q = "?from=" + r.from + "&to=" + r.to + "&tz=" + encodeURIComponent(tz);
    return fetch(url + q, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        return data && Array.isArray(data.busy) ? data : { busy: [] };
      })
      .catch(function () { return { busy: [] }; });
  })).then(function (answers) {
    var note = googleNote(answers.map(function (a) { return a.google; }));
    if (note !== "") {
      var line = document.createElement("p");
      line.className = "small muted busynote";
      line.textContent = note;
      var h1 = box.querySelector("h1");
      if (h1) h1.after(line); else box.prepend(line);
    }
    var list = spans([].concat.apply([], answers.map(function (a) { return a.busy; })));
    if (list.length === 0) return;
    for (var c = 0; c < cells.length; c++) {
      var text = dayText(list, cells[c].getAttribute("data-k"));
      if (text === "") continue;
      cells[c].classList.add("busy");
      cells[c].setAttribute("aria-label", cells[c].getAttribute("aria-label") + ", busy " + text);
    }
    for (var d = 0; d < days.length; d++) {
      var on = dayText(list, days[d].getAttribute("data-busy-day"));
      if (on !== "") { days[d].textContent = "You're busy: " + on; days[d].hidden = false; }
    }
    for (var p = 0; p < options.length; p++) {
      var says = clashText(list, options[p].getAttribute("data-busy-spans"));
      if (says !== "") { options[p].textContent = says; options[p].hidden = false; }
    }
  });
})();
</script>`;

const STEP_LINE: Record<QuestionStep, Html> = {
  draft: html`<strong>Draft</strong> · step 1 of 4 · nobody has been told`,
  asking: html`<strong>Asking</strong> · step 2 of 4`,
  decided: html`<strong>Decided</strong> · step 3 of 4 · nobody has been told yet`,
  in_calendars: html`<strong>In calendars</strong> · step 4 of 4`,
  withdrawn: html`<strong>Withdrawn</strong> · nothing is asked any more`,
};

/** The organizer's four-step status line (§10 *Asking when*, rc50): a status, not tabs. */
export function statusLine(step: QuestionStep, after: Html | string = ""): Html {
  return html`<p class="askstatus">${STEP_LINE[step]}${after}</p>`;
}

const STATUS: Record<QuestionStep | "cancelled", Html> = {
  draft: html`<strong>Draft</strong> · nobody has been told`,
  asking: html`<strong>Asking</strong>`,
  decided: html`<strong>Decided</strong>`,
  in_calendars: html`<strong>Decided</strong>`,
  cancelled: html`<strong>Cancelled</strong>`,
  withdrawn: html`<strong>Withdrawn</strong> · nothing is asked any more`,
};

/**
 * The same line for everyone else (rc73): where it stands, with no steps, which are the
 * organizer's, and nothing about calendars it may not be in.
 */
export function askedLine(step: QuestionStep | "cancelled"): Html {
  return html`<p class="askstatus">${STATUS[step]}</p>`;
}

/**
 * Busy times for the person choosing (rc41): the attributes that turn the busy script on
 * for a page, or nothing when someone else's choice is on screen.
 */
export function busyAttrs(tzid: string | null) {
  return tzid === null ? "" : html` data-busy="${BUSY_PATH}" data-busy-tz="${tzid}"`;
}

type Timed = Pick<PlanEventLike, "allDay" | "startLocal" | "endLocal">;

/** A vote option's events, for the busy script: "t:start/end" or "d:first/afterLast". */
export function busySpans(events: readonly Timed[]): string {
  // Stored times carry seconds (and dates may carry a time); the script compares minutes.
  const cut = (e: Timed) => (e.allDay ? 10 : 16);
  return events
    .map(
      (e) =>
        `${e.allDay ? "d" : "t"}:${e.startLocal.slice(0, cut(e))}/${e.endLocal.slice(0, cut(e))}`,
    )
    .join(" ");
}

/**
 * Where a vote option says it clashes, after its time ("· You're busy then"), or as a line
 * of its own; empty and hidden until the script fills it.
 */
export function busyClash(events: readonly Timed[], line = false) {
  return line
    ? html`<p class="clash" data-busy-spans="${busySpans(events)}" hidden></p>`
    : html`<span class="clash" data-busy-spans="${busySpans(events)}" hidden></span>`;
}

/** The day sheet's line: "You're busy: …", empty and hidden until the script fills it. */
export function busyDay(day: string) {
  return html`<p class="small clash" data-busy-day="${day}" hidden></p>`;
}

/** The busy script alone, for the pages that answer but have no week rows. */
export function busyAssets() {
  return BUSY_SCRIPT;
}

/** The editor script alone, after a page that has its styles already (rc49, Ask when). */
export function editorScript() {
  return EDITOR_SCRIPT;
}

/** The plan pages' styles and the editor script, for a page that has week rows. */
export function planAssets() {
  return html`${PLAN_STYLE}${EDITOR_SCRIPT}`;
}
