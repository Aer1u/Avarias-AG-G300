// =============================================================================
// NEXUS ERP — lib/estoqueWorkspaceLink.ts
// Serviço de vínculo entre a aba Estoque (G300) e os Sistemas dos Workspaces.
// Carrega todos os workspaces e seus respectivos sistemas/posições do Supabase
// e persiste o vínculo escolhido (Supabase + cache local).
// =============================================================================

"use client"

import { supabase } from "./supabase"
import { DEFAULT_WORKSPACE_UUID, toWorkspaceUuid } from "./workspaceUuid"
import { workspacesService, type WorkspaceMap } from "./workspacesService"
import { hydrateWorkspaceItemsFromSupabase } from "./workspaceItemsSync"
import { getLocalItems, type MapeamentoItem } from "./mapeamentosStorage"
import { getLinkedStructuresForSystem, type LinkedStructureEntry } from "./systemVisuals"
import { ensureDriveChannels } from "@/components/MapLibrary/spatialContainment"
import type { MapObject } from "@/components/MapLibrary/types"
import type {
  BusinessSystem,
  StockControlMode,
  StorageParticipantConfig,
} from "@/components/Systems/types"

const LINK_STORAGE_KEY = "nexus_g300_estoque_system_link_v1"
const LINK_DB_CODE = "__NEXUS_G300_ESTOQUE_LINK__"
const SYSTEMS_STORAGE_PREFIX = "nexus_balance_systems_v1"
export const ESTOQUE_LINK_UPDATED_EVENT = "nexus:estoque-link-updated"

const LEGACY_SEEDED_SYSTEM_IDS = new Set([
  "d8dd4876-f850-4cc5-83cc-992fd071d4ff",
  "46c2a877-8220-431b-adf6-b5c35b17f12b",
  "4b5fec5b-00d3-4ced-8f65-028e9e72622c",
  "c12db68d-94de-4102-89dc-18323837d2ef",
])

export interface EstoqueWorkspaceLink {
  workspaceId: string
  workspaceName: string
  systemId: string
  systemCode: string
  systemName: string
  systemColor: string
  systemIcon: string
  updatedAt: string
  updatedBy?: string | null
}

export interface WorkspaceSystemEntry {
  workspace: WorkspaceMap
  system: BusinessSystem
  linkedStructures: LinkedStructureEntry[]
  totalPositionsCount: number
  totalChannelsCount: number
  totalSlots: number
  occupiedSlots: number
  totalUnits: number
}

export interface WorkspaceWithSystemsGroup {
  workspace: WorkspaceMap
  objects: MapObject[]
  systems: WorkspaceSystemEntry[]
}

function parseWorkspaceObjects(mapData?: string): MapObject[] {
  if (!mapData) return []
  try {
    const parsed = JSON.parse(mapData)
    if (Array.isArray(parsed)) return parsed as MapObject[]
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.objects)) {
      return parsed.objects as MapObject[]
    }
  } catch {
    // ignore malformed mapData
  }
  return []
}

