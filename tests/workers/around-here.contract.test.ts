// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runAroundHereContract } from "../contract/around-here.suite.js";

// Around here against a real D1 binding in workerd.
runAroundHereContract(async () => d1StoragePort(env.DB));
