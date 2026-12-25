import plaswijck from './data/plaswijck.json'
import { llToLocal } from './geo'
import type { Building, Court, SiteModel, Tree } from './types'

export const plaswijckSite = plaswijck as SiteModel

export function makeCustomCourts(bearing: number, count: number): Court[] {
  const courts: Court[] = []
  const across = bearing + 90
  const spacing = 14.2
  const start = -((count - 1) * spacing) / 2
  for (let i = 0; i < count; i += 1) {
    const offset = start + i * spacing
    const rad = (across * Math.PI) / 180
    courts.push({
      id: i + 1,
      name: `Court ${i + 1}`,
      bank: 'Custom',
      bankLabel: `Custom courts · bearing ${Math.round(bearing)}°`,
      east: Math.sin(rad) * offset,
      north: Math.cos(rad) * offset,
      lengthBearing: bearing,
      axisNote: `Long axis bearing ${Math.round(bearing)}°`,
      endA: { id: 'A', label: 'End A', serveBearing: bearing },
      endB: { id: 'B', label: 'End B', serveBearing: (bearing + 180) % 360 },
    })
  }
  return courts
}

interface OverpassElement {
  type: string
  id: number
  lat?: number
  lon?: number
  tags?: Record<string, string>
  geometry?: { lat: number; lon: number }[]
}

function ringFromGeometry(geometry: { lat: number; lon: number }[], lat: number, lon: number) {
  const ring = geometry.map((point) => {
    const local = llToLocal(point.lat, point.lon, lat, lon)
    return [Math.round(local.east * 100) / 100, Math.round(local.north * 100) / 100] as [number, number]
  })
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) {
    ring.pop()
  }
  return ring
}

function buildingHeight(tags: Record<string, string> | undefined) {
  if (tags?.height) {
    const parsed = Number.parseFloat(tags.height)
    if (Number.isFinite(parsed)) return parsed
  }
  if (tags?.['building:levels']) {
    const levels = Number.parseFloat(tags['building:levels'])
    if (Number.isFinite(levels)) return Math.max(3, levels * 3)
  }
  if (tags?.building === 'shed' || tags?.building === 'garage') return 3
  if (tags?.building === 'apartments') return 12
  return 8
}

export async function loadSurroundings(lat: number, lon: number) {
  const query = `[out:json][timeout:25];(way["building"](around:180,${lat},${lon});node["natural"="tree"](around:180,${lat},${lon});way["natural"="tree_row"](around:160,${lat},${lon}););out geom;`
  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(query)}`,
  })
  if (!response.ok) throw new Error('Surroundings lookup failed')
  const payload = (await response.json()) as { elements: OverpassElement[] }
  const buildings: Building[] = []
  const trees: Tree[] = []
  for (const element of payload.elements) {
    if (element.type === 'node' && element.lat != null && element.lon != null && element.tags?.natural === 'tree') {
      const local = llToLocal(element.lat, element.lon, lat, lon)
      trees.push({ east: local.east, north: local.north, height: 11, radius: 3.5, source: 'node' })
    }
    if (element.type === 'way' && element.geometry && element.tags?.building) {
      const ring = ringFromGeometry(element.geometry, lat, lon)
      if (ring.length >= 3) {
        buildings.push({
          id: element.id,
          kind: element.tags.building,
          name: element.tags.name ?? null,
          height: buildingHeight(element.tags),
          ring,
        })
      }
    }
    if (element.type === 'way' && element.geometry && element.tags?.natural === 'tree_row') {
      for (let i = 0; i < element.geometry.length - 1; i += 1) {
        const a = llToLocal(element.geometry[i].lat, element.geometry[i].lon, lat, lon)
        const b = llToLocal(element.geometry[i + 1].lat, element.geometry[i + 1].lon, lat, lon)
        const dist = Math.hypot(b.east - a.east, b.north - a.north)
        const steps = Math.max(1, Math.round(dist / 8))
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps
          trees.push({
            east: a.east + (b.east - a.east) * t,
            north: a.north + (b.north - a.north) * t,
            height: 12,
            radius: 3.6,
            source: 'row',
          })
        }
      }
    }
  }
  return { buildings, trees }
}

export async function searchPlaces(query: string) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error('Place search failed')
  return (await response.json()) as { display_name: string; lat: string; lon: string }[]
}
