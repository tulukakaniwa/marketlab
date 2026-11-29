import { rmSync } from 'node:fs'
import { findChromeBinary, spawnChromeWithCdp, terminateChromeChild } from './chromeLauncher.mjs'

export { findChromeBinary }

function formatEvalExpression(fnOrExpr, args) {
  if (typeof fnOrExpr === 'string') return fnOrExpr
  return `(${fnOrExpr.toString()})(...${JSON.stringify(args)})`
}

function normalizeConsoleArgs(args = []) {
  return args
    .map((a) => {
      if (a.value !== undefined) return String(a.value)
      if (a.description) return a.description
      return a.type || ''
    })
    .filter(Boolean)
    .join(' ')
}

export class CdpPageSession {
  constructor({ ws, child, userDataDir }) {
    this.ws = ws
    this.child = child
    this.userDataDir = userDataDir
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.consoleErrors = []
    this.pageErrors = []
    this.logErrors = []
    this.loadedJsUrls = []
    this.currentUrl = 'about:blank'
    this.closed = false

    this.ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id)
        if (!entry) return
        this.pending.delete(msg.id)
        clearTimeout(entry.timer)
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`))
        } else {
          entry.resolve(msg.result)
        }
        return
      }
      if (msg.method) this._handleEvent(msg.method, msg.params)
    })
  }

  _handleEvent(method, params) {
    if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
      this.consoleErrors.push(normalizeConsoleArgs(params.args) || 'console.error')
    } else if (method === 'Runtime.exceptionThrown') {
      const ex = params?.exceptionDetails
      this.pageErrors.push(ex?.exception?.description || ex?.text || 'Uncaught exception')
    } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
      const url = params.entry.url ? ` (${params.entry.url})` : ''
      const text = `${params.entry.text || 'Log error'}${url}`
      if (!/\/favicon\.ico\b/i.test(text)) this.logErrors.push(text)
    } else if (method === 'Network.responseReceived') {
      const url = params?.response?.url || ''
      if (params?.type === 'Script' || /\.m?js(\?|$)/i.test(url)) this.loadedJsUrls.push(url)
    } else if (method === 'Page.frameNavigated' && !params?.frame?.parentId) {
      this.currentUrl = params.frame.url || this.currentUrl
    }

    const set = this.listeners.get(method)
    if (set) {
      for (const fn of set) fn(params)
    }
  }

  onEvent(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set())
    this.listeners.get(method).add(handler)
    return () => this.offEvent(method, handler)
  }

  offEvent(method, handler) {
    this.listeners.get(method)?.delete(handler)
  }

  send(method, params = {}, timeoutMs = 15_000) {
    if (this.closed) return Promise.reject(new Error(`CDP session closed before calling ${method}`))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout (${timeoutMs}ms) on ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async init({ width = 1440, height = 920 } = {}) {
    await this.send('Page.enable')
    await this.send('Runtime.enable')
    await this.send('DOM.enable')
    await this.send('Log.enable')
    await this.send('Network.enable')
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  }

  clearErrors() {
    this.consoleErrors.length = 0
    this.pageErrors.length = 0
    this.logErrors.length = 0
  }

  clearLoadedJsUrls() {
    this.loadedJsUrls.length = 0
  }

  async navigate(url, { waitUntilLoad = true, timeoutMs = 20_000 } = {}) {
    let loadPromise = Promise.resolve()
    if (waitUntilLoad) {
      loadPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          off()
          reject(new Error(`Timed out waiting for Page.loadEventFired on ${url}`))
        }, timeoutMs)
        const off = this.onEvent('Page.loadEventFired', () => {
          clearTimeout(timer)
          off()
          resolve()
        })
      })
    }
    const nav = await this.send('Page.navigate', { url }, timeoutMs)
    if (nav?.errorText) throw new Error(`Navigation failed (${url}): ${nav.errorText}`)
    this.currentUrl = url
    await loadPromise
  }

  async evaluate(fnOrExpr, ...args) {
    const res = await this.send('Runtime.evaluate', {
      expression: formatEvalExpression(fnOrExpr, args),
      awaitPromise: true,
      returnByValue: true,
    })
    if (res?.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed'
      throw new Error(`CDP evaluate exception: ${desc}`)
    }
    return res?.result?.value
  }

  async waitFor(predicateFnOrExpr, { timeoutMs = 15_000, intervalMs = 120, label = 'condition' } = {}, ...args) {
    const deadline = Date.now() + timeoutMs
    let lastError = null
    while (Date.now() < deadline) {
      try {
        const val = await this.evaluate(predicateFnOrExpr, ...args)
        if (val) return val
      } catch (err) {
        lastError = err
      }
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms)${lastError ? `: ${lastError.message}` : ''}`)
  }

  async getBoundingBox(selector) {
    return this.evaluate((sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
    }, selector)
  }

  async clickAt(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }

  async moveTo(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  }

  async drag(x1, y1, x2, y2, steps = 8) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none' })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 })
    for (let i = 1; i <= steps; i += 1) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x1 + ((x2 - x1) * i) / steps,
        y: y1 + ((y2 - y1) * i) / steps,
        button: 'left',
        buttons: 1,
      })
      await new Promise((r) => setTimeout(r, 16))
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 })
  }

  async wheel(x, y, deltaY, deltaX = 0) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY })
  }

  async pressKey(key) {
    const code = key === 'Enter' ? 'Enter' : key === 'Escape' ? 'Escape' : `Key${String(key).toUpperCase()}`
    const vk = key === 'Enter' ? 13 : key === 'Escape' ? 27 : String(key).toUpperCase().charCodeAt(0)
    await this.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    })
    if (key.length === 1) await this.send('Input.dispatchKeyEvent', { type: 'char', text: key, key, code })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    })
  }

  async clickSelector(selector, { timeoutMs = 10_000 } = {}) {
    const box = await this.waitFor(
      (sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
      },
      { timeoutMs, label: `visible selector ${selector}` },
      selector,
    )
    await this.clickAt(box.x + box.width / 2, box.y + box.height / 2)
    return box
  }

  async fillSelector(selector, value, { timeoutMs = 10_000 } = {}) {
    await this.waitFor(
      (sel, val) => {
        const el = document.querySelector(sel)
        if (!el) return false
        el.focus()
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        if (setter) setter.call(el, String(val))
        else el.value = String(val)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      },
      { timeoutMs, label: `input selector ${selector}` },
      selector,
      value,
    )
  }

  assertNoRuntimeErrors({ allowSimulatedOutageErrors = false } = {}) {
    const isOutageNoise = (text) =>
      /Failed to load resource|ERR_FAILED|503|Service Unavailable|binance\.vision|fapi\.binance\.com/i.test(text)
    const filteredConsole = allowSimulatedOutageErrors
      ? this.consoleErrors.filter((t) => !isOutageNoise(t))
      : this.consoleErrors
    const filteredLog = allowSimulatedOutageErrors ? this.logErrors.filter((t) => !isOutageNoise(t)) : this.logErrors
    if (this.pageErrors.length > 0 || filteredConsole.length > 0 || filteredLog.length > 0) {
      throw new Error(
        `Browser runtime errors detected.\npageErrors: ${JSON.stringify(this.pageErrors)}\nconsoleErrors: ${JSON.stringify(filteredConsole)}\nlogErrors: ${JSON.stringify(filteredLog)}`,
      )
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    if (this.ws?.readyState === WebSocket.OPEN) {
      await new Promise((resolve) => {
        const id = this.nextId++
        const timer = setTimeout(() => {
          this.pending.delete(id)
          resolve()
        }, 1000)
        timer.unref?.()
        this.pending.set(id, { resolve, reject: resolve, timer, method: 'Browser.close' })
        try {
          this.ws.send(JSON.stringify({ id, method: 'Browser.close', params: {} }))
        } catch {
          clearTimeout(timer)
          this.pending.delete(id)
          resolve()
        }
      })
    }
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(`CDP session closed before ${entry.method} settled`))
    }
    this.pending.clear()
    this.listeners.clear()
    try {
      this.ws?.close()
    } catch {
      // ignore ws close error
    }
    await terminateChromeChild(this.child)
    try {
      rmSync(this.userDataDir, { recursive: true, force: true })
    } catch {
      // ignore temp dir cleanup error
    }
  }
}

export async function launchChromeCdp(opts = {}) {
  return spawnChromeWithCdp(CdpPageSession, opts)
}
