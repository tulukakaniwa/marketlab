import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { expect } from 'vitest'

export const REPO_ROOT = import.meta.url.startsWith('file:')
  ? resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  : process.cwd()

export function repoPath(relPath) {
  return resolve(REPO_ROOT, relPath)
}

export function hasRepoFile(relPath) {
  return existsSync(repoPath(relPath))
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
