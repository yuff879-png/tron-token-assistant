import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { compileToken, compilerCatalog, defaultCompiler, decodeAddress } from './lib/compiler.mjs';
import { validateTrc10, trc10Limits } from './lib/trc10.mjs';
import { createZip } from './lib/zip.mjs';

export const networks = Object.freeze({
  nile: { label: 'Nile 测试网', host: 'https://nile.trongrid.io', explorer: 'https://nile.tronscan.org' },
  shasta: { label: 'Shasta 测试网', host: 'https://api.shasta.trongrid.io', explorer: 'https://shasta.tronscan.org' },
  mainnet: { label: 'TRON 主网', host: 'https://api.trongrid.io', explorer: 'https://tronscan.org' },
});
export const version = '1.1.0';
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const publicFiles = new Map([['/', 'public/index.html'], ['/index.html', 'public/index.html'], ['/styles.css', 'public/styles.css'], ['/app.js', 'public/app.js'], ['/wallet.js', 'public/wallet.js'], ['/README.md', 'README.md']]);
const rpcCache = new Map();
async function rpc(host, path, body) {
  const result = await fetch(`${host}/wallet/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  if (!result.ok) throw new Error(`节点请求失败 (${result.status})，请稍后重试。`);
  return result.json();
}

async function readJson(req, limit) {
  if ((req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw Object.assign(new Error('请使用 JSON 请求。'), { status: 415 });
  const chunks = [];
  let bodyLength = 0;
  for await (const chunk of req) {
    bodyLength += chunk.length;
    if (bodyLength > limit) throw Object.assign(new Error('参数过长。'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const port = req.socket.localPort;
    const origin = `http://127.0.0.1:${port}`;
    const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const allowedOrigins = [origin, `http://localhost:${port}`];
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://nile.trongrid.io https://api.shasta.trongrid.io https://api.trongrid.io; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    if (!allowedHosts.includes(req.headers.host)) return json(403, { error: '仅允许通过本机地址访问。' });
    if (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) return json(403, { error: '拒绝跨站请求。' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: '拒绝跨站请求。' });
    try {
      const url = new URL(req.url, origin);
      if (url.pathname === '/api/config' && req.method === 'GET') {
        return json(200, { version, compilers: compilerCatalog(), defaultCompiler, trc10Limits, networks });
      }
      if (url.pathname === '/api/compile' && req.method === 'POST') {
        return json(200, compileToken(await readJson(req, 8192)));
      }
      if (url.pathname === '/api/trc10/validate' && req.method === 'POST') {
        return json(200, validateTrc10(await readJson(req, 8192)));
      }
      if (url.pathname === '/api/package' && req.method === 'POST') {
        const artifact = compileToken(await readJson(req, 8192));
        const manifest = {
          standard: 'TRC20', compiler: artifact.compiler, token: artifact.token,
          settings: artifact.standardInput.settings,
          sources: artifact.sourcesSha256, flattenedSha256: artifact.flattenedSha256,
          bytecodeSha256: artifact.bytecodeSha256, generatedAt: new Date().toISOString(),
        };
        const entries = [
          ...Object.entries(artifact.sources).map(([name, content]) => ({ name, data: content })),
          { name: 'Token.flattened.sol', data: artifact.flattened },
          { name: 'verification.json', data: JSON.stringify(manifest, null, 2) },
          { name: 'README.txt', data: '这些文件与链上字节码一一对应：请保持文件名、编译器版本和优化设置不变，再提交到 TronScan 验证。\n' },
        ];
        const zip = createZip(entries);
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length, 'content-disposition': 'attachment; filename="trc20-contract.zip"' });
        return res.end(zip);
      }
      if (url.pathname === '/api/network' && req.method === 'GET') {
        const network = url.searchParams.get('network');
        if (!Object.hasOwn(networks, network)) return json(400, { error: '网络无效。' });
        const address = url.searchParams.get('address');
        if (address) decodeAddress(address);
        const host = networks[network].host;
        let cached = rpcCache.get(network);
        if (!cached || Date.now() - cached.time > 30000) {
          const chain = await rpc(host, 'getchainparameters', {});
          if (!Array.isArray(chain.chainParameter)) throw new Error('节点未返回费用参数。');
          cached = { time: Date.now(), parameters: chain.chainParameter };
          rpcCache.set(network, cached);
        }
        const [account, resources] = address ? await Promise.all([rpc(host, 'getaccount', { address, visible: true }), rpc(host, 'getaccountresource', { address, visible: true })]) : [{}, {}];
        return json(200, { parameters: cached.parameters, account, resources, fetchedAt: new Date().toISOString() });
      }
      if (url.pathname === '/api/trc10' && req.method === 'GET') {
        const network = url.searchParams.get('network');
        if (!Object.hasOwn(networks, network)) return json(400, { error: '网络无效。' });
        const id = url.searchParams.get('id') || '';
        if (!/^\d{1,20}$/.test(id)) return json(400, { error: '代币 ID 无效。' });
        const asset = await rpc(networks[network].host, 'getassetissuebyid', { value: id });
        if (!asset || !asset.id) return json(200, { asset: null, fetchedAt: new Date().toISOString() });
        const normalize = value => (typeof value === 'string' && /^[0-9a-f]*$/i.test(value) ? Buffer.from(value, 'hex').toString('utf8') : '');
        return json(200, {
          asset: {
            id: String(asset.id), name: normalize(asset.name), abbr: normalize(asset.abbr),
            totalSupply: String(asset.total_supply), precision: Number(asset.precision || 0),
            startTime: Number(asset.start_time || 0), endTime: Number(asset.end_time || 0),
            ownerAddress: asset.owner_address || '',
          },
          fetchedAt: new Date().toISOString(),
        });
      }
      const file = publicFiles.get(url.pathname);
      if (req.method === 'GET' && file) {
        const bytes = await readFile(new URL(file, import.meta.url));
        const ext = file.slice(file.lastIndexOf('.'));
        res.writeHead(200, { 'content-type': mime[ext] || 'application/octet-stream' });
        return res.end(bytes);
      }
      return json(404, { error: '未找到该资源。' });
    } catch (error) {
      return json(error?.status || 400, { error: error instanceof Error ? error.message : '请求失败。' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.TRON_ASSISTANT_PORT || 8765);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口必须为 1024–65535。');
  const server = createServer();
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已使用。如本工具已启动，请访问 http://127.0.0.1:${port}；否则设置 TRON_ASSISTANT_PORT 更换端口。` : error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    const address = `http://127.0.0.1:${port}`;
    console.log(`TRON 发币助手 v${version}\n${address}\n编译器 ${compilerCatalog().map(item => item.id).join(' / ')}\n保持此窗口开启，按 Ctrl+C 结束。`);
    if (process.argv.includes('--open') && process.platform === 'win32') spawn('cmd.exe', ['/d', '/c', 'start', '', address], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  });
}