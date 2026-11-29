import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
]

export function findChromeBinary() {
  const candidates = [process.env.CHROME_PATH, ...DEFAULT_CHROME_PATHS].filter(Boolean)
  for (const path of candidates) {
    if (existsSync(path)) return path
  }
  throw new Error(`Chrome binary not found. Checked: ${candidates.join(', ')}`)
}

function parseWsEndpointFromStderr(chunk, userDataDir) {
  const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/)
  if (match) return match[1]
  const activePortFile = join(userDataDir, 'DevToolsActivePort')
  if (existsSync(activePortFile)) {
    const lines = readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/)
    if (lines[0] && lines[1]) return `ws://127.0.0.1:${lines[0]}${lines[1]}`
  }
  return null
}

export function destroyChildStreams(child) {
  if (!child) return
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    if (!stream) continue
    try {
      stream.removeAllListeners?.()
      stream.destroy?.()
      stream.unref?.()
    } catch {
      // ignore stream cleanup error
    }
  }
  try {
    child.unref?.()
  } catch {
    // ignore unref error
  }
}

export async function terminateChromeChild(child, timeoutMs = 2000) {
  if (!child) return
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore kill error
    }
    await new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.removeListener('exit', done)
        child.removeListener('close', done)
        resolve()
      }
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore kill error
          }
        }
        done()
      }, timeoutMs)
      timer.unref?.()
      child.once('exit', done)
      child.once('close', done)
    })
  }
  destroyChildStreams(child)
}

function waitForDevToolsEndpoint(child, userDataDir, logs, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    let settled = false
    const onStderr = (chunk) => {
      logs.push(String(chunk))
      const ws = parseWsEndpointFromStderr(chunk, userDataDir)
      if (ws) finish(null, ws)
    }
    const onStdout = (c) => logs.push(String(c))
    const onExit = (code) => {
      finish(new Error(`Chrome exited prematurely (${code}): ${logs.join('')}`))
    }
    const finish = (err, endpoint) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(pollTimer)
      child.stderr?.removeListener('data', onStderr)
      child.stdout?.removeListener('data', onStdout)
      child.removeListener('exit', onExit)
      if (err) reject(err)
      else resolve(endpoint)
    }

    child.stderr?.on('data', onStderr)
    child.stdout?.on('data', onStdout)
    child.once('exit', onExit)

    const pollTimer = setInterval(() => {
      const ws = parseWsEndpointFromStderr('', userDataDir)
      if (ws) finish(null, ws)
    }, 100)

    const timer = setTimeout(() => {
      finish(new Error(`Timed out waiting for Chrome DevTools endpoint: ${logs.join('')}`))
    }, timeoutMs)
  })
}

async function resolvePageWsUrl(browserWsUrl) {
  const parsed = new URL(browserWsUrl)
  const httpBase = `http://${parsed.hostname}:${parsed.port}`
  const listRes = await fetch(`${httpBase}/json/list`, { signal: AbortSignal.timeout(5000) })
  if (listRes.ok) {
    const targets = await listRes.json()
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
    if (pageTarget) return pageTarget.webSocketDebuggerUrl
  }
  const newRes = await fetch(`${httpBase}/json/new?about:blank`, {
    method: 'PUT',
    signal: AbortSignal.timeout(5000),
  })
  if (newRes.ok) {
    const created = await newRes.json()
    if (created?.webSocketDebuggerUrl) return created.webSocketDebuggerUrl
  }
  throw new Error(`No inspectable CDP page target found at ${httpBase}`)
}

function connectWebSocket(wsUrl, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    const timer = setTimeout(() => {
      ws.close()
      reject(new Error(`Timed out connecting CDP WebSocket: ${wsUrl}`))
    }, timeoutMs)
    ws.addEventListener('open', () => {
      clearTimeout(timer)
      resolve(ws)
    })
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer)
      reject(new Error(`CDP WebSocket error: ${ev?.message ?? 'connection failed'}`))
    })
  })
}

export async function spawnChromeWithCdp(
  SessionClass,
  { angle = process.env.E2E_WEBGL_ANGLE || 'swiftshader', width = 1440, height = 920 } = {},
) {
  const chromePath = findChromeBinary()
  const userDataDir = mkdtempSync(join(tmpdir(), 'mlab-cdp-'))
  const logs = []
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--use-gl=angle',
    `--use-angle=${angle}`,
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    'about:blank',
  ]
  const child = spawn(chromePath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    const browserWsUrl = await waitForDevToolsEndpoint(child, userDataDir, logs)
    const pageWsUrl = await resolvePageWsUrl(browserWsUrl)
    const ws = await connectWebSocket(pageWsUrl)
    const session = new SessionClass({ ws, child, userDataDir })
    await session.init({ width, height })
    return session
  } catch (err) {
    await terminateChromeChild(child)
    try {
      rmSync(userDataDir, { recursive: true, force: true })
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}
