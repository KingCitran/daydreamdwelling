import { useMemo, useState, useRef, useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { ITEM_CATALOGUE } from '../data/items'
import { getTexture, TEXTURE_ROUGHNESS, PAINT_FINISH_ROUGHNESS, onTextureReady } from './textures'

import { WALL_T } from '../utils/buildingConstants'

// How many feet one texture tile covers on a wall
const WALL_TEX_SCALE = {
  wood: 5, woodDark: 5, shiplap: 5,
  brick: 6, brickOld: 6, brickWhite: 6, brickBrown: 6, brickTan: 6,
  tile: 4, carpet: 6, carpetFine: 6,
  concrete: 8, marble: 6, stone: 6,
  plaster: 8, drywall: 10,
}

// Remap boxGeometry UVs to world-space so textures tile at consistent
// real-world scale regardless of wall piece dimensions. Without this,
// a narrow piece beside a door squishes the texture horizontally.
function remapBoxUVs(geom, uw, ph, uCen, yCen, axis, texScale) {
  const uv = geom.attributes.uv
  const pos = geom.attributes.position
  // BoxGeometry has 24 verts (4 per face × 6 faces).
  // We remap ALL faces so every visible angle looks correct.
  for (let i = 0; i < uv.count; i++) {
    const lx = pos.getX(i)
    const ly = pos.getY(i)
    const lz = pos.getZ(i)
    if (axis === 'z') {
      // Wall runs along X axis. U = x position, V = y position.
      uv.setXY(i, (uCen + lx) / texScale, (yCen + ly) / texScale)
    } else {
      // Wall runs along Z axis. U = z position, V = y position.
      uv.setXY(i, (uCen + lz) / texScale, (yCen + ly) / texScale)
    }
  }
  uv.needsUpdate = true
  return geom
}

const DIRECTIONS = [
  { dc:  0, dr: -1, normal: [0, 0,  1], axis: 'z' }, // -Z edge of cell
  { dc:  0, dr:  1, normal: [0, 0, -1], axis: 'z' }, // +Z edge
  { dc: -1, dr:  0, normal: [1, 0,  0], axis: 'x' }, // -X edge
  { dc:  1, dr:  0, normal: [-1, 0,  0], axis: 'x' }, // +X edge
]

const VISIBLE_NORMALS = [
  [[0, 0,  1], [ 1, 0, 0]], // q0  0°
  [[0, 0,  1], [-1, 0, 0]], // q1 90°
  [[0, 0, -1], [-1, 0, 0]], // q2 180°
  [[0, 0, -1], [ 1, 0, 0]], // q3 270°
]

function getQuadrant(ry) {
  const r = ((ry % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return Math.floor((r + Math.PI / 4) / (Math.PI / 2)) % 4
}

function normalMatches(n, visibles) {
  return visibles.some(v => v[0] === n[0] && v[2] === n[2])
}

// Compass → direction offset lookup for internal walls
const COMPASS_DIR = { N: { dc: 0, dr: -1 }, S: { dc: 0, dr: 1 }, W: { dc: -1, dr: 0 }, E: { dc: 1, dr: 0 } }

function buildWalls(cells, gridW, gridD, internalWalls, cutawayNormals, curveWalls) {
  const walls = []
  const seen = new Set()  // deduplicate (e.g., "3,4:E" and "4,4:W" are the same wall)

  // Boundary walls — where a cell exists but its neighbor doesn't
  for (const key of cells) {
    const [col, row] = key.split(',').map(Number)
    for (const { dc, dr, normal, axis } of DIRECTIONS) {
      if (!cells.has(`${col + dc},${row + dr}`)) {
        // Skip segments that fall on a mathematical curve — those render as smooth geometry
        if (isOnCurve(col, row, dc, dr, curveWalls)) continue
        // Cutaway: skip boundary walls facing the camera
        if (cutawayNormals?.some(n => n[0] === normal[0] && n[1] === normal[1] && n[2] === normal[2])) continue
        const cx = (col + 0.5) - gridW / 2
        const cz = (row + 0.5) - gridD / 2
        const wallId = `${key}:${dc},${dr}`
        walls.push({ id: wallId, x: cx + dc * 0.5, z: cz + dr * 0.5, normal, axis })
        seen.add(wallId)
      }
    }
  }

  // Internal walls — between two cells that both exist
  if (internalWalls) {
    for (const edgeKey of internalWalls) {
      const sepIdx = edgeKey.lastIndexOf(':')
      if (sepIdx === -1) continue
      const cellKey = edgeKey.slice(0, sepIdx)
      const compass = edgeKey.slice(sepIdx + 1)
      const cd = COMPASS_DIR[compass]
      if (!cd || !cells.has(cellKey)) continue
      const [col, row] = cellKey.split(',').map(Number)
      const dir = DIRECTIONS.find(d => d.dc === cd.dc && d.dr === cd.dr)
      if (!dir) continue
      // Deduplicate: check if the opposite side was already added
      const neighborKey = `${col + cd.dc},${row + cd.dr}`
      const oppCompass = compass === 'N' ? 'S' : compass === 'S' ? 'N' : compass === 'W' ? 'E' : 'W'
      const altKey = `${neighborKey}:${oppCompass}`
      if (seen.has(`${cellKey}:${cd.dc},${cd.dr}`) || seen.has(altKey)) continue

      const cx = (col + 0.5) - gridW / 2
      const cz = (row + 0.5) - gridD / 2
      const wallId = `${cellKey}:internal:${compass}`
      walls.push({ id: wallId, x: cx + cd.dc * 0.5, z: cz + cd.dr * 0.5, normal: dir.normal, axis: dir.axis })
      seen.add(edgeKey)
    }
  }

  return walls
}

// ── Hole detection and wall splitting ───────────────────────────────
function findHoles(items, x, z, normal, axis, gridW, gridD, wallHeight, doorOpenings) {
  const holes = []
  const segW = 1 + WALL_T
  const uCenter = axis === 'z' ? x : z
  const nMap = { N: [0,0,1], S: [0,0,-1], W: [1,0,0], E: [-1,0,0] }

  // ── Windows (item-based, uses wallAnchor for face matching) ──────
  for (const it of items) {
    if (!it.wall) continue
    const def = ITEM_CATALOGUE[it.typeKey]
    if (!def?.window) continue  // only windows here; doors handled via doorOpenings
    if (it.wallAnchor === undefined || it.wallAnchor === null) continue

    const isNS = it.wall === 'N' || it.wall === 'S'
    if (axis === 'z' && !isNS) continue
    if (axis === 'x' && isNS) continue

    const en = nMap[it.wall]
    if (en[0] !== normal[0] || en[2] !== normal[2]) continue

    let expectedFacePos
    if (it.wall === 'N') expectedFacePos = it.wallAnchor - gridD / 2
    else if (it.wall === 'S') expectedFacePos = it.wallAnchor + 1 - gridD / 2
    else if (it.wall === 'W') expectedFacePos = it.wallAnchor - gridW / 2
    else /* E */              expectedFacePos = it.wallAnchor + 1 - gridW / 2

    const segFacePos = axis === 'z' ? z : x
    if (Math.abs(segFacePos - expectedFacePos) > 0.05) continue

    const size = def.sizes?.[it.sizeIndex ?? 0] ?? def.sizes?.[0]
    if (!size) continue
    const fw = it.customW ?? size.footprint[0]
    const fh = it.customH ?? size.height
    const wCenter = isNS ? (it.wallU - gridW / 2) : (it.wallU - gridD / 2)
    const uLo = uCenter - segW / 2
    const uHi = uCenter + segW / 2
    const wLo = wCenter - fw / 2
    const wHi = wCenter + fw / 2
    if (wLo >= uHi || wHi <= uLo) continue

    const wh = it.wallH ?? (wallHeight * 0.5)
    const yLo = Math.max(0, wh - fh / 2)
    const yHi = Math.min(wallHeight, wh + fh / 2)
    holes.push({ uLo: Math.max(uLo, wLo), uHi: Math.min(uHi, wHi), yLo, yHi })
  }

  // ── Doors — doorOpenings is the single source of truth ───────────
  if (doorOpenings) {
    for (const dk of doorOpenings) {
      const sep = dk.lastIndexOf(':')
      const [dc, dr] = dk.slice(0, sep).split(',').map(Number)
      const dir = dk.slice(sep + 1)
      const isNS = dir === 'N' || dir === 'S'
      if (axis === 'z' && !isNS) continue
      if (axis === 'x' && isNS) continue
      const en = nMap[dir]
      if (en[0] !== normal[0] || en[2] !== normal[2]) continue

      // Face position from key coordinates
      let eFace
      if (dir === 'N') eFace = dr - gridD / 2
      else if (dir === 'S') eFace = dr + 1 - gridD / 2
      else if (dir === 'W') eFace = dc - gridW / 2
      else /* E */           eFace = dc + 1 - gridW / 2
      const segFP = axis === 'z' ? z : x
      if (Math.abs(segFP - eFace) > 0.05) continue

      // Look up the matching door item to get the actual size
      const wallU = isNS ? dc + 0.5 : dr + 0.5
      let fw = 2.67, fh = 6.67
      let bestDist = 0.6
      for (const it of items) {
        if (!it.wall || it.wall !== dir) continue
        const def = ITEM_CATALOGUE[it.typeKey]
        if (!def?.door) continue
        const dist = Math.abs(it.wallU - wallU)
        if (dist < bestDist) {
          bestDist = dist
          const size = def.sizes?.[it.sizeIndex ?? 0] ?? def.sizes?.[0]
          if (size) { fw = it.customW ?? size.footprint[0]; fh = it.customH ?? size.height }
        }
      }

      const wCtr = isNS ? (wallU - gridW / 2) : (wallU - gridD / 2)
      const uLo = uCenter - segW / 2
      const uHi = uCenter + segW / 2
      const wLo = wCtr - fw / 2, wHi = wCtr + fw / 2
      if (wLo >= uHi || wHi <= uLo) continue

      holes.push({ uLo: Math.max(uLo, wLo), uHi: Math.min(uHi, wHi), yLo: 0, yHi: fh })
    }
  }

  return holes
}

function computeWallPieces(uLo, uHi, wallHeight, holes) {
  if (!holes.length) return [{ uL: uLo, uR: uHi, yL: 0, yH: wallHeight }]
  const sorted = holes.slice().sort((a, b) => a.uLo - b.uLo)
  const pieces = []
  let prevU = uLo
  for (const h of sorted) {
    const hL = Math.max(uLo, h.uLo)
    const hR = Math.min(uHi, h.uHi)
    if (hL > prevU) pieces.push({ uL: prevU, uR: hL, yL: 0, yH: wallHeight })
    if (h.yLo > 0.01) pieces.push({ uL: hL, uR: hR, yL: 0, yH: h.yLo })
    if (h.yHi < wallHeight - 0.01) pieces.push({ uL: hL, uR: hR, yL: h.yHi, yH: wallHeight })
    prevU = hR
  }
  if (prevU < uHi) pieces.push({ uL: prevU, uR: uHi, yL: 0, yH: wallHeight })
  return pieces.filter(p => p.uR - p.uL > 0.001 && p.yH - p.yL > 0.001)
}

function lightenHex(hex, amt) {
  const n = parseInt((hex || '#d8d0c6').replace('#', ''), 16)
  const r = Math.min(255, (n >> 16) + amt)
  const g = Math.min(255, ((n >> 8) & 0xff) + amt)
  const b = Math.min(255, (n & 0xff) + amt)
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')
}

// ── Wall grid using LineSegments placed directly in 3D space ───────
// Draws grid lines only within the supplied piece bounds [uLo,uHi]×[yLo,yHi]
// so the grid shows on every solid wall piece, including pieces beside/above doors.
// Global integer indices keep section lines (every SEC_N steps) visually consistent
// across adjacent pieces that share the same wall segment.
function WallGrid({ x, z, normal, axis, wallHeight, uLo, uHi, yLo, yHi }) {
  const { cellGeo, secGeo } = useMemo(() => {
    // Height lines: 1 ft steps for tall walls, 0.5 ft for short
    const STEP_Y = wallHeight > 5 ? 1.0 : 0.5
    // Width lines: always 0.5 ft so cell edges are always shown
    const STEP_U = 0.5
    // Every 2 steps = "section" (brighter)
    const SEC_N  = 2

    const gx = x + normal[0] * (WALL_T / 2 + 0.015)
    const gz = z + normal[2] * (WALL_T / 2 + 0.015)

    const cell = [], sec = []
    const push = (arr, ax, ay, az, bx, by, bz) => arr.push(ax, ay, az, bx, by, bz)

    // Use global indices so section lines stay consistent across pieces
    const iYStart = Math.ceil(yLo / STEP_Y)
    const iYEnd   = Math.floor(yHi / STEP_Y + 0.001)
    const iUStart = Math.ceil(uLo / STEP_U)
    const iUEnd   = Math.floor(uHi / STEP_U + 0.001)

    if (axis === 'z') {
      for (let i = iYStart; i <= iYEnd; i++) {
        const y = i * STEP_Y
        push(i % SEC_N === 0 ? sec : cell, uLo, y, gz, uHi, y, gz)
      }
      for (let i = iUStart; i <= iUEnd; i++) {
        const xi = i * STEP_U
        push(i % SEC_N === 0 ? sec : cell, xi, yLo, gz, xi, yHi, gz)
      }
    } else {
      for (let i = iYStart; i <= iYEnd; i++) {
        const y = i * STEP_Y
        push(i % SEC_N === 0 ? sec : cell, gx, y, uLo, gx, y, uHi)
      }
      for (let i = iUStart; i <= iUEnd; i++) {
        const zi = i * STEP_U
        push(i % SEC_N === 0 ? sec : cell, gx, yLo, zi, gx, yHi, zi)
      }
    }

    return { cellGeo: new Float32Array(cell), secGeo: new Float32Array(sec) }
  }, [x, z, normal, axis, wallHeight, uLo, uHi, yLo, yHi])

  return (
    <>
      <lineSegments>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" array={cellGeo} count={cellGeo.length / 3} itemSize={3} />
        </bufferGeometry>
        <lineBasicMaterial color="#7878aa" transparent opacity={0.35} />
      </lineSegments>
      <lineSegments>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" array={secGeo} count={secGeo.length / 3} itemSize={3} />
        </bufferGeometry>
        <lineBasicMaterial color="#9898cc" transparent opacity={0.55} />
      </lineSegments>
    </>
  )
}

// ── Curved wall rendering ─────────────────────────────────────────
// Checks if a boundary wall segment at (col, row, dir) falls on a known curve.
// Returns true if the segment midpoint is within 0.7 of the curve boundary.
function isOnCurve(col, row, dc, dr, curveWalls) {
  if (!curveWalls?.length) return false
  // Check if this cell is inside ANY curve — if so, all its boundary edges are handled by the curve
  const cellCx = col + 0.5, cellCy = row + 0.5
  for (const curve of curveWalls) {
    if (curve.type === 'circle') {
      const dist = Math.sqrt((cellCx - curve.cx) ** 2 + (cellCy - curve.cy) ** 2)
      if (dist <= curve.radius + 0.5) return true  // cell is inside the circle
    }
    if (curve.type === 'line') {
      const mx = col + 0.5 + dc * 0.5, my = row + 0.5 + dr * 0.5
      const { x1, y1, x2, y2 } = curve
      const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy
      if (len2 === 0) continue
      const t = Math.max(0, Math.min(1, ((mx - x1) * dx + (my - y1) * dy) / len2))
      const d = Math.sqrt((mx - x1 - t * dx) ** 2 + (my - y1 - t * dy) ** 2)
      if (d < 1.2) return true
    }
  }
  return false
}

// Renders a smooth curved wall from a curve definition
// Uses a clipping plane to hide the front-facing portion (like box wall cutaway)
function CurvedWall({ curve, gridW, gridD, wallHeight, wallColor, wallTexture, wallFinish, texVer, currentRotationRef }) {
  // Clipping plane + end caps — all updated in one useFrame to stay in sync
  const clipPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), [])
  const matRef = useRef()
  const meshRef = useRef()
  const cap1Ref = useRef()
  const cap2Ref = useRef()
  const _tmp = useMemo(() => ({
    dir: new THREE.Vector3(), center: new THREE.Vector3(), inv: new THREE.Matrix4()
  }), [])

  useFrame(({ camera }) => {
    if (curve.type !== 'circle' || !meshRef.current) return
    const cx = curve.cx - gridW / 2, cz = curve.cy - gridD / 2
    // Camera look direction projected to XZ
    camera.getWorldDirection(_tmp.dir)
    _tmp.dir.y = 0
    if (_tmp.dir.lengthSq() < 0.001) return
    _tmp.dir.normalize()
    // Circle center in world space
    _tmp.center.set(cx, 0, cz)
    meshRef.current.localToWorld(_tmp.center)
    // Set clip plane in world space
    const d = _tmp.dir.dot(_tmp.center)
    clipPlane.set(_tmp.dir, -d)

    // Compute cap positions in LOCAL space
    // Get camera direction in local space by applying inverse world matrix
    if (cap1Ref.current && cap2Ref.current) {
      _tmp.inv.copy(meshRef.current.matrixWorld).invert()
      const localDir = _tmp.dir.clone().transformDirection(_tmp.inv)
      // Tangent = perpendicular to local camera direction in XZ (where clip plane intersects circle)
      const tx = -localDir.z, tz = localDir.x
      const r = curve.radius
      // Position caps at the two intersection points
      cap1Ref.current.position.set(cx + r * tx, wallHeight / 2, cz + r * tz)
      cap2Ref.current.position.set(cx - r * tx, wallHeight / 2, cz - r * tz)
      // Face caps toward the camera (perpendicular to the clip plane)
      const faceAngle = Math.atan2(localDir.x, localDir.z)
      cap1Ref.current.rotation.set(0, faceAngle, 0)
      cap2Ref.current.rotation.set(0, faceAngle, 0)
    }
  })
  // Separate top cap geometry (annulus) — flat normals pointing up
  const topCapGeo = useMemo(() => {
    if (curve.type !== 'circle') return null
    const segments = Math.max(48, Math.round(curve.radius * 8))
    const rInner = curve.radius - WALL_T / 2
    const rOuter = curve.radius + WALL_T / 2
    const geo = new THREE.RingGeometry(rInner, rOuter, segments)
    geo.rotateX(-Math.PI / 2)
    return geo
  }, [curve])

  const geometry = useMemo(() => {
    if (curve.type === 'circle') {
      // Ring wall: inner + outer cylinder surfaces only (caps are separate meshes)
      const segments = Math.max(48, Math.round(curve.radius * 8))
      const rInner = curve.radius - WALL_T / 2
      const rOuter = curve.radius + WALL_T / 2
      const cx = curve.cx - gridW / 2
      const cz = curve.cy - gridD / 2
      const yBot = -0.02  // extend slightly below floor to prevent gap
      const h = wallHeight

      const verts = [], normals = [], uvs = [], indices = []
      let vi = 0

      for (let i = 0; i <= segments; i++) {
        const t = i / segments
        const angle = t * Math.PI * 2
        const cos = Math.cos(angle), sin = Math.sin(angle)
        const xIn = cx + rInner * cos, zIn = cz + rInner * sin
        const xOut = cx + rOuter * cos, zOut = cz + rOuter * sin
        const arcLen = t * rOuter * Math.PI * 2
        const texScale = 5

        // 4 verts per step: inner-bottom, inner-top, outer-bottom, outer-top
        verts.push(xIn, yBot, zIn,  xIn, h, zIn,  xOut, yBot, zOut,  xOut, h, zOut)
        normals.push(-cos, 0, -sin,  -cos, 0, -sin,  cos, 0, sin,  cos, 0, sin)
        uvs.push(arcLen / texScale, 0,  arcLen / texScale, h / texScale,
                 arcLen / texScale, 0,  arcLen / texScale, h / texScale)

        if (i < segments) {
          const b = vi
          // Outer face
          indices.push(b+2, b+3, b+6,  b+6, b+3, b+7)
          // Inner face
          indices.push(b+0, b+4, b+1,  b+1, b+4, b+5)
        }
        vi += 4
      }

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
      geo.setIndex(indices)
      return geo
    }
    if (curve.type === 'line') {
      // Angled straight wall — single rotated box
      const x1w = curve.x1 - gridW / 2, y1w = curve.y1 - gridD / 2
      const x2w = curve.x2 - gridW / 2, y2w = curve.y2 - gridD / 2
      const len = Math.sqrt((x2w - x1w) ** 2 + (y2w - y1w) ** 2)
      if (len < 0.01) return null
      return new THREE.BoxGeometry(len, wallHeight, WALL_T)
    }
    return null
  }, [curve, gridW, gridD, wallHeight])

  if (!geometry) return null

  const pbr = getTexture(wallTexture, wallColor || '#d8d0c6')
  const rough = TEXTURE_ROUGHNESS[wallTexture] ?? 0.88
  const clipArray = useMemo(() => curve.type === 'circle' ? [clipPlane] : [], [curve.type, clipPlane])
  const noRaycast = useMemo(() => () => null, [])

  if (curve.type === 'line') {
    const x1w = curve.x1 - gridW / 2, y1w = curve.y1 - gridD / 2
    const x2w = curve.x2 - gridW / 2, y2w = curve.y2 - gridD / 2
    const mx = (x1w + x2w) / 2, mz = (y1w + y2w) / 2
    const angle = Math.atan2(y2w - y1w, x2w - x1w)
    return (
      <mesh position={[mx, wallHeight / 2, mz]} rotation={[0, -angle, 0]} geometry={geometry} receiveShadow raycast={noRaycast}>
        <meshStandardMaterial key={`cw_${texVer}`} color={wallColor || '#d8d0c6'} map={pbr?.map} normalMap={pbr?.normalMap} roughness={rough} side={THREE.DoubleSide} />
      </mesh>
    )
  }

  // Cap geometry: matches wall thickness exactly
  const capGeo = useMemo(() => new THREE.BoxGeometry(WALL_T, wallHeight, 0.04), [wallHeight])
  // Slightly darker color for the cut face — architectural cross-section look
  const capColor = useMemo(() => {
    const c = wallColor || '#d8d0c6'
    const n = parseInt(c.replace('#', ''), 16)
    const r = Math.max(0, (n >> 16) - 20)
    const g = Math.max(0, ((n >> 8) & 0xff) - 20)
    const b = Math.max(0, (n & 0xff) - 20)
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')
  }, [wallColor])

  return (
    <group>
      <mesh ref={meshRef} geometry={geometry} receiveShadow raycast={noRaycast}>
        <meshStandardMaterial
          ref={matRef}
          key={`cw_${texVer}`}
          color={wallColor || '#d8d0c6'}
          map={pbr?.map} normalMap={pbr?.normalMap}
          roughness={rough} side={THREE.DoubleSide}
          clippingPlanes={clipArray}
        />
      </mesh>
      {/* Top cap — flat annulus with its own upward normals */}
      {topCapGeo && (
        <mesh
          geometry={topCapGeo}
          position={[curve.cx - gridW / 2, wallHeight, curve.cy - gridD / 2]}
          receiveShadow raycast={noRaycast}
        >
          <meshStandardMaterial
            key={`cw_top_${texVer}`}
            color={wallColor || '#d8d0c6'}
            roughness={rough}
            clippingPlanes={clipArray}
          />
        </mesh>
      )}
      {/* End caps — architectural cutaway cross-section at clip edges */}
      <mesh ref={cap1Ref} geometry={capGeo} raycast={noRaycast}>
        <meshStandardMaterial color={capColor} roughness={0.95} />
      </mesh>
      <mesh ref={cap2Ref} geometry={capGeo} raycast={noRaycast}>
        <meshStandardMaterial color={capColor} roughness={0.95} />
      </mesh>
    </group>
  )
}

export default function Walls({ cells, gridW, gridD, wallHeight, wallColor, wallTexture, wallFinish, wallOverrides, currentRotationRef, showGrid, items, paintMode, onClickWall, internalWalls, doorOpenings, curveWalls, cutawayNormals }) {
  const walls = useMemo(
    () => buildWalls(cells, gridW, gridD, internalWalls, cutawayNormals, curveWalls),
    [cells, gridW, gridD, internalWalls, cutawayNormals, curveWalls]
  )

  // Force material recreation when async texture images finish loading.
  // R3F skips material updates when the map prop is the same object reference,
  // even if the texture's image data has loaded. Keying the material on texVer
  // forces R3F to create a fresh material that picks up the loaded image.
  const [texVer, setTexVer] = useState(0)
  useEffect(() => onTextureReady(() => setTexVer(v => v + 1)), [])

  const [quadrant, setQuadrant] = useState(0)
  const prevQ = useRef(0)

  useFrame(() => {
    if (!currentRotationRef) return
    const q = getQuadrant(currentRotationRef.current)
    if (q !== prevQ.current) {
      prevQ.current = q
      setQuadrant(q)
    }
  })

  const visibles = VISIBLE_NORMALS[quadrant]

  // Memoize the global wall PBR set once — not per face
  const globalPBR = useMemo(
    () => getTexture(wallTexture, wallColor || '#d8d0c6'),
    [wallTexture, wallColor]
  )
  const globalRough = wallFinish
    ? (PAINT_FINISH_ROUGHNESS[wallFinish] ?? 0.88)
    : (TEXTURE_ROUGHNESS[wallTexture] ?? 0.88)
  const globalBase = wallColor || '#d8d0c6'

  return (
    <group>
      {walls.map(({ id, x, z, normal, axis }) => {
        const w         = axis === 'z' ? 1 + WALL_T : WALL_T
        const d         = axis === 'z' ? WALL_T     : 1 + WALL_T

        // Per-face override or global default (most faces use global — fast path)
        const ov = wallOverrides?.get?.(id)
        let pbr, faceRough, faceColor, faceFinish
        if (ov) {
          faceColor = ov.color ?? globalBase
          const faceTexType = ov.texture ?? wallTexture ?? 'flat'
          faceFinish = ov.finish ?? wallFinish
          pbr = getTexture(faceTexType, faceColor)
          faceRough = faceFinish
            ? (PAINT_FINISH_ROUGHNESS[faceFinish] ?? 0.88)
            : (TEXTURE_ROUGHNESS[faceTexType] ?? 0.88)
        } else {
          faceColor = globalBase
          pbr = globalPBR
          faceRough = globalRough
          faceFinish = wallFinish
        }
        const color = normal[0] !== 0 ? faceColor : lightenHex(faceColor, 14)
        const faceTexType = ov?.texture ?? wallTexture ?? 'flat'
        const texScale = WALL_TEX_SCALE[faceTexType] ?? 3
        const isInternal = id.includes(':internal:')
        const isVisible = isInternal || normalMatches(normal, visibles)

        const segW2   = 1 + WALL_T
        const uCtr    = axis === 'z' ? x : z
        const uLo2    = uCtr - segW2 / 2
        const uHi2    = uCtr + segW2 / 2
        const holes   = findHoles(items ?? [], x, z, normal, axis, gridW, gridD, wallHeight, doorOpenings)
        const pieces  = computeWallPieces(uLo2, uHi2, wallHeight, holes)

        return (
          <group key={id}>
            {pieces.map((p, pi) => {
              const uw   = p.uR - p.uL
              const ph   = p.yH - p.yL
              const uCen = (p.uL + p.uR) / 2
              const yCen = (p.yL + p.yH) / 2
              const pos  = axis === 'z' ? [uCen, yCen, z] : [x, yCen, uCen]
              const args = axis === 'z' ? [uw, ph, WALL_T] : [WALL_T, ph, uw]
              // Create box with world-space UVs for consistent texture tiling
              const boxGeom = new THREE.BoxGeometry(...args)
              if (pbr) remapBoxUVs(boxGeom, uw, ph, uCen, yCen, axis, texScale)
              return (
                <mesh key={pi} position={pos} visible={isVisible} castShadow receiveShadow
                  onClick={paintMode ? (e) => { e.stopPropagation(); onClickWall?.(id) } : undefined}
                  geometry={boxGeom}
                >
                  <meshStandardMaterial
                    key={`wall_mat_${texVer}`}
                    color={color}
                    map={pbr?.map || undefined}
                    normalMap={pbr?.normalMap || undefined}
                    roughnessMap={pbr?.roughnessMap || undefined}
                    roughness={pbr?.roughnessMap ? 1.0 : faceRough}
                    metalness={faceFinish === 'highGloss' ? 0.05 : 0}
                  />
                </mesh>
              )
            })}
            {showGrid && isVisible && pieces.map((p) =>
              // Skip grid on strips above holes (door/window transoms) — they look like floating pieces
              p.yL < 0.01 && (
                <WallGrid
                  key={`grid_${p.uL.toFixed(2)}_${p.uR.toFixed(2)}_${p.yL.toFixed(2)}_${p.yH.toFixed(2)}`}
                  x={x} z={z} normal={normal} axis={axis} wallHeight={wallHeight}
                  uLo={p.uL} uHi={p.uR} yLo={p.yL} yHi={p.yH}
                />
              )
            )}
          </group>
        )
      })}
      {/* Smooth curved walls — replace jagged cell boundaries with smooth geometry */}
      {curveWalls?.map((curve) => (
        <CurvedWall
          key={curve.id || `curve_${curve.type}_${curve.cx ?? curve.x1}_${curve.cy ?? curve.y1}`}
          curve={curve}
          gridW={gridW} gridD={gridD}
          wallHeight={wallHeight}
          wallColor={wallColor} wallTexture={wallTexture} wallFinish={wallFinish}
          texVer={texVer}
          currentRotationRef={currentRotationRef}
        />
      ))}
    </group>
  )
}
