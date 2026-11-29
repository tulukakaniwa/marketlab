---
name: quant-formula-interrogation
description: >-
  Use this skill in Market Lab whenever designing, auditing, refactoring, or validating
  quantitative pricing formulas, market-state estimators, limit-order execution models,
  backtest engines, or cross-asset portfolio allocators along the 7 adversarial axes.
---

# Market Lab 量化公式七维底层证伪规范

任何“形式优美、单测全绿”的量化公式在进入 `src/domain/` 或论文前，必须逐条通过以下 **七维底层证伪拷问**（主客体与视角切换通用方法论遵循全局规则）：

1. **左截断与起点无关性（Left-Truncation Invariance）**：
   - 实盘与日内默认状态严禁依赖任意数组起点（如 `floor(sqrt(index + 1))` 导致拉取 `limit=500` 与 `limit=3000` 算出不同成本锚）；必须使用成交量加权指数衰减记忆与 Kish 有效样本量 $N_{\text{eff}}(t) = \frac{(\sum w_i)^2}{\sum w_i^2}$，保证预热后左截断相对误差 $< 10^{-6}$ 且前缀追加零泄露。
2. **全域无奇点与半群闭合（Global Singularity Freedom）**：
   - 排查有理分式分母奇点（如旧版 Padé `(1+ω)²/(1-ω)²` 在高波崩盘 $\omega \ge 1$ 归零失明）；生产算子统一采用满足时间半群可加性且全域对数可逆的指数律 $r_T = e^{4\omega}z$（$\sigma_{\text{implied}} = \frac{\ln(r/z)}{4\sqrt{\tau}}$）。
3. **价格主动修复 vs 锚点漂移正交拆解（Moving-Anchor Mirage）**：
   - 对数偏离 $\tilde{x}_t = \ln(P_t/A_t) \to 0$ 不等于价格上涨！必须正交拆解 $\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}$ 与 $\Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}$，经 Hurwicz–Kendall 小样本纠偏后严格要求 $\kappa_{P,\text{adj}} > 0$ 且锚点未顺向坍塌，彻底拦截慢熊伪回归。
4. **单一方程生成元统一（Unified OU Generator）**：
   - 持仓周期与止盈/止损穿越概率必须由同一个带漂移离散 Ornstein–Uhlenbeck 生成元 $\mathcal{L}$ 在双吸收壁 $[S_{\text{stop}}, T_{\text{target}}]$ 上通过 Thomas 三对角算法联立求解（$\mathcal{L}u = 0, \mathcal{L}m = -1$），严禁周期用有漂移方程、穿越用无漂移随机游走的分裂建模。
5. **消除赢家诅咒与微结构诚实回测（Adverse Selection & Queue Reality）**：
   - 被动限价梯队严禁写死越跌越重权重（如 `[0.25, 0.35, 0.40]`）；必须按触档条件下的净边际期望 $e_j$（叠加 Funding-Memory 毒流惩罚）动态求解 $w_j^*$，对 $e_j \le 0$ 的破位档自动赋 $w_j^* = 0$。
   - 恒定风险仓位分母必须带 **Yang–Zhang 极差跳空底垫** $\max(\text{StopDistance},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2f_{\text{slippage}})$，封死缩量窄止损骗满仓漏洞。
   - 回测严禁“最低/最高价擦边即 100% 成交”与局部泰勒近似抵赖：零穿透擦边仅按队尾基准 $\phi_0 = 0.20$ 部分成交，随影线实质穿透深度升至 $1.0$，同根 K 线最坏路径先止损，跨界大跳跃用精确 Bregman 有限差分 $\Delta V_{\text{exact}}$ 计损。
6. **双物理账本诚实隔离与倒数对合多空对称（Ledger Realism & Reciprocal Symmetry）**：
   - 严格区分 `cex-perp-mm`（双边做市价差捕获 + 永续 8h 资金费率，严禁虚构链上 AMM 池费）与 `onchain-v3-hedged`（精确 $\Delta V_{\text{exact}}$ + 对冲 Taker/滑点/Gas）。
   - 在价格倒数变换 $P_t \mapsto P_0^2 / P_t$（反转费率符号）下，多空信号、梯队权重与净收益必须严格镜像对称。
7. **下尾压力非对称共振惩罚（Downside Tail Woodbury）**：
   - 跨标的截面轮动必须提取大跌压力帧（$>1\sigma_{\text{YZ}}$）的下尾半协方差因子载荷 $B^{\text{tail}}, F^{\text{tail}}$，在 $\mathcal{O}(Mk^2)$ 内对崩盘同步跳水的高 $\beta^-$ 标的降权。
