// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Html, html } from "./layout.js";

// rc77 B4 (DESIGN §10 *Report a problem*, "Adding more"): what a report may add that only the
// browser knows. The first script, on every signed-in page's header, keeps two things in the browser tab: the
// last twenty addresses and, when Report a problem is tapped, the words of the page it was tapped
// on. Both have already lost whatever lets someone in, as the server would take it out
// (people/scrub.ts; a unit test holds the two to the same answers). Nothing leaves the tab: they
// go when it closes, at sign-out (Clear-Site-Data), when another account is in use, and the words
// at the next page. It reads what is written on the page, never a field, a cookie or a form's key.
//
// The second, after the Add more part (problem-more.ts), shows what the tab kept where it would be
// sent. A box is disabled until its tick is on, so what isn't ticked isn't even posted. It makes
// pictures over the limits smaller, whole, never cropped, and shows each as it will be sent.
//
// Literals inside the html tag, allowed by hash (csp.ts): no backtick, dollar-brace or backslash.

/** In every signed-in page's header, after the account menu. A function: layout.ts imports it. */
export const keepAssets = (): Html => html`<script>
(function () {
  "use strict";
  var KEY = "wd-keep";
  var REMOVED = "[removed]";
  var NL = String.fromCharCode(10);
  var BLANK = " " + String.fromCharCode(9) + NL + String.fromCharCode(13);
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var SIGNED_IN_AS = new RegExp("://[^" + BLANK + "/]*@", "g");
  var WORD = new RegExp("[^" + BLANK + "]+", "g");
  var FIELD = new RegExp("[?&#;][A-Za-z0-9_.%-]+=[^" + BLANK + "]*", "g");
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
  function scrub(text) {
    return text
      .replace(SIGNED_IN_AS, "://")
      .replace(WORD, query)
      .replace(FIELD, "?" + REMOVED)
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, long)
      .replace(/whendowe-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}/gi, REMOVED)
      .replace(/[A-Za-z0-9_-]{20,}/g, run);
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

  globalThis.WhenDoWeKeep = { scrub: scrub, address: address };
  if (typeof document === "undefined") return;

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

  var who = document.querySelector(".wd-who summary strong");
  who = who ? who.textContent : "";
  function read() {
    try {
      var kept = JSON.parse(sessionStorage.getItem(KEY));
      if (kept && kept.who === who) return kept;
    } catch (e) {}
    return { who: who, where: [], words: "" };
  }
  function keep(tab) {
    try { sessionStorage.setItem(KEY, JSON.stringify(tab)); } catch (e) {}
  }
  // Another account's go at once, before anything on this page can read them.
  keep(read());
  document.querySelectorAll(".wd-menu a[href^='/problem']").forEach(function (link) {
    link.addEventListener("click", function () {
      var tab = read();
      tab.words = scrub(wordsOf(document.body)).slice(0, 20000);
      keep(tab);
    });
  });
  document.addEventListener("DOMContentLoaded", function () {
    if (document.querySelector("[data-add-more]")) return;
    var tab = read();
    var at = new Date().toISOString();
    tab.where = tab.where.concat(
      at.slice(0, 10) + " " + at.slice(11, 16) + " " + address(location.pathname + location.search)
    ).slice(-20);
    tab.words = "";
    keep(tab);
  });
})();
</script>`;

/** After the Add more part. */
export const addMoreAssets = (): Html => html`<script>
(function () {
  "use strict";
  var more = document.querySelector("[data-add-more]");
  if (!more) return;
  var tab = {};
  try { tab = JSON.parse(sessionStorage.getItem("wd-keep")) || {}; } catch (e) {}
  var kept = { page: tab.words || "", where: (tab.where || []).join(String.fromCharCode(10)) };
  var rest = [];
  var pictures = null;
  more.querySelectorAll("[data-add]").forEach(function (item) {
    var kind = item.getAttribute("data-add");
    var tick = item.querySelector("input[type=checkbox]");
    var box = item.querySelector("textarea");
    if (box) {
      if (!kept[kind]) {
        tick.checked = false;
        return;
      }
      box.value = kept[kind];
      item.hidden = false;
    }
    function settle() {
      if (box) box.disabled = !tick.checked;
      if (tick.checked) item.querySelector("details").open = true;
    }
    function turn(on) {
      tick.checked = on;
      settle();
    }
    tick.addEventListener("change", settle);
    settle();
    if (kind === "pictures") pictures = { item: item, turn: turn };
    else rest.push(turn);
  });
  var all = more.querySelector("[data-add-all]");
  if (all && rest.length > 1) {
    all.hidden = false;
    all.querySelector("button").addEventListener("click", function () {
      rest.forEach(function (turn) { turn(true); });
    });
  }

  if (!pictures || typeof createImageBitmap !== "function" || typeof DataTransfer !== "function") return;
  var MAX_BYTES = 512 * 1024;
  var MAX_SIDE = 4096;
  var TYPES = ["image/jpeg", "image/png", "image/webp"];
  // The longest side and the JPEG quality, tried in turn until one fits.
  var TRIES = [[2000, 0.85], [2000, 0.6], [1400, 0.6], [900, 0.6]];
  var input = pictures.item.querySelector("input[type=file]");
  var shown = pictures.item.querySelector("[data-shown]");
  var turns = 0;

  function drawn(bitmap, n) {
    var scale = Math.min(1, TRIES[n][0] / Math.max(bitmap.width, bitmap.height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    var g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return new Promise(function (done) { canvas.toBlob(done, "image/jpeg", TRIES[n][1]); }).then(function (blob) {
      return blob && blob.size > MAX_BYTES && n + 1 < TRIES.length ? drawn(bitmap, n + 1) : blob;
    });
  }
  /** The file as it is when the server takes it so; else a smaller copy; else as it is. */
  function fitting(file) {
    if (TYPES.indexOf(file.type) === -1) return Promise.resolve(file);
    return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bitmap) {
      if (file.size <= MAX_BYTES && Math.max(bitmap.width, bitmap.height) <= MAX_SIDE) return file;
      return drawn(bitmap, 0).then(function (blob) {
        return blob ? new File([blob], "picture.jpg", { type: "image/jpeg" }) : file;
      });
    }).catch(function () { return file; });
  }
  function show(file) {
    if (TYPES.indexOf(file.type) === -1) return;
    var img = document.createElement("img");
    img.alt = "A picture that will be sent";
    shown.appendChild(img);
    var reader = new FileReader();
    reader.onload = function () { img.src = reader.result; };
    reader.readAsDataURL(file);
  }
  input.addEventListener("change", function () {
    var mine = ++turns;
    // Found now: the form goes on after this script.
    var submit = input.form.querySelector("button[type=submit]");
    shown.textContent = "";
    pictures.turn(input.files.length > 0);
    submit.disabled = true;
    Promise.all(Array.prototype.map.call(input.files, fitting)).then(function (files) {
      // Chosen again while these were drawn: the later choice settles the field.
      if (mine !== turns) return;
      var list = new DataTransfer();
      files.forEach(function (f) { list.items.add(f); });
      input.files = list.files;
      files.forEach(show);
      submit.disabled = false;
    });
  });
})();
</script>`;
