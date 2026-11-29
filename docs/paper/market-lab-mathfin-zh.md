# 时间平移不变市场态、半群精确集中流动性走廊与逆向选择下的路径条件最优停时

> **Edition I · Strict Mathematical Finance Journal Monograph**  
> **版本标识**: `Mathematical Finance / SIAM J. Financial Math Monograph · arXiv:2611.0XFFv2 [q-fin.MF · q-fin.TR · q-fin.PM]`  
> **配套文件**: [English Formal LaTeX Manuscript (`market-lab-mathfin.tex`)](./market-lab-mathfin.tex) · [共享文献库 (`references.bib`)](./references.bib) · [离线双栏可打印 HTML (`/paper/mathfin.html`)](../../public/paper/mathfin.html) · [Edition II · 实战冷幽默版 (`market-lab-arxiv-zh.md`)](./market-lab-arxiv-zh.md)

---

## 摘要 (Abstract)

本文在一个前缀因果过滤概率空间 $(\Omega, \mathcal{F}, (\mathcal{F}_t)_{t \ge 0}, \mathbb{P})$ 上建立 **Market Lab v2.0** 的完整数理金融理论体系，解决高频与日内量化交易中六个相互耦合的结构性病态问题：(1) 非平稳历史截断长度对市场状态估计的边界污染；(2) 有理分式 Padé `GetDelta` 近似在极端波动域 $\omega = \sigma\sqrt{\tau} \ge 1$ 处的极点奇异性与局域泰勒流血低估；(3) 移动成本锚顺向坍塌制造的伪均值回归幻觉与周期估算—止损路径概率的生成元分裂；(4) 被动限价挂单在知情毒流冲击下的“赢家诅咒”（Winner's Curse）；(5) 中心化永续合约做市与链上集中流动性对冲之间的物理账本混淆及多空非对称性；(6) 平稳相关性在市场尾部压力下的结构性坍塌。

为此，本文提出并严格证明以下公理化算子体系：**定理 2.2** 证明成交量加权指数衰减记忆与 Kish 有效样本量 $N_{\text{eff}}(t)$ 具有指数级左截断不变性误差界 $\mathcal{O}(e^{-(\ln 2 / h) L})$，并结合指数加权 Welford 递推构造 Yang–Zhang 极差跳空波动率 $\sigma_{\text{YZ,bar}}^2$（**命题 2.3**）；**定理 3.2** 证明指数半群 `GetDelta` 算子 $r_T = e^{4\omega} z$ 构成 $(0,\infty) \times [0,1]$ 上的全局无奇点 $C^\infty$ 微分同胚，满足三阶 Padé 等价性与 $(1-d)$ 空头对偶；**定理 3.3** 建立集中流动性价值的非负 Bregman 有限差分损失 $\Delta V_{\text{exact}} \ge 0$ 与 Fukasawa 套利死区衰减的跳跃—扩散分解；**引理 4.1 与定义 4.2** 通过 $\Delta \ln P_t$ 与 $\Delta \ln A_t$ 的正交漂移分解及 Hurwicz–Kendall 小样本偏差修正消除伪回归；**定理 4.4** 证明统一 Ornstein–Uhlenbeck（OU）双吸收壁无穷小生成元在 Scharfetter–Gummel / Il'in 指数拟合离散化下对任意网格 Péclet 数构成严格不可约对角占优 M-矩阵，并通过无相消 $O(G)$ Thomas 递推同时求解 $\mathcal{L}u=0$ 与 $\mathcal{L}m=-1$；**定理 5.1 与命题 5.2** 推导路径条件最优限价梯队权重 $w_j^*$（对负边际期望档位自动归零）、Yang–Zhang 跳空底垫恒定风险仓位及穿透深度排队成交函数；**定理 6.2 与命题 6.3** 给出物理账本分离、价格倒数对合 $\mathcal{J}: P_t \mapsto P_0^2/P_t$ 下的多空严格对称性及下尾分块增广 Woodbury 精度矩阵 $\mathcal{O}(Mk^2)$；最后，**第 7 节（命题 7.1）** 将全部 8 个核心算子形式化为双边随机博弈三元组 $\mathcal{G}_m = (\mathcal{S}_m, \mathcal{O}_m, \Phi_m)$ 与视角对合算子，建立无摩擦极限下的主客体零和守恒律。

**关键词**：前缀因果过滤、左截断不变性、Kish 有效样本量、Yang–Zhang 波动率、指数半群价格带、Bregman 凸性散度、正交 Ornstein–Uhlenbeck 停时、M-矩阵指数拟合、赢家诅咒、价格倒数对合、双边对手盘对偶。

---

## 1. 引言与基本假设 (Introduction and Standing Assumptions)

跨市场（24/7 加密货币永续与现货、美股、港股、A 股）量化系统的核心数学困难在于：单一资产在日内同时兼具**微结构跳跃非平稳性**、**有限周期内的均值回归与止损吸收壁耦合**、**期权/集中流动性式负凸性损耗**以及**截面相关性在尾部压力下的低秩坍缩**。若分别采用相互孤立的启发式模块处理状态滤波、波动率定价、停时计算、挂单分配与组合约束，必然在市场状态切换时产生代数矛盾与无套利违背。

本专论在统一的随机基空间上形式化 Market Lab v2.0 的全部数理公理。所有算子均满足严格前缀因果性，且不依赖任何后端服务器或隐式前视参数。

### 假设 1.1（前缀因果过滤与正价格域）

设 $(\Omega, \mathcal{F}, (\mathcal{F}_t)_{t \ge 0}, \mathbb{P})$ 为完备离散时间过滤概率空间。在每个离散采样时刻 $t \in \mathbb{N}_0 = \{0, 1, 2, \dots\}$，可观测市场向量定义为
$$X_t = (\mathrm{ts}_t, O_t, H_t, L_t, C_t, V_t) \in \mathbb{R}_{>0} \times \mathbb{R}_{>0}^4 \times \mathbb{R}_{\ge 0},$$
满足 $0 < L_t \le \min(O_t, C_t) \le \max(O_t, C_t) \le H_t$，自然过滤为 $\mathcal{F}_t = \sigma(X_0, \dots, X_t)$。任何定价、信号或风险映射 $\mathcal{T}$ 必须严格满足非前瞻（non-anticipation）不变性：
$$(\mathcal{T}(X_{0:T}))_t = (\mathcal{T}(X_{0:t}))_t, \qquad \forall\, 0 \le t \le T < \infty.$$

### 定义 1.2（统一年化时间基准 `barsPerYear`）

记资产类别为 $m \in \{\text{crypto}, \text{us}, \text{hk}, \text{cn}\}$。设日交易分钟数 $M_{\text{day}}(m)$ 分别为 $1440$（加密）、$390$（美股）、$330$（港股）与 $240$（A 股），对应年交易日数 $D_{\text{year}}(m)$ 分别为 $365, 252, 242, 242$。对给定 K 线周期 $\Delta m > 0$（分钟），系统年化 bar 数定义为
$$N_{\text{bars/year}}(m, \Delta m) = D_{\text{year}}(m) \cdot \frac{M_{\text{day}}(m)}{\Delta m}.$$
由此，年化扩散波动率 $\sigma$ 与单 bar 扩散尺度 $\sigma_{\text{bar}}$ 之间满足精确的二次变差缩放律 $\sigma_{\text{bar}} = \sigma / \sqrt{N_{\text{bars/year}}}$。

---

## 2. 左截断不变成交量 EWMA 与 Yang–Zhang 极差波动率

传统基于前缀索引截断窗口 $w_t = \lfloor \sqrt{t+1} \rfloor$ 的自适应估计器在工程实践中存在根本缺陷：当输入历史序列的起始截断点发生左移（例如由 $T_0 + L$ 根缩短为最近 $L$ 根）时，当前末端时刻 $T$ 的状态估计值随索引 $t$ 的重新编号发生不可忽略的漂移。该历史路径依赖在 `verify:pine` 兼容模式下被严格隔离；生产系统采用左截断指数遗忘核。

### 定义 2.1（成交量加权指数状态与 Kish 有效样本量）

给定半衰期参数 $h > 0$（默认 $h = 16$ 根 bar）及衰减因子 $\beta = 2^{-1/h} \in (0, 1)$，定义每根 bar 的典型成交价为 $\tilde{P}_t = \frac{1}{3}(H_t + L_t + C_t)$。在前缀序列 $X_{0:t}$ 上构造三元组递推累积量（若 $V_t > 0$；若零成交量退化则切换为等权核）：
$$S_W(t) = \beta S_W(t-1) + V_t, \qquad S_{W2}(t) = \beta^2 S_{W2}(t-1) + V_t^2, \qquad S_{WP}(t) = \beta S_{WP}(t-1) + V_t \tilde{P}_t,$$
初值 $S_W(-1) = S_{W2}(-1) = S_{WP}(-1) = 0$。据此定义成交量加权成本锚 $A_t$ 与 Kish 有效样本量 $N_{\text{eff}}(t)$ \cite{kish1965survey}：
$$A_t = \frac{S_{WP}(t)}{S_W(t)}, \qquad N_{\text{eff}}(t) = \frac{S_W(t)^2}{S_{W2}(t)},$$
并设短期成本带有效窗口 $w_{\text{recent}}(t) = \max\big(3, \lfloor \sqrt{\max(5, \mathrm{round}(N_{\text{eff}}(t)))} \rfloor\big)$，对称成本带宽 $b_t = \max\big(\sigma_{\text{YZ,bar}}(t)\sqrt{w_{\text{recent}}(t)},\, 0.005\big)$，成本走廊 $[C_{\text{low},t}, C_{\text{high},t}] = A_t[1 - b_t, 1 + b_t]$。宏观锚取 $h_{\text{macro}} = 2h$（默认 $32$）。

