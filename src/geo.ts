const EARTH = 6378137

export function llToLocal(lat: number, lon: number, lat0: number, lon0: number) {
  const east = ((lon - lon0) * Math.PI) / 180 * EARTH * Math.cos((lat0 * Math.PI) / 180)
  const north = ((lat - lat0) * Math.PI) / 180 * EARTH
  return { east, north }
}

export function wrap180(deg: number) {
  let value = ((deg + 180) % 360 + 360) % 360 - 180
  if (value === -180) value = 180
  return value
}

export function wrap360(deg: number) {
  return ((deg % 360) + 360) % 360
}

export function bearingVector(bearingDeg: number) {
  const rad = (bearingDeg * Math.PI) / 180
  return { east: Math.sin(rad), north: Math.cos(rad) }
}

export function pointInRing(east: number, north: number, ring: [number, number][]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = yi > north !== yj > north && east < ((xj - xi) * (north - yi)) / (yj - yi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

export function distToSegment(
  east: number,
  north: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((east - ax) * dx + (north - ay) * dy) / len2))
  const px = ax + dx * t
  const py = ay + dy * t
  return Math.hypot(east - px, north - py)
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>()
const hourOffsetCache = new Map<string, number>()

function zoneFormatter(timeZone: string) {
  const cached = zoneFormatters.get(timeZone)
  if (cached) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  zoneFormatters.set(timeZone, formatter)
  return formatter
}

export function zonedLocalToDate(dateStr: string, minutes: number, timeZone: string) {
  const [year, month, day] = dateStr.split('-').map(Number)
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0)
  const cacheKey = `${timeZone}|${dateStr}|${hour}`
  const cachedOffset = hourOffsetCache.get(cacheKey)
  if (cachedOffset !== undefined) return new Date(utcGuess - cachedOffset)
  let instant = utcGuess
  for (let i = 0; i < 3; i += 1) {
    const offset = zoneOffsetMs(new Date(instant), timeZone)
    instant = utcGuess - offset
  }
  hourOffsetCache.set(cacheKey, utcGuess - instant)
  return new Date(instant)
}

function zoneOffsetMs(date: Date, timeZone: string) {
  const parts = zoneFormatter(timeZone).formatToParts(date)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'))
  return asUtc - date.getTime()
}

export function formatInZone(date: Date, timeZone: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date)
}

export function localDateString(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${read('year')}-${read('month')}-${read('day')}`
}

export function localMinutes(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
  return hour * 60 + minute
}

export function minutesLabel(minutes: number) {
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function compassLabel(bearing: number) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  return dirs[Math.round(wrap360(bearing) / 45) % 8]
}

export function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInYear(year: number) {
  return isLeapYear(year) ? 366 : 365
}

export function dayOfYear(dateStr: string) {
  const [year, month, day] = dateStr.split('-').map(Number)
  const start = Date.UTC(year, 0, 1)
  const current = Date.UTC(year, month - 1, day)
  return Math.round((current - start) / 86400000) + 1
}

export function dateFromDayOfYear(year: number, day: number) {
  const clamped = Math.max(1, Math.min(daysInYear(year), Math.round(day)))
  const date = new Date(Date.UTC(year, 0, clamped))
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dayNum = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${dayNum}`
}

export function formatDayLabel(dateStr: string) {
  const [year, month, day] = dateStr.split('-').map(Number)
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(Date.UTC(year, month - 1, day)))
}
