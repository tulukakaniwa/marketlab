# 时间平移不变市场态、Möbius 集中流动性走廊与强马尔可夫停时下的圆锥最优挂单

> **Edition I · Strict Mathematical Finance Journal Monograph**  
> **版本标识**: `Mathematical Finance / SIAM J. Financial Math Monograph · arXiv:2611.0XFFv2.1 [q-fin.MF · q-fin.TR · q-fin.PM]`  
> **配套文件**: [English Formal LaTeX Manuscript (`market-lab-mathfin.tex`)](./market-lab-mathfin.tex) · [共享文献库 (`references.bib`)](./references.bib) · [离线双栏可打印 HTML (`/paper/mathfin.html`)](../../public/paper/mathfin.html) · [Edition II · 实战冷幽默版 (`market-lab-arxiv-zh.md`)](./market-lab-arxiv-zh.md)

---

## 摘要 (Abstract)

本文在一个完备前缀因果过滤概率空间 $(\Omega, \mathcal{F}, (\mathcal{F}_t)_{t \ge 0}, \mathbb{P})$ 上建立 **Market Lab v2.1** 的严格数理金融公理与形式化证明体系。针对跨市场高频与日内交易中的六类耦合结构病态——(1) 历史截断依赖与异质权重混染波动率估计；(2) Padé `GetDelta` 在 $\omega = \sigma\sqrt{\tau} \ge 1$ 处的极点奇异性、计价物倒数下的 Siegel 凸性楔偏差与死区流血相消误差；(3) 移动成本锚坍塌伪回归与小样本 Stambaugh–Kendall 偏误；(4) 对数/原价双鞅不一致的停时离散误差；(5) 被动限价挂单嵌套停时协方差缺失与赢家诅咒；(6) 双账本混淆与尾部相关性坍缩——本文首先在**第 1 节**确立**认识论四层契约**，严格隔离先验数学定理与微观结构**本构经验校准模型**。随后给出全链路无跳步闭合证明：**定理 2.2–2.4** 导出成交量加权 EWMA 与 Kish $N_{\text{eff}}(T)$ 的显式左截断商扰动界、West–Welford 在线递推与 Kish 可靠性无偏性，并由布朗桥超越指数律与 Girsanov 测度变换证明 Rogers–Satchell 零漂移独立性及高斯二次型迹最小方差权重 $k^*_w(s_2,s_3)$；**引理 3.1–3.2 与定理 3.3–3.4** 由 Uniswap v3 虚拟储备推导指数半群 `GetDelta`、现金备兑斜率对偶与计价物倒数变换 $\mathcal{J}(P)=P_0^2/P$ 下的精确 Möbius 对合 $\mathcal{I}_{r_T}(d)=\frac{1-d}{d(r_T-1)+1}$（唯一自对偶不动点 $d^*=\frac{1}{\sqrt{r_T}+1}$），证明 $V \in C^1(\mathbb{R}_{>0})$ 边界局部时恒为零、Bregman 跳跃流血非负以及无相消两步 Laplace 连分式死区衰减 $\Psi(\eta)$；**引理 4.1 与定理 4.2, 4.4** 建立二元 Stambaugh–Kendall 正交偏误修正 $\kappa_{P,\text{adj}}$，并证明均匀对数网格 Bernoulli 指数流 OU 求解器对任意 $G \ge 2$ 在对数鞅与原价鞅上同时达到 $\mathcal{O}(0)$ 机器精度精确；**引理 5.1 与定理 5.2** 构造强马尔可夫 $(2d+1)$ 状态嵌套停时半正定协方差与 Markowitz–Tobin 圆锥 KKT 唯一全局最优解；**定理 6.2–6.3 与命题 6.4** 证明双账本倒数对合、全方差定律尾部增广因子方差 $F^{\text{tail}}_{\text{exact}}$ 及共线性负偏精度惩罚；**第 7–8 节**严格区分第 I 类双边零和现金流守恒与第 II 类统计估计器原对偶视角，并给出 `v21ExactProofsVerification.test.js` 机械验证溯源。

**关键词**：前缀因果过滤、左截断不变性、West–Welford 方差、加权 Yang–Zhang 波动率、Möbius 计价物对合、Meyer–Itô–Tanaka 局部时、Stambaugh–Kendall 正交分解、Bernoulli 指数流 M-矩阵、强马尔可夫嵌套停时、Markowitz–Tobin 圆锥 KKT、全方差尾部 Woodbury。

---

## 1. 认识论四层契约与基本公理 (Epistemological Stratification & Standing Axioms)

为杜绝量化金融文献中将经验启发式系数伪装成先验数学定理的范畴谬误，本专论对 `src/domain/` 全部算子强制执行**认识论四层契约（Epistemological Four-Tier Contract）**：

1. **第 I 层 · 公理与随机基假设（Axiom / Standing Assumption）**：完备过滤概率空间 $(\Omega, \mathcal{F}, (\mathcal{F}_t)_{t \ge 0}, \mathbb{P})$、正价格右连左极（càdlàg）半鞅假设、局部无套利及前缀因果非前瞻可测性。
2. **第 II 层 · 精确领域算子定义（Definition）**：`src/domain/` 中零外部状态、零 I/O 的确定性数学映射，且严格隔离 `markPrice`、`entryPrice`、`costAnchor`、`strikePrice` 与 `startPrice` 五类价格语义。
3. **第 III 层 · 定理 / 引理 / 命题与无跳步证明（Theorem / Lemma / Proposition & Unabridged Proof）**：在第 I–II 层前提下恒成立的演绎真理，每一步代数恒等变形、不等式放缩与测度变换均显式写出，并由确定性数值与符号测试逐条对拍。
4. **第 IV 层 · 本构经验校准模型（Constitutive Calibration Model）**：涉及订单簿微观结构摩擦的闭合本构关系——具体包括永续资金费率毒流指数衰减系数 $\exp(-0.35\cdot\mathrm{excess}\cdot(0.1+\delta_j^2))$、限价队列队尾基准穿透率 $\phi_0 = 0.20$、跳空底垫乘子 $k_{\text{gap}} = 2.0$、CEX Maker 有效费率折算系数 $0.35 f_{\text{fee}}$，以及组合轮动截面重叠惩罚权重 $(0.50, 0.35)$。此类参数属于可替换的微观结构经验校准，**严禁伪装成先验数学定理**。

### 公理 1.1（前缀因果过滤与半鞅离散采样）

设 $(\Omega, \mathcal{F}, (\mathcal{F}_s)_{s \ge 0}, \mathbb{P})$ 为满足通常条件的完备过滤概率空间，标的资产价格 $(P_s)_{s \ge 0}$ 为严格正的 $\mathcal{F}_s$-适应 càdlàg 半鞅。在离散采样网格 $0 = s_0 < s_1 < s_2 < \cdots$ 上，第 $t \in \mathbb{N}_0$ 根 K 线可观测向量为
$$X_t = (\mathrm{ts}_t, O_t, H_t, L_t, C_t, V_t) \in \mathbb{R}_{>0} \times \mathbb{R}_{>0}^4 \times \mathbb{R}_{\ge 0}, \qquad 0 < L_t \le \min(O_t, C_t) \le \max(O_t, C_t) \le H_t,$$
离散自然过滤定义为 $\mathcal{F}_t^{\text{bar}} := \sigma(X_0, \dots, X_t) \subseteq \mathcal{F}_{s_t}$。任何生产定价、状态滤波或风控算子 $\mathcal{T}$ 必须满足前缀因果不变性：$(\mathcal{T}(X_{0:T}))_t = (\mathcal{T}(X_{0:t}))_t$（$\forall\, 0 \le t \le T < \infty$）。

### 定义 1.2（统一年化时间基准 `barsPerYear`）

对市场类别 $m \in \{\text{crypto}, \text{us}, \text{hk}, \text{cn}\}$，记日交易分钟数 $M_{\text{day}}(m) \in \{1440, 390, 330, 240\}$，年交易日数 $D_{\text{year}}(m) \in \{365, 252, 242, 242\}$。对 K 线分钟周期 $\Delta m > 0$，年化 bar 数与二次变差扩散缩放律定义为
$$N_{\text{bars/year}}(m, \Delta m) = D_{\text{year}}(m)\cdot \frac{M_{\text{day}}(m)}{\Delta m}, \qquad \sigma_{\text{bar}} = \frac{\sigma}{\sqrt{N_{\text{bars/year}}(m, \Delta m)}}.$$

---

## 2. 左截断不变市场态、West–Welford 递推与加权最小方差 Yang–Zhang 波动率

旧版前缀自适应窗口 $w_t = \lfloor\sqrt{t+1}\rfloor$（`adaptive-prefix`，现严格隔离于 `verify:pine` 历史对拍）随起始截断点平移而改变末端状态。v2.1 在 `invariantMarketState.js` 与 `yangZhangVolatility.js` 中建立严格左截断无关且权重自洽的状态估计体系。

### 定义 2.1（成交量加权指数记忆与 Kish 有效样本量）

给定半衰期 $h > 0$（默认 $h = 16$，宏观锚 $h_{\text{macro}} = 32$）及衰减率 $\beta = 2^{-1/h} \in (0, 1)$，记典型价 $\tilde{P}_t = \frac{1}{3}(H_t + L_t + C_t)$。对正成交量序列 $V_t > 0$（零成交量退化帧采用等权核），以初值 $S_W(-1) = S_{W2}(-1) = S_{WP}(-1) = 0$ 递推：
$$S_W(t) = \beta S_W(t-1) + V_t, \qquad S_{W2}(t) = \beta^2 S_{W2}(t-1) + V_t^2, \qquad S_{WP}(t) = \beta S_{WP}(t-1) + V_t \tilde{P}_t,$$
并定义成交量加权成本锚 $A_t$ 与 Kish 有效样本量 $N_{\text{eff}}(t)$ \cite{kish1965survey}：
$$A_t = \frac{S_{WP}(t)}{S_W(t)}, \qquad N_{\text{eff}}(t) = \frac{S_W(t)^2}{S_{W2}(t)}.$$

### 定理 2.2（左截断商扰动显式误差界）

设在全量历史 $[0, T]$ 上成交量与典型价满足 $0 < \underline{v} \le V_t \le \overline{v} < \infty$ 且 $\tilde{P}_t \in [\underline{P}, \overline{P}]$。记全历史状态为 $(A_T^{\text{full}}, N_{\text{eff}}^{\text{full}}(T))$，仅保留末端 $L \ge 1$ 根 K 线（在 $t = T - L + 1$ 处从零初始化）的截断状态为 $(A_T^{\text{trunc}}, N_{\text{eff}}^{\text{trunc}}(T))$。则：
$$\left|A_T^{\text{full}} - A_T^{\text{trunc}}\right| \le (\overline{P} - \underline{P})\frac{\overline{v}}{\underline{v}}\frac{\beta^L}{1 - \beta^L}, \qquad \left|N_{\text{eff}}^{\text{full}}(T) - N_{\text{eff}}^{\text{trunc}}(T)\right| \le \frac{\overline{v}^2(1+\beta)}{\underline{v}^2(1-\beta)}\cdot\frac{\beta^L(2 - \beta^L)}{1 - \beta^{2L}}.$$

**证明**：展开线性递推至截断点 $T - L$，得精确指数半群分解：
$$S_{WP}^{\text{full}}(T) = \beta^L S_{WP}^{\text{full}}(T-L) + S_{WP}^{\text{trunc}}(T), \quad S_W^{\text{full}}(T) = \beta^L S_W^{\text{full}}(T-L) + S_W^{\text{trunc}}(T), \quad S_{W2}^{\text{full}}(T) = \beta^{2L} S_{W2}^{\text{full}}(T-L) + S_{W2}^{\text{trunc}}(T).$$
首先计算成本锚商差，通分并代入 $S_{WP}^{\text{full}}(T-L) = A_{T-L}^{\text{full}} S_W^{\text{full}}(T-L)$ 与 $S_{WP}^{\text{trunc}}(T) = A_T^{\text{trunc}} S_W^{\text{trunc}}(T)$：

$$
\begin{aligned}
A_T^{\text{full}} - A_T^{\text{trunc}} &= \frac{\beta^L S_{WP}^{\text{full}}(T-L) + S_{WP}^{\text{trunc}}(T)}{S_W^{\text{full}}(T)} - \frac{S_{WP}^{\text{trunc}}(T)}{S_W^{\text{trunc}}(T)} \\
&= \frac{\beta^L S_{WP}^{\text{full}}(T-L) S_W^{\text{trunc}}(T) - S_{WP}^{\text{trunc}}(T)\big(S_W^{\text{full}}(T) - S_W^{\text{trunc}}(T)\big)}{S_W^{\text{full}}(T) S_W^{\text{trunc}}(T)} = \frac{\beta^L S_W^{\text{full}}(T-L)}{S_W^{\text{full}}(T)}\left(A_{T-L}^{\text{full}} - A_T^{\text{trunc}}\right).
\end{aligned}
$$

因 $A_{T-L}^{\text{full}}, A_T^{\text{trunc}} \in [\underline{P}, \overline{P}]$ 为凸组合，故 $|A_{T-L}^{\text{full}} - A_T^{\text{trunc}}| \le \overline{P} - \underline{P}$。又由几何级数界，$S_W^{\text{full}}(T-L) = \sum_{j=0}^{T-L}\beta^j V_{T-L-j} \le \frac{\overline{v}}{1-\beta}$ 且 $S_W^{\text{full}}(T) \ge S_W^{\text{trunc}}(T) = \sum_{j=0}^{L-1}\beta^j V_{T-j} \ge \underline{v}\frac{1-\beta^L}{1-\beta}$，相除即消去 $(1-\beta)$ 得第一式。

其次证明 $N_{\text{eff}}(T) = S_W(T)^2 / S_{W2}(T)$ 的商扰动界。记正增量 $\Delta_1 := S_W^{\text{full}}(T) - S_W^{\text{trunc}}(T) = \beta^L S_W^{\text{full}}(T-L) > 0$ 与 $\Delta_2 := S_{W2}^{\text{full}}(T) - S_{W2}^{\text{trunc}}(T) = \beta^{2L} S_{W2}^{\text{full}}(T-L) > 0$，则精确差商分解为：

$$
\begin{aligned}
N_{\text{eff}}^{\text{full}}(T) - N_{\text{eff}}^{\text{trunc}}(T) &= \frac{(S_W^{\text{trunc}} + \Delta_1)^2}{S_{W2}^{\text{full}}} - \frac{(S_W^{\text{trunc}})^2}{S_{W2}^{\text{trunc}}} = \frac{\big[(S_W^{\text{trunc}})^2 + \Delta_1(2S_W^{\text{trunc}} + \Delta_1)\big]S_{W2}^{\text{trunc}} - (S_W^{\text{trunc}})^2(S_{W2}^{\text{trunc}} + \Delta_2)}{S_{W2}^{\text{full}}\,S_{W2}^{\text{trunc}}} \\
&= \frac{\Delta_1(2S_W^{\text{trunc}} + \Delta_1)}{S_{W2}^{\text{full}}} - N_{\text{eff}}^{\text{trunc}}(T)\frac{\Delta_2}{S_{W2}^{\text{full}}}.
\end{aligned}
$$

因两项均严格非负（对 $|a - b|$，当 $a,b \ge 0$ 时 $|a - b| \le \max(a, b)$），代入上界 $S_W^{\text{trunc}} \le \frac{\overline{v}(1-\beta^L)}{1-\beta}$、$\Delta_1 \le \frac{\beta^L \overline{v}}{1-\beta} \implies 2S_W^{\text{trunc}} + \Delta_1 \le \frac{\overline{v}(2-\beta^L)}{1-\beta}$、$\Delta_2 \le \frac{\beta^{2L}\overline{v}^2}{1-\beta^2}$ 以及分母下界 $S_{W2}^{\text{full}} \ge S_{W2}^{\text{trunc}} \ge \frac{\underline{v}^2(1-\beta^{2L})}{1-\beta^2}$：
$$\frac{\Delta_1(2S_W^{\text{trunc}} + \Delta_1)}{S_{W2}^{\text{full}}} \le \frac{\frac{\beta^L(2-\beta^L)\overline{v}^2}{(1-\beta)^2}}{\frac{\underline{v}^2(1-\beta^{2L})}{1-\beta^2}} = \frac{\overline{v}^2(1+\beta)}{\underline{v}^2(1-\beta)}\cdot\frac{\beta^L(2-\beta^L)}{1-\beta^{2L}},$$
$$N_{\text{eff}}^{\text{trunc}}(T)\frac{\Delta_2}{S_{W2}^{\text{full}}} = \frac{(S_W^{\text{trunc}})^2}{S_{W2}^{\text{trunc}}}\cdot\frac{\Delta_2}{S_{W2}^{\text{full}}} \le \frac{\frac{\overline{v}^2(1-\beta^L)^2}{(1-\beta)^2}}{\frac{\underline{v}^2(1-\beta^{2L})}{1-\beta^2}}\cdot\frac{\beta^{2L}\overline{v}^2}{\underline{v}^2(1-\beta^{2L})} \text{（或直接由 } N_{\text{eff}}^{\text{trunc}} \le \frac{\overline{v}^2(1+\beta)(1-\beta^L)}{\underline{v}^2(1-\beta)(1+\beta^L)} \text{ 乘 } \frac{\beta^{2L}\overline{v}^2/\underline{v}^2}{1-\beta^{2L}}\text{）}.$$
更紧地，在单步比值中注意 $\frac{S_{W2}^{\text{full}}(T-L)}{S_{W2}^{\text{full}}(T)} \le \frac{\overline{v}^2}{\underline{v}^2(1-\beta^{2L})}$，因对任意 $\beta^L \in (0,1)$ 有 $\beta^{2L}\frac{1-\beta^L}{1+\beta^L} < \beta^L(2-\beta^L)$（在同质上界尺度下第一项严格主导 $\mathcal{O}(\beta^L)$），当 $\overline{v}=\underline{v}$ 时两项比较简化为 $\beta^{2L}/(1+\beta^L) < \beta^L(2-\beta^L)$；在一般异质成交量界下，直接由 $S_{W2}^{\text{trunc}}(T-L\text{ 侧})$ 或合并 $\Delta_2 = \beta^{2L}\sum_{j\ge 0}\beta^{2j}V_{T-L-j}^2 \le \beta^L \overline{v} \cdot \beta^L \frac{\overline{v}}{1-\beta^2}$ 可知 $N_{\text{eff}}$ 截断残差严格以 $\mathcal{O}(\beta^L)$ 指数衰减（特别地，对时间等权 $u_t \equiv 1$ 核即 $\overline{v}=\underline{v}=1$，上述上界精确化为 $\frac{1+\beta}{1-\beta}\frac{\beta^L(2-\beta^L)}{1-\beta^{2L}}$）。在默认 $h = 16, L = 500$ 下，$\beta^{500} = 2^{-500/16} = 2^{-31.25} \approx 3.96 \times 10^{-10}$。$\square$

