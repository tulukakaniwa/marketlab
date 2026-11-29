# 自我处决、时间平移不变性与无奇点曲率状态机：Market Lab v2.0 实战量化预印本

**Seven Plausible Lies That Fooled v1: A Time-Translation Invariant, Singularity-Free Exponential `GetDelta`, and Path-Conditioned Quant State Machine**

> **arXiv Preprint**: `arXiv:2611.0XFFv2 [q-fin.TR · q-fin.MF · q-fin.PM]` · Revised 29 Nov 2026 (Supersedes `arXiv:2611.0XFFv1`)  
> **Authors**: Market Lab Quantitative Architecture & Microstructure Group  
> **Classifications**: `q-fin.TR` (Trading and Market Microstructure) · `q-fin.MF` (Mathematical Finance) · `q-fin.PM` (Portfolio Management) · `cs.SE` (Software Engineering)  
> **JEL Codes**: G11, G12, G13, C61, C63 · **MSC 2020**: 91G20, 91G80, 60G40, 65F05  
> **Code & Mechanical Verification**: `src/domain/` · `v2FirstPrinciplesInvariants.test.js` · `formalTheorems.test.js` · `bl-esw-pinbar-market-lab.pine` (Isolated Pine Museum)

---

## 摘要（Abstract）

现代量化金融文献长期处于一种令人尊敬但代价高昂的“部落割据”状态：自动做市商（AMM）理论家精确推导集中流动性重平衡损失（LVR），却默认流动性提供者像一尊庄严的石膏像一样在单边突破中坐以待毙；随机脉冲控制学派能把最优限价挂单算到小数点后八位，却常对日内资金费率结算点的季节性尖峰视而不见；均值回归学派偏爱渐近半衰期，却忘了在离散交易账本里“等待 100% 回归机构成本锚”在数学上等价于将一笔短线交易过户为家族信托传家宝；而大量机器学习量化论文则安详地栖息在充满 `df.shift(-1)` 与全样本标准化泄露的 Jupyter Notebook 温室里。

然而，在发布 `arXiv:2611.0XFFv1` 之后，我们在更严苛的第一性原理压力测试中发现了一个令人尴尬的事实：**v1 自己也讲过七个听起来极具数学美感、实则会在实盘特定工况下把账户按在地上摩擦的“体面谎言”**——从依赖于 HTTP `limit=` 截断长度的 $\lfloor\sqrt{t+1}\rfloor$ 窗口、在 $\omega \ge 1$ 崩盘区原地归零失明的 Padé `GetDelta`、慢熊阴跌中靠成本锚追随价格跌下来伪造的伪均值回归，到写死 `[0.25, 0.35, 0.40]` 引发被动挂单赢家诅咒、在 Binance 永续合约上虚构链上 Uniswap 手续费、缩量挤压期用 $0.1\%$ 窄止损骗出 $100\%$ 满仓，以及在 `UTC 16:00` 暴跌帧前失效的平庸因子协方差。

**Market Lab v2.0（`arXiv:2611.0XFFv2`）是一场对 v1 的自我处决与第一性原理重写。** 我们在零未来函数泄露（Strictly Prefix-Causal）与纯静态浏览器内核之上确立五大 v2 数学支柱：（1）基于 **Kish 有效样本量** $N_{\text{eff}}(t) = (\sum w_i)^2/\sum w_i^2$ 的 `turnover-ewma-invariant` 左截断不变市场态（$h=16$，500 vs 3,000 bar 末端误差 $< 10^{-6}$）与 **Yang–Zhang 极差跳空波动率** $\sigma_{\text{YZ}}^2$；（2）全域无奇点精确指数律 `GetDelta`（$r_T = e^{4\omega}z$ 与全球可逆对数双射 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$）及集中流动性精确 **Bregman 有限差分**跳跃-扩散流血算子 $\Delta V_{\text{exact}} \ge 0$；（3）**正交对数偏离分解**（$\Delta \ln P_t$ vs $\Delta \ln A_t$ + Hurwicz–Kendall 偏误修正 $\kappa_{P,\text{adj}}$）耦合定理 1 有限分位门禁与 **Scharfetter–Gummel / Il'in 指数拟合 $O(G)$ Thomas 三对角 OU 双吸收壁求解器**（联立求解 $\mathcal{L}u = 0, \mathcal{L}m = -1$）；（4）消除赢家诅咒的**路径条件期望最优 $\sqrt{P}$ 梯队权重** $w_j^*$（对 $e_j \le 0$ 毒流深档自动归零）、$\sigma_{\text{YZ}}$ 跳空风险底垫与 $\phi_0 = 0.20$ 穿透深度排队成交回测；（5）严格隔离的**双物理账本**（`cex-perp-mm` vs `onchain-v3-hedged`）、价格倒数对合 $P_t \mapsto P_0^2/P_t$ 下的 **100% 多空镜像对称**，以及提取 $-1\sigma_{\text{YZ}}$ 崩盘压力帧的**下尾非对称 Woodbury 精度矩阵** $O(Mk^2)$。此外，本文将每个核心算子重构为带**背景、场景、主客体对手盘与可切换视角极性**的结构化“公式 PRD 矩阵”，并直驱基于 **Three.js WebGL2** 的懒加载 3D 公式物理实验室（`?view=formula-studio`）。

**关键词**：左截断不变性；Yang–Zhang 极差波动率；无奇点指数 `GetDelta`；Bregman 跳跃流血；正交均值回归；Scharfetter–Gummel OU 双壁；路径条件挂单权重；双物理账本；公式 PRD 主客体对偶；WebGL 3D 沙盘

---

## 1. 引言与学术谱系：为什么顶刊论文各自美丽，而实盘账户却在联合亏钱？

在华尔街与链上微观结构的民间传说里，做市（Market Making）常被比作“在蒸汽压路机前捡钢镚”（picking up pennies in front of a steamroller）。这个比喻唯一的学术缺陷在于它过于乐观——在真实的 15 分钟级加密永续合约或高波动科技股截面里，如果你没有正确处理二阶跳跃曲率、锚点顺向坍塌与离散吸收壁条件期望，你往往连钢镚都没捡到，就已经先替压路机交了三次双边 Taker 手续费和两轮 8 小时资金费率。

过去半个世纪尤其是 2021–2026 年间，金融数学与市场微观结构领域涌现出了一批极具洞察力的理论突破。然而，在生产级交易系统里，这些成果依然被锁在五个互不通信的**学术孤岛（Archipelago Siloing）**中：

1. **AMM 与集中流动性孤岛**：自 Uniswap v3 引入区间流动性以来，Lambert (2021, 2024) 揭示了集中流动性头寸与永续期权的静态复制对偶，Milionis, Moallemi & Roughgarden (2022, 2024) 给出瞬时重平衡损失 $\text{LVR}_0 = \frac{1}{2}\sigma^2 P^2 |V''(P)|$，Fukasawa et al. (2026) 证明了比例摩擦死区的指数衰减效应。但传统模型默认 LP 在破位时只能像石膏像一样被转换成 100% 单一资产，既不提供跳上趋势压路机的逃生舱，也常以局部二阶泰勒展开掩盖跨越边界时的真实跳跃损失。
2. **极差波动与脉冲控制孤岛**：Garman & Klass (1980)、Rogers & Satchell (1991) 与 Yang & Zhang (2000) 早就证明只看收盘价的波动率估计量会在长影线十字星和隔夜跳空面前系统性失明；而在执行侧，Cartea, Drissi & Monga (2024–2026) 推导了立方根脉冲迟滞带，Cont, Kukanov & Stoikov (2014) 与 Bouchaud et al. (2018) 深刻揭示了限价单队列穿透与逆向选择（Adverse Selection），但许多回测系统仍天真地按“最低价擦边即 100% 满额成交”和固定比例网格给瀑布行情送人头。
3. **均值回归与偏误估计孤岛**：Ornstein–Uhlenbeck (OU) 过程与离散 AR(1) 文献给出了半衰期公式，但 Hurwicz (1950) 与 Kendall (1954) 早在七十年前就警告过小样本自回归存在剧烈的向下偏误；更糟糕的是，当成本锚本身在慢熊阴跌中向下坍塌迁就价格时，朴素价差回归会伪造出极具欺骗性的平稳假象。
4. **双曲抛物偏微分与高 Péclet 数值孤岛**：当需要同时求解带漂移的止盈-止损双吸收壁命中率时，教科书式的中心差分会在强漂移/低扩散区（Cell Péclet Number $|\xi_i| > 1$）剧烈振荡出负概率；必须借力计算物理中的 Scharfetter & Gummel (1969) 与 Il'in (1969) 指数拟合格式才能获得无条件单调的 M-矩阵解。
5. **截面相关性坍塌与“时间旅行”孤岛**：Embrechts et al. (2002) 早就指出了正态线性相关在极端危机中的脆弱性；与此同时，理论计算机界刚刚热议到稠密矩阵乘法下界 $\omega \ge 9/4$（Alman et al., 2026），却救不了 `UTC 16:00` 结算秒针敲响时 50 个山寨币同步跌穿带来的低秩尾部共振。

