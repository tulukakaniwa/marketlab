export function assert(cond, message) {
  if (!cond) throw new Error(message)
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitForWorkbenchReady(cdp, timeoutMs = 20_000) {
  await cdp.waitFor(
    () => {
      const topbar = document.querySelector('.topbar')
      const canvas = document.querySelector('.main-chart-canvas canvas')
      const loading = document.querySelector('.vela-chart-loading')
      if (!topbar || !canvas || loading) return false
      const r = canvas.getBoundingClientRect()
      return r.width > 200 && r.height > 150
    },
    { timeoutMs, label: 'workbench ready (.topbar + VelaChart canvas)' },
  )
}

export async function getInnerText(cdp, selector) {
  const txt = await cdp.evaluate((sel) => {
    const el = document.querySelector(sel)
    return el ? el.innerText || el.textContent || '' : ''
  }, selector)
  return String(txt || '')
}

export async function findActionCenter(
  cdp,
  rootSelector,
  pattern,
  { selector = 'button, [role="button"], a', excludePressed = false } = {},
) {
  const source = pattern instanceof RegExp ? pattern.source : String(pattern)
  const flags = pattern instanceof RegExp ? pattern.flags : 'i'
  return cdp.evaluate(
    (rootSel, itemSel, reSrc, reFlags, skipPressed) => {
      const root = document.querySelector(rootSel)
      if (!root) return null
      const re = new RegExp(reSrc, reFlags)
      const els = [...root.querySelectorAll(itemSel)]
      for (const el of els) {
        if (skipPressed) {
          if (el.getAttribute('aria-pressed') === 'true' || el.classList.contains('active')) continue
        }
        const label = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')].filter(Boolean).join(' ')
        if (!re.test(label.trim())) continue
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) continue
        return {
          x: r.x + r.width / 2,
          y: r.y + r.height / 2,
          text: (el.innerText || '').trim(),
          ariaPressed: el.getAttribute('aria-pressed'),
        }
      }
      return null
    },
    rootSelector,
    selector,
    source,
    flags,
    excludePressed,
  )
}

export async function clickActionByText(cdp, rootSelector, pattern, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 8_000
  const deadline = Date.now() + timeoutMs
  let hit = null
  while (Date.now() < deadline) {
    hit = await findActionCenter(cdp, rootSelector, pattern, opts)
    if (hit) break
    await sleep(100)
  }
  assert(hit, `Action element matching ${pattern} not found under ${rootSelector}`)
  await cdp.clickAt(hit.x, hit.y)
  return hit
}