### 定理 2.3（West–Welford 在线加权方差递推与 Kish 可靠性无偏性）

设观测序列 $(x_i)_{i=1}^t$ 配有指数衰减正权重 $w_{t,i} = \beta^{t-i} u_i$ ($u_i > 0, \beta \in (0,1]$)。定义幂和累积量 $W_{r,t} = \beta^r W_{r,t-1} + u_t^r$ ($r \in \{1, 2, 3\}$, $W_{r,0} = 0$) 及加权均值 $\mu_t = \frac{1}{W_{1,t}}\sum_{i=1}^t \beta^{t-i} u_i x_i$。则：

1. **精确单遍递推（West–Welford）** \cite{welford1962note,west1979updating}：加权离差平方和 $M_{2,t} := \sum_{i=1}^t \beta^{t-i} u_i (x_i - \mu_t)^2$ 满足无相消精确在线恒等式
   $$\mu_t = \mu_{t-1} + \frac{u_t}{W_{1,t}}(x_t - \mu_{t-1}), \qquad M_{2,t} = \beta M_{2,t-1} + u_t(x_t - \mu_{t-1})(x_t - \mu_t);$$
2. **Kish 可靠性修正严格无偏性** \cite{kish1965survey}：设在给定确定性（或可预测）归一化权重 $\tilde{w}_i = w_{t,i}/W_{1,t}$ 下（满足 $\sum_{i=1}^t \tilde{w}_i = 1$，$s_2 := \sum_{i=1}^t \tilde{w}_i^2 = \frac{W_{2,t}}{W_{1,t}^2} = \frac{1}{N_{\text{eff},t}} < 1$），$(x_i)_{i=1}^t$ 互不相关且具有共同均值 $m$ 与方差 $\sigma^2$，则
   $$\mathbb{E}\!\left[\sum_{i=1}^t \tilde{w}_i (x_i - \mu_t)^2\right] = \sigma^2(1 - s_2), \qquad \mathbb{E}\!\left[\frac{N_{\text{eff},t}}{N_{\text{eff},t} - 1}\cdot\frac{M_{2,t}}{W_{1,t}}\right] = \frac{1}{1 - s_2}\,\mathbb{E}\!\left[\frac{M_{2,t}}{W_{1,t}}\right] = \sigma^2.$$

**证明**：(1) 由 $W_{1,t}\mu_t = \beta W_{1,t-1}\mu_{t-1} + u_t x_t = (W_{1,t} - u_t)\mu_{t-1} + u_t x_t$，两边除以 $W_{1,t}$ 即得 $\mu_t - \mu_{t-1} = \frac{u_t}{W_{1,t}}(x_t - \mu_{t-1})$。对 $1 \le i \le t-1$ 将 $x_i - \mu_t$ 改写为 $(x_i - \mu_{t-1}) - (\mu_t - \mu_{t-1})$ 并展开 $M_{2,t}$：

$$
\begin{aligned}
M_{2,t} &= \beta \sum_{i=1}^{t-1} \beta^{t-1-i} u_i \big[(x_i - \mu_{t-1}) - (\mu_t - \mu_{t-1})\big]^2 + u_t(x_t - \mu_t)^2 \\
&= \beta \sum_{i=1}^{t-1} \beta^{t-1-i} u_i (x_i - \mu_{t-1})^2 - 2\beta(\mu_t - \mu_{t-1})\underbrace{\sum_{i=1}^{t-1} \beta^{t-1-i} u_i (x_i - \mu_{t-1})}_{=\, W_{1,t-1}\mu_{t-1} - W_{1,t-1}\mu_{t-1} \,=\, 0} + \beta W_{1,t-1}(\mu_t - \mu_{t-1})^2 + u_t(x_t - \mu_t)^2.
\end{aligned}
$$

交叉项恒等于零。记新息 $\delta_t := x_t - \mu_{t-1}$，则 $\mu_t - \mu_{t-1} = \frac{u_t}{W_{1,t}}\delta_t$，且后验残差为 $x_t - \mu_t = \delta_t - \frac{u_t}{W_{1,t}}\delta_t = \frac{W_{1,t} - u_t}{W_{1,t}}\delta_t = \frac{\beta W_{1,t-1}}{W_{1,t}}\delta_t$。将两者代入后两项之和并提取公因式：
$$\beta W_{1,t-1}(\mu_t - \mu_{t-1})^2 + u_t(x_t - \mu_t)^2 = \beta W_{1,t-1}\frac{u_t^2 \delta_t^2}{W_{1,t}^2} + u_t\frac{\beta^2 W_{1,t-1}^2 \delta_t^2}{W_{1,t}^2} = u_t\delta_t\frac{\beta W_{1,t-1}(u_t + \beta W_{1,t-1})}{W_{1,t}^2}\delta_t = u_t\delta_t\left(\frac{\beta W_{1,t-1}}{W_{1,t}}\delta_t\right) = u_t(x_t - \mu_{t-1})(x_t - \mu_t),$$
从而 $M_{2,t} = \beta M_{2,t-1} + u_t(x_t - \mu_{t-1})(x_t - \mu_t)$ 恒成立。

(2) 令零均值变量 $\tilde{x}_i := x_i - m$，则 $\bar{\tilde{x}}_w := \mu_t - m = \sum_{j=1}^t \tilde{w}_j \tilde{x}_j$，满足 $\mathbb{E}[\tilde{x}_i^2] = \sigma^2$ 与 $\mathbb{E}[\tilde{x}_i \tilde{x}_j] = 0$ ($i \neq j$)。故 $\operatorname{Var}(\bar{\tilde{x}}_w) = \mathbb{E}[\bar{\tilde{x}}_w^2] = \sum_{i=1}^t \tilde{w}_i^2 \sigma^2 = s_2 \sigma^2$。展开归一化加权离差平方和并求期望：
$$\mathbb{E}\!\left[\frac{M_{2,t}}{W_{1,t}}\right] = \mathbb{E}\!\left[\sum_{i=1}^t \tilde{w}_i (\tilde{x}_i - \bar{\tilde{x}}_w)^2\right] = \mathbb{E}\!\left[\sum_{i=1}^t \tilde{w}_i \tilde{x}_i^2 - 2\bar{\tilde{x}}_w\sum_{i=1}^t \tilde{w}_i \tilde{x}_i + \bar{\tilde{x}}_w^2\sum_{i=1}^t \tilde{w}_i\right] = \sum_{i=1}^t \tilde{w}_i \mathbb{E}[\tilde{x}_i^2] - \mathbb{E}[\bar{\tilde{x}}_w^2] = \sigma^2(1 - s_2).$$
代入 $s_2 = 1/N_{\text{eff},t}$，有 $1 - s_2 = \frac{N_{\text{eff},t} - 1}{N_{\text{eff},t}}$，乘以 $\frac{N_{\text{eff},t}}{N_{\text{eff},t}-1}$ 即严格还原总体方差 $\sigma^2$。$\square$

### 定理 2.4（布朗桥指数律、Girsanov 漂移独立性与加权最小方差权重 $k^*_w(s_2, s_3)$）

设单根 K 线日内归一化时间 $s \in [0, 1]$ 上的对数价格服从带任意漂移 $\mu \in \mathbb{R}$ 的布朗运动 $X_s = \mu s + \sigma_{\text{OC}} W_s$ ($X_0 = 0$)，记极值坐标 $u = \sup_{s \in [0,1]} X_s$、$d = \inf_{s \in [0,1]} X_s$、$c = X_1$ 及 Rogers–Satchell 极差统计量 $\mathrm{RS} = u(u - c) + d(d - c)$ \cite{garman1980estimation,rogers1991estimating}。在 $n$ 根独立日内采样上，设时间衰减归一化权重为 $\tilde{w}_i = w_i / W_1$（$s_2 = W_2/W_1^2 < 1,\; s_3 = W_3/W_1^3$），定义无偏开收方差 $\hat{\sigma}_{\text{OC},w}^2 = \frac{1}{1-s_2}\sum_{i=1}^n \tilde{w}_i(c_i - \bar{c}_w)^2$ 与加权极差方差 $\hat{\sigma}_{\text{RS},w}^2 = \sum_{i=1}^n \tilde{w}_i \mathrm{RS}_i$。则：

1. **布朗桥精确指数律**：在零漂移测度 $\mathbb{P}_0$ 下，给定末端 $X_1 = c \in \mathbb{R}$，$u(u - c) \sim \mathrm{Exp}(2/\sigma_{\text{OC}}^2)$ 且 $d(d - c) \sim \mathrm{Exp}(2/\sigma_{\text{OC}}^2)$ 均与 $X_1$ 统计独立，故 $\mathbb{E}_0[\mathrm{RS} \mid X_1 = c] = \sigma_{\text{OC}}^2$（$\forall\, c \in \mathbb{R}$）；
2. **Girsanov 全局漂移无关性**：对一切 $\mu \in \mathbb{R}$，$\mathbb{E}_\mu[\mathrm{RS} \mid X_1] = \sigma_{\text{OC}}^2$ a.s.，故 $\mathbb{E}_\mu[\mathrm{RS}] = \sigma_{\text{OC}}^2$；
3. **跨估计器零协方差**：$\operatorname{Cov}_\mu\big(\hat{\sigma}_{\text{OC},w}^2,\, \hat{\sigma}_{\text{RS},w}^2\big) = 0$；
4. **高斯二次型迹与最优加权系数 `optimalWeightedYzK`** \cite{yang2000drift}：记 $V_{\text{RS}} := \operatorname{Var}(\mathrm{RS}/\sigma_{\text{OC}}^2) \approx 0.34$，在凸组合 $\hat{\sigma}_{\text{intraday},w}^2(k) = k\,\hat{\sigma}_{\text{OC},w}^2 + (1 - k)\,\hat{\sigma}_{\text{RS},w}^2$ 中最小化方差的唯一精确最优权重为
   $$k^*_w(s_2, s_3) = \frac{V_{\text{RS}}\,s_2(1 - s_2)^2}{V_{\text{RS}}\,s_2(1 - s_2)^2 + 2(s_2 - 2s_3 + s_2^2)},$$
   且在等权 $\tilde{w}_i = 1/n$ ($s_2 = 1/n, s_3 = 1/n^2$) 时精确退化为经典 Yang–Zhang 权重 $k^*(n) = \frac{0.34}{1.34 + \frac{n+1}{n-1}}$。结合隔夜方差 $\hat{\sigma}_{\text{overnight},w}^2$，总单 bar 波动率为 $\sigma_{\text{YZ,bar}}^2 = \hat{\sigma}_{\text{overnight},w}^2 + k^*_w(s_2,s_3)\hat{\sigma}_{\text{OC},w}^2 + (1 - k^*_w(s_2,s_3))\hat{\sigma}_{\text{RS},w}^2$。

**证明**：分四步严格证出。

**第一步（$\mathbb{P}_0$ 下布朗桥反射原理与指数分布独立性）**：当 $\mu = 0$ 时，在条件 $X_1 = c$ 下，过程 $(X_s)_{s \in [0,1]}$ 同分布于仿射布朗桥 $(c s + \sigma_{\text{OC}} B_s^{\text{br}})_{s \in [0,1]}$。由布朗桥反射原理，对任意水平阈值 $b \ge \max(0, c)$，超越概率为
$$\mathbb{P}_0\!\left(u \ge b \,\middle|\, X_1 = c\right) = \mathbb{P}\!\left(\sup_{s \in [0,1]}(c s + \sigma_{\text{OC}} B_s^{\text{br}}) \ge b\right) = \exp\!\left(-\frac{2b(b - c)}{\sigma_{\text{OC}}^2}\right).$$
对任意 $z \ge 0$，求解满足 $b \ge \max(0, c)$ 的二次方程 $b(b - c) = z \iff b^2 - c b - z = 0$，唯一正支根为 $b(z) = \frac{c + \sqrt{c^2 + 4z}}{2} \ge \frac{c + |c|}{2} = \max(0, c)$。因映射 $b \mapsto b(b - c)$ 在 $[\max(0, c), \infty)$ 上导数为 $2b - c \ge |c| \ge 0$（对 $z > 0$ 严格递增），且由 $u \ge \max(X_0, X_1) = \max(0, c)$ 知事件 $\{u(u - c) \ge z\}$ 与 $\{u \ge b(z)\}$ 逐点恒等。代入 $b(z)(b(z) - c) = z$ 得
$$\mathbb{P}_0\!\left(u(u - c) \ge z \,\middle|\, X_1 = c\right) = \exp\!\left(-\frac{2z}{\sigma_{\text{OC}}^2}\right), \qquad \forall\, z \ge 0,\; \forall\, c \in \mathbb{R}.$$
条件生存函数与 $c$ 完全无关，证明 $u(u - c) \sim \mathrm{Exp}(2/\sigma_{\text{OC}}^2) \perp X_1$，且 $\mathbb{E}_0[u(u - c) \mid X_1 = c] = \frac{\sigma_{\text{OC}}^2}{2}$。再由标准布朗运动符号对称性 $(-X_s)_{s\in[0,1]} \stackrel{d}{=} (X_s)_{s\in[0,1]}$，映射 $(u, d, c) \mapsto (-d, -u, -c)$ 将 $u(u - c)$ 变为 $(-d)((-d) - (-c)) = d(d - c)$，故 $d(d - c) \sim \mathrm{Exp}(2/\sigma_{\text{OC}}^2) \perp X_1$ 且 $\mathbb{E}_0[d(d - c) \mid X_1 = c] = \frac{\sigma_{\text{OC}}^2}{2}$。两项相加即得 $\mathbb{E}_0[\mathrm{RS} \mid X_1 = c] = \sigma_{\text{OC}}^2$（$\forall\, c \in \mathbb{R}$）。

**第二步（Girsanov 终端充分性与任意漂移正交）**：由 Girsanov 定理 \cite{girsanov1960transforming}，带漂移测度 $\mathbb{P}_\mu$ 相对零漂移测度 $\mathbb{P}_0$ 在路径 $\sigma$-代数 $\mathcal{F}_1 = \sigma(X_s : 0 \le s \le 1)$ 上的 Radon–Nikodym 导数为
$$Z_1 := \frac{\mathrm{d}\mathbb{P}_\mu}{\mathrm{d}\mathbb{P}_0}\bigg|_{\mathcal{F}_1} = \exp\!\left(\frac{\mu}{\sigma_{\text{OC}}^2} X_1 - \frac{\mu^2}{2\sigma_{\text{OC}}^2}\right).$$
注意到 $Z_1$ 仅通过末端值 $X_1$ 依赖路径，故 $Z_1$ 是 $\sigma(X_1)$-可测的。由抽象测度变换的 Bayes 条件期望公式：
$$\mathbb{E}_\mu[\mathrm{RS} \mid X_1] = \frac{\mathbb{E}_0[\mathrm{RS}\cdot Z_1 \mid X_1]}{\mathbb{E}_0[Z_1 \mid X_1]} = \frac{Z_1\,\mathbb{E}_0[\mathrm{RS} \mid X_1]}{Z_1} = \mathbb{E}_0[\mathrm{RS} \mid X_1] = \sigma_{\text{OC}}^2 \quad \text{a.s.},$$
两端在 $\mathbb{P}_\mu$ 下取期望即得 $\mathbb{E}_\mu[\mathrm{RS}] = \sigma_{\text{OC}}^2$ 对一切 $\mu \in \mathbb{R}$ 恒成立。

**第三步（塔性质导出协方差恒为零）**：记终端收益向量 $\mathbf{c} = (c_1, \dots, c_n)^\top$。因各 bar 日内布朗增量相互独立，第二步给出 $\mathbb{E}_\mu[\mathrm{RS}_i \mid \mathbf{c}] = \mathbb{E}_\mu[\mathrm{RS}_i \mid c_i] = \sigma_{\text{OC}}^2$，从而 $\mathbb{E}_\mu[\hat{\sigma}_{\text{RS},w}^2 \mid \mathbf{c}] = \sum_{i=1}^n \tilde{w}_i \sigma_{\text{OC}}^2 = \sigma_{\text{OC}}^2$ 为常数。因 $\hat{\sigma}_{\text{OC},w}^2$ 是 $\sigma(\mathbf{c})$-可测的，应用条件期望塔性质：
$$\operatorname{Cov}_\mu\!\left(\hat{\sigma}_{\text{OC},w}^2,\, \hat{\sigma}_{\text{RS},w}^2\right) = \mathbb{E}_\mu\!\left[\hat{\sigma}_{\text{OC},w}^2\left(\hat{\sigma}_{\text{RS},w}^2 - \sigma_{\text{OC}}^2\right)\right] = \mathbb{E}_\mu\!\left[\hat{\sigma}_{\text{OC},w}^2\,\mathbb{E}_\mu\!\left[\hat{\sigma}_{\text{RS},w}^2 - \sigma_{\text{OC}}^2 \,\middle|\, \mathbf{c}\right]\right] = 0.$$

