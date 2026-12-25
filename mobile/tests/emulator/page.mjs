// SPDX-License-Identifier: AGPL-3.0-or-later
// What a web page shows, read from the page itself over Chrome's DevTools protocol. uiautomator
// reads a web view through the description it makes for screen readers, and that is sometimes short
// of a whole form that is there on the screen. This only reads: what is found is tapped by the
// caller, with a finger, where it is on the screen.
import http from "node:http";

/**
 * Run in the page. Everything a person can see and use by its role and words, wherever the page is
 * scrolled to: `x` and `y` are its middle, in the web view's own pixels, and `reachable` is whether
 * a finger there would land on it, and not beside the view or on something over it.
 */
function look() {
  const words = (e) => (e.innerText ?? "").replace(/\s+/g, " ").trim();
  const roles = {
    heading: "h1, h2, h3",
    button: "button, [role=button], input[type=submit]",
    link: "a[href]",
    field: "input:not([type=hidden]):not([type=submit]), textarea, select",
  };
  const view = window.visualViewport;
  const items = [];
  for (const [role, selector] of Object.entries(roles))
    for (const e of document.querySelectorAll(selector)) {
      const box = e.getBoundingClientRect();
      const shown = e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      if (!shown || box.width === 0 || box.height === 0) continue;
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const hit = document.elementFromPoint(x, y);
      items.push({
        role,
        // A field goes by its label; the label's own small print is not its name.
        name: role === "field" ? words(e.labels?.[0] ?? e).split(" (")[0] : words(e) || e.value,
        value: role === "field" ? e.value : null,
        x: (x - view.offsetLeft) * view.scale * window.devicePixelRatio,
        y: (y - view.offsetTop) * view.scale * window.devicePixelRatio,
        reachable: hit !== null && (e === hit || e.contains(hit)),
        below: y > view.height / 2,
      });
    }
  return {
    path: location.pathname,
    title: document.title,
    loaded: document.readyState === "complete",
    width: window.innerWidth * window.devicePixelRatio,
    items,
  };
}

/** The pages there are to read. A connection of its own each time: the app is restarted in between. */
function targets(port) {
  return new Promise((done, fail) => {
    const request = http.get(
      { host: "127.0.0.1", port, path: "/json/list", agent: false, timeout: 5000 },
      (answer) => {
        let text = "";
        answer.setEncoding("utf8");
        answer.on("data", (part) => {
          text += part;
        });
        answer.on("end", () => {
          try {
            done(JSON.parse(text));
          } catch (error) {
            fail(error);
          }
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("no answer from the web view")));
    request.on("error", fail);
  });
}

function evaluate(url, expression) {
  return new Promise((done, fail) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => end(fail, new Error("the page didn't answer")), 5000);
    const end = (how, what) => {
      clearTimeout(timer);
      socket.close();
      how(what);
    };
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        }),
      );
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      if (id !== 1) return;
      const wrong = error?.message ?? result.exceptionDetails?.exception?.description;
      if (wrong === undefined) end(done, result.result.value);
      else end(fail, new Error(wrong));
    };
    socket.onerror = () => end(fail, new Error("the web view closed the connection"));
  });
}

/**
 * What the one page of that origin shows; an error when there is none, or it is still loading. A
 * browser has one for each tab, and the one in front is the one that isn't hidden.
 */
export async function readPage(port, origin) {
  const pages = (await targets(port)).filter(
    (t) => t.type === "page" && t.url.startsWith(`${origin}/`),
  );
  const at = (page) => `ws://127.0.0.1:${port}/devtools/page/${page.id}`;
  const shown = [];
  // A tab behind may have been put to sleep, and says nothing.
  for (const page of pages)
    if (pages.length === 1 || !(await evaluate(at(page), "document.hidden").catch(() => true)))
      shown.push(page);
  if (shown.length !== 1) throw new Error(`${shown.length} pages of the instance's in front`);
  const page = await evaluate(at(shown[0]), `(${look})()`);
  if (!page.loaded) throw new Error("the page is still loading");
  return page;
}
