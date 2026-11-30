import {
  assert,
  clickActionByText,
  findActionCenter,
  getInnerText,
  sleep,
  waitForWorkbenchReady,
} from './cdpDomUtils.mjs'

async function getJoinedInnerText(cdp, selector) {
  const txt = await cdp.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)]
    return els.map((el) => el.innerText || el.textContent || '').join('\n')
  }, selector)
  return String(txt || '')
}

export async function runSmokeWorkbenchCheck(cdp, baseUrl, mock) {
  mock.setMode('live')
  mock.clearRequests()
  cdp.clearErrors()
  await cdp.navigate(baseUrl)
  await waitForWorkbenchReady(cdp)
  const topbarText = await getInnerText(cdp, '.topbar')
  assert(topbarText.includes('BTCUSDT'), `Expected BTCUSDT in .topbar, got: ${topbarText.slice(0, 120)}`)
  const canvasBox = await cdp.getBoundingBox('.main-chart-canvas canvas')
  assert(canvasBox && canvasBox.width > 200 && canvasBox.height > 150, 'Main chart canvas bounding box too small')
  cdp.assertNoRuntimeErrors()
  return { symbol: 'BTCUSDT', canvasWidth: canvasBox.width, canvasHeight: canvasBox.height }
}

export async function runFullWorkbenchSuite(cdp, baseUrl, mock) {
  const details = {}

  // 1. Live boot + timeframes (5m/15m/1h/4h/1d) + custom USDT pair + refresh/auto-poll
  mock.setMode('live')
  mock.clearRequests()
  cdp.clearErrors()
  await cdp.navigate(baseUrl)
  await waitForWorkbenchReady(cdp)
  for (const tf of ['5m', '15m', '1h', '4h', '1d']) {
    const before = mock.requests.length
    await clickActionByText(cdp, '.topbar', new RegExp(`^${tf}$`, 'i'))
    await sleep(220)
    assert(
      mock.requests.slice(before).some((r) => r.interval === tf),
      `Timeframe ${tf} did not trigger Binance request`,
    )
  }
  await cdp.fillSelector('.tb-pair-input, input[aria-label*="USDT" i], input[placeholder*="USDT" i]', 'PEPEUSDT')
  await cdp.pressKey('Enter')
  await sleep(300)
  assert(
    mock.requests.some((r) => r.symbol === 'PEPEUSDT'),
    'Custom pair PEPEUSDT did not trigger Binance fetch',
  )
  assert((await getInnerText(cdp, '.topbar')).includes('PEPEUSDT'), 'TopBar did not update to PEPEUSDT')
  await clickActionByText(cdp, '.topbar', /^BTCUSDT$/i, { selector: 'option, button' }).catch(() => {})
  await cdp.fillSelector('.tb-pair-input, input[aria-label*="USDT" i], input[placeholder*="USDT" i]', 'DOGEUSDT')
  await cdp.pressKey('Enter')
  await sleep(280)
  assert((await getInnerText(cdp, '.topbar')).includes('DOGEUSDT'), 'TopBar did not update to DOGEUSDT')
  await clickActionByText(cdp, '.topbar', /^15m$/i)
  await sleep(200)
  details.timeframesAndCustomPair = 'ok'

  // 2. Overlays: dynamic w_j* labels (zero hardcoded 25/35/40%) + bidirectional strategies & v2 HUD
  const toolbarSel = '[role="toolbar"][aria-label="图表显示工具"]'
  for (const pat of [
    /UTC\s*00|Session\s*VWAP/i,
    /8h.*VWAP|资金费率锚/i,
    /GetDelta|价格带/i,
    /√P|限价梯队/i,
    /共振|Gamma/i,
  ]) {
    const btn = await clickActionByText(cdp, toolbarSel, pat)
    assert(btn.ariaPressed === 'true' || btn.ariaPressed === 'false', `Overlay ${pat} missing aria-pressed`)
  }
  const ladderText = await cdp.evaluate((sel) => {
    const el = document.querySelector(sel)
    return el ? [...el.querySelectorAll('button')].map((b) => `${b.innerText} ${b.title || ''}`).join('\n') : ''
  }, toolbarSel)
  assert(
    !/25%\s*\/\s*35%\s*\/\s*40%/.test(ladderText),
    `Legacy hardcoded 25%/35%/40% found in overlay toolbar: ${ladderText}`,
  )

  const stratSel = '.chart-strategy-bar'
  const sideBadgeSel = `${stratSel} .csb-telemetry, ${stratSel} .csb-live-pill, ${stratSel} [data-side-badge], .chart-status-bar [data-side-badge]`
  const hudSnapshots = []
  for (const pat of [
    /偏离承接|插针狙击|intraday-pin-sniper/i,
    /压缩.*突破|session-squeeze-breakout/i,
    /做市.*趋势|收租.*趋势|intraday-lp-hybrid/i,
  ]) {
    await clickActionByText(cdp, stratSel, pat)
    await sleep(220)
    const hud = await getInnerText(cdp, `${stratSel} .csb-telemetry`)
    hudSnapshots.push(hud)
  }
  assert(new Set(hudSnapshots).size === 3, 'Strategy HUD telemetry did not vary across all 3 intraday strategies')
  const chromeAndHud = `${await getInnerText(cdp, '.main-chart-chrome')} ${hudSnapshots.join(' ')}`
  assert(/κ_P|kappa|HL_P|半衰期/i.test(chromeAndHud), 'HUD missing v2 orthogonal kappa_P / HL_P telemetry')
  assert(/σ_YZ|YZ|Yang-Zhang/i.test(chromeAndHud), 'HUD missing Yang-Zhang volatility telemetry')
  assert(/cex-perp-mm|onchain-v3-hedged/i.test(chromeAndHud), 'HUD missing dual physical ledger mode tag')
  assert(/w_[123]\*|条件权重|动态权重|w\*/i.test(chromeAndHud), 'HUD missing dynamic conditional ladder weights w_j*')
  assert(/样本外/i.test(chromeAndHud), 'HUD missing out-of-sample Walk-Forward readout')

  // Exercise both long (BTCUSDT/PEPEUSDT pin-sniper) and short (ETHUSDT short-pin-sniper + DOGEUSDT downside-squeeze) setups
  await cdp.fillSelector('.tb-pair-input, input[aria-label*="USDT" i], input[placeholder*="USDT" i]', 'BTCUSDT')
  await cdp.pressKey('Enter')
  await sleep(280)
  await clickActionByText(cdp, stratSel, /偏离承接|插针狙击|intraday-pin-sniper/i)
  await sleep(220)
  const longSideText = await getJoinedInnerText(cdp, sideBadgeSel)
  assert(
    /做多|多头|\bLONG\b|\bBUY\b/i.test(longSideText),
    `HUD missing long trade badge on BTCUSDT pin-sniper: ${longSideText}`,
  )

  await cdp.fillSelector('.tb-pair-input, input[aria-label*="USDT" i], input[placeholder*="USDT" i]', 'ETHUSDT')
  await cdp.pressKey('Enter')
  await sleep(280)
  await clickActionByText(cdp, stratSel, /偏离承接|插针狙击|intraday-pin-sniper/i)
  await sleep(220)
  const shortPinText = await getJoinedInnerText(cdp, sideBadgeSel)
  assert(
    /做空|空头|\bSHORT\b|\bSELL\b/i.test(shortPinText),
    `HUD missing short trade badge on ETHUSDT short-pin-sniper: ${shortPinText}`,
  )

  await cdp.fillSelector('.tb-pair-input, input[aria-label*="USDT" i], input[placeholder*="USDT" i]', 'DOGEUSDT')
  await cdp.pressKey('Enter')
  await sleep(280)
  await clickActionByText(cdp, stratSel, /压缩.*突破|session-squeeze-breakout/i)
  await sleep(220)
  const shortBreakText = await getJoinedInnerText(cdp, sideBadgeSel)
  assert(
    /做空|空头|\bSHORT\b|\bSELL\b/i.test(shortBreakText),
    `HUD missing short trade badge on DOGEUSDT downside-squeeze: ${shortBreakText}`,
  )
  details.strategiesAndHud = 'ok'

  // 3. Canvas click re-anchor
  const entryBefore = await getInnerText(cdp, '.chart-status-bar .csb-chip')
  const stripBefore = await getInnerText(cdp, '.chart-telemetry-strip')
  const chartBox = await cdp.getBoundingBox('.main-chart-canvas')
  assert(chartBox, 'Missing .main-chart-canvas bounding box')
  await cdp.clickAt(chartBox.x + chartBox.width * 0.35, chartBox.y + chartBox.height * 0.5)
  await sleep(300)
  const entryAfter = await getInnerText(cdp, '.chart-status-bar .csb-chip')
  const stripAfter = await getInnerText(cdp, '.chart-telemetry-strip')
  assert(
    entryAfter !== entryBefore || stripAfter !== stripBefore,
    'Canvas click did not re-anchor observation/telemetry',
  )
  details.reanchor = 'ok'

  // 4. LeftPanel / ComputeDrawer Formula PRD tags + perspective toggle
  await clickActionByText(cdp, '.lp-tabs', /公式|compute/i)
  await sleep(200)
  const prdAreaSel = '[data-formula-prd]'
  const prdTextBefore = await getInnerText(cdp, prdAreaSel)
  assert(
    /背景/.test(prdTextBefore) && /适用|禁区/.test(prdTextBefore) && /主体|对手盘/.test(prdTextBefore),
    'Missing structured Formula PRD tags (背景 / 适用/禁区 / 主体 vs 对手盘) in LeftPanel/ComputeDrawer',
  )
  const perspBtn = await findActionCenter(cdp, prdAreaSel, /视角|Maker|Taker|多头|空头|清算/i, {
    selector: '[data-perspective-toggle] button, .prd-perspective-btn',
    excludePressed: true,
  })
  assert(perspBtn, 'Missing inactive Formula PRD perspective toggle button in workbench panel')
  await cdp.clickAt(perspBtn.x, perspBtn.y)
  await sleep(220)
  const prdTextAfter = await getInnerText(cdp, prdAreaSel)
  assert(
    prdTextAfter !== prdTextBefore,
    'Workbench Formula PRD readout did not update after clicking perspective toggle',
  )
  details.formulaPrd = 'ok'

  // 5. PortfolioRotationDialog: presets, 3/5/8 slots, ladder toggle, equity SVG, woodburyDiagnostics & side badges
  await clickActionByText(cdp, '.topbar', /组合轮动/)
  const dlgSel = '[role="dialog"][aria-label="跨市场多标的资金轮动引擎"]'
  await cdp.waitFor((s) => Boolean(document.querySelector(s)), { timeoutMs: 10_000, label: 'rotation dialog' }, dlgSel)
  await clickActionByText(cdp, dlgSel, /日内|15m|1h/i, { selector: '.pr-pill' })
  await cdp.waitFor(
    (s) => Boolean(document.querySelector(`${s} .pr-kpi-grid`)),
    { timeoutMs: 20_000, label: 'rotation KPI grid' },
    dlgSel,
  )
  for (const slot of ['3仓', '5仓', '8仓']) {
    await clickActionByText(cdp, dlgSel, new RegExp(`^${slot}$`))
    await sleep(200)
  }
  await cdp.clickSelector(`${dlgSel} .pr-ladder-btn`)
  await cdp.waitFor(
    (s) =>
      Boolean(document.querySelector(`${s} .pr-chart-card svg path`)) &&
      document.querySelectorAll(`${s} .pr-table tbody tr`).length > 0,
    { timeoutMs: 15_000, label: 'rotation SVG + trades' },
    dlgSel,
  )
  const dlgText = await getInnerText(cdp, dlgSel)
  assert(/Woodbury|下尾|β⁻|tail/i.test(dlgText), 'PortfolioRotationDialog missing Woodbury / tail diagnostics')
  assert(/样本外/i.test(dlgText), 'PortfolioRotationDialog missing out-of-sample readout')
  const tableBodyText = await getJoinedInnerText(cdp, `${dlgSel} .pr-table tbody`)
  assert(
    /做多|做空|多头|空头|\bLONG\b|\bSHORT\b|\bBUY\b|\bSELL\b/i.test(tableBodyText),
    `PortfolioRotationDialog table rows missing long/short side badges: ${tableBodyText.slice(0, 200)}`,
  )
  await cdp.pressKey('Escape')
  await cdp.waitFor(
    (s) => !document.querySelector(s),
    { timeoutMs: 5_000, label: 'rotation dialog closed by Escape' },
    dlgSel,
  )
  cdp.assertNoRuntimeErrors()
  details.portfolioRotation = 'ok'

  // 6. Offline fallback mode (Fetch.failRequest)
  mock.setMode('offline')
  mock.clearRequests()
  cdp.clearErrors()
  await cdp.navigate(baseUrl)
  await waitForWorkbenchReady(cdp)
  assert(mock.requests.length > 0, 'Offline mode did not intercept Binance requests')
  const fallbackText = await getInnerText(cdp, '.topbar')
  assert(/离线|兜底|fallback/i.test(fallbackText), `Expected offline fallback badge in TopBar, got: ${fallbackText}`)
  cdp.assertNoRuntimeErrors({ allowSimulatedOutageErrors: true })
  details.offlineFallback = 'ok'

  return details
}
