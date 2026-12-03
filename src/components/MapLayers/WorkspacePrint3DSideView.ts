// =============================================================================
// NEXUS ERP — MapLayers / WorkspacePrint3DSideView.ts
// Renderizador offscreen de Vista Lateral 3D (Entrada -> Fundo / Níveis)
// Suporta:
//  • Vista completa do canal Drive-In
//  • Vista isolada POR NÍVEL e/ou POR CÓDIGO (SKU): destaca os paletes ativos
//    em cor sólida com contorno nítido e deixa estrutura + demais níveis + outros
//    códigos quase transparentes (efeito raio-X/fantasma para impressão).
//  • Mini setas vetoriais projetadas (2D HUD sobre 3D) indicando:
//    - Produto (SKU) apontando para o(s) palete(s)
//    - Nível (N1..N4) apontando para a altura da prateleira
//    - Profundidade (3, 2, 1 / C, B, A) apontando para cada vão
// =============================================================================

import * as THREE from "three"
import type { MapObject, SystemVisualRef } from "../MapLibrary/types"
import { mapObjectToSpatial, DEFAULT_PIXELS_PER_METER } from "../Map3D/spatialAdapter"
import { buildSpatial3DObject } from "../Map3D/geometryCatalog"

export interface Side3DSlotAnnotation {
  level: number
  depth: number
  sku: string
  color: string
}

export interface Side3DSnapshotRequest {
  key: string
  object: MapObject
  channelId?: string | null
  /** Dimensões nominais do canal para projeção exata de níveis e profundidades */
  levelsCount?: number
  depthsCount?: number
  /** Rótulos por índice físico (0 = Nível 1 / Profundidade 1) */
  levelLabels?: string[]
  depthLabels?: string[]
  /** Se definido, isola este nível (1..N) e deixa os demais quase transparentes */
  highlightLevel?: number | null
  /** Se definido, isola apenas estas profundidades dentro do nível (demais códigos ficam quase transparentes) */
  highlightDepths?: number[] | null
  /** Cor sólida principal dos paletes destacados */
  highlightColor?: string | null
  /** Código SKU destacado para exibir com mini seta apontando ao(s) palete(s) */
  highlightSkuLabel?: string | null
  /** Cores específicas por slot `${level}_${depth}` (para modo Por Nível colorido) */
  slotColors?: Record<string, string>
  /** Anotações de SKU por slot para desenhar mini setas no modo Por Nível */
  slotAnnotations?: Side3DSlotAnnotation[]
  /** Indica se a fatia é de conferência vazia (exibe mini seta apontando para o vão vazio) */
  isEmptySlice?: boolean
  /** Quando true, oculta totalmente paletes e trilhos de outros níveis/códigos (sem transparência fraca), mantendo a estrutura identificadora limpa */
  hideInactiveElements?: boolean
}

function isVisibleInHierarchy(obj: THREE.Object3D, root: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj
  while (cur && cur !== root) {
    if (!cur.visible) return false
    cur = cur.parent
  }
  return true
}

function disposeGroupGeometries(
  root: THREE.Object3D,
  localDisposables: Array<{ dispose: () => void }> = []
) {
  const seenGeos = new Set<THREE.BufferGeometry>()
  root.traverse((c) => {
    if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) {
      if (c.geometry && !seenGeos.has(c.geometry)) {
        seenGeos.add(c.geometry)
        c.geometry.dispose()
      }
    }
  })
  localDisposables.forEach((d) => {
    try {
      d.dispose()
    } catch {
      // ignora erro de dispose
    }
  })
}

function computeTightCameraFit(
  box: THREE.Box3,
  viewDirFromTarget: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  aspect: number,
  paddingFactor: number = 1.16
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const center = new THREE.Vector3()
  box.getCenter(center)

  const dir = viewDirFromTarget.clone().normalize()
  const forward = dir.clone().negate()
  const worldUp = new THREE.Vector3(0, 0, 1)
  const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize()
  const camUp = new THREE.Vector3().crossVectors(right, forward).normalize()

  const corners = [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z),
  ]

  const vFovRad = THREE.MathUtils.degToRad(camera.fov)
  const tanHalfV = Math.tan(vFovRad / 2)
  const tanHalfH = tanHalfV * Math.max(0.45, aspect)

  let distance = 1.0
  corners.forEach((corner) => {
    const rel = corner.sub(center)
    const projZ = rel.dot(dir)
    const dV = (Math.abs(rel.dot(camUp)) * paddingFactor) / tanHalfV + projZ
    const dH = (Math.abs(rel.dot(right)) * paddingFactor) / tanHalfH + projZ
    distance = Math.max(distance, dV, dH)
  })

  const target = center.clone()
  const position = target.clone().addScaledVector(dir, distance)
  return { position, target }
}

function projectToCanvas(
  wx: number,
  wy: number,
  wz: number,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number
): { x: number; y: number } {
  const v = new THREE.Vector3(wx, wy, wz).project(camera)
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
  }
}

function drawMiniArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  headLen: number,
  dashed: boolean = false,
  opts?: {
    halo?: boolean
    originDotRadius?: number
    originDotColor?: string
  }
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const dist = Math.hypot(dx, dy)
  if (dist < 2) return

  const angle = Math.atan2(dy, dx)
  const drawHeadPath = (len: number) => {
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(
      x2 - len * Math.cos(angle - Math.PI / 6),
      y2 - len * Math.sin(angle - Math.PI / 6)
    )
    ctx.lineTo(
      x2 - len * Math.cos(angle + Math.PI / 6),
      y2 - len * Math.sin(angle + Math.PI / 6)
    )
    ctx.closePath()
  }

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  if (opts?.halo) {
    ctx.strokeStyle = "#ffffff"
    ctx.fillStyle = "#ffffff"
    ctx.lineWidth = lineWidth + 2.8
    if (dashed) ctx.setLineDash([5, 3])
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()

    ctx.setLineDash([])
    drawHeadPath(headLen + 1.8)
    ctx.fill()
    ctx.stroke()
  }

  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  if (dashed) ctx.setLineDash([5, 3])
  else ctx.setLineDash([])

  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()

  ctx.setLineDash([])
  drawHeadPath(headLen)
  ctx.fill()

  if (opts?.originDotRadius && opts.originDotRadius > 0) {
    ctx.beginPath()
    ctx.arc(x2, y2, opts.originDotRadius + 1.4, 0, Math.PI * 2)
    ctx.fillStyle = "#ffffff"
    ctx.fill()

    ctx.beginPath()
    ctx.arc(x2, y2, opts.originDotRadius, 0, Math.PI * 2)
    ctx.fillStyle = opts.originDotColor || color
    ctx.fill()
  }

  ctx.restore()
}

function measureRoundedTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  opts: {
    fontSize: number
    fontWeight?: string
    fontFamily?: string
    padX: number
    padY: number
    dotColor?: string
  }
): { w: number; h: number } {
  const family = opts.fontFamily || "Inter, Arial, sans-serif"
  const weight = opts.fontWeight || "600"
  ctx.save()
  ctx.font = `${weight} ${opts.fontSize}px ${family}`
  const metrics = ctx.measureText(text)
  ctx.restore()
  const dotRadius = Math.max(2.5, Math.round(opts.fontSize * 0.16))
  const dotSpace = opts.dotColor ? dotRadius * 2 + 5 : 0
  return {
    w: metrics.width + opts.padX * 2 + dotSpace,
    h: opts.fontSize + opts.padY * 2,
  }
}

