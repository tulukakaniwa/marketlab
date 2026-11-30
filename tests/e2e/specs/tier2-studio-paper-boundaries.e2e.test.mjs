import { readFileSync } from 'node:fs'
import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createIsolatedPinia,
  describeMilestone,
  probeM3AlignmentReady,
  probeM4StudioReady,
  repoPath,
  requireApi,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import { generateIntradayOhlcv, importRowsToStore } from '../helpers/e2eFixtures.mjs'

const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const COND_LADDER = 'src/domain/strategy-planning/conditionalLadderOptimizer.js'
const TAIL_WOODBURY = 'src/domain/formulas/tailWoodburyPrecision.js'
const STUDIO_QUERY = 'src/domain/formula-research/formulaStudioQuery.js'
const STUDIO_COMP = 'src/composables/useFormulaStudio.js'
const PAPER_PAGE = 'src/components/PaperPreprintPage.vue'

const M2_CONTRACTS = [COND_LADDER, TAIL_WOODBURY, FORMULA_PRD]
const m3Ready = await probeM3AlignmentReady()
const M3_CONTRACTS = [...M2_CONTRACTS, { ready: m3Ready }]
const m4Ready = await probeM4StudioReady()
const M4_CONTRACTS = [{ dirWithModules: 'src/infrastructure/webgl' }, FORMULA_PRD, STUDIO_QUERY, { ready: m4Ready }]
const M5_CONTRACTS = ['public/paper/index.html', 'public/paper/mathfin.html']

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describeMilestone('M2', 'Tier 2 — F13B Boundaries: Formula PRD Fallback & Null Snapshot Guards', M2_CONTRACTS, () => {
  it('handles missing/null market snapshot fields and unknown perspectiveId without NaN throws', async () => {
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F13B-B1')
    const firstId = prdMod.FORMULA_PRD_IDS[0]
    const out = prdMod.evaluateFormulaPrd(
      firstId,
      { markPrice: null, anchorPrice: null, iv: 0, kappaP: -0.05, fundingRate: null },
      'non-existent-perspective',
    )
    expect(out.id).toBe(firstId)
    expect(out.activePerspective).toBeDefined()
    expect(out.scenarios?.currentStatus).toBeTruthy()
  })

  it('handles extreme positive vs negative funding regimes cleanly across all 8 Formula PRDs', async () => {
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F13B-B2')
    const bull = prdMod.evaluateAllFormulaPrds({
      markPrice: 60_000,
      anchorPrice: 58_000,
      iv: 1.8,
      kappaP: 0.05,
      fundingRate: 0.005,
      ledgerMode: 'cex-perp-mm',
    })
    const bear = prdMod.evaluateAllFormulaPrds({
      markPrice: 56_000,
      anchorPrice: 60_000,
      iv: 2.2,
      kappaP: -0.02,
      fundingRate: -0.005,
      ledgerMode: 'onchain-v3-hedged',
    })
    expect(Object.keys(bull).length).toBeGreaterThanOrEqual(8)
    expect(Object.keys(bear).length).toBeGreaterThanOrEqual(8)
  })
})

