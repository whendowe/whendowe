// SPDX-License-Identifier: AGPL-3.0-or-later
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { alone, syncOnce } from "./syncer";

// The sync with the app closed, as Android allows. Loading this file needs the native modules, and
// throws where they can't be had: only optional.ts loads it.

const TASK = "whendowe-sync";
const EVERY_MINUTES = 120;

// Said as the code loads, also when Android starts it with no screen.
TaskManager.defineTask(TASK, async () => {
  const outcome = await alone(syncOnce);
  return outcome === "failed"
    ? BackgroundTask.BackgroundTaskResult.Failed
    : BackgroundTask.BackgroundTaskResult.Success;
});

/** Ask Android to run it now and then while there is something to sync, and not otherwise. */
export async function setBackgroundSync(on: boolean): Promise<void> {
  if (on) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
  else await BackgroundTask.unregisterTaskAsync(TASK);
}
