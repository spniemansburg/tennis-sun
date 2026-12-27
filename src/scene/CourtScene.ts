import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildGroundTexture, osmBoundsForSite, type GroundLayer } from '../osmGround'
import { scoreColor } from '../scoring'
import type { Atmosphere } from '../solar'
import type { CourtScore, SiteModel, SunState } from '../types'

const SUN_DOME_RADIUS = 112

function enToScene(east: number, north: number, y = 0) {
  return new THREE.Vector3(east, y, -north)
}

function sunDirection(bearing: number, altitude: number) {
  const br = (bearing * Math.PI) / 180
  const al = (altitude * Math.PI) / 180
  return new THREE.Vector3(Math.sin(br) * Math.cos(al), Math.sin(al), -Math.cos(br) * Math.cos(al))
}

function sunOnDome(bearing: number, altitude: number, focus: THREE.Vector3) {
  return focus.clone().add(sunDirection(bearing, altitude).multiplyScalar(SUN_DOME_RADIUS))
}

function paintLabel(canvas: HTMLCanvasElement, text: string, fill: string, fontPx: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const scale = canvas.width / (canvas.dataset.logicalWidth ? Number(canvas.dataset.logicalWidth) : canvas.width)
  const width = canvas.width / scale
  const height = canvas.height / scale
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, width, height)
  if (!text) return
  ctx.font = `800 ${fontPx}px Outfit, "Segoe UI", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.lineWidth = Math.max(8, fontPx * 0.18)
  ctx.strokeStyle = 'rgba(22, 12, 8, 0.92)'
  ctx.strokeText(text, width / 2, height / 2 + 1)
  ctx.fillStyle = fill
  ctx.fillText(text, width / 2, height / 2 + 1)
}

function makeLabel(text: string, fill: string, width = 256, height = 128, fontPx = 72) {
  const scale = 4
  const canvas = document.createElement('canvas')
  canvas.dataset.logicalWidth = String(width)
  canvas.width = width * scale
  canvas.height = height * scale
  paintLabel(canvas, text, fill, fontPx)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = false
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = 8
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(8, 4, 1)
  sprite.renderOrder = 6
  sprite.userData.label = { text, fill, fontPx, canvas }
  return sprite
}

function refreshLabel(sprite: THREE.Sprite) {
  const label = sprite.userData.label as { text: string; fill: string; fontPx: number; canvas: HTMLCanvasElement } | undefined
  if (!label) return
  paintLabel(label.canvas, label.text, label.fill, label.fontPx)
  const material = sprite.material as THREE.SpriteMaterial
  if (material.map) material.map.needsUpdate = true
}

export class CourtScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private sunLight: THREE.DirectionalLight
  private hemi: THREE.HemisphereLight
  private fill: THREE.AmbientLight
  private siteGroup = new THREE.Group()
  private skyGroup = new THREE.Group()
  private sunOrb: THREE.Mesh
  private sunRay: THREE.Line
  private courtPick: THREE.Object3D[] = []
  private badges = new Map<number, THREE.Sprite>()
  private floodlightsOn: boolean | null = null
  private seasonArcKey = ''
  private site: SiteModel | null = null
  private osmMesh: THREE.Mesh | null = null
  private groundMeshes = new Map<Exclude<GroundLayer, 'off'>, THREE.Mesh>()
  private groundLayer: GroundLayer = 'satellite'
  private osmOpacity = 0.92
  private osmLoadId = 0
  private groundReady = false
  private framedAspect = 0
  private clayMaterials: THREE.MeshStandardMaterial[] = []
  private labelSprites: THREE.Sprite[] = []
  private frame = 0
  private disposed = false
  private pointer = new THREE.Vector2()
  private raycaster = new THREE.Raycaster()
  private down = { x: 0, y: 0 }
  private onPick: ((courtId: number) => void) | null = null
  private canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05

    this.camera = new THREE.PerspectiveCamera(52, 1, 0.5, 1600)
    this.camera.position.set(24, 78, -168)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.49
    this.controls.minDistance = 18
    this.controls.maxDistance = 420
    this.controls.target.set(8, 8, -18)

    this.hemi = new THREE.HemisphereLight('#d7ecff', '#6d7a52', 0.7)
    this.fill = new THREE.AmbientLight('#fff4e4', 0.22)
    this.sunLight = new THREE.DirectionalLight('#fff1d2', 2.4)
    this.sunLight.castShadow = true
    this.sunLight.shadow.mapSize.set(2048, 2048)
    this.sunLight.shadow.camera.near = 10
    this.sunLight.shadow.camera.far = 520
    this.sunLight.shadow.camera.left = -150
    this.sunLight.shadow.camera.right = 150
    this.sunLight.shadow.camera.top = 150
    this.sunLight.shadow.camera.bottom = -150
    this.sunLight.shadow.bias = -0.00025
    this.sunLight.shadow.normalBias = 0.035
    this.sunLight.target.position.set(8, 0, -16)

    this.scene.add(this.hemi, this.fill, this.sunLight, this.sunLight.target, this.siteGroup, this.skyGroup)
    this.scene.fog = new THREE.Fog('#d5e6f0', 240, 680)

    const orbMat = new THREE.MeshBasicMaterial({ color: '#ffe7a3' })
    this.sunOrb = new THREE.Mesh(new THREE.SphereGeometry(4.2, 24, 16), orbMat)
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)])
    this.sunRay = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: '#ffe1a0', transparent: true, opacity: 0.85 }))
    this.skyGroup.add(this.sunOrb, this.sunRay)

    canvas.addEventListener('pointerdown', this.handleDown)
    canvas.addEventListener('pointerup', this.handleUp)
    this.resize()
    this.loop()
  }

  setPickHandler(handler: (courtId: number) => void) {
    this.onPick = handler
  }

  setSite(site: SiteModel) {
    this.site = site
    this.groundMeshes.clear()
    this.osmMesh = null
    this.clearGroup(this.siteGroup)
    this.courtPick = []
    this.badges.clear()
    this.floodlightsOn = null
    this.seasonArcKey = ''
    this.clayMaterials = []
    this.labelSprites = []
    this.buildGround(site)
    this.buildComplex(site)
    this.buildBuildings(site)
    this.buildTrees(site)
    this.buildFences(site)
    this.buildCourts(site)
    this.buildCompass(site)
    this.groundReady = this.groundLayer === 'off'
    this.applyCourtSurface()
    void this.loadGroundOverlay(site)
    void document.fonts?.ready.then(() => {
      if (this.disposed || this.site !== site) return
      for (const sprite of this.labelSprites) refreshLabel(sprite)
    })
    this.sunLight.target.position.copy(this.siteFocus(site))
    this.frameDefaultCamera()
  }

  setSkyArcs(
    today: { bearing: number; altitude: number }[],
    june: { bearing: number; altitude: number }[],
    december: { bearing: number; altitude: number }[],
    seasonKey = '',
  ) {
    const rebuildSeason = seasonKey !== this.seasonArcKey
    for (const child of [...this.skyGroup.children]) {
      if (!child.userData.arc) continue
      if (!rebuildSeason && (child.userData.arc === 'June' || child.userData.arc === 'December')) continue
      this.skyGroup.remove(child)
      this.disposeObject(child)
    }
    if (rebuildSeason) {
      this.skyGroup.add(this.makeArc(june, '#f0c36a', 0.55, 'June'))
      this.skyGroup.add(this.makeArc(december, '#8eb7e8', 0.55, 'December'))
      this.seasonArcKey = seasonKey
    }
    this.skyGroup.add(this.makeArc(today, '#fff4cc', 0.95, 'Today'))
  }

  setSun(sun: SunState, atmosphere: Atmosphere) {
    const focus = this.site ? this.siteFocus(this.site) : this.controls.target.clone()
    const lightDir = sunDirection(sun.bearing, Math.max(sun.altitude, -8))
    const lightPos = focus.clone().add(lightDir.multiplyScalar(220))
    this.sunLight.position.copy(lightPos)
    this.sunLight.target.position.copy(focus)
    const day = sun.altitude > 0
    this.sunLight.intensity = day ? 1.6 + Math.min(sun.altitude, 50) / 24 : 0.12
    this.sunLight.color.set(atmosphere.sun)
    this.hemi.intensity = day ? atmosphere.ambient : 0.55
    this.fill.intensity = day ? 0.22 : 0.48
    this.scene.background = new THREE.Color(atmosphere.sky)
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set(atmosphere.fog)

    const orbPos = sunOnDome(sun.bearing, sun.altitude, focus)
    this.sunOrb.position.copy(orbPos)
    this.sunOrb.visible = sun.altitude > -4
    const rayPositions = this.sunRay.geometry.getAttribute('position')
    rayPositions.setXYZ(0, orbPos.x, orbPos.y, orbPos.z)
    rayPositions.setXYZ(1, focus.x, 1.2, focus.z)
    rayPositions.needsUpdate = true
    this.sunRay.geometry.computeBoundingSphere()
    this.sunRay.visible = sun.altitude > -1
  }

  isGroundReady() {
    return this.groundLayer === 'off' || this.groundReady
  }

  setGroundLayer(layer: GroundLayer) {
    this.groundLayer = layer
    this.applyCourtSurface()
    for (const mesh of this.groundMeshes.values()) mesh.visible = false
    if (layer === 'off') {
      this.osmLoadId += 1
      this.groundReady = true
      this.osmMesh = null
      return
    }
    const cached = this.groundMeshes.get(layer)
    if (cached) {
      cached.visible = true
      this.osmMesh = cached
      this.groundReady = true
      this.setOsmOpacity(this.osmOpacity)
      return
    }
    this.osmMesh = null
    this.groundReady = false
    if (this.site) void this.loadGroundOverlay(this.site)
  }

  setOsmOpacity(opacity: number) {
    this.osmOpacity = Math.max(0, Math.min(1, opacity))
    if (this.osmMesh) {
      const material = this.osmMesh.material as THREE.MeshStandardMaterial
      material.opacity = this.osmOpacity
      material.transparent = this.osmOpacity < 0.999
      material.needsUpdate = true
    }
  }

  setScores(scores: CourtScore[], selectedId: number | null) {
    for (const score of scores) {
      const badge = this.badges.get(score.courtId)
      if (!badge) continue
      const material = badge.material as THREE.SpriteMaterial
      const scoreKey = `${score.bestScore}|${score.bestEnd}`
      if (badge.userData.scoreKey !== scoreKey) {
        const canvas = (badge.userData.scoreCanvas as HTMLCanvasElement | undefined) ?? document.createElement('canvas')
        const scale = 4
        if (!badge.userData.scoreCanvas) {
          canvas.width = 256 * scale
          canvas.height = 128 * scale
          badge.userData.scoreCanvas = canvas
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(scale, 0, 0, scale, 0, 0)
          ctx.clearRect(0, 0, 256, 128)
          ctx.fillStyle = scoreColor(score.bestScore)
          ctx.beginPath()
          ctx.roundRect(16, 24, 224, 80, 28)
          ctx.fill()
          ctx.fillStyle = '#fffaf3'
          ctx.font = '800 44px Outfit, "Segoe UI", sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(`${score.bestScore}  ${score.bestEnd}`, 128, 66)
        }
        let texture = material.map as THREE.CanvasTexture | null
        if (!texture) {
          texture = new THREE.CanvasTexture(canvas)
          texture.colorSpace = THREE.SRGBColorSpace
          texture.generateMipmaps = false
          texture.minFilter = THREE.LinearFilter
          texture.magFilter = THREE.LinearFilter
          material.map = texture
        }
        texture.needsUpdate = true
        material.depthTest = false
        material.depthWrite = false
        material.needsUpdate = true
        badge.userData.scoreKey = scoreKey
      }
      badge.renderOrder = 12
      const selected = selectedId === score.courtId
      badge.scale.set(selected ? 8.2 : 6.8, selected ? 4.1 : 3.4, 1)
    }
  }

  focusCourt(courtId: number) {
    const court = this.site?.courts.find((item) => item.id === courtId)
    if (!court) return
    const target = enToScene(court.east, court.north, 0)
    this.controls.target.copy(target)
    const offset = this.camera.position.clone().sub(target)
    offset.setLength(42)
    offset.y = Math.max(18, offset.y)
    this.camera.position.copy(target).add(offset)
    this.controls.update()
  }

  resetCamera() {
    this.frameDefaultCamera()
  }

  sunScreenState() {
    const projected = this.sunOrb.position.clone().project(this.camera)
    return {
      visible: this.sunOrb.visible,
      inView: this.sunOrb.visible && projected.z < 1 && Math.abs(projected.x) <= 0.92 && Math.abs(projected.y) <= 0.92,
      x: projected.x,
      y: projected.y,
    }
  }

  lookTopDown() {
    if (!this.site) return
    const focus = this.siteFocus(this.site)
    this.controls.target.copy(focus)
    this.camera.position.set(focus.x, 210, focus.z + 0.01)
    this.camera.lookAt(focus)
    this.controls.update()
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = 420
      this.scene.fog.far = 980
    }
  }

  setSceneryVisible(visible: boolean) {
    for (const child of this.siteGroup.children) {
      if (child.userData.osm || child.userData.court) continue
      child.visible = visible
    }
  }

  resize() {
    const width = this.canvas.clientWidth || window.innerWidth
    const height = this.canvas.clientHeight || window.innerHeight
    this.camera.aspect = width / Math.max(height, 1)
    this.camera.fov = this.camera.aspect < 0.8 ? 70 : this.camera.aspect > 1.7 && height < 520 ? 56 : 52
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
    if (this.site && Math.abs(this.camera.aspect - this.framedAspect) > 0.2) this.frameDefaultCamera()
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.canvas.removeEventListener('pointerdown', this.handleDown)
    this.canvas.removeEventListener('pointerup', this.handleUp)
    this.controls.dispose()
    this.clearGroup(this.siteGroup)
    this.clearGroup(this.skyGroup)
    this.renderer.dispose()
  }

  private loop = () => {
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.loop)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  private handleDown = (event: PointerEvent) => {
    this.down = { x: event.clientX, y: event.clientY }
  }

  private handleUp = (event: PointerEvent) => {
    const moved = Math.hypot(event.clientX - this.down.x, event.clientY - this.down.y)
    if (moved > 7 || !this.onPick) return
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObjects(this.courtPick, false)
    const id = hits[0]?.object.userData.courtId as number | undefined
    if (id) this.onPick(id)
  }

  private siteFocus(site: SiteModel) {
    if (!site.courts.length) return new THREE.Vector3()
    const east = site.courts.reduce((sum, court) => sum + court.east, 0) / site.courts.length
    const north = site.courts.reduce((sum, court) => sum + court.north, 0) / site.courts.length
    return enToScene(east, north, 0)
  }

  private buildGround(site: SiteModel) {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(260, 64),
      new THREE.MeshStandardMaterial({ color: '#6f8a4e', roughness: 1 }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    const focus = this.siteFocus(site)
    ground.position.set(focus.x, -0.04, focus.z)
    this.siteGroup.add(ground)
  }

  private buildComplex(site: SiteModel) {
    if (site.complex.length < 3) return
    const shape = new THREE.Shape()
    site.complex.forEach(([east, north], index) => {
      if (index === 0) shape.moveTo(east, north)
      else shape.lineTo(east, north)
    })
    const mesh = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshStandardMaterial({ color: '#c56a45', roughness: 0.95 }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = 0.012
    mesh.receiveShadow = true
    const material = mesh.material as THREE.MeshStandardMaterial
    material.transparent = true
    material.opacity = 0.18
    material.depthWrite = false
    this.siteGroup.add(mesh)

    const outline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(site.complex.map(([east, north]) => enToScene(east, north, 0.03))),
      new THREE.LineBasicMaterial({ color: '#f4efe4', transparent: true, opacity: 0.7 }),
    )
    this.siteGroup.add(outline)
  }

  private buildBuildings(site: SiteModel) {
    for (const building of site.buildings) {
      if (building.ring.length < 3) continue
      const shape = new THREE.Shape()
      building.ring.forEach(([east, north], index) => {
        if (index === 0) shape.moveTo(east, north)
        else shape.lineTo(east, north)
      })
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: building.height, bevelEnabled: false })
      geometry.rotateX(-Math.PI / 2)
      const club = building.kind === 'clubhouse'
      const material = new THREE.MeshStandardMaterial({
        color: club ? '#d9c3a4' : building.kind === 'shed' || building.kind === 'garage' ? '#b7aa98' : '#e7ddd0',
        roughness: 0.86,
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.siteGroup.add(mesh)

      const roof = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshStandardMaterial({ color: club ? '#8d4a38' : '#8d5a48', roughness: 0.8 }),
      )
      roof.rotation.x = -Math.PI / 2
      roof.position.y = building.height + 0.03
      roof.receiveShadow = true
      this.siteGroup.add(roof)
    }
  }

  private buildTrees(site: SiteModel) {
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 1, 6)
    const crownGeo = new THREE.SphereGeometry(1, 8, 6)
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6a4a32', roughness: 1 })
    const crownMat = new THREE.MeshStandardMaterial({ color: '#3f6b38', roughness: 0.9 })
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, site.trees.length)
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, site.trees.length)
    trunks.castShadow = true
    crowns.castShadow = true
    crowns.receiveShadow = true
    const dummy = new THREE.Object3D()
    site.trees.forEach((tree, index) => {
      const trunkH = tree.height * 0.42
      dummy.position.set(tree.east, trunkH / 2, -tree.north)
      dummy.scale.set(1, trunkH, 1)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      trunks.setMatrixAt(index, dummy.matrix)
      dummy.position.set(tree.east, trunkH + tree.radius * 0.55, -tree.north)
      dummy.scale.set(tree.radius, tree.radius * 0.85, tree.radius)
      dummy.updateMatrix()
      crowns.setMatrixAt(index, dummy.matrix)
    })
    this.siteGroup.add(trunks, crowns)
  }

  private buildFences(site: SiteModel) {
    const material = new THREE.MeshStandardMaterial({
      color: '#d5ddd4',
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    for (const fence of site.fences) {
      for (let i = 0; i < fence.length - 1; i += 1) {
        const [ax, ay] = fence[i]
        const [bx, by] = fence[i + 1]
        const length = Math.hypot(bx - ax, by - ay)
        if (length < 0.4) continue
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, 3.2), material)
        mesh.position.set((ax + bx) / 2, 1.6, -(ay + by) / 2)
        mesh.rotation.y = Math.atan2(by - ay, bx - ax)
        mesh.castShadow = true
        this.siteGroup.add(mesh)
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.06, 3.3, 6),
          new THREE.MeshStandardMaterial({ color: '#5d675c' }),
        )
        post.position.set(ax, 1.65, -ay)
        post.castShadow = true
        this.siteGroup.add(post)
      }
    }
  }

  private buildCourts(site: SiteModel) {
    for (const court of site.courts) {
      const group = new THREE.Group()
      const yaw = Math.PI - (court.lengthBearing * Math.PI) / 180
      group.position.copy(enToScene(court.east, court.north, 0))
      group.rotation.y = yaw

      const clayMat = new THREE.MeshStandardMaterial({ color: '#c45134', roughness: 0.92 })
      this.clayMaterials.push(clayMat)
      const clay = new THREE.Mesh(
        new THREE.PlaneGeometry(site.courtSize.width + 6.4, site.courtSize.length + 7.2),
        clayMat,
      )
      clay.rotation.x = -Math.PI / 2
      clay.position.y = 0.03
      clay.receiveShadow = true
      clay.userData.courtId = court.id
      group.add(clay)
      this.courtPick.push(clay)

      this.addCourtLines(group, site.courtSize.width, site.courtSize.length)
      this.addNet(group, site.courtSize.width)

      const number = makeLabel(String(court.id), '#fffdf8', 256, 160, 118)
      number.position.set(0, 1.8, -site.courtSize.length / 2 + 3.6)
      number.scale.set(4.2, 2.6, 1)
      number.renderOrder = 4
      group.add(number)
      this.labelSprites.push(number)

      const endA = makeLabel('A', '#fff8ee', 128, 128, 78)
      endA.position.set(0, 0.9, -site.courtSize.length / 2 - 2.2)
      endA.scale.set(2.4, 2.4, 1)
      endA.renderOrder = 4
      const endB = makeLabel('B', '#fff8ee', 128, 128, 78)
      endB.position.set(0, 0.9, site.courtSize.length / 2 + 2.2)
      endB.scale.set(2.4, 2.4, 1)
      endB.renderOrder = 4
      group.add(endA, endB)
      this.labelSprites.push(endA, endB)

      const badge = makeLabel('', '#1f8a4c')
      badge.position.set(0, court.id % 2 === 0 ? 13.6 : 10.4, 0)
      badge.scale.set(6.8, 3.4, 1)
      badge.renderOrder = 12
      group.add(badge)
      this.badges.set(court.id, badge)

      group.userData.court = true
      this.siteGroup.add(group)
      this.addFloodlights(group, site.courtSize)
    }
  }

  private addCourtLines(group: THREE.Group, width: number, length: number) {
    const lineMat = new THREE.MeshStandardMaterial({ color: '#f7f4ee', roughness: 0.7 })
    const addLine = (w: number, l: number, x: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.set(x, 0.045, z)
      mesh.receiveShadow = true
      group.add(mesh)
    }
    const halfW = width / 2
    const halfL = length / 2
    const line = 0.12
    addLine(width, line, 0, halfL)
    addLine(width, line, 0, -halfL)
    addLine(line, length, halfW, 0)
    addLine(line, length, -halfW, 0)
    const singles = halfW - 1.37
    addLine(line, length, singles, 0)
    addLine(line, length, -singles, 0)
    addLine(singles * 2, line, 0, 6.4)
    addLine(singles * 2, line, 0, -6.4)
    addLine(line, 12.8, 0, 0)
  }

  private addNet(group: THREE.Group, width: number) {
    const net = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 0.9, 0.95),
      new THREE.MeshStandardMaterial({ color: '#1d2420', transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
    )
    net.position.y = 0.55
    net.castShadow = true
    group.add(net)
    for (const x of [-(width / 2 + 0.45), width / 2 + 0.45]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 1.07, 8),
        new THREE.MeshStandardMaterial({ color: '#f2f0ea' }),
      )
      post.position.set(x, 0.53, 0)
      post.castShadow = true
      group.add(post)
    }
  }

  private addFloodlights(group: THREE.Group, size: { length: number; width: number }) {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#cfd5d2' })
    const lampMat = new THREE.MeshStandardMaterial({ color: '#fff6d8', emissive: '#000000' })
    const corners: [number, number][] = [
      [-size.width / 2 - 2.4, -size.length / 2 - 2.6],
      [size.width / 2 + 2.4, size.length / 2 + 2.6],
    ]
    for (const [x, z] of corners) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 8, 6), poleMat)
      pole.position.set(x, 4, z)
      pole.castShadow = true
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.25, 0.4), lampMat.clone())
      lamp.position.set(x, 8.05, z)
      lamp.userData.flood = true
      group.add(pole, lamp)
    }
  }

  setFloodlights(on: boolean) {
    if (this.floodlightsOn === on) return
    this.floodlightsOn = on
    this.siteGroup.traverse((object) => {
      if (object.userData.flood && object instanceof THREE.Mesh) {
        const material = object.material as THREE.MeshStandardMaterial
        material.emissive.set(on ? '#ffe7a8' : '#000000')
        material.emissiveIntensity = on ? 1.4 : 0
      }
    })
  }

  private buildCompass(site: SiteModel) {
    const focus = this.siteFocus(site)
    const radius = 78
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius - 0.35, radius + 0.35, 96),
      new THREE.MeshBasicMaterial({ color: '#f4efe4', transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(focus.x, 0.06, focus.z)
    this.siteGroup.add(ring)
    const labels: [string, number][] = [['N', 0], ['E', 90], ['S', 180], ['W', 270]]
    for (const [text, bearing] of labels) {
      const dir = sunDirection(bearing, 0)
      const sprite = makeLabel(text, '#fff8ee', 128, 128, 78)
      sprite.position.set(focus.x + dir.x * (radius + 6), 1.4, focus.z + dir.z * (radius + 6))
      sprite.scale.set(6, 6, 1)
      this.siteGroup.add(sprite)
      this.labelSprites.push(sprite)
    }
  }

  private makeArc(points: { bearing: number; altitude: number }[], color: string, opacity: number, name: string) {
    const verts = points
      .filter((point) => point.altitude > -0.5)
      .map((point) => {
        const focus = this.site ? this.siteFocus(this.site) : new THREE.Vector3()
        return sunOnDome(point.bearing, point.altitude, focus)
      })
    const group = new THREE.Group()
    group.userData.arc = name
    if (verts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(verts)
      const radius = name === 'Today' ? 1.7 : 0.8
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, Math.max(24, verts.length), radius, 8, false),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity }),
      )
      group.add(tube)
    }
    return group
  }

  private applyCourtSurface() {
    const seeThrough = this.groundLayer !== 'off'
    for (const material of this.clayMaterials) {
      material.transparent = seeThrough
      material.opacity = seeThrough ? 0.34 : 1
      material.depthWrite = !seeThrough
      material.needsUpdate = true
    }
  }

  private async loadGroundOverlay(site: SiteModel) {
    if (this.groundLayer === 'off') {
      this.groundReady = true
      return
    }
    this.groundReady = false
    const loadId = ++this.osmLoadId
    const layer = this.groundLayer
    const textureData = await buildGroundTexture(site.lat, site.lon, osmBoundsForSite(site.custom), layer)
    if (this.disposed || loadId !== this.osmLoadId || this.site !== site || this.groundLayer !== layer) return
    if (!textureData) {
      this.groundReady = true
      return
    }

    const texture = new THREE.CanvasTexture(textureData.canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    texture.needsUpdate = true

    const { eastMin, eastMax, northMin, northMax } = textureData.bounds
    const width = eastMax - eastMin
    const height = northMax - northMin
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 1,
      metalness: 0,
      transparent: this.osmOpacity < 0.999,
      opacity: this.osmOpacity,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set((eastMin + eastMax) / 2, 0.006, -((northMin + northMax) / 2))
    mesh.receiveShadow = true
    mesh.renderOrder = -2
    mesh.visible = this.groundLayer === layer
    mesh.userData.osm = true
    this.groundMeshes.set(layer, mesh)
    this.osmMesh = mesh
    this.siteGroup.add(mesh)
    this.groundReady = this.groundLayer === layer
  }

  private frameDefaultCamera() {
    if (!this.site) return
    const focus = this.siteFocus(this.site)
    const aspect = this.camera.aspect || 1
    const portrait = aspect < 0.8
    const shortLandscape = aspect > 1.7 && (this.canvas.clientHeight || 0) < 520
    const distance = portrait ? 292 : shortLandscape ? 176 : 168
    const height = portrait ? 74 : shortLandscape ? 56 : 62
    this.camera.fov = portrait ? 82 : shortLandscape ? 58 : 54
    this.camera.position.set(focus.x + 12, height, focus.z - distance)
    this.controls.target.set(focus.x - 2, portrait ? 22 : 40, focus.z + 4)
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.framedAspect = this.camera.aspect
  }

  private clearGroup(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child)
      this.disposeObject(child)
    }
  }

  private disposeObject(object: THREE.Object3D) {
    object.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const material = mesh.material
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else if (material) material.dispose()
    })
  }
}
