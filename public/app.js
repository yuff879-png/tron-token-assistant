import { assertWalletNetwork, assertUnsignedTransaction, assertAssetIssueTransaction, assertSignedTransaction, formatWholeSupply, receiptState, isDefinitiveBroadcastRejection } from './wallet.js';

const $ = id => document.getElementById(id);
const form = $('token-form');
const state = { config: null, mode: 'trc20', artifact: null, draft: null, wallet: '', busy: false, pending: null, interval: null };
const network = () => state.config?.networks[$('network').value];
const fields = ['token-name', 'token-symbol', 'token-supply', 'token-decimals', 'token-recipient', 'compiler', 'optimizer-runs', 'trc10-name', 'trc10-abbr', 'trc10-supply', 'trc10-precision', 'trc10-description', 'trc10-url', 'trc10-trx-ratio', 'trc10-token-ratio', 'trc10-start', 'trc10-duration', 'network', 'fee-limit'];

async function api(path, options) {
  const response = await fetch(path, options);
  let body;
  try { body = await response.json(); } catch { throw new Error('本地服务没有返回有效结果，请检查启动窗口。'); }
  if (!response.ok || body.error) throw new Error(body.error || `请求失败（${response.status}）`);
  return body;
}

function message(text, type = '') {
  $('message').textContent = text;
  $('message').className = `message ${type}`;
  $('message').hidden = !text;
}

function errorText(error) {
  const text = typeof error === 'string' ? error : error?.message || error?.error || '操作失败，请重试。';
  return /rejected|cancelled|canceled|declined|denied|拒绝|取消/i.test(text) ? '你取消了钱包请求；如果交易尚未广播，不会发行代币。' : text;
}

const hexOf = value => Array.from(new TextEncoder().encode(String(value ?? ''))).map(byte => byte.toString(16).padStart(2, '0')).join('');

function setBusy(busy, label = '') {
  state.busy = busy;
  fields.forEach(id => { const element = $(id); if (element) element.disabled = busy || !!state.pending; });
  syncModeDisabled();
  $('compile-button').disabled = busy || !!state.pending || !state.config;
  $('connect-wallet').disabled = busy;
  $('deploy-button').disabled = busy || !!state.pending || !(state.artifact || state.draft);
  $('refresh-resources').disabled = busy;
  $('mainnet-check').disabled = busy;
  $('confirm-symbol').disabled = busy;
  $('compile-button').textContent = busy && label ? label : actionLabel();
}

function actionLabel() {
  if (state.mode === 'trc10') return '检查 TRC10 参数 →';
  return '生成并预览合约 →';
}

// Required fields inside the hidden section would still block native form validation,
// so the inactive section is disabled whenever the standard changes.
function syncModeDisabled() {
  const isTrc10 = state.mode === 'trc10';
  const active = isTrc10 ? $('trc10-fields') : $('trc20-fields');
  const inactive = isTrc10 ? $('trc20-fields') : $('trc10-fields');
  for (const element of inactive.querySelectorAll('input,select')) element.disabled = true;
  for (const element of active.querySelectorAll('input,select')) element.disabled = state.busy || !!state.pending;
}

function setStep(index) {
  [1, 2, 3].forEach(i => { $(`step-${i}`).className = i === index ? 'current' : i < index ? 'done' : ''; });
}

function trc20Input() {
  return {
    name: $('token-name').value.trim(),
    symbol: $('token-symbol').value.trim(),
    supply: $('token-supply').value.trim(),
    decimals: Number($('token-decimals').value),
    recipient: $('token-recipient').value.trim() || state.wallet,
    compiler: $('compiler').value,
    optimizerRuns: Number($('optimizer-runs').value),
  };
}

function trc10Input() {
  return {
    name: $('trc10-name').value.trim(),
    abbr: $('trc10-abbr').value.trim(),
    supply: $('trc10-supply').value.trim(),
    precision: Number($('trc10-precision').value),
    description: $('trc10-description').value.trim(),
    url: $('trc10-url').value.trim(),
    trxRatio: Number($('trc10-trx-ratio').value),
    tokenRatio: Number($('trc10-token-ratio').value),
    saleStartMinutes: Number($('trc10-start').value),
    saleDurationMinutes: Number($('trc10-duration').value),
  };
}

function inputSignature() {
  return state.mode === 'trc20' ? JSON.stringify(trc20Input()) : JSON.stringify(trc10Input());
}

function feeLimit() {
  const trx = Number($('fee-limit').value);
  if (!Number.isInteger(trx) || trx < 10 || trx > 15000) throw new Error('能量费用上限需为 10–15000 TRX 的整数。');
  return trx * 1000000;
}

