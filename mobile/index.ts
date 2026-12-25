// SPDX-License-Identifier: AGPL-3.0-or-later
import { registerRootComponent } from "expo";
import { App } from "./src/App";
import { loadBackgroundSync } from "./src/calendar/optional";

loadBackgroundSync();
registerRootComponent(App);
