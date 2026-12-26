// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Html, html } from "./layout.js";
import { STEPS_KEY } from "./steps.js";

// After the Add more part of a report (problem-more.ts; DESIGN §10 *Report a problem*, rc77 B4):
// shows what the tab kept (steps.ts) where it would be sent. A box is disabled until its tick is
// on, so what isn't ticked isn't even posted. It makes pictures over the limits smaller, whole,
// never cropped, and shows each as it will be sent.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick or backslash.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var more = document.querySelector("[data-add-more]");
  if (!more) return;
  var tab = {};
  try { tab = JSON.parse(sessionStorage.getItem("${STEPS_KEY}")) || {}; } catch (e) {}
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
      more.hidden = false;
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

/** The script, after the part. */
export function addMoreAssets(): Html {
  return SCRIPT;
}
