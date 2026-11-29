# 交易决策纪律契约（Retail Decision Contract）

目标是**用结构门禁过滤亏损陷阱，用精炼事实呈现可复核结论**。

## 1. 四态独立原则（高分不等于可买）

- `dataState`：`ready` / `provisional` / `stale` / `invalid`。本地静态 CSV 缺少实时停复牌、除权与盘口，最新有效态固定为 `provisional`。
- `scoreStatus`：`diagnostic-high` / `diagnostic-medium` / `diagnostic-low`，仅作同档几何/偏离排序，不授予入场权限。
- `candidateStatus`：`需刷新数据` / `剔除` / `等待` / `观察`。仅当通过单调 AR(1)（$0 < \rho < 1$）与右侧止跌相位（`repair-start` / `mean-reverting`）时进入 `观察`；`low-compression` 必须保持 `等待`。
- `executionStatus`：静态环境仅限 `blocked` 或 `simulation-only`。

## 2. 面向用户的五问精简视图

1. **数据够新吗？**（`dataThrough`、K 线根数、`staleDays`、过滤条件）
2. **当前什么状态？**（`观察` / `等待` / `剔除` 与核心原因）
3. **核心依据是什么？**（成本折价、单调 AR 半衰期 $H$、右侧相位是否共振）
4. **哪里算错离场？**（`GetDelta` 下沿 / 止损线 / 成本斜率转负）
5. **下一步盯什么？**（次日开盘重算 $q/H$、第一目标 `costLow` 保本棘轮、或补齐盘前与账户输入）

## 3. 回放纪律与禁用误导词

- **T+1 与 `stop-first`**：收盘信号最早次日开盘成交；A 股当日不可卖出（`settlementLagSessions=1`），港股可当日检查；同 K 线止盈止损同时触及一律按保守止损优先（`stop-first-conservative-when-both-hit`）。
- **统计完整性**：回放汇报需同时包含笔数、胜率、均值、中位数、P10/最差单笔及费率假设。
- **禁用误导词**：严禁使用 `必涨`、`确定反转`、`无脑抄底`、`回归概率`、`做市商囤满`、`稳赚手续费`、`机构托底` 或未限定 `预期月化收益`。标准用语：`观察`、`等待`、`剔除`、`需刷新数据`、`结构目标`、`条件情景`、`失效线`。
