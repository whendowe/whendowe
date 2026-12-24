// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runAppSavedContract } from "../contract/app-saved.suite.js";

// A phone's events and what it adds against a real D1 binding in workerd.
runAppSavedContract(async () => d1StoragePort(env.DB));
