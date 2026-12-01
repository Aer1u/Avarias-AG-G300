// =============================================================================
// NEXUS ERP — lib / workspaceExcelExport.ts
// Exportação Excel (.xlsx) do Mapeamento do Workspace (Estilo G300)
// • Aba 1: Mapeamento Detalhado (Estrutura, Canal, Nível, Prof., Palete, SKU, Qtd)
// • Aba 2: Resumo por SKU (+ Saldo Origem Chão quando vinculado a sistema)
// • Aba 3: Posições e Canais (Capacidade, Ocupação %, Total UN, Status)
// =============================================================================

import * as XLSX from "xlsx"
import type { MapObject } from "@/components/MapLibrary/types"
import type { DimensionConfig, StorageChannel } from "@/components/MapLibrary/dimensionsTypes"
import type { BusinessSystem } from "@/components/Systems/types"
import {
  DEFAULT_G300_LEVELS_CONFIG,
  DEFAULT_G300_DEPTH_CONFIG,
  generateDimensionItems,
} from "@/components/MapLibrary/dimensionManager"
import { ensureDriveChannels } from "@/components/MapLibrary/spatialContainment"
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
} from "@/components/Systems/systemBalanceService"
import { extractRowClassificacao } from "@/lib/mapeamentoUtils"
import { supabase } from "@/lib/supabase"