function setMode(mode) {
  if (state.busy || state.pending) return;
  state.mode = mode;
  state.artifact = null;
  state.draft = null;
  const isTrc10 = mode === 'trc10';
  $('trc20-fields').hidden = isTrc10;
  $('trc10-fields').hidden = !isTrc10;
  $('mode-trc20').classList.toggle('active', !isTrc10);
  $('mode-trc10').classList.toggle('active', isTrc10);
  $('mode-trc20').setAttribute('aria-selected', String(!isTrc10));
  $('mode-trc10').setAttribute('aria-selected', String(isTrc10));
  $('summary-standard').textContent = isTrc10 ? 'TRC10' : 'TRC20';
  $('summary-mode').textContent = isTrc10 ? '原生资产 · 一次性发行' : '一次性发行';
  $('summary-owner').textContent = isTrc10 ? '无管理员（链上原生资产）' : '无管理员';
  $('summary-foot').textContent = isTrc10
    ? 'TRC10 是 TRON 原生资产，没有合约地址，也不需要源码验证；发行后以资产 ID 识别。'
    : '普通固定供应量代币。发行不代表已上架交易所，也不会自动产生价格或流动性。';
  $('page-subtitle').textContent = isTrc10 ? '填写原生资产参数，由钱包确认发行；没有合约，也不需要编译。' : '设置代币参数，预览合约，再由你的钱包确认发行。';
  $('form-hint').textContent = isTrc10 ? 'TRC10 名称只能是可见英文、数字与符号，发行后不可修改。' : '名称与供应量在发行后固定。';
  $('network-hint').textContent = isTrc10 ? 'TRC10 发行费固定，测试网也会消耗少量 TRX。' : '建议先在测试网完整演练一次。';
  $('local-hint').textContent = isTrc10 ? '◉ 原生资产 · 不需要编译' : '◉ 源码在本地生成、编译';
  $('fee-limit-field').hidden = isTrc10;
  $('resource-hint').textContent = isTrc10 ? 'TRC10 发行会一次性燃烧固定发行费，另计带宽。' : '部署消耗能量和带宽。可用资源不足时燃烧 TRX，实际费用以链上回执为准。';
  $('resource-note').textContent = isTrc10 ? '测试网同样按链上规则收取发行费。' : '能量费用上限不涵盖所有可能的带宽费用。';
  $('compile-button').textContent = actionLabel();
  $('preview-panel').hidden = true;
  syncModeDisabled();
  updateSummary();
  updateNetwork();
  setStep(1);
}

function updateSummary() {
  if (state.mode === 'trc10') {
    $('summary-name').textContent = $('trc10-name').value.trim() || '你的新资产';
    $('summary-symbol').textContent = $('trc10-abbr').value.trim() || 'ASSET';
    $('summary-supply').textContent = formatWholeSupply($('trc10-supply').value.trim());
    $('precision-preview').textContent = formatWholeSupply(`1${'0'.repeat(Number($('token-decimals').value))}`);
    return;
  }
  $('summary-name').textContent = $('token-name').value.trim() || '你的新代币';
  $('summary-symbol').textContent = $('token-symbol').value.trim() || 'TOKEN';
  $('summary-supply').textContent = formatWholeSupply($('token-supply').value.trim());
  $('precision-preview').textContent = formatWholeSupply(`1${'0'.repeat(Number($('token-decimals').value))}`);
}

function updateNetwork() {
  const isMainnet = $('network').value === 'mainnet';
  const isTrc10 = state.mode === 'trc10';
  $('network-note').classList.toggle('mainnet', isMainnet);
  $('network-note').querySelector('strong').textContent = network()?.label || 'Nile 测试网';
  $('network-note').querySelector('p').textContent = isMainnet
    ? '主网发行会消耗真实 TRX；请先在测试网核验名称、数量和接收地址。'
    : '测试代币没有真实资产价值；测试网 TRX 可通过水龙头领取。';
  const fee = state.config?.trc10Limits?.feeSun ? (state.config.trc10Limits.feeSun / 1000000).toLocaleString() : '1024';
  $('resource-details').textContent = isTrc10
    ? `TRC10 发行费约 ${fee} TRX（链上参数，按节点实时为准）。连接钱包后可查询余额。`
    : '连接钱包后可查询余额与网络费率。';
}

function invalidatePreview() {
  if (state.busy || state.pending) return;
  state.artifact = null;
  state.draft = null;
  $('preview-panel').hidden = true;
  $('mainnet-check').checked = false;
  $('confirm-symbol').value = '';
  setStep(1);
}

function walletWeb() {
  const web = window.tronLink?.tronWeb || window.tron?.tronWeb || window.tronWeb;
  if (!web?.defaultAddress?.base58) throw new Error('未检测到已连接的钱包。请使用安装了 TronLink 的 Chrome / Edge，解锁钱包后点击“连接 TronLink”。');
  return web;
}

function showWallet(address) {
  state.wallet = address;
  $('connect-wallet').textContent = `${address.slice(0, 6)}…${address.slice(-5)} ↗`;
  $('wallet-details').hidden = false;
  $('wallet-address').textContent = address;
  const host = (window.tronLink?.tronWeb || window.tron?.tronWeb || window.tronWeb)?.fullNode?.host;
  const match = Object.values(state.config.networks).find(item => item.host === host?.replace(/\/$/, ''));
  $('wallet-network').textContent = match ? `钱包网络：${match.label}` : `钱包节点：${host || '未知'}`;
}

async function connectWallet() {
  if (state.busy) return;
  setBusy(true);
  try {
    const modern = typeof window.tron?.request === 'function';
    const provider = modern ? window.tron : window.tronLink;
    if (typeof provider?.request !== 'function') throw new Error('当前浏览器没有可用的 TronLink 插件。请在 Chrome / Edge 安装官方 TronLink，再打开本工具地址。不要向任何页面提供助记词或私钥。');
    const result = await provider.request({ method: modern ? 'eth_requestAccounts' : 'tron_requestAccounts' });
    if (result?.code && result.code !== 200) throw new Error(result.message || '钱包连接未获授权。');
    const web = walletWeb();
    showWallet(web.defaultAddress.base58);
    assertWalletNetwork(web, network());
    message(state.pending ? `钱包已连接到 ${network().label}。可以查询已记录交易的链上状态。` : `钱包已连接。当前选择 ${network().label}，请继续填写代币参数。`);
  } catch (error) { message(errorText(error), 'error'); }
  finally { setBusy(false); }
}

