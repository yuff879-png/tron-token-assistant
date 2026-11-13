import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { validateTrc10, trc10Matches, trc10Limits } from '../lib/trc10.mjs';
import { createZip } from '../lib/zip.mjs';

const base = Object.freeze({
  name: 'AuroraToken', abbr: 'AUR', supply: '1000000', precision: 6,
  description: 'A demo asset', url: 'https://example.com',
});
const now = 1794568872828;

test('TRC10 accepts a plain asset and scales the supply by precision', () => {
  const result = validateTrc10(base, { now });
  assert.equal(result.rawSupply, '1000000000000');
  assert.equal(result.name, 'AuroraToken');
  assert.equal(result.precision, 6);
  assert.ok(result.saleStart > now);
  assert.ok(result.saleEnd > result.saleStart);
  assert.equal(validateTrc10({ ...base, precision: 0 }, { now }).rawSupply, '1000000');
});

test('TRC10 rejects names the chain would reject: spaces, non-ASCII, control characters', () => {
  for (const name of ['Aurora Token', '星河', 'AUR\t', '']) {
    assert.throws(() => validateTrc10({ ...base, name }, { now }), undefined, name);
  }
  assert.throws(() => validateTrc10({ ...base, name: 'A'.repeat(33) }, { now }), /32 字节/);
  assert.equal(validateTrc10({ ...base, name: 'A'.repeat(32) }, { now }).name.length, 32);
  for (const abbr of ['AUR A', '星河', '']) assert.throws(() => validateTrc10({ ...base, abbr }, { now }), undefined, abbr);
});

test('TRC10 keeps precision, supply and ratio inside the ranges java-tron enforces', () => {
  for (const precision of [-1, 7, 1.5, '6', null]) {
    assert.throws(() => validateTrc10({ ...base, precision }, { now }), undefined, String(precision));
  }
  for (const supply of ['0', '01', '1.0', '1e6', '-1', '', 1000]) {
    assert.throws(() => validateTrc10({ ...base, supply }, { now }), undefined, String(supply));
  }
  assert.throws(() => validateTrc10({ ...base, supply: '9007199254740992' }, { now }), /上限/);
  assert.equal(validateTrc10({ ...base, supply: '9007199254740991', precision: 0 }, { now }).rawSupply, '9007199254740991');
  for (const trxRatio of [0, -1, 1.5, '1']) assert.throws(() => validateTrc10({ ...base, trxRatio }, { now }), undefined, String(trxRatio));
  for (const tokenRatio of [0, -1, 2.5]) assert.throws(() => validateTrc10({ ...base, tokenRatio }, { now }), undefined, String(tokenRatio));
});

test('TRC10 enforces the required website and bounded sale window', () => {
  assert.throws(() => validateTrc10({ ...base, url: '' }, { now }), /不能为空/);
  assert.throws(() => validateTrc10({ ...base, url: 'example.com' }, { now }), /http/);
  assert.throws(() => validateTrc10({ ...base, url: 'https://example.com/' + 'a'.repeat(240) }, { now }), /256 字节/);
  for (const saleStartMinutes of [0, -5, 1.5]) assert.throws(() => validateTrc10({ ...base, saleStartMinutes }, { now }), undefined, String(saleStartMinutes));
  assert.throws(() => validateTrc10({ ...base, saleDurationMinutes: 0 }, { now }), /认购时长/);
  assert.throws(() => validateTrc10({ ...base, saleDurationMinutes: 43201 }, { now }), /认购时长/);
});

test('TRC10 description is optional but capped at 200 bytes', () => {
  assert.equal(validateTrc10({ ...base, description: '' }, { now }).description, '');
  assert.throws(() => validateTrc10({ ...base, description: 'a'.repeat(201) }, { now }), /200 字节/);
  assert.equal(trc10Limits.descriptionMaxBytes, 200);
  assert.equal(trc10Limits.feeSun, 1024000000);
});

test('TRC10 chain comparison detects mismatched name, abbreviation, supply or precision', () => {
  const expected = validateTrc10(base, { now });
  const chain = {
    id: '1002001', name: Buffer.from(expected.name).toString('hex'), abbr: Buffer.from(expected.abbr).toString('hex'),
    total_supply: Number(expected.rawSupply), precision: expected.precision,
  };
  assert.equal(trc10Matches(chain, expected).matched, true);
  for (const override of [{ name: Buffer.from('Other').toString('hex') }, { abbr: Buffer.from('OTH').toString('hex') }, { total_supply: 1 }, { precision: 0 }]) {
    assert.equal(trc10Matches({ ...chain, ...override }, expected).matched, false, JSON.stringify(override));
  }
  assert.equal(trc10Matches(null, expected).matched, false);
});

test('zip packaging produces a readable archive with the expected entries', () => {
  const entries = [{ name: 'Token.sol', data: 'contract Token {}' }, { name: 'nested/info.txt', data: 'hello' }];
  const buffer = createZip(entries, { date: new Date('2026-11-13T00:00:00Z') });
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  const endOffset = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(endOffset), 0x06054b50);
  assert.equal(buffer.readUInt16LE(endOffset + 10), entries.length);
  // Read back the first local entry and inflate it.
  const nameLength = buffer.readUInt16LE(26);
  const extraLength = buffer.readUInt16LE(28);
  const compressedSize = buffer.readUInt32LE(18);
  const method = buffer.readUInt16LE(8);
  const start = 30 + nameLength + extraLength;
  const body = buffer.subarray(start, start + compressedSize);
  const content = method === 8 ? inflateRawSync(body) : body;
  assert.equal(buffer.subarray(30, 30 + nameLength).toString('utf8'), 'Token.sol');
  assert.equal(content.toString('utf8'), 'contract Token {}');
  assert.throws(() => createZip([]), /为空/);
  assert.throws(() => createZip([{ name: '../escape.txt', data: 'x' }]), /文件名无效/);
});