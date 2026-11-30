import {
  assert,
  clickActionByText,
  findActionCenter,
  getInnerText,
  sleep,
  waitForWorkbenchReady,
} from './cdpDomUtils.mjs'
import { inspectCanvasPixels, pixelDiffRatio } from './pngPixelAssert.mjs'

const STUDIO_CANVAS_SEL = 'main.formula-studio canvas, [data-formula-studio] canvas'

async function assertStationaryRaycasterStable(cdp, box) {
  const sx = box.x + box.width * 0.48
  const sy = box.y + box.height * 0.48
  await cdp.moveTo(sx, sy)
  await sleep(140)
  const samples = []
  for (let i = 0; i < 3; i += 1) {
    const txt = await getInnerText(cdp, '.fs-telemetry, aside.fs-telemetry')
    assert(txt.trim().length > 0, 'Raycaster stationary telemetry empty')
    assert(!/NaN|undefined/i.test(txt), `Raycaster stationary telemetry contains NaN/undefined: ${txt}`)
    assert(
      /P=\s*-?\d+(?:\.\d+)?/i.test(txt) && /H=\s*\d+/i.test(txt),
      `Raycaster missing finite (P, H) readout: ${txt}`,
    )
    assert(/-?\d+(?:\.\d+)?/.test(txt), 'Raycaster missing numeric V/Bleed telemetry')
    samples.push(txt)
    await sleep(80)
  }
  assert(
    new Set(samples).size === 1,
    `Raycaster telemetry flickered at stationary (${sx.toFixed(1)}, ${sy.toFixed(1)})`,
  )
}

export async function runSmokeStudioAndPaperCheck(cdp, baseUrl, mock) {
  mock.setMode('live')
  cdp.clearErrors()
  await cdp.navigate(`${baseUrl}?view=formula-studio`)
  await cdp.waitFor(
    () =>
      Boolean(document.querySelector('main.formula-studio, [data-formula-studio]') && document.querySelector('canvas')),
    { timeoutMs: 15_000, label: 'formula-studio mount' },
  )
  const box = await cdp.getBoundingBox('canvas')
  assert(box && box.width > 150 && box.height > 100, 'Formula Studio canvas not visible in smoke check')
  cdp.assertNoRuntimeErrors()

  cdp.clearErrors()
  await cdp.navigate(`${baseUrl}?view=paper`)
  await cdp.waitFor(
    () => {
      const iframe = document.querySelector('iframe.paper-surface-frame')
      return Boolean(iframe?.contentDocument?.body?.innerText?.trim())
    },
    { timeoutMs: 15_000, label: 'paper iframe load' },
  )
  cdp.assertNoRuntimeErrors()

  cdp.clearErrors()
  await cdp.navigate(`${baseUrl}paper/index.html`)
  await cdp.waitFor(() => Boolean(document.querySelector('.paper-sheet')), {
    timeoutMs: 10_000,
    label: 'paper static sheet',
  })
  cdp.assertNoRuntimeErrors()

  return { studioSmoke: 'ok', paperViewSmoke: 'ok', paperStaticSmoke: 'ok' }
}

