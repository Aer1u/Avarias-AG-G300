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
  type Side3DSlotAnnotation,
  type Side3DSnapshotRequest,
} from "./WorkspacePrint3DSideView"
import { cn } from "@/lib/utils"

export type WorkspacePrintLayout = "manifesto" | "produtos"
export type PrintOrientation = "portrait" | "landscape"
export type Print3DMode = "per_level_sku" | "per_level" | "full_drive" | "none"

const SKU_3D_PALETTE = [
  "#f59e0b",
  "#0284c7",
  "#10b981",
  "#8b5cf6",
  "#ef4444",
  "#0d9488",
  "#ec4899",
  "#6366f1",
]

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
  slotQtys?: number[]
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
 * Suporta destaque por nível/profundidade deixando os demais quase transparentes.
 */
function DriveInSideSvgFallback({
  levels,
  depths,
  items,
  systemColor,
  highlightLevel,
  highlightDepths,
  highlightColor,
  slotColors,
  compact = false,
}: {
  levels: number
  depths: number
  items: MapeamentoItem[]
  systemColor?: string
  highlightLevel?: number | null
  highlightDepths?: number[] | null
  highlightColor?: string | null
  slotColors?: Record<string, string>
  compact?: boolean
}) {
  const occupiedMap = new Map<string, number>()
  items.forEach((it) => {
    const l = Math.max(1, Math.min(levels, Number(it.nivel) || 1))
    const d = Math.max(1, Math.min(depths, Number(it.profundidade) || 1))
    occupiedMap.set(`${l}_${d}`, (occupiedMap.get(`${l}_${d}`) || 0) + (Number(it.quantidade) || 0))
  })

  const hasHighlightFilter = highlightLevel != null || (highlightDepths && highlightDepths.length > 0)
  const w = compact ? 140 : 260
  const h = compact ? 98 : 148
  const padL = compact ? 8 : 26
  const padR = compact ? 8 : 14
  const padT = compact ? 6 : 12
  const padB = compact ? 10 : 22
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const cellW = innerW / Math.max(1, depths)
  const cellH = innerH / Math.max(1, levels)
  const accent = systemColor || "#0284c7"

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={cn(
        "w-full h-auto block rounded",
        compact ? "bg-white" : "bg-slate-50 border border-slate-200"
      )}
      aria-label="Esquema lateral do Drive-In"
    >
      {/* Linha do piso / CHÃO */}
      <line
        x1={padL - 3}
        y1={padT + innerH}
        x2={w - padR + 3}
        y2={padT + innerH}
        stroke="#334155"
        strokeOpacity={hasHighlightFilter ? 0.6 : 1}
        strokeWidth={compact ? "1.3" : "1.6"}
      />
      {/* Faixa de entrada (esquerda = profundidade 1/A) */}
      <line
        x1={padL}
        y1={padT - 1}
        x2={padL}
        y2={padT + innerH + 3}
        stroke="#0284c7"
        strokeOpacity={hasHighlightFilter ? 0.85 : 1}
        strokeWidth={compact ? "1.8" : "2.2"}
      />
      {/* Fundo fechado (direita = maior profundidade 3/C) */}
      <line
        x1={padL + innerW}
        y1={padT - 1}
        x2={padL + innerW}
        y2={padT + innerH}
        stroke="#475569"
        strokeOpacity={hasHighlightFilter ? 0.25 : 1}
        strokeWidth={compact ? "1" : "1.5"}
      />
      {!compact && (
        <>
          <text
            x={padL + innerW - 2}
            y={padT + innerH + 9}
            textAnchor="end"
            fontSize="6.5"
            fontWeight="700"
            fill="#334155"
            fontFamily={G300_PRINT_FONT}
          >
            CHÃO
          </text>
          <text
            x={padL}
            y={padT - 3}
            textAnchor="start"
            fontSize="6.5"
            fontWeight="700"
            fill="#0284c7"
            fontFamily={G300_PRINT_FONT}
          >
            ENTRADA →
          </text>
        </>
      )}

      {/* Níveis de baixo para cima */}
      {Array.from({ length: levels }, (_, lIdx) => {
        const lvl = lIdx + 1
        const yBottom = padT + innerH - lIdx * cellH
        const yTop = yBottom - cellH
        const isActiveLevel = highlightLevel == null || lvl === highlightLevel

        return (
          <g key={lvl}>
            <line
              x1={padL}
              y1={yBottom}
              x2={padL + innerW}
              y2={yBottom}
              stroke={hasHighlightFilter && isActiveLevel ? "#334155" : "#94a3b8"}
              strokeOpacity={hasHighlightFilter ? (isActiveLevel ? 0.55 : 0.16) : 1}
              strokeWidth={hasHighlightFilter && isActiveLevel ? "1.1" : "0.8"}
              strokeDasharray={lvl > 1 ? "2,1.5" : undefined}
            />
            {!compact && (
              <text
                x={padL + innerW + 5}
                y={yTop + cellH / 2 + 3}
                textAnchor="start"
                fontSize="8"
                fontWeight="500"
                fill="#475569"
                fontFamily={G300_PRINT_FONT}
              >
                N{lvl}
              </text>
            )}

            {/* Profundidades da esquerda (P1) para direita (P_max) */}
            {Array.from({ length: depths }, (_, dIdx) => {
              const dep = dIdx + 1
              const x = padL + dIdx * cellW
              const occupied = occupiedMap.has(`${lvl}_${dep}`)
              const depthMatch = !highlightDepths || highlightDepths.includes(dep)
              const isActive = isActiveLevel && depthMatch
              const slotFill =
                slotColors?.[`${lvl}_${dep}`] || highlightColor || "#f59e0b"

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
                        strokeOpacity={hasHighlightFilter ? 0.22 : 1}
                        strokeWidth="0.6"
                      />
                      {!compact && (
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
                      )}
                    </>
                  )}
                  {occupied && (
                    <g opacity={hasHighlightFilter && !isActive ? 0.16 : 1}>
                      <rect
                        x={x + 1.5}
                        y={yTop + Math.max(1.5, cellH * 0.2)}
                        width={Math.max(3, cellW - 3)}
                        height={Math.max(3, cellH * 0.72 - 1.5)}
                        rx="1"
                        fill={hasHighlightFilter && !isActive ? "#cbd5e1" : slotFill}
                        stroke={hasHighlightFilter && !isActive ? "#94a3b8" : "#1e293b"}
                        strokeWidth={compact ? "0.65" : "0.9"}
                      />
                      {!hasHighlightFilter && (
                        <rect
                          x={x + 1.5}
                          y={yBottom - 3}
                          width={Math.max(3, cellW - 3)}
                          height="2"
                          fill={accent}
                        />
                      )}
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

interface LevelDepthGroup {
  depths: number[]
  items: PrintableSlotItem[]
  isEmpty: boolean
  primarySku: string
  color: string
}

function buildChannelLevelGroups(
  entry: PrintableChannelEntry,
  lvl: number,
  showEmptyChecklist: boolean,
  renderDescription: (sku: string, rawDesc?: string) => string,
  skuColorMap: Map<string, string>
): LevelDepthGroup[] {
  const levelItems = entry.items.filter(
    (it) => Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1)) === lvl
  )

  const palletByDepth = new Map<number, PrintableSlotItem[]>()
  levelItems.forEach((it) => {
    const dep = Math.max(1, Math.min(entry.depths, Number(it.profundidade) || 1))
    if (!palletByDepth.has(dep)) palletByDepth.set(dep, [])
    const sku = normalizeSku(it.sku) || "SEM SKU"
    const qty = Number(it.quantidade) || 0
    const slotList = palletByDepth.get(dep)!
    const existingInSlot = slotList.find((x) => x.sku === sku)
    const itemAvaria = it.customValues?.isAvaria === true || it.customValues?.isAvaria === "true"
    if (existingInSlot) {
      existingInSlot.quantidade += qty
      if (existingInSlot.slotQtys) existingInSlot.slotQtys[0] = existingInSlot.quantidade
      if (itemAvaria) existingInSlot.isAvaria = true
    } else {
      slotList.push({
        sku,
        descricao: renderDescription(sku, it.descricao),
        quantidade: qty,
        slotQtys: [qty],
        idPalete: it.idPalete,
        isAvaria: itemAvaria,
        tipoAvaria:
          typeof it.customValues?.tipoAvaria === "string"
            ? it.customValues.tipoAvaria
            : undefined,
        observacao:
          typeof it.customValues?.observacao === "string"
            ? it.customValues.observacao
            : undefined,
      })
    }
  })

  // Segue a lógica de impressão do Mapeamento G300:
  // ordena profundidades (1, 2, 3...) e só unifica paletes contíguos quando possuem
  // o mesmo código E a mesma quantidade por palete (completo separado de fracionado).
  const orderedGroups: LevelDepthGroup[] = []
  let lastSlotSig: string | null = null

  const depthsToScan = showEmptyChecklist
    ? Array.from({ length: entry.depths }, (_, i) => i + 1)
    : Array.from(palletByDepth.keys()).sort((a, b) => a - b)

  depthsToScan.forEach((d) => {
    const rawSlotItems = palletByDepth.get(d) || []
    if (rawSlotItems.length === 0) {
      if (showEmptyChecklist) {
        orderedGroups.push({
          depths: [d],
          items: [],
          isEmpty: true,
          primarySku: "",
          color: "#0284c7",
        })
        lastSlotSig = null
      }
      return
    }

    const currentItems = [...rawSlotItems].sort((a, b) => a.sku.localeCompare(b.sku))
    const slotSig = currentItems
      .map((i) => `${i.sku}_${i.quantidade}_${i.isAvaria ? 1 : 0}_${i.tipoAvaria || ""}`)
      .join("|")
    const lastGroup = orderedGroups[orderedGroups.length - 1]

    if (lastGroup && !lastGroup.isEmpty && lastSlotSig === slotSig) {
      lastGroup.depths.push(d)
      currentItems.forEach((cur, idx) => {
        const target = lastGroup.items[idx]
        if (target && target.sku === cur.sku) {
          target.quantidade += cur.quantidade
          target.slotQtys = [...(target.slotQtys || []), cur.quantidade]
          if (cur.isAvaria) target.isAvaria = true
          if (!target.tipoAvaria && cur.tipoAvaria) target.tipoAvaria = cur.tipoAvaria
          if (!target.descricao && cur.descricao) target.descricao = cur.descricao
        }
      })
    } else {
      const primarySku = currentItems[0]?.sku || ""
      orderedGroups.push({
        depths: [d],
        items: currentItems.map((ci) => ({
          ...ci,
          slotQtys: ci.slotQtys ? [...ci.slotQtys] : [ci.quantidade],
        })),
        isEmpty: false,
        primarySku,
        color: skuColorMap.get(primarySku) || "#f59e0b",
      })
      lastSlotSig = slotSig
    }
  })

  return orderedGroups
}

function getEntrySkuColorMap(entry: PrintableChannelEntry): Map<string, string> {
  const skus = Array.from(
    new Set(
      entry.items
        .map((it) => normalizeSku(it.sku) || "SEM SKU")
        .filter(Boolean)
    )
  ).sort()
  const map = new Map<string, string>()
  skus.forEach((sku, idx) => {
    map.set(sku, SKU_3D_PALETTE[idx % SKU_3D_PALETTE.length])
  })
  return map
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
  const [print3DMode, setPrint3DMode] = useState<Print3DMode>("per_level_sku")
  const [isolate3DLevelOnly, setIsolate3DLevelOnly] = useState(false)
  const [compactLayout, setCompactLayout] = useState(false)
  const [highlightedSku, setHighlightedSku] = useState<string>("ALL")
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
          "front_to_back",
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

  // SKUs disponíveis para destaque seletivo em 3D
  const availableSkus = useMemo(() => {
    const set = new Set<string>()
    filteredEntries.forEach((entry) => {
      entry.items.forEach((it) => {
        const s = normalizeSku(it.sku)
        if (s && (Number(it.quantidade) || 0) > 0) set.add(s)
      })
    })
    return Array.from(set).sort()
  }, [filteredEntries])

  const renderDescription = React.useCallback(
    (sku: string, rawDesc?: string): string => {
      const clean = String(rawDesc || "").trim()
      if (clean && clean !== "-" && clean.toUpperCase() !== sku.toUpperCase()) return clean
      return skuDescMap[normalizeSku(sku)] || ""
    },
    [skuDescMap]
  )

  // Gera snapshots PNG 3D laterais (por nível/código ou Drive completo) sempre que as posições mudam
  const snapshotCacheSignature = useMemo(
    () =>
      printableEntries
        .filter((e) => !e.isCompartment)
        .map((e) => `${e.snapshotKey}:${e.items.length}:${e.totalUnits}`)
        .join("|"),
    [printableEntries]
  )

  useEffect(() => {
    if (!isOpen || print3DMode === "none" || layoutMode !== "manifesto") return
    const driveEntries = printableEntries.filter((e) => !e.isCompartment)
    if (driveEntries.length === 0) return

    const requests: Side3DSnapshotRequest[] = []
    const activeSkuFilter = highlightedSku !== "ALL" ? highlightedSku : null

    driveEntries.forEach((entry) => {
      const skuColorMap = getEntrySkuColorMap(entry)

      if (print3DMode === "full_drive") {
        let highlightDepthsByLevel: Record<string, string> | undefined
        const fullSlotAnnotations: Side3DSlotAnnotation[] = []
        const seenFullSlots = new Set<string>()

        if (activeSkuFilter) {
          highlightDepthsByLevel = {}
          entry.items.forEach((it) => {
            if (normalizeSku(it.sku) === activeSkuFilter && (Number(it.quantidade) || 0) > 0) {
              const l = Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1))
              const d = Math.max(1, Math.min(entry.depths, Number(it.profundidade) || 1))
              const color = "#f59e0b"
              highlightDepthsByLevel![`${l}_${d}`] = color
              const slotK = `${l}_${d}_${activeSkuFilter}`
              if (!seenFullSlots.has(slotK)) {
                seenFullSlots.add(slotK)
                fullSlotAnnotations.push({ level: l, depth: d, sku: activeSkuFilter, color })
              }
            }
          })
        } else {
          entry.items.forEach((it) => {
            if ((Number(it.quantidade) || 0) <= 0) return
            const itSku = normalizeSku(it.sku) || "SEM SKU"
            const l = Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1))
            const d = Math.max(1, Math.min(entry.depths, Number(it.profundidade) || 1))
            const slotK = `${l}_${d}_${itSku}`
            if (!seenFullSlots.has(slotK)) {
              seenFullSlots.add(slotK)
              fullSlotAnnotations.push({
                level: l,
                depth: d,
                sku: itSku,
                color: skuColorMap.get(itSku) || "#f59e0b",
              })
            }
          })
        }

        requests.push({
          key: `${entry.snapshotKey}::full::H${highlightedSku}::v${itemsVersion}::a15`,
          object: entry.object,
          channelId: entry.channel?.id || entry.channel?.code || null,
          levelsCount: entry.levels,
          depthsCount: entry.depths,
          levelLabels: entry.levelLabels,
          depthLabels: entry.depthLabels,
          slotColors: highlightDepthsByLevel,
          highlightSkuLabel: activeSkuFilter,
          slotAnnotations: fullSlotAnnotations.length > 0 ? fullSlotAnnotations : undefined,
        })
        return
      }

      for (let lvl = 1; lvl <= entry.levels; lvl++) {
        const groups = buildChannelLevelGroups(
          entry,
          lvl,
          showEmptyChecklist,
          renderDescription,
          skuColorMap
        )
        if (!showEmptyChecklist && groups.length === 0) continue

        if (print3DMode === "per_level") {
          const slotColors: Record<string, string> = {}
          const activeDepths: number[] = []
          const slotAnnotations: Side3DSlotAnnotation[] = []
          const seenSlotSku = new Set<string>()

          entry.items.forEach((it) => {
            const itLvl = Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1))
            if (itLvl !== lvl || (Number(it.quantidade) || 0) <= 0) return
            const itSku = normalizeSku(it.sku) || "SEM SKU"
            if (activeSkuFilter && itSku !== activeSkuFilter) return
            const dep = Math.max(1, Math.min(entry.depths, Number(it.profundidade) || 1))
            const color = skuColorMap.get(itSku) || "#f59e0b"
            activeDepths.push(dep)
            slotColors[`${lvl}_${dep}`] = color
            const dedupeKey = `${lvl}_${dep}_${itSku}`
            if (!seenSlotSku.has(dedupeKey)) {
              seenSlotSku.add(dedupeKey)
              slotAnnotations.push({ level: lvl, depth: dep, sku: itSku, color })
            }
          })

          const modeVariant = isolate3DLevelOnly ? "iso" : "xray"

          requests.push({
            key: `${entry.snapshotKey}::lvl_${lvl}::H${highlightedSku}::v${itemsVersion}::${modeVariant}::a15`,
            object: entry.object,
            channelId: entry.channel?.id || entry.channel?.code || null,
            levelsCount: entry.levels,
            depthsCount: entry.depths,
            levelLabels: entry.levelLabels,
            depthLabels: entry.depthLabels,
            highlightLevel: lvl,
            highlightDepths: activeSkuFilter ? activeDepths : null,
            slotColors,
            slotAnnotations,
            hideInactiveElements: isolate3DLevelOnly,
          })
        } else {
          // per_level_sku: cada grupo (código/profundidade) destaca apenas os seus paletes e oculta/transparece os demais conforme opção
          const modeVariant = isolate3DLevelOnly ? "iso" : "xray"
          groups.forEach((group, gIdx) => {
            const depthsKey = group.depths.join(",")
            const isMatchedByHighlight =
              !activeSkuFilter ||
              group.items.some((i) => i.sku === activeSkuFilter)
            const skuLabel = group.isEmpty
              ? "VAZIO"
              : !isMatchedByHighlight
              ? null
              : group.items.length > 1
              ? `${group.primarySku}+`
              : group.primarySku

            requests.push({
              key: `${entry.snapshotKey}::lvl_${lvl}_g_${gIdx}_${depthsKey}::H${highlightedSku}::v${itemsVersion}::${modeVariant}::a15`,
              object: entry.object,
              channelId: entry.channel?.id || entry.channel?.code || null,
              levelsCount: entry.levels,
              depthsCount: entry.depths,
              levelLabels: entry.levelLabels,
              depthLabels: entry.depthLabels,
              highlightLevel: lvl,
              highlightDepths: group.isEmpty
                ? group.depths
                : !isMatchedByHighlight
                ? []
                : group.depths,
              highlightColor: group.color,
              highlightSkuLabel: skuLabel,
              isEmptySlice: group.isEmpty,
              hideInactiveElements: isolate3DLevelOnly,
            })
          })
        }
      }
    })

    const missing = requests.filter((r) => !snapshots[r.key])
    if (missing.length === 0) return

    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) setRendering3D(true)
    })

    const isMini = print3DMode !== "full_drive"
    renderDriveInSide3DSnapshots(missing, systems, {
      width: isMini ? 600 : 960,
      height: isMini ? 360 : 540,
      isMini,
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
  }, [
    isOpen,
    print3DMode,
    isolate3DLevelOnly,
    highlightedSku,
    showEmptyChecklist,
    layoutMode,
    snapshotCacheSignature,
    itemsVersion,
    systems,
    renderDescription,
  ])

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

  // Conteúdo exato da folha de impressão (usado na prévia A4 e no Portal de Impressão)
  const printableSheetContent = (
    <div
      className="text-black bg-white antialiased"
      style={{ fontFamily: G300_PRINT_FONT }}
    >
      {/* ── CABEÇALHO DO DOCUMENTO ─────────────────────────────── */}
      <div
        className={cn(
          "flex justify-between items-start border-b border-slate-900 gap-2",
          compactLayout ? "pb-1 mb-1.5" : "pb-2.5 mb-4"
        )}
      >
        <div className="min-w-0">
          <h1
            className={cn(
              "font-light uppercase tracking-tight leading-tight text-slate-950",
              compactLayout ? "text-[13.5px]" : "text-[17px]"
            )}
          >
            {layoutMode === "produtos"
              ? `Relação de Produtos por Estoque — ${(workspaceName || "Workspace").toUpperCase()}`
              : `Manifesto de Conferência de Drive — ${(workspaceName || "Workspace").toUpperCase()}`}
          </h1>

          <div
            className={cn(
              "mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-normal text-slate-700 uppercase tracking-wide",
              compactLayout ? "text-[8.5px]" : "text-[10px]"
            )}
          >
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
            {highlightedSku !== "ALL" && (
              <>
                <span className="text-slate-300">•</span>
                <span className="text-sky-800">
                  Destaque SKU: <strong className="font-medium">{highlightedSku}</strong>
                </span>
              </>
            )}
          </div>

          {summaryStats.hasControlledOrigin && (
            <div className="mt-0.5 text-[8.5px] font-normal text-slate-600 uppercase tracking-wide">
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
          <p className="text-[8px] font-light text-slate-500 uppercase tabular-nums tracking-wide">
            {new Date().toLocaleString("pt-BR")}
          </p>
          <p className="text-[8px] font-medium text-sky-700 uppercase mt-0.5 tracking-wide">
            {layoutMode === "produtos"
              ? `${skuSummaryRows.length} SKUs Encontrados`
              : `${printableEntries.length} Estrutura(s)`}
          </p>
          {layoutMode === "manifesto" && (print3DMode === "per_level" || print3DMode === "per_level_sku") && (
            <p className="text-[7px] font-light text-slate-500 mt-0.5">
              3D: Entrada P1/A (Esq. Azul) → Fundo (Dir.) · Base = Chão (N1)
            </p>
          )}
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
          <table className="w-full border-collapse border border-slate-800 text-[10.5px]">
            <thead>
              <tr className="bg-slate-100/80">
                <th className="border border-slate-800 px-2 py-1 text-left font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-24">
                  SKU
                </th>
                <th className="border border-slate-800 px-2 py-1 text-left font-medium text-[8.5px] uppercase tracking-wider text-slate-700">
                  Descrição
                </th>
                <th className="border border-slate-800 px-2 py-1 text-right font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-22">
                  Peças (UN)
                </th>
                <th className="border border-slate-800 px-2 py-1 text-center font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-16">
                  Paletes
                </th>
                <th className="border border-slate-800 px-2 py-1 text-center font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-16">
                  Posições
                </th>
                {summaryStats.hasControlledOrigin && (
                  <th className="border border-slate-800 px-2 py-1 text-right font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-22">
                    Saldo Chão
                  </th>
                )}
                <th className="border border-slate-800 px-2 py-1 text-left font-medium text-[8.5px] uppercase tracking-wider text-slate-700 w-56">
                  Locais / Endereços
                </th>
              </tr>
            </thead>
            <tbody>
              {skuSummaryRows.map((row) => (
                <tr key={row.sku} className="border border-slate-300">
                  <td className="border border-slate-800 px-2 py-1 font-semibold text-slate-900 tabular-nums">
                    {row.sku}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-[9px] font-light text-slate-700">
                    {row.descricao}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-right font-bold text-slate-900 tabular-nums text-[11px]">
                    {fmtNum(row.totalUnits)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-center font-semibold text-slate-800 tabular-nums">
                    {row.palletCount}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-center font-semibold text-slate-800 tabular-nums">
                    {row.positionsCount}
                  </td>
                  {summaryStats.hasControlledOrigin && (
                    <td className="border border-slate-800 px-2 py-1 text-right font-semibold text-slate-800 tabular-nums">
                      {row.originBalance !== null ? fmtNum(row.originBalance) : "-"}
                    </td>
                  )}
                  <td className="border border-slate-800 px-2 py-1 text-[8.5px] font-light text-slate-600">
                    {row.locations.slice(0, 6).join(", ")}
                    {row.locations.length > 6 ? ` (+${row.locations.length - 6})` : ""}
                  </td>
                </tr>
              ))}
              {skuSummaryRows.length > 0 && (
                <tr className="bg-slate-50 font-bold text-slate-900 text-[11px]">
                  <td colSpan={2} className="border border-slate-800 px-2 py-1 uppercase text-right text-[9px] tracking-wider">
                    Total Geral
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-right tabular-nums">
                    {fmtNum(summaryStats.totalUnits)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-center tabular-nums">
                    {fmtNum(summaryStats.totalPallets)}
                  </td>
                  <td className="border border-slate-800 px-2 py-1 text-center tabular-nums">
                    {printableEntries.length}
                  </td>
                  {summaryStats.hasControlledOrigin && (
                    <td className="border border-slate-800 px-2 py-1 text-right tabular-nums">
                      {fmtNum(summaryStats.totalOrigin)}
                    </td>
                  )}
                  <td className="border border-slate-800 px-2 py-1" />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* LAYOUT 1: MANIFESTO COMPACTO POR POSIÇÃO + REPRESENTAÇÃO 3D POR NÍVEL */
        <div
          className={cn(
            "grid",
            compactLayout
              ? orientation === "landscape"
                ? print3DMode === "full_drive"
                  ? "grid-cols-2 gap-1.5"
                  : "grid-cols-3 gap-1"
                : print3DMode === "full_drive"
                ? "grid-cols-1 gap-1.5"
                : "grid-cols-2 gap-x-1.5 gap-y-1"
              : "grid-cols-1 gap-3"
          )}
        >
          {printableEntries.map((entry) => {
            const fullSnapUrl = snapshots[`${entry.snapshotKey}::full::H${highlightedSku}::v${itemsVersion}::a15`]
            const activeSkuFilter = highlightedSku !== "ALL" ? highlightedSku : null

            // Compartimento / Espaço Aberto
            if (entry.isCompartment) {
              return (
                <div
                  key={entry.entryKey}
                  className="ws-avoid-break border border-slate-800 bg-white flex flex-col"
                >
                  <div
                    className={cn(
                      "bg-[#F1F5F9] flex justify-between items-center border-b border-slate-800 gap-1.5",
                      compactLayout ? "px-2 py-0.5" : "px-3 py-1.5"
                    )}
                  >
                    <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
                      <span
                        className={cn(
                          "font-semibold tracking-tight text-slate-950 truncate",
                          compactLayout ? "text-[11px]" : "text-[12.5px]"
                        )}
                      >
                        {entry.channelTitle}
                      </span>
                      <span className="text-[7px] font-normal uppercase px-1 bg-white border border-slate-300 text-slate-700">
                        Aberto
                      </span>
                      {entry.system && (
                        <span className="text-[7px] font-normal uppercase text-slate-600">
                          [{entry.system.code}]
                        </span>
                      )}
                    </div>
                    <span
                      className={cn(
                        "font-bold tabular-nums shrink-0 text-slate-900",
                        compactLayout ? "text-[10.5px]" : "text-[11.5px]"
                      )}
                    >
                      {fmtNum(entry.totalUnits)} UN
                    </span>
                  </div>

                  {entry.items.length === 0 ? (
                    <div className="p-2 text-[9px] font-light italic text-slate-500">
                      Espaço aberto sem saldo mapeado.
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-[9.5px]">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-800">
                          <th className="px-1.5 py-0.5 text-left font-medium text-[7.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800 w-22">
                            SKU
                          </th>
                          {showDescriptions && (
                            <th className="px-1.5 py-0.5 text-left font-medium text-[7.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800">
                              Descrição
                            </th>
                          )}
                          <th className="px-1.5 py-0.5 text-center font-medium text-[7.5px] uppercase tracking-wider text-slate-700 border-r border-slate-800 w-16">
                            Palete
                          </th>
                          <th className="px-1.5 py-0.5 text-center font-medium text-[7.5px] uppercase tracking-wider text-slate-700 w-18">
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
                              <td className="px-1.5 py-0.5 font-semibold text-slate-900 tabular-nums border-r border-slate-800">
                                {normalizeSku(it.sku)}
                              </td>
                              {showDescriptions && (
                                <td className="px-1.5 py-0.5 text-[7.5px] font-light text-slate-700 border-r border-slate-800 truncate max-w-[160px]">
                                  {desc || "-"}
                                </td>
                              )}
                              <td className="px-1.5 py-0.5 text-center font-normal text-[8px] text-slate-600 tabular-nums border-r border-slate-800">
                                {it.idPalete || "-"}
                              </td>
                              <td className="px-1.5 py-0.5 text-center font-bold text-slate-900 tabular-nums text-[10.5px]">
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

            // Drive-In / Drive-Through / Porta-Paletes (níveis ordenados de cima para baixo: N1/CHÃO embaixo subindo até o topo)
            const levelNumbers = Array.from({ length: entry.levels }, (_, i) => entry.levels - i)
            const skuColorMap = getEntrySkuColorMap(entry)
            const isPerLevelMode = print3DMode === "per_level"
            const isPerLevelSkuMode = print3DMode === "per_level_sku"
            const isFullDriveMode = print3DMode === "full_drive"

            return (
              <div
                key={entry.entryKey}
                className="ws-avoid-break border border-slate-800 bg-white flex flex-col"
              >
                {/* Barra de cabeçalho compacta estilo G300 */}
                <div
                  className={cn(
                    "bg-[#F1F5F9] flex justify-between items-center border-b border-slate-800 gap-2",
                    compactLayout ? "px-2 py-0.5" : "px-3.5 py-1.5"
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span
                      className={cn(
                        "font-bold tracking-tight text-slate-950 truncate",
                        compactLayout ? "text-[11px]" : "text-[13.5px]"
                      )}
                    >
                      {entry.channelTitle}
                    </span>
                    <span
                      className={cn(
                        "font-medium uppercase text-slate-600 shrink-0 tabular-nums",
                        compactLayout ? "text-[8.5px]" : "text-[9.5px]"
                      )}
                    >
                      {entry.occupiedSlotsCount}/{entry.capacity} ({entry.levels}N×{entry.depths}P)
                    </span>
                    {entry.system && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 font-medium uppercase px-1.5 bg-white border border-slate-300 text-slate-700 shrink-0",
                          compactLayout ? "text-[7.5px]" : "text-[8.5px]"
                        )}
                      >
                        <span
                          className="w-1.5 h-1.5 inline-block border border-black/20"
                          style={{ backgroundColor: entry.system.color }}
                        />
                        {entry.system.code}
                      </span>
                    )}
                    {entry.isBlocked && (
                      <span className="text-[7.5px] font-medium uppercase px-1 bg-red-50 text-red-700 border border-red-300">
                        BLOQ
                      </span>
                    )}
                  </div>
                  <span
                    className={cn(
                      "font-bold tabular-nums shrink-0 text-slate-900",
                      compactLayout ? "text-[10.5px]" : "text-[13px]"
                    )}
                  >
                    {fmtNum(entry.totalUnits)} UN
                  </span>
                </div>

                {/* Corpo */}
                <div
                  className={cn(
                    compactLayout ? "p-0.5" : "p-2.5",
                    isFullDriveMode
                      ? compactLayout
                        ? "grid grid-cols-[260px_1fr] gap-2 items-start"
                        : "grid grid-cols-[340px_1fr] gap-3 items-start"
                      : "block"
                  )}
                >
                  {isFullDriveMode && (
                    <div className="flex flex-col border border-slate-300 bg-slate-50 p-1">
                      <div className="flex items-center justify-between text-[7.5px] font-medium uppercase tracking-wider text-slate-600 mb-0.5">
                        <span>Vista 3D</span>
                        <span className="font-normal text-sky-700">Entrada → Fundo</span>
                      </div>
                      {fullSnapUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={fullSnapUrl}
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
                      <div className="mt-0.5 flex items-center justify-between text-[7.5px] font-light text-slate-500 gap-1">
                        <span className="font-medium text-sky-700">ENTRADA P{entry.depthLabels[0] || 1} →</span>
                        <span className="font-medium text-slate-700">CHÃO = N1</span>
                        <span>P{entry.depthLabels[entry.depths - 1] || entry.depths} (Fundo)</span>
                      </div>
                    </div>
                  )}

                  {/* Matriz de Níveis e Profundidades (Estilo Manifesto G300) */}
                  <div className={cn("min-w-0", compactLayout ? "space-y-[2px]" : "space-y-1.5")}>
                    {(entry.totalUnits > 0 || showEmptyChecklist) && (
                      <div className="flex items-stretch gap-0.5">
                        <div
                          className={cn(
                            "border border-slate-800 bg-slate-100 flex items-center justify-center shrink-0 font-bold uppercase text-slate-800 text-center leading-none whitespace-nowrap",
                            compactLayout
                              ? "w-7 py-0.5 text-[5.5px] tracking-tighter"
                              : "w-11 py-1 text-[8px] tracking-wide"
                          )}
                        >
                          NÍVEL
                        </div>
                        <div className="flex-1 min-w-0">
                          <table className="w-full border-collapse table-fixed bg-slate-100">
                            <colgroup>
                              <col className={compactLayout ? "w-[52px]" : "w-24"} />
                              <col />
                              <col className={compactLayout ? "w-[50px]" : "w-24"} />
                              {isPerLevelSkuMode && (
                                <col className={compactLayout ? "w-[140px]" : "w-[270px]"} />
                              )}
                            </colgroup>
                            <thead>
                              <tr
                                className={cn(
                                  "font-bold text-slate-800 uppercase leading-none whitespace-nowrap",
                                  compactLayout
                                    ? "text-[5.5px] tracking-tighter"
                                    : "text-[8px] tracking-wide"
                                )}
                              >
                                <th
                                  className={cn(
                                    "border border-slate-800 text-center",
                                    compactLayout ? "px-0.5 py-0.5" : "px-1.5 py-1"
                                  )}
                                >
                                  PROFUNDIDADE
                                </th>
                                <th
                                  className={cn(
                                    "border border-slate-800 text-left",
                                    compactLayout ? "px-1 py-0.5" : "px-2 py-1"
                                  )}
                                >
                                  CÓDIGO
                                </th>
                                <th
                                  className={cn(
                                    "border border-slate-800 text-center",
                                    compactLayout ? "px-0.5 py-0.5" : "px-1.5 py-1"
                                  )}
                                >
                                  QUANTIDADE
                                </th>
                                {isPerLevelSkuMode && (
                                  <th
                                    className={cn(
                                      "border border-slate-800 text-center",
                                      compactLayout ? "px-1 py-0.5" : "px-1.5 py-1"
                                    )}
                                  >
                                    REPRESENTAÇÃO
                                  </th>
                                )}
                              </tr>
                            </thead>
                          </table>
                        </div>
                        {isPerLevelMode && (
                          <div
                            className={cn(
                              "border border-slate-800 bg-slate-100 flex items-center justify-center shrink-0 font-bold uppercase text-slate-800 leading-none text-center whitespace-nowrap",
                              compactLayout
                                ? "w-[164px] py-0.5 text-[6px] tracking-tight"
                                : "w-[300px] py-1 text-[8px] tracking-wide"
                            )}
                          >
                            REPRESENTAÇÃO
                          </div>
                        )}
                      </div>
                    )}

                    {levelNumbers.map((lvl) => {
                      const lvlLabel = entry.levelLabels[lvl - 1] || `${lvl}`
                      const mergedGroups = buildChannelLevelGroups(
                        entry,
                        lvl,
                        showEmptyChecklist,
                        renderDescription,
                        skuColorMap
                      )

                      if (!showEmptyChecklist && mergedGroups.length === 0) {
                        return null
                      }

                      // Mapeamento de cores dos slots ativos deste nível (para modo per_level)
                      const levelSlotColors: Record<string, string> = {}
                      const levelActiveDepths: number[] = []
                      entry.items.forEach((it) => {
                        const itLvl = Math.max(1, Math.min(entry.levels, Number(it.nivel) || 1))
                        if (itLvl !== lvl || (Number(it.quantidade) || 0) <= 0) return
                        const itSku = normalizeSku(it.sku) || "SEM SKU"
                        if (activeSkuFilter && itSku !== activeSkuFilter) return
                        const dep = Math.max(1, Math.min(entry.depths, Number(it.profundidade) || 1))
                        levelActiveDepths.push(dep)
                        levelSlotColors[`${lvl}_${dep}`] = skuColorMap.get(itSku) || "#f59e0b"
                      })

                      const modeVariant = isolate3DLevelOnly ? "iso" : "xray"
                      const perLevelSnapUrl =
                        snapshots[
                          `${entry.snapshotKey}::lvl_${lvl}::H${highlightedSku}::v${itemsVersion}::${modeVariant}::a15`
                        ]

                      return (
                        <div
                          key={lvl}
                          className={cn(
                            "flex items-stretch gap-0.5",
                            isPerLevelMode && (compactLayout ? "min-h-[92px]" : "min-h-[140px]")
                          )}
                        >
                          <div
                            className={cn(
                              "border border-slate-800 flex flex-col items-center justify-center shrink-0 bg-slate-50 leading-none",
                              compactLayout ? "w-7" : "w-11"
                            )}
                          >
                            <span
                              className={cn(
                                "font-bold text-slate-900 tabular-nums",
                                compactLayout ? "text-[10.5px]" : "text-[13.5px]"
                              )}
                            >
                              N{lvlLabel}
                            </span>
                            {lvl === 1 && (
                              <span
                                className={cn(
                                  "font-semibold uppercase text-slate-600 mt-[2px] tracking-tighter",
                                  compactLayout ? "text-[5.5px]" : "text-[6.5px]"
                                )}
                              >
                                CHÃO
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-0 flex flex-col">
                            <table className="w-full grow shrink-0 basis-auto border-collapse table-fixed bg-white">
                              <colgroup>
                                <col className={compactLayout ? "w-[52px]" : "w-24"} />
                                <col />
                                <col className={compactLayout ? "w-[50px]" : "w-24"} />
                                {isPerLevelSkuMode && (
                                  <col className={compactLayout ? "w-[140px]" : "w-[270px]"} />
                                )}
                              </colgroup>
                              <tbody>
                                {mergedGroups.map((group, gIdx) => {
                                  const depthText = [...group.depths]
                                    .sort((a, b) => a - b)
                                    .map((d) => entry.depthLabels[d - 1] || d)
                                    .join(", ")
                                  const isMix = group.items.length > 1
                                  const depthsKey = group.depths.join(",")
                                  const perGroupSnapUrl =
                                    snapshots[
                                      `${entry.snapshotKey}::lvl_${lvl}_g_${gIdx}_${depthsKey}::H${highlightedSku}::v${itemsVersion}::${modeVariant}::a15`
                                    ]
                                  const isMatchedByFilter =
                                    !activeSkuFilter ||
                                    group.items.some((i) => i.sku === activeSkuFilter)

                                  const renderPerGroup3DCell = () =>
                                    isPerLevelSkuMode ? (
                                      <td
                                        rowSpan={group.isEmpty ? 1 : group.items.length}
                                        className={cn(
                                          "border border-slate-800 bg-white align-middle text-center",
                                          compactLayout ? "p-[2px]" : "p-1"
                                        )}
                                        title={`Nível ${lvlLabel} · Profundidade ${depthText} · Mini setas indicando Produto, Nível e Profundidade`}
                                      >
                                        <div
                                          className={cn(
                                            "flex items-center justify-center w-full",
                                            compactLayout ? "min-h-[76px]" : "min-h-[126px]"
                                          )}
                                        >
                                          {perGroupSnapUrl ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img
                                              src={perGroupSnapUrl}
                                              alt={`3D N${lvlLabel} Prof.${depthText}`}
                                              className={cn(
                                                "w-full h-auto block object-contain",
                                                compactLayout ? "max-h-[104px]" : "max-h-[176px]"
                                              )}
                                            />
                                          ) : (
                                            <DriveInSideSvgFallback
                                              levels={entry.levels}
                                              depths={entry.depths}
                                              items={entry.items}
                                              highlightLevel={lvl}
                                              highlightDepths={
                                                group.isEmpty || !isMatchedByFilter ? [] : group.depths
                                              }
                                              highlightColor={group.color}
                                              compact
                                            />
                                          )}
                                        </div>
                                      </td>
                                    ) : null

                                  if (group.isEmpty) {
                                    return (
                                      <tr
                                        key={gIdx}
                                        className={cn(!isMatchedByFilter && "opacity-45")}
                                      >
                                        <td
                                          className={cn(
                                            "border border-slate-800 px-1 py-1 text-center align-middle bg-white font-semibold uppercase text-slate-800 tabular-nums leading-none",
                                            compactLayout ? "text-[9.5px]" : "text-[12.5px]"
                                          )}
                                        >
                                          {depthText}
                                        </td>
                                        <td
                                          colSpan={2}
                                          className={cn(
                                            "border border-slate-800 px-2 py-1.5 align-middle font-light text-slate-500",
                                            compactLayout ? "text-[8px]" : "text-[10.5px]"
                                          )}
                                        >
                                          <div className="flex items-center justify-between gap-1 min-w-0">
                                            <span className="italic shrink-0">VAZIO</span>
                                            <span className="tabular-nums truncate">
                                              Cód: ______ Qtd: ____
                                            </span>
                                          </div>
                                        </td>
                                        {renderPerGroup3DCell()}
                                      </tr>
                                    )
                                  }

                                  return group.items.map((item, iIdx) => {
                                    const itemColor =
                                      skuColorMap.get(item.sku) || group.color || "#f59e0b"
                                    return (
                                      <tr
                                        key={`${gIdx}-${iIdx}`}
                                        className={cn(!isMatchedByFilter && "opacity-45")}
                                      >
                                        {iIdx === 0 && (
                                          <td
                                            rowSpan={group.items.length}
                                            className={cn(
                                              "border border-slate-800 px-1 py-1 text-center align-middle bg-white font-semibold uppercase text-slate-800 tabular-nums leading-tight break-words",
                                              compactLayout ? "text-[9.5px]" : "text-[12.5px]"
                                            )}
                                          >
                                            <div className="flex flex-col items-center justify-center gap-[3px]">
                                              <span>{depthText}</span>
                                              {isMix && (
                                                <span
                                                  className={cn(
                                                    "font-bold uppercase border border-amber-500 bg-amber-100 text-amber-900 rounded-[2px] leading-none",
                                                    compactLayout
                                                      ? "text-[6.5px] px-1 py-[1px]"
                                                      : "text-[8px] px-1.5 py-[2px]"
                                                  )}
                                                >
                                                  MIX
                                                </span>
                                              )}
                                            </div>
                                          </td>
                                        )}
                                        <td
                                          className={cn(
                                            "border border-slate-800 align-middle",
                                            compactLayout ? "px-1 py-[2px]" : "px-2 py-1"
                                          )}
                                        >
                                          <div className="flex items-center gap-1.5 min-w-0 w-full">
                                            {(isPerLevelMode || isPerLevelSkuMode) && (
                                              <span
                                                className={cn(
                                                  "rounded-[1px] shrink-0",
                                                  compactLayout ? "w-1.5 h-3.5" : "w-2 h-5"
                                                )}
                                                style={{ backgroundColor: itemColor }}
                                              />
                                            )}
                                            <div className="min-w-0 flex-1 overflow-hidden">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span
                                                  className={cn(
                                                    "uppercase tracking-tight text-slate-950 truncate max-w-full",
                                                    compactLayout
                                                      ? "text-[9.5px] font-semibold"
                                                      : "text-[12px] font-bold"
                                                  )}
                                                >
                                                  {item.sku}
                                                </span>
                                                {item.isAvaria && (
                                                  <span className="text-[7px] font-semibold uppercase px-1 border border-red-400 text-red-700 bg-red-50 leading-none shrink-0">
                                                    {item.tipoAvaria || "AV"}
                                                  </span>
                                                )}
                                              </div>
                                              {showDescriptions && item.descricao && (
                                                <div
                                                  className={cn(
                                                    "font-light text-slate-500 truncate leading-tight",
                                                    compactLayout ? "text-[7px]" : "text-[9.5px]"
                                                  )}
                                                >
                                                  {item.descricao}
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        </td>
                                        <td
                                          className={cn(
                                            "border border-slate-800 align-middle text-center leading-none",
                                            compactLayout ? "px-1 py-[2px]" : "px-2 py-1"
                                          )}
                                        >
                                          <div className="flex flex-col items-center justify-center">
                                            <span
                                              className={cn(
                                                "font-bold tabular-nums text-slate-950 whitespace-nowrap",
                                                compactLayout ? "text-[11px]" : "text-[14px]"
                                              )}
                                            >
                                              {fmtNum(item.quantidade)}
                                            </span>
                                            {group.depths.length > 1 && (
                                              <span
                                                className={cn(
                                                  "font-semibold tabular-nums text-slate-700 mt-[2px] whitespace-nowrap",
                                                  compactLayout ? "text-[8.5px]" : "text-[10px]"
                                                )}
                                              >
                                                {item.slotQtys &&
                                                item.slotQtys.length > 1 &&
                                                item.slotQtys.every((q) => q === item.slotQtys![0])
                                                  ? `${group.depths.length}×${fmtNum(item.slotQtys[0])}`
                                                  : `${group.depths.length} pal.`}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        {iIdx === 0 && renderPerGroup3DCell()}
                                      </tr>
                                    )
                                  })
                                })}
                              </tbody>
                            </table>
                          </div>

                          {/* Miniatura 3D POR NÍVEL (uma única por nível, mostrando todos os SKUs do nível coloridos + mini setas) */}
                          {isPerLevelMode && (
                            <div
                              className={cn(
                                "border border-slate-800 bg-white flex items-center justify-center shrink-0",
                                compactLayout ? "w-[164px] p-[2px]" : "w-[300px] p-1"
                              )}
                              title={`Vista 3D isolada do Nível ${lvlLabel} com mini setas de Produto, Nível e Profundidade`}
                            >
                              {perLevelSnapUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={perLevelSnapUrl}
                                  alt={`3D Nível ${lvlLabel}`}
                                  className={cn(
                                    "w-full h-auto block object-contain",
                                    compactLayout ? "max-h-[118px]" : "max-h-[192px]"
                                  )}
                                />
                              ) : (
                                <DriveInSideSvgFallback
                                  levels={entry.levels}
                                  depths={entry.depths}
                                  items={entry.items}
                                  highlightLevel={lvl}
                                  highlightDepths={activeSkuFilter ? levelActiveDepths : null}
                                  slotColors={levelSlotColors}
                                  compact
                                />
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {entry.totalUnits === 0 && !showEmptyChecklist && (
                      <div className="border border-dashed border-slate-300 p-2 text-[8.5px] font-light text-slate-500 text-center italic">
                        Canal livre — 0 paletes ocupados ({entry.capacity} posições)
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
        <div className="ws-avoid-break mt-3 border-t border-slate-900 pt-2">
          <div className="text-[8.5px] font-medium uppercase tracking-wider text-slate-800 mb-1">
            Ocorrências / Divergências na Conferência Física
          </div>
          <table className="w-full border-collapse border border-slate-800 text-[8.5px]">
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
                <tr key={row} className="h-4.5">
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                  <td className="border border-slate-800 p-1" />
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2.5 flex justify-between text-[8px] font-light text-slate-600">
            <span>Conferente: _______________________________________</span>
            <span>Data / Turno: ____/____/______ · Turno: ____</span>
          </div>
        </div>
      )}

      <div
        className={cn(
          "border-t border-slate-200 flex items-center justify-between text-[7.5px] font-light text-slate-500 uppercase tracking-wider",
          compactLayout ? "mt-1.5 pt-1" : "mt-3 pt-1.5"
        )}
      >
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
                margin: ${compactLayout ? "0.4cm" : "0.75cm"};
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
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold text-slate-300 flex items-center gap-1.5">
                      <Compass size={13} className="text-sky-400" />
                      <span>Representação 3D (Drive-In)</span>
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: "per_level_sku", label: "Por Nível + Cód." },
                          { id: "per_level", label: "Por Nível" },
                          { id: "full_drive", label: "Drive Completo" },
                          { id: "none", label: "Sem 3D" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPrint3DMode(opt.id)}
                          className={cn(
                            "px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer text-center",
                            print3DMode === opt.id
                              ? "bg-sky-950/70 border-sky-500/80 text-sky-200"
                              : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {(print3DMode === "per_level_sku" || print3DMode === "per_level") && (
                      <div className="space-y-1 pt-0.5">
                        <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 block">
                          Demais Níveis / Paletes
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setIsolate3DLevelOnly(false)}
                            className={cn(
                              "px-2 py-1.5 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer text-center",
                              !isolate3DLevelOnly
                                ? "bg-sky-950/70 border-sky-500/80 text-sky-200"
                                : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                            )}
                            title="Mostra os demais níveis e paletes com transparência fraca (Raio-X)"
                          >
                            Com Transparência
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsolate3DLevelOnly(true)}
                            className={cn(
                              "px-2 py-1.5 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer text-center",
                              isolate3DLevelOnly
                                ? "bg-sky-950/70 border-sky-500/80 text-sky-200"
                                : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                            )}
                            title="Remove os paletes/níveis transparentes e mantém apenas o nível ativo + estrutura limpa"
                          >
                            Só Nível (Limpo)
                          </button>
                        </div>
                      </div>
                    )}

                    {print3DMode !== "none" && availableSkus.length > 0 && (
                      <div className="pt-0.5">
                        <select
                          value={highlightedSku}
                          onChange={(e) => setHighlightedSku(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500"
                          title="Destacar um código específico em 3D"
                        >
                          <option value="ALL">
                            3D: {print3DMode === "per_level_sku" ? "Isolar código de cada linha" : "Todos os códigos do nível"}
                          </option>
                          {availableSkus.map((sku) => (
                            <option key={sku} value={sku}>
                              Destacar SKU: {sku}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {layoutMode === "manifesto" && (
                  <button
                    type="button"
                    onClick={() => setCompactLayout((v) => !v)}
                    className={cn(
                      "w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer",
                      compactLayout
                        ? "bg-slate-800 border-slate-600 text-white font-semibold"
                        : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
                    )}
                  >
                    <span>Layout Compacto (2 Colunas)</span>
                    {compactLayout ? <CheckSquare size={15} /> : <Square size={15} />}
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
                    ? "w-full max-w-[1120px] min-h-[720px]"
                    : "w-full max-w-[840px] min-h-[1080px]"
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