describeMilestone('M3', 'Tier 2 — F14 Boundaries: Overlays Toggles & Unclamped Extreme Vol Path', M3_CONTRACTS, () => {
  it('respects overlay hide flags and empty inputs in buildIntradayChartOverlays', async () => {
    const ovMod = await requireRepoModule('src/domain/research-visualization/intradayChartOverlays.js', 'F14-B3')
    const empty = ovMod.buildIntradayChartOverlays({ rows: [] })
    expect(empty.makerRungs).toEqual([])
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 20 })
    const hidden = ovMod.buildIntradayChartOverlays({
      rows,
      chartStrategy: {
        latestSignal: {
          side: 'buy',
          rungs: [
            { limitPrice: 59_000, weight: 0.5 },
            { limitPrice: 58_500, weight: 0.5 },
          ],
        },
      },
      overlays: { makerLadder: false, sessionVwap: false, funding8hVwap: false, resonanceOverlay: false },
    })
    expect(hidden.makerRungs).toEqual([])
    expect(hidden.utc24hVwap).toEqual([])
    expect(hidden.resonanceZone).toBeNull()
  })

  it('keeps buildFormulaPath finite with < 2 rows guard and high-volatility exponential bands', async () => {
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'F14-B4')
    expect(pathMod.buildFormulaPath([], { tradingDaysPerYear: 35040 })).toEqual([])
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 60, pattern: 'damped-reversion' })
    const extreme = pathMod.buildFormulaPath(rows, { tradingDaysPerYear: 35040, pathUsesScenarioInputs: true, iv: 25 })
    expect(extreme.length).toBe(60)
    const readyPts = extreme.filter((p) => Number.isFinite(p.deltaUpper))
    for (const pt of readyPts) expect(pt.deltaLower).toBeLessThan(pt.deltaUpper)
  })
})

describeMilestone(
  'M4',
  'Tier 2 — F15 Boundaries: Studio Insufficient Rows, Cursor Clamping & Extreme Tuning',
  M4_CONTRACTS,
  () => {
    it('returns insufficient status cleanly for < 5 rows and clamps out-of-range studio cursors', async () => {
      const buildStudio = await requireApi(STUDIO_QUERY, 'buildFormulaStudioState', 'F15-B1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 40 })
      expect(buildStudio({ rows: rows.slice(0, 3), tradingDaysPerYear: 35040 }).status).toBe('insufficient')
      expect(buildStudio({ rows, tradingDaysPerYear: 35040, cursor: -99 }).activeBarIndex).toBe(0)
      expect(buildStudio({ rows, tradingDaysPerYear: 35040, cursor: 99_999 }).activeBarIndex).toBe(39)
    })

    it('survives extreme ivDelta=+10 without Padé blowup and clamps speed bounds in useFormulaStudio', async () => {
      createIsolatedPinia()
      const store = (await requireRepoModule('src/stores/labStore.js', 'F15-B2')).useLabStore()
      await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 50 }).rows)
      const { useFormulaStudio } = await requireRepoModule(STUDIO_COMP, 'F15-B2')
      const studio = useFormulaStudio(store)
      studio.setTuning('ivDelta', 10)
      expect(Number.isFinite(studio.baseline.value.bandUpper)).toBe(true)
      studio.setSpeed(0)
      expect(studio.speed.value).toBeGreaterThanOrEqual(1)
      studio.setSpeed(999)
      expect(studio.speed.value).toBeLessThanOrEqual(20)
    })
  },
)

describeMilestone(
  'M5',
  'Tier 2 — F16 Boundaries: Dual-Edition Paper DOM Integrity & Switcher Safety',
  M5_CONTRACTS,
  () => {
    it('verifies unique section element IDs and non-empty headings across both paper HTML documents', () => {
      for (const rel of M5_CONTRACTS) {
        const doc = new window.DOMParser().parseFromString(readFileSync(repoPath(rel), 'utf8'), 'text/html')
        expect(doc.querySelectorAll('h1, h2').length).toBeGreaterThanOrEqual(4)
        const ids = [...doc.querySelectorAll('[id]')].map((el) => el.getAttribute('id'))
        expect(new Set(ids).size).toBe(ids.length)
      }
    })

    it('guards PaperPreprintPage unmount and repeated edition switching cleanly', async () => {
      const Page = (await requireRepoModule(PAPER_PAGE, 'F16-B2')).default
      const wrapper = mount(Page)
      const btns = wrapper.findAll('.paper-surface-bar button, .paper-surface-bar a')
      const mathfinBtn = btns.find((el) => /MathFin|严谨数理金融|数理证明版/i.test(el.text()))
      await mathfinBtn.trigger('click')
      await mathfinBtn.trigger('click')
      expect(wrapper.find('iframe.paper-surface-frame').attributes('src')).toContain('/paper/mathfin.html')
      wrapper.unmount()
    })
  },
)
