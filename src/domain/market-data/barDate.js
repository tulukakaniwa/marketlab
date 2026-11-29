const DAILY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

export function isDailyDateString(value) {
  if (typeof value !== 'string' || !DAILY_DATE_RE.test(value)) return false
  const timestamp = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

export function isIsoDateTimeString(value) {
  if (typeof value !== 'string' || !ISO_DATETIME_RE.test(value)) return false
  if (!isDailyDateString(value.slice(0, 10))) return false
  return Number.isFinite(Date.parse(value))
}

export function isValidBarDate(value) {
  return isDailyDateString(value) || isIsoDateTimeString(value)
}

export function parseBarDateMs(value) {
  if (isDailyDateString(value)) return Date.parse(`${value}T00:00:00.000Z`)
  if (isIsoDateTimeString(value)) return Date.parse(value)
  return Number.NaN
}

export function parseAvailableAtToken(availableAt) {
  if (typeof availableAt !== 'string' || !availableAt.endsWith(':close')) return null
  const token = availableAt.slice(0, -6)
  return isValidBarDate(token) ? token : null
}
