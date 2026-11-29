# Formula Evidence Coverage

Market Lab 的公式层严格遵循纯 domain 建模与可复核数值验证。所有公式必须先进入 `src/domain/`，再由 store / composable 映射到 UI 或独立 `?view=formula-studio`。

## 目标

- 保持 Market Lab 是纯静态工作台：运行时使用 Vue 3 + Vite + Pinia + Vela / HQChart。
- 默认挂单只消费经过 `src/domain/` 明确建模的执行查询结果；研究层展示标注来源、状态和缺失输入。
- Python 只做离线数值parity、图表覆盖和阶段接线审计（`pnpm run audit:formulas`），不进入浏览器运行时。

## 文档结构

- `formula-contract.md`：核心公式语义契约、四层判定与不可跨层升级边界。
- `formula-reference.md`：公式本体、变量语义、输出字段和图表落点。
- `formal-proofs.md`：六大核心定理的形式化数学证明（前缀因果与 AR 修复周期、`GetDelta` 多空对偶/负凸性/逆双射、CK 回文四次根式解、Spot-Carry Bachelier 解析 Greeks、卡尔曼正定与吸收首达质量守恒、$\sqrt{P}$ 挂单几何排布）。
- `wiring-audit.md`：自动化数值验证与阶段接线矩阵。
- `pine-alignment.md`：Pine 等价性容差记录。
- `chart-coverage.md`：图表曲线、pane、marker 和 overlay 分组。
- `academic-sources.md`：外部论文与技术参考约定。

## 核心原则

1. `deltaSlope` 是 `GetDelta` 的目标斜率 `d`，不是退出收益目标 `exitTargetReturn`。
2. `markPrice`、`entryPrice`、`costAnchor`、`strikePrice`、`startPrice` 严格分离，绝不混用。
3. `GetDelta` 统一消费 `barsPerYear`（$\tau = H_{\text{bars}} / (N_{\text{bars/year}} \cdot 2\pi)$），不写死日线 365。
4. 历史 query 必须严格前缀因果；AR(1) 修复周期严格要求 $0 < \rho < 1$ 与 $0 < q < 1$。
5. 缺失输入（如期权到期、实盘盘口、真实成交费路径）保持 `null` 与显式缺失标注，不静默伪造零风险。
