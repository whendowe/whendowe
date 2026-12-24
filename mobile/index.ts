// SPDX-License-Identifier: AGPL-3.0-or-later
import { registerRootComponent } from "expo";
import { App } from "./src/App";
import { defineBackgroundSync } from "./src/calendar/syncer";

defineBackgroundSync();
registerRootComponent(App);
