import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { createServer } from '../server.mjs';

let server;
let port;
const input = { name: 'Server Test', symbol: 'ST', supply: '1000', decimals: 6, recipient: 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8' };

before(async () => {
  server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

function request(path, { method = 'GET', headers = {}, body, chunks } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (chunks) {
      for (const chunk of chunks) req.write(chunk);
      req.end();
    } else req.end(body);
  });
}

test('config is served with hardening headers and no cross-origin permission', async () => {
  const result = await request('/api/config');
  assert.equal(result.status, 200);
  const config = JSON.parse(result.text);
  assert.deepEqual(config.compilers.map(item => item.id), ['0.5.10', '0.5.18', '0.8.6', '0.8.20']);
  assert.equal(config.defaultCompiler, '0.5.10');
  assert.equal(config.trc10Limits.feeSun, 1024000000);
  assert.deepEqual(Object.keys(config.networks).sort(), ['mainnet', 'nile', 'shasta']);
  assert.equal(result.headers['x-content-type-options'], 'nosniff');
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.match(result.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(result.headers['access-control-allow-origin'], undefined);
});

test('cross-origin, cross-site and hostile Host requests are rejected before compilation', async () => {
  for (const headers of [
    { Origin: 'https://evil.example' },
    { Origin: 'null' },
    { Origin: `http://127.0.0.1:${port}.evil.example` },
    { Host: 'evil.example' },
    { Host: `127.0.0.1.evil.example:${port}` },
    { 'Sec-Fetch-Site': 'cross-site' },
  ]) {
    const result = await request('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input) });
    assert.equal(result.status, 403, JSON.stringify(headers));
  }
  const sameOrigin = await request('/api/config', { headers: { Origin: `http://127.0.0.1:${port}` } });
  assert.equal(sameOrigin.status, 200);
});

test('only allowlisted public paths are reachable', async () => {
  for (const path of ['/server.mjs', '/lib/compiler.mjs', '/package-lock.json', '/node_modules/solc/wrapper.js', '/vendor/soljson-v0.8.6+commit.0e36fba0.cjs', '/../AGENTS.md', '/%2e%2e/server.mjs', '/..%5cserver.mjs', '/%00', '/missing']) {
    assert.equal((await request(path)).status, 404, path);
  }
  assert.equal((await request('/api/config', { method: 'POST' })).status, 404);
  assert.equal((await request('/api/compile')).status, 404);
});

test('invalid JSON, invalid input and oversized POST bodies are rejected', async () => {
  for (const body of ['{', '', 'null', '[]', '{}', JSON.stringify({ ...input, supply: 1000 }), JSON.stringify({ ...input, recipient: input.recipient.slice(0, -1) + '9' })]) {
    const result = await request('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    assert.equal(result.status, 400, body);
    assert.equal(typeof JSON.parse(result.text).error, 'string');
  }
  const oversized = await request('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, padding: 'x'.repeat(9000) }) });
  assert.equal(oversized.status, 413);
});

test('compile accepts JSON with charset and rejects non-JSON media types', async () => {
  const accepted = await request('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(input) });
  assert.equal(accepted.status, 200);
  assert.equal(JSON.parse(accepted.text).token.rawSupply, '1000000000');
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp', 'application/json-evil']) {
    const result = await request('/api/compile', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(input) });
    assert.equal(result.status, 415, type);
  }
});

test('network endpoint rejects arbitrary hosts and invalid addresses without external calls', async () => {
  for (const path of ['/api/network', '/api/network?network=https%3A%2F%2Fevil.example', '/api/network?network=__proto__', '/api/network?network=nile&address=bad']) {
    assert.equal((await request(path)).status, 400, path);
  }
});

test('TRC10 params are validated by the local server without touching the network', async () => {
  const valid = { name: 'AuroraToken', abbr: 'AUR', supply: '1000000', precision: 6, description: '', url: 'https://example.com' };
  const accepted = await request('/api/trc10/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(valid) });
  assert.equal(accepted.status, 200);
  const draft = JSON.parse(accepted.text);
  assert.equal(draft.rawSupply, '1000000000000');
  assert.ok(draft.saleEnd > draft.saleStart);

  for (const body of ['{', 'null', '[]', JSON.stringify({ ...valid, name: 'Aurora Token' }), JSON.stringify({ ...valid, url: '' }), JSON.stringify({ ...valid, precision: 9 })]) {
    const result = await request('/api/trc10/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    assert.equal(result.status, 400, body);
    assert.equal(typeof JSON.parse(result.text).error, 'string');
  }
  assert.equal((await request('/api/trc10/validate')).status, 404);
  for (const path of ['/api/trc10', '/api/trc10?network=nile', '/api/trc10?network=nile&id=abc', '/api/trc10?network=__proto__&id=1002000']) {
    assert.equal((await request(path)).status, 400, path);
  }
});

test('package endpoint returns a zip built from the chosen compiler and template', async () => {
  const body = JSON.stringify({ ...input, compiler: '0.8.20', optimizerRuns: 200 });
  const response = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'POST', path: '/api/package', headers: { 'content-type': 'application/json' } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/zip');
  assert.equal(response.buffer.readUInt32LE(0), 0x04034b50);
  const text = response.buffer.toString('latin1');
  for (const name of ['Token.sol', 'TRC20.sol', 'TRC20Detailed.sol', 'ITRC20.sol', 'SafeMath.sol', 'Token.flattened.sol', 'verification.json']) {
    assert.ok(text.includes(name), name);
  }
  const rejected = await request('/api/package', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, compiler: '0.4.25' }) });
  assert.equal(rejected.status, 400);
});

test('UTF-8 token names survive request chunks split inside a multibyte character', async () => {
  const unicodeInput = { ...input, name: '测试币' };
  const bytes = Buffer.from(JSON.stringify(unicodeInput));
  const split = bytes.indexOf(Buffer.from('测')) + 1;
  const result = await request('/api/compile', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
    chunks: [bytes.subarray(0, split), bytes.subarray(split)],
  });
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.text).token.name, unicodeInput.name);
});

test('invalid UTF-8 is rejected instead of silently changing the token name', async () => {
  const encoded = Buffer.from(JSON.stringify(input));
  const nameOffset = encoded.indexOf(Buffer.from(input.name));
  const malformed = Buffer.concat([encoded.subarray(0, nameOffset), Buffer.from([0xc3, 0x28]), encoded.subarray(nameOffset + Buffer.byteLength(input.name))]);
  const result = await request('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: malformed });
  assert.equal(result.status, 400);
});

test('malformed request targets are rejected without terminating the server', { timeout: 15000 }, async () => {
  // Isolate this protocol edge case so an unhandled server rejection cannot kill the test runner.
  const source = `
    import http from 'node:http';
    import { createServer } from ${JSON.stringify(new URL('../server.mjs', import.meta.url).href)};
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const req = http.request({ hostname: '127.0.0.1', port, path: 'http://[::1', headers: { Host: '127.0.0.1:' + port } }, res => {
        res.resume();
        res.on('end', () => { console.log('STATUS=' + res.statusCode); server.close(); });
      });
      req.on('error', error => { console.error(error.message); server.close(); process.exitCode = 1; });
      req.end();
    });
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  // Old Emscripten builds can include a complete minified compiler line in a crash stack.
  // Retain the diagnostic tail instead of flooding test output with the vendored binary.
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-2500); });
  const timer = setTimeout(() => child.kill(), 10000);
  const [code] = await once(child, 'close');
  clearTimeout(timer);
  assert.equal(code, 0, stderr);
  assert.match(stdout, /STATUS=400/);
});
