#!/usr/bin/env node

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildSyntheticCkGeometryState,
  deriveAdaptiveWindowSpec,
  empiricalDeviationStats,
  isPositiveMonotonicMeanReversion,
  passesAshareShebaoFilter,
  scoreFreshnessEvidence,
} from '../.agents/skills/china-stock-selection/scripts/selection-helpers.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SKILL_SCRIPTS = '.agents/skills/china-stock-selection/scripts'
const runJson = (script, args) =>
  JSON.parse(
    execFileSync(process.execPath, [`${SKILL_SCRIPTS}/${script}`, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    }),
  )

// 1. In-process unit checks on selection-helpers.mjs
const win = deriveAdaptiveWindowSpec({ tradingDaysPerYear: 242, visibleRows: 242 })
assert.equal(win.minimumRequiredRows, Math.ceil(Math.sqrt(242)))
assert.equal(win.analysisWindowRows, 242)
assert.equal(win.causal, true)
assert.equal(win.futureRowsUsed, false)
assert.equal(deriveAdaptiveWindowSpec({ tradingDaysPerYear: 0, visibleRows: 50 }).status, 'missing-input')

assert.equal(
  isPositiveMonotonicMeanReversion({
    isMeanReverting: true,
    decayMode: 'monotonic-decay',
    arCoefficient: 0.8,
    halfLifeSessions: 3.1,
  }),
  true,
)
assert.equal(
  isPositiveMonotonicMeanReversion({
    isMeanReverting: true,
    decayMode: 'oscillating-decay',
    arCoefficient: -0.8,
    halfLifeSessions: 3.1,
  }),
  false,
)
assert.equal(
  isPositiveMonotonicMeanReversion({
    isMeanReverting: false,
    decayMode: 'non-stationary',
    arCoefficient: 1,
    halfLifeSessions: null,
  }),
  false,
)

const emp = empiricalDeviationStats([1, 2, 3, 4, 5], 1)
assert.deepEqual(
  { p: emp.percentilePct, l: emp.lowerTailPct, u: emp.upperTailPct, t: emp.twoSidedTailPct },
  { p: 20, l: 20, u: 100, t: 40 },
)
assert.equal(empiricalDeviationStats([], 1), null)

const whitelist = new Set(['000001'])
assert.equal(passesAshareShebaoFilter({ market: 'A股', symbol: '000001' }, whitelist, true), true)
assert.equal(passesAshareShebaoFilter({ market: 'A股', symbol: '000002' }, whitelist, true), false)
assert.equal(passesAshareShebaoFilter({ market: '港股', symbol: '00002_HK' }, whitelist, true), true)

const ckAnchor = buildSyntheticCkGeometryState({ costAnchor: 100, atrPercent: 0.1 }, { close: 100 })
const ckLow = buildSyntheticCkGeometryState({ costAnchor: 100, atrPercent: 0.1 }, { close: 90 })
assert.equal(ckAnchor.normalizedValue, 1)
assert.equal(ckAnchor.region, 'range')
assert.equal(ckLow.region, 'token0')

assert.equal(
  scoreFreshnessEvidence({ staleDays: 10, totalRows: 484, tradingDaysPerYear: 242, minimumRequiredRows: 121 }).score,
  8,
)
assert.equal(
  scoreFreshnessEvidence({ staleDays: 11, totalRows: 484, tradingDaysPerYear: 242, minimumRequiredRows: 121 }).score,
  3,
)

// 2. Fast HK smoke checks: screen + replay
const screen = runJson('screen-cn-stocks.mjs', ['--market', '港股', '--top', '1', '--format', 'json'])
assert.equal(screen.schemaVersion, 'china-stock-selection.screen.v3')
assert.equal(screen.ranked.length, 1)
const top = screen.ranked[0]
for (const key of ['dataState', 'scoreStatus', 'candidateStatus', 'executionStatus']) assert.ok(key in top)
for (const key of ['longLow', 'longCost', 'longHigh']) assert.ok(Number.isFinite(top.formula.deltaBands[key]))
assert.ok(Number.isFinite(top.formula.cost.anchor) && Number.isFinite(top.formula.meanReversion.arCoefficient))
assert.equal(top.formula.options.status, 'missing-input')

const replay = runJson('replay-short-hold.mjs', [
  '--profile',
  'combo',
  '--mode',
  'replay',
  '--market',
  '港股',
  '--fee',
  '0',
  '--min-z',
  '0.5',
  '--min-distance',
  '2',
  '--max-distance',
  '50',
  '--ck-geometry-max',
  '50',
  '--max-hl',
  '50',
  '--min-slope',
  '-10',
  '--max-slope',
  '10',
  '--target',
  '0.01',
  '--format',
  'json',
])
assert.equal(replay.schemaVersion, 'china-stock-selection.replay.v4')
assert.equal(replay.config.intrabarPolicy, 'stop-first-conservative-when-both-hit')
assert.ok(replay.trades.length > 0)
const sampleTrade = replay.trades[0]
for (const key of ['dataState', 'scoreStatus', 'candidateStatus', 'executionStatus']) assert.ok(key in sampleTrade)
assert.ok(sampleTrade.targetRecoveryFraction > 0 && sampleTrade.targetRecoveryFraction < 1)
assert.equal(sampleTrade.appliedHorizonSessions, Math.ceil(sampleTrade.modelHorizonRaw))
assert.ok(Math.abs(sampleTrade.netReturnPct - sampleTrade.grossReturnPct) <= 0.02)

console.log(`skill runtime functional check passed (screen=1, replayTrades=${replay.trades.length})`)
