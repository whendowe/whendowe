// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runOrganizerContract } from "../contract/organizer.suite.js";

// An organizer's code against a real D1 binding in workerd.
runOrganizerContract(async () => d1StoragePort(env.DB));
