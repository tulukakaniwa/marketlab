import {
  getNativeIndicator,
  registerNativeIndicator,
  registerRendererLayer,
  unregisterNativeIndicator,
  unregisterRendererLayer,
} from '@luxalgo/vela/plugin'
import { paintImpactReferenceMap } from './impactReferencePainter.js'
import { paintIntradayOverlays, paintV2Bands } from './velaIntradayPainter.js'
import { toVelaTime } from './velaResearchAdapter.js'

export const LAB_QUANT_LAYER_ID = 'lab-v2-quant-layer'
export const LAB_MARKERS_STUDY_ID = 'lab-v2-markers'
export const LAB_SUBPANE_PREFIX = 'lab-v2-subpane-'

const SUBPANE_SPECS = Object.freeze([
  { id: 'greeks', title: 'Lab · Greeks' },
  { id: 'lp', title: 'Lab · LP 情景 / 链上' },
  { id: 'carry', title: 'Lab · Funding / Carry' },
  { id: 'equity', title: 'Lab · 回放权益' },
])

export const QUANT_LAYER_INPUTS_SCHEMA = Object.freeze([
  {
    key: 'costHalfLifeBars',
    title: '成本/波动半衰期 h (bars)',
    type: 'int',
    defval: 16,
    min: 4,
    max: 120,
    step: 1,
    group: '核心算子参数',
  },
  {
    key: 'deltaSlope',
    title: 'GetDelta 局部斜率 d',
    type: 'float',
    defval: 0.3,
    min: 0.05,
    max: 0.95,
    step: 0.05,
    group: '核心算子参数',
  },
  {
    key: 'showCostBand',
    title: '显示 N_eff 成本锚与成本带',
    type: 'bool',
    defval: true,
    group: '主图轨道开关',
  },
  {
    key: 'showDeltaBand',
    title: '显示指数 GetDelta 价格带',
    type: 'bool',
    defval: true,
    group: '主图轨道开关',
  },
  {
    key: 'deltaBandMode',
    title: 'GetDelta 多空显示侧',
    type: 'string',
    defval: 'auto',
    options: ['auto', 'long', 'short', 'both'],
    group: '主图轨道开关',
  },
  {
    key: 'showSessionVwap',
    title: '显示 UTC 00:00 VWAP',
    type: 'bool',
    defval: true,
    group: '日内与执行线',
  },
  {
    key: 'showFundingVwap',
    title: '显示 8h 资金费率锚',
    type: 'bool',
    defval: true,
    group: '日内与执行线',
  },
  {
    key: 'showMakerLadder',
    title: '显示 √P 限价梯队与吸收壁',
    type: 'bool',
    defval: true,
    group: '日内与执行线',
  },
  {
    key: 'showResonance',
    title: '显示 LP/Gamma 共振区',
    type: 'bool',
    defval: true,
    group: '日内与执行线',
  },
  {
    key: 'showImpactMap',
    title: '显示研究价位映射',
    type: 'bool',
    defval: true,
    group: '日内与执行线',
  },
  {
    key: 'lineWidth',
    title: '轨道线宽 (px)',
    type: 'float',
    defval: 1.25,
    min: 0.75,
    max: 3.0,
    step: 0.25,
    group: '视觉样式',
  },
  {
    key: 'showBandFill',
    title: '显示走廊浅底填充',
    type: 'bool',
    defval: true,
    group: '视觉样式',
  },
  {
    key: 'ladderSpan',
    title: '挂单/吸收壁横线跨度',
    type: 'string',
    defval: 'right-shelf',
    options: ['right-shelf', 'full'],
    group: '视觉样式',
  },
])

export function defaultQuantLayerInputs() {
  return Object.fromEntries(QUANT_LAYER_INPUTS_SCHEMA.map((item) => [item.key, item.defval]))
}

