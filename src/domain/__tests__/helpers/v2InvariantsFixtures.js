export function createPrng(seed = 1337) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return (state + 0.5) / 4294967296
  }
}

export function normalSample(rng) {
  const u1 = Math.max(1e-12, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export function relErr(a, b) {
  return Math.abs(a - b) / Math.max(1e-12, Math.abs(b))
}

export function mirrorSeries(rows, p0 = rows[0].close) {
  return rows.map((row) => {
    const c = (p0 * p0) / row.close
    const o = (p0 * p0) / row.open
    const h = (p0 * p0) / row.low
    const l = (p0 * p0) / row.high
    return {
      ...row,
      open: o,
      high: h,
      low: l,
      close: c,
    }
  })
}

export function makeBuyAndMirrorOrderPlanFixtures() {
  const buyMarket = {
    rows: 120,
    markPrice: 90,
    costAnchor: 100,
    costRecent: 100,
    costLow: 95,
    costHigh: 105,
    costDistance: -0.1,
    annualVol: 0.4,
    atrPercent: 0.02,
    yangZhangSigmaBar: 0.02,
    momentumFast: 0.03,
    momentumSlow: 0.01,
    costSlopeRecent: 0,
  }
  const sellMarket = {
    rows: 120,
    markPrice: 110,
    costAnchor: 100,
    costRecent: 100,
    costLow: 95,
    costHigh: 105,
    costDistance: 0.1,
    annualVol: 0.4,
    atrPercent: 0.02,
    yangZhangSigmaBar: 0.02,
    momentumFast: -0.03,
    momentumSlow: -0.01,
    costSlopeRecent: 0,
  }
  const buyInput = {
    entryPrice: 90,
    formulaHorizonSessions: 13,
    formulaHorizonState: {
      context: {
        mode: 'formula-derived',
        side: 'long',
        cycleStartPrice: 90,
        anchorPrice: 100,
        targetPrice: 95,
        targetSource: 'adaptive-cost-lower',
        halfLifeSessions: 13,
        availableAt: 'test:close',
        executionAuthority: 'none',
      },
    },
    iv: 0.4,
    deltaSlope: 0.3,
    exitTargetReturn: 0,
    capital: 10000,
    baseNotional: 0,
    strategyProfile: 'balanced',
    tradingDaysPerYear: 252,
    dynamicHoldingGate: {
      status: '观察',
      candidateStatus: '观察',
      phase: 'repair-start',
      blockedReasons: [],
      executionAuthority: 'none',
    },
  }
  const sellInput = {
    ...buyInput,
    entryPrice: sellMarket.markPrice,
    formulaHorizonState: {
      context: {
        mode: 'formula-derived',
        side: 'short',
        cycleStartPrice: sellMarket.markPrice,
        anchorPrice: 100,
        targetPrice: sellMarket.costHigh,
        targetSource: 'adaptive-cost-upper',
        halfLifeSessions: 13,
        availableAt: 'test:close',
        executionAuthority: 'none',
      },
    },
  }
  return { buyMarket, sellMarket, buyInput, sellInput }
}
