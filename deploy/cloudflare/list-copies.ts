// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ListCopies } from "../../src/privacy/list-copy.js";

// Where a Worker keeps the hourly copies of the deletion list (DESIGN §10, rc79 Q2): a private R2
// bucket of their own, bound as ERASED_LISTS. An instance without one doesn't write them.

export function bucketCopies(bucket: R2Bucket): ListCopies {
  return {
    has: async (name) => (await bucket.head(name)) !== null,
    async add(name, text) {
      // R2 refuses it when the name is taken: a run of the same minute twice can't replace one.
      await bucket.put(name, text, {
        onlyIf: new Headers({ "If-None-Match": "*" }),
        httpMetadata: { contentType: "application/json" },
      });
    },
    async names() {
      const names: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list(cursor === undefined ? {} : { cursor });
        names.push(...page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor !== undefined);
      return names;
    },
    remove: (name) => bucket.delete(name),
  };
}