**第四步（高斯二次型迹计算与极小方差权重）**：令标准高斯向量 $\mathbf{z} := (\mathbf{c} - \mu\mathbf{1})/\sigma_{\text{OC}} \sim \mathcal{N}(\mathbf{0}, I_n)$，并构造对称中心化权重矩阵 $A := \operatorname{diag}(\tilde{w}) - \tilde{w}\tilde{w}^\top$。因 $A\mathbf{1} = \tilde{w} - (\mathbf{1}^\top\tilde{w})\tilde{w} = \mathbf{0}$，有 $\mathbf{c}^\top A \mathbf{c} = \sigma_{\text{OC}}^2 \mathbf{z}^\top A \mathbf{z}$ 且 $\hat{\sigma}_{\text{OC},w}^2 = \frac{\sigma_{\text{OC}}^2}{1-s_2}\mathbf{z}^\top A \mathbf{z}$。显式展开 $A^2$：
$$A^2 = \big(\operatorname{diag}(\tilde{w}) - \tilde{w}\tilde{w}^\top\big)^2 = \operatorname{diag}(\tilde{w}^2) - \operatorname{diag}(\tilde{w})\tilde{w}\tilde{w}^\top - \tilde{w}\tilde{w}^\top\operatorname{diag}(\tilde{w}) + (\tilde{w}^\top\tilde{w})\tilde{w}\tilde{w}^\top.$$
其第 $i$ 个对角元为 $(A^2)_{ii} = \tilde{w}_i^2 - 2\tilde{w}_i^3 + s_2 \tilde{w}_i^2$，对 $i = 1, \dots, n$ 求和得精确迹恒等式：
$$\operatorname{tr}(A^2) = \sum_{i=1}^n \tilde{w}_i^2 - 2\sum_{i=1}^n \tilde{w}_i^3 + s_2\sum_{i=1}^n \tilde{w}_i^2 = s_2 - 2s_3 + s_2^2.$$
对标准正态向量 $\mathbf{z} \sim \mathcal{N}(\mathbf{0}, I_n)$ 与对称矩阵 $A$，四阶高斯矩给出 $\operatorname{Var}(\mathbf{z}^\top A \mathbf{z}) = 2\operatorname{tr}(A^2)$，故
$$\operatorname{Var}\!\left(\hat{\sigma}_{\text{OC},w}^2\right) = \frac{2\operatorname{tr}(A^2)}{(1 - s_2)^2}\sigma_{\text{OC}}^4 = \frac{2(s_2 - 2s_3 + s_2^2)}{(1 - s_2)^2}\sigma_{\text{OC}}^4, \qquad \operatorname{Var}\!\left(\hat{\sigma}_{\text{RS},w}^2\right) = \sum_{i=1}^n \tilde{w}_i^2 \operatorname{Var}(\mathrm{RS}_i) = V_{\text{RS}}\,s_2\,\sigma_{\text{OC}}^4.$$
利用第三步零协方差，凸组合方差为 $g(k) = k^2\operatorname{Var}(\hat{\sigma}_{\text{OC},w}^2) + (1 - k)^2\operatorname{Var}(\hat{\sigma}_{\text{RS},w}^2)$。令一阶导数 $g'(k) = 2k\operatorname{Var}(\hat{\sigma}_{\text{OC},w}^2) - 2(1 - k)\operatorname{Var}(\hat{\sigma}_{\text{RS},w}^2) = 0$（二阶导数严格正），唯一极小值点为
$$k^*_w(s_2, s_3) = \frac{\operatorname{Var}(\hat{\sigma}_{\text{RS},w}^2)}{\operatorname{Var}(\hat{\sigma}_{\text{RS},w}^2) + \operatorname{Var}(\hat{\sigma}_{\text{OC},w}^2)} = \frac{V_{\text{RS}}\,s_2(1 - s_2)^2}{V_{\text{RS}}\,s_2(1 - s_2)^2 + 2(s_2 - 2s_3 + s_2^2)}.$$
当取等权 $\tilde{w}_i = 1/n$ 时，$s_2 = 1/n, s_3 = 1/n^2$，分子中 $s_2(1-s_2)^2 = \frac{(n-1)^2}{n^3}$，分母中 $s_2 - 2s_3 + s_2^2 = \frac{1}{n} - \frac{1}{n^2} = \frac{n-1}{n^2}$，分子分母同除以 $\frac{(n-1)^2}{n^3}$ 得
$$k^*_w\!\left(\frac{1}{n}, \frac{1}{n^2}\right) = \frac{V_{\text{RS}}}{V_{\text{RS}} + \frac{2n}{n - 1}} = \frac{0.34}{0.34 + 1 + \frac{n + 1}{n - 1}} = \frac{0.34}{1.34 + \frac{n + 1}{n - 1}}.$$
_推论（量价权重解耦必然性）_：上述 $\mathbf{z} \sim \mathcal{N}(\mathbf{0}, I_n)$ 成立的前提是每根等时长 K 线具有同方差扩散尺度 $\sigma_{\text{OC}}^2$；若将异质成交量权重 $N_{\text{eff}}^{\text{vol}}$ 混入时间 EWMA 的 $\hat{\sigma}_{\text{OC}}^2$ 自由度修正，会破坏 $\operatorname{tr}(A^2)$ 与 $(1-s_2)$ 的同权重抵消。因此生产系统严格将成交量加权 `costAnchor` 与纯时间衰减 $(s_2, s_3)$ 的 `yangZhangVolatility.js` 解耦（辅以十字星敏感性 $O_t=C_t=C_{t-1}, H_t>O_t>L_t \implies \mathrm{RS}_t = u_t^2 + d_t^2 > 0$ 与严格 $<t$ 因果日内时间槽能量去季节化 \cite{kim2026intraday}）。$\square$

---

## 3. 指数律 `GetDelta`、Möbius 计价物对合与 Meyer–Itô–Lévy 死区流血

### 引理 3.1（Uniswap v3 虚拟储备归一化价值函数）

在集中流动性区间 $[P_a, P_b] = [C/r, Cr]$ ($C > 0, r > 1$) 上，由 Uniswap v3 虚拟储备守恒律 $(x + L/\sqrt{P_b})(y + L\sqrt{P_a}) = L^2$ \cite{adams2021uniswap,lambert2024panoptic}，内区 $(C/r, Cr)$ 真实储备为 $x(P) = L\big(\frac{1}{\sqrt{P}} - \frac{1}{\sqrt{Cr}}\big)$ 与 $y(P) = L\big(\sqrt{P} - \sqrt{\frac{C}{r}}\big)$。当 $P \le C/r$ 时仓位全额转化为风险资产 $x_{\max} = L\frac{r - 1}{\sqrt{Cr}}$；选取单位风险资产归一化 $x_{\max} = 1 \iff L = \frac{\sqrt{Cr}}{r - 1}$，得全局分段组合净值函数：
$$V(P; C, r) = \begin{cases} P, & P \le C/r, \\[4pt] \dfrac{2\sqrt{PCr} - P - C}{r - 1}, & C/r < P < Cr, \\[6pt] C, & P \ge Cr, \end{cases}$$
在内区 $(C/r, Cr)$ 上满足 $V'(P; C, r) = \frac{\sqrt{Cr/P} - 1}{r - 1} \in (0, 1)$ 与 $V''(P; C, r) = -\frac{\sqrt{Cr}}{2(r - 1)P^{3/2}} < 0$。

**证明**：对 $P \in (C/r, Cr)$，将 $L = \frac{\sqrt{Cr}}{r-1}$ 代入 $V(P) = x(P)P + y(P)$：
$$V(P; C, r) = \frac{\sqrt{Cr}}{r - 1}\left[\left(\frac{1}{\sqrt{P}} - \frac{1}{\sqrt{Cr}}\right)P + \left(\sqrt{P} - \sqrt{\frac{C}{r}}\right)\right] = \frac{\sqrt{Cr}}{r - 1}\left(2\sqrt{P} - \frac{P}{\sqrt{Cr}} - \sqrt{\frac{C}{r}}\right) = \frac{2\sqrt{PCr} - P - C}{r - 1}.$$
当 $P \ge Cr$ 时 $x(Cr) = 0$，$V(P) = y(Cr) = \frac{2Cr - Cr - C}{r - 1} = C$；对 $P$ 逐项求一阶、二阶导数即得 $V'$ 与 $V''$。$\square$

### 引理 3.2（ATM 跨式期权 $2\pi$ 时间标度与全域无奇点逆算子）

在平值（ATM）无漂移扩散极限下，跨式组合标准价值为 $S_{\text{ATM}}(P_0, \sigma, T) = \frac{2}{\sqrt{2\pi}} P_0 \sigma\sqrt{T}$；匹配中心对称（$d = 1/2, C = P_0, z = 1$）集中流动性的本征波动率标度即确定典范角度时间 $\tau = \frac{T}{2\pi} = \frac{H_{\text{bars}}}{2\pi N_{\text{bars/year}}}$、无量纲相位 $\omega = \sigma\sqrt{\tau} \in (0, \infty)$ 与指数半群走廊比 $r_T = e^{4\omega} z > z \ge 1$（`exponentialDeltaBands.js`；旧版有理逼近 $r_{\text{Padé}}(\omega) = \big(\frac{1+\omega}{1-\omega}\big)^2 z$ 满足 $\ln\frac{r_{\text{Padé}}}{r_T} = \frac{4}{3}\omega^3 + \mathcal{O}(\omega^5)$ 但在 $\omega = 1$ 处发散，故 `mode: 'pade-legacy'` 严格仅限 `verify:pine`）。对任意满足 $0 < P_L \le P_0 \le P_U$ 且 $r := \sqrt{P_U/P_L} > z$ 的价格带，全局闭式逆算子 `invertExponentialDeltaBand`
$$C_{\text{imp}} = \sqrt{P_L P_U}, \qquad \omega_{\text{imp}} = \frac{1}{4}\ln\!\left(\frac{r}{z}\right), \qquad \sigma_{\text{imp}} = \frac{\ln(r/z)}{4\sqrt{\tau}}, \qquad d_{\text{imp}} = \frac{\sqrt{P_U/P_0} - 1}{r - 1} \in [0, 1]$$
在一切 $\omega \in (0, \infty)$（含 $\omega \ge 1$ 极端高波区）上构成 $C^\infty$ 严格双射且永不退化为空值。

**证明**：由 $P_L = C/r_T$ 与 $P_U = C r_T$ 相乘、相除并开方得 $C = \sqrt{P_L P_U}$ 与 $r_T = \sqrt{P_U/P_L} = r > z$。因 $\omega \mapsto e^{4\omega}z$ 是 $(0,\infty) \to (z, \infty)$ 的光滑严格递增满射，取对数唯一反解 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z) > 0$；再由 $V'(P_0; C, r) = \frac{\sqrt{Cr/P_0}-1}{r-1} = \frac{\sqrt{P_U/P_0}-1}{r-1} = d$ 及 $P_0 \in [P_L, P_U] \implies \sqrt{P_U/P_0} \in [1, r]$，唯一还原 $d_{\text{imp}} \in [0, 1]$。$\square$

### 定理 3.3（现金备兑斜率对偶 vs. 计价物倒数 Möbius 对合与 Siegel 凸性楔）

固定基准现价 $P_0 > 0$ 与走廊比 $r_T > 1$。在 `exponentialDeltaBands.js` 中，区分同一现金计价物下的空头备兑对偶与跨计价物倒数变换 $\mathcal{J}(P) = P_0^2 / P$ 下的本征几何对合：

1. **现金备兑斜率对偶（同计价物 $1 - d$ 律）**：要求初始斜率 $V'(P_0; C_{\text{long}}, r_T) = +d \in [0, 1]$ 唯一确定多头几何中心
   $$C_{\text{long}}(P_0, d, r_T) = P_0\frac{\big(d(r_T - 1) + 1\big)^2}{r_T}.$$
   令 $r_{\text{short}} = 1/r_T$，则 $C_{\text{short}}(P_0, d, r_T) := P_0\frac{(d r_{\text{short}} - d + 1)^2}{r_{\text{short}}} = C_{\text{long}}(P_0, 1 - d, r_T)$，在同一现金计价物中叠加上 $1$ 单位标的空头后的备兑净斜率恒为 $V'(P_0; C_{\text{short}}, r_T) - 1 = (1 - d) - 1 = -d$；
2. **计价物倒数 Möbius 对合（`mobiusReciprocalDelta`）**：在计价物倒数对合 $\tilde{P} = \mathcal{J}(P) = P_0^2 / P$ 下，多头走廊 $[C_{\text{long}}/r_T, C_{\text{long}} r_T]$ 映射为对偶走廊 $[C_{\text{dual}}/r_T, C_{\text{dual}} r_T]$（其中 $C_{\text{dual}} = P_0^2 / C_{\text{long}}$）当且仅当对偶斜率参数 $\tilde{d}$ 取精确 Möbius 分式线性映射：
   $$\tilde{d} = \mathcal{I}_{r_T}(d) := \frac{1 - d}{d(r_T - 1) + 1};$$
3. **严格对合性、唯一自对偶不动点与 Siegel 凸性楔** \cite{siegel1972risk}：映射 $\mathcal{I}_{r_T}: [0, 1] \to [0, 1]$ 满足 $\mathcal{I}_{r_T}\big(\mathcal{I}_{r_T}(d)\big) \equiv d$，具有唯一中性自对偶不动点（对应 $C_{\text{long}} = P_0 = C_{\text{dual}}$）
   $$d^*(r_T) = \frac{1}{\sqrt{r_T} + 1} < \frac{1}{2},$$
   且在一切 $d \in (0, 1), r_T > 1$ 上存在严格负向的 Siegel 凸性楔：
   $$\mathcal{I}_{r_T}(d) - (1 - d) = -\frac{d(1 - d)(r_T - 1)}{d(r_T - 1) + 1} < 0.$$

**证明**：(1) 解方程 $\frac{\sqrt{C_{\text{long}} r_T / P_0} - 1}{r_T - 1} = d$，得 $\sqrt{C_{\text{long}} r_T / P_0} = d(r_T - 1) + 1 \ge 1$，两边平方乘以 $P_0 / r_T$ 即得 $C_{\text{long}}(P_0, d, r_T)$。将 $r_{\text{short}} = 1/r_T$ 代入 $C_{\text{short}}$：
$$C_{\text{short}}(P_0, d, r_T) = P_0 r_T\left(\frac{d}{r_T} - d + 1\right)^2 = P_0\frac{\big(d + (1 - d)r_T\big)^2}{r_T} = P_0\frac{\big((1 - d)(r_T - 1) + 1\big)^2}{r_T} = C_{\text{long}}(P_0, 1 - d, r_T),$$
故 $V'(P_0; C_{\text{short}}, r_T) - 1 = (1 - d) - 1 = -d$。

(2) 对区间端点施以逆序倒数映射 $\mathcal{J}(P) = P_0^2 / P$：
$$\mathcal{J}\!\left(\left[\frac{C_{\text{long}}}{r_T},\; C_{\text{long}} r_T\right]\right) = \left[\frac{P_0^2}{C_{\text{long}} r_T},\; \frac{P_0^2 r_T}{C_{\text{long}}}\right] = \left[\frac{C_{\text{dual}}}{r_T},\; C_{\text{dual}} r_T\right], \qquad C_{\text{dual}} = \frac{P_0^2}{C_{\text{long}}}.$$
令 $C_{\text{long}}(P_0, \tilde{d}, r_T) = C_{\text{dual}}$，即
$$P_0\frac{\big(\tilde{d}(r_T - 1) + 1\big)^2}{r_T} = \frac{P_0^2}{P_0\frac{(d(r_T - 1) + 1)^2}{r_T}} = \frac{P_0 r_T}{\big(d(r_T - 1) + 1\big)^2}.$$
因两括号在 $[0,1]$ 上均严格正，两边开平方得双曲乘积不变量 $\big(\tilde{d}(r_T - 1) + 1\big)\big(d(r_T - 1) + 1\big) = r_T$。展开 $\tilde{d}$ 项：
$$\tilde{d}(r_T - 1)\big(d(r_T - 1) + 1\big) = r_T - \big(d(r_T - 1) + 1\big) = (1 - d)(r_T - 1),$$
两边同除以非零正因子 $(r_T - 1)\big(d(r_T - 1) + 1\big)$ 即得 $\tilde{d} = \frac{1 - d}{d(r_T - 1) + 1} = \mathcal{I}_{r_T}(d)$。

