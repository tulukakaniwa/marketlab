// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createPageWithGuards,
  ensureAppServer,
  installBinanceMockRoutes,
  launchHeadlessChrome,
} from '../helpers/playwrightHarness.mjs'

let server = null
let browser = null

beforeAll(async () => {
  server = await ensureAppServer()
  browser = await launchHeadlessChrome()
}, 60_000)

afterAll(async () => {
  if (browser) await browser.close()
  if (server) await server.close()
}, 30_000)

async function waitForWorkbenchReady(page) {
  await page.locator('.topbar').waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator('.main-chart-canvas canvas').first().waitFor({ state: 'visible', timeout: 20_000 })
  await page.waitForFunction(() => !document.querySelector('.vela-chart-loading'), null, { timeout: 20_000 })
}

describe('Tier 4: Real Chrome Browser UI E2E', () => {
  it('B1: workbench boots cleanly on BTCUSDT with zero runtime errors and renders TopBar + VelaChart canvas', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      await installBinanceMockRoutes(guard.page, { mode: 'live' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      const topbarText = await guard.page.locator('.topbar').innerText()
      expect(topbarText).toContain('BTCUSDT')
      const box = await guard.page.locator('.main-chart-canvas canvas').first().boundingBox()
      expect(box?.width).toBeGreaterThan(200)
      expect(box?.height).toBeGreaterThan(150)
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })

  it('B2: offline Binance outage falls back to public/data/ static sample with visible provenance badge', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      const mock = await installBinanceMockRoutes(guard.page, { mode: 'offline' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      const priceText = await guard.page.locator('.tb-price strong').innerText()
      expect(priceText).toMatch(/\d/)
      expect(mock.requests.length).toBeGreaterThan(0)

      const fallbackBadge = guard.page.locator('.topbar, .main-chart-chrome').getByText(/离线|兜底|fallback|static/i)
      await fallbackBadge.first().waitFor({ state: 'visible', timeout: 5_000 })
      guard.assertNoRuntimeErrors({ allowSimulatedOutageErrors: true })
    } finally {
      await guard.dispose()
    }
  })

  it('B3: TopBar timeframe switcher (5m/15m/1h/4h/1d), custom USDT pair, UTC session, refresh & auto-poll', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      const mock = await installBinanceMockRoutes(guard.page, { mode: 'live' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      const topbar = guard.page.locator('.topbar')
      for (const tf of ['5m', '15m', '1h', '4h', '1d']) {
        const beforeCount = mock.requests.length
        const tfBtn = topbar.getByRole('button', { name: new RegExp(`^${tf}$`, 'i') })
        await tfBtn.click({ timeout: 4_000 })
        await guard.page.waitForTimeout(200)
        expect(mock.requests.slice(beforeCount).some((r) => r.interval === tf)).toBe(true)
      }

      const pairInput = topbar.locator(
        'input[placeholder*="USDT" i], input[aria-label*="USDT" i], input[aria-label*="交易对" i]',
      )
      await pairInput.first().fill('DOGEUSDT', { timeout: 4_000 })
      await pairInput.first().press('Enter', { timeout: 4_000 })
      await guard.page.waitForTimeout(300)
      expect(mock.requests.some((r) => r.symbol === 'DOGEUSDT')).toBe(true)
      expect(await topbar.innerText()).toContain('DOGEUSDT')

      await topbar
        .getByText(/亚盘|欧盘|美盘|欧美重叠|Asia|Europe|Overlap/i)
        .first()
        .waitFor({ state: 'visible', timeout: 4_000 })

      const beforeRefresh = mock.requests.length
      await topbar
        .getByRole('button', { name: /刷新|refresh/i })
        .first()
        .click({ timeout: 4_000 })
      await guard.page.waitForTimeout(250)
      expect(mock.requests.length).toBeGreaterThan(beforeRefresh)

      const pollBtn = topbar.getByRole('button', { name: /轮询|自动|poll/i }).first()
      await pollBtn.waitFor({ state: 'visible', timeout: 4_000 })
      const pollBefore = await pollBtn.getAttribute('aria-pressed')
      await pollBtn.click({ timeout: 4_000 })
      await guard.page.waitForTimeout(150)
      const pollAfter = await pollBtn.getAttribute('aria-pressed')
      expect(pollAfter).not.toBeNull()
      expect(pollAfter).not.toBe(pollBefore)
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })

  it('B4: VelaChart intraday overlays (aria-pressed), provenance tags & 3 distinct intraday strategies + HUD', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      await installBinanceMockRoutes(guard.page, { mode: 'live' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      const toolbar = guard.page.getByRole('toolbar', { name: '图表显示工具' })
      for (const pattern of [
        /UTC\s*00|24h.*VWAP|Session\s*VWAP/i,
        /8h.*VWAP|资金费率锚/i,
        /GetDelta|价格带/i,
        /√P|限价梯队/i,
        /共振|Gamma|厚墙/i,
      ]) {
        const toggle = toolbar.getByRole('button', { name: pattern }).first()
        await toggle.waitFor({ state: 'visible', timeout: 4_000 })
        const beforePressed = await toggle.getAttribute('aria-pressed')
        await toggle.click({ timeout: 4_000 })
        const afterPressed = await toggle.getAttribute('aria-pressed')
        expect(['true', 'false']).toContain(afterPressed)
        expect(afterPressed).not.toBe(beforePressed)
      }

      const strategyBar = guard.page.getByRole('region', { name: '图表盈利策略控制台' })
      const hudSnapshots = []
      for (const pattern of [
        /插针狙击|intraday-pin-sniper/i,
        /压缩.*突破|时段压缩|session-squeeze-breakout/i,
        /收租.*趋势|二阶收租|intraday-lp-hybrid/i,
      ]) {
        const btn = strategyBar.getByRole('button', { name: pattern }).first()
        await btn.click({ timeout: 4_000 })
        await guard.page.waitForTimeout(200)
        expect(await btn.getAttribute('aria-pressed')).toBe('true')
        hudSnapshots.push(await strategyBar.locator('.csb-telemetry').innerText())
      }
      expect(new Set(hudSnapshots).size).toBe(3)

      const chromeText = await guard.page.locator('.main-chart-chrome').innerText()
      expect(chromeText).toMatch(/netCarry|Carry|流血|Curvature|穿越|FirstPassage|H_bars|内生周期/i)

      const provenanceText = (await guard.page.locator('.main-chart-chrome, .chart-strategy-bar').allInnerTexts()).join(
        ' ',
      )
      expect(provenanceText).toMatch(/research-only|proxy|来源|研究/i)
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })

  it('B5: click K-bar on VelaChart canvas reanchors observation / entryPrice and updates telemetry', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      await installBinanceMockRoutes(guard.page, { mode: 'live' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      const entryChip = guard.page.locator('.chart-status-bar .csb-chip').first()
      const telemetryStrip = guard.page.locator('.chart-telemetry-strip')
      const beforeEntry = await entryChip.innerText()
      const beforeTelemetry = await telemetryStrip.innerText()
      const chartBox = await guard.page.locator('.main-chart-canvas').boundingBox()
      expect(chartBox).not.toBeNull()

      await guard.page.mouse.click(chartBox.x + chartBox.width * 0.35, chartBox.y + chartBox.height * 0.5)
      await guard.page.waitForTimeout(300)
      const afterEntry = await entryChip.innerText()
      const afterTelemetry = await telemetryStrip.innerText()
      expect(afterEntry).not.toBe(beforeEntry)
      expect(afterTelemetry).not.toBe(beforeTelemetry)
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })

  it('B6: PortfolioRotationDialog modal switches to crypto intraday preset, slots (3/5/8), ladder & renders equity SVG', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      await installBinanceMockRoutes(guard.page, { mode: 'live' })
      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)

      await guard.page.locator('.topbar').getByRole('button', { name: '组合轮动' }).click()
      const dialog = guard.page.getByRole('dialog', { name: '跨市场多标的资金轮动引擎' })
      await dialog.waitFor({ state: 'visible', timeout: 10_000 })

      const intradayPresetBtn = dialog
        .locator('.pr-pill')
        .filter({ hasText: /日内|15m|1h/i })
        .first()
      await intradayPresetBtn.click({ timeout: 4_000 })
      await dialog.locator('.pr-kpi-grid').waitFor({ state: 'visible', timeout: 20_000 })

      for (const slotLabel of ['3仓', '5仓', '8仓']) {
        await dialog.getByRole('button', { name: slotLabel }).click({ timeout: 4_000 })
        await dialog.locator('.pr-kpi-grid').waitFor({ state: 'visible', timeout: 15_000 })
      }
      await dialog.locator('.pr-ladder-btn').click()
      await dialog.locator('.pr-chart-card svg path').first().waitFor({ state: 'visible', timeout: 15_000 })
      const tradeRows = await dialog.locator('.pr-table tbody tr').count()
      expect(tradeRows).toBeGreaterThan(0)
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })

  it('B7: 3D Formula Studio lazy chunk, real labStore binding, 3D drag/zoom/probe, playback & reset', async () => {
    const guard = await createPageWithGuards(browser)
    try {
      const mock = await installBinanceMockRoutes(guard.page, { mode: 'live' })
      const loadedAssets = []
      guard.page.on('response', (res) => {
        if (res.url().includes('.js') || res.url().includes('FormulaStudio')) loadedAssets.push(res.url())
      })

      await guard.page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' })
      await waitForWorkbenchReady(guard.page)
      expect(loadedAssets.some((u) => /FormulaStudio/i.test(u))).toBe(false)

      await guard.page
        .locator('.topbar')
        .getByRole('button', { name: /3D\s*公式沙盘/i })
        .click({ timeout: 4_000 })
      await guard.page.waitForURL(/\?.*view=formula-studio/, { timeout: 10_000 })

      const studioCanvas = guard.page.locator('canvas').first()
      await studioCanvas.waitFor({ state: 'visible', timeout: 15_000 })
      const box = await studioCanvas.boundingBox()
      expect(box?.width).toBeGreaterThan(200)
      expect(box?.height).toBeGreaterThan(150)

      // (a) R7.1 symbol/interval change in Studio re-drives live 3D baseline readout
      const studioRoot = guard.page.locator('main, [data-formula-studio], .formula-studio').first()
      const baselineBeforeSwitch = await studioRoot.innerText()
      const reqBeforeSwitch = mock.requests.length
      await studioRoot.getByRole('button', { name: /^1h$/i }).first().click({ timeout: 4_000 })
      await guard.page.waitForTimeout(250)
      expect(mock.requests.slice(reqBeforeSwitch).some((r) => r.interval === '1h')).toBe(true)
      const baselineAfterSwitch = await studioRoot.innerText()
      expect(baselineAfterSwitch).not.toBe(baselineBeforeSwitch)

      // (b) 3D pointer drag rotation, wheel zoom & hover probe readout
      const beforeProbeText = await studioRoot.innerText()
      await guard.page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5)
      await guard.page.mouse.down()
      await guard.page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.4, { steps: 6 })
      await guard.page.mouse.up()
      await guard.page.mouse.wheel(0, -120)
      await guard.page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.45)
      await guard.page.waitForTimeout(150)
      const afterProbeText = await studioRoot.innerText()
      expect(afterProbeText).not.toBe(beforeProbeText)
      expect(afterProbeText).toMatch(/GetDelta[\s\S]*\d/)
      expect(afterProbeText).toMatch(/V\(P\)[\s\S]*\d/)
      expect(afterProbeText).toMatch(/V''\(P\)[\s\S]*-\d/)

      // (c) Bar-by-bar playback advances active bar index & renders AR(1) q=0.68 vs q->1, √P & UTC/strategy
      const beforeStepText = await studioRoot.innerText()
      await studioRoot
        .getByRole('button', { name: /单步|Step/i })
        .first()
        .click({ timeout: 4_000 })
      await guard.page.waitForTimeout(150)
      const afterStepText = await studioRoot.innerText()
      expect(afterStepText).not.toBe(beforeStepText)
      expect(afterStepText).toMatch(/0\.68/)
      expect(afterStepText).toMatch(/√P|FirstPassage|首次穿越/i)
      expect(afterStepText).toMatch(/UTC|LP|突破|插针/i)

      // (d) Parameter delta slider updates live values & one-click reset restores exact pre-tune baseline
      const preTuneText = await studioRoot.innerText()
      const slider = studioRoot.locator('input[type="range"]').first()
      await slider.waitFor({ state: 'visible', timeout: 5_000 })
      await slider.fill('0.9')
      await guard.page.waitForTimeout(150)
      const tunedText = await studioRoot.innerText()
      expect(tunedText).not.toBe(preTuneText)

      await studioRoot
        .getByRole('button', { name: /重置|恢复实时|Reset/i })
        .first()
        .click({ timeout: 4_000 })
      await guard.page.waitForTimeout(150)
      const resetText = await studioRoot.innerText()
      expect(resetText).toBe(preTuneText)

      await guard.page.goto(`${server.baseUrl}?view=formula-studio`, { waitUntil: 'domcontentloaded' })
      await guard.page.locator('canvas').first().waitFor({ state: 'visible', timeout: 15_000 })
      guard.assertNoRuntimeErrors()
    } finally {
      await guard.dispose()
    }
  })
})
