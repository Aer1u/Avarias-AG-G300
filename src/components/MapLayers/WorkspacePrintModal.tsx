// =============================================================================
// NEXUS ERP — MapLayers / WorkspacePrintModal.tsx
// Sistema de Impressão Operacional do Workspace (Estilo G300 + Vista Lateral 3D)
// • Layout 1: Manifesto de Conferência (com Vista Lateral 3D + Grade Nível×Prof)
// • Layout 2: Relação Consolidada por Produto (SKU) + Saldo Origem (Chão)
// • Portal isolado em document.body (#workspace-print-portal) para multipágina A4
// =============================================================================

"use client"

import React, { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import {
  Printer,
  X,
  FileText,
  Package,
  Box,
  Layers,
  CheckSquare,
  Square,
  Search,
  Check,
  Loader2,
  ClipboardList,
  Compass,
  FileSpreadsheet,
} from "lucide-react"
import { downloadWorkspaceExcelFromEntries } from "@/lib/workspaceExcelExport"
import type { MapObject } from "../MapLibrary/types"
import type { DimensionConfig, StorageChannel } from "../MapLibrary/dimensionsTypes"
import type { BusinessSystem } from "../Systems/types"
import {
  DEFAULT_G300_LEVELS_CONFIG,
  DEFAULT_G300_DEPTH_CONFIG,
  generateDimensionItems,
} from "../MapLibrary/dimensionManager"
import { ensureDriveChannels } from "../MapLibrary/spatialContainment"
import { getLocalItems, type MapeamentoItem } from "@/lib/mapeamentosStorage"
import { hydrateWorkspaceItemsFromSupabase } from "@/lib/workspaceItemsSync"
import {
  filterItemsForDriveChannel,
  isItemBelongingToObject,
  parsePositionKeyParts,
} from "@/lib/driveOccupancy"
import {
  isOpenSystem,
  resolveSystemForChannel,
  resolveSystemForObject,
} from "@/lib/systemVisuals"
import {
  fetchAndSyncSystemBalances,
  getSystemBalanceSnapshot,
  normalizeSku,
  type SystemBalanceSnapshot,
} from "../Systems/systemBalanceService"
import { supabase } from "@/lib/supabase"
import {
  renderDriveInSide3DSnapshots,
  type Side3DSnapshotRequest,
} from "./WorkspacePrint3DSideView"
import { cn } from "@/lib/utils"

export type WorkspacePrintLayout = "manifesto" | "produtos"
export type PrintOrientation = "portrait" | "landscape"

export interface WorkspacePrintModalProps {
  isOpen: boolean
  onClose: () => void
  objects: MapObject[]
  systems: BusinessSystem[]
  workspaceId?: string
  workspaceName?: string
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
  initialObjectIds?: string[]
  initialChannelId?: string | null
  initialSystemId?: string | null
}

interface PrintableSlotItem {
  sku: string
  descricao: string
  quantidade: number
  idPalete?: string
  isAvaria?: boolean
  tipoAvaria?: string
  observacao?: string
}

interface PrintableChannelEntry {
  entryKey: string
  snapshotKey: string
  object: MapObject
  objectDisplayName: string
  isCompartment: boolean
  channel: StorageChannel | null
  channelTitle: string
  levels: number
  depths: number
  capacity: number
  levelLabels: string[]
  depthLabels: string[]
  system: BusinessSystem | undefined
  isBlocked: boolean
  items: MapeamentoItem[]
  occupiedSlotsCount: number
  totalUnits: number
  palletCount: number
}

interface SkuSummaryRow {
  sku: string
  descricao: string
  totalUnits: number
  palletCount: number
  positionsCount: number
  originBalance: number | null
  locations: string[]
}

const PRINTABLE_STORAGE_TYPES = new Set([
  "drive_in",
  "drive_through",
  "pallet_rack",
  "compartment",
])

const G300_PRINT_FONT = "'Inter', Arial, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"

function fmtNum(val: number): string {
  return Math.round(val).toLocaleString("pt-BR")
}

function getStorageDisplayName(obj: MapObject): string {
  return String(obj.props?.label || obj.label || obj.props?.code || obj.id).trim()
}

function countPalletsInItems(items: MapeamentoItem[], isCompartment: boolean): number {
  if (items.length === 0) return 0
  if (isCompartment) {
    const ids = new Set<string>()
    let loose = 0
    items.forEach((it) => {
      const pid = String(it.idPalete || "").trim().toUpperCase()
      if (!pid || pid === "NAN" || pid === "-" || pid === "S/ID" || pid === "N/A") {
        loose++
      } else {
        ids.add(pid)
      }
    })
    return ids.size + loose
  }
  const slotSet = new Set<string>()
  items.forEach((it) => {
    slotSet.add(`${Number(it.nivel) || 1}_${Number(it.profundidade) || 1}`)
  })
  return slotSet.size
}

/**
 * Fallback vetorial SVG de Vista Lateral (Níveis × Profundidade)
 * exibido instantaneamente enquanto a renderização 3D offscreen processa ou sem WebGL.
 */
function DriveInSideSvgFallback({
  levels,
  depths,
  items,
  systemColor,
}: {
  levels: number
  depths: number
  items: MapeamentoItem[]
  systemColor?: string
}) {
  const occupiedMap = new Map<string, number>()
  items.forEach((it) => {
    const l = Math.max(1, Math.min(levels, Number(it.nivel) || 1))
    const d = Math.max(1, Math.min(depths, Number(it.profundidade) || 1))
    occupiedMap.set(`${l}_${d}`, (occupiedMap.get(`${l}_${d}`) || 0) + (Number(it.quantidade) || 0))
  })

  const w = 260
  const h = 148
  const padL = 26
  const padR = 14
  const padT = 12
  const padB = 22
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const cellW = innerW / Math.max(1, depths)
  const cellH = innerH / Math.max(1, levels)
  const accent = systemColor || "#0284c7"

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-auto block bg-slate-50 border border-slate-200 rounded"
      aria-label="Esquema lateral do Drive-In"
    >
      {/* Linha do piso */}
      <line x1={padL - 4} y1={padT + innerH} x2={w - padR + 4} y2={padT + innerH} stroke="#334155" strokeWidth="1.5" />
      {/* Faixa de entrada */}
      <line x1={padL} y1={padT - 2} x2={padL} y2={padT + innerH + 4} stroke="#0284c7" strokeWidth="2" />
      {/* Fundo fechado */}
      <line x1={padL + innerW} y1={padT - 2} x2={padL + innerW} y2={padT + innerH} stroke="#475569" strokeWidth="1.5" />

      {/* Níveis de baixo para cima */}
      {Array.from({ length: levels }, (_, lIdx) => {
        const lvl = lIdx + 1
        const yBottom = padT + innerH - lIdx * cellH
        const yTop = yBottom - cellH

        return (
          <g key={lvl}>
            {/* Trilho do nível */}
            <line
              x1={padL}
              y1={yBottom}
              x2={padL + innerW}
              y2={yBottom}
              stroke="#94a3b8"
              strokeWidth="0.9"
              strokeDasharray={lvl > 1 ? "2,1.5" : undefined}
            />
            {/* Rótulo do nível */}
            <text
              x={padL - 5}
              y={yTop + cellH / 2 + 3}
              textAnchor="end"
              fontSize="8"
              fontWeight="500"
              fill="#475569"
              fontFamily={G300_PRINT_FONT}
            >
              N{lvl}
            </text>

            {/* Profundidades da esquerda (entrada P1) para direita (fundo P_max) */}
            {Array.from({ length: depths }, (_, dIdx) => {
              const dep = depths - dIdx
              const x = padL + dIdx * cellW
              const occupied = occupiedMap.has(`${lvl}_${dep}`)
              return (
                <g key={dep}>
                  {lIdx === 0 && (
                    <>
                      <line
                        x1={x}
                        y1={padT}
                        x2={x}
                        y2={padT + innerH}
                        stroke="#cbd5e1"
                        strokeWidth="0.6"
                      />
                      <text
                        x={x + cellW / 2}
                        y={padT + innerH + 12}
                        textAnchor="middle"
                        fontSize="7.5"
                        fontWeight="500"
                        fill="#475569"
                        fontFamily={G300_PRINT_FONT}
                      >
                        P{dep}
                      </text>
                    </>
                  )}
                  {occupied && (
                    <g>
                      <rect
                        x={x + 2}
                        y={yTop + Math.max(2, cellH * 0.2)}
                        width={Math.max(4, cellW - 4)}
                        height={Math.max(4, cellH * 0.72 - 2)}
                        rx="1.5"
                        fill="#fbbf24"
                        stroke="#b45309"
                        strokeWidth="0.9"
                      />
                      <rect
                        x={x + 2}
                        y={yBottom - 3.5}
                        width={Math.max(4, cellW - 4)}
                        height="2.5"
                        fill={accent}
                      />
                    </g>
                  )}
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

export default function WorkspacePrintModal(props: WorkspacePrintModalProps) {
  if (!props.isOpen) return null
  const scopeKey = `${props.initialSystemId || "ALL"}::${props.initialChannelId || ""}::${(props.initialObjectIds || []).join(",")}`
  return <WorkspacePrintModalInner key={scopeKey} {...props} />
}

function WorkspacePrintModalInner({
  isOpen,
  onClose,
  objects,
  systems,
  workspaceId,
  workspaceName,
  levelsConfig = DEFAULT_G300_LEVELS_CONFIG,
  depthConfig = DEFAULT_G300_DEPTH_CONFIG,
  initialObjectIds,
  initialChannelId,
  initialSystemId,
}: WorkspacePrintModalProps) {
  const hasPreselection = Boolean(initialObjectIds && initialObjectIds.length > 0)
  const [layoutMode, setLayoutMode] = useState<WorkspacePrintLayout>("manifesto")
  const [orientation, setOrientation] = useState<PrintOrientation>("portrait")
  const [systemFilter, setSystemFilter] = useState<string>(() => initialSystemId || "ALL")
  const [show3DSideView, setShow3DSideView] = useState(true)
  const [onlyOccupied, setOnlyOccupied] = useState<boolean>(() => !hasPreselection)
  const [showDescriptions, setShowDescriptions] = useState(true)
  const [showEmptyChecklist, setShowEmptyChecklist] = useState<boolean>(() =>
    Boolean(initialObjectIds && initialObjectIds.length === 1)
  )
  const [showDivergenceTable, setShowDivergenceTable] = useState(false)
  const [searchTerm, setSearchTerm] = useState("")

  const [selectedEntryKeys, setSelectedEntryKeys] = useState<Set<string> | null>(null)
  const [hydrating, setHydrating] = useState(false)
  const [itemsVersion, setItemsVersion] = useState(0)
  const [skuDescMap, setSkuDescMap] = useState<Record<string, string>>({})
  const [snapshots, setSnapshots] = useState<Record<string, string>>({})
  const [rendering3D, setRendering3D] = useState(false)
  const [balanceSnapshots, setBalanceSnapshots] = useState<Record<string, SystemBalanceSnapshot>>({})

  // Hidrata itens do Supabase, recalcula saldos dos sistemas e busca descrições faltantes na base_codigos
  useEffect(() => {
    if (!isOpen) return
    let cancelled = false

    const hydrateAll = async () => {
      await Promise.resolve()
      if (cancelled) return
      setHydrating(true)
      try {
        if (workspaceId) {
          await hydrateWorkspaceItemsFromSupabase(workspaceId)
        }
        const sysSnaps: Record<string, SystemBalanceSnapshot> = {}
        await Promise.all(
          systems.map(async (sys) => {
            try {
              const res = await fetchAndSyncSystemBalances(sys)
              sysSnaps[sys.id] = res.snapshot
            } catch {
              sysSnaps[sys.id] = getSystemBalanceSnapshot(sys)
            }
          })
        )
        if (cancelled) return
        setBalanceSnapshots(sysSnaps)
        setItemsVersion((v) => v + 1)

        // Enriquece descrições ausentes diretamente da base_codigos
        const currentItems = getLocalItems()
        const skusToLookup = new Set<string>()
        currentItems.forEach((it) => {
          const sku = normalizeSku(it.sku)
          if (!sku) return
          const d = String(it.descricao || "").trim()
          if (!d || d === "-" || d.toUpperCase() === sku) {
            skusToLookup.add(sku)
          }
        })

        if (skusToLookup.size > 0) {
          const skuList = Array.from(skusToLookup)
          const fetchedDesc: Record<string, string> = {}
          for (let i = 0; i < skuList.length; i += 100) {
            const batch = skuList.slice(i, i + 100)
            const { data } = await supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .in("Código", batch)
            if (Array.isArray(data)) {
              data.forEach((row: { "Código"?: string; "Descrição"?: string }) => {
                const c = normalizeSku(row["Código"])
                const desc = String(row["Descrição"] || "").trim()
                if (c && desc) fetchedDesc[c] = desc
              })
            }
          }
          if (!cancelled && Object.keys(fetchedDesc).length > 0) {
            setSkuDescMap((prev) => ({ ...prev, ...fetchedDesc }))
          }
        }
      } finally {
        if (!cancelled) setHydrating(false)
      }
    }

    hydrateAll()
    return () => {
      cancelled = true
    }
  }, [isOpen, workspaceId, systems])

  // Monta todas as entradas imprimíveis (Canais de Drive-In/Rack + Compartimentos)
  const allPrintableEntries: PrintableChannelEntry[] = useMemo(() => {
    if (!isOpen) return []
    void itemsVersion
    const allItems = getLocalItems()

    const storageObjects = objects.filter((o) => PRINTABLE_STORAGE_TYPES.has(o.type))
    const scopedObjects =
      initialObjectIds && initialObjectIds.length > 0
        ? storageObjects.filter((o) => initialObjectIds.includes(o.id))
        : storageObjects

    const entries: PrintableChannelEntry[] = []

    scopedObjects.forEach((obj) => {
      const objDisplayName = getStorageDisplayName(obj)

      if (obj.type === "compartment") {
        const compSys = resolveSystemForObject(obj, systems)
        const objItems = allItems.filter((it) => {
          if (!isItemBelongingToObject(it, obj.id)) return false
          if ((Number(it.quantidade) || 0) <= 0) return false
          const parsed = parsePositionKeyParts(it.mapeamentoId, workspaceId)
          if (compSys) {
            return parsed.kind === "sys" && parsed.systemId === compSys.id
          }
          return parsed.kind === "ws" || parsed.kind === "comp"
        })

        const totalUnits = objItems.reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0)
        const palletCount = countPalletsInItems(objItems, true)

        entries.push({
          entryKey: `${obj.id}::COMP`,
          snapshotKey: `${obj.id}::COMP`,
          object: obj,
          objectDisplayName: objDisplayName,
          isCompartment: true,
          channel: null,
          channelTitle: objDisplayName,
          levels: 0,
          depths: 0,
          capacity: Number(obj.props?.capacity) || 0,
          levelLabels: [],
          depthLabels: [],
          system: compSys,
          isBlocked: obj.props?.status === "bloqueado",
          items: objItems,
          occupiedSlotsCount: palletCount,
          totalUnits,
          palletCount,
        })
        return
      }

      const channels = ensureDriveChannels(obj)
      const effectiveChannels =
        initialChannelId && initialObjectIds?.length === 1
          ? channels.filter(
              (c) =>
                c.id === initialChannelId ||
                c.code === initialChannelId ||
                c.name === initialChannelId
            )
          : channels

      const channelsToUse = effectiveChannels.length > 0 ? effectiveChannels : channels

      channelsToUse.forEach((chan, idx) => {
        const chanSys = resolveSystemForChannel(obj, chan, systems)
        const chanObjItems = allItems.filter((it) => {
          if (!isItemBelongingToObject(it, obj.id)) return false
          if ((Number(it.quantidade) || 0) <= 0) return false
          const parsed = parsePositionKeyParts(it.mapeamentoId, workspaceId)
          if (chanSys) {
            return parsed.kind === "sys" && parsed.systemId === chanSys.id
          }
          return parsed.kind === "ws" || parsed.kind === "comp"
        })

        const chanItems = filterItemsForDriveChannel(
          chanObjItems,
          chan,
          channels,
          objDisplayName
        )

        const levels = Math.max(1, Number(chan.levels || obj.props?.levels) || 4)
        const depths = Math.max(1, Number(chan.depth || obj.props?.depth) || 4)
        const capacity = Number(chan.capacity) || levels * depths

        const objLvlCfg = (obj.props?.customLevelsConfig as DimensionConfig) || levelsConfig
        const objDepCfg = (obj.props?.customDepthConfig as DimensionConfig) || depthConfig
        const levelDimItems = generateDimensionItems(
          levels,
          objLvlCfg.sequenceType,
          objLvlCfg.orientation,
          objLvlCfg.prefix,
          objLvlCfg.suffix,
          objLvlCfg.paddingDigits,
          objLvlCfg.customValues
        )
        const depthDimItems = generateDimensionItems(
          depths,
          objDepCfg.sequenceType,
          objDepCfg.orientation,
          objDepCfg.prefix,
          objDepCfg.suffix,
          objDepCfg.paddingDigits,
          objDepCfg.customValues
        )

        const uniqueSlots = new Set<string>()
        chanItems.forEach((it) => {
          const l = Math.max(1, Math.min(levels, Number(it.nivel) || 1))
          const d = Math.max(1, Math.min(depths, Number(it.profundidade) || 1))
          uniqueSlots.add(`${l}_${d}`)
        })

        const totalUnits = chanItems.reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0)
        const chanId = chan.id || chan.code || `lane_${idx + 1}`
        const channelTitle =
          channels.length > 1
            ? `${objDisplayName} · ${chan.name || chan.code || `Canal ${idx + 1}`}`
            : chan.name && chan.name !== "Canal 1" && chan.name !== objDisplayName
            ? `${objDisplayName} · ${chan.name}`
            : objDisplayName

        entries.push({
          entryKey: `${obj.id}::${chanId}`,
          snapshotKey: `${obj.id}::${chanId}`,
          object: obj,
          objectDisplayName: objDisplayName,
          isCompartment: false,
          channel: chan,
          channelTitle,
          levels,
          depths,
          capacity,
          levelLabels: levelDimItems.map((d) => d.identifier),
          depthLabels: depthDimItems.map((d) => d.identifier),
          system: chanSys,
          isBlocked: chan.status === "bloqueado",
          items: chanItems,
          occupiedSlotsCount: uniqueSlots.size,
          totalUnits,
          palletCount: uniqueSlots.size,
        })
      })
    })

    return entries.sort((a, b) => a.channelTitle.localeCompare(b.channelTitle, "pt-BR", { numeric: true }))
  }, [
    isOpen,
    itemsVersion,
    objects,
    systems,
    workspaceId,
    initialObjectIds,
    initialChannelId,
    levelsConfig,
    depthConfig,
  ])

  // Aplica filtros de Sistema, Ocupação e Busca
  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return allPrintableEntries.filter((entry) => {
      if (systemFilter === "FREE" && entry.system) return false
      if (systemFilter !== "ALL" && systemFilter !== "FREE" && entry.system?.id !== systemFilter) {
        return false
      }
      if (onlyOccupied && entry.totalUnits <= 0 && entry.items.length === 0) {
        return false
      }
      if (q) {
        const hay = [
          entry.channelTitle,
          entry.objectDisplayName,
          entry.channel?.code || "",
          entry.system?.name || "",
          entry.system?.code || "",
          ...entry.items.map((it) => `${it.sku} ${it.descricao || ""}`),
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allPrintableEntries, systemFilter, onlyOccupied, searchTerm])

  // Entradas efetivamente incluídas na impressão
  const printableEntries = useMemo(() => {
    if (!selectedEntryKeys) return filteredEntries
    return filteredEntries.filter((e) => selectedEntryKeys.has(e.entryKey))
  }, [filteredEntries, selectedEntryKeys])

  // Gera snapshots PNG 3D laterais sempre que as posições imprimíveis mudam e o modo 3D está ativo
  const snapshotCacheSignature = useMemo(
    () =>
      printableEntries
        .filter((e) => !e.isCompartment)
        .map((e) => `${e.snapshotKey}:${e.items.length}:${e.totalUnits}`)
        .join("|"),
    [printableEntries]
  )

  useEffect(() => {
    if (!isOpen || !show3DSideView || layoutMode !== "manifesto") return
    const driveEntries = printableEntries.filter((e) => !e.isCompartment)
    if (driveEntries.length === 0) return

    const requests: Side3DSnapshotRequest[] = driveEntries.map((e) => ({
      key: `${e.snapshotKey}::v${itemsVersion}`,
      object: e.object,
      channelId: e.channel?.id || e.channel?.code || null,
    }))

    const missing = requests.filter((r) => !snapshots[r.key])
    if (missing.length === 0) return

    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) setRendering3D(true)
    })

    renderDriveInSide3DSnapshots(missing, systems, {
      width: 560,
      height: 300,
      signal: controller.signal,
    })
      .then((rendered) => {
        if (!controller.signal.aborted && Object.keys(rendered).length > 0) {
          setSnapshots((prev) => ({ ...prev, ...rendered }))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setRendering3D(false)
        }
      })

    return () => {
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, show3DSideView, layoutMode, snapshotCacheSignature, itemsVersion, systems])

  // Totais gerais & Saldo Origem (Chão) — equivalente ao Saldo A501 do G300
  const summaryStats = useMemo(() => {
    let totalUnits = 0
    let totalPallets = 0
    const skuTotals = new Map<string, number>()
    const relatedSystemsMap = new Map<string, BusinessSystem>()

    printableEntries.forEach((entry) => {
      totalUnits += entry.totalUnits
      totalPallets += entry.palletCount
      if (entry.system) relatedSystemsMap.set(entry.system.id, entry.system)
      entry.items.forEach((it) => {
        const sku = normalizeSku(it.sku)
        const q = Number(it.quantidade) || 0
        if (!sku || q <= 0) return
        skuTotals.set(sku, (skuTotals.get(sku) || 0) + q)
      })
    })

    const originBySku = new Map<string, number>()
    let totalOrigin = 0
    let hasControlledOrigin = false

    relatedSystemsMap.forEach((sys) => {
      if (isOpenSystem(sys)) return
      const snap = balanceSnapshots[sys.id] || getSystemBalanceSnapshot(sys)
      if (!snap.originObjectId) return
      hasControlledOrigin = true
      totalOrigin += snap.totalOrigin
      snap.expectedOriginBySku.forEach((qty, sku) => {
        originBySku.set(sku, (originBySku.get(sku) || 0) + qty)
      })
    })

    return {
      totalUnits,
      totalPallets,
      uniqueSkus: Array.from(skuTotals.keys()).sort(),
      originBySku,
      totalOrigin,
      hasControlledOrigin,
    }
  }, [printableEntries, balanceSnapshots])

  // Relação Consolidada por Produto (SKU)
  const skuSummaryRows: SkuSummaryRow[] = useMemo(() => {
    const map = new Map<
      string,
      {
        sku: string
        descricao: string
        totalUnits: number
        pallets: Set<string>
        positions: Set<string>
        locations: Set<string>
      }
    >()

    printableEntries.forEach((entry) => {
      entry.items.forEach((it) => {
        const sku = normalizeSku(it.sku)
        const qty = Number(it.quantidade) || 0
        if (!sku || qty <= 0) return

        let row = map.get(sku)
        if (!row) {
          row = {
            sku,
            descricao: "",
            totalUnits: 0,
            pallets: new Set<string>(),
            positions: new Set<string>(),
            locations: new Set<string>(),
          }
          map.set(sku, row)
        }

        const localDesc = String(it.descricao || "").trim()
        const resolvedDesc =
          (localDesc && localDesc !== "-" && localDesc.toUpperCase() !== sku ? localDesc : "") ||
          skuDescMap[sku] ||
          ""
        if (!row.descricao && resolvedDesc) {
          row.descricao = resolvedDesc
        }

        row.totalUnits += qty
        row.positions.add(entry.channelTitle)
        if (entry.isCompartment) {
          const pid = String(it.idPalete || it.id).trim()
          row.pallets.add(`comp_${entry.object.id}_${pid}`)
          row.locations.add(entry.channelTitle)
        } else {
          const n = Math.max(1, Number(it.nivel) || 1)
          const p = Math.max(1, Number(it.profundidade) || 1)
          row.pallets.add(`${entry.entryKey}_${n}_${p}`)
          row.locations.add(`${entry.channelTitle} (N${n}/P${p})`)
        }
      })
    })

    return Array.from(map.values())
      .map((r) => ({
        sku: r.sku,
        descricao: r.descricao || "-",
        totalUnits: r.totalUnits,
        palletCount: r.pallets.size,
        positionsCount: r.positions.size,
        originBalance: summaryStats.hasControlledOrigin
          ? summaryStats.originBySku.get(r.sku) ?? 0
          : null,
        locations: Array.from(r.locations).sort(),
      }))
      .sort((a, b) => a.sku.localeCompare(b.sku))
  }, [printableEntries, skuDescMap, summaryStats])

  const toggleEntrySelection = (entryKey: string) => {
    setSelectedEntryKeys((prev) => {
      const base = prev ? new Set(prev) : new Set(filteredEntries.map((e) => e.entryKey))
      if (base.has(entryKey)) base.delete(entryKey)
      else base.add(entryKey)
      return base
    })
  }

  const handlePrint = () => {
    window.print()
  }

  const handleExportExcel = () => {
    downloadWorkspaceExcelFromEntries({
      workspaceName,
      entries: printableEntries,
      skuSummaryRows,
      skuDescMap,
      totalUnits: summaryStats.totalUnits,
      totalPallets: summaryStats.totalPallets,
      totalOrigin: summaryStats.totalOrigin,
      hasControlledOrigin: summaryStats.hasControlledOrigin,
    })
  }

  if (!isOpen) return null

  const activeSystemObj =
    systemFilter !== "ALL" && systemFilter !== "FREE"
      ? systems.find((s) => s.id === systemFilter)
      : undefined

  const renderDescription = (sku: string, rawDesc?: string): string => {
    const clean = String(rawDesc || "").trim()
    if (clean && clean !== "-" && clean.toUpperCase() !== sku.toUpperCase()) return clean
    return skuDescMap[normalizeSku(sku)] || ""
  }

  // Conteúdo exato da folha de impressão (usado na prévia A4 e no Portal de Impressão)
  const printableSheetContent = (
    <div
      className="text-black bg-white antialiased"
      style={{ fontFamily: G300_PRINT_FONT }}
    >
      {/* ── CABEÇALHO DO DOCUMENTO ─────────────────────────────── */}
      <div className="flex justify-between items-start border-b border-slate-900 pb-2.5 mb-4 gap-4">
        <div className="min-w-0">
          <h1 className="text-[17px] font-light uppercase tracking-tight leading-tight text-slate-950">
            {layoutMode === "produtos"
              ? `Relação de Produtos por Estoque — ${(workspaceName || "Workspace").toUpperCase()}`
              : `Manifesto de Conferência de Drive — ${(workspaceName || "Workspace").toUpperCase()}`}
          </h1>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-normal text-slate-700 uppercase tracking-wide">
            <span>Total Mapeado: <strong className="font-medium text-slate-900">{fmtNum(summaryStats.totalUnits)} UN</strong></span>
            <span className="text-slate-300">•</span>
            <span><strong className="font-medium text-slate-900">{fmtNum(summaryStats.totalPallets)}</strong> Palete(s)</span>
            <span className="text-slate-300">•</span>
            <span><strong className="font-medium text-slate-900">{printableEntries.length}</strong> Posição(ões)</span>
            {activeSystemObj && (
              <>
                <span className="text-slate-300">•</span>
                <span>
                  Sistema: <strong className="font-medium text-slate-900">{activeSystemObj.name} ({activeSystemObj.code})</strong>
                </span>
              </>
            )}
            {systemFilter === "FREE" && (
              <>
                <span className="text-slate-300">•</span>
                <span>Somente Canais Livres</span>
              </>
            )}
          </div>

          {summaryStats.hasControlledOrigin && (
            <div className="mt-0.5 text-[9.5px] font-normal text-slate-600 uppercase tracking-wide">
              {summaryStats.uniqueSkus.length === 1 ? (
                <span>
                  Produto: <strong className="font-medium text-slate-900">{summaryStats.uniqueSkus[0]}</strong> • Saldo Origem (Chão):{" "}
                  <strong className="font-medium text-slate-900">{fmtNum(summaryStats.originBySku.get(summaryStats.uniqueSkus[0]) || 0)} UN</strong>
                </span>
              ) : summaryStats.uniqueSkus.length > 1 && summaryStats.uniqueSkus.length <= 5 ? (
                <span>
                  Saldo Origem (Chão):{" "}
                  {summaryStats.uniqueSkus
                    .map((s) => `${s} (${fmtNum(summaryStats.originBySku.get(s) || 0)})`)
                    .join(" | ")}
                </span>
              ) : (
                <span>Saldo Total na Origem (Chão): <strong className="font-medium text-slate-900">{fmtNum(summaryStats.totalOrigin)} UN</strong></span>
              )}
            </div>
          )}
        </div>

        <div className="text-right shrink-0">
          <p className="text-[8.5px] font-light text-slate-500 uppercase tabular-nums tracking-wide">
            {new Date().toLocaleString("pt-BR")}
          </p>
          <p className="text-[8.5px] font-medium text-sky-700 uppercase mt-0.5 tracking-wide">
            {layoutMode === "produtos"
              ? `${skuSummaryRows.length} SKUs Encontrados`
              : `${printableEntries.length} Estrutura(s) Selecionada(s)`}
          </p>
        </div>
      </div>

      {/* ── CORPO DO RELATÓRIO ─────────────────────────────────── */}
      {printableEntries.length === 0 ? (
        <div className="border border-dashed border-slate-300 p-8 text-center text-xs font-light text-slate-500">
          Nenhuma posição encontrada para os filtros selecionados.
        </div>
      ) : layoutMode === "produtos" ? (
        /* LAYOUT 2: RELAÇÃO CONSOLIDADA POR SKU (ESTILO G300 FINO) */
        <div>
          <table className="w-full border-collapse border border-slate-800 text-[10px]">
            <thead>
              <tr className="bg-slate-100/80">
                <th className="border border-slate-800 px-2 py-1.5 text-left font-medium text-[9px] uppercase tracking-wider text-slate-700 w-28">
                  SKU
                </th>
                <th className="border border-slate-800 px-2 py-1.5 text-left font-medium text-[9px] uppercase tracking-wider text-slate-700">
                  Descrição
                </th>
                <th className="border border-slate-800 px-2 py-1.5 text-right font-medium text-[9px] uppercase tracking-wider text-slate-700 w-20">
                  Peças (UN)
                </th>
                <th className="border border-slate-800 px-2 py-1.5 text-center font-medium text-[9px] uppercase tracking-wider text-slate-700 w-16">
                  Paletes
                </th>
                <th className="border border-slate-800 px-2 py-1.5 text-center font-medium text-[9px] uppercase tracking-wider text-slate-700 w-16">
                  Posições
                </th>
                {summaryStats.hasControlledOrigin && (
                  <th className="border border-slate-800 px-2 py-1.5 text-right font-medium text-[9px] uppercase tracking-wider text-slate-700 w-24">
                    Saldo Chão
                  </th>
                )}
                <th className="border border-slate-800 px-2 py-1.5 text-left font-medium text-[9px] uppercase tracking-wider text-slate-700 w-56">
                  Locais / Endereços
                </th>
              </tr>
            </thead>
            <tbody>
              {skuSummaryRows.map((row) => (
                <tr key={row.sku} className="border border-slate-300">
                  <td className="border border-slate-800 px-2 py-1.5 font-medium text-slate-900 tabular-nums">
                    {row.sku}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-[9px] font-light text-slate-700">
                    {row.descricao}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-right font-medium text-slate-900 tabular-nums">
                    {fmtNum(row.totalUnits)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-center font-normal text-slate-800 tabular-nums">
                    {row.palletCount}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-center font-normal text-slate-800 tabular-nums">
                    {row.positionsCount}
                  </td>
                  {summaryStats.hasControlledOrigin && (
                    <td className="border border-slate-800 px-2 py-1.5 text-right font-normal text-slate-800 tabular-nums">
                      {row.originBalance !== null ? fmtNum(row.originBalance) : "-"}
                    </td>
                  )}
                  <td className="border border-slate-800 px-2 py-1.5 text-[8.5px] font-light text-slate-600">
                    {row.locations.slice(0, 6).join(", ")}
                    {row.locations.length > 6 ? ` (+${row.locations.length - 6})` : ""}
                  </td>
                </tr>
              ))}
              {skuSummaryRows.length > 0 && (
                <tr className="bg-slate-50 font-medium text-slate-900">
                  <td colSpan={2} className="border border-slate-800 px-2 py-1.5 uppercase text-right text-[9px] tracking-wider">
                    Total Geral
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-right tabular-nums">
                    {fmtNum(summaryStats.totalUnits)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-center tabular-nums">
                    {fmtNum(summaryStats.totalPallets)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1.5 text-center tabular-nums">
                    {printableEntries.length}
                  </td>
                  {summaryStats.hasControlledOrigin && (
                    <td className="border border-slate-800 px-2 py-1.5 text-right tabular-nums">
                      {fmtNum(summaryStats.totalOrigin)}
                    </td>
                  )}
                  <td className="border border-slate-800 px-2 py-1.5" />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* LAYOUT 1: MANIFESTO DE CONFERÊNCIA POR POSIÇÃO + VISTA LATERAL 3D */
        <div
          className={cn(
            "grid gap-3",
            show3DSideView
              ? orientation === "landscape"
                ? "grid-cols-2"
                : "grid-cols-1"
              : "grid-cols-2 gap-x-3 gap-y-2.5"
          )}
        >
          {printableEntries.map((entry) => {
            const snapUrl = snapshots[`${entry.snapshotKey}::v${itemsVersion}`]

            // Compartimento / Espaço Aberto
            if (entry.isCompartment) {
              return (
                <div
                  key={entry.entryKey}
                  className="ws-avoid-break border border-slate-800 bg-white flex flex-col"
                >
                  <div className="bg-[#F1F5F9] px-3 py-1.5 flex justify-between items-center border-b border-slate-800 gap-2">
                    <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                      <span className="text-[12px] font-medium tracking-tight text-slate-950">
                        {entry.channelTitle}
                      </span>
                      <span className="text-[8px] font-normal uppercase px-1.5 py-0.2 bg-white border border-slate-300 text-slate-700">
                        Espaço Aberto
                      </span>
                      {entry.system && (
                        <span className="text-[8px] font-normal uppercase text-slate-600">
                          [{entry.system.code} · {entry.system.name}]
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-medium tabular-nums shrink-0 text-slate-900">
                      Qtd. Total: {fmtNum(entry.totalUnits)} UN
                    </span>
                  </div>

                  {entry.items.length === 0 ? (
                    <div className="p-3 text-[10px] font-light italic text-slate-500">
                      Espaço aberto sem saldo mapeado no momento.
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-[9.5px]">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-800">
                          <th className="px-2 py-1 text-left font-medium text-[8.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800 w-24">
                            SKU
                          </th>
                          {showDescriptions && (
                            <th className="px-2 py-1 text-left font-medium text-[8.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800">
                              Descrição
                            </th>
                          )}
                          <th className="px-2 py-1 text-center font-medium text-[8.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800 w-20">
                            Palete
                          </th>
                          <th className="px-2 py-1 text-right font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-20">
                            Qtd.
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {entry.items.map((it, iIdx) => {
                          const desc = renderDescription(it.sku, it.descricao)
                          return (
                            <tr
                              key={it.id || iIdx}
                              className={iIdx > 0 ? "border-t border-slate-200" : ""}
                            >
                              <td className="px-2 py-1 font-medium text-slate-900 tabular-nums border-r border-slate-800">
                                {normalizeSku(it.sku)}
                              </td>
                              {showDescriptions && (
                                <td className="px-2 py-1 text-[8.5px] font-light text-slate-700 border-r border-slate-800 truncate max-w-[200px]">
                                  {desc || "-"}
                                </td>
                              )}
                              <td className="px-2 py-1 text-center font-light text-[8.5px] text-slate-600 tabular-nums border-r border-slate-800">
                                {it.idPalete || "-"}
                              </td>
                              <td className="px-2 py-1 text-right font-medium text-slate-900 tabular-nums">
                                {fmtNum(Number(it.quantidade) || 0)} UN
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )
            }

            // Drive-In / Drive-Through / Porta-Paletes
            // Constrói mapa por Nível -> Profundidade -> Itens do slot
            const levelNumbers = Array.from({ length: entry.levels }, (_, i) => i + 1)

            return (
              <div
                key={entry.entryKey}
                className="ws-avoid-break border border-slate-800 bg-white flex flex-col"
              >
                {/* Barra de cabeçalho G300 */}
                <div className="bg-[#F1F5F9] px-3 py-1.5 flex justify-between items-center border-b border-slate-800 gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="text-[12px] font-medium tracking-tight text-slate-950">
                      {entry.channelTitle}
                    </span>
                    <span className="text-[8.5px] font-light uppercase text-slate-600">
                      Cap. {entry.occupiedSlotsCount}/{entry.capacity} ({entry.levels}N×{entry.depths}P)
                    </span>
                    {entry.system && (
                      <span className="inline-flex items-center gap-1 text-[8px] font-normal uppercase px-1.5 py-0.2 bg-white border border-slate-300 text-slate-700">
                        <span
                          className="w-2 h-2 inline-block border border-black/20"
                          style={{ backgroundColor: entry.system.color }}
                        />
                        {entry.system.code}
                      </span>
                    )}
                    {entry.isBlocked && (
                      <span className="text-[8px] font-medium uppercase px-1.5 py-0.2 bg-red-50 text-red-700 border border-red-300">
                        BLOQUEADO
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-medium tabular-nums shrink-0 text-slate-900">
                    Qtd. Total: {fmtNum(entry.totalUnits)} UN
                  </span>
                </div>

                {/* Corpo: Vista Lateral 3D (Esquerda) + Grade G300 Nível×Profundidade (Direita) */}
                <div
                  className={cn(
                    "p-2 gap-2.5 items-start",
                    show3DSideView ? "grid grid-cols-[220px_1fr]" : "block"
                  )}
                >
                  {show3DSideView && (
                    <div className="flex flex-col border border-slate-300 bg-slate-50 p-1.5">
                      <div className="flex items-center justify-between text-[7.5px] font-medium uppercase tracking-wider text-slate-600 mb-1">
                        <span>Vista Lateral 3D</span>
                        <span className="font-normal text-sky-700">Entrada → Fundo</span>
                      </div>
                      {snapUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={snapUrl}
                          alt={`Vista lateral 3D de ${entry.channelTitle}`}
                          className="w-full h-auto block rounded border border-slate-200 bg-white"
                        />
                      ) : (
                        <DriveInSideSvgFallback
                          levels={entry.levels}
                          depths={entry.depths}
                          items={entry.items}
                          systemColor={entry.system?.color}
                        />
                      )}
                      <div className="mt-1 flex items-center justify-between text-[7.5px] font-light text-slate-500">
                        <span>P1 (Entrada)</span>
                        <span>P{entry.depths} (Fundo)</span>
                      </div>
                    </div>
                  )}

                  {/* Matriz de Níveis e Profundidades (Estilo Manifesto G300) */}
                  <div className="space-y-1 min-w-0">
                    {levelNumbers.map((lvl) => {
                      const lvlLabel = entry.levelLabels[lvl - 1] || `${lvl}`
                      const levelItems = entry.items.filter(
                        (it) => Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1)) === lvl
                      )

                      // Agrupa itens por profundidade real (1..depths)
                      const palletByDepth = new Map<number, PrintableSlotItem[]>()
                      levelItems.forEach((it) => {
                        const dep = Math.max(
                          1,
                          Math.min(entry.depths, Number(it.profundidade) || 1)
                        )
                        if (!palletByDepth.has(dep)) palletByDepth.set(dep, [])
                        const sku = normalizeSku(it.sku) || "SEM SKU"
                        palletByDepth.get(dep)!.push({
                          sku,
                          descricao: renderDescription(sku, it.descricao),
                          quantidade: Number(it.quantidade) || 0,
                          idPalete: it.idPalete,
                          isAvaria: it.customValues?.isAvaria === true || it.customValues?.isAvaria === "true",
                          tipoAvaria:
                            typeof it.customValues?.tipoAvaria === "string"
                              ? it.customValues.tipoAvaria
                              : undefined,
                          observacao:
                            typeof it.customValues?.observacao === "string"
                              ? it.customValues.observacao
                              : undefined,
                        })
                      })

                      if (!showEmptyChecklist && palletByDepth.size === 0) {
                        return null
                      }

                      type DepthGroup = {
                        depths: number[]
                        items: PrintableSlotItem[]
                        isEmpty: boolean
                      }
                      const mergedGroups: DepthGroup[] = []

                      if (showEmptyChecklist) {
                        // Lista todas as profundidades individualmente, inclusive vazias, para conferência física
                        for (let d = 1; d <= entry.depths; d++) {
                          const slotItems = (palletByDepth.get(d) || []).sort((a, b) =>
                            a.sku.localeCompare(b.sku)
                          )
                          mergedGroups.push({
                            depths: [d],
                            items: slotItems,
                            isEmpty: slotItems.length === 0,
                          })
                        }
                      } else {
                        // Agrupa profundidades contíguas idênticas (ex: P 1, 2) como no G300
                        const sortedDepths = Array.from(palletByDepth.keys()).sort((a, b) => a - b)
                        sortedDepths.forEach((d) => {
                          const currentItems = [...(palletByDepth.get(d) || [])].sort((a, b) =>
                            a.sku.localeCompare(b.sku)
                          )
                          const key = currentItems
                            .map((i) => `${i.sku}_${i.quantidade}_${i.idPalete || ""}`)
                            .join("|")
                          const lastGroup = mergedGroups[mergedGroups.length - 1]
                          const lastKey = lastGroup
                            ? lastGroup.items
                                .map((i) => `${i.sku}_${i.quantidade}_${i.idPalete || ""}`)
                                .join("|")
                            : null

                          if (
                            lastGroup &&
                            !lastGroup.isEmpty &&
                            key === lastKey &&
                            lastGroup.depths[lastGroup.depths.length - 1] === d - 1
                          ) {
                            lastGroup.depths.push(d)
                          } else {
                            mergedGroups.push({
                              depths: [d],
                              items: currentItems,
                              isEmpty: false,
                            })
                          }
                        })
                      }

                      return (
                        <div key={lvl} className="flex items-stretch gap-1">
                          <div className="w-8 border border-slate-800 flex items-center justify-center shrink-0 bg-slate-50">
                            <span className="text-[9px] font-medium text-slate-800 tabular-nums">
                              N{lvlLabel}
                            </span>
                          </div>

                          <div className="flex-1 space-y-[-1px] min-w-0">
                            {mergedGroups.map((group, gIdx) => {
                              const depthText = group.depths
                                .map((d) => entry.depthLabels[d - 1] || d)
                                .join(", ")
                              const isMix = group.items.length > 1

                              return (
                                <div
                                  key={gIdx}
                                  className="flex border border-slate-800 min-h-[1.25rem] items-stretch"
                                >
                                  <div className="w-16 border-r border-slate-800 px-1 flex items-center justify-center shrink-0 bg-white">
                                    <span className="text-[9px] font-normal uppercase text-slate-700 tabular-nums">
                                      P {depthText}
                                    </span>
                                  </div>

                                  {group.isEmpty ? (
                                    <div className="flex-1 px-2 py-0.5 flex items-center justify-between gap-2 text-[8.5px] font-light text-slate-500">
                                      <span className="italic">--- VAZIO ---</span>
                                      <span className="tabular-nums">
                                        Cód: ____________ &nbsp; Qtd: ______
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="flex-1 flex flex-col min-w-0">
                                      {group.items.map((item, iIdx) => (
                                        <div
                                          key={iIdx}
                                          className={cn(
                                            "flex flex-1 items-center",
                                            iIdx > 0 && "border-t border-slate-800"
                                          )}
                                        >
                                          <div className="flex-1 px-2 py-0.5 border-r border-slate-800 min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <span className="text-[9.5px] font-medium uppercase tracking-tight text-slate-900">
                                                CÓD: {item.sku}
                                              </span>
                                              {isMix && iIdx === 0 && (
                                                <span className="text-[7px] font-medium uppercase px-1 border border-amber-400 bg-amber-50 text-amber-900">
                                                  MIX
                                                </span>
                                              )}
                                              {item.isAvaria && (
                                                <span className="text-[7px] font-medium uppercase px-1 border border-red-400 text-red-700 bg-red-50">
                                                  {item.tipoAvaria || "AVARIA"}
                                                </span>
                                              )}
                                            </div>
                                            {showDescriptions && item.descricao && (
                                              <div className="text-[8px] font-light text-slate-600 truncate leading-tight">
                                                {item.descricao}
                                              </div>
                                            )}
                                          </div>
                                          <div className="w-20 px-2 py-0.5 flex items-center justify-end shrink-0">
                                            <span className="text-[10.5px] font-medium tabular-nums text-slate-900">
                                              {fmtNum(item.quantidade)} UN
                                            </span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}

                    {entry.totalUnits === 0 && !showEmptyChecklist && (
                      <div className="border border-dashed border-slate-300 p-2.5 text-[9.5px] font-light text-slate-500 text-center italic">
                        Canal livre — 0 paletes ocupados ({entry.capacity} posições disponíveis)
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Quadro de Ocorrências / Divergências na Conferência (Estilo DriveInGrid G300) */}
      {showDivergenceTable && layoutMode === "manifesto" && (
        <div className="ws-avoid-break mt-4 border-t border-slate-900 pt-2.5">
          <div className="text-[9px] font-medium uppercase tracking-wider text-slate-800 mb-1.5">
            Ocorrências / Divergências na Conferência Física
          </div>
          <table className="w-full border-collapse border border-slate-800 text-[9px]">
            <thead>
              <tr className="bg-slate-100/80">
                <th className="border border-slate-800 p-1 text-left font-medium text-slate-700 w-28">Posição / Canal</th>
                <th className="border border-slate-800 p-1 text-center font-medium text-slate-700 w-16">Nível/Prof.</th>
                <th className="border border-slate-800 p-1 text-left font-medium text-slate-700 w-28">SKU Encontrado</th>
                <th className="border border-slate-800 p-1 text-center font-medium text-slate-700 w-20">Qtd. Física</th>
                <th className="border border-slate-800 p-1 text-left font-medium text-slate-700">Observação / Ação</th>
              </tr>
            </thead>
            <tbody>
              {[1, 2, 3, 4].map((row) => (
                <tr key={row} className="h-5">
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex justify-between text-[8.5px] font-light text-slate-600">
            <span>Conferente: _______________________________________</span>
            <span>Data / Turno: ____/____/______ · Turno: ____</span>
          </div>
        </div>
      )}

      <div className="mt-5 pt-2 border-t border-slate-200 flex items-center justify-between text-[8px] font-light text-slate-500 uppercase tracking-wider">
        <span>Documento operacional para conferência física — {(workspaceName || "Workspace").toUpperCase()}</span>
        <span>Impresso em {new Date().toLocaleDateString("pt-BR")}</span>
      </div>
    </div>
  )

  return (
    <>
      {/* Estilo global isolado de impressão (ativo somente enquanto este modal estiver aberto) */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              body {
                background: #ffffff !important;
                margin: 0 !important;
                padding: 0 !important;
                font-family: ${G300_PRINT_FONT} !important;
                font-weight: 400;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
              body > *:not(#workspace-print-portal) {
                display: none !important;
              }
              #workspace-print-portal,
              #workspace-print-portal * {
                font-family: ${G300_PRINT_FONT} !important;
              }
              #workspace-print-portal {
                display: block !important;
                position: static !important;
                width: 100% !important;
                overflow: visible !important;
                background: #ffffff !important;
                color: #000000 !important;
                padding: 0 !important;
                margin: 0 !important;
              }
              .ws-avoid-break {
                page-break-inside: avoid;
                break-inside: avoid;
              }
              @page {
                margin: 0.75cm;
                size: ${orientation};
              }
            }
          `,
        }}
      />

      {/* Portal dedicado no document.body para impressão multipágina sem recorte de modais */}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            id="workspace-print-portal"
            className="hidden print:block print:bg-white print:text-black print:w-full"
            style={{ fontFamily: G300_PRINT_FONT }}
          >
            {printableSheetContent}
          </div>,
          document.body
        )}

      {/* Interface do Modal de Pré-visualização e Configuração */}
      <div className="fixed inset-0 z-[260] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 no-print">
        <div className="w-full max-w-[96vw] 2xl:max-w-[1540px] h-[92vh] bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
          {/* Header */}
          <div className="px-5 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center shrink-0">
                <Printer size={18} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-base font-bold text-white truncate">
                    Central de Impressão do Mapeamento
                  </h2>
                  {workspaceName && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300 font-semibold">
                      {workspaceName}
                    </span>
                  )}
                  {(hydrating || rendering3D) && (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-sky-300">
                      <Loader2 size={11} className="animate-spin" />
                      {hydrating ? "Sincronizando saldos..." : "Gerando vistas 3D laterais..."}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400">
                  Manifesto estilo G300 com Vista Lateral 3D dos Drive-Ins e Relação Consolidada por SKU
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={printableEntries.length === 0}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold shadow-lg transition-colors cursor-pointer"
                title="Exportar posições, canais e resumo por SKU para Excel (.xlsx)"
              >
                <FileSpreadsheet size={15} />
                <span>Exportar Excel</span>
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={printableEntries.length === 0}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-bold shadow-lg transition-colors cursor-pointer"
              >
                <Printer size={15} />
                <span>Imprimir / Salvar PDF</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Fechar"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Corpo: Painel de Configuração (Esquerda) + Prévia Real da Folha A4 (Direita) */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Sidebar de Configuração */}
            <aside className="w-full lg:w-80 xl:w-88 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/60 flex flex-col overflow-y-auto custom-scrollbar p-4 gap-4">
              {/* Modo de Relatório */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Modelo de Impressão
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("manifesto")}
                    className={cn(
                      "px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
                      layoutMode === "manifesto"
                        ? "bg-blue-600 border-blue-500 text-white"
                        : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                    )}
                  >
                    <ClipboardList size={14} />
                    <span>Manifesto</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("produtos")}
                    className={cn(
                      "px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
                      layoutMode === "produtos"
                        ? "bg-blue-600 border-blue-500 text-white"
                        : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                    )}
                  >
                    <Package size={14} />
                    <span>Por SKU</span>
                  </button>
                </div>
              </div>

              {/* Filtro por Sistema */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Layers size={12} className="text-amber-400" />
                  <span>Filtrar por Sistema</span>
                </label>
                <select
                  value={systemFilter}
                  onChange={(e) => {
                    setSystemFilter(e.target.value)
                    setSelectedEntryKeys(null)
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">Todos os Sistemas e Canais Livres</option>
                  <option value="FREE">Somente Canais Livres (Sem Sistema)</option>
                  {systems.map((sys) => (
                    <option key={sys.id} value={sys.id}>
                      {sys.icon} {sys.code} — {sys.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Opções Visuais da Folha */}
              <div className="space-y-2 border-t border-slate-800/80 pt-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Opções da Folha
                </span>

                {layoutMode === "manifesto" && (
                  <button
                    type="button"
                    onClick={() => setShow3DSideView((v) => !v)}
                    className={cn(
                      "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                      show3DSideView
                        ? "bg-sky-950/50 border-sky-700/70 text-sky-200 font-semibold"
                        : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Compass size={14} className="text-sky-400" />
                      <span>Vista Lateral 3D (Drive-In)</span>
                    </span>
                    {show3DSideView ? <CheckSquare size={15} /> : <Square size={15} />}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setOnlyOccupied((v) => !v)
                    setSelectedEntryKeys(null)
                  }}
                  className={cn(
                    "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                    onlyOccupied
                      ? "bg-slate-800 border-slate-600 text-white font-semibold"
                      : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                  )}
                >
                  <span>Somente Posições Ocupadas</span>
                  {onlyOccupied ? <CheckSquare size={15} /> : <Square size={15} />}
                </button>

                <button
                  type="button"
                  onClick={() => setShowDescriptions((v) => !v)}
                  className={cn(
                    "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                    showDescriptions
                      ? "bg-slate-800 border-slate-600 text-white font-semibold"
                      : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                  )}
                >
                  <span>Exibir Descrições dos SKUs</span>
                  {showDescriptions ? <CheckSquare size={15} /> : <Square size={15} />}
                </button>

                {layoutMode === "manifesto" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowEmptyChecklist((v) => !v)}
                      className={cn(
                        "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                        showEmptyChecklist
                          ? "bg-slate-800 border-slate-600 text-white font-semibold"
                          : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                      )}
                    >
                      <span>Campos Vazios p/ Conferência</span>
                      {showEmptyChecklist ? <CheckSquare size={15} /> : <Square size={15} />}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowDivergenceTable((v) => !v)}
                      className={cn(
                        "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                        showDivergenceTable
                          ? "bg-slate-800 border-slate-600 text-white font-semibold"
                          : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                      )}
                    >
                      <span>Quadro de Divergências</span>
                      {showDivergenceTable ? <CheckSquare size={15} /> : <Square size={15} />}
                    </button>
                  </>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setOrientation("portrait")}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer",
                      orientation === "portrait"
                        ? "bg-slate-800 border-amber-500/70 text-amber-300"
                        : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                    )}
                  >
                    Retrato (A4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrientation("landscape")}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer",
                      orientation === "landscape"
                        ? "bg-slate-800 border-amber-500/70 text-amber-300"
                        : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                    )}
                  >
                    Paisagem (A4)
                  </button>
                </div>
              </div>

              {/* Lista Seletora de Posições / Canais */}
              <div className="flex-1 min-h-[180px] flex flex-col border-t border-slate-800/80 pt-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Box size={11} />
                    <span>Posições ({printableEntries.length}/{filteredEntries.length})</span>
                  </span>
                  <div className="flex items-center gap-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSelectedEntryKeys(null)}
                      className="text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
                    >
                      Todas
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedEntryKeys(new Set())}
                      className="text-slate-400 hover:text-white font-semibold cursor-pointer"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                <div className="relative mb-2">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Filtrar canal, drive ou SKU..."
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-7 pr-2.5 py-1.5 text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                  {filteredEntries.map((entry) => {
                    const checked =
                      !selectedEntryKeys || selectedEntryKeys.has(entry.entryKey)
                    return (
                      <button
                        key={entry.entryKey}
                        type="button"
                        onClick={() => toggleEntrySelection(entry.entryKey)}
                        className={cn(
                          "w-full px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 text-[11px] transition-colors cursor-pointer",
                          checked
                            ? "bg-slate-800/90 border-slate-600 text-slate-100"
                            : "bg-slate-900/40 border-slate-800/70 text-slate-500 hover:text-slate-300"
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              "w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0",
                              checked
                                ? "bg-blue-600 border-blue-500 text-white"
                                : "border-slate-700"
                            )}
                          >
                            {checked && <Check size={10} />}
                          </span>
                          <span className="truncate font-medium">{entry.channelTitle}</span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                          {fmtNum(entry.totalUnits)} UN
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </aside>

            {/* Área de Pré-visualização da Folha A4 */}
            <div className="flex-1 min-w-0 bg-slate-950/90 overflow-auto custom-scrollbar p-4 sm:p-6 flex justify-center items-start">
              <div
                className={cn(
                  "bg-white text-black shadow-2xl border border-slate-300 p-6 sm:p-8 shrink-0",
                  orientation === "landscape"
                    ? "w-full max-w-[1060px] min-h-[720px]"
                    : "w-full max-w-[794px] min-h-[1080px]"
                )}
                style={{ fontFamily: G300_PRINT_FONT }}
              >
                <div className="flex items-center justify-between pb-2 mb-3 border-b border-dashed border-slate-300 text-[10px] font-light text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <FileText size={12} />
                    <span>PRÉ-VISUALIZAÇÃO A4 ({orientation === "landscape" ? "PAISAGEM" : "RETRATO"})</span>
                  </span>
                  <span className="tabular-nums">
                    {fmtNum(summaryStats.totalUnits)} UN · {fmtNum(summaryStats.totalPallets)} paletes
                  </span>
                </div>
                {printableSheetContent}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