function detail(container, label, value, href) {
  const row = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  if (href) {
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = value;
    dd.append(link);
  } else dd.textContent = value;
  row.append(dt, dd);
  container.append(row);
  return row;
}

function showFileList(job) {
  const list = $('file-list');
  list.replaceChildren();
  if (!job?.sources) return;
  for (const [name, content] of Object.entries(job.sources)) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = name;
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = content;
    pre.append(code);
    details.append(summary, pre);
    list.append(details);
  }
}

function showPreview(job) {
  const dl = $('review-details');
  dl.replaceChildren();
  if (job.standard === 'TRC10') {
    const token = job.draft;
    $('preview-title').textContent = 'TRC10 参数已准备好';
    $('compile-info').textContent = `TRON 原生资产 · 无合约 · 发行费约 ${(state.config.trc10Limits.feeSun / 1000000).toLocaleString()} TRX`;
    detail(dl, '名称 / 简称', `${token.name} / ${token.abbr}`);
    detail(dl, '发行总量', `${formatWholeSupply(token.supply)}（精度 ${token.precision}，链上 ${Number(token.rawSupply).toLocaleString()} 个最小单位）`);
    detail(dl, '发行网络', network().label);
    detail(dl, '认购窗口', `发行后 ${token.saleStartMinutes} 分钟开始，持续 ${token.saleDurationMinutes} 分钟`);
    detail(dl, '兑换比例', `1 TRX = ${token.tokenRatio / token.trxRatio} 枚（${token.trxRatio} TRX : ${token.tokenRatio} 枚）`);
    detail(dl, '官网 / 描述', `${token.url}${token.description ? ` · ${token.description}` : ''}`);
    detail(dl, '发行费', '由链上参数决定，发行时一次性燃烧；不消耗能量。');
    $('download-source').hidden = true;
    $('download-bundle').hidden = true;
    $('source-code').textContent = 'TRC10 是 TRON 原生资产，没有 Solidity 源代码，也没有合约地址。资产以链上分配的 ID 识别。';
    if ($('file-details')) $('file-details').hidden = true;
  } else {
    const artifact = job.artifact;
    $('preview-title').textContent = '合约已准备好';
    $('compile-info').textContent = `TRON Solidity ${artifact.compiler.version} · 优化 ${artifact.compiler.optimizerRuns} 次 · ${(artifact.bytecode.length / 2).toLocaleString()} 字节部署代码 · ${Object.keys(artifact.sources).length} 个源码文件`;
    detail(dl, '名称 / 符号', `${artifact.token.name} / ${artifact.token.symbol}`);
    detail(dl, '发行总量', `${formatWholeSupply(artifact.token.supply)}（精度 ${artifact.token.decimals}）`);
    detail(dl, '接收地址', artifact.token.recipient);
    detail(dl, '发行网络', network().label);
    detail(dl, '能量费用上限', `${$('fee-limit').value} TRX`);
    detail(dl, '源码 SHA-256', artifact.sourceSha256);
    detail(dl, '合约文件', `${Object.keys(artifact.sources).join('、')}（可整包下载用于验证）`);
    const estimateRow = detail(dl, '费用预估', '连接钱包后，点击“模拟部署费用”。实际费用以链上回执为准。');
    estimateRow.id = 'energy-estimate';
    const estimateButton = document.createElement('button');
    estimateButton.type = 'button';
    estimateButton.className = 'text-button';
    estimateButton.id = 'estimate-energy';
    estimateButton.textContent = '模拟部署费用 ↻';
    estimateButton.addEventListener('click', () => { void simulateEnergy(); });
    estimateRow.querySelector('dd').append(document.createElement('br'), estimateButton);
    $('download-source').hidden = false;
    $('download-bundle').hidden = false;
    $('source-code').textContent = artifact.source;
    if ($('file-details')) $('file-details').hidden = false;
    showFileList(artifact);
  }
  $('mainnet-confirmation').hidden = $('network').value !== 'mainnet';
  $('mainnet-check').checked = false;
  $('confirm-symbol').value = '';
  $('preview-panel').hidden = false;
  setStep(2);
}