export interface ExportableChannelEntry {
  entryKey: string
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

export interface ExportableSkuSummaryRow {
  sku: string
  descricao: string
  totalUnits: number
  palletCount: number
  positionsCount: number
  originBalance: number | null
  locations: string[]
}

const EXPORTABLE_STORAGE_TYPES = new Set([
  "drive_in",
  "drive_through",
  "pallet_rack",
  "compartment",
])

function getStorageDisplayName(obj: MapObject): string {
  return String(obj.props?.label || obj.label || obj.props?.code || obj.id).trim()
}

function getDriveTechnicalName(obj: MapObject): string {
  return String(
    obj.props?.code ||
      obj.props?.identifier ||
      obj.props?.label ||
      obj.label ||
      obj.id
  ).trim()
}

function formatDriveChannelConcat(
  obj: MapObject,
  channel: StorageChannel | null,
  fallbackChannelTitle?: string
): string {
  const techName = getDriveTechnicalName(obj)
  if (!channel) return techName
  const rawChanName = String(channel.name || channel.code || "").trim()
  const fallback = String(fallbackChannelTitle || "").trim()
  const chanName = rawChanName || (fallback && fallback !== techName ? fallback : "")
  if (!chanName || chanName.toUpperCase() === techName.toUpperCase()) {
    return techName
  }
  return `${techName} - ${chanName}`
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

function computeColWidths(rows: Record<string, unknown>[]): XLSX.ColInfo[] {
  if (rows.length === 0) return []
  const keys = Object.keys(rows[0])
  return keys.map((key) => {
    let maxLen = key.length
    for (const row of rows) {
      const val = row[key]
      const len = val !== null && val !== undefined ? String(val).length : 0
      if (len > maxLen) maxLen = len
    }
    return { wch: Math.min(Math.max(maxLen + 3, 10), 56) }
  })
}

export function downloadWorkspaceExcelFromEntries({
  workspaceName,
  entries,
  skuSummaryRows,
  skuDescMap = {},
  totalUnits,
  totalPallets,
  totalOrigin,
  hasControlledOrigin,
}: {
  workspaceName?: string
  entries: ExportableChannelEntry[]
  skuSummaryRows: ExportableSkuSummaryRow[]
  skuDescMap?: Record<string, string>
  totalUnits: number
  totalPallets: number
  totalOrigin: number
  hasControlledOrigin: boolean
}): boolean {
  if (entries.length === 0) return false

  const resolveDesc = (sku: string, rawDesc?: string): string => {
    const clean = String(rawDesc || "").trim()
    if (clean && clean !== "-" && clean.toUpperCase() !== sku.toUpperCase()) return clean
    return skuDescMap[normalizeSku(sku)] || "-"
  }

  // ── Aba 1: Mapeamento Detalhado (por item / palete / nível / profundidade) ──
  const detailedRows: Record<string, string | number>[] = []
  const locationsBySku = new Map<string, Set<string>>()

  entries.forEach((entry) => {
    const sysLabel = entry.system ? `${entry.system.code} — ${entry.system.name}` : "Livre"
    const statusCanal = entry.isBlocked ? "Bloqueado" : "Liberado"
    const driveTechName = getDriveTechnicalName(entry.object)
    const canalNome = entry.isCompartment
      ? "-"
      : entry.channel?.name || entry.channelTitle
    const canalCodigo = entry.channel?.code || "-"
    const driveCanalConcat = formatDriveChannelConcat(
      entry.object,
      entry.channel,
      entry.channelTitle
    )

    if (entry.items.length === 0) {
      detailedRows.push({
        "Posição (Drive + Canal)": driveCanalConcat,
        "Código Técnico Drive": driveTechName,
        Estrutura: entry.objectDisplayName,
        Canal: canalNome,
        "Código Canal": canalCodigo,
        Tipo: entry.isCompartment ? "Espaço Aberto" : "Drive / Porta-Paletes",
        Sistema: sysLabel,
        "Status Canal": statusCanal,
        Nível: entry.isCompartment ? "-" : `1..${entry.levels}`,
        Profundidade: entry.isCompartment ? "-" : `1..${entry.depths}`,
        "ID Palete / MIX": "-",
        SKU: "-",
        Descrição: "(Posição / Canal Vazio)",
        "Quantidade (UN)": 0,
        "Ocupação Canal": `${entry.occupiedSlotsCount}/${entry.capacity}`,
        Classificação: "-",
        Avaria: "-",
        Observação: "-",
      })
      return
    }

    const sortedItems = [...entry.items].sort((a, b) => {
      const lvlDiff = (Number(a.nivel) || 0) - (Number(b.nivel) || 0)
      if (lvlDiff !== 0) return lvlDiff
      const profDiff = (Number(a.profundidade) || 0) - (Number(b.profundidade) || 0)
      if (profDiff !== 0) return profDiff
      return String(a.sku || "").localeCompare(String(b.sku || ""))
    })

    sortedItems.forEach((it) => {
      const sku = normalizeSku(it.sku) || "SEM SKU"
      const lvlNum = Math.max(1, Number(it.nivel) || 1)
      const profNum = Math.max(1, Number(it.profundidade) || 1)
      const lvlLabel = entry.isCompartment ? "-" : entry.levelLabels[lvlNum - 1] || String(lvlNum)
      const profLabel = entry.isCompartment ? "-" : entry.depthLabels[profNum - 1] || String(profNum)
      const classif = extractRowClassificacao(it.customValues) || "Não definido"
      const isAvaria =
        it.customValues?.isAvaria === true || it.customValues?.isAvaria === "true"
      const tipoAvaria =
        typeof it.customValues?.tipoAvaria === "string" ? it.customValues.tipoAvaria : ""
      const obs =
        typeof it.customValues?.observacao === "string" ? it.customValues.observacao : "-"

      if (sku !== "SEM SKU" && (Number(it.quantidade) || 0) > 0) {
        if (!locationsBySku.has(sku)) locationsBySku.set(sku, new Set<string>())
        locationsBySku
          .get(sku)!
          .add(
            entry.isCompartment
              ? driveCanalConcat
              : `${driveCanalConcat} (N${lvlLabel}/P${profLabel})`
          )
      }

      detailedRows.push({
        "Posição (Drive + Canal)": driveCanalConcat,
        "Código Técnico Drive": driveTechName,
        Estrutura: entry.objectDisplayName,
        Canal: canalNome,
        "Código Canal": canalCodigo,
        Tipo: entry.isCompartment ? "Espaço Aberto" : "Drive / Porta-Paletes",
        Sistema: sysLabel,
        "Status Canal": statusCanal,
        Nível: entry.isCompartment ? "-" : `N${lvlLabel}`,
        Profundidade: entry.isCompartment ? "-" : `P${profLabel}`,
        "ID Palete / MIX": it.idPalete || "-",
        SKU: sku,
        Descrição: resolveDesc(sku, it.descricao),
        "Quantidade (UN)": Number(it.quantidade) || 0,
        "Ocupação Canal": `${entry.occupiedSlotsCount}/${entry.capacity}`,
        Classificação: classif,
        Avaria: isAvaria ? tipoAvaria || "Sim" : "Não",
        Observação: obs || "-",
      })
    })
  })

  // ── Aba 2: Resumo Consolidado por SKU ──
  const skuRows: Record<string, string | number>[] = skuSummaryRows.map((row) => {
    const concatLocs = locationsBySku.get(normalizeSku(row.sku))
    const enderecos =
      concatLocs && concatLocs.size > 0
        ? Array.from(concatLocs).sort()
        : row.locations

    const base: Record<string, string | number> = {
      SKU: row.sku,
      Descrição: row.descricao || "-",
      "Total Mapeado (UN)": row.totalUnits,
      Paletes: row.palletCount,
      "Posições / Canais": row.positionsCount,
    }
    if (hasControlledOrigin) {
      const originQty = row.originBalance ?? 0
      base["Saldo Origem / Chão (UN)"] = originQty
      base["Saldo Total Sistema (UN)"] = row.totalUnits + originQty
    }
    base["Endereços"] = enderecos.join(", ")
    return base
  })

  if (skuRows.length > 0) {
    const totalRow: Record<string, string | number> = {
      SKU: "TOTAL GERAL",
      Descrição: `${skuSummaryRows.length} SKU(s) distinto(s)`,
      "Total Mapeado (UN)": totalUnits,
      Paletes: totalPallets,
      "Posições / Canais": entries.length,
    }
    if (hasControlledOrigin) {
      totalRow["Saldo Origem / Chão (UN)"] = totalOrigin
      totalRow["Saldo Total Sistema (UN)"] = totalUnits + totalOrigin
    }
    totalRow["Endereços"] = "-"
    skuRows.push(totalRow)
  }

  // ── Aba 3: Posições e Canais (Visão Estrutural / Ocupação) ──
  const positionRows: Record<string, string | number>[] = entries.map((entry) => {
    const distinctSkus = new Set(
      entry.items.map((it) => normalizeSku(it.sku)).filter(Boolean)
    ).size
    const occPct =
      entry.capacity > 0
        ? Math.round((entry.occupiedSlotsCount / entry.capacity) * 100)
        : 0
    const driveTechName = getDriveTechnicalName(entry.object)
    const driveCanalConcat = formatDriveChannelConcat(
      entry.object,
      entry.channel,
      entry.channelTitle
    )

    return {
      "Posição (Drive + Canal)": driveCanalConcat,
      "Código Técnico Drive": driveTechName,
      Estrutura: entry.objectDisplayName,
      Canal: entry.isCompartment ? "-" : entry.channel?.name || entry.channelTitle,
      "Código Canal": entry.channel?.code || "-",
      Tipo: entry.isCompartment ? "Espaço Aberto" : "Drive / Porta-Paletes",
      Sistema: entry.system ? `${entry.system.code} — ${entry.system.name}` : "Livre",
      Status: entry.isBlocked ? "Bloqueado" : "Liberado",
      Níveis: entry.isCompartment ? 0 : entry.levels,
      Profundidades: entry.isCompartment ? 0 : entry.depths,
      Capacidade: entry.capacity,
      "Slots Ocupados": entry.occupiedSlotsCount,
      "Ocupação (%)": entry.capacity > 0 ? `${occPct}%` : "-",
      "Total Peças (UN)": entry.totalUnits,
      "SKUs Distintos": distinctSkus,
    }
  })

  const wb = XLSX.utils.book_new()

  const wsDet = XLSX.utils.json_to_sheet(detailedRows)
  wsDet["!cols"] = computeColWidths(detailedRows)
  XLSX.utils.book_append_sheet(wb, wsDet, "Mapeamento_Detalhado")

  if (skuRows.length > 0) {
    const wsSku = XLSX.utils.json_to_sheet(skuRows)
    wsSku["!cols"] = computeColWidths(skuRows)
    XLSX.utils.book_append_sheet(wb, wsSku, "Resumo_por_SKU")
  }

  const wsPos = XLSX.utils.json_to_sheet(positionRows)
  wsPos["!cols"] = computeColWidths(positionRows)
  XLSX.utils.book_append_sheet(wb, wsPos, "Posicoes_e_Canais")

  const stamp = new Date().toLocaleDateString("pt-BR").replace(/\//g, "-")
  const safeWs = (workspaceName || "workspace")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "workspace"

  XLSX.writeFile(wb, `mapeamento_${safeWs}_${stamp}.xlsx`)
  return true
}

/**
 * Exportação direta completa ou filtrada (chamada direto da Toolbar / Seleção)
 */
export async function exportWorkspaceToExcel({
  objects,
  systems,
  workspaceId,
  workspaceName,
  levelsConfig = DEFAULT_G300_LEVELS_CONFIG,
  depthConfig = DEFAULT_G300_DEPTH_CONFIG,
  initialObjectIds,
  initialChannelId,
  initialSystemId,
  onlyOccupied = false,
}: {
  objects: MapObject[]
  systems: BusinessSystem[]
  workspaceId?: string
  workspaceName?: string
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
  initialObjectIds?: string[]
  initialChannelId?: string | null
  initialSystemId?: string | null
  onlyOccupied?: boolean
}): Promise<boolean> {
  if (workspaceId) {
    await hydrateWorkspaceItemsFromSupabase(workspaceId)
  }

  const balanceSnapshots: Record<string, SystemBalanceSnapshot> = {}
  await Promise.all(
    systems.map(async (sys) => {
      try {
        const res = await fetchAndSyncSystemBalances(sys)
        balanceSnapshots[sys.id] = res.snapshot
      } catch {
        balanceSnapshots[sys.id] = getSystemBalanceSnapshot(sys)
      }
    })
  )

  const allItems = getLocalItems()
  const skusToLookup = new Set<string>()
  allItems.forEach((it) => {
    const sku = normalizeSku(it.sku)
    if (!sku) return
    const d = String(it.descricao || "").trim()
    if (!d || d === "-" || d.toUpperCase() === sku) {
      skusToLookup.add(sku)
    }
  })

  const skuDescMap: Record<string, string> = {}
  if (skusToLookup.size > 0) {
    const skuList = Array.from(skusToLookup)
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
          if (c && desc) skuDescMap[c] = desc
        })
      }
    }
  }

  const storageObjects = objects.filter((o) => EXPORTABLE_STORAGE_TYPES.has(o.type))
  const scopedObjects =
    initialObjectIds && initialObjectIds.length > 0
      ? storageObjects.filter((o) => initialObjectIds.includes(o.id))
      : storageObjects

  const entries: ExportableChannelEntry[] = []

  scopedObjects.forEach((obj) => {
    const objDisplayName = getStorageDisplayName(obj)

    if (obj.type === "compartment") {
      const compSys = resolveSystemForObject(obj, systems)
      if (initialSystemId && compSys?.id !== initialSystemId) return
      const objItems = allItems.filter((it) => {
        if (!isItemBelongingToObject(it, obj.id)) return false
        if ((Number(it.quantidade) || 0) <= 0) return false
        const parsed = parsePositionKeyParts(it.mapeamentoId, workspaceId)
        if (compSys) return parsed.kind === "sys" && parsed.systemId === compSys.id
        return parsed.kind === "ws" || parsed.kind === "comp"
      })
      const totalUnits = objItems.reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0)
      if (onlyOccupied && totalUnits <= 0 && objItems.length === 0) return
      const palletCount = countPalletsInItems(objItems, true)

      entries.push({
        entryKey: `${obj.id}::COMP`,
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
      if (initialSystemId && chanSys?.id !== initialSystemId) return

      const chanObjItems = allItems.filter((it) => {
        if (!isItemBelongingToObject(it, obj.id)) return false
        if ((Number(it.quantidade) || 0) <= 0) return false
        const parsed = parsePositionKeyParts(it.mapeamentoId, workspaceId)
        if (chanSys) return parsed.kind === "sys" && parsed.systemId === chanSys.id
        return parsed.kind === "ws" || parsed.kind === "comp"
      })
      const chanItems = filterItemsForDriveChannel(
        chanObjItems,
        chan,
        channels,
        objDisplayName
      )
      const totalUnits = chanItems.reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0)
      if (onlyOccupied && totalUnits <= 0 && chanItems.length === 0) return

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

      const chanId = chan.id || chan.code || `lane_${idx + 1}`
      const channelTitle =
        channels.length > 1
          ? `${objDisplayName} · ${chan.name || chan.code || `Canal ${idx + 1}`}`
          : chan.name && chan.name !== "Canal 1" && chan.name !== objDisplayName
          ? `${objDisplayName} · ${chan.name}`
          : objDisplayName

      entries.push({
        entryKey: `${obj.id}::${chanId}`,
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

  entries.sort((a, b) => a.channelTitle.localeCompare(b.channelTitle, "pt-BR", { numeric: true }))

  let totalUnits = 0
  let totalPallets = 0
  const relatedSystemsMap = new Map<string, BusinessSystem>()
  entries.forEach((entry) => {
    totalUnits += entry.totalUnits
    totalPallets += entry.palletCount
    if (entry.system) relatedSystemsMap.set(entry.system.id, entry.system)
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

  const skuMap = new Map<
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

  entries.forEach((entry) => {
    entry.items.forEach((it) => {
      const sku = normalizeSku(it.sku)
      const qty = Number(it.quantidade) || 0
      if (!sku || qty <= 0) return

      let row = skuMap.get(sku)
      if (!row) {
        row = {
          sku,
          descricao: "",
          totalUnits: 0,
          pallets: new Set<string>(),
          positions: new Set<string>(),
          locations: new Set<string>(),
        }
        skuMap.set(sku, row)
      }

      const localDesc = String(it.descricao || "").trim()
      const resolvedDesc =
        (localDesc && localDesc !== "-" && localDesc.toUpperCase() !== sku ? localDesc : "") ||
        skuDescMap[sku] ||
        ""
      if (!row.descricao && resolvedDesc) row.descricao = resolvedDesc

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

  const skuSummaryRows: ExportableSkuSummaryRow[] = Array.from(skuMap.values())
    .map((r) => ({
      sku: r.sku,
      descricao: r.descricao || "-",
      totalUnits: r.totalUnits,
      palletCount: r.pallets.size,
      positionsCount: r.positions.size,
      originBalance: hasControlledOrigin ? originBySku.get(r.sku) ?? 0 : null,
      locations: Array.from(r.locations).sort(),
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku))

  return downloadWorkspaceExcelFromEntries({
    workspaceName,
    entries,
    skuSummaryRows,
    skuDescMap,
    totalUnits,
    totalPallets,
    totalOrigin,
    hasControlledOrigin,
  })
}