export async function runFullStudioSuite(cdp, baseUrl, mock) {
  mock.setMode('live')
  cdp.clearErrors()
  cdp.clearLoadedJsUrls()

  // 1. Lazy chunk check: vendor-three & FormulaStudio NOT loaded on /
  await cdp.navigate(baseUrl)
  await waitForWorkbenchReady(cdp)
  const workbenchChunks = [...cdp.loadedJsUrls]
  assert(
    !workbenchChunks.some((u) => /vendor-three|FormulaStudio/i.test(u)),
    `Three.js / FormulaStudio loaded eagerly on workbench: ${workbenchChunks.filter((u) => /three|Studio/i.test(u)).join(', ')}`,
  )

  // 2. Navigate to ?view=formula-studio & verify lazy-loaded chunk + WebGL2 non-blank render
  await clickActionByText(cdp, '.topbar', /三维推演|三维曲面|3D\s*公式沙盘/i)
  await cdp.waitFor(() => window.location.search.includes('view=formula-studio'), {
    timeoutMs: 10_000,
    label: 'studio URL',
  })
  await cdp.waitFor(
    (sel) => {
      const c = document.querySelector(sel)
      if (!c) return false
      const r = c.getBoundingClientRect()
      return r.width > 200 && r.height > 150
    },
    { timeoutMs: 15_000, label: 'studio WebGL canvas' },
    STUDIO_CANVAS_SEL,
  )
  await sleep(350)
  assert(
    cdp.loadedJsUrls.some((u) => /vendor-three|FormulaStudio/i.test(u)),
    'Expected vendor-three / FormulaStudio lazy chunk to load after opening ?view=formula-studio',
  )

  const initialShot = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(
    initialShot.glProbe.hasWebGL && initialShot.glProbe.isWebGL2,
    `Expected active WebGL2 context: ${JSON.stringify(initialShot.glProbe)}`,
  )
  assert(initialShot.glProbe.glError === 0, `WebGL gl.getError() !== 0: ${initialShot.glProbe.glError}`)
  assert(initialShot.distinctColors > 10, `WebGL canvas appears blank/uniform (${initialShot.distinctColors} colors)`)

  // 3. OrbitControls drag, wheel zoom, camera preset buttons, Perspective/Ortho toggle
  const box = await cdp.getBoundingBox(STUDIO_CANVAS_SEL)
  const cx = box.x + box.width * 0.5
  const cy = box.y + box.height * 0.5
  await cdp.drag(cx, cy, cx + 110, cy - 60, 8)
  await sleep(300)
  const afterDrag = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(pixelDiffRatio(initialShot, afterDrag) > 0.01, 'OrbitControls drag did not change WebGL render')

  await cdp.wheel(cx, cy, -180)
  await sleep(300)
  const afterWheel = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(pixelDiffRatio(afterDrag, afterWheel) > 0.01, 'OrbitControls wheel zoom did not change WebGL render')

  await clickActionByText(cdp, 'main.formula-studio', /俯视|侧视|斜轴|Top|Side/i)
  await sleep(300)
  const afterPreset = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(pixelDiffRatio(afterWheel, afterPreset) > 0.01, 'Camera preset click did not change WebGL render')

  await clickActionByText(cdp, 'main.formula-studio', /正交|透视|Ortho|Persp/i)
  await sleep(300)
  const afterProj = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(pixelDiffRatio(afterPreset, afterProj) > 0.01, 'Perspective/Ortho toggle did not change WebGL render')

  // 4. GPU Raycaster hover picking: stationary stability + distinct coordinates update readout
  await assertStationaryRaycasterStable(cdp, box)
  const probeReadings = []
  for (const [fx, fy] of [
    [0.35, 0.45],
    [0.45, 0.5],
    [0.52, 0.48],
    [0.58, 0.52],
    [0.65, 0.44],
  ]) {
    await cdp.moveTo(box.x + box.width * fx, box.y + box.height * fy)
    await sleep(120)
    const txt = await getInnerText(cdp, '.fs-telemetry, aside.fs-telemetry')
    assert(!/NaN|undefined/i.test(txt), `Probe telemetry contains NaN/undefined at (${fx},${fy})`)
    probeReadings.push(txt)
  }
  assert(
    new Set(probeReadings).size >= 2,
    'GPU Raycaster hover picking did not update telemetry across canvas coordinates',
  )

  // 5. All 3 tactical scenes (tactical-ballistics, spacetime-surface, ou-barrier-wave)
  const sceneShots = []
  for (const pat of [
    /阵地与弹道|tactical-ballistics/i,
    /净值与死区|spacetime-surface/i,
    /OU|触壁波|ou-barrier-wave/i,
  ]) {
    await clickActionByText(cdp, 'main.formula-studio', pat)
    await sleep(350)
    sceneShots.push(await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL))
  }
  assert(
    pixelDiffRatio(sceneShots[0], sceneShots[1]) > 0.01,
    'Scene 1 vs Scene 2 did not produce distinct WebGL renders',
  )
  assert(
    pixelDiffRatio(sceneShots[1], sceneShots[2]) > 0.01,
    'Scene 2 vs Scene 3 did not produce distinct WebGL renders',
  )

  // 6. Formula PRD & Perspective Switcher live-updating PRD readout + 3D WebGL polarity
  const studioSel = 'main.formula-studio'
  const prdBefore = await getInnerText(cdp, studioSel)
  assert(/背景/.test(prdBefore) && /主体|对手盘/.test(prdBefore), 'Studio missing Formula PRD readout')
  const beforePolarity = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  const inactivePersp = await findActionCenter(
    cdp,
    studioSel,
    /Taker|突破猎手|空头|买权|Maker|多头|清算|perspective/i,
    {
      selector: '[data-perspective-toggle] button, .prd-perspective-btn, button',
      excludePressed: true,
    },
  )
  assert(inactivePersp, 'Missing inactive Formula PRD perspective button in Studio')
  await cdp.clickAt(inactivePersp.x, inactivePersp.y)
  await sleep(350)
  const prdAfter = await getInnerText(cdp, studioSel)
  const afterPolarity = await inspectCanvasPixels(cdp, STUDIO_CANVAS_SEL)
  assert(prdAfter !== prdBefore, 'Studio Formula PRD readout did not update on perspective switch')
  assert(
    pixelDiffRatio(beforePolarity, afterPolarity) > 0.01,
    'Studio 3D WebGL surface polarity did not update on perspective switch',
  )

  // 7. Studio timeframe/pair switch, continuous play/pause + speed, tuning & reset restoration (R7.2)
  mock.clearRequests()
  for (const tf of ['5m', '1h', '15m']) {
    await clickActionByText(cdp, `${studioSel} .fs-tf-group`, new RegExp(`^${tf}$`, 'i'))
    await cdp.waitFor(
      (sel, expected) => (document.querySelector(sel)?.innerText || '').includes(expected),
      { timeoutMs: 10_000, label: `Studio badge update to ${tf}` },
      `${studioSel} .fs-badge`,
      tf,
    )
  }
  await cdp.fillSelector(`${studioSel} .fs-pair-input`, 'ETHUSDT')
  await cdp.pressKey('Enter')
  await cdp.waitFor(
    (sel) => (document.querySelector(sel)?.innerText || '').includes('ETHUSDT'),
    { timeoutMs: 10_000, label: 'Studio switch to ETHUSDT' },
    `${studioSel} .fs-badge`,
  )
  await cdp.fillSelector(`${studioSel} .fs-pair-input`, 'BTCUSDT')
  await cdp.pressKey('Enter')
  await cdp.waitFor(
    (sel) => (document.querySelector(sel)?.innerText || '').includes('BTCUSDT'),
    { timeoutMs: 10_000, label: 'Studio switch back to BTCUSDT' },
    `${studioSel} .fs-badge`,
  )

  await cdp.evaluate(() => {
    const sel = document.querySelector('.fs-playback select[aria-label="回放速度"]')
    if (sel) {
      sel.value = '10'
      sel.dispatchEvent(new Event('change', { bubbles: true }))
    }
  })
  await clickActionByText(cdp, studioSel, /单步|Step/i)
  await sleep(160)
  const barBeforePlay = await getInnerText(cdp, '.fs-playback .fs-badge')
  await clickActionByText(cdp, '.fs-playback', /^播放$/i)
  await cdp.waitFor(
    () => Boolean([...document.querySelectorAll('.fs-playback button')].find((b) => /暂停/.test(b.innerText))),
    {
      timeoutMs: 5_000,
      label: 'Studio playback started',
    },
  )
  await sleep(360)
  const barDuringPlay = await getInnerText(cdp, '.fs-playback .fs-badge')
  assert(barDuringPlay !== barBeforePlay, 'Studio continuous playback did not advance active bar')
  await clickActionByText(cdp, '.fs-playback', /^暂停$/i)
  await cdp.waitFor(
    () => Boolean([...document.querySelectorAll('.fs-playback button')].find((b) => /^播放$/.test(b.innerText.trim()))),
    { timeoutMs: 5_000, label: 'Studio playback paused' },
  )
  await sleep(160)

  const preTune = await getInnerText(cdp, '.fs-telemetry')
  await cdp.fillSelector('.fs-telemetry input[type="range"]', '0.85')
  await sleep(180)
  const tuned = await getInnerText(cdp, '.fs-telemetry')
  assert(tuned !== preTune, 'Studio tuning slider did not update telemetry')
  await clickActionByText(cdp, '.fs-telemetry', /重置|Reset/i)
  await sleep(220)
  const afterReset = await getInnerText(cdp, '.fs-telemetry')
  assert(
    afterReset === preTune,
    `Studio Reset did not restore pre-tune telemetry:\nPRE: ${preTune}\nPOST: ${afterReset}`,
  )

  // 8. Verify Ghost reference lock + Blueprint write-back in real Chrome
  await clickActionByText(cdp, '.fs-tactical-tools-card', /锁定残影/i)
  await sleep(120)
  assert(
    await cdp.evaluate(() => Boolean(document.querySelector('[data-ghost-comparison]'))),
    'Ghost comparison bar did not appear after locking Ghost reference',
  )
  await clickActionByText(cdp, '.fs-header', /写回参数/i)
  await cdp.waitFor(() => Boolean(document.querySelector('[data-blueprint-synced]')), {
    timeoutMs: 5_000,
    label: 'Blueprint write-back confirmation badge',
  })
  cdp.assertNoRuntimeErrors()
  return { lazyChunk: 'ok', webgl2Colors: initialShot.distinctColors, scenes: 3, prdPolarity: 'ok' }
}