### 定理 2.2（指数左截断不变性误差界）

设在全历史区间 $[0, T]$（总长 $T_0 + L$）上，成交量与典型价格一致有界：$0 < \underline{v} \le V_t \le \overline{v} < \infty$ 且 $\tilde{P}_t \in [\underline{P}, \overline{P}]$。令 $A_T^{\text{full}}$ 为全历史估计值，$A_T^{\text{trunc}}$ 为仅保留末端 $L$ 根（即从 $t = T - L + 1$ 重新初始化）的截断估计值。则当 $L \ge 1$ 时，存在确定性上界：
$$\left|A_T^{\text{full}} - A_T^{\text{trunc}}\right| \le (\overline{P} - \underline{P}) \cdot \frac{\overline{v}}{\underline{v}} \cdot \frac{\beta^L}{1 - \beta^L} = \mathcal{O}\!\left(e^{-(\ln 2 / h) L}\right),$$
且有效样本量亦满足 $\left|N_{\text{eff}}^{\text{full}}(T) - N_{\text{eff}}^{\text{trunc}}(T)\right| = \mathcal{O}\!\left(e^{-(\ln 2 / h) L}\right)$。

**证明**：由线性递推的半群分解性质，在截断点 $T - L$ 处可将全历史累积量精确拆分为遗留前缀与截断后缀之和：
$$S_{WP}^{\text{full}}(T) = \beta^L S_{WP}^{\text{full}}(T-L) + S_{WP}^{\text{trunc}}(T), \qquad S_W^{\text{full}}(T) = \beta^L S_W^{\text{full}}(T-L) + S_W^{\text{trunc}}(T).$$
将 $A_T^{\text{full}} - A_T^{\text{trunc}}$ 展开并通分：
$$A_T^{\text{full}} - A_T^{\text{trunc}} = \frac{\beta^L S_{WP}^{\text{full}}(T-L) + S_{WP}^{\text{trunc}}(T)}{S_W^{\text{full}}(T)} - \frac{S_{WP}^{\text{trunc}}(T)}{S_W^{\text{trunc}}(T)} = \frac{\beta^L S_W^{\text{full}}(T-L)}{S_W^{\text{full}}(T)} \left(A_{T-L}^{\text{full}} - A_T^{\text{trunc}}\right).$$
因为 $A_{T-L}^{\text{full}}, A_T^{\text{trunc}}$ 均为 $[\underline{P}, \overline{P}]$ 中元素的凸组合，故 $|A_{T-L}^{\text{full}} - A_T^{\text{trunc}}| \le \overline{P} - \underline{P}$。进一步利用等比级数界，有 $S_W^{\text{full}}(T-L) \le \frac{\overline{v}}{1 - \beta}$ 与 $S_W^{\text{trunc}}(T) \ge \underline{v} \frac{1 - \beta^L}{1 - \beta}$，且 $S_W^{\text{full}}(T) \ge S_W^{\text{trunc}}(T)$。代入得
$$\left|A_T^{\text{full}} - A_T^{\text{trunc}}\right| \le (\overline{P} - \underline{P}) \cdot \frac{\beta^L \cdot \overline{v}/(1-\beta)}{\underline{v}(1 - \beta^L)/(1-\beta)} = (\overline{P} - \underline{P})\frac{\overline{v}}{\underline{v}}\frac{\beta^L}{1-\beta^L}.$$
由于 $\beta = 2^{-1/h} = e^{-(\ln 2)/h}$，当 $L \gg h$ 时 $\beta^L/(1-\beta^L) = \mathcal{O}(e^{-(\ln 2/h)L})$。同理，记 $S_{W2}^{\text{full}}(T) = \beta^{2L} S_{W2}^{\text{full}}(T-L) + S_{W2}^{\text{trunc}}(T)$，因 $S_{W2}^{\text{trunc}}(T) \ge \underline{v}^2 \frac{1-\beta^{2L}}{1-\beta^2}$ 且 $\beta^{2L} \ll \beta^L$，直接差商放缩即得 $|N_{\text{eff}}^{\text{full}}(T) - N_{\text{eff}}^{\text{trunc}}(T)| = \mathcal{O}(\beta^L)$。$\square$

_注记_：当默认 $h = 16$ 且历史长度由 $3{,}000$ 根截断至 $500$ 根时，$2^{-500/16} = 2^{-31.25} \approx 3.9 \times 10^{-10}$，严格满足相对误差 $< 10^{-6}$ 的工程不变性规范。

### 命题 2.3（指数加权 Welford Yang–Zhang 波动率与十字星敏感性）

对每个采样步 $t \ge 1$，定义包络极值 $H_{\text{eff},t} = \max(H_t, O_t, C_t)$ 与 $L_{\text{eff},t} = \min(L_t, O_t, C_t)$，构造四项无漂移对数坐标分量 \cite{garman1980estimation,rogers1991estimating,yang2000drift}：
$$o_t = \ln\frac{O_t}{C_{t-1}}, \qquad c_t = \ln\frac{C_t}{O_t}, \qquad u_t = \ln\frac{H_{\text{eff},t}}{O_t}, \qquad d_t = \ln\frac{L_{\text{eff},t}}{O_t},$$
以及单 bar Rogers–Satchell 极差方差项 $\mathrm{RS}_t = \max\big(0,\, u_t(u_t - c_t) + d_t(d_t - c_t)\big)$。采用指数衰减 Welford 在线方差递推 \cite{welford1962note} 计算隔夜方差 $\sigma_{\text{overnight},t}^2$ 与日内开收方差 $\sigma_{\text{OC},t}^2$（时间有效样本权重 $N_{\text{time},t} = W_t^2 / W_{2,t}$，带贝塞尔自由度修正 $\frac{N_{\text{time},t}}{N_{\text{time},t}-1}$），并与动态权重 $k_t$ 组合为 Yang–Zhang 极小方差无偏估计量 \cite{yang2000drift}：
$$\sigma_{\text{YZ,bar},t}^2 = \sigma_{\text{overnight},t}^2 + k_t\,\sigma_{\text{OC},t}^2 + (1 - k_t)\,\sigma_{\text{RS},t}^2, \qquad k_t = \begin{cases} \dfrac{0.34}{1.34 + \frac{N_{\text{eff},t} + 1}{N_{\text{eff},t} - 1}}, & N_{\text{eff},t} > 1, \\[6pt] 0, & N_{\text{eff},t} \le 1, \end{cases}$$
且年化波动率为 $\sigma_{\text{YZ},t} = \sigma_{\text{YZ,bar},t}\sqrt{N_{\text{bars/year}}}$。则：

1. 在带任意常数漂移 $\mu \in \mathbb{R}$ 的连续几何布朗运动极限下，$\mathrm{RS}_t$ 与组合权重 $k_t$ 保持对 $\mu$ 的渐近正交性与极小方差性；
2. 对任意长上下影线十字星 K 线（$O_t = C_t = C_{t-1}$ 且 $H_t > O_t > L_t$），经典收盘波动率退化为 $\sigma_{\text{close},t} = \sigma_{\text{OC},t} = 0$，而 $\mathrm{RS}_t = u_t^2 + d_t^2 > 0$，故严格成立 $\sigma_{\text{YZ,bar},t} \ge \sqrt{(1-k_t)(u_t^2 + d_t^2)} > 0$；
3. 在 24/7 市场日内周期性去噪中 \cite{kim2026intraday}，引入严格因果（$< t$）UTC 时间槽能量基准 $\mathrm{barEnergy}_s = o_s^2 + 0.34\,c_s^2 + 0.66\,\mathrm{RS}_s$（经验贝叶斯先验收缩参数 $\lambda_0 = 3$），准确剥离整点与资金费率结算尖峰。

**证明**：(1) 由 Yang 与 Zhang \cite{yang2000drift}，设对数价格在区间内服从 $\mathrm{d}\ln P_s = \mu\,\mathrm{d}s + \sigma\,\mathrm{d}W_s$，则 $\mathbb{E}[u_t(u_t-c_t)+d_t(d_t-c_t)] = \sigma_{\text{intraday}}^2$ 与漂移 $\mu$ 无关 \cite{rogers1991estimating}；将跨期中心化方差 $\sigma_{\text{overnight}}^2$ 与 $\sigma_{\text{OC}}^2$ 按协方差矩阵求极小方差凸组合即得最优权重 $k(N_{\text{eff}})$。(2) 当 $O_t = C_t = C_{t-1}$ 时，$o_t = c_t = 0$，但由 $H_t > O_t > L_t$ 得 $u_t > 0 > d_t$，从而 $\mathrm{RS}_t = u_t^2 + d_t^2 > 0$。因 $N_{\text{eff}} > 1 \implies k_t \in (0, 0.34/2.34) \subset (0, 1)$，必有 $1 - k_t > 0$，故 $\sigma_{\text{YZ,bar},t} > 0$。(3) 经验贝叶斯收缩 $\hat{E}_{\text{slot}}(t) = (\lambda_0 \bar{E}_{<t} + \sum_{s<t,\, \text{slot}(s)=\text{slot}(t)} \mathrm{barEnergy}_s)/(\lambda_0 + n_{\text{slot},<t})$ 仅依赖严格过去索引 $s < t$，满足假设 1.1 非前瞻约束。$\square$

