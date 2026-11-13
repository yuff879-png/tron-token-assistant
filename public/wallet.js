export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function normalizeHost(host) {
  try {
    const url = new URL(host);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return null;
    return url.origin;
  } catch { return null; }
}

export function assertWalletNetwork(tronWeb, network) {
  if (!tronWeb?.defaultAddress?.base58) throw new Error('请先连接并解锁 TronLink 钱包。');
  const actual = normalizeHost(tronWeb.fullNode?.host);
  const expected = normalizeHost(network?.host);
  if (!actual || !expected || actual !== expected) throw new Error(`钱包网络不匹配。请在 TronLink 中切换到 ${network?.label || '所选网络'}，使用官方节点 ${network?.host || ''}。`);
  if (tronWeb.solidityNode?.host && normalizeHost(tronWeb.solidityNode.host) !== expected) throw new Error('钱包确认节点与所选网络不匹配，请重新选择官方节点。');
  return tronWeb.defaultAddress.base58;
}

export function assertUnsignedTransaction(transaction, { ownerHex, bytecode, feeLimit }) {
  if (!transaction || !/^[a-f\d]{64}$/i.test(transaction.txID || '') || !transaction.raw_data) throw new Error('钱包返回的部署交易不完整，已停止签名。');
  const contracts = transaction.raw_data.contract;
  if (!Array.isArray(contracts) || contracts.length !== 1 || contracts[0].type !== 'CreateSmartContract') throw new Error('交易不是单一合约部署，已停止签名。');
  const value = contracts[0].parameter?.value;
  const contract = value?.new_contract;
  const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  if (!sameHex(value?.owner_address, ownerHex) || !sameHex(contract?.origin_address, ownerHex)) throw new Error('交易发行地址与连接的钱包不同，已停止签名。');
  if (!sameHex(contract?.bytecode?.replace(/^0x/, ''), bytecode.replace(/^0x/, ''))) throw new Error('交易字节码与预览合约不同，已停止签名。');
  if (Number(transaction.raw_data.fee_limit) !== feeLimit || Number(contract?.call_value || 0) !== 0 || Number(value.call_token_value || 0) !== 0 || Number(value.token_id || 0) !== 0) throw new Error('交易金额或费用上限不符合预览，已停止签名。');
  if (Number(contract.consume_user_resource_percent) !== 100 || Number(contract.origin_energy_limit) !== 10000000) throw new Error('交易资源设置发生变化，已停止签名。');
  if (Number(value.Permission_id || 0) !== 0 || Number(contracts[0].Permission_id || 0) !== 0) throw new Error('此工具仅支持钱包默认账户权限。');
  if (!Number.isSafeInteger(transaction.raw_data.expiration) || transaction.raw_data.expiration <= Date.now()) throw new Error('部署交易已过期，请重新生成。');
  return { txID: transaction.txID, raw_data: canonical(transaction.raw_data), raw_data_hex: transaction.raw_data_hex };
}

// TRC10 is a native asset issue, so the check is on the asset fields rather than bytecode.
export function assertAssetIssueTransaction(transaction, { ownerHex, expected }) {
  if (!transaction || !/^[a-f\d]{64}$/i.test(transaction.txID || '') || !transaction.raw_data) throw new Error('钱包返回的发行交易不完整，已停止签名。');
  const contracts = transaction.raw_data.contract;
  if (!Array.isArray(contracts) || contracts.length !== 1 || contracts[0].type !== 'AssetIssueContract') throw new Error('交易不是单一的 TRC10 发行，已停止签名。');
  const value = contracts[0].parameter?.value || {};
  const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  if (!sameHex(value.owner_address, ownerHex)) throw new Error('交易发行地址与连接的钱包不同，已停止签名。');
  if (!sameHex(value.name, expected.nameHex) || !sameHex(value.abbr, expected.abbrHex)) throw new Error('交易中的资产名称或简称与预览不同，已停止签名。');
  if (Number(value.total_supply) !== expected.totalSupply) throw new Error('交易中的发行总量与预览不同，已停止签名。');
  if (Number(value.precision || 0) !== expected.precision) throw new Error('交易中的精度与预览不同，已停止签名。');
  if (Number(value.trx_num) !== expected.trxNum || Number(value.num) !== expected.tokenNum) throw new Error('交易中的兑换比例与预览不同，已停止签名。');
  if (Number(value.start_time) !== expected.startTime || Number(value.end_time) !== expected.endTime) throw new Error('交易中的认购时间与预览不同，已停止签名。');
  if (Number(value.Permission_id || 0) !== 0 || Number(contracts[0].Permission_id || 0) !== 0) throw new Error('此工具仅支持钱包默认账户权限。');
  if (!Number.isSafeInteger(transaction.raw_data.expiration) || transaction.raw_data.expiration <= Date.now()) throw new Error('发行交易已过期，请重新生成。');
  return { txID: transaction.txID, raw_data: canonical(transaction.raw_data), raw_data_hex: transaction.raw_data_hex };
}

export function assertSignedTransaction(signed, snapshot) {
  if (!signed || signed.txID !== snapshot.txID || canonical(signed.raw_data) !== snapshot.raw_data || signed.raw_data_hex !== snapshot.raw_data_hex) throw new Error('签名后的交易内容与原始预览不同，已停止广播。');
  if (!Array.isArray(signed.signature) || !signed.signature.length || !signed.signature.every(s => typeof s === 'string' && /^[a-f\d]{130}$/i.test(s))) throw new Error('钱包未返回有效签名，未广播交易。');
  return signed;
}

export function formatWholeSupply(value) {
  return /^[1-9][0-9]*$/.test(value) ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '—';
}

export function receiptState(info) {
  if (!info?.id) return 'pending';
  if (info.result === 'FAILED') return 'failed';
  if (info.receipt?.result === 'SUCCESS') return 'success';
  if (info.receipt?.result || info.result === 'FAILED' || info.resMessage) return 'failed';
  return 'pending';
}

export function isDefinitiveBroadcastRejection(result) {
  return result?.result === false && ['SIGERROR', 'CONTRACT_VALIDATE_ERROR', 'TOO_BIG_TRANSACTION_ERROR', 'TRANSACTION_EXPIRATION_ERROR', 'TAPOS_ERROR'].includes(result.code);
}