function drawRoundedTag(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  opts: {
    fontSize: number
    fontWeight?: string
    fontFamily?: string
    textColor: string
    bgColor: string
    borderColor: string
    borderWidth: number
    padX: number
    padY: number
    radius: number
    dotColor?: string
  }
): { x: number; y: number; w: number; h: number } {
  const family = opts.fontFamily || "Inter, Arial, sans-serif"
  const weight = opts.fontWeight || "600"
  const fontStr = `${weight} ${opts.fontSize}px ${family}`

  ctx.save()
  ctx.font = fontStr
  const metrics = ctx.measureText(text)
  const dotRadius = Math.max(2.5, Math.round(opts.fontSize * 0.16))
  const dotSpace = opts.dotColor ? dotRadius * 2 + 5 : 0
  const w = metrics.width + opts.padX * 2 + dotSpace
  const h = opts.fontSize + opts.padY * 2
  const x = cx - w / 2
  const y = cy - h / 2

  ctx.fillStyle = opts.bgColor
  ctx.strokeStyle = opts.borderColor
  ctx.lineWidth = opts.borderWidth

  ctx.beginPath()
  ctx.roundRect(x, y, w, h, opts.radius)
  ctx.fill()
  ctx.stroke()

  if (opts.dotColor) {
    ctx.fillStyle = opts.dotColor
    ctx.beginPath()
    ctx.arc(x + opts.padX + dotRadius, cy, dotRadius, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.fillStyle = opts.textColor
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillText(text, x + opts.padX + dotSpace, cy + 0.5)
  ctx.restore()

  return { x, y, w, h }
}

interface SingleBayOverlayInfo {
  palletBaseZ: number
  baseH: number
  loadH: number
  level: number
}

function buildSingleLevelBayGroup(
  laneWidth: number,
  depthLen: number,
  depths: number,
  level: number,
  nomLoadH: number,
  isDriveThrough: boolean,
  req: Side3DSnapshotRequest,
  disposables: Array<{ dispose: () => void }>
): {
  group: THREE.Group
  bayBox: THREE.Box3
  overlayInfo: SingleBayOverlayInfo
} {
  const group = new THREE.Group()
  const slotStepY = depthLen / Math.max(1, depths)
  const baseH = 0.12
  const loadH = Math.max(0.9, Math.min(1.4, nomLoadH))
  const isGroundLevel = level === 1
  const railThick = 0.06
  const railZ = isGroundLevel ? 0.02 : Math.min(0.46, Math.max(0.34, loadH * 0.34))
  const palletBaseZ = isGroundLevel ? 0.02 : railZ + railThick / 2
  const bayTopZ = palletBaseZ + baseH + loadH + 0.24

  // Barras de ferro com transparência leve para não cobrir os paletes nem esconder as grades do fundo
  const colMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#475569"),
    roughness: 0.5,
    metalness: 0.3,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  })
  const colEdgeMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#1e293b"),
    transparent: true,
    opacity: 0.26,
  })
  const beamMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#ea580c"),
    roughness: 0.38,
    metalness: 0.25,
    transparent: true,
    opacity: 0.78,
  })
  const topRailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#475569"),
    roughness: 0.5,
    metalness: 0.3,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  })
  const braceMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#64748b"),
    roughness: 0.55,
    metalness: 0.25,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  })
  const backGridMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#475569"),
    roughness: 0.55,
    metalness: 0.28,
    transparent: true,
    opacity: 0.56,
  })
  const deckMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#92400e"),
    roughness: 0.78,
    metalness: 0.05,
  })
  const loadEdgeMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#0f172a"),
    transparent: true,
    opacity: 0.48,
  })
  disposables.push(
    colMat,
    colEdgeMat,
    beamMat,
    topRailMat,
    braceMat,
    backGridMat,
    deckMat,
    loadEdgeMat
  )

  const colDim = 0.075
  const colXLeft = -laneWidth / 2 + colDim / 2
  const colXRight = laneWidth / 2 - colDim / 2
  const colGeo = new THREE.BoxGeometry(colDim, colDim, bayTopZ)
  const colEdgesGeo = new THREE.EdgesGeometry(colGeo)
  disposables.push(colGeo, colEdgesGeo)

  for (let d = 0; d <= depths; d++) {
    const yPos = -depthLen / 2 + slotStepY * d
    const farCol = new THREE.Mesh(colGeo, backGridMat)
    farCol.position.set(colXLeft, yPos, bayTopZ / 2)
    farCol.add(new THREE.LineSegments(colEdgesGeo, colEdgeMat))
    farCol.renderOrder = 1
    group.add(farCol)

    const nearCol = new THREE.Mesh(colGeo, colMat)
    nearCol.position.set(colXRight, yPos, bayTopZ / 2)
    nearCol.add(new THREE.LineSegments(colEdgesGeo, colEdgeMat))
    nearCol.renderOrder = 4
    group.add(nearCol)
  }

  // Travessas longitudinais superiores + portais frontal e traseiro
  const longTopGeo = new THREE.BoxGeometry(0.05, depthLen, 0.05)
  const portalTopGeo = new THREE.BoxGeometry(laneWidth, 0.05, 0.05)
  disposables.push(longTopGeo, portalTopGeo)

  const farTopBar = new THREE.Mesh(longTopGeo, backGridMat)
  farTopBar.position.set(colXLeft, 0, bayTopZ)
  farTopBar.renderOrder = 1
  group.add(farTopBar)

  const nearTopBar = new THREE.Mesh(longTopGeo, topRailMat)
  nearTopBar.position.set(colXRight, 0, bayTopZ)
  nearTopBar.renderOrder = 4
  group.add(nearTopBar)

  ;[-depthLen / 2, depthLen / 2].forEach((cy, idx) => {
    const pBar = new THREE.Mesh(portalTopGeo, idx === 1 ? backGridMat : topRailMat)
    pBar.position.set(0, cy, bayTopZ)
    pBar.renderOrder = idx === 1 ? 1 : 4
    group.add(pBar)
  })

  // Grades laterais do fundo (lado oposto à câmera: barras horizontais + X em todos os vãos)
  const farSideRailGeo = new THREE.BoxGeometry(0.036, depthLen, 0.036)
  disposables.push(farSideRailGeo)
  ;[0.22, palletBaseZ + baseH + loadH * 0.52].forEach((rz) => {
    const farRail = new THREE.Mesh(farSideRailGeo, backGridMat)
    farRail.position.set(colXLeft, 0, rz)
    farRail.renderOrder = 1
    group.add(farRail)
  })

  // Contraventamento diagonal em todos os vãos no lado do fundo + extremidades na frente
  if (depths >= 1) {
    const diagSpanY = slotStepY
    const diagSpanZ = bayTopZ * 0.78
    const diagLen = Math.hypot(diagSpanY, diagSpanZ)
    const diagAngle = Math.atan2(diagSpanZ, diagSpanY)
    const diagGeo = new THREE.BoxGeometry(0.028, diagLen, 0.028)
    disposables.push(diagGeo)

    for (let bIdx = 0; bIdx < depths; bIdx++) {
      const midY = -depthLen / 2 + (bIdx + 0.5) * slotStepY
      const midZ = bayTopZ * 0.46
      const farDiagA = new THREE.Mesh(diagGeo, backGridMat)
      farDiagA.position.set(colXLeft, midY, midZ)
      farDiagA.rotation.x = diagAngle
      farDiagA.renderOrder = 1
      group.add(farDiagA)

      const farDiagB = new THREE.Mesh(diagGeo, backGridMat)
      farDiagB.position.set(colXLeft, midY, midZ)
      farDiagB.rotation.x = -diagAngle
      farDiagB.renderOrder = 1
      group.add(farDiagB)
    }

    const nearBraceIndices = depths > 1 ? [0, depths - 1] : [0]
    nearBraceIndices.forEach((bIdx) => {
      const midY = -depthLen / 2 + (bIdx + 0.5) * slotStepY
      const midZ = bayTopZ * 0.46
      const nearDiag = new THREE.Mesh(diagGeo, braceMat)
      nearDiag.position.set(colXRight, midY, midZ)
      nearDiag.rotation.x = bIdx === 0 ? diagAngle : -diagAngle
      nearDiag.renderOrder = 4
      group.add(nearDiag)
    })
  }

  // Grade / Travamento posterior explícito no fundo do canal (y = +depthLen / 2)
  if (!isDriveThrough) {
    const rearY = depthLen / 2
    const rearHorizGeo = new THREE.BoxGeometry(laneWidth, 0.04, 0.04)
    const rearVertGeo = new THREE.BoxGeometry(0.036, 0.036, bayTopZ)
    const braceSpanX = Math.max(0.25, laneWidth - colDim * 0.8)
    const rearSpanZ = Math.max(0.25, bayTopZ - 0.22)
    const rearDiagLen = Math.hypot(braceSpanX, rearSpanZ)
    const rearAngle = Math.atan2(rearSpanZ, braceSpanX)
    const rearDiagGeo = new THREE.BoxGeometry(rearDiagLen, 0.03, 0.03)
    disposables.push(rearHorizGeo, rearVertGeo, rearDiagGeo)

    ;[0.22, bayTopZ * 0.52].forEach((tz) => {
      const tie = new THREE.Mesh(rearHorizGeo, backGridMat)
      tie.position.set(0, rearY, tz)
      tie.renderOrder = 1
      group.add(tie)
    })

    const centerPost = new THREE.Mesh(rearVertGeo, backGridMat)
    centerPost.position.set(0, rearY, bayTopZ / 2)
    centerPost.renderOrder = 1
    group.add(centerPost)

    const rearDiagA = new THREE.Mesh(rearDiagGeo, backGridMat)
    rearDiagA.position.set(0, rearY, (0.22 + bayTopZ) / 2)
    rearDiagA.rotation.y = rearAngle
    rearDiagA.renderOrder = 1
    group.add(rearDiagA)

    const rearDiagB = new THREE.Mesh(rearDiagGeo, backGridMat)
    rearDiagB.position.set(0, rearY, (0.22 + bayTopZ) / 2)
    rearDiagB.rotation.y = -rearAngle
    rearDiagB.renderOrder = 1
    group.add(rearDiagB)
  }

  // Longarina laranja de apoio do nível (para N2+; N1 apoia direto no piso/chão)
  if (!isGroundLevel) {
    const beamGeo = new THREE.BoxGeometry(0.065, depthLen, railThick)
    const crossBeamGeo = new THREE.BoxGeometry(laneWidth, 0.055, railThick)
    disposables.push(beamGeo, crossBeamGeo)

    const farBeam = new THREE.Mesh(beamGeo, beamMat)
    farBeam.position.set(colXLeft + 0.05, 0, railZ)
    farBeam.renderOrder = 1
    group.add(farBeam)

    const nearBeam = new THREE.Mesh(beamGeo, beamMat)
    nearBeam.position.set(colXRight - 0.05, 0, railZ)
    nearBeam.renderOrder = 4
    group.add(nearBeam)

    ;[-depthLen / 2, depthLen / 2].forEach((by, idx) => {
      const cb = new THREE.Mesh(crossBeamGeo, beamMat)
      cb.position.set(0, by, railZ)
      cb.renderOrder = idx === 1 ? 1 : 4
      group.add(cb)
    })
  }

  // Paletes ativos exclusivamente deste nível (opacos com renderOrder=2 para ficarem nítidos entre a grade de fundo e as barras transparentes frontais)
  const pWidth = Math.min(laneWidth * 0.84, Math.max(0.5, laneWidth * 0.76))
  const pDepth = Math.min(slotStepY * 0.88, Math.max(0.55, slotStepY * 0.82))
  const deckGeo = new THREE.BoxGeometry(pWidth, pDepth, baseH)
  const loadGeo = new THREE.BoxGeometry(pWidth * 0.94, pDepth * 0.94, loadH)
  const loadEdgesGeo = new THREE.EdgesGeometry(loadGeo)
  const deckEdgesGeo = new THREE.EdgesGeometry(deckGeo)
  disposables.push(deckGeo, loadGeo, loadEdgesGeo, deckEdgesGeo)

  const colorMatCache = new Map<string, THREE.MeshStandardMaterial>()
  const getLoadMat = (hex: string) => {
    const found = colorMatCache.get(hex)
    if (found) return found
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex),
      roughness: 0.42,
      metalness: 0.06,
    })
    colorMatCache.set(hex, mat)
    disposables.push(mat)
    return mat
  }

  for (let d = 1; d <= depths; d++) {
    const slotKey = `${level}_${d}`
    const hasSlotSource =
      req.highlightDepths != null
        ? req.highlightDepths.includes(d)
        : req.slotColors != null
        ? Boolean(req.slotColors[slotKey])
        : false
    const isActive = hasSlotSource && !req.isEmptySlice
    if (!isActive) continue

    const posY = -depthLen / 2 + (d - 0.5) * slotStepY
    const deck = new THREE.Mesh(deckGeo, deckMat)
    deck.position.set(0, posY, palletBaseZ + baseH / 2)
    deck.add(new THREE.LineSegments(deckEdgesGeo, loadEdgeMat))
    deck.renderOrder = 2
    group.add(deck)

    const hex = req.slotColors?.[slotKey] || req.highlightColor || "#f59e0b"
    const load = new THREE.Mesh(loadGeo, getLoadMat(hex))
    load.position.set(0, posY, palletBaseZ + baseH + loadH / 2)
    load.add(new THREE.LineSegments(loadEdgesGeo, loadEdgeMat))
    load.renderOrder = 2
    group.add(load)
  }

  group.updateWorldMatrix(true, true)
  const bayBox = new THREE.Box3().setFromObject(group)

  return {
    group,
    bayBox,
    overlayInfo: {
      palletBaseZ,
      baseH,
      loadH,
      level,
    },
  }
}

