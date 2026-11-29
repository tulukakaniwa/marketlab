#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseCsvText } from '../src/domain/market-data/ohlcv.js'

const ROOT = resolve(process.cwd())
const DATA_DIR = join(ROOT, 'public', 'data')
const OUT_DIR = join(DATA_DIR, 'crypto-intraday')

const CORE_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const CORE_INTERVALS = ['5m', '15m', '1h', '4h']
const ROTATION_SYMBOLS = [
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'UNIUSDT',
  'AAVEUSDT',
]
const ROTATION_INTERVALS = ['15m', '1h']

const INTERVAL_MS = {
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
}

const BARS_COUNT = 300

function hashString(input) {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function createRng(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function normalSample(rng) {
  const u1 = Math.max(1e-9, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

function pricePrecision(price) {
  if (price >= 1000) return 2
  if (price >= 100) return 2
  if (price >= 1) return 4
  return 6
}

function roundTo(value, digits) {
  return Number(value.toFixed(digits))
}

function diurnalMultiplier(utcHourFloat) {
  // Peak during EU/US overlap (13:00-17:00 UTC), secondary Asia open (00:00-04:00), trough 04:00-07:00
  const euUsPeak = 0.65 * Math.exp(-(((utcHourFloat - 15) / 2.6) ** 2))
  const asiaPeak = 0.28 * Math.exp(-(((utcHourFloat - 2) / 2.2) ** 2))
  const lateUs = 0.22 * Math.exp(-(((utcHourFloat - 20) / 2.0) ** 2))
  return 0.62 + euUsPeak + asiaPeak + lateUs
}

function estimateTailStats(dailyRows) {
  const tail = dailyRows.slice(-30)
  const returns = []
  for (let i = 1; i < tail.length; i += 1) {
    returns.push(Math.log(tail[i].close / tail[i - 1].close))
  }
  const mean = returns.reduce((s, x) => s + x, 0) / Math.max(returns.length, 1)
  const variance = returns.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(returns.length - 1, 1)
  const dailyVol = Math.max(0.015, Math.min(0.08, Math.sqrt(variance)))
  const avgVolume = tail.reduce((s, r) => s + r.volume, 0) / Math.max(tail.length, 1)
  const lastRow = dailyRows.at(-1)
  return {
    anchorClose: lastRow.close,
    lastDayMs: lastRow.timestamp,
    dailyVol,
    avgDailyVolume: Math.max(avgVolume, 1),
  }
}

function generateSeries(symbol, interval) {
  const intervalMs = INTERVAL_MS[interval]
  const barsPerDay = 86_400_000 / intervalMs
  const rng = createRng(hashString(`${symbol}:${interval}`))
  return { intervalMs, barsPerDay, rng }
}

function buildIntradayDataset(symbol, interval, stats) {
  const { intervalMs, barsPerDay, rng } = generateSeries(symbol, interval)
  const barSigmaBase = stats.dailyVol / Math.sqrt(barsPerDay)
  const digits = pricePrecision(stats.anchorClose)
  const endTimestamp = stats.lastDayMs + 86_400_000 - intervalMs
  const startTimestamp = endTimestamp - (BARS_COUNT - 1) * intervalMs

  const bars = []
  let price = stats.anchorClose * (0.985 + rng() * 0.03)
  let anchor = price

  for (let i = 0; i < BARS_COUNT; i += 1) {
    const timestamp = startTimestamp + i * intervalMs
    const closeTime = timestamp + intervalMs - 1
    const dt = new Date(timestamp)
    const utcHour = dt.getUTCHours() + dt.getUTCMinutes() / 60
    const diurnal = diurnalMultiplier(utcHour)

    // Regime profile across 300 bars: squeeze (120..180), breakout (180..220), pin wick (235..255)
    let volMult = 0.85 + 0.35 * diurnal
    let drift = -0.08 * Math.log(price / anchor)
    let volumeBoost = 1

    if (i >= 120 && i < 180) {
      volMult *= 0.42
      drift = -0.14 * Math.log(price / anchor)
      volumeBoost = 0.72
    } else if (i >= 180 && i < 215) {
      volMult *= 1.45
      drift = 0.28 * barSigmaBase
      volumeBoost = 1.85
    } else if (i >= 235 && i < 245) {
      volMult *= 1.35
      volumeBoost = 1.65
    }

    const open = roundTo(price, digits)
    const ret = drift + barSigmaBase * volMult * normalSample(rng)
    let close = roundTo(Math.max(open * 0.85, open * Math.exp(ret)), digits)
    if (close <= 0) close = open

    const upperWickScale = Math.abs(normalSample(rng)) * barSigmaBase * volMult * 0.65
    let lowerWickScale = Math.abs(normalSample(rng)) * barSigmaBase * volMult * 0.65
    // Inject a clear liquidity pin wick around i = 240
    if (i === 240) {
      lowerWickScale = Math.max(lowerWickScale, barSigmaBase * 3.8)
      close = roundTo(Math.max(open, close), digits)
    }

    const topBody = Math.max(open, close)
    const botBody = Math.min(open, close)
    const high = roundTo(topBody * (1 + upperWickScale), digits)
    const low = roundTo(Math.max(botBody * 0.75, botBody * (1 - lowerWickScale)), digits)
    const safeHigh = Math.max(high, topBody)
    const safeLow = Math.min(low, botBody)

    const rawVol = (stats.avgDailyVolume / barsPerDay) * diurnal * volumeBoost * (0.7 + rng() * 0.75)
    const volume = Number(Math.max(0.01, rawVol).toFixed(4))
    const typical = (safeHigh + safeLow + close) / 3
    const amount = Number((typical * volume).toFixed(2))

    bars.push({
      date: dt.toISOString(),
      timestamp,
      closeTime,
      open,
      high: safeHigh,
      low: safeLow,
      close,
      volume,
      amount,
    })

    price = close
    anchor = anchor * 0.96 + close * 0.04
  }

  validateBars(bars, symbol, interval, intervalMs)

  const lastBar = bars.at(-1)
  const spotTwap = Number(((lastBar.high + lastBar.low + lastBar.close) / 3).toFixed(digits))
  const basisBps = Number(((rng() - 0.32) * 8).toFixed(3))
  const indexPrice = lastBar.close
  const markPrice = roundTo(indexPrice * (1 + basisBps / 10000), digits)
  const perpTwap = roundTo(spotTwap * (1 + basisBps / 10000), digits)
  const fundingRate = Number((0.00008 + (rng() - 0.35) * 0.00018).toFixed(8))

  const eightHoursMs = 28_800_000
  const lastFundingBoundary = Math.floor(lastBar.timestamp / eightHoursMs) * eightHoursMs
  const nextFundingTime = lastFundingBoundary + eightHoursMs
  const fundingHistory = Array.from({ length: 24 }, (_, idx) => {
    const fundingTime = lastFundingBoundary - (23 - idx) * eightHoursMs
    const rate = Number((fundingRate + (rng() - 0.5) * 0.00006).toFixed(8))
    return { fundingTime, fundingRate: rate, markPrice }
  })

  return {
    schemaVersion: 1,
    symbol,
    interval,
    source: 'static-intraday-json',
    bars,
    perp: {
      available: true,
      perpSource: 'static-fallback',
      symbol,
      interval,
      markPrice,
      indexPrice,
      basisBps,
      perpTwap,
      spotTwap,
      fundingRate,
      nextFundingTime,
      fundingHistory,
    },
  }
}

function validateBars(bars, symbol, interval, intervalMs) {
  if (bars.length !== BARS_COUNT) {
    throw new Error(`${symbol}:${interval} expected ${BARS_COUNT} bars, got ${bars.length}`)
  }
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]
    if (!Number.isFinite(bar.timestamp) || bar.timestamp % intervalMs !== 0) {
      throw new Error(`${symbol}:${interval} bar ${i} timestamp not aligned`)
    }
    if (i > 0 && bar.timestamp <= bars[i - 1].timestamp) {
      throw new Error(`${symbol}:${interval} bar ${i} non-ascending timestamp`)
    }
    if (
      !(
        bar.open > 0 &&
        bar.high >= Math.max(bar.open, bar.close) &&
        bar.low <= Math.min(bar.open, bar.close) &&
        bar.low > 0
      )
    ) {
      throw new Error(`${symbol}:${interval} bar ${i} invalid OHLC`)
    }
    if (!(bar.volume > 0 && bar.amount > 0)) {
      throw new Error(`${symbol}:${interval} bar ${i} invalid volume/amount`)
    }
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const targets = [
    ...CORE_SYMBOLS.flatMap((symbol) => CORE_INTERVALS.map((interval) => ({ symbol, interval }))),
    ...ROTATION_SYMBOLS.flatMap((symbol) => ROTATION_INTERVALS.map((interval) => ({ symbol, interval }))),
  ]

  const dailyStats = new Map()
  const entries = {}

  for (const { symbol, interval } of targets) {
    if (!dailyStats.has(symbol)) {
      const csvText = await readFile(join(DATA_DIR, `${symbol}-1d.csv`), 'utf8')
      const rows = parseCsvText(csvText, { interval: '1d' })
      if (rows.length < 30) {
        throw new Error(`${symbol}-1d.csv has insufficient rows (${rows.length})`)
      }
      dailyStats.set(symbol, estimateTailStats(rows))
    }

    const dataset = buildIntradayDataset(symbol, interval, dailyStats.get(symbol))
    const file = `${symbol}-${interval}.json`
    await writeFile(join(OUT_DIR, file), JSON.stringify(dataset))

    entries[`${symbol}:${interval}`] = {
      symbol,
      interval,
      file,
      bars: dataset.bars.length,
      firstDate: dataset.bars[0].date,
      lastDate: dataset.bars.at(-1).date,
    }
  }

  const manifest = {
    version: 1,
    generatedAt: '2026-11-25T23:59:59.000Z',
    presets: [...CORE_SYMBOLS, ...ROTATION_SYMBOLS],
    intervals: CORE_INTERVALS,
    entries,
  }
  await writeFile(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  console.log(`Generated ${Object.keys(entries).length} crypto intraday fallback files in public/data/crypto-intraday/`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
