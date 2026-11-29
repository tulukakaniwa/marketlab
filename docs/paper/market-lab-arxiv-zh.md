# 曲率收租、有限分位回归与上蒸汽压路机指南：基于严格前缀因果算子的二阶跨市场量化状态机

**Harvesting Curvature Without Getting Flattened: A Unified Prefix-Causal Calculus of Perpetual Concentrated-Liquidity Bands, Finite-Quantile AR(1) Stopping, and $\sqrt{P}$ Impulse Execution**

> **arXiv Preprint**: `arXiv:2611.0XFFv1 [q-fin.TR · q-fin.MF · q-fin.PM]` · Submitted 29 Nov 2026  
> **Authors**: Market Lab Quantitative Architecture & Microstructure Group  
> **Classifications**: `q-fin.TR` (Trading and Market Microstructure) · `q-fin.MF` (Mathematical Finance) · `q-fin.PM` (Portfolio Management) · `cs.SE` (Software Engineering)  
> **JEL Codes**: G11, G12, G13, C61, C63 · **MSC 2020**: 91G20, 91G80, 60G40, 65F05  
> **Code & Mechanical Verification**: `src/domain/` · `src/domain/__tests__/formalTheorems.test.js` · `bl-esw-pinbar-market-lab.pine`

---

## 摘要（Abstract）

现代量化金融文献长期处于一种令人尊敬但代价高昂的“部落割据”状态：自动做市商（AMM）理论家精确推导集中流动性的重平衡损失（Loss-Versus-Rebalancing, LVR），却默认流动性提供者像一尊庄严的石膏像一样在单边突破中坐以待毙；随机脉冲控制（Impulse Control）学派能把最优限价挂单算到小数点后八位，却常对日内资金费率结算点的季节性波动失真视而不见；均值回归学派偏爱渐近半衰期，却忘了在离散交易账本里“等待 100% 回归机构成本锚”在数学上等价于将一笔短线交易过户为家族信托传家宝；而大量机器学习量化论文则安详地栖息在充满 `df.shift(-1)` 与全样本标准化泄露的 Jupyter Notebook 温室里。

本文提出并形式化验证了 **Market Lab** 的统一数学与工程底座——一套零未来函数泄露（Strictly Prefix-Causal）、跨资产与跨时间尺度自洽的二阶量化状态机。我们在单一纯函数代数体系内打通并收纳了 1973–2026 年间的五条核心学术脉络：（1）基于 Guillaume Lambert（Panoptic）无标度时间波 $\tau = H_{\text{bars}}/(N_{\text{bars/year}}\cdot 2\pi)$ 构造 `GetDelta` 价格走廊，严格证明其 $(1-d)$ 空头对偶对称性、精确代数逆双射 $\mathcal{F}^{-1}(\mathcal{F}(\sigma,d)) \equiv (\sigma,d)$，以及区间内严格负定二阶曲率 $V''(P) = -\frac{\sqrt{Cr}}{2(r-1)P^{3/2}} < 0$；（2）将 Milionis–Moallemi–Roughgarden 的瞬时 LVR 流血率 $\frac{1}{2}|V''(P)|P^2\sigma_{\text{bar}}^2$ 与 Fukasawa et al. (2026) 的比例摩擦无套利死区、Cartea–Drissi–Monga (2024–2026) 的立方根脉冲迟滞带相衔接，构造二阶收租与右尾趋势无缝切换引擎；（3）在零截距单调 AR(1) 门禁（$0 < \hat{\rho} < 1$）下证明**有限分位回归周期定理（Theorem 1）** $H_{\text{bars}}(q) = \lceil \text{HL}\cdot\log_2(1/(1-q)) \rceil$（$0 < q < 1$），从解析上同时封杀 $q \to 1^-$ 的“渐近套牢股东悖论”与 $q \to 0^+$ 的“交易所 VIP 手续费慈善协议”；（4）结合 $\sqrt{P}$ 等曲率 Maker 限价梯队（`[0.25, 0.35, 0.40]`）、吸收壁首次穿越（First-Passage）马尔可夫核、资金费率拥挤记忆（Funding Memory）防毒流偏置与恒定风险预算仓位，消除全仓复利的 $-\frac{1}{2}\sigma^2$ 方差拖累；（5）利用时间归一化净收益速度算子与 Sherman–Morrison–Woodbury $O(Mk^2)$ 低秩精度分解实现跨市场闲置现金轮动。在工程实现上，Market Lab 采用零后端纯静态架构与严格 DDD/MVVM/CQRS 边界隔离，通过分块 Neumaier 补偿求和、单遍 Welford 双重置 Session VWAP、Kim & Hansen (2026) 启发的前缀因果时槽季节性去噪，以及与 TradingView Pine Script 的 30/30 机器精度对齐门禁，确保每一个定理在浏览器微秒级实盘渲染中不退化半步。

**关键词**：集中流动性曲率；永续期权定价带（`GetDelta`）；重平衡损失（LVR）；单调 AR(1) 最优停时；$\sqrt{P}$ 限价挂单梯队；首次穿越概率；Sherman–Morrison–Woodbury 恒等式；前缀因果无泄露架构

---

## 1. 引言：为什么顶刊论文各自美丽，而实盘账户却在联合亏钱？

在华尔街与链上微观结构的民间传说里，做市（Market Making）常被比作“在蒸汽压路机前捡钢镚”（picking up pennies in front of a steamroller）。这个比喻唯一的学术缺陷在于它过于乐观——在真实的 15 分钟级加密永续合约或高波动科技股截面里，如果你没有正确处理二阶曲率与离散停时边界，你往往连钢镚都没捡到，就已经先替压路机交了三次双边 Taker 手续费和两轮 8 小时资金费率。

过去五年（2021–2026），金融数学与市场微观结构领域涌现出了一批极具洞察力的理论突破。然而，当我们试图将它们直接组装成一套可生存的交易与风险决策系统时，会发现学术文献呈现出鲜明的**“孤岛效应”（Archipelago Siloing）**：

1. **AMM 与集中流动性孤岛**：自 Uniswap v3 引入区间流动性以来，Lambert (2021, 2024) 揭示了集中流动性头寸与永续期权（Panoptic）的静态复制对偶，Milionis, Moallemi & Roughgarden (2022, 2024) 则给出了优雅的瞬时重平衡损失公式 $\text{LVR} = \frac{1}{2}\sigma^2 P^2 |V''(P)|$，随后 Fukasawa et al. (2026) 进一步证明了外部套利手续费死区对 LVR 的指数衰减效应。但几乎所有 AMM 论文都隐含了一个悲壮的前提——LP 在价格击穿区间上轨 $P_{\text{high}}$ 时只会安静地变成 100% 稳定币，目送标的资产走出肥尾单边主升浪（Fat Right Tail）。换言之，文献精确计算了你被压路机碾过时的骨裂曲率，却不允许你在压路机鸣笛那一刻跳上驾驶室。
2. **最优做市与随机脉冲控制孤岛**：沿着 Avellaneda & Stoikov (2008) 与 Cartea, Jaimungal & Penalva (2015) 的传统，Cartea, Drissi & Monga (2024–2026) 给出了带固定/比例调仓成本的随机脉冲控制（Stochastic Impulse Control）迟滞带，2026 年的永续合约微观结构文献亦引入了资金费率记忆（Funding Memory）以刻画级联爆仓毒流。然而，这类连续时间 Hamilton–Jacobi–Bellman (HJB) 方程通常假设外生给定的有限到期日 $T$ 或稳态无限视界，缺乏由资产自身离散均值回归半衰期**内生推导**的有限持有窗口。
3. **均值回归与统计套利孤岛**：经典的 Ornstein–Uhlenbeck (OU) 与离散 AR(1) 文献擅长估计自回归系数 $\rho$ 与半衰期 $\text{HL} = \ln 2 / (-\ln \rho)$，但在交易执行中经常犯下两个极端错误：要么将止盈目标设在“完全回归成本均线”（分位数 $q = 1$），从而掉入无穷期望等待时间陷阱；要么在浮盈刚越过成本线（$q \to 0^+$）时立刻把止损推到 `0%` 保本位，被布朗运动的局部振荡反复洗出局。
4. **截面因子轮动与高维协方差孤岛**：多资产组合文献热衷于讨论稠密协方差矩阵求逆与渐近复杂度（甚至在 2026 年 11 月迎来了矩阵乘法指数 $\omega \ge 9/4$ 的最新理论下界热闹），却往往忽略了日内 `UTC 00:00 / 08:00 / 16:00` 结算时刻全市场 Altcoin 相关性瞬间趋近于 $1$ 的低秩因子结构，更忽略了限价梯队未成交现金的跨标的回收速度。
5. **回测工程与“时间旅行”孤岛**：最致命的裂痕横亘在论文 PDF 与代码仓库之间。大量量化研究使用全样本波动率、全样本分位数甚至固定 `30/60` 魔法窗口调参，在回测里凭空获得了“上帝视角”；一旦部署到实时流数据，追加一根新 K 线就会悄悄改写过去三周的历史信号。

**本文的核心哲学很简单：拒绝另起炉灶造经验公式，也拒绝在旧补丁上堆砌胶水代码；我们从第一性原理出发，把散落在上述五个孤岛里的硬核定理熔铸进同一个严格前缀因果（Prefix-Causal）的代数状态机里。**

### 本文的主要贡献

- **代数大一统的 `GetDelta` 正逆算子与二阶负凸性微积分（第 2、5 节）**：统一日线与日内任意周期的年化 K 线基数 $N_{\text{bars/year}}$，证明 `GetDelta` 走廊的入口内点性、局部斜率恒等式 $V'(P_0) \equiv d$、空头 $(1-d)$ 镜像对偶、机器精度精确逆双射 `invertDeltaBand`，以及与单根 K 线 LVR 流血率同构的解析负曲率 $V''(P) < 0$。
- **单调 AR(1) 有限分位周期定理与两大实盘破产悖论的解析证伪（第 4 节）**：证明定理 1（$H_{\text{bars}}(q) = \lceil \text{HL}\cdot\log_2(1/(1-q)) \rceil$，$0 < q < 1$）及其二进分位精确恒等式，给出“渐近套牢股东悖论”（$q \to 1^- \implies H \to +\infty$）与“VIP 手续费慈善协议”（过早保本洗单）的严格数学刻画。
- **$\sqrt{P}$ 等曲率限价梯队、吸收壁首次穿越核与方差拖累消除（第 6 节）**：利用算术-几何均值不等式（AM–GM）证明 $\sqrt{P}$ 线性插值梯队相较算术网格天然具备防清算毒流的凹性下移偏置；耦合马尔可夫吸收壁首次穿越概率核、链上 LP 墙与期权 Gamma 墙的德摩根共振并集，以及消除 $-\frac{1}{2}\sigma^2$ 波动率税的恒定风险预算算子。
- **三态无缝切换引擎与 $O(Mk^2)$ 截面资本回收（第 7 节）**：将插针狙击（`intraday-pin-sniper`）、时槽压缩突破（`session-squeeze-breakout`）与二阶曲率收租（`intraday-lp-hybrid`）统一为单因果状态机，并在多标的层通过净收益速度算子与 Sherman–Morrison–Woodbury 低秩精度恒等式实现微秒级截面轮动。
- **零后端纯静态、机械化可验证的超高工程硬度（第 8 节与附录 B）**：展示如何通过 DDD/MVVM/CQRS 架构守门员、分块 Neumaier 补偿求和、单遍 Welford 双重置 VWAP、Pine Script 30/30 双语等价验证，以及一份“真金白银换来的历史 Bug 法医尸检报告”，将金融数学真正锻造成生产级纯函数代码。

---

## 2. 海纳百川：从 Black–Scholes (1973) 到 2026 微观结构前沿的数学谱系

为了看清 Market Lab 各个领域模块并非孤立的启发式技巧，而是同一套凸分析与随机控制几何在不同投影面上的必然结果，我们先梳理其背后的学术演化树。

### 2.1 从静态期权复制、集中流动性到 Panoptic 无标度时间波

1973 年，Black & Scholes (1973) 与 Merton (1973) 奠定了连续时间动态 Delta 对冲与风险中性定价基石。二十八年后，Carr & Madan (2001) 给出了衍生品定价史上最具结构美感的恒等式之一：任何二阶连续可微的到期收益函数 $f(S_T)$，都可以由无穷多张不同行权价 $K$ 的欧式看跌与看涨期权按其**二阶导数 $f''(K)$ 加权**静态张成：

$$f(S_T) = f(F) + f'(F)(S_T - F) + \int_0^F f''(K)(K - S_T)^+\,dK + \int_F^\infty f''(K)(S_T - K)^+\,dK \tag{2.1}$$

当 Adams et al. (2021) 发布 Uniswap v3 集中流动性白皮书时，链上做市商惊讶地发现：将流动性 $L$ 集中在有限价格区间 $[P_{\text{low}}, P_{\text{high}}]$ 内，其计价资产组合价值 $V(P)$ 在区间内部呈现出光滑的 $\sqrt{P}$ 凹函数形态，而在区间两侧退化为斜率 $1$（全仓风险资产）与斜率 $0$（全仓计价现金）的折线——由式 (2.1) 可知，$V''(P) < 0$ 恰恰意味着**每一个集中流动性区间本质上都是在持续做空一篮子连续行权价的永续跨式/宽跨式期权（Short Perpetual Gamma）**。

Guillaume Lambert (2021, 2023, 2024) 在 Panoptic 永续期权体系中更进一步：既然链上集中流动性没有固定交割日，传统 Black–Scholes 中的到期时间 $T$ 应当被重整化为特征驻留时间尺度下的**无标度波动率波（Timescale-Free Wave）**：

$$\tau = \frac{T}{2\pi}, \qquad \omega = \sigma\sqrt{\tau} \tag{2.2}$$