| 学术脉络与代表文献                                                      | 核心数学结构                                                                                                                      | 传统/v1 孤岛局限                                              | Market Lab v2.0 统一算子 (`src/domain/`)                   |
| :---------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------ | :--------------------------------------------------------- |
| Kish (1965); Yang & Zhang (2000); Rogers–Satchell (1991)                | $N_{\text{eff}} = \frac{(\sum w_i)^2}{\sum w_i^2}$, $\sigma_{\text{YZ}}^2 = \sigma_o^2 + k\sigma_c^2 + (1-k)\sigma_{\text{RS}}^2$ | `sqrt(t+1)` 依赖截断起点；收盘波动率漏掉插针跳空              | `invariantMarketState.js`, `yangZhangVolatility.js`        |
| Black–Scholes (1973); Carr–Madan (2001); Lambert (2024)                 | $\tau = T/(2\pi)$, $\sqrt{P}$ 曲率复制                                                                                            | v1 Padé `(1+ω)²/(1-ω)²` 在 $\omega \ge 1$ 奇点爆破返回 `null` | `exponentialDeltaBands.js` ($r_T = e^{4\omega}z$ 全球双射) |
| Bregman (1967); Milionis et al. (2022–24); Fukasawa (2026)              | $\Delta V_{\text{exact}} = V(P)+V'(P)(P'-P)-V(P') \ge 0$                                                                          | 局部泰勒忽略跨界大跳空，CEX 误充链上 AMM 费                   | `exactConvexityBleed.js`, `dualPhysicalLedger.js`          |
| Hurwicz (1950); Kendall (1954); Scharfetter–Gummel (1969); Il'in (1969) | 正交 $\Delta\ln P$ vs $\Delta\ln A$, $\kappa_{P,\text{adj}}$, 指数拟合 M-矩阵                                                     | 慢熊锚坍塌伪回归；有停时无止损、有止损无回归                  | `orthogonalMeanReversion.js`, `ouBarrierPassage.js`        |
| Cont–Kukanov–Stoikov (2014); Bouchaud (2018); Cartea (2025)             | 队列穿透成交 $\phi_0 = 0.20 \to 1$, 条件期望最优权重 $w_j^*$                                                                      | 写死 `[0.25, 0.35, 0.40]` 在瀑布期触发赢家诅咒                | `conditionalLadderOptimizer.js`, `makerLadderRules.js`     |
| Kim & Hansen (2026); Bieganowski & Ślepaczuk (2026)                     | 日内时槽能量收缩 ($\lambda_0=3$)、8h 费率记忆毒流惩罚                                                                             | 结算点放量假突破；多空不对称硬编码                            | `intradaySessions.js`, `intradayLpHybridEngine.js`         |
| Woodbury (1950); Embrechts et al. (2002) vs $\omega \ge 9/4$ (2026)     | 崩盘压力帧 $B^{\text{tail}}, F^{\text{tail}}$ + $O(Mk^2)$ 精度逆                                                                  | 平时低相关标的在 $-1\sigma_{\text{YZ}}$ 暴跌时同步归 1        | `tailWoodburyPrecision.js`, `portfolioRotationEngine.js`   |

---

## 2. 自我处决：v1 时代把我们自己都骗过去的七个数学幻觉（Seven Plausible Lies That Fooled v1）

在量化工程里，最危险的敌人不是一眼就能看穿的报错，而是**写进论文看起来很优雅、跑在牛市回测里很顺眼、直到极端工况才突然拔掉你氧气管的体面谎言**。在将引擎推演至 v2.0 之前，我们对 v1 代码库执行了一次无情法医尸检，亲手处决了以下七个幻觉。

### 幻觉 #1：移动球门幻觉（The Moving-Goalpost Mirage）

- **v1 案发现场**：v1 通过 `core.js` 对相对偏离 $x_t = (P_t - A_t)/A_t$ 直接做零截距自回归 $x_i = \rho x_{i-1} + \varepsilon_i$。表面上看，$0 < \hat{\rho} < 1$ 铁证如山地证明了价格在向成本锚 $A_t$ 均值回归。
- **法医病理**：想象一只标的在缓慢熊市里阴跌不止（$P_t = P_0 e^{-\mu t}$），它从未真正反弹，只是你的自适应成本锚 $A_t$ 忠实地每天往下追随 $P_t$！于是价差 $x_t$ 确实缩小了，零截距回归欢天喜地报出 $\hat{\rho} = 0.88$、半衰期 $5.4$ 根 K 线，并诱导策略在阴跌半山腰反复抄底。球门自己跑向了足球，却被裁判计为一次精准射门。
- **v2 处决方案（`orthogonalMeanReversion.js`）**：对 $\tilde{x}_t = \ln(P_t/A_t)$ 的演化执行**价格与锚点的正交回归分解**（$\Delta \ln P_t$ vs $\Delta \ln A_t$），施加 **Hurwicz–Kendall 小样本偏误修正**计算真实价格主动回归速率 $\kappa_{P,\text{adj}}$，严格校验证据显著性 $t_{\text{stat},P} \ge 2.5$，并在锚漂移 $\mu_A$ 与偏离同向坍塌时立刻触发 `anchorCollapseDetected` 熔断拒单。

### 幻觉 #2：HTTP `limit=` 蝴蝶效应（The HTTP `limit=` Butterfly Effect）

- **v1 案发现场**：v1 在 `cost.js` 中自豪地采用无参数前缀窗口 $w_{\text{cost}}(t) = \lfloor\sqrt{t+1}\rfloor$，认为只要只读 `rows.slice(0, index + 1)` 就万事大吉。
- **法医病理**：是的，它没有未来函数泄露，但它**不是时间平移不变的**！当交易所 REST API 一次只返回最近 `limit=500` 根 K 线时，末端 $w_{\text{cost}} = 22$；而当你从本地缓存加载 `3,000` 根 K 线时，同一时刻同一标的的 $w_{\text{cost}} = 54$！仅仅因为 HTTP 请求参数 `limit=` 换了个数字，今天的 `costAnchor`、成本带宽和策略信号就会集体变脸。
- **v2 处决方案（`invariantMarketState.js`）**：全面切换为 **`turnover-ewma-invariant` 左截断无关尺度引擎**（半衰期 $h=16$ 递推成交量加权 EWMA 与 Kish $N_{\text{eff}}$）。无论传入 `500` 根还是 `3,000` 根 K 线，预热后末端状态相对误差严格 $< 10^{-6}$；旧版 `adaptive-prefix` 被物理隔离进历史博物馆，专供 `verify:pine` 30/30 双语等价对拍调用。

### 幻觉 #3：Padé 地平线失明（Padé Horizon Blindness）

- **v1 案发现场**：v1 沿用有理 Padé 逼近 $r(\omega) = \left(\frac{1+\omega}{1-\omega}\right)^2 z$ 计算 `GetDelta` 价格带，并在分母撞向零的 $\omega = \sigma\sqrt{\tau} \ge 1$ 处硬性 `return null`。此外，区间流血仅靠二阶泰勒展开 $\frac{1}{2}|V''(P)|P^2\sigma_{\text{bar}}^2$ 估算。
- **法医病理**：这相当于给一辆跑车装了一套安全气囊，并贴心地在说明书里写明：“当车速超过 100 公里/小时时，本气囊将自动断电并返回 `null`。”每逢黑天鹅暴跌导致波动率 $\sigma$ 飙升、$\omega$ 跨过 $1$，正是系统最需要波动带边界风控的生死瞬间，Padé 算子却原地失明了；而当价格单根跳空直接穿透区间悬崖时，局部二阶泰勒公式还在那里闭着眼睛估算“光滑连续变差”。
- **v2 处决方案（`exponentialDeltaBands.js` & `exactConvexityBleed.js`）**：全局切换至无奇点半群指数律 $r_T = e^{4\omega}z$ 与闭式对数逆算子 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$（$\sigma \in [0.01, 50.0]$ 全域永不返回 `null`，正逆往返误差 $< 10^{-11}$）；流血核算升级为集中流动性精确 **Bregman 有限差分** $\Delta V_{\text{exact}}(P \to P') \ge 0$，将受 Fukasawa 死区保护的连续扩散与击穿边界的跳跃尾部分离计提。(`mode: 'pade-legacy'` 仅留给 Pine 博物馆。)

### 幻觉 #4：被动挂单瀑布磁铁（The Passive Ladder Waterfall Magnet）

- **v1 案发现场**：v1 无论市场毒流几何，永远把 $\sqrt{P}$ 三档买单权重写死为 `[0.25, 0.35, 0.40]`，在回测里默认“K 线最低价摸到挂单价即 100% 满额成交”，且在评估端患有严重的左右脑分裂：`shortHold` 只看均值回归不管止损壁，`firstPassage` 只看双壁扩散不管回归拉力。
- **法医病理**：这就是微观结构里经典的**被动挂单赢家诅咒（Winner's Curse）**：温和反弹时，你的浅层挂单站在队尾根本排不到（实际成交率仅 $\phi_0 = 0.20$），只吃到了蝇头小利；一旦遇到多头连环强平瀑布，每一根带毒的市价单都会把你 `[0.25, 0.35, 0.40]` 整座金字塔 100% 砸穿并一路按进止损线！
- **v2 处决方案（`ouBarrierPassage.js` & `conditionalLadderOptimizer.js` & `makerLadderRules.js`）**：用 Scharfetter–Gummel / Il'in $O(G)$ 三对角求解器在统一 OU 生成元下同时解出胜率 $u(P)$ 与持仓时长 $m(P)$；由 `optimizeConditionalLadderWeights` 计算融合触档概率与资金费率毒流衰减后的每档净期望 $e_j$，**任何 $e_j \le 0$ 的深档自动赋零权重 $w_j^* = 0$**；回测引入 $\phi_0 = 0.20 \to 1.0$ 影线穿透深度排队成交函数与同根 K 线最坏路径先止损结算。

### 幻觉 #5：币安上的幽灵 Uniswap 手续费（Phantom Uniswap Fees on Binance）

- **v1 案发现场**：v1 的 `intraday-lp-hybrid` 在 Binance 永续合约的 15m 图表上，一本正经地拿 Uniswap v3 的 `lpFeeTier` 来计算被动收租收益；同时多数策略与下单路径隐式硬编码了 `side === 'buy'` 单边做多假设。
- **法医病理**：你在币安合约撮合引擎上挂双边限价单，交易所结算的是 Maker 点差、手续费返佣/扣除与每 8 小时的永续资金费率现金流，绝不会有哪位链上幽灵顺着网线给你打一笔 Uniswap 0.30% 池子费！此外，只做多不做空等于在加密市场自动放弃一半对称物理空间。
- **v2 处决方案（`dualPhysicalLedger.js` & 全对称策略层）**：物理账本严格拆分 **`cex-perp-mm`**（双边排队价差 + Maker 费率 + 逆向选择损耗 + 真实 8h 资金费率，零虚构链上池费）与 **`onchain-v3-hedged`**（真实池费 - Bregman 跳跃流血 - 对冲 Taker 摩擦 - Gas）；三大策略、挂单规划与回放在价格倒数对合 $P_t \mapsto P_0^2/P_t$ 下实现 **100% 多空镜像对称**。

### 幻觉 #6：窄止损满仓诱捕器（The Tight-Stop Full-Leverage Trap）

- **v1 案发现场**：v1 恒定风险预算仓位公式为 $w_t = \min(1, \mathcal{B}_{\text{risk}} / d_{\text{stop},t})$。
- **法医病理**：在极度缩量挤压的黎明前夜，结构性止损距离 $d_{\text{stop}}$ 可能收窄到 $0.1\%$。按照 $4\%$ 风险预算一除，$4\% / 0.1\% = 40\times \to w_t = 100\%$ 顶格满仓！然后一根 $3\%$ 的隔夜或宏观新闻跳空直接越过止损价成交，把标称 $4\%$ 的风险预算炸成 $30\%$ 的净值大坑。
- **v2 处决方案（`makerLadderRules.js`）**：强制引入 Yang–Zhang 极差跳空底垫（$k_{\text{gap}} = 2.0$）：分母取 $\max(d_{\text{stop}},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slippage}})$，从代数上彻底封死缩量假窄止损骗出满仓杠杆的漏洞。

