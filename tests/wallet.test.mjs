import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHost, assertWalletNetwork, assertUnsignedTransaction, assertAssetIssueTransaction, assertSignedTransaction, receiptState, formatWholeSupply, isDefinitiveBroadcastRejection } from '../public/wallet.js';

const ownerHex = `41${'a'.repeat(40)}`;
const txID = 'a'.repeat(64);
const bytecode = 'aabbccdd';
const feeLimit = 1000000000;
const transaction = () => ({ txID, raw_data_hex: 'deadbeef', raw_data: { expiration: Date.now() + 60000, fee_limit: feeLimit, contract: [{ type: 'CreateSmartContract', parameter: { value: { owner_address: ownerHex, new_contract: { origin_address: ownerHex, bytecode, call_value: 0, consume_user_resource_percent: 100, origin_energy_limit: 10000000 } } } }] } });

test('ambiguous and duplicate broadcast results cannot unlock another issuance', () => {
  for (const result of [undefined, {}, { result: true }, { result: false }, { result: false, code: 'DUP_TRANSACTION_ERROR' }, { result: false, code: 'SERVER_BUSY' }, { result: false, code: 'OTHER_ERROR' }]) {
    assert.equal(isDefinitiveBroadcastRejection(result), false);
  }
  for (const code of ['SIGERROR', 'CONTRACT_VALIDATE_ERROR', 'TRANSACTION_EXPIRATION_ERROR']) {
    assert.equal(isDefinitiveBroadcastRejection({ result: false, code }), true);
  }
});

test('wallet node must be exact selected official HTTPS origin', () => {
  assert.equal(normalizeHost('https://nile.trongrid.io/'), 'https://nile.trongrid.io');
  for (const host of ['http://nile.trongrid.io', 'https://nile.trongrid.io.evil.test', 'https://user@nile.trongrid.io', 'https://nile.trongrid.io/path']) {
    assert.throws(() => assertWalletNetwork({ defaultAddress: { base58: 'Texample' }, fullNode: { host } }, { host: 'https://nile.trongrid.io', label: 'Nile' }), /网络不匹配/);
  }
});

test('deployment must contain only the reviewed contract and exact zero-value settings', () => {
  assert.ok(assertUnsignedTransaction(transaction(), { ownerHex, bytecode, feeLimit }));
  const variants = [
    tx => { tx.raw_data.contract.push(structuredClone(tx.raw_data.contract[0])); },
    tx => { tx.raw_data.contract[0].type = 'TransferContract'; },
    tx => { tx.raw_data.contract[0].parameter.value.new_contract.bytecode = 'aabb'; },
    tx => { tx.raw_data.contract[0].parameter.value.owner_address = `41${'b'.repeat(40)}`; },
    tx => { tx.raw_data.contract[0].parameter.value.new_contract.call_value = 1; },
    tx => { tx.raw_data.contract[0].parameter.value.call_token_value = 1; },
    tx => { tx.raw_data.fee_limit += 1; },
    tx => { tx.raw_data.expiration = Date.now() - 1000; },
    tx => { tx.raw_data.contract[0].Permission_id = 2; },
  ];
  for (const mutate of variants) {
    const tx = transaction();
    mutate(tx);
    assert.throws(() => assertUnsignedTransaction(tx, { ownerHex, bytecode, feeLimit }));
  }
});

test('signed transaction cannot mutate the inspected payload', () => {
  const tx = transaction();
  const snapshot = assertUnsignedTransaction(tx, { ownerHex, bytecode, feeLimit });
  const signed = { ...structuredClone(tx), signature: ['a'.repeat(130)] };
  assert.equal(assertSignedTransaction(signed, snapshot), signed);
  signed.raw_data.fee_limit += 1;
  assert.throws(() => assertSignedTransaction(signed, snapshot), /交易内容/);
  const hexChanged = { ...structuredClone(tx), signature: ['a'.repeat(130)], raw_data_hex: 'badc0de' };
  assert.throws(() => assertSignedTransaction(hexChanged, snapshot), /交易内容/);
  const noSignature = structuredClone(tx);
  assert.throws(() => assertSignedTransaction(noSignature, snapshot), /有效签名/);
});

