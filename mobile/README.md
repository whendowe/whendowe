# WhenDoWe on a phone

The Android app (`DESIGN.md` §10 *An app for the phone*, rc74): an instance's own pages, and a
calendar named WhenDoWe on the phone that other apps can add events to. TypeScript with
[Expo](https://expo.dev). It has its own packages and lock file, so the server depends on none of
this.

## Working on it

```sh
cd mobile
npm ci
npm run check             # types, unit and property tests
npm run soak              # the sync's property at a long budget
npm run prebuild:android  # writes android/ from app.config.ts; never edit or commit that folder
cd android && ./gradlew app:assembleRelease   # needs the Android SDK and JDK 17
```

`npm run check` at the root lints and formats `mobile/` with the same rules, and doesn't
type-check or test it: `.github/workflows/mobile.yml` does, then builds the APK and runs it on an
emulated phone (`tests/emulator/run.mjs`). Its APK is an artifact of the run.

Without `APP_BUILD=release` it is a test build: `org.whendowe.app.dev`, called WhenDoWe Test, its
icon marked, and `http://` allowed. `APP_BUILD` and `APP_VERSION_CODE` are read by prebuild and
again by Gradle, so set them the same for both. Both kinds are signed with the project template's
debug key, which is public. The real key is not in this repo and never will be.

**Before uninstalling a test build, turn its calendar off in App settings.** Android keeps a
phone's own calendars when the app that made them goes, and the next install doesn't know it.

## What is where

- `src/calendar/phone.ts` is the only file that touches the phone's calendars, and only the one it
  made. `tests/unit/phone.test.ts` holds it to that.
- `src/sync/` works out what to write (`plan.ts`) and writes it (`run.ts`), through ports, with no
  React Native. A repeating event is one entry for each of its dates (`dates.ts`), for a month back
  and a year ahead. Nothing calls it yet.
- `src/contract.ts` is a copy of the server's `src/app-api/contract.ts`;
  `tests/unit/contract.test.ts` holds the two to be the same.
- `src/screens/` are the app's own three screens. Everything else is the website.
- `assets/` is drawn by `scripts/icons.mjs` and `scripts/font.py` from the website's icon and font.

## Dependencies

Exact versions, each at least 7 days old when taken. None needs an Expo account, Expo's cloud,
Firebase or Google Play services. No package runs an install script (`.npmrc`).

| Package | Why |
|---|---|
| `expo` | Builds the app and its Android project; its native modules |
| `react`, `react-native` | What Expo draws with, at the versions it asks for |
| `react-native-webview` | Shows the instance's pages |
| `react-native-safe-area-context` | Keeps the app clear of the status bar and the gesture bar, under which Android draws every app |
| `expo-calendar` | Android's calendar provider: makes, reads and removes the calendar |
| `expo-file-system` | The one small file the app keeps; `expo` brings it anyway |
| `expo-constants` | The build's own name, id and version; `expo` brings it anyway |
| `expo-font` | Puts the headlines' font in the app; `expo` brings it anyway |
| `expo-splash-screen` | The icon while the app starts, in place of Expo's |
| `rrule` | A repeating event's dates, worked out as the server does; the same package and version |
| `zod` | Checks what comes in, as in the server; the contract with the instance is written in it |
| `typescript`, `@types/react`, `@types/node` | Types only |
| `vitest`, `@hegeldev/hegel` | Unit and property tests, as at the root |

To update: Expo's packages move together, to the versions `expo/bundledNativeModules.json` names.
`npm install --before=<a week ago>` keeps the 7-day rule for what they bring too. npm 10 fails on
that install (`edgesOut`), so use npm 11 for it; `npm ci` works with either.
