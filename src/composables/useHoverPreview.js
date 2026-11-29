import { computed, ref, watch } from 'vue'

/**
 * Hover 视图状态（独立于 cursor，仅用于指标面板预览）
 * cursor 是观察日期（计划锚点），hoverIndex 仅是鼠标当前所在的 bar，hover 不能改写计划。
 */
export function useHoverPreview({ rows, activeRows, market, marketStateActive, formulaPath, observationDate }) {
  const hoverIndex = ref(null)

  function setHoverIndex(index) {
    if (index === null || index === undefined) {
      hoverIndex.value = null
      return
    }
    const n = Number(index)
    const len = rows.value.length
    if (!Number.isFinite(n) || len === 0) {
      hoverIndex.value = null
      return
    }
    hoverIndex.value = Math.max(0, Math.min(len - 1, Math.round(n)))
  }

  watch(rows, () => {
    hoverIndex.value = null
  })

  const isHovering = computed(() => hoverIndex.value !== null)
  const hoverRow = computed(() => {
    const idx = hoverIndex.value
    if (idx === null) return null
    return activeRows.value[idx] ?? null
  })
  const hoverPrevRow = computed(() => {
    const idx = hoverIndex.value
    if (idx === null || idx <= 0) return null
    return activeRows.value[idx - 1] ?? null
  })
  const hoverDate = computed(() => hoverRow.value?.date ?? observationDate.value ?? '')
  const hoverMarket = computed(() => {
    const idx = hoverIndex.value
    if (idx === null) return market.value
    return marketStateActive.value[idx] ?? market.value
  })
  const hoverFormulaRow = computed(() => {
    const idx = hoverIndex.value
    if (idx === null) return formulaPath.value.at(-1) ?? null
    const date = hoverRow.value?.date
    if (!date) return null
    const path = formulaPath.value
    for (let pathIndex = path.length - 1; pathIndex >= 0; pathIndex -= 1) {
      if (path[pathIndex]?.date === date) return path[pathIndex]
    }
    return null
  })

  return {
    hoverIndex,
    setHoverIndex,
    isHovering,
    hoverRow,
    hoverPrevRow,
    hoverDate,
    hoverMarket,
    hoverFormulaRow,
  }
}