其中因子 $2\pi$ 源于布朗运动在对称区间内的本征扩散频率与高斯核峰值归一化常数 $(\sqrt{2\pi})^{-1}$。Market Lab 的核心定价走廊 `getDeltaBands`（见 `src/domain/formulas/options.js`）正是沿着这一第一性原理构建：我们将离散 K 线持有周期 $H_{\text{bars}}$ 与跨市场精确年化基数 $N_{\text{bars/year}}$ 代入 $\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}}\cdot 2\pi}$，通过有理分式波变换 $r_0 = \left(\frac{1+\omega}{1-\omega}\right)^2$（注：当 $\omega \ll 1$ 时，$\ln r_0 = 2\ln\frac{1+\omega}{1-\omega} = 4\omega + O(\omega^3)$，在大波动区间自动提供无奇点有界扩张，并在 $\omega \ge 1$ 时显式触发物理熔断 `return null`），同时引入入场局部斜率参数 $d \in [0,1]$，使任何给定的方向性敞口需求都能唯一映射为一条几何对称曲率带 $[C/r, C\cdot r]$。

### 2.2 瞬时重平衡损失（LVR）与 Fukasawa (2026) 比例摩擦死区

如果做市商在 $[P_{\text{low}}, P_{\text{high}}]$ 内被动提供流动性并用永续合约对冲一阶线性风险（Delta-Hedged LP），他的净盈亏由什么决定？Milionis, Moallemi & Roughgarden (2022) 给出了里程碑式的 **Loss-Versus-Rebalancing (LVR)** 定理：在无摩擦连续套利下，对冲后 LP 相对于动态重平衡组合的瞬时期望流血率严格等于价值函数负曲率与价格方差的乘积：

$$\text{LVR}_0(P) = \frac{1}{2} |V''(P)| P^2 \sigma^2 \tag{2.3}$$

这正是我们在 `src/domain/formulas/deltaBandOperators.js` 中实现的 `getDeltaBandCurvatureBleed` 算子（单 K 线口径 $\sigma_{\text{bar}} = \sigma/\sqrt{N_{\text{bars/year}}}$）。然而，真实市场并非零摩擦：套利者在 CEX 与 DEX 之间搬砖必须支付池子费率 $f_{\text{pool}}$ 与燃气/冲击成本。Milionis, Moallemi & Roughgarden (2024) 与 **Fukasawa et al. (2025/2026)** 严格证明了：当存在比例交易摩擦 $f$ 时，局部价格小幅布朗抖动落在无套利死区（No-Trade Band）内不会触发毒流套利，只有穿越边界的停时才会造成逆向选择，在单步特征尺度 $\eta = f / \sigma_{\text{bar}}$ 下，有效流血率受到渐近指数/有理衰减调制：

$$\text{LVR}_{\text{eff}}(P; \eta) \approx \text{LVR}_0(P) \cdot e^{-\eta}, \qquad \eta = \frac{f}{\sigma_{\text{bar}}} \tag{2.4}$$

这一结论直接解释了为什么 Market Lab 在 `intradayLpHybridEngine.js` 与 `alphaHybridEngine.js` 中采用无摩擦上界 $\text{BleedRate}_{\text{bar}}$ 乘以安全裕度系数 `LP_CARRY_BLEED_MULTIPLIER = 1.15` 作为准入门槛：既然 $\text{LVR}_0(P) \ge \text{LVR}_{\text{eff}}(P)$ 恒成立，要求预期手续费加资金费率净收租满足 $\text{Carry}_{\text{net,bar}} > 1.15 \cdot \text{BleedRate}_{\text{bar}}$，就为离散 K 线跳空与波动率估计误差构筑了一道**保守且免调参的鲁棒下界包络**。

### 2.3 随机脉冲控制迟滞带、资金费率记忆与 $\sqrt{P}$ 毒流防御

在订单簿与区间管理端，频繁撤池重铸（Re-minting）或高频改单会迅速被双边摩擦吞噬。**Cartea, Drissi & Monga (2024–2026)** 在研究集中流动性与做市商的随机脉冲控制（Stochastic Impulse Control）问题时证明：面对每次调仓的成本 $c_{\text{rebal}}$ 与库存风险厌恶曲率 $\gamma$，最优策略绝不是连续追踪现价，而是在基准锚周围维持一个宽度遵循**立方根标度律（Cube-Root Scaling Law）**的不调仓迟滞区（No-Action Hysteresis Region）：

$$\delta_{\text{hyst}} \propto \left(\frac{c_{\text{rebal}}}{\gamma \sigma^2}\right)^{1/3} \tag{2.5}$$

与此同时，**2026 年加密永续合约微观结构文献**指出：永续合约的多空拥挤度具有显著的**资金费率记忆（Funding Memory）**——当正资金费率持续累积时，高杠杆多头的强平线在现价下方呈幂律堆积，一旦触发连环清算（Liquidation Cascade），短时成交流具有极强的单向毒性（Toxic Order Flow）。若做市商仍按传统算术等间距（Arithmetic Grid）挂买单，前两档浅层挂单会在瀑布初段瞬间满仓接飞刀。

Market Lab 在 `makerLadderRules.js` 中将这两大洞察转化为纯几何结构：

1. 在开仓门槛上强制实施 **$6 f_{\text{roundtrip}}$ 摩擦壁垒**与 **$R/R \ge 1.6$ 赔率门禁**，并在状态机中要求双周期 VWAP 锚收敛度小于半带宽阈值（离散化的脉冲迟滞区），杜绝在噪声死区内无效折返；
2. 在限价执行上采用权重递增 `[0.25, 0.35, 0.40]` 的 **$\sqrt{P}$ 等曲率几何梯队**——正如第 6 节定理 6.1 所证，$\sqrt{P}$ 线性插值点严格低于算术中点，且配合资金费率拥挤度可自然向深水区非对称下移，专门在杠杆多头强平耗尽的流动性真空底部张网接针。

### 2.4 日内季节性去噪（Kim & Hansen 2026）与低秩精度矩阵（Woodbury vs. $\omega = 9/4$）

在高频与日内尺度上，直接对原始成交量或原始 ATR 取移动平均是灾难性的：**Kim & Hansen (2026)** 对加密市场日内季节性的实证研究表明，受美股开盘（`UTC 13:30`）、欧美重叠盘以及每 8 小时一次的永续合约资金费率结算（`UTC 00:00 / 08:00 / 16:00`）驱动，日内波动率与成交量呈现出剧烈且可预测的周期性尖峰（Quarter-Hour & Settlement Seasonality）。未去噪的指标会在亚盘凌晨把正常低波误判为“突破前极致压缩”，又会在 `UTC 16:00` 把例行结算放量误判为“史诗级趋势启动”。为此，`intradaySessions.js` 构造了严格只读 `< t` 历史同槽位前缀的经验贝叶斯季节性去噪器（`createCausalDiurnalNormalizer`）。

最后，当视角升维至 $M$ 个跨市场资产的组合轮动与风险预算时，2026 年 11 月理论计算机科学界刚刚将稠密矩阵乘法指数的下界推进至 $\omega \ge 9/4 = 2.25$ 附近的热议区间。遗憾的是，带有银河系级隐含常数（Galactic Constants）的张量秩分解算法并不能在 `UTC 16:00` 五十个山寨币同步跳水时拯救你的浏览器主线程。相反，金融资产协方差天然服从“少数宏观/结算共同因子 + 特质性对角噪声”结构 $\Sigma = BFB^\top + D$。借助 1950 年的 **Sherman–Morrison–Woodbury 恒等式**，我们将 $O(M^3)$ 乃至 $O(M^{9/4})$ 的稠密求逆降维至 $O(Mk^2)$（其中因子数 $k \ll M$），在单根 K 线闭合后的几微秒内即可完成截面风险归因与闲置现金重分配。

| 学术脉络与代表文献                                                    | 核心数学结构                                                                                          | 传统孤岛局限                         | Market Lab 收纳与统一模块 (`src/domain/`)                           |
| :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- | :----------------------------------- | :------------------------------------------------------------------ |
| Black–Scholes (1973); Carr & Madan (2001)                             | $\int f''(K)(S-K)^+ dK$ 曲率复制                                                                      | 依赖固定到期日，难刻画永续区间       | `formulas/options.js`, `deltaBandOperators.js`                      |
| Adams et al. (2021); Lambert / Panoptic (2021–2024)                   | $\tau = T/(2\pi)$, $\sqrt{P}$ 集中流动性几何                                                          | 被动承受出界单边踏空或深套           | `getDeltaBands`, `invertDeltaBand` 正逆精确双射                     |
| Milionis, Moallemi & Roughgarden (2022, 2024); Fukasawa et al. (2026) | $\text{LVR}_0 = \frac{1}{2}\|V''(P)\|P^2\sigma^2$, $\text{LVR}_{\text{eff}} = \text{LVR}_0 e^{-\eta}$ | 只算流血，不提供破界切趋势机制       | `getDeltaBandCurvatureBleed` + `intradayLpHybridEngine.js`          |
| Ornstein–Uhlenbeck; 离散 AR(1) 最优停时                               | $x_t = \rho x_{t-1} + \varepsilon_t$, $\text{HL} = \frac{\ln 2}{-\ln\rho}$                            | $q=1$ 无限期套牢或 $0\%$ 保本洗单    | `shortHold.js`, `recoveryHorizonAudit.js`（定理 1）                 |
| Cartea, Jaimungal & Drissi (2015–2026); 2026 Funding Memory           | $\delta_{\text{hyst}} \propto (c/\gamma)^{1/3}$, 清算毒流防御                                         | 缺乏内生半衰期窗口与离散挂单梯队     | `makerLadderRules.js`, `makerLadderExecution.js`, `firstPassage.js` |
| Kim & Hansen (2026); Welford (1962); Neumaier (1974)                  | 日内时槽/结算季节性、在线数值稳定递推                                                                 | 全样本均值泄露历史、浮点大数吃小数   | `intradaySessions.js`, `intradayMicrostructure.js`, `cost.js`       |
| Sherman–Morrison–Woodbury (1950) vs. $\omega = 9/4$ (2026)            | $(BFB^\top + D)^{-1}$ 低秩精度求逆                                                                    | 静态满仓死拿，忽略未成交现金周转速度 | `portfolioRotationEngine.js`, `portfolioRotationPresets.js`         |

---

## 3. 严格前缀因果公理与多尺度微观结构底座

在写下任何一个定价公式之前，必须先确立时间箭头的神圣不可侵犯性。在量化金融中，“轻微的未来函数泄露”就像“轻微的怀孕”一样，在逻辑上是不存在的。

### 定义 3.1（严格前缀因果算子 / Strictly Prefix-Causal Path Operator）

设离散市场观测序列为 $X_{0:T} = (X_0, X_1, \dots, X_T)$，其中每根闭合 K 线记录为 $X_t = (\text{ts}_t, O_t, H_t, L_t, C_t, V_t) \in \mathbb{R}_{>0}^5 \times \mathbb{R}_{\ge 0}$，自然流（Filtration）为 $\mathcal{F}_t = \sigma(X_0, \dots, X_t)$。称一个路径映射 $\mathcal{T}: \bigcup_{n \ge 1} \mathcal{X}^n \to \bigcup_{n \ge 1} \mathcal{S}^n$ 是**严格前缀因果的**，若对任意总长度 $T \ge 1$、任意历史时刻 $t \in \{0, \dots, T\}$ 以及任意未来延拓序列 $X'_{T+1:T+m}$，恒有：