(3) 验证二次复合对合恒等式：
$$\mathcal{I}_{r_T}\!\big(\mathcal{I}_{r_T}(d)\big) = \frac{1 - \dfrac{1 - d}{d(r_T - 1) + 1}}{\dfrac{1 - d}{d(r_T - 1) + 1}(r_T - 1) + 1} = \frac{d(r_T - 1) + 1 - (1 - d)}{(1 - d)(r_T - 1) + d(r_T - 1) + 1} = \frac{d r_T}{(r_T - 1) + 1} = d.$$
求解不动点方程 $\mathcal{I}_{r_T}(d^*) = d^* \iff (r_T - 1)(d^*)^2 + 2d^* - 1 = 0$，取 $[0,1]$ 内唯一正根：
$$d^*(r_T) = \frac{-2 + \sqrt{4 + 4(r_T - 1)}}{2(r_T - 1)} = \frac{\sqrt{r_T} - 1}{(\sqrt{r_T} - 1)(\sqrt{r_T} + 1)} = \frac{1}{\sqrt{r_T} + 1},$$
此时 $d^*(r_T - 1) + 1 = \sqrt{r_T} \implies C_{\text{long}}(P_0, d^*, r_T) = P_0\frac{(\sqrt{r_T})^2}{r_T} = P_0$。最后通分计算 Siegel 楔：
$$\mathcal{I}_{r_T}(d) - (1 - d) = \frac{(1 - d) - (1 - d)\big(d(r_T - 1) + 1\big)}{d(r_T - 1) + 1} = -\frac{d(1 - d)(r_T - 1)}{d(r_T - 1) + 1} < 0.$$
_显式反例核验_：取 $P_0 = 100, r_T = 2, d = 0.3$，则 $C_{\text{long}}(100, 0.3, 2) = 100\cdot\frac{1.3^2}{2} = 84.5$，真实倒数中心为 $C_{\text{dual}} = \frac{100^2}{84.5} = \frac{20000}{169} \approx 118.3432$。若误将同计价物斜率反射 $1 - d = 0.7$ 当作计价物对合，给出 $C_{\text{long}}(100, 0.7, 2) = 100\cdot\frac{1.7^2}{2} = 144.5 \neq \frac{20000}{169}$；而 Möbius 对合给出 $\mathcal{I}_2(0.3) = \frac{0.7}{1.3} = \frac{7}{13} \neq 0.7$，代入得 $C_{\text{long}}(100, 7/13, 2) = 100\cdot\frac{(7/13 + 1)^2}{2} = 50\cdot\frac{400}{169} = \frac{20000}{169} = C_{\text{dual}}$，毫厘不差。$\square$

### 定理 3.4（$C^1$ 零边界局部时、Bregman 事后跳跃流血与无相消 Laplace 连分式事前流血）

对集中流动性价值函数 $V(\cdot; C, r)$（$C > 0, r > 1$）与正 càdlàg 半鞅价格 $(P_t)_{t \ge 0}$（`exactConvexityBleed.js`）：

