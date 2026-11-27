import http from 'http';
import type { AddressInfo } from 'net';
import { request } from '../../helpers/supertest-loopback';

/*
 * The test helper's request() must reach the server under test even when another program holds the same port on
 * 127.0.0.1 only (macOS lets a :: listener share it, and stock supertest then calls the other program).
 */
const listen = (server: http.Server, port: number, host?: string) =>
  new Promise<boolean>((resolve) => {
    server.once('error', () => resolve(false));
    server.listen(port, host, () => resolve(true));
  });

describe('supertest loopback helper', () => {
  it('reaches the app, not another listener on 127.0.0.1 with the same port', async () => {
    const other = http.createServer((_req, res) => res.writeHead(404).end('another program'));
    await listen(other, 0, '127.0.0.1');
    const { port } = other.address() as AddressInfo;
    const app = http.createServer((req, res) => res.end(`ours ${req.headers.host}`));
    try {
      /* Linux refuses the shared bind (EADDRINUSE): there the overlap cannot happen, and the plain call is checked. */
      const shared = await listen(app, port);
      if (!shared) await listen(app, 0);
      const res = await request(app).get('/');
      expect(res.status).toBe(200);
      expect(res.text).toBe(`ours 127.0.0.1:${(app.address() as AddressInfo).port}`);
    } finally {
      app.close();
      other.close();
    }
  });
});
