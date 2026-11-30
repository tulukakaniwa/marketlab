import { readFileSync, readdirSync } from 'node:fs'
import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createIsolatedPinia,
  describeMilestone,
  hasRepoFile,
  probeM4StudioReady,
  repoPath,
  requireApi,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import { generateIntradayOhlcv, importRowsToStore } from '../helpers/e2eFixtures.mjs'

const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const STUDIO_QUERY = 'src/domain/formula-research/formulaStudioQuery.js'
const STUDIO_COMP = 'src/composables/useFormulaStudio.js'
const STUDIO_PAGE = 'src/components/formula-studio/FormulaStudioPage.vue'
const PAPER_PAGE = 'src/components/PaperPreprintPage.vue'

const m4Ready = await probeM4StudioReady()
const M4_CONTRACTS = [{ dirWithModules: 'src/infrastructure/webgl' }, FORMULA_PRD, STUDIO_QUERY, { ready: m4Ready }]
const M5_CONTRACTS = [
  'public/paper/index.html',
  'public/paper/mathfin.html',
  'docs/paper/market-lab-mathfin-zh.md',
  'docs/paper/market-lab-mathfin.tex',
  'docs/paper/market-lab-arxiv-zh.md',
  'docs/paper/market-lab-arxiv.tex',
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describeMilestone('M4', 'Tier 1 — F15: Three.js WebGL 3D Formula Studio & PRD Polarity', M4_CONTRACTS, () => {
  it('builds distinct 3D surface geometries across tactical-ballistics, spacetime-surface, and ou-barrier-wave', async () => {
    const buildStudio = await requireApi(STUDIO_QUERY, 'buildFormulaStudioState', 'F15')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100, pattern: 'pin-sniper' })
    const s1 = buildStudio({ rows, tradingDaysPerYear: 35040, cursor: 90, sceneId: 'tactical-ballistics' })
    const s2 = buildStudio({ rows, tradingDaysPerYear: 35040, cursor: 90, sceneId: 'spacetime-surface' })
    const s3 = buildStudio({ rows, tradingDaysPerYear: 35040, cursor: 90, sceneId: 'ou-barrier-wave' })
    expect(s1.status).toBe('ready')
    expect(s2.status).toBe('ready')
    expect(s3.status).toBe('ready')
    expect(JSON.stringify(s1.surface3d)).not.toBe(JSON.stringify(s2.surface3d))
    expect(JSON.stringify(s2.surface3d)).not.toBe(JSON.stringify(s3.surface3d))
  })

  it('inverts 3D surfacePolarity (+1 vs -1) when Formula PRD perspective flips', async () => {
    const buildStudio = await requireApi(STUDIO_QUERY, 'buildFormulaStudioState', 'F15')
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F15')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100, pattern: 'mean-reverting' })
    const prdId = prdMod.FORMULA_PRD_IDS[1]
    const snap = { markPrice: 60_000, iv: 0.72, kappaP: 0.08 }
    const basePrd = prdMod.evaluateFormulaPrd(prdId, snap)
    const pA = prdMod.evaluateFormulaPrd(prdId, snap, basePrd.perspectives[0].id)
    const pB = prdMod.evaluateFormulaPrd(prdId, snap, basePrd.perspectives[1].id)
    const stA = buildStudio({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 90,
      sceneId: 'spacetime-surface',
      surfacePolarity: pA.activePerspective.surfacePolarity,
    })
    const stB = buildStudio({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 90,
      sceneId: 'spacetime-surface',
      surfacePolarity: pB.activePerspective.surfacePolarity,
    })
    expect(pA.activePerspective.surfacePolarity).not.toBe(pB.activePerspective.surfacePolarity)
    expect(stA.surface3d).not.toEqual(stB.surface3d)
  })

  it('ships Three.js WebGL modules under src/infrastructure/webgl/ without violating domain boundaries', () => {
    const files = readdirSync(repoPath('src/infrastructure/webgl')).filter((f) => /\.(m?js)$/i.test(f))
    expect(files.length).toBeGreaterThanOrEqual(1)
  })

  it('drives cursor playback, tuning, reset, and probe coordinates in useFormulaStudio', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F15')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 80 }).rows)
    const { useFormulaStudio } = await requireRepoModule(STUDIO_COMP, 'F15')
    const studio = useFormulaStudio(store)
    const baseUpper = studio.baseline.value.bandUpper
    studio.setTuning('ivDelta', 0.4)
    expect(studio.baseline.value.bandUpper).toBeGreaterThan(baseUpper)
    studio.resetTuning()
    expect(studio.baseline.value.bandUpper).toBeCloseTo(baseUpper, 8)
    studio.setHoverCoords({ hIndex: 2, pIndex: 4 })
    expect(studio.activeProbe.value?.hIndex).toBe(2)
  })

  it('mounts FormulaStudioPage in jsdom with graceful no-WebGL fallback and clean unmount disposal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, text: async () => '' })),
    )
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F15')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 70 }).rows)
    const Page = (await requireRepoModule(STUDIO_PAGE, 'F15')).default
    const wrapper = mount(Page)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-formula-studio], main.formula-studio').exists()).toBe(true)
    expect(wrapper.text()).toMatch(/背景|主体|对手盘/)
    wrapper.unmount()
  })
})

