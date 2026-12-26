export type Handedness = 'right' | 'left'

export type GroundLayer = 'satellite' | 'osm' | 'off'

export interface RingPoint {
  east: number
  north: number
}

export interface Building {
  id: number
  kind: string
  name?: string | null
  height: number
  ring: [number, number][]
}

export interface Tree {
  east: number
  north: number
  height: number
  radius: number
  source?: string
}

export interface CourtEnd {
  id: 'A' | 'B'
  label: string
  serveBearing: number
}

export interface Court {
  id: number
  name: string
  bank: string
  bankLabel: string
  east: number
  north: number
  lengthBearing: number
  axisNote: string
  endA: CourtEnd
  endB: CourtEnd
}

export interface SiteModel {
  name: string
  address: string
  lat: number
  lon: number
  timezone: string
  complex: [number, number][]
  buildings: Building[]
  trees: Tree[]
  fences: [number, number][][]
  courts: Court[]
  courtSize: { length: number; width: number }
  custom?: boolean
  surroundingsNote?: string
}

export interface SunState {
  azimuth: number
  altitude: number
  bearing: number
  date: Date
}

export interface EndScore {
  end: 'A' | 'B'
  score: number
  shade: number
  sunRelative: number
  glare: 'none' | 'low' | 'moderate' | 'high' | 'severe'
  summary: string
}

export interface CourtScore {
  courtId: number
  endA: EndScore
  endB: EndScore
  bestEnd: 'A' | 'B'
  bestScore: number
  average: number
}

export interface DaySample {
  minute: number
  score: number
  courtId: number
  end: 'A' | 'B'
}
