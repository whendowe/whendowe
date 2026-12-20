// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runDirectoryContract } from "../contract/directory.suite.js";

// The directory against a real D1 binding in workerd.
runDirectoryContract(async () => d1StoragePort(env.DB));
