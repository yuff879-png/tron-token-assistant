# TRON 发币助手 v1.1.0

> **仅供娱乐，不可传播。**

在本机发行 **TRC20 合约代币**（可自选官方编译器版本，输出与 TronScan 验证一致的五文件模板）或 **TRC10 原生资产**（无合约、无源码）。私钥始终留在 TronLink，工具只生成交易、由你在钱包里签名。

## 启动

1. 安装 Node.js 20 或以上版本，以及官方渠道的 TronLink 浏览器扩展。
2. 双击 `启动发币助手.cmd`，保持窗口开启。当前电脑已安装依赖。
3. 用**安装了 TronLink 的 Chrome 或 Edge** 打开 `http://127.0.0.1:8765`（Codex 内置浏览器一般没有钱包扩展）。
4. TronLink 切换到 Nile 测试网，领测试 TRX 先演练。钱包节点须与页面显示的官方节点一致。
5. 选标准 → 填参数 → 连接钱包 → 生成/检查 → 钱包确认 → 等回执并核对链上数据。

## TRC20：合约代币

- 五文件模板，与你提供的 `TRC20.zip` 结构一致：`Token.sol`、`TRC20.sol`、`TRC20Detailed.sol`、`ITRC20.sol`、`SafeMath.sol`。
- 可选官方 TRON 编译器：**0.5.10**（与你模板一致，默认）、**0.5.18**、**0.8.6**、**0.8.20**。0.5.x 用兼容旧语法的模板，0.8.x 用带 `override`/`abstract` 与 SPDX 的模板，保证同一套文件名在任一版本都能编译。
- 优化默认值随版本：0.5.x 为 `runs=0`（与你模板一致），0.8.x 为 `runs=200`；可手动修改，范围 0–1000000。
- 合约名固定 `Token`，构造参数为空，代币信息硬编码进字节码；无管理员、增发、黑名单、暂停、扣币、转账税或升级入口。
- 中文、emoji 名称自动转成 UTF-8 十六进制字面量，因此 0.5.x 不会因非 ASCII 源码报错，链上读到的仍是原文。
- 下载项：
  - **flattened 源码**：单文件，适合 TronScan 单文件验证。
  - **合约包 ZIP**：五个 `.sol` + `Token.flattened.sol` + `verification.json`（编译器版本、SHA-256、优化设置、文件名）+ `README.txt`。
  - **编译材料 JSON**：完整 `standardInput`、ABI、字节码与哈希。

## TRC10：原生资产

- 不是合约，没有源码、没有合约地址；发行后以链上分配的**资产 ID** 识别，不需要（也无法）做源码验证。
- 名称/简称只能使用可见 ASCII 字符（`0x21–0x7E`，不能有空格和中文），这是链上规则，不是工具的偏好。
- 精度 0–6；总量按 `数量 × 10^精度` 存为整数，必须落在 JavaScript 可精确表示的范围内（≤ 9,007,199,254,740,991），否则页面会拒绝。
- 官网地址必填（≤256 字节）；描述可选（≤200 字节）。
- 认购窗口默认发行后 10 分钟开始、持续 1 分钟，可在“高级”里改；开始时间必须晚于链上当前时间。
- **发行费固定 1024 TRX**（`getAssetIssueFee`），一次性燃烧，不需要能量；另外计带宽。
- **一个账户只能发行一个 TRC10**，重复发行会被节点拒绝。
- 回执成功后按 `assetIssueID` 读取链上资产，核对名称、简称、精度、总量；节点尚未同步时明确显示“等待节点同步”，不会误判成失败。

## 费用

TRC20 部署消耗 Energy 与 Bandwidth，资源不足时燃烧 TRX；`fee_limit` 是能量费用预算上限，不是票价或总费用封顶，带宽另计，执行失败也可能消耗费用。页面实时查询链上参数与钱包资源，节点支持时可模拟部署能量。

TRC10 只烧固定发行费 + 带宽。

## 验证范围

2026-11-13 本地回归测试 **35/35 通过**：四个编译器版本各自的编译确定性与独立重编译一致性、五文件结构、非法输入与边界、攻击性名称注入、TRC10 全部规则（ASCII、精度、总量上限、时间窗、比例、官网必填）、ZIP 打包与解包、交易内容校验、API 跨站限制。

浏览器端（无头 Edge + 模拟钱包）已核验：编译器下拉与默认值、TRC20 完整发行流程（编译→预览→签名→广播→回执→代币信息核验成功）、TRC10 完整流程（切换模式→参数检查→签名→广播→按资产 ID 核验成功），以及节点未同步时的待核验状态；页面无 JS 报错。

**没有替你用真实钱包在测试网或主网花费任何 TRX。** 首次真实发行前，请先在 Nile 测试网用自己的钱包完整演练一次。

## 技术结构

- `server.mjs`：仅监听本机；静态页面、编译、TRC10 校验、ZIP 打包、固定官方节点的只读查询。无数据库、无私钥输入、无外部分析脚本。
- `lib/compiler.mjs`：四个官方编译器的 SHA-256 校验与版本对应、地址 Base58Check、参数校验、五文件模板、flattened 生成。
- `lib/templates/legacy`、`lib/templates/modern`：0.5.x 与 0.8.x 两套同名的五文件模板。
- `lib/trc10.mjs`：TRC10 规则（对齐 java-tron `AssetIssueActuator`）与链上比对。
- `lib/zip.mjs`：内置 ZIP 打包，不引入额外依赖。
- `public/*`：中文页面、状态流程、TronLink 交易校验（TRC20 校验字节码，TRC10 校验资产字段）。
- `vendor/`：四个固定 TRON 编译器与许可证；启动时逐个核对 SHA-256，不符即停止。
- `tests/`：`npm test`。

编译器是 **TRON 的构建**（`tronprotocol/solc-bin`），不能用 Ethereum npm `solc` 同名版本替换；npm `solc` 只是封装层。本地服务拒绝跨站 API 与非本机 Host。

## 来源

- https://developers.tron.network/docs/issuing-trc20-tokens-tutorial
- https://developers.tron.network/docs/deploying
- https://developers.tron.network/docs/set-feelimit
- https://developers.tron.network/docs/resource-model
- https://docs.tronlink.org/dapp/getting-started/
- https://tronprotocol.github.io/solc-bin/wasm/list.json
- java-tron `AssetIssueActuator` / `TransactionUtil`（TRC10 字段与校验规则）