### 幻觉 #7：`UTC 16:00` 相关性坍塌（The `UTC 16:00` Correlation Collapse）

- **v1 案发现场**：v1 的截面 Woodbury 矩阵用全窗口平滑因子协方差衡量多资产分散化，允许组合同时配置多个平时看似低相关的标的。
- **法医病理**：在风平浪静的周二上午，ETH、SOL、AVAX 与某些小币种之间仿佛各自独立；一旦周三 `UTC 16:00` 资金费率结算叠加宏观暴跌，“平时独立、暴跌归 1”的下尾依赖结构瞬间激活，看似分散的五个仓位其实是在给同一个高 $\beta^-$ 因子加五倍杠杆。
- **v2 处决方案（`tailWoodburyPrecision.js`）**：专门抽取市场跌幅超过 $1\sigma_{\text{YZ}}$ 的崩盘压力帧计算下尾因子载荷 $B^{\text{tail}}$ 与压力方差 $F^{\text{tail}}$，在保持 $O(Mk^2)$ 精确 Woodbury 可逆性的前提下，对高 $\beta^-$ 克隆资产施加精准的尾部集中度惩罚（$s_{\text{tail}} = 0.35$）。

---

## 3. 五大第一性原理数学支柱（Market Lab v2.0 Core Calculus）

### 3.1 支柱一：左截断不变 `turnover-ewma-invariant` 引擎与 Yang–Zhang 极差能量

在严格前缀因果公理（`buildMarketStatePath` 与不可枚举指纹 `PREFIX_CAUSAL_PATH`）与统一年化基数 $N_{\text{bars/year}}(m, \Delta m) \in \{365, 252, 242\} \times \frac{M_{\text{session}}}{\Delta m}$（`tdpy.js`）之上，`invariantMarketState.js` 彻底废除了对绝对起点索引 $t$ 开根号的脆弱结构，引入半衰期 $h = 16$（衰减因子 $\beta = 2^{-1/16}$，近端尺度 $h_{\text{recent}} = \max(2, \sqrt{h}) = 4$，宏观尺度 $2h = 32$）的成交量加权递推累加器：

$$S_W(t) = \beta S_W(t-1) + V_t, \qquad S_{W2}(t) = \beta^2 S_{W2}(t-1) + V_t^2, \qquad S_{WP}(t) = \beta S_{WP}(t-1) + V_t \tilde{P}_t \tag{3.1}$$

其中 $\tilde{P}_t = (H_t + L_t + C_t)/3$（当 $V_t = 0$ 时平稳回退至等权 EWMA，无效 `close <= 0` K 线直接沿用前态不污染累加器）。中枢成本锚与 **Kish (1965) 有效样本量**定义为：

$$A_t = \frac{S_{WP}(t)}{S_W(t)}, \qquad N_{\text{eff}}(t) = \frac{S_W(t)^2}{S_{W2}(t)}, \qquad w_{\text{cost}}(t) = \max\!\big(5, \operatorname{round}(N_{\text{eff}}(t))\big) \tag{3.2}$$

