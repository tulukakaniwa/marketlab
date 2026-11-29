// @vitest-environment node
import { expect, it } from 'vitest'
import { runFullPaperSuite, runFullStudioSuite, withCdpEnvironment } from '../helpers/cdpSuites.mjs'
import { describeMilestone, probeM4StudioReady } from '../helpers/contractLoader.mjs'

const m4Ready = await probeM4StudioReady()
const M4_STUDIO_CONTRACTS = [
  { dirWithModules: 'src/infrastructure/webgl' },
  'src/domain/formula-research/formulaPrdCatalog.js',
  'src/domain/formula-research/formulaStudioQuery.js',
  { ready: m4Ready },
]

const M5_PAPER_CONTRACTS = [
  'public/paper/index.html',
  'public/paper/mathfin.html',
  'docs/paper/market-lab-mathfin-zh.md',
  'docs/paper/market-lab-mathfin.tex',
  'docs/paper/market-lab-arxiv-zh.md',
]

describeMilestone('M4', 'Tier 4: Three.js WebGL 3D Formula Studio CDP E2E', M4_STUDIO_CONTRACTS, () => {
  it('S5: lazy vendor-three, WebGL2 non-blank pixels, OrbitControls, GPU Raycaster, 3 scenes, Formula PRD polarity & playback', async () => {
    const studio = await withCdpEnvironment({}, ({ server, cdp, mock }) =>
      runFullStudioSuite(cdp, server.baseUrl, mock),
    )
    expect(studio.lazyChunk).toBe('ok')
    expect(studio.webgl2Colors).toBeGreaterThan(10)
    expect(studio.scenes).toBe(3)
    expect(studio.prdPolarity).toBe('ok')
  }, 120_000)
})

describeMilestone('M5', 'Tier 4: Dual-Edition arXiv v2 Paper CDP E2E', M5_PAPER_CONTRACTS, () => {
  it('S6: ?view=paper, /paper/index.html (Witty + Seven Plausible Lies), /paper/mathfin.html (MathFin) & 1-click Edition Switcher', async () => {
    const paper = await withCdpEnvironment({}, ({ server, cdp }) => runFullPaperSuite(cdp, server.baseUrl))
    expect(paper.wittyEdition).toBe('ok')
    expect(paper.mathfinEdition).toBe('ok')
    expect(paper.switcher).toBe('ok')
  }, 90_000)
})
