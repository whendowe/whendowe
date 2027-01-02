// SPDX-License-Identifier: AGPL-3.0-or-later
import { html } from "./layout.js";

// rc68 R3 (DESIGN §10 *An account's picture*, "Made smaller in the browser"): a phone photo is
// several megabytes, over the 512 KB the server takes. When a file is chosen in a picture
// field (`data-picture-shrink`), this crops its middle square, draws it at 256 px and puts that
// JPEG in the field in place of the photo. The upload is small, and a redrawn image carries no
// metadata at all; the server checks it exactly as any other upload. The browser draws the
// photo the right way up (`imageOrientation: "from-image"`), so the copy needs no EXIF block.
//
// Anything it can't do leaves the chosen file as it was, and the form posts that: without
// scripts, or in a browser without createImageBitmap or DataTransfer, a photo within the limits
// still uploads (rc15), and one over them is refused by the server saying why. Only the three
// accepted types are redrawn, so a GIF or an SVG still reaches the server and is refused there,
// not quietly turned into a JPEG. Upload waits while the copy is made.
//
// rc84 (DESIGN §10 *A picture and an emoji*): a picture for the top of a page (`data-picture-cover`) is
// kept whole, at most 1200 px on the longer side, and a second copy of at most 320 px for lists goes in
// the field beside it. It can be pasted too, anywhere on the page.
//
// Like the other pages' scripts, it is a literal inside the html tag: no backtick, dollar-brace
// or backslash. Its pure logic is published as globalThis.WhenDoWePictureShrink for unit tests.

/** The side of the copy the browser makes, in px. */
export const SHRUNK_SIDE = 256;

const SCRIPT = html`<script>
(function () {
  "use strict";
  var SIDE = 256, WHOLE = 1200, SMALL = 320, MOST = 512 * 1024;
  var TYPES = ["image/jpeg", "image/png", "image/webp"];

  /** The middle square of a width by height image: where it starts and its side. */
  function square(width, height) {
    var side = Math.min(width, height);
    return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side: side };
  }
  /** Whether a chosen file is redrawn: only the types the server takes. */
  function redraws(type) {
    return TYPES.indexOf(String(type)) !== -1;
  }

  /** A width by height image made to fit a square of side, never larger than it was. */
  function fit(width, height, side) {
    var by = Math.min(1, side / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
  }

  globalThis.WhenDoWePictureShrink = { square: square, fit: fit, redraws: redraws, SIDE: SIDE, WHOLE: WHOLE, SMALL: SMALL };
  if (typeof document === "undefined") return;
  if (typeof createImageBitmap !== "function" || typeof DataTransfer !== "function") return;

  /** Part of an image drawn at a size, as a JPEG file of at most MOST bytes; null when it can't be. */
  function drawn(bitmap, part, size) {
    var canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    var g = canvas.getContext("2d");
    if (!g || part.width === 0 || part.height === 0) return Promise.resolve(null);
    // A transparent PNG would come out black in a JPEG.
    g.fillStyle = "#fff";
    g.fillRect(0, 0, size.width, size.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, part.x, part.y, part.width, part.height, 0, 0, size.width, size.height);
    function at(quality) {
      return new Promise(function (done) { canvas.toBlob(done, "image/jpeg", quality); }).then(function (blob) {
        if (blob && blob.size > MOST && quality > 0.5) return at(quality - 0.2);
        return blob ? new File([blob], "picture.jpg", { type: "image/jpeg" }) : null;
      });
    }
    return at(0.9);
  }
  /** What goes in the field, and what goes beside it: an account's middle square, or a cover whole and small. */
  function copies(file, cover) {
    return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bitmap) {
      var w = bitmap.width, h = bitmap.height, s = square(w, h), all = { x: 0, y: 0, width: w, height: h };
      var made = cover
        ? [drawn(bitmap, all, fit(w, h, WHOLE)), drawn(bitmap, all, fit(w, h, SMALL))]
        : [drawn(bitmap, { x: s.x, y: s.y, width: s.side, height: s.side }, { width: SIDE, height: SIDE })];
      return Promise.all(made).then(function (files) {
        if (typeof bitmap.close === "function") bitmap.close();
        return files;
      });
    });
  }
  function put(input, file) {
    var list = new DataTransfer();
    if (file) list.items.add(file);
    input.files = list.files;
  }

  document.querySelectorAll("input[type=file][data-picture-shrink], input[type=file][data-picture-cover]").forEach(function (input) {
    var form = input.form, cover = input.hasAttribute("data-picture-cover");
    var submit = form ? form.querySelector("button[type=submit]") : null;
    var beside = cover && form ? form.querySelector("input[name=small]") : null;
    var said = cover && form ? form.querySelector("[data-picture-said]") : null;
    var turn = 0;
    function settle() {
      input.removeAttribute("data-shrinking");
      if (submit) submit.disabled = false;
    }
    input.addEventListener("change", function () {
      var mine = ++turn;
      input.removeAttribute("data-shrunk");
      if (beside) put(beside, null);
      var file = input.files && input.files[0];
      if (!file || !redraws(file.type)) {
        settle();
        return;
      }
      input.setAttribute("data-shrinking", "");
      if (submit) submit.disabled = true;
      copies(file, cover)
        .catch(function () { return []; })
        .then(function (files) {
          // Chosen again while this one was drawn: the later choice settles the field.
          if (mine !== turn) return;
          if (files[0]) {
            put(input, files[0]);
            if (beside) put(beside, files[1]);
            input.setAttribute("data-shrunk", "");
          }
          settle();
        });
    });
    if (!said) return;
    said.textContent = "Choose one, or copy a picture and paste it here. This page makes a large one smaller for you.";
    // Only a picture: text pasted into a field goes where it was going.
    document.addEventListener("paste", function (ev) {
      var all = ev.clipboardData ? Array.from(ev.clipboardData.files) : [];
      var picture = all.filter(function (f) { return redraws(f.type); })[0];
      if (!picture) return;
      ev.preventDefault();
      var fold = input.closest("details");
      if (fold) fold.open = true;
      put(input, picture);
      input.dispatchEvent(new Event("change"));
      said.textContent = "Your pasted picture is ready. Save picture puts it on the page.";
      if (submit) submit.scrollIntoView({ block: "nearest" });
    });
  });
})();
</script>`;

/** The picture fields' script, after the form. */
export function pictureShrinkAssets() {
  return SCRIPT;
}