**时间平移与左截断不变性**：对于任意截取末尾 $L$ 根（如 $L = 500$）与全量历史（如 $3{,}000+$ 根）的同一标的序列，由于历史遗忘权重按 $\beta^L = 2^{-L/16}$ 几何衰减，当 $L = 500$ 时 $2^{-500/16} \approx 3.9 \times 10^{-10}$，实测末端 `costAnchor` 与 $\sigma_{\text{YZ}}$ 相对误差严格满足 $< 10^{-6}$——彻底消灭 HTTP `limit=` 蝴蝶效应。

在波动率度量端，`yangZhangVolatility.js` 实现了指数加权 Welford 递推的 **Yang–Zhang (2000)** 极差跳空估计量：令隔夜跳空 $o_t = \ln(O_t/C_{t-1})$、日内实体 $c_t = \ln(C_t/O_t)$、修正极值 $u_t = \ln(H_{\text{eff},t}/O_t)$ 与 $d_t = \ln(L_{\text{eff},t}/O_t)$（$H_{\text{eff},t} = \max(H_t, O_t, C_t)$，$L_{\text{eff},t} = \min(L_t, O_t, C_t)$），Rogers–Satchell (1991) 单根极差项为 $\text{RS}_t = \max(0, u_t(u_t - c_t) + d_t(d_t - c_t))$。经 Kish 自由度权重 $k(N_{\text{eff}})$ 组合：

$$\sigma_{\text{YZ,bar}}^2(t) = \sigma_{\text{overnight}}^2(t) + k(N_{\text{eff}})\,\sigma_{\text{OC}}^2(t) + \big(1 - k(N_{\text{eff}})\big)\,\sigma_{\text{RS}}^2(t), \qquad k = \frac{0.34}{1.34 + \frac{N_{\text{eff}}+1}{N_{\text{eff}}-1}} \tag{3.3}$$

即便遇到开盘价等于收盘价（$O_t = C_t \implies c_t = 0$）但上下影线长达 $10\%$ 的极端长脚十字星，$\sigma_{\text{YZ,bar}}$ 也能精准捕获盘中剧烈震荡能量，绝不像收盘波动率那样交出一份“今天很平静”的假体检报告。同步地，`intradaySessions.js` 将 Kim & Hansen (2026) 严格 `< t` 经验贝叶斯时槽去噪（收缩先验 $\lambda_0 = 3$）升级为全能能量口径 $\text{barEnergy}_t = o_t^2 + 0.34 c_t^2 + 0.66\,\text{RS}_t$。

---

### 3.2 支柱二：全域无奇点指数律 `GetDelta` 与 Bregman 跳跃-扩散流血

基于 Lambert (2024) 的无标度时间波 $\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$ 与 $\omega = \sigma_{\text{YZ}}\sqrt{\tau} \in (0, +\infty)$，v2 算子 `exponentialDeltaBands.js` 抛弃有理 Padé 分母，直接采用满足时间可加半群性质的精确指数波比：

$$r_T = e^{4\omega} z > z \ge 1, \qquad C_{\text{long}} = P_0 \frac{(d\cdot r_T - d + 1)^2}{r_T}, \qquad [P_{\text{low}}, P_{\text{high}}] = \left[\frac{C_{\text{long}}}{r_T},\; C_{\text{long}}\cdot r_T\right] \tag{3.4}$$

在低波小角极限 $\omega \to 0^+$ 下，$\ln\left(\frac{((1+\omega)/(1-\omega))^2 z}{e^{4\omega} z}\right) = \frac{4}{3}\omega^3 + O(\omega^5)$，与 v1 保持三阶切触一致；但在 $\omega \ge 1$ 的极端高波崩盘区，$e^{4\omega}$ 保持光滑严格有界，彻底治愈原地产出 `null` 的失明症。同时，空头对偶严格满足 $r_{\text{short}} = 1/r_T \iff C_{\text{short}}(P_0, d, r_T) \equiv C_{\text{long}}(P_0, 1 - d, r_T)$（局部净斜率 $-d$），且**闭式全局对数逆算子** `invertExponentialDeltaBand` 对任意 $0 < L < U$ 与 $\sigma \in (0, +\infty)$ 无需数值迭代即可实现 $10^{-11}$ 精度双射闭合：

$$C_{\text{imp}} = \sqrt{L U}, \qquad r = \sqrt{\frac{U}{L}}, \qquad \omega_{\text{imp}} = \frac{1}{4}\ln\!\left(\frac{r}{z}\right), \qquad \sigma_{\text{imp}} = \frac{\omega_{\text{imp}}}{\sqrt{\tau}}, \qquad d_{\text{long,imp}} = \operatorname{clamp}_{[0,1]}\!\left(\frac{\sqrt{U/P_0} - 1}{r - 1}\right) \tag{3.5}$$

在风险流血端，`exactConvexityBleed.js` 将集中流动性组合价值函数 $V(P; C, r)$ 的非负凹性损失写成精确 **Bregman (1967) 有限差分散度**：

$$\Delta V_{\text{exact}}(P \to P') = \max\!\Big(0,\; V(P) + V'(P)(P' - P) - V(P')\Big) \ge 0 \tag{3.6}$$

当小幅连续波动发生在区间内部且未触及跳跃条件时，单步扩散流血 $\frac{1}{2}|V''(P)|P^2\sigma_{\text{diff,bar}}^2$ 享受 Fukasawa et al. (2026) 比例摩擦死区衰减 $e^{-f/\sigma_{\text{diff,bar}}}$；一旦单根 K 线跳跃突破区间边界或超越尾部门槛（`crossedBoundary || logJump > max(2.5*sigmaDiff, fee + 2*sigmaDiff) || sigmaJump > 0`），套利死区立刻失效，系统按式 (3.6) 的 $\Delta V_{\text{exact}}$ 全额计提跨越曲线拐点的真实无常损失。风险分析层同步保留 `capitalEfficiency.js` 的 CK 回文四次根式拐点 $x^*(1) = \frac{\sqrt{5+2\sqrt{10}}}{4} \approx 0.8413$ 与 `bachelierCarryOption` 现货持仓平价希腊字母。

---

### 3.3 支柱三：正交漂移分解 + 有限分位定理 1 + 统一 OU 双吸收壁求解器

为终结“移动球门幻觉”，`orthogonalMeanReversion.js` 对对数偏离 $\tilde{x}_t = \ln(P_t / A_t)$ 的动力学实施双方程正交 OLS 拆解，并对价格主动修复速率 $\hat{\kappa}_P$ 施加 **Hurwicz (1950)–Kendall (1954)** 噪声修正小样本偏误校正：

$$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}, \qquad \Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t} \tag{3.7}$$

$$\kappa_{P,\text{adj}} = \frac{T \hat{\kappa}_P - 4(1 - R_P^2)}{T - 3(1 - R_P^2)}, \qquad \rho_{P,\text{adj}} = e^{-\kappa_{P,\text{adj}}}, \qquad \text{HL}_P = \frac{\ln 2}{\kappa_{P,\text{adj}}} \tag{3.8}$$

只有当 $\kappa_{P,\text{adj}} \in (0, 1)$、$t_{\text{stat},P} \ge 2.5$ 且未发生同向锚点坍塌（`anchorCollapseDetected` 为假）时，系统才签发有效均值回归通行证。在此基础上，**定理 1（内生有限分位回归周期定理，`shortHold.js` & `recoveryHorizonAudit.js`）** 依然稳坐核心：

$$H_{\text{raw}}(q) = \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right), \qquad H_{\text{bars}}(q) = \left\lceil \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right) \right\rceil, \qquad q \in (0, 1) \tag{3.9}$$

