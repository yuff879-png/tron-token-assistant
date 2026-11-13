// TRC10 is a TRON native asset (AssetIssueContract): no Solidity contract exists,
// so the rules below mirror java-tron's AssetIssueActuator validation.

const MAX_SAFE = Number.MAX_SAFE_INTEGER; // JSON numbers must stay exact for total_supply
const PRINTABLE = /^[\x21-\x7e]+$/; // java-tron validReadableBytes: 0x21..0x7e only
const assetIssueFeeSun = 1024000000; // getAssetIssueFee default, shown before the node answers

export const trc10Limits = Object.freeze({
  nameMaxBytes: 32,
  abbrMaxBytes: 32,
  descriptionMaxBytes: 200,
  urlMaxBytes: 256,
  precisionMax: 6,
  totalSupplyMax: MAX_SAFE,
  feeSun: assetIssueFeeSun,
});

export function validateTrc10(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('缺少 TRC10 参数。');
  const text = (value, label, maxBytes, { required = true, printable = true } = {}) => {
    const raw = typeof value === 'string' ? value : '';
    if (raw !== raw.trim()) throw new Error(`${label}不能包含首尾空格，链上只接受可见字符。`);
    if (!raw) {
      if (required) throw new Error(`${label}不能为空。`);
      return '';
    }
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new Error(`${label}最多 ${maxBytes} 字节。`);
    if (printable && !PRINTABLE.test(raw)) throw new Error(`${label}只能是可见 ASCII 字符（不能含空格或中文）。TRC10 是原生资产，名称限制与 TRC20 不同。`);
    return raw;
  };

  const name = text(input.name, 'TRC10 名称', trc10Limits.nameMaxBytes);
  const abbr = text(input.abbr ?? input.symbol, 'TRC10 简称', trc10Limits.abbrMaxBytes);
  const description = text(input.description, '描述', trc10Limits.descriptionMaxBytes, { required: false, printable: false });
  const url = text(input.url, '官网地址', trc10Limits.urlMaxBytes, { required: true, printable: false });
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('官网地址需以 http:// 或 https:// 开头。');

  if (typeof input.supply !== 'string' || !/^[1-9]\d{0,15}$/.test(input.supply)) throw new Error('发行总量需为正整数，请勿使用小数或科学计数法。');
  const precision = input.precision === undefined ? 0 : input.precision;
  if (!Number.isInteger(precision) || precision < 0 || precision > trc10Limits.precisionMax) throw new Error('TRC10 精度需为 0–6 的整数。');
  const rawSupply = BigInt(input.supply) * 10n ** BigInt(precision);
  if (rawSupply > BigInt(MAX_SAFE)) throw new Error('TRC10 总量超出可精确表示的上限，请降低数量或精度。');

  const trxRatio = input.trxRatio === undefined ? 1 : input.trxRatio;
  const tokenRatio = input.tokenRatio === undefined ? 1 : input.tokenRatio;
  for (const [value, label] of [[trxRatio, 'TRX 份数'], [tokenRatio, '代币份数']]) {
    if (!Number.isInteger(value) || value < 1) throw new Error(`${label}需为大于 0 的整数。`);
  }

  const startMinutes = input.saleStartMinutes === undefined ? 10 : input.saleStartMinutes;
  const durationMinutes = input.saleDurationMinutes === undefined ? 1 : input.saleDurationMinutes;
  for (const [value, label] of [[startMinutes, '认购开始（分钟）'], [durationMinutes, '认购时长（分钟）']]) {
    if (!Number.isInteger(value) || value < 1 || value > 60 * 24 * 30) throw new Error(`${label}需为 1–43200 的整数。`);
  }
  const saleStart = now + startMinutes * 60000; // milliseconds, matching the protobuf field
  const saleEnd = saleStart + durationMinutes * 60000;

  return {
    name, abbr, description, url,
    supply: input.supply,
    precision,
    rawSupply: rawSupply.toString(),
    trxRatio, tokenRatio,
    saleStart, saleEnd,
    saleStartText: new Date(saleStart).toISOString(),
    saleEndText: new Date(saleEnd).toISOString(),
  };
}

// The node reports total_supply as a JSON number, so everything stays inside the safe range.
export function trc10Matches(asset, expected) {
  if (!asset || typeof asset !== 'object') return { matched: false, reason: '节点未返回资产信息' };
  const hexToString = value => (typeof value === 'string' ? Buffer.from(value, 'hex').toString('utf8') : '');
  const checks = {
    name: hexToString(asset.name) === expected.name,
    abbr: hexToString(asset.abbr) === expected.abbr,
    totalSupply: Number(asset.total_supply) === Number(expected.rawSupply),
    precision: Number(asset.precision || 0) === expected.precision,
  };
  const matched = Object.values(checks).every(Boolean);
  return { matched, checks, id: String(asset.id || ''), ownerAddress: asset.owner_address || '' };
}