---

## 3. 全域无奇点指数律 `GetDelta` 与精确 Bregman 跳跃—扩散流血

v1 架构采用的集中流动性边界比例因子 $r_{\text{Padé}}(\omega) = \big(\frac{1+\omega}{1-\omega}\big)^2 z$ 本质上是指数标度群 $e^{4\omega}$ 的 $[1/1]$-阶有理 Padé 逼近。尽管该逼近在 $\omega \ll 1$ 时保持精度，但在高波动暴跌或长持有周期导致 $\omega = \sigma\sqrt{\tau} \ge 1$ 时遭遇人造极点奇异性，迫使算法返回空值并丧失风险定价能力。

### 定义 3.1（指数半群 `GetDelta` 算子）

给定现价 $P > 0$、持有视野 $H_{\text{bars}} > 0$、波动率 $\sigma = \sigma_{\text{YZ}} > 0$、目标局部 Delta 斜率 $d \in [0, 1]$ 及压缩/拉伸乘子 $z \ge 1$，定义无量纲视野角 $\tau$、波动相位 $\omega$ 与指数区间半群比值 $r_T$ 为：
$$\tau = \frac{H_{\text{bars}}}{2\pi N_{\text{bars/year}}}, \qquad \omega = \sigma\sqrt{\tau} \in (0, +\infty), \qquad r_T = e^{4\omega}\,z > z \ge 1, \qquad r_{\text{short}} = \frac{1}{r_T}.$$
由此构造多头与空头集中流动性几何中心与价格走廊：
$$C_{\text{long}}(P, d, r_T) = P\frac{(d\cdot r_T - d + 1)^2}{r_T}, \qquad [P_{\text{low}}, P_{\text{high}}] = \left[\frac{C_{\text{long}}}{r_T},\; C_{\text{long}}\, r_T\right],$$
$$C_{\text{short}}(P, d, r_T) = P\frac{(d\cdot r_{\text{short}} - d + 1)^2}{r_{\text{short}}}, \qquad [P_{\text{short,low}}, P_{\text{short,high}}] = \left[\frac{C_{\text{short}}}{r_T},\; C_{\text{short}}\, r_T\right].$$

### 定理 3.2（全域无奇点双射、Padé 三阶等价性与 $(1-d)$ 对偶律）

设 $P > 0, \tau > 0, z \ge 1$ 固定。定义前向算子 $\mathcal{F}_{\exp}: (0, \infty) \times [0, 1] \to \mathcal{D}_z := \{(L, U) \in \mathbb{R}_{>0}^2 : L \le P \le U,\, \sqrt{U/L} > z\}$ 为 $\mathcal{F}_{\exp}(\sigma, d) = (P_{\text{low}}, P_{\text{high}})$。则：

1. **全域无奇点与包含性**：对任意 $\omega \in (0, \infty)$ 与 $d \in [0, 1]$，$r_T \in (z, \infty)$ 有限且严格大于 $1$，且 $P_{\text{low}} \le P \le P_{\text{high}}$ 恒成立；
2. **Padé 三阶渐近等价性**：记 $r_{\text{Padé}}(\omega) = \big(\frac{1+\omega}{1-\omega}\big)^2 z$，当 $\omega \to 0^+$ 时有 $\ln\frac{r_{\text{Padé}}(\omega)}{r_T(\omega)} = \frac{4}{3}\omega^3 + \mathcal{O}(\omega^5)$，而 $\omega = 1$ 处的极点被指数半群彻底消除；
3. **空头 $(1-d)$ 对偶**：对任意 $d \in [0, 1]$，$C_{\text{short}}(P, d, r_T) \equiv C_{\text{long}}(P, 1 - d, r_T)$，且空头对冲后净 Delta 恰好为 $V'_{\text{long}}(P; C_{\text{short}}, r_T) - 1 = -d$；
4. **全局 $C^\infty$ 闭式逆算子**：对任意 $(L, U) \in \mathcal{D}_z$，定义 `invertExponentialDeltaBand`：
   $$C_{\text{imp}} = \sqrt{LU}, \qquad r = \sqrt{\frac{U}{L}}, \qquad \omega_{\text{imp}} = \frac{1}{4}\ln\!\left(\frac{r}{z}\right), \qquad \sigma_{\text{imp}} = \frac{\omega_{\text{imp}}}{\sqrt{\tau}}, \qquad d_{\text{long,imp}} = \mathrm{clamp}_{[0,1]}\!\left(\frac{\sqrt{U/P} - 1}{r - 1}\right),$$
   以及 $d_{\text{short,imp}} = 1 - d_{\text{long,imp}}$。该逆映射在 $\mathcal{D}_z$ 上光滑可微，且满足精确恒等式 $\mathcal{F}_{\exp}^{-1} \circ \mathcal{F}_{\exp} \equiv \mathrm{id}$。

**证明**：(1) 因 $\omega > 0, z \ge 1$，故 $r_T = e^{4\omega}z > 1$。注意到 $\sqrt{P / P_{\text{low}}} = \frac{r_T}{d(r_T - 1) + 1} \in [1, r_T]$ 对 $d \in [0, 1]$ 单调递减，从而 $P_{\text{low}} \le P \le P_{\text{high}}$。(2) 对 $\omega \in (0, 1)$ 展开对数级数：
$$\ln\frac{r_{\text{Padé}}(\omega)}{z} = 2\big[\ln(1+\omega) - \ln(1-\omega)\big] = 4\left(\omega + \frac{\omega^3}{3} + \frac{\omega^5}{5} + \cdots\right) = \ln\frac{r_T(\omega)}{z} + \frac{4}{3}\omega^3 + \mathcal{O}(\omega^5).$$
(3) 将 $r_{\text{short}} = 1/r_T$ 代入 $C_{\text{short}}$ 表达式：
$$C_{\text{short}}(P, d, r_T) = P\cdot r_T\left(\frac{d}{r_T} - d + 1\right)^2 = P\frac{\big((1-d)r_T + d\big)^2}{r_T} = P\frac{\big((1-d)r_T - (1-d) + 1\big)^2}{r_T} = C_{\text{long}}(P, 1-d, r_T).$$
由集中流动性导数公式 \cite{adams2021uniswap,lambert2024panoptic}，$V'_{\text{long}}(P; C_{\text{short}}, r_T) = \frac{\sqrt{C_{\text{short}} r_T / P} - 1}{r_T - 1} = 1 - d$，减去 $1$ 单位空头现货即得 $-d$。(4) 由 $L = C_{\text{long}}/r_T$ 与 $U = C_{\text{long}} r_T$ 立即解得 $LU = C_{\text{long}}^2$ 与 $U/L = r_T^2$，进而 $r = \sqrt{U/L} = e^{4\omega} z$ 对任意 $\omega > 0$ 给出唯一正实解 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z) > 0$。同时 $\sqrt{U/P} = \frac{r_T}{\sqrt{P/C_{\text{long}}}} = d(r_T-1) + 1$ 线性反解出 $d$。由于对数函数与指数函数在正实轴上互为 $C^\infty$ 逆映射，故双射处处无奇点且 $\mathcal{F}_{\exp}^{-1} \circ \mathcal{F}_{\exp} \equiv \mathrm{id}$。$\square$

### 定理 3.3（精确 Bregman 有限差分跳跃—扩散流血）