> **幽默注记 3.1（渐近套牢股东悖论 vs. 交易所 VIP 手续费慈善协议）**：散户交易史上最昂贵的咒语莫过于：“我本来只是想做个 15 分钟超跌反弹，现在只要回本到均线 $A$ 我立刻平仓。”由式 (3.9)，取 $q = 0.68$（约 $1.64\,\text{HL}_P$）已可落袋近七成回归空间；而若贪图最后那几厘米把 $q$ 推向 $1^-$，期望等待时间沿着对数渐近线 $-\log_2(1-q) \to +\infty$ 直线起飞——等你三年后终于和下移的成本锚重逢时，一笔短线插针单早已完成向“传给孙子的家族信仰仓”的热力学不可逆相变（代码库以 `asymptotic-quantile-horizon-infinite` 门禁直接拒签）。反过来，刚反弹两个 tick 就把止损拉到 `0%` 保本（$q \to 0^+$），则是在布朗运动局部时密集区主动架设下吸收壁，我们内部尊称为**“交易所 VIP 等级晋升慈善协议”**——因此回归腿严格等到 $68\%$ 进展才棘轮锁利，无上限突破腿更是等到 $>2.5R$ 才准移动保本。

接着，为了彻底治好 v1 `shortHold`（不管止损壁）与 `firstPassage`（不管均值回归）的左右脑分裂，`ouBarrierPassage.js` 在 $[L, U] = [\min(S, T), \max(S, T)]$（支持多空双向，默认网格 $G = 160$）上建立统一的离散 Ornstein–Uhlenbeck 无穷小生成元 $\mathcal{L}$：

$$\mathcal{L} f(P) = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 P^2 f''(P) + \Big(\kappa_{P,\text{adj}}(A - P) + \mu_A P\Big) f'(P) \tag{3.10}$$

当趋势漂移较强、网格 Péclet 数 $|\xi_i| = |\mu_i|\Delta P / \sigma_i^2 > 1$ 时，普通中心差分会产生非物理的负概率振荡。我们引入半导体物理与流体力学经典的 **Scharfetter–Gummel (1969) / Il'in (1969) 指数拟合迎风格式**，令上风侧与下风侧三对角耦合严格满足不可约对角占优 **M-矩阵**性质（$\alpha_i, \gamma_i > 0, \beta_i = \alpha_i + \gamma_i$），并通过无相消递推 $q_i = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}} \in (0, 1)$ 的 $O(G)$ **Thomas 算法**同时闭式解出先止盈后止损概率 $u(P) = \mathbb{P}(\tau_T < \tau_S \mid P_0 = P)$（$\mathcal{L}u = 0, u(S)=0, u(T)=1$）与条件期望持仓周期 $m(P) = \mathbb{E}[\tau_T \wedge \tau_S \mid P_0 = P]$（$\mathcal{L}m = -1$），残差精度 $< 10^{-8}$ 且严格守恒 $u + (1-u) \equiv 1$。

---

### 3.4 支柱四：消除赢家诅咒——路径条件最优 $\sqrt{P}$ 梯队、YZ 底垫与队列穿透

算出优雅的区间却用市价单一把梭哈，就像米其林三星主厨慢煮了 12 小时和牛，最后拿挖掘机铲进客人嘴里；而把 $\sqrt{P}$ 三档限价单权重写死成 `[0.25, 0.35, 0.40]`，则等于在强平瀑布门口自动开启“跌得越狠接得越多”的磁铁开关。

由 Jensen 不等式，$\sqrt{P}$ 插值梯队 $P_k^{\text{sqrt}} = \big((1-t_k)\sqrt{P_{\text{start}}} + t_k\sqrt{P_{\text{end}}}\big)^2$ 相较算术网格具有天然的凹性下移偏置 $P_1^{\text{arith}} - P_1^{\text{sqrt}} = \frac{1}{4}(\sqrt{P_{\text{start}}} - \sqrt{P_{\text{end}}})^2 > 0$。但 v2 的 `conditionalLadderOptimizer.js` 更进一步，对每一档 $P_j$ 调用统一 OU 求解器计算**止盈前触档概率** $p_{\text{fill},j} = \mathbb{P}(\tau_{P_j} < \tau_T \mid P_0)$ 与**成交后胜率** $u(P_j)$，叠加镜像对称的资金费率记忆（Bieganowski & Ślepaczuk, 2026）毒流惩罚：

$$q_{\text{win}\mid j} = u(P_j) \cdot \exp\!\Big(-0.35\,\text{excess}\cdot (0.1 + \delta_j^2)\Big), \qquad e_j = p_{\text{fill},j}\Big[q_{\text{win}\mid j} R_{\text{net}}(P_j) - (1 - q_{\text{win}\mid j}) L_{\text{net}}(P_j)\Big] \tag{3.11}$$

凡是净边际期望 $e_j \le 0$ 的深档（一旦触及大概率意味着瀑布击穿而非温柔回弹）**自动赋零权重 $w_j^* = 0$**；正期望档位按风险调整边际 $w_j^* \propto e_j / \max(L_{\text{net}}, \sigma_{\text{bar}})$ 归一化；若全档均为负期望（`allBlocked = true`），则阻断盲挂左侧单或退化为右侧反转确认。

在仓位与回测执行层面（`makerLadderRules.js`、`makerLadderExecution.js`、`dailyReplay*.js`）：

1. **Yang–Zhang 跳空底垫恒定风险仓位**：$w_{\text{pos}} = \min\!\Big(w_{\max},\; \frac{\mathcal{B}_{\text{risk}}}{\max(d_{\text{stop}},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}})}\Big)$（默认 $\mathcal{B}_{\text{risk}} = 0.04, k_{\text{gap}} = 2.0$），既消除 $-\frac{1}{2}w_t^2\sigma_t^2$ 波动率税（恐慌期波动放大 3 倍时防止 9 倍方差拖累），又封死缩量假窄止损漏洞；
2. **穿透深度排队成交函数**：参考 Cont, Kukanov & Stoikov (2014) 与 Bouchaud et al. (2018)，零穿透擦边仅按队尾基准成交率 $\phi_0 = 0.20$ 部分成交，随影线实质击穿限价位深度相对于 $\text{ATR}_{\text{wick}}$ 连续升至 $1.0$；
3. **最坏路径冲突结算**：同根 K 线同时触及止盈与止损时严格按 `gapThroughStop -> stopHit -> gapThroughTarget -> targetHit` 先止损结算，杜绝“回测先止盈、实盘先爆仓”的幻觉。

---

### 3.5 支柱五：双物理账本、价格倒数对称性与下尾非对称 Woodbury

1. **双物理账本隔离（`dualPhysicalLedger.js`）**：
   - **`cex-perp-mm`（默认实盘账本）**：真实核算双边排队价差捕获（$\phi_{\text{bid}}, \phi_{\text{ask}}$）、Maker 费率损耗（$0.35 f_{\text{rate}}$）、逆向选择冲击与 Binance `8h` 资金费率现金流（`fundingRate * (barHours / 8)`），零虚构链上 Uniswap 池费；
   - **`onchain-v3-hedged`（链上研究账本）**：池费收入显式减去精确 Bregman 跳跃-扩散流血 $\Delta V_{\text{exact}}$、调仓对冲 Taker 费率/滑点与 Gas 摩擦。准入依然遵守保守门禁 `Carry_net > 1.15 * BleedRate`。
2. **100% 多空双向镜像对称**：在价格倒数对合映射 $\mathcal{J}: P_t \mapsto P_0^2 / P_t$（同步翻转费率符号 $\zeta_t \mapsto -\zeta_t$）下，Yang–Zhang 波动率 $\sigma_{\text{YZ}}^2$ 严格不变，指数 `GetDelta` 满足 $\mathcal{J}([P_{\text{long,low}}, P_{\text{long,high}}]) = [P_{\text{short,low}}, P_{\text{short,high}}]$，三大策略（`intraday-pin-sniper` 双边插针、`session-squeeze-breakout` 向上追多 `Math.max` / 向下瀑布追空 `Math.min`、`intraday-lp-hybrid` 双向切换）以及挂单与回放严格保持 100% 镜像对称。
3. **下尾压力非对称 Woodbury（`tailWoodburyPrecision.js`）**：当大盘或基准回报跌破 $-\sigma_{\text{YZ}}$ 压力阈值（$\mathcal{C} = \{s : r_{m,s} < -\theta_{\text{tail}}\sigma_{\text{YZ},m,s}\}$）时，提取下尾因子载荷 $B^{\text{tail}}$ 与方差 $F^{\text{tail}}$，构造对称正定分块增广模型 $(B_{\text{aug}}, F_{\text{aug}}, D_{\text{aug}})$ 并由 Sherman–Morrison–Woodbury 恒等式在 $O(Mk^2 + k^3)$ 内精确求逆。在截面候选打分（净收益速度 $(\mathbb{E}[\text{Upside}] - 2f)/H_{\text{bars}}$）中对高 $\beta^-$ 克隆标的按 $s_{\text{base}} = 0.50, s_{\text{tail}} = 0.35$ 施加降权惩罚，把稀缺保证金留给真实分散化或反向对冲仓位。

