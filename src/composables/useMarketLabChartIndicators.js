import { computed } from 'vue'
import { queryMarketLabChartSeries } from '../domain/research-visualization/marketLabChartIndicators.js'

export function useMarketLabChartIndicators(source) {
  return computed(() =>
    queryMarketLabChartSeries({
      rows: source.activeRows ?? source.rows,
      formulaPath: source.formulaPath,
      costPath: source.costPath,
      strategyPath: source.chartStrategy?.strategyPath ?? [],
      overlays: source.chartOverlays ?? source.overlays,
      entryPrice: source.input?.entryPrice ?? source.entryPrice,
      position: source.graph?.position ?? source.position,
      replay: source.replay,
    }),
  )
}
