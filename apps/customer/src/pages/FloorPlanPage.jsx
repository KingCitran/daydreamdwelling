// FloorPlanPage — full-screen 2D floor plan editor.
// Tools: Floor Shape, Walls, Doors, Stairs, Room Labels.
// Zoom/pan, floor switcher, ghost floor below.
import { useRef, useEffect, useState, useCallback, useMemo } from 'react'
import { exportFloorPlanPNG } from '../utils/exportFloorPlan'
import { BUILDING_TEMPLATES } from '../data/buildingTemplates'
import { formatDim, parseDimInput } from '../utils/buildingConstants'

// Is rotation effectively sideways? Handles any angle, not just exact 90/270
function isRotatedSideways(rotation) {
  const r = ((rotation ?? 0) % 360 + 360) % 360
  return (r > 45 && r < 135) || (r > 225 && r < 315)
}

// Get effective width/depth for an item accounting for rotation
function getItemFootprint(it, catalogue) {
  if (it.stairs) {
    const sw = it.stairW ?? 3, sd = it.stairD ?? 10
    const rot = isRotatedSideways(it.rotation)
    return [rot ? sd : sw, rot ? sw : sd]
  }
  const def = (catalogue ?? {})[it.typeKey]
  const size = def?.sizes?.[it.sizeIndex ?? 0] ?? def?.sizes?.[0]
  const [fw, fd] = size?.footprint ?? [1, 1]
  const rot = isRotatedSideways(it.rotation)
  return [rot ? fd : fw, rot ? fw : fd]
}

const TOOLS = [
  { id: 'shape',  label: 'Floor Shape',  icon: '▦', desc: 'Drag rectangles to add/remove floor area', group: 'structure', primary: true },
  { id: 'walls',  label: 'Walls',        icon: '┼', desc: 'Click edges between cells to draw walls', group: 'structure', primary: true },
  { id: 'door',   label: 'Openings',     icon: '▯', desc: 'Click a wall for a doorway — works on interior and exterior walls', group: 'structure', primary: true },
  { id: 'stairs', label: 'Stairs',       icon: '⟋', desc: 'Click a cell to mark stair connection', group: 'stairs', primary: true },
  { id: 'pen',    label: 'Pen Tool',     icon: '✎', desc: 'Click to place points — close the shape to create a room', group: 'structure', primary: true },
  { id: 'resize', label: 'Move Wall',    icon: '↔', desc: 'Drag a wall edge to resize rooms', group: 'structure' },
  { id: 'addroom',label: 'Add Room',     icon: '⊞', desc: 'Drag a rectangle to add a walled room', group: 'structure' },
  { id: 'label',  label: 'Room Names',   icon: 'Aa', desc: 'Click a room area to name it', group: 'rooms' },
  { id: 'copy',   label: 'Copy Room',    icon: '⊟', desc: 'Click a room to copy, then click to paste', group: 'rooms' },
]

// Floor shape stamps — non-rectangular room shapes
const SHAPE_STAMPS = [
  { id: 'circle',  label: 'Circle',  icon: '○' },
  { id: 'lshape',  label: 'L-Shape', icon: '⌐' },
  { id: 'tshape',  label: 'T-Shape', icon: '⊤' },
  { id: 'hexagon', label: 'Hexagon', icon: '⬡' },
  { id: 'pointed', label: 'Pointed', icon: '△' },
]

function generateShapeCells(shapeId, centerC, centerR, size = 6) {
  const cells = []
  const curves = []  // curve definitions for smooth 3D rendering
  const half = Math.floor(size / 2)
  if (shapeId === 'circle') {
    for (let c = -half; c <= half; c++)
      for (let r = -half; r <= half; r++)
        if (c * c + r * r <= half * half) cells.push([centerC + c, centerR + r])
    // Store mathematical circle for smooth wall rendering
    curves.push({ type: 'circle', cx: centerC, cy: centerR, radius: half + 0.5 })
  } else if (shapeId === 'lshape') {
    // Vertical bar
    for (let r = 0; r < size; r++) for (let c = 0; c < Math.ceil(size / 2); c++) cells.push([centerC + c, centerR + r])
    // Horizontal bar at bottom
    for (let c = Math.ceil(size / 2); c < size; c++) for (let r = Math.floor(size / 2); r < size; r++) cells.push([centerC + c, centerR + r])
  } else if (shapeId === 'tshape') {
    // Top bar
    for (let c = 0; c < size; c++) for (let r = 0; r < Math.ceil(size / 3); r++) cells.push([centerC + c, centerR + r])
    // Vertical stem
    const stemW = Math.ceil(size / 3), stemStart = Math.floor((size - stemW) / 2)
    for (let c = stemStart; c < stemStart + stemW; c++) for (let r = Math.ceil(size / 3); r < size; r++) cells.push([centerC + c, centerR + r])
  } else if (shapeId === 'hexagon') {
    for (let r = -half; r <= half; r++) {
      const indent = Math.floor(Math.abs(r) / 2)
      for (let c = -half + indent; c <= half - indent; c++) cells.push([centerC + c, centerR + r])
    }
    // Store 6 angled line segments for the hexagon edges
    const R = half + 0.5
    for (let i = 0; i < 6; i++) {
      const a1 = (Math.PI / 3) * i - Math.PI / 6
      const a2 = (Math.PI / 3) * (i + 1) - Math.PI / 6
      curves.push({
        type: 'line',
        x1: centerC + R * Math.cos(a1), y1: centerR + R * Math.sin(a1),
        x2: centerC + R * Math.cos(a2), y2: centerR + R * Math.sin(a2),
      })
    }
  } else if (shapeId === 'pointed') {
    // Triangle pointing up
    for (let r = 0; r < size; r++) {
      const w = Math.floor((r + 1) * size / size)
      const start = Math.floor((size - w * 2) / 2)
      for (let c = -w; c <= w; c++) cells.push([centerC + c, centerR + r])
    }
    // Store 3 angled line segments for the triangle edges
    const top = [centerC, centerR]
    const bl = [centerC - size, centerR + size - 1]
    const br = [centerC + size, centerR + size - 1]
    curves.push({ type: 'line', x1: top[0], y1: top[1], x2: br[0], y2: br[1] })
    curves.push({ type: 'line', x1: br[0], y1: br[1], x2: bl[0], y2: bl[1] })
    curves.push({ type: 'line', x1: bl[0], y1: bl[1], x2: top[0], y2: top[1] })
  }
  return { cells, curves }
}
const PRIMARY_TOOLS   = TOOLS.filter(t => t.primary)
const SECONDARY_TOOLS = TOOLS.filter(t => !t.primary)

// Flood-fill to detect room zones from internal walls.
// Returns [{ id: "3,4", cells: Set, seedCell: "3,4" }]
// ID = smallest cell key in the zone (stable across wall edits).
export function detectRoomZones(cells, internalWalls, doorOpenings) {
  const visited = new Set()
  const zones = []
  const hasBarrier = (col, row, dir) => {
    // Both walls AND doors block zone detection (doors are visual openings, not zone mergers)
    const key = `${col},${row}:${dir}`
    if (internalWalls?.has(key) || doorOpenings?.has(key)) return true
    const opp = { N: 'S', S: 'N', W: 'E', E: 'W' }
    const nc = dir === 'W' ? col-1 : dir === 'E' ? col+1 : col
    const nr = dir === 'N' ? row-1 : dir === 'S' ? row+1 : row
    const altKey = `${nc},${nr}:${opp[dir]}`
    return internalWalls?.has(altKey) || doorOpenings?.has(altKey)
  }

  // Sort cells for deterministic order
  const sortedCells = [...cells].sort()

  for (const key of sortedCells) {
    if (visited.has(key)) continue
    const zoneCells = new Set()
    const queue = [key]
    while (queue.length > 0) {
      const cur = queue.pop()
      if (visited.has(cur) || !cells.has(cur)) continue
      visited.add(cur)
      zoneCells.add(cur)
      const [c, r] = cur.split(',').map(Number)
      if (!hasBarrier(c, r, 'N') && cells.has(`${c},${r-1}`) && !visited.has(`${c},${r-1}`)) queue.push(`${c},${r-1}`)
      if (!hasBarrier(c, r, 'S') && cells.has(`${c},${r+1}`) && !visited.has(`${c},${r+1}`)) queue.push(`${c},${r+1}`)
      if (!hasBarrier(c, r, 'W') && cells.has(`${c-1},${r}`) && !visited.has(`${c-1},${r}`)) queue.push(`${c-1},${r}`)
      if (!hasBarrier(c, r, 'E') && cells.has(`${c+1},${r}`) && !visited.has(`${c+1},${r}`)) queue.push(`${c+1},${r}`)
    }
    if (zoneCells.size > 0) {
      // Stable ID = smallest cell key in the zone
      const sorted = [...zoneCells].sort()
      zones.push({ id: sorted[0], cells: zoneCells, seedCell: sorted[0] })
    }
  }
  return zones
}

// Assign stable colors to zones
const ZONE_COLORS = ['#3a5a8a40','#8a5a3a40','#3a8a5a40','#8a3a5a40','#5a8a3a40','#5a3a8a40','#8a8a3a40','#3a8a8a40']