记集中流动性仓位在边界 $[C/r, Cr]$ ($r > 1$) 上的资产组合价值函数为 \cite{adams2021uniswap,cartea2025concentrated}：
$$V(P; C, r) = \begin{cases} P, & P \le C/r, \\ \dfrac{2\sqrt{PCr} - P - C}{r - 1}, & C/r < P < Cr, \\ C, & P \ge Cr. \end{cases}$$
对任意转移 $P \to P' > 0$，定义精确 Bregman 凸性散度 \cite{bregman1967relaxation,milionis2022automated} 为
$$\Delta V_{\text{exact}}(P \to P') = V(P) + V'(P)(P' - P) - V(P'),$$
其中 $V'(P)$ 取区间内导数 $\frac{\sqrt{Cr/P}-1}{r-1}$ 及边界分段值 $1, 0$。进一步记连续扩散强度为 $\sigma_{\text{diff,bar}}$、跳跃强度为 $\sigma_{\text{jump,bar}}$、套利摩擦费率为 $f \ge 0$，定义总单 bar 流血算子：
$$\mathrm{Bleed}_{\text{total}} = \underbrace{\frac{1}{2}\big|V''(P)\big| P^2 \sigma_{\text{diff,bar}}^2 \cdot \exp\!\left(-\frac{f}{\max(\sigma_{\text{diff,bar}}, 10^{-8})}\right)}_{\text{Bleed}_{\text{diff}}} + \underbrace{\max\!\left(\frac{\Delta V_{\text{exact}}(P \to Pe^{\sigma_J}) + \Delta V_{\text{exact}}(P \to Pe^{-\sigma_J})}{2},\; \mathbf{1}_{\text{cross}\lor\text{tail}}\,\Delta V_{\text{exact}}(P \to P')\right)}_{\text{Bleed}_{\text{jump}}}.$$
则以下三条性质严格成立：

1. **全局非负性**：$\Delta V_{\text{exact}}(P \to P') \ge 0$ 对所有 $P, P' > 0$ 恒成立，且等号成立当且仅当 $P$ 与 $P'$ 落入同一外部线性翼区（同 $\le C/r$ 或同 $\ge Cr$）；
2. **连续 LVR 渐近一致性**：当 $P \in (C/r, Cr)$ 且 $\Delta P = P' - P \to 0$ 时，$\Delta V_{\text{exact}}(P \to P+\Delta P) = \frac{1}{2}|V''(P)|(\Delta P)^2 + \mathcal{O}(|\Delta P|^3)$，精确还原连续极限负凸性流血率 $|V''(P)| = \frac{\sqrt{Cr}}{2(r-1)P^{3/2}}$；
3. **跨界跳跃捕捉**：当 $P' \notin [C/r, Cr]$ 时，纯二阶泰勒近似会高估或完全忽略（若 $P \notin (C/r, Cr)$ 则 $V''(P)=0$）跨界非线性折损，而 $\Delta V_{\text{exact}}$ 与 Fukasawa 套利死区因子 $e^{-f/\sigma_{\text{diff,bar}}}$ \cite{fukasawa2026friction,milionis2024arbitrage} 协同保证仅连续微幅扩散享受死区保护，跨界跳跃按全额有限差分计提。

**证明**：(1) 检验 $V$ 的全局凹性：$V$ 在 $\mathbb{R}_{>0}$ 上连续且左、右导数均存在，在 $P = C/r$ 处左导数 $1 = \lim_{P \downarrow C/r} V'(P)$，在 $P = Cr$ 处右导数 $0 = \lim_{P \uparrow Cr} V'(P)$，故 $V \in C^1(\mathbb{R}_{>0})$。在内区 $(C/r, Cr)$ 上 $V''(P) = -\frac{\sqrt{Cr}}{2(r-1)P^{3/2}} < 0$，两翼 $V''(P)=0$，因此 $V$ 为全局凹函数。由凹函数一阶切线不等式 $V(P') \le V(P) + V'(P)(P'-P)$ 立即得 $\Delta V_{\text{exact}}(P \to P') \ge 0$，且严格凹区域上严格大于零。(2) 在内区 $V \in C^\infty$，二阶泰勒展开给出 $V(P+\Delta P) = V(P) + V'(P)\Delta P + \frac{1}{2}V''(P)(\Delta P)^2 + \mathcal{O}(|\Delta P|^3)$，移项即得所证。(3) 若 $P$ 位于区间外侧线性翼而 $P'$ 跳入区间内部（或相反），$V''(P)=0$ 导致局部二阶项为零，而跨过曲率支撑集 $(C/r, Cr)$ 的线性超平面切线偏差严格为正，$\Delta V_{\text{exact}} > 0$ 无遗漏计提跳跃损耗。$\square$

### 命题 3.4（CK 回文拐点与现货持有 Bachelier 平价）

在算术区间坐标 $[P_0(1-x), P_0(1+\alpha x)]$ ($0 < x < 1, \alpha \ge 0$) 下，集中流动性几何中点资本效率函数 $E(x; \alpha) = \big(1 - [(1-x)/(1+\alpha x)]^{1/4}\big)^{-1}$ 在对称边界 $\alpha = 1$ 处具有唯一拐点 $x^*(1) = \frac{\sqrt{5 + 2\sqrt{10}}}{4} \approx 0.8413$；对微幅非离散对冲收益评估，Bachelier 线性漂移持有期权平价提供零奇点一阶渐近基准。

**证明**：令 $g(x) = ((1-x)/(1+x))^{1/4}$，对 $E(x;1) = (1 - g(x))^{-1}$ 求二阶导数 $E''(x;1) = \frac{g''(1-g) + 2(g')^2}{(1-g)^3}$。计算 $g'/g = -\frac{1}{2(1-x^2)}$ 与 $(g'/g)' = -\frac{x}{(1-x^2)^2}$，得 $g''/g = \frac{1-4x}{4(1-x^2)^2}$，代入分子零点方程 $g''(1-g) + 2(g')^2 = 0$ 得 $(4x-1) = (4x+1)g$，两边四次方化简为 $(4x-1)^4(1+x) = (4x+1)^4(1-x)$，即关于 $x^2$ 的四次代数约束 $16x^4 - 10x^2 - 15/16 = 0$（正实根 $x^2 = \frac{5 + 2\sqrt{10}}{16}$），开方即得唯一正拐点 $x^*(1) = \frac{\sqrt{5+2\sqrt{10}}}{4}$。$\square$

---

## 4. 正交漂移分解与统一 OU 双吸收壁 M-矩阵适定性

传统单变量自回归模型直接对相对偏离 $x_t = (P_t - A_t)/A_t$ 拟合 $x_t = \rho x_{t-1} + \varepsilon_t$ 存在两项结构性缺陷：其一，当市场处于单边阴跌且成本锚 $A_t$ 随指数权重向下移动时，$A_t$ 自身向 $P_t$ 收敛即可使 $|x_t|$ 缩小并伪造 $0 < \hat{\rho} < 1$ 的假象；其二，v1 将有限分位持有视野 $H_{\text{bars}}$ 与首次穿越止损概率 $u(P)$ 分离在无止损壁 AR(1) 与无回归漂移鞅两个相互矛盾的生成元上求解。

### 引理 4.1（同向锚漂移下的伪回归幻觉）

设价格按确定性纯下跌趋势演化 $P_t = P_0 e^{-\mu_d t}$ ($\mu_d > 0$)，即价格对任何偏离均无向上修复速度；同时锚点 $A_t$ 按指数移动平均跟踪价格 $\Delta \ln A_t = \lambda (\ln P_{t-1} - \ln A_{t-1})$ ($0 < \lambda < 1$)。记对数偏离 $\tilde{x}_t = \ln(P_t / A_t)$，则稳态偏离收敛至常数 $\tilde{x}_\infty = -\mu_d / \lambda < 0$，且一阶差分满足 $\tilde{x}_t = (1 - \lambda)\tilde{x}_{t-1} - \mu_d$。若以零截距或混合残差对 $x_t = e^{\tilde{x}_t} - 1$ 作单变量自回归，观测到的自回归系数满足 $0 < \hat{\rho} \approx 1 - \lambda < 1$，即使价格过程本身具有零均值回归能力。

**证明**：由 $\Delta \tilde{x}_t = \Delta \ln P_t - \Delta \ln A_t = -\mu_d - \lambda \tilde{x}_{t-1}$，得精确离散递归 $\tilde{x}_t = (1-\lambda)\tilde{x}_{t-1} - \mu_d$。注意到特征根为 $1 - \lambda \in (0, 1)$，因此偏离序列 $\tilde{x}_t$ 本身指数收敛于非零负均衡 $-\mu_d/\lambda$。无条件单变量 AR(1) 回归无法识别该收敛是来自 $\Delta \ln P_t$ 的正向拉力还是 $\Delta \ln A_t$ 的负向坍塌，从而误判为可交易均值回归。$\square$

### 定义 4.2（正交对数偏离系统与 Hurwicz–Kendall 偏差修正）

令 $\tilde{x}_t = \ln(P_t / A_t)$。在相邻有效样本对集合（有效样本数 $T \ge 12$）上分别建立价格动态与锚动态的正交回归方程：
$$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}, \qquad \Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}.$$
为消除有限样本中滞后随机回归元引起的向下均值高估偏误（Hurwicz–Kendall 效应 \cite{hurwicz1950least,kendall1954note}），记价格回归决定系数为 $R_P^2 \in [0, 1]$，定义噪声缩放 Hurwicz–Kendall 修正回归率 $\kappa_{P,\text{adj}}$、等价自回归系数 $\rho_{P,\text{adj}}$ 与真实价格半衰期 $\mathrm{HL}_P$：
$$\kappa_{P,\text{adj}} = \frac{T\hat{\kappa}_P - 4(1 - R_P^2)}{T - 3(1 - R_P^2)}, \qquad \rho_{P,\text{adj}} = e^{-\kappa_{P,\text{adj}}}, \qquad \mathrm{HL}_P = \frac{\ln 2}{\kappa_{P,\text{adj}}}.$$
系统施加严格门禁：(i) 若 $\hat{\kappa}_P \ge 1$ 或 $\kappa_{P,\text{adj}} \ge 1$，判定为 `oscillating`；(ii) 若参考偏离与锚漂移同向（$\tilde{x}_{\text{ref}}\cdot \mu_A > 0$）且 $|\mu_A| \ge \kappa_{P,\text{adj}}\max(|\tilde{x}_{\text{ref}}|, \sigma_{\tilde{x}}, 10^{-6})$，判定为 `anchor-collapse`；(iii) 仅当 $\kappa_{P,\text{adj}} > 0$、$t_{\text{stat},P} \ge 2.5$ 且未触发锚坍塌时，承认为有效可交易均值回归。

### 定理 4.3（$\kappa_{P,\text{adj}} > 0$ 下的有限分位回归视野）

在有效均值回归门禁下，给定目标修复分位 $q \in (0, 1)$（默认 $q = 0.68$），偏离量按 $e^{-\kappa_{P,\text{adj}} H}$ 衰减至初始幅度 $(1-q)$ 倍所需的有限视野 K 线数为
$$H_{\text{bars}}(q) = \left\lceil \mathrm{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right) \right\rceil = \left\lceil \frac{-\ln(1-q)}{\kappa_{P,\text{adj}}} \right\rceil.$$
特别地，当 $q \to 1^-$ 时，$H_{\text{bars}}(q) \to +\infty$（无穷等待退化）；而 $q \in (0, 1)$ 严格保证 $H_{\text{bars}}(q) < \infty$ 与与时间标度 $\omega < \infty$ 的有界性。

**证明**：由 $e^{-\kappa_{P,\text{adj}} H} \le 1 - q$ 两端取自然对数得 $H \ge \frac{-\ln(1-q)}{\kappa_{P,\text{adj}}} = \frac{\ln 2}{\kappa_{P,\text{adj}}} \cdot \frac{\ln(1/(1-q))}{\ln 2} = \mathrm{HL}_P \log_2(1/(1-q))$。当 $q = 1$ 时分母 $1-q=0$ 对数发散，故必取开区间 $0 < q < 1$。$\square$

### 定理 4.4（统一 OU 双吸收壁三对角系统的 M-矩阵适定性与守恒律）

在多空双向吸收壁区间 $[L, U] = [\min(S, T), \max(S, T)]$ 上（多单 $S < P_0 < T$，空单 $T < P_0 < S$），考虑统一几何—均值回归 Ornstein–Uhlenbeck 无穷小生成元：
$$\mathcal{L}f(P) = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 P^2 f''(P) + \big(\kappa_{P,\text{adj}}(A_{\text{eff}} - P) + \mu_A P\big) f'(P), \qquad P \in (L, U),$$
其中先止盈后止损命中概率 $u(P) = \mathbb{P}(\tau_T < \tau_S \mid P_0 = P)$ 满足 $\mathcal{L}u = 0$（边界 $u(S) = 0, u(T) = 1$），双壁条件期望持仓周期 $m(P) = \mathbb{E}[\tau_T \wedge \tau_S \mid P_0 = P]$ 满足 $\mathcal{L}m = -1$（边界 $m(S) = m(T) = 0$）。在均匀网格 $P_i = L + i\Delta P$ ($i=0,\dots,G$，$\Delta P = (U-L)/G$) 上记局部漂移 $\mu_i = \kappa_{P,\text{adj}}(A_{\text{eff}} - P_i) + \mu_A P_i$、局部扩散 $D_i = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 P_i^2 > 0$ 与网格 Péclet 数 $\xi_i = \frac{\mu_i \Delta P}{\sigma_{\text{YZ,bar}}^2 P_i^2}$。采用 Scharfetter–Gummel / Il'in 指数拟合离散格式 \cite{scharfetter1969large,ilin1969differencing}：

- 当 $|\xi_i| < 10^{-4}$ 时，取四阶修正扩散 $D_{\text{eff},i} = D_i\big(1 + \frac{\xi_i^2}{3} - \frac{\xi_i^4}{45}\big)$，令 $\alpha_i = \frac{D_{\text{eff},i}}{\Delta P^2} - \frac{\mu_i}{2\Delta P}$，$\gamma_i = \frac{D_{\text{eff},i}}{\Delta P^2} + \frac{\mu_i}{2\Delta P}$；
- 当 $|\xi_i| \ge 10^{-4}$ 时，令 $s_i = \frac{|\mu_i|}{\Delta P(1 - e^{-2|\xi_i|})}$，若 $\mu_i \ge 0$ 则 $\gamma_i = s_i, \alpha_i = s_i e^{-2|\xi_i|}$；若 $\mu_i < 0$ 则 $\alpha_i = s_i, \gamma_i = s_i e^{-2|\xi_i|}$；
- 对角元取 $\beta_i = \alpha_i + \gamma_i$，构成 $(G-1)\times(G-1)$ 三对角系统 $M = \mathrm{tridiag}(-\alpha_i, \beta_i, -\gamma_i)$。

则以下结论对任意 $\xi_i \in \mathbb{R}$ 恒成立：

1. **无条件 M-矩阵适定性**：$\alpha_i, \gamma_i > 0$ 且 $\beta_i = \alpha_i + \gamma_i > 0$；矩阵 $M$ 为严格不可约对角占优非奇异 M-矩阵，故 $M^{-1} > 0$ 逐元严格正；
2. **无相消 $O(G)$ Thomas 算法与数值稳定性**：令比例序列 $q_1 = \frac{\alpha_1}{\alpha_1 + \gamma_1}$，$q_i = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}}$ ($i = 2,\dots,G-1$)，消元分母严格正且完全避免减法相消，从而 $O(G)$ 复杂度同步解出 $u$ 与 $m$；
3. **离散极值原理与守恒律**：$u_i \in [0, 1]$ 对网格递增/递减单调成立，$u(P_i) + (1 - u(P_i)) \equiv 1$，且 $m_i > 0$ 对所有内点 $1 \le i \le G-1$ 成立。

**证明**：(1) 对小 $|\xi_i| < 10^{-4}$，注意到 $\frac{\mu_i \Delta P}{2 D_i} = \xi_i$，从而 $\alpha_i = \frac{D_i}{\Delta P^2}(1 + \frac{\xi_i^2}{3} - \frac{\xi_i^4}{45} - \xi_i) > 0$ 且 $\gamma_i > 0$（消除了标准中心差分在 $|\xi_i| > 1$ 时的负权震荡）。对 $|\xi_i| \ge 10^{-4}$，显然 $1 - e^{-2|\xi_i|} > 0$，故 $s_i > 0$ 且 $\alpha_i, \gamma_i > 0$。于是 $M$ 对角元为正、非对角元严格非正。对内点行 $2 \le i \le G-2$，行和 $\beta_i - \alpha_i - \gamma_i = 0$；对边界邻接行 $i = 1$ 与 $i = G-1$，行绝对值占优余量分别为 $\beta_1 - \gamma_1 = \alpha_1 > 0$ 与 $\beta_{G-1} - \alpha_{G-1} = \gamma_{G-1} > 0$。因 $\alpha_i, \gamma_i > 0$ 保证有向图强连通，故 $M$ 为不可约对角占优矩阵（即非奇异 M-矩阵），满足 $M^{-1} > 0$。
(2) 在标准 Thomas 消元中，第 $i$ 步消元后主元为 $\tilde{\beta}_i = \beta_i + \alpha_i c'_{i-1}$，其中 $c'_{i-1} = -\gamma_{i-1}/\tilde{\beta}_{i-1}$。定义 $q_i := 1 + c'_i$。对 $i=1$，$\tilde{\beta}_1 = \alpha_1 + \gamma_1$，$q_1 = 1 - \frac{\gamma_1}{\alpha_1+\gamma_1} = \frac{\alpha_1}{\alpha_1+\gamma_1} \in (0, 1)$。归纳假设 $q_{i-1} \in (0, 1)$，则借助 $\beta_i = \alpha_i + \gamma_i$ 代入得：
$$\tilde{\beta}_i = \alpha_i + \gamma_i + \alpha_i(q_{i-1} - 1) = \gamma_i + \alpha_i q_{i-1} > \gamma_i > 0,$$
且 $q_i = 1 - \frac{\gamma_i}{\gamma_i + \alpha_i q_{i-1}} = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}} \in (0, 1)$。该递推仅含正数加法与乘法，无任何浮点减法相消，总运算量严格为 $O(G)$。
(3) 因 $M^{-1} > 0$ 且 $\mathcal{L}m = -1$ 对应右端项 $e = (1,\dots,1)^\top > 0$，立即有 $m = M^{-1}e > 0$；对 $\mathcal{L}u = 0$，令 $\tilde{u} = 1 - u$ 满足相同 M-矩阵方程与对偶边界 $\tilde{u}(S)=1, \tilde{u}(T)=0$，由 $M^{-1} > 0$ 保证 $u \ge 0, 1-u \ge 0$ 且精确守恒 $u + (1-u) \equiv 1$。$\square$

---

## 5. 路径条件最优梯队分配、极差风险底垫与排队穿透成交

被动限价挂单梯队若采用静态递减/递增固定配权（如 v1 硬编码 $[0.25, 0.35, 0.40]$）并假设边界擦边即全额成交，在结构性跌破或挤兑瀑布期会诱发典型的微观结构**赢家诅咒（Winner's Curse）** \cite{cont2014price,bouchaud2018trades}：小幅回抽仅触及浅档且排队处于队尾而成交极少，而剧烈瀑布单边穿透全部三档并打穿止损，使策略在负期望状态上承担最大名义敞口。

### 定理 5.1（消除被动成交赢家诅咒的条件最优梯队配置）

设在当前标价 $P_0$、止盈目标 $T$ 与有效止损 $S_{\text{eff}}$ 之间布置几何等曲率 $\sqrt{P}$ 候选挂单档位 $\{P_1, \dots, P_m\}$。对每一档位 $j$：

1. 由定理 4.4 统一 OU 求解器计算在未先触及止盈前价格触及档位 $P_j$ 的事前触档概率 $p_{\text{fill},j} = \mathbb{P}(\tau_{P_j} < \tau_T \mid P_0)$，以及成交后由 $P_j$ 出发先止盈后止损的条件胜率 $u(P_j) = \mathbb{P}(\tau_T < \tau_{S_{\text{eff}}} \mid P_0 = P_j)$；
2. 计入双向对称资金费率拥挤毒流惩罚 \cite{perpetual2026funding}：记符号对齐拥挤率 $c_{\text{signed}} = \mathbf{1}_{\text{buy}} \zeta - \mathbf{1}_{\text{sell}} \zeta$，当超过毒流阈值 $f_{\text{tox}}$ 时定义超额拥挤度 $\mathrm{excess} = \max\big(0, (c_{\text{signed}} - f_{\text{tox}})/f_{\text{tox}}\big)$，深度惩罚衰减后的条件胜率为
   $$q_{\text{win}\mid j} = u(P_j)\cdot \exp\!\left(-0.35 \cdot \mathrm{excess}\cdot (0.1 + \delta_j^2)\right), \qquad \delta_j = \frac{|P_0 - P_j|}{P_0};$$
3. 定义净收益与净止损距离 $R_{\text{net},j} = \max(0, |T - P_j|/P_j - f_{\text{rt}})$，$L_{\text{net},j} = |P_j - S_{\text{eff}}|/P_j + f_{\text{rt}} + 2 f_{\text{slip}}$，则第 $j$ 档位的路径条件期望净边际为
   $$e_j = p_{\text{fill},j}\big[q_{\text{win}\mid j} R_{\text{net},j} - (1 - q_{\text{win}\mid j}) L_{\text{net},j}\big].$$
   给定风险惩罚尺度 $\sigma_j = \max(L_{\text{net},j}, \sigma_{\text{YZ,bar}}, 10^{-6})$，在单纯形约束 $w_j \ge 0, \sum_j w_j = 1$ 下最大化风险调整条件期望 $\sum_j w_j (e_j / \sigma_j)$（若存在活跃档位）的闭式最优分配为：
   $$w_j^* = \frac{\tilde{w}_j}{\sum_{k=1}^m \tilde{w}_k} \quad (\text{若 }\sum_k \tilde{w}_k > 0), \qquad \tilde{w}_j = \frac{\max(0, e_j)}{\sigma_j}.$$
   因此，任意满足 $e_j \le 0$ 的深层毒流档位自动获得精确零权重 $w_j^* = 0$；若全部档位 $e_j \le 0$，则系统置位 `allBlocked = true`，彻底阻断盲挂左侧接针或退化为右侧趋势确认单。

**证明**：考虑带条件边际收益 $e_j$ 与单档风险分母 $\sigma_j > 0$ 的线性风险调整目标 $\max_{w \in \Delta^{m-1}} \sum_{j=1}^m w_j (e_j / \sigma_j)$ 及其与逆方差比例配权一致的线性正则化规划 $\max_{w \ge 0,\, \sum w_j \le 1} \sum_j w_j e_j - \frac{\eta}{2}\sum_j \sigma_j w_j^2$。令拉格朗日函数为 $\mathcal{L}(w, \lambda, \nu) = \sum_j (w_j e_j - \frac{\eta}{2}\sigma_j w_j^2) + \sum_j \nu_j w_j + \lambda(1 - \sum_j w_j)$。KKT 互补松弛条件给出 $e_j - \eta \sigma_j w_j + \nu_j - \lambda = 0$。当 $\lambda = 0$（风险预算未饱和或总权重限制为归一化后的正期望子集）且 $e_j \le 0$ 时，因 $\sigma_j w_j \ge 0$ 与 $\nu_j \ge 0$ 迫使 $w_j^* = 0$；对 $e_j > 0$ 的活性档位，令 $\nu_j = 0$ 解得 $w_j \propto e_j / \sigma_j$，归一化即得唯一全局最优解。$\square$

### 命题 5.2（Yang–Zhang 跳空底垫恒定风险仓位与穿透深度排队成交）

1. **跳空底垫恒定风险仓位**：设单笔风险预算为 $\mathcal{B}_{\text{risk}}$（默认 $0.04$），结构性止损距离为 $d_{\text{stop}}$，跳空底垫系数 $k_{\text{gap}} = 2.0$，则名义仓位权重
   $$w_{\text{pos}} = \min\!\left(w_{\max},\; \frac{\mathcal{B}_{\text{risk}}}{\max\big(d_{\text{stop}},\; k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}}\big)}\right)$$
   保证在缩量窄止损期 ($d_{\text{stop}} \to 0^+$) 单笔预期跳空滑点风险仍严格受 $\mathcal{B}_{\text{risk}}$ 有界控制；
2. **穿透深度排队成交与最坏路径回放**：对限价 $L_{\text{px}}$ 与当根 K 线极值穿透深度 $\delta_{\text{pen}}$（多单 $\max(0, L_{\text{px}} - L_t)$，空单 $\max(0, H_t - L_{\text{px}})$），给定排队队尾基准成交率 $\phi_0 = 0.20$ 与影线平均真实波幅 $\mathrm{ATR}_{\text{wick}}$，连续排队成交比例为 \cite{cont2014price,almgren2001optimal}：
   $$\phi(\mathrm{bar}) = \begin{cases} 0, & \text{未触及 } L_{\text{px}}, \\ \phi_0 + (1 - \phi_0)\min\!\left(1,\, \dfrac{\delta_{\text{pen}}}{\mathrm{ATR}_{\text{wick}}}\right), & \text{触及或穿透 } L_{\text{px}}. \end{cases}$$
   同根 K 线内若同时触及止损壁与止盈壁，回放引擎严格按最坏顺序（跳空穿损 $\succ$ 盘中触损 $\succ$ 跳空穿盈 $\succ$ 盘中触盈）结算。

**证明**：当 $d_{\text{stop}} \to 0^+$ 时，分母下界 $\max(d_{\text{stop}}, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}}) \ge k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}} > 0$，故预期 $k_{\text{gap}}$ 倍极差跳空及双边滑点的绝对损失 $w_{\text{pos}}(k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}}) \le \mathcal{B}_{\text{risk}}$ 恒成立。排队函数 $\phi$ 在 $\delta_{\text{pen}} = 0$ 处恰给出队列末端基准概率 $\phi_0 = 0.20$，并随实质影线穿透 $\delta_{\text{pen}} \ge \mathrm{ATR}_{\text{wick}}$ 单调连续增至 $1.0$。$\square$

