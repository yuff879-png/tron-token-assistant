import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compileToken, compilers, defaultCompiler, decodeAddress, makeSources, validateToken } from '../lib/compiler.mjs';

const recipient = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const input = Object.freeze({ name: 'Example Token', symbol: 'EXM', supply: '1000000', decimals: 6, recipient });
const maxUint256 = (1n << 256n) - 1n;
const require = createRequire(import.meta.url);
const versions = Object.keys(compilers);
const templateFiles = ['Token.sol', 'ITRC20.sol', 'SafeMath.sol', 'TRC20.sol', 'TRC20Detailed.sol'];

test('supply arithmetic remains exact beyond JavaScript safe integers', () => {
  const token = validateToken({ ...input, supply: '9007199254740993', decimals: 18 });
  assert.equal(token.rawSupply, '9007199254740993000000000000000000');
  assert.equal(validateToken({ ...input, supply: '1', decimals: 0 }).rawSupply, '1');
});

test('uint256 boundaries apply after scaling by decimals', () => {
  assert.equal(validateToken({ ...input, supply: maxUint256.toString(), decimals: 0 }).rawSupply, maxUint256.toString());
  assert.throws(() => validateToken({ ...input, supply: (maxUint256 + 1n).toString(), decimals: 0 }), /uint256/);
  const maximumWholeTokens = maxUint256 / 10n ** 18n;
  assert.equal(validateToken({ ...input, supply: maximumWholeTokens.toString(), decimals: 18 }).rawSupply, (maximumWholeTokens * 10n ** 18n).toString());
  assert.throws(() => validateToken({ ...input, supply: (maximumWholeTokens + 1n).toString(), decimals: 18 }), /uint256/);
});

test('ambiguous numbers, bad decimals, invalid text and invalid input shapes are rejected', () => {
  for (const supply of ['0', '-1', '01', '1.0', '1e6', ' 1', '1 ', '', '1,000', 1000, null]) {
    assert.throws(() => validateToken({ ...input, supply }), undefined, String(supply));
  }
  for (const decimals of [-1, 19, 1.5, '6', null, NaN]) {
    assert.throws(() => validateToken({ ...input, decimals }), undefined, String(decimals));
  }
  for (const override of [{ name: '' }, { name: '中'.repeat(22) }, { name: 'A\u0000B' }, { symbol: 'EX M' }, { symbol: '../bad' }, { symbol: 'A'.repeat(17) }]) {
    assert.throws(() => validateToken({ ...input, ...override }));
  }
  for (const invalid of [undefined, null, [], 'token', 123]) assert.throws(() => validateToken(invalid));
});