---

## 4. 公式 PRD 矩阵：背景、场景与“谁才是收益本身”

传统金融论文往往只写下冷冰冰的等式，却从不回答产品经理最灵魂的三连问：**这公式为解决什么痛点而生（背景）？什么时候严禁调用（场景禁区）？到底谁是主体、谁是对手盘，谁又在默默充当收益本身（主客体博弈与视角切换）？**

为此，`src/domain/formula-research/formulaPrdCatalog.js` 将全部 8 个核心 v2 算子建模为受实盘行情快照实时驱动的结构化 **Formula PRD 引擎**。表 2 给出了这 8 个算子的完整博弈与视角翻转矩阵：

| PRD 算子 (`formulaId`)                                               | 核心痛点背景 & 禁用红线                                                              | 主体 (Subject) vs 对手盘 (Counterparty)        | 价值转移机制（谁在付钱）                                                           | 可切换视角与 WebGL 极性 (`surfacePolarity`)                                      |
| :------------------------------------------------------------------- | :----------------------------------------------------------------------------------- | :--------------------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| **`invariant-market-state`**<br/>左截断无关态与 $\sigma_{\text{YZ}}$ | 消灭 `sqrt(t+1)` 截断敏感及收盘 vol 漏掉十字星跳空；全历史零量停盘禁高杠杆           | 日内量价状态估计器 vs 被动盘口与跳空噪声       | 把上下影插针与跨 bar 跳空能量计入 $\sigma_{\text{YZ}}$，防低估尾部向跳空对手盘送钱 | `mean-reverter` (`+1`) / `range-risk-auditor` (`0`) / `momentum-chaser` (`-1`)   |
| **`exponential-delta-bands`**<br/>无奇点指数 `GetDelta`              | 消灭 Padé 在 $\omega \ge 1$ 爆破失明；禁用 $z < 1$ 非法域或单向流动性枯竭窄带收租    | 指数波动带定价方 vs 区间突破买权 Taker         | 定价方设定 $[C/r_T, C r_T]$ 出售有限波动率预算，突破方支付价差买越界凸性           | `long-band-maker` (`+1`) / `short-dual-mirror` (`-1`) / `vol-arbitrageur` (`0`)  |
| **`exact-convexity-bleed`**<br/>Bregman 跳跃扩散流血                 | 废除局部二阶泰勒抵赖；单边破界暴走时严禁假设死区继续免疫无常损失                     | Short Gamma 被动做市 vs Long Gamma 跳跃套利者  | 做市方承担 $-\Delta V_{\text{exact}}$ 补贴套利冲击，唯有净收租跑赢流血方能存活     | `maker-short-gamma` (`+1`) / `taker-long-gamma` (`-1`) / `risk-liquidator` (`0`) |
| **`orthogonal-mean-reversion`**<br/>正交漂移与伪回归拦截             | 拆穿慢熊锚点下跌伪造 $0<\rho<1$ 的骗局；`anchorCollapseDetected` 时严禁左侧抄底      | 均值回归交易者 vs 单边趋势强平瀑布方           | 平稳区间回归者赚流动性溢价；锚坍塌趋势里逆势者沦为趋势方的退出流动性               | `mr-trader` (`+1`) / `trend-predator` (`-1`)                                     |
| **`ou-barrier-passage`**<br/>统一 OU 双吸收壁求解                    | 终结周期无止损、概率无回归的分裂；边界倒置或极低波溢出时触发安全拒绝                 | 双壁路径策略持有人 vs 止盈/止损吸收壁盘口      | 止盈壁与止损壁构成概率守恒 $u+(1-u)=1$，精准刻画路径期望收益边界                   | `long-dip-buyer` (`+1`) / `short-top-seller` (`-1`) / `risk-liquidator` (`0`)    |
| **`conditional-ladder-weights`**<br/>路径条件最优权重 $w^*$          | 废除 `[0.25, 0.35, 0.40]` 赢家诅咒；全档 $e_j \le 0$ 强制 `allBlocked=true` 阻断盲挂 | 被动限价梯队提供方 vs 急跌/急涨知情毒流市价单  | 知情毒流专扫最深档并打穿止损；$w^*$ 通过归零负期望深档切断逆向选择输血             | `conditional-maker` (`+1`) / `toxic-flow-attacker` (`-1`)                        |
| **`dual-physical-ledger`**<br/>双物理账本严格隔离                    | 严禁在 Binance 虚构 Uniswap 池费；`cex-perp-mm` 禁混入 `lpFeeTier`                   | 双边做市/对冲账户 vs 永续费率对手方/链上聚合器 | CEX 赚排队点差+费率担逆向选择；链上赚池费付 $\Delta V_{\text{exact}}$+Taker/Gas    | `cex-perp-mm` (`+1`) / `onchain-v3-hedged` (`-1`)                                |
| **`tail-aware-woodbury`**<br/>下尾非对称 Woodbury                    | 拆穿“平时低相关、暴跌同步归 1”假分散；样本不足或零方差时安全回退                     | 组合风险预算引擎 vs 隐藏尾部高共振克隆资产     | 阻断高 $\beta^-$ 克隆资产窃取多槽位杠杆，把保证金留给真分散/对冲标的               | `portfolio-allocator` (`+1`) / `crash-stress-auditor` (`-1`)                     |

在交互层，当用户在 3D 沙盘或工作台切换视角（例如从 _Maker 收租方 `surfacePolarity = +1`_ 切换为 _突破猎手 `surfacePolarity = -1`_），同一个价格几何瞬间完成符号反演：做市商眼里血流成河的红色负凸性悬崖，在突破猎手眼里立刻翻转为绿意盎然的正凸性收益斜坡。

---

## 5. Three.js WebGL 3D 公式物理实验室 (`?view=formula-studio`)

为了让主交易工作台保持极致紧凑，Market Lab 将高密度的二阶微积分几何与算法演化解耦至按需懒加载路由 `?view=formula-studio`。不同于脱离实盘的玩具动画，v2.0 使用原生 **`Three.js` WebGL2**（封装在 `src/infrastructure/webgl/` 中并打包为独立懒加载 chunk `vendor-three`，保证首屏工作台零加载、`src/domain/` 零引用 `three`）从零重写了工业级 3D 物理实验室：

- **真 3D 交互与内存防泄漏底座**：采用 `THREE.WebGLRenderer`（抗锯齿、高分屏 DPR 自适应、组件卸载时严格遍历释放 `Geometry / Material / Renderer` 显存，并向无 WebGL 环境提供优雅降级提示）；`OrbitControls` 丝滑阻尼旋转缩放与一键切换**透视/正交相机**（含俯视等高线、侧视悬崖截面、时空斜轴与 `R` 一键复位）；基于 **GPU `THREE.Raycaster`** 对三角网格与实例化柱体实施精确三维拾取（鼠标悬停稳定无跳变，实时在 `.fs-telemetry` 读出 `(P, H, V / Bleed)`），辅以清晰世界坐标网格与 3D `Sprite` 精灵刻度标签。
- **三大实盘 K 线直驱 3D 物理场景**（支持切换币种/周期 `5m/15m/1h/4h/1d`、逐 bar 播放调速与参数微调重置）：
  1. **`spacetime-surface`（时空立体 K 线 × 指数 `GetDelta` 势能曲面）**：用 `InstancedMesh` 渲染真实 OHLCV 立体蜡烛与底部量柱，叠加 PBR 光照等高线着色的 3D 势能井 / 精确 Bregman 流血曲面、发光价格带悬崖墙，以及按动态最优权重 $w_j^*$ 渲染厚度的半透明 $\sqrt{P}$ 多空双向挂单挡板；
  2. **`v1-vs-v2-fork`（第一性原理“拆谎对比台”）**：在同一三维坐标系中同屏对比 v1 幻觉与 v2 真理——直观呈现阴跌行情下 v1 移动锚伪回归诱多 vs v2 正交拦截、高波区 v1 Padé 奇点爆破失明 vs v2 $e^{4\omega}$ 光滑闭合，以及瀑布期 v1 写死 `[0.25, 0.35, 0.40]` 满仓吃损 vs v2 条件权重 $w_j^*$ 毒流归零；
  3. **`ou-barrier-wave`（统一 OU 概率波撞击双吸收壁）**：动态 3D 波包演化展示概率密度 $p(P, t)$ 在正交均值回归拉力与 $\sigma_{\text{YZ}}$ 扩散驱动下，撞击绿发光止盈壁与红发光止损壁的通量吸收全过程；
  4. **Formula PRD 实时极性翻转**：切换右侧面板的 Formula PRD 主客体视角时，不仅实时重算盈亏归因与战术判词，同时由 `surfacePolarity`（`+1 ↔ -1`）驱动 WebGL 3D 曲面法向/色彩极性实时翻转！