/**
 * Desenha mini setas de chamada em 2D (sobre o snapshot 3D renderizado)
 * indicando exatamente:
 *  • Produto (SKU) com seta apontando ao(s) palete(s) destacado(s)
 *  • Nível (N1..N4) com seta horizontal à esquerda
 *  • Profundidade (3, 2, 1 / C, B, A) com setas verticais na base
 */
function renderAnnotationOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: THREE.PerspectiveCamera,
  req: Side3DSnapshotRequest,
  box: THREE.Box3,
  depthLen: number,
  heightLen: number,
  isMini: boolean,
  singleBay?: SingleBayOverlayInfo
) {
  const levels = Math.max(1, req.levelsCount || Number(req.object.props?.levels) || 4)
  const depths = Math.max(1, req.depthsCount || Number(req.object.props?.depth) || 4)
  const levelSpacing = heightLen / levels
  const slotStepY = depthLen / depths
  const railThick = 0.06
  const baseH = singleBay ? singleBay.baseH : 0.12
  const loadH = singleBay ? singleBay.loadH : Math.min(1.4, levelSpacing * 0.75)

  const boxCenter = new THREE.Vector3()
  box.getCenter(boxCenter)

  const fontFamily = "Inter, Arial, sans-serif"
  const lineW = isMini ? 3.2 : 2.8
  const headL = isMini ? 11.5 : 10.5

  // ── 1. MINI SETAS DE PROFUNDIDADE NA BASE (Esq: Entrada 1/A -> Dir: Fundo 3/C) ─
  const depthPoints: Array<{
    d: number
    label: string
    px: number
    py: number
    active: boolean
    color: string
  }> = []
  for (let d = 1; d <= depths; d++) {
    // P1/A fica na Entrada (-depthLen/2 = Esquerda), maior profundidade fica no Fundo (+depthLen/2 = Direita)
    const posY = -depthLen / 2 + (d - 0.5) * slotStepY
    const pt = projectToCanvas(box.max.x * 0.72, posY, 0.02, camera, width, height)
    const label = req.depthLabels?.[d - 1] || String(d)

    let active = false
    let color = "#0284c7"
    if (req.highlightLevel != null) {
      const slotKey = `${req.highlightLevel}_${d}`
      if (req.slotColors?.[slotKey]) {
        active = true
        color = req.slotColors[slotKey]
      } else if (req.highlightDepths && req.highlightDepths.includes(d)) {
        active = true
        color = req.highlightColor || "#f59e0b"
      }
    } else if (req.slotColors) {
      for (let l = 1; l <= levels; l++) {
        if (req.slotColors[`${l}_${d}`]) {
          active = true
          color = req.slotColors[`${l}_${d}`]
          break
        }
      }
    }

    depthPoints.push({ d, label, px: pt.x, py: pt.y, active, color })
  }

  const maxBaseY = Math.max(...depthPoints.map((p) => p.py))
  const depthFontSize = isMini ? 25 : 21
  const labelBaseY = Math.min(height - (isMini ? 18 : 17), maxBaseY + (isMini ? 26 : 26))

  depthPoints.forEach((dp) => {
    const clampedX = Math.max(isMini ? 34 : 36, Math.min(width - (isMini ? 46 : 44), dp.px))
    const arrowTipY = Math.min(labelBaseY - (isMini ? 16 : 14), dp.py + 3)
    const arrowStartY = labelBaseY - (isMini ? 14 : 12)

    drawMiniArrow(
      ctx,
      clampedX,
      arrowStartY,
      clampedX,
      arrowTipY,
      dp.active ? (req.isEmptySlice ? "#0284c7" : "#0f172a") : "#94a3b8",
      dp.active ? lineW : lineW * 0.62,
      dp.active ? headL : headL * 0.72,
      Boolean(dp.active && req.isEmptySlice),
      dp.active ? { halo: true } : undefined
    )

    if (dp.active) {
      drawRoundedTag(ctx, clampedX, labelBaseY, dp.label, {
        fontSize: depthFontSize,
        fontWeight: "700",
        fontFamily,
        textColor: "#0f172a",
        bgColor: "#ffffff",
        borderColor: req.isEmptySlice ? "#0284c7" : dp.color,
        borderWidth: isMini ? 2.4 : 2.0,
        padX: isMini ? 6 : 6,
        padY: isMini ? 2.5 : 2.5,
        radius: 4,
      })
    } else {
      ctx.save()
      ctx.font = `600 ${Math.round(depthFontSize * 0.88)}px ${fontFamily}`
      ctx.fillStyle = "#64748b"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText(dp.label, clampedX, labelBaseY)
      ctx.restore()
    }
  })

  // ── 1B. LINHA DE CHÃO (z=0) + ETIQUETA EXPLÍCITA "CHÃO" À DIREITA ─────────
  const showChaoIndicator = !singleBay || singleBay.level === 1
  const floorLeftPt = projectToCanvas(box.max.x * 0.85, -depthLen / 2 - 0.14, 0, camera, width, height)
  const floorRightPt = projectToCanvas(box.max.x * 0.85, depthLen / 2 + 0.14, 0, camera, width, height)
  let chaoTagY = height - 20

  if (showChaoIndicator) {
    ctx.save()
    ctx.strokeStyle = "#334155"
    ctx.lineWidth = isMini ? 1.8 : 1.6
    ctx.beginPath()
    ctx.moveTo(floorLeftPt.x, floorLeftPt.y)
    ctx.lineTo(floorRightPt.x, floorRightPt.y)
    ctx.stroke()

    // Pequenos traços diagonais arquitetônicos indicando o solo/chão
    const floorDx = floorRightPt.x - floorLeftPt.x
    const floorDy = floorRightPt.y - floorLeftPt.y
    const floorLenPx = Math.hypot(floorDx, floorDy)
    const hatchStep = isMini ? 16 : 20
    const hatchCount = Math.max(4, Math.floor(floorLenPx / hatchStep))
    ctx.strokeStyle = "#64748b"
    ctx.lineWidth = 1.1
    for (let i = 0; i <= hatchCount; i++) {
      const t = i / hatchCount
      const hx = floorLeftPt.x + floorDx * t
      const hy = floorLeftPt.y + floorDy * t
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(hx - 4, hy + 5)
      ctx.stroke()
    }
    ctx.restore()

    const chaoFontSize = isMini ? 15 : 14
    const chaoDims = measureRoundedTag(ctx, "CHÃO", {
      fontSize: chaoFontSize,
      fontWeight: "700",
      fontFamily,
      padX: 5,
      padY: 2,
    })
    chaoTagY = Math.max(
      chaoDims.h / 2 + 4,
      Math.min(height - chaoDims.h / 2 - 4, floorRightPt.y + 4)
    )
    const chaoTagX = Math.min(
      width - chaoDims.w / 2 - 4,
      floorRightPt.x + chaoDims.w / 2 + (isMini ? 14 : 16)
    )
    const chaoBox = drawRoundedTag(ctx, chaoTagX, chaoTagY, "CHÃO", {
      fontSize: chaoFontSize,
      fontWeight: "700",
      fontFamily,
      textColor: "#0f172a",
      bgColor: "#e2e8f0",
      borderColor: "#475569",
      borderWidth: 1.7,
      padX: 5,
      padY: 2,
      radius: 3,
    })
    drawMiniArrow(
      ctx,
      chaoBox.x - 1,
      chaoTagY,
      Math.min(chaoBox.x - 7, floorRightPt.x + 1),
      floorRightPt.y,
      "#334155",
      isMini ? 2.4 : 2.1,
      isMini ? 8.5 : 8.0
    )
  }

  // ── 2. MINI SETA DE NÍVEL NA DIREITA (N1..N4) ──────────────────────────────
  const targetLevels =
    req.highlightLevel != null
      ? [req.highlightLevel]
      : Array.from({ length: levels }, (_, i) => i + 1)

  const levelFontSize = singleBay ? (isMini ? 26 : 22) : isMini ? 24 : 19
  const levelTagBoxes: Array<{ x: number; y: number; w: number; h: number }> = []
  targetLevels.forEach((lvl) => {
    const railLz = levelSpacing * (lvl - 1)
    const posZ = singleBay ? singleBay.palletBaseZ : lvl === 1 ? 0.02 : railLz + railThick / 2
    const midZ = singleBay ? posZ + baseH + loadH * 0.5 : posZ + loadH * 0.48
    // Lado direito da câmera (+X) corresponde ao fundo (+depthLen/2)
    const pt = projectToCanvas(boxCenter.x, depthLen / 2, midZ, camera, width, height)
    const lbl = `N${req.levelLabels?.[lvl - 1] || lvl}`
    const isHighlighted = req.highlightLevel === lvl
    const lvlPadX = singleBay ? 7 : 6
    const lvlPadY = singleBay ? 3 : 2.5
    const lvlDims = measureRoundedTag(ctx, lbl, {
      fontSize: levelFontSize,
      fontWeight: isHighlighted ? "700" : "600",
      fontFamily,
      padX: lvlPadX,
      padY: lvlPadY,
    })

    const tagX = Math.max(
      lvlDims.w / 2 + 4,
      Math.min(
        width - lvlDims.w / 2 - 4,
        pt.x + lvlDims.w / 2 + (singleBay ? 16 : isMini ? 16 : 14)
      )
    )
    const maxTagY =
      showChaoIndicator && lvl === 1
        ? chaoTagY - 12 - lvlDims.h / 2 - 6
        : height - lvlDims.h / 2 - 6
    const tagY = Math.max(lvlDims.h / 2 + 4, Math.min(maxTagY, pt.y))
    const tagBox = drawRoundedTag(ctx, tagX, tagY, lbl, {
      fontSize: levelFontSize,
      fontWeight: isHighlighted ? "700" : "600",
      fontFamily,
      textColor: isHighlighted ? "#ffffff" : "#1e293b",
      bgColor: isHighlighted ? "#0f172a" : "#f8fafc",
      borderColor: isHighlighted ? "#0f172a" : "#94a3b8",
      borderWidth: isMini ? 2.2 : 1.8,
      padX: lvlPadX,
      padY: lvlPadY,
      radius: 5,
    })
    levelTagBoxes.push(tagBox)

    if (!singleBay) {
      const targetArrowX = Math.min(tagBox.x - 10, pt.x + 4)
      drawMiniArrow(
        ctx,
        tagBox.x - 2,
        tagY,
        targetArrowX,
        pt.y,
        isHighlighted ? "#0f172a" : "#64748b",
        isHighlighted ? lineW : lineW * 0.68,
        isHighlighted ? headL : headL * 0.78,
        false,
        isHighlighted ? { halo: true } : undefined
      )
    }
  })

  // ── 2B. ETIQUETA + SETA EXPLÍCITA DA "ENTRADA" À ESQUERDA APONTANDO PARA A DIREITA ─
  const entryMouthPt = projectToCanvas(boxCenter.x, -depthLen / 2, 0.24, camera, width, height)
  const entryInsidePt = projectToCanvas(
    boxCenter.x,
    -depthLen / 2 + Math.min(0.55, slotStepY * 0.45),
    0.26,
    camera,
    width,
    height
  )
  const entryFontSize = singleBay ? (isMini ? 17 : 16) : isMini ? 16 : 15
  ctx.save()
  ctx.font = `700 ${entryFontSize}px ${fontFamily}`
  const approxEntryW = ctx.measureText("ENTRADA").width + 12
  ctx.restore()

  const entryTagX = Math.max(
    approxEntryW / 2 + 4,
    Math.min(width * 0.2, entryMouthPt.x - approxEntryW * 0.5 - (singleBay ? 18 : 16))
  )
  const entryTagY = Math.max(
    54,
    Math.min(height - 46, entryMouthPt.y - (singleBay ? 18 : 24))
  )
  const entryBox = drawRoundedTag(ctx, entryTagX, entryTagY, "ENTRADA", {
    fontSize: entryFontSize,
    fontWeight: "700",
    fontFamily,
    textColor: "#ffffff",
    bgColor: "#0284c7",
    borderColor: "#0369a1",
    borderWidth: 1.8,
    padX: 6,
    padY: 2.5,
    radius: 4,
  })
  drawMiniArrow(
    ctx,
    entryBox.x + entryBox.w + 2,
    entryTagY,
    Math.max(entryBox.x + entryBox.w + 14, entryInsidePt.x),
    entryInsidePt.y - 2,
    "#0284c7",
    isMini ? 3.0 : 2.8,
    isMini ? 10.5 : 10.0,
    false,
    { halo: true }
  )

  // ── 3. MINI SETAS DO PRODUTO (SKU) NO TOPO APONTANDO PARA OS PALETES ───────
  type SkuGroup = {
    sku: string
    color: string
    level?: number
    lastDepth?: number
    targets: Array<{ x: number; y: number }>
  }
  const skuGroups: SkuGroup[] = []

  if (req.slotAnnotations && req.slotAnnotations.length > 0) {
    // Agrupa apenas paletes CONTÍGUOS do mesmo SKU no mesmo nível.
    // Se houver outro SKU ou vão no meio (ex: A=SKU1, B=SKU2, C=SKU1),
    // cria etiquetas separadas sobre A e C para que nenhuma seta cruze ou sobreponha outro produto.
    const sortedAnns = [...req.slotAnnotations].sort(
      (a, b) => a.level - b.level || a.depth - b.depth
    )
    sortedAnns.forEach((ann) => {
      const posY = -depthLen / 2 + (ann.depth - 0.5) * slotStepY
      const railLz = levelSpacing * (ann.level - 1)
      const posZ = singleBay ? singleBay.palletBaseZ : ann.level === 1 ? 0.02 : railLz + railThick / 2
      const topZ = posZ + baseH + loadH
      const pt = projectToCanvas(boxCenter.x, posY, topZ, camera, width, height)
      const prev = skuGroups[skuGroups.length - 1]
      if (
        prev &&
        prev.level === ann.level &&
        prev.sku === ann.sku &&
        prev.lastDepth === ann.depth - 1
      ) {
        prev.targets.push(pt)
        prev.lastDepth = ann.depth
      } else {
        skuGroups.push({
          sku: ann.sku,
          color: ann.color,
          level: ann.level,
          lastDepth: ann.depth,
          targets: [pt],
        })
      }
    })
  } else if (
    req.highlightSkuLabel &&
    req.highlightLevel != null &&
    req.highlightDepths &&
    req.highlightDepths.length > 0
  ) {
    const lvl = req.highlightLevel
    const railLz = levelSpacing * (lvl - 1)
    const posZ = singleBay ? singleBay.palletBaseZ : lvl === 1 ? 0.02 : railLz + railThick / 2
    const targetZ = req.isEmptySlice ? posZ + loadH * 0.35 : posZ + baseH + loadH
    const sortedDepths = [...req.highlightDepths].sort((a, b) => a - b)
    let runTargets: Array<{ x: number; y: number }> = []
    let prevD: number | null = null
    sortedDepths.forEach((d) => {
      const posY = -depthLen / 2 + (d - 0.5) * slotStepY
      const pt = projectToCanvas(boxCenter.x, posY, targetZ, camera, width, height)
      if (prevD != null && d !== prevD + 1 && runTargets.length > 0) {
        skuGroups.push({
          sku: req.highlightSkuLabel!,
          color: req.isEmptySlice ? "#0284c7" : req.highlightColor || "#f59e0b",
          targets: runTargets,
        })
        runTargets = []
      }
      runTargets.push(pt)
      prevD = d
    })
    if (runTargets.length > 0) {
      skuGroups.push({
        sku: req.highlightSkuLabel,
        color: req.isEmptySlice ? "#0284c7" : req.highlightColor || "#f59e0b",
        targets: runTargets,
      })
    }
  } else if (req.highlightSkuLabel && req.slotColors) {
    const targets: Array<{ x: number; y: number }> = []
    Object.keys(req.slotColors).forEach((k) => {
      const [lStr, dStr] = k.split("_")
      const l = Number(lStr)
      const d = Number(dStr)
      const posY = -depthLen / 2 + (d - 0.5) * slotStepY
      const railLz = levelSpacing * (l - 1)
      const posZ = singleBay ? singleBay.palletBaseZ : l === 1 ? 0.02 : railLz + railThick / 2
      targets.push(projectToCanvas(boxCenter.x, posY, posZ + baseH + loadH, camera, width, height))
    })
    if (targets.length > 0) {
      skuGroups.push({
        sku: req.highlightSkuLabel,
        color: req.highlightColor || "#f59e0b",
        targets,
      })
    }
  }

  if (skuGroups.length > 0) {
    // Ordena da esquerda para direita pelo X médio dos alvos para evitar cruzamento de setas
    skuGroups.sort((a, b) => {
      const ax = a.targets.reduce((s, p) => s + p.x, 0) / a.targets.length
      const bx = b.targets.reduce((s, p) => s + p.x, 0) / b.targets.length
      return ax - bx
    })

    const count = skuGroups.length
    const skuFontSize = singleBay
      ? count >= 4
        ? isMini
          ? 19
          : 17
        : count > 2
        ? isMini
          ? 21
          : 18
        : isMini
        ? 24
        : 21
      : count >= 4
      ? isMini
        ? 18
        : 16
      : count > 2
      ? isMini
        ? 20
        : 18
      : count === 2
      ? isMini
        ? 22
        : 19
      : isMini
      ? 24
      : 21

    const tagPadX = isMini ? 7 : 7
    const tagPadY = isMini ? 3 : 3
    const usableLeft = isMini ? 14 : 18
    const topRightObstructionX = levelTagBoxes
      .filter((b) => b.y < (isMini ? 92 : 86))
      .reduce((minX, b) => Math.min(minX, b.x - 10), width - (isMini ? 14 : 18))
    const usableRight = Math.max(usableLeft + 140, topRightObstructionX)

    interface MeasuredGroup {
      grp: SkuGroup
      shortSku: string
      w: number
      h: number
      avgTargetX: number
      minTargetX: number
      maxTargetX: number
      minTargetY: number
    }

    const measured: MeasuredGroup[] = skuGroups.map((grp) => {
      const shortSku =
        count > 2 && grp.sku.length > 9 ? grp.sku.slice(0, 8) + "…" : grp.sku
      const dims = measureRoundedTag(ctx, shortSku, {
        fontSize: skuFontSize,
        fontWeight: "700",
        fontFamily,
        padX: tagPadX,
        padY: tagPadY,
        dotColor: grp.color,
      })
      return {
        grp,
        shortSku,
        w: dims.w,
        h: dims.h,
        avgTargetX: grp.targets.reduce((s, p) => s + p.x, 0) / grp.targets.length,
        minTargetX: Math.min(...grp.targets.map((t) => t.x)),
        maxTargetX: Math.max(...grp.targets.map((t) => t.x)),
        minTargetY: Math.min(...grp.targets.map((t) => t.y)),
      }
    })

    const relaxRowX = (
      items: Array<{ desiredX: number; w: number }>,
      leftBound: number,
      rightBound: number,
      minGap: number
    ): { xs: number[]; maxDrift: number; hasOverlap: boolean } => {
      if (items.length === 0) return { xs: [], maxDrift: 0, hasOverlap: false }
      const xs = items.map((it) =>
        Math.max(leftBound + it.w / 2, Math.min(rightBound - it.w / 2, it.desiredX))
      )
      for (let i = 1; i < items.length; i++) {
        const minAllowed = xs[i - 1] + items[i - 1].w / 2 + minGap + items[i].w / 2
        if (xs[i] < minAllowed) xs[i] = minAllowed
      }
      const last = items.length - 1
      if (xs[last] + items[last].w / 2 > rightBound) {
        xs[last] = rightBound - items[last].w / 2
        for (let i = last - 1; i >= 0; i--) {
          const maxAllowed = xs[i + 1] - items[i + 1].w / 2 - minGap - items[i].w / 2
          if (xs[i] > maxAllowed) xs[i] = maxAllowed
        }
      }
      if (xs[0] - items[0].w / 2 < leftBound) {
        xs[0] = leftBound + items[0].w / 2
        for (let i = 1; i < items.length; i++) {
          const minAllowed = xs[i - 1] + items[i - 1].w / 2 + minGap + items[i].w / 2
          if (xs[i] < minAllowed) xs[i] = minAllowed
        }
      }

      let hasOverlap = false
      for (let i = 1; i < items.length; i++) {
        if (xs[i] - items[i].w / 2 < xs[i - 1] + items[i - 1].w / 2 + 2) {
          hasOverlap = true
          break
        }
      }
      if (xs[last] + items[last].w / 2 > rightBound + 1) hasOverlap = true

      const maxDrift = items.reduce(
        (m, it, i) => Math.max(m, Math.abs(xs[i] - it.desiredX)),
        0
      )
      return { xs, maxDrift, hasOverlap }
    }

    const maxTagH = Math.max(...measured.map((m) => m.h))
    const globalMinTargetY = Math.min(...measured.map((m) => m.minTargetY))
    const minGap = isMini ? 10 : 12

    const singleRowAttempt = relaxRowX(
      measured.map((m) => ({ desiredX: m.avgTargetX, w: m.w })),
      usableLeft,
      usableRight,
      minGap
    )

    const canUseSingleRow =
      count === 1 ||
      (!singleRowAttempt.hasOverlap &&
        singleRowAttempt.maxDrift <= (singleBay ? 52 : 62))

    interface PlacedTag {
      item: MeasuredGroup
      cx: number
      cy: number
      box: { x: number; y: number; w: number; h: number }
    }
    const placedTags: PlacedTag[] = []

    if (canUseSingleRow) {
      measured.forEach((m, idx) => {
        let cx = singleRowAttempt.xs[idx]
        let cy =
          count === 1
            ? Math.max(
                m.h / 2 + 6,
                Math.min(height * 0.42, m.minTargetY - (isMini ? 44 : 40))
              )
            : Math.max(
                m.h / 2 + 6,
                Math.min(singleBay ? 48 : 34, globalMinTargetY - (isMini ? 42 : 38))
              )

        // Para níveis superiores (ex: N4) no modo Raio-X completo, desloca a etiqueta para a margem livre lateral
        if (!singleBay && count === 1 && m.minTargetY < (isMini ? 70 : 66)) {
          cy = Math.max(m.h / 2 + 6, 20)
          if (m.minTargetX > usableLeft + m.w + 26) {
            cx = Math.max(usableLeft + m.w / 2, m.minTargetX - m.w / 2 - 28)
          } else {
            cx = Math.min(usableRight - m.w / 2, m.maxTargetX + m.w / 2 + 28)
          }
        }

        placedTags.push({
          item: m,
          cx,
          cy,
          box: { x: cx - m.w / 2, y: cy - m.h / 2, w: m.w, h: m.h },
        })
      })
    } else {
      // Layout escalonado em 2 linhas horizontais independentes para nunca sobrepor nem afastar dos alvos
      const evenIndices = measured.map((_, i) => i).filter((i) => i % 2 === 0)
      const oddIndices = measured.map((_, i) => i).filter((i) => i % 2 === 1)

      const row0Relax = relaxRowX(
        evenIndices.map((i) => ({ desiredX: measured[i].avgTargetX, w: measured[i].w })),
        usableLeft,
        usableRight,
        minGap
      )
      const row1Relax = relaxRowX(
        oddIndices.map((i) => ({ desiredX: measured[i].avgTargetX, w: measured[i].w })),
        usableLeft,
        usableRight,
        minGap
      )

      const row0Y = Math.max(maxTagH / 2 + 5, 18)
      const row1DesiredY = row0Y + maxTagH + 8
      const row1MaxY = Math.max(row1DesiredY, globalMinTargetY - maxTagH / 2 - 22)
      const row1Y = Math.min(row1DesiredY, row1MaxY)

      evenIndices.forEach((origIdx, k) => {
        const m = measured[origIdx]
        const cx = row0Relax.xs[k]
        placedTags[origIdx] = {
          item: m,
          cx,
          cy: row0Y,
          box: { x: cx - m.w / 2, y: row0Y - m.h / 2, w: m.w, h: m.h },
        }
      })
      oddIndices.forEach((origIdx, k) => {
        const m = measured[origIdx]
        const cx = row1Relax.xs[k]
        placedTags[origIdx] = {
          item: m,
          cx,
          cy: row1Y,
          box: { x: cx - m.w / 2, y: row1Y - m.h / 2, w: m.w, h: m.h },
        }
      })
    }

    // 1) Desenha todas as setas primeiro, saindo da borda mais próxima da etiqueta,
    //    para nenhuma linha cortar o texto de etiquetas vizinhas
    placedTags.forEach((pt) => {
      const { item, cx, box: tagBox } = pt
      const { grp } = item
      grp.targets.forEach((t) => {
        const isBelowBadge = t.y >= tagBox.y + tagBox.h + 10
        let startX: number
        let startY: number
        if (isBelowBadge) {
          const inset = Math.min(tagBox.w * 0.28, 14)
          startX = Math.max(
            tagBox.x + inset,
            Math.min(tagBox.x + tagBox.w - inset, t.x)
          )
          startY = tagBox.y + tagBox.h + 1
        } else {
          const isRightSideTarget = t.x > cx
          startX = isRightSideTarget ? tagBox.x + tagBox.w - 2 : tagBox.x + 2
          startY = tagBox.y + tagBox.h * 0.56
        }
        const tipY = isBelowBadge ? Math.max(startY + 8, t.y - 2) : t.y - 2

        drawMiniArrow(
          ctx,
          startX,
          startY,
          t.x,
          tipY,
          grp.color,
          lineW * 1.18,
          headL * 1.18,
          Boolean(req.isEmptySlice),
          {
            halo: true,
            originDotRadius: isMini ? 4.4 : 4.0,
            originDotColor: grp.color,
          }
        )
      })
    })

    // 2) Desenha todas as etiquetas de SKU por cima, nítidas e sem sobreposição
    placedTags.forEach((pt) => {
      const { item, cx, cy } = pt
      drawRoundedTag(ctx, cx, cy, item.shortSku, {
        fontSize: skuFontSize,
        fontWeight: "700",
        fontFamily,
        textColor: "#0f172a",
        bgColor: "#ffffff",
        borderColor: item.grp.color,
        borderWidth: 2.4,
        padX: tagPadX,
        padY: tagPadY,
        radius: 4,
        dotColor: item.grp.color,
      })
    })
  }
}