export async function runFullPaperSuite(cdp, baseUrl) {
  cdp.clearErrors()
  await cdp.navigate(`${baseUrl}?view=paper`)
  await cdp.waitFor(
    () => Boolean(document.querySelector('iframe.paper-surface-frame')?.contentDocument?.body?.innerText?.trim()),
    { timeoutMs: 15_000, label: 'PaperPreprintPage iframe ready' },
  )

  const readIframeState = () =>
    cdp.evaluate(() => {
      const iframe = document.querySelector('iframe.paper-surface-frame')
      return {
        src: iframe?.getAttribute('src') || '',
        pathname: iframe?.contentWindow?.location?.pathname || '',
        text: iframe?.contentDocument?.body?.innerText || '',
      }
    })
  const witty = await readIframeState()
  assert(
    witty.src.endsWith('/paper/index.html') || witty.pathname.endsWith('/paper/index.html'),
    `Expected initial iframe src /paper/index.html, got src=${witty.src} pathname=${witty.pathname}`,
  )
  assert(/Market Lab/i.test(witty.text), 'Engineering paper missing Market Lab header')
  assert(
    /Legacy Approximation|近似缺陷|修正方案|GetDelta/i.test(witty.text),
    'Engineering paper missing Legacy Approximations chapter',
  )

  // Switch edition via PaperPreprintPage.vue top bar -> MathFin
  await clickActionByText(cdp, '.paper-surface-bar', /MathFin|严谨数理金融版|数理证明版/i)
  await cdp.waitFor(
    () => {
      const iframe = document.querySelector('iframe.paper-surface-frame')
      const src = iframe?.getAttribute('src') || ''
      const pathname = iframe?.contentWindow?.location?.pathname || ''
      const text = iframe?.contentDocument?.body?.innerText || ''
      return (
        (src.endsWith('/paper/mathfin.html') || pathname.endsWith('/paper/mathfin.html')) &&
        text.trim().length > 200 &&
        /Formal|Counterparty|数理推导|数理证明|形式化证明/i.test(text)
      )
    },
    { timeoutMs: 12_000, label: 'MathFin edition inside iframe' },
  )

  // Switch back via PaperPreprintPage.vue top bar -> Witty
  await clickActionByText(cdp, '.paper-surface-bar', /Witty|实战冷幽默版|工程推导版/i)
  await cdp.waitFor(
    () => {
      const iframe = document.querySelector('iframe.paper-surface-frame')
      const src = iframe?.getAttribute('src') || ''
      const pathname = iframe?.contentWindow?.location?.pathname || ''
      const text = iframe?.contentDocument?.body?.innerText || ''
      return (
        (src.endsWith('/paper/index.html') || pathname.endsWith('/paper/index.html')) &&
        /Legacy Approximation|近似缺陷|修正方案|GetDelta/i.test(text)
      )
    },
    { timeoutMs: 12_000, label: 'Switch back to Engineering edition inside iframe' },
  )

  // Standalone HTML routes + static HTML header Edition Switcher
  await cdp.navigate(`${baseUrl}paper/index.html`)
  await cdp.waitFor(() => Boolean(document.querySelector('.paper-sheet')), { timeoutMs: 10_000, label: 'index.html' })
  assert(/Market Lab/i.test(await getInnerText(cdp, 'body')), 'Standalone /paper/index.html missing header')
  await clickActionByText(cdp, '.screen-toolbar, header', /MathFin|严谨数理金融版|数理证明版/i)
  await cdp.waitFor(() => window.location.pathname.endsWith('/paper/mathfin.html'), {
    timeoutMs: 10_000,
    label: 'navigate to mathfin.html',
  })
  const mathfinText = await getInnerText(cdp, '.paper-sheet')
  assert(
    /Formal|Counterparty|数理推导|数理证明|形式化证明/i.test(mathfinText) &&
      /Theorem|Lemma|Proof|定理|引理|证明/i.test(mathfinText),
    'mathfin.html missing formal header or Theorems/Lemmas/Proofs',
  )
  await clickActionByText(cdp, '.screen-toolbar, header', /Witty|实战冷幽默版|工程推导版/i)
  await cdp.waitFor(() => window.location.pathname.endsWith('/paper/index.html'), {
    timeoutMs: 10_000,
    label: 'switch back to index.html',
  })
  cdp.assertNoRuntimeErrors()
  return { wittyEdition: 'ok', mathfinEdition: 'ok', switcher: 'ok' }
}
