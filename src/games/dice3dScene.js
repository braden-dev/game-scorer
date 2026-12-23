/**
 * Three.js 3D Physics Dice Tray for Virtual Farkle.
 *
 * Features:
 * - Walnut-rimmed emerald felt tabletop tray with brass corner accents & soft shadows
 * - Rounded ivory dice (RoundedBoxGeometry) with procedural recessed-pip textures + bump maps
 * - Real 3D throw velocity, gravity, wall bounces, floor restitution, and die-to-die elastic collisions
 * - Exact quaternion slerp landing on the engine's fair outcome (preserving natural yaw scatter)
 * - Direct 3D raycast tap-to-select with smooth levitation + pulsing ember/brass felt halo
 * - Swipe-up-to-throw gesture support, Hot Dice 3D ember spark fountain, and Farkle crimson camera shake
 */

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const DIE_SIZE = 1.04
const HALF_DIE = DIE_SIZE / 2
const TRAY_HALF_X = 3.25
const TRAY_HALF_Z = 2.15
const WALL_THICKNESS = 0.34
const WALL_HEIGHT = 0.72
const FLOOR_Y = 0
const REST_Y = FLOOR_Y + HALF_DIE

const PIP_LAYOUTS = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.24], [0.73, 0.24], [0.27, 0.5], [0.73, 0.5], [0.27, 0.76], [0.73, 0.76]],
}

// Material slot order on BoxGeometry / RoundedBoxGeometry: [+X, -X, +Y, -Y, +Z, -Z]
// Mapped so opposite faces sum to 7: (+X=3, -X=4, +Y=1, -Y=6, +Z=2, -Z=5)
const FACE_BY_SLOT = [3, 4, 1, 6, 2, 5]

/** Exact quaternion bringing face `1..6` to world +Y. */
export function faceUpQuaternion(face) {
  const q = new THREE.Quaternion()
  const e = new THREE.Euler(0, 0, 0, 'XYZ')
  switch (face) {
    case 1: e.set(0, 0, 0); break
    case 6: e.set(Math.PI, 0, 0); break
    case 2: e.set(-Math.PI / 2, 0, 0); break
    case 5: e.set(Math.PI / 2, 0, 0); break
    case 3: e.set(0, 0, Math.PI / 2); break
    case 4: e.set(0, 0, -Math.PI / 2); break
    default: e.set(0, 0, 0)
  }
  return q.setFromEuler(e)
}

function makeDieFaceTextures(face) {
  const size = 256
  // Color / Albedo canvas
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')

  // Warm bone/ivory radial sheen
  const bg = ctx.createRadialGradient(size * 0.36, size * 0.3, size * 0.08, size * 0.5, size * 0.5, size * 0.78)
  bg.addColorStop(0, '#FFFDF7')
  bg.addColorStop(0.55, '#F5E9D3')
  bg.addColorStop(1, '#DFC8A2')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, size, size)

  // Subtle organic bone micro-speckle
  ctx.fillStyle = 'rgba(130, 95, 55, 0.045)'
  for (let i = 0; i < 90; i += 1) {
    const x = ((i * 73 + face * 31) % 256)
    const y = ((i * 137 + face * 59) % 256)
    ctx.fillRect(x, y, 2, 2)
  }

  // Soft beveled face inset border
  ctx.strokeStyle = 'rgba(140, 106, 68, 0.14)'
  ctx.lineWidth = 8
  ctx.strokeRect(10, 10, size - 20, size - 20)

  // Bump canvas (white = flush surface, dark = carved recessed pips)
  const bc = document.createElement('canvas')
  bc.width = size
  bc.height = size
  const bctx = bc.getContext('2d')
  bctx.fillStyle = '#ffffff'
  bctx.fillRect(0, 0, size, size)

  const pips = PIP_LAYOUTS[face] || []
  const radius = face === 1 ? 30 : 21

  for (const [px, py] of pips) {
    const cx = px * size
    const cy = py * size

    // Rim shadow & glossy concave pip fill
    ctx.save()
    const pipGrad = ctx.createRadialGradient(cx + radius * 0.25, cy + radius * 0.28, radius * 0.1, cx, cy, radius)
    if (face === 1) {
      pipGrad.addColorStop(0, '#E85A34')
      pipGrad.addColorStop(0.65, '#B73416')
      pipGrad.addColorStop(1, '#6E1807')
    } else {
      pipGrad.addColorStop(0, '#453226')
      pipGrad.addColorStop(0.65, '#241710')
      pipGrad.addColorStop(1, '#120B07')
    }
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = pipGrad
    ctx.fill()
    // Inner light catch along bottom-right edge of carved dimple
    ctx.strokeStyle = 'rgba(255, 250, 238, 0.35)'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 1.2, 0.15 * Math.PI, 0.85 * Math.PI)
    ctx.stroke()
    ctx.restore()

    // Bump depression
    const bumpGrad = bctx.createRadialGradient(cx, cy, radius * 0.15, cx, cy, radius * 1.1)
    bumpGrad.addColorStop(0, '#181818')
    bumpGrad.addColorStop(0.75, '#444444')
    bumpGrad.addColorStop(1, '#ffffff')
    bctx.fillStyle = bumpGrad
    bctx.beginPath()
    bctx.arc(cx, cy, radius * 1.1, 0, Math.PI * 2)
    bctx.fill()
  }

  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const bumpMap = new THREE.CanvasTexture(bc)
  bumpMap.anisotropy = 4
  return { map, bumpMap }
}

