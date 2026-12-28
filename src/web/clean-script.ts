// SPDX-License-Identifier: AGPL-3.0-or-later
import { html } from "./layout.js";

// Part of the steps' script (steps.ts), for what a report may add that only the browser knows
// (DESIGN §10 *Report a problem*, rc77 B4): the words of a page and the addresses of the last ones,
// without whatever lets someone in, as the server takes it out (people/scrub.ts; a unit test holds
// the two to the same answers). It reads what is written on the page, never a field, a cookie or a
// form's key; nor the header, which names every account on this browser.
//
// JavaScript, in the html tag for the script to hold: no backtick, dollar-brace or backslash.
export const CLEANING = html`
  var REMOVED = "[removed]";
  var NL = String.fromCharCode(10);
  var BLANK = " " + String.fromCharCode(9) + NL + String.fromCharCode(13);
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var SIGNED_IN_AS = new RegExp("://[^" + BLANK + "/]*@", "g");
  var WORD = new RegExp("[^" + BLANK + "]+", "g");
  var FIELD = new RegExp("[?#&;][A-Za-z0-9_.%-]+=[^" + BLANK + "]*", "g");
  var SPACES = new RegExp("[" + BLANK + "]+", "g");
  var SHOWN = ["show", "view", "m", "day", "weeks", "on", "clashes", "known", "around", "took"];

  function run(r) {
    if (UUID.test(r)) return r;
    return /[0-9_]|[a-z][A-Z]/.test(r) || (r.length >= 32 && !/^[A-Z]?[a-z-]+$/.test(r)) ? REMOVED : r;
  }
  function query(word) {
    var at = word.indexOf("://");
    var cut = at === -1 ? -1 : word.slice(at).search(/[?#]./);
    return cut === -1 ? word : word.slice(0, at + cut) + "?" + REMOVED;
  }
  function long(r) {
    var pieces = r.split("/");
    var plain = pieces.every(function (p) { return UUID.test(p) || /^([A-Za-z]{0,19}|[a-z-]+|[0-9]{1,12})$/.test(p); });
    if (plain && r.slice(2).indexOf("//") === -1) return r;
    var bad = pieces.findIndex(function (p) { return !UUID.test(p) && !/^[a-z]{0,12}$/.test(p); });
    return pieces.slice(0, Math.max(0, bad)).concat(REMOVED).join("/");
  }
  function scrubOnce(text) {
    return text
      .replace(SIGNED_IN_AS, "://")
      .replace(WORD, query)
      .replace(FIELD, "?" + REMOVED)
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, long)
      .replace(/whendowe-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}/gi, REMOVED)
      .replace(/[A-Za-z0-9_-]{20,}/g, run);
  }
  function scrub(text) {
    var last = text;
    var out = scrubOnce(text);
    while (out !== last) {
      last = out;
      out = scrubOnce(last);
    }
    return out;
  }
  function address(a) {
    var whole = a.split("#")[0];
    var at = whole.indexOf("?");
    var path = (at === -1 ? whole : whole.slice(0, at)).split("/").map(function (s) {
      return UUID.test(s) || /^([A-Za-z0-9._~-]{0,19}|[a-z-]*)$/.test(s) ? s : REMOVED;
    }).join("/");
    var fields = (at === -1 ? "" : whole.slice(at + 1)).split("&").filter(Boolean).map(function (part) {
      var eq = part.indexOf("=");
      var name = eq === -1 ? part : part.slice(0, eq);
      var value = eq === -1 ? "" : part.slice(eq + 1);
      if (!/^[a-z_]{1,20}$/.test(name)) return REMOVED;
      return name + "=" + (SHOWN.indexOf(name) !== -1 && /^[A-Za-z0-9-]{0,19}$/.test(value) ? value : REMOVED);
    }).join("&");
    var out = fields === "" ? path : path + "?" + fields;
    return out.length > 500 ? "/" + REMOVED : out;
  }
  /** The words on the page, a block to a line: nothing hidden, folded away or in a field. */
  function wordsOf(root) {
    var out = "";
    var SKIP = ["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "TEXTAREA", "SELECT", "SVG", "IFRAME"];
    function line() {
      if (out !== "" && out.slice(-1) !== NL) out += NL;
    }
    function walk(node) {
      if (node.nodeType === 3) {
        var t = node.data.replace(SPACES, " ");
        out += out === "" || out.slice(-1) === NL || out.slice(-1) === " " ? t.replace(/^ /, "") : t;
        return;
      }
      if (node.nodeType !== 1 || SKIP.indexOf(node.tagName.toUpperCase()) !== -1) return;
      if (node.className === "wd-top") return;
      if (node.tagName === "BR") return line();
      var style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      var block = style.display.indexOf("inline") !== 0;
      // Two boxes side by side are two words, whether or not a space is written between them.
      var beside = !block && style.display !== "inline";
      if (block) line();
      if (beside && out !== "" && !/[ ]$/.test(out) && out.slice(-1) !== NL) out += " ";
      node.childNodes.forEach(function (child) {
        if (node.tagName !== "DETAILS" || node.open || child.tagName === "SUMMARY") walk(child);
      });
      if (block) line();
      if (beside) out += " ";
    }
    walk(root);
    return out;
  }
`;
