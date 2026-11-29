const DEFAULT_HALF_LIFE_BARS = 16

function resolveDecay({ decay, halfLifeBars } = {}) {
  if (Number.isFinite(decay) && decay > 0 && decay < 1) return decay
  const hl = Number.isFinite(halfLifeBars) && halfLifeBars > 0 ? halfLifeBars : DEFAULT_HALF_LIFE_BARS
  return Math.pow(2, -1 / hl)
}

function kishWeight(effN) {
  if (!Number.isFinite(effN) || effN <= 1) return 0
  return 0.34 / (1.34 + (effN + 1) / (effN - 1))
}

function extractBarTerms(row, prevClose) {
  const close = Number(row?.close)
  if (!Number.isFinite(close) || close <= 0) {
    return { validClose: false, validOhlc: false, nextPrevClose: prevClose }
  }
  const open = Number(row?.open)
  if (!Number.isFinite(open) || open <= 0) {
    return { validClose: true, validOhlc: false, nextPrevClose: close }
  }
  const rawHigh = Number(row?.high)
  const rawLow = Number(row?.low)
  const effHigh = Number.isFinite(rawHigh) ? Math.max(rawHigh, open, close) : Math.max(open, close)
  const effLow = Number.isFinite(rawLow) && rawLow > 0 ? Math.min(rawLow, open, close) : Math.min(open, close)
  const u = Math.log(effHigh / open)
  const d = Math.log(effLow / open)
  const c = Math.log(close / open)
  const rs = Math.max(0, u * (u - c) + d * (d - c))
  const hasOvernight = Number.isFinite(prevClose) && prevClose > 0
  const o = hasOvernight ? Math.log(open / prevClose) : null
  return {
    validClose: true,
    validOhlc: true,
    o,
    c,
    rs,
    nextPrevClose: close,
  }
}

export function computeYangZhangVolatility(rows, { nEff = null, barsPerYear = null, minSamples = 1 } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const minReq = Number.isInteger(minSamples) && minSamples >= 1 ? minSamples : 1

  let prevClose = null
  let nO = 0
  let meanO = 0
  let m2O = 0
  let nC = 0
  let meanC = 0
  let m2C = 0
  let rsSum = 0

  for (let i = 0; i < rows.length; i += 1) {
    const terms = extractBarTerms(rows[i], prevClose)
    prevClose = terms.nextPrevClose
    if (!terms.validOhlc) continue

    if (terms.o !== null) {
      nO += 1
      const deltaO = terms.o - meanO
      meanO += deltaO / nO
      m2O += deltaO * (terms.o - meanO)
    }

    nC += 1
    const deltaC = terms.c - meanC
    meanC += deltaC / nC
    m2C += deltaC * (terms.c - meanC)
    rsSum += terms.rs
  }

  if (nC < minReq) return null

  const overnightVar = nO > 1 ? Math.max(0, m2O / (nO - 1)) : 0
  const openCloseVar = nC > 1 ? Math.max(0, m2C / (nC - 1)) : 0
  const rogersSatchellVar = nC > 0 ? Math.max(0, rsSum / nC) : 0
  const resolvedNEff = Number.isFinite(nEff) && nEff > 0 ? nEff : nC
  const k = kishWeight(resolvedNEff)
  const varianceBar = Math.max(0, overnightVar + k * openCloseVar + (1 - k) * rogersSatchellVar)
  const sigmaBar = Math.sqrt(varianceBar)
  const annualVol = Number.isFinite(barsPerYear) && barsPerYear > 0 ? sigmaBar * Math.sqrt(barsPerYear) : null

  return {
    varianceBar,
    sigmaBar,
    annualVol,
    overnightVar,
    openCloseVar,
    rogersSatchellVar,
    k,
    nEff: resolvedNEff,
  }
}

export function buildYangZhangVolatilityPath(
  rows,
  { barsPerYear = null, nEffSeries = null, decay = null, halfLifeBars = DEFAULT_HALF_LIFE_BARS } = {},
) {
  if (!Array.isArray(rows) || rows.length === 0) return []
  const beta = resolveDecay({ decay, halfLifeBars })
  const betaSq = beta * beta
  const hasAnnualScale = Number.isFinite(barsPerYear) && barsPerYear > 0
  const annualFactor = hasAnnualScale ? Math.sqrt(barsPerYear) : null

  let prevClose = null
  let wO = 0
  let w2O = 0
  let meanO = 0
  let m2O = 0

  let wC = 0
  let w2C = 0
  let meanC = 0
  let m2C = 0
  let rsEwmaSum = 0

  return rows.map((row, index) => {
    const terms = extractBarTerms(row, prevClose)
    prevClose = terms.nextPrevClose

    if (terms.validOhlc) {
      if (terms.o !== null) {
        wO = beta * wO + 1
        w2O = betaSq * w2O + 1
        const deltaO = terms.o - meanO
        meanO += deltaO / wO
        m2O = beta * m2O + deltaO * (terms.o - meanO)
      } else {
        wO *= beta
        w2O *= betaSq
        m2O *= beta
      }

      wC = beta * wC + 1
      w2C = betaSq * w2C + 1
      const deltaC = terms.c - meanC
      meanC += deltaC / wC
      m2C = beta * m2C + deltaC * (terms.c - meanC)
      rsEwmaSum = beta * rsEwmaSum + terms.rs
    } else {
      wO *= beta
      w2O *= betaSq
      m2O *= beta
      wC *= beta
      w2C *= betaSq
      m2C *= beta
      rsEwmaSum *= beta
    }

    const nTimeO = w2O > 0 ? (wO * wO) / w2O : 0
    const nTimeC = w2C > 0 ? (wC * wC) / w2C : 0
    const overnightVar = nTimeO > 1 && wO > 0 ? Math.max(0, (nTimeO / (nTimeO - 1)) * (m2O / wO)) : 0
    const openCloseVar = nTimeC > 1 && wC > 0 ? Math.max(0, (nTimeC / (nTimeC - 1)) * (m2C / wC)) : 0
    const rogersSatchellVar = wC > 0 ? Math.max(0, rsEwmaSum / wC) : 0

    const hasExternalNEff = Array.isArray(nEffSeries) || ArrayBuffer.isView(nEffSeries)
    const extNEff = hasExternalNEff && index < nEffSeries.length ? Number(nEffSeries[index]) : NaN
    const effN = Number.isFinite(extNEff) && extNEff > 0 ? extNEff : nTimeC
    const k = kishWeight(effN)
    const varianceBar = Math.max(0, overnightVar + k * openCloseVar + (1 - k) * rogersSatchellVar)
    const sigmaBar = Math.sqrt(varianceBar)
    const annualVol = annualFactor !== null ? sigmaBar * annualFactor : null

    return {
      sigmaBar,
      annualVol,
      varianceBar,
      k,
      nEff: effN,
    }
  })
}
