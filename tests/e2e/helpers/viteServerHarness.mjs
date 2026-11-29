import { spawn } from 'node:child_process'
import net from 'node:net'
import { REPO_ROOT } from './contractLoader.mjs'

const DEFAULT_BASE_URL = 'http://localhost:5173/'

export async function probeHttpOk(url, timeoutMs = 1200) {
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

async function waitForHttp200(url, child, logs, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite server exited prematurely (${child.exitCode}):\n${logs.join('')}`)
    }
    if (await probeHttpOk(url, 800)) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for Vite server at ${url}:\n${logs.join('')}`)
}

async function stopProcessGroup(child) {
  if (!child || child.exitCode !== null) return
  const pid = child.pid
  try {
    if (pid) process.kill(-pid, 'SIGTERM')
    else child.kill('SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      return
    }
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          if (pid) process.kill(-pid, 'SIGKILL')
          else child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      resolve()
    }, 2000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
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
  child.unref?.()
}

export async function ensureViteServer(requestedUrl = process.env.E2E_BASE_URL || DEFAULT_BASE_URL) {
  const normalized = requestedUrl.endsWith('/') ? requestedUrl : `${requestedUrl}/`
  if (await probeHttpOk(normalized, 1200)) {
    return {
      baseUrl: normalized,
      managed: false,
      close: async () => {},
    }
  }

  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}/`
  const logs = []
  const child = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  child.stdout?.on('data', (chunk) => logs.push(String(chunk)))
  child.stderr?.on('data', (chunk) => logs.push(String(chunk)))

  try {
    await waitForHttp200(baseUrl, child, logs)
  } catch (err) {
    await stopProcessGroup(child)
    throw err
  }

  return {
    baseUrl,
    managed: true,
    close: () => stopProcessGroup(child),
  }
}
