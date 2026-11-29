// @vitest-environment node
import { expect, it } from 'vitest'
import { runFullWorkbenchSuite, withCdpEnvironment } from '../helpers/cdpSuites.mjs'
import { describeMilestone, probeM3AlignmentReady } from '../helpers/contractLoader.mjs'
import { runStandaloneWebGL2Probe } from '../helpers/pngPixelAssert.mjs'

const m3Ready = await probeM3AlignmentReady()
const M3_WORKBENCH_CONTRACTS = [
  'src/domain/market-data/invariantMarketState.js',
  'src/domain/strategy-planning/conditionalLadderOptimizer.js',
  'src/domain/formula-research/formulaPrdCatalog.js',
  'src/domain/research-visualization/intradayChartOverlays.js',
  { ready: m3Ready },
]

describeMilestone('M3', 'Tier 4: Live Chrome CDP Main Workbench v2 E2E', M3_WORKBENCH_CONTRACTS, () => {
  it('B1-B6: WebGL2 probe + live workbench timeframes, custom USDT, bidirectional HUD/w_j*, reanchor, Formula PRD, Woodbury rotation & offline fallback', async () => {
    const result = await withCdpEnvironment({}, async ({ server, cdp, mock }) => {
      const webgl2 = await runStandaloneWebGL2Probe(cdp)
      const workbench = await runFullWorkbenchSuite(cdp, server.baseUrl, mock)
      return { webgl2, workbench }
    })
    expect(result.webgl2.hasWebGL2).toBe(true)
    expect(result.webgl2.glError).toBe(0)
    expect(result.workbench.timeframesAndCustomPair).toBe('ok')
    expect(result.workbench.strategiesAndHud).toBe('ok')
    expect(result.workbench.formulaPrd).toBe('ok')
    expect(result.workbench.portfolioRotation).toBe('ok')
    expect(result.workbench.offlineFallback).toBe('ok')
  }, 120_000)
})
