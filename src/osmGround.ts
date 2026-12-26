const EARTH = 6378137
const TILE = 256

export type GroundLayer = 'satellite' | 'osm' | 'off'

export interface OsmGroundBounds {
  eastMin: number
  eastMax: number
  northMin: number
  northMax: number
}

export interface OsmGroundTexture {
  canvas: HTMLCanvasElement
  bounds: OsmGroundBounds
  attribution: string
}

const tileCache = new Map<string, Promise<HTMLImageElement | null>>()
const textureCache = new Map<string, Promise<OsmGroundTexture | null>>()

function enToLonLat(east: number, north: number, lat0: number, lon0: number) {
  const lat = lat0 + (north / EARTH) * (180 / Math.PI)
  const lon = lon0 + (east / (EARTH * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI)
  return { lat, lon }
}

function lonLatToWorldPixel(lon: number, lat: number, zoom: number) {
  const scale = TILE * 2 ** zoom
  const x = ((lon + 180) / 360) * scale
  const latRad = (lat * Math.PI) / 180
  const y = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * scale
  return { x, y }
}

export function isNetherlands(lat: number, lon: number) {
  return lat >= 50.75 && lat <= 53.7 && lon >= 3.2 && lon <= 7.3
}

export function groundAttribution(layer: GroundLayer, lat: number, lon: number) {
  if (layer === 'off') return 'Map, buildings, trees, and the club outline © OpenStreetMap contributors. Sun path from SunCalc.'
  if (layer === 'osm') {
    return 'Map tiles, buildings, trees, and the club outline © OpenStreetMap contributors. Sun path from SunCalc.'
  }
  if (isNetherlands(lat, lon)) {
    return 'Aerial imagery © Kadaster / PDOK Luchtfoto Actueel HR. Buildings, trees, and the club outline © OpenStreetMap contributors. Sun path from SunCalc.'
  }
  return 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community. Buildings, trees, and the club outline © OpenStreetMap contributors. Sun path from SunCalc.'
}

function tileUrl(layer: Exclude<GroundLayer, 'off'>, lat: number, lon: number, zoom: number, x: number, y: number) {
  if (layer === 'osm') return `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`
  if (isNetherlands(lat, lon)) {
    return `https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/${zoom}/${x}/${y}.jpeg`
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`
}

function loadTile(url: string) {
  const cached = tileCache.get(url)
  if (cached) return cached
  const pending = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
  tileCache.set(url, pending)
  return pending
}

async function loadTiles(urls: { key: string; url: string }[]) {
  const loaded = new Map<string, HTMLImageElement>()
  const queue = [...urls]
  const workers = Array.from({ length: Math.min(12, queue.length) }, async () => {
    while (queue.length) {
      const tile = queue.shift()
      if (!tile) return
      const image = await loadTile(tile.url)
      if (image) loaded.set(tile.key, image)
    }
  })
  await Promise.all(workers)
  return loaded
}

export const PLASWIJCK_OSM_BOUNDS: OsmGroundBounds = {
  eastMin: -170,
  eastMax: 170,
  northMin: -150,
  northMax: 250,
}

export function osmBoundsForSite(custom: boolean | undefined): OsmGroundBounds {
  if (custom) {
    return { eastMin: -160, eastMax: 160, northMin: -160, northMax: 160 }
  }
  return PLASWIJCK_OSM_BOUNDS
}

function tileWindow(lat0: number, lon0: number, bounds: OsmGroundBounds, zoom: number) {
  const corners = [
    enToLonLat(bounds.eastMin, bounds.northMin, lat0, lon0),
    enToLonLat(bounds.eastMin, bounds.northMax, lat0, lon0),
    enToLonLat(bounds.eastMax, bounds.northMin, lat0, lon0),
    enToLonLat(bounds.eastMax, bounds.northMax, lat0, lon0),
  ]
  const pixels = corners.map((corner) => lonLatToWorldPixel(corner.lon, corner.lat, zoom))
  const minTileX = Math.floor(Math.min(...pixels.map((pixel) => pixel.x)) / TILE) - 1
  const maxTileX = Math.floor(Math.max(...pixels.map((pixel) => pixel.x)) / TILE) + 1
  const minTileY = Math.floor(Math.min(...pixels.map((pixel) => pixel.y)) / TILE) - 1
  const maxTileY = Math.floor(Math.max(...pixels.map((pixel) => pixel.y)) / TILE) + 1
  return { minTileX, maxTileX, minTileY, maxTileY }
}

function chooseZoom(lat0: number, lon0: number, bounds: OsmGroundBounds, preferred: number, maxTiles: number) {
  for (let zoom = preferred; zoom >= 16; zoom -= 1) {
    const window = tileWindow(lat0, lon0, bounds, zoom)
    const count = (window.maxTileX - window.minTileX + 1) * (window.maxTileY - window.minTileY + 1)
    if (count <= maxTiles) return zoom
  }
  return 16
}

function textureKey(lat0: number, lon0: number, bounds: OsmGroundBounds, layer: Exclude<GroundLayer, 'off'>) {
  return [layer, lat0.toFixed(5), lon0.toFixed(5), bounds.eastMin, bounds.eastMax, bounds.northMin, bounds.northMax].join(':')
}

async function buildGroundTextureUncached(
  lat0: number,
  lon0: number,
  bounds: OsmGroundBounds,
  layer: Exclude<GroundLayer, 'off'>,
): Promise<OsmGroundTexture | null> {
  const satellite = layer === 'satellite'
  const dutch = isNetherlands(lat0, lon0)
  const zoom = satellite
    ? chooseZoom(lat0, lon0, bounds, dutch ? 20 : 19, dutch ? 380 : 200)
    : chooseZoom(lat0, lon0, bounds, 19, 140)
  const pixelsPerMeter = satellite ? (zoom >= 20 ? 4.6 : 3.4) : 2.6
  const widthM = bounds.eastMax - bounds.eastMin
  const heightM = bounds.northMax - bounds.northMin
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(64, Math.round(widthM * pixelsPerMeter))
  canvas.height = Math.max(64, Math.round(heightM * pixelsPerMeter))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const { minTileX, maxTileX, minTileY, maxTileY } = tileWindow(lat0, lon0, bounds, zoom)
  const maxIndex = 2 ** zoom
  const tiles: { key: string; url: string }[] = []
  for (let x = minTileX; x <= maxTileX; x += 1) {
    for (let y = minTileY; y <= maxTileY; y += 1) {
      if (x < 0 || y < 0 || x >= maxIndex || y >= maxIndex) continue
      tiles.push({ key: `${x},${y}`, url: tileUrl(layer, lat0, lon0, zoom, x, y) })
    }
  }

  const images = await loadTiles(tiles)
  if (!images.size) return null

  const mosaic = document.createElement('canvas')
  mosaic.width = (maxTileX - minTileX + 1) * TILE
  mosaic.height = (maxTileY - minTileY + 1) * TILE
  const mosaicCtx = mosaic.getContext('2d', { willReadFrequently: true })
  if (!mosaicCtx) return null
  mosaicCtx.fillStyle = satellite ? '#6d7a52' : '#e8e0d4'
  mosaicCtx.fillRect(0, 0, mosaic.width, mosaic.height)
  for (const [key, image] of images) {
    const [x, y] = key.split(',').map(Number)
    mosaicCtx.drawImage(image, (x - minTileX) * TILE, (y - minTileY) * TILE)
  }
  const mosaicPixels = mosaicCtx.getImageData(0, 0, mosaic.width, mosaic.height)
  const output = ctx.createImageData(canvas.width, canvas.height)
  const src = mosaicPixels.data
  const dst = output.data
  const mosaicW = mosaic.width
  const mosaicH = mosaic.height

  for (let py = 0; py < canvas.height; py += 1) {
    const north = bounds.northMax - ((py + 0.5) / canvas.height) * heightM
    for (let px = 0; px < canvas.width; px += 1) {
      const east = bounds.eastMin + ((px + 0.5) / canvas.width) * widthM
      const { lat, lon } = enToLonLat(east, north, lat0, lon0)
      const world = lonLatToWorldPixel(lon, lat, zoom)
      const sx = Math.min(mosaicW - 1, Math.max(0, Math.round(world.x - minTileX * TILE)))
      const sy = Math.min(mosaicH - 1, Math.max(0, Math.round(world.y - minTileY * TILE)))
      const srcIndex = (sy * mosaicW + sx) * 4
      const dstIndex = (py * canvas.width + px) * 4
      dst[dstIndex] = src[srcIndex]
      dst[dstIndex + 1] = src[srcIndex + 1]
      dst[dstIndex + 2] = src[srcIndex + 2]
      dst[dstIndex + 3] = 255
    }
  }
  ctx.putImageData(output, 0, 0)
  return { canvas, bounds, attribution: groundAttribution(layer, lat0, lon0) }
}

export function buildGroundTexture(
  lat0: number,
  lon0: number,
  bounds: OsmGroundBounds,
  layer: Exclude<GroundLayer, 'off'>,
): Promise<OsmGroundTexture | null> {
  const key = textureKey(lat0, lon0, bounds, layer)
  const cached = textureCache.get(key)
  if (cached) return cached
  const pending = buildGroundTextureUncached(lat0, lon0, bounds, layer).then((texture) => {
    if (!texture) textureCache.delete(key)
    return texture
  })
  textureCache.set(key, pending)
  return pending
}