async function compile(event) {
  event.preventDefault();
  if (state.busy || state.pending || !state.config) return;
  state.artifact = null;
  state.draft = null;
  $('preview-panel').hidden = true;
  const isTrc10 = state.mode === 'trc10';
  setBusy(true, isTrc10 ? '正在检查参数…' : '正在编译…');
  try {
    if (isTrc10) {
      const input = trc10Input();
      const draft = await api('/api/trc10/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      state.draft = { ...input, ...draft, standard: 'TRC10', selectedNetwork: $('network').value, inputKey: inputSignature() };
      showPreview({ standard: 'TRC10', draft: state.draft });
      message('参数检查通过。请核对名称、总量与网络，再交给钱包确认发行。');
    } else {
      feeLimit();
      const input = trc20Input();
      if (!input.recipient) throw new Error('请填写初始接收地址，或先连接钱包。');
      const artifact = await api('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      state.artifact = { ...artifact, standard: 'TRC20', selectedNetwork: $('network').value, selectedFeeLimit: feeLimit(), inputKey: inputSignature() };
      showPreview({ standard: 'TRC20', artifact: state.artifact });
      message('合约编译成功。请检查网络、供应量和接收地址，再交给钱包确认。');
    }
    $('preview-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { message(errorText(error), 'error'); }
  finally { setBusy(false); }
}

function download(content, filename, type = 'application/json') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function currentMatchesJob(web, signing = true) {
  const job = state.artifact || state.draft;
  if (!job) throw new Error(state.mode === 'trc10' ? '请先检查 TRC10 参数。' : '请先生成并检查合约。');
  if (web !== walletWeb()) throw new Error('钱包连接发生变化，请重新连接并预览。');
  const owner = assertWalletNetwork(web, network());
  if (owner !== state.wallet) throw new Error('钱包账户发生变化，请重新连接并预览。');
  if (job.selectedNetwork !== $('network').value || job.inputKey !== inputSignature()) throw new Error('参数已变化，请重新生成并检查。');
  if (state.mode === 'trc20' && job.selectedFeeLimit !== feeLimit()) throw new Error('参数已变化，请重新生成并检查。');
  const confirmationSymbol = state.mode === 'trc10' ? job.abbr : job.token.symbol;
  if (signing && job.selectedNetwork === 'mainnet' && (!$('mainnet-check').checked || $('confirm-symbol').value !== confirmationSymbol)) throw new Error('主网发行需要勾选确认，并准确输入代币符号。');
  return owner;
}

function savePending() {
  try { localStorage.setItem('tron-token-assistant-pending', JSON.stringify(state.pending)); }
  catch { message('交易已广播。浏览器无法保存交易记录，请先复制交易 ID；刷新页面后需要自行在 TronScan 查询。', 'warning'); }
}

function showTransaction() {
  const tx = state.pending;
  const net = state.config.networks[tx.network];
  const dl = $('transaction-details');
  dl.replaceChildren();
  detail(dl, '交易 ID', tx.txID, `${net.explorer}/#/transaction/${tx.txID}`);
  detail(dl, '网络', net.label);
  detail(dl, '标准', tx.standard === 'TRC10' ? 'TRC10 原生资产' : 'TRC20 合约代币');
  detail(dl, '代币', `${tx.token.name} / ${tx.token.symbol}`);
  if (tx.standard === 'TRC10') detail(dl, '资产 ID', tx.assetId || '发行确认后由链上分配', tx.assetId ? `${net.explorer}/#/token10/${tx.assetId}` : undefined);
  else detail(dl, '接收地址', tx.token.recipient, `${net.explorer}/#/address/${tx.token.recipient}`);
  $('transaction-panel').hidden = false;
  $('preview-panel').hidden = true;
  setStep(3);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('节点模拟超时')), ms); })]).finally(() => clearTimeout(timer));
}

async function simulateEnergy(forDeployment = false) {
  const target = $('energy-estimate')?.querySelector('dd');
  if (!state.artifact || !target || state.pending || (state.busy && !forDeployment)) return null;
  const artifact = state.artifact;
  const button = $('estimate-energy');
  if (button) button.disabled = true;
  try {
    const web = walletWeb();
    const owner = currentMatchesJob(web, false);
    if (typeof web.transactionBuilder.deployConstantContract !== 'function') throw new Error('当前钱包版本不支持部署能量模拟');
    const [estimate, rates] = await withTimeout(Promise.all([
      web.transactionBuilder.deployConstantContract({ input: artifact.bytecode, ownerAddress: owner, callValue: 0 }),
      api(`/api/network?network=${encodeURIComponent($('network').value)}&address=${encodeURIComponent(owner)}`),
    ]), 16000);
    if (state.artifact !== artifact) return null;
    currentMatchesJob(web, false);
    const energy = Number(estimate.energy_required);
    if (!estimate.result?.result || !Number.isSafeInteger(energy) || energy <= 0) throw new Error('节点未返回有效能量估算');
    const price = rates.parameters.find(item => item.key === 'getEnergyFee')?.value;
    if (!Number.isSafeInteger(price) || price < 0) throw new Error('节点未返回能量单价');
    const available = Math.max(0, (rates.resources.EnergyLimit || 0) - (rates.resources.EnergyUsed || 0));
    const burn = Math.max(0, energy - available) * price / 1000000;
    const text = `约 ${energy.toLocaleString()} 能量；按当前可用资源约燃烧 ${burn.toLocaleString(undefined, { maximumFractionDigits: 6 })} TRX，另计带宽。资源与单价变化会影响费用。`;
    target.firstChild.textContent = text;
    artifact.energyEstimate = { energy, energyPriceSun: price, availableEnergy: available, burnTrx: burn, fetchedAt: rates.fetchedAt };
    if (burn > feeLimit() / 1000000) message('预计能量费用高于当前上限。请调整费用上限后重新生成合约。', 'warning');
    return artifact.energyEstimate;
  } catch (error) {
    if (target.firstChild) target.firstChild.textContent = `暂无法预估：${errorText(error)}。这不代表部署免费，实际费用以链上回执为准。`;
    return null;
  } finally { if (button) button.disabled = false; }
}

