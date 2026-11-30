// =============================================================================
// NEXUS ERP — MapLayers / WorkspacePrint3DSideView.ts
// Renderizador offscreen de Vista Lateral 3D (Entrada -> Fundo / Níveis)
// Gera snapshots PNG nítidos via Three.js a partir da geometria real + paletes
// ocupados, garantindo 100% de fidelidade na impressão/PDF (sem canvas em branco).
// =============================================================================

import * as THREE from "three"
import type { MapObject, SystemVisualRef } from "../MapLibrary/types"
import { mapObjectToSpatial, DEFAULT_PIXELS_PER_METER } from "../Map3D/spatialAdapter"
import { buildSpatial3DObject } from "../Map3D/geometryCatalog"

export interface Side3DSnapshotRequest {
  key: string
  object: MapObject
  channelId?: string | null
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
  aspect: number
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const center = new THREE.Vector3()
  const size = new THREE.Vector3()
  box.getCenter(center)
  box.getSize(size)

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

  let maxHalfW = 0.5
  let maxHalfH = 0.5
  let maxHalfDepth = 0.5

  corners.forEach((corner) => {
    const rel = corner.sub(center)
    maxHalfW = Math.max(maxHalfW, Math.abs(rel.dot(right)))
    maxHalfH = Math.max(maxHalfH, Math.abs(rel.dot(camUp)))
    maxHalfDepth = Math.max(maxHalfDepth, Math.abs(rel.dot(dir)))
  })

  const vFovRad = THREE.MathUtils.degToRad(camera.fov)
  const tanHalfV = Math.tan(vFovRad / 2)
  const tanHalfH = tanHalfV * Math.max(0.5, aspect)

  const distV = maxHalfH / tanHalfV
  const distH = maxHalfW / tanHalfH
  const distance = Math.max(distV, distH) * 1.18 + maxHalfDepth

  const target = center.clone()
  const position = target.clone().addScaledVector(dir, distance)
  return { position, target }
}

/**
 * Renderiza em sequência snapshots PNG em Vista Lateral 3D para estruturas Drive-In / Rack.
 * Ângulo padrão (+X, -0.32Y, +0.22Z):
 *  - Esquerda = Entrada do canal (P1)
 *  - Direita  = Fundo do canal (P_max)
 *  - Base -> Topo = Nível 1 -> Nível N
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

  const width = options?.width ?? 580
  const height = options?.height ?? 310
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
  } catch (err) {
    console.warn("WebGL indisponível para captura 3D lateral de impressão:", err)
    return results
  }

  const scene = new THREE.Scene()
  scene.background = new THREE.Color("#f8fafc")

  const ambient = new THREE.AmbientLight("#ffffff", 1.1)
  scene.add(ambient)

  const hemi = new THREE.HemisphereLight("#ffffff", "#cbd5e1", 1.15)
  hemi.position.set(0, 0, 1)
  scene.add(hemi)

  const keyLight = new THREE.DirectionalLight("#fffaf0", 1.65)
  keyLight.position.set(22, -16, 26)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight("#e0f2fe", 0.9)
  fillLight.position.set(-14, 18, 18)
  scene.add(fillLight)

  const camera = new THREE.PerspectiveCamera(28, aspect, 0.1, 300)
  camera.up.set(0, 0, 1)

  const viewDir = new THREE.Vector3(1.0, -0.32, 0.22).normalize()
  const rootStage = new THREE.Group()
  scene.add(rootStage)

  try {
    for (let i = 0; i < requests.length; i++) {
      if (options?.signal?.aborted) break

      const req = requests[i]
      const localDisposables: Array<{ dispose: () => void }> = []

      const spatial = mapObjectToSpatial(req.object, DEFAULT_PIXELS_PER_METER)
      const structureGroup = buildSpatial3DObject(spatial, true, { systems })
      structureGroup.position.set(0, 0, 0)
      structureGroup.rotation.set(0, 0, 0)
      rootStage.add(structureGroup)

      // Oculta placas Sprite aéreas para não obstruir a elevação lateral dos níveis superiores
      structureGroup.traverse((child) => {
        if (child instanceof THREE.Sprite) {
          child.visible = false
        }
      })

      // Se um canal específico foi solicitado, isola somente esse canal + suas colunas laterais
      if (req.channelId) {
        let targetLane: THREE.Object3D | null = null
        structureGroup.traverse((child) => {
          if (
            !targetLane &&
            child.userData &&
            (child.userData.channelId === req.channelId ||
              child.userData.channelCode === req.channelId)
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
      structureGroup.traverse((c) => {
        if (c instanceof THREE.Mesh && isVisibleInHierarchy(c, structureGroup)) {
          if (c.material instanceof THREE.MeshBasicMaterial && c.material.opacity === 0) return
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

      // Base de piso clara + faixa frontal indicando o lado da Entrada (P1)
      const padW = Math.max(1.2, boxSize.x + 0.65)
      const padD = Math.max(1.5, boxSize.y + 0.75)
      const floorGeo = new THREE.PlaneGeometry(padW, padD)
      const floorMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color("#e2e8f0"),
        roughness: 0.95,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
      const floorMesh = new THREE.Mesh(floorGeo, floorMat)
      floorMesh.position.set(boxCenter.x, boxCenter.y, -0.015)
      rootStage.add(floorMesh)
      localDisposables.push(floorGeo, floorMat)

      const entryStripeGeo = new THREE.BoxGeometry(padW * 0.92, 0.08, 0.025)
      const entryStripeMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#0284c7"),
      })
      const entryStripe = new THREE.Mesh(entryStripeGeo, entryStripeMat)
      entryStripe.position.set(boxCenter.x, box.min.y - 0.18, 0.005)
      rootStage.add(entryStripe)
      localDisposables.push(entryStripeGeo, entryStripeMat)

      const fit = computeTightCameraFit(box, viewDir, camera, aspect)
      camera.position.copy(fit.position)
      camera.lookAt(fit.target)
      camera.updateMatrixWorld()

      renderer.render(scene, camera)
      results[req.key] = renderer.domElement.toDataURL("image/png")

      // Limpa cena para o próximo snapshot
      disposeGroupGeometries(rootStage, localDisposables)
      while (rootStage.children.length > 0) {
        rootStage.remove(rootStage.children[0])
      }

      // Cede o event loop periodicamente para manter UI fluida em mapas grandes
      if (i % 3 === 2) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
  } finally {
    disposeGroupGeometries(rootStage)
    renderer.dispose()
  }

  return results
}
