import { getPosition, getTimes } from 'suncalc'
import type { SunState } from './types'
import { zonedLocalToDate } from './geo'

export function sunAt(date: Date, lat: number, lon: number): SunState {
  const position = getPosition(date, lat, lon)
  return {
    azimuth: position.azimuth,
    altitude: position.altitude,
    bearing: position.azimuth,
    date,
  }
}

export function sunTimes(dateStr: string, lat: number, lon: number, timeZone: string) {
  const noon = zonedLocalToDate(dateStr, 12 * 60, timeZone)
  return getTimes(noon, lat, lon)
}

function sundialColor(altitude: number) {
  if (altitude < -12) return '#070b16'
  if (altitude < -6) return '#12182a'
  if (altitude < -1) return '#6d3d62'
  if (altitude < 2) return '#ef6c38'
  if (altitude < 8) return '#f6a543'
  if (altitude < 18) return '#f3d2a4'
  if (altitude < 35) return '#fce297'
  return '#fff2bf'
}

const gradientCache = new Map<string, string>()
const arcCache = new Map<string, { bearing: number; altitude: number; minute: number }[]>()

function dayCacheKey(dateStr: string, lat: number, lon: number, timeZone: string, extra = '') {
  return `${dateStr}|${lat}|${lon}|${timeZone}|${extra}`
}

export function sundialTrackGradient(dateStr: string, lat: number, lon: number, timeZone: string) {
  const key = dayCacheKey(dateStr, lat, lon, timeZone)
  const cached = gradientCache.get(key)
  if (cached) return cached
  const stops: string[] = []
  for (let minute = 0; minute <= 1440; minute += 8) {
    const sampleMinute = Math.min(minute, 24 * 60 - 1)
    const sun = sunAt(zonedLocalToDate(dateStr, sampleMinute, timeZone), lat, lon)
    const pct = (minute / 1440) * 100
    stops.push(`${sundialColor(sun.altitude)} ${pct.toFixed(2)}%`)
  }
  const gradient = `linear-gradient(90deg, ${stops.join(', ')})`
  gradientCache.set(key, gradient)
  return gradient
}

export function solarArc(
  dateStr: string,
  lat: number,
  lon: number,
  timeZone: string,
  stepMinutes = 4,
) {
  const key = dayCacheKey(dateStr, lat, lon, timeZone, String(stepMinutes))
  const cached = arcCache.get(key)
  if (cached) return cached
  const points: { bearing: number; altitude: number; minute: number }[] = []
  for (let minute = 0; minute <= 24 * 60; minute += stepMinutes) {
    const date = zonedLocalToDate(dateStr, Math.min(minute, 24 * 60 - 1), timeZone)
    const sun = sunAt(date, lat, lon)
    points.push({ bearing: sun.bearing, altitude: sun.altitude, minute })
  }
  arcCache.set(key, points)
  return points
}

export function atmosphereFor(altitude: number, hour: number, solarNoonHour: number) {
  const rising = hour <= solarNoonHour
  if (altitude < -8) {
    return { sky: '#070b16', horizon: '#12182a', fog: '#0c1220', sun: '#9eb6ff', ambient: 0.18, label: 'Night' }
  }
  if (altitude < -1) {
    return rising
      ? { sky: '#1b2744', horizon: '#c46a62', fog: '#3a3148', sun: '#ffb089', ambient: 0.28, label: 'Dawn' }
      : { sky: '#1a2038', horizon: '#d06a58', fog: '#3c3044', sun: '#ff9d78', ambient: 0.26, label: 'Dusk' }
  }
  if (altitude < 6) {
    return rising
      ? { sky: '#6f8fb8', horizon: '#f0a36a', fog: '#d7b39a', sun: '#ffd0a0', ambient: 0.42, label: 'Sunrise' }
      : { sky: '#6d7ea8', horizon: '#ef8d62', fog: '#d2a48c', sun: '#ffc090', ambient: 0.4, label: 'Golden hour' }
  }
  if (altitude < 18) {
    return rising
      ? { sky: '#7eafd4', horizon: '#f3d2a4', fog: '#d5e0ea', sun: '#ffe2b0', ambient: 0.62, label: 'Morning' }
      : { sky: '#7aa4cc', horizon: '#f0c48a', fog: '#d7d3c8', sun: '#ffd7a0', ambient: 0.58, label: 'Late afternoon' }
  }
  if (altitude < 40) {
    return { sky: '#6eafd8', horizon: '#d7ebf6', fog: '#d5e6f0', sun: '#fff1c8', ambient: 0.78, label: 'Daylight' }
  }
  return { sky: '#5aa4d4', horizon: '#e7f4fb', fog: '#dceaf2', sun: '#fff6d8', ambient: 0.9, label: 'High sun' }
}

export type Atmosphere = ReturnType<typeof atmosphereFor>