/**
 * Renderiza em sequência snapshots PNG em Vista Lateral 3D para estruturas Drive-In / Rack,
 * compondo sobre cada snapshot mini setas nítidas indicando Produto, Nível e Profundidade.
 */
export async function renderDriveInSide3DSnapshots(
  requests: Side3DSnapshotRequest[],
  systems: SystemVisualRef[],
  options?: {
    width?: number
    height?: number
    isMini?: boolean
    signal?: AbortSignal
  }
): Promise<Record<string, string>> {
  const results: Record<string, string> = {}
  if (typeof window === "undefined" || requests.length === 0) return results

  const width = options?.width ?? 560
  const height = options?.height ?? 300
  const aspect = width / height

  THREE.Object3D.DEFAULT_UP.set(0, 0, 1)

  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      alpha: false,
      powerPreference: "high-performance",
    })
    renderer.setSize(width, height, false)
    renderer.setPixelRatio(1)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
  } catch (err) {
    console.warn("WebGL indisponível para captura 3D lateral de impressão:", err)
    return results
  }

  // Canvas 2D offscreen para compor o snapshot 3D + mini setas nítidas de Produto/Nível/Profundidade
  const compositeCanvas = document.createElement("canvas")
  compositeCanvas.width = width
  compositeCanvas.height = height
  const compositeCtx = compositeCanvas.getContext("2d")

  const scene = new THREE.Scene()
  scene.background = new THREE.Color("#ffffff")

  const ambient = new THREE.AmbientLight("#ffffff", 1.15)
  scene.add(ambient)

  const hemi = new THREE.HemisphereLight("#ffffff", "#cbd5e1", 1.15)
  hemi.position.set(0, 0, 1)
  scene.add(hemi)

  const keyLight = new THREE.DirectionalLight("#fffaf0", 1.55)
  keyLight.position.set(22, -16, 26)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight("#e0f2fe", 0.95)
  fillLight.position.set(-14, 18, 18)
  scene.add(fillLight)

  const camera = new THREE.PerspectiveCamera(28, aspect, 0.1, 300)
  camera.up.set(0, 0, 1)

  // Câmera lateral-frontal pelo lado +X: entrada nítida da Esquerda (-Y, 1/A) para a Direita (+Y, 3/C)
  const defaultViewDir = new THREE.Vector3(1.0, -0.26, 0.18).normalize()
  const levelViewDir = new THREE.Vector3(1.0, -0.28, 0.18).normalize()
  const rootStage = new THREE.Group()
  scene.add(rootStage)

  // Agrupa por (object.id, channelId) para reutilizar geometria entre níveis/SKUs do mesmo canal
  const groupsMap = new Map<string, Side3DSnapshotRequest[]>()
  requests.forEach((req) => {
    const gKey = `${req.object.id}::${req.channelId || ""}`
    const list = groupsMap.get(gKey)
    if (list) list.push(req)
    else groupsMap.set(gKey, [req])
  })

  const groupedBatches = Array.from(groupsMap.values())

  try {
    let renderedCount = 0

    for (let bIdx = 0; bIdx < groupedBatches.length; bIdx++) {
      if (options?.signal?.aborted) break

      const batch = groupedBatches[bIdx]
      const sampleReq = batch[0]
      const batchDisposables: Array<{ dispose: () => void }> = []

      const spatial = mapObjectToSpatial(sampleReq.object, DEFAULT_PIXELS_PER_METER)
      const structureGroup = buildSpatial3DObject(spatial, true, { systems })
      structureGroup.position.set(0, 0, 0)
      structureGroup.rotation.set(0, 0, 0)
      rootStage.add(structureGroup)

      // Oculta sprites e hitboxes invisíveis
      structureGroup.traverse((child) => {
        if (child instanceof THREE.Sprite) {
          child.visible = false
        } else if (
          child instanceof THREE.Mesh &&
          child.material instanceof THREE.MeshBasicMaterial &&
          child.material.opacity === 0
        ) {
          child.visible = false
        }
      })

      // Isola o canal específico + suas colunas laterais
      if (sampleReq.channelId) {
        let targetLane: THREE.Object3D | null = null
        structureGroup.traverse((child) => {
          if (
            !targetLane &&
            child.userData &&
            (child.userData.channelId === sampleReq.channelId ||
              child.userData.channelCode === sampleReq.channelId)
          ) {
            targetLane = child
          }
        })

        if (targetLane) {
          const laneData = (targetLane as THREE.Object3D).userData
          const activeChanId = laneData.channelId
          const activeLaneIdx = Number(laneData.laneIndex)
          const laneCenterX = Number(laneData.laneCenterX) || 0

          structureGroup.children.forEach((child) => {
            if (child instanceof THREE.Sprite) {
              child.visible = false
              return
            }
            if (child.userData?.channelId) {
              child.visible = child.userData.channelId === activeChanId
            } else if (typeof child.userData?.columnLineIndex === "number") {
              const colIdx = child.userData.columnLineIndex
              child.visible = colIdx === activeLaneIdx || colIdx === activeLaneIdx + 1
            } else {
              child.visible = false
            }
          })

          structureGroup.position.x = -laneCenterX
        }
      }

      structureGroup.updateWorldMatrix(true, true)

      const box = new THREE.Box3()
      const allChannelMeshes: THREE.Mesh[] = []
      structureGroup.traverse((c) => {
        if (c instanceof THREE.Mesh && isVisibleInHierarchy(c, structureGroup)) {
          c.userData.__origMaterial = c.material
          c.userData.__origCastShadow = c.castShadow
          c.userData.__origRenderOrder = c.renderOrder
          allChannelMeshes.push(c)
          box.expandByObject(c)
        }
      })

      if (box.isEmpty()) {
        box.set(new THREE.Vector3(-0.8, -2, 0), new THREE.Vector3(0.8, 2, 4))
      }

      const boxSize = new THREE.Vector3()
      const boxCenter = new THREE.Vector3()
      box.getSize(boxSize)
      box.getCenter(boxCenter)

      // Base de piso clara + faixa frontal indicando o lado da Entrada
      const padW = Math.max(1.2, boxSize.x + 0.55)
      const padD = Math.max(1.4, boxSize.y + 0.65)
      const floorGeo = new THREE.PlaneGeometry(padW, padD)
      const floorMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color("#f1f5f9"),
        roughness: 0.95,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
      const floorMesh = new THREE.Mesh(floorGeo, floorMat)
      floorMesh.position.set(boxCenter.x, boxCenter.y, -0.015)
      rootStage.add(floorMesh)
      batchDisposables.push(floorGeo, floorMat)

      const entryStripeGeo = new THREE.BoxGeometry(padW * 0.92, 0.09, 0.025)
      const entryStripeMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#0284c7"),
      })
      const entryStripe = new THREE.Mesh(entryStripeGeo, entryStripeMat)
      entryStripe.position.set(boxCenter.x, box.min.y - 0.16, 0.005)
      rootStage.add(entryStripe)
      batchDisposables.push(entryStripeGeo, entryStripeMat)

      for (let rIdx = 0; rIdx < batch.length; rIdx++) {
        if (options?.signal?.aborted) break

        const req = batch[rIdx]
        const hasSliceFilter =
          req.highlightLevel != null ||
          (req.highlightDepths && req.highlightDepths.length > 0) ||
          req.slotColors != null
        const sliceDisposables: Array<{ dispose: () => void }> = []
        const tempOutlines: Array<{ parent: THREE.Object3D; obj: THREE.LineSegments }> = []
        let activeBayGroup: THREE.Group | null = null
        let activeBox: THREE.Box3 = box
        let singleBayOverlayInfo: SingleBayOverlayInfo | undefined

        if (!hasSliceFilter) {
          structureGroup.visible = true
          // Modo completo: restaura materiais originais do Drive-In com espaço para setas de eixo
          scene.background = new THREE.Color("#f8fafc")
          floorMat.opacity = 1
          floorMat.transparent = false
          floorMat.color.set("#e2e8f0")
          entryStripeMat.opacity = 1
          entryStripeMat.transparent = false

          allChannelMeshes.forEach((m) => {
            m.visible = true
            m.material = m.userData.__origMaterial
            m.castShadow = Boolean(m.userData.__origCastShadow)
            m.renderOrder = Number(m.userData.__origRenderOrder) || 0
          })

          const fit = computeTightCameraFit(box, defaultViewDir, camera, aspect, 1.1)
          camera.position.copy(fit.position)
          camera.lookAt(fit.target)
          camera.updateMatrixWorld()
        } else if (req.hideInactiveElements && req.highlightLevel != null) {
          // Modo Só Nível (Limpo): renderiza exclusivamente uma baia compacta de 1 único nível
          // (estrutura curta de 1 nível + paletes ativos, sem os demais níveis/transparências)
          structureGroup.visible = false
          scene.background = new THREE.Color("#ffffff")
          floorMat.color.set("#e2e8f0")
          floorMat.transparent = false
          floorMat.opacity = 1
          entryStripeMat.transparent = false
          entryStripeMat.opacity = 1

          const levelsNom = Math.max(1, req.levelsCount || Number(req.object.props?.levels) || 4)
          const depthsNom = Math.max(1, req.depthsCount || Number(req.object.props?.depth) || 4)
          const laneWidthNom = Math.max(0.9, boxSize.x - 0.08)
          const nomLoadH = Math.min(1.4, (spatial.dimensions.height / levelsNom) * 0.75)

          const isDriveThrough = spatial.type.toLowerCase() === "drive_through"
          const built = buildSingleLevelBayGroup(
            laneWidthNom,
            spatial.dimensions.depth,
            depthsNom,
            req.highlightLevel,
            nomLoadH,
            isDriveThrough,
            req,
            sliceDisposables
          )
          activeBayGroup = built.group
          activeBox = built.bayBox
          singleBayOverlayInfo = built.overlayInfo
          rootStage.add(activeBayGroup)

          const fit = computeTightCameraFit(activeBox, levelViewDir, camera, aspect, 1.28)
          camera.position.copy(fit.position)
          camera.lookAt(fit.target)
          camera.updateMatrixWorld()
        } else {
          structureGroup.visible = true
          // Modo Por Nível / Código:
          // - Padrão: outros níveis/códigos em transparência fraca (efeito raio-X)
          // - hideInactiveElements: oculta totalmente paletes/trilhos inativos, mantendo estrutura limpa p/ visualização
          const isolateClean = Boolean(req.hideInactiveElements)
          scene.background = new THREE.Color("#ffffff")
          floorMat.color.set(isolateClean ? "#e2e8f0" : "#cbd5e1")
          floorMat.transparent = !isolateClean
          floorMat.opacity = isolateClean ? 1 : req.highlightLevel === 1 ? 0.92 : 0.78
          entryStripeMat.transparent = !isolateClean
          entryStripeMat.opacity = isolateClean ? 1 : 0.95

          const ghostStructMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color("#94a3b8"),
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
          })
          const cleanFrameMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color("#cbd5e1"),
            roughness: 0.68,
            metalness: 0.14,
          })
          const cleanFrameEdgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color("#64748b"),
            transparent: true,
            opacity: 0.45,
          })
          const activeRailMat = isolateClean
            ? new THREE.MeshStandardMaterial({
                color: new THREE.Color("#334155"),
                roughness: 0.45,
                metalness: 0.25,
              })
            : new THREE.MeshBasicMaterial({
                color: new THREE.Color("#475569"),
                transparent: true,
                opacity: 0.38,
                depthWrite: false,
              })
          const ghostPalletMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color("#cbd5e1"),
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
          })
          const ghostPalletEdgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color("#94a3b8"),
            transparent: true,
            opacity: 0.18,
          })
          const activeArrowMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color("#0284c7"),
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
          })
          const activeDeckMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color("#78350f"),
            roughness: 0.8,
            metalness: 0.05,
          })
          const activeEdgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color("#0f172a"),
            transparent: true,
            opacity: 0.6,
          })

          sliceDisposables.push(
            ghostStructMat,
            cleanFrameMat,
            cleanFrameEdgeMat,
            activeRailMat,
            ghostPalletMat,
            ghostPalletEdgeMat,
            activeArrowMat,
            activeDeckMat,
            activeEdgeMat
          )

          const activeColorCache = new Map<string, THREE.MeshStandardMaterial>()
          const getActiveLoadMat = (hex: string) => {
            const existing = activeColorCache.get(hex)
            if (existing) return existing
            const mat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(hex),
              roughness: 0.42,
              metalness: 0.06,
            })
            activeColorCache.set(hex, mat)
            sliceDisposables.push(mat)
            return mat
          }

          allChannelMeshes.forEach((m) => {
            const ud = m.userData || {}
            if (ud.isPalletDeck || ud.isPalletLoad) {
              const pLvl = Number(ud.level)
              const pDep = Number(ud.depth)
              const levelMatch = req.highlightLevel == null || pLvl === req.highlightLevel
              const depthMatch = !req.highlightDepths || req.highlightDepths.includes(pDep)
              const slotMatch =
                req.highlightLevel != null || !req.slotColors || Boolean(req.slotColors[`${pLvl}_${pDep}`])
              const isActive = levelMatch && depthMatch && slotMatch && !req.isEmptySlice

              if (isActive) {
                m.visible = true
                if (ud.isPalletDeck) {
                  m.material = activeDeckMat
                } else {
                  const slotKey = `${pLvl}_${pDep}`
                  const hex = req.slotColors?.[slotKey] || req.highlightColor || "#f59e0b"
                  m.material = getActiveLoadMat(hex)
                  const edgesGeo = new THREE.EdgesGeometry(m.geometry)
                  const outline = new THREE.LineSegments(edgesGeo, activeEdgeMat)
                  m.add(outline)
                  tempOutlines.push({ parent: m, obj: outline })
                  sliceDisposables.push(edgesGeo)
                }
                m.castShadow = false
                m.renderOrder = 3
              } else if (isolateClean) {
                m.visible = false
              } else {
                m.visible = true
                m.material = ghostPalletMat
                if (ud.isPalletLoad) {
                  const edgesGeo = new THREE.EdgesGeometry(m.geometry)
                  const outline = new THREE.LineSegments(edgesGeo, ghostPalletEdgeMat)
                  m.add(outline)
                  tempOutlines.push({ parent: m, obj: outline })
                  sliceDisposables.push(edgesGeo)
                }
                m.castShadow = false
                m.renderOrder = 1
              }
            } else if (ud.isRail) {
              const isActiveRail = req.highlightLevel != null && Number(ud.level) === req.highlightLevel
              if (isActiveRail) {
                m.visible = true
                m.material = activeRailMat
                m.castShadow = false
                m.renderOrder = 2
              } else if (isolateClean) {
                m.visible = false
              } else {
                m.visible = true
                m.material = ghostStructMat
                m.castShadow = false
                m.renderOrder = 0
              }
            } else if (ud.isEntryArrow) {
              m.visible = true
              m.material = activeArrowMat
              m.castShadow = false
              m.renderOrder = 1
            } else if (isolateClean) {
              if (m.geometry instanceof THREE.PlaneGeometry) {
                m.visible = false
              } else {
                m.visible = true
                m.material = cleanFrameMat
                const edgesGeo = new THREE.EdgesGeometry(m.geometry)
                const outline = new THREE.LineSegments(edgesGeo, cleanFrameEdgeMat)
                m.add(outline)
                tempOutlines.push({ parent: m, obj: outline })
                sliceDisposables.push(edgesGeo)
                m.castShadow = false
                m.renderOrder = 1
              }
            } else {
              m.visible = true
              m.material = ghostStructMat
              m.castShadow = false
              m.renderOrder = 0
            }
          })

          // Enquadramento perspectivo justo ampliando a representação 3D com margem limpa para setas e etiquetas
          const fit = computeTightCameraFit(box, levelViewDir, camera, aspect, 1.14)
          camera.position.copy(fit.position)
          camera.lookAt(fit.target)
          camera.updateMatrixWorld()
        }

        renderer.render(scene, camera)

        if (compositeCtx) {
          compositeCtx.clearRect(0, 0, width, height)
          compositeCtx.drawImage(renderer.domElement, 0, 0, width, height)
          renderAnnotationOverlay(
            compositeCtx,
            width,
            height,
            camera,
            req,
            activeBox,
            spatial.dimensions.depth,
            spatial.dimensions.height,
            options?.isMini ?? width <= 640,
            singleBayOverlayInfo
          )
          results[req.key] = compositeCanvas.toDataURL("image/png")
        } else {
          results[req.key] = renderer.domElement.toDataURL("image/png")
        }

        if (activeBayGroup) {
          rootStage.remove(activeBayGroup)
          disposeGroupGeometries(activeBayGroup)
          activeBayGroup = null
        }
        structureGroup.visible = true

        // Remove contornos e descarta materiais temporários deste slice
        tempOutlines.forEach(({ parent, obj }) => {
          parent.remove(obj)
        })
        sliceDisposables.forEach((d) => {
          try {
            d.dispose()
          } catch {
            // ignora erro de dispose
          }
        })

        renderedCount++
        if (renderedCount % 8 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
      }

      // Limpa cena para o próximo canal
      disposeGroupGeometries(rootStage, batchDisposables)
      while (rootStage.children.length > 0) {
        rootStage.remove(rootStage.children[0])
      }
    }
  } finally {
    disposeGroupGeometries(rootStage)
    renderer.dispose()
  }

  return results
}
