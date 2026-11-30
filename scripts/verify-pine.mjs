#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { DEFAULTS } from './verify-pine-equivalence.mjs'

const file = process.argv[2] || 'bl-esw-pinbar-market-lab.pine'
const content = readFileSync(file, 'utf8')
const lines = content.split(/\r?\n/)
const errors = []

const deprecatedCompatibilityStubs = [
  'bl-esw-pinbar-market-lab-cdx.pine',
  'bl-esw-pinbar-market-lab-pro-cc.pine',
  'bl-esw-pinbar-market-lab-pro-osc-cc.pine',
]

for (const stubPath of deprecatedCompatibilityStubs) {
  const stub = readFileSync(stubPath, 'utf8')
  if (!stub.includes('DEPRECATED COMPATIBILITY STUB') || !stub.includes('plot(na')) {
    errors.push(`${stubPath} must remain an inert compatibility stub`)
  }
  if (/\b(?:input\.|alertcondition\s*\(|strategy\.)/.test(stub)) {
    errors.push(`${stubPath} must not expose inputs, alerts, or strategy execution`)
  }
  if (!stub.includes(`research/archive/pine/${stubPath}`)) {
    errors.push(`${stubPath} must point to its frozen archive source`)
  }
}

if (!/^\/\/@version=(5|6)$/.test(lines[0] || '')) {
  errors.push('First line must be Pine version declaration')
}

if (!/shorttitle="([^"]{1,10})"/.test(content)) {
  errors.push('shorttitle must exist and be 10 chars or less')
}

for (const signal of ['Low Buy', 'Wait Stop', 'Deep Discount', 'Trim', 'No Chase']) {
  if (!content.includes(signal)) errors.push(`Missing chart signal: ${signal}`)
}

if (
  !content.includes('lab_buy') ||
  !content.includes('lab_sell') ||
  !content.includes('lab_wait_stop') ||
  !content.includes('lab_deep_discount') ||
  !content.includes('lab_overheat')
) {
  errors.push(
    'Missing core market lab signal variables (lab_buy / lab_sell / lab_wait_stop / lab_deep_discount / lab_overheat)',
  )
}

const names = new Map()
for (const match of content.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) {
  names.set(match[1], (names.get(match[1]) || 0) + 1)
}
const duplicates = [...names].filter(([, count]) => count > 1).map(([name]) => name)
if (duplicates.length) errors.push(`Duplicate variable definitions: ${duplicates.join(', ')}`)

if (/^\s*p_high\s*=/m.test(content)) {
  errors.push('Do not use p_high because it can collide with plot handles')
}

if (!/auto_adapt\s*=\s*input\.bool\(false,/.test(content)) {
  errors.push('auto_adapt must default to false to align with JS')
}
if (!/relax_mode\s*=\s*input\.bool\(false,/.test(content)) {
  errors.push('relax_mode must default to false to align with JS')
}

// Default engine mode must be v2.1 Exact (EWMA N_eff + Yang-Zhang + Exponential GetDelta)
if (!/engine_mode\s*=\s*input\.string\("v2\.1 Exact"/.test(content)) {
  errors.push('engine_mode must default to "v2.1 Exact"')
}

// Discontinuous GetDelta plots MUST use plot.style_linebr so TradingView never bridges across `na` gaps
for (const title of ['GetDelta Long Low', 'GetDelta Long High', 'GetDelta Short Low', 'GetDelta Short High']) {
  const plotRe = new RegExp(`plot\\([^\\n]*title="${title}"[^\\n]*style=plot\\.style_linebr`)
  if (!plotRe.test(content)) {
    errors.push(`Discontinuous plot "${title}" must specify style=plot.style_linebr to prevent diagonal gap bridges`)
  }
}

// Fixed artificial holding-horizon overrides remain forbidden (horizon H is prefix-derived)
for (const forbidden of [
  /holding_days\s*=\s*input\./,
  /formula_horizon_sessions\s*=\s*input\./,
  /formula_horizon_days\s*=\s*input\./,
  /target_return(?:_pct)?\s*=/,
  /formula_horizon_sessions\s*=\s*30\b/,
]) {
  if (forbidden.test(content)) errors.push(`Forbidden fixed-horizon override: ${forbidden}`)
}

for (const required of [
  'cost_half_life',
  'yz_half_life',
  'delta_slope',
  'delta_band_mode',
  'trading_sessions_per_year',
  'n_eff',
  'k_yz_opt',
  'v2_kappa_p_adj',
  'exp_ratio',
  'half_life_sessions',
  'cycle_side_short',
  'target_price',
  'target_source',
  'window_low_extreme',
  'window_high_extreme',
  'window_cycle_start',
  'window_structure_valid',
  'lower_cross_prices',
  'upper_cross_prices',
  'fallback_cycle_start',
  'scan_structure_valid',
  'cycle_start_price',
  'cycle_start_source',
  'cycle_direction',
  'anchor_gap',
  'target_gap',
  'recovery_fraction',
  'recovery_valid',
  'formula_horizon_raw_sessions',
  'formula_horizon_sessions',
  'dynamic_horizon_valid',
  'formula_ready',
  'lp_lower',
  'lp_upper',
  'position_label',
  'match_pct',
]) {
  if (!content.includes(required)) errors.push(`Missing required Pine variable: ${required}`)
}

const stdevCalls = [...content.matchAll(/ta\.stdev\(([^)]*)\)/g)]
for (const call of stdevCalls) {
  const args = call[1].split(',').map((s) => s.trim())
  if (args.length < 3 || args[2] !== 'false') {
    errors.push(`ta.stdev must pass biased=false third arg: ta.stdev(${call[1]})`)
  }
}

if (/ta\.atr\(/.test(content)) {
  errors.push('Do not call ta.atr directly; use EWMA / simple-mean TR to align with JS')
}

for (const name of Object.keys(DEFAULTS)) {
  if (!new RegExp(`(^|\\s)${name}\\s*=\\s*input\\.`, 'm').test(content)) {
    errors.push(`Missing input declaration for alignment field: ${name}`)
  }
}

if (errors.length) {
  for (const error of errors) console.error(error)
  process.exit(1)
}

console.log('Pine static checks passed')
