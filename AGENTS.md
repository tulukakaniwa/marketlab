# Agent Guide

## 项目形态与静态部署

- 纯静态 Market Lab：Vue 3、JavaScript、Vite、Pinia、Vela、HQChart、pnpm。
- 构建产物纯静态部署：`pnpm run build` 生成 `dist/`。
- 主工作台不是 blog 或长文教程；长研究笔记放外部 blog，交互式 3D 与动画公式讲解放在独立 `?view=formula-studio`（按需懒加载）。

## 架构分层（DDD / MVVM / CQRS）

- `src/domain/`：纯数学公式、市场状态与日内微观结构、策略状态机、回放、截面轮动与 Studio 查询；**严禁**引入 `vue`、`pinia`、DOM、图表库或 `fetch`，`market-data/` 不反向依赖上层领域模块。
- `src/infrastructure/`：外部公开数据源客户端（如 `binancePublicClient.js`）与图表适配器（`velaChartAdapter.js` 等）。
- `src/stores/` & `src/composables/`：MVVM ViewModel 与 CQRS 命令层；计算/查询路径保持纯函数可测，状态修改/拉取/回放命令集中在此层。
- `src/components/`：紧凑工作台组件（`TopBar`、`VelaChart`、策略与轮动面板）及懒加载 `formula-studio/`；组件禁止直写业务公式或跨组件读写内部状态。
- `src/styles/` & `public/data/`：按界面域拆分的样式与静态/离线兜底数据集。

## 核心数学公理（第一性原理，禁止另起炉灶）

1. **`GetDelta` 价格带正逆与二阶负凸性**：
   - 统一消费 `barsPerYear`（日线保持 `365/252/242` 向后兼容，日内按实际交易分钟精确折算）：$\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$，$\omega = \sigma\sqrt{\tau} < 1$，$r_T = \left(\frac{1+\omega}{1-\omega}\right)^2 z$，$C = P\frac{(d\cdot r_T - d + 1)^2}{r_T}$，$[P_{\text{low}}, P_{\text{high}}] = [C/r_T, C\cdot r_T]$。
   - 精确逆双射 `invertDeltaBand` 反演 $(r, \sigma_{\text{implied}}, d_{\text{implied}})$；精确负凸性 `getDeltaBandCurvature` $V''(P) = -\frac{\sqrt{C\cdot r_T}}{2(r_T-1)P^{3/2}} < 0$ 与单 bar 流血率 $\frac{1}{2}|V''(P)|P^2\sigma_{\text{bar}}^2$。
2. **严格因果锚与单调 AR(1) 有限分位周期**：
   - 前缀因果 $\sqrt{t+1}$ 成本锚（`costAnchor` / `costLow` / `costHigh`）、$3w_{\text{cost}}$ 宏观锚、`UTC 00:00` 与 `8h` 资金费率重置 Session VWAP，以及因果 UTC 时间槽量比去噪。
   - 相对偏离 $x_t = (P_t - A_t)/A_t$，AR(1) 严格门禁 $0 < \rho < 1$（`monotonic-decay`），$\text{HL} = \frac{\ln 2}{-\ln \rho}$；**定理 1 有限分位** $0 < q < 1 \implies H_{\text{bars}} = \lceil \text{HL}\cdot\log_2(1/(1-q)) \rceil$，严禁 `q=1` 或刚反弹即 `0%` 保本洗单。
3. **执行、首次穿越与恒定风险预算**：
   - $\sqrt{P}$ 等曲率 Maker 梯队（`[0.25, 0.35, 0.40]`）+ `solveFirstPassage` + $6 f_{\text{roundtrip}}$ 手续费屏障 + 多单 `Math.max` / 空单 `Math.min` 止损不变量 + 恒定风险预算仓位 $w = \min(1, \text{RiskBudget}/\text{StopDistance})$。
4. **语义隔离与风险分层**：
   - 严禁混用 `markPrice`、`entryPrice`、`costAnchor`、`strikePrice`、`startPrice`。
   - Black-Scholes / Bachelier、LP 库存、funding、资本效率默认属于风险层与组合层，缺输入保持 `null`。

## 严禁官僚化与 GPT 垃圾代码（Zero-Damping）

- **禁止**引入 `legacyAliases`、`deprecatedInputs`、`claimClassContract` 等兼容演戏与字段套娃。
- **禁止**编写 `readFileSync` 正则扫描源码文本的脆弱剧场测试，禁止手工维护跨文件导出登记表。
- 所有重构按第一性原理直接重写干净，禁止在旧污染代码上叠加增生式补丁。

## 产品边界与文件尺寸

- 主工作台保持紧凑（标签、单位、状态、风险提示与来源标记）；`?view=formula-studio` 必须由 `labStore` 真实行情与 `cursor` 驱动，禁止脱离行情的玩具沙盒。
- 源文件尽量 `<= 450` 行（`check:size` 硬上限 `500` 行），超限前按职责拆分。

## GitFlow 与高信号验证门禁

- `main` 只放可发布静态版本；所有开发从 `main` 拉 `feature/<scope>`（修复用 `hotfix/<scope>`），提交前确认工作区无截图或临时日志，使用 `feat:`/`fix:`/`docs:`/`build:`/`test:` 提交信息。
- 合并前核心门禁全绿：`pnpm run check:size`、`pnpm run check:domain-boundary`、`pnpm run check:cqrs`、`pnpm run lint`、`pnpm test`、`pnpm run verify:pine`、`pnpm run audit:formulas`（纯数值与接线审计）、`pnpm run build`。
