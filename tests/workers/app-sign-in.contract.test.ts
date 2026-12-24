// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runAppSignInContract } from "../contract/app-sign-in.suite.js";

// Continue in the app's code against a real D1 binding in workerd.
runAppSignInContract(async () => d1StoragePort(env.DB));
