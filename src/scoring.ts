import { bearingVector, distToSegment, pointInRing, wrap180 } from './geo'
import type { Court, CourtScore, DaySample, EndScore, Handedness, SiteModel, SunState } from './types'

const COURT_LENGTH = 23.77
const SHADE_CELL = 12

interface IndexedBuilding {
  height: number
  ring: [number, number][]
  minE: number
  maxE: number
  minN: number
  maxN: number
}

interface ShadeIndex {
  buildings: IndexedBuilding[]
  trees: SiteModel['trees']
  fences: { ax: number; ay: number; bx: number; by: number }[]
  buildingCells: Map<number, number[]>
  treeCells: Map<number, number[]>
  fenceCells: Map<number, number[]>
  buildingStamp: Uint32Array
  treeStamp: Uint32Array
  fenceStamp: Uint32Array
  stamp: number
}

const shadeIndexes = new WeakMap<SiteModel, ShadeIndex>()
const baselineCache = new WeakMap<Court, { A: { east: number; north: number }[]; B: { east: number; north: number }[] }>()
const daySampleCache = new WeakMap<SiteModel, Map<string, DaySample[]>>()

function addCell(map: Map<number, number[]>, key: number, index: number) {
  const list = map.get(key)
  if (list) list.push(index)
  else map.set(key, [index])
}

function coverCells(minE: number, maxE: number, minN: number, maxN: number, visit: (key: number) => void) {
  const x0 = Math.floor(minE / SHADE_CELL)
  const x1 = Math.floor(maxE / SHADE_CELL)
  const y0 = Math.floor(minN / SHADE_CELL)
  const y1 = Math.floor(maxN / SHADE_CELL)
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) visit((x + 512) * 1024 + (y + 512))
  }
}

function shadeIndexFor(site: SiteModel) {
  const cached = shadeIndexes.get(site)
  if (cached) return cached
  const buildings: IndexedBuilding[] = site.buildings.map((building) => {
    let minE = Infinity
    let maxE = -Infinity
    let minN = Infinity
    let maxN = -Infinity
    for (const [east, north] of building.ring) {
      minE = Math.min(minE, east)
      maxE = Math.max(maxE, east)
      minN = Math.min(minN, north)
      maxN = Math.max(maxN, north)
    }
    return { height: building.height, ring: building.ring, minE, maxE, minN, maxN }
  })
  const fences: ShadeIndex['fences'] = []
  for (const fence of site.fences) {
    for (let i = 0; i < fence.length - 1; i += 1) {
      const [ax, ay] = fence[i]
      const [bx, by] = fence[i + 1]
      fences.push({ ax, ay, bx, by })
    }
  }
  const index: ShadeIndex = {
    buildings,
    trees: site.trees,
    fences,
    buildingCells: new Map(),
    treeCells: new Map(),
    fenceCells: new Map(),
    buildingStamp: new Uint32Array(buildings.length),
    treeStamp: new Uint32Array(site.trees.length),
    fenceStamp: new Uint32Array(fences.length),
    stamp: 1,
  }
  buildings.forEach((building, i) => {
    coverCells(building.minE, building.maxE, building.minN, building.maxN, (key) => addCell(index.buildingCells, key, i))
  })
  site.trees.forEach((tree, i) => {
    coverCells(tree.east - tree.radius, tree.east + tree.radius, tree.north - tree.radius, tree.north + tree.radius, (key) => {
      addCell(index.treeCells, key, i)
    })
  })
  fences.forEach((fence, i) => {
    coverCells(
      Math.min(fence.ax, fence.bx) - 0.45,
      Math.max(fence.ax, fence.bx) + 0.45,
      Math.min(fence.ay, fence.by) - 0.45,
      Math.max(fence.ay, fence.by) + 0.45,
      (key) => addCell(index.fenceCells, key, i),
    )
  })
  shadeIndexes.set(site, index)
  return index
}

function nextStamp(index: ShadeIndex) {
  index.stamp += 1
  if (index.stamp === 0xffffffff) {
    index.buildingStamp.fill(0)
    index.treeStamp.fill(0)
    index.fenceStamp.fill(0)
    index.stamp = 1
  }
  return index.stamp
}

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
  const index = shadeIndexFor(site)
  for (let dist = 1.5; dist < 190; dist += 2.2) {
    const rayEast = east + dir.east * dist
    const rayNorth = north + dir.north * dist
    const rayHeight = height + dist * tanAlt
    const stamp = nextStamp(index)
    const x0 = Math.floor(rayEast / SHADE_CELL)
    const y0 = Math.floor(rayNorth / SHADE_CELL)
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const key = (x0 + dx + 512) * 1024 + (y0 + dy + 512)
        const buildingIds = index.buildingCells.get(key)
        if (buildingIds) {
          for (const id of buildingIds) {
            if (index.buildingStamp[id] === stamp) continue
            index.buildingStamp[id] = stamp
            const building = index.buildings[id]
            if (rayHeight >= building.height) continue
            if (rayEast < building.minE || rayEast > building.maxE || rayNorth < building.minN || rayNorth > building.maxN) continue
            if (pointInRing(rayEast, rayNorth, building.ring)) return true
          }
        }
        const treeIds = index.treeCells.get(key)
        if (treeIds) {
          for (const id of treeIds) {
            if (index.treeStamp[id] === stamp) continue
            index.treeStamp[id] = stamp
            const tree = index.trees[id]
            const canopyBase = tree.height * 0.38
            if (rayHeight < tree.height && rayHeight > canopyBase) {
              if (Math.hypot(rayEast - tree.east, rayNorth - tree.north) < tree.radius) return true
            }
          }
        }
        if (rayHeight > 3.3) continue
        const fenceIds = index.fenceCells.get(key)
        if (!fenceIds) continue
        for (const id of fenceIds) {
          if (index.fenceStamp[id] === stamp) continue
          index.fenceStamp[id] = stamp
          const fence = index.fences[id]
          if (distToSegment(rayEast, rayNorth, fence.ax, fence.ay, fence.bx, fence.by) < 0.45) return true
        }
      }
    }
  }
  return false
}

function baselineSamples(court: Court, end: 'A' | 'B') {
  const cached = baselineCache.get(court)
  if (cached) return cached[end]
  const along = bearingVector(court.lengthBearing)
  const across = bearingVector(court.lengthBearing + 90)
  const make = (which: 'A' | 'B') => {
    const sign = which === 'A' ? -1 : 1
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
  const entry = { A: make('A'), B: make('B') }
  baselineCache.set(court, entry)
  return entry[end]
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
  cacheKey?: string,
): DaySample[] {
  if (cacheKey) {
    const bySite = daySampleCache.get(site) ?? new Map<string, DaySample[]>()
    const cached = bySite.get(`${cacheKey}|${handed}`)
    if (cached) return cached
    const samples = computeDaylightSamples(site, handed, sunForMinute)
    bySite.set(`${cacheKey}|${handed}`, samples)
    daySampleCache.set(site, bySite)
    return samples
  }
  return computeDaylightSamples(site, handed, sunForMinute)
}

function computeDaylightSamples(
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
