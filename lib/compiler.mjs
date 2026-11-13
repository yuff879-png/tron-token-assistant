import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const sha256 = data => createHash('sha256').update(data).digest('hex');

// Every compiler below is the official TRON build (tronprotocol/solc-bin) and its
// checksum is verified before use, so the bytecode can be reproduced for verification.
export const compilers = Object.freeze({
  '0.5.10': Object.freeze({
    version: '0.5.10+commit.a1d534ef', file: 'soljson-v0.5.10+commit.a1d534ef.cjs',
    sha256: '14460697df5d5a547287f95136556f3356e06f321b801da2a960a3a2dfde25d2',
    template: 'legacy', optimizerRuns: 0, label: '0.5.10（与你提供的模板一致）',
  }),
  '0.5.18': Object.freeze({
    version: '0.5.18+commit.6124c569', file: 'soljson-v0.5.18+commit.6124c569.cjs',
    sha256: 'be3745fc0bee9b23c8c74c954796f31cd37b027ab49fd5e00b5a2e3ac32376ac',
    template: 'legacy', optimizerRuns: 0, label: '0.5.18（TVM 兼容旧版）',
  }),
  '0.8.6': Object.freeze({
    version: '0.8.6+commit.0e36fba0', file: 'soljson-v0.8.6+commit.0e36fba0.cjs',
    sha256: 'c4e3e79355fca6632bcb0d23a8c9790d6d45d8499629072aa6d338df6a753c27',
    template: 'modern', optimizerRuns: 200, label: '0.8.6（常用稳定版）',
  }),
  '0.8.20': Object.freeze({
    version: '0.8.20+commit.5f1834b', file: 'soljson-v0.8.20+commit.5f1834b.cjs',
    sha256: '3842487fd8c7752e9aa21aeafa12172523b8d37b83b65c34c40c51f4fe8ba58c',
    template: 'modern', optimizerRuns: 200, label: '0.8.20（TronIDE 示例版本）',
  }),
});
export const defaultCompiler = '0.5.10';
export const optimizerRunsLimit = { min: 0, max: 1000000 };

const loaded = new Map();
function loadCompiler(id) {
  const spec = compilers[id];
  if (!spec) throw new Error(`不支持的编译器版本：${id}。可选 ${Object.keys(compilers).join('、')}。`);
  if (loaded.has(id)) return loaded.get(id);
  const bytes = readFileSync(fileURLToPath(new URL(`../vendor/${spec.file}`, import.meta.url)));
  if (sha256(bytes) !== spec.sha256) throw new Error(`TRON 编译器 ${spec.version} 校验失败，已停止编译。`);
  const solc = require('solc/wrapper')(require(fileURLToPath(new URL(`../vendor/${spec.file}`, import.meta.url))));
  // soljson appends its emscripten flavour (and occasionally a longer commit prefix),
  // so compare the released semver only; the sha256 above already pins the exact build.
  if (!solc.version().startsWith(`${spec.version.split('+')[0]}+commit.`)) throw new Error(`TRON 编译器版本不匹配：期望 ${spec.version}，实际 ${solc.version()}。`);
  loaded.set(id, solc);
  return solc;
}

export const compilerCatalog = () => Object.entries(compilers).map(([id, spec]) => ({
  id, version: spec.version, label: spec.label, template: spec.template,
  defaultOptimizerRuns: spec.optimizerRuns, sha256: spec.sha256,
}));

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function decodeAddress(address) {
  if (typeof address !== 'string' || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) throw new Error('接收地址必须为有效的 TRON T 开头地址。');
  let value = 0n;
  for (const char of address) value = value * 58n + BigInt(alphabet.indexOf(char));
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length !== 25 || bytes[0] !== 0x41) throw new Error('TRON 地址格式无效。');
  const checksum = createHash('sha256').update(createHash('sha256').update(bytes.subarray(0, 21)).digest()).digest().subarray(0, 4);
  if (!checksum.equals(bytes.subarray(21))) throw new Error('TRON 地址校验失败，请检查输入。');
  return bytes.subarray(1, 21).toString('hex');
}

export function validateToken(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('缺少代币参数。');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
  if (!name || Buffer.byteLength(name, 'utf8') > 64 || /[\x00-\x1f\x7f]/.test(name)) throw new Error('名称需为 1–64 字节，不能包含控制字符。');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/.test(symbol)) throw new Error('简称需为 1–16 位英文字母、数字、点、下划线或短横线。');
  if (typeof input.supply !== 'string' || !/^[1-9]\d{0,77}$/.test(input.supply)) throw new Error('发行总量需为正整数，请勿使用小数或科学计数法。');
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 18) throw new Error('精度需为 0–18 的整数。');
  const rawSupply = BigInt(input.supply) * 10n ** BigInt(input.decimals);
  if (rawSupply > (1n << 256n) - 1n) throw new Error('发行数量超出合约 uint256 上限，请降低数量或精度。');
  const recipient = typeof input.recipient === 'string' ? input.recipient.trim() : '';
  const recipientHex = decodeAddress(recipient);
  if (/^0{40}$/.test(recipientHex)) throw new Error('初始接收地址不能为零地址。');
  return { name, symbol, supply: input.supply, decimals: input.decimals, recipient, recipientHex, rawSupply: rawSupply.toString() };
}

// Solidity string literals only accept \" and \\ escapes, and legacy compilers reject
// non-ASCII source, so non-ASCII values are emitted as their UTF-8 hex bytes instead.
const solidityString = value => (/^[\x20-\x7e]*$/.test(value)
  ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  : `string(hex"${Buffer.from(value, 'utf8').toString('hex')}")`);

