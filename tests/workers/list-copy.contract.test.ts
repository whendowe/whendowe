// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { bucketCopies } from "../../deploy/cloudflare/list-copies.js";
import { d1StoragePort } from "../../src/db/d1.js";
import { runListCopyContract } from "../contract/list-copy.suite.js";

// The copies in a real R2 binding in workerd, of a list kept in D1.
runListCopyContract(
  async () => d1StoragePort(env.DB),
  async () => {
    const copies = bucketCopies(env.ERASED_LISTS);
    // The tests of one file share the bucket.
    for (const name of await copies.names()) await copies.remove(name);
    return {
      copies,
      read: async (name) => (await (await env.ERASED_LISTS.get(name))?.text()) ?? "",
      put: async (name, text) => {
        await env.ERASED_LISTS.put(name, text);
      },
    };
  },
);