let registered = false
const quantContexts = new WeakMap()
const quantInputListeners = new WeakMap()
const markerContexts = new WeakMap()
const markerPayloads = new WeakMap()
const subpaneContexts = new WeakMap()
const subpanePayloads = new WeakMap()
const readyListeners = new WeakMap()

export function ensureVelaQuantLayerRegistered() {
  if (registered) return
  registered = true

  registerRendererLayer({
    id: LAB_QUANT_LAYER_ID,
    placement: 'above-data',
    repaintOnCursor: true,
    create() {
      let canvas = null
      return {
        mount(value) {
          canvas = value
        },
        render({ data, coords, bounds, scale, theme }) {
          const ctx = canvas?.getContext('2d')
          if (!ctx) return
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          if (!data || data.destroyed || data.hidden || !coords || !bounds) return

          const dpr = coords.dpr || 1
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          const dark = isDarkBackground(theme?.background)
          const projectX = (date) => coords.timeToX(typeof date === 'number' ? date : toVelaTime(date))
          const projectY = (price) => coords.priceToY(price, scale, bounds)
          const paneBounds = { left: 0, top: bounds.top, width: coords.width, height: bounds.height }

          paintV2Bands(ctx, {
            costPath: data.costPath ?? [],
            formulaPath: data.formulaPath ?? [],
            showCostBand: Boolean(data.showCostBand),
            showDeltaBand: Boolean(data.showDeltaBand),
            deltaBandMode: data.deltaBandMode ?? 'auto',
            lineWidth: data.lineWidth ?? 1.25,
            showBandFill: data.showBandFill !== false,
            dark,
            projectX,
            projectY,
            bounds: paneBounds,
          })
          paintImpactReferenceMap(ctx, {
            snapshot: data.impactMap,
            enabled: Boolean(data.impactEnabled),
            dark,
            projectX,
            projectY,
            bounds: paneBounds,
            barSpacing: coords.pxPerBar?.() ?? 8,
          })
          paintIntradayOverlays(ctx, {
            overlays: data.intradayOverlays,
            dark,
            lineWidth: data.lineWidth ?? 1.25,
            showBandFill: data.showBandFill !== false,
            ladderSpan: data.ladderSpan ?? 'right-shelf',
            projectX,
            projectY,
            bounds: paneBounds,
          })
          data.onPaint?.()
        },
        destroy() {
          canvas = null
        },
      }
    },
  })

  if (!getNativeIndicator(LAB_QUANT_LAYER_ID)) {
    registerNativeIndicator({
      type: LAB_QUANT_LAYER_ID,
      title: 'Market Lab Quant v2.1',
      shortTitle: 'ML Quant',
      paneHint: 'price',
      overlay: true,
      legend: true,
      isSupported: () => true,
      inputsSchema: () => [...QUANT_LAYER_INPUTS_SCHEMA],
      defaultInputs: defaultQuantLayerInputs,
      create() {
        let context = null
        return {
          start(ctx) {
            context = ctx
            quantContexts.set(ctx.data, ctx)
            ctx.emit({ series: [] })
            readyListeners.get(ctx.data)?.(ctx)
          },
          onBars() {},
          onViewport() {},
          setInputs(nextInputs) {
            context?.emit({ series: [] })
            if (context?.data && nextInputs && typeof nextInputs === 'object') {
              quantInputListeners.get(context.data)?.(nextInputs)
            }
          },
          suspend() {},
          resume() {
            context?.emit({ series: [] })
          },
          stop() {
            if (context && quantContexts.get(context.data) === context) quantContexts.delete(context.data)
            context = null
          },
        }
      },
    })
  }

  if (!getNativeIndicator(LAB_MARKERS_STUDY_ID)) {
    registerNativeIndicator({
      type: LAB_MARKERS_STUDY_ID,
      title: 'Lab 回放 / 研究标记',
      paneHint: 'price',
      overlay: true,
      legend: false,
      isSupported: () => false,
      inputsSchema: () => [],
      defaultInputs: () => ({}),
      create() {
        let context = null
        const emitLatest = () => {
          if (!context) return
          const payload = markerPayloads.get(context.data) ?? { series: [], backgrounds: [] }
          context.emit(payload)
        }
        return {
          start(ctx) {
            context = ctx
            markerContexts.set(ctx.data, ctx)
            emitLatest()
          },
          onBars: emitLatest,
          onViewport() {},
          setInputs: emitLatest,
          suspend() {},
          resume: emitLatest,
          stop() {
            if (context && markerContexts.get(context.data) === context) markerContexts.delete(context.data)
            context = null
          },
        }
      },
    })
  }

  for (const spec of SUBPANE_SPECS) {
    const type = `${LAB_SUBPANE_PREFIX}${spec.id}`
    if (getNativeIndicator(type)) continue
    registerNativeIndicator({
      type,
      title: spec.title,
      paneHint: 'new',
      overlay: false,
      legend: true,
      isSupported: () => false,
      inputsSchema: () => [],
      defaultInputs: () => ({}),
      create() {
        let context = null
        const emitLatest = () => {
          if (!context) return
          const map = subpanePayloads.get(context.data)
          context.emit(map?.get(spec.id) ?? { series: [] })
        }
        return {
          start(ctx) {
            context = ctx
            if (!subpaneContexts.has(ctx.data)) subpaneContexts.set(ctx.data, new Map())
            subpaneContexts.get(ctx.data).set(spec.id, ctx)
            emitLatest()
          },
          onBars: emitLatest,
          onViewport() {},
          setInputs: emitLatest,
          suspend() {},
          resume: emitLatest,
          stop() {
            if (context) subpaneContexts.get(context.data)?.delete(spec.id)
            context = null
          },
        }
      },
    })
  }
}