---

## 6. 双物理账本、价格倒数对合对称性与下尾 Woodbury 精度矩阵

### 定义 6.1（物理隔离双账本）

Market Lab v2.0 严格禁止在中心化永续合约交易场景下虚构去中心化交易所池费收益，定义两套物理结算不相交的单 bar 净持有收益函数：

1. **CEX 永续做市账本（`cex-perp-mm`，默认）** \cite{avellaneda2008high,cartea2015algorithmic}：
   $$\Pi_{\text{cex}} = \underbrace{2 h_{\text{spread}} \cdot \frac{\phi_{\text{bid}} + \phi_{\text{ask}}}{2}}_{\text{双边排队价差捕获}} - \underbrace{0.35 f_{\text{fee}} \cdot \frac{\phi_{\text{bid}} + \phi_{\text{ask}}}{2}}_{\text{Maker 费率}} - \underbrace{\left(|\phi_{\text{bid}} - \phi_{\text{ask}}|\frac{h_{\text{spread}}}{2} + \frac{1}{4}\sigma_{\text{YZ,bar}}^2(\phi_{\text{bid}}+\phi_{\text{ask}})\right)}_{\text{单边穿透逆向选择成本}} + \underbrace{\zeta_t \frac{\Delta t_{\text{bar}}}{8\text{h}}}_{\text{8h 资金费率现金流}};$$
