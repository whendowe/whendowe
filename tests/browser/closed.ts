// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ServerType } from "@hono/node-server";

/**
 * Close a test's own server, and every connection to it. A browser may open one ahead and send
 * nothing on it; close() alone waits for that one, for as long as the browser keeps it.
 */
export const closed = (server: ServerType): Promise<void> =>
  new Promise((done) => {
    server.close(() => done());
    if ("closeAllConnections" in server) server.closeAllConnections();
  });