function getLocalSystemsFallback(workspaceId: string): BusinessSystem[] {
  if (typeof window === "undefined") return []
  try {
    const raw = localStorage.getItem(`${SYSTEMS_STORAGE_PREFIX}_${workspaceId}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as BusinessSystem[]) : []
  } catch {
    return []
  }
}

export function getLocalEstoqueWorkspaceLink(): EstoqueWorkspaceLink | null {
  if (typeof window === "undefined") return null
  try {
    const raw = localStorage.getItem(LINK_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<EstoqueWorkspaceLink>
    if (!parsed?.workspaceId || !parsed?.systemId) return null
    return {
      workspaceId: String(parsed.workspaceId),
      workspaceName: String(parsed.workspaceName || parsed.workspaceId),
      systemId: String(parsed.systemId),
      systemCode: String(parsed.systemCode || ""),
      systemName: String(parsed.systemName || ""),
      systemColor: String(parsed.systemColor || "#10b981"),
      systemIcon: String(parsed.systemIcon || "📦"),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
      updatedBy: parsed.updatedBy || null,
    }
  } catch {
    return null
  }
}

export async function fetchEstoqueWorkspaceLink(): Promise<EstoqueWorkspaceLink | null> {
  const local = getLocalEstoqueWorkspaceLink()
  try {
    const { data, error } = await supabase
      .from("business_systems")
      .select("description, responsible, updated_at")
      .eq("workspace_id", DEFAULT_WORKSPACE_UUID)
      .eq("code", LINK_DB_CODE)
      .maybeSingle()

    if (!error && data?.description) {
      const parsed = JSON.parse(String(data.description)) as Partial<EstoqueWorkspaceLink>
      if (parsed?.workspaceId && parsed?.systemId) {
        const synced: EstoqueWorkspaceLink = {
          workspaceId: String(parsed.workspaceId),
          workspaceName: String(parsed.workspaceName || parsed.workspaceId),
          systemId: String(parsed.systemId),
          systemCode: String(parsed.systemCode || ""),
          systemName: String(parsed.systemName || ""),
          systemColor: String(parsed.systemColor || "#10b981"),
          systemIcon: String(parsed.systemIcon || "📦"),
          updatedAt: String(parsed.updatedAt || data.updated_at || new Date().toISOString()),
          updatedBy: parsed.updatedBy ?? data.responsible ?? null,
        }
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(LINK_STORAGE_KEY, JSON.stringify(synced))
          } catch {
            // ignore storage errors
          }
        }
        return synced
      }
    }
  } catch {
    // fallback to local cache
  }
  return local
}

export async function saveEstoqueWorkspaceLink(
  link: EstoqueWorkspaceLink
): Promise<{ success: boolean; error?: string }> {
  const normalized: EstoqueWorkspaceLink = {
    ...link,
    updatedAt: link.updatedAt || new Date().toISOString(),
  }

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(LINK_STORAGE_KEY, JSON.stringify(normalized))
      window.dispatchEvent(new Event(ESTOQUE_LINK_UPDATED_EVENT))
    } catch {
      // ignore storage quota errors
    }
  }

  try {
    const { data: existing, error: selErr } = await supabase
      .from("business_systems")
      .select("id")
      .eq("workspace_id", DEFAULT_WORKSPACE_UUID)
      .eq("code", LINK_DB_CODE)
      .maybeSingle()

    if (selErr) {
      return { success: true, error: selErr.message }
    }

    const payload = {
      workspace_id: DEFAULT_WORKSPACE_UUID,
      code: LINK_DB_CODE,
      name: `Estoque Link: ${normalized.systemName || normalized.systemCode}`,
      description: JSON.stringify(normalized),
      color: normalized.systemColor || "#10b981",
      icon: normalized.systemIcon || "📦",
      default_control_mode: "livre",
      status: "ativo",
      responsible: normalized.updatedBy || null,
      updated_at: normalized.updatedAt,
    }

    if (existing?.id) {
      const { error: updErr } = await supabase
        .from("business_systems")
        .update(payload)
        .eq("id", existing.id)
      if (updErr) return { success: true, error: updErr.message }
    } else {
      const { error: insErr } = await supabase
        .from("business_systems")
        .insert(payload)
      if (insErr) return { success: true, error: insErr.message }
    }

    return { success: true }
  } catch (err: unknown) {
    return {
      success: true,
      error: err instanceof Error ? err.message : "Erro ao sincronizar vínculo.",
    }
  }
}

export async function clearEstoqueWorkspaceLink(): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(LINK_STORAGE_KEY)
      window.dispatchEvent(new Event(ESTOQUE_LINK_UPDATED_EVENT))
    } catch {
      // ignore
    }
  }
  try {
    await supabase
      .from("business_systems")
      .delete()
      .eq("workspace_id", DEFAULT_WORKSPACE_UUID)
      .eq("code", LINK_DB_CODE)
  } catch {
    // ignore
  }
}

interface RawSystemRow {
  id: string
  workspace_id?: string | null
  code: string
  name: string
  description?: string | null
  color?: string | null
  icon?: string | null
  status?: string | null
  default_control_mode?: string | null
  origin_storage_id?: string | null
  origin_storage_label?: string | null
  responsible?: string | null
  created_at: string
  updated_at: string
}

interface RawParticipantRow {
  system_id: string
  storage_object_id: string
  storage_object_label: string
  storage_type: string
  role: StorageParticipantConfig["role"]
  stock_control_mode?: string | null
  allow_inbound?: boolean | null
  allow_outbound?: boolean | null
  allow_return_to_origin?: boolean | null
  configured_at?: string | null
}

function buildSystemEntry(
  workspace: WorkspaceMap,
  system: BusinessSystem,
  objects: MapObject[],
  allItems: MapeamentoItem[]
): WorkspaceSystemEntry {
  const linkedStructures = getLinkedStructuresForSystem(system, objects, allItems)
  let totalSlots = 0
  let totalChannelsCount = 0
  let occupiedSlots = 0
  let totalUnits = 0

  linkedStructures.forEach((entry) => {
    totalUnits += entry.totalUnits
    occupiedSlots += entry.occupiedSlots
    if (entry.isDrive && entry.object) {
      const channels = ensureDriveChannels(entry.object)
      const activeChannels =
        entry.linkedChannels.length > 0 ? entry.linkedChannels : channels
      totalChannelsCount += activeChannels.length
      if (entry.linkedChannels.length > 0) {
        entry.linkedChannels.forEach((ch) => {
          totalSlots += Math.max(1, ch.levels) * Math.max(1, ch.depth)
        })
      } else {
        channels.forEach((ch) => {
          totalSlots += Math.max(1, Number(ch.levels) || 4) * Math.max(1, Number(ch.depth) || 4)
        })
      }
    }
  })

  return {
    workspace,
    system,
    linkedStructures,
    totalPositionsCount: linkedStructures.length,
    totalChannelsCount,
    totalSlots,
    occupiedSlots,
    totalUnits,
  }
}

export async function fetchWorkspacesWithSystems(): Promise<WorkspaceWithSystemsGroup[]> {
  const workspaces = await workspacesService.syncFromSupabase()
  const activeWorkspaces = workspaces.filter((ws) => ws.status !== "archived")
  const targetList = activeWorkspaces.length > 0 ? activeWorkspaces : workspaces

  const wsUuidToWs = new Map<string, WorkspaceMap>()
  targetList.forEach((ws) => {
    wsUuidToWs.set(toWorkspaceUuid(ws.id), ws)
  })

  // Hidrata itens de todos os workspaces em paralelo (melhor esforço)
  await Promise.all(
    targetList.map((ws) => hydrateWorkspaceItemsFromSupabase(ws.id).catch(() => {}))
  )

  const allItems = getLocalItems()
  const systemsByWsId = new Map<string, BusinessSystem[]>()

  try {
    const { data: sysRows, error: sysErr } = await supabase
      .from("business_systems")
      .select("*")
      .order("created_at", { ascending: true })

    if (!sysErr && Array.isArray(sysRows)) {
      const validRows = (sysRows as RawSystemRow[]).filter(
        (row) =>
          !LEGACY_SEEDED_SYSTEM_IDS.has(row.id) &&
          !String(row.code || "").startsWith("__NEXUS_")
      )

      const sysIds = validRows.map((r) => r.id)
      let participants: RawParticipantRow[] = []
      if (sysIds.length > 0) {
        const { data: partData } = await supabase
          .from("system_storage_participants")
          .select("*")
          .in("system_id", sysIds)
        participants = (partData as RawParticipantRow[] | null) || []
      }

      const partBySystem = new Map<string, RawParticipantRow[]>()
      participants.forEach((p) => {
        if (!partBySystem.has(p.system_id)) partBySystem.set(p.system_id, [])
        partBySystem.get(p.system_id)!.push(p)
      })

      validRows.forEach((row) => {
        const matchedWs = row.workspace_id ? wsUuidToWs.get(row.workspace_id) : undefined
        if (!matchedWs) return

        const isOpen =
          row.origin_storage_id === "__OPEN_SYSTEM__" ||
          row.default_control_mode === "livre"

        const sys: BusinessSystem = {
          id: row.id,
          code: row.code,
          name: row.name,
          description: row.description || "",
          color: row.color || "#3b82f6",
          icon: row.icon || "📦",
          systemStyle: isOpen ? "aberto" : "completo",
          status: (row.status as BusinessSystem["status"]) || "ativo",
          defaultControlMode: isOpen
            ? "livre"
            : ((row.default_control_mode as StockControlMode) || "vinculado_saldo"),
          originStorageId: isOpen ? "" : row.origin_storage_id || "",
          originStorageLabel: isOpen ? "" : row.origin_storage_label || "",
          responsible: row.responsible || "",
          workspaceId: matchedWs.id,
          participants: (partBySystem.get(row.id) || []).map((p) => ({
            storageObjectId: p.storage_object_id,
            storageObjectLabel: p.storage_object_label,
            storageType: p.storage_type,
            role: p.role,
            stockControlMode: isOpen
              ? "livre"
              : ((p.stock_control_mode as StockControlMode) || "vinculado_saldo"),
            permissions: {
              allowInbound: p.allow_inbound ?? true,
              allowOutbound: p.allow_outbound ?? true,
              allowReturnToOrigin: p.allow_return_to_origin ?? true,
            },
            configuredAt: p.configured_at || row.created_at,
          })),
          allowedMovementTypes: ["entrada", "transferencia", "baixa"],
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }

        const list = systemsByWsId.get(matchedWs.id) || []
        list.push(sys)
        systemsByWsId.set(matchedWs.id, list)
      })
    }
  } catch {
    // fallback below
  }

  return targetList.map((ws) => {
    const objects = parseWorkspaceObjects(ws.mapData)
    const dbSystems = systemsByWsId.get(ws.id)
    const wsSystems =
      dbSystems && dbSystems.length > 0 ? dbSystems : getLocalSystemsFallback(ws.id)

    return {
      workspace: ws,
      objects,
      systems: wsSystems.map((sys) => buildSystemEntry(ws, sys, objects, allItems)),
    }
  })
}

export interface SystemSkuStockItem {
  sku: string
  description: string
  quantity: number
  positionsCount: number
}

export interface SystemSkuStockSummary {
  bySku: Record<string, number>
  items: SystemSkuStockItem[]
  totalUnits: number
}

function normalizeEstoqueSku(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

export function computeSystemSkuStockSummary(
  systemId: string,
  allItems?: MapeamentoItem[]
): SystemSkuStockSummary {
  if (!systemId) {
    return { bySku: {}, items: [], totalUnits: 0 }
  }
  const items = allItems ?? getLocalItems()
  const prefix = `sys_${systemId}_`

  const map = new Map<
    string,
    { sku: string; description: string; rawQty: number; slotKeys: Set<string> }
  >()

  items.forEach((it) => {
    if (typeof it.mapeamentoId !== "string" || !it.mapeamentoId.startsWith(prefix)) return
    const qty = Number(it.quantidade) || 0
    if (qty <= 0) return
    const sku = normalizeEstoqueSku(it.sku)
    if (!sku || sku === "-" || sku === "NAN") return

    const existing = map.get(sku)
    const slotKey = `${it.mapeamentoId}::${it.posicao || ""}::${it.nivel ?? ""}::${it.profundidade ?? ""}`
    const desc = String(it.descricao || "").trim()

    if (existing) {
      existing.rawQty += qty
      existing.slotKeys.add(slotKey)
      if (!existing.description && desc) existing.description = desc
    } else {
      map.set(sku, {
        sku,
        description: desc,
        rawQty: qty,
        slotKeys: new Set([slotKey]),
      })
    }
  })

  const bySku: Record<string, number> = {}
  const summaryItems: SystemSkuStockItem[] = []
  let totalUnits = 0

  map.forEach((entry) => {
    const qty = Math.round(entry.rawQty)
    if (qty <= 0) return
    bySku[entry.sku] = qty
    totalUnits += qty
    summaryItems.push({
      sku: entry.sku,
      description: entry.description,
      quantity: qty,
      positionsCount: entry.slotKeys.size,
    })
  })

  summaryItems.sort((a, b) => b.quantity - a.quantity || a.sku.localeCompare(b.sku))

  return {
    bySku,
    items: summaryItems,
    totalUnits,
  }
}

export async function fetchLinkedSystemSkuStockSummary(): Promise<{
  link: EstoqueWorkspaceLink | null
  summary: SystemSkuStockSummary
}> {
  const link = await fetchEstoqueWorkspaceLink()
  if (!link?.systemId) {
    return { link: null, summary: { bySku: {}, items: [], totalUnits: 0 } }
  }

  try {
    if (link.workspaceId) {
      await hydrateWorkspaceItemsFromSupabase(link.workspaceId)
    }
  } catch {
    // fallback to cached local items
  }

  const summary = computeSystemSkuStockSummary(link.systemId)
  return { link, summary }
}

