import { bearingVector, distToSegment, pointInRing, wrap180 } from './geo'
import type { Court, CourtScore, DaySample, EndScore, Handedness, SiteModel, SunState } from './types'

const COURT_LENGTH = 23.77

export function shadeFraction(
  sun: SunState,
  site: SiteModel,
  samples: { east: number; north: number }[],
) {
  if (sun.altitude <= 0.4) return 1
  let shaded = 0
  for (const sample of samples) {
    if (isShaded(sample.east, sample.north, 1.6, sun, site)) shaded += 1
  }
  return samples.length ? shaded / samples.length : 0
}

export function isShaded(east: number, north: number, height: number, sun: SunState, site: SiteModel) {
  if (sun.altitude <= 0.2) return true
  const dir = bearingVector(sun.bearing)
  const tanAlt = Math.tan((sun.altitude * Math.PI) / 180)
  for (let dist = 1.5; dist < 190; dist += 2.2) {
    const rayEast = east + dir.east * dist
    const rayNorth = north + dir.north * dist
    const rayHeight = height + dist * tanAlt
    for (const building of site.buildings) {
      if (rayHeight < building.height && pointInRing(rayEast, rayNorth, building.ring)) return true
    }
    for (const tree of site.trees) {
      const canopyBase = tree.height * 0.38
      if (rayHeight < tree.height && rayHeight > canopyBase) {
        if (Math.hypot(rayEast - tree.east, rayNorth - tree.north) < tree.radius) return true
      }
    }
    for (const fence of site.fences) {
      if (rayHeight > 3.3) continue
      for (let i = 0; i < fence.length - 1; i += 1) {
        const [ax, ay] = fence[i]
        const [bx, by] = fence[i + 1]
        if (distToSegment(rayEast, rayNorth, ax, ay, bx, by) < 0.45) return true
      }
    }
  }
  return false
}

function baselineSamples(court: Court, end: 'A' | 'B') {
  const along = bearingVector(court.lengthBearing)
  const across = bearingVector(court.lengthBearing + 90)
  const sign = end === 'A' ? -1 : 1
  const back = (COURT_LENGTH / 2 - 0.4) * sign
  const samples: { east: number; north: number }[] = []
  for (const side of [-3.2, 0, 3.2]) {
    samples.push({
      east: court.east + along.east * back + across.east * side,
      north: court.north + along.north * back + across.north * side,
    })
  }
  return samples
}

function glareBand(altitude: number, absRel: number): EndScore['glare'] {
  if (altitude <= 0) return 'none'
  if (absRel > 55) return altitude > 8 && altitude < 70 && absRel < 70 ? 'low' : 'none'
  if (altitude < 6) return absRel < 30 ? 'high' : 'moderate'
  if (altitude <= 68) return absRel < 28 ? 'severe' : 'high'
  if (altitude <= 78) return 'moderate'
  return 'low'
}

export function scoreEnd(
  court: Court,
  end: 'A' | 'B',
  sun: SunState,
  site: SiteModel,
  handed: Handedness,
): EndScore {
  const serveBearing = end === 'A' ? court.endA.serveBearing : court.endB.serveBearing
  const relative = wrap180(sun.bearing - serveBearing)
  const absRel = Math.abs(relative)
  const preferred = handed === 'right' ? relative < -20 : relative > 20
  const shade = shadeFraction(sun, site, baselineSamples(court, end))

  if (sun.altitude < -6) {
    return {
      end,
      score: 90,
      shade: 1,
      sunRelative: relative,
      glare: 'none',
      summary: 'Floodlit. No sun in the toss.',
    }
  }

  if (sun.altitude < 0) {
    return {
      end,
      score: 84,
      shade: 1,
      sunRelative: relative,
      glare: 'none',
      summary: 'Twilight. Floodlights cover the court.',
    }
  }

  let score = 72
  if (absRel <= 32) {
    if (sun.altitude < 8) score -= 26
    else if (sun.altitude < 12) score -= 38
    else if (sun.altitude <= 68) score -= 52
    else if (sun.altitude <= 78) score -= 28
    else score -= 10
  } else if (absRel <= 58) {
    score -= sun.altitude >= 10 && sun.altitude <= 70 ? 26 : 12
    if (preferred) score += 8
  } else if (absRel <= 125) {
    score += preferred ? 18 : 5
    if (preferred && absRel >= 60 && absRel <= 120) score += 6
  } else {
    score += 10
    if (preferred) score += 4
  }

  if (shade >= 0.66) score += 20
  else if (shade >= 0.33) score += 10

  if (sun.altitude < 8 && absRel < 50 && shade < 0.5) score -= 8

  score = Math.max(4, Math.min(100, Math.round(score)))
  const glare = shade > 0.66 ? 'low' : glareBand(sun.altitude, absRel)
  const side = relative < 0 ? 'left' : 'right'
  let summary = `Sun ${Math.round(absRel)}° to your ${side}`
  if (absRel <= 32) summary = 'Sun in the serve-toss cone'
  else if (preferred && absRel >= 55 && absRel <= 125) summary = `Sun on your ${handed === 'right' ? 'left' : 'right'}, the comfortable side`
  if (shade >= 0.66) summary += ' · baseline shaded'
  else if (shade >= 0.33) summary += ' · partial shade'

  return { end, score, shade, sunRelative: relative, glare, summary }
}

export function scoreCourts(site: SiteModel, sun: SunState, handed: Handedness): CourtScore[] {
  return site.courts.map((court) => {
    const endA = scoreEnd(court, 'A', sun, site, handed)
    const endB = scoreEnd(court, 'B', sun, site, handed)
    const bestEnd: 'A' | 'B' = endA.score >= endB.score ? 'A' : 'B'
    const bestScore = Math.max(endA.score, endB.score)
    return {
      courtId: court.id,
      endA,
      endB,
      bestEnd,
      bestScore,
      average: Math.round((endA.score + endB.score) / 2),
    }
  }).sort((a, b) => b.bestScore - a.bestScore || b.average - a.average)
}

export function daylightSamples(
  site: SiteModel,
  handed: Handedness,
  sunForMinute: (minute: number) => SunState,
): DaySample[] {
  const samples: DaySample[] = []
  for (let minute = 5 * 60; minute <= 22 * 60; minute += 20) {
    const ranked = scoreCourts(site, sunForMinute(minute), handed)
    const best = ranked[0]
    samples.push({
      minute,
      score: best?.bestScore ?? 0,
      courtId: best?.courtId ?? 0,
      end: best?.bestEnd ?? 'A',
    })
  }
  return samples
}

export function scoreColor(score: number) {
  if (score >= 82) return '#1f8a4c'
  if (score >= 68) return '#c9841a'
  if (score >= 52) return '#d2652a'
  return '#c23b3b'
}
