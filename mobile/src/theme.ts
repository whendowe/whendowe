// SPDX-License-Identifier: AGPL-3.0-or-later
import { useColorScheme } from "react-native";

// The website's look (src/web/layout.ts, rc64): the same colours by the same names, in light and
// dark, so that the app's own screens and the pages read as one.

const LIGHT = {
  paper: "#f3f0e8",
  fg: "#121212",
  muted: "#5f5b55",
  line: "#d6cfc2",
  edge: "#121212",
  card: "#fbf9f4",
  accent: "#c23a1f",
  on: "#ffffff",
  bad: "#9a2a1f",
  shadow: "#121212",
  fillEdge: "#121212",
};
export type Colors = typeof LIGHT;
const DARK: Colors = {
  paper: "#22201d",
  fg: "#ddd5c8",
  muted: "#a0998e",
  line: "#4a4640",
  edge: "#8d867b",
  card: "#2a2723",
  accent: "#e36f55",
  on: "#1d1b19",
  bad: "#f19185",
  shadow: "#121110",
  fillEdge: "rgba(0, 0, 0, 0.42)",
};

/** Space Grotesk, for headlines (assets/fonts); everything else is the system's font. */
export const DISPLAY = "SpaceGrotesk-Bold";

export function useColors(): Colors {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}
