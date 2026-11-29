import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { pathToFileURL } from 'node:url'
import { REPO_ROOT } from './contractLoader.mjs'
import { buildBinancePerpPayload, buildBinanceSpotKlinesPayload, generateIntradayOhlcv } from './e2eFixtures.mjs'

const CACHED_PLAYWRIGHT_PATH = '/Users/wangxuanzhe/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'
const CHROME_BINARY_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DEFAULT_BASE_URL = 'http://localhost:5173/'

const INTERVAL_MINUTES = Object.freeze({
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
})

export async function resolvePlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    existsSync(CACHED_PLAYWRIGHT_PATH) ? CACHED_PLAYWRIGHT_PATH : null,
    'playwright',
    'playwright-core',
  ].filter(Boolean)

  const errors = []
  for (const candidate of candidates) {
    try {
      const specifier = candidate.startsWith('/') ? pathToFileURL(candidate).href : candidate
      const mod = await import(/* @vite-ignore */ specifier)
      const resolved = mod?.default ?? mod
      if (resolved?.chromium) return resolved
    } catch (err) {
      errors.push(`${candidate}: ${err?.message ?? String(err)}`)
    }
  }
  throw new Error(`Unable to resolve Playwright module. Tried:\n${errors.join('\n')}`)
}

export async function launchHeadlessChrome({ angle = process.env.E2E_WEBGL_ANGLE || 'swiftshader' } = {}) {
  const pw = await resolvePlaywright()
  const webglArgs =
    process.env.E2E_WEBGL === 'off'
      ? ['--no-sandbox', '--disable-gpu']
      : ['--no-sandbox', '--enable-webgl', '--use-gl=angle', `--use-angle=${angle}`, '--ignore-gpu-blocklist']
  const launchOptions = {
    headless: true,
    args: webglArgs,
  }
  const binary = process.env.CHROME_PATH || (existsSync(CHROME_BINARY_PATH) ? CHROME_BINARY_PATH : null)
  if (binary) {
    launchOptions.executablePath = binary
  }
  return pw.chromium.launch(launchOptions)
}

async function probeUrl(url, timeoutMs = 1200) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    return res.ok
  } catch {
    return false
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      server.close((err) => (err ? reject(err) : resolve(port)))
    })
  })
}

async function waitForHttp200(url, child, logs, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite server exited prematurely (${child.exitCode}):\n${logs.join('')}`)
    }
    if (await probeUrl(url, 800)) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for Vite server at ${url}:\n${logs.join('')}`)
}

export async function ensureAppServer() {
  const targetUrl = process.env.E2E_BASE_URL || DEFAULT_BASE_URL
  if (await probeUrl(targetUrl, 1200)) {
    return {
      baseUrl: targetUrl.endsWith('/') ? targetUrl : `${targetUrl}/`,
      managed: false,
      close: async () => {},
    }
  }

  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}/`
  const logs = []
  const child = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  child.stdout?.on('data', (chunk) => logs.push(String(chunk)))
  child.stderr?.on('data', (chunk) => logs.push(String(chunk)))

  try {
    await waitForHttp200(baseUrl, child, logs)
  } catch (err) {
    await stopChildProcess(child)
    throw err
  }

  return {
    baseUrl,
    managed: true,
    close: () => stopChildProcess(child),
  }
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
      resolve()
    }, 3000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export async function createPageWithGuards(browser, { viewport = { width: 1440, height: 920 } } = {}) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  const consoleErrors = []
  const pageErrors = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err?.message ?? String(err))
  })

  function assertNoRuntimeErrors({ allowSimulatedOutageErrors = false } = {}) {
    const filteredConsole = allowSimulatedOutageErrors
      ? consoleErrors.filter(
          (text) => !/Failed to load resource|ERR_FAILED|503|Service Unavailable|binance/i.test(text),
        )
      : consoleErrors
    if (pageErrors.length > 0 || filteredConsole.length > 0) {
      throw new Error(
        `Browser runtime errors detected.\npageErrors: ${JSON.stringify(pageErrors)}\nconsoleErrors: ${JSON.stringify(filteredConsole)}`,
      )
    }
  }

  async function dispose() {
    await context.close()
  }

  return { context, page, consoleErrors, pageErrors, assertNoRuntimeErrors, dispose }
}

function symbolSeedPrice(symbol) {
  if (symbol.startsWith('BTC')) return 64_000
  if (symbol.startsWith('ETH')) return 3_200
  if (symbol.startsWith('SOL')) return 145
  let hash = 0
  for (let i = 0; i < symbol.length; i += 1) hash = (hash * 31 + symbol.charCodeAt(i)) % 900
  return 10 + hash * 0.25
}

export async function installBinanceMockRoutes(page, { mode = 'live' } = {}) {
  const requests = []

  const handler = async (route) => {
    const reqUrl = new URL(route.request().url())
    const symbol = (reqUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase()
    const interval = reqUrl.searchParams.get('interval') || '15m'
    const limit = Math.min(300, Math.max(40, Number(reqUrl.searchParams.get('limit')) || 120))
    requests.push({ host: reqUrl.host, pathname: reqUrl.pathname, symbol, interval, limit })

    if (mode === 'offline') {
      await route.abort('failed')
      return
    }

    const intervalMinutes = INTERVAL_MINUTES[interval] ?? 15
    const stepMs = intervalMinutes * 60_000
    const { rows } = generateIntradayOhlcv({
      symbol,
      intervalMinutes,
      count: limit,
      basePrice: symbolSeedPrice(symbol),
      pattern: 'pin-sniper',
    })

    if (reqUrl.host.includes('data-api.binance.vision')) {
      const body = JSON.stringify(buildBinanceSpotKlinesPayload(rows, stepMs))
      await route.fulfill({ status: 200, contentType: 'application/json', body })
      return
    }

    const perp = buildBinancePerpPayload({ symbol, rows, stepMs })
    if (reqUrl.pathname.includes('premiumIndex')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(perp.premiumIndex) })
      return
    }
    if (reqUrl.pathname.includes('fundingRate')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(perp.fundingRate) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(perp.klines) })
  }

  await page.route('**/*data-api.binance.vision*/**', handler)
  await page.route('**/*fapi.binance.com*/**', handler)

  return { requests }
}