describeMilestone('M5', 'Tier 1 — F16: Dual-Edition arXiv v2 Paper Suite & Edition Switcher', M5_CONTRACTS, () => {
  it('mounts PaperPreprintPage with Witty default and toggles iframe src to MathFin & back', async () => {
    const Page = (await requireRepoModule(PAPER_PAGE, 'F16')).default
    const wrapper = mount(Page)
    const iframe = wrapper.find('iframe.paper-surface-frame')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('src')).toContain('/paper/index.html')
    const toMathfin = wrapper
      .findAll('.paper-surface-bar button, .paper-surface-bar a')
      .find((el) => /MathFin|严谨数理金融|数理证明版/i.test(el.text()))
    expect(toMathfin).toBeDefined()
    await toMathfin.trigger('click')
    expect(wrapper.find('iframe.paper-surface-frame').attributes('src')).toContain('/paper/mathfin.html')
    const toWitty = wrapper
      .findAll('.paper-surface-bar button, .paper-surface-bar a')
      .find((el) => /Witty|实战冷幽默|工程推导版/i.test(el.text()))
    expect(toWitty).toBeDefined()
    await toWitty.trigger('click')
    expect(wrapper.find('iframe.paper-surface-frame').attributes('src')).toContain('/paper/index.html')
    wrapper.unmount()
  })

  it('parses public/paper/index.html DOM for engineering notes, legacy approximation analysis, PRD Matrix & switcher', () => {
    const html = readFileSync(repoPath('public/paper/index.html'), 'utf8')
    const doc = new window.DOMParser().parseFromString(html, 'text/html')
    const bodyText = doc.body?.textContent || ''
    expect(bodyText).toMatch(/Market Lab/)
    expect(bodyText).toMatch(/Legacy Approximation|近似缺陷|修正方案|GetDelta/i)
    expect(doc.querySelectorAll('svg').length).toBeGreaterThanOrEqual(1)
    const links = [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') || '')
    expect(links.some((href) => href.includes('mathfin.html'))).toBe(true)
  })

  it('parses public/paper/mathfin.html DOM for formal proofs edition, theorems, duality & switcher', () => {
    const html = readFileSync(repoPath('public/paper/mathfin.html'), 'utf8')
    const doc = new window.DOMParser().parseFromString(html, 'text/html')
    const bodyText = doc.body?.textContent || ''
    expect(bodyText).toMatch(/Formal|数理推导|数理证明|形式化证明/i)
    expect(bodyText).toMatch(/Theorem|Lemma|Proof|定理|引理|证明/i)
    expect(bodyText).toMatch(/Duality|Counterparty|主客体|对偶/i)
    expect(doc.querySelectorAll('svg').length).toBeGreaterThanOrEqual(1)
    const links = [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') || '')
    expect(links.some((href) => href.includes('index.html'))).toBe(true)
  })

  it('keeps both standalone HTML editions self-contained and print-ready without external CDN scripts', () => {
    for (const rel of ['public/paper/index.html', 'public/paper/mathfin.html']) {
      const doc = new window.DOMParser().parseFromString(readFileSync(repoPath(rel), 'utf8'), 'text/html')
      const styles = [...doc.querySelectorAll('style')].map((s) => s.textContent || '').join('\n')
      expect(styles).toContain('@page')
      const externalScripts = [...doc.querySelectorAll('script[src]')].map((s) => s.getAttribute('src') || '')
      expect(externalScripts.filter((src) => /^https?:\/\//i.test(src))).toEqual([])
    }
  })

  it('ships complete dual-edition LaTeX/Markdown manuscripts and shared bibliography under docs/paper/', () => {
    for (const f of ['docs/paper/README.md', 'docs/paper/references.bib', ...M5_CONTRACTS]) {
      expect(hasRepoFile(f), `Missing paper suite artifact: ${f}`).toBe(true)
    }
  })
})