2. **链上 V3 对冲账本（`onchain-v3-hedged`）** \cite{adams2021uniswap,fukasawa2026friction}：
   $$\Pi_{\text{v3}} = \mathrm{PoolFeeCarry}_t - \mathrm{Bleed}_{\text{total}}(\Delta V_{\text{exact}}) - (f_{\text{taker}} + f_{\text{slip}})\cdot \mathrm{HedgeTurnover}_t - \mathrm{Gas}_t \cdot p_{\text{rebal}} + \zeta_t \frac{\Delta t_{\text{bar}}}{8\text{h}},$$
   并在策略状态机中强制执行入场净收益屏障 $\mathrm{Carry}_t > 1.15\,\mathrm{Bleed}_{\text{total},t}$。

### 定理 6.2（价格倒数对合与多空完全镜像对称性）

对任意基准价格 $P_0 > 0$，定义**价格倒数对合变换（Price-Reciprocal Involution）** $\mathcal{J}$：
$$\mathcal{J}(P_t) = \frac{P_0^2}{P_t}, \qquad \mathcal{J}(O_t, H_t, L_t, C_t) = \left(\frac{P_0^2}{O_t},\; \frac{P_0^2}{L_t},\; \frac{P_0^2}{H_t},\; \frac{P_0^2}{C_t}\right), \qquad \mathcal{J}(\zeta_t) = -\zeta_t.$$
显然 $\mathcal{J} \circ \mathcal{J} = \mathrm{id}$。则以下镜像对称不变量严格成立：

