import { existsSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect } from 'vitest'

export const REPO_ROOT = import.meta.url.startsWith('file:')
  ? resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  : process.cwd()

export function repoPath(relPath) {
  return resolve(REPO_ROOT, relPath)
}

export function hasRepoFile(relPath) {
  return existsSync(repoPath(relPath))
}

export function hasRepoDirWithModules(relDir) {
  const abs = repoPath(relDir)
  if (!existsSync(abs)) return false
  try {
    return readdirSync(abs).some((name) => /\.(m?js|vue)$/i.test(name))
  } catch {
    return false
  }
}

/**
 * Checks whether all required repository contract files/descriptors exist.
 * Accepts relative file paths, booleans, `{ file }`, `{ dirWithModules }`, `{ ready }`, or `{ check }`.
 */
export function isContractReady(requiredContracts = []) {
  const list = Array.isArray(requiredContracts) ? requiredContracts : [requiredContracts]
  return list.every((item) => {
    if (typeof item === 'boolean') return item
    if (typeof item === 'string') return hasRepoFile(item)
    if (item && typeof item === 'object') {
      if ('ready' in item) return Boolean(item.ready)
      if (typeof item.check === 'function') return Boolean(item.check())
      if (item.dirWithModules) return hasRepoDirWithModules(item.dirWithModules)
      if (item.file) return hasRepoFile(item.file)
    }
    return false
  })
}

/**
 * Behavioral readiness probe for M3 frontend/research-viz alignment when `E2E_READY_ONLY=1`.
 * Returns `true` immediately when `E2E_READY_ONLY` is unset so M6 / strict runs never skip.
 */