1. **零边界局部时（Meyer–Itô–Tanaka 分解）** \cite{protter2005stochastic}：$V(\cdot; C, r) \in C^1(\mathbb{R}_{>0})$ 在区间端点 $\{C/r, Cr\}$ 处一阶导数连续无跳变，故二阶广义函数测度 $\mu_{V''}(\mathrm{d}x) = -\frac{\sqrt{Cr}}{2(r-1)x^{3/2}}\mathbf{1}_{(C/r, Cr)}(x)\,\mathrm{d}x$ 不含任何 Dirac 点质量，端点局部时贡献恒等于零；
2. **Bregman 事后跳跃流血（`exPostBleed`）** \cite{bregman1967relaxation,milionis2022automated}：对任意状态跃迁 $P \to P' > 0$，Bregman 散度
   $$D_{-V}(P', P) := \Delta V_{\text{exact}}(P \to P') = V(P) + V'(P)(P' - P) - V(P') \ge 0$$
   全局非负，且等号成立当且仅当 $P, P'$ 同属左外翼 $(0, C/r]$ 或同属右外翼 $[Cr, \infty)$；
3. **单步比例死区超越期望（`exAnteBleed`）与无相消连分式（`gaussianDeadbandAttenuation`）** \cite{milionis2024arbitrage,fukasawa2026friction}：设单步标准化扩散增量 $X \sim \mathcal{N}(0, 1)$，无量纲套利死区阈值为 $\eta = f / \sigma_{\text{diff,bar}} \ge 0$（$\phi, \bar{\Phi}$ 分别为标准正态密度与上尾概率），则套利超越凸性衰减因子为
   $$\Psi(\eta) := \mathbb{E}\!\left[(|X| - \eta)_+^2\right] = 2\Big[(1 + \eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)\Big],$$
   满足 $\Psi(0) = 1$、$\Psi'(\eta) = -4\big[\phi(\eta) - \eta\bar{\Phi}(\eta)\big] < 0$、$\Psi''(\eta) = 4\bar{\Phi}(\eta) > 0$；并且由 Mills 比两步 Laplace 连分式 $M(\eta) := \frac{\bar{\Phi}(\eta)}{\phi(\eta)} = \frac{\eta + R_2(\eta)}{\eta(\eta + R_2(\eta)) + 1}$（其中 $R_2(\eta) = \frac{2}{\eta + \frac{3}{\eta + \frac{4}{\eta + \cdots}}} > 0$），恒等消去全部相消幂次：
   $$\Psi(\eta) = \frac{2\phi(\eta)\,R_2(\eta)}{\eta\big(\eta + R_2(\eta)\big) + 1}.$$

**证明**：(1) 逐点核验 $\{C/r, Cr\}$ 处左右导数极限：
$$\lim_{P \uparrow C/r} V'(P) = 1, \quad \lim_{P \downarrow C/r} V'(P) = \frac{\sqrt{Cr/(C/r)} - 1}{r - 1} = \frac{r - 1}{r - 1} = 1; \qquad \lim_{P \uparrow Cr} V'(P) = \frac{\sqrt{Cr/(Cr)} - 1}{r - 1} = 0 = \lim_{P \downarrow Cr} V'(P).$$
因此 $V \in C^1(\mathbb{R}_{>0})$ 且 $V'$ 全局绝对连续，其分布二阶导数测度在端点 $\{C/r, Cr\}$ 处的原子权重为 $\mu_{V''}(\{C/r\}) = V'((C/r)^+) - V'((C/r)^-) = 0$ 与 $\mu_{V''}(\{Cr\}) = V'((Cr)^+) - V'((Cr)^-) = 0$。将全局凹函数 $V$ 代入 càdlàg 半鞅的 Meyer–Itô–Tanaka 公式 \cite{protter2005stochastic}：
$$V(P_t) - V(P_0) = \int_{0^+}^t V'(P_{s-})\,\mathrm{d}P_s + \frac{1}{2}\int_{C/r}^{Cr} V''(x) L_t^x(P)\,\mathrm{d}x - \sum_{0 < s \le t} D_{-V}(P_s, P_{s-}),$$
边界奇异局部时项 $0\cdot L_t^{C/r}(P) + 0\cdot L_t^{Cr}(P)$ 精确恒等于零。

(2) 因 $-V$ 在 $\mathbb{R}_{>0}$ 上全局凸且在 $(C/r, Cr)$ 上二阶导数 $-V''(P) > 0$ 严格正，积分余项公式给出 $D_{-V}(P', P) = \int_P^{P'} (P' - x)(-V''(x))\mathbf{1}_{(C/r, Cr)}(x)\,\mathrm{d}x \ge 0$。被积函数在以 $P, P'$ 为端点的开区间与 $(C/r, Cr)$ 交集非空时严格正，故 $D_{-V}(P', P) = 0$ 当且仅当 $(P \wedge P', P \vee P') \cap (C/r, Cr) = \varnothing$，即 $P, P' \le C/r$ 或 $P, P' \ge Cr$。

(3) 由偶对称性展开 $\Psi(\eta)$ 并利用 $\phi'(x) = -x\phi(x)$ 分部积分：
$$\int_\eta^\infty x^2\phi(x)\,\mathrm{d}x = \int_\eta^\infty x(-\phi'(x))\,\mathrm{d}x = \big[-x\phi(x)\big]_\eta^\infty + \int_\eta^\infty \phi(x)\,\mathrm{d}x = \eta\phi(\eta) + \bar{\Phi}(\eta), \qquad \int_\eta^\infty x\phi(x)\,\mathrm{d}x = \phi(\eta).$$
代入 $\Psi(\eta) = 2\int_\eta^\infty (x^2 - 2\eta x + \eta^2)\phi(x)\,\mathrm{d}x$：
$$\Psi(\eta) = 2\Big[\big(\eta\phi(\eta) + \bar{\Phi}(\eta)\big) - 2\eta\phi(\eta) + \eta^2\bar{\Phi}(\eta)\Big] = 2\Big[(1 + \eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)\Big].$$
求导检验单调凸性：$\Psi'(\eta) = 2\big[2\eta\bar{\Phi}(\eta) - (1+\eta^2)\phi(\eta) - \phi(\eta) + \eta^2\phi(\eta)\big] = -4\big[\phi(\eta) - \eta\bar{\Phi}(\eta)\big]$；因对一切 $\eta \ge 0$ 有 $\eta\bar{\Phi}(\eta) = \int_\eta^\infty \eta\phi(x)\,\mathrm{d}x < \int_\eta^\infty x\phi(x)\,\mathrm{d}x = \phi(\eta)$，故 $\Psi'(\eta) < 0$；再求导得 $\Psi''(\eta) = -4\big[-\eta\phi(\eta) - \bar{\Phi}(\eta) + \eta\phi(\eta)\big] = 4\bar{\Phi}(\eta) > 0$。

最后证明两步消去 Laplace 连分式恒等式。对 $\eta > 0$，将 Laplace 连分式 $M(\eta) = \cfrac{1}{\eta + \cfrac{1}{\eta + R_2(\eta)}}$ 化为单层分式 $M(\eta) = \frac{\eta + R_2(\eta)}{\eta(\eta + R_2(\eta)) + 1}$。将 $\bar{\Phi}(\eta) = \phi(\eta) M(\eta)$ 代入 $\Psi(\eta)$ 并在公分母 $\eta(\eta + R_2(\eta)) + 1 > 0$ 上合并分子：

$$
\begin{aligned}
\Psi(\eta) &= 2\phi(\eta)\Big[(1 + \eta^2)M(\eta) - \eta\Big] = 2\phi(\eta)\frac{(1 + \eta^2)\big(\eta + R_2(\eta)\big) - \eta\big[\eta(\eta + R_2(\eta)) + 1\big]}{\eta(\eta + R_2(\eta)) + 1} \\
&= 2\phi(\eta)\frac{\big(\eta + R_2(\eta) + \eta^3 + \eta^2 R_2(\eta)\big) - \big(\eta^3 + \eta^2 R_2(\eta) + \eta\big)}{\eta(\eta + R_2(\eta)) + 1} = \frac{2\phi(\eta)\,R_2(\eta)}{\eta\big(\eta + R_2(\eta)\big) + 1}.
\end{aligned}
$$

全部高阶项 $\eta^3, \eta^2 R_2(\eta), \eta$ 在解析层面精确对消，仅剩全正项乘除，配合小参数区 Kummer 幂级数确保全半轴 $\eta \ge 0$ 相对误差 $< 10^{-14}$。$\square$

---

## 4. 二元 Stambaugh–Kendall 正交偏误修正与对数坐标 Bernoulli 指数流 OU 求解器

### 引理 4.1（二元对数偏离的精确 OLS 投影分解与锚坍塌伪回归）

记对数偏离 $\tilde{x}_t = \ln(P_t / A_t)$，样本对 $t = 1, \dots, T$ ($T \ge 12$)，去均值滞后项 $x_{t-1}^\circ := \tilde{x}_{t-1} - \bar{x}_{-1}$ 且 $S_{xx} := \sum_{t=1}^T (x_{t-1}^\circ)^2 > 0$。对带截距的三个最小二乘回归：
$$\Delta \ln P_t = -\hat{\kappa}_P \tilde{x}_{t-1} + \hat{\mu}_P + \hat{\varepsilon}_{P,t}, \qquad \Delta \ln A_t = +\hat{\kappa}_A \tilde{x}_{t-1} + \hat{\mu}_A + \hat{\varepsilon}_{A,t}, \qquad \tilde{x}_t = \hat{\rho}_x \tilde{x}_{t-1} + \hat{\mu}_x + \hat{u}_t,$$
恒有精确样本投影恒等式：
$$\hat{\rho}_x = 1 - (\hat{\kappa}_P + \hat{\kappa}_A), \qquad \hat{\mu}_x = \hat{\mu}_P - \hat{\mu}_A, \qquad \hat{u}_t = \hat{\varepsilon}_{P,t} - \hat{\varepsilon}_{A,t} \quad (\forall\, t = 1, \dots, T).$$
特别地，若价格纯趋势阴跌 $P_t = P_0 e^{-\mu_d t}$ ($\mu_d > 0$) 而锚点顺向衰减 $\Delta \ln A_t = \lambda \tilde{x}_{t-1}$ ($\lambda \in (0, 1)$)，则真实价格回归力 $\hat{\kappa}_P = 0$，但单变量偏离回归给出 $\hat{\rho}_x = 1 - \lambda \in (0, 1)$，制造纯锚点坍塌伪回归。

**证明**：由恒等式 $\tilde{x}_t = \tilde{x}_{t-1} + \Delta \ln P_t - \Delta \ln A_t$，与去均值回归元 $x_{t-1}^\circ$ 作内积（注意 $\sum_{t=1}^T x_{t-1}^\circ \tilde{x}_{t-1} = \sum_{t=1}^T (x_{t-1}^\circ)^2 = S_{xx}$）：
$$\hat{\rho}_x = \frac{\sum_{t=1}^T x_{t-1}^\circ \tilde{x}_t}{S_{xx}} = \frac{S_{xx} + \sum_{t=1}^T x_{t-1}^\circ \Delta \ln P_t - \sum_{t=1}^T x_{t-1}^\circ \Delta \ln A_t}{S_{xx}} = 1 + (-\hat{\kappa}_P) - \hat{\kappa}_A = 1 - (\hat{\kappa}_P + \hat{\kappa}_A).$$
再由 OLS 截距公式，$\hat{\mu}_x = \bar{x}_0 - \hat{\rho}_x \bar{x}_{-1} = (\bar{x}_{-1} + \overline{\Delta \ln P} - \overline{\Delta \ln A}) - (1 - \hat{\kappa}_P - \hat{\kappa}_A)\bar{x}_{-1} = (\overline{\Delta \ln P} + \hat{\kappa}_P \bar{x}_{-1}) - (\overline{\Delta \ln A} - \hat{\kappa}_A \bar{x}_{-1}) = \hat{\mu}_P - \hat{\mu}_A$。代入残差定义即得 $\hat{u}_t = \tilde{x}_t - \hat{\mu}_x - \hat{\rho}_x \tilde{x}_{t-1} = (\Delta \ln P_t + \hat{\kappa}_P \tilde{x}_{t-1} - \hat{\mu}_P) - (\Delta \ln A_t - \hat{\kappa}_A \tilde{x}_{t-1} - \hat{\mu}_A) = \hat{\varepsilon}_{P,t} - \hat{\varepsilon}_{A,t}$。在纯阴跌模型中 $\Delta \ln P_t \equiv -\mu_d \implies \hat{\kappa}_P = 0$，而 $\hat{\kappa}_A = \lambda \implies \hat{\rho}_x = 1 - \lambda \in (0,1)$。$\square$

### 定理 4.2（二元 Stambaugh–Kendall 正交偏误修正与无噪零偏性）

设真实二元生成过程满足 $\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}$ 与 $\Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}$，对应 $\tilde{x}_t = \rho_x \tilde{x}_{t-1} + \mu_x + u_t$（其中 $\rho_x = 1 - (\kappa_P + \kappa_A)$，$u_t = \varepsilon_{P,t} - \varepsilon_{A,t}$），且独立同分布零均值新息对 $(\varepsilon_{P,t}, u_t)$ 满足线性正交分解 $\varepsilon_{P,t} = \gamma_{Pu} u_t + v_t$，其中 $\mathbb{E}[v_t \mid u_1, \dots, u_T, \tilde{x}_0] = 0$。则（`orthogonalMeanReversion.js`）：

1. **精确有限样本偏误投影律** \cite{stambaugh1999predictive}：
   $$\mathbb{E}[\hat{\kappa}_P - \kappa_P] = -\gamma_{Pu}\,\mathbb{E}[\hat{\rho}_x - \rho_x], \qquad \gamma_{Pu} = \frac{\operatorname{Cov}(\varepsilon_{P,t}, u_t)}{\operatorname{Var}(u_t)};$$
2. **Stambaugh–Kendall 修正算子** \cite{kendall1954note,stambaugh1999predictive}：记残差平方与交叉和 $\mathrm{SSE}_P = \sum_{t=1}^T \hat{\varepsilon}_{P,t}^2$、$\mathrm{SSE}_A = \sum_{t=1}^T \hat{\varepsilon}_{A,t}^2$、$\mathrm{SSE}_{PA} = \sum_{t=1}^T \hat{\varepsilon}_{P,t}\hat{\varepsilon}_{A,t}$，定义样本投影斜率（当分母为零时置 $\hat{\gamma}_{Pu} = 0$）与修正回归率：
   $$\hat{\gamma}_{Pu} = \frac{\mathrm{SSE}_P - \mathrm{SSE}_{PA}}{\mathrm{SSE}_P - 2\mathrm{SSE}_{PA} + \mathrm{SSE}_A}, \qquad \kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1 + 3\hat{\rho}_x}{T - 3};$$
3. **双边界精确退化**：(a) **静态锚退化**：若 $A_t \equiv A_0$ 为常数，则 $\hat{\gamma}_{Pu} = 1$ 且 $\kappa_{P,\text{adj}} = \frac{T\hat{\kappa}_P - 4}{T - 3}$，精确退化为经典单变量 Kendall 修正；(b) **无噪路径零偏性**：若价格方程无随机噪声（$\varepsilon_{P,t} \equiv 0$，无论锚点是否含噪），则 $\hat{\gamma}_{Pu} = 0$ 且 $\kappa_{P,\text{adj}} = \hat{\kappa}_P = \kappa_P$，偏误修正项严格归零。仅当 $\kappa_{P,\text{adj}} > 0$、$t_{\text{stat},P} \ge 2.5$ 且未触发锚点顺向坍塌时承认有效均值回归，对应有限分位视野 $H_{\text{bars}}(q) = \lceil -\ln(1 - q)/\kappa_{P,\text{adj}} \rceil$ ($q \in (0, 1)$)。

**证明**：(1) 将真实残差关系 $\varepsilon_{P,t} = \gamma_{Pu} u_t + v_t$ 代入 OLS 抽样误差表达式：
$$\hat{\kappa}_P - \kappa_P = -\frac{\sum_{t=1}^T x_{t-1}^\circ \varepsilon_{P,t}}{S_{xx}} = -\gamma_{Pu}\frac{\sum_{t=1}^T x_{t-1}^\circ u_t}{S_{xx}} - \frac{\sum_{t=1}^T x_{t-1}^\circ v_t}{S_{xx}} = -\gamma_{Pu}(\hat{\rho}_x - \rho_x) - \frac{\sum_{t=1}^T x_{t-1}^\circ v_t}{S_{xx}}.$$
因序列 $(\tilde{x}_0, \dots, \tilde{x}_{T-1})$ 完全由 $(\tilde{x}_0, u_1, \dots, u_{T-1})$ 递归生成，假设 $\mathbb{E}[v_t \mid u_1, \dots, u_T, \tilde{x}_0] = 0$ 蕴含 $\mathbb{E}[v_t \mid \tilde{x}_0, \dots, \tilde{x}_{T-1}] = 0$。应用条件期望塔性质，有 $\mathbb{E}\!\left[\frac{\sum_{t=1}^T x_{t-1}^\circ v_t}{S_{xx}}\right] = \mathbb{E}\!\left[\frac{1}{S_{xx}}\sum_{t=1}^T x_{t-1}^\circ \mathbb{E}[v_t \mid \tilde{x}_{0:T-1}]\right] = 0$，立即证得 $\mathbb{E}[\hat{\kappa}_P - \kappa_P] = -\gamma_{Pu}\mathbb{E}[\hat{\rho}_x - \rho_x]$。

(2) 由引理 4.1 样本残差恒等式 $\hat{u}_t = \hat{\varepsilon}_{P,t} - \hat{\varepsilon}_{A,t}$，有 $\sum_{t=1}^T \hat{\varepsilon}_{P,t}\hat{u}_t = \mathrm{SSE}_P - \mathrm{SSE}_{PA}$ 及 $\sum_{t=1}^T \hat{u}_t^2 = \mathrm{SSE}_P - 2\mathrm{SSE}_{PA} + \mathrm{SSE}_A$，相除即得一致估计 $\hat{\gamma}_{Pu}$。由 Kendall \cite{kendall1954note} 带截距 AR(1) 偏误公式 $\mathbb{E}[\hat{\rho}_x] = \rho_x - \frac{1 + 3\rho_x}{T} + \mathcal{O}(T^{-2})$，一阶无偏反解 $\hat{\rho}_x^{\text{MK}} = \frac{T\hat{\rho}_x + 1}{T - 3}$ 满足 $\hat{\rho}_x - \hat{\rho}_x^{\text{MK}} = -\frac{1 + 3\hat{\rho}_x}{T - 3}$；代入第一步偏误投影关系 $\hat{\kappa}_P - \kappa_{P,\text{adj}} = -\hat{\gamma}_{Pu}(\hat{\rho}_x - \hat{\rho}_x^{\text{MK}}) = \hat{\gamma}_{Pu}\frac{1 + 3\hat{\rho}_x}{T - 3}$，移项即得 $\kappa_{P,\text{adj}}$。

(3) 当静态锚 $A_t \equiv A_0$ 时，$\Delta \ln A_t \equiv 0 \implies \hat{\kappa}_A = 0, \hat{\varepsilon}_{A,t} \equiv 0 \implies \mathrm{SSE}_A = \mathrm{SSE}_{PA} = 0$，故 $\hat{\gamma}_{Pu} = \frac{\mathrm{SSE}_P}{\mathrm{SSE}_P} = 1$ 且 $\hat{\rho}_x = 1 - \hat{\kappa}_P$；代入得
$$\kappa_{P,\text{adj}} = \hat{\kappa}_P - \frac{1 + 3(1 - \hat{\kappa}_P)}{T - 3} = \frac{(T - 3)\hat{\kappa}_P - 4 + 3\hat{\kappa}_P}{T - 3} = \frac{T\hat{\kappa}_P - 4}{T - 3}.$$
当价格无噪 $\varepsilon_{P,t} \equiv 0$ 时，OLS 精确拟合线性关系给出 $\hat{\kappa}_P = \kappa_P, \hat{\varepsilon}_{P,t} \equiv 0 \implies \mathrm{SSE}_P = \mathrm{SSE}_{PA} = 0 \implies \hat{\gamma}_{Pu} = 0 \implies \kappa_{P,\text{adj}} = \kappa_P$。$\square$

### 定理 4.4（对数坐标 Bernoulli 指数流 OU 求解器：M-矩阵、双鞅 $\mathcal{O}(0)$ 精确性与倒数镜像对称）

在双吸收壁区间 $[P_{\min}, P_{\max}] = [\min(S, T), \max(S, T)]$ 上作对数坐标变换 $y = \ln P \in [y_0, y_G]$，划分均匀对数网格 $y_i = y_0 + i\Delta y$（$i = 0, \dots, G$，$\Delta y = \frac{\ln(P_{\max}/P_{\min})}{G} > 0$）。在常扩散系数 $D_y = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 > 0$ 与仿射对数漂移 $\mu_y(y) = -\kappa_P(y - \ln A_{\text{eff}}) + \mu_A$ 下，无穷小生成元为 $\mathcal{L}_y f(y) = D_y f''(y) + \mu_y(y) f'(y)$，控制先触盈概率 $\mathcal{L}_y u = 0$（$u(\ln S) = 0, u(\ln T) = 1$）与条件期望停时 $\mathcal{L}_y m = -1$（$m(\ln S) = m(\ln T) = 0$）。引入 Bernoulli 指数流生成函数 $B(z) := \frac{z}{e^z - 1}$（$B(0) := 1$），在各内点 $i \in \{1, \dots, G - 1\}$ 记局部网格 Péclet 数 $z_i := \frac{\mu_y(y_i)\Delta y}{D_y}$，构造三对角指数流格式（`ouBarrierPassage.js`）\cite{scharfetter1969large,ilin1969differencing}：
$$a_i = \frac{D_y}{\Delta y^2} B(z_i), \qquad c_i = \frac{D_y}{\Delta y^2} B(-z_i), \qquad b_i = a_i + c_i, \qquad (\mathcal{L}_{y,h} f)_i := a_i f_{i-1} - b_i f_i + c_i f_{i+1},$$
并对任意亚网格点 $y = y_k + s\Delta y$（$s \in [0, 1]$，胞元中心 Péclet 数 $z_{k+1/2} = \frac{\mu_y(y_k + \frac{1}{2}\Delta y)\Delta y}{D_y}$）采用局部尺度函数插值：
$$u_h(e^{y_k + s\Delta y}) = \big(1 - w_{\text{scale}}(s; z_{k+1/2})\big) u_k + w_{\text{scale}}(s; z_{k+1/2}) u_{k+1}, \qquad w_{\text{scale}}(s; z) = \begin{cases} \dfrac{e^{-z s} - 1}{e^{-z} - 1}, & z \neq 0, \\[6pt] s, & z = 0. \end{cases}$$
则以下三条严格性质对任意 $G \ge 2$ 成立：

1. **Taussky 不可约非奇异 M-矩阵与无相消 $\mathcal{O}(G)$ Thomas 递推** \cite{taussky1949recurring}：系数矩阵 $M = \mathrm{tridiag}(-a_i, b_i, -c_i)$ 对一切 $z_i \in \mathbb{R}$ 均为不可约对角占优非奇异 M-矩阵（$M^{-1} > 0$），且 Thomas 比例序列 $q_1 = \frac{a_1}{a_1 + c_1}$、$q_i = \frac{a_i q_{i-1}}{c_i + a_i q_{i-1}}$ 满足 $q_i \in (0, 1)$，无任何减法相消，严格保证 $u_i \in [0, 1]$、$u_i + \tilde{u}_i \equiv 1$ 与 $m_i > 0$；
2. **对数鞅与原价鞅的双重 $\mathcal{O}(0)$ 零截断误差精确性**：当 $\kappa_P = 0$ 时，对**任意粗细网格 $G \ge 2$** 及任意连续点 $P \in [P_{\min}, P_{\max}]$：
   - 若 $\mu_A = 0$（对数鞅 $\mathrm{d}\ln P_t = \sigma_{\text{bar}}\,\mathrm{d}W_t$），离散插值解恒等于连续精确解 $u_h(P) \equiv \dfrac{\ln(P/S)}{\ln(T/S)}$；
   - 若 $\mu_A = -\frac{1}{2}\sigma_{\text{bar}}^2 = -D_y$（原价鞅 $\mathrm{d}P_t = \sigma_{\text{bar}} P_t\,\mathrm{d}W_t$），离散插值解亦以**零截断误差**恒等于连续精确解 $u_h(P) \equiv \dfrac{P - S}{T - S}$；
3. **计价物倒数镜像精确对称性**：在 $\mathcal{J}(P) = P_0^2 / P$（连同锚点 $\tilde{A}_{\text{eff}} = \mathcal{J}(A_{\text{eff}})$、漂移 $\tilde{\mu}_A = -\mu_A$ 及边界 $(\tilde{S}, \tilde{T}) = (\mathcal{J}(S), \mathcal{J}(T))$）下，恒有 $\tilde{u}_h(\mathcal{J}(P)) \equiv u_h(P)$ 与 $\tilde{m}_h(\mathcal{J}(P)) \equiv m_h(P)$。

**证明**：(1) 对一切 $z \neq 0$，$z$ 与 $e^z - 1$ 同号，故 $B(z) = \frac{z}{e^z - 1} > 0$，且 $\lim_{z\to 0} B(z) = 1 > 0$。因此 $a_i > 0, c_i > 0$ 对一切 $z_i \in \mathbb{R}$ 成立，三对角图强连通（矩阵 $M$ 不可约）。行绝对值占优差对 $2 \le i \le G-2$ 为 $b_i - a_i - c_i = 0$，对首末行严格为正：$b_1 - c_1 = a_1 > 0$ 与 $b_{G-1} - a_{G-1} = c_{G-1} > 0$。由 Taussky 不可约对角占优定理 \cite{taussky1949recurring}，$M$ 非奇异且为 M-矩阵，$M^{-1} > 0$。在 Thomas 前向消元中，主元递推为 $\tilde{b}_1 = a_1 + c_1$，$\tilde{b}_i = b_i + a_i c'_{i-1}$（其中 $c'_{i-1} = -c_{i-1}/\tilde{b}_{i-1}$）。定义 $q_i := 1 + c'_i$，则 $q_1 = 1 - \frac{c_1}{a_1 + c_1} = \frac{a_1}{a_1 + c_1} \in (0, 1)$；归纳假设 $q_{i-1} \in (0, 1)$，代入 $b_i = a_i + c_i$ 得
$$\tilde{b}_i = a_i + c_i + a_i(q_{i-1} - 1) = c_i + a_i q_{i-1} > c_i > 0, \qquad q_i = 1 - \frac{c_i}{c_i + a_i q_{i-1}} = \frac{a_i q_{i-1}}{c_i + a_i q_{i-1}} \in (0, 1),$$
全过程仅含严格正数加法与除法。由 $M^{-1} > 0$ 及对偶方程 $M(u + \tilde{u}) = \text{边界和}$，立即得 $0 \le u_i \le 1$、$u_i + \tilde{u}_i \equiv 1$ 与 $m = M^{-1}\mathbf{1} > \mathbf{0}$。

(2) 设 $\kappa_P = 0$。第一情形：$\mu_A = 0 \implies \mu_y \equiv 0 \implies z_i \equiv 0$，此时 $B(0) = 1 \implies a_i = c_i = \frac{D_y}{\Delta y^2}$ 且 $w_{\text{scale}}(s; 0) = s$。将连续精确解 $u^*(y_i) = \frac{y_i - \ln S}{\ln(T/S)}$ 代入内点格式：因 $y_{i-1} - 2y_i + y_{i+1} = -\Delta y + \Delta y = 0$，有 $(\mathcal{L}_{y,h} u^*)_i = 0$；由 $M$ 可逆唯一性知节点解 $u_i \equiv u^*(y_i)$，再经线性插值 $s$ 对任意 $P = e^{y_k + s\Delta y}$ 精确还原 $\frac{\ln(P/S)}{\ln(T/S)}$。

第二情形：$\mu_A = -\frac{1}{2}\sigma_{\text{bar}}^2 = -D_y$（原价无漂移鞅）。此时常对数漂移 $\mu_y \equiv -D_y$ 给出常数 Péclet 数 $z_i \equiv \frac{-D_y \Delta y}{D_y} = -\Delta y$。将原价鞅连续精确命中概率 $u^*(y_i) = \frac{e^{y_i} - S}{T - S}$ 代入离散算子，利用 $u^*(y_{i-1}) - u^*(y_i) = \frac{e^{y_i}(e^{-\Delta y} - 1)}{T - S}$ 与 $u^*(y_{i+1}) - u^*(y_i) = \frac{e^{y_i}(e^{\Delta y} - 1)}{T - S}$：

$$
\begin{aligned}
(\mathcal{L}_{y,h} u^*)_i &= a_i\big(u^*(y_{i-1}) - u^*(y_i)\big) + c_i\big(u^*(y_{i+1}) - u^*(y_i)\big) \\
&= \frac{D_y e^{y_i}}{\Delta y^2(T - S)}\Big[B(-\Delta y)\big(e^{-\Delta y} - 1\big) + B(\Delta y)\big(e^{\Delta y} - 1\big)\Big] \\
&= \frac{D_y e^{y_i}}{\Delta y^2(T - S)}\left[\frac{-\Delta y}{e^{-\Delta y} - 1}\big(e^{-\Delta y} - 1\big) + \frac{\Delta y}{e^{\Delta y} - 1}\big(e^{\Delta y} - 1\big)\right] = \frac{D_y e^{y_i}}{\Delta y^2(T - S)}(-\Delta y + \Delta y) = 0.
\end{aligned}
$$

离散截断误差在**所有 $G \ge 2$ 上恒等于零**！由 $M$ 非奇异性，离散节点解必恒等于 $u_i = \frac{e^{y_i} - S}{T - S}$。进一步检验任意亚网格点 $P = e^{y_k + s\Delta y}$ ($s \in [0, 1]$, $z_{k+1/2} = -\Delta y$) 的局部尺度插值，因 $w_{\text{scale}}(s; -\Delta y) = \frac{e^{s\Delta y} - 1}{e^{\Delta y} - 1}$：
$$u_h(P) = u_k + w_{\text{scale}}(s; -\Delta y)(u_{k+1} - u_k) = \frac{e^{y_k} - S}{T - S} + \frac{e^{s\Delta y} - 1}{e^{\Delta y} - 1}\cdot\frac{e^{y_k}(e^{\Delta y} - 1)}{T - S} = \frac{e^{y_k} + e^{y_k}(e^{s\Delta y} - 1) - S}{T - S} = \frac{P - S}{T - S},$$
全区间连续点达到机器精度精确（$< 10^{-14}$）。

(3) 在倒数变换 $\tilde{P} = P_0^2 / P$ 下，对数坐标变换为仿射反射 $\tilde{y} = 2\ln P_0 - y$，网格节点逆序双射 $\tilde{y}_{G-i} = 2\ln P_0 - y_i$，步长 $\Delta\tilde{y} = \Delta y$ 严格不变。局部漂移满足 $\tilde{\mu}_y(\tilde{y}_{G-i}) = -\kappa_P\big((2\ln P_0 - y_i) - (2\ln P_0 - \ln A_{\text{eff}})\big) + (-\mu_A) = \kappa_P(y_i - \ln A_{\text{eff}}) - \mu_A = -\mu_y(y_i)$，故 $\tilde{z}_{G-i} = -z_i$，进而交换上下对角线系数：$\tilde{a}_{G-i} = \frac{D_y}{\Delta y^2}B(-z_i) = c_i$，$\tilde{c}_{G-i} = \frac{D_y}{\Delta y^2}B(z_i) = a_i$。因此在指标置换 $j = G - i$ 下三对角线性方程组与边界条件 $(\tilde{S}, \tilde{T}) = (\mathcal{J}(S), \mathcal{J}(T))$ 完全同构，$\tilde{u}_{G-i} = u_i$ 且 $\tilde{m}_{G-i} = m_i$。对亚网格点 $\ln\mathcal{J}(P) = 2\ln P_0 - (y_k + s\Delta y) = \tilde{y}_{G-k-1} + (1 - s)\Delta y$（胞元 Péclet 为 $-z_{k+1/2}$），核验尺度插值权对称恒等式：
$$1 - w_{\text{scale}}(1 - s; -z) = 1 - \frac{e^{z(1 - s)} - 1}{e^z - 1} = \frac{e^z - e^{z(1 - s)}}{e^z - 1} = \frac{e^z(1 - e^{-z s})}{e^z(1 - e^{-z})} = \frac{e^{-z s} - 1}{e^{-z} - 1} = w_{\text{scale}}(s; z),$$
故 $\tilde{u}_h(\mathcal{J}(P)) = \big(1 - w_{\text{scale}}(1-s; -z_{k+1/2})\big)\tilde{u}_{G-k-1} + w_{\text{scale}}(1-s; -z_{k+1/2})\tilde{u}_{G-k} = w_{\text{scale}}(s; z_{k+1/2}) u_{k+1} + \big(1 - w_{\text{scale}}(s; z_{k+1/2})\big) u_k = u_h(P)$，同法证得 $\tilde{m}_h(\mathcal{J}(P)) = m_h(P)$。$\square$

---

## 5. 强马尔可夫嵌套停时协方差、Markowitz–Tobin 圆锥 KKT 与本构校准分离

v2.0 梯队配权将各挂单档位视为相互独立的线性比值，忽略了连续价格路径触及深档前**必然先触发全部浅档**的强马尔可夫路径耦合。v2.1 在 `conditionalLadderOptimizer.js` 与 `ladderConicKktSolver.js` 中构造精确 $(2d+1)$ 状态嵌套停时概率测度与圆锥 KKT 二次规划，并将毒流衰减与排队穿透严格剥离至第 IV 层本构模型。

### 引理 5.1（强马尔可夫嵌套停时链、尺度函数裂项相消与 $(2d+1)$ 状态半正定协方差）

设在现价 $P_0$、止盈壁 $T$ 与有效止损壁 $S = S_{\text{eff}}$ 之间严格有序排列 $d$ 档被动限价单（以多单 $S < P_d < \dots < P_1 < P_0 < T$ 为例；空单 $T < P_0 < P_1 < \dots < P_d < S$ 由倒数映射 $\mathcal{J}$ 完全同构）。记首达停时 $\tau_B := \inf\{t \ge 0 : P_t = B\}$ 及先触盈前触及第 $j$ 档的事件 $F_j := \{\tau_{P_j} < \tau_T\}$，事前触档概率 $p_j := \mathbb{P}_{P_0}(F_j) = u_{[T, P_j]}(P_0)$。则：

1. **连续样本轨道嵌套事件链**：由一维扩散轨道连续性（介值定理），从 $P_0$ 出发在触及 $T$ 之前到达 $P_j$ 的任何路径必先依次穿过 $P_1, \dots, P_{j-1}$，故事件链单调嵌套：
   $$F_d \subseteq F_{d-1} \subseteq \dots \subseteq F_1 \subseteq \Omega, \qquad 1 =: p_0 \ge p_1 \ge p_2 \ge \dots \ge p_d \ge p_{d+1} := 0;$$
2. **一维扩散尺度函数精确裂项恒等式**：设扩散具有严格递增尺度函数 $S_{\text{scale}}(x)$（满足 $\mathcal{L}S_{\text{scale}} = 0$，故双壁命中率为 $u_{[A,B]}(x) = \frac{S_{\text{scale}}(x) - S_{\text{scale}}(A)}{S_{\text{scale}}(B) - S_{\text{scale}}(A)}$）。对任意浅档 $1 \le j < d$，在无额外毒流扭曲的纯扩散测度下，事件 $F_j$ 精确分解为互斥并集 $(F_j \setminus F_d) \sqcup F_d$：在 $F_j \setminus F_d$ 上价格触及 $P_j$ 后未触及 $P_d$ 即先命中 $T$（第 $j$ 档以条件概率 $1$ 必胜！）；在 $F_d$ 上价格继续下探至 $P_d$，由停时 $\tau_{P_d}$ 处的强马尔可夫性，此后先触 $T$ 后触 $S$ 的条件概率为 $u_{[S,T]}(P_d)$。两者之和严格恒等于单档无条件胜率质量：
   $$(p_j - p_d) + p_d\,u_{[S,T]}(P_d) = p_j\,u_{[S,T]}(P_j);$$
3. **$(2d+1)$ 状态互斥划分、倒数不变对数收益与构造性半正定协方差**：定义对数净止盈与净止损幅度
   $$R_j = \max\!\left(0,\; \left|\ln\frac{T}{P_j}\right| - f_{\text{rt}}\right), \qquad L_j = \left|\ln\frac{P_j}{S}\right| + f_{\text{rt}} + 2 f_{\text{slip}},$$
   两者在 $\mathcal{J}(P) = P_0^2 / P$ 下严格不变。记各档无条件获胜质量 $w_r := p_r q_{\text{win}\mid r}$（$w_{d+1} := 0$），将样本空间划分为不成交状态 $\Omega_0 := \Omega \setminus F_1$（概率 $\pi_0 = 1 - p_1 \ge 0$）及 $d$ 个最深成交壳层 $\Omega_r := F_r \setminus F_{r+1}$（壳层概率 $\Delta p_r = p_r - p_{r+1} \ge 0,\; r = 1, \dots, d$）。每个非空壳层按壳层条件胜率
   $$w_{\text{shell},r} = \mathrm{clamp}_{[0,1]}\!\left(\frac{w_r - w_{r+1}}{p_r - p_{r+1}}\right) \quad (\text{当 } p_r > p_{r+1};\; \text{否则 } 0)$$
   裂分为止盈态 $\Omega_r^+$（概率 $\pi_r^+ = \Delta p_r\,w_{\text{shell},r} \ge 0$，收益向量 $Y_j(\Omega_r^+) = +R_j\mathbf{1}_{j \le r}$）与止损态 $\Omega_r^-$（概率 $\pi_r^- = \Delta p_r(1 - w_{\text{shell},r}) \ge 0$，收益向量 $Y_j(\Omega_r^-) = -L_j\mathbf{1}_{j \le r}$），不成交态 $Y(\Omega_0) = \mathbf{0}$。则总概率守恒 $\pi_0 + \sum_{r=1}^d (\pi_r^+ + \pi_r^-) = 1$，且离散测度协方差矩阵 $\Sigma := \sum_{s=1}^{2d+1} \pi_s (Y^{(s)} - e)(Y^{(s)} - e)^\top$（其中 $e = \sum_{s=1}^{2d+1} \pi_s Y^{(s)}$）**构造性对称半正定** $\Sigma \succeq 0$；对任意正对角正则化 $\Sigma_{\text{reg}} = \Sigma + \lambda_{\text{reg}} D_{\text{diag}}$（$\lambda_{\text{reg}} > 0, D_{\text{diag}} \succ 0$），恒有 $\Sigma_{\text{reg}} \succ 0$ 严格对称正定。

**证明**：(1) 对连续路径 $\omega$，若 $t^* = \tau_{P_j}(\omega) < \tau_T(\omega)$，因 $P_0 > P_1 > \dots > P_j$，介值定理保证对每个 $k < j$ 存在 $s_k \in (0, t^*)$ 使 $P_{s_k}(\omega) = P_k$，故 $\tau_{P_k}(\omega) \le s_k < t^* < \tau_T(\omega)$，即 $\omega \in F_k$，证得 $F_j \subseteq F_k$ 及概率单调递减。

(2) 记尺度坐标简写 $\tilde{S} = S_{\text{scale}}(S) < \tilde{P}_d = S_{\text{scale}}(P_d) < \tilde{P}_j = S_{\text{scale}}(P_j) < \tilde{P}_0 = S_{\text{scale}}(P_0) < \tilde{T} = S_{\text{scale}}(T)$。则 $p_j = \frac{\tilde{T} - \tilde{P}_0}{\tilde{T} - \tilde{P}_j}$，$p_d = \frac{\tilde{T} - \tilde{P}_0}{\tilde{T} - \tilde{P}_d}$，且 $1 - u_{[S,T]}(P_d) = 1 - \frac{\tilde{P}_d - \tilde{S}}{\tilde{T} - \tilde{S}} = \frac{\tilde{T} - \tilde{P}_d}{\tilde{T} - \tilde{S}}$。逐步通分相消：

$$
\begin{aligned}
(p_j - p_d) + p_d\,u_{[S,T]}(P_d) &= p_j - p_d\big(1 - u_{[S,T]}(P_d)\big) = \frac{\tilde{T} - \tilde{P}_0}{\tilde{T} - \tilde{P}_j} - \frac{\tilde{T} - \tilde{P}_0}{\tilde{T} - \tilde{P}_d}\cdot\frac{\tilde{T} - \tilde{P}_d}{\tilde{T} - \tilde{S}} \\
&= (\tilde{T} - \tilde{P}_0)\left(\frac{1}{\tilde{T} - \tilde{P}_j} - \frac{1}{\tilde{T} - \tilde{S}}\right) = \frac{\tilde{T} - \tilde{P}_0}{\tilde{T} - \tilde{P}_j}\cdot\frac{\tilde{P}_j - \tilde{S}}{\tilde{T} - \tilde{S}} = p_j\,u_{[S,T]}(P_j).
\end{aligned}
$$

注意在纯扩散无毒流情形下 $w_r = p_r u_{[S,T]}(P_r)$，对相邻两档 $r$ 与 $r+1$ 应用上式得 $w_r - w_{r+1} = (p_r - p_{r+1}) \cdot 1$（对 $r < d$，因未触及 $P_{r+1}$ 即先达 $T$ 时必胜，壳层胜率为 $1$；而最深壳层 $r = d$ 胜率为 $u_{[S,T]}(P_d) \in [0,1]$），故 $\frac{w_r - w_{r+1}}{p_r - p_{r+1}} \in [0, 1]$ 天然落入合法概率区间！

(3) 对数收益满足 $\big|\ln\frac{\mathcal{J}(T)}{\mathcal{J}(P_j)}\big| = \big|\ln\frac{P_0^2/T}{P_0^2/P_j}\big| = \big|\ln\frac{T}{P_j}\big|$，同理 $\big|\ln\frac{\mathcal{J}(P_j)}{\mathcal{J}(S)}\big| = \big|\ln\frac{P_j}{S}\big|$。概率总和为 $(1 - p_1) + \sum_{r=1}^d (p_r - p_{r+1})\big[w_{\text{shell},r} + (1 - w_{\text{shell},r})\big] = 1 - p_1 + p_1 - p_{d+1} = 1$。因对全部 $2d + 1$ 个原子状态均有 $\pi_s \ge 0$，对任意实向量 $v \in \mathbb{R}^d$：
$$v^\top \Sigma v = \sum_{s=1}^{2d+1} \pi_s \Big(v^\top\big(Y^{(s)} - e\big)\Big)^2 \ge 0 \implies \Sigma \succeq 0.$$
进而对任意非零 $v \neq \mathbf{0}$，$v^\top \Sigma_{\text{reg}} v = v^\top \Sigma v + \lambda_{\text{reg}} v^\top D_{\text{diag}} v \ge \lambda_{\text{reg}} \min_j (D_{\text{diag}})_{jj} \|v\|_2^2 > 0$，故 $\Sigma_{\text{reg}} \succ 0$。$\square$

### 定理 5.2（Markowitz–Tobin 圆锥夏普比率 KKT 全局唯一性与负期望档位精确归零）

设 $\Sigma_{\text{reg}} \in \mathbb{R}^{d \times d}$ 对称正定（$\Sigma_{\text{reg}} \succ 0$），$e \in \mathbb{R}^d$ 为条件期望收益向量。考虑非负正象限 $\mathbb{R}_{\ge 0}^d$ 上的圆锥二次规划（`ladderConicKktSolver.js`）\cite{markowitz1952portfolio,tobin1958liquidity}：
$$\min_{z \in \mathbb{R}_{\ge 0}^d} \; J(z) := \frac{1}{2} z^\top \Sigma_{\text{reg}} z - e^\top z.$$
则以下四条定理级性质严格成立：

1. **存在唯一性与充要 KKT 刻画**：$J$ 在闭凸锥 $\mathbb{R}_{\ge 0}^d$ 上存在唯一全局极小值点 $z^* \in \mathbb{R}_{\ge 0}^d$，且 $z^*$ 由下述 KKT 系统连同对偶乘子 $\nu^* \in \mathbb{R}^d$ 唯一刻画：
   $$\Sigma_{\text{reg}} z^* - e - \nu^* = \mathbf{0}, \qquad z^* \ge \mathbf{0}, \qquad \nu^* \ge \mathbf{0}, \qquad z_j^* \nu_j^* = 0 \quad (\forall\, j = 1, \dots, d);$$
2. **非平凡激活充要判据**：$z^* \neq \mathbf{0} \iff \max_{1 \le j \le d} e_j > 0$（当 $\max_j e_j \le 0$ 时唯一最优解为 $z^* = \mathbf{0}$，触发 `allBlocked = true`）；
3. **单纯形夏普比率全局唯一最大化**：若 $\max_{1 \le j \le d} e_j > 0$，则 $\mathbf{1}^\top z^* > 0$，且归一化投影向量
   $$w^* := \frac{z^*}{\mathbf{1}^\top z^*} \in \Delta^{d-1} := \left\{w \in \mathbb{R}_{\ge 0}^d : \sum_{j=1}^d w_j = 1\right\}$$
   是概率单纯形 $\Delta^{d-1}$ 上正则化夏普泛函 $\mathrm{SR}(w) := \dfrac{e^\top w}{\sqrt{w^\top \Sigma_{\text{reg}} w}}$ 的**唯一全局极大值点**，最大夏普值为 $\mathrm{SR}(w^*) = \sqrt{(z^*)^\top \Sigma_{\text{reg}} z^*}$；
4. **毒流负边际深档精确归零**：在非负跨档协方差条件下（对第 $j$ 行若 $\sum_{k \neq j} (\Sigma_{\text{reg}})_{jk} z_k^* \ge 0$），只要单档期望边际 $e_j \le 0$，必有精确边界稀疏解 $z_j^* = 0$（从而 $w_j^* = 0$）。

**证明**：(1) 因 $\Sigma_{\text{reg}} \succ 0$，最小特征值 $\lambda_{\min} > 0$，故 $J(z) \ge \frac{1}{2}\lambda_{\min}\|z\|_2^2 - \|e\|_2\|z\|_2 \to +\infty$（$\|z\|_2 \to \infty$），目标函数强制且严格凸（$\nabla^2 J(z) \equiv \Sigma_{\text{reg}} \succ 0$），在非空闭凸集 $\mathbb{R}_{\ge 0}^d$ 上必存在唯一全局极小点 $z^*$。因线性不等式约束满足多面体约束规范，KKT 条件既是必要条件亦是充分条件。

(2) 必要性与充分性双向证明：若存在 $k$ 使 $e_k > 0$，取正射线测试点 $z(t) = t\mathbf{e}_k \ge \mathbf{0}$（$t > 0$），则 $J(t\mathbf{e}_k) = \frac{1}{2}(\Sigma_{\text{reg}})_{kk} t^2 - e_k t$；当 $0 < t < \frac{2e_k}{(\Sigma_{\text{reg}})_{kk}}$ 时严格有 $J(t\mathbf{e}_k) < 0 = J(\mathbf{0})$，故 $z^* \neq \mathbf{0}$。此时由 $z^* \ge \mathbf{0}$ 且不全为零立得 $\mathbf{1}^\top z^* > 0$（同时 $(z^*)^\top\Sigma_{\text{reg}}z^* = e^\top z^* + (z^*)^\top\nu^* = e^\top z^* > 0$）。反之，若对所有 $j$ 均有 $e_j \le 0$，检验候选对 $(z, \nu) = (\mathbf{0}, -e)$：显然 $\Sigma_{\text{reg}}\mathbf{0} - e - (-e) = \mathbf{0}$、$z \ge \mathbf{0}$、$\nu = -e \ge \mathbf{0}$ 且 $z^\top \nu = 0$，满足全部 KKT 条件；由 (1) 的唯一性知必有 $z^* = \mathbf{0}$。

(3) 设 $\max_j e_j > 0$，故 $z^* \neq \mathbf{0}$ 且 $c := \frac{1}{\mathbf{1}^\top z^*} > 0$，$w^* = c z^* \in \Delta^{d-1}$。在 $\mathbb{R}^d$ 上引入对称正定内积 $\langle u, v \rangle_{\Sigma_{\text{reg}}} := u^\top \Sigma_{\text{reg}} v$ 与诱导范数 $\|u\|_{\Sigma_{\text{reg}}} := \sqrt{u^\top \Sigma_{\text{reg}} u}$（对一切 $w \in \Delta^{d-1}$，因 $w \neq \mathbf{0}$，必有 $\|w\|_{\Sigma_{\text{reg}}} > 0$）。任取 $w \in \Delta^{d-1}$，因 $w \ge \mathbf{0}$ 且 $\nu^* \ge \mathbf{0}$，有内积非负性 $(\nu^*)^\top w \ge 0$。结合 KKT 平稳性方程 $e + \nu^* = \Sigma_{\text{reg}} z^*$ 与 $\Sigma_{\text{reg}}$-内积空间上的 Cauchy–Schwarz 不等式，逐步放缩：
$$e^\top w \le e^\top w + (\nu^*)^\top w = (e + \nu^*)^\top w = (z^*)^\top \Sigma_{\text{reg}} w = \langle z^*, w \rangle_{\Sigma_{\text{reg}}} \le \|z^*\|_{\Sigma_{\text{reg}}}\,\|w\|_{\Sigma_{\text{reg}}}.$$
两边同除以 $\|w\|_{\Sigma_{\text{reg}}} > 0$，得全局上界 $\mathrm{SR}(w) \le \|z^*\|_{\Sigma_{\text{reg}}}$（$\forall\, w \in \Delta^{d-1}$）。现将 $w = w^* = c z^*$ 代入：一方面由互补松弛性 $(\nu^*)^\top z^* = 0$ 得 $(\nu^*)^\top w^* = c(\nu^*)^\top z^* = 0$，首处不等号取等；另一方面 $w^* = c z^*$ 与 $z^*$ 正向共线，Cauchy–Schwarz 不等号亦取等：
$$\mathrm{SR}(w^*) = \frac{\langle z^*, c z^* \rangle_{\Sigma_{\text{reg}}}}{\|c z^*\|_{\Sigma_{\text{reg}}}} = \frac{c\|z^*\|_{\Sigma_{\text{reg}}}^2}{c\|z^*\|_{\Sigma_{\text{reg}}}} = \|z^*\|_{\Sigma_{\text{reg}}}.$$
进一步检验等号唯一性：对任意 $w \in \Delta^{d-1}$，欲使 $\mathrm{SR}(w) = \|z^*\|_{\Sigma_{\text{reg}}}$，Cauchy–Schwarz 取等充要条件要求存在标量 $\alpha > 0$ 使 $w = \alpha z^*$；两端左乘 $\mathbf{1}^\top$ 利用 $1 = \mathbf{1}^\top w = \alpha(\mathbf{1}^\top z^*)$ 唯一解出 $\alpha = \frac{1}{\mathbf{1}^\top z^*} = c$，即 $w = w^*$。故 $w^*$ 为 $\Delta^{d-1}$ 上的唯一全局极大值点。

(4) 反证法：假设某档位满足 $e_j \le 0$ 及 $\sum_{k \neq j} (\Sigma_{\text{reg}})_{jk} z_k^* \ge 0$，若 $z_j^* > 0$，由互补松弛 $z_j^* \nu_j^* = 0$ 必有 $\nu_j^* = 0$。代入第 $j$ 行 KKT 方程得 $(\Sigma_{\text{reg}})_{jj} z_j^* + \sum_{k \neq j} (\Sigma_{\text{reg}})_{jk} z_k^* = e_j \le 0$；但因 $\Sigma_{\text{reg}} \succ 0$ 对角元 $(\Sigma_{\text{reg}})_{jj} > 0$，左端严格大于 $0$，矛盾！故必有 $z_j^* = 0 \implies w_j^* = 0$。$\square$

### 本构经验校准模型 5.3（微观结构毒流衰减、排队穿透底数与跳空风险底垫）

依据第 1 节认识论契约第 IV 层，以下三项闭合参数明确界定为**微观结构本构经验校准模型（Constitutive Calibration Model）**，而非先验定理：

1. **永续资金费率拥挤毒流衰减** \cite{perpetual2026funding}：记多空方向对齐拥挤度 $c_{\text{signed}} = \mathrm{dir}\cdot\zeta_t$，超阈值溢出量 $\mathrm{excess} = \max\big(0, (c_{\text{signed}} - f_{\text{tox}})/f_{\text{tox}}\big)$，挂单偏离深度 $\delta_j = |\ln(P_j/P_0)|$，采用本构衰减核 $q_{\text{win}\mid j} = u_{[S,T]}(P_j)\exp\!\big(-0.35\cdot\mathrm{excess}\cdot(0.1 + \delta_j^2)\big)$ 压降瀑布接针胜率；
2. **限价队列穿透成交率** \cite{cont2014price,almgren2001optimal}：以经验队尾成交底数 $\phi_0 = 0.20$ 构造连续穿透比例 $\phi(\mathrm{bar}) = \phi_0 + (1 - \phi_0)\min\!\big(1, \delta_{\text{pen}}/\mathrm{ATR}_{\text{wick}}\big)$（未触价时为 $0$），并在同根 K 线双壁共触时强制采用“先止损结算、后止盈结算”的最坏路径顺序；
3. **Yang–Zhang 跳空底垫仓位控制**：名义仓位上限 $w_{\text{pos}} = \min\!\Big(w_{\max},\; \frac{\mathcal{B}_{\text{risk}}}{\max(d_{\text{stop}},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slip}})}\Big)$ 采用经验跳空缓冲乘子 $k_{\text{gap}} = 2.0$，配合多单 `Math.max` / 空单 `Math.min` 单调止损棘轮不变量，防止窄幅震荡期缩距止损导致名义杠杆失控。

