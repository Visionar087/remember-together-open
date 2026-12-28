const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '../public');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png"/);
assert.match(html, /rel="manifest" href="manifest.webmanifest"/);
assert.ok(html.includes("img-src 'self' data: blob:;") && html.includes("manifest-src 'self';"));
assert.ok(html.includes("connect-src 'none'") && html.includes("worker-src 'none'"));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert.deepEqual(manifest.icons.map(i => i.sizes), ['192x192', '512x512']);
for (const [name, size] of [['apple-touch-icon.png', 180], ...manifest.icons.map(i => [i.src, Number(i.sizes.split('x')[0])])]) {
  const data = fs.readFileSync(path.join(root, name));
  assert.equal(data.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16), size);
  assert.equal(data.readUInt32BE(20), size);
  assert.equal(data[25], 2, 'opaque RGB PNG');
}