function makeFeltTexture() {
  const size = 256
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#184A34'
  ctx.fillRect(0, 0, size, size)

  // Woven felt fibers
  for (let i = 0; i < 4500; i += 1) {
    const x = (i * 97) % size
    const y = (i * 193) % size
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 245, 225, 0.045)' : 'rgba(0, 0, 0, 0.06)'
    ctx.fillRect(x, y, 2, 1)
  }

  // Subtle brass inlaid inner oval line on the felt
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3, 2)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeWalnutTexture() {
  const size = 256
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#332117'
  ctx.fillRect(0, 0, size, size)
  for (let y = 0; y < size; y += 2) {
    const wave = Math.sin(y * 0.08) * 8
    ctx.fillStyle = y % 4 === 0 ? 'rgba(20, 11, 6, 0.22)' : 'rgba(110, 74, 46, 0.12)'
    ctx.fillRect(0, y + (wave % 2), size, 1.5)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeHaloTexture() {
  const size = 128
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.5)
  g.addColorStop(0, 'rgba(240, 116, 58, 0.0)')
  g.addColorStop(0.55, 'rgba(240, 116, 58, 0.65)')
  g.addColorStop(0.78, 'rgba(226, 176, 74, 0.85)')
  g.addColorStop(1, 'rgba(226, 176, 74, 0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Generate well-spaced natural landing slots inside the tray. */
function pickSpreadTargets(count) {
  const positions = []
  const maxX = TRAY_HALF_X - HALF_DIE - 0.35
  const maxZ = TRAY_HALF_Z - HALF_DIE - 0.3
  const minDist = DIE_SIZE * 1.48

  for (let i = 0; i < count; i += 1) {
    let best = null
    for (let tries = 0; tries < 40; tries += 1) {
      const x = (Math.random() * 2 - 1) * maxX
      const z = (Math.random() * 2 - 1) * maxZ
      const ok = positions.every((p) => Math.hypot(p.x - x, p.z - z) >= minDist)
      if (ok) { best = { x, z }; break }
    }
    if (!best) {
      // Neat staggered fallback row
      const cols = Math.min(count, 3)
      const col = i % cols
      const row = Math.floor(i / cols)
      const rows = Math.ceil(count / cols)
      best = {
        x: (col - (cols - 1) / 2) * 1.65 + (Math.random() - 0.5) * 0.25,
        z: (row - (rows - 1) / 2) * 1.45 + (Math.random() - 0.5) * 0.2,
      }
    }
    positions.push(best)
  }
  return positions
}

export function createDice3DController(canvas, { onSelectDie, onBounce, onRollSettled, theme = 'night' } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12

  const scene = new THREE.Scene()

  // Slightly elevated overhead tabletop angle (looks straight into the dice tray!)
  const camera = new THREE.PerspectiveCamera(36, 16 / 10, 0.1, 50)
  const baseCamPos = new THREE.Vector3(0, 9.2, 5.2)
  camera.position.copy(baseCamPos)
  camera.lookAt(0, 0.15, 0.1)

  // Warm pendant lighting
  const hemi = new THREE.HemisphereLight('#FFF5E4', '#163829', 1.15)
  scene.add(hemi)

  const spot = new THREE.SpotLight('#FFF2DB', 52, 26, Math.PI * 0.36, 0.55, 1.25)
  spot.position.set(1.2, 10.8, 2.2)
  spot.castShadow = true
  spot.shadow.mapSize.set(1024, 1024)
  spot.shadow.bias = -0.0005
  spot.shadow.radius = 4
  scene.add(spot)

  const rimLight = new THREE.PointLight('#E2B04A', 10, 15, 1.7)
  rimLight.position.set(-4.5, 3.8, -3.5)
  scene.add(rimLight)

  // Build walnut + felt dice tray
  const feltTex = makeFeltTexture()
  const walnutTex = makeWalnutTexture()
  const haloTex = makeHaloTexture()

  const feltMat = new THREE.MeshStandardMaterial({
    map: feltTex,
    roughness: 0.9,
    metalness: 0.02,
    color: theme === 'scorepad' ? '#FFFFFF' : '#EBF7F0',
  })
  const floorGeo = new THREE.PlaneGeometry(TRAY_HALF_X * 2 + 0.2, TRAY_HALF_Z * 2 + 0.2)
  const floor = new THREE.Mesh(floorGeo, feltMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = FLOOR_Y
  floor.receiveShadow = true
  scene.add(floor)

  // Thin brass inlay border on the felt
  const inlayGeo = new THREE.RingGeometry(0.95, 1.0, 48)
  inlayGeo.dispose()
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#E2B04A',
    roughness: 0.32,
    metalness: 0.82,
  })
  const trimTop = new THREE.Mesh(new THREE.BoxGeometry(TRAY_HALF_X * 2 - 0.22, 0.012, 0.04), brassMat)
  trimTop.position.set(0, 0.008, -TRAY_HALF_Z + 0.14)
  const trimBot = trimTop.clone()
  trimBot.position.z = TRAY_HALF_Z - 0.14
  const trimLeft = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.012, TRAY_HALF_Z * 2 - 0.24), brassMat)
  trimLeft.position.set(-TRAY_HALF_X + 0.14, 0.008, 0)
  const trimRight = trimLeft.clone()
  trimRight.position.x = TRAY_HALF_X - 0.14
  scene.add(trimTop, trimBot, trimLeft, trimRight)

  // Walnut perimeter walls
  const walnutMat = new THREE.MeshStandardMaterial({
    map: walnutTex,
    roughness: 0.5,
    metalness: 0.08,
    color: '#A06D4A',
  })
  const wallLongGeo = new RoundedBoxGeometry(TRAY_HALF_X * 2 + WALL_THICKNESS * 2, WALL_HEIGHT, WALL_THICKNESS, 3, 0.07)
  const wallShortGeo = new RoundedBoxGeometry(WALL_THICKNESS, WALL_HEIGHT, TRAY_HALF_Z * 2, 3, 0.07)

  const wallN = new THREE.Mesh(wallLongGeo, walnutMat)
  wallN.position.set(0, WALL_HEIGHT / 2 - 0.05, -(TRAY_HALF_Z + WALL_THICKNESS / 2))
  wallN.castShadow = true
  wallN.receiveShadow = true

  const wallS = wallN.clone()
  wallS.position.z = TRAY_HALF_Z + WALL_THICKNESS / 2

  const wallW = new THREE.Mesh(wallShortGeo, walnutMat)
  wallW.position.set(-(TRAY_HALF_X + WALL_THICKNESS / 2), WALL_HEIGHT / 2 - 0.05, 0)
  wallW.castShadow = true
  wallW.receiveShadow = true

  const wallE = wallW.clone()
  wallE.position.x = TRAY_HALF_X + WALL_THICKNESS / 2

  scene.add(wallN, wallS, wallW, wallE)

  // Corner brass rivets
  const cornerGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.04, 16)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const rivet = new THREE.Mesh(cornerGeo, brassMat)
      rivet.position.set(sx * (TRAY_HALF_X + WALL_THICKNESS / 2), WALL_HEIGHT - 0.04, sz * (TRAY_HALF_Z + WALL_THICKNESS / 2))
      scene.add(rivet)
    }
  }

  // Shared die geometry & per-face materials
  const dieGeo = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 4, 0.14)
  const baseMaterials = FACE_BY_SLOT.map((face) => {
    const { map, bumpMap } = makeDieFaceTextures(face)
    return new THREE.MeshStandardMaterial({
      map,
      bumpMap,
      bumpScale: 0.045,
      roughness: 0.28,
      metalness: 0.04,
      emissive: new THREE.Color('#000000'),
      emissiveIntensity: 0,
    })
  })

  const haloGeo = new THREE.PlaneGeometry(DIE_SIZE * 1.9, DIE_SIZE * 1.9)

  // Spark particle pool for Hot Dice / Bank celebration
  const SPARK_COUNT = 64
  const sparkPos = new Float32Array(SPARK_COUNT * 3)
  const sparkVel = Array.from({ length: SPARK_COUNT }, () => new THREE.Vector3())
  const sparkLife = new Float32Array(SPARK_COUNT)
  const sparkGeo = new THREE.BufferGeometry()
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3))
  const sparkMat = new THREE.PointsMaterial({
    color: '#F5C453',
    size: 0.16,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const sparks = new THREE.Points(sparkGeo, sparkMat)
  sparks.frustumCulled = false
  scene.add(sparks)
  let sparkActive = false

  function triggerSparks(color = '#F5C453', originY = 0.7) {
    sparkMat.color.set(color)
    sparkMat.opacity = 0.95
    sparkActive = true
    for (let i = 0; i < SPARK_COUNT; i += 1) {
      const angle = Math.random() * Math.PI * 2
      const speed = 1.6 + Math.random() * 3.2
      sparkPos[i * 3] = (Math.random() - 0.5) * 3.4
      sparkPos[i * 3 + 1] = originY + Math.random() * 0.4
      sparkPos[i * 3 + 2] = (Math.random() - 0.5) * 2.0
      sparkVel[i].set(Math.cos(angle) * speed, 3.2 + Math.random() * 4.0, Math.sin(angle) * speed)
      sparkLife[i] = 0.65 + Math.random() * 0.55
    }
    sparkGeo.attributes.position.needsUpdate = true
  }

  // Active 3D dice state
  let dice = [] // Array<{ index, face, mesh, mats, halo, pos, vel, angVel, targetPos, targetQuat, selected, rolling, rollTime, rollDuration, settled }>
  let selectedSet = new Set()
  let farkleTint = 0
  let cameraShake = 0
  let rollInProgress = false
  let rollCallbackFired = false
  let disposed = false
  let rafId = 0
  let lastTs = performance.now()
  let bounceCooldown = 0

  function clearDice() {
    for (const d of dice) {
      scene.remove(d.mesh)
      scene.remove(d.halo)
      d.halo.material.dispose()
      for (const m of d.mats) m.dispose()
    }
    dice = []
  }

  function createDieBody(index, face, pos, quat) {
    const mats = baseMaterials.map((m) => m.clone())
    const mesh = new THREE.Mesh(dieGeo, mats)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.position.copy(pos)
    mesh.quaternion.copy(quat)
    mesh.userData.dieIndex = index

    const haloMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const halo = new THREE.Mesh(haloGeo, haloMat)
    halo.rotation.x = -Math.PI / 2
    halo.position.set(pos.x, FLOOR_Y + 0.02, pos.z)

    scene.add(mesh)
    scene.add(halo)

    return {
      index,
      face,
      mesh,
      mats,
      halo,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      targetPos: pos.clone(),
      targetQuat: quat.clone(),
      selected: selectedSet.has(index),
      rolling: false,
      rollTime: 0,
      rollDuration: 0.72,
      settled: true,
    }
  }

  function showIdleDice(count) {
    clearDice()
    rollInProgress = false
    const targets = pickSpreadTargets(count)
    for (let i = 0; i < count; i += 1) {
      const face = ((i % 6) + 1)
      const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.7)
      const quat = yaw.multiply(faceUpQuaternion(face))
      const pos = new THREE.Vector3(targets[i].x, REST_Y, targets[i].z)
      dice.push(createDieBody(i, face, pos, quat))
    }
  }

  /**
   * Launch dice with physical throw + bounce and land deterministically on `faces`.
   */
  function rollToFaces(faces, { swipeVx = 0, swipeVz = -4.2 } = {}) {
    clearDice()
    selectedSet = new Set()
    farkleTint = 0
    rollInProgress = true
    rollCallbackFired = false

    const count = faces.length
    const spread = pickSpreadTargets(count)

    for (let i = 0; i < count; i += 1) {
      const face = faces[i]
      // Spawn staggered near the front/bottom lip of the tray, airborne
      const startX = (i - (count - 1) / 2) * 0.85 + (Math.random() - 0.5) * 0.4
      const startY = 2.6 + (i % 3) * 0.45 + Math.random() * 0.35
      const startZ = TRAY_HALF_Z - 0.35 + (Math.random() - 0.5) * 0.25
      const pos = new THREE.Vector3(startX, startY, startZ)

      // Random initial tumble orientation
      const startQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2),
      )
      // Final natural orientation: exact target face up + organic random tabletop yaw
      const yaw = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        (Math.random() * 2 - 1) * Math.PI,
      )
      const targetQuat = yaw.multiply(faceUpQuaternion(face))

      const body = createDieBody(i, face, pos, startQuat)
      body.targetPos.set(spread[i].x, REST_Y, spread[i].z)
      body.targetQuat.copy(targetQuat)
      body.rolling = true
      body.settled = false
      body.rollTime = -i * 0.032 // Staggered release from the dice cup!
      body.rollDuration = 0.78 + Math.random() * 0.16

      // Initial velocity aimed across the tray with lively spin
      body.vel.set(
        (spread[i].x - startX) * 1.65 + swipeVx * 0.35 + (Math.random() - 0.5) * 2.2,
        1.8 + Math.random() * 1.4,
        (spread[i].z - startZ) * 1.75 + (swipeVz + 4.2) * 0.3 + (Math.random() - 0.5) * 2.0,
      )
      body.angVel.set(
        (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 10),
        (Math.random() > 0.5 ? 1 : -1) * (8 + Math.random() * 9),
        (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 10),
      )

      dice.push(body)
    }
  }

  function syncFacesStatic(faces) {
    if (faces.length === dice.length && dice.every((d, i) => d.face === faces[i])) return
    clearDice()
    rollInProgress = false
    const spread = pickSpreadTargets(faces.length)
    for (let i = 0; i < faces.length; i += 1) {
      const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.9)
      const quat = yaw.multiply(faceUpQuaternion(faces[i]))
      const pos = new THREE.Vector3(spread[i].x, REST_Y, spread[i].z)
      dice.push(createDieBody(i, faces[i], pos, quat))
    }
  }

  function setSelectedIndices(indices) {
    selectedSet = new Set(indices)
    for (const d of dice) {
      d.selected = selectedSet.has(d.index)
    }
  }

  function triggerMoment(kind) {
    if (kind === 'farkle') {
      farkleTint = 1.0
      cameraShake = 0.42
    } else if (kind === 'hot') {
      triggerSparks('#F59E0B', 0.6)
    } else if (kind === 'bank') {
      triggerSparks('#E2B04A', 0.9)
    }
  }

  function resize(width, height) {
    if (!width || !height) return
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
  }

  // Raycast click/tap on 3D dice
  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()

  function pickDieAtClientPoint(clientX, clientY) {
    if (rollInProgress || !dice.length) return -1
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return -1
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointer, camera)
    const hits = raycaster.intersectObjects(dice.map((d) => d.mesh), false)
    if (!hits.length) return -1
    const idx = hits[0].object?.userData?.dieIndex
    return typeof idx === 'number' ? idx : -1
  }

  // Main physics + animation loop
  const tmpAxis = new THREE.Vector3()
  const tmpDeltaQ = new THREE.Quaternion()
  const maxBoundX = TRAY_HALF_X - HALF_DIE - 0.08
  const maxBoundZ = TRAY_HALF_Z - HALF_DIE - 0.08

  function step(now) {
    if (disposed) return
    rafId = requestAnimationFrame(step)
    const dt = Math.min(0.035, Math.max(0.001, (now - lastTs) / 1000))
    lastTs = now
    if (bounceCooldown > 0) bounceCooldown -= dt

    let anyRolling = false

    // 1. Integrate rolling dice physics
    for (const d of dice) {
      if (!d.rolling) continue
      anyRolling = true
      d.rollTime += dt
      if (d.rollTime < 0) {
        d.mesh.visible = false
        continue
      }
      d.mesh.visible = true

      const t = Math.min(1, d.rollTime / d.rollDuration)
      const settlePhase = t > 0.62 ? (t - 0.62) / 0.38 : 0

      // Gravity + linear velocity
      d.vel.y -= 30 * dt
      d.pos.addScaledVector(d.vel, dt)

      // Floor collision & bounce
      if (d.pos.y <= REST_Y) {
        d.pos.y = REST_Y
        if (Math.abs(d.vel.y) > 1.4) {
          d.vel.y = -d.vel.y * 0.42
          d.vel.x *= 0.82
          d.vel.z *= 0.82
          d.angVel.multiplyScalar(0.76)
          if (bounceCooldown <= 0) {
            bounceCooldown = 0.055
            onBounce?.()
          }
        } else {
          d.vel.y = 0
          d.vel.x *= Math.pow(0.08, dt)
          d.vel.z *= Math.pow(0.08, dt)
        }
      }

      // Walnut wall collisions
      if (d.pos.x < -maxBoundX) {
        d.pos.x = -maxBoundX
        d.vel.x = Math.abs(d.vel.x) * 0.58
        if (bounceCooldown <= 0) { bounceCooldown = 0.06; onBounce?.() }
      } else if (d.pos.x > maxBoundX) {
        d.pos.x = maxBoundX
        d.vel.x = -Math.abs(d.vel.x) * 0.58
        if (bounceCooldown <= 0) { bounceCooldown = 0.06; onBounce?.() }
      }
      if (d.pos.z < -maxBoundZ) {
        d.pos.z = -maxBoundZ
        d.vel.z = Math.abs(d.vel.z) * 0.58
        if (bounceCooldown <= 0) { bounceCooldown = 0.06; onBounce?.() }
      } else if (d.pos.z > maxBoundZ) {
        d.pos.z = maxBoundZ
        d.vel.z = -Math.abs(d.vel.z) * 0.58
        if (bounceCooldown <= 0) { bounceCooldown = 0.06; onBounce?.() }
      }

      // Angular integration during free flight, then crisp quaternion slerp onto exact face
      if (settlePhase === 0) {
        const speed = d.angVel.length()
        if (speed > 0.01) {
          tmpAxis.copy(d.angVel).divideScalar(speed)
          tmpDeltaQ.setFromAxisAngle(tmpAxis, speed * dt)
          d.mesh.quaternion.premultiply(tmpDeltaQ)
        }
      } else {
        d.mesh.quaternion.slerp(d.targetQuat, Math.min(1, dt * (9 + settlePhase * 18)))
      }

      if (t >= 1) {
        d.rolling = false
        d.settled = true
        d.pos.y = REST_Y
        d.mesh.quaternion.copy(d.targetQuat)
      }
      d.mesh.position.copy(d.pos)
      d.halo.position.set(d.pos.x, FLOOR_Y + 0.02, d.pos.z)
    }

    // 2. Die-to-die elastic separation (prevents any overlapping dice on the felt!)
    const minSep = DIE_SIZE * 1.18
    for (let i = 0; i < dice.length; i += 1) {
      for (let j = i + 1; j < dice.length; j += 1) {
        const a = dice[i]
        const b = dice[j]
        if (!a.mesh.visible || !b.mesh.visible) continue
        const dx = b.pos.x - a.pos.x
        const dz = b.pos.z - a.pos.z
        const dist = Math.hypot(dx, dz)
        if (dist > 0.0001 && dist < minSep) {
          const push = (minSep - dist) * 0.52
          const nx = dx / dist
          const nz = dz / dist
          a.pos.x = Math.max(-maxBoundX, Math.min(maxBoundX, a.pos.x - nx * push))
          a.pos.z = Math.max(-maxBoundZ, Math.min(maxBoundZ, a.pos.z - nz * push))
          b.pos.x = Math.max(-maxBoundX, Math.min(maxBoundX, b.pos.x + nx * push))
          b.pos.z = Math.max(-maxBoundZ, Math.min(maxBoundZ, b.pos.z + nz * push))
          if (a.rolling && b.rolling) {
            const relVx = b.vel.x - a.vel.x
            const relVz = b.vel.z - a.vel.z
            const vn = relVx * nx + relVz * nz
            if (vn < 0) {
              const imp = -vn * 0.72
              a.vel.x -= imp * nx
              a.vel.z -= imp * nz
              b.vel.x += imp * nx
              b.vel.z += imp * nz
            }
          }
          a.mesh.position.x = a.pos.x
          a.mesh.position.z = a.pos.z
          b.mesh.position.x = b.pos.x
          b.mesh.position.z = b.pos.z
        }
      }
    }

    if (rollInProgress && !anyRolling) {
      rollInProgress = false
      if (!rollCallbackFired) {
        rollCallbackFired = true
        onRollSettled?.()
      }
    }

    // 3. Smooth hover/levitation & glowing halo for selected dice + farkle dimming
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0055)
    for (const d of dice) {
      if (d.rolling) {
        d.halo.material.opacity = 0
        continue
      }
      const targetY = d.selected ? REST_Y + 0.34 + pulse * 0.045 : REST_Y
      d.mesh.position.y += (targetY - d.mesh.position.y) * Math.min(1, dt * 12)
      const targetScale = d.selected ? 1.07 : 1.0
      const s = d.mesh.scale.x + (targetScale - d.mesh.scale.x) * Math.min(1, dt * 12)
      d.mesh.scale.setScalar(s)

      const targetHalo = d.selected ? 0.78 + pulse * 0.2 : 0
      d.halo.material.opacity += (targetHalo - d.halo.material.opacity) * Math.min(1, dt * 10)
      d.halo.position.set(d.mesh.position.x, FLOOR_Y + 0.02, d.mesh.position.z)

      const emissiveHex = d.selected ? 0x6A2A08 : (farkleTint > 0.05 ? 0x3A0804 : 0x000000)
      const emissiveInt = d.selected ? 0.24 + pulse * 0.1 : farkleTint * 0.35
      for (const m of d.mats) {
        m.emissive.setHex(emissiveHex)
        m.emissiveIntensity = emissiveInt
      }
    }

    // 4. Farkle crimson spotlight dip & camera micro-shake
    if (farkleTint > 0) {
      farkleTint = Math.max(0, farkleTint - dt * 0.7)
      spot.color.setRGB(1, 0.95 - farkleTint * 0.55, 0.86 - farkleTint * 0.62)
    } else {
      spot.color.set('#FFF2DB')
    }

    if (cameraShake > 0) {
      cameraShake = Math.max(0, cameraShake - dt * 1.4)
      const mag = cameraShake * 0.18
      camera.position.set(
        baseCamPos.x + (Math.random() - 0.5) * mag,
        baseCamPos.y + (Math.random() - 0.5) * mag * 0.5,
        baseCamPos.z + (Math.random() - 0.5) * mag,
      )
    } else {
      camera.position.lerp(baseCamPos, Math.min(1, dt * 10))
    }

    // 5. Update 3D sparks (Hot Dice / Bank celebration)
    if (sparkActive) {
      let alive = 0
      for (let i = 0; i < SPARK_COUNT; i += 1) {
        if (sparkLife[i] <= 0) continue
        sparkLife[i] -= dt
        if (sparkLife[i] > 0) alive += 1
        sparkVel[i].y -= 9.8 * dt
        sparkPos[i * 3] += sparkVel[i].x * dt
        sparkPos[i * 3 + 1] = Math.max(0.05, sparkPos[i * 3 + 1] + sparkVel[i].y * dt)
        sparkPos[i * 3 + 2] += sparkVel[i].z * dt
      }
      sparkGeo.attributes.position.needsUpdate = true
      if (alive === 0) {
        sparkActive = false
        sparkMat.opacity = 0
      } else {
        sparkMat.opacity = Math.min(0.95, alive / (SPARK_COUNT * 0.45))
      }
    }

    renderer.render(scene, camera)
  }

  rafId = requestAnimationFrame(step)

  return {
    resize,
    showIdleDice,
    rollToFaces,
    syncFacesStatic,
    setSelectedIndices,
    triggerMoment,
    pickDieAtClientPoint,
    dispose() {
      disposed = true
      cancelAnimationFrame(rafId)
      clearDice()
      dieGeo.dispose()
      floorGeo.dispose()
      wallLongGeo.dispose()
      wallShortGeo.dispose()
      cornerGeo.dispose()
      haloGeo.dispose()
      sparkGeo.dispose()
      sparkMat.dispose()
      feltTex.dispose()
      walnutTex.dispose()
      haloTex.dispose()
      feltMat.dispose()
      walnutMat.dispose()
      brassMat.dispose()
      for (const m of baseMaterials) {
        m.map?.dispose()
        m.bumpMap?.dispose()
        m.dispose()
      }
      renderer.dispose()
    },
  }
}
