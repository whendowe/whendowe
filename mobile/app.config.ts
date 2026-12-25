// SPDX-License-Identifier: AGPL-3.0-or-later

import { appendFile } from "node:fs/promises";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import {
  AndroidConfig,
  withAndroidManifest,
  withAndroidStyles,
  withDangerousMod,
} from "expo/config-plugins";

// The app as Android sees it (DESIGN §10 *An app for the phone*, rc74). `expo prebuild` writes the
// Android project from this; Gradle reads it again for what the app knows of itself, so APP_BUILD
// and APP_VERSION_CODE must be set the same for both.
//
// Without APP_BUILD=release it is a test build: an id, a name and an icon of its own, so that both
// fit on one phone, and http:// allowed, for an instance on your own desk.
const release = process.env.APP_BUILD === "release";
const versionCode = Number(process.env.APP_VERSION_CODE ?? "1");

/** The brand colour the icon stands on; the test build's stands on ink. */
const GROUND = release ? "#c23a1f" : "#121212";

/**
 * For the release build's shrinker (R8). Android's WorkManager, which the background sync runs on,
 * makes its database by reflection as the app's process starts, before any of our code. Room 2.6,
 * which it comes with, says to keep the class and not its constructor; since AGP 9 that no longer
 * keeps the constructor, and the app dies at every start. This is Room 2.7's own rule for it: this
 * can go once WorkManager comes with that.
 */
const KEEP = "-keep class * extends androidx.room.RoomDatabase { void <init>(); }";

export default ({ config }: ConfigContext): ExpoConfig => {
  const app: ExpoConfig = {
    ...config,
    name: release ? "WhenDoWe" : "WhenDoWe Test",
    slug: "whendowe",
    // What the browser comes back with after signing in (src/sign-in.ts).
    scheme: release ? "whendowe" : "whendowe-dev",
    // Its last part is the build, so that what follows the releases can tell one from the next.
    version: `0.1.${versionCode}`,
    userInterfaceStyle: "automatic",
    icon: release ? "./assets/icon.png" : "./assets/icon-test.png",
    platforms: ["android"],
    android: {
      package: release ? "org.whendowe.app" : "org.whendowe.app.dev",
      versionCode,
      adaptiveIcon: {
        foregroundImage: release ? "./assets/adaptive.png" : "./assets/adaptive-test.png",
        monochromeImage: "./assets/adaptive-mono.png",
        backgroundColor: GROUND,
      },
      // What the app keeps is about one phone's calendar, and is wrong on another.
      allowBackup: false,
      // Android's back button is answered by the pages (screens/Pages.tsx).
      predictiveBackGestureEnabled: false,
      // Asked for by the project template and by libraries, and used by nothing here. Writing to
      // storage stays: Android 9 and older ask for it when a page's .ics is saved.
      blockedPermissions: [
        "android.permission.SYSTEM_ALERT_WINDOW",
        "android.permission.VIBRATE",
        "android.permission.READ_EXTERNAL_STORAGE",
      ],
    },
    plugins: [
      ["expo-secure-store", { configureAndroidBackup: false }],
      "expo-calendar",
      // A link or a text shared from another app (src/share.ts); no pictures or files.
      ["expo-sharing", { android: { enabled: true, singleShareMimeTypes: ["text/plain"] } }],
      ["expo-font", { fonts: ["./assets/fonts/SpaceGrotesk-Bold.ttf"] }],
      [
        "expo-splash-screen",
        { image: "./assets/splash.png", imageWidth: 200, backgroundColor: GROUND },
      ],
    ],
    extra: { test: !release },
  };
  // The clock and battery are dark on light paper and light on dark. The app says so too, but as
  // the start screen leaves, Android sets them from the theme, which otherwise means light always.
  const styled = withAndroidStyles(app, (c) => {
    c.modResults = AndroidConfig.Styles.assignStylesValue(c.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: "android:windowLightStatusBar",
      value: "?attr/isLightTheme",
    });
    return c;
  });
  const kept = withDangerousMod(styled, [
    "android",
    async (c) => {
      const rules = path.join(c.modRequest.platformProjectRoot, "app/proguard-rules.pro");
      await appendFile(rules, `\n# From app.config.ts, which says why.\n${KEEP}\n`);
      return c;
    },
  ]);
  // Said either way: a library's manifest must not decide it.
  return withAndroidManifest(kept, (c) => {
    for (const application of c.modResults.manifest.application ?? [])
      application.$["android:usesCleartextTraffic"] = release ? "false" : "true";
    return c;
  });
};
