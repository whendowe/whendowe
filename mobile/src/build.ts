// SPDX-License-Identifier: AGPL-3.0-or-later
import Constants from "expo-constants";
import { z } from "zod";

// What this build is, from app.config.ts. A build that doesn't say is taken for a release: the
// stricter of the two.
const config = z
  .object({
    name: z.string().default("WhenDoWe"),
    version: z.string().default("?"),
    android: z
      .object({ package: z.string().optional(), versionCode: z.number().optional() })
      .default({}),
    extra: z.object({ test: z.boolean().default(false) }).default({ test: false }),
  })
  .parse(Constants.expoConfig ?? {});

/** A test build, which may talk to an http:// instance. */
export const TEST_BUILD = config.extra.test;
export const APP_NAME = config.name;
export const APP_ID = config.android.package ?? "org.whendowe.app";
export const VERSION = `${config.version} (${config.android.versionCode ?? 1})`;
