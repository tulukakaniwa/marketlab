import { describe, expect, it } from 'vitest'
import {
  FORMULA_PRD_IDS,
  FORMULA_PRD_SPECS,
  evaluateAllFormulaPrds,
  evaluateFormulaPrd,
} from '../formula-research/formulaPrdCatalog.js'
import { formulaStages } from '../formulas/registry.js'

const LAB_STORE_LIKE_SNAPSHOT = {
  market: {
    markPrice: 95,
    costAnchor: 100,
    yangZhangAnnualVol: 0.48,
    annualVol: 0.48,
    nEff: 24.5,
    barsPerYear: 365,
  },
  graph: {
    inputs: { entryPrice: 95, iv: 0.48, barsPerYear: 365 },
    deltaBands: { omega: 0.04, long: { low: 88, cost: 95, high: 103 } },
    orderLadderDiagnostics: { markBarrierPassage: { uTargetProb: 0.66, expectedBars: 9.5 } },
    plan: {
      primaryOrders: [
        { price: 95, weight: 0.5 },
        { price: 92, weight: 0.5 },
        { price: 89, weight: 0 },
      ],
    },
  },
  formulaPath: [
    {
      deltaCurvatureBleedPerBar: 0.00018,
      netCarry: 0.00032,
      fieldStates: {
        formulaHorizonSessions: {
          context: { meanReversion: { kappaPAdj: 0.08, muA: 0, halfLifeSessions: 8.6, anchorCollapseDetected: false } },
        },
      },
    },
  ],
  effectiveInput: { fundingRate: 0.0001 },
  woodburyDiagnostics: {
    status: 'ready',
    crashFrameCount: 4,
    tailBetaMap: { BTCUSDT: 1.0, CLONE: 1.5 },
    tailFactorVarianceShare: 0.62,
    penaltyAppliedSymbols: ['CLONE'],
  },
}

const STUDIO_SNAPSHOT = {
  baseline: {
    markPrice: 3000,
    anchorPrice: 3020,
    annualVol: 0.55,
    bandLower: 2910,
    bandUpper: 3110,
    bleedPerBar: 0.00025,
    halfLifeBars: 11,
  },
  activeFrame: {
    markPrice: 3000,
    anchorPrice: 3020,
    netCarryPerBar: 0.00038,
    bleedPerBar: 0.00025,
    ladder: {
      rungs: [
        { limitPrice: 3000, weight: 0.6 },
        { limitPrice: 2960, weight: 0.4 },
      ],
    },
  },
  surface3d: {
    deltaBand: { omega: 0.06, long: { low: 2910, high: 3110 } },
    curvatureAtMark: { bleedRatePerBar: 0.00025 },
  },
  woodbury: {
    status: 'ready',
    crashFrameCount: 2,
    tailFactorVarianceShare: 0.41,
    penaltyAppliedSymbols: ['SOLUSDT'],
  },
}

describe('formulaPrdCatalog (F13B)', () => {
  it('covers all 8 core v2 operators and safely evaluates empty/minimal snapshots', () => {
    expect(FORMULA_PRD_IDS).toHaveLength(8)
    expect(Object.keys(FORMULA_PRD_SPECS)).toEqual([...FORMULA_PRD_IDS])

    const emptyAll = evaluateAllFormulaPrds({})
    expect(emptyAll).toHaveLength(8)
    for (const prd of emptyAll) {
      expect(prd.background.length).toBeGreaterThan(15)
      expect(prd.designIntent.length).toBeGreaterThan(15)
      expect(prd.reflection.length).toBeGreaterThan(15)
      expect(prd.scenarios.whenToUse.length).toBeGreaterThan(5)
      expect(prd.scenarios.whenForbidden.length).toBeGreaterThan(5)
      expect(prd.scenarios.currentStatus).toBe('missing-input')
      expect(prd.counterparties.subject).toBeTruthy()
      expect(prd.counterparties.object).toBeTruthy()
      expect(prd.counterparties.valueTransfer).toBeTruthy()
      expect(prd.perspectives.length).toBeGreaterThanOrEqual(2)
      expect(prd.activePerspectiveId).toBe(prd.perspectives[0].id)
    }
    expect(formulaStages.length).toBeGreaterThanOrEqual(22)
    for (const stage of formulaStages) {
      expect(stage.rationale?.background?.length, `stage ${stage.id} missing background`).toBeGreaterThan(15)
      expect(stage.rationale?.designIntent?.length, `stage ${stage.id} missing designIntent`).toBeGreaterThan(15)
      expect(stage.rationale?.reflection?.length, `stage ${stage.id} missing reflection`).toBeGreaterThan(15)
    }
    expect(evaluateFormulaPrd('non-existent-id', {})).toBeNull()
  })

  it('supports labStore and FormulaStudio snapshots and flips liveEdge & surfacePolarity on perspective switch', () => {
    for (const snap of [LAB_STORE_LIKE_SNAPSHOT, STUDIO_SNAPSHOT]) {
      const prds = evaluateAllFormulaPrds(snap)
      expect(prds.map((p) => p.id)).toEqual([...FORMULA_PRD_IDS])

      for (const prd of prds) {
        const p0 = prd.perspectives[0]
        const p1 = prd.perspectives[1]
        const eval0 = evaluateFormulaPrd(prd.id, snap, p0.id)
        const eval1 = evaluateFormulaPrd(prd.id, snap, p1.id)
        expect(eval0.activePerspectiveId).toBe(p0.id)
        expect(eval1.activePerspectiveId).toBe(p1.id)
        expect(eval0.activePerspective.surfacePolarity).not.toBe(eval1.activePerspective.surfacePolarity)
        expect(eval0.activePerspective.tacticalVerdict).not.toBe(eval1.activePerspective.tacticalVerdict)
      }
    }

    // Verify exact convexity bleed flips liveEdge sign between Maker Short-Gamma and Taker Long-Gamma
    const bleedMaker = evaluateFormulaPrd('exact-convexity-bleed', LAB_STORE_LIKE_SNAPSHOT, 'maker-short-gamma')
    const bleedTaker = evaluateFormulaPrd('exact-convexity-bleed', LAB_STORE_LIKE_SNAPSHOT, 'taker-long-gamma')
    expect(bleedMaker.activePerspective.surfacePolarity).toBe(1)
    expect(bleedTaker.activePerspective.surfacePolarity).toBe(-1)
    expect(bleedMaker.activePerspective.pnlSign).toBe(-1)
    expect(bleedTaker.activePerspective.pnlSign).toBe(1)
    expect(bleedMaker.activePerspective.liveEdge).toBeCloseTo(0.00032 - 0.00018, 12)
    expect(bleedTaker.activePerspective.liveEdge).toBeCloseTo(0.00018 - 0.00032 * 0.25, 12)

    // Verify anchor-collapse blocks orthogonal-mean-reversion PRD
    const collapsed = evaluateFormulaPrd('orthogonal-mean-reversion', {
      kappaP: -0.02,
      anchorCollapseDetected: true,
    })
    expect(collapsed.scenarios.currentStatus).toBe('blocked')
  })
})
