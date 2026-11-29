import { installBinanceCdpMock } from './binanceCdpMock.mjs'
import { launchChromeCdp } from './chromeCdpClient.mjs'
import { runFullPaperSuite, runFullStudioSuite, runSmokeStudioAndPaperCheck } from './cdpStudioPaperSuite.mjs'
import { runFullWorkbenchSuite, runSmokeWorkbenchCheck } from './cdpWorkbenchSuite.mjs'
import { runStandaloneWebGL2Probe } from './pngPixelAssert.mjs'
import { ensureViteServer } from './viteServerHarness.mjs'

export { runFullPaperSuite, runFullStudioSuite, runFullWorkbenchSuite }

export async function withCdpEnvironment({ url, angle } = {}, fn) {
  let server = null
  let cdp = null
  let mock = null
  try {
    server = await ensureViteServer(url)
    cdp = await launchChromeCdp({ angle })
    mock = await installBinanceCdpMock(cdp, { mode: 'live' })
    return await fn({ server, cdp, mock })
  } finally {
    try {
      await mock?.dispose()
    } finally {
      try {
        await cdp?.close()
      } finally {
        await server?.close()
      }
    }
  }
}

export async function runSmokeSuite({ url, angle } = {}) {
  return withCdpEnvironment({ url, angle }, async ({ server, cdp, mock }) => {
    const webgl2Probe = await runStandaloneWebGL2Probe(cdp)
    const workbench = await runSmokeWorkbenchCheck(cdp, server.baseUrl, mock)
    const studioAndPaper = await runSmokeStudioAndPaperCheck(cdp, server.baseUrl, mock)
    return {
      ok: true,
      phase: 'smoke',
      baseUrl: server.baseUrl,
      checks: { webgl2Probe, workbench, studioAndPaper },
    }
  })
}

export async function runFullSuite({ url, angle } = {}) {
  const sharedServer = await ensureViteServer(url)
  try {
    const wb = await withCdpEnvironment({ url: sharedServer.baseUrl, angle }, async ({ server, cdp, mock }) => {
      const webgl2Probe = await runStandaloneWebGL2Probe(cdp)
      const workbench = await runFullWorkbenchSuite(cdp, server.baseUrl, mock)
      return { webgl2Probe, workbench }
    })
    const studio = await withCdpEnvironment({ url: sharedServer.baseUrl, angle }, ({ server, cdp, mock }) =>
      runFullStudioSuite(cdp, server.baseUrl, mock),
    )
    const paper = await withCdpEnvironment({ url: sharedServer.baseUrl, angle }, ({ server, cdp }) =>
      runFullPaperSuite(cdp, server.baseUrl),
    )
    return {
      ok: true,
      phase: 'full',
      baseUrl: sharedServer.baseUrl,
      checks: { ...wb, studio, paper },
    }
  } finally {
    await sharedServer?.close()
  }
}
