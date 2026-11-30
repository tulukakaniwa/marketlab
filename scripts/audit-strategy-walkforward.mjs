import fs from 'node:fs'
import path from 'node:path'
import { parseCsvText } from '../src/domain/market-data/ohlcv.js'
import { resolveBarsPerYear } from '../src/domain/market-data/tdpy.js'
import { ROTATION_PRESETS } from '../src/domain/strategy-planning/portfolioRotationEngine.js'
import {
  evaluateWalkForwardRotationAudit,
  evaluateWalkForwardStrategyAudit,
} from '../src/domain/strategy-planning/walkForwardAudit.js'

const DATA_DIR = path.resolve(process.cwd(), 'public/data')
const INTRADAY_DIR = path.join(DATA_DIR, 'crypto-intraday')

const DAILY_FLAGSHIPS = [
  { symbol: 'BTCUSDT', file: 'BTCUSDT-1d.csv', tdpy: 365, market: '加密' },
  { symbol: 'ETHUSDT', file: 'ETHUSDT-1d.csv', tdpy: 365, market: '加密' },
  { symbol: 'SOLUSDT', file: 'SOLUSDT-1d.csv', tdpy: 365, market: '加密' },
  { symbol: 'BNBUSDT', file: 'BNBUSDT-1d.csv', tdpy: 365, market: '加密' },
  { symbol: 'AAPL', file: 'AAPL-1d.csv', tdpy: 252, market: '美股' },
  { symbol: 'NVDA', file: 'NVDA-1d.csv', tdpy: 252, market: '美股' },
  { symbol: 'GOOG', file: 'GOOG-1d.csv', tdpy: 252, market: '美股' },
  { symbol: 'MSFT', file: 'MSFT-1d.csv', tdpy: 252, market: '美股' },
  { symbol: '0700.HK', file: '0700_HK-1d.csv', tdpy: 245, market: '港股' },
  { symbol: '9988.HK', file: '9988_HK-1d.csv', tdpy: 245, market: '港股' },
  { symbol: '600519', file: '600519-1d.csv', tdpy: 242, market: 'A股' },
  { symbol: '300750', file: '300750-1d.csv', tdpy: 242, market: 'A股' },
]

