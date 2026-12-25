const EARTH = 6378137
const TILE = 256

export interface OsmGroundBounds {
  eastMin: number
  eastMax: number
  northMin: number
  northMax: number
}

export interface OsmGroundTexture {
  canvas: HTMLCanvasElement
  bounds: OsmGroundBounds
}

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

function loadTile(zoom: number, x: number, y: number) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`
  })
}

async function loadTiles(zoom: number, tiles: { x: number; y: number }[]) {
  const loaded = new Map<string, HTMLImageElement>()
  const queue = [...tiles]
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length) {
      const tile = queue.shift()
      if (!tile) return
      const image = await loadTile(zoom, tile.x, tile.y)
      if (image) loaded.set(`${tile.x},${tile.y}`, image)
    }
  })
  await Promise.all(workers)
  return loaded
}

export const PLASWIJCK_OSM_BOUNDS: OsmGroundBounds = {
  eastMin: -210,
  eastMax: 210,
  northMin: -250,
  northMax: 230,
}

export function osmBoundsForSite(custom: boolean | undefined): OsmGroundBounds {
  if (custom) {
    return { eastMin: -180, eastMax: 180, northMin: -180, northMax: 180 }
  }
  return PLASWIJCK_OSM_BOUNDS
}

export async function buildOsmGroundTexture(
  lat0: number,
  lon0: number,
  bounds: OsmGroundBounds,
  zoom = 18,
): Promise<OsmGroundTexture | null> {
  const widthM = bounds.eastMax - bounds.eastMin
  const heightM = bounds.northMax - bounds.northMin
  const pixelsPerMeter = 2.4
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(64, Math.round(widthM * pixelsPerMeter))
  canvas.height = Math.max(64, Math.round(heightM * pixelsPerMeter))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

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
  const maxIndex = 2 ** zoom
  const tiles: { x: number; y: number }[] = []
  for (let x = minTileX; x <= maxTileX; x += 1) {
    for (let y = minTileY; y <= maxTileY; y += 1) {
      if (x < 0 || y < 0 || x >= maxIndex || y >= maxIndex) continue
      tiles.push({ x, y })
    }
  }

  const images = await loadTiles(zoom, tiles)
  if (!images.size) return null

  const mosaic = document.createElement('canvas')
  mosaic.width = (maxTileX - minTileX + 1) * TILE
  mosaic.height = (maxTileY - minTileY + 1) * TILE
  const mosaicCtx = mosaic.getContext('2d', { willReadFrequently: true })
  if (!mosaicCtx) return null
  mosaicCtx.fillStyle = '#e8e0d4'
  mosaicCtx.fillRect(0, 0, mosaic.width, mosaic.height)
  for (const [key, image] of images) {
    const [x, y] = key.split(',').map(Number)
    mosaicCtx.drawImage(image, (x - minTileX) * TILE, (y - minTileY) * TILE)
  }
  const mosaicPixels = mosaicCtx.getImageData(0, 0, mosaic.width, mosaic.height)
  const output = ctx.createImageData(canvas.width, canvas.height)

  for (let py = 0; py < canvas.height; py += 1) {
    const north = bounds.northMax - ((py + 0.5) / canvas.height) * heightM
    for (let px = 0; px < canvas.width; px += 1) {
      const east = bounds.eastMin + ((px + 0.5) / canvas.width) * widthM
      const { lat, lon } = enToLonLat(east, north, lat0, lon0)
      const world = lonLatToWorldPixel(lon, lat, zoom)
      const sx = Math.min(mosaic.width - 1, Math.max(0, Math.round(world.x - minTileX * TILE)))
      const sy = Math.min(mosaic.height - 1, Math.max(0, Math.round(world.y - minTileY * TILE)))
      const src = (sy * mosaic.width + sx) * 4
      const dst = (py * canvas.width + px) * 4
      output.data[dst] = mosaicPixels.data[src]
      output.data[dst + 1] = mosaicPixels.data[src + 1]
      output.data[dst + 2] = mosaicPixels.data[src + 2]
      output.data[dst + 3] = 255
    }
  }
  ctx.putImageData(output, 0, 0)
  return { canvas, bounds }
}
