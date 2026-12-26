// SPDX-License-Identifier: AGPL-3.0-or-later
import { connect } from "node:net";
import { type ServerType, serve } from "@hono/node-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../../src/web/app.js";
import { FORM_BODY_LIMIT } from "../../src/web/body-limit.js";

// The body limit on the Node target, over a real connection: the refusal must reach a browser
// that is still sending, and a form within the limit must arrive whole.

let server: ServerType;
let port = 0;

beforeAll(async () => {
  const app = createApp();
  app.post("/echo", async (c) => c.json(await c.req.parseBody()));
  port = await new Promise((resolve) => {
    server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, (at) => resolve(at.port));
  });
});
afterAll(() => {
  server.close();
});

/** Send a request by hand, writing its body until it is all sent or an answer has come. */
function send(headers: readonly string[], chunk: string, times: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(port, "127.0.0.1", () => {
      const head = ["POST /echo HTTP/1.1", "Host: localhost", "Connection: close", ...headers];
      socket.write(`${head.join("\r\n")}\r\n\r\n`);
      let left = times;
      const more = () => {
        while (left > 0 && answer === "") {
          left -= 1;
          if (!socket.write(chunk)) return void socket.once("drain", more);
        }
      };
      more();
    });
    socket.setEncoding("utf8");
    socket.on("data", (text) => {
      answer += text;
    });
    // Still sending when the server closes: what matters is what had come by then.
    socket.on("error", (error) => (answer === "" ? reject(error) : resolve(answer)));
    socket.on("close", () => resolve(answer));
  });
}

const FORM = "Content-Type: application/x-www-form-urlencoded";
const chunked = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`;

it("refuses a body without a length once it passes the limit, and the page arrives", async () => {
  const size = 64 * 1024;
  const times = (4 * FORM_BODY_LIMIT) / size;
  const answer = await send([FORM, "Transfer-Encoding: chunked"], chunked("y".repeat(size)), times);
  expect(answer).toMatch(/^HTTP\/1\.1 413 /);
  expect(answer).toContain("That was too long to send");
});

it("refuses a length past the limit before any of the body comes", async () => {
  const answer = await send([FORM, `Content-Length: ${FORM_BODY_LIMIT + 1}`], "", 0);
  expect(answer).toMatch(/^HTTP\/1\.1 413 /);
});

it("hands a form within the limit on whole, with a length or without", async () => {
  const text = `a=${"y".repeat(100_000)}&last=here`;
  const known = await send([FORM, `Content-Length: ${text.length}`], text, 1);
  const unknown = await send([FORM, "Transfer-Encoding: chunked"], `${chunked(text)}0\r\n\r\n`, 1);
  for (const answer of [known, unknown]) {
    expect(answer).toMatch(/^HTTP\/1\.1 200 /);
    expect(answer).toContain('"last":"here"');
    expect(answer).toContain("y".repeat(100_000));
  }
});
