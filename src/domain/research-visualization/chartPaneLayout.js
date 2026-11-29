export function resolveChartOverlayPlan({ overlays, formulaPath, strategyPath = [] }) {
  const priceBands = overlayOn(overlays, 'priceBands')
  const lpBand = priceBands && overlays?.lpBand === true
  const greeks =
    overlayOn(overlays, 'greeksPane') &&
    hasPathData(formulaPath, ['optionDelta', 'optionGamma', 'optionThetaPerSession'])
  const lp =
    overlayOn(overlays, 'lpPane') &&
    hasPathData(formulaPath, ['lpNormalizedDelta', 'lpValue', 'lpRealDivergence', 'capitalEfficiency'])
  const lpPoolCoverage = lp && hasPathData(formulaPath, ['lpPoolTurnover24h', 'lpPoolTopReserveShare'])
  const carry = overlayOn(overlays, 'carryPane') && hasPathData(formulaPath, ['cumulativeFundingProxy', 'netCarry'])
  const panes = buildPaneLayout({
    volume: overlayOn(overlays, 'volume'),
    greeks,
    lp,
    carry,
    equity: overlayOn(overlays, 'equityPane'),
  })
  return {
    price: {
      costBand: priceBands && overlayOn(overlays, 'costBand'),
      deltaBand:
        priceBands && overlayOn(overlays, 'volBand') && hasAllPathData(formulaPath, ['deltaUpper', 'deltaLower']),
      lpBand,
      lpRealPrice: lpBand && hasPathData(formulaPath, ['lpRealPrice']),
      entryLine: overlayOn(overlays, 'entryLine'),
      strategyOverlay: hasPathData(strategyPath, ['strategyStop', 'strategyTarget']),
      currentLine: true,
    },
    panes,
    paneOn: {
      volume: panes.volume !== undefined,
      greeks,
      lp,
      lpPoolCoverage,
      carry,
      equity: panes.equity !== undefined,
    },
    markers: {
      execution: overlayOn(overlays, 'executionMarkers'),
      replay: overlayOn(overlays, 'executionMarkers') && overlayOn(overlays, 'replayMarkers'),
      replayLabels: overlayOn(overlays, 'replayMarkerLabels'),
      currentDecision: overlayOn(overlays, 'executionMarkers') && overlayOn(overlays, 'currentDecision'),
      research: overlayOn(overlays, 'researchMarkers'),
    },
  }
}

export function buildPaneLayout({ volume, greeks, lp, carry, equity }) {
  const layout = { main: 0 }
  let next = 1
  if (volume) layout.volume = next++
  if (greeks) layout.greeks = next++
  if (lp) layout.lp = next++
  if (carry) layout.carry = next++
  if (equity) layout.equity = next
  return layout
}

export function hasPathData(formulaPath, fields) {
  return fields.some((field) => formulaPath.some((row) => Number.isFinite(row?.[field])))
}

function hasAllPathData(formulaPath, fields) {
  return fields.every((field) => formulaPath.some((row) => Number.isFinite(row?.[field])))
}

function overlayOn(overlays, key) {
  return overlays?.[key] !== false
}
