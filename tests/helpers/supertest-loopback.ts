import { Server as HttpsServer } from 'https';
import type { AddressInfo, Server } from 'net';
import request from 'supertest';

/*
 * supertest starts the app with listen(0), which binds every address (:: on a dual-stack machine), and then always
 * calls http://127.0.0.1:<port>. The OS may hand out a port that another program already holds on 127.0.0.1 only
 * (on this Mac: the Claude app and Java), and the call then reaches that program: a stray 404 or
 * ECONNRESET in a random test, a different one each run (27 Nov 2026). When the server is bound on ::, the call
 * keeps the Host header 127.0.0.1:<port> but connects to [::1]: an IPv6 port bound on :: cannot be held by another
 * program on ::1, so it reaches our server only. An IPv4-only machine binds 0.0.0.0, where no such overlap exists.
 */
type Lookup = (host: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) => void;
type SupertestTest = { _server?: Server; serverAddress(app: Server, path: string): string; lookup(fn: Lookup): unknown; set(k: string, v: string): unknown };
/* superagent's connect() override cannot take an IPv6 address (it ends up resolving "[::1]"), so a lookup gives it. */
const ipv6Loopback: Lookup = (_host, options, cb) => (options.all ? cb(null, [{ address: '::1', family: 6 }]) : cb(null, '::1', 6));
const { Test } = request as unknown as { Test: { prototype: SupertestTest } };

Test.prototype.serverAddress = function serverAddress(this: SupertestTest, app: Server, path: string): string {
  if (!app.address()) this._server = app.listen(0);
  const { port, family } = app.address() as AddressInfo;
  const protocol = app instanceof HttpsServer ? 'https' : 'http';
  if (String(family) !== 'IPv6' && String(family) !== '6') return `${protocol}://127.0.0.1:${port}${path}`;
  this.lookup(ipv6Loopback);
  this.set('Host', `127.0.0.1:${port}`);
  return `${protocol}://loopback.test:${port}${path}`;
};

export { request };
