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
// Like the other pages' scripts, it is a literal inside the html tag: no backtick, dollar-brace
// or backslash. Its pure logic is published as globalThis.WhenDoWePictureShrink for unit tests.

/** The side of the copy the browser makes, in px. */
export const SHRUNK_SIDE = 256;

const SCRIPT = html`<script>
(function () {
  "use strict";
  var SIDE = 256;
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

  globalThis.WhenDoWePictureShrink = { square: square, redraws: redraws, SIDE: SIDE };
  if (typeof document === "undefined") return;
  if (typeof createImageBitmap !== "function" || typeof DataTransfer !== "function") return;

  /** The file's middle square at SIDE px, as a JPEG file; null when it can't be drawn. */
  function shrink(file) {
    return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bitmap) {
      var s = square(bitmap.width, bitmap.height);
      var canvas = document.createElement("canvas");
      canvas.width = SIDE;
      canvas.height = SIDE;
      var g = canvas.getContext("2d");
      if (!g || s.side === 0) return null;
      // A transparent PNG would come out black in a JPEG.
      g.fillStyle = "#fff";
      g.fillRect(0, 0, SIDE, SIDE);
      g.imageSmoothingQuality = "high";
      g.drawImage(bitmap, s.x, s.y, s.side, s.side, 0, 0, SIDE, SIDE);
      if (typeof bitmap.close === "function") bitmap.close();
      return new Promise(function (done) {
        canvas.toBlob(function (blob) {
          done(blob ? new File([blob], "picture.jpg", { type: "image/jpeg" }) : null);
        }, "image/jpeg", 0.9);
      });
    });
  }

  document.querySelectorAll("input[type=file][data-picture-shrink]").forEach(function (input) {
    var form = input.form;
    var submit = form ? form.querySelector("button[type=submit]") : null;
    var turn = 0;
    function settle() {
      input.removeAttribute("data-shrinking");
      if (submit) submit.disabled = false;
    }
    input.addEventListener("change", function () {
      var mine = ++turn;
      input.removeAttribute("data-shrunk");
      var file = input.files && input.files[0];
      if (!file || !redraws(file.type)) {
        settle();
        return;
      }
      input.setAttribute("data-shrinking", "");
      if (submit) submit.disabled = true;
      shrink(file)
        .catch(function () { return null; })
        .then(function (small) {
          // Chosen again while this one was drawn: the later choice settles the field.
          if (mine !== turn) return;
          if (small) {
            var list = new DataTransfer();
            list.items.add(small);
            input.files = list.files;
            input.setAttribute("data-shrunk", "");
          }
          settle();
        });
    });
  });
})();
</script>`;

/** The picture fields' script, after the form. */
export function pictureShrinkAssets() {
  return SCRIPT;
}
