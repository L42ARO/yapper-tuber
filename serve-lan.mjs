import https from 'node:https';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { networkInterfaces } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8765);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ...['main', 'tracker', 'track-worker', 'figure', 'frame', 'expressions'].map(name =>
    [`/js/${name}.js`, [`js/${name}.js`, 'text/javascript; charset=utf-8']]),
]);

const server = https.createServer({
  key: readFileSync(join(root, '.lan/key.pem')),
  cert: readFileSync(join(root, '.lan/cert.pem')),
}, (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const asset = assets.get((req.url || '/').split('?')[0]);
  if (!asset) {
    res.writeHead(404).end('Not found');
    return;
  }
  const path = join(root, asset[0]);
  res.writeHead(200, {
    'Content-Type': asset[1],
    'Content-Length': statSync(path).size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).pipe(res);
});
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  console.log(`Stick Stage: https://localhost:${port}`);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal)
        console.log(`Network: https://${address.address}:${port}`);
    }
  }
});
