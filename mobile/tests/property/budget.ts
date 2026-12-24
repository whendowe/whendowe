// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Settings } from "@hegeldev/hegel";

// Gate and soak, as at the root (tests/property/budget.ts there).
export const propertySettings: Partial<Settings> =
  process.env.SOAK === undefined ? {} : { testCases: 5000 };