const templateFamilies = {
  legacy: {
    pragma: '^0.5.0',
    files: ['ITRC20.sol', 'SafeMath.sol', 'TRC20.sol', 'TRC20Detailed.sol'],
    marker: '// TRON Solidity {version}\n// Enable optimization; runs = {runs}; EVM version = default.\n',
  },
  modern: {
    pragma: '^0.8.0',
    files: ['ITRC20.sol', 'SafeMath.sol', 'TRC20.sol', 'TRC20Detailed.sol'],
    marker: '// TRON Solidity {version}\n// Enable optimization; runs = {runs}; EVM version = default.\n',
  },
};
const templateCache = new Map();
function templateFile(family, file) {
  const key = `${family}/${file}`;
  if (!templateCache.has(key)) {
    templateCache.set(key, readFileSync(new URL(`./templates/${family}/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  }
  return templateCache.get(key);
}

export function makeTokenSource(token, spec, runs) {
  const family = templateFamilies[spec.template];
  const target = /^0{40}$/.test(token.recipientHex) ? 'msg.sender' : `address(bytes20(hex"${token.recipientHex}"))`;
  const header = family.marker.replace('{version}', spec.version).replace('{runs}', String(runs));
  const constructorHead = spec.template === 'legacy' ? 'constructor () public' : 'constructor ()';
  // 0.8.x requires an SPDX identifier; the 0.5.x template keeps the reference layout.
  const spdx = spec.template === 'modern' ? '// SPDX-License-Identifier: MIT\n' : '';
  return `${header}${spdx}pragma solidity ${family.pragma};

import "./TRC20.sol";
import "./TRC20Detailed.sol";

/**
 * @title Token
 * @dev Very simple TRC20 token example, where all tokens are pre-assigned to the creator.
 * Note they can later distribute these tokens as they wish using \`transfer\` and other
 * \`TRC20\` functions.
 */
contract Token is TRC20, TRC20Detailed {

    /**
     * @dev Constructor that gives the chosen address all of the existing tokens.
     */
    ${constructorHead} TRC20Detailed(${solidityString(token.name)}, ${solidityString(token.symbol)}, ${token.decimals}) {
        _mint(${target}, ${token.rawSupply});
    }
}
`;
}

export function makeSources(input) {
  const compilerId = input?.compiler === undefined ? defaultCompiler : String(input.compiler);
  const spec = compilers[compilerId];
  if (!spec) throw new Error(`不支持的编译器版本：${compilerId}。可选 ${Object.keys(compilers).join('、')}。`);
  const runs = input?.optimizerRuns === undefined ? spec.optimizerRuns : input.optimizerRuns;
  if (!Number.isInteger(runs) || runs < optimizerRunsLimit.min || runs > optimizerRunsLimit.max) throw new Error('优化次数需为 0–1000000 的整数。');
  const token = validateToken(input);
  const files = { 'Token.sol': makeTokenSource(token, spec, runs) };
  for (const file of templateFamilies[spec.template].files) files[file] = templateFile(spec.template, file);
  const flattened = [
    `// Flattened for TronScan single-file verification. Compiler ${spec.version}, optimizer runs ${runs}.`,
    ...[
      'ITRC20.sol', 'SafeMath.sol', 'TRC20.sol', 'TRC20Detailed.sol',
    ].map(file => templateFile(spec.template, file).replace(/^pragma solidity[^;]*;\s*$/m, '').replace(/^import[^;]*;\s*$/gm, '').trim()),
    makeTokenSource(token, spec, runs).replace(/^pragma solidity[^;]*;\s*$/m, '').replace(/^import[^;]*;\s*$/gm, '').trim(),
  ].join('\n\n');
  return { compilerId, spec, runs, token, files, flattened };
}

export function compileToken(input) {
  const { compilerId, spec, runs, token, files, flattened } = makeSources(input);
  const solc = loadCompiler(compilerId);
  const standardInput = {
    language: 'Solidity',
    sources: Object.fromEntries(Object.entries(files).map(([file, content]) => [file, { content }])),
    settings: {
      optimizer: { enabled: true, runs },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'metadata'] } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(standardInput)));
  const failures = (output.errors || []).filter(error => error.severity === 'error');
  if (failures.length) throw new Error(failures.map(error => error.formattedMessage).join('\n'));
  const compiled = output.contracts?.['Token.sol']?.Token;
  if (!compiled) throw new Error('编译结果中缺少 Token 合约。');
  const bytecode = compiled.evm.bytecode.object;
  if (!bytecode || !/^[0-9a-f]+$/i.test(bytecode)) throw new Error('编译结果为空或无效。');
  const { recipientHex, ...exported } = token;
  return {
    compiler: { id: compilerId, version: spec.version, sha256: spec.sha256, optimizerRuns: runs, template: spec.template },
    templateFiles: templateFamilies[spec.template].files,
    source: files['Token.sol'],
    sources: files,
    flattened,
    abi: compiled.abi,
    bytecode,
    token: exported,
    sourceSha256: sha256(files['Token.sol']),
    sourcesSha256: Object.fromEntries(Object.entries(files).map(([file, content]) => [file, sha256(content)])),
    flattenedSha256: sha256(flattened),
    bytecodeSha256: sha256(bytecode),
    deployedBytecode: compiled.evm.deployedBytecode.object,
    standardInput,
    metadata: JSON.parse(compiled.metadata),
    warnings: (output.errors || []).filter(error => error.severity === 'warning').map(error => error.formattedMessage),
  };
}