$$\big(\mathcal{T}(X_{0:T})\big)_t = \big(\mathcal{T}(X_{0:t})\big)_t = \big(\mathcal{T}(X_{0:T} \Vert X'_{T+1:T+m})\big)_t \tag{3.1}$$

> **注记 3.1（防篡改因果指纹）**：在 `src/domain/market-data/cost.js` 中，`buildMarketStatePath` 不仅在算法上严格只消费前缀 `rows.slice(0, index + 1)`，还会将整条路径的状态摘要封入不可枚举符号属性 `Symbol('market-lab-prefix-causal-state-path')`，由 `isPrefixCausalMarketStatePath` 在回放与研究消费前执行运行时校验。任何试图拿 `rows.length` 全局样本长度倒推历史窗口参数的“时间旅行者”，都会在门禁层被当场逮捕。

### 定义 3.2（跨市场统一年化 K 线基数 `barsPerYear`）

为彻底消灭“日线公式一套代码、15 分钟线硬乘魔法常数一套代码”的量纲精神分裂，`src/domain/market-data/tdpy.js` 定义了统一的年化交易 K 线基数算子 `resolveBarsPerYear`：

$$N_{\text{bars/year}}(m, \Delta m) = \begin{cases} N_{\text{TDPY}}(m), & \text{日线 } (\Delta m = \text{1d}) \\[6pt] N_{\text{TDPY}}(m) \cdot \dfrac{M_{\text{session}}(m)}{\Delta m}, & \text{日内周期 } (\Delta m < M_{\text{session}}(m)) \end{cases} \tag{3.2}$$

其中四个原生市场的日历交易日数与单日交易分钟数 $(N_{\text{TDPY}}, M_{\text{session}})$ 严格给定为：加密市场 $(365, 1440)$、美股 $(252, 390)$、港股 $(242, 330)$、A 股 $(242, 240)$。例如，加密 `15m` 周期精确对应 $N_{\text{bars/year}} = 365 \times (1440/15) = 35{,}040$，加密 `1h` 对应 $8{,}760$，A 股 `15m` 对应 $242 \times (240/15) = 3{,}872$。当市场基数缺失或无法识别时，算子严格返回 `null` 而非静默回退到 `252`——因为在加密全年无休的周末用美股日历年化波动率，相当于穿着溜冰鞋去参加沙滩排球。

### 命题 3.3（自适应 $\sqrt{t+1}$ 分形成本锚与 $O(N)$ 分块 Neumaier 零抵消求和）

在任意时刻 $t \ge 0$（可见样本数 $n = t + 1$），定义无魔法常数的三层自适应前缀分形窗口（`deriveWindows` 与 `buildFractalMacroAnchorPath`）：

$$w_{\text{cost}}(t) = \max\!\big(5, \lfloor \sqrt{t+1} \rfloor\big), \quad w_{\text{recent}}(t) = \max\!\big(3, \lfloor \sqrt{w_{\text{cost}}(t)} \rfloor\big), \quad w_{\text{macro}}(t) = \min\!\big(t+1, 3 w_{\text{cost}}(t)\big) \tag{3.3}$$

记典型价格 $\tilde{P}_i = (H_i + L_i + C_i)/3$。中枢成本锚 $A_t$ 与宏观状态锚 $A_t^{\text{macro}}$ 分别定义为对应后缀窗口 $[t+1-w, t]$ 内的成交量加权典型价格（当窗口总成交量 $\sum V_i = 0$ 时平滑退化为等权均值）：

$$A_t = \frac{\sum_{i=t+1-w_{\text{cost}}(t)}^t \tilde{P}_i V_i}{\sum_{i=t+1-w_{\text{cost}}(t)}^t V_i}, \qquad [C_{\text{low},t}, C_{\text{high},t}] = A_t \big[1 - b_t,\; 1 + b_t\big] \tag{3.4}$$

其中动态半带宽 $b_t = \max\!\big(\hat{\sigma}_{\ln,t}\sqrt{\min(w_{\text{recent}}(t), m_t)},\; 0.005\big)$。

**数值稳定性证明（为什么朴素前缀和会在 Meme 币爆量后彻底失忆）**：若采用教科书式的朴素前缀和数组 $S_t = S_{t-1} + \tilde{P}_t V_t$ 并用 $S_t - S_{t-w}$ 计算滑动窗口，一旦历史上某根异常插针 K 线出现 $10^{11}$ 级别的极端成交额，而后续平静期单根成交额回落至 $10^3$，IEEE-754 双精度浮点数（53 位有效尾数，相对精度 $\epsilon_{\text{mach}} \approx 2.22 \times 10^{-16}$）在相减 $S_t - S_{t-w}$ 时会发生灾难性有效数字抵消（Catastrophic Cancellation），甚至出现 $S_t - S_{t-w} = 0$ 的幽灵归零！

为此，`intradayMicrostructure.js` 将序列按固定块长 $B = 64$（`MACRO_BLOCK_SIZE = 64`）分块，块内与跨块均采用 **Neumaier (1974) 改进型补偿求和算子**：在每一步累加 $(s, c) \leftarrow \text{Add}(s, c, x)$ 中记录舍入残差

$$s' = s + x, \qquad c' = c + \begin{cases} (s - s') + x, & |s| \ge |x| \\ (x - s') + s, & |s| < |x| \end{cases} \tag{3.5}$$

任意区间 $[a, b)$ 被拆解为首块残片、中间整块预聚合值与尾块残片三段补偿累加：由于 $w_{\text{macro}}(t) = O(\sqrt{t})$，每次查询跨越的块数至多为 $\lceil 3\sqrt{t}/64 \rceil + 2$，且每个元素从不经历跨全历史的巨大前缀相减，从而在保持紧凑扫描开销的同时，将浮点相对误差严格锁死在 $O(\epsilon_{\text{mach}})$ 量级。$\square$

### 命题 3.4（单遍 Welford 双重置 Session VWAP 与因果经验贝叶斯时槽去噪）

针对加密与全球跨时区日内交易，`intradayMicrostructure.js` 与 `intradaySessions.js` 引入两项核心微观结构算子：

1. **双重置在线 Welford 加权方差递推（`buildDualResetSessionVwapPath`）**：在 `UTC 00:00` 日切边界（$k_{24\text{h}} = \lfloor \text{ts}_{\text{ms}} / 86{,}400{,}000 \rfloor$）与每 8 小时一次的永续资金费率结算边界（$k_{8\text{h}} = \lfloor \text{ts}_{\text{ms}} / 28{,}800{,}000 \rfloor$，即 `00:00 / 08:00 / 16:00 UTC`）独立重置累加器。当新成交量 $V_t > 0$ 到达时，按 West/Welford 单遍数值稳定递推更新加权均值 $\mu_t$ 与二阶中心矩 $M_{2,t}$：
   $$W_t = W_{t-1} + V_t, \quad \delta_t = \tilde{P}_t - \mu_{t-1}, \quad \mu_t = \mu_{t-1} + \frac{V_t}{W_t}\delta_t, \quad M_{2,t} = M_{2,t-1} + V_t \delta_t (\tilde{P}_t - \mu_t) \tag{3.6}$$
   瞬时标准差为 $\sigma_{\text{vwap},t} = \sqrt{\max(0, M_{2,t}/W_t)}$。两套重置锚的相对偏离度 $|\mu_{24\text{h},t} - \mu_{8\text{h},t}| / \bar{\mu}_t$ 直接度量了日内多空趋势与资金费率周期的张力。
2. **严格 `< t` 因果经验贝叶斯时槽去噪（`createCausalDiurnalNormalizer`）**：将一天 $1440$ 分钟划分为 $S = \lfloor 1440/\Delta m \rfloor$ 个 UTC 时槽 $s(t) \in \{0, \dots, S-1\}$。在评估第 $t$ 根 K 线的真实波幅比 $y_t = \text{TR}_t / C_t$ 与对数收益平方 $r_t^2 = (\ln(C_t/C_{t-1}))^2$ 时，**严格先读取 $< t$ 的历史累加器，再更新第 $t$ 步状态**。为防止冷启动阶段单个槽位样本数 $n_{s,<t}$ 过小导致除零或方差爆炸，引入权重 $\lambda_0 = 3$（`DIURNAL_PRIOR_SHRINKAGE_WEIGHT = 3`）向全局历史前缀均值 $\bar{y}_{<t}$ 收缩：
   $$\hat{\mu}_s^{\text{shrunk}}(t) = \frac{\sum_{\tau < t,\, s(\tau)=s} y_\tau + \lambda_0 \bar{y}_{<t}}{n_{s,<t} + \lambda_0}, \qquad \phi_{\text{season}}(s, t) = \frac{\hat{\mu}_s^{\text{shrunk}}(t)}{\bar{y}_{<t}} \tag{3.7}$$
   经 $\text{TR}_t^{\text{deseas}} = \text{TR}_t / \phi_{\text{TR}}(s(t), t)$ 与 $r_t^{\text{deseas}} = r_t / \sqrt{\phi_{r^2}(s(t), t)}$ 去噪后，无论是在东京午休的死水时段，还是在纽约开盘叠加 `UTC 16:00` 资金费率结算的惊涛骇浪里，一单位去噪波动率都拥有跨全天可比的统计显著性。

---

## 4. 单调 AR(1) 门禁与有限分位回归周期定理：如何避免把短线做成传家宝

设当前价格相对于成本锚的无量纲偏离度为 $x_t = (P_t - A_t)/A_t$。在 `src/domain/formulas/core.js` 的 `meanReversionHalfLife` 中，我们对可见前缀序列 $\{x_i\}_{i=0}^t$（样本门禁 $n \ge 5$）拟合零截距一阶自回归模型 $x_i = \rho x_{i-1} + \varepsilon_i$：

$$\hat{\rho}_t = \frac{\sum_{i=1}^t x_i x_{i-1}}{\sum_{i=1}^t x_{i-1}^2} \tag{4.1}$$

### 4.1 四象限衰减拓扑与严格单调门禁

许多粗糙的统计套利脚本只要看到 $|\hat{\rho}_t| < 1$ 就欢天喜地地计算半衰期。然而离散时间动力学与连续 OU 过程有一个微妙但致命的差异：当 $-1 < \hat{\rho}_t < 0$ 时，条件期望轨迹 $\mathbb{E}_t[x_{t+k}] = \hat{\rho}_t^k x_t$ 每一步都在正负号之间剧烈翻转（锯齿振荡衰减，`decayMode = 'oscillating-decay'`），此时挂单做平滑均值回归无异于主动把脸伸进电风扇叶片里。

因此，Market Lab 严格区分四种衰减模态，并仅对**正自相关单调衰减模态（`monotonic-decay`）**签发内生周期通行证：

- $|\hat{\rho}_t| \ge 1 \implies \text{non-stationary}$（单位根或爆炸发散趋势，严禁逆势摸顶抄底，半衰期返回 `null`）；
- $\hat{\rho}_t = 0 \implies \text{immediate}$（白噪声瞬时无记忆）；
- $-1 < \hat{\rho}_t < 0 \implies \text{oscillating-decay}$（负自相关高频反抽锯齿，拒绝生成结构化持有计划）；
- $0 < \hat{\rho}_t < 1 \implies \text{monotonic-decay}$（严格单调均值回归），定义单步衰减率 $\lambda_t = -\ln \hat{\rho}_t > 0$ 与离散半衰期：

$$\text{HL}_t = \frac{\ln 2}{-\ln \hat{\rho}_t} > 0 \tag{4.2}$$

（在日内插针狙击 `intraday-pin-sniper` 中，进一步收紧为 $0.15 < \hat{\rho}_t < 0.92$，剔除接近白噪声的伪回归与接近随机游走的极慢僵尸回归。）

### 定理 4.1（代码库定理 1：单调 AR(1) 内生有限分位回归周期定理）

设资产处于单调衰减模态 $0 < \rho < 1$，半衰期为 $\text{HL} = \frac{\ln 2}{-\ln \rho} > 0$。记周期起点（或建仓成交价）为 $P_0 > 0$，冻结参考成本锚为 $A > 0$，方向符号 $\varsigma \in \{+1, -1\}$（多头 $\varsigma = +1$ 且满足折价缺口 $\Delta_A = \varsigma(A - P_0) > 0$；空头 $\varsigma = -1$ 对称成立）。对任意严格位于 $P_0$ 与 $A$ 开区间内部的目标价 $P_{\text{target}}$，定义目标修复分位数（Recovery Quantile）：

$$q = \frac{\varsigma(P_{\text{target}} - P_0)}{\varsigma(A - P_0)} \in (0, 1), \qquad P_{\text{target}}(q) = P_0 + q(A - P_0) \tag{4.3}$$

则在确定性条件期望骨架 $x_{t+h} = \rho^h x_t$ 下，偏离缺口收敛至剩余比例 $(1 - q)$ 所需的精确连续时间步 $H_{\text{raw}}(q)$ 与最小可执行整 K 线周期 $H_{\text{bars}}(q)$ 唯一给定为：

$$H_{\text{raw}}(q) = \text{HL} \cdot \log_2\!\left(\frac{1}{1 - q}\right), \qquad H_{\text{bars}}(q) = \left\lceil \text{HL} \cdot \log_2\!\left(\frac{1}{1 - q}\right) \right\rceil \tag{4.4}$$

且该算子满足以下三条精确代数性质（机械化验证见 `src/domain/__tests__/formalTheorems.test.js`）：

1. **二进分位精确地标（Dyadic Exactness）**：对任意正整数 $m \in \mathbb{N}_+$，取二进分位数 $q_m = 1 - 2^{-m}$（如 $q_1 = 1/2, q_2 = 3/4, q_3 = 7/8$），恒有 $H_{\text{raw}}(1 - 2^{-m}) \equiv m \cdot \text{HL}$；
2. **成交深度单调重绑定律（Fill-Depth Monotonicity）**：固定锚 $A$ 与绝对目标价 $P_{\text{target}} \in (P_0, A)$（以多头为例），若实际限价梯队在更深的价格 $P_{\text{fill}} < P_0$ 成交，则修复分位数 $q(P_{\text{fill}}) = \frac{P_{\text{target}} - P_{\text{fill}}}{A - P_{\text{fill}}}$ 关于 $P_{\text{fill}}$ 严格单调递减——等等，让我们精确求导避免直觉陷阱！对 $q(P_{\text{fill}}) = 1 - \frac{A - P_{\text{target}}}{A - P_{\text{fill}}}$ 关于 $P_{\text{fill}} < P_{\text{target}} < A$ 求导：
   $$\frac{\partial q}{\partial P_{\text{fill}}} = -\frac{A - P_{\text{target}}}{(A - P_{\text{fill}})^2} < 0 \implies P_{\text{fill}} \downarrow \;\Longrightarrow\; q(P_{\text{fill}}) \uparrow \;\Longrightarrow\; H_{\text{raw}}\big(q(P_{\text{fill}})\big) \uparrow \tag{4.5}$$
   即**更深的挂单成交价到达同一绝对目标价 $P_{\text{target}}$ 所需跨越的相对缺口分位 $q$ 严格增大，因而重绑定后的期望持有周期 $H_{\text{raw}}$ 严格延长**；
3. **周期波动率自洽标准化（Period-Scaled Z-Score）**：将 $H_{\text{bars}}(q)$ 代入年化波动率 $\sigma_{\text{annual}}$，得到内生周期波动率 $\sigma_{\text{period}}(q) = \sigma_{\text{annual}}\sqrt{H_{\text{bars}}(q)/N_{\text{bars/year}}}$ 与无偏偏离分数 $Z_t = x_t / \sigma_{\text{period}}(q)$。

**证明**：由零截距 AR(1) 递推关系，从初始偏离 $x_0 = (P_0 - A)/A \ne 0$ 出发经过 $h > 0$ 步后的条件期望偏离为 $\mathbb{E}_0[x_h] = \rho^h x_0$。目标价 $P_{\text{target}}(q) = P_0 + q(A - P_0)$ 对应的目标相对偏离度为：

$$x_{\text{target}} = \frac{P_0 + q(A - P_0) - A}{A} = (1 - q)\frac{P_0 - A}{A} = (1 - q)x_0$$

令 $\mathbb{E}_0[x_h] = x_{\text{target}}$，因 $x_0 \ne 0$ 且 $0 < 1 - q < 1$，约去 $x_0$ 得 $\rho^h = 1 - q$。两边取自然对数并利用 $0 < \rho < 1 \implies -\ln \rho > 0$：

$$h \ln \rho = \ln(1 - q) \iff h = \frac{-\ln(1 - q)}{-\ln \rho} = \frac{\ln 2}{-\ln \rho} \cdot \frac{\ln(1/(1-q))}{\ln 2} = \text{HL} \cdot \log_2\!\left(\frac{1}{1 - q}\right)$$

此即 $H_{\text{raw}}(q)$。由于离散交易只能在整根 K 线闭合/盘中计数上评估到期，最小覆盖整周期为 $H_{\text{bars}}(q) = \lceil H_{\text{raw}}(q) \rceil$。代入 $q_m = 1 - 2^{-m}$ 立得 $\log_2(1/2^{-m}) = m$，故 $H_{\text{raw}}(q_m) = m\cdot\text{HL}$；对 $q(P_{\text{fill}}) = 1 - \frac{A - P_{\text{target}}}{A - P_{\text{fill}}}$ 求导即得式 (4.5)，且因 $\frac{d H_{\text{raw}}}{dq} = \frac{\text{HL}}{(1-q)\ln 2} > 0$，链式法则保证 $\frac{\partial H_{\text{raw}}}{\partial P_{\text{fill}}} < 0$。证毕。$\blacksquare$

### 推论 4.2（渐近套牢股东悖论 / The Asymptotic Bagholder's Paradox）

在定理 4.1 中，若交易员将止盈目标执拗地设为“必须 100% 回到机构成本锚才平仓”（即令 $q \to 1^-$，$P_{\text{target}} \to A$），则期望恢复周期发散至正无穷：

$$\lim_{q \to 1^-} H_{\text{raw}}(q) = \lim_{q \to 1^-} \text{HL} \cdot \log_2\!\left(\frac{1}{1 - q}\right) = +\infty, \qquad \left.\frac{d H_{\text{raw}}}{dq}\right|_{q \to 1^-} = \frac{\text{HL}}{(1 - q)\ln 2} \to +\infty \tag{4.6}$$

> **幽默注记 4.1（从日内交易员到长期价值股东的相变）**：式 (4.6) 为金融市场中最普遍的人类心理幻觉提供了严格的解析判词。散户交易员最常说的一句咒语是：“我本来只是想做个 15 分钟超跌反弹，现在只要回本到均线 $A$ 我立刻就走。” 然而对数奇点 $-\log_2(1-q)$ 告诉我们：从 $q = 0$ 修复到 $q = 0.68$（约一倍标准差黄金分位，耗时 $1.64\,\text{HL}$）吃掉了绝大部分肉；而为了贪图最后那 $5\%$ 的回本执念（从 $q = 0.95$ 熬到 $q = 0.999$），你付出的时间成本不是增加 $5\%$，而是暴增 $\log_2(1000)/\log_2(20) \approx 2.31$ 倍直至无穷大——在这段漫长的等待里，原本的成本锚 $A_t$ 早已随宏观熊市下移，一笔短线插针单就这样完成了向“传给孙子的家族信仰仓”的热力学不可逆转化。因此在 `recoveryHorizonAudit.js` 中，任何 $q \ge 1$ 的输入都会被模型门禁无情拦截，并抛出精确状态码：`reason: 'asymptotic-quantile-horizon-infinite'`。

### 注记 4.2（交易所 VIP 手续费慈善协议 / The Exchange VIP Fee-Donation Protocol）

与 $q \to 1^-$ 对称的另一个实盘自杀行为发生在 $q \to 0^+$ 端：许多流行交易教程建议“一旦价格反弹浮盈哪怕一点点，立刻把止损上移到入场价 `0%` 保本（Breakeven Stop），实现零风险交易”。

在连续布朗运动局部时（Local Time）理论中，标准布朗运动从 $0$ 出发在任意无穷小时间 $(0, \epsilon)$ 内都会无穷次穿越 $0$；在离散高波 K 线里，当价格刚从 $P_{\text{entry}}$ 反弹 $0.3\sigma_{\text{bar}}$ 时就把止损推到 $P_{\text{entry}}(1 + f)$，其本质是在目标尚未触及前人为放置了一道贴身下吸收壁，导致绝大部分最终本可抵达 $q = 0.68$（或走出右尾主升浪）的样本路径在第一次正常回踩时被精准洗出局，净收益恒等于 $-f_{\text{drag}}$。我们在内部将其尊称为**“交易所 VIP 等级晋升慈善协议”**。在 Market Lab 中：

1. 均值回归腿（`intraday-pin-sniper` / `structural-repair`）严格要求价格至少推进至目标空间的 $68\%$（`ratchetTrigger = entry + 0.68 * reward`）后，才允许棘轮锁住 $38\%$ 浮盈；
2. 右尾突破腿（`session-squeeze-breakout` / `vol-breakout`）更是严格禁止在浮盈未达 **$2.5R$（2.5 倍初始止损距离）** 之前上移保本线（`ratchetTrigger = entry + 2.5 * risk`）。

---

## 5. `GetDelta` 价格走廊、对偶双射与二阶负凸性微积分

现在我们将内生周期 $H_{\text{bars}}$ 与波动率 $\sigma$ 注入集中流动性期权几何，构建统一定价走廊。

### 定义 5.1（`GetDelta` 正向价格带算子 `getDeltaBands`）

给定参考入场/中枢价格 $P_0 > 0$、离散周期 $H_{\text{bars}} > 0$、年化隐含（或去噪实现）波动率 $\sigma > 0$、方向斜率参数 $d \in [0, 1]$、尺度乘子 $z > 0$（默认 $z = 1$）以及年化 K 线基数 $N_{\text{bars/year}} > 0$。定义无标度时间波参数：

$$\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}, \qquad \omega = \sigma\sqrt{\tau} \tag{5.1}$$

在收敛域 $\omega \in (0, 1)$ 且 $r = \left(\frac{1+\omega}{1-\omega}\right)^2 z > 1$ 内，定义多头特征成本中心 $C_{\text{long}}$ 与对称几何价格走廊 $[P_{\text{low}}, P_{\text{high}}]$：

$$C_{\text{long}}(P_0, d, r) = P_0 \frac{(d\cdot r - d + 1)^2}{r}, \qquad P_{\text{low}} = \frac{C_{\text{long}}}{r}, \qquad P_{\text{high}} = C_{\text{long}} \cdot r \tag{5.2}$$

同时，对任意区间参数 $(C, r)$（$C > 0, r > 1$），定义归一化集中流动性价值曲线 $V(P; C, r)$：

$$V(P; C, r) = \begin{cases} P, & 0 < P \le C/r \\[6pt] \dfrac{2\sqrt{P \cdot C \cdot r} - P - C}{r - 1}, & C/r < P < C\cdot r \\[8pt] C, & P \ge C\cdot r \end{cases} \tag{5.3}$$

### 定理 5.2（代码库定理 2：`GetDelta` 五大基本代数恒等式与精确逆双射）

设 $P_0 > 0, r > 1, d \in [0, 1]$，多头参数由式 (5.2) 给出，空头对偶参数由 $r_{\text{short}} = 1/r$、$C_{\text{short}} = P_0 \frac{(d\cdot r_{\text{short}} - d + 1)^2}{r_{\text{short}}}$ 给出。则以下五条性质在定义域内**恒等成立**（见 `options.js`、`deltaBandOperators.js` 与 `formalTheorems.test.js`）：

1. **无条件内点性（Unconditional Interiority）**：对任意 $d \in [0, 1]$ 与 $r > 1$，参考价 $P_0$ 恒位于多头走廊与空头走廊闭区间内部，即 $P_{\text{low}} \le P_0 \le P_{\text{high}}$（当 $d=0$ 时 $P_0 = P_{\text{high}}$；当 $d=1$ 时 $P_0 = P_{\text{low}}$；当 $d=1/2$ 时 $P_{\text{high}}/P_0 = ((r+1)/2)^2$）；
2. **入场局部 Delta 斜率精确复原（Exact Local Slope Identity）**：价值曲线 $V(P; C_{\text{long}}, r)$ 在 $C^1(\mathbb{R}_{>0})$ 上连续可微，其在 $P_0$ 处的一阶导数恒等于输入斜率 $d$：
   $$V'(P_0; C_{\text{long}}, r) = \left.\frac{\sqrt{C_{\text{long}} \cdot r / P} - 1}{r - 1}\right|_{P = P_0} \equiv d \tag{5.4}$$
3. **空头 $(1 - d)$ 镜像对偶性（Short Dual Symmetry）**：空头特征成本严格等于斜率取 $1 - d$ 时的多头成本 $C_{\text{short}}(P_0, d, r) \equiv C_{\text{long}}(P_0, 1 - d, r)$，且空头镜像对冲头寸 $V_{\text{short}}(P) = C_{\text{short}} + P - V(P; C_{\text{short}}, r)$ 在 $P_0$ 处的净局部斜率恒为 $-d$；
4. **严格负定二阶曲率（Negative-Definite Concentrated Curvature）**：在开区间 $P \in (C/r, C\cdot r)$ 内，$V(P; C, r)$ 二阶光滑且曲率严格为负，区间外曲率恒为零：
   $$V''(P; C, r) = -\frac{\sqrt{C \cdot r}}{2(r - 1) P^{3/2}} < 0, \qquad P \in (C/r, C\cdot r) \tag{5.5}$$
5. **精确代数逆双射（`invertDeltaBand` Exact Bijection）**：给定任意观测走廊 $[P_{\text{low}}, P_{\text{high}}]$（$0 < P_{\text{low}} < P_{\text{high}}$）、内点 $P_0 \in [P_{\text{low}}, P_{\text{high}}]$、周期 $H_{\text{bars}} > 0$ 与 $z > 0$，只要 $r_{\text{obs}} = \sqrt{P_{\text{high}}/P_{\text{low}}} > z$，则逆映射 $\mathcal{F}^{-1}$ 无需任何数值迭代即可由闭式代数解唯一复原 $(\sigma_{\text{imp}}, d_{\text{imp}}, C_{\text{imp}})$：
   $$C_{\text{imp}} = \sqrt{P_{\text{low}} P_{\text{high}}}, \quad \varrho = \sqrt{\frac{r_{\text{obs}}}{z}}, \quad \omega_{\text{imp}} = \frac{\varrho - 1}{\varrho + 1} \in (0, 1), \quad \sigma_{\text{imp}} = \frac{\omega_{\text{imp}}}{\sqrt{\tau}}, \quad d_{\text{imp}} = \frac{\sqrt{P_{\text{high}}/P_0} - 1}{r_{\text{obs}} - 1} \tag{5.6}$$
   且满足正逆复合恒等式 $\mathcal{F}^{-1}\big(\mathcal{F}(\sigma, d)\big) \equiv (\sigma, d)$。

**证明**：
（1）记线性插值因子 $\theta(d) = d(r - 1) + 1$。因 $r > 1$ 且 $d \in [0, 1]$，有 $1 \le \theta(d) \le r$。注意到 $P_{\text{low}} = \frac{C_{\text{long}}}{r} = P_0 \frac{\theta(d)^2}{r^2} \le P_0$ 且 $P_{\text{high}} = C_{\text{long}} r = P_0 \theta(d)^2 \ge P_0$，故 $P_0 \in [P_{\text{low}}, P_{\text{high}}]$ 恒成立。

（2）在 $P \in (C/r, C\cdot r)$ 内对式 (5.3) 关于 $P$ 求一阶导：

$$V'(P) = \frac{1}{r - 1}\left(2\sqrt{C r}\cdot\frac{1}{2\sqrt{P}} - 1\right) = \frac{\sqrt{C r / P} - 1}{r - 1}$$

在左端点 $P = C/r$ 处 $V'(C/r) = \frac{r - 1}{r - 1} = 1$，在右端点 $P = C r$ 处 $V'(C r) = \frac{1 - 1}{r - 1} = 0$，与区间外两侧线性分支导数完全连续拼接，故 $V \in C^1(\mathbb{R}_{>0})$。将 $C_{\text{long}} r = P_0 \theta(d)^2$（且 $\theta(d) > 0$）代入 $P = P_0$：

$$V'(P_0; C_{\text{long}}, r) = \frac{\sqrt{\theta(d)^2} - 1}{r - 1} = \frac{d(r - 1) + 1 - 1}{r - 1} = d$$

（3）将 $r_{\text{short}} = 1/r$ 代入空头成本定义：

$$C_{\text{short}} = P_0 \frac{(d/r - d + 1)^2}{1/r} = P_0 r \left(\frac{d + (1 - d)r}{r}\right)^2 = P_0 \frac{((1 - d)r - (1 - d) + 1)^2}{r} = C_{\text{long}}(P_0, 1 - d, r)$$

于是由性质 (2)，未对冲多头镜像在 $P_0$ 处的剩余斜率为 $V'(P_0; C_{\text{short}}, r) = 1 - d$；而空头组合 $V_{\text{short}}(P) = C_{\text{short}} + P - V(P; C_{\text{short}}, r)$ 求导后在 $P_0$ 处的斜率为 $1 - (1 - d) = +d$（或按做空 1 单位标的计净敞口斜率为 $(1 - d) - 1 = -d$，与 `options.js` 中 `localSlopeAtEntry = remainingLongSlope - 1` 严格一致）。

（4）在开区间 $(C/r, C\cdot r)$ 内对 $V'(P) = \frac{\sqrt{Cr}\,P^{-1/2} - 1}{r - 1}$ 再求一次导数：

$$V''(P) = \frac{\sqrt{C r}}{r - 1} \left(-\frac{1}{2} P^{-3/2}\right) = -\frac{\sqrt{C \cdot r}}{2(r - 1) P^{3/2}}$$

因 $C > 0, r > 1, P > 0$，分母与分子根式严格为正，故 $V''(P) < 0$ 恒成立。

（5）设 $[P_{\text{low}}, P_{\text{high}}] = [C/r, C\cdot r]$，两端相乘得 $P_{\text{low}} P_{\text{high}} = C^2 \implies C_{\text{imp}} = \sqrt{P_{\text{low}} P_{\text{high}}}$；两端相除得 $P_{\text{high}}/P_{\text{low}} = r^2 \implies r_{\text{obs}} = \sqrt{P_{\text{high}}/P_{\text{low}}}$。由 $r_{\text{obs}} = \left(\frac{1+\omega}{1-\omega}\right)^2 z$ 且 $\omega \in (0, 1)$，开方得 $\varrho = \sqrt{r_{\text{obs}}/z} = \frac{1+\omega}{1-\omega} > 1$，解此莫比乌斯（Möbius）线性分式方程：

$$\varrho(1 - \omega) = 1 + \omega \iff \omega(\varrho + 1) = \varrho - 1 \iff \omega_{\text{imp}} = \frac{\varrho - 1}{\varrho + 1} \in (0, 1)$$

从而 $\sigma_{\text{imp}} = \omega_{\text{imp}} / \sqrt{\tau}$ 唯一确定。再由 $P_{\text{high}} = C_{\text{imp}} r_{\text{obs}} = P_0 \theta(d)^2$ 得 $\theta(d) = \sqrt{P_{\text{high}}/P_0}$，从而 $d_{\text{imp}} = \frac{\sqrt{P_{\text{high}}/P_0} - 1}{r_{\text{obs}} - 1}$。每一步均为双射，证毕。$\blacksquare$

下述交换图（Commutative Diagram）直观展示了正算子 `getDeltaBands` 与逆算子 `invertDeltaBand` 如何在不借助任何 Newton–Raphson 数值求根的前提下（避免隐含波动率曲面在深度虚值处的梯度消失病态），实现参数流形与观测价格区间流形之间的无损双射：

```text
   参数空间 M_param                                       价格走廊流形 M_band
 (P_0, H_bars, sigma, d, z)  ─── getDeltaBands (F) ───►  (P_0, P_low, C_long, P_high)
             ▲                                                        │
             │                                                        │
   sigma_imp = omega / sqrt(tau)                          r_obs = sqrt(P_high / P_low)
   d_imp = (sqrt(P_high/P_0)-1)/(r_obs-1)                 C_imp = sqrt(P_low * P_high)
             │                                                        │
             └─────── invertDeltaBand (F^-1) ◄────────────────────────┘
                      omega = (sqrt(r_obs/z) - 1) / (sqrt(r_obs/z) + 1)
```

正是依靠这一微秒级闭式逆映射，`intradayStrategySignals.js` 中的 `buildCausalSlotImpliedVolQuantiles` 才能在每一根日内 K 线上实时将动态成本带 $[C_{\text{low},t}, C_{\text{high},t}]$ 反演为结构隐含波动率 $\sigma_{\text{imp},t}$，进而在严格 `< t` 同 UTC 时槽历史队列中精确捕捉 $\le 25\%$ 分位的波动率极致压缩态。

### 命题 5.3（单根 K 线负凸性流血率与 LVR 同构恒等式）

对一个经一阶 Delta 对冲的集中流动性头寸 $\Pi_t = V(P_t) - V'(P_{t-1})(P_t - P_{t-1})$，由二阶泰勒展开 $\Delta \Pi_t = \frac{1}{2} V''(P_{t-1})(\Delta P_t)^2 + O(|\Delta P_t|^3)$，对单根 K 线收益方差 $\mathbb{E}[(\Delta P_t / P_{t-1})^2] = \sigma_{\text{bar}}^2 = \sigma^2 / N_{\text{bars/year}}$ 取期望，即得单根 K 线绝对流血额与相对流血率（`getDeltaBandCurvatureBleed`）：

$$\text{Bleed}_{\text{bar}}(P) = \frac{1}{2} |V''(P)| P^2 \sigma_{\text{bar}}^2 = \frac{\sqrt{C\cdot r \cdot P}}{4(r - 1)} \sigma_{\text{bar}}^2, \qquad \text{BleedRate}_{\text{bar}}(P) = \frac{\text{Bleed}_{\text{bar}}(P)}{P} = \frac{\sqrt{C\cdot r / P}}{4(r - 1)} \sigma_{\text{bar}}^2 \tag{5.7}$$

注意到当 $r \to 1^+$（即 LP 把流动性越缩越窄以追求高资本效率倍乘）时，分母 $(r - 1) \to 0^+$，负曲率流血率以 $(r-1)^{-1}$ 奇点爆炸！这就引出了集中流动性研究中的终极权衡：**区间到底应该缩到多窄才不会边际得不偿失？**

### 定理 5.4（代码库定理 3 与 4：CK 回文根式资本效率拐点与带持仓成本 Bachelier 解析希腊字母）

Market Lab 在风险与效率分析层进一步提供了两把精确闭式标尺：

1. **CK 资本效率五次方程与回文四次根式闭式解（`capitalEfficiency.js`）**：对算术非对称区间 $[P_0(1-x), P_0(1+\alpha x)]$（其中 $x \in (0,1)$ 为下方宽度，$\alpha \ge 0$ 为上方偏度），几何中点处的资本效率为 $\text{CE}(x, \alpha) = \frac{1}{1 - u}$，其中四次根比值 $u = \left(\frac{1-x}{1+\alpha x}\right)^{1/4} \in (0, 1)$。“每损失一单位资本效率所能换取的最大边际区间保护宽度”对应二阶导数拐点 $\frac{\partial^2 \text{CE}}{\partial x^2} = 0$，经代数化简精确等价于五次多项式根方程：
   $$3\alpha u^5 - 5\alpha u^4 - 5u + 3 = 0, \qquad u \in (0, 1) \tag{5.8}$$
   - 当对称建池 $\alpha = 1$ 时，$u = -1$ 为平凡因式，式 (5.8) 精确分解为 $(u + 1)(3u^4 - 8u^3 + 8u^2 - 8u + 3) = 0$。后者是经典的**回文倒数四次方程**（除以 $u^2$ 后令 $w = u + u^{-1}$ 化为二次方程 $3w^2 - 8w + 2 = 0$），解得精确根式闭式拐点：
     $$u^*(1) = \frac{4 + \sqrt{10} - \sqrt{8\sqrt{10} - 10}}{6}, \qquad x^*(1) = \frac{\sqrt{5 + 2\sqrt{10}}}{4} \approx 0.841265 \tag{5.9}$$
   - 当纯单边保护极限 $\alpha = 0$ 时，式 (5.8) 退化为 $-5u + 3 = 0 \implies u^*(0) = 3/5$，精确给出有理数拐点 $x^*(0) = 1 - (3/5)^4 = \frac{544}{625} = 0.8704$ 与 $\text{CE}^*(0) = 2.5$。
2. **现货持仓成本风险中性 Bachelier 期权模型（`bachelierCarryOption`）**：传统零漂移正态 Bachelier 模型在存在无风险利率 $r_f$ 与股息/资金费率收益 $q_y$ 时会违背现货平价关系。我们在 `deltaBandOperators.js` 中构造共享 Black–Scholes 风险中性远期 $F = S e^{(r_f - q_y)T}$、正态标准差 $\sigma_T = \sigma_N\sqrt{T}$、$d = (F - K)/\sigma_T$ 的正态期权算子：
   $$C = e^{-r_f T}\big[(F - K)\Phi(d) + \sigma_T \phi(d)\big], \qquad P = e^{-r_f T}\big[(K - F)\Phi(-d) + \sigma_T \phi(d)\big] \tag{5.10}$$
   其解析希腊字母 $\Delta, \Gamma, \Theta, \text{P}, \mathcal{V}_N$ 无条件严格满足看跌-看涨平价恒等式 $C - P \equiv S e^{-q_y T} - K e^{-r_f T}$（中心差分验证精度达 $10^{-11}$，见 `formalTheorems.test.js` 定理 4）。

---

## 6. $\sqrt{P}$ 等曲率限价梯队、首次穿越核与方差拖累消除

算出完美的价格走廊却用市价单（Market Order）一把梭哈，就像米其林三星主厨精心慢煮了 12 小时和牛，最后用挖掘机铲进客人嘴里。本节给出执行与仓位层的三大核心定理。

### 定理 6.1（代码库定理 6：$\sqrt{P}$ 等曲率 Maker 梯队的严格 AM–GM 下移偏置）

给定买方挂单走廊上界 $P_{\text{start}} > 0$（通常为信号收盘价 $C_t$）与走廊底界 $P_{\text{end}} \in (0, P_{\text{start}})$（通常为 $\text{GetDelta}_{\text{low}}$ 或局部插针底）。定义三档递增权重 $w = [0.25, 0.35, 0.40]$（`MAKER_LADDER_WEIGHTS`）的 **$\sqrt{P}$ 等间距插值限价梯队**（`interpolateSqrtRungs`）：

$$P_k^{\text{sqrt}} = \Big((1 - t_k)\sqrt{P_{\text{start}}} + t_k\sqrt{P_{\text{end}}}\Big)^2, \qquad t_k = \frac{k}{K - 1} \in \left\{0, \frac{1}{2}, 1\right\} \tag{6.1}$$

记同分位点的传统算术等间距网格为 $P_k^{\text{arith}} = (1 - t_k)P_{\text{start}} + t_k P_{\text{end}}$。则对任意内部档位 $t_k \in (0, 1)$ 及任意 $P_{\text{start}} \ne P_{\text{end}}$，恒有**严格下移不等式**：

$$P_k^{\text{sqrt}} < P_k^{\text{arith}} \tag{6.2}$$

特别地，在中点档 $t_1 = 1/2$ 处，下移幅度恰好等于两边界根号差的平方的四分之一：

$$P_1^{\text{arith}} - P_1^{\text{sqrt}} = \frac{P_{\text{start}} + P_{\text{end}}}{2} - \left(\frac{\sqrt{P_{\text{start}}} + \sqrt{P_{\text{end}}}}{2}\right)^2 = \frac{\big(\sqrt{P_{\text{start}}} - \sqrt{P_{\text{end}}}\big)^2}{4} > 0 \tag{6.3}$$

**证明**：函数 $\psi(u) = u^2$ 在 $\mathbb{R}_{>0}$ 上二阶导数 $\psi''(u) = 2 > 0$，故严格凸。对任意 $u_0 = \sqrt{P_{\text{start}}} \ne u_1 = \sqrt{P_{\text{end}}}$ 与 $t \in (0, 1)$，由严格 Jensen 不等式立得：

$$P_k^{\text{sqrt}} = \psi\big((1 - t)u_0 + t u_1\big) < (1 - t)\psi(u_0) + t\psi(u_1) = (1 - t)P_{\text{start}} + t P_{\text{end}} = P_k^{\text{arith}}$$

当 $t = 1/2$ 时直接展开平方即得式 (6.3)，等价于经典 AM–GM 不等式 $\sqrt{P_{\text{start}} P_{\text{end}}} < \frac{P_{\text{start}} + P_{\text{end}}}{2}$ 的半和形式。证毕。$\blacksquare$

> **微观结构含义（防清算毒流 + 等曲率流动性增量）**：在 Uniswap v3 几何中，虚拟代币储备变化量 $\Delta y = L \cdot \Delta(\sqrt{P})$ 与 $\sqrt{P}$ 呈严格线性关系，因此式 (6.1) 在每一档之间分配了均匀的集中流动性曲率步长；同时，式 (6.3) 叠加金字塔递增权重 `[0.25, 0.35, 0.40]`（把 75% 的重仓压在中深档）以及资金费率拥挤度驱动的底界深移，确保在永续合约多头连环爆仓的最初几秒钟里，我们只用 `25%` 侦察兵试水，把真正的重装火力留给强平盘枯竭的针尖底部，同时享受 Maker 挂单费率折扣 $\kappa_{\text{maker}} = 0.675$。

### 定理 6.2（代码库定理 5：马尔可夫吸收壁首次穿越守恒与双墙德摩根共振）

挂得越深，均价越优，但踏空概率（价格未触及限价单就直接飞向止盈位 $P_{\text{target}}$）也越高。为定量求解这一权衡，`src/domain/market-model/firstPassage.js` 中的 `solveFirstPassage` 将对数价格区间 $[\ln(P_{\text{rung}}/P_t), \ln(P_{\text{target}}/P_t)]$ 离散为 $G$ 个有限体积网格（默认 $G = 61$），在包含 $R$ 个隐状态分支的均值回归-漂移马尔可夫链下，按精确无重归一化双侧吸收边界递推 $h = 1, \dots, H$ 步，时间复杂度为 $O\big(R G^2 + H(R^2 G + R G^2)\big)$，并在每一步强制校验**概率质量守恒不变量**：

$$p_{\text{fillBeforeTarget}}(h) + p_{\text{targetBeforeFill}}(h) + p_{\text{neither}}(h) \equiv 1 \qquad (\text{误差容限 } \le 10^{-12}) \tag{6.4}$$

由此导出整座梯队的期望成交份额 $\mathbb{E}[\text{FillShare}] = \sum_{k=1}^3 w_k p_{\text{fill},k}$ 与条件概率加权入场均价。此外，当链上捕获到现价下方的 Uniswap v3 巨鲸厚流动性墙（归一化邻近匹配强度 $S_{\text{LP}} \in [0, 1]$）或期权做市商正 Gamma 支撑墙（强度 $S_{\Gamma} \in [0, 1]$）与 `GetDelta.low` 走廊重合时，`intradayResonance.js` 通过独立事件的**德摩根概率并集（Probabilistic Union）**合成共振强度：

$$S_{\text{joint}} = 1 - (1 - S_{\text{LP}})(1 - S_{\Gamma}) \in [0, 1] \tag{6.5}$$

当 $S_{\text{LP}} > 0$ 且 $S_\Gamma > 0$ 同时触发时，标记为最高等级 `dual-wall` 双墙物理支撑共振。

### 命题 6.3（$6 f_{\text{roundtrip}}$ 摩擦壁垒、方向性止损不变量与 $-\frac{1}{2}\sigma^2$ 方差拖累消除）

每一笔候选交易在进入状态机前，必须同时通过 `makerLadderRules.js` 的三道铁律：

1. **双边摩擦壁垒与非对称赔率门禁（`evaluateFeeBarrier`）**：预期毛收益空间与盈亏比必须同时满足
   $$\text{GrossSpace} = \varsigma \frac{P_{\text{target}} - \bar{P}_{\text{entry}}}{\bar{P}_{\text{entry}}} \ge 6 f_{\text{roundtrip}}, \qquad \frac{|P_{\text{target}} - \bar{P}_{\text{entry}}|}{|\bar{P}_{\text{entry}} - P_{\text{stop}}|} \ge 1.6 \tag{6.6}$$
   为什么是 $6 f_{\text{roundtrip}}$ 而不是 $1 f_{\text{roundtrip}}$？因为部分成交、止损磨损与波动滑点意味着任何毛空间不足 6 倍双边手续费的所谓“高频信号”，其数学期望净值都是在替撮合引擎交电费。
2. **方向性止损钳制不变量（`clampStopPrice`）**：设最大允许单笔止损距离为 $d_{\max}$（默认 $0.12$，日内动态收紧），最小防重叠缓冲为 $\epsilon_{\text{buf}} = 0.001$。则多空止损价必须严格服从反对称极值算子：
   $$
   \begin{aligned}
   P_{\text{stop}}^{\text{long}} &= \min\!\Big(P_{\text{entry}}(1 - \epsilon_{\text{buf}}),\; \max\!\big(P_{\text{cand}},\; P_{\text{entry}}(1 - d_{\max})\big)\Big) < P_{\text{entry}} \\
   P_{\text{stop}}^{\text{short}} &= \max\!\Big(P_{\text{entry}}(1 + \epsilon_{\text{buf}}),\; \min\!\big(P_{\text{cand}},\; P_{\text{entry}}(1 + d_{\max})\big)\Big) > P_{\text{entry}}
   \end{aligned} \tag{6.7}
   $$
   注意多单内层是 **`Math.max`**（把过深的无底洞止损向上托住以封顶最大亏损），空单内层是 **`Math.min`**（把过高的空头止损向下压住）。把这两个算子写反会发生什么喜剧效果，请直接翻阅附录 B 的法医尸检报告第 1 号案件。
3. **恒定风险预算仓位消除 $-\frac{1}{2}\sigma^2$ 方差拖累（`computeConstantRiskWeight`）**：设单槽风险预算为 $\mathcal{B}_{\text{risk}}$（默认 $4\%$），标的单笔止损距离为 $d_{\text{stop},t} = |P_{\text{entry},t} - P_{\text{stop},t}| / P_{\text{entry},t} > 0$，动态仓位权重定义为：
   $$w_t = \min\!\left(w_{\max},\; \frac{\mathcal{B}_{\text{risk}}}{d_{\text{stop},t}}\right) \tag{6.8}$$

**消除波动率税的简短证明**：设资产瞬时价格服从带时变波动率 $\sigma_t$ 的几何扩散 $dP_t / P_t = \mu_t\,dt + \sigma_t\,dB_t$，账户按比例 $w_t$ 配置该资产，则账户净值 $W_t$ 服从 $dW_t / W_t = w_t \mu_t\,dt + w_t \sigma_t\,dB_t$。由 Itô 引理，对数净值增长率（几何复利漂移）为：

$$d\ln W_t = \left(w_t \mu_t - \frac{1}{2} w_t^2 \sigma_t^2\right) dt + w_t \sigma_t\,dB_t \tag{6.9}$$

若采用幼稚的“每次信号全仓 100% 梭哈”（$w_t \equiv 1$），一旦市场进入恐慌期导致波动率放大 $3$ 倍（$\sigma_t \to 3\sigma_0$），方差拖累项 $-\frac{1}{2}\sigma_t^2$ 会**暴增 $9$ 倍**，哪怕信号胜率与期望算术收益 $\mu_t = 0$ 毫发无损，账户净值也会以 $\exp(-\frac{9}{2}\sigma_0^2 t)$ 的速度神秘蒸发！反之，在 Market Lab 中，止损距离与局部波动率同阶成正比 $d_{\text{stop},t} = c \cdot \sigma_{\text{bar},t}$，代入式 (6.8) 得 $w_t \le \frac{\mathcal{B}_{\text{risk}}}{c \cdot \sigma_{\text{bar},t}}$，从而式 (6.9) 中的二次方差拖累项被一致有界锁死：

$$\frac{1}{2} w_t^2 \sigma_{\text{bar},t}^2 \le \frac{\mathcal{B}_{\text{risk}}^2}{2 c^2} = \text{const.} \tag{6.10}$$

波动越大，仓位自动按反比收缩；平静压缩期突破止损极窄，仓位自动顶满上限 $w_{\max}$。这就是为什么职业交易台活得像寿星，而全仓复利战神活得像流星。$\square$

### 注记 6.1（非参数重现期与对数-对数 Greenwood 生存置信带）

当价格处于极端折价/溢价态而尚未满足单调 AR(1) 参数假设时，`latentRecurrence.js` 中的 `deriveStateRecurrence` 提供了严格前缀因果的 **Kaplan–Meier 非参数生存分析**兜底：统计历史同等级偏离态的首次回归间隔（含右删失当前未闭合周期），估算生存率 $\hat{S}(h) = \prod_{j: \tau_j \le h} \big(1 - d_j / n_j\big)$。尤为关键的是，普通线性 Greenwood 标准误 $\hat{S}(h) \pm 1.96\hat{\sigma}_G(h)$ 在小样本尾部经常闹出“生存概率置信上限大于 $100\%$ 或下限小于 $0\%$”的统计学笑话；Market Lab 采用 **Kalbfleisch–Prentice 对数-对数变换（Log-Log Complementary Transformation）** $\vartheta(h) = \ln(-\ln \hat{S}(h))$ 构造 95% 置信区间：

$$\text{CI}_{0.95}\big(S(h)\big) = \left[\hat{S}(h)^{\exp(+1.96\,\hat{\sigma}_{\vartheta})},\; \hat{S}(h)^{\exp(-1.96\,\hat{\sigma}_{\vartheta})}\right] \subset [0, 1] \tag{6.11}$$

从代数上确保任意样本量下的生存概率上下界恒严格落于物理概率单纯形 $[0, 1]$ 内部（见 `formalTheorems.test.js` 第 271–283 行）。

---

## 7. 三大状态机与截面资金轮动：从压路机前捡钢镚到跳上驾驶室

有了第 3–6 节的全部纯函数算子，我们现在可以将原本水火不容的三种盈利模式——**负凸性收租（Short Gamma Carry）**、**肥尾趋势突破（Long Convexity Trend）**与**超跌插针均值回归（Pin-Bar Mean Reversion）**——编织进同一个零未来泄露的有限状态自动机（见 `intradayLpHybridEngine.js`、`alphaHybridEngine.js` 与 `intradayStrategySignals.js`）。

```mermaid
stateDiagram-v2
    [*] --> Flat: 初始化 / 冷却完毕 (index >= cooldownUntil)

    Flat --> LpCarry: 双VWAP收敛 且 NetCarry > 1.15 * BleedRate
    Flat --> SqueezeBreakout: 同槽IV分位 <= 25% 且 量比 >= 1.6 上破成本带
    Flat --> PinSniper: 0.15 < rho < 0.92 且 下影刺穿 GetDelta.low

    LpCarry --> SqueezeBreakout: 现价上破 GetDelta.high (立即撤池·零恋战切右尾趋势!)
    LpCarry --> PinSniper: 现价下破 GetDelta.low (撤池转 √P 梯队接针)
    LpCarry --> Flat: 锚发散 / Carry跌破流血率 / 周期到期收租结算

    SqueezeBreakout --> Flat: 收盘跌破 costLow / 结算前30m未脱离成本区衰减平仓
    PinSniper --> Flat: 触及 q=0.68 有限分位止盈 / 棘轮锁利 / 止损或周期到期
```

### 7.1 三大日内/多周期子策略的精确切换判据

在每一根闭合 K 线 $t$ 上，系统仅凭前缀状态 $\mathcal{F}_t$ 产生 $t+1$ 根 K 线的待执行动作（`pendingAction`，绝不在当根收盘价自成交！）：

1. **策略一：日内插针狙击（`intraday-pin-sniper`）**
   - **触发门禁**：宏观非瀑布崩盘（`!isWaterfall`）；收盘价低于 $\max(\text{VWAP}_{24\text{h}}, \text{VWAP}_{8\text{h}})$；下影线最低点刺穿以 Session VWAP 为锚计算的 `GetDelta.low` 且锤子线/阳包阴实体收于当根振幅 $45\%$ 以上；自回归系数严格落入单调回归带 $0.15 < \hat{\rho}_t < 0.92$。
   - **计划生成**：调用定理 4.1 固定有限修复分位 $q = 0.68$（绝不等 $q=1$！），结合 $\sqrt{P}$ 三档限价梯队、`Math.max` 止损钳制、$6f_{\text{roundtrip}}$ 壁垒与双墙共振增益 `resolveSignalResonance`。
2. **策略二：时槽波动压缩突破（`session-squeeze-breakout`）**
   - **触发门禁**：通过 `invertDeltaBand` 反演每根 K 线动态成本带的隐含波动率 $\sigma_{\text{imp},t}$，在**严格 `< t` 同 UTC 时槽历史经验分布**（`buildCausalSlotImpliedVolQuantiles`）中分位数 $\le 25\%$（真正的同槽位历史级波动率挤压！）；当根因果时槽量比 `slotVolumeRatio >= 1.6` 放量阳线上破 `costHigh`，且双锚未过度发散。
   - **无上限右尾退出与结算前衰减保护**：令 `targetPrice = null`、`trailMode = 'uncapped-cost-low-close'`——只要收盘价站在自适应下轨 `costLow` 之上，利润完全不设上限，且棘轮保本锁延迟至 $> 2.5R$ 之后触发；反之，若距下一个 `8h` 资金费率结算不足 $30$ 分钟（`shouldExitPreSettlementDecay`），价格仍未脱离入场成本区 $1\times\text{ATR}$ 且动量转负，则在结算套利盘砸盘前果断平仓离场。
3. **策略三：二阶曲率收租与趋势无缝混合机（`intraday-lp-hybrid`）**
   - **收租态准入**：当 `UTC 24h VWAP` 与 `8h Funding VWAP` 收敛（相对分歧 $\le \min(0.5 b_{\Delta}, 0.025)$），价格处于 `GetDelta` 走廊内部，且单根 K 线预期手续费加资金费率净收租严格跑赢负凸性流血率：
     $$\text{Carry}_{\text{net,bar}} = \text{Carry}_{\text{fee,bar}} + \text{Carry}_{\text{funding,bar}} > 1.15 \cdot \text{BleedRate}_{\text{bar}} \tag{7.1}$$
     系统部署 Delta 中性集中流动性头寸收割时间价值与波动噪音。
   - **压路机来临时的凌波微步**：一旦某根 K 线价格强势上破 $\text{GetDelta}_{\text{high}}$（或确认突破 `costHigh`），状态机在当根立刻发出 `withdrawLp = true` 撤回全部流动性（将无常损失截断在摇篮里），并在同一拍无缝衔接生成 `session-squeeze-breakout` 突破多单信号！也就是说，当蒸汽压路机开过来时，我们不仅第一时间把钢镚揣进兜里跳出铁轨，还顺手扒上了压路机的顺风车。

### 7.2 截面闲置现金回收速度与 Woodbury 低秩精度矩阵

单标的策略无论多么精妙，总有 $50\% \sim 70\%$ 的时间处于空仓等待或限价梯队部分成交状态。`portfolioRotationEngine.js` 在全球跨市场旗舰池（18 标的）与加密 12 主流币日内池（`15m` / `1h`）上引入了严格无前视的 $T-1 \to T$ 截面资金回收引擎：当多个空仓标的在 $t-1$ 收盘同时发出合格信号时，系统按**每单位持有 K 线的内生预期净收益速度（`scoreRotationCandidate`）**进行截面降序排位：

$$\text{Score}_k(t-1) = \max\!\left(0,\; \frac{\mathbb{E}_{t-1}[\text{Upside}_k] - 2 f_{\text{roundtrip}}}{H_{\text{bars},k}(t-1)}\right) \tag{7.2}$$

为什么除以 $H_{\text{bars},k}$ 至关重要？因为预期净赚 $4\%$ 但半衰期长达 $40$ 根 K 线的僵尸回归标的，其资金周转效率远不如预期净赚 $2.2\%$ 但仅需 $6$ 根 K 线即可完成修复并把现金释放给下一棒的高弹性标的！

### 命题 7.1（Sherman–Morrison–Woodbury $O(Mk^2)$ 精度求逆 vs. 2026 稠密矩阵乘法下界）

设组合池包含 $M$ 个资产（如 $M = 50 \sim 500$），其单步收益率协方差矩阵由 $k$ 个共同风险因子（市场 Beta、资金费率拥挤因子、板块动量，$k \ll M$）与特质性正定对角方差矩阵 $D = \text{diag}(d_1, \dots, d_M) \succ 0$ 组成：

$$\Sigma = B F B^\top + D \in \mathbb{R}^{M \times M}, \qquad B \in \mathbb{R}^{M \times k},\; F \in \mathbb{R}^{k \times k}_{\succ 0} \tag{7.3}$$

则由 **Sherman–Morrison–Woodbury (1950) 恒等式**，精度矩阵 $\Sigma^{-1}$ 存在精确解析分解：

$$\Sigma^{-1} = D^{-1} - D^{-1} B \Big(F^{-1} + B^\top D^{-1} B\Big)^{-1} B^\top D^{-1} \tag{7.4}$$

计算任意风险预算向量 $\Sigma^{-1} v$ 仅需对角缩放与一个 $k \times k$ 小核心矩阵 $C_k = F^{-1} + B^\top D^{-1} B$ 的 Cholesky 分解，总浮点运算次数严格为 $O(Mk^2 + k^3)$。

**证明**：直接将式 (7.3) 与式 (7.4) 右乘展开：

$$
\begin{aligned}
(B F B^\top + D)\Sigma^{-1} &= B F B^\top D^{-1} - B F (B^\top D^{-1} B)(F^{-1} + B^\top D^{-1} B)^{-1} B^\top D^{-1} \\
&\quad + I_M - B(F^{-1} + B^\top D^{-1} B)^{-1} B^\top D^{-1} \\
&= I_M + B F \Big[ I_k - \big(B^\top D^{-1} B + F^{-1}\big)(F^{-1} + B^\top D^{-1} B)^{-1} \Big] B^\top D^{-1} \\
&= I_M + B F [I_k - I_k] B^\top D^{-1} = I_M
\end{aligned}
$$

因 $D \succ 0$ 且 $F \succ 0$，内层对称矩阵 $F^{-1} + B^\top D^{-1} B \succ 0$ 恒可逆。证毕。$\square$

> **幽默注记 7.1（为什么我们在 `UTC 16:00` 不用 $O(M^{9/4})$ 银河算法乘矩阵）**：就在本月（2026 年 11 月），理论计算机科学界关于矩阵乘法指数 $\omega$ 稠密下界突破 $9/4 = 2.25$ 的消息让复杂度理论家们欣喜若狂。诚然，在渐近记号的大 $O$ 天堂里，当宇宙中的山寨币数量 $M \to 10^{10^{80}}$ 时，快速张量秩算法终将击败高斯消元；但它们隐藏的前置常数（Galactic Constants）比整个去中心化金融的总锁仓量还要大几十个数量级。而在地球上的周三下午 `UTC 16:00` 资金费率结算那一秒，50 个永续合约的相关系数瞬间塌缩到 $k = 2$ 个主因子（“比特币打喷嚏因子”与“高杠杆多头连环踩踏因子”）：稠密 $O(M^3)$ 求逆甚至还来不及在病态条件数下完成主元消去，式 (7.4) 的 Woodbury 分解只做了一次 $2 \times 2$ 矩阵求逆和两次向量内积，在浏览器单帧 `16.6ms` 渲染预算还剩 `16.58ms` 时就已经算完仓位去喝咖啡了。

### 7.3 跨市场微观结构适配矩阵：同一套公理如何横跨加密 15m、美股与 A+H 股？

许多策略一旦离开最初拟合的市场便迅速水土不服，根源在于将特定交易制度硬编码进了价格算子。在 Market Lab 的预设组合池（`portfolioRotationPresets.js` 中的 `ROTATION_PRESETS`）中，底层核心公式不改一行，仅由原生市场元数据自动投影出匹配的微观结构约束：

| 预设截面池 / 资产域                                               | 典型周期与 $N_{\text{bars/year}}$        | 单日交易时长与时槽结构                        | 结算/交割微观摩擦特征                      | 激活的核心状态机分支                                                           |
| :---------------------------------------------------------------- | :--------------------------------------- | :-------------------------------------------- | :----------------------------------------- | :----------------------------------------------------------------------------- |
| **加密 15m 日内轮动** (`crypto-intraday-15m`, 12 主流币)          | `15m` · $35{,}040$                       | $1440\text{ min}$ · $96$ 个 UTC 时槽          | `00/08/16 UTC` 资金费率结算尖峰 + T+0 双向 | `intraday-lp-hybrid`, `session-squeeze-breakout`, `intraday-pin-sniper`        |
| **加密 1h 日内轮动** (`crypto-intraday-1h`, 12 主流币)            | `1h` · $8{,}760$                         | $1440\text{ min}$ · $24$ 个 UTC 时槽          | 欧美重叠盘量能跃迁 + 8h 资金费率记忆       | 同槽 IV 分位压缩突破 + $\sqrt{P}$ 梯队接针                                     |
| **美股科技算力池** (`us-tech-leaders`, `NVDA/META/AVGO` 等)       | `1d` · $252$（日内 `15m` · $6{,}552$）   | $390\text{ min}$ · 盘前盘后跳空缺口           | 开盘跳空保护 `maxGapRatio` + 期权 Gamma 墙 | `vol-breakout`（无上限右尾）+ `structural-repair`                              |
| **A 股 + 港股核心龙头** (`cn-hk-growth`, `600519/300750/0700.HK`) | `1d` · $242$                             | A 股 $240\text{ min}$ / 港股 $330\text{ min}$ | A 股 T+1 隔夜锁仓约束、涨跌停板与午休截断  | `deriveShortHoldWindow`（严格 $H_{\text{bars}} \ge 1$ 整会话门禁）+ 成本带修复 |
| **全球跨资产旗舰池** (`global-flagship`, 18 标的)                 | 异构混合（逐标的独立解析 `barsPerYear`） | 跨时区异步闭合 K 线                           | 闲置 USDT/USD 现金跨时区接力周转           | 按式 (7.2) $\text{Score}_k$ 统一量纲排序轮动                                   |

---

## 8. 超高工程硬度：为什么 99% 的量化论文死在 Jupyter，而 Market Lab 跑在纯静态浏览器里？

在学术界，一篇量化论文的生命周期通常结束于作者导出最后一张精心挑选起止日期的 Matplotlib 净值图；而在工程界，那恰恰是一场灾难的开始。Market Lab 的设计信条是 **Zero-Damping（零阻尼、零演戏代码、零前视污染）**——项目的工程底座硬度必须配得上它的数学定理硬度。

```mermaid
flowchart LR
    subgraph Infra["Infrastructure (外部适配层)"]
        B["binancePublicClient.js / public/data/*.csv"]
        V["velaChartAdapter.js / HQChart"]
    end

    subgraph Domain["src/domain/ (零外部依赖纯数学内核)"]
        MD["market-data/<br/>tdpy · cost (Neumaier)<br/>intradaySessions (Welford/Kim-Hansen)"]
        FM["formulas/<br/>options (GetDelta) · deltaBandOperators<br/>shortHold (Theorem 1) · lp · capitalEfficiency"]
        SP["strategy-planning/<br/>makerLadderExecution · firstPassage<br/>intradayLpHybrid · portfolioRotation"]
        MD --> FM --> SP
    end

    subgraph App["Stores & Components (MVVM / CQRS)"]
        ST["Pinia labStore (单一状态源与命令层)"]
        UI["紧凑主工作台 TopBar / VelaChart / StrategyHud"]
        FS["懒加载 ?view=formula-studio (真实行情直驱 3D 曲率井)"]
        ST --> UI
        ST --> FS
    end

    B --> ST
    ST --> Domain
    UI --> V
```

### 8.1 四重架构反腐门禁（Mechanical Architecture Gates）

Market Lab 是一个**零后端纯静态部署系统**（`pnpm run build` 直接生成静态 `dist/`，不依赖任何黑箱云端数据库或偷偷重算历史的后门接口），并在 CI 与本地 Git Hook 中设立了四道带负样本自检（`--self-test`）的刚性守门员：

1. **领域层绝对纯净门禁（`scripts/check-domain-boundaries.mjs`）**：整个 `src/domain/` 严禁 `import` 任何 `vue`、`pinia`、`hqchart`、`@luxalgo/vela`、`jquery`，严禁访问 `document`、`localStorage` 或 `fetch`；更进一步，底层行情事实模块 `src/domain/market-data/` **严禁反向依赖**上层 `formulas/`、`strategy-planning/` 或 `replay/`。历史豁免白名单容量被焊死为 `LEGACY_ALLOWLIST.size === 0`。
2. **CQRS 单向数据流门禁（`scripts/check-cqrs-boundaries.mjs`）**：所有 Vue 展示组件严禁通过 `v-model="input.xxx"` 或 `props.input.xxx = ...` 穿透篡改 Store 状态，一切状态变更必须显式派发命令（Command），所有公式展示走纯函数查询（Query）。
3. **单文件认知负荷上限（`scripts/check-file-size.mjs`）**：源码文件预警线 `450` 行、硬阻断线 `500` 行，从物理上消灭动辄三千行的“意大利面条式上帝类”。
4. **价格语义绝对隔离（Semantic Isolation）**：严格区分现价 `markPrice`、建仓均价 `entryPrice`、自适应成本锚 `costAnchor`、期权行权价 `strikePrice` 与 LP 入池起始价 `startPrice`；风险层（如 Black–Scholes、LP 对冲库存、资金费率归因 `portfolioResearch.js`）在缺少校准输入时诚实返回 `null` 与 `missingInputs` 清单，绝不用 `0` 伪造精确感。

### 8.2 TradingView Pine Script 双语 30/30 机器精度等价与 3D 曲率演播室

许多交易员都经历过“Python 回测夏普 3.5，移植到 TradingView K 线图上信号全对不上”的灵异事件。Market Lab 在仓库根目录维护了生产级 Pine Script 指标 `bl-esw-pinbar-market-lab.pine`，并通过 `src/test/pine-equivalence.test.js`（`pnpm run verify:pine`）在美股（`GOOG`, `AAPL`, `252`）、A 股（`600519`, `242`）与加密（`BTCUSDT`, `365`）跨市场真实序列上执行逐字段双语对拍：从前缀窗口 $(w_{\text{cost}}, w_{\text{recent}})$、成本锚 $A_t$、年化波动率 $\sigma_t$，到单调 AR(1) 系数 $\hat{\rho}_t$、半衰期 $\text{HL}_t$、恢复分位 $q_t$、整周期 $H_{\text{bars}}$ 乃至 `GetDelta` 上下轨与标准化 $Z_t$，**JavaScript 内核与 Pine 引擎的相对数值误差被严格验证小于 $10^{-10}$**！

同时，为了保持主交易工作台极度紧凑克制，我们将高交互性的二阶微积分可视化解耦至按需懒加载路由 `?view=formula-studio`——它绝不是脱离实盘的静态玩具动画，而是直接消费 `labStore` 当前真实标的与游标 `cursor` 处的实时状态，驱动 $V''(P)$ 3D 负凸性曲率势阱与首次穿越粒子轨迹演化。

### 8.3 拒绝“剧场测试”：机械化代数不变量验证矩阵

在大型软件工程演化中，最危险的腐败不是没有测试，而是充斥着 `expect(readFileSync('foo.js')).toMatch(/export function/)` 这类用正则表达式扫描源码文本的“剧场测试（Theater Tests）”——它们除了阻碍代码重构外，对数学正确性的保障恒等于零。Market Lab 彻底清除了所有源码字符串扫描与兼容字段套娃（`legacyAliases`），建立了纯数值与拓扑不变量驱动的七重验证矩阵：

| 验证门禁命令                        | 守护的数学 / 架构不变量                                                               | 容差 / 阻断标准                    |
| :---------------------------------- | :------------------------------------------------------------------------------------ | :--------------------------------- |
| `pnpm run check:domain-boundary`    | `src/domain/` 零 UI/DOM/网络依赖；`market-data/` 零向上反向引用；内置负样本必红自检   | `0` 违规（`LEGACY_ALLOWLIST = 0`） |
| `pnpm run check:cqrs`               | 组件层零 `v-model="input.*"` 与零 `props.input` 穿透赋值；严格 Command/Query 分离     | `0` 违规                           |
| `pnpm run check:size`               | 单源文件物理行数硬上限 $\le 500$ 行（预警线 $450$ 行），强制按领域职责正交拆分        | $> 500$ 行立即阻断提交             |
| `pnpm run verify:pine`              | JS `buildFormulaPath` 与 TradingView `bl-esw-pinbar-market-lab.pine` 跨市场 30 项对拍 | 相对数值误差 $< 10^{-10}$          |
| `pnpm run audit:formulas`           | Python 独立高精度科学计算栈复核核心定价、曲率、希腊字母与图表接线一致性               | 跨语言独立复核全绿                 |
| `formalTheorems.test.js`            | 定理 1–6：二进恢复周期、`GetDelta` 正逆双射、中心差分曲率、CK 根式解、吸收壁质量守恒  | 机器精度 $10^{-10} \sim 10^{-14}$  |
| `calculationBugRegressions.test.js` | 止损方向性钳制、对冲腿符号恒等式、空头分母基准、扣费净收益率闭合                      | 历史真实亏损病理 100% 封死         |

---

## 9. 结论（Conclusion）

量化交易从来不是寻找某一个预测未来的水晶球指标，而是在充满摩擦、季节性畸变、杠杆踩踏与均值回归陷阱的非平稳随机过程里，维持一套**代数自洽、风险有界、因果诚实**的凸性置换机器：在震荡收敛且收租跑赢 $|V''(P)|$ 流血率时做时间的朋友，在波动率极度压缩突破上轨的那一毫秒果断撤池跳上右尾趋势的蒸汽压路机，在恐慌清算插穿 `GetDelta.low` 时用 $\sqrt{P}$ 限价梯队冷静接走带血筹码并在有限分位 $q < 1$ 处优雅离场。

正如我们在整套代码库中所贯彻的那样：好的数学不需要魔法常数掩护，好的工程不需要兼容补丁演戏。愿你的前缀永远因果，愿你的止损永远用对 `Math.max`，愿你永远不必在 $q = 1$ 的无穷地平线上等待回本。

---

## 附录 A：补充代数引理的机械化验证细节

### 引理 A.1（CK 对称四次方程的精确降阶推导）

在式 (5.8) 中令 $\alpha = 1$，得 $3u^5 - 5u^4 - 5u + 3 = 0$。因 $u = -1$ 时 $-3 - 5 + 5 + 3 = 0$，作多项式长除得：

$$3u^5 - 5u^4 - 5u + 3 = (u + 1)(3u^4 - 8u^3 + 8u^2 - 8u + 3)$$

对 $u \in (0, 1)$，第二个因式两边同除以 $u^2 > 0$：

$$3\left(u^2 + \frac{1}{u^2}\right) - 8\left(u + \frac{1}{u}\right) + 8 = 0$$

令 $w = u + u^{-1} > 2$，利用 $u^2 + u^{-2} = w^2 - 2$，化为二次方程 $3(w^2 - 2) - 8w + 8 = 3w^2 - 8w + 2 = 0$。根为 $w_\pm = \frac{4 \pm \sqrt{10}}{3}$。因 $u \in (0,1) \implies w > 2$，唯一合法支为 $w_+ = \frac{4 + \sqrt{10}}{3} \approx 2.3874 > 2$（而 $w_- = \frac{4 - \sqrt{10}}{3} \approx 0.279 < 2$ 对应复共轭单位圆根）。再解 $u^2 - w_+ u + 1 = 0$ 并取 $(0,1)$ 支 $u^* = \frac{w_+ - \sqrt{w_+^2 - 4}}{2}$，化简即得式 (5.9) 的 `u*`；再由 $x^* = \frac{1 - (u^*)^4}{1 + (u^*)^4} = \frac{(u^*)^{-2} - (u^*)^2}{(u^*)^{-2} + (u^*)^2}$ 代入 $w_+$ 关系式，有理化后即得惊人简洁的双重根式 $x^*(1) = \frac{\sqrt{5 + 2\sqrt{10}}}{4}$。该恒等式在 `formalTheorems.test.js` 第 152–165 行以 $10^{-14}$ 精度持续守护。$\blacksquare$

### 引理 A.2（带现货持仓成本 Bachelier 期权的时间衰减 $\Theta$ 与平价守恒证明）

在式 (5.10) 中，远期价格 $F(T) = S e^{(r_f - q_y)T}$，标准差 $\sigma_T(T) = \sigma_N \sqrt{T}$，标准化距离 $d = (F - K)/\sigma_T$。利用标准正态密度恒等式 $(F - K)\phi(d) = d\sigma_T \phi(d)$ 以及 $\phi'(d) = -d\phi(d)$，先求看涨期权价值 $C = e^{-r_f T}[(F - K)\Phi(d) + \sigma_T\phi(d)]$ 对任意中间参数 $\xi$ 的偏导规律：

$$\frac{\partial}{\partial d}\Big[(F - K)\Phi(d) + \sigma_T\phi(d)\Big] = (F - K)\phi(d) - d\sigma_T\phi(d) \equiv 0 \tag{A.1}$$

这一优美的包络消去性质意味着在求导时可直接视 $d$ 为常数！于是对剩余到期时间 $T$ 求导（记日历时间导数 $\Theta_{\text{annual}} = -\frac{\partial V}{\partial T}$）：

$$
\begin{aligned}
\frac{\partial C}{\partial T} &= -r_f C + e^{-r_f T}\left[\frac{\partial F}{\partial T}\Phi(d) + \frac{\partial \sigma_T}{\partial T}\phi(d)\right] \\
&= -r_f C + (r_f - q_y) S e^{-q_y T}\Phi(d) + \frac{e^{-r_f T}\sigma_N \phi(d)}{2\sqrt{T}}
\end{aligned}
$$

注意到看涨期权现货 Delta 为 $\Delta_C = \frac{\partial C}{\partial S} = e^{-q_y T}\Phi(d)$，代入并取负号即得 `deltaBandOperators.js` 第 220–223 行统一适用于看涨与看跌的解析年化 $\Theta$ 闭式公式：

$$\Theta_{\text{annual}} = -\frac{\partial V}{\partial T} = r_f V - (r_f - q_y) S \Delta_V - \frac{e^{-r_f T}\sigma_N \phi(d)}{2\sqrt{T}} \tag{A.2}$$

将看涨与看跌相减，利用 $C - P = S e^{-q_y T} - K e^{-r_f T}$ 与 $\Delta_C - \Delta_P = e^{-q_y T}$，验证平价导数关系：

$$\Theta_C - \Theta_P = r_f(S e^{-q_y T} - K e^{-r_f T}) - (r_f - q_y) S e^{-q_y T} = q_y S e^{-q_y T} - r_f K e^{-r_f T} \tag{A.3}$$

与直接对平价右端关于 $-T$ 求导逐项吻合，无任何近似残差。$\blacksquare$

### 引理 A.3（多状态转换吸收壁首次穿越核的质量守恒归纳证明）

设隐状态数为 $R$，状态转移随机矩阵 $P_{\text{trans}} = [p_{ij}]_{R\times R}$ 满足 $\sum_{j=1}^R p_{ij} = 1$（$p_{ij} \ge 0$）。对数价格开区间 $(a, b)$ 划分为 $G$ 个互不相交网格单元 $\{I_g\}_{g=1}^G$，并在两侧补上无穷吸收半轴 $I_0 = (-\infty, a]$ 与 $I_{G+1} = [b, +\infty)$。对任意源点 $x \in (a, b)$ 与目标状态 $j$，单步高斯转移概率向量 $K^{(j)}(x) = \big(k_0^{(j)}(x), k_1^{(j)}(x), \dots, k_G^{(j)}(x), k_{G+1}^{(j)}(x)\big)$ 由互补累积分布差分构成，故天然满足 $\sum_{m=0}^{G+1} k_m^{(j)}(x) = 1$。

设第 $h-1$ 步存活网格质量为 $\{m_{i,g}^{(h-1)}\}$、累计下吸收概率 $L^{(h-1)}$、累计上吸收概率 $U^{(h-1)}$，且归纳假设成立：$L^{(h-1)} + U^{(h-1)} + \sum_{i=1}^R \sum_{g=1}^G m_{i,g}^{(h-1)} = 1$。在第 $h$ 步（见 `firstPassage.js` 第 105–122 行），先执行隐状态马尔可夫混合 $\tilde{m}_{j,g} = \sum_{i=1}^R m_{i,g}^{(h-1)} p_{ij}$，再按核 $K^{(j)}(c_g)$ 分配至内部网格与两侧吸收壁：

$$
\begin{aligned}
L^{(h)} + U^{(h)} + \sum_{j=1}^R \sum_{g'=1}^G m_{j,g'}^{(h)} &= L^{(h-1)} + U^{(h-1)} + \sum_{j=1}^R \sum_{g=1}^G \tilde{m}_{j,g} \underbrace{\left(k_0^{(j)}(c_g) + \sum_{g'=1}^G k_{g'}^{(j)}(c_g) + k_{G+1}^{(j)}(c_g)\right)}_{=\,1} \\
&= L^{(h-1)} + U^{(h-1)} + \sum_{g=1}^G \sum_{i=1}^R m_{i,g}^{(h-1)} \underbrace{\left(\sum_{j=1}^R p_{ij}\right)}_{=\,1} = 1
\end{aligned}
$$

故无需任何“幸存者事后强行除以总和”的伪归一化（那会人为扭曲条件中位成交时间！），概率总质量在任意步数 $h \ge 1$ 上精确守恒于 $1$。$\blacksquare$

---

## 附录 B：真金白银换来的法医级历史 Bug 尸检报告（Forensic Post-Mortems）

在量化研究论文里，作者通常只展示自己最聪明的那一面；但对于真正上战场的系统而言，**那些曾经差点（或真的）把净值曲线炸出一个大坑的低级代数错误**，往往比主定理本身更具教学价值。以下五桩真实记录在 `src/domain/__tests__/calculationBugRegressions.test.js` 中的回归案件，均在早期迭代中被揪出并永久焊入自动化断头台：

### 尸检报告 B.1：“慈善家算子”——把多单止损的 `Math.max` 写成 `Math.min` 与 `Math.abs` 遮羞布

- **案发经过**：在设计多头最大止损距离钳制时，直觉语言描述为“最大亏损不能超过 $12\%$”（“cap the maximum risk”）。一看到英文单词 _maximum_，写代码的肌肉记忆极易顺手敲下 `Math.min(candidateStop, entryPrice * (1 - 0.12))`；更有甚者，当上游因极端波动传入一个倒挂在现价上方的错误多单止损价（$P_{\text{stop}} = 99 > P_{\text{mark}} = 95$）时，仓位计算器里的 `Math.abs(entryPrice - stopPrice)` 会温柔地把负风险抹成正数，照常批出重仓！
- **法医病理**：在多头价格轴上，止损价越**低**亏损越**大**。对多单止损取 `Math.min`，意味着当技术支撑位只在下方 $-3\%$ 时，系统强行帮你把止损拉宽到 $-12\%$；而当技术支撑位跌到 $-45\%$ 的深渊时，`Math.min` 更是慷慨地选择了 $-45\%$，把“风险控制算子”变成了“无上限杠杆慈善捐赠算子”！
- **永久处方**：在 `makerLadderRules.js`（式 6.7）与 `orderPlan.js` 中，严格锁定多单用 `Math.max` 托底、空单用 `Math.min` 封顶；且在 `buildPositionPlan` 中严禁用 `Math.abs` 掩盖方向倒挂——一旦多单 `stop >= entry`，当场返回 `executionStatus: 'blocked'` 与 `maxNotional: null`。

### 尸检报告 B.2：双倍裸奔对冲——`hedgePnl` 的正负号乌龙

- **案发经过**：在早期集中流动性对冲模块中，一个函数把 `hedgeSize > 0` 定义为“空头对冲张数”（因此价格上涨时对冲腿盈亏为 `-hedgeSize * (mark - start)`），而隔壁孪生函数却写成了 `+hedgeSize * (mark - start)`。
- **法医病理**：在纸面研究视图里，原本用来对冲 LP 下跌 Delta 的空单，在代码里变成了一张同向多单——上涨时你误以为自己发现了“既赚手续费又翻倍吃涨幅”的永动机圣杯，下跌时则是双倍多头混合双打。
- **永久处方**：`calculationBugRegressions.test.js` 第 99–120 行强制对齐 `uniswapV3HedgedInventory` 与 `uniswapV3HedgedPosition` 的符号契约，锁死会计恒等式 `value === lpPnl + hedgePnl + feeIncome`。

### 尸检报告 B.3：空头分母自嗨症——从 `100` 跌到 `80` 到底赚了 `20%` 还是 `25%`？

- **案发经过**：在计算空头结构化目标毛收益率时，早期某版公式顺手复用了多头写法 `highPrice / lowPrice - 1`，将 `100` 做空止盈于 `80` 算成了 `100 / 80 - 1 = +25%`。
- **法医病理**：做空开仓本金基准是 `entryPrice = 100`，平仓买回价是 `targetPrice = 80`，真实毛收益率严格等于 `(100 - 80) / 100 = +20.0%`！多出来的那 `5%` 幻觉毛利会系统性欺骗 $6f_{\text{roundtrip}}$ 摩擦门禁与截面轮动评分器，让空头信号在震荡市里盲目自信。
- **永久处方**：统一以建仓成本基准 `entryPrice` 为唯一合法分母（多头 `(P_target - P_entry)/P_entry`，空头 `(P_entry - P_target)/P_entry`），由回归测试第 122–135 行永久钉死。

### 尸检报告 B.4：到期毛利海市蜃楼——亏钱平仓却在战报里喜报正收益率

- **案发经过**：一笔本金 `100`、单边费率 `0.2%` 的交易在 `100` 买入，到期按 `100.3` 收盘价平仓。扣除双边手续费后账户实际净盈亏 `pnl < 0`（实亏约 `-0.10`），但早期事件日志里的 `returnRate` 字段直接读取了未扣费的价格涨幅 `+0.3%`。
- **法医病理**：这会产生一种极其魔幻的回测报表——胜率统计显示连战连捷（`returnRate > 0`），而账户现金余额却在稳步归零。
- **永久处方**：在 `dailyReplayExecution.js` 的 `closeAccountPosition` 中强制实施账本闭合恒等式 `returnRate === pnl / investedCost`（回归测试第 73–97 行）。

### 尸检报告 B.5：来自未来的幽灵均值——全样本长度泄露

- **案发经过**：早期自适应窗口曾误写为 `deriveWindows(rows.length)` 而非 `deriveWindows(index + 1)`。
- **法医病理**：当你在 2026 年复盘 2024 年第 20 根 K 线时，传入 1000 根总长度会让系统在 2024 年初就未卜先知地使用 $w_{\text{cost}} = \lfloor\sqrt{1000}\rfloor = 31$ 的慢速窗口；而在当年实盘第 20 天，你明明只能看到 $w_{\text{cost}} = \max(5, \lfloor\sqrt{20}\rfloor) = 5$！
- **永久处方**：彻底废除模块级可变状态与全长参数，强制所有历史点窗口仅由可见前缀 `index + 1` 推导，并加盖 `PREFIX_CAUSAL_PATH` 指纹钢印。

---

## 参考文献（References）

1. **Black, F., & Scholes, M.** (1973). The pricing of options and corporate liabilities. _Journal of Political Economy_, 81(3), 637–654.
2. **Merton, R. C.** (1973). Theory of rational option pricing. _Bell Journal of Economics and Management Science_, 4(1), 141–183.
3. **Carr, P., & Madan, D.** (2001). Optimal positioning in derivative securities. _Quantitative Finance_, 1(1), 19–37.
4. **Sherman, J., & Morrison, W. J.** (1950). Adjustment of an inverse matrix corresponding to a change in one element of a given matrix. _Annals of Mathematical Statistics_, 21(1), 124–127.
5. **Woodbury, M. A.** (1950). _Inverting modified matrices_ (Memorandum Report 42). Statistical Research Group, Princeton University.
6. **Kelly, J. L.** (1956). A new interpretation of information rate. _Bell System Technical Journal_, 35(4), 917–926.
7. **Welford, B. P.** (1962). Note on a method for calculating corrected sums of squares and products. _Technometrics_, 4(3), 419–420.
8. **Neumaier, A.** (1974). Rundungsfehleranalyse einiger Verfahren zur Summation endlicher Summen. _Zeitschrift für Angewandte Mathematik und Mechanik (ZAMM)_, 54(1), 39–51.
9. **Almgren, R., & Chriss, N.** (2001). Optimal execution of portfolio transactions. _Journal of Risk_, 3, 5–40.
10. **Avellaneda, M., & Stoikov, S.** (2008). High-frequency trading in a limit order book. _Quantitative Finance_, 8(3), 217–224.
11. **Cartea, Á., Jaimungal, S., & Penalva, J.** (2015). _Algorithmic and High-Frequency Trading_. Cambridge University Press.
12. **Adams, H., Zinsmeister, N., Salem, M., Keefer, R., & Robinson, D.** (2021). _Uniswap v3 Core_. Technical Whitepaper.
13. **Lambert, G.** (2021–2024). _Synthetic Options and Perpetual Concentrated Liquidity Pricing Geometry (Panoptic Protocol & Timescale-Free Wave Scaling)_. Research Series & Protocol Whitepaper.
14. **Milionis, J., Moallemi, C. C., Roughgarden, T., & Zhang, A. L.** (2022). Automated market making and loss-versus-rebalancing. _arXiv preprint arXiv:2208.06046_.
15. **Milionis, J., Moallemi, C. C., & Roughgarden, T.** (2024). Automated market making and arbitrage profits in the presence of fees. _Financial Cryptography and Data Security (FC)_ / _arXiv:2305.14604_.
16. **Cartea, Á., Drissi, F., & Monga, M.** (2024–2026). Decentralised finance and automated market making: Execution, concentrated liquidity, and stochastic impulse control with rebalancing frictions. _SIAM Journal on Financial Mathematics / SSRN Working Paper Series_.
17. **Fukasawa, M., Maire, B., & Wunsch, M.** (2025–2026). Concentrated liquidity, proportional arbitrage frictions, and attenuated loss-versus-rebalancing in no-trade bands. _Quantitative Finance / Mathematical Finance Preprint_.
18. **Kim, S., & Hansen, P. R.** (2026). Intraday periodicity, quarter-hour spikes, and funding-settlement seasonality in 24/7 cryptocurrency markets. _Journal of Financial Econometrics_.
19. **Bieganowski, B., & Ślepaczuk, R. / Perpetual Microstructure Collective** (2026). Funding rate memory, crowding cascades, and optimal asymmetric limit-order placement in crypto perpetual futures. _arXiv [q-fin.TR] Working Paper_.
20. **Alman, J., Duan, R., Williams, V. V., Xu, Y., Xu, Z., & Zhou, R.** (2024–2026). More asymmetry yields faster matrix multiplication, and refined lower bounds ($\omega \ge 9/4$) on algebraic tensor complexity. _FOCS / SODA Proceedings_.