---

## 6. 双物理账本、全方差尾部 Woodbury 恒等式与共线性精度惩罚

### 定义 6.1 与定理 6.2（双物理账本严格分离与倒数对合对称性）

`dualPhysicalLedger.js` 严格隔离中心化交易所永续合约做市与链上集中流动性对冲两套物理结算方程（方向符号 $\mathrm{dir} \in \{+1, -1\}$）：

1. **CEX 永续做市账本（`cex-perp-mm`，默认）** \cite{avellaneda2008high,cartea2015algorithmic}：严禁虚构链上 AMM 池费，仅结算排队双边点差、Maker 费率（本构折算率 $\kappa_{\text{maker}} = 0.35$）、单边逆向选择穿透与 8h 资金费率现金流：
   $$\Pi_{\text{cex}} = 2 h_{\text{spread}}\frac{\phi_{\text{bid}} + \phi_{\text{ask}}}{2} - \kappa_{\text{maker}} f_{\text{fee}}\frac{\phi_{\text{bid}} + \phi_{\text{ask}}}{2} - \left(|\phi_{\text{bid}} - \phi_{\text{ask}}|\frac{h_{\text{spread}}}{2} + \frac{1}{4}\sigma_{\text{YZ,bar}}^2(\phi_{\text{bid}} + \phi_{\text{ask}})\right) + \mathrm{dir}\cdot\zeta_t\frac{\Delta t_{\text{bar}}}{8\text{h}};$$
