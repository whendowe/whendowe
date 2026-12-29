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

## Test builds on a phone

Each change to the app on `main` that passes its checks is signed with the test key and published as
a [pre-release](https://github.com/whendowe/whendowe/releases) tagged `app-test-…`.
[Obtainium](https://github.com/ImranR98/Obtainium) keeps a phone on the newest: add
`https://github.com/whendowe/whendowe` there, and turn on **Include prereleases**.

The owner makes the test key once, with `scripts/test-key.sh`. Until then nothing is published. An
instance lets test builds in only with `APP_TEST_BUILDS=on`.

**Before uninstalling a test build, turn its calendar off in App settings.** Android keeps a
phone's own calendars when the app that made them goes, and the next install doesn't know it.

## What is where

- `src/calendar/phone.ts` is the only file that touches the phone's calendars, and only the one it
  made. `tests/unit/phone.test.ts` holds it to that.
- `src/sync/` works out what to write (`plan.ts`) and writes it (`run.ts`), through ports, with no
  React Native. A repeating event is one entry for each of its dates (`dates.ts`), for a month back
  and a year ahead. `src/calendar/syncer.ts` gives it this phone and this instance, one at a time.
- `src/sync/remind.ts` says when an entry rings: the reminder set once, never for a maybe. The app
  remembers what it wrote, so one that somebody changed on an entry stays until the choice changes.
- `src/connect.ts` and `src/use-connecting.ts` connect the calendar to an account: the instance's
  page answers with the app's own link, which the web view hands over instead of opening. The
  calendar is made then, not before (`src/calendar/turn-on.ts`), so it works or there is none.
- `src/kept.ts` says which state the calendar is in, and every screen goes by that.
- `src/contract.ts` is a copy of the server's `src/app-api/contract.ts` until that is on this
  branch; `tests/unit/contract.test.ts` then holds the two to be the same.
- `src/share.ts` takes a link and a title out of what another app shares, and opens the instance's
  save form with them. Sharing saves nothing by itself. Signed out, `src/share-waiting.ts` keeps it for
  up to an hour, in memory, and opens the form after signing in.
- `src/sign-in.ts` and `src/use-signing-in.ts` sign in through the phone's browser, since Google and
  emailed links can't do it in here: `src/screens/SignInScreen.tsx` takes the place of the
  website's sign-in page, and the browser comes back by the app's own link.
- What is kept: `kept.json` and `memory.json` in the app's own storage, and the calendar's key in
  Android's protected storage (`src/keep.ts`). The secret of a
  sign-in, or of a connecting, is there too, for an hour at most.
- `src/screens/` are the app's own four screens. Everything else is the website.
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
| `expo-file-system` | The two small files the app keeps; `expo` brings it anyway |
| `expo-constants` | The build's own name, id and version; `expo` brings it anyway |
| `expo-font` | Puts the headlines' font in the app; `expo` brings it anyway |
| `expo-sharing` | Puts the app in the share menu, and reads what was shared |
| `expo-splash-screen` | The icon while the app starts, in place of Expo's |
| `expo-crypto` | Random bytes and SHA-256 for connecting (PKCE), and ids |
| `expo-secure-store` | Keeps the calendar's key, encrypted by Android |
| `expo-background-task`, `expo-task-manager` | Sync now and then with the app closed, through Android's own WorkManager |
| `rrule` | A repeating event's dates, worked out as the server does; the same package and version |
| `zod` | Checks what comes in, as in the server; the contract with the instance is written in it |
| `typescript`, `@types/react`, `@types/node` | Types only |
| `vitest`, `@hegeldev/hegel` | Unit and property tests, as at the root |

To update: Expo's packages move together, to the versions `expo/bundledNativeModules.json` names.
`npm install --before=<a week ago>` keeps the 7-day rule for what they bring too. npm 10 fails on
that install (`edgesOut`), so use npm 11 for it; `npm ci` works with either.