export default function FloorPlanPage({
  gridW, gridD, cells, internalWalls, doorOpenings, curveWalls, items,
  onToggleCell, onToggleWall, onResizeGrid, onDone,
  onAddStairs, onRemoveStairs, onAddDoor, onRemoveDoor, onAddExteriorDoor, onSetDoorStyle, onMoveDoor,
  onAddCurveWalls,  // (curveDefs[]) => void — store curve metadata for smooth 3D walls
  onAddWallPath,    // (wallPath) => void — store pen tool path for smooth 3D walls
  onUpdateWallPath, // (pathId, newPoints) => void — update an existing wallPath's points
  wallPaths,        // [{id, points, closed}] — existing paths for editing
  onBulkAddCells,    // ([[c,r], ...]) => void — add multiple cells at once
  onBulkRemoveCells, // ([[c,r], ...]) => void — remove multiple cells + cleanup walls
  roomZoneLabels, onSetZoneLabel,
  onEditZone,
  onAddFloor,  // ('above' | 'below', count?) => void — create empty floor(s)
  onDeleteFloors, // (roomIds[]) => void — batch delete floors
  onLoadBuilding, // (buildingTemplate) => void — load a full building plan
  onPlaceTemplateItems, // (items[], baseCol, baseRow) => void — add furniture from template
  onRestoreSnapshot, // ({ cells, internalWalls, doorOpenings }) => void — undo/redo
  onMoveItem, // (id, col, row) => void — move an item
  onSelectItem, // (id) => void — select an item
  onDeleteItem, // (id) => void — delete an item
  onRotateItem, // (id, deg) => void — rotate an item
  onResizeItem, // (id, sizeIndex) => void — change item size
  selectedId,
  catalogue,
  // Multi-floor
  activeFloorLevel, floorStack, allRoomsData, onSwitchFloor,
}) {
  const canvasRef = useRef(null)
  const containerRef = useRef(null)
  const [tool, setTool] = useState(null)
  const [showMoreTools, setShowMoreTools] = useState(false)
  const [stairRotation, setStairRotation] = useState(0)
  const [hoverInfo, setHoverInfo] = useState(null)
  const rectRef = useRef(null)
  const wallDragRef = useRef(null)
  const wallDragRafRef = useRef(null) // throttle wall-drag state updates to 1/frame
  const resizeDragRef = useRef(null)
  const [wallStart, setWallStart] = useState(null) // { col, row, dir, axis } for tap-tap wall drawing
  // Copy room: { cells: Set of relative "dc,dr", walls: Set of relative edges, w, d }
  const [clipboard, setClipboard] = useState(null)
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const panStartRef = useRef(null)
  const [editingLabel, setEditingLabel] = useState(null)
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(null)
  const [draggingLabel, setDraggingLabel] = useState(null)
  const [activeShape, setActiveShape] = useState(null)
  const [shapeSize, setShapeSize] = useState(8)
  const [newFloorPrompt, setNewFloorPrompt] = useState(null)
  const [editingDimension, setEditingDimension] = useState(null)
  const [selectedDoor, setSelectedDoor] = useState(null)
  const [showMeasurements, setShowMeasurements] = useState(true)
  const [unitSystem, setUnitSystem] = useState('imperial') // 'imperial' | 'metric'
  const [deleteMode, setDeleteMode] = useState(false)
  const [deleteSelection, setDeleteSelection] = useState(new Set()) // roomIds to delete
  // Pen tool state
  const [penPoints, setPenPoints] = useState([])  // [{ x, y }, ...] — current path being drawn
  const [penHover, setPenHover] = useState(null)   // { x, y } — cursor position for preview line
  const [penMode, setPenMode] = useState('add')    // 'add' | 'subtract' | 'edit'
  const [editingPathIdx, setEditingPathIdx] = useState(null)  // index of wallPath being edited
  const [editingPointIdx, setEditingPointIdx] = useState(null) // index of point being dragged
  // Background image for tracing
  const [bgImage, setBgImage] = useState(null)  // { img: HTMLImageElement, opacity: 0.4 }
  const [bgScale, setBgScale] = useState(1)
  // Import modals
  const [showImport, setShowImport] = useState(false)
  const [dimInput, setDimInput] = useState({ name: '', w: 12, d: 10 })
  const [gridInput, setGridInput] = useState({ w: gridW, d: gridD })
  const fileInputRef = useRef(null)

  // ── Undo stack for floor plan actions ──────────────────────────────
  const undoStackRef = useRef([])
  const redoStackRef = useRef([])
  const saveUndoSnapshot = useCallback(() => {
    undoStackRef.current.push({
      cells: new Set(cells),
      internalWalls: new Set(internalWalls ?? []),
      doorOpenings: new Set(doorOpenings ?? []),
    })
    if (undoStackRef.current.length > 40) undoStackRef.current.shift()
    redoStackRef.current = []
  }, [cells, internalWalls, doorOpenings])
  const roomPlanInputRef = useRef(null)

  // Auto-detect room zones
  const roomZones = useMemo(() => detectRoomZones(cells, internalWalls, doorOpenings), [cells, internalWalls, doorOpenings])

  // Ghost floor data (floor below current) — uses allRoomsData, not floorStack
  const ghostFloorData = useMemo(() => {
    if (!allRoomsData) return null
    for (const [id, r] of Object.entries(allRoomsData)) {
      if ((r.level ?? 0) === activeFloorLevel - 1) return r
    }
    return null
  }, [allRoomsData, activeFloorLevel])

  // ESC clears clipboard; Ctrl+Z/Y undo/redo floor plan changes
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { setClipboard(null); setWallStart(null); setEditingDimension(null); setSelectedDoor(null) }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        const snap = undoStackRef.current.pop()
        if (snap) {
          redoStackRef.current.push({ cells: new Set(cells), internalWalls: new Set(internalWalls ?? []), doorOpenings: new Set(doorOpenings ?? []) })
          onRestoreSnapshot?.(snap)
        }
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault()
        const snap = redoStackRef.current.pop()
        if (snap) {
          undoStackRef.current.push({ cells: new Set(cells), internalWalls: new Set(internalWalls ?? []), doorOpenings: new Set(doorOpenings ?? []) })
          onRestoreSnapshot?.(snap)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cells, internalWalls, doorOpenings, onRestoreSnapshot])

  // Space key for pan mode
  const spaceRef = useRef(false)
  useEffect(() => {
    const down = (e) => { if (e.code === 'Space' && !e.repeat) { spaceRef.current = true; e.preventDefault() } }
    const up = (e) => { if (e.code === 'Space') spaceRef.current = false }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])
  // Pen tool keyboard: Escape=cancel, Backspace=undo point, Delete=remove point/path
  const lastDeleteRef = useRef(0)
  const selectedPathRef = useRef(null) // { pathIdx, pointIdx } for delete targeting
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (penPoints.length > 0) { setPenPoints([]); setPenHover(null) }
        else if (selectedPathRef.current) { selectedPathRef.current = null }
      }
      if (e.key === 'Backspace' && penPoints.length > 0) {
        setPenPoints(prev => prev.slice(0, -1))
      }
      if (e.key === 'Delete' && penMode === 'edit' && wallPaths?.length > 0 && selectedPathRef.current) {
        const { pathIdx, pointIdx } = selectedPathRef.current
        const now = Date.now()
        if (now - lastDeleteRef.current < 500) {
          // Double-delete: remove entire path
          const pathId = wallPaths[pathIdx]?.id
          if (pathId && onUpdateWallPath) {
            // Remove path by setting empty points (BuilderApp can filter these out)
            onUpdateWallPath(pathId, [])
          }
          selectedPathRef.current = null
          lastDeleteRef.current = 0
        } else {
          // Single delete: remove one point
          lastDeleteRef.current = now
          const path = wallPaths[pathIdx]
          if (path && path.points.length > 3 && onUpdateWallPath) {
            const newPts = path.points.filter((_, i) => i !== pointIdx)
            onUpdateWallPath(path.id, newPts)
          } else if (path && path.points.length <= 3 && onUpdateWallPath) {
            // Too few points — delete whole path
            onUpdateWallPath(path.id, [])
            selectedPathRef.current = null
          }
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [penPoints.length, penMode, wallPaths, onUpdateWallPath])

  // R key rotates stairs when stairs tool is active
  useEffect(() => {
    const onKey = (e) => {
      if (tool !== 'stairs') return
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'r' || e.key === 'R') { e.preventDefault(); setStairRotation(r => (r + 90) % 360) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tool])

  useEffect(() => {
    const update = () => {
      if (!containerRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      setCanvasSize({ w: rect.width, h: rect.height })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const baseCellSize = Math.max(6, Math.min(28, Math.floor(Math.min(
    (canvasSize.w - 80) / gridW,
    (canvasSize.h - 80) / gridD
  ))))
  const cellSize = baseCellSize * zoom
  const gridPxW = gridW * cellSize
  const gridPxH = gridD * cellSize
  const offsetX = Math.floor((canvasSize.w - gridPxW) / 2) + pan.x
  const offsetY = Math.floor((canvasSize.h - gridPxH) / 2) + pan.y

  // ── Canvas drawing ──────────────────────────────────────────────
  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    // Only reset canvas dimensions when they change — avoids expensive full context reset on every hover/redraw
    const needsW = canvasSize.w * dpr, needsH = canvasSize.h * dpr
    if (canvas.width !== needsW || canvas.height !== needsH) {
      canvas.width = needsW
      canvas.height = needsH
      canvas.style.width = canvasSize.w + 'px'
      canvas.style.height = canvasSize.h + 'px'
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = '#0c0c1a'
    ctx.fillRect(0, 0, canvasSize.w, canvasSize.h)

    // Background trace image
    if (bgImage?.img) {
      ctx.globalAlpha = bgImage.opacity ?? 0.4
      const imgW = bgImage.img.width * bgScale * (cellSize / 10)
      const imgH = bgImage.img.height * bgScale * (cellSize / 10)
      ctx.drawImage(bgImage.img, offsetX, offsetY, imgW, imgH)
      ctx.globalAlpha = 1
    }

    // Ghost floor below (faint)
    if (ghostFloorData) {
      const gCells = ghostFloorData.cells instanceof Set ? ghostFloorData.cells : new Set(ghostFloorData.cells ?? [])
      for (const key of gCells) {
        const [c, r] = key.split(',').map(Number)
        ctx.fillStyle = '#1a1a2a'
        ctx.fillRect(offsetX + c * cellSize + 0.5, offsetY + r * cellSize + 0.5, cellSize - 1, cellSize - 1)
      }
      // Ghost boundary walls
      ctx.strokeStyle = '#2a2a4040'
      ctx.lineWidth = 1.5
      for (const key of gCells) {
        const [c, r] = key.split(',').map(Number)
        const x = offsetX + c * cellSize, y = offsetY + r * cellSize
        if (!gCells.has(`${c},${r-1}`)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y); ctx.stroke() }
        if (!gCells.has(`${c},${r+1}`)) { ctx.beginPath(); ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
        if (!gCells.has(`${c-1},${r}`)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize); ctx.stroke() }
        if (!gCells.has(`${c+1},${r}`)) { ctx.beginPath(); ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
      }
    }

    // Grid dots
    if (cellSize >= 10) {
      ctx.fillStyle = '#1e1e30'
      for (let c = 0; c <= gridW; c++)
        for (let r = 0; r <= gridD; r++)
          ctx.fillRect(offsetX + c * cellSize - 0.5, offsetY + r * cellSize - 0.5, 1, 1)
    }

    // Smooth filled circles for curve-based rooms (drawn BEFORE zone fills so zones overlay)
    if (curveWalls?.length) {
      for (const cv of curveWalls) {
        if (cv.type === 'circle') {
          ctx.fillStyle = '#18182a'
          ctx.beginPath()
          ctx.arc(offsetX + cv.cx * cellSize, offsetY + cv.cy * cellSize, cv.radius * cellSize, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    // Room zone fills — use smooth shapes for zones within curves
    const isCellOnCurve = (c, r) => {
      if (!curveWalls?.length) return false
      for (const cv of curveWalls) {
        if (cv.type === 'circle') {
          if ((c + 0.5 - cv.cx) ** 2 + (r + 0.5 - cv.cy) ** 2 <= (cv.radius + 0.5) ** 2) return true
        }
      }
      return false
    }
    roomZones.forEach(({ id: zoneId, cells: zoneCells }, zi) => {
      const isSelectedZone = zi === selectedZoneIdx
      ctx.fillStyle = isSelectedZone ? 'rgba(120,90,238,0.25)' : ZONE_COLORS[zi % ZONE_COLORS.length]
      for (const key of zoneCells) {
        const [c, r] = key.split(',').map(Number)
        // Skip per-cell rectangle if it's inside a curve — the circle fill handles it
        if (!isCellOnCurve(c, r)) {
          ctx.fillRect(offsetX + c * cellSize + 0.5, offsetY + r * cellSize + 0.5, cellSize - 1, cellSize - 1)
        }
      }
      // Selected zone border
      if (isSelectedZone) {
        ctx.strokeStyle = '#7a5aee'
        ctx.lineWidth = 2
        for (const key of zoneCells) {
          const [c, r] = key.split(',').map(Number)
          if (isCellOnCurve(c, r)) continue  // skip jagged zone borders on curves
          const x = offsetX + c * cellSize, y = offsetY + r * cellSize
          if (!zoneCells.has(`${c},${r-1}`)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y); ctx.stroke() }
          if (!zoneCells.has(`${c},${r+1}`)) { ctx.beginPath(); ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
          if (!zoneCells.has(`${c-1},${r}`)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize); ctx.stroke() }
          if (!zoneCells.has(`${c+1},${r}`)) { ctx.beginPath(); ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
        }
      }
      // Zone label at centroid
      let sumC = 0, sumR = 0
      for (const key of zoneCells) { const [c, r] = key.split(',').map(Number); sumC += c; sumR += r }
      const cx = offsetX + (sumC / zoneCells.size + 0.5) * cellSize
      const cy = offsetY + (sumR / zoneCells.size + 0.5) * cellSize
      const label = roomZoneLabels?.[`zone_${zoneId}`] ?? `Room ${zi + 1}`
      ctx.fillStyle = '#a0a0b0'
      ctx.font = `bold ${Math.max(9, cellSize * 0.45)}px Outfit, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(label, cx, cy)
      // Compute zone bounding box for dimensions
      let zMinC = Infinity, zMinR = Infinity, zMaxC = -Infinity, zMaxR = -Infinity
      for (const key of zoneCells) { const [c, r] = key.split(',').map(Number); zMinC = Math.min(zMinC, c); zMinR = Math.min(zMinR, r); zMaxC = Math.max(zMaxC, c); zMaxR = Math.max(zMaxR, r) }
      const zW = zMaxC - zMinC + 1, zD = zMaxR - zMinR + 1
      ctx.fillStyle = '#606080'
      ctx.font = `${Math.max(8, cellSize * 0.35)}px Outfit, sans-serif`
      ctx.fillText(`${formatDim(zW, unitSystem)}×${formatDim(zD, unitSystem)} · ${zoneCells.size} sq ft`, cx, cy + Math.max(12, cellSize * 0.45))
      ctx.fillStyle = '#50c87880'
      ctx.font = `${Math.max(7, cellSize * 0.3)}px Outfit, sans-serif`
      ctx.fillText('double-click to edit', cx, cy + Math.max(22, cellSize * 0.8))
      // Dimension rulers along zone edges
      if (showMeasurements && cellSize >= 10) {
        ctx.strokeStyle = '#50709040'
        ctx.lineWidth = 1
        ctx.setLineDash([3, 3])
        const dimFont = `bold ${Math.max(9, cellSize * 0.32)}px Outfit, sans-serif`
        ctx.font = dimFont
        ctx.fillStyle = '#8090b0'
        // Top edge
        const tx = offsetX + zMinC * cellSize, ty = offsetY + zMinR * cellSize - 10
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + zW * cellSize, ty); ctx.stroke()
        // End ticks
        ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(tx, ty - 3); ctx.lineTo(tx, ty + 3); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(tx + zW * cellSize, ty - 3); ctx.lineTo(tx + zW * cellSize, ty + 3); ctx.stroke()
        ctx.textAlign = 'center'
        ctx.fillText(formatDim(zW, unitSystem), tx + zW * cellSize / 2, ty - 3)
        // Left edge
        ctx.setLineDash([3, 3])
        const lx = offsetX + zMinC * cellSize - 10, ly = offsetY + zMinR * cellSize
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx, ly + zD * cellSize); ctx.stroke()
        ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(lx - 3, ly); ctx.lineTo(lx + 3, ly); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(lx - 3, ly + zD * cellSize); ctx.lineTo(lx + 3, ly + zD * cellSize); ctx.stroke()
        ctx.save(); ctx.translate(lx - 3, ly + zD * cellSize / 2); ctx.rotate(-Math.PI / 2)
        ctx.fillText(formatDim(zD, unitSystem), 0, 0); ctx.restore()
        ctx.setLineDash([])
      }
    })

    // Active cells (on top of zone fill)
    for (const key of cells) {
      const [c, r] = key.split(',').map(Number)
      ctx.strokeStyle = '#2a3448'
      ctx.lineWidth = 0.3
      ctx.strokeRect(offsetX + c * cellSize + 0.5, offsetY + r * cellSize + 0.5, cellSize - 1, cellSize - 1)
    }

    // Boundary walls — skip edges that fall on a curve (drawn smooth below)
    const isEdgeOnCurve = (c, r, dc, dr) => {
      if (!curveWalls?.length) return false
      const mx = c + 0.5 + dc * 0.5, my = r + 0.5 + dr * 0.5
      for (const cv of curveWalls) {
        if (cv.type === 'circle') {
          const dist = Math.sqrt((mx - cv.cx) ** 2 + (my - cv.cy) ** 2)
          if (Math.abs(dist - cv.radius) < 1.2) return true
        }
        if (cv.type === 'line') {
          const dx = cv.x2 - cv.x1, dy = cv.y2 - cv.y1, len2 = dx * dx + dy * dy
          if (len2 === 0) continue
          const t = Math.max(0, Math.min(1, ((mx - cv.x1) * dx + (my - cv.y1) * dy) / len2))
          const d = Math.sqrt((mx - cv.x1 - t * dx) ** 2 + (my - cv.y1 - t * dy) ** 2)
          if (d < 1.2) return true
        }
      }
      return false
    }
    ctx.strokeStyle = '#8888b0'
    ctx.lineWidth = Math.max(2, cellSize * 0.1)
    ctx.lineCap = 'round'
    for (const key of cells) {
      const [c, r] = key.split(',').map(Number)
      const x = offsetX + c * cellSize, y = offsetY + r * cellSize
      if (!cells.has(`${c},${r-1}`) && !isEdgeOnCurve(c, r, 0, -1)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y); ctx.stroke() }
      if (!cells.has(`${c},${r+1}`) && !isEdgeOnCurve(c, r, 0, 1))  { ctx.beginPath(); ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
      if (!cells.has(`${c-1},${r}`) && !isEdgeOnCurve(c, r, -1, 0)) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize); ctx.stroke() }
      if (!cells.has(`${c+1},${r}`) && !isEdgeOnCurve(c, r, 1, 0))  { ctx.beginPath(); ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize); ctx.stroke() }
    }

    // Smooth curve walls — draw arcs and angled lines instead of staircase edges
    if (curveWalls?.length) {
      ctx.strokeStyle = '#a0a0d0'
      ctx.lineWidth = Math.max(2.5, cellSize * 0.12)
      ctx.setLineDash([])
      for (const cv of curveWalls) {
        if (cv.type === 'circle') {
          const px = offsetX + cv.cx * cellSize
          const py = offsetY + cv.cy * cellSize
          const pr = cv.radius * cellSize
          ctx.beginPath()
          ctx.arc(px, py, pr, 0, Math.PI * 2)
          ctx.stroke()
        } else if (cv.type === 'line') {
          ctx.beginPath()
          ctx.moveTo(offsetX + cv.x1 * cellSize, offsetY + cv.y1 * cellSize)
          ctx.lineTo(offsetX + cv.x2 * cellSize, offsetY + cv.y2 * cellSize)
          ctx.stroke()
        }
      }
    }

    // CAD-style wall segment measurements — breaks at internal walls
    if (showMeasurements && cellSize >= 8) {
      const dimOff = Math.max(14, cellSize * 0.6)  // offset from wall to dimension line
      const tickH = 3  // tick mark half-length
      const dimFont = `bold ${Math.max(8, cellSize * 0.26)}px Outfit, sans-serif`
      const intDimFont = `${Math.max(7, cellSize * 0.22)}px Outfit, sans-serif`
      const drawDimLine = (x1, y1, x2, y2, label, isVert, isInternal) => {
        ctx.strokeStyle = isInternal ? '#50b08880' : '#506888'
        ctx.fillStyle = isInternal ? '#70d0a0' : '#a0b8d0'
        ctx.lineWidth = 1
        ctx.font = isInternal ? intDimFont : dimFont
        ctx.setLineDash([]); ctx.beginPath()
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke()
        // Tick marks at ends
        ctx.beginPath()
        if (isVert) {
          ctx.moveTo(x1 - tickH, y1); ctx.lineTo(x1 + tickH, y1)
          ctx.moveTo(x2 - tickH, y2); ctx.lineTo(x2 + tickH, y2)
        } else {
          ctx.moveTo(x1, y1 - tickH); ctx.lineTo(x1, y1 + tickH)
          ctx.moveTo(x2, y2 - tickH); ctx.lineTo(x2, y2 + tickH)
        }
        ctx.stroke()
        ctx.textAlign = 'center'
        if (isVert) {
          ctx.save(); ctx.translate((x1 + x2) / 2 - 3, (y1 + y2) / 2)
          ctx.rotate(-Math.PI / 2); ctx.fillText(label, 0, 0); ctx.restore()
        } else {
          ctx.fillText(label, (x1 + x2) / 2, (y1 + y2) / 2 - 3)
        }
      }
      // Collect boundary wall runs, split only at real room-divider walls (extending 2+ cells deep)
      const measured = new Set()
      const hasIntWall = (c, r, dir) => {
        const k = `${c},${r}:${dir}`
        if (internalWalls?.has(k)) return true
        const opp = { N: 'S', S: 'N', W: 'E', E: 'W' }[dir]
        const nc = dir === 'W' ? c-1 : dir === 'E' ? c+1 : c
        const nr = dir === 'N' ? r-1 : dir === 'S' ? r+1 : r
        return internalWalls?.has(`${nc},${nr}:${opp}`) || false
      }
      // Check if a perpendicular wall at (c,r,dir) extends at least 2 cells deep (a real room divider)
      const isDeepWall = (c, r, perpDir, runDir) => {
        if (!hasIntWall(c, r, perpDir)) return false
        // Check if wall continues deeper (perpendicular to the boundary run)
        if (runDir === 'N' || runDir === 'S') {
          // Boundary is horizontal, perp wall is vertical (W/E) — check if it extends south or north
          return hasIntWall(c, r + 1, perpDir) || hasIntWall(c, r - 1, perpDir)
        } else {
          // Boundary is vertical, perp wall is horizontal (N/S) — check if it extends east or west
          return hasIntWall(c + 1, r, perpDir) || hasIntWall(c - 1, r, perpDir)
        }
      }
      for (const key of cells) {
        const [c, r] = key.split(',').map(Number)
        // North boundary — run east
        if (!cells.has(`${c},${r-1}`) && !measured.has(`N:${c},${r}`)) {
          let cc = c; const segments = []; let segStart = c
          while (cells.has(`${cc},${r}`) && !cells.has(`${cc},${r-1}`)) {
            measured.add(`N:${cc},${r}`)
            if (cells.has(`${cc+1},${r}`) && !cells.has(`${cc+1},${r-1}`) && isDeepWall(cc+1, r, 'W', 'N')) {
              segments.push({ start: segStart, end: cc + 1 }); segStart = cc + 1
            }
            cc++
          }
          segments.push({ start: segStart, end: cc })
          const wy = offsetY + r * cellSize - dimOff
          for (const seg of segments) {
            const len = seg.end - seg.start
            if (len >= 1) drawDimLine(offsetX + seg.start * cellSize, wy, offsetX + seg.end * cellSize, wy, formatDim(len, unitSystem), false, false)
          }
        }
        // South boundary
        if (!cells.has(`${c},${r+1}`) && !measured.has(`S:${c},${r}`)) {
          let cc = c; const segments = []; let segStart = c
          while (cells.has(`${cc},${r}`) && !cells.has(`${cc},${r+1}`)) {
            measured.add(`S:${cc},${r}`)
            if (cells.has(`${cc+1},${r}`) && !cells.has(`${cc+1},${r+1}`) && isDeepWall(cc+1, r, 'W', 'S')) {
              segments.push({ start: segStart, end: cc + 1 }); segStart = cc + 1
            }
            cc++
          }
          segments.push({ start: segStart, end: cc })
          const wy = offsetY + (r + 1) * cellSize + dimOff
          for (const seg of segments) {
            const len = seg.end - seg.start
            if (len >= 1) drawDimLine(offsetX + seg.start * cellSize, wy, offsetX + seg.end * cellSize, wy, formatDim(len, unitSystem), false, false)
          }
        }
        // West boundary
        if (!cells.has(`${c-1},${r}`) && !measured.has(`W:${c},${r}`)) {
          let rr = r; const segments = []; let segStart = r
          while (cells.has(`${c},${rr}`) && !cells.has(`${c-1},${rr}`)) {
            measured.add(`W:${c},${rr}`)
            if (cells.has(`${c},${rr+1}`) && !cells.has(`${c-1},${rr+1}`) && isDeepWall(c, rr+1, 'N', 'W')) {
              segments.push({ start: segStart, end: rr + 1 }); segStart = rr + 1
            }
            rr++
          }
          segments.push({ start: segStart, end: rr })
          const wx = offsetX + c * cellSize - dimOff
          for (const seg of segments) {
            const len = seg.end - seg.start
            if (len >= 1) drawDimLine(wx, offsetY + seg.start * cellSize, wx, offsetY + seg.end * cellSize, formatDim(len, unitSystem), true, false)
          }
        }
        // East boundary
        if (!cells.has(`${c+1},${r}`) && !measured.has(`E:${c},${r}`)) {
          let rr = r; const segments = []; let segStart = r
          while (cells.has(`${c},${rr}`) && !cells.has(`${c+1},${rr}`)) {
            measured.add(`E:${c},${rr}`)
            if (cells.has(`${c},${rr+1}`) && !cells.has(`${c+1},${rr+1}`) && isDeepWall(c, rr+1, 'N', 'E')) {
              segments.push({ start: segStart, end: rr + 1 }); segStart = rr + 1
            }
            rr++
          }
          segments.push({ start: segStart, end: rr })
          const wx = offsetX + (c + 1) * cellSize + dimOff
          for (const seg of segments) {
            const len = seg.end - seg.start
            if (len >= 1) drawDimLine(wx, offsetY + seg.start * cellSize, wx, offsetY + seg.end * cellSize, formatDim(len, unitSystem), true, false)
          }
        }
      }
      // Internal wall run measurements — include door openings in the run (doors don't break measurement)
      if (cellSize >= 12) {
        const intMeasured = new Set()
        for (const wk of (internalWalls ?? [])) {
          const sep = wk.lastIndexOf(':')
          const [wc, wr] = wk.slice(0, sep).split(',').map(Number)
          const wd = wk.slice(sep + 1)
          if (wd === 'N' || wd === 'S') {
            const mk = `IH:${wc},${wr}:${wd}`
            if (intMeasured.has(mk)) continue
            let len = 1; let cc = wc + 1
            while (hasIntWall(cc, wr, wd)) {
              intMeasured.add(`IH:${cc},${wr}:${wd}`); len++; cc++
            }
            intMeasured.add(mk)
            if (len >= 2) {
              const isN = wd === 'N'
              const iy = offsetY + (isN ? wr : wr + 1) * cellSize + (isN ? -dimOff * 0.5 : dimOff * 0.5)
              drawDimLine(offsetX + wc * cellSize, iy, offsetX + (wc + len) * cellSize, iy, formatDim(len, unitSystem), false, true)
            }
          } else {
            const mk = `IV:${wc},${wr}:${wd}`
            if (intMeasured.has(mk)) continue
            let len = 1; let rr = wr + 1
            while (hasIntWall(wc, rr, wd)) {
              intMeasured.add(`IV:${wc},${rr}:${wd}`); len++; rr++
            }
            intMeasured.add(mk)
            if (len >= 2) {
              const isW = wd === 'W'
              const ix = offsetX + (isW ? wc : wc + 1) * cellSize + (isW ? -dimOff * 0.5 : dimOff * 0.5)
              drawDimLine(ix, offsetY + wr * cellSize, ix, offsetY + (wr + len) * cellSize, formatDim(len, unitSystem), true, true)
            }
          }
        }
      }
    }

    // Internal walls
    ctx.strokeStyle = '#40b070'
    ctx.lineWidth = Math.max(2, cellSize * 0.1)
    for (const edgeKey of (internalWalls ?? [])) {
      const sep = edgeKey.lastIndexOf(':')
      const [c, r] = edgeKey.slice(0, sep).split(',').map(Number)
      const dir = edgeKey.slice(sep + 1)
      const x = offsetX + c * cellSize, y = offsetY + r * cellSize
      ctx.beginPath()
      if (dir === 'N') { ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y) }
      if (dir === 'S') { ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize) }
      if (dir === 'W') { ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize) }
      if (dir === 'E') { ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize) }
      ctx.stroke()
    }

    // Door openings — scaled to actual door width from item catalogue
    const ITEM_CAT = catalogue ?? {}
    // Build lookup: edge key → door width in feet
    // Match each doorOpening to the closest door item on the same wall
    const doorWidthMap = new Map()
    const doorItems = (items ?? []).filter(it => it.wall && ITEM_CAT[it.typeKey]?.door)
    for (const edgeK of (doorOpenings ?? [])) {
      const sep2 = edgeK.lastIndexOf(':')
      const [ec, er] = edgeK.slice(0, sep2).split(',').map(Number)
      const ed = edgeK.slice(sep2 + 1)
      const isNS2 = ed === 'N' || ed === 'S'
      const targetU = isNS2 ? ec + 0.5 : er + 0.5
      const targetA = isNS2 ? er : ec
      let best = null, bestD = Infinity
      for (const it of doorItems) {
        if (it.wall !== ed) continue
        const d = Math.abs(it.wallU - targetU) + Math.abs(it.wallAnchor - targetA) * 0.5
        if (d < bestD) { bestD = d; best = it }
      }
      if (best && bestD < 3) {
        const sz = ITEM_CAT[best.typeKey].sizes?.[best.sizeIndex ?? 0] ?? ITEM_CAT[best.typeKey].sizes?.[0]
        doorWidthMap.set(edgeK, sz?.footprint?.[0] ?? 8/3)
      }
    }
    const selDoor = selectedDoor
    for (const edgeKey of (doorOpenings ?? [])) {
      const sep = edgeKey.lastIndexOf(':')
      const [c, r] = edgeKey.slice(0, sep).split(',').map(Number)
      const dir = edgeKey.slice(sep + 1)
      const isSel = edgeKey === selDoor
      const lw = isSel ? Math.max(4, cellSize * 0.18) : Math.max(3, cellSize * 0.14)
      // Get actual door width — fall back to 8/3ft (standard US interior)
      const doorFt = doorWidthMap.get(edgeKey) ?? 8/3
      const doorPx = doorFt * cellSize
      // Edge center point in canvas coords
      const isH = dir === 'N' || dir === 'S'
      let cx, cy
      if (dir === 'N') { cx = offsetX + c * cellSize + cellSize / 2; cy = offsetY + r * cellSize }
      else if (dir === 'S') { cx = offsetX + c * cellSize + cellSize / 2; cy = offsetY + (r + 1) * cellSize }
      else if (dir === 'W') { cx = offsetX + c * cellSize; cy = offsetY + r * cellSize + cellSize / 2 }
      else { cx = offsetX + (c + 1) * cellSize; cy = offsetY + r * cellSize + cellSize / 2 }
      const half = doorPx / 2
      // White gap to erase wall line
      ctx.strokeStyle = '#0c0c1a'
      ctx.lineWidth = lw + 4
      ctx.setLineDash([])
      ctx.beginPath()
      if (isH) { ctx.moveTo(cx - half, cy); ctx.lineTo(cx + half, cy) }
      else     { ctx.moveTo(cx, cy - half); ctx.lineTo(cx, cy + half) }
      ctx.stroke()
      // Amber frame lines — two short segments marking the door jambs
      ctx.strokeStyle = isSel ? '#ff9000' : '#d08030'
      ctx.lineWidth = lw
      const jamb = Math.max(2, cellSize * 0.12) // short jamb tick
      ctx.beginPath()
      if (isH) {
        ctx.moveTo(cx - half, cy - jamb); ctx.lineTo(cx - half, cy + jamb)
        ctx.moveTo(cx + half, cy - jamb); ctx.lineTo(cx + half, cy + jamb)
      } else {
        ctx.moveTo(cx - jamb, cy - half); ctx.lineTo(cx + jamb, cy - half)
        ctx.moveTo(cx - jamb, cy + half); ctx.lineTo(cx + jamb, cy + half)
      }
      ctx.stroke()
      // Door swing arc — architectural standard
      // Swing state stored as doorSwing_<key>: 0=left-in, 1=right-in, 2=left-out, 3=right-out
      if (cellSize >= 6) {
        ctx.setLineDash([])
        ctx.strokeStyle = isSel ? '#ffa030' : '#c07828'
        ctx.lineWidth = Math.max(1, cellSize * 0.05)
        let swing = roomZoneLabels?.[`doorSwing_${edgeKey}`] ?? 0
        // Auto-detect: if no manual preference set, pick direction that has floor space
        if (roomZoneLabels?.[`doorSwing_${edgeKey}`] == null) {
          // Check if "swing in" has floor — the cell the edge belongs to
          const hasIn = cells.has(`${c},${r}`)
          // Check if "swing out" has floor — the neighbor cell
          const oc = dir === 'W' ? c-1 : dir === 'E' ? c+1 : c
          const or2 = dir === 'N' ? r-1 : dir === 'S' ? r+1 : r
          const hasOut = cells.has(`${oc},${or2}`)
          if (!hasIn && hasOut) swing = 2  // flip to swing out
        }
        const hingeRight = swing === 1 || swing === 3
        const swingOut = swing === 2 || swing === 3
        // Detect double door (footprint width >= 4.5ft)
        const isDouble = doorFt >= 4.5
        const drawLeaf = (hx, hy, leafDx, leafDy, aStart, aEnd, r) => {
          ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + leafDx, hy + leafDy); ctx.stroke()
          ctx.beginPath(); ctx.arc(hx, hy, r, aStart, aEnd); ctx.stroke()
        }
        if (isDouble) {
          // Double door: two half-width arcs from each jamb meeting at center
          const leafR = half * 0.9
          if (isH) {
            const inY = swingOut ? -leafR : leafR  // into cell (+y for N) or away
            const sign = dir === 'N' ? 1 : -1
            const dy = sign * (swingOut ? -1 : 1) * leafR
            // Left leaf: hinge at left jamb, swings toward center
            const aS1 = dy > 0 ? 0 : -Math.PI / 2
            const aE1 = dy > 0 ? Math.PI / 2 : 0
            drawLeaf(cx - half, cy, 0, dy, aS1, aE1, leafR)
            // Right leaf: hinge at right jamb, swings toward center (mirrored)
            const aS2 = dy > 0 ? Math.PI / 2 : Math.PI
            const aE2 = dy > 0 ? Math.PI : Math.PI * 1.5
            drawLeaf(cx + half, cy, 0, dy, aS2, aE2, leafR)
          } else {
            const sign = dir === 'W' ? 1 : -1
            const dx = sign * (swingOut ? -1 : 1) * leafR
            const aS1 = dx > 0 ? 0 : Math.PI / 2
            const aE1 = dx > 0 ? Math.PI / 2 : Math.PI
            drawLeaf(cx, cy - half, dx, 0, aS1, aE1, leafR)
            const aS2 = dx > 0 ? -Math.PI / 2 : 0
            const aE2 = dx > 0 ? 0 : Math.PI / 2
            drawLeaf(cx, cy + half, dx, 0, aS2, aE2, leafR)
          }
        } else {
          // Single door
          const arcR = doorPx * 0.9
          let hx, hy, leafDx, leafDy, arcStart, arcEnd
          if (isH) {
            // Horizontal wall (N or S)
            const inSign = dir === 'N' ? 1 : -1  // +y = into cell for N, -y for S
            const dy = (swingOut ? -inSign : inSign) * arcR
            hx = hingeRight ? cx + half : cx - half
            hy = cy
            leafDx = 0; leafDy = dy
            if (!hingeRight) {
              arcStart = dy > 0 ? 0 : -Math.PI / 2
              arcEnd   = dy > 0 ? Math.PI / 2 : 0
            } else {
              arcStart = dy > 0 ? Math.PI / 2 : Math.PI
              arcEnd   = dy > 0 ? Math.PI : Math.PI * 1.5
            }
          } else {
            // Vertical wall (W or E)
            const inSign = dir === 'W' ? 1 : -1
            const dx = (swingOut ? -inSign : inSign) * arcR
            hx = cx
            hy = hingeRight ? cy + half : cy - half
            leafDx = dx; leafDy = 0
            if (!hingeRight) {
              arcStart = dx > 0 ? 0 : Math.PI / 2
              arcEnd   = dx > 0 ? Math.PI / 2 : Math.PI
            } else {
              arcStart = dx > 0 ? -Math.PI / 2 : 0
              arcEnd   = dx > 0 ? 0 : Math.PI / 2
            }
          }
          drawLeaf(hx, hy, leafDx, leafDy, arcStart, arcEnd, arcR)
        }
      }
    }
    ctx.setLineDash([])

    // Furniture items — rotated footprints from catalogue
    if (cellSize >= 6) {
      for (const it of (items ?? [])) {
        if (it.stairs || it.wall || it.ceiling || it.returnStair) continue
        const def = ITEM_CAT[it.typeKey]
        const size = def?.sizes?.[it.sizeIndex ?? 0] ?? def?.sizes?.[0]
        const [fw, fd] = size?.footprint ?? [1, 1]
        const w = fw * cellSize, h = fd * cellSize
        const rot = ((it.rotation ?? 0) * Math.PI) / 180
        // Use AABB for position (col/row defines top-left of effective footprint)
        const [ew, ed] = getItemFootprint(it, ITEM_CAT)
        const cx = offsetX + (it.col + ew / 2) * cellSize
        const cy = offsetY + (it.row + ed / 2) * cellSize
        const isSel = it.id === selectedId
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(rot)
        // Fill
        ctx.fillStyle = isSel ? 'rgba(120,90,238,0.4)' : 'rgba(140,120,180,0.3)'
        ctx.fillRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2)
        // Border
        ctx.strokeStyle = isSel ? '#7a5aee' : '#8070a0'
        ctx.lineWidth = isSel ? 2 : 1
        ctx.strokeRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2)
        // Label
        if (cellSize >= 12 && def?.name) {
          ctx.rotate(-rot) // keep text upright
          ctx.fillStyle = isSel ? '#c0b0f0' : '#9080b0'
          ctx.font = `${Math.max(7, cellSize * 0.28)}px Outfit, sans-serif`
          ctx.textAlign = 'center'
          ctx.fillText(def.name, 0, 3)
        }
        ctx.restore()
      }
    }

    // Stairs
    for (const it of (items ?? [])) {
      if (!it.stairs || it.returnStair) continue
      const sw = it.stairW ?? 3, sd = it.stairD ?? 5
      const rot = isRotatedSideways(it.rotation)
      const ew = rot ? sd : sw, ed = rot ? sw : sd
      const x = offsetX + it.col * cellSize, y = offsetY + it.row * cellSize
      ctx.fillStyle = 'rgba(180,140,80,0.35)'
      ctx.fillRect(x, y, ew * cellSize, ed * cellSize)
      ctx.strokeStyle = '#b08a50'
      ctx.lineWidth = 1.5
      ctx.strokeRect(x + 1, y + 1, ew * cellSize - 2, ed * cellSize - 2)
      const steps = it.stairCount ?? 14
      ctx.lineWidth = 0.5
      for (let i = 1; i < steps; i++) {
        const frac = i / steps
        ctx.beginPath()
        if (rot) { const sx = x + frac * ew * cellSize; ctx.moveTo(sx, y); ctx.lineTo(sx, y + ed * cellSize) }
        else { const sy = y + frac * ed * cellSize; ctx.moveTo(x, sy); ctx.lineTo(x + ew * cellSize, sy) }
        ctx.stroke()
      }
      ctx.fillStyle = '#b08a50'
      ctx.font = `${Math.max(8, cellSize * 0.35)}px Outfit, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(it.direction === 'down' ? '↓ Down' : '↑ Up', x + ew * cellSize / 2, y + ed * cellSize / 2 + 4)
    }

    // ── Existing wallPaths — render outlines + edit handles ──
    if (wallPaths?.length > 0 && tool === 'pen') {
      for (let pi = 0; pi < wallPaths.length; pi++) {
        const wp = wallPaths[pi]
        if (!wp.closed || wp.points.length < 2) continue
        const pts = wp.points
        // Path outline
        ctx.strokeStyle = '#ffa04080'
        ctx.lineWidth = Math.max(1.5, cellSize * 0.06)
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(offsetX + pts[0].x * cellSize, offsetY + pts[0].y * cellSize)
        for (let i = 1; i < pts.length; i++)
          ctx.lineTo(offsetX + pts[i].x * cellSize, offsetY + pts[i].y * cellSize)
        ctx.closePath()
        ctx.stroke()
        // Point handles (only in edit mode)
        if (penMode === 'edit') {
          for (let pti = 0; pti < pts.length; pti++) {
            const px = offsetX + pts[pti].x * cellSize, py = offsetY + pts[pti].y * cellSize
            const isActive = editingPathIdx === pi && editingPointIdx === pti
            ctx.beginPath()
            ctx.rect(px - 4, py - 4, 8, 8) // Square handles like Illustrator
            ctx.fillStyle = isActive ? '#ff8020' : '#ffa040'
            ctx.fill()
            ctx.strokeStyle = '#fff'
            ctx.lineWidth = 1
            ctx.stroke()
          }
        }
      }
    }

    // ── Pen tool path rendering (active drawing) ──
    if (penPoints.length > 0) {
      const pts = penPoints
      const isSubtract = penMode === 'subtract'
      // Draw placed segments
      ctx.strokeStyle = isSubtract ? '#ff6060' : '#60c0ff'
      ctx.lineWidth = Math.max(2, cellSize * 0.08)
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.moveTo(offsetX + pts[0].x * cellSize, offsetY + pts[0].y * cellSize)
      for (let i = 1; i < pts.length; i++)
        ctx.lineTo(offsetX + pts[i].x * cellSize, offsetY + pts[i].y * cellSize)
      ctx.stroke()

      // Preview line from last point to cursor
      if (penHover && tool === 'pen') {
        ctx.strokeStyle = isSubtract ? '#ff606080' : '#60c0ff80'
        ctx.setLineDash([cellSize * 0.15, cellSize * 0.1])
        ctx.beginPath()
        ctx.moveTo(offsetX + pts[pts.length - 1].x * cellSize, offsetY + pts[pts.length - 1].y * cellSize)
        ctx.lineTo(offsetX + penHover.x * cellSize, offsetY + penHover.y * cellSize)
        ctx.stroke()
        // Close preview line (back to first point)
        if (pts.length >= 3) {
          ctx.beginPath()
          ctx.moveTo(offsetX + penHover.x * cellSize, offsetY + penHover.y * cellSize)
          ctx.lineTo(offsetX + pts[0].x * cellSize, offsetY + pts[0].y * cellSize)
          ctx.stroke()
        }
        ctx.setLineDash([])
      }

      // Fill preview — shows what area will be added/subtracted
      if (pts.length >= 3) {
        ctx.fillStyle = isSubtract ? 'rgba(255,60,60,0.15)' : 'rgba(60,180,255,0.1)'
        ctx.beginPath()
        ctx.moveTo(offsetX + pts[0].x * cellSize, offsetY + pts[0].y * cellSize)
        for (let i = 1; i < pts.length; i++)
          ctx.lineTo(offsetX + pts[i].x * cellSize, offsetY + pts[i].y * cellSize)
        ctx.closePath()
        ctx.fill()
      }

      // Draw point dots
      for (let i = 0; i < pts.length; i++) {
        const px = offsetX + pts[i].x * cellSize, py = offsetY + pts[i].y * cellSize
        const isFirst = i === 0 && pts.length >= 3
        ctx.beginPath()
        ctx.arc(px, py, isFirst ? Math.max(5, cellSize * 0.2) : Math.max(3, cellSize * 0.12), 0, Math.PI * 2)
        ctx.fillStyle = isFirst ? '#ff8040' : (isSubtract ? '#ff6060' : '#60c0ff')
        ctx.fill()
        if (isFirst) { ctx.strokeStyle = '#ff6020'; ctx.lineWidth = 2; ctx.stroke() }
      }

      // Grid snap crosshair at cursor position
      if (penHover && tool === 'pen' && penMode !== 'edit') {
        const snapPx = offsetX + penHover.x * cellSize
        const snapPy = offsetY + penHover.y * cellSize
        ctx.strokeStyle = '#ffffff40'
        ctx.lineWidth = 0.5
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(snapPx - cellSize, snapPy); ctx.lineTo(snapPx + cellSize, snapPy)
        ctx.moveTo(snapPx, snapPy - cellSize); ctx.lineTo(snapPx, snapPy + cellSize)
        ctx.stroke()
        ctx.setLineDash([])
        // Snap dot
        ctx.beginPath()
        ctx.arc(snapPx, snapPy, 3, 0, Math.PI * 2)
        ctx.fillStyle = isSubtract ? '#ff6060' : '#60c0ff'
        ctx.fill()
      }

      // Close hint near first point
      if (penHover && pts.length >= 3) {
        const first = pts[0]
        const dist = Math.sqrt((penHover.x - first.x) ** 2 + (penHover.y - first.y) ** 2)
        if (dist < 0.75) {
          ctx.beginPath()
          ctx.arc(offsetX + first.x * cellSize, offsetY + first.y * cellSize, Math.max(8, cellSize * 0.3), 0, Math.PI * 2)
          ctx.strokeStyle = '#ff8040'
          ctx.lineWidth = 3
          ctx.stroke()
        }
      }
    }

    // Hover previews
    if (hoverInfo) {
      if ((tool === 'shape' || tool === 'addroom') && hoverInfo.rect) {
        const { startCol, startRow, endCol, endRow, action } = hoverInfo.rect
        const c0 = Math.min(startCol, endCol), c1 = Math.max(startCol, endCol)
        const r0 = Math.min(startRow, endRow), r1 = Math.max(startRow, endRow)
        ctx.fillStyle = action === 'addroom' ? 'rgba(100,160,255,0.3)' : action === 'add' ? 'rgba(70,200,120,0.25)' : 'rgba(255,70,70,0.25)'
        ctx.fillRect(offsetX + c0 * cellSize, offsetY + r0 * cellSize, (c1-c0+1) * cellSize, (r1-r0+1) * cellSize)
        ctx.strokeStyle = action === 'addroom' ? '#60a0ff' : action === 'add' ? '#50c878' : '#ff5050'
        ctx.lineWidth = 1.5
        ctx.strokeRect(offsetX + c0 * cellSize, offsetY + r0 * cellSize, (c1-c0+1) * cellSize, (r1-r0+1) * cellSize)
      } else if (tool === 'shape' && activeShape && hoverInfo.col != null) {
        // Shape stamp preview
        const shapeResult = generateShapeCells(activeShape, hoverInfo.col, hoverInfo.row, shapeSize)
        ctx.fillStyle = 'rgba(100,180,255,0.3)'
        ctx.strokeStyle = '#60a0ff'
        ctx.lineWidth = 1
        for (const [c, r] of shapeResult.cells) {
          if (c >= 0 && r >= 0 && c < gridW && r < gridD) {
            ctx.fillRect(offsetX + c * cellSize + 0.5, offsetY + r * cellSize + 0.5, cellSize - 1, cellSize - 1)
          }
        }
      } else if ((tool === 'shape' || tool === 'addroom') && hoverInfo.col != null) {
        const { col, row } = hoverInfo
        ctx.fillStyle = cells.has(`${col},${row}`) ? 'rgba(255,70,70,0.2)' : 'rgba(70,200,120,0.2)'
        ctx.fillRect(offsetX + col * cellSize, offsetY + row * cellSize, cellSize, cellSize)
      } else if (hoverInfo.edge) {
        const { col, row, dir, isBoundary } = hoverInfo.edge
        const x = offsetX + col * cellSize, y = offsetY + row * cellSize
        if (tool === 'door') {
          // Door hover: show actual door width highlight + size label
          const doorFtH = isBoundary ? 3.0 : 8/3
          const doorPxH = doorFtH * cellSize
          const isH = dir === 'N' || dir === 'S'
          const ecx = x + cellSize / 2
          const ecy = dir === 'N' ? y : dir === 'S' ? y + cellSize : y + cellSize / 2
          const ewx = dir === 'W' ? x : dir === 'E' ? x + cellSize : x + cellSize / 2
          const halfD = doorPxH / 2
          // Gap highlight
          ctx.strokeStyle = '#ffaa3080'
          ctx.lineWidth = Math.max(6, cellSize * 0.25)
          ctx.beginPath()
          if (isH) { ctx.moveTo(ecx - halfD, ecy); ctx.lineTo(ecx + halfD, ecy) }
          else { ctx.moveTo(ewx, ecy - halfD); ctx.lineTo(ewx, ecy + halfD) }
          ctx.stroke()
          // Jamb ticks
          ctx.strokeStyle = '#ffaa30'
          ctx.lineWidth = 2
          const jt = Math.max(3, cellSize * 0.15)
          ctx.beginPath()
          if (isH) {
            ctx.moveTo(ecx - halfD, ecy - jt); ctx.lineTo(ecx - halfD, ecy + jt)
            ctx.moveTo(ecx + halfD, ecy - jt); ctx.lineTo(ecx + halfD, ecy + jt)
          } else {
            ctx.moveTo(ewx - jt, ecy - halfD); ctx.lineTo(ewx + jt, ecy - halfD)
            ctx.moveTo(ewx - jt, ecy + halfD); ctx.lineTo(ewx + jt, ecy + halfD)
          }
          ctx.stroke()
          // Size label
          if (cellSize >= 10) {
            const doorLabel = isBoundary ? `${formatDim(3.0, unitSystem)} exterior` : `${formatDim(8/3, unitSystem)} standard`
            ctx.fillStyle = '#ffaa30'
            ctx.font = `bold ${Math.max(9, cellSize * 0.28)}px Outfit, sans-serif`
            ctx.textAlign = 'center'
            if (isH) ctx.fillText(doorLabel, ecx, ecy + (dir === 'N' ? -cellSize * 0.35 : cellSize * 0.5))
            else ctx.fillText(doorLabel, ewx + (dir === 'W' ? -cellSize * 1.2 : cellSize * 1.2), ecy)
          }
        } else {
          // Wall tool hover
          ctx.strokeStyle = '#ffd060'
          ctx.lineWidth = 3
          ctx.beginPath()
          if (dir === 'N') { ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y) }
          if (dir === 'S') { ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize) }
          if (dir === 'W') { ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize) }
          if (dir === 'E') { ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize) }
          ctx.stroke()
        }
        // Wall line preview from wallStart to hover
        if (wallStart && tool === 'walls') {
          ctx.strokeStyle = '#ffd06080'
          ctx.lineWidth = 2
          ctx.setLineDash([4, 4])
          const isH = wallStart.axis === 'h'
          if (isH) {
            const c0 = Math.min(wallStart.col, col), c1 = Math.max(wallStart.col, col)
            const wy = wallStart.dir === 'N' ? offsetY + wallStart.row * cellSize : offsetY + (wallStart.row + 1) * cellSize
            ctx.beginPath(); ctx.moveTo(offsetX + c0 * cellSize, wy); ctx.lineTo(offsetX + (c1 + 1) * cellSize, wy); ctx.stroke()
            ctx.fillStyle = '#ffd060'
            ctx.font = `bold ${Math.max(9, cellSize * 0.3)}px Outfit, sans-serif`
            ctx.textAlign = 'center'
            ctx.fillText(`${c1 - c0 + 1}'`, offsetX + (c0 + c1 + 1) / 2 * cellSize, wy - 5)
          } else {
            const r0 = Math.min(wallStart.row, row), r1 = Math.max(wallStart.row, row)
            const wx = wallStart.dir === 'W' ? offsetX + wallStart.col * cellSize : offsetX + (wallStart.col + 1) * cellSize
            ctx.beginPath(); ctx.moveTo(wx, offsetY + r0 * cellSize); ctx.lineTo(wx, offsetY + (r1 + 1) * cellSize); ctx.stroke()
          }
          ctx.setLineDash([])
        }
      } else if (tool === 'stairs' && hoverInfo.col != null) {
        const { col, row } = hoverInfo
        const rot90 = stairRotation === 90 || stairRotation === 270
        const hw = rot90 ? 5 : 3, hd = rot90 ? 3 : 5
        ctx.fillStyle = 'rgba(180,140,80,0.3)'
        ctx.fillRect(offsetX + col * cellSize, offsetY + row * cellSize, hw * cellSize, hd * cellSize)
        ctx.strokeStyle = '#c09040'
        ctx.lineWidth = 1.5
        ctx.strokeRect(offsetX + col * cellSize + 1, offsetY + row * cellSize + 1, hw * cellSize - 2, hd * cellSize - 2)
        // Tread lines
        const steps = 7
        ctx.lineWidth = 0.5; ctx.strokeStyle = '#b08a50'
        for (let i = 1; i < steps; i++) {
          const frac = i / steps
          ctx.beginPath()
          if (rot90) { const sx = offsetX + col * cellSize + frac * hw * cellSize; ctx.moveTo(sx, offsetY + row * cellSize); ctx.lineTo(sx, offsetY + (row + hd) * cellSize) }
          else { const sy = offsetY + row * cellSize + frac * hd * cellSize; ctx.moveTo(offsetX + col * cellSize, sy); ctx.lineTo(offsetX + (col + hw) * cellSize, sy) }
          ctx.stroke()
        }
        // Direction arrow
        ctx.fillStyle = '#c09040'
        ctx.font = `bold ${Math.max(11, cellSize * 0.6)}px sans-serif`
        ctx.textAlign = 'center'
        ctx.fillText(['↑','→','↓','←'][stairRotation / 90], offsetX + (col + hw / 2) * cellSize, offsetY + (row + hd / 2) * cellSize + 5)
        // "R to rotate" hint
        ctx.fillStyle = '#a08040'
        ctx.font = `${Math.max(8, cellSize * 0.32)}px Outfit, sans-serif`
        ctx.fillText(`R to rotate (${stairRotation}°)`, offsetX + (col + hw / 2) * cellSize, offsetY + (row + hd + 0.5) * cellSize)
      } else if (tool === 'copy' && clipboard && hoverInfo.col != null) {
        // Show paste preview
        const { col, row } = hoverInfo
        ctx.fillStyle = 'rgba(100,180,255,0.25)'
        for (const k of clipboard.cells) {
          const [dc, dr] = k.split(',').map(Number)
          ctx.fillRect(offsetX + (col + dc) * cellSize, offsetY + (row + dr) * cellSize, cellSize, cellSize)
        }
        ctx.strokeStyle = '#60b0ff'
        ctx.lineWidth = 2
        for (const wk of clipboard.walls) {
          const sep = wk.lastIndexOf(':')
          const [dc, dr] = wk.slice(0, sep).split(',').map(Number)
          const dir = wk.slice(sep + 1)
          const x = offsetX + (col + dc) * cellSize, y = offsetY + (row + dr) * cellSize
          ctx.beginPath()
          if (dir === 'N') { ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y) }
          if (dir === 'S') { ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize) }
          if (dir === 'W') { ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize) }
          if (dir === 'E') { ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize) }
          ctx.stroke()
        }
      }
    }

    // Resize drag preview
    if (hoverInfo?.resize && hoverInfo.resize.wallCells) {
      const r = hoverInfo.resize
      const delta = r.currentPos - r.startPos
      if (delta !== 0) {
        ctx.fillStyle = delta > 0 ? 'rgba(70,200,120,0.25)' : 'rgba(255,70,70,0.25)'
        for (const key of r.wallCells) {
          const [c, row] = key.split(',').map(Number)
          for (let d = 1; d <= Math.abs(delta); d++) {
            let nc = c, nr = row
            if (r.wall === 'S') nr = delta > 0 ? row + d : row + 1 - d
            else if (r.wall === 'N') nr = delta < 0 ? row - d : row - 1 + d
            else if (r.wall === 'E') nc = delta > 0 ? c + d : c + 1 - d
            else if (r.wall === 'W') nc = delta < 0 ? c - d : c - 1 + d
            ctx.fillRect(offsetX + nc * cellSize, offsetY + nr * cellSize, cellSize, cellSize)
          }
        }
        // Show delta label
        ctx.fillStyle = delta > 0 ? '#50c878' : '#ff5050'
        ctx.font = `bold ${Math.max(10, cellSize * 0.5)}px Outfit, sans-serif`
        ctx.textAlign = 'center'
        const [fc, fr] = r.wallCells[Math.floor(r.wallCells.length / 2)].split(',').map(Number)
        ctx.fillText(`${delta > 0 ? '+' : ''}${delta} ft`, offsetX + (fc + 0.5) * cellSize, offsetY + (fr + 0.5) * cellSize)
      }
    }

    // Info
    ctx.fillStyle = '#404060'
    ctx.font = '11px Outfit, sans-serif'
    ctx.textAlign = 'left'
    const floorLabel = activeFloorLevel === 0 ? 'Ground Floor' : activeFloorLevel < 0 ? `Basement ${-activeFloorLevel}` : `Floor ${activeFloorLevel + 1}`
    ctx.fillText(`${floorLabel} · ${gridW}×${gridD} ft · ${cells.size} sq ft · ${roomZones.length} rooms · ${Math.round(zoom * 100)}%`, 8, canvasSize.h - 8)
  }, [canvasSize, gridW, gridD, cells, internalWalls, doorOpenings, curveWalls, items, cellSize, offsetX, offsetY, hoverInfo, tool, zoom, roomZones, roomZoneLabels, ghostFloorData, activeFloorLevel, bgImage, bgScale, clipboard, stairRotation, selectedId, catalogue, selectedZoneIdx, activeShape, shapeSize, selectedDoor, showMeasurements, unitSystem, wallStart, penPoints, penHover, penMode, wallPaths, editingPathIdx, editingPointIdx])

  useEffect(() => { draw() }, [draw])

  // ── Mouse helpers ───────────────────────────────────────────────
  const getCellFromMouse = (e) => {
    const rect = canvasRef.current.getBoundingClientRect()
    const px = e.clientX - rect.left - offsetX
    const py = e.clientY - rect.top - offsetY
    const col = Math.floor(px / cellSize)
    const row = Math.floor(py / cellSize)
    if (col < 0 || col >= gridW || row < 0 || row >= gridD) return null
    return { col, row, fx: (px / cellSize) - col, fy: (py / cellSize) - row }
  }

  const getEdge = (col, row, fx, fy, lockedAxis, allowBoundary = false, threshold = 0.45) => {
    let edges = [
      { dir: 'N', dist: fy, axis: 'h' }, { dir: 'S', dist: 1 - fy, axis: 'h' },
      { dir: 'W', dist: fx, axis: 'v' }, { dir: 'E', dist: 1 - fx, axis: 'v' },
    ]
    if (lockedAxis) edges = edges.filter(e => e.axis === lockedAxis)
    if (edges.length === 0) return null
    const nearest = edges.reduce((a, b) => a.dist < b.dist ? a : b)
    if (nearest.dist > (isMobile ? 0.65 : threshold)) return null
    const nb = nearest.dir === 'N' ? `${col},${row-1}` : nearest.dir === 'S' ? `${col},${row+1}` :
               nearest.dir === 'W' ? `${col-1},${row}` : `${col+1},${row}`
    if (!cells.has(`${col},${row}`)) return null
    const isBoundary = !cells.has(nb)
    if (isBoundary && !allowBoundary) return null
    return { col, row, dir: nearest.dir, isBoundary }
  }

  // getDoorEdge — like getEdge but: threshold covers whole cell so click anywhere works,
  // plus falls back to adjacent floor cell when clicking just outside boundary
  const getDoorEdge = (col, row, fx, fy) => {
    let edge = getEdge(col, row, fx, fy, null, true, 0.51)
    if (!edge && !cells.has(`${col},${row}`)) {
      // Clicked in empty space — find the nearest adjacent floor cell and use its boundary
      const checks = [
        { nc: col,   nr: row - 1, dir: 'S', dist: fy },
        { nc: col,   nr: row + 1, dir: 'N', dist: 1 - fy },
        { nc: col - 1, nr: row,   dir: 'E', dist: fx },
        { nc: col + 1, nr: row,   dir: 'W', dist: 1 - fx },
      ]
      const hit = checks.filter(c => cells.has(`${c.nc},${c.nr}`))
                        .sort((a, b) => a.dist - b.dist)[0]
      if (hit) edge = { col: hit.nc, row: hit.nr, dir: hit.dir, isBoundary: true }
    }
    return edge ?? null
  }

  // ── Interactions ────────────────────────────────────────────────
  const handleDown = (e) => {
    // Middle mouse OR space+click OR right-click = pan
    if (e.button === 1 || e.button === 2 || spaceRef.current) {
      e.preventDefault()
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
      return
    }

    const info = getCellFromMouse(e)
    if (!info) return

    // No tool: check doors first, then items
    if (!tool) {
      // Door check — edge detection first, then proximity scan for exterior doors
      const doorEdge = getDoorEdge(info.col, info.row, info.fx, info.fy)
      if (doorEdge) {
        const openKey = `${doorEdge.col},${doorEdge.row}:${doorEdge.dir}`
        const oppD = { N: 'S', S: 'N', W: 'E', E: 'W' }[doorEdge.dir]
        const dnc = doorEdge.dir === 'W' ? doorEdge.col-1 : doorEdge.dir === 'E' ? doorEdge.col+1 : doorEdge.col
        const dnr = doorEdge.dir === 'N' ? doorEdge.row-1 : doorEdge.dir === 'S' ? doorEdge.row+1 : doorEdge.row
        const altOpenKey = `${dnc},${dnr}:${oppD}`
        const matchKey = doorOpenings?.has(openKey) ? openKey : doorOpenings?.has(altOpenKey) ? altOpenKey : null
        if (matchKey) {
          setSelectedDoor(matchKey); setSelectedZoneIdx(null); onSelectItem?.(null)
          return
        }
      }
      // Proximity check for doors the edge detector missed (exterior doors on boundary)
      const clickX = info.col + info.fx, clickY = info.row + info.fy
      let closestDoor = null, closestDist = 1.5
      for (const dk of (doorOpenings ?? [])) {
        const sep = dk.lastIndexOf(':')
        const [dc, dr] = dk.slice(0, sep).split(',').map(Number)
        const dd = dk.slice(sep + 1)
        // Edge center point
        const ecx = dd === 'W' ? dc : dd === 'E' ? dc + 1 : dc + 0.5
        const ecy = dd === 'N' ? dr : dd === 'S' ? dr + 1 : dr + 0.5
        const dist = Math.abs(clickX - ecx) + Math.abs(clickY - ecy)
        if (dist < closestDist) { closestDist = dist; closestDoor = dk }
      }
      if (closestDoor) {
        setSelectedDoor(closestDoor); setSelectedZoneIdx(null); onSelectItem?.(null)
        return
      }
      setSelectedDoor(null)

      const ITEM_CAT = catalogue ?? {}
      const clickCol = info.col + info.fx
      const clickRow = info.row + info.fy
      const hit = (items ?? []).find(it => {
        if (it.wall || it.ceiling || it.returnStair) return false
        const [ew, ed] = getItemFootprint(it, ITEM_CAT)
        return clickCol >= it.col && clickCol < it.col + ew && clickRow >= it.row && clickRow < it.row + ed
      })
      if (hit) {
        onSelectItem?.(hit.id)
        const dragId = hit.id
        const offC = info.col - hit.col, offR = info.row - hit.row
        // Get dragged item's size for smart snap
        const hitDef = ITEM_CAT[hit.typeKey]
        const hitSize = hitDef?.sizes?.[hit.sizeIndex ?? 0]
        const [hitFw, hitFd] = hit.stairs ? [hit.stairW ?? 3, hit.stairD ?? 10] : (hitSize?.footprint ?? [1, 1])
        const hitRot = hit.rotation === 90 || hit.rotation === 270
        const hitEw = hitRot ? hitFd : hitFw, hitEd = hitRot ? hitFw : hitFd

        const handleItemMove = (ev) => {
          const g = getCellFromMouse(ev)
          if (!g) return
          const precision = ev.shiftKey ? 16 : 4  // Shift = fine mode (1/16 ft)
          let newCol = Math.round((g.col - offC) * precision) / precision
          let newRow = Math.round((g.row - offR) * precision) / precision

          // Smart snap: align to other items (skip in fine mode)
          if (ev.shiftKey) { onMoveItem?.(dragId, newCol, newRow); return }
          const SNAP = 0.5
          let bestDx = SNAP, bestDz = SNAP
          let snapCol = newCol, snapRow = newRow
          for (const other of (items ?? [])) {
            if (other.id === dragId || other.wall || other.ceiling || other.returnStair) continue
            const [oew, oed] = getItemFootprint(other, ITEM_CAT)
            const GAP = 0.08  // tight gap for chairs-to-table alignment
            // X alignment: edge-to-edge, center-to-center, adjacent with gap
            for (const [from, to] of [
              [newCol, other.col], [newCol + hitEw, other.col + oew],  // edge align
              [newCol, other.col + oew + GAP], [newCol + hitEw, other.col - GAP],  // adjacent
              [newCol + hitEw/2, other.col + oew/2],  // center
            ]) {
              const dx = Math.abs(from - to)
              if (dx < bestDx) { bestDx = dx; snapCol = newCol + (to - from) }
            }
            // Z alignment
            for (const [from, to] of [
              [newRow, other.row], [newRow + hitEd, other.row + oed],
              [newRow, other.row + oed + GAP], [newRow + hitEd, other.row - GAP],
              [newRow + hitEd/2, other.row + oed/2],
            ]) {
              const dz = Math.abs(from - to)
              if (dz < bestDz) { bestDz = dz; snapRow = newRow + (to - from) }
            }
          }
          newCol = snapCol; newRow = snapRow
          onMoveItem?.(dragId, newCol, newRow)
        }
        const handleItemUp = () => {
          window.removeEventListener('pointermove', handleItemMove)
          window.removeEventListener('pointerup', handleItemUp)
        }
        window.addEventListener('pointermove', handleItemMove)
        window.addEventListener('pointerup', handleItemUp)
      } else {
        onSelectItem?.(null)
        // Check if clicking near any boundary wall — open dimension editor
        if (showMeasurements) {
          const c = info.col, r = info.row
          // Check all 4 directions with generous hitbox
          const dirs = []
          if (cells.has(`${c},${r}`)) {
            if (!cells.has(`${c},${r-1}`)) dirs.push({ dir: 'N', pri: info.fy })
            if (!cells.has(`${c},${r+1}`)) dirs.push({ dir: 'S', pri: 1 - info.fy })
            if (!cells.has(`${c-1},${r}`)) dirs.push({ dir: 'W', pri: info.fx })
            if (!cells.has(`${c+1},${r}`)) dirs.push({ dir: 'E', pri: 1 - info.fx })
          }
          // Also check if clicking just outside a boundary (on the measurement label)
          if (!cells.has(`${c},${r}`)) {
            if (cells.has(`${c},${r+1}`)) dirs.push({ dir: 'N', pri: 0.1 })
            if (cells.has(`${c},${r-1}`)) dirs.push({ dir: 'S', pri: 0.1 })
            if (cells.has(`${c+1},${r}`)) dirs.push({ dir: 'W', pri: 0.1 })
            if (cells.has(`${c-1},${r}`)) dirs.push({ dir: 'E', pri: 0.1 })
          }
          if (dirs.length > 0) {
            const best = dirs.reduce((a, b) => a.pri < b.pri ? a : b)
            if (best.pri < 0.4) {
              const dir = best.dir
              const isHoriz = dir === 'N' || dir === 'S'
              // Find the wall run cell (the cell that has the boundary)
              const wc = cells.has(`${c},${r}`) ? c : (dir === 'W' ? c + 1 : dir === 'E' ? c - 1 : c)
              const wr = cells.has(`${c},${r}`) ? r : (dir === 'N' ? r + 1 : dir === 'S' ? r - 1 : r)
              if (isHoriz) {
                const checkR = dir === 'S' ? wr + 1 : wr - 1
                let startC = wc
                while (cells.has(`${startC-1},${wr}`) && !cells.has(`${startC-1},${checkR}`)) startC--
                let ec = wc + 1
                while (cells.has(`${ec},${wr}`) && !cells.has(`${ec},${checkR}`)) ec++
                const len = ec - startC
                const rect = canvasRef.current.getBoundingClientRect()
                setEditingDimension({ wallRun: true, dir, startC, startR: wr, len, isHoriz, x: e.clientX - rect.left, y: e.clientY - rect.top })
                return
              } else {
                const checkC = dir === 'E' ? wc + 1 : wc - 1
                let startR = wr
                while (cells.has(`${wc},${startR-1}`) && !cells.has(`${checkC},${startR-1}`)) startR--
                let er = wr + 1
                while (cells.has(`${wc},${er}`) && !cells.has(`${checkC},${er}`)) er++
                const len = er - startR
                const rect = canvasRef.current.getBoundingClientRect()
                setEditingDimension({ wallRun: true, dir, startC: wc, startR, len, isHoriz, x: e.clientX - rect.left, y: e.clientY - rect.top })
                return
              }
            }
          }
        }
        // Check if clicking a zone — select it for labeling
        const key = `${Math.floor(info.col)},${Math.floor(info.row)}`
        const zIdx = roomZones.findIndex(z => z.cells.has(key))
        setSelectedZoneIdx(zIdx >= 0 ? zIdx : null)
        setHoverInfo(null)
      }
      return
    }

    // ── Pen tool: click to place points, close to create room ──
    if (tool === 'pen') {
      const rect = canvasRef.current.getBoundingClientRect()
      const px = (e.clientX - rect.left - offsetX) / cellSize
      const py = (e.clientY - rect.top - offsetY) / cellSize
      // Snap to quarter-grid
      const sx = Math.round(px * 4) / 4
      const sy = Math.round(py * 4) / 4

      // Edit mode: find nearest point on any wallPath and start dragging
      if (penMode === 'edit' && wallPaths?.length > 0) {
        let bestDist = 1.0, bestPath = -1, bestPt = -1
        for (let pi = 0; pi < wallPaths.length; pi++) {
          for (let pti = 0; pti < wallPaths[pi].points.length; pti++) {
            const pt = wallPaths[pi].points[pti]
            const d = Math.sqrt((px - pt.x) ** 2 + (py - pt.y) ** 2)
            if (d < bestDist) { bestDist = d; bestPath = pi; bestPt = pti }
          }
        }
        if (bestPath >= 0) {
          saveUndoSnapshot()
          setEditingPathIdx(bestPath)
          setEditingPointIdx(bestPt)
          selectedPathRef.current = { pathIdx: bestPath, pointIdx: bestPt }
          const pathId = wallPaths[bestPath].id
          const canvas = canvasRef.current
          canvas.style.cursor = 'grabbing'
          let lastSnapX = wallPaths[bestPath].points[bestPt].x
          let lastSnapY = wallPaths[bestPath].points[bestPt].y
          let rafId = null
          const handleEditMove = (ev) => {
            const r2 = canvas.getBoundingClientRect()
            const mx = (ev.clientX - r2.left - offsetX) / cellSize
            const my = (ev.clientY - r2.top - offsetY) / cellSize
            const snapX = Math.round(mx * 4) / 4
            const snapY = Math.round(my * 4) / 4
            if (snapX === lastSnapX && snapY === lastSnapY) return // no change
            lastSnapX = snapX; lastSnapY = snapY
            // Throttle to one state update per frame
            if (rafId) return
            rafId = requestAnimationFrame(() => {
              rafId = null
              if (onUpdateWallPath) {
                const newPts = wallPaths[bestPath].points.map((p, i) =>
                  i === bestPt ? { ...p, x: lastSnapX, y: lastSnapY } : p
                )
                onUpdateWallPath(pathId, newPts)
              }
            })
          }
          const handleEditUp = () => {
            if (rafId) cancelAnimationFrame(rafId)
            canvas.style.cursor = ''
            setEditingPathIdx(null)
            setEditingPointIdx(null)
            // Final commit with latest position
            if (onUpdateWallPath) {
              const newPts = wallPaths[bestPath].points.map((p, i) =>
                i === bestPt ? { ...p, x: lastSnapX, y: lastSnapY } : p
              )
              onUpdateWallPath(pathId, newPts)
            }
            window.removeEventListener('pointermove', handleEditMove)
            window.removeEventListener('pointerup', handleEditUp)
          }
          window.addEventListener('pointermove', handleEditMove)
          window.addEventListener('pointerup', handleEditUp)
        }
        return
      }

      if (penPoints.length >= 3) {
        // Check if clicking near the first point to close
        const first = penPoints[0]
        const dist = Math.sqrt((sx - first.x) ** 2 + (sy - first.y) ** 2)
        if (dist < 0.75) {
          // Close the path → add or subtract cells
          saveUndoSnapshot()
          const pts = penPoints
          // Scan-line fill: find all cells whose center is inside the polygon
          const hitCells = []
          const minX = Math.floor(Math.min(...pts.map(p => p.x)))
          const maxX = Math.ceil(Math.max(...pts.map(p => p.x)))
          const minY = Math.floor(Math.min(...pts.map(p => p.y)))
          const maxY = Math.ceil(Math.max(...pts.map(p => p.y)))
          for (let c = minX; c <= maxX; c++) {
            for (let r = minY; r <= maxY; r++) {
              const tx = c + 0.5, ty = r + 0.5
              let inside = false
              for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const yi = pts[i].y, yj = pts[j].y, xi = pts[i].x, xj = pts[j].x
                if ((yi > ty) !== (yj > ty) && tx < (xj - xi) * (ty - yi) / (yj - yi) + xi)
                  inside = !inside
              }
              if (inside && c >= 0 && r >= 0 && c < gridW && r < gridD)
                hitCells.push([c, r])
            }
          }
          if (penMode === 'subtract') {
            // Bulk remove cells inside the polygon
            const toRemove = hitCells.filter(([c, r]) => cells.has(`${c},${r}`))
            if (toRemove.length > 0 && onBulkRemoveCells) onBulkRemoveCells(toRemove)
          } else {
            // Bulk add cells inside the polygon
            const toAdd = hitCells.filter(([c, r]) => !cells.has(`${c},${r}`))
            if (toAdd.length > 0 && onBulkAddCells) onBulkAddCells(toAdd)
            // Store wallPath for smooth 3D rendering
            const wallPath = { id: `path_${Date.now()}`, points: pts.map(p => ({ ...p })), closed: true }
            if (onAddWallPath) onAddWallPath(wallPath)
            // Generate curveWalls line segments for each edge
            if (onAddCurveWalls) {
              const lines = pts.map((p, i) => {
                const next = pts[(i + 1) % pts.length]
                return { type: 'line', x1: p.x, y1: p.y, x2: next.x, y2: next.y }
              })
              onAddCurveWalls(lines)
            }
          }
          setPenPoints([])
          setPenHover(null)
          return
        }
      }
      // Add point
      setPenPoints(prev => [...prev, { x: sx, y: sy }])
      return
    }

    if (tool === 'shape' && activeShape) {
      // Drag-to-size shape: start drag, size from distance
      saveUndoSnapshot()
      const startC = info.col, startR = info.row
      const handleShapeMove = (ev) => {
        const g = getCellFromMouse(ev)
        if (!g) return
        const dragSize = Math.max(3, Math.round(Math.sqrt(Math.pow(g.col - startC, 2) + Math.pow(g.row - startR, 2)) * 1.5))
        setShapeSize(dragSize)
        setHoverInfo({ col: startC, row: startR })
      }
      const handleShapeUp = (ev) => {
        const shapeResult = generateShapeCells(activeShape, startC, startR, shapeSize)
        const toAdd = shapeResult.cells.filter(([c, r]) => c >= 0 && r >= 0 && c < gridW && r < gridD && !cells.has(`${c},${r}`))
        if (toAdd.length > 0 && onBulkAddCells) onBulkAddCells(toAdd)
        if (shapeResult.curves.length > 0 && onAddCurveWalls) {
          onAddCurveWalls(shapeResult.curves)
        }
        setHoverInfo(null)
        window.removeEventListener('pointermove', handleShapeMove)
        window.removeEventListener('pointerup', handleShapeUp)
      }
      window.addEventListener('pointermove', handleShapeMove)
      window.addEventListener('pointerup', handleShapeUp)
      return
    }
    if (tool === 'shape' || tool === 'addroom') {
      saveUndoSnapshot()
      const key = `${info.col},${info.row}`
      const action = tool === 'addroom' ? 'addroom' : (cells.has(key) ? 'remove' : 'add')
      rectRef.current = { startCol: info.col, startRow: info.row, endCol: info.col, endRow: info.row, action }
      setHoverInfo({ rect: rectRef.current })
    } else if (tool === 'walls') {
      const edge = getEdge(info.col, info.row, info.fx, info.fy, null)
      if (!edge) return
      if (wallStart) {
        // Second tap — draw wall line from start to end
        saveUndoSnapshot()
        const isHoriz = wallStart.axis === 'h'
        if (isHoriz) {
          const dir = wallStart.dir, r = wallStart.row
          const c0 = Math.min(wallStart.col, edge.col), c1 = Math.max(wallStart.col, edge.col)
          for (let c = c0; c <= c1; c++) { const key = `${c},${r}:${dir}`; if (!internalWalls?.has(key)) onToggleWall(key) }
        } else {
          const dir = wallStart.dir, c = wallStart.col
          const r0 = Math.min(wallStart.row, edge.row), r1 = Math.max(wallStart.row, edge.row)
          for (let r = r0; r <= r1; r++) { const key = `${c},${r}:${dir}`; if (!internalWalls?.has(key)) onToggleWall(key) }
        }
        setWallStart(null)
      } else {
        // First click — place single wall + start drag (both desktop and mobile)
        saveUndoSnapshot()
        const axis = (edge.dir === 'N' || edge.dir === 'S') ? 'h' : 'v'
        const key = `${edge.col},${edge.row}:${edge.dir}`
        const erasing = internalWalls?.has(key)
        onToggleWall(key)
        // Enable drag — lock dir + row/col for straight line, track last position for gap-fill
        wallDragRef.current = { erasing, placed: new Set([key]), axis, dir: edge.dir, lockRow: edge.row, lockCol: edge.col, lastCol: edge.col, lastRow: edge.row }
      }
    } else if (tool === 'door') {
      const edge = getDoorEdge(info.col, info.row, info.fx, info.fy)
      if (!edge) return
      saveUndoSnapshot()
      // Check if there's already an opening here — check both key AND opposite direction
      const openKey = `${edge.col},${edge.row}:${edge.dir}`
      const oppDir = { N: 'S', S: 'N', W: 'E', E: 'W' }[edge.dir]
      const nc = edge.dir === 'W' ? edge.col-1 : edge.dir === 'E' ? edge.col+1 : edge.col
      const nr = edge.dir === 'N' ? edge.row-1 : edge.dir === 'S' ? edge.row+1 : edge.row
      const altKey = `${nc},${nr}:${oppDir}`
      if (doorOpenings?.has(openKey)) {
        onRemoveDoor?.(edge.col, edge.row, edge.dir)
        return
      }
      if (doorOpenings?.has(altKey)) {
        onRemoveDoor?.(nc, nr, oppDir)
        return
      }
      if (edge.isBoundary) {
        onAddExteriorDoor?.(edge.col, edge.row, edge.dir)
      } else {
        onAddDoor?.(edge.col, edge.row, edge.dir)
      }
    } else if (tool === 'stairs') {
      if (!cells.has(`${info.col},${info.row}`)) return
      // Check if clicking on an existing stair — remove it instead
      const existingStair = (items ?? []).find(it => {
        if (!it.stairs || it.returnStair) return false
        const sw = it.stairW ?? 3, sd = it.stairD ?? 10
        const rot = isRotatedSideways(it.rotation)
        const ew = rot ? sd : sw, ed = rot ? sw : sd
        return info.col >= it.col && info.col < it.col + ew && info.row >= it.row && info.row < it.row + ed
      })
      if (existingStair) {
        if (window.confirm('Remove these stairs?')) onRemoveStairs?.(existingStair.id)
      } else {
        onAddStairs?.(info.col, info.row, stairRotation)
      }
    } else if (tool === 'resize') {
      // Find which boundary wall the user clicked near
      const edge = getEdge(info.col, info.row, info.fx, info.fy, null, true)
      if (!edge || !edge.isBoundary) return
      saveUndoSnapshot()
      // Collect all cells along this boundary edge (contiguous cells sharing the same wall direction)
      const wallCells = []
      const isHoriz = edge.dir === 'N' || edge.dir === 'S'
      for (const key of cells) {
        const [c, r] = key.split(',').map(Number)
        const nb = edge.dir === 'N' ? `${c},${r-1}` : edge.dir === 'S' ? `${c},${r+1}` : edge.dir === 'W' ? `${c-1},${r}` : `${c+1},${r}`
        if (!cells.has(nb)) {
          if (isHoriz && r === info.row) wallCells.push(key)
          else if (!isHoriz && c === info.col) wallCells.push(key)
        }
      }
      const startPos = isHoriz ? info.row : info.col
      resizeDragRef.current = { wall: edge.dir, wallCells, startPos, currentPos: startPos, isHoriz }
      setHoverInfo({ resize: { ...resizeDragRef.current } })
    } else if (tool === 'label') {
      const key = `${info.col},${info.row}`
      const zoneIdx = roomZones.findIndex(z => z.cells.has(key))
      if (zoneIdx >= 0) {
        const rect = canvasRef.current.getBoundingClientRect()
        setEditingLabel({ zoneIdx, x: e.clientX - rect.left, y: e.clientY - rect.top })
      }
    } else if (tool === 'copy') {
      const key = `${info.col},${info.row}`
      if (!clipboard) {
        // COPY: capture the zone under cursor
        const zoneIdx = roomZones.findIndex(z => z.cells.has(key))
        if (zoneIdx < 0) return
        const zone = roomZones[zoneIdx]
        // Find bounds and make relative
        let minC = Infinity, minR = Infinity
        for (const k of zone.cells) {
          const [c, r] = k.split(',').map(Number)
          minC = Math.min(minC, c); minR = Math.min(minR, r)
        }
        const relCells = new Set()
        for (const k of zone.cells) {
          const [c, r] = k.split(',').map(Number)
          relCells.add(`${c - minC},${r - minR}`)
        }
        // Capture relative internal walls within this zone
        const relWalls = new Set()
        for (const edgeKey of (internalWalls ?? [])) {
          const sep = edgeKey.lastIndexOf(':')
          const cellKey = edgeKey.slice(0, sep)
          if (zone.cells.has(cellKey)) {
            const [c, r] = cellKey.split(',').map(Number)
            relWalls.add(`${c - minC},${r - minR}:${edgeKey.slice(sep + 1)}`)
          }
        }
        let maxC = 0, maxR = 0
        for (const k of zone.cells) {
          const [c, r] = k.split(',').map(Number)
          maxC = Math.max(maxC, c - minC); maxR = Math.max(maxR, r - minR)
        }
        // Capture items within this zone (relative positions)
        const relItems = (items ?? []).filter(it => !it.stairs && zone.cells.has(`${it.col},${it.row}`))
          .map(it => ({ typeKey: it.typeKey, col: it.col - minC, row: it.row - minR, rotation: it.rotation ?? 0, sizeIndex: it.sizeIndex ?? 0, swatchIndex: it.swatchIndex ?? 0 }))
        setClipboard({ cells: relCells, walls: relWalls, items: relItems, w: maxC + 1, d: maxR + 1 })
      } else {
        // PASTE: place copied room at cursor position
        const { cells: relCells, walls: relWalls } = clipboard
        const baseC = info.col, baseR = info.row
        for (const k of relCells) {
          const [dc, dr] = k.split(',').map(Number)
          const key = `${baseC + dc},${baseR + dr}`
          if (!cells.has(key)) onToggleCell(baseC + dc, baseR + dr)
        }
        for (const wk of relWalls) {
          const sep = wk.lastIndexOf(':')
          const [dc, dr] = wk.slice(0, sep).split(',').map(Number)
          const dir = wk.slice(sep + 1)
          const newKey = `${baseC + dc},${baseR + dr}:${dir}`
          if (!internalWalls?.has(newKey)) onToggleWall(newKey)
        }
        // Paste copied items (offset to paste position)
        if (clipboard.items?.length > 0) onPlaceTemplateItems?.(clipboard.items, baseC, baseR)
        setClipboard(null)  // Clear after paste (click again on source to re-copy)
      }
    }
  }

  const handleMove = (e) => {
    // Pan
    if (panStartRef.current) {
      setPan({ x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y })
      return
    }

    const info = getCellFromMouse(e)
    if (!info) { setHoverInfo(null); return }

    if (tool === 'pen') {
      const rect = canvasRef.current.getBoundingClientRect()
      const px = (e.clientX - rect.left - offsetX) / cellSize
      const py = (e.clientY - rect.top - offsetY) / cellSize
      setPenHover({ x: Math.round(px * 4) / 4, y: Math.round(py * 4) / 4 })
      return
    }
    if (tool === 'shape' || tool === 'addroom') {
      if (rectRef.current) {
        rectRef.current.endCol = info.col; rectRef.current.endRow = info.row
        setHoverInfo({ rect: { ...rectRef.current } })
      } else {
        setHoverInfo({ col: info.col, row: info.row })
      }
    } else if (tool === 'walls' || tool === 'door') {
      if (tool === 'door') {
        const edge = getDoorEdge(info.col, info.row, info.fx, info.fy)
        setHoverInfo(edge ? { edge } : null)
      } else if (wallDragRef.current) {
        // Dragging walls — lock to straight line, fill gaps between last and current
        const drag = wallDragRef.current
        const isH = drag.axis === 'h'
        const curC = isH ? info.col : drag.lockCol
        const curR = isH ? drag.lockRow : info.row
        // Fill from last position to current (handles fast cursor movement)
        const steps = isH
          ? Array.from({ length: Math.abs(curC - drag.lastCol) + 1 }, (_, i) => [Math.min(curC, drag.lastCol) + i, curR])
          : Array.from({ length: Math.abs(curR - drag.lastRow) + 1 }, (_, i) => [curC, Math.min(curR, drag.lastRow) + i])
        let anyPlaced = false
        for (const [sc, sr] of steps) {
          const cellKey = `${sc},${sr}`
          const nb = drag.dir === 'N' ? `${sc},${sr-1}` : drag.dir === 'S' ? `${sc},${sr+1}` :
                     drag.dir === 'W' ? `${sc-1},${sr}` : `${sc+1},${sr}`
          if (!cells.has(cellKey) || !cells.has(nb)) continue
          const key = `${sc},${sr}:${drag.dir}`
          if (drag.placed.has(key)) { anyPlaced = true; continue }
          drag.placed.add(key)
          anyPlaced = true
          if (!drag.pending) drag.pending = []
          drag.pending.push({ key, erasing: drag.erasing })
        }
        drag.lastCol = curC; drag.lastRow = curR
        setHoverInfo(anyPlaced ? { edge: { col: curC, row: curR, dir: drag.dir, isBoundary: false } } : null)
        if (drag.pending?.length && !wallDragRafRef.current) {
          wallDragRafRef.current = requestAnimationFrame(() => {
            wallDragRafRef.current = null
            const pending = wallDragRef.current?.pending ?? []
            if (wallDragRef.current) wallDragRef.current.pending = []
            for (const { key: k } of pending) onToggleWall(k)
          })
        }
      } else {
        const edge = getEdge(info.col, info.row, info.fx, info.fy, null, false)
        setHoverInfo(edge ? { edge } : null)
      }
    } else if (tool === 'resize') {
      if (resizeDragRef.current) {
        const r = resizeDragRef.current
        r.currentPos = r.isHoriz ? info.row : info.col
        setHoverInfo({ resize: { ...r } })
      } else {
        // Show hover for boundary edges
        const edge = getEdge(info.col, info.row, info.fx, info.fy, null, true)
        setHoverInfo(edge?.isBoundary ? { edge, resize: true } : null)
      }
    } else if (tool === 'stairs' || tool === 'copy') {
      setHoverInfo({ col: info.col, row: info.row })
    }
  }

  const handleUp = () => {
    panStartRef.current = null
    if (rectRef.current) {
      const { startCol, startRow, endCol, endRow, action } = rectRef.current
      const c0 = Math.min(startCol, endCol), c1 = Math.max(startCol, endCol)
      const r0 = Math.min(startRow, endRow), r1 = Math.max(startRow, endRow)

      if (action === 'addroom') {
        // Add Room: add cells, then add internal walls where new room
        // touches EXISTING cells (shared edges become internal walls)
        // First, note which cells already exist (neighbors)
        const existingBefore = new Set(cells)
        // Add all cells in the rectangle
        for (let c = c0; c <= c1; c++)
          for (let r = r0; r <= r1; r++)
            if (!cells.has(`${c},${r}`)) onToggleCell(c, r)
        // Now add internal walls ONLY where the new room borders existing floor
        // (not at outer edges — those get boundary walls automatically)
        const wallsToAdd = []
        for (let c = c0; c <= c1; c++) {
          if (existingBefore.has(`${c},${r0 - 1}`)) wallsToAdd.push(`${c},${r0}:N`)
          if (existingBefore.has(`${c},${r1 + 1}`)) wallsToAdd.push(`${c},${r1}:S`)
        }
        for (let r = r0; r <= r1; r++) {
          if (existingBefore.has(`${c0 - 1},${r}`)) wallsToAdd.push(`${c0},${r}:W`)
          if (existingBefore.has(`${c1 + 1},${r}`)) wallsToAdd.push(`${c1},${r}:E`)
        }
        // Add walls (not toggle — only add if not already present)
        for (const wk of wallsToAdd) {
          if (!internalWalls?.has(wk)) onToggleWall(wk)
        }
      } else {
        for (let c = c0; c <= c1; c++)
          for (let r = r0; r <= r1; r++) {
            const key = `${c},${r}`
            if (action === 'add' && !cells.has(key)) onToggleCell(c, r)
            if (action === 'remove' && cells.has(key)) onToggleCell(c, r)
          }
      }
      rectRef.current = null; setHoverInfo(null)
    }
    // Apply resize drag
    if (resizeDragRef.current) {
      const r = resizeDragRef.current
      const delta = r.currentPos - r.startPos
      if (delta !== 0) {
        // Expand or shrink: add/remove rows of cells along the wall
        for (const key of r.wallCells) {
          const [c, row] = key.split(',').map(Number)
          if (r.wall === 'S') {
            // Dragging south wall: add cells below or remove from bottom
            for (let d = 1; d <= Math.abs(delta); d++) {
              const nr = delta > 0 ? row + d : row + 1 - d
              if (delta > 0 && !cells.has(`${c},${nr}`)) onToggleCell(c, nr)
              if (delta < 0 && cells.has(`${c},${nr}`)) onToggleCell(c, nr)
            }
          } else if (r.wall === 'N') {
            for (let d = 1; d <= Math.abs(delta); d++) {
              const nr = delta < 0 ? row - d : row - 1 + d
              if (delta < 0 && !cells.has(`${c},${nr}`)) onToggleCell(c, nr)
              if (delta > 0 && cells.has(`${c},${nr}`)) onToggleCell(c, nr)
            }
          } else if (r.wall === 'E') {
            for (let d = 1; d <= Math.abs(delta); d++) {
              const nc = delta > 0 ? c + d : c + 1 - d
              if (delta > 0 && !cells.has(`${nc},${row}`)) onToggleCell(nc, row)
              if (delta < 0 && cells.has(`${nc},${row}`)) onToggleCell(nc, row)
            }
          } else if (r.wall === 'W') {
            for (let d = 1; d <= Math.abs(delta); d++) {
              const nc = delta < 0 ? c - d : c - 1 + d
              if (delta < 0 && !cells.has(`${nc},${row}`)) onToggleCell(nc, row)
              if (delta > 0 && cells.has(`${nc},${row}`)) onToggleCell(nc, row)
            }
          }
        }
      }
      resizeDragRef.current = null; setHoverInfo(null)
    }
    wallDragRef.current = null
  }

  // Zoom with scroll wheel
  const handleWheel = (e) => {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 1.12 : 0.89
    setZoom(z => Math.max(0.3, Math.min(5, z * delta)))
  }

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768
  const sideW = isMobile ? canvasSize.w : 170
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false)
  const toolBtn = (active) => ({
    display: 'flex', alignItems: 'center', gap: 8,
    padding: isMobile ? '7px 10px' : '9px 12px', borderRadius: 8, border: 'none', width: '100%',
    background: active ? '#2a8a5a20' : 'transparent',
    color: active ? '#50c878' : '#606080',
    fontWeight: active ? 700 : 600, fontSize: isMobile ? 11 : 12,
    cursor: 'pointer', fontFamily: "'Outfit',sans-serif",
    textAlign: 'left', outline: active ? '1px solid #2a8a5a40' : 'none',
  })

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 300, background: '#0c0c1a', display: 'flex', flexDirection: isMobile ? 'column' : 'row', fontFamily: "'Outfit',sans-serif" }}>

      {/* Mobile: compact top toolbar */}
      {isMobile && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 8px', borderBottom: '1px solid #1a1a2a', flexShrink: 0, overflowX: 'auto' }}>
          <button onClick={onDone} style={{ padding: '6px 10px', borderRadius: 6, border: 'none', background: '#2a8a5a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>← Back</button>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#60d888', padding: '3px 8px', background: '#2a5a4a', borderRadius: 4, flexShrink: 0 }}>
            {activeFloorLevel === 0 ? 'Ground' : activeFloorLevel < 0 ? `B${-activeFloorLevel}` : `F${activeFloorLevel + 1}`}
          </span>
          {PRIMARY_TOOLS.map(t => (
            <button key={t.id} onClick={() => setTool(tool === t.id ? null : t.id)} style={{
              padding: '6px 10px', borderRadius: 6, border: 'none', flexShrink: 0,
              background: tool === t.id ? 'rgba(120,90,238,0.2)' : 'rgba(255,255,255,0.06)',
              color: tool === t.id ? '#a090ff' : '#7070a0',
              fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
            }}>{t.icon} {t.label}</button>
          ))}
          {/* Action buttons */}
          {tool === 'stairs' && (
            <button onClick={() => setStairRotation(r => (r + 90) % 360)} style={{
              padding: '6px 10px', borderRadius: 6, border: 'none', flexShrink: 0,
              background: 'rgba(180,140,80,0.2)', color: '#c0a060',
              fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
            }}>↻ {stairRotation}°</button>
          )}
          <button onClick={() => { const snap = undoStackRef.current.pop(); if (snap) { redoStackRef.current.push({ cells: new Set(cells), internalWalls: new Set(internalWalls ?? []), doorOpenings: new Set(doorOpenings ?? []) }); onRestoreSnapshot?.(snap) } }} style={{
            padding: '6px 8px', borderRadius: 6, border: 'none', flexShrink: 0,
            background: 'rgba(255,255,255,0.06)', color: '#7070a0',
            fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
          }}>↩</button>
          <button onClick={() => setShowMeasurements(v => !v)} style={{
            padding: '6px 8px', borderRadius: 6, border: 'none', flexShrink: 0,
            background: showMeasurements ? 'rgba(40,90,70,0.3)' : 'rgba(255,255,255,0.06)',
            color: showMeasurements ? '#60d888' : '#505070',
            fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
          }}>📏</button>
          <button onClick={() => setMobileToolsOpen(v => !v)} style={{
            padding: '6px 10px', borderRadius: 6, border: 'none', flexShrink: 0,
            background: mobileToolsOpen ? '#1a1a30' : 'rgba(255,255,255,0.06)',
            color: '#6060a0', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
          }}>···</button>
        </div>
      )}

      {/* Mobile: expandable tools panel */}
      {isMobile && mobileToolsOpen && (
        <div style={{ maxHeight: '50vh', overflowY: 'auto', borderBottom: '1px solid #1a1a2a', padding: '6px', background: '#0c0c1a' }}>
          {SECONDARY_TOOLS.map(t => (
            <button key={t.id} onClick={() => { setTool(tool === t.id ? null : t.id); setMobileToolsOpen(false) }} style={toolBtn(tool === t.id)}>
              <span style={{ fontSize: 14, width: 18, textAlign: 'center' }}>{t.icon}</span><span>{t.label}</span>
            </button>
          ))}
          <div style={{ height: 1, background: '#1e1e30', margin: '6px 0' }} />
          {/* Floor management */}
          {(() => {
            const allFloors = Object.entries(allRoomsData ?? {})
              .map(([id, r]) => ({ roomId: Number(id), level: r.level ?? 0 }))
              .sort((a, b) => a.level - b.level)
              .filter((f, i, arr) => i === 0 || f.level !== arr[i-1].level)
            const curIdx = allFloors.findIndex(f => f.level === activeFloorLevel)
            return (
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', padding: '4px 8px' }}>
                <button onClick={() => { if (curIdx > 0) onSwitchFloor?.(allFloors[curIdx-1].roomId, allFloors[curIdx-1].level) }}
                  disabled={curIdx <= 0}
                  style={{ padding: '6px 10px', borderRadius: 6, border: 'none', background: curIdx > 0 ? '#2a3a4a' : '#12122a', color: curIdx > 0 ? '#80c0ff' : '#303050', fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>▼</button>
                <span style={{ flex: 1, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#c0c0e0' }}>
                  {activeFloorLevel === 0 ? 'Ground' : activeFloorLevel < 0 ? `B${-activeFloorLevel}` : `F${activeFloorLevel+1}`}
                  <span style={{ color: '#606080', fontWeight: 400 }}> · {allFloors.length} floors</span>
                </span>
                <button onClick={() => { if (curIdx < allFloors.length - 1) onSwitchFloor?.(allFloors[curIdx+1].roomId, allFloors[curIdx+1].level) }}
                  disabled={curIdx >= allFloors.length - 1}
                  style={{ padding: '6px 10px', borderRadius: 6, border: 'none', background: curIdx < allFloors.length-1 ? '#2a3a4a' : '#12122a', color: curIdx < allFloors.length-1 ? '#80c0ff' : '#303050', fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>▲</button>
                <button onClick={() => setNewFloorPrompt('above')}
                  style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #2a2a40', background: '#12122a', color: '#607080', fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>+</button>
              </div>
            )
          })()}
          <div style={{ height: 1, background: '#1e1e30', margin: '6px 0' }} />
          {/* Unit toggle + workspace */}
          <div style={{ display: 'flex', gap: 4, padding: '4px 8px' }}>
            <button onClick={() => setUnitSystem(u => u === 'imperial' ? 'metric' : 'imperial')} style={{
              padding: '6px 12px', borderRadius: 6, border: '1px solid #2a2a40', background: '#12122a', color: '#8080a0', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            }}>{unitSystem === 'imperial' ? 'ft → m' : 'm → ft'}</button>
          </div>
        </div>
      )}

      {/* Desktop: full sidebar */}
      {!isMobile && <div style={{ width: sideW, borderRight: '1px solid #1a1a2a', padding: '10px 6px', display: 'flex', flexDirection: 'column', gap: 2, flexShrink: 0, overflowY: 'auto' }}>
        <div style={{ padding: '8px 10px 4px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: '#d0d0e0' }}>Floor Plan</span>
          <span style={{
            padding: '3px 10px', borderRadius: 6, fontSize: 11, fontWeight: 700,
            background: '#2a5a4a', color: '#60d888',
          }}>{activeFloorLevel === 0 ? 'Ground' : activeFloorLevel < 0 ? `B${-activeFloorLevel}` : `Floor ${activeFloorLevel + 1}`}</span>
        </div>

        {/* Floor switcher — compact ▼ name ▲ */}
        {(() => {
          const allFloors = Object.entries(allRoomsData ?? {})
            .map(([id, r]) => ({ roomId: Number(id), level: r.level ?? 0 }))
            .sort((a, b) => a.level - b.level)
            .filter((f, i, arr) => i === 0 || f.level !== arr[i-1].level)
          const curIdx = allFloors.findIndex(f => f.level === activeFloorLevel)
          const canUp = curIdx < allFloors.length - 1
          const canDown = curIdx > 0
          const floorName = activeFloorLevel === 0 ? 'Ground' : activeFloorLevel < 0 ? `B${-activeFloorLevel}` : `F${activeFloorLevel + 1}`
          return (
            <div style={{ margin: '0 6px 4px', display: 'flex', alignItems: 'center', gap: 2 }}>
              <button onClick={() => { if (canDown) onSwitchFloor?.(allFloors[curIdx - 1].roomId, allFloors[curIdx - 1].level) }}
                disabled={!canDown}
                style={{ width: 24, height: 24, borderRadius: 4, border: 'none', background: canDown ? '#2a3a4a' : '#12122a', color: canDown ? '#80c0ff' : '#303050', fontSize: 12, fontWeight: 800, cursor: canDown ? 'pointer' : 'default', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>▼</button>
              <div style={{ flex: 1, textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#c0c0e0' }}>{floorName}</div>
              <button onClick={() => { if (canUp) onSwitchFloor?.(allFloors[curIdx + 1].roomId, allFloors[curIdx + 1].level) }}
                disabled={!canUp}
                style={{ width: 24, height: 24, borderRadius: 4, border: 'none', background: canUp ? '#2a3a4a' : '#12122a', color: canUp ? '#80c0ff' : '#303050', fontSize: 12, fontWeight: 800, cursor: canUp ? 'pointer' : 'default', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>▲</button>
              <button onClick={() => setNewFloorPrompt('above')} title="Add floor"
                style={{ width: 24, height: 24, borderRadius: 4, border: '1px solid #2a2a40', background: '#12122a', color: '#607080', fontSize: 14, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</button>
            </div>
          )
        })()}
        {/* Delete floors — only show when multiple floors exist */}
        {Object.keys(allRoomsData ?? {}).length > 1 && (() => {
          const allFloors = Object.entries(allRoomsData ?? {})
            .map(([id, r]) => ({ roomId: Number(id), level: r.level ?? 0 }))
            .sort((a, b) => a.level - b.level)
            .filter((f, i, arr) => i === 0 || f.level !== arr[i-1].level)
          return allFloors.length > 1 && (
            <div style={{ margin: '0 6px 6px' }}>
              <button onClick={() => { setDeleteMode(d => !d); setDeleteSelection(new Set()) }} style={{
                width: '100%', padding: '5px', borderRadius: 4,
                border: `1px solid ${deleteMode ? '#5a2a2a' : '#2a2a40'}`,
                background: deleteMode ? '#2a1515' : '#12122a',
                color: deleteMode ? '#e06060' : '#707090',
                cursor: 'pointer', fontSize: 10, fontWeight: 600, fontFamily: 'inherit',
              }}>{deleteMode ? '✕ Cancel Delete' : '🗑 Delete Floors...'}</button>
              {deleteMode && (
                <div style={{ marginTop: 4 }}>
                  <div style={{ display: 'flex', gap: 2, flexWrap: 'wrap', background: '#1a1218', borderRadius: 6, padding: 3, maxHeight: 100, overflowY: 'auto', marginBottom: 4 }}>
                    {allFloors.map(f => {
                      const isCurrent = f.level === activeFloorLevel
                      const isSelected = deleteSelection.has(f.roomId)
                      return (
                        <button key={f.roomId} disabled={isCurrent}
                          onClick={() => setDeleteSelection(prev => {
                            const next = new Set(prev)
                            next.has(f.roomId) ? next.delete(f.roomId) : next.add(f.roomId)
                            return next
                          })}
                          title={isCurrent ? "Can't delete the floor you're on" : `${isSelected ? 'Deselect' : 'Select'} ${f.level < 0 ? `B${-f.level}` : `F${f.level + 1}`}`}
                          style={{
                            flex: 1, minWidth: 28, padding: '5px 6px', borderRadius: 4, border: 'none',
                            fontSize: 10, fontWeight: 700, cursor: isCurrent ? 'not-allowed' : 'pointer',
                            fontFamily: 'inherit',
                            background: isSelected ? '#5a2a2a' : isCurrent ? '#1a1a2a' : 'transparent',
                            color: isSelected ? '#ff6060' : isCurrent ? '#303050' : '#707090',
                            opacity: isCurrent ? 0.4 : 1,
                          }}>{f.level < 0 ? `B${-f.level}` : `F${f.level + 1}`}</button>
                      )
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 3 }}>
                    <button onClick={() => {
                      const all = allFloors.filter(f => f.level !== activeFloorLevel).map(f => f.roomId)
                      setDeleteSelection(new Set(all))
                    }} style={{
                      flex: 1, padding: '4px', borderRadius: 4, border: '1px solid #3a2020',
                      background: '#1a1010', color: '#c06060', cursor: 'pointer', fontSize: 9,
                      fontWeight: 600, fontFamily: 'inherit',
                    }}>Select All</button>
                    <button disabled={deleteSelection.size === 0} onClick={() => {
                      const count = deleteSelection.size
                      if (!window.confirm(`Delete ${count} floor${count > 1 ? 's' : ''}? This cannot be undone.`)) return
                      onDeleteFloors?.([...deleteSelection])
                      setDeleteSelection(new Set())
                      setDeleteMode(false)
                    }} style={{
                      flex: 1, padding: '4px', borderRadius: 4, border: '1px solid #5a2020',
                      background: deleteSelection.size > 0 ? '#3a1515' : '#1a1010',
                      color: deleteSelection.size > 0 ? '#ff5050' : '#503030',
                      cursor: deleteSelection.size > 0 ? 'pointer' : 'not-allowed',
                      fontSize: 9, fontWeight: 700, fontFamily: 'inherit',
                    }}>Delete {deleteSelection.size > 0 ? `(${deleteSelection.size})` : ''}</button>
                  </div>
                </div>
              )}
            </div>
          )
        })()}

        {/* Measurements toggle + unit system */}
        <div style={{ display: 'flex', gap: 3, margin: '2px 6px' }}>
          <button onClick={() => setShowMeasurements(v => !v)} style={{
            flex: 1, padding: '4px 8px', borderRadius: 4,
            border: `1px solid ${showMeasurements ? '#2a5a4a' : '#2a2a40'}`,
            background: showMeasurements ? '#1a3a2a' : '#12122a',
            color: showMeasurements ? '#60d888' : '#505070',
            cursor: 'pointer', fontSize: 10, fontWeight: 600, fontFamily: 'inherit',
          }}>📏 {showMeasurements ? 'ON' : 'OFF'}</button>
          <button onClick={() => setUnitSystem(u => u === 'imperial' ? 'metric' : 'imperial')} style={{
            padding: '4px 8px', borderRadius: 4, border: '1px solid #2a2a40',
            background: '#12122a', color: '#8080a0',
            cursor: 'pointer', fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
          }}>{unitSystem === 'imperial' ? 'ft' : 'm'}</button>
        </div>

        <div style={{ height: 1, background: '#1e1e30', margin: '2px 10px' }} />

        {/* ── 4 Primary tools (2×2 grid) ─────────────────────── */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, padding: '4px 8px' }}>
          {PRIMARY_TOOLS.map(t => (
            <button key={t.id} onClick={() => setTool(tool === t.id ? null : t.id)} title={t.desc} style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
              padding: '8px 4px', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit',
              border: tool === t.id ? '1.5px solid #7a5aee' : '1px solid #2a2a40',
              background: tool === t.id ? 'rgba(120,90,238,0.18)' : '#12122a',
              color: tool === t.id ? '#a090ff' : '#7070a0',
              fontSize: 10, fontWeight: 600,
            }}>
              <span style={{ fontSize: 18, lineHeight: 1 }}>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Shape stamps — visible when Floor Shape tool is active */}
        {tool === 'pen' && (
          <div style={{ padding: '2px 8px 4px', flexShrink: 0 }}>
            <div style={{ fontSize: 9, color: '#505070', marginBottom: 3, fontWeight: 600 }}>PEN MODE</div>
            <div style={{ display: 'flex', gap: 3 }}>
              {[{ id: 'add', label: '＋ Add', color: '#60c0ff' }, { id: 'subtract', label: '− Subtract', color: '#ff6060' }, { id: 'edit', label: '✎ Edit', color: '#ffa040' }].map(m => (
                <button key={m.id} onClick={() => setPenMode(m.id)} style={{
                  padding: '4px 10px', borderRadius: 4, border: `1px solid ${penMode === m.id ? m.color + '60' : '#2a2a40'}`, fontSize: 10,
                  background: penMode === m.id ? m.color + '20' : '#12122a', color: penMode === m.id ? m.color : '#606080',
                  cursor: 'pointer', fontFamily: 'inherit', fontWeight: penMode === m.id ? 700 : 400,
                }}>{m.label}</button>
              ))}
            </div>
            <div style={{ fontSize: 9, color: '#404060', marginTop: 4, lineHeight: 1.4 }}>
              {penMode === 'add' ? 'Click to place points. Close shape to add floor area.' : penMode === 'subtract' ? 'Draw a shape to cut out floor area.' : 'Click and drag points to move them.'}
              <br/>Backspace = undo point · Escape = cancel
            </div>
          </div>
        )}
        {tool === 'shape' && (
          <div style={{ padding: '2px 8px 4px', flexShrink: 0 }}>
            <div style={{ fontSize: 9, color: '#505070', marginBottom: 3, fontWeight: 600 }}>SHAPE STAMPS</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
              <button onClick={() => setActiveShape(null)} style={{
                padding: '3px 7px', borderRadius: 4, border: '1px solid #2a2a40', fontSize: 10,
                background: !activeShape ? '#2a2a5a' : '#12122a', color: !activeShape ? '#a0a0f0' : '#606080',
                cursor: 'pointer', fontFamily: 'inherit',
              }}>▦ Rect</button>
              {SHAPE_STAMPS.map(s => (
                <button key={s.id} onClick={() => setActiveShape(activeShape === s.id ? null : s.id)} style={{
                  padding: '3px 7px', borderRadius: 4, border: '1px solid #2a2a40', fontSize: 10,
                  background: activeShape === s.id ? '#2a2a5a' : '#12122a', color: activeShape === s.id ? '#a0a0f0' : '#606080',
                  cursor: 'pointer', fontFamily: 'inherit',
                }}>{s.icon} {s.label}</button>
              ))}
            </div>
            {activeShape && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <span style={{ fontSize: 9, color: '#505070' }}>Size</span>
                <input type="range" min={4} max={20} value={shapeSize} onChange={e => setShapeSize(Number(e.target.value))}
                  style={{ flex: 1, height: 12 }} />
                <span style={{ fontSize: 10, color: '#808090', minWidth: 20 }}>{shapeSize}</span>
              </div>
            )}
          </div>
        )}

        {/* ── "More tools" overflow toggle ─────────────────── */}
        <button onClick={() => setShowMoreTools(p => !p)} style={{
          width: 'calc(100% - 16px)', margin: '2px 8px',
          padding: '5px 8px', display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 5, border: '1px solid #2a2a40', borderRadius: 5,
          background: showMoreTools ? '#1a1a30' : '#12122a',
          color: '#6060a0', cursor: 'pointer', fontFamily: 'inherit', fontSize: 10, fontWeight: 600,
        }}>
          <span style={{ fontSize: 13 }}>{showMoreTools ? '▲' : '···'}</span>
          {showMoreTools ? 'Less' : 'More tools'}
        </button>
        {showMoreTools && (
          <div style={{ padding: '0 0 4px' }}>
            {SECONDARY_TOOLS.map(t => (
              <button key={t.id} onClick={() => setTool(tool === t.id ? null : t.id)} style={toolBtn(tool === t.id)} title={t.desc}>
                <span style={{ fontSize: 15, width: 20, textAlign: 'center', flexShrink: 0 }}>{t.icon}</span>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Divider */}
        {/* Background image controls */}
        {bgImage && (
          <div style={{ padding: '4px 10px', fontSize: 11, color: '#505070' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
              <span>Opacity</span>
              <input type="range" min={0} max={100} value={(bgImage.opacity ?? 0.35) * 100}
                onChange={e => setBgImage(prev => ({ ...prev, opacity: e.target.value / 100 }))}
                style={{ flex: 1, height: 14 }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span>Scale</span>
              <input type="range" min={20} max={300} value={bgScale * 100}
                onChange={e => setBgScale(e.target.value / 100)}
                style={{ flex: 1, height: 14 }}
              />
              <button onClick={() => setBgImage(null)} style={{ background: 'none', border: 'none', color: '#ff6060', cursor: 'pointer', fontSize: 11 }}>✕</button>
            </div>
          </div>
        )}

        {/* Room type labels — click a zone on the canvas, then click a label to name it */}
        <div style={{ height: 1, background: '#1e1e30', margin: '6px 10px' }} />
        <div style={{ padding: '2px 10px', fontSize: 10, fontWeight: 700, color: '#505070', textTransform: 'uppercase', letterSpacing: 0.5 }}>Room Labels</div>
        <div style={{ fontSize: 9, color: '#404060', padding: '0 10px 4px' }}>
          {selectedZoneIdx != null
            ? <span>Selected: <strong style={{ color: '#a0a0c0' }}>{roomZoneLabels?.[`zone_${roomZones[selectedZoneIdx]?.id}`] || `Room ${selectedZoneIdx + 1}`}</strong> — click a label</span>
            : 'Click a room on the plan to select it, then click a label'}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, padding: '0 6px 4px', flexShrink: 0 }}>
          {[
            { id: 'kitchen', label: 'Kitchen', icon: '🍳' },
            { id: 'living', label: 'Living Room', icon: '🛋' },
            { id: 'bedroom', label: 'Bedroom', icon: '🛏' },
            { id: 'bathroom', label: 'Bathroom', icon: '🚿' },
            { id: 'dining', label: 'Dining Room', icon: '🍽' },
            { id: 'office', label: 'Office', icon: '💻' },
            { id: 'entry', label: 'Entryway', icon: '🚪' },
            { id: 'hallway', label: 'Hallway', icon: '🚶' },
            { id: 'laundry', label: 'Laundry', icon: '🧺' },
            { id: 'garage', label: 'Garage', icon: '🚗' },
            { id: 'closet', label: 'Closet', icon: '👔' },
            { id: 'nursery', label: 'Nursery', icon: '👶' },
            { id: 'guest', label: 'Guest Room', icon: '🏨' },
            { id: 'patio', label: 'Patio', icon: '☀️' },
            { id: 'storage', label: 'Storage', icon: '📦' },
          ].map(rt => (
            <button key={rt.id}
              onClick={() => {
                if (selectedZoneIdx != null) onSetZoneLabel?.(selectedZoneIdx, rt.label)
                else if (roomZones.length === 1) onSetZoneLabel?.(0, rt.label)
              }}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', rt.label)
                setDraggingLabel({ label: rt.label, icon: rt.icon })
              }}
              onDragEnd={() => setDraggingLabel(null)}
              style={{
                padding: '3px 8px', borderRadius: 5, border: '1px solid #2a2a40',
                background: '#12122a', color: '#808090', cursor: 'grab',
                fontSize: 10, fontFamily: 'inherit', whiteSpace: 'nowrap',
              }}>
              {rt.icon} {rt.label}
            </button>
          ))}
        </div>

        {/* Building templates (full floor plans) */}
        <div style={{ height: 1, background: '#1e1e30', margin: '6px 10px' }} />
        <div style={{ padding: '2px 10px', fontSize: 10, fontWeight: 700, color: '#505070', textTransform: 'uppercase', letterSpacing: 0.5 }}>Buildings</div>
        <div style={{ padding: '0 0 4px', flexShrink: 0 }}>
          {BUILDING_TEMPLATES.map(b => (
            <button key={b.id} onClick={() => {
              if (cells.size > 0 && !window.confirm(`Load "${b.name}"? This replaces the current floor plan.`)) return
              onLoadBuilding?.(b)
            }} title={`${b.name}: ${b.desc} (${b.floors.length} floor${b.floors.length > 1 ? 's' : ''})`}
              style={toolBtn(false)}>
              <span style={{ fontSize: 15, width: 20, textAlign: 'center', flexShrink: 0 }}>{b.icon}</span>
              <span>{b.name}</span>
              <span style={{ marginLeft: 'auto', fontSize: 9, color: '#505070' }}>{b.floors.length}F</span>
            </button>
          ))}
        </div>

        {/* Import — collapsible, above export */}
        <button onClick={() => setShowImport(showImport === 'menu' ? false : 'menu')} style={{
          ...toolBtn(false), fontSize: 10, padding: '6px 12px', color: '#505070',
        }}>
          <span style={{ fontSize: 12 }}>{showImport === 'menu' ? '▼' : '▶'}</span>
          <span>Import</span>
        </button>
        {showImport === 'menu' && <>
        <button onClick={() => fileInputRef.current?.click()} style={toolBtn(false)} title="Trace over a floor plan image">
          <span style={{ fontSize: 13, width: 20, textAlign: 'center' }}>📷</span><span>Trace Image</span>
        </button>
        <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => { const file = e.target.files?.[0]; if (!file) return; const img = new Image(); img.onload = () => setBgImage({ img, opacity: 0.35 }); img.src = URL.createObjectURL(file); e.target.value = '' }} />
        <button onClick={() => setShowImport('dims')} style={toolBtn(false)} title="Add room by dimensions">
          <span style={{ fontSize: 13, width: 20, textAlign: 'center' }}>📐</span><span>Room Size</span>
        </button>
        <button onClick={() => roomPlanInputRef.current?.click()} style={toolBtn(false)} title="Import LiDAR scan">
          <span style={{ fontSize: 13, width: 20, textAlign: 'center' }}>📱</span><span>LiDAR Scan</span>
        </button>
        <input ref={roomPlanInputRef} type="file" accept=".json,.zip" style={{ display: 'none' }}
          onChange={e => { const file = e.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = (ev) => { try { const data = JSON.parse(ev.target.result); const walls = data.walls ?? data.rooms?.[0]?.walls ?? []; if (walls.length === 0) { alert('No walls found'); return }; let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity; for (const w of walls) { const pts = w.start ? [w.start, w.end] : w.vertices ?? []; for (const p of pts) { const x = p.x ?? p[0] ?? 0, z = p.z ?? p[2] ?? p.y ?? 0; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z) } }; const scale = 3.281; const w = Math.ceil((maxX - minX) * scale), d = Math.ceil((maxZ - minZ) * scale); if (w > 0 && d > 0 && w < 200 && d < 200) { onResizeGrid?.(Math.max(gridW, w + 2), Math.max(gridD, d + 2)); for (let c = 1; c <= w; c++) for (let r = 1; r <= d; r++) if (!cells.has(`${c},${r}`)) onToggleCell(c, r); alert(`Imported ${w}×${d} ft`) } } catch (err) { alert('Parse error: ' + err.message) } }; reader.readAsText(file); e.target.value = '' }} />
        </>}

        {/* Export */}
        <div style={{ height: 1, background: '#1e1e30', margin: '6px 10px' }} />
        <button onClick={() => exportFloorPlanPNG(cells, internalWalls, gridW, gridD, roomZones, roomZoneLabels, items)}
          style={{ margin: '0 6px', padding: '8px', borderRadius: 6, border: '1px solid #2a2a40', background: '#12122a', color: '#707090', cursor: 'pointer', fontSize: 11, fontWeight: 600, fontFamily: 'inherit', width: 'calc(100% - 12px)' }}>
          📄 Export Floor Plan (PNG)
        </button>

        <div style={{ flex: 1 }} />

        {/* Workspace size */}
        <div style={{ padding: '4px 10px', fontSize: 10, color: '#404060' }}>
          <div style={{ marginBottom: 3, fontWeight: 600 }}>Workspace</div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="number" min={10} max={200} value={gridInput.w}
              onChange={e => setGridInput(g => ({ ...g, w: Number(e.target.value) || gridW }))}
              style={{ width: 40, padding: '3px 4px', borderRadius: 3, border: '1px solid #2a2a40', background: '#12122a', color: '#b0b0c0', fontSize: 10, textAlign: 'center', fontFamily: 'inherit' }}
            />
            <span>×</span>
            <input type="number" min={10} max={200} value={gridInput.d}
              onChange={e => setGridInput(g => ({ ...g, d: Number(e.target.value) || gridD }))}
              style={{ width: 40, padding: '3px 4px', borderRadius: 3, border: '1px solid #2a2a40', background: '#12122a', color: '#b0b0c0', fontSize: 10, textAlign: 'center', fontFamily: 'inherit' }}
            />
            <span>ft</span>
            <button onClick={() => onResizeGrid?.(Math.max(10, Math.min(200, gridInput.w)), Math.max(10, Math.min(200, gridInput.d)))}
              disabled={gridInput.w === gridW && gridInput.d === gridD}
              style={{ padding: '3px 8px', borderRadius: 3, border: '1px solid #2a2a40', background: (gridInput.w !== gridW || gridInput.d !== gridD) ? '#2a5a4a' : '#12122a', color: (gridInput.w !== gridW || gridInput.d !== gridD) ? '#50c878' : '#404060', cursor: 'pointer', fontSize: 9, fontWeight: 700, fontFamily: 'inherit' }}>
              Set
            </button>
          </div>
        </div>

        {/* Zoom controls */}
        <div style={{ display: 'flex', gap: 4, padding: '4px 10px' }}>
          <button onClick={() => setZoom(z => Math.min(5, z * 1.25))} style={{ flex: 1, padding: '4px', borderRadius: 4, border: '1px solid #2a2a40', background: '#12122a', color: '#a0a0c0', cursor: 'pointer', fontSize: 13 }}>+</button>
          <button onClick={() => setZoom(1)} style={{ flex: 1, padding: '4px', borderRadius: 4, border: '1px solid #2a2a40', background: '#12122a', color: '#a0a0c0', cursor: 'pointer', fontSize: 10 }}>{Math.round(zoom*100)}%</button>
          <button onClick={() => setZoom(z => Math.max(0.3, z * 0.8))} style={{ flex: 1, padding: '4px', borderRadius: 4, border: '1px solid #2a2a40', background: '#12122a', color: '#a0a0c0', cursor: 'pointer', fontSize: 13 }}>−</button>
        </div>

        <button onClick={() => {
          // Validate: check for stairs clipping outside room bounds
          const errors = []
          for (const it of (items ?? [])) {
            if (!it.stairs || it.returnStair) continue
            const sw = it.stairW ?? 3, sd = it.stairD ?? 5
            const rot = isRotatedSideways(it.rotation)
            const ew = rot ? sd : sw, ed = rot ? sw : sd
            for (let dc = 0; dc < ew; dc++)
              for (let dr = 0; dr < ed; dr++)
                if (!cells.has(`${it.col + dc},${it.row + dr}`))
                  errors.push(`Stairs at (${it.col},${it.row}) extend outside the floor`)
          }
          if (errors.length > 0) {
            alert('Fix before leaving:\n\n' + [...new Set(errors)].join('\n'))
            return
          }
          onDone()
        }} style={{
          padding: '10px', borderRadius: 8, border: 'none', margin: '6px',
          background: '#2a8a5a', color: '#fff', fontSize: 13, fontWeight: 700,
          cursor: 'pointer', fontFamily: 'inherit',
        }}>← Back to Builder</button>
      </div>}

      {/* Canvas */}
      <div ref={containerRef} style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerLeave={handleUp}
          style={{ touchAction: 'none' }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const label = e.dataTransfer.getData('text/plain')
            if (!label) return
            const info = getCellFromMouse(e)
            if (!info) return
            const key = `${Math.floor(info.col)},${Math.floor(info.row)}`
            const zIdx = roomZones.findIndex(z => z.cells.has(key))
            if (zIdx >= 0) {
              onSetZoneLabel?.(zIdx, label)
              setSelectedZoneIdx(zIdx)
            }
            setDraggingLabel(null)
          }}
          onDoubleClick={(e) => {
            const info = getCellFromMouse(e)
            if (!info) return
            const key = `${info.col},${info.row}`
            const zoneIdx = roomZones.findIndex(z => z.cells.has(key))
            if (zoneIdx >= 0) {
              // Check if clicking near the dimension ruler — open size editor
              const zone = roomZones[zoneIdx]
              let zMinC = Infinity, zMinR = Infinity, zMaxC = -Infinity, zMaxR = -Infinity
              for (const k of zone.cells) { const [c, r] = k.split(',').map(Number); zMinC = Math.min(zMinC, c); zMinR = Math.min(zMinR, r); zMaxC = Math.max(zMaxC, c); zMaxR = Math.max(zMaxR, r) }
              const zW = zMaxC - zMinC + 1, zD = zMaxR - zMinR + 1
              const rect = canvasRef.current.getBoundingClientRect()
              setEditingDimension({ zoneIdx, x: e.clientX - rect.left, y: e.clientY - rect.top, w: zW, d: zD, minC: zMinC, minR: zMinR, maxC: zMaxC, maxR: zMaxR })
            }
          }}
          onWheel={handleWheel}
          onContextMenu={e => e.preventDefault()}
          onMouseLeave={() => { setHoverInfo(null); rectRef.current = null; wallDragRef.current = null; resizeDragRef.current = null; panStartRef.current = null }}
          onTouchStart={(e) => {
            if (e.touches.length === 2) {
              // Two-finger: start pan + pinch
              e.preventDefault()
              const t1 = e.touches[0], t2 = e.touches[1]
              const midX = (t1.clientX + t2.clientX) / 2
              const midY = (t1.clientY + t2.clientY) / 2
              const dist = Math.sqrt(Math.pow(t2.clientX - t1.clientX, 2) + Math.pow(t2.clientY - t1.clientY, 2))
              panStartRef.current = { x: midX - pan.x, y: midY - pan.y, pinchDist: dist, pinchZoom: zoom }
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 2 && panStartRef.current?.pinchDist) {
              e.preventDefault()
              const t1 = e.touches[0], t2 = e.touches[1]
              const midX = (t1.clientX + t2.clientX) / 2
              const midY = (t1.clientY + t2.clientY) / 2
              const dist = Math.sqrt(Math.pow(t2.clientX - t1.clientX, 2) + Math.pow(t2.clientY - t1.clientY, 2))
              // Pan
              setPan({ x: midX - panStartRef.current.x, y: midY - panStartRef.current.y })
              // Pinch zoom
              const scale = dist / panStartRef.current.pinchDist
              setZoom(Math.max(0.3, Math.min(5, panStartRef.current.pinchZoom * scale)))
            }
          }}
          onTouchEnd={() => { panStartRef.current = null }}
          style={{ cursor: panStartRef.current ? 'grabbing' : !tool ? 'default' : tool === 'label' ? 'text' : 'crosshair', display: 'block', position: 'absolute', inset: 0, touchAction: 'none' }}
        />

        {/* Dimension editor — double-click zone OR click wall measurement */}
        {editingDimension && <>
          <div onClick={() => setEditingDimension(null)} style={{ position: 'absolute', inset: 0, zIndex: 14 }} />
          <div style={{
            position: 'absolute', left: Math.min(editingDimension.x - 60, canvasSize.w - 180), top: editingDimension.y - 40,
            padding: '8px 12px', borderRadius: 8, background: '#14142a', border: '1px solid #3a3a5a',
            zIndex: 15, fontFamily: 'inherit', boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
          }}>
            <div style={{ fontSize: 10, color: '#606080', marginBottom: 6 }}>
              {editingDimension.wallRun
                ? `Wall length (${editingDimension.dir} edge) — type ft, ft'in", or inches"`
                : `Room dimensions — type ft, ft'in", or inches"`}
            </div>
            {editingDimension.wallRun ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="text" defaultValue={formatDim(editingDimension.len, unitSystem)}
                  autoFocus id="dim-wall-input"
                  onFocus={e => e.target.select()}
                  onKeyDown={e => { if (e.key === 'Enter') document.getElementById('dim-wall-apply')?.click(); if (e.key === 'Escape') setEditingDimension(null) }}
                  style={{ width: 80, padding: '5px 8px', borderRadius: 4, border: '1px solid #3a3a5a', background: '#1a1a30', color: '#c0c0f0', fontSize: 14, textAlign: 'center', fontFamily: 'inherit' }}
                />
                <button id="dim-wall-apply" onClick={() => {
                  saveUndoSnapshot()
                  const rawInput = document.getElementById('dim-wall-input')?.value
                  const parsed = parseDimInput(rawInput, unitSystem)
                  const newLen = Math.round(parsed ?? editingDimension.len)
                  const d = editingDimension
                  const delta = newLen - d.len
                  if (delta === 0) { setEditingDimension(null); return }
                  if (d.isHoriz) {
                    // Find all rows that share this wall edge
                    const wallRow = d.dir === 'N' ? d.startR : d.startR
                    if (delta > 0) {
                      // Extend: add cells to the right end of the wall run
                      for (let c = d.startC + d.len; c < d.startC + newLen; c++)
                        if (!cells.has(`${c},${wallRow}`)) onToggleCell(c, wallRow)
                    } else {
                      // Shrink: remove cells from the right end
                      for (let c = d.startC + newLen; c < d.startC + d.len; c++)
                        if (cells.has(`${c},${wallRow}`)) onToggleCell(c, wallRow)
                    }
                  } else {
                    // Vertical wall — extend/shrink downward
                    const wallCol = d.startC
                    if (delta > 0) {
                      for (let r = d.startR + d.len; r < d.startR + newLen; r++)
                        if (!cells.has(`${wallCol},${r}`)) onToggleCell(wallCol, r)
                    } else {
                      for (let r = d.startR + newLen; r < d.startR + d.len; r++)
                        if (cells.has(`${wallCol},${r}`)) onToggleCell(wallCol, r)
                    }
                  }
                  setEditingDimension(null)
                }} style={{ padding: '4px 10px', borderRadius: 4, border: 'none', background: '#2a8a5a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Apply</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="text" defaultValue={formatDim(editingDimension.w, unitSystem)}
                  autoFocus id="dim-w-input"
                  onFocus={e => e.target.select()}
                  onKeyDown={e => { if (e.key === 'Escape') setEditingDimension(null) }}
                  style={{ width: 60, padding: '5px 6px', borderRadius: 4, border: '1px solid #3a3a5a', background: '#1a1a30', color: '#c0c0f0', fontSize: 14, textAlign: 'center', fontFamily: 'inherit' }}
                />
                <span style={{ color: '#606080' }}>×</span>
                <input type="text" defaultValue={formatDim(editingDimension.d, unitSystem)}
                  id="dim-d-input"
                  onKeyDown={e => { if (e.key === 'Escape') setEditingDimension(null) }}
                  style={{ width: 60, padding: '5px 6px', borderRadius: 4, border: '1px solid #3a3a5a', background: '#1a1a30', color: '#c0c0f0', fontSize: 14, textAlign: 'center', fontFamily: 'inherit' }}
                />
                <button onClick={() => {
                  saveUndoSnapshot()
                  const newW = Math.round(parseDimInput(document.getElementById('dim-w-input')?.value, unitSystem) ?? editingDimension.w)
                  const newD = Math.round(parseDimInput(document.getElementById('dim-d-input')?.value, unitSystem) ?? editingDimension.d)
                  const { minC, minR, maxC, maxR, w: oldW, d: oldD } = editingDimension
                  const dW = newW - oldW, dD = newD - oldD
                  if (dW > 0) for (let c = maxC + 1; c <= maxC + dW; c++) for (let r = minR; r <= maxR; r++) if (!cells.has(`${c},${r}`)) onToggleCell(c, r)
                  if (dW < 0) for (let c = maxC; c > maxC + dW; c--) for (let r = minR; r <= maxR; r++) if (cells.has(`${c},${r}`)) onToggleCell(c, r)
                  if (dD > 0) for (let r = maxR + 1; r <= maxR + dD; r++) for (let c = minC; c <= minC + newW - 1; c++) if (!cells.has(`${c},${r}`)) onToggleCell(c, r)
                  if (dD < 0) for (let r = maxR; r > maxR + dD; r--) for (let c = minC; c <= maxC; c++) if (cells.has(`${c},${r}`)) onToggleCell(c, r)
                  setEditingDimension(null)
                }} style={{ padding: '4px 10px', borderRadius: 4, border: 'none', background: '#2a8a5a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Apply</button>
              </div>
            )}
            <button onClick={() => setEditingDimension(null)} style={{ marginTop: 4, background: 'none', border: 'none', color: '#606080', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel · Esc</button>
          </div>
        </>}

        {/* Inline label editor */}
        {editingLabel && (
          <input
            autoFocus
            defaultValue={roomZoneLabels?.[`zone_${roomZones[editingLabel.zoneIdx]?.id}`] ?? ''}
            onBlur={(e) => { onSetZoneLabel?.(editingLabel.zoneIdx, e.target.value); setEditingLabel(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { onSetZoneLabel?.(editingLabel.zoneIdx, e.target.value); setEditingLabel(null) } if (e.key === 'Escape') setEditingLabel(null) }}
            style={{
              position: 'absolute', left: editingLabel.x - 60, top: editingLabel.y - 14,
              width: 120, padding: '4px 8px', borderRadius: 6,
              background: '#1a1a30', border: '1px solid #50c878', color: '#e0e0f0',
              fontSize: 13, fontWeight: 600, fontFamily: 'inherit', textAlign: 'center',
              zIndex: 10,
            }}
          />
        )}

        {/* Selected door info panel */}
        {selectedDoor && !tool && (() => {
          const dk = selectedDoor
          const dkSep = dk.lastIndexOf(':')
          const [dkC, dkR] = dk.slice(0, dkSep).split(',').map(Number)
          const dkDir = dk.slice(dkSep + 1)
          const isNS = dkDir === 'N' || dkDir === 'S'
          const matchU = isNS ? dkC + 0.5 : dkR + 0.5
          const matchA = isNS ? dkR : dkC
          const DCAT = catalogue ?? {}
          // Find matching door item — try wallU match only (ignore wallAnchor for old doors)
          let doorItem = null, bestDist = Infinity
          for (const it of (items ?? [])) {
            if (!it.wall || it.wall !== dkDir) continue
            const def = DCAT[it.typeKey]
            if (!def?.door) continue
            const dist = Math.abs(it.wallU - matchU)
            if (dist < bestDist && dist < 0.6) { bestDist = dist; doorItem = it }
          }
          const isBoundaryDoor = !cells.has(`${dkC + (dkDir === 'E' ? 1 : dkDir === 'W' ? -1 : 0)},${dkR + (dkDir === 'S' ? 1 : dkDir === 'N' ? -1 : 0)}`)
          const doorType = isBoundaryDoor ? 'entryway_door' : 'door'
          const def = doorItem ? DCAT[doorItem.typeKey] : DCAT[doorType]
          const isExterior = isBoundaryDoor
          const sizes = def?.sizes ?? []
          const curIdx = doorItem?.sizeIndex ?? (isBoundaryDoor ? 0 : 1)
          const curSize = sizes[curIdx]
          const wallLabel = { N: 'North', S: 'South', E: 'East', W: 'West' }[dkDir]
          // Fix item on click: if no item matched, create one with correct wallAnchor
          const ensureItem = (sizeIdx) => {
            if (doorItem) {
              // Fix wallAnchor if wrong, then resize
              if (doorItem.wallAnchor !== matchA) {
                // Can't easily fix in place, so just resize
              }
              onResizeItem?.(doorItem.id, sizeIdx)
            } else {
              // Create missing door item
              onAddDoor?.(dkC, dkR, dkDir)
              // Then resize the newly created item
              setTimeout(() => {
                const newest = (items ?? []).filter(it => it.wall === dkDir && DCAT[it.typeKey]?.door)
                  .sort((a, b) => b.id - a.id)[0]
                if (newest) onResizeItem?.(newest.id, sizeIdx)
              }, 100)
            }
          }
          return (
            <div style={{
              position: 'absolute', bottom: 40, left: '50%', transform: 'translateX(-50%)',
              padding: '8px 16px', borderRadius: 10,
              background: 'rgba(10,8,24,0.92)', backdropFilter: 'blur(8px)',
              border: '1px solid #3a3a5a', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', gap: 10, zIndex: 10, flexWrap: 'wrap',
            }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#d0d0f0' }}>{isExterior ? 'Exterior' : 'Interior'} Door</span>
              <span style={{ fontSize: 10, color: '#7070a0' }}>{wallLabel} wall</span>
              {curSize && <span style={{ fontSize: 10, color: '#a0a0c0' }}>{curSize.label}</span>}
              {sizes.length > 1 && (
                <div style={{ display: 'flex', gap: 2 }}>
                  {sizes.map((s, i) => (
                    <button key={i} onClick={() => ensureItem(i)}
                      style={{
                        padding: '3px 8px', borderRadius: 4, border: '1px solid #3a3a5a',
                        background: i === curIdx ? '#2a3a2a' : '#1a1a30',
                        color: i === curIdx ? '#60d888' : '#7070a0',
                        fontSize: 10, cursor: 'pointer', fontFamily: 'inherit',
                        fontWeight: i === curIdx ? 700 : 400,
                      }}>{s.label}</button>
                  ))}
                </div>
              )}
              {/* Swing direction: cycles through 4 states */}
              {(() => {
                const curSwing = roomZoneLabels?.[`doorSwing_${dk}`] ?? 0
                const labels = ['← In', '→ In', '← Out', '→ Out']
                const tips = ['Left hinge, swings in', 'Right hinge, swings in', 'Left hinge, swings out', 'Right hinge, swings out']
                const nextSwing = (curSwing + 1) % 4
                return (
                  <button onClick={() => onSetDoorStyle?.(dk, nextSwing, 'doorSwing')}
                    title={tips[curSwing]}
                    style={{ padding: '3px 10px', borderRadius: 4, border: '1px solid #3a4a5a', background: '#1a2a30', color: '#70b0d0', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>
                    ↻ Swing: {labels[curSwing]}
                  </button>
                )
              })()}
              {/* Nudge door along wall */}
              {(() => {
                const nudge = (delta) => {
                  const nc = isNS ? dkC + delta : dkC
                  const nr = isNS ? dkR : dkR + delta
                  onMoveDoor?.(dkC, dkR, dkDir, nc, nr)
                  setSelectedDoor(`${nc},${nr}:${dkDir}`)
                }
                const nudgeStyle = { padding: '3px 8px', borderRadius: 4, border: '1px solid #3a3a5a', background: '#1a1a30', color: '#a0a0c0', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }
                return (
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button onClick={() => nudge(-1)} style={nudgeStyle} title={isNS ? 'Move left' : 'Move up'}>{isNS ? '←' : '↑'}</button>
                    <button onClick={() => nudge(1)} style={nudgeStyle} title={isNS ? 'Move right' : 'Move down'}>{isNS ? '→' : '↓'}</button>
                  </div>
                )
              })()}
              <button onClick={() => {
                onRemoveDoor?.(dkC, dkR, dkDir)
                setSelectedDoor(null)
              }}
                style={{ padding: '3px 8px', borderRadius: 4, border: '1px solid #5a2a2a', background: '#2a1515', color: '#ff6060', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>✕ Remove</button>
            </div>
          )
        })()}

        {/* Selected item info panel */}
        {selectedId != null && !tool && (() => {
          const ITEM_CAT = catalogue ?? {}
          const selItem = (items ?? []).find(it => it.id === selectedId)
          if (!selItem) return null
          const def = ITEM_CAT[selItem.typeKey]
          const isStair = !!selItem.stairs
          const name = isStair ? 'Stairs' : def?.name ?? selItem.typeKey
          const curSize = def?.sizes?.[selItem.sizeIndex ?? 0]
          const [ew, ed] = getItemFootprint(selItem, ITEM_CAT)
          const totalSizes = def?.sizes?.length ?? 1
          const sizeLabel = curSize?.label ? `${curSize.label} (${ew}×${ed})` : `${ew}×${ed} ft`
          const btnStyle = { padding: '4px 10px', borderRadius: 6, border: '1px solid #3a3a5a', background: '#1a1a30', color: '#a0a0c0', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }
          return (
            <div style={{
              position: 'absolute', bottom: 40, left: '50%', transform: 'translateX(-50%)',
              padding: '8px 16px', borderRadius: 10,
              background: 'rgba(10,8,24,0.92)', backdropFilter: 'blur(8px)',
              border: '1px solid #3a3a5a', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', gap: 10, zIndex: 10,
            }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#d0d0f0' }}>{name}</span>
              <span style={{ fontSize: 10, color: '#8080a0' }}>{sizeLabel}</span>
              {totalSizes > 1 && (
                <div style={{ display: 'flex', gap: 2 }}>
                  {def.sizes.map((s, i) => (
                    <button key={i} onClick={() => onResizeItem?.(selectedId, i)}
                      style={{ ...btnStyle, background: i === (selItem.sizeIndex ?? 0) ? '#2a2a5a' : '#1a1a30', color: i === (selItem.sizeIndex ?? 0) ? '#b0a0f0' : '#606080', padding: '3px 8px', fontSize: 10 }}
                      title={s.label}>{s.label ?? `Size ${i + 1}`}</button>
                  ))}
                </div>
              )}
              <button onClick={() => onRotateItem?.(selectedId, 90)} style={btnStyle} title="Rotate 90°">↻</button>
              <button onClick={() => onDeleteItem?.(selectedId)} style={{ ...btnStyle, border: '1px solid #5a2a2a', background: '#2a1515', color: '#ff6060' }} title="Delete">✕</button>
            </div>
          )
        })()}

        {/* Tool hint */}
        <div style={{
          position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
          padding: '5px 14px', borderRadius: 8, background: '#1a1a30', color: '#606080',
          fontSize: 11, fontWeight: 600, pointerEvents: 'none',
        }}>
          {!tool
            ? 'Select a tool to start editing'
            : tool === 'copy' && clipboard
              ? 'Click to paste the copied room · ESC to cancel'
              : tool === 'stairs'
                ? `Click a cell to place stairs · R to rotate (${stairRotation}°)`
                : tool === 'walls' && wallStart
                  ? 'Tap second point to draw wall line · ESC to cancel'
                  : tool === 'walls'
                    ? 'Tap a wall edge to start · tap again to extend the wall'
                    : TOOLS.find(t => t.id === tool)?.desc ?? ''
          } · {isMobile ? 'Two fingers to pan/zoom' : 'Right-click to pan · Scroll to zoom'}
        </div>
      </div>

      {/* New floor prompt */}
      {newFloorPrompt && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.6)',
        }} onClick={() => setNewFloorPrompt(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            background: '#14142a', border: '1px solid #2a2a40', borderRadius: 14,
            padding: 20, width: 300, fontFamily: 'inherit',
          }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#d0d0e0', marginBottom: 6 }}>Add Floor {newFloorPrompt === 'above' ? 'Above' : 'Below'}</div>
            <div style={{ fontSize: 11, color: '#606080', marginBottom: 14 }}>Copy the current floor's layout?</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button onClick={() => { onAddFloor?.(newFloorPrompt, 1, 'empty'); setNewFloorPrompt(null) }} style={{
                padding: '10px', borderRadius: 8, border: '1px solid #2a2a40', background: '#12122a', color: '#a0a0c0', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
              }}>🆕 Empty floor — start fresh</button>
              <button onClick={() => { onAddFloor?.(newFloorPrompt, 1, 'shape'); setNewFloorPrompt(null) }} style={{
                padding: '10px', borderRadius: 8, border: '1px solid #2a5a4a', background: '#122a20', color: '#60d888', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
              }}>📋 Copy floor shape — same walls, no furniture</button>
              <button onClick={() => { onAddFloor?.(newFloorPrompt, 1, 'full'); setNewFloorPrompt(null) }} style={{
                padding: '10px', borderRadius: 8, border: '1px solid #3a3a6a', background: '#1a1a3a', color: '#a0a0f0', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
              }}>🏠 Copy everything — shape, walls, and furniture</button>
            </div>
          </div>
        </div>
      )}

      {/* Dimension input modal */}
      {showImport === 'dims' && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.6)',
        }} onClick={() => setShowImport(false)}>
          <div onClick={e => e.stopPropagation()} style={{
            background: '#14142a', border: '1px solid #2a2a40', borderRadius: 14,
            padding: 20, width: 320, fontFamily: 'inherit',
          }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#d0d0e0', marginBottom: 14 }}>Add Room by Dimensions</div>
            <div style={{ fontSize: 11, color: '#606080', marginBottom: 8 }}>Type the room size in feet. It will be added to the floor plan.</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input placeholder="Room name (e.g. Kitchen)" value={dimInput.name}
                onChange={e => setDimInput(d => ({ ...d, name: e.target.value }))}
                style={{ padding: '7px 10px', background: '#1a1a2e', border: '1px solid #2a2a40', borderRadius: 6, color: '#c0c0e0', fontSize: 13, fontFamily: 'inherit' }}
              />
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="number" min={2} max={60} value={dimInput.w} placeholder="Width"
                  onChange={e => setDimInput(d => ({ ...d, w: Number(e.target.value) || 10 }))}
                  style={{ flex: 1, padding: '7px 10px', background: '#1a1a2e', border: '1px solid #2a2a40', borderRadius: 6, color: '#c0c0e0', fontSize: 13, textAlign: 'center' }}
                />
                <span style={{ color: '#606080' }}>×</span>
                <input type="number" min={2} max={60} value={dimInput.d} placeholder="Depth"
                  onChange={e => setDimInput(d => ({ ...d, d: Number(e.target.value) || 10 }))}
                  style={{ flex: 1, padding: '7px 10px', background: '#1a1a2e', border: '1px solid #2a2a40', borderRadius: 6, color: '#c0c0e0', fontSize: 13, textAlign: 'center' }}
                />
                <span style={{ color: '#606080', fontSize: 12 }}>ft</span>
              </div>
              <button onClick={() => {
                const w = Math.max(2, Math.min(60, dimInput.w))
                const d = Math.max(2, Math.min(60, dimInput.d))
                // Ensure grid is big enough
                onResizeGrid?.(Math.max(gridW, w + 2), Math.max(gridD, d + 2))
                // Add cells for this room (offset by 1 so there's a border)
                for (let c = 1; c <= w; c++)
                  for (let r = 1; r <= d; r++)
                    if (!cells.has(`${c},${r}`)) onToggleCell(c, r)
                setShowImport(false)
              }} style={{
                padding: '10px', borderRadius: 8, border: 'none',
                background: '#2a8a5a', color: '#fff', fontSize: 13, fontWeight: 700,
                cursor: 'pointer', fontFamily: 'inherit', marginTop: 4,
              }}>Add {dimInput.w}×{dimInput.d} ft Room</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