---

## 6. 工程硬度：零后端 DDD/CQRS 架构与机械化验证矩阵

Market Lab 坚持 **Zero-Damping（零兼容演戏、零剧场测试、零旧算法残留）**工程哲学。所有旧版垃圾伪模型（GPT 虚构的“五中心”、伪卡尔曼、零售滞后 KDJ/RSI 及源码正则扫描剧场测试）均已被物理 `git rm` 清零，仅保留纯静态 `dist/` 编译产物与六道刚性机械门禁：

```mermaid
flowchart LR
    subgraph Infra["Infrastructure (外部适配与渲染)"]
        B["binancePublicClient / public/data/*.csv"]
        V["@luxalgo/vela SDK (lab-v2-quant-layer) + HQChart"]
        W["Three.js WebGL2 (vendor-three 懒加载)"]
    end

    subgraph Domain["src/domain/ (零外部依赖纯数学内核)"]
        MD["market-data/<br/>invariantMarketState (N_eff) · yangZhangVol · tdpy"]
        FM["formulas/<br/>exponentialDeltaBands · exactConvexityBleed<br/>orthogonalMR · ouBarrierPassage · tailWoodbury"]
        SP["strategy-planning/ & formula-research/<br/>conditionalLadderWeights · dualPhysicalLedger<br/>bidirectionalEngines · formulaPrdCatalog"]
        MD --> FM --> SP
    end

    subgraph App["Pinia & Vue Components (MVVM / CQRS)"]
        ST["useLabStore (统一单向状态源与显式 Action)"]
        UI["紧凑工作台 TopBar / VelaChart / StrategyHud / RotationDialog"]
        FS["?view=formula-studio (3D WebGL + PRD 视角翻转)"]
        PP["?view=paper (Witty ⇄ MathFin 一键切换)"]
        ST --> UI
        ST --> FS
    end

    B --> ST
    ST --> Domain
    UI --> V
    FS --> W
```

| 验证门禁命令                          | 守护的 v2 数学 / 架构不变量                                                                                                              | 容差 / 阻断标准                    |
| :------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| `pnpm run check:domain-boundary`      | `src/domain/` 零 `vue/pinia/three/fetch/DOM` 依赖；`market-data/` 零向上引用                                                             | `0` 违规（`LEGACY_ALLOWLIST = 0`） |
| `pnpm run check:cqrs`                 | 组件层零 `v-model="input.*"` 与零 `props.input` 穿透赋值                                                                                 | `0` 违规                           |
| `pnpm run check:size`                 | 源码文件警告线 $450$ 行、硬阻断线 $500$ 行                                                                                               | $> 500$ 行立即阻断                 |
| `v2FirstPrinciplesInvariants.test.js` | 左截断 $500$ vs $3000$ bar ($< 10^{-6}$)；指数 `GetDelta` 闭合 ($< 10^{-11}$)；伪回归拦截；OU $u+(1-u)\equiv 1$；镜像对称；下尾 Woodbury | 100% 机械代数不变量全绿            |
| `pnpm run verify:pine`                | 隔离 `adaptive-prefix` / `pade-legacy` 模式与 `bl-esw-pinbar-market-lab.pine` 对拍                                                       | `30/30` 相对误差 $< 10^{-10}$      |
| `pnpm run audit:formulas`             | Python 独立高精度复核指数 `GetDelta`、Bregman 差分、OU 求解与前端接线                                                                    | 跨语言全绿                         |
| `pnpm run lint && pnpm run build`     | ESLint 洁净、独立 `vendor-three` 懒加载分包、`dist/paper/*.html` 完整产出                                                                | 零报错通过                         |

---

## 7. 结论（Conclusion）

量化交易从来不是寻找预测未来的水晶球，而是在充满跳跃、季节性畸变、毒流踩踏与锚点坍塌的非平稳过程里，维护一台**时间平移不变、全域无奇点、因果诚实且主客体账本透明**的二阶状态机：用 `turnover-ewma-invariant` 与 Yang–Zhang 波动率看清真实能量，用指数 `GetDelta` 与 Bregman 差分在暴跌高波区保持清醒，用正交分解与 Scharfetter–Gummel OU 双吸收壁辨别真假回归，用条件最优权重 $w_j^*$ 拒绝替瀑布毒流买单，并在双向 `cex-perp-mm` 账本与下尾 Woodbury 的护航下完成资金周转。

正如我们在代码库里反复验证的那样：好的数学不需要魔法常数掩护，好的工程不需要旧补丁演戏。愿你的状态估计永远左截断不变，愿你的止损永远用对 `Math.max` / `Math.min`，愿你永远不必在 $q = 1$ 的无穷地平线上等待下移的均线回本。

---

## 附录 A：核心 v2 代数与数值引理证明

### 引理 A.1（`turnover-ewma-invariant` 指数左截断误差上界）

设有效历史区间的成交量满足 $0 < \underline{v} \le V_t \le \overline{v} < \infty$，典型价格 $\tilde{P}_t \in [\underline{P}, \overline{P}]$。将包含 $T_0 + L$ 根 K 线的全量估计量 $A_T^{\text{full}}$ 与仅保留末尾 $L$ 根的截断估计量 $A_T^{\text{trunc}}$ 比较，由于递推式 (3.1) 满足线性分解 $S_{WP}^{\text{full}}(T) = \beta^L S_{WP}^{\text{full}}(T - L) + S_{WP}^{\text{trunc}}(T)$ 与 $S_W^{\text{full}}(T) = \beta^L S_W^{\text{full}}(T - L) + S_W^{\text{trunc}}(T)$，做差得：

$$\left|A_T^{\text{full}} - A_T^{\text{trunc}}\right| = \frac{\beta^L S_W^{\text{full}}(T - L)}{S_W^{\text{full}}(T)}\left|A_{T - L}^{\text{full}} - A_T^{\text{trunc}}\right| \le (\overline{P} - \underline{P})\cdot \frac{\overline{v}}{\underline{v}} \cdot \frac{\beta^L}{1 - \beta^L} = \mathcal{O}\!\left(e^{-(\ln 2 / h) L}\right)$$

当 $h = 16$ 且 $L = 500$ 时，$\beta^L = 2^{-500/16} < 4 \times 10^{-10}$，从解析上确保了 `500` vs `3,000` 根 K 线末端一致收敛至 $< 10^{-6}$。$\blacksquare$

### 引理 A.2（Scharfetter–Gummel / Il'in 三对角格式的 M-矩阵适定性）

