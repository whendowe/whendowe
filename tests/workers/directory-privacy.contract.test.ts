// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runDirectoryPrivacyContract } from "../contract/directory-privacy.suite.js";

// The directory's export, erasure and retention against a real D1 binding in workerd.
runDirectoryPrivacyContract(async () => d1StoragePort(env.DB));
