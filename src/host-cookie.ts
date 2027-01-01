// SPDX-License-Identifier: AGPL-3.0-or-later

// A cookie this host alone can set (DESIGN §13). Any subdomain, and a host above, may set a cookie
// for a whole domain, and a request doesn't say who set what it carries: staging.example.org could
// put its own session in a browser that visits example.org. Browsers take a name that starts with
// `__Host-` only from the host itself, over https, for every path. An instance on http, on one's
// own machine or network, can't have such a name and keeps the plain one.

export const hostCookie = (name: string, secure: boolean): string =>
  secure ? `__Host-${name}` : name;
