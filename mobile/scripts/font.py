# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes mobile/assets/fonts/SpaceGrotesk-Bold.ttf from the website's variable woff2.

Android's text needs a plain TrueType file, so this takes the one weight the app's headings use
(700) out of src/web/fonts/space-grotesk.woff2. The licence (OFL 1.1, no reserved name) goes with
it as assets/fonts/OFL.txt. Needs fonttools and brotli:
  nix shell --impure --expr 'with import (builtins.getFlake "nixpkgs") {}; python3.withPackages (p: [p.fonttools p.brotli])' -c python3 mobile/scripts/font.py
"""

import shutil
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).resolve().parents[2]
fonts = root / "src/web/fonts"
out = root / "mobile/assets/fonts"

font = TTFont(fonts / "space-grotesk.woff2", recalcTimestamp=False)
bold = instantiateVariableFont(font, {"wght": 700}, updateFontNames=True)
bold.flavor = None
bold.save(out / "SpaceGrotesk-Bold.ttf")
shutil.copyfile(fonts / "OFL.txt", out / "OFL.txt")