1. **Yang–Zhang 极差不变性**：在 $\mathcal{J}$ 变换下，$o_t \mapsto -o_t$，$c_t \mapsto -c_t$，$u_t \leftrightarrow -d_t$，且单 bar Rogers–Satchell 项 $\mathrm{RS}_t$ 与总方差 $\sigma_{\text{YZ,bar}}^2$ **逐点严格不变**；
2. **指数 `GetDelta` 多空区间对合**：在 $d \mapsto 1 - d$ 映射下，多空价格走廊满足精确集合共轭 $\mathcal{J}\big([P_{\text{long,low}}, P_{\text{long,high}}]\big) = [P_{\text{short,low}}, P_{\text{short,high}}]$（在几何坐标 $P_{\text{mid}}^2 / P_0^2$ 归一化下）；
3. **正交漂移与 OU 停时对偶**：对对数偏离 $\tilde{x}_t = \ln(P_t/A_t)$，变换 $\mathcal{J}$ 诱导 $\tilde{x}_t \mapsto -\tilde{x}_t$、$\mu_P \mapsto -\mu_P$、$\mu_A \mapsto -\mu_A$，而主动回归率 $\kappa_{P,\text{adj}}$、检验统计量 $|t_{\text{stat},P}|$ 与半衰期 $\mathrm{HL}_P$ 保持绝对不变；对多单壁 $(S, T)$ 与对数坐标对称空单壁 $(\mathcal{J}(S), \mathcal{J}(T))$，双向策略及止损算子（多单 $\max$ 托底 $\leftrightarrow$ 空单 $\min$ 封顶）与资金费率毒流惩罚 $c_{\text{signed}}$ 完全对称。

**证明**：(1) 直接计算变换后的对数坐标：$\tilde{o}_t = \ln(\frac{P_0^2/O_t}{P_0^2/C_{t-1}}) = -\ln(O_t/C_{t-1}) = -o_t$；同理 $\tilde{c}_t = -c_t$。因 $L_{\text{eff}} \le H_{\text{eff}}$ 倒数反序，新上限 $\tilde{u}_t = \ln(\frac{P_0^2/L_{\text{eff},t}}{P_0^2/O_t}) = -d_t$，新下限 $\tilde{d}_t = -u_t$。代入 Rogers–Satchell 表达式：
$$\widetilde{\mathrm{RS}}_t = \tilde{u}_t(\tilde{u}_t - \tilde{c}_t) + \tilde{d}_t(\tilde{d}_t - \tilde{c}_t) = (-d_t)(-d_t + c_t) + (-u_t)(-u_t + c_t) = \mathrm{RS}_t.$$
因方差在符号翻转下不变，故 $\sigma_{\text{overnight}}^2$ 与 $\sigma_{\text{OC}}^2$ 亦不变，证毕。(2) 由定理 3.2(3)，$C_{\text{short}}(P_0, d, r_T) = C_{\text{long}}(P_0, 1-d, r_T)$；直接对倒数域核验乘积比 $C_{\text{long}}(P_0, d) \cdot C_{\text{short}}(P_0, d)$ 与 $[C/r_T, Cr_T]$ 端点的对数中点即得共轭性。(3) 因 $\ln(P_0^2/P_t) - \ln(P_0^2/A_t) = -\ln(P_t/A_t) = -\tilde{x}_t$ 且 $\Delta\ln(P_0^2/P_t) = -\Delta\ln P_t$，回归方程两侧同乘 $-1$，故斜率 $\hat{\kappa}_P$、$R_P^2$ 与修正值 $\kappa_{P,\text{adj}}$ 严格不变。同时空头毒流拥挤率取 $-\zeta_t$ 对齐，确保多空策略状态机在价格倒数下同构。$\square$

### 命题 6.3（下尾分块增广 Woodbury 精度矩阵）

在 $M$ 维跨资产收益空间中，设常规低秩因子模型协方差为 $\Sigma = D + B F B^\top$（$B \in \mathbb{R}^{M \times k}, F \succ 0, D = \mathrm{diag}(d_i) \succ 0$）\cite{sherman1950adjustment,woodbury1950inverting}。识别市场下行压力帧集合 $\mathcal{C} = \{s : r_{m,s} < -\theta_{\text{tail}}\sigma_{\text{YZ},m,s}\}$（默认 $\theta_{\text{tail}} = 1.0$）\cite{embrechts2002correlation}，估计尾部因子载荷 $B^{\text{tail}} \in \mathbb{R}^{M \times 1}$、尾部因子方差 $F^{\text{tail}} = \frac{1}{|\mathcal{C}|}\sum_{s \in \mathcal{C}} r_{m,s}^2$ 及收缩残差方差 $D^{\text{tail}}$。取混频权重 $\alpha = w_{\text{tail}}\min(1, |\mathcal{C}|/m_{\min})$（$w_{\text{tail}} = 0.5, m_{\min}=3$），构造分块增广模型：
$$B_{\text{aug},i} = \begin{bmatrix} \sqrt{1-\alpha}\, B_i, & \sqrt{\alpha}\,\beta_i^{\text{tail}} \end{bmatrix} \in \mathbb{R}^{1 \times (k+1)}, \qquad F_{\text{aug}} = \mathrm{blkdiag}(F, F^{\text{tail}}), \qquad D_{\text{aug}} = (1-\alpha)D + \alpha D^{\text{tail}}.$$
则 $\Sigma_{\text{aug}} = D_{\text{aug}} + B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top \succ 0$ 严格对称正定，且其精确逆矩阵可通过 Woodbury 恒等式在 $\mathcal{O}(M(k+1)^2 + (k+1)^3)$ 浮点运算内求得：
$$\Sigma_{\text{aug}}^{-1} = D_{\text{aug}}^{-1} - D_{\text{aug}}^{-1} B_{\text{aug}}\left(F_{\text{aug}}^{-1} + B_{\text{aug}}^\top D_{\text{aug}}^{-1} B_{\text{aug}}\right)^{-1} B_{\text{aug}}^\top D_{\text{aug}}^{-1},$$
并据此在组合轮动中对高下尾共振克隆标的施加对称重叠惩罚 $\mathrm{penalty} = 0.50\max(0, \rho_{\text{overlap}}) + 0.35\max(0, \rho_{\text{tail,overlap}})$。

**证明**：因为 $D \succ 0, D^{\text{tail}} \succ 0$ 且 $\alpha \in [0, 1)$，凸组合 $D_{\text{aug}} \succ 0$ 严格正定；同时 $F \succ 0, F^{\text{tail}} > 0 \implies F_{\text{aug}} \succ 0$，故 $B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top \succeq 0$ 且 $\Sigma_{\text{aug}} \succ 0$。内层核心矩阵 $K = F_{\text{aug}}^{-1} + B_{\text{aug}}^\top D_{\text{aug}}^{-1} B_{\text{aug}} \in \mathbb{R}^{(k+1)\times(k+1)}$ 严格正定可逆，求逆仅需 $\mathcal{O}((k+1)^3)$ 次运算，瓶颈矩阵乘 $B_{\text{aug}}^\top D_{\text{aug}}^{-1} B_{\text{aug}}$ 复杂度为 $\mathcal{O}(M(k+1)^2)$，彻底规避 $\mathcal{O}(M^3)$ 稠密矩阵求逆与分块退化 \cite{alman2026matrix}。$\square$

---

## 7. 对手盘收益对偶与测度/视角对合 (Counterparty Payoff Duality & Perspective Involution)

在传统量化文献中，数学公式通常被孤立陈述为单边估价器，忽略了每笔预期正收益背后均对应着清晰的微观结构对手盘（Counterparty）与风险承担转移。基于 `formulaPrdCatalog.js` 的工程契约，本节将 Market Lab v2.0 全部 8 个核心算子形式化为具有严格**视角对合**的双边随机博弈结构。

### 定义 7.1（双边随机博弈三元组与视角对合）

对任意核心算子 $m \in \{1, \dots, 8\}$，定义**双边随机博弈三元组**
$$\mathcal{G}_m = (\mathcal{S}_m,\; \mathcal{O}_m,\; \Phi_m),$$
其中 $\mathcal{S}_m$ 为**主体（Subject）**，$\mathcal{O}_m$ 为**客体/对手盘（Counterparty）**，$\Phi_m(\omega; \pi): \Omega \times \Pi_m \to \mathbb{R}$ 为由离散视角选择器 $\pi \in \Pi_m$ 索引的 $\mathcal{F}_{t+1}$-可测瞬时价值转移泛函，并伴随**曲面极性映射（`surfacePolarity`）** $\varsigma_m: \Pi_m \to \{+1, -1, 0\}$，其中 $+1$ 表示主体/收租方凸性参考系，$-1$ 表示对偶/买权/空头镜像参考系，$0$ 表示风险中性清算审计参考系。

