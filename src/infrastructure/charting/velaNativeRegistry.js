import { registerNativeIndicator, unregisterNativeIndicator } from '@luxalgo/vela/plugin'
import {
  velaCenterDefaultInputs,
  velaCenterInputChanges,
  velaCenterInputValues,
  velaCenterInputsSchema,
  velaCenterRejectedInputKeys,
} from './velaCenterInputs.js'
import { createVelaCenterInputHistory } from './velaCenterInputHistory.js'

export function createVelaNativeRegistry({
  prefix,
  getChart,
  getShell,
  getObservationDate,
  isDestroyed,
  mutate,
  rememberPanes,
  onHostContext,
  repaint,
  onCenterInputChange,
}) {
  const records = new Map()
  const registered = new Map()

  const recordInputHistory = createVelaCenterInputHistory({
    getHistory: () => getShell()?.workspace?.active?.history,
    getRecord: (type) => [...records.values()].find((record) => record.type === type),
    getObservationDate,
    isLive: () => !isDestroyed(),
  })

  function notifyCenterInputs(record, remember = true) {
    if (!record?.centerFormula) return
    const previous = { ...record.inputValues }
    let current = record.handle.inputValues()
    const rejected = velaCenterRejectedInputKeys(record.centerFormula, current)
    if (rejected.length) {
      mutate(() => record.handle.setInputs(Object.fromEntries(rejected.map((key) => [key, previous[key]]))))
      current = record.handle.inputValues()
    }
    const changes = velaCenterInputChanges(record.centerFormula, current, record.inputValues)
    record.inputValues = { ...current }
    if (remember && changes.length) {
      recordInputHistory({ type: record.type, formula: record.centerFormula, previous, current: { ...current } })
    }
    changes.forEach((command) => onCenterInputChange?.(command))
  }

  function ensureRecord(group, config, active = true) {
    const chart = getChart()
    const desired = velaCenterInputValues(group.centerFormula, config)
    if (!active && registered.has(group.id)) {
      registered.get(group.id).inputValues = desired
      return registered.get(group.id)
    }
    let record = records.get(group.id)
    if (record) {
      record.output = group.output
      record.inputValues = desired
      if (record.userHidden) {
        record.userHidden = false
        mutate(() => record.handle.setVisible(true))
      }
      if (record.context) mutate(() => record.handle.setInputs(desired))
      return record
    }
    record = registered.get(group.id)
    if (record) {
      record.output = group.output
      record.inputValues = desired
      records.set(group.id, record)
      record.handle = mutate(() => chart.addNativeIndicator(record.type, { inputs: desired }))
      record.offError = record.handle.on('error', ({ error }) => record.rejectStarted?.(error))
      return record
    }
    record = {
      output: group.output,
      context: null,
      handle: null,
      type: `${prefix}-${group.id}`,
      overlayKey: group.overlayKey,
      centerFormula: group.centerFormula,
      inputValues: desired,
      removed: false,
    }
    if (active) records.set(group.id, record)
    registered.set(group.id, record)
    registerNativeIndicator({
      type: record.type,
      title: `Lab · ${group.title}`,
      paneHint: group.overlay ? 'price' : 'new',
      overlay: group.overlay,
      legend: group.id !== 'host',
      isSupported: (_symbol, data) => group.id !== 'host' && data === getChart()?.data,
      inputsSchema: () => velaCenterInputsSchema(record.centerFormula),
      defaultInputs: () => (record.centerFormula ? { ...record.inputValues } : velaCenterDefaultInputs(null)),
      create: () => {
        const controller = new AbortController()
        let resolveStarted
        const started = new Promise((resolve, reject) => {
          resolveStarted = resolve
          record.rejectStarted = reject
        })
        started.catch(() => {})
        record.controller = controller
        record.removed = false
        record.ready = started
        return {
          start(context) {
            record.context = context
            context.emit(record.output)
            rememberPanes()
            resolveStarted()
            if (group.id === 'host') {
              onHostContext(context)
              repaint()
            }
          },
          onBars() {
            record.context?.emit(record.output)
          },
          onViewport() {},
          setInputs() {
            record.context?.emit(record.output)
          },
          suspend() {},
          resume() {
            record.context?.emit(record.output)
          },
          stop() {
            record.context = null
            if (group.id === 'host') onHostContext(null)
          },
        }
      },
    })
    if (active) {
      record.handle = mutate(() => chart.addNativeIndicator(record.type, { inputs: desired }))
      record.offError = record.handle.on('error', ({ error }) => record.rejectStarted?.(error))
    }
    return record
  }

  function clearAll() {
    for (const record of registered.values()) {
      record.removed = true
      record.controller?.abort()
      record.offError?.()
    }
    for (const record of registered.values()) unregisterNativeIndicator(record.type)
    records.clear()
    registered.clear()
  }

  return {
    records,
    registered,
    notifyCenterInputs,
    ensureRecord,
    clearAll,
  }
}
