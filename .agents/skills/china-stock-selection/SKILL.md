---
name: china-stock-selection
description: Use this skill for Market Lab A-share and Hong Kong stock screening, dynamic holding-state timing, T+1 structural short-hold replay, and multi-strategy trading plan construction around cost anchors, monotonic AR(1) horizons, GetDelta price bands, and synthetic CK geometry.
---

# A股 / 港股结构化选股与交易计划

基于 Market Lab 本地因果算子，从 `src/data/stock-index.json` 与 `public/data/*.csv` 构建 A 股 / 港股候选池、右侧入场门禁与 T+1 历史回放。

## 参考路由

- CLI 参数、JSON 字段与回放规则：`references/cli-contract.md`
- 几何/期权/估值边界：`references/formula-risk-contract.md`
- 四态独立与输出规范：`references/retail-decision-contract.md`
- 本地简称映射：`references/stock-names.json`（非实时证券主数据）

## 四大核心正交算子（严禁 MA / RSI / KDJ）

1. **左截断无关成交量成本结构（`costAnchor` / `costLow` / `costHigh` / `costSlopeRecent`，`turnover-ewma-invariant` $N_{\text{eff}}$ 尺度 + Yang–Zhang $\sigma_{\text{YZ}}$）**：只在折价区（低于 `costLow`）且主力成本锚走平或抬升时找多头结构机会，拒绝在成本重心坍塌趋势中接飞刀。
2. **正交漂移分解与单调修复周期（`arCoefficient ∈ (0,1)` / 正交主动修复 $\kappa_{P,\text{adj}} > 0$ + `halfLifeSessions`）**：剔除锚点阴跌迁就伪回归，仅接受真实价格主动修复（`monotonic-decay`）；以严格有限分位 $0 < q < 1$（$q = \frac{P_{\text{target}} - P_{\text{start}}}{P_{\text{anchor}} - P_{\text{start}}}$）与统一 OU 吸收壁推导 $H = \lceil \text{HL} \cdot \log_2 \frac{1}{1-q} \rceil$（`modelHorizonSessions`），严禁 `q=1` 或固定 `30/60/90` 天或 `0.875` 常数。
3. **右侧回撤相位门禁（`dynamicHolding`）**：偏离极值仅表示极端度，不代表回归概率；需等待相位从 `falling-expansion` / `low-compression` 切换至 `repair-start` 或 `mean-reverting` 才允许进入 `观察`。
4. **无奇点指数 `GetDelta` 价格带与 T+1 开盘重绑定**：采用全域可逆指数律 $r_T = e^{4\omega}z$；次日开盘在允许跳空范围内按实际开盘价重算 $q$ 与 $H$，结合路径条件最优权重 $w^*$、Yang–Zhang 跳空风险底垫与穿透排队成交执行，跌破止损或耗尽 $H$ 离场。

## 标准 CLI 调用

```bash
# 1. 校验本地数据与生成索引
pnpm run check:data && pnpm run check:generated-data

# 2. A+H 结构筛选
node .agents/skills/china-stock-selection/scripts/screen-cn-stocks.mjs --market A股,港股 --top 20 --format json

# 3. 最新交易日右侧信号扫描（--fee 必填）
node .agents/skills/china-stock-selection/scripts/replay-short-hold.mjs --profile combo --mode latest --market A股,港股 --fee 0.0011

# 4. 历史 T+1（港股 T+0）非重叠回放
node .agents/skills/china-stock-selection/scripts/replay-short-hold.mjs --profile combo --mode replay --market A股 --fee 0.0011

# 5. 港股筛选 / 显式期权到期情景 / 关闭行业或社保过滤
node .agents/skills/china-stock-selection/scripts/screen-cn-stocks.mjs --market 港股 --top 15 --format json --option-tenor-sessions 30
node .agents/skills/china-stock-selection/scripts/screen-cn-stocks.mjs --market A股 --require-shebao false --exclude-banks false
```

## 四态严格独立（高分不能越权）

| 状态字段 | 取值域 | 语义 |
| --- | --- | --- |
| `dataState` | `provisional` / `stale` / `invalid` / `ready` | 本地静态 CSV 最新有效态固定为 `provisional` |
| `scoreStatus` | `diagnostic-high` / `diagnostic-medium` / `diagnostic-low` | 100 分诊断分档（成本 30 + 合成几何 35 + 偏离 25 + 质量 10），仅作同档排序 |
| `candidateStatus` | `观察` / `等待` / `剔除` / `需刷新数据` | 经 `dynamicHolding` 与 `orderPlan` 联合门禁过滤后的真实候选态 |
| `executionStatus` | `blocked` / `simulation-only` | 缺账户本金、风险预算与实时盘口时保持 `blocked` |

## 紧凑输出清单

1. **数据基线**：市场、`dataThrough`、K 线根数、`staleDays`、过滤开关。
2. **门禁状态**：`candidateStatus`（`观察 / 等待 / 剔除`）与核心阻断/通过原因。
3. **结构坐标**：现价、`costLow`、`costAnchor`、`GetDelta` 带、AR 半衰期与条件修复会话数 $H$。
4. **反证与失效线**：成本斜率转负、跌破止损、或回放同 K 线止损优先（`stop-first`）。
5. **下一步动作**：次日开盘重算 $q/H$ 或在主图策略图层核对历史信号。