export function onQuantContextReady(dataControl, handler) {
  if (!dataControl) return
  readyListeners.set(dataControl, handler)
  const existing = quantContexts.get(dataControl)
  if (existing) handler(existing)
}

export function onQuantInputsChanged(dataControl, handler) {
  if (!dataControl) return
  if (handler) quantInputListeners.set(dataControl, handler)
  else quantInputListeners.delete(dataControl)
}

export function pushQuantLayerData(dataControl, payload) {
  const ctx = dataControl ? quantContexts.get(dataControl) : null
  ctx?.pushData(payload)
}

export function setMarkersPayload(dataControl, payload) {
  if (!dataControl) return
  markerPayloads.set(dataControl, payload)
  const ctx = markerContexts.get(dataControl)
  ctx?.emit(payload)
}

export function setSubpanePayload(dataControl, groupId, payload) {
  if (!dataControl) return
  if (!subpanePayloads.has(dataControl)) subpanePayloads.set(dataControl, new Map())
  subpanePayloads.get(dataControl).set(groupId, payload)
  const ctx = subpaneContexts.get(dataControl)?.get(groupId)
  ctx?.emit(payload)
}

export function unregisterVelaQuantLayer() {
  if (!registered) return
  unregisterRendererLayer(LAB_QUANT_LAYER_ID)
  unregisterNativeIndicator(LAB_QUANT_LAYER_ID)
  unregisterNativeIndicator(LAB_MARKERS_STUDY_ID)
  for (const spec of SUBPANE_SPECS) {
    unregisterNativeIndicator(`${LAB_SUBPANE_PREFIX}${spec.id}`)
  }
  registered = false
}

function isDarkBackground(color = '#ffffff') {
  const hex = String(color).match(/^#([\da-f]{6}|[\da-f]{3})$/i)?.[1]
  const rgb = hex
    ? (hex.length === 3 ? [...hex].map((value) => value + value).join('') : hex)
        .match(/.{2}/g)
        .map((value) => parseInt(value, 16))
    : String(color)
        .match(/[\d.]+/g)
        ?.slice(0, 3)
        .map(Number)
  return rgb?.length === 3 && rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 < 128
}