test('TRON addresses require the network prefix, Base58Check checksum and nonzero recipient', () => {
  assert.equal(decodeAddress(recipient), '5cbdd86a2fa8dc4bddd8a8f69dba48572eec07fb');
  assert.equal(validateToken({ ...input, recipient: ` ${recipient} ` }).recipient, recipient);
  for (const address of ['', '0x5cbdd86a2fa8dc4bddd8a8f69dba48572eec07fb', recipient.slice(0, -1) + '9', 'T0' + recipient.slice(2), '1' + recipient.slice(1), null]) {
    assert.throws(() => decodeAddress(address), undefined, String(address));
  }
  assert.throws(() => validateToken({ ...input, recipient: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb' }), /零地址/);
});

test('every TRON compiler builds the five-file template deterministically', () => {
  for (const id of versions) {
    const first = compileToken({ ...input, compiler: id });
    const second = compileToken({ ...input, compiler: id });
    assert.deepEqual(second, first, id);
    assert.equal(first.compiler.id, id);
    assert.equal(first.compiler.version, compilers[id].version);
    assert.deepEqual(Object.keys(first.sources).sort(), [...templateFiles].sort(), id);
    assert.equal(first.sources['Token.sol'], first.source);
    assert.equal(first.sourceSha256, createHash('sha256').update(first.source).digest('hex'));
    assert.equal(first.bytecodeSha256, createHash('sha256').update(first.bytecode).digest('hex'));
    assert.match(first.bytecode, /^[0-9a-f]+$/);
    assert.ok(first.bytecode.length > 1000, id);
    assert.equal(first.warnings.length, 0, `${id}: ${first.warnings[0] || ''}`);
    assert.deepEqual(first.standardInput.settings.optimizer, { enabled: true, runs: compilers[id].optimizerRuns });
    assert.match(first.source, new RegExp(`TRON Solidity ${compilers[id].version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.match(first.sources['TRC20.sol'], /contract TRC20 is ITRC20/);
    assert.doesNotMatch(first.flattened, /^\s*import\s/m);
    assert.deepEqual(first.abi.filter(entry => entry.type === 'function').map(entry => entry.name).sort(), [
      'allowance', 'approve', 'balanceOf', 'decimals', 'decreaseAllowance', 'increaseAllowance',
      'name', 'symbol', 'totalSupply', 'transfer', 'transferFrom',
    ], id);
    assert.equal(first.abi.find(entry => entry.type === 'constructor').inputs.length, 0, id);
    assert.equal(first.abi.some(entry => ['fallback', 'receive'].includes(entry.type)), false, id);
  }
});

test('compiled bytecode is reproducible with the same pinned compiler', () => {
  for (const id of versions) {
    const result = compileToken({ ...input, compiler: id });
    const solc = require('solc/wrapper')(require(fileURLToPath(new URL(`../vendor/${compilers[id].file}`, import.meta.url))));
    const standalone = JSON.parse(solc.compile(JSON.stringify(result.standardInput)));
    assert.deepEqual((standalone.errors || []).filter(error => error.severity === 'error'), [], id);
    assert.equal(standalone.contracts['Token.sol'].Token.evm.bytecode.object, result.bytecode, id);
  }
});

test('compiler and optimizer choices are validated and reflected in the sources', () => {
  assert.equal(makeSources(input).compilerId, defaultCompiler);
  assert.equal(defaultCompiler, '0.5.10');
  assert.throws(() => compileToken({ ...input, compiler: '0.4.25' }), /不支持的编译器版本/);
  assert.throws(() => compileToken({ ...input, optimizerRuns: -1 }), /优化次数/);
  assert.throws(() => compileToken({ ...input, optimizerRuns: 1.5 }), /优化次数/);
  const runsZero = compileToken({ ...input, compiler: '0.8.20', optimizerRuns: 0 });
  assert.deepEqual(runsZero.standardInput.settings.optimizer, { enabled: true, runs: 0 });
  assert.match(runsZero.source, /runs = 0/);
  assert.notEqual(compileToken({ ...input, compiler: '0.8.20', optimizerRuns: 200 }).bytecode, runsZero.bytecode);
});

test('hostile token names remain literal data and cannot add contract methods or imports', () => {
  const hostileName = '\"); } function mint() external {} /*';
  for (const id of ['0.5.10', '0.8.20']) {
    const result = compileToken({ ...input, name: hostileName, compiler: id, source: 'import "/server.mjs";' });
    assert.equal(result.token.name, hostileName, id);
    // The name is emitted as an escaped string literal, so quotes cannot close it early.
    assert.equal(result.source.includes(hostileName.replace(/"/g, '\\"')), true, id);
    assert.equal(result.source.includes(`constructor () TRC20Detailed("${hostileName}"`), false, id);
    assert.equal(result.abi.some(entry => entry.name === 'mint'), false, id);
    for (const line of result.source.match(/^\s*import[^;]*;/gm) || []) assert.match(line, /import "\.\/[A-Za-z0-9]+\.sol";/, id);
  }
  // Non-ASCII names cannot be escaped into a literal and are emitted as UTF-8 hex instead.
  const unicode = compileToken({ ...input, name: '测试🚀', compiler: '0.5.10' });
  assert.equal(unicode.token.name, '测试🚀');
  assert.equal(unicode.source.includes(Buffer.from('测试🚀', 'utf8').toString('hex')), true);
});

test('non-ASCII names compile on every version and stay readable on chain', () => {
  for (const id of versions) {
    const result = compileToken({ ...input, name: '测试🚀 Token', compiler: id });
    assert.equal(result.token.name, '测试🚀 Token', id);
    assert.equal(result.source.includes(Buffer.from('测试🚀 Token', 'utf8').toString('hex')), true, id);
    assert.ok(result.bytecode.length > 1000, id);
  }
});

test('max uint256 compiles as a fixed initial supply without a constructor parameter', () => {
  const result = compileToken({ ...input, supply: maxUint256.toString(), decimals: 0, compiler: '0.5.10' });
  assert.equal(result.token.rawSupply, maxUint256.toString());
  assert.equal(result.abi.find(entry => entry.type === 'constructor').inputs.length, 0);
  assert.ok(result.bytecode.length > 1000);
});