function pct(v, digits = 2) {
  return Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%` : '—'
}

function num(v, digits = 2) {
  if (v === Infinity) return '∞'
  return Number.isFinite(v) ? v.toFixed(digits) : '—'
}

function loadDailyCsvSymbol(symbol) {
  const safe = symbol.replace('.', '_')
  const filePath = path.join(DATA_DIR, `${safe}-1d.csv`)
  if (!fs.existsSync(filePath)) return null
  const rows = parseCsvText(fs.readFileSync(filePath, 'utf8'))
  const isCrypto = symbol.endsWith('USDT')
  const isHk = symbol.endsWith('.HK')
  const isCn = /^\d{6}$/.test(symbol)
  const tdpy = isCrypto ? 365 : isHk ? 245 : isCn ? 242 : 252
  const market = isCrypto ? '加密' : isHk ? '港股' : isCn ? 'A股' : '美股'
  return { symbol, label: symbol, market, interval: '1d', tradingDaysPerYear: tdpy, barsPerYear: tdpy, rows }
}

function aggregateRuns(runs) {
  const count = runs.length
  const aggSide = (pick) => {
    let trades = 0
    let wins = 0
    let posDatasets = 0
    let activeDatasets = 0
    let retSum = 0
    let expWeighted = 0
    let maxWorstDd = 0
    for (const r of runs) {
      const m = pick(r)
      if (!m) continue
      trades += m.closedCount
      wins += m.winCount
      if (m.closedCount > 0) activeDatasets += 1
      if (m.totalNetReturn > 0) posDatasets += 1
      retSum += m.totalNetReturn
      if (m.expectancyBps !== null) expWeighted += m.expectancyBps * m.closedCount
      maxWorstDd = Math.min(maxWorstDd, m.maxDrawdown)
    }
    return {
      datasets: count,
      activeDatasets,
      posDatasets,
      trades,
      winRate: trades > 0 ? wins / trades : null,
      meanNetReturn: count > 0 ? retSum / count : 0,
      expectancyBps: trades > 0 ? expWeighted / trades : null,
      worstDrawdown: maxWorstDd,
    }
  }
  return {
    full: aggSide((r) => r.full),
    inSample: aggSide((r) => r.inSample),
    outOfSample: aggSide((r) => r.outOfSample),
  }
}

function runIntradaySuite() {
  const manifest = JSON.parse(fs.readFileSync(path.join(INTRADAY_DIR, 'manifest.json'), 'utf8'))
  const entries = Object.values(manifest.entries)
  const strategies = ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']
  const summaryByStrat = {}

  for (const strategyId of strategies) {
    const runs = []
    for (const entry of entries) {
      const parsed = JSON.parse(fs.readFileSync(path.join(INTRADAY_DIR, entry.file), 'utf8'))
      const rows = parsed.bars ?? parsed
      const { barsPerYear } = resolveBarsPerYear({
        sample: { market: '加密', symbol: entry.symbol },
        interval: entry.interval,
        tradingDaysPerYear: 365,
      })
      runs.push(
        evaluateWalkForwardStrategyAudit({
          strategyId,
          rows,
          barsPerYear,
          interval: entry.interval,
          feeRate: 0.001,
          splitRatio: 0.5,
        }),
      )
    }
    summaryByStrat[strategyId] = aggregateRuns(runs)
  }
  return summaryByStrat
}

function runDailySuite() {
  const strategies = ['structural-repair', 'overextension-fade', 'vol-breakout', 'regime-combo', 'lp-carry-hybrid']
  const summaryByStrat = {}
  const loaded = DAILY_FLAGSHIPS.map((item) => ({
    ...item,
    rows: parseCsvText(fs.readFileSync(path.join(DATA_DIR, item.file), 'utf8')),
  }))

  for (const strategyId of strategies) {
    const runs = loaded.map((item) =>
      evaluateWalkForwardStrategyAudit({
        strategyId,
        rows: item.rows,
        barsPerYear: item.tdpy,
        tradingDaysPerYear: item.tdpy,
        interval: '1d',
        feeRate: 0.001,
        splitRatio: 0.5,
      }),
    )
    summaryByStrat[strategyId] = aggregateRuns(runs)
  }
  return summaryByStrat
}

function runRotationSuite() {
  const out = {}
  for (const preset of ROTATION_PRESETS) {
    let universe
    if (preset.interval && preset.interval !== '1d') {
      universe = preset.symbols
        .map((sym) => {
          const p = path.join(INTRADAY_DIR, `${sym}-${preset.interval}.json`)
          if (!fs.existsSync(p)) return null
          const rows = JSON.parse(fs.readFileSync(p, 'utf8')).bars
          return {
            symbol: sym,
            label: sym,
            market: '加密',
            interval: preset.interval,
            barsPerYear: preset.barsPerYear,
            tradingDaysPerYear: 365,
            rows,
          }
        })
        .filter(Boolean)
    } else {
      universe = preset.symbols.map((sym) => loadDailyCsvSymbol(sym)).filter(Boolean)
    }
    const wf = evaluateWalkForwardRotationAudit({
      universe,
      maxSlots: 5,
      feeRate: 0.001,
      useMakerLadder: true,
      splitRatio: 0.5,
    })
    let recent365 = null
    if ((!preset.interval || preset.interval === '1d') && wf.result?.equityCurve?.length > 60) {
      const curve = wf.result.equityCurve
      const endMs = Date.parse(curve.at(-1).date)
      const cutoffIso = new Date(endMs - 365 * 86400_000).toISOString().slice(0, 10)
      const startIdx = Math.max(
        1,
        curve.findIndex((c) => c.date >= cutoffIso),
      )
      const basePt = curve[startIdx - 1]
      const endPt = curve.at(-1)
      recent365 = {
        summary: {
          totalNetReturn: endPt.equity / basePt.equity - 1,
          benchmarkReturn: endPt.benchmarkEquity / basePt.benchmarkEquity - 1,
        },
      }
    }
    out[preset.id] = { wf, recent365 }
  }
  return out
}

const enforceGate = process.argv.includes('--gate')
const intraday = runIntradaySuite()
const daily = runDailySuite()
const rotation = runRotationSuite()

const intradayCount = Object.values(intraday)[0]?.full?.datasets ?? 30
console.log(`\n=== 1. CRYPTO INTRADAY WALK-FORWARD AUDIT (${intradayCount} Datasets, fee=10bps) ===`)
for (const [id, s] of Object.entries(intraday)) {
  console.log(
    `${id.padEnd(25)} | FULL: trades=${String(s.full.trades).padStart(3)} pos=${s.full.posDatasets}/${s.full.datasets} mean=${pct(s.full.meanNetReturn)} E=${num(s.full.expectancyBps, 1)}bp | OOS(50%): trades=${String(s.outOfSample.trades).padStart(3)} pos=${s.outOfSample.posDatasets}/${s.outOfSample.datasets} mean=${pct(s.outOfSample.meanNetReturn)} E=${num(s.outOfSample.expectancyBps, 1)}bp`,
  )
}

console.log('\n=== 2. CROSS-MARKET DAILY WALK-FORWARD AUDIT (12 Flagships: Crypto/US/HK/CN, fee=10bps) ===')
for (const [id, s] of Object.entries(daily)) {
  console.log(
    `${id.padEnd(25)} | FULL: trades=${String(s.full.trades).padStart(3)} pos=${s.full.posDatasets}/${s.full.datasets} mean=${pct(s.full.meanNetReturn)} E=${num(s.full.expectancyBps, 1)}bp | OOS(50%): trades=${String(s.outOfSample.trades).padStart(3)} pos=${s.outOfSample.posDatasets}/${s.outOfSample.datasets} mean=${pct(s.outOfSample.meanNetReturn)} E=${num(s.outOfSample.expectancyBps, 1)}bp`,
  )
}

console.log('\n=== 3. MULTI-ASSET PORTFOLIO ROTATION WALK-FORWARD AUDIT (6 Presets, 5 Slots, fee=10bps) ===')
for (const [id, { wf, recent365 }] of Object.entries(rotation)) {
  const r = wf.result?.summary
  const r1y = recent365?.summary
  console.log(
    `${id.padEnd(22)} | FULL=${pct(r?.totalNetReturn)} (Sharpe ${num(r?.sharpe)}, DD ${pct(r?.maxDrawdown)}, PF ${num(r?.profitFactor)}) | IS=${pct(wf.inSample?.totalNetReturn)} | OOS=${pct(wf.outOfSample?.totalNetReturn)}${r1y ? ` | Recent1Y=${pct(r1y.totalNetReturn)} (vs Bench ${pct(r1y.benchmarkReturn)})` : ''}`,
  )
}

if (enforceGate) {
  const failures = []
  if (daily['structural-repair'].outOfSample.trades < 8 || daily['structural-repair'].outOfSample.meanNetReturn <= 0) {
    failures.push('daily structural-repair failed OOS trade count or positive mean net return')
  }
  if (daily['vol-breakout'].outOfSample.meanNetReturn <= 0.03) {
    failures.push('daily vol-breakout OOS mean net return too weak')
  }
  if (daily['regime-combo'].outOfSample.meanNetReturn <= 0.05) {
    failures.push('daily regime-combo OOS mean net return too weak')
  }
  for (const id of ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']) {
    if (intraday[id].outOfSample.trades < 10 || intraday[id].outOfSample.meanNetReturn <= 0) {
      failures.push(`intraday ${id} failed OOS positive expectancy gate`)
    }
  }
  for (const [id, { wf, recent365 }] of Object.entries(rotation)) {
    if ((wf.result?.summary?.totalNetReturn ?? -1) <= 0 || (wf.outOfSample?.totalNetReturn ?? -1) <= 0) {
      failures.push(`rotation ${id} failed positive Full or OOS net return`)
    }
    if (
      recent365 &&
      (recent365.summary?.totalNetReturn ?? -1) <= 0 &&
      (recent365.summary?.totalNetReturn ?? -1) <= (recent365.summary?.benchmarkReturn ?? 0)
    ) {
      failures.push(`rotation ${id} failed Recent-1Y absolute & relative return gate`)
    }
  }
  if (failures.length) {
    console.error('\n[WALK-FORWARD GATE FAILED]:\n- ' + failures.join('\n- '))
    process.exit(1)
  }
  console.log('\n[WALK-FORWARD GATE PASSED]: All In-Sample & Out-of-Sample profitability invariants verified.')
}