async function deploy() {
  if (state.busy || state.pending) return;
  setBusy(true);
  try {
    const web = walletWeb();
    const owner = currentMatchesJob(web);
    if (state.mode === 'trc10') await deployTrc10(web, owner);
    else await deployTrc20(web, owner);
  } catch (error) {
    if (state.pending && state.pending.status !== 'rejected') {
      showTransaction();
      message(`广播结果待确认：${errorText(error)}\n请点击“查询交易状态”，不要重复发行。`, 'warning');
      beginPolling();
    } else message(errorText(error), 'error');
  } finally { setBusy(false); }
}

async function deployTrc20(web, owner) {
  const artifact = state.artifact;
  message('正在模拟部署能量。模拟不发送链上交易。');
  const estimate = await simulateEnergy(true);
  if (estimate && estimate.burnTrx > artifact.selectedFeeLimit / 1000000) throw new Error('预计能量费用超过当前上限，请提高费用上限后重新生成合约。');
  currentMatchesJob(web);
  message('正在生成部署交易；请在钱包弹窗中检查网络和费用。');
  const transaction = await web.transactionBuilder.createSmartContract({ abi: artifact.abi, bytecode: artifact.bytecode, feeLimit: artifact.selectedFeeLimit, callValue: 0, userFeePercentage: 100, originEnergyLimit: 10000000, name: 'Token' }, owner);
  const snapshot = assertUnsignedTransaction(transaction, { ownerHex: web.address.toHex(owner), bytecode: artifact.bytecode, feeLimit: artifact.selectedFeeLimit });
  currentMatchesJob(web);
  const signed = await web.trx.sign(transaction);
  assertSignedTransaction(signed, snapshot);
  currentMatchesJob(web);
  state.pending = {
    standard: 'TRC20', txID: signed.txID, network: artifact.selectedNetwork, token: artifact.token,
    sourceSha256: artifact.sourceSha256, bytecodeSha256: artifact.bytecodeSha256, compiler: artifact.compiler,
    deploymentArtifact: artifact, createdAt: new Date().toISOString(), status: 'pending',
  };
  savePending();
  const result = await web.trx.sendRawTransaction(signed);
  showTransaction();
  if (isDefinitiveBroadcastRejection(result)) return rejectTransaction(result);
  if (!result.result) throw new Error(`节点未确认接受广播（${result.code || '未知结果'}）。保留交易 ID 并查询链上状态，避免重复发行。`);
  message('交易已广播。正在查询链上回执，请保留交易 ID，避免重复发行。');
  await checkTransaction();
  beginPolling();
  $('transaction-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function deployTrc10(web, owner) {
  const draft = state.draft;
  if (typeof web.transactionBuilder.createToken !== 'function') throw new Error('当前钱包版本不支持 TRC10 发行，请升级 TronLink。');
  const saleStart = Date.now() + draft.saleStartMinutes * 60000;
  const saleEnd = saleStart + draft.saleDurationMinutes * 60000;
  const totalSupply = Number(draft.rawSupply);
  message('正在生成 TRC10 发行交易；请在钱包弹窗中确认资产信息与发行费。');
  const transaction = await web.transactionBuilder.createToken({
    name: draft.name,
    abbreviation: draft.abbr,
    description: draft.description,
    url: draft.url,
    totalSupply,
    trxRatio: draft.trxRatio,
    tokenRatio: draft.tokenRatio,
    saleStart,
    saleEnd,
    precision: draft.precision,
    freeBandwidth: 0,
    freeBandwidthLimit: 0,
  }, web.address.toHex(owner));
  const snapshot = assertAssetIssueTransaction(transaction, {
    ownerHex: web.address.toHex(owner),
    expected: {
      nameHex: hexOf(draft.name), abbrHex: hexOf(draft.abbr), totalSupply, precision: draft.precision,
      trxNum: draft.trxRatio, tokenNum: draft.tokenRatio, startTime: saleStart, endTime: saleEnd,
    },
  });
  currentMatchesJob(web);
  const signed = await web.trx.sign(transaction);
  assertSignedTransaction(signed, snapshot);
  currentMatchesJob(web);
  state.pending = {
    standard: 'TRC10', txID: signed.txID, network: draft.selectedNetwork,
    token: { name: draft.name, symbol: draft.abbr, supply: draft.supply, decimals: draft.precision, rawSupply: draft.rawSupply, recipient: owner },
    trc10: { name: draft.name, abbr: draft.abbr, rawSupply: draft.rawSupply, precision: draft.precision },
    createdAt: new Date().toISOString(), status: 'pending',
  };
  savePending();
  const result = await web.trx.sendRawTransaction(signed);
  showTransaction();
  if (isDefinitiveBroadcastRejection(result)) return rejectTransaction(result);
  if (!result.result) throw new Error(`节点未确认接受广播（${result.code || '未知结果'}）。保留交易 ID 并查询链上状态，避免重复发行。`);
  message('交易已广播。正在查询链上回执与资产 ID，请保留交易 ID。');
  await checkTransaction();
  beginPolling();
  $('transaction-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function rejectTransaction(result) {
  state.pending.status = 'rejected';
  state.pending.broadcastResult = result;
  savePending();
  $('transaction-title').textContent = '节点拒绝发行交易';
  $('transaction-message').textContent = `节点明确拒绝了本次交易（${result.code}）。请保存交易记录并检查原因，可以重新生成交易。`;
  $('transaction-badge').textContent = '未被接受';
  $('transaction-badge').className = 'transaction-badge failed';
  $('refresh-transaction').hidden = true;
  $('new-token').hidden = false;
  message('节点未接受本次发行，请查看拒绝原因后重试。', 'error');
}

async function checkTransaction() {
  if (!state.pending || !['pending', 'deployed'].includes(state.pending.status)) return;
  $('refresh-transaction').disabled = true;
  try {
    const web = walletWeb();
    assertWalletNetwork(web, state.config.networks[state.pending.network]);
    const info = await web.trx.getTransactionInfo(state.pending.txID);
    if (info?.id && info.id.toLowerCase() !== state.pending.txID.toLowerCase()) throw new Error('节点返回的交易 ID 不匹配，未确认发行结果。');
    const status = receiptState(info);
    if (status === 'pending') {
      $('transaction-message').textContent = '尚未收到完整链上回执。可稍后重新查询，当前不应重复发行。';
      return;
    }
    showTransaction();
    const dl = $('transaction-details');
    if (status === 'failed') {
      $('transaction-title').textContent = '链上执行失败';
      $('transaction-message').textContent = '失败交易仍可能消耗 TRX。请在 TronScan 查看原因后再决定是否重试。';
      $('transaction-badge').textContent = '执行失败';
      $('transaction-badge').className = 'transaction-badge failed';
      detail(dl, '失败原因', info.receipt?.result || info.result || '请在浏览器查看详细回执');
      state.pending.status = 'failed';
      message('链上执行失败，请先检查回执与费用。', 'error');
    } else if (state.pending.standard === 'TRC10') {
      await verifyTrc10(info);
    } else {
      await verifyTrc20(web, dl, info);
    }
    // verifyTrc10 re-renders the panel once the asset ID is known.
    const currentDl = $('transaction-details');
    if (Number.isFinite(info.fee)) detail(currentDl, '链上费用', `${(info.fee / 1000000).toLocaleString(undefined, { maximumFractionDigits: 6 })} TRX`);
    state.pending.receipt = info;
    savePending();
    const terminal = ['success', 'failed'].includes(state.pending.status);
    $('refresh-transaction').hidden = terminal;
    $('new-token').hidden = !terminal;
    if (terminal) { clearInterval(state.interval); state.interval = null; }
  } catch (error) { $('transaction-message').textContent = `暂时无法确认：${errorText(error)} 请稍后查询，避免重复发行。`; }
  finally { $('refresh-transaction').disabled = false; }
}

async function verifyTrc10(info) {
  const assetId = String(info.assetIssueID || '');
  $('transaction-title').textContent = '资产已发行，正在核对';
  $('transaction-badge').textContent = '待核验';
  $('transaction-badge').className = 'transaction-badge';
  $('transaction-message').textContent = '回执成功。正在按资产 ID 读取链上信息，确认名称与总量。';
  if (!assetId) {
    state.pending.status = 'deployed';
    $('transaction-message').textContent = '回执成功，但节点未返回资产 ID。请到 TronScan 按账户查询资产，确认后再使用。';
    message('尚未拿到资产 ID，请稍后重新查询。', 'warning');
    return;
  }
  state.pending.assetId = assetId;
  showTransaction();
  const dl = $('transaction-details');
  const data = await api(`/api/trc10?network=${encodeURIComponent(state.pending.network)}&id=${encodeURIComponent(assetId)}`);
  const expected = state.pending.trc10;
  const asset = data.asset;
  if (!asset) {
    state.pending.status = 'deployed';
    $('transaction-title').textContent = '资产已发行，等待节点同步';
    $('transaction-badge').textContent = '待核验';
    $('transaction-message').textContent = '回执成功，但节点暂时查不到该资产（通常需要几十秒同步）。请稍后点击“查询交易状态”。';
    state.pending.verification = { checkedAt: new Date().toISOString(), assetId, matched: false, pending: true };
    message('资产 ID 已拿到，稍后再查询以完成核验。', 'warning');
    return;
  }
  const matched = asset.name === expected.name && asset.abbr === expected.abbr
    && Number(asset.totalSupply) === Number(expected.rawSupply) && Number(asset.precision) === Number(expected.precision);
  state.pending.verification = { checkedAt: new Date().toISOString(), assetId, matched, asset };
  if (matched) {
    state.pending.status = 'success';
    $('transaction-title').textContent = 'TRC10 发行成功';
    $('transaction-badge').textContent = '已核验';
    $('transaction-badge').className = 'transaction-badge success';
    $('transaction-message').textContent = '发行回执成功；名称、简称、精度和总量已与链上资产信息核对一致。';
    detail(dl, '资产核验', '名称 / 简称 / 精度 / 总量一致');
    message('TRC10 资产发行成功，请保存资产 ID。');
  } else {
    state.pending.status = 'deployed';
    $('transaction-message').textContent = '回执成功，但链上资产信息与提交参数不一致。请保留资产 ID 并人工核对。';
    detail(dl, '资产核验', '链上信息与提交参数不一致，需要人工检查');
    message('资产信息核验未通过，请人工核对后再使用。', 'warning');
  }
}

async function verifyTrc20(web, dl, info) {
  if (!info.contract_address) throw new Error('回执已成功，但节点尚未返回合约地址。请稍后再次查询。');
  const address = info.contract_address.startsWith('T') ? info.contract_address : web.address.fromHex(info.contract_address);
  const net = state.config.networks[state.pending.network];
  state.pending.status = 'deployed';
  state.pending.contractAddress = address;
  detail(dl, '合约地址', address, `${net.explorer}/#/contract/${address}`);
  $('transaction-title').textContent = '合约已部署，代币信息待核验';
  $('transaction-badge').textContent = '待核验';
  $('transaction-badge').className = 'transaction-badge';
  $('transaction-message').textContent = '部署回执成功，正在读取合约代码并核对代币信息。';
  try {
    const contract = await web.contract().at(address);
    const [deployed, name, symbol, decimals, supply, balance] = await Promise.all([
      web.trx.getContract(address), contract.name().call(), contract.symbol().call(),
      contract.decimals().call(), contract.totalSupply().call(), contract.balanceOf(state.pending.token.recipient).call(),
    ]);
    const token = state.pending.token;
    const hasCode = typeof deployed?.bytecode === 'string' && /^(?:0x)?[a-f\d]+$/i.test(deployed.bytecode) && deployed.bytecode.replace(/^0x/, '').length > 0;
    const metadataMatch = hasCode && name === token.name && symbol === token.symbol && Number(decimals.toString()) === token.decimals && supply.toString() === token.rawSupply;
    state.pending.verification = { checkedAt: new Date().toISOString(), hasCode, name, symbol, decimals: decimals.toString(), rawSupply: supply.toString(), recipientBalance: balance.toString(), matched: metadataMatch };
    $('transaction-message').textContent = metadataMatch ? '部署成功；合约代码存在，名称、符号、精度和总量已通过链上读取核对。' : '部署回执成功，但代币信息核对不一致。请保留交易记录，在 TronScan 检查后再使用。';
    detail(dl, '代币核验', metadataMatch ? '代码存在；名称 / 符号 / 精度 / 总量一致' : '代码或代币信息不一致，需要检查');
    detail(dl, '当前接收余额', `${balance.toString()} 个最小单位（后续转账会改变余额）`);
    if (metadataMatch) {
      state.pending.status = 'success';
      $('transaction-title').textContent = '代币发行成功';
      $('transaction-badge').textContent = '已核验';
      $('transaction-badge').className = 'transaction-badge success';
      message('代币发行成功，链上信息已核验。请保存合约地址和源码材料。');
    } else message('合约已部署，但代币信息核验未通过。请查询并核对，避免重复发行。', 'warning');
  } catch {
    state.pending.verification = { checkedAt: new Date().toISOString(), matched: false, error: '代币信息读取暂不可用' };
    $('transaction-message').textContent = '合约已部署，代币信息读取暂不可用。请重新查询或在 TronScan 核对。';
    message('部署回执成功；代币信息尚待核验，可稍后点击“查询交易状态”。', 'warning');
  }
}

function beginPolling() {
  if (state.interval || !['pending', 'deployed'].includes(state.pending?.status)) return;
  let count = 0;
  state.interval = setInterval(() => {
    count++;
    if (count > 20 || !['pending', 'deployed'].includes(state.pending?.status)) { clearInterval(state.interval); state.interval = null; return; }
    if (!$('refresh-transaction').disabled) void checkTransaction();
  }, 4000);
}

async function resources() {
  if (!state.config) return;
  $('refresh-resources').disabled = true;
  $('resource-details').textContent = '正在读取官方节点…';
  try {
    let address = '';
    try { const web = walletWeb(); address = assertWalletNetwork(web, network()); } catch { /* Fee rates are public and can be fetched without a wallet. */ }
    const data = await api(`/api/network?network=${encodeURIComponent($('network').value)}${address ? `&address=${encodeURIComponent(address)}` : ''}`);
    const parameters = Object.fromEntries(data.parameters.map(item => [item.key, item.value ?? 0]));
    const target = $('resource-details');
    target.replaceChildren();
    const line = (label, value) => {
      const row = document.createElement('div');
      row.className = 'resource-line';
      const left = document.createElement('span');
      const right = document.createElement('span');
      left.textContent = label;
      right.textContent = value;
      row.append(left, right);
      target.append(row);
    };
    if (parameters.getEnergyFee != null) line('能量单价', `${parameters.getEnergyFee} SUN / 单位`);
    if (parameters.getTransactionFee != null) line('带宽单价', `${parameters.getTransactionFee} SUN / 字节`);
    if (parameters.getAssetIssueFee != null) line('TRC10 发行费', `${(parameters.getAssetIssueFee / 1000000).toLocaleString()} TRX`);
    if (address) {
      line('钱包余额', `${((data.account.balance || 0) / 1000000).toLocaleString(undefined, { maximumFractionDigits: 6 })} TRX`);
      line('可用能量', `${Math.max(0, (data.resources.EnergyLimit || 0) - (data.resources.EnergyUsed || 0)).toLocaleString()}`);
    } else line('钱包', '未连接所选网络');
    line('更新时间', new Date(data.fetchedAt).toLocaleTimeString());
  } catch (error) { $('resource-details').textContent = `查询失败：${errorText(error)}`; }
  finally { $('refresh-resources').disabled = state.busy; }
}

async function downloadBundle() {
  if (!state.artifact) return;
  try {
    const input = trc20Input();
    const response = await fetch('/api/package', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (!response.ok) throw new Error('打包失败，请重试。');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'trc20-contract.zip';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { message(errorText(error), 'error'); }
}

form.addEventListener('submit', compile);
$('mode-trc20').addEventListener('click', () => setMode('trc20'));
$('mode-trc10').addEventListener('click', () => setMode('trc10'));
$('connect-wallet').addEventListener('click', connectWallet);
$('deploy-button').addEventListener('click', deploy);
$('refresh-resources').addEventListener('click', resources);
$('refresh-transaction').addEventListener('click', checkTransaction);
$('download-transaction').addEventListener('click', () => { if (state.pending) download(JSON.stringify(state.pending, null, 2), `tron-transaction-${state.pending.txID}.json`); });
$('download-source').addEventListener('click', () => { if (state.artifact) download(state.artifact.flattened, 'Token.flattened.sol', 'text/plain;charset=utf-8'); });
$('download-bundle').addEventListener('click', downloadBundle);
$('download-artifact').addEventListener('click', () => {
  const job = state.artifact || state.draft;
  if (job) download(JSON.stringify(job, null, 2), state.mode === 'trc10' ? 'trc10-artifact.json' : 'token-deployment-artifact.json');
});
$('compiler').addEventListener('change', () => {
  const catalog = state.config?.compilers?.find(item => item.id === $('compiler').value);
  if (catalog) $('optimizer-runs').value = String(catalog.defaultOptimizerRuns);
});
$('new-token').addEventListener('click', () => {
  state.pending = null;
  state.artifact = null;
  state.draft = null;
  try { localStorage.removeItem('tron-token-assistant-pending'); } catch { /* Optional local persistence. */ }
  $('transaction-panel').hidden = true;
  $('refresh-transaction').hidden = false;
  $('new-token').hidden = true;
  $('transaction-badge').className = 'transaction-badge';
  $('transaction-badge').textContent = '待确认';
  $('transaction-title').textContent = '等待链上确认';
  invalidatePreview();
  setBusy(false);
  message('可以设置下一个代币；请保留上一笔交易与资产信息。');
});
fields.forEach(id => {
  const element = $(id);
  if (!element) return;
  element.addEventListener('input', () => { invalidatePreview(); updateSummary(); if (id === 'network') updateNetwork(); });
  element.addEventListener('change', () => { invalidatePreview(); updateSummary(); if (id === 'network') updateNetwork(); });
});
window.addEventListener('message', event => {
  if (event.source !== window || !['accountsChanged', 'setAccount', 'setNode', 'connect', 'disconnect'].includes(event.data?.message?.action)) return;
  if (state.busy || state.pending) return;
  providerChanged();
});

function providerChanged() {
  if (state.busy || state.pending) return;
  invalidatePreview();
  state.wallet = '';
  $('connect-wallet').textContent = '连接 TronLink ↗';
  $('wallet-details').hidden = true;
  message('钱包账户或网络已变化，请重新连接并检查发行参数。', 'warning');
}

if (typeof window.tron?.on === 'function') {
  window.tron.on('accountsChanged', providerChanged);
  window.tron.on('chainChanged', providerChanged);
  window.tron.on('disconnect', providerChanged);
}

async function initialize() {
  setBusy(false);
  updateSummary();
  try {
    state.config = await api('/api/config');
    $('compiler').replaceChildren(...state.config.compilers.map(item => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      return option;
    }));
    $('compiler').value = state.config.defaultCompiler;
    $('optimizer-runs').value = String(state.config.compilers.find(item => item.id === state.config.defaultCompiler)?.defaultOptimizerRuns ?? 0);
    updateNetwork();
    try {
      const saved = JSON.parse(localStorage.getItem('tron-token-assistant-pending') || 'null');
      const valid = ['pending', 'deployed'].includes(saved?.status) && /^[a-f\d]{64}$/i.test(saved.txID)
        && Object.hasOwn(state.config.networks, saved.network) && saved.token?.recipient
        && typeof saved.token.name === 'string' && typeof saved.token.symbol === 'string';
      if (valid) {
        state.pending = saved;
        if (saved.standard === 'TRC10') setModeQuiet('trc10');
        $('network').value = saved.network;
        updateNetwork();
        showTransaction();
        message('恢复了一笔尚待确认的发行交易。请连接相应网络的钱包并查询状态，避免重复发行。', 'warning');
      }
    } catch { /* Corrupt or unavailable optional storage does not block a new session. */ }
    setBusy(false);
  } catch (error) { message(`本地服务初始化失败：${errorText(error)}`, 'error'); }
}

// Mode switch used during restore, before the wallet/UI guards apply.
function setModeQuiet(mode) {
  state.mode = mode;
  const isTrc10 = mode === 'trc10';
  $('trc20-fields').hidden = isTrc10;
  $('trc10-fields').hidden = !isTrc10;
  $('mode-trc20').classList.toggle('active', !isTrc10);
  $('mode-trc10').classList.toggle('active', isTrc10);
  $('summary-standard').textContent = isTrc10 ? 'TRC10' : 'TRC20';
  $('fee-limit-field').hidden = isTrc10;
  $('compile-button').textContent = actionLabel();
  syncModeDisabled();
}

void initialize();