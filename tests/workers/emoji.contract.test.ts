// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runEmojiContract } from "../contract/emoji.suite.js";

// Emoji against a real D1 binding, and what one emoji is in workerd.
runEmojiContract(async () => d1StoragePort(env.DB));