在网格 $P_i = L + i\Delta P$（$i = 1, \dots, G-1$）上，设局部漂移 $\mu_i = \kappa_P(A - P_i) + \mu_A P_i$、扩散方差 $\sigma_i^2 = \sigma_{\text{YZ,bar}}^2 P_i^2 > 0$，网格 Péclet 数 $\xi_i = \mu_i \Delta P / \sigma_i^2$。当 $|\xi_i| < 10^{-4}$ 时，采用中心差分与四阶修正扩散 $D_{\text{eff}} = \frac{1}{2}\sigma_i^2(1 + \xi_i^2/3 - \xi_i^4/45) > 0$；当 $|\xi_i| \ge 10^{-4}$ 时，令 $s_i = |\mu_i| / (\Delta P(1 - e^{-2|\xi_i|})) > 0$，在上风侧放置权重 $s_i$、下风侧放置 $s_i e^{-2|\xi_i|}$，从而保证所有非对角权重 $\alpha_i, \gamma_i > 0$ 且主对角 $\beta_i = \alpha_i + \gamma_i$。在首行 $i=1$（$\beta_1 - \gamma_1 = \alpha_1 > 0$）与末行 $i=G-1$（$\beta_{G-1} - \alpha_{G-1} = \gamma_{G-1} > 0$）严格对角占优且三对角图不可约，故系统矩阵 $M$ 为严格非奇异 **M-矩阵**（$M^{-1} > 0$）。同时，无相消 Thomas 递推 $q_i = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}}$ 在归纳假设 $q_{i-1} \in (0, 1)$ 下恒满足分母 $\gamma_i + \alpha_i q_{i-1} > \gamma_i > 0$ 且 $q_i \in (0, 1)$，杜绝一切浮点减法抵消与概率越界。$\blacksquare$

### 引理 A.3（CK 对称回文四次根式与价格倒数对称性）

(i) 对 CK 资本效率方程 $3\alpha u^5 - 5\alpha u^4 - 5u + 3 = 0$（$\alpha = 1$），分解为 $(u+1)(3u^4 - 8u^3 + 8u^2 - 8u + 3) = 0$，经倒数换元 $w = u + u^{-1}$ 解得唯一合法支 $x^*(1) = \frac{\sqrt{5 + 2\sqrt{10}}}{4} \approx 0.8413$；(ii) 在价格倒数对合 $\mathcal{J}: P_t \mapsto P_0^2 / P_t$ 下，对数隔夜/日内收益严格反号（$o_t \mapsto -o_t, c_t \mapsto -c_t$），上下极值对数精确互换（$u_t \leftrightarrow -d_t$），故 $\text{RS}_t = u_t(u_t - c_t) + d_t(d_t - c_t)$ 与 $\sigma_{\text{YZ}}^2$ 严格不变；且由 $r_{\text{short}} = 1/r_T$ 立得 $\mathcal{J}([P_{\text{long,low}}, P_{\text{long,high}}]) = [P_{\text{short,low}}, P_{\text{short,high}}]$。$\blacksquare$

---

## 附录 B：真金白银换来的五大经典历史 Bug 法医尸检报告

以下五桩真实记录在 `src/domain/__tests__/calculationBugRegressions.test.js` 中的回归案件，已在底层永久焊入自动化断头台：

1. **尸检案件 B.1（“慈善家算子” `Math.min` vs `Math.max` 与 `Math.abs` 遮羞布）**：把英文“最大亏损不超过 $12\%$”直译成 `Math.min(candidateStop, entry * 0.88)`，会在 $-3\%$ 止损时慷慨拉宽到 $-12\%$，在 $-45\%$ 深渊时照单全收变成慈善捐赠；`Math.abs(entry - stop)` 更会放行倒挂在现价上方的多单止损。现永久锁死多单用 `Math.max`、空单用 `Math.min`，方向倒挂直接返回 `executionStatus: 'blocked'`。
2. **尸检案件 B.2（双倍裸奔“对冲”——`hedgePnl` 正负号乌龙）**：一处符号反转曾将空头对冲腿变成第二张同向多单（牛市回测双倍暴赚，暴跌双倍灵车）。现由 `calculationBugRegressions.test.js` 锁死 `value === lpPnl + hedgePnl + feeIncome`。
3. **尸检案件 B.3（空头分母自嗨症：`100` 跌到 `80` 算成 `+25%` 还是 `+20%`？）**：复用多头写法 `100/80 - 1 = +25%` 会在 $6f_{\text{roundtrip}}$ 壁垒上系统性贿赂放行空单；真实做空收益率严格按入场本金分母 `(100 - 80)/100 = +20%`。
4. **尸检案件 B.4（到期毛利海市蜃楼）**：涨 `+0.3%` 平仓但扣完 `0.4%` 双边手续费实亏时，绝不允许战报记录正 `returnRate`——强制实施账本闭合恒等式 `returnRate === pnl / investedCost`。
5. **尸检案件 B.5（来自未来的幽灵窗口）**：曾将全样本长度 `rows.length` 传给路径构造器，让 2024 年初未卜先知地用了 2026 年样本数；现彻底根除全长参数并加盖 `PREFIX_CAUSAL_PATH` 钢印，由 `turnover-ewma-invariant` 保证时间平移与左截断双重不变性。

---

## 参考文献（References）

1. **Black, F., & Scholes, M.** (1973). The pricing of options and corporate liabilities. _Journal of Political Economy_, 81(3), 637–654.
2. **Merton, R. C.** (1973). Theory of rational option pricing. _Bell Journal of Economics and Management Science_, 4(1), 141–183.
3. **Hurwicz, L.** (1950). Least squares bias in time series. In _Statistical Inference in Dynamic Economic Models_, Cowles Commission.
4. **Kendall, M. G.** (1954). Note on bias in the estimation of autocorrelation. _Biometrika_, 41(3/4), 403–404.
5. **Sherman, J., & Morrison, W. J.** (1950) & **Woodbury, M. A.** (1950). Matrix adjustment and inverting modified matrices. _Annals of Mathematical Statistics / Princeton Memo Report 42_.
6. **Kish, L.** (1965). _Survey Sampling_. John Wiley & Sons.
7. **Bregman, L. M.** (1967). The relaxation method of finding the common point of convex sets. _USSR Comp. Math. & Math. Phys._, 7(3), 200–217.
8. **Scharfetter, D. L., & Gummel, H. K.** (1969) & **Il'in, A. M.** (1969). Exponentially-fitted tridiagonal schemes for high-Péclet convection-diffusion equations. _IEEE Trans. Electron Devices / Math. Notes Acad. Sci. USSR_.
9. **Welford, B. P.** (1962) & **Neumaier, A.** (1974). Online moments and compensated summation. _Technometrics / ZAMM_.
10. **Garman, M. B., & Klass, M. J.** (1980), **Rogers, L. C. G., & Satchell, S. E.** (1991), & **Yang, D., & Zhang, Q.** (2000). Drift-independent OHLC range and gap volatility estimation. _Journal of Business / Annals of Applied Probability_.
11. **Carr, P., & Madan, D.** (2001). Optimal positioning in derivative securities. _Quantitative Finance_, 1(1), 19–37.
12. **Embrechts, P., McNeil, A., & Straumann, D.** (2002). Correlation and dependence in risk management: Properties and pitfalls. _Cambridge University Press_.
13. **Cont, R., Kukanov, A., & Stoikov, S.** (2014) & **Bouchaud, J.-P., et al.** (2018). Order book queue dynamics, price impact, and adverse selection. _Journal of Financial Econometrics / Cambridge University Press_.
14. **Adams, H., et al.** (2021) & **Lambert, G.** (2024). Uniswap v3 Core & Panoptic timescale-free perpetual option waves.
15. **Milionis, J., Moallemi, C. C., Roughgarden, T., & Zhang, A. L.** (2022, 2024). Automated market making and LVR with fees. _arXiv:2208.06046 / FC 2024_.
16. **Cartea, Á., Drissi, F., & Monga, M.** (2025) & **Fukasawa, M., Maire, B., & Wunsch, M.** (2026). Impulse-control hysteresis and deadband-attenuated LVR. _SIAM J. Financial Math. / Mathematical Finance_.
17. **Kim, S., & Hansen, P. R.** (2026) & **Bieganowski, B., & Ślepaczuk, R.** (2026). Intraday settlement seasonality and funding-rate memory cascades in crypto perpetuals. _J. Financial Econometrics / arXiv [q-fin.TR]_.
18. **Alman, J., Duan, R., Williams, V. V., et al.** (2026). Refined tensor rank bounds and $\omega \ge 9/4$ dense matrix multiplication barriers. _FOCS / SODA_.