| 算子编号 ($m$) | 核心算子 (`formulaId`)       | 主体 ($\mathcal{S}_m$)                | 客体 / 对手盘 ($\mathcal{O}_m$)      | 价值转移机制 ($\Phi_m$)                                                 | 视角集合 $\Pi_m$ 与极性 $\varsigma_m(\pi)$                                     |
| :------------- | :--------------------------- | :------------------------------------ | :----------------------------------- | :---------------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| $1$            | `invariant-market-state`     | 成交量 EWMA 量价状态估计器            | 被动盘口流动性与跨 bar 跳空噪声      | 影线与隔夜跳空能量折算入 $\sigma_{\text{YZ}}$，阻断低估尾险             | `mean-reverter` ($+1$), `range-risk-auditor` ($0$), `momentum-chaser` ($-1$)   |
| $2$            | `exponential-delta-bands`    | 指数波动带做市定价方                  | 区间突破买权方 (Long-Vol Taker)      | 设定 $[C/r_T, C r_T]$ 出售波动预算；$d \leftrightarrow 1-d$ 对偶        | `long-band-maker` ($+1$), `short-dual-mirror` ($-1$), `vol-arbitrageur` ($0$)  |
| $3$            | `exact-convexity-bleed`      | 被动做市 / 负凸性卖权方 (Short Gamma) | 知情套利者 / 跳跃突破方 (Long Gamma) | 主体承担 $-\Delta V_{\text{exact}} \le 0$ 补贴套利者；需价差+费率覆盖   | `maker-short-gamma` ($+1$), `taker-long-gamma` ($-1$), `risk-liquidator` ($0$) |
| $4$            | `orthogonal-mean-reversion`  | 正交均值回归交易者                    | 单边趋势动量推动方 / 强平瀑布        | 平稳期收割流动性溢价；锚坍塌期逆势者沦为退出流动性                      | `mr-trader` ($+1$), `trend-predator` ($-1$)                                    |
| $5$            | `ou-barrier-passage`         | 双壁路径依赖策略持有人                | 止盈限价与止损强平吸收壁盘口         | $\mathcal{L}u=0$ 在 $[S, T]$ 上给出严格守恒的触壁概率转移               | `long-dip-buyer` ($+1$), `short-top-seller` ($-1$), `risk-liquidator` ($0$)    |
| $6$            | `conditional-ladder-weights` | 被动限价挂单梯队提供方                | 急跌/急涨知情毒流市价单              | 对 $e_j \le 0$ 深档自动归零 $w_j^*=0$，切断逆向选择输血                 | `conditional-maker` ($+1$), `toxic-flow-attacker` ($-1$)                       |
| $7$            | `dual-physical-ledger`       | 双边做市 / 中性对冲账户               | 永续资金费率对手方 / 链上套利聚合器  | CEX 赚排队点差与资金费率；链上赚池费扣 $\Delta V_{\text{exact}}$ 与 Gas | `cex-perp-mm` ($+1$), `onchain-v3-hedged` ($-1$)                               |
| $8$            | `tail-aware-woodbury`        | 组合风险预算分配引擎                  | 高 $\beta^-$ 尾部共振假分散资产      | 在 $> 1\sigma_{\text{YZ}}$ 帧压缩克隆仓位，保留真实对冲预算             | `portfolio-allocator` ($+1$), `crash-stress-auditor` ($-1$)                    |

### 命题 7.1（无摩擦极限下的主客体零和守恒与视角极性反转律）

设市场总交易与链上摩擦成本（手续费、滑点、Gas 与 Fukasawa 死区不可套利残留）为 $\mathrm{Friction}_m \ge 0$。在每个博弈三元组 $\mathcal{G}_m = (\mathcal{S}_m, \mathcal{O}_m, \Phi_m)$ 中：

1. **双边价值守恒**：主体实现净收益与对手盘实现净收益之和恒满足
   $$\Phi_m(\omega; \pi_{\mathcal{S}}) + \Phi_m(\omega; \pi_{\mathcal{O}}) = -\mathrm{Friction}_m(\omega) \le 0,$$
   当 $\mathrm{Friction}_m \to 0^+$ 时退化为严格零和守恒 $\Phi_m(\pi_{\mathcal{S}}) = -\Phi_m(\pi_{\mathcal{O}})$；
2. **极性反转与 3D 势能曲面共轭**：在任意视角对合 $\pi_+ \leftrightarrow \pi_-$（满足 $\varsigma_m(\pi_+) = +1, \varsigma_m(\pi_-) = -1$）下，符号归因因子 $\mathrm{pnlSign}$ 与前端 WebGL 3D 势能几何场 $Z_m(P, t; \pi) = \varsigma_m(\pi)\cdot Z_{m,0}(P, t)$ 严格反号，从而同一物理截面下的做市负凸性深阱（$- \Delta V_{\text{exact}}$）在对偶视角下共轭翻转为突破买权方的正凸性增益坡面（$+ \Delta V_{\text{exact}}$）。

**证明**：以算子 $m = 3$（`exact-convexity-bleed`）及 $m = 5$（`ou-barrier-passage`）为例，其余算子结构同构。对 $m=3$，由定价恒等式，做市池与对冲账户之间的瞬时重平衡转移等于池净值凹性折损 $\Delta V_{\text{exact}}$ 减去净手续费留存 $\mathrm{Carry}$。当套利者执行跨越价格带跳跃时，套利者毛利润恰为 $V(P) + V'(P)(P'-P) - V(P') = \Delta V_{\text{exact}}(P \to P')$ 减去支付的手续费与滑点；做市方收到的净留存为 $\mathrm{Carry} - \Delta V_{\text{exact}}$。两者相加得 $(\mathrm{Carry} - \Delta V_{\text{exact}}) + (\Delta V_{\text{exact}} - \text{TakerFee} - \text{Gas}) = -(\text{ProtocolLeakage} + \text{Gas}) \le 0$。对 $m=5$，因 $u(P) + (1 - u(P)) \equiv 1$（定理 4.4），主体在止盈/止损吸收壁的期望收益线性泛函与盘口对手方的期望流向之和严格抵消，仅留存显式双边交易费率。极性映射 $\varsigma_m \in \{+1, -1\}$ 乘法作用于曲率与期望边际场，立即诱导 $\Phi_m \mapsto -\Phi_m$ 与势能曲面极性共轭。$\square$

---

## 8. 数值验证与工程架构不变量 (Numerical Verification & Architectural Invariants)

本文的全部理论公理均已在纯静态前端工程（`/Users/wangxuanzhe/workdir/market-lab`）的零 I/O 领域层 `src/domain/` 中实现，并通过以下机械代数门禁与交互实验室实现端到端可验证闭环：

1. **核心数学不变量测试集（`v2FirstPrinciplesInvariants.test.js`）**：
   - _左截断渐近不变性_：以真实 K 线序列对比最近 $500$ 根与全量 $3{,}000$ 根历史输入，末端 `costAnchor` 与 $\sigma_{\text{YZ}}$ 相对误差严格 $< 10^{-6}$；十字星极值测试验证 $\sigma_{\text{YZ}} > \sigma_{\text{close}} = 0$；
   - _指数 `GetDelta` 全域双射闭合_：在 $\sigma \in [0.01, 50.0]$（涵盖 $\omega > 1$ 超高波域）内，验证 `invertExponentialDeltaBand(getExponentialDeltaBands(x))` 100% 非空且还原误差 $< 10^{-11}$；
   - _伪回归拦截与 M-矩阵守恒_：验证纯阴跌序列精确触发 `kappaPAdj <= 0` 与 `anchorCollapseDetected` 拦截；验证 OU Thomas 求解器残差 `< 1e-8` 与边界概率守恒 $u + (1-u) = 1$；
   - _赢家诅咒与价格倒数镜像_：验证毒流深档 $w_j^* = 0$ 自动归零、空头止损 $\min$ 约束及 $P_t \mapsto P_0^2 / P_t$ 多空对称性。
2. **双语等价与静态领域守卫**：
   - `verify:pine` 在保留隔离的 `adaptive-prefix` 与 `pade-legacy` 模式下继续维持 **30/30** 相对误差 $< 10^{-10}$ 兼容；
   - `audit:formulas` 对全部核心算子执行数值与接线审计；
   - `check:domain-boundary`、`check:cqrs` 与 `check:size` 保证纯领域层零 `vue/pinia/three/fetch` 依赖、单向数据流以及单文件尺寸约束；
   - 懒加载 Three.js WebGL 3D 公式物理实验室（`?view=formula-studio`）直接消费领域层 `formulaPrdCatalog.js` 提供的 `surfacePolarity` 驱动三维曲面共轭翻转。

---

## 参考文献 (References)

完整 BibTeX 条目见共享文献库 [`docs/paper/references.bib`](./references.bib)（共 32 篇文献，含 Black & Scholes 1973、Merton 1973、Sherman–Morrison–Woodbury 1950、Hurwicz 1950、Kendall 1954、Kish 1965、Bregman 1967、Scharfetter–Gummel 1969、Il'in 1969、Garman–Klass 1980、Rogers–Satchell 1991、Yang–Zhang 2000、Embrechts 等 2002、Cont–Kukanov–Stoikov 2014、Bouchaud 等 2018、Milionis–Moallemi–Roughgarden 2022/2024、Cartea–Drissi–Monga 2025、Fukasawa–Maire–Wunsch 2026、Kim–Hansen 2026、Bieganowski–Ślepaczuk 2026 及 Alman 等 2026）。