test('only explicit chain success is success and failed result wins contradictions', () => {
  assert.equal(receiptState({}), 'pending');
  assert.equal(receiptState({ id: txID }), 'pending');
  assert.equal(receiptState({ id: txID, receipt: { result: 'SUCCESS' } }), 'success');
  assert.equal(receiptState({ id: txID, receipt: { result: 'OUT_OF_ENERGY' } }), 'failed');
  assert.equal(receiptState({ id: txID, result: 'FAILED', receipt: { result: 'SUCCESS' } }), 'failed');
});

test('supply preview retains integer precision beyond JavaScript Number range', () => {
  assert.equal(formatWholeSupply('123456789012345678901234567890'), '123,456,789,012,345,678,901,234,567,890');
  assert.equal(formatWholeSupply('1e12'), '—');
});

const issueExpected = Object.freeze({
  nameHex: Buffer.from('AuroraToken').toString('hex'),
  abbrHex: Buffer.from('AUR').toString('hex'),
  totalSupply: 1000000000000, precision: 6, trxNum: 1, tokenNum: 1,
  startTime: 1794568872828, endTime: 1794568932828,
});
const issueTransaction = () => ({
  txID, raw_data_hex: 'deadbeef',
  raw_data: {
    expiration: Date.now() + 60000,
    contract: [{
      type: 'AssetIssueContract',
      parameter: {
        value: {
          owner_address: ownerHex, name: issueExpected.nameHex, abbr: issueExpected.abbrHex,
          total_supply: issueExpected.totalSupply, precision: 6, trx_num: 1, num: 1,
          start_time: issueExpected.startTime, end_time: issueExpected.endTime,
        },
      },
    }],
  },
});

test('TRC10 issuance must contain exactly the reviewed asset fields', () => {
  assert.ok(assertAssetIssueTransaction(issueTransaction(), { ownerHex, expected: issueExpected }));
  const variants = [
    tx => { tx.raw_data.contract[0].type = 'CreateSmartContract'; },
    tx => { tx.raw_data.contract.push(structuredClone(tx.raw_data.contract[0])); },
    tx => { tx.raw_data.contract[0].parameter.value.owner_address = `41${'b'.repeat(40)}`; },
    tx => { tx.raw_data.contract[0].parameter.value.name = Buffer.from('Other').toString('hex'); },
    tx => { tx.raw_data.contract[0].parameter.value.abbr = Buffer.from('OTH').toString('hex'); },
    tx => { tx.raw_data.contract[0].parameter.value.total_supply += 1; },
    tx => { tx.raw_data.contract[0].parameter.value.precision = 0; },
    tx => { tx.raw_data.contract[0].parameter.value.trx_num = 2; },
    tx => { tx.raw_data.contract[0].parameter.value.num = 2; },
    tx => { tx.raw_data.contract[0].parameter.value.start_time += 1000; },
    tx => { tx.raw_data.contract[0].parameter.value.end_time += 1000; },
    tx => { tx.raw_data.expiration = Date.now() - 1000; },
    tx => { tx.raw_data.contract[0].Permission_id = 2; },
  ];
  for (const mutate of variants) {
    const tx = issueTransaction();
    mutate(tx);
    assert.throws(() => assertAssetIssueTransaction(tx, { ownerHex, expected: issueExpected }));
  }
  const missingPrecision = issueTransaction();
  delete missingPrecision.raw_data.contract[0].parameter.value.precision;
  assert.ok(assertAssetIssueTransaction(missingPrecision, { ownerHex, expected: { ...issueExpected, precision: 0 } }));
});
