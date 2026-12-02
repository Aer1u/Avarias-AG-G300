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
  dashed: boolean = false
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const dist = Math.hypot(dx, dy)
  if (dist < 2) return

  const angle = Math.atan2(dy, dx)
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  if (dashed) ctx.setLineDash([4, 3])

  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()

  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - Math.PI / 6),
    y2 - headLen * Math.sin(angle - Math.PI / 6)
  )
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + Math.PI / 6),
    y2 - headLen * Math.sin(angle + Math.PI / 6)
  )
  ctx.closePath()
  ctx.fill()
  ctx.restore()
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
  isMini: boolean
) {
  const levels = Math.max(1, req.levelsCount || Number(req.object.props?.levels) || 4)
  const depths = Math.max(1, req.depthsCount || Number(req.object.props?.depth) || 4)
  const levelSpacing = heightLen / levels
  const slotStepY = depthLen / depths
  const railThick = 0.06
  const baseH = 0.12
  const loadH = Math.min(1.4, levelSpacing * 0.75)

  const boxCenter = new THREE.Vector3()
  box.getCenter(boxCenter)

  const fontFamily = "Inter, Arial, sans-serif"
  const lineW = isMini ? 2.0 : 2.0
  const headL = isMini ? 7.5 : 8.0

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
  const depthFontSize = isMini ? 23 : 19
  const labelBaseY = Math.min(height - (isMini ? 16 : 16), maxBaseY + (isMini ? 24 : 25))

  depthPoints.forEach((dp) => {
    const clampedX = Math.max(isMini ? 32 : 34, Math.min(width - (isMini ? 42 : 42), dp.px))
    const arrowTipY = Math.min(labelBaseY - (isMini ? 14 : 12), dp.py + 3)
    const arrowStartY = labelBaseY - (isMini ? 12 : 10)

    drawMiniArrow(
      ctx,
      clampedX,
      arrowStartY,
      clampedX,
      arrowTipY,
      dp.active ? (req.isEmptySlice ? "#0284c7" : "#0f172a") : "#94a3b8",
      dp.active ? lineW : lineW * 0.65,
      dp.active ? headL : headL * 0.72,
      Boolean(dp.active && req.isEmptySlice)
    )

    if (dp.active) {
      drawRoundedTag(ctx, clampedX, labelBaseY, dp.label, {
        fontSize: depthFontSize,
        fontWeight: "700",
        fontFamily,
        textColor: "#0f172a",
        bgColor: "#ffffff",
        borderColor: req.isEmptySlice ? "#0284c7" : dp.color,
        borderWidth: isMini ? 2.0 : 1.8,
        padX: isMini ? 5 : 5,
        padY: isMini ? 2 : 2,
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
  const floorLeftPt = projectToCanvas(box.max.x * 0.85, -depthLen / 2 - 0.14, 0, camera, width, height)
  const floorRightPt = projectToCanvas(box.max.x * 0.85, depthLen / 2 + 0.14, 0, camera, width, height)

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

  const chaoFontSize = isMini ? 14 : 13
  const chaoTagY = Math.max(24, Math.min(height - 28, floorRightPt.y + 4))
  const chaoTagX = Math.min(width - 28, floorRightPt.x + (isMini ? 32 : 34))
  const chaoBox = drawRoundedTag(ctx, chaoTagX, chaoTagY, "CHÃO", {
    fontSize: chaoFontSize,
    fontWeight: "700",
    fontFamily,
    textColor: "#0f172a",
    bgColor: "#e2e8f0",
    borderColor: "#475569",
    borderWidth: 1.5,
    padX: 4,
    padY: 1.5,
    radius: 3,
  })
  drawMiniArrow(
    ctx,
    chaoBox.x - 1,
    chaoTagY,
    Math.min(chaoBox.x - 6, floorRightPt.x + 1),
    floorRightPt.y,
    "#334155",
    isMini ? 1.8 : 1.7,
    isMini ? 6.5 : 7.0
  )

  // ── 2. MINI SETA DE NÍVEL NA DIREITA (N1..N4) ──────────────────────────────
  const targetLevels =
    req.highlightLevel != null
      ? [req.highlightLevel]
      : Array.from({ length: levels }, (_, i) => i + 1)

  const levelFontSize = isMini ? 22 : 17
  targetLevels.forEach((lvl) => {
    const railLz = levelSpacing * (lvl - 1)
    const posZ = lvl === 1 ? 0.02 : railLz + railThick / 2
    const midZ = posZ + loadH * 0.48
    // Lado direito da câmera (+X) corresponde ao fundo (+depthLen/2)
    const pt = projectToCanvas(boxCenter.x, depthLen / 2, midZ, camera, width, height)
    const lbl = `N${req.levelLabels?.[lvl - 1] || lvl}`
    const isHighlighted = req.highlightLevel === lvl

    const tagX = Math.min(width - (isMini ? 26 : 25), pt.x + (isMini ? 34 : 33))
    const maxTagY = lvl === 1 ? chaoTagY - 26 : height - 30
    const tagY = Math.max(18, Math.min(maxTagY, pt.y))
    const tagBox = drawRoundedTag(ctx, tagX, tagY, lbl, {
      fontSize: levelFontSize,
      fontWeight: isHighlighted ? "700" : "600",
      fontFamily,
      textColor: isHighlighted ? "#ffffff" : "#1e293b",
      bgColor: isHighlighted ? "#0f172a" : "#f8fafc",
      borderColor: isHighlighted ? "#0f172a" : "#94a3b8",
      borderWidth: isMini ? 1.6 : 1.5,
      padX: isMini ? 5 : 5,
      padY: isMini ? 2 : 2,
      radius: 4,
    })

    const targetArrowX = Math.min(tagBox.x - 8, pt.x + 4)
    drawMiniArrow(
      ctx,
      tagBox.x - 2,
      tagY,
      targetArrowX,
      pt.y,
      isHighlighted ? "#0f172a" : "#64748b",
      isHighlighted ? lineW : lineW * 0.72,
      isHighlighted ? headL : headL * 0.78
    )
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
  const entryFontSize = isMini ? 15 : 14
  ctx.save()
  ctx.font = `700 ${entryFontSize}px ${fontFamily}`
  const approxEntryW = ctx.measureText("ENTRADA").width + 10
  ctx.restore()

  const entryTagX = Math.max(
    approxEntryW / 2 + 4,
    Math.min(width * 0.2, entryMouthPt.x - approxEntryW * 0.5 - 14)
  )
  const entryTagY = Math.max(54, Math.min(height - 44, entryMouthPt.y - (isMini ? 22 : 24)))
  const entryBox = drawRoundedTag(ctx, entryTagX, entryTagY, "ENTRADA", {
    fontSize: entryFontSize,
    fontWeight: "700",
    fontFamily,
    textColor: "#ffffff",
    bgColor: "#0284c7",
    borderColor: "#0369a1",
    borderWidth: 1.6,
    padX: 5,
    padY: 2,
    radius: 4,
  })
  drawMiniArrow(
    ctx,
    entryBox.x + entryBox.w + 2,
    entryTagY,
    Math.max(entryBox.x + entryBox.w + 10, entryInsidePt.x),
    entryInsidePt.y - 2,
    "#0284c7",
    isMini ? 2.4 : 2.3,
    isMini ? 8.5 : 8.5
  )

  // ── 3. MINI SETAS DO PRODUTO (SKU) NO TOPO APONTANDO PARA OS PALETES ───────
  type SkuGroup = {
    sku: string
    color: string
    targets: Array<{ x: number; y: number }>
  }
  const skuGroups: SkuGroup[] = []

  if (req.slotAnnotations && req.slotAnnotations.length > 0) {
    const bySku = new Map<string, SkuGroup>()
    req.slotAnnotations.forEach((ann) => {
      const posY = -depthLen / 2 + (ann.depth - 0.5) * slotStepY
      const railLz = levelSpacing * (ann.level - 1)
      const posZ = ann.level === 1 ? 0.02 : railLz + railThick / 2
      const topZ = posZ + baseH + loadH
      const pt = projectToCanvas(boxCenter.x, posY, topZ, camera, width, height)
      const existing = bySku.get(ann.sku)
      if (existing) {
        existing.targets.push(pt)
      } else {
        const g: SkuGroup = { sku: ann.sku, color: ann.color, targets: [pt] }
        bySku.set(ann.sku, g)
        skuGroups.push(g)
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
    const posZ = lvl === 1 ? 0.02 : railLz + railThick / 2
    const targetZ = req.isEmptySlice ? posZ + loadH * 0.35 : posZ + baseH + loadH
    const targets = req.highlightDepths.map((d) => {
      const posY = -depthLen / 2 + (d - 0.5) * slotStepY
      return projectToCanvas(boxCenter.x, posY, targetZ, camera, width, height)
    })
    skuGroups.push({
      sku: req.highlightSkuLabel,
      color: req.isEmptySlice ? "#0284c7" : req.highlightColor || "#f59e0b",
      targets,
    })
  } else if (req.highlightSkuLabel && req.slotColors) {
    const targets: Array<{ x: number; y: number }> = []
    Object.keys(req.slotColors).forEach((k) => {
      const [lStr, dStr] = k.split("_")
      const l = Number(lStr)
      const d = Number(dStr)
      const posY = -depthLen / 2 + (d - 0.5) * slotStepY
      const railLz = levelSpacing * (l - 1)
      const posZ = l === 1 ? 0.02 : railLz + railThick / 2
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
    const skuFontSize =
      count > 2 ? (isMini ? 17 : 16) : count === 2 ? (isMini ? 18 : 17) : isMini ? 20 : 18
    const usableLeft = isMini ? 36 : 40
    const usableRight = width - (isMini ? 58 : 60)
    const span = Math.max(40, usableRight - usableLeft)

    skuGroups.forEach((grp, idx) => {
      const avgTargetX = grp.targets.reduce((s, p) => s + p.x, 0) / grp.targets.length
      const slotCenterX =
        count === 1
          ? Math.max(usableLeft + 24, Math.min(usableRight - 24, avgTargetX))
          : usableLeft + ((idx + 0.5) / count) * span

      const minTargetY = Math.min(...grp.targets.map((t) => t.y))
      const topTagY =
        count === 1
          ? Math.max(14, Math.min(height * 0.42, minTargetY - (isMini ? 22 : 26)))
          : count > 2 && idx % 2 === 1
          ? 34
          : 14

      const shortSku =
        count > 2 && grp.sku.length > 8 ? grp.sku.slice(0, 7) + "…" : grp.sku

      const tagBox = drawRoundedTag(ctx, slotCenterX, topTagY, shortSku, {
        fontSize: skuFontSize,
        fontWeight: "700",
        fontFamily,
        textColor: "#0f172a",
        bgColor: "#ffffff",
        borderColor: grp.color,
        borderWidth: isMini ? 1.8 : 1.8,
        padX: isMini ? 5 : 6,
        padY: isMini ? 2 : 2.5,
        radius: 4,
        dotColor: grp.color,
      })

      grp.targets.forEach((t) => {
        drawMiniArrow(
          ctx,
          slotCenterX,
          tagBox.y + tagBox.h + 1,
          t.x,
          Math.max(tagBox.y + tagBox.h + 5, t.y - 3),
          grp.color,
          lineW,
          headL,
          Boolean(req.isEmptySlice)
        )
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

        if (!hasSliceFilter) {
          // Modo completo: restaura materiais originais do Drive-In com espaço para setas de eixo
          scene.background = new THREE.Color("#f8fafc")
          floorMat.opacity = 1
          floorMat.transparent = false
          floorMat.color.set("#e2e8f0")
          entryStripeMat.opacity = 1
          entryStripeMat.transparent = false

          allChannelMeshes.forEach((m) => {
            m.material = m.userData.__origMaterial
            m.castShadow = Boolean(m.userData.__origCastShadow)
            m.renderOrder = Number(m.userData.__origRenderOrder) || 0
          })

          const fit = computeTightCameraFit(box, defaultViewDir, camera, aspect, 1.14)
          camera.position.copy(fit.position)
          camera.lookAt(fit.target)
          camera.updateMatrixWorld()
        } else {
          // Modo Por Nível / Código: estrutura, outros níveis e outros códigos quase transparentes, mas Chão e Entrada sempre explícitos
          scene.background = new THREE.Color("#ffffff")
          floorMat.color.set("#cbd5e1")
          floorMat.transparent = true
          floorMat.opacity = req.highlightLevel === 1 ? 0.92 : 0.78
          entryStripeMat.transparent = true
          entryStripeMat.opacity = 0.95

          const ghostStructMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color("#94a3b8"),
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
          })
          const activeRailMat = new THREE.MeshBasicMaterial({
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
            opacity: 0.9,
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
            opacity: 0.55,
          })

          sliceDisposables.push(
            ghostStructMat,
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
              } else {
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
            } else if (ud.isRail && req.highlightLevel != null && Number(ud.level) === req.highlightLevel) {
              m.material = activeRailMat
              m.castShadow = false
              m.renderOrder = 1
            } else if (ud.isEntryArrow) {
              m.material = activeArrowMat
              m.castShadow = false
              m.renderOrder = 1
            } else {
              m.material = ghostStructMat
              m.castShadow = false
              m.renderOrder = 0
            }
          })

          // Enquadramento perspectivo justo mantendo margem exata para mini setas e etiqueta ENTRADA à direita
          const fit = computeTightCameraFit(box, levelViewDir, camera, aspect, 1.22)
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
            box,
            spatial.dimensions.depth,
            spatial.dimensions.height,
            width <= 540
          )
          results[req.key] = compositeCanvas.toDataURL("image/png")
        } else {
          results[req.key] = renderer.domElement.toDataURL("image/png")
        }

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