export async function probeM3AlignmentReady() {
  if (process.env.E2E_READY_ONLY !== '1') return true
  if (
    !hasRepoFile('src/domain/formula-research/formulaPrdCatalog.js') ||
    !hasRepoFile('src/domain/strategy-planning/conditionalLadderOptimizer.js')
  ) {
    return false
  }
  try {
    const [overlaysMod, surfaceMod] = await Promise.all([
      import(/* @vite-ignore */ repoPath('src/domain/research-visualization/intradayChartOverlays.js')),
      import(/* @vite-ignore */ repoPath('src/domain/formula-research/formulaStudioSurface.js')),
    ])
    const ov = overlaysMod.buildIntradayChartOverlays({
      rows: [
        { date: '2026-03-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100, volume: 10 },
        { date: '2026-03-01T00:15:00.000Z', open: 100, high: 102, low: 99.5, close: 101, volume: 12 },
      ],
      chartStrategy: {
        latestSignal: {
          side: 'sell',
          rungs: [
            { limitPrice: 101.5, weight: 0.6 },
            { limitPrice: 102.5, weight: 0.4 },
          ],
        },
      },
    })
    const surf = surfaceMod.buildFormulaStudioSurface({
      frame: { anchorPrice: 100, markPrice: 100, annualVol: 12, horizonBars: 365 },
      annualBars: 365,
    })
    return Boolean(
      ov?.makerRungs?.[0]?.side === 'sell' &&
      surf &&
      surf.waveClamped === false &&
      surf.deltaBand?.mode === 'exponential',
    )
  } catch {
    return false
  }
}

/**
 * Behavioral readiness probe for M4 Three.js WebGL Studio when `E2E_READY_ONLY=1`.
 * Returns `true` immediately when `E2E_READY_ONLY` is unset so M6 / strict runs never skip.
 */
export async function probeM4StudioReady() {
  if (process.env.E2E_READY_ONLY !== '1') return true
  if (
    !hasRepoDirWithModules('src/infrastructure/webgl') ||
    !hasRepoFile('src/domain/formula-research/formulaPrdCatalog.js') ||
    !hasRepoFile('src/domain/formula-research/formulaStudioQuery.js')
  ) {
    return false
  }
  try {
    const mod = await import(/* @vite-ignore */ repoPath('src/domain/formula-research/formulaStudioQuery.js'))
    const rows = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-03-${String(1 + Math.floor(i / 24)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00:00.000Z`,
      open: 100,
      high: 102,
      low: 98,
      close: 100 + Math.sin(i * 0.4) * 2,
      volume: 100,
    }))
    const s1 = mod.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 8760,
      cursor: 35,
      sceneId: 'tactical-ballistics',
      surfacePolarity: 1,
    })
    const s2 = mod.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 8760,
      cursor: 35,
      sceneId: 'ou-barrier-wave',
      surfacePolarity: -1,
    })
    return Boolean(
      s1?.surface3d?.grid?.length &&
      s2?.surface3d?.grid?.length &&
      JSON.stringify(s1.surface3d) !== JSON.stringify(s2.surface3d),
    )
  } catch {
    return false
  }
}

/**
 * Gates incremental M1-M5 milestone suites when `E2E_READY_ONLY=1` is set.
 * In default / M6 mode (`E2E_READY_ONLY` unset), executes strictly so missing
 * contracts fail loudly.
 */
export function describeMilestone(milestoneId, title, requiredContracts, fn) {
  const readyOnly = process.env.E2E_READY_ONLY === '1'
  const ready = isContractReady(requiredContracts)
  if (readyOnly && !ready) {
    return describe.skipIf(true)(`[${milestoneId} pending] ${title}`, fn)
  }
  return describe(`${milestoneId} — ${title}`, fn)
}

/**
 * Loads a repository module via Vite's runtime transform pipeline.
 * Fails explicitly with a contract-level Vitest assertion if the file is absent
 * (never silently skips pending M1-M5 deliverables or crashes at transform time).
 */
export async function requireRepoModule(relPath, contractDescription = '') {
  const absPath = repoPath(relPath)
  const label = contractDescription ? ` (${contractDescription})` : ''
  expect(existsSync(absPath), `Missing contract module: ${relPath}${label}`).toBe(true)
  return import(/* @vite-ignore */ absPath)
}

export function requireExport(mod, exportName, contractDescription = '') {
  const label = contractDescription ? ` (${contractDescription})` : ''
  const present = Boolean(mod && exportName in mod && mod[exportName] !== undefined)
  expect(present, `Missing contract export "${exportName}"${label}`).toBe(true)
  return mod[exportName]
}

export async function requireApi(relPath, exportName, contractDescription = '') {
  const mod = await requireRepoModule(relPath, contractDescription)
  return requireExport(mod, exportName, contractDescription)
}

export function createIsolatedPinia() {
  const pinia = createPinia()
  setActivePinia(pinia)
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.clear()
  }
  return pinia
}

export function assertFinite(value, label = 'value') {
  expect(typeof value === 'number' && Number.isFinite(value), `Expected finite number for ${label}, got ${value}`).toBe(
    true,
  )
  return value
}

/**
 * Verifies strict causal prefix invariance: prefix [0..prefixLength-1] computed
 * on the truncated prefix must match prefix [0..prefixLength-1] computed on the
 * extended series (with future bars appended/mutated).
 */
export function assertCausalPrefixEqual(prefixOutput, fullOutput, prefixLength, label = 'causal-prefix') {
  expect(Array.isArray(prefixOutput), `${label}: prefixOutput must be an array`).toBe(true)
  expect(Array.isArray(fullOutput), `${label}: fullOutput must be an array`).toBe(true)
  expect(prefixOutput.length, `${label}: prefixOutput length`).toBe(prefixLength)
  expect(fullOutput.length, `${label}: fullOutput must cover prefixLength`).toBeGreaterThanOrEqual(prefixLength)
  for (let i = 0; i < prefixLength; i += 1) {
    expect(fullOutput[i], `${label}: future leakage detected at index ${i}`).toEqual(prefixOutput[i])
  }
}