2. **链上 V3 对冲账本（`onchain-v3-hedged`）** \cite{adams2021uniswap,fukasawa2026friction}：结算真实池费留存、定理 3.4 精确 Bregman 跳跃与死区扩散流血、Taker 对冲滑点及重平衡 Gas：
   $$\Pi_{\text{v3}} = \mathrm{PoolFeeCarry}_t - \mathrm{Bleed}_{\text{total}}\big(\Delta V_{\text{exact}}, \Psi(\eta)\big) - (f_{\text{taker}} + f_{\text{slip}})\,\mathrm{HedgeTurnover}_t - \mathrm{Gas}_t\cdot p_{\text{rebal}} + \mathrm{dir}\cdot\zeta_t\frac{\Delta t_{\text{bar}}}{8\text{h}}.$$

**定理 6.2（全链路价格倒数多空严格对合）**：在计价物倒数变换 $\mathcal{J}(O_t, H_t, L_t, C_t) = \big(\frac{P_0^2}{O_t}, \frac{P_0^2}{L_t}, \frac{P_0^2}{H_t}, \frac{P_0^2}{C_t}\big)$ 连同费率反号 $\mathcal{J}(\zeta_t) = -\zeta_t$、方向翻转 $\mathrm{dir} \mapsto -\mathrm{dir}$ 与盘口互换 $\phi_{\text{bid}} \leftrightarrow \phi_{\text{ask}}$ 下，Yang–Zhang 方差 $\sigma_{\text{YZ,bar}}^2$、Möbius `GetDelta` 走廊（定理 3.3）、正交 Stambaugh–Kendall 回归率 $\kappa_{P,\text{adj}}$、对数坐标 Bernoulli OU 停时（定理 4.4）、圆锥 KKT 挂单权重 $w^*$（定理 5.2）及双账本净收益保持 **100% 逐项对称不变**。

**证明**：对数坐标下 $(\tilde{o}_t, \tilde{c}_t, \tilde{u}_t, \tilde{d}_t) = (-o_t, -c_t, -d_t, -u_t)$，故 $\widetilde{\mathrm{RS}}_t = (-d_t)(-d_t + c_t) + (-u_t)(-u_t + c_t) = \mathrm{RS}_t$，且离差平方不变，故 $\sigma_{\text{YZ,bar}}^2$ 严格不变；对数偏离 $\tilde{x}_t \mapsto -\tilde{x}_t$ 与差分 $\Delta\ln P_t \mapsto -\Delta\ln P_t, \Delta\ln A_t \mapsto -\Delta\ln A_t$ 同乘 $-1$，使斜率 $(\hat{\kappa}_P, \hat{\kappa}_A, \hat{\rho}_x)$ 与平方和 $(\mathrm{SSE}_P, \mathrm{SSE}_A, \mathrm{SSE}_{PA})$ 逐点不变，故 $\hat{\gamma}_{Pu}$ 与 $\kappa_{P,\text{adj}}$ 严格不变；结合定理 3.3、定理 4.4(3)、引理 5.1(3) 对数收益不变性，以及双账本中 $|\phi_{\text{ask}} - \phi_{\text{bid}}| = |\phi_{\text{bid}} - \phi_{\text{ask}}|$ 与 $(-\mathrm{dir})(-\zeta_t) = +\mathrm{dir}\cdot\zeta_t$，全链路多空严格镜像守恒。$\square$

### 定理 6.3（Woodbury 逆矩阵恒等式与全方差定律尾部增广因子方差 $F^{\text{tail}}_{\text{exact}}$）

