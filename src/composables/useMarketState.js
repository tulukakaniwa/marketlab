import { computed, isRef } from 'vue'
import { buildCostPath, buildMarketStatePath } from '../domain/market-data/cost.js'
import { buildFormulaPath } from '../domain/formula-research/path/formulaPath.js'

/**
 * 市场态计算层：滚动 VWAP 成本带、年化波动、ATR、动量、Δ 价格带等
 *
 * 二级缓存：rows → tdpy → marketStates
 * - 同一 rows 不同 tdpy 互不污染（修复 A3）
 * - 全局唯一 marketStates 来源，避免各组件重复计算市场路径
 *
 * @param {Ref<Array>} rows
 * @param {Ref<number>} cursor
 * @param {object} input  reactive，至少含 tradingDaysPerYear
 */
export function useMarketState(rows, cursor, input) {
  // WeakMap<rows, Map<cacheKey, states>>
  const marketStatePathCache = new WeakMap()

  function resolveHalfLife(currentInput) {
    const raw = Number(currentInput?.costHalfLifeBars ?? currentInput?.halfLifeBars)
    return Number.isFinite(raw) && raw > 0 ? raw : 16
  }

  function getMarketStatePath(r) {
    const currentInput = isRef(input) ? input.value : input
    const tdpy = Number(currentInput?.tradingDaysPerYear)
    if (!Number.isFinite(tdpy) || tdpy <= 0) return []
    const halfLifeBars = resolveHalfLife(currentInput)
    const cacheKey = `${tdpy}:${halfLifeBars}`
    let bucket = marketStatePathCache.get(r)
    if (!bucket) {
      bucket = new Map()
      marketStatePathCache.set(r, bucket)
    }
    if (!bucket.has(cacheKey)) {
      bucket.set(cacheKey, buildMarketStatePath(r, { tradingDaysPerYear: tdpy, barsPerYear: tdpy, halfLifeBars }))
    }
    return bucket.get(cacheKey)
  }

  const activeRows = computed(() => rows.value.slice(0, cursor.value + 1))
  const marketStateFull = computed(() => (rows.value.length ? getMarketStatePath(rows.value) : []))
  const marketStateActive = computed(() => (activeRows.value.length ? getMarketStatePath(activeRows.value) : []))
  const market = computed(() => marketStateActive.value.at(-1) ?? null)
  const costPath = computed(() => {
    const currentInput = isRef(input) ? input.value : input
    const tdpy = currentInput?.tradingDaysPerYear
    const halfLifeBars = resolveHalfLife(currentInput)
    return buildCostPath(activeRows.value, { halfLifeBars }, tdpy)
  })
  const formulaPath = computed(() => buildFormulaPath(activeRows.value, isRef(input) ? input.value : input))

  return { activeRows, marketStateFull, marketStateActive, market, costPath, formulaPath }
}