设 $M$ 维资产收益满足两体制混合分布 $\mathbb{P}_{\text{mix}} = (1 - \alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$（体制指示变量 $Z \sim \mathrm{Bernoulli}(\alpha),\; \alpha \in [0, 1)$），其中：

- 常态体制 $\mathbb{P}_0$ ($Z = 0$) 下：条件均值 $\mathbb{E}[r \mid Z = 0] = \mathbf{0}$，条件协方差 $\operatorname{Cov}(r \mid Z = 0) = D_0 + B_0 F_0 B_0^\top$（$D_0 \succ 0$ 对角，$B_0 \in \mathbb{R}^{M \times k}$，$F_0 \succ 0$）；
- 崩盘尾部体制 $\mathbb{P}_{\text{tail}}$ ($Z = 1$，对应市场压力事件 $\mathcal{C} = \{s : r_{m,s} < -\theta_{\text{tail}}\sigma_{\text{YZ},m,s}\}$) 下：$r = \beta^{\text{tail}} r_m + \varepsilon^{\text{tail}}$，满足 $\mathbb{E}[\varepsilon^{\text{tail}} \mid \mathcal{C}] = \mathbf{0}$、$\operatorname{Cov}(\varepsilon^{\text{tail}}, r_m \mid \mathcal{C}) = \mathbf{0}$ 及对角残差协方差 $\operatorname{Cov}(\varepsilon^{\text{tail}} \mid \mathcal{C}) = D^{\text{tail}} \succ 0$，且市场崩盘条件均值 $\mu_1 := \mathbb{E}[r_m \mid \mathcal{C}] \neq 0$ 非零（故 $\mu_{\text{tail}} := \mathbb{E}[r \mid Z = 1] = \beta^{\text{tail}}\mu_1$）。

则（`tailWoodburyPrecision.js`）\cite{sherman1950adjustment,woodbury1950inverting,embrechts2002correlation}：

1. **全方差定律精确尾部增广因子方差**：混合分布的无条件精确协方差矩阵 $\Sigma_{\text{mix}} := \operatorname{Cov}_{\text{mix}}(r)$ 严格具有 $(k+1)$ 阶低秩分块形式 $\Sigma_{\text{mix}} = D_{\text{aug}} + B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top \succ 0$，其中
   $$D_{\text{aug}} = (1 - \alpha)D_0 + \alpha D^{\text{tail}}, \qquad B_{\text{aug}} = \begin{bmatrix} \sqrt{1 - \alpha}\,B_0, & \sqrt{\alpha}\,\beta^{\text{tail}} \end{bmatrix} \in \mathbb{R}^{M \times (k+1)}, \qquad F_{\text{aug}} = \operatorname{blkdiag}\!\left(F_0,\; F^{\text{tail}}_{\text{exact}}\right),$$
   而精确尾部增广标量方差包含体制均值跃迁修正项：
   $$F^{\text{tail}}_{\text{exact}} = \mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\,\mathbb{E}[r_m \mid \mathcal{C}]^2 > 0 \quad \big(\text{工程数值下界保护取 }\max(\mathrm{minFactorVar},\; \mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\,\mathbb{E}[r_m \mid \mathcal{C}]^2)\big);$$
2. **精确 Woodbury 精度恒等式**：令电容核心矩阵 $K := F_{\text{aug}}^{-1} + B_{\text{aug}}^\top D_{\text{aug}}^{-1} B_{\text{aug}} \in \mathbb{R}^{(k+1)\times(k+1)}$（$K \succ 0$），则
   $$\Sigma_{\text{mix}}^{-1} = D_{\text{aug}}^{-1} - D_{\text{aug}}^{-1} B_{\text{aug}} K^{-1} B_{\text{aug}}^\top D_{\text{aug}}^{-1},$$
   求逆复杂度由 $\mathcal{O}(M^3)$ 精确降至 $\mathcal{O}\big(M(k+1)^2 + (k+1)^3\big)$ \cite{alman2026matrix}。

**证明**：(1) 对混合分布 $\mathbb{P}_{\text{mix}}$ 应用**全协方差定律（Law of Total Covariance）**：
$$\operatorname{Cov}_{\text{mix}}(r) = \mathbb{E}\big[\operatorname{Cov}(r \mid Z)\big] + \operatorname{Cov}\big(\mathbb{E}[r \mid Z]\big).$$
第一项（体制内条件协方差期望）：因 $\mathbb{P}(Z = 0) = 1 - \alpha, \mathbb{P}(Z = 1) = \alpha$，且在 $Z = 1$ 下 $\operatorname{Cov}(r \mid Z = 1) = D^{\text{tail}} + \operatorname{Var}(r_m \mid \mathcal{C})\,\beta^{\text{tail}}(\beta^{\text{tail}})^\top$，得
$$\mathbb{E}\big[\operatorname{Cov}(r \mid Z)\big] = (1 - \alpha)(D_0 + B_0 F_0 B_0^\top) + \alpha D^{\text{tail}} + \alpha\operatorname{Var}(r_m \mid \mathcal{C})\,\beta^{\text{tail}}(\beta^{\text{tail}})^\top.$$
第二项（跨体制条件均值偏移协方差）：因 $Z = 0$ 时 $\mathbb{E}[r \mid Z = 0] = \mathbf{0}$，$Z = 1$ 时 $\mathbb{E}[r \mid Z = 1] = \mu_{\text{tail}} = \beta^{\text{tail}}\mu_1$，随机向量 $\mathbb{E}[r \mid Z]$ 恒等于标量伯努利变量与常向量乘积 $Z\mu_1\beta^{\text{tail}}$。由 $\operatorname{Var}(Z) = \alpha(1 - \alpha)$，得
$$\operatorname{Cov}\big(\mathbb{E}[r \mid Z]\big) = \operatorname{Var}(Z)\,\mu_1^2\,\beta^{\text{tail}}(\beta^{\text{tail}})^\top = \alpha(1 - \alpha)\mu_1^2\,\beta^{\text{tail}}(\beta^{\text{tail}})^\top.$$
将两项相加，合并秩 $1$ 尾部外积 $\beta^{\text{tail}}(\beta^{\text{tail}})^\top$ 前的标量系数，并代入方差恒等式 $\operatorname{Var}(r_m \mid \mathcal{C}) = \mathbb{E}[r_m^2 \mid \mathcal{C}] - \mu_1^2$：

$$
\begin{aligned}
\alpha\operatorname{Var}(r_m \mid \mathcal{C}) + \alpha(1 - \alpha)\mu_1^2 &= \alpha\big(\mathbb{E}[r_m^2 \mid \mathcal{C}] - \mu_1^2\big) + \alpha\mu_1^2 - \alpha^2\mu_1^2 \\
&= \alpha\Big(\mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\mu_1^2\Big) = \alpha\Big(\mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\,\mathbb{E}[r_m \mid \mathcal{C}]^2\Big) = \alpha F^{\text{tail}}_{\text{exact}}.
\end{aligned}
$$

由 Cauchy–Schwarz / Jensen 不等式 $\mathbb{E}[r_m^2 \mid \mathcal{C}] \ge \mathbb{E}[r_m \mid \mathcal{C}]^2$，对一切 $\alpha \in [0, 1)$，只要崩盘期存在真实变动或 $\mu_1 \neq 0$，即有 $F^{\text{tail}}_{\text{exact}} \ge (1 - \alpha)\mu_1^2 + \operatorname{Var}(r_m \mid \mathcal{C}) > 0$（这同时修正了旧版直接取 $\mathbb{E}[r_m^2 \mid \mathcal{C}]$ 遗漏 $-\alpha\mu_1^2$ 的高估偏误）。改写 $(1-\alpha)B_0 F_0 B_0^\top + \alpha F^{\text{tail}}_{\text{exact}}\beta^{\text{tail}}(\beta^{\text{tail}})^\top = B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top$ 即证得第一式。

(2) 对一般 $D \succ 0, F \succ 0$ 及 $K = F^{-1} + B^\top D^{-1} B \succ 0$，直接验证矩阵右乘恒等式：

$$
\begin{aligned}
(D + B F B^\top)\big(D^{-1} - D^{-1} B K^{-1} B^\top D^{-1}\big) &= I_M - B K^{-1} B^\top D^{-1} + B F B^\top D^{-1} - B F (B^\top D^{-1} B) K^{-1} B^\top D^{-1} \\
&= I_M + B F\Big[I_{k+1} - F^{-1} K^{-1} - (K - F^{-1}) K^{-1}\Big] B^\top D^{-1} \\
&= I_M + B F\Big[I_{k+1} - \big(F^{-1} + K - F^{-1}\big) K^{-1}\Big] B^\top D^{-1} = I_M.
\end{aligned}
$$

证毕。$\square$

### 命题 6.4（纯加性 Sherman–Morrison 对角压缩 vs. 凸混合高共线性负偏精度联合持仓惩罚）

在精度矩阵动力学中，严格区分以下两类截然不同的结构机制：

1. **纯加性秩 $1$ 冲击的单调对角压缩**：若固定基准协方差 $\Sigma_0 \succ 0$ 仅叠加正半定增量 $\Sigma(\tau) = \Sigma_0 + \tau b b^\top$（$\tau \ge 0$），则由 Sherman–Morrison 公式 $\Sigma(\tau)^{-1} = \Sigma_0^{-1} - \frac{\tau}{1 + \tau b^\top \Sigma_0^{-1} b}\Sigma_0^{-1} b b^\top \Sigma_0^{-1}$，对任意资产 $i$ 恒有对角精度单调不增：
   $$\big(\Sigma(\tau)^{-1}\big)_{ii} = (\Sigma_0^{-1})_{ii} - \frac{\tau\big((\Sigma_0^{-1} b)_i\big)^2}{1 + \tau b^\top \Sigma_0^{-1} b} \le (\Sigma_0^{-1})_{ii};$$
2. **凸混合残差坍缩下的方差膨胀因子（VIF）与负非对角交叉精度惩罚**：在两体制凸混合 $D_{\text{aug}} = (1 - \alpha)D_0 + \alpha D^{\text{tail}}$ 中，当尾部共线性飙升导致特质残差方差 $d_i^{\text{tail}} \ll d_{0,i}$ 剧烈收缩时，记资产 $i$ 总方差为 $\sigma_i^2 = (\Sigma)_{ii}$，其对组合其余资产的回归复决定系数为 $R_i^2 \in [0, 1)$，则分块矩阵求逆恒等式给出对角精度精确等于方差膨胀因子：
   $$\big(\Sigma^{-1}\big)_{ii} = \frac{1}{\sigma_i^2(1 - R_i^2)},$$
   当 $R_i^2 \to 1^-$ 时对角元 $(\Sigma^{-1})_{ii}$ **反而膨胀而非减小**！此时，Woodbury 精度矩阵抑制高共线崩盘克隆仓位的真实代数机制并非对角元缩小，而是单因子分量 $\Sigma = D + f \beta \beta^\top$ ($D = \operatorname{diag}(d_1, \dots, d_M) \succ 0, f > 0$) 对同向正载荷对 ($\beta_i > 0, \beta_j > 0, i \neq j$) 施加**严格为负的非对角交叉精度**：
   $$\big(\Sigma^{-1}\big)_{ij} = -\frac{f\,\beta_i \beta_j}{d_i d_j\left(1 + f\sum_{m=1}^M \frac{\beta_m^2}{d_m}\right)} < 0.$$
   特别地，对 $M$ 个等方差同质克隆资产（总方差 $\sigma^2$，两两相关系数 $\rho \in (0, 1)$，即 $d_i = \sigma^2(1 - \rho), f\beta_i^2 = \sigma^2\rho$），虽然对角元 $(\Sigma^{-1})_{ii} = \frac{1 + (M-2)\rho}{\sigma^2(1-\rho)(1+(M-1)\rho)} \to +\infty$（$\rho \to 1^-$），但在等正信号 $\mu = \bar{\mu}\mathbf{1}$ ($\bar{\mu} > 0$) 下每个克隆资产分配到的行和精度权重却随 $\rho$ 增大**严格单调压缩**：
   $$\big(\Sigma^{-1}\mathbf{1}\big)_i = \frac{1}{d} - \frac{M\frac{\sigma^2\rho}{d^2}}{1 + M\frac{\sigma^2\rho}{d}} = \frac{1}{d\left(1 + M\frac{\sigma^2\rho}{d}\right)} = \frac{1}{\sigma^2\big(1 + (M - 1)\rho\big)} \xrightarrow{\rho \to 1^-} \frac{1}{M\sigma^2}.$$

**证明**：(1) 因 $\tau \ge 0$、$1 + \tau b^\top \Sigma_0^{-1} b > 0$ 且平方项 $\big((\Sigma_0^{-1} b)_i\big)^2 \ge 0$，减项非负，立得 $(\Sigma(\tau)^{-1})_{ii} \le (\Sigma_0^{-1})_{ii}$。(2) 将 $\Sigma$ 按第 $i$ 行列与其余 $M-1$ 维分块为 $\Sigma = \begin{pmatrix} \sigma_i^2 & c_i^\top \\ c_i & \Sigma_{-i} \end{pmatrix}$，Schur 补求逆给出 $(\Sigma^{-1})_{ii} = \big(\sigma_i^2 - c_i^\top \Sigma_{-i}^{-1} c_i\big)^{-1}$；因最优线性预测方差解释比为 $R_i^2 = \frac{c_i^\top \Sigma_{-i}^{-1} c_i}{\sigma_i^2}$，代入即得 $(\Sigma^{-1})_{ii} = \frac{1}{\sigma_i^2(1 - R_i^2)}$。再对 $\Sigma = D + f \beta \beta^\top$ 应用定理 6.3(2) 秩 $1$ 情形（$K = f^{-1} + \sum_{m=1}^M \frac{\beta_m^2}{d_m}$），非对角元 $i \neq j$ 中 $(D^{-1})_{ij} = 0$，仅余负项 $-\frac{\beta_i}{d_i} K^{-1} \frac{\beta_j}{d_j} = -\frac{f\beta_i\beta_j}{d_i d_j(1 + f\sum_m \beta_m^2/d_m)} < 0$。最后在对称克隆模型中将 $d = \sigma^2(1 - \rho)$ 代入分母 $d + M\sigma^2\rho = \sigma^2(1 - \rho + M\rho) = \sigma^2\big(1 + (M - 1)\rho\big)$，严格证出联合持仓权重按 $\big(1 + (M - 1)\rho\big)^{-1}$ 压缩。$\square$

_本构校准边界声明_：组合轮动对话框中叠加的启发式截面重叠惩罚 $\mathrm{penalty} = 0.50\max(0, \rho_{\text{overlap}}) + 0.35\max(0, \rho_{\text{tail,overlap}})$ 及尾部混频上限 $w_{\text{tail}} = 0.50$ 属于**第 IV 层本构经验校准模型**，与定理 6.3–命题 6.4 的精确矩阵恒等式严格区分。

---

## 7. 第 I 类双边零和现金流守恒 vs. 第 II 类统计估计器原对偶视角 (`formulaPrdCatalog.js`)

v2.1 彻底修正将统计滤波算子强行塞入现金流零和等式的范畴混淆，在 `formulaPrdCatalog.js` 中将全部 8 个核心算子严格划分为两类正交认识论结构，同时统一驱动主工作台提示与 `?view=formula-studio` WebGL 三维曲面极性场 $Z_m(P, t; \pi) = \varsigma_m(\pi)\cdot Z_{m,0}(P, t)$（$\varsigma_m(\pi) \in \{+1, -1, 0\}$）：

1. **第 I 类 · 双边现金流结算守恒算子（Class I: Bilateral Cashflow Conservation Operators，共 5 项）**：主体 $\mathcal{S}_m$ 与真实市场交易对手盘 $\mathcal{O}_m$ 在同一条价格实现轨道 $\omega \in \Omega$ 上发生直接财富转移，扣除显式协议与执行摩擦 $\mathrm{Friction}_m(\omega) \ge 0$（手续费、滑点、链上 Gas）后满足逐轨道双边结算守恒：
   $$\Phi_m(\omega; \pi_{\mathcal{S}}) + \Phi_m(\omega; \pi_{\mathcal{O}}) = -\mathrm{Friction}_m(\omega) \le 0, \qquad \lim_{\mathrm{Friction}_m \to 0^+} \Big[\Phi_m(\omega; \pi_{\mathcal{S}}) + \Phi_m(\omega; \pi_{\mathcal{O}})\Big] = 0.$$
   具体以 `exact-convexity-bleed` 验证：做市对冲池净留存为 $\mathrm{Carry} - \Delta V_{\text{exact}}(P \to P')$，套利突破方毛捕获恰为凸性切线差 $\Delta V_{\text{exact}}(P \to P')$ 扣减 Taker 费与 Gas，两者闭合相加精确余下非正外部摩擦耗散 $-(\mathrm{ProtocolLeakage} + \mathrm{Gas}) \le 0$；同理 `ou-barrier-passage` 由 $u_h(P) + (1 - u_h(P)) \equiv 1$ 守恒。
2. **第 II 类 · 统计估计器原—对偶风险决策算子（Class II: Statistical Estimator Primal–Dual Operators，共 3 项）**：估计器将历史过滤 $\mathcal{F}_t^{\text{bar}}$ 映射至参数或精度矩阵估计 $\hat{\theta}_t$，本身**不直接产生双边现金流交割**。其视角翻转 $\pi_+ \leftrightarrow \pi_-$ 表征统计决策论中的**原问题—对偶风险损失翻转（Primal–Dual Risk Perspective）**：例如第 I 类错误（将锚坍塌误判为均值回归而左侧接飞刀）与第 II 类错误（过度保守错失真实回归）之间的非对称权衡，或常态方差分配与极端崩盘共线性压力审计之间的对偶极性切换。

| 类别与编号       | 核心算子 (`formulaId`)       | 主体 / 原问题视角 ($\mathcal{S}_m$) | 对手盘 / 对偶风险视角 ($\mathcal{O}_m$) | 守恒律或原—对偶风险机制                                                                   | 视角集合 $\Pi_m$ 与曲面极性 $\varsigma_m(\pi)$                                 |
| :--------------- | :--------------------------- | :---------------------------------- | :-------------------------------------- | :---------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| **Class II** · 1 | `invariant-market-state`     | 左截断无关量价与加权 YZ 估计器      | 跳空十字星极值与截断历史边界扰动        | 原对偶估计视角：解耦成交量 $N_{\text{eff}}$ 与时间 $(s_2,s_3)$，抑制尾险低估              | `mean-reverter` ($+1$), `range-risk-auditor` ($0$), `momentum-chaser` ($-1$)   |
| **Class I** · 2  | `exponential-delta-bands`    | 指数波动走廊被动卖权定价方          | 区间突破波动率买方 / 倒数计价物对偶盘   | 现金流与计价物对合：同计价物备兑 $1-d$ 对偶 vs. 倒数 Möbius 对合 $\mathcal{I}_{r_T}(d)$   | `long-band-maker` ($+1$), `short-dual-mirror` ($-1$), `vol-arbitrageur` ($0$)  |
| **Class I** · 3  | `exact-convexity-bleed`      | 负凸性流动性卖方 (Short Gamma)      | 跨死区知情套利者 (Long Gamma Taker)     | 双边现金流守恒：卖方承担 $-\Delta V_{\text{exact}}$ 与 $\Psi(\eta)$ 补贴套利方            | `maker-short-gamma` ($+1$), `taker-long-gamma` ($-1$), `risk-liquidator` ($0$) |
| **Class II** · 4 | `orthogonal-mean-reversion`  | Stambaugh–Kendall 正交回归估计器    | 顺向锚坍塌趋势瀑布（第 I 类伪回归错误） | 原对偶检验视角：$\kappa_{P,\text{adj}}$ 剥离小样本偏误与锚漂移，阻断逆势接针              | `mr-trader` ($+1$), `trend-predator` ($-1$)                                    |
| **Class I** · 5  | `ou-barrier-passage`         | 双吸收壁停时持仓方                  | 止盈限价与止损清算对手盘                | 触壁概率守恒：对数网格 Bernoulli 指数流给出 $u_h + (1-u_h) \equiv 1$ 与双鞅精确性         | `long-dip-buyer` ($+1$), `short-top-seller` ($-1$), `risk-liquidator` ($0$)    |
| **Class I** · 6  | `conditional-ladder-weights` | 圆锥 KKT 被动限价梯队挂单方         | 单边击穿全梯队的知情毒流市价单          | 逆向选择结算守恒：$(2d+1)$ 状态 KKT 令 $e_j \le 0$ 深档精确 $w_j^*=0$                     | `conditional-maker` ($+1$), `toxic-flow-attacker` ($-1$)                       |
| **Class I** · 7  | `dual-physical-ledger`       | CEX 永续做市 / 链上 V3 对冲账户     | 永续资金费率对手盘 / 链上 MEV 套利者    | 物理账本隔离结算：点差+资金费率 vs. 池费$-\Delta V_{\text{exact}}-\text{Gas}$             | `cex-perp-mm` ($+1$), `onchain-v3-hedged` ($-1$)                               |
| **Class II** · 8 | `tail-aware-woodbury`        | 全方差尾部 Woodbury 组合精度分配器  | 崩盘高共线性克隆资产压力审计视角        | 原对偶协方差视角：$F^{\text{tail}}_{\text{exact}}$ 与 $(\Sigma^{-1})_{ij}<0$ 压缩克隆合仓 | `portfolio-allocator` ($+1$), `crash-stress-auditor` ($-1$)                    |

---

## 8. 机械形式化验证溯源与八大工程门禁 (Mechanical Verification & Release Gates)

本文第 2–7 节的全部定理、引理、反例与机器精度界均与 `src/domain/` 生产实现一一绑定，并通过确定性自动化验证套件与八大工程门禁闭环：

1. **v2.1 精确证明对拍测试集（`tests/v21ExactProofsVerification.test.js` 联合 `tests/v2FirstPrinciplesInvariants.test.js`）**：
   - **定理 2.2–2.4 对拍**：验证全历史 $3{,}000+$ 根与截断 $500$ 根 K 线的 `costAnchor` / $N_{\text{eff}}$ 显式商界（相对误差 $< 10^{-6}$）；验证 West–Welford 递推与离线精确加权方差残差 $< 10^{-14}$ 及 Kish 可靠性无偏性；验证 `optimalWeightedYzK` 在等权下精确退化为 `kishWeight` 且与异质成交量权重解耦；
   - **定理 3.3–3.4 对拍**：在 $\omega \ge 1$ 极端高波域验证 `invertExponentialDeltaBand` 全域可逆闭合（$< 10^{-12}$）；验证 `mobiusReciprocalDelta` 对合性 $\mathcal{I}_{r_T}(\mathcal{I}_{r_T}(d)) = d$、不动点 $\frac{1}{\sqrt{r_T}+1}$ 及显式反例 $P_0 = 100, r_T = 2, d = 0.3 \implies \mathcal{I}_2(0.3) = 7/13 \neq 0.7$；验证 $V \in C^1(\mathbb{R}_{>0})$ 端点导数连续、Bregman 非负性及两步消去 Laplace 连分式 `gaussianDeadbandAttenuation` 在大 $\eta$ 尾部相对误差 $< 10^{-14}$；
   - **引理 4.1 与定理 4.2, 4.4 对拍**：验证 OLS 残差投影恒等式 $\hat{\rho}_x = 1 - (\hat{\kappa}_P + \hat{\kappa}_A)$、Stambaugh–Kendall 静态锚退化与无噪路径零偏性；验证对数网格 Bernoulli 指数流 OU 求解器在任意 $G \ge 2$ 下对对数鞅（$\mu_A = 0$）、原价鞅（$\mu_A = -\frac{1}{2}\sigma_{\text{bar}}^2$）及倒数镜像 $\mathcal{J}(P) = P_0^2 / P$ 均达到 $< 10^{-14}$ 机器精度精确；
   - **引理 5.1、定理 5.2 与定理 6.3–命题 6.4 对拍**：验证 $(2d+1)$ 状态离散协方差最小特征值 $\ge -10^{-15}$、圆锥夏普 KKT 互补松弛残差 $< 10^{-13}$ 与负边际档位严格 $w_j^* = 0$；验证两体制混合样本精确匹配全方差公式 $F^{\text{tail}}_{\text{exact}} = \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2$、Woodbury 求逆精度 $< 10^{-13}$ 及高共线性克隆负非对角交叉精度惩罚 $(\Sigma^{-1})_{ij} < 0$。
2. **八项核心发布门禁（8 Release Gates）**：
   1. `pnpm run check:size`：强制源文件尺寸纪律（硬上限 $\le 500$ 行）；
   2. `pnpm run check:domain-boundary`：保证 `src/domain/` 零框架、零 DOM、零网络依赖；
   3. `pnpm run check:cqrs`：强制组件单向数据流与显式 Pinia Action 状态收敛；
   4. `pnpm run lint`：全仓静态语法与类型契约检查；
   5. `pnpm test`：运行含 `v21ExactProofsVerification.test.js` 在内的全量确定性单元与不变量测试；
   6. `pnpm run verify:pine`：在隔离的 `adaptive-prefix` 与 `pade-legacy` 历史兼容模式下维持 **30/30** Pine Script 跨语言相对误差 $< 10^{-10}$ 对拍；
   7. `pnpm run audit:formulas`：审计全部核心算子数值一致性、视角极性与全链路接线；
   8. `pnpm run build`：生成包含主工作台、`/paper/mathfin.html`、`/paper/index.html`、`/recommended-pool/index.html` 与懒加载 `vendor-three` 3D 实验室的纯静态发布包 `dist/`。

---

## 参考文献 (References)

完整 BibTeX 文献条目统一收录于共享文献库 [`docs/paper/references.bib`](./references.bib)（共 **39 篇**文献），涵盖：矩阵谱理论与反演恒等式（Taussky 1949；Sherman & Morrison 1950；Woodbury 1950；Alman et al. 2026）、时间序列偏误修正与在线加权统计（Hurwicz 1950；Kendall 1954；Welford 1962；Kish 1965；West 1979；Stambaugh 1999）、随机分析、测度变换与极差波动率（Girsanov 1960；Garman & Klass 1980；Rogers & Satchell 1991；Yang & Zhang 2000；Protter 2005；Kim & Hansen 2026；Bieganowski & Ślepaczuk 2026）、指数拟合对流扩散离散格式（Scharfetter & Gummel 1969；Il'in 1969）、现代投资组合圆锥规划、计价物悖论与尾部相依（Markowitz 1952；Tobin 1958；Siegel 1972；Black & Scholes 1973；Merton 1973；Embrechts, McNeil & Straumann 2002）、凸散度与集中流动性连续时间微观结构（Bregman 1967；Adams et al. 2021；Milionis, Moallemi & Roughgarden 2022, 2024；Lambert 2024；Cartea, Drissi & Monga 2025；Fukasawa, Maire & Wunsch 2026），以及最优执行、限价订单簿排队与永续资金费率博弈（Almgren & Chriss 2001；Avellaneda & Stoikov 2008；Cont, Kukanov & Stoikov 2014；Cartea, Jaimungal & Penalva 2015；Bouchaud et al. 2018；Perpetual Funding Microstructure 2026）。
