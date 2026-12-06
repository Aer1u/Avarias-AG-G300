"use client"

// =============================================================================
// NEXUS ERP — lib/wmsRepository.ts
// Camada Relacional WMS G300 (Objetos, Posições Globais, Paletes, Ocupações e
// Movimentações) + Higienização Estrutural do JSON Visual.
//
// GARANTIAS ARQUITETURAIS:
// 1. O JSON de layout nunca armazena `occupiedPositions`, `occupancy` ou estoque.
// 2. Cada objeto e cada canal possuem códigos e IDs únicos dentro do galpão.
// 3. A ocupação exibida no 2D/3D/Sidebar/Relatórios deriva exclusivamente das
//    ocupações ativas (`wms_ocupacoes.ativa = true` / itens operacionais reais).
// 4. Modo dual seguro: opera sobre as tabelas `wms_*` no Supabase assim que a
//    migration SQL for aplicada e mantém fallback seguro sem quebra caso ainda
//    não tenham sido criadas.
// =============================================================================

import { supabase } from "./supabase"
import { toWorkspaceUuid } from "./workspaceUuid"
import { getLocalItems, saveLocalItems, type MapeamentoItem } from "./mapeamentosStorage"
import type { MapObject } from "@/components/MapLibrary/types"
import type { DimensionConfig, StorageChannel } from "@/components/MapLibrary/dimensionsTypes"
import { ensureDriveChannels } from "@/components/MapLibrary/spatialContainment"

export interface WmsGalpaoRow {
  id_galpao: string
  workspace_key: string
  codigo: string
  nome: string
  descricao: string | null
  status: string
  largura_m: number | null
  comprimento_m: number | null
  altura_m: number | null
  escala_ppm: number
  owner_email: string | null
  configuracoes_visuais: Record<string, unknown>
  ativo: boolean
  criado_em: string
  atualizado_em: string
}

export interface WmsObjetoRow {
  id_objeto: string
  legacy_object_id: string
  id_galpao: string
  tipo: string
  categoria: string
  nome: string
  codigo: string | null
  quantidade_canais: number
  quantidade_niveis: number
  profundidade: number
  capacidade_nominal: number
  pos_x: number
  pos_y: number
  pos_z: number
  largura: number
  altura: number
  comprimento: number
  rotacao: number
  escala_ppm: number
  pallet_model: string | null
  bloco: string | null
  lado: string | null
  rua_nome: string | null
  eh_rascunho_teste: boolean
  ativo: boolean
  configuracoes_json: Record<string, unknown>
  data_criacao: string
  data_atualizacao: string
}

export interface WmsPosicaoRow {
  id_posicao: string
  id_galpao: string
  id_objeto: string
  canal: string
  canal_ordem: number
  canal_nome: string | null
  nivel: number
  profundidade: string
  profundidade_ordem: number
  endereco: string
  permite_multi_ocupacao: boolean
  status_estrutura: "disponivel" | "bloqueada" | "manutencao"
  data_criacao: string
  data_atualizacao: string
}

export interface WmsOcupacaoAtualRow {
  id_ocupacao: string
  id_galpao: string
  galpao_codigo: string
  workspace_key: string
  id_posicao: string
  endereco: string
  canal: string
  canal_ordem: number
  canal_nome: string | null
  nivel: number
  profundidade: string
  profundidade_ordem: number
  status_estrutura: string
  id_objeto: string
  legacy_object_id: string
  objeto_codigo: string | null
  objeto_nome: string
  objeto_tipo: string
  id_palete: string
  codigo_palete: string
  system_id: string | null
  material: string
  descricao: string | null
  lote: string | null
  quantidade: number
  unidade_medida: string
  palete_status: string
  dados_operacionais: Record<string, unknown> | null
  data_entrada: string
}

export interface WmsMovimentacaoRow {
  id_movimentacao: string
  id_galpao: string
  id_palete: string
  id_posicao_origem: string | null
  id_posicao_destino: string | null
  tipo_movimentacao: "entrada" | "transferencia" | "saida" | "ajuste" | "estorno"
  quantidade: number
  usuario_responsavel: string | null
  documento_referencia: string | null
  observacao: string | null
  data_hora: string
}

const CANONICAL_G300_CODES: Record<string, string> = {
  "8ea0208d-2912-48ac-916f-c09ab1c4567a": "G300-PISO",
  "drive_G300004G0301": "G300-B1GP",
  "5a953615-a4aa-4561-abb5-49198b0cf0fd": "G300-B1GI",
  "472763fd-7948-4e07-a820-aefce1821b40": "G300-B2GP",
  "aa1ff9ff-8093-464d-a796-20da70063de4": "G300-B2GI",
  "7cc9397f-305c-4c4d-9a95-e9971e819990": "G300-B3GP",
  "b072b253-4d1f-48fe-97d7-2688514578d4": "G300-B1G-COPIA",
}

// Cache da disponibilidade das tabelas wms_* no Supabase
let relationalSchemaAvailable: boolean | null = null
let lastSchemaCheckAt = 0
const SCHEMA_CHECK_TTL_MS = 60_000

// Cache em memória de posições e objetos relacionais por workspace
const positionsCacheByWs = new Map<string, WmsPosicaoRow[]>()
const objectsCacheByWs = new Map<string, WmsObjetoRow[]>()

export function resetWmsSchemaAvailabilityCache(): void {
  relationalSchemaAvailable = null
  lastSchemaCheckAt = 0
}

export async function isRelationalWmsAvailable(): Promise<boolean> {
  const now = Date.now()
  if (relationalSchemaAvailable !== null && now - lastSchemaCheckAt < SCHEMA_CHECK_TTL_MS) {
    return relationalSchemaAvailable
  }

  try {
    const { error } = await supabase
      .from("wms_galpoes")
      .select("id_galpao", { head: true, count: "exact" })
      .limit(1)

    lastSchemaCheckAt = now
    if (!error) {
      relationalSchemaAvailable = true
      return true
    }

    const msg = String(error.message || "").toLowerCase()
    const code = String((error as { code?: string }).code || "")
    if (code === "PGRST205" || msg.includes("could not find the table") || msg.includes("does not exist")) {
      relationalSchemaAvailable = false
      return false
    }

    relationalSchemaAvailable = false
    return false
  } catch {
    relationalSchemaAvailable = false
    lastSchemaCheckAt = now
    return false
  }
}

/**
 * Gera um código técnico único para qualquer novo objeto ou duplicação,
 * garantindo que dois objetos ativos no mesmo mapa nunca compartilhem o mesmo `props.code`.
 */
export function generateUniqueObjectCode(
  baseCode: string,
  existingObjects: MapObject[],
  excludeObjectId?: string
): string {
  const cleanBase = String(baseCode || "OBJ")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9_-]/g, "") || "OBJ"

  const used = new Set<string>()
  existingObjects.forEach((o) => {
    if (excludeObjectId && o.id === excludeObjectId) return
    const c = String(o.props?.code || "").trim().toUpperCase()
    if (c) used.add(c)
  })

  if (!used.has(cleanBase)) return cleanBase

  let seq = 2
  while (used.has(`${cleanBase}-${seq}`)) {
    seq++
  }
  return `${cleanBase}-${seq}`
}

/**
 * Higieniza todos os objetos do mapa para garantir:
 * 1. Códigos únicos por estrutura (eliminando duplicações legadas como G300001G/G300002G).
 * 2. Canais com IDs e códigos únicos vinculados ao código do objeto pai.
 * 3. Remoção total de `occupancy`, `currentOccupancy` e `occupiedPositions` do JSON.
 */
export function sanitizeWorkspaceObjects(
  rawObjects: MapObject[],
  workspaceId?: string
): MapObject[] {
  const usedCodes = new Set<string>()
  const isCanonicalG300Scope = !workspaceId || workspaceId === "ws_demo_g300"

  return rawObjects.map((obj) => {
    const rawProps = { ...(obj.props || {}) }
    delete rawProps.currentOccupancy

    // Resolve código canônico conhecido (apenas no G300 oficial) ou garante unicidade
    let candidateCode =
      (isCanonicalG300Scope ? CANONICAL_G300_CODES[obj.id] : undefined) ||
      String(rawProps.code || obj.label || obj.id.slice(0, 8)).trim()

    if (!candidateCode) {
      candidateCode = obj.id.slice(0, 10).toUpperCase()
    }

    let uniqueCode = candidateCode
    let suffix = 2
    while (usedCodes.has(uniqueCode.toUpperCase())) {
      uniqueCode = `${candidateCode}-${suffix}`
      suffix++
    }
    usedCodes.add(uniqueCode.toUpperCase())
    rawProps.code = uniqueCode

    // Corrige lado conhecido inconsistente do BLOCO 2G IMPAR (apenas G300 oficial)
    if (isCanonicalG300Scope && obj.id === "aa1ff9ff-8093-464d-a796-20da70063de4" && rawProps.lado === "PAR") {
      rawProps.lado = "IMPAR"
    }

    const sanitizedObj: MapObject = {
      ...obj,
      props: rawProps,
    }

    if (
      sanitizedObj.type === "drive_in" ||
      sanitizedObj.type === "drive_through" ||
      Array.isArray(rawProps.channels)
    ) {
      const cleanChannels: StorageChannel[] = ensureDriveChannels(sanitizedObj).map((ch) => ({
        id: `chan_${sanitizedObj.id}_${ch.laneIndex}`,
        code: `${uniqueCode}-C${String(ch.laneIndex).padStart(2, "0")}`,
        name: ch.name || `Canal ${ch.laneIndex}`,
        driveId: sanitizedObj.id,
        moduleId: ch.moduleId,
        laneIndex: ch.laneIndex,
        levels: ch.levels,
        depth: ch.depth,
        capacity: ch.levels * ch.depth,
        occupancy: 0,
        status: ch.status || "operacional",
        palletModelId: ch.palletModelId,
        stockControlMode: ch.stockControlMode,
        stockSystemRef: ch.stockSystemRef,
        occupiedPositions: [],
        notes: ch.notes,
      }))

      sanitizedObj.props = {
        ...rawProps,
        channels: cleanChannels,
      }
    }

    return sanitizedObj
  })
}

/**
 * Higieniza uma string JSON `mapData` antes de salvar em disco ou no Supabase,
 * garantindo que nenhum dado operacional de estoque ou ocupação manual seja gravado no layout.
 */
export function stripOperationalStockFromMapData(
  mapDataStr?: string,
  workspaceId?: string
): string | undefined {
  if (!mapDataStr) return mapDataStr
  try {
    const parsed = JSON.parse(mapDataStr)
    if (Array.isArray(parsed)) {
      return JSON.stringify(sanitizeWorkspaceObjects(parsed as MapObject[], workspaceId))
    }
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.objects)) {
      return JSON.stringify({
        ...parsed,
        objects: sanitizeWorkspaceObjects(parsed.objects as MapObject[], workspaceId),
      })
    }
    return mapDataStr
  } catch {
    return mapDataStr
  }
}

/**
 * Converte registros relacionais (`wms_objetos` + `wms_posicoes`) em `MapObject[]`
 * para manter 100% da renderização 2D (Konva) e 3D (Three.js) preservada.
 */
export function buildMapObjectsFromRelationalRows(
  objRows: WmsObjetoRow[],
  posRows: WmsPosicaoRow[]
): MapObject[] {
  const posByObjId = new Map<string, WmsPosicaoRow[]>()
  posRows.forEach((p) => {
    const arr = posByObjId.get(p.id_objeto) || []
    arr.push(p)
    posByObjId.set(p.id_objeto, arr)
  })

  return objRows
    .filter((o) => o.ativo !== false && o.eh_rascunho_teste !== true)
    .map((o) => {
      const cfg = (o.configuracoes_json && typeof o.configuracoes_json === "object"
        ? { ...o.configuracoes_json }
        : {}) as Record<string, unknown>

      // Remove qualquer vestígio legado de ocupação
      delete cfg.occupiedPositions
      delete cfg.occupancy
      delete cfg.currentOccupancy

      const objPositions = posByObjId.get(o.id_objeto) || []
      const channelSystems = (cfg.channelSystems && typeof cfg.channelSystems === "object"
        ? cfg.channelSystems
        : {}) as Record<string, string>
      const channelStatuses = (cfg.channelStatuses && typeof cfg.channelStatuses === "object"
        ? cfg.channelStatuses
        : {}) as Record<string, "operacional" | "bloqueado" | "manutencao">
      const channelModes = (cfg.channelModes && typeof cfg.channelModes === "object"
        ? cfg.channelModes
        : {}) as Record<string, "livre" | "vinculado_saldo">
      const channelNotes = (cfg.channelNotes && typeof cfg.channelNotes === "object"
        ? cfg.channelNotes
        : {}) as Record<string, string>
      const channelModuleIds = (cfg.channelModuleIds && typeof cfg.channelModuleIds === "object"
        ? cfg.channelModuleIds
        : {}) as Record<string, string>
      const channelPalletModels = (cfg.channelPalletModels && typeof cfg.channelPalletModels === "object"
        ? cfg.channelPalletModels
        : {}) as Record<string, string>

      let channels: StorageChannel[] | undefined
      if (o.tipo === "drive_in" || o.tipo === "drive_through" || o.quantidade_canais > 0) {
        const lanes = Math.max(1, Number(o.quantidade_canais) || 1)
        const levels = Math.max(1, Number(o.quantidade_niveis) || 4)
        const depth = Math.max(1, Number(o.profundidade) || 4)
        const objCode = o.codigo || o.legacy_object_id

        channels = Array.from({ length: lanes }, (_, idx) => {
          const laneIndex = idx + 1
          const samplePos = objPositions.find((p) => p.canal_ordem === laneIndex)
          const laneKey = String(laneIndex)
          const chSys = channelSystems[laneKey]
          const chMode = channelModes[laneKey] || (chSys ? "vinculado_saldo" : undefined)

          return {
            id: `chan_${o.legacy_object_id}_${laneIndex}`,
            code: `${objCode}-C${String(laneIndex).padStart(2, "0")}`,
            name: samplePos?.canal_nome || `Canal ${laneIndex}`,
            driveId: o.legacy_object_id,
            moduleId: channelModuleIds[laneKey] || undefined,
            laneIndex,
            levels,
            depth,
            capacity: levels * depth,
            occupancy: 0,
            status: channelStatuses[laneKey] || (samplePos?.status_estrutura === "bloqueada" ? "bloqueado" : "operacional"),
            palletModelId: channelPalletModels[laneKey] || o.pallet_model || "pbr1",
            stockControlMode: chMode,
            stockSystemRef: chSys,
            occupiedPositions: [],
            notes: channelNotes[laneKey] || undefined,
          }
        })
      }

      const physDims: MapObject["physicalDimensions"] =
        cfg.physicalDimensions && typeof cfg.physicalDimensions === "object"
          ? (cfg.physicalDimensions as MapObject["physicalDimensions"])
          : o.tipo === "floor_concrete" || o.tipo === "floor"
          ? {
              width: Number(o.largura) / (Number(o.escala_ppm) || 20),
              length: Number(o.altura) / (Number(o.escala_ppm) || 20),
              height: Number(o.comprimento) || 2.5,
              elevationZ: Number(o.pos_z) || 0,
              unit: "m" as const,
              lockAspectRatio: false,
            }
          : undefined

      const cleanProps: Record<string, unknown> = {
        ...cfg,
        code: o.codigo || o.legacy_object_id,
        pixelsPerMeter: Number(o.escala_ppm) || 20,
        palletModel: o.pallet_model || "pbr1",
        ...(o.bloco ? { bloco: o.bloco } : {}),
        ...(o.lado ? { lado: o.lado } : {}),
        ...(o.rua_nome ? { streetName: o.rua_nome } : {}),
        ...(o.tipo === "drive_in" || o.tipo === "drive_through"
          ? {
              lanes: o.quantidade_canais,
              levels: o.quantidade_niveis,
              depth: o.profundidade,
              capacity: o.capacidade_nominal,
              channels,
            }
          : {}),
      }

      return {
        id: o.legacy_object_id,
        type: o.tipo,
        category: o.categoria as MapObject["category"],
        x: Number(o.pos_x) || 0,
        y: Number(o.pos_y) || 0,
        width: Number(o.largura) || 100,
        height: Number(o.altura) || 100,
        rotation: Number(o.rotacao) || 0,
        locked: Boolean(cfg.locked),
        visible: cfg.visible !== false,
        layerId: typeof cfg.layerId === "string" ? cfg.layerId : o.categoria === "area" ? "areas" : "default",
        label: o.nome,
        color: typeof cfg.color === "string" ? cfg.color : undefined,
        strokeColor: typeof cfg.strokeColor === "string" ? cfg.strokeColor : undefined,
        opacity: typeof cfg.opacity === "number" ? cfg.opacity : undefined,
        classification: typeof cfg.classification === "string" ? (cfg.classification as MapObject["classification"]) : undefined,
        parentId: typeof cfg.parentId === "string" ? cfg.parentId : undefined,
        physicalDimensions: physDims,
        props: cleanProps,
      }
    })
}

/**
 * Busca o mapa completo a partir das tabelas relacionais (`wms_galpoes`, `wms_objetos`, `wms_posicoes`).
 * Retorna null se o galpão ainda não estiver migrado para `wms_*`.
 */
export async function fetchRelationalWorkspaceMap(workspaceId: string): Promise<{
  galpao: WmsGalpaoRow
  objects: MapObject[]
  positions: WmsPosicaoRow[]
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
  modelDefaults?: Record<string, unknown>
} | null> {
  const available = await isRelationalWmsAvailable()
  if (!available) return null

  try {
    const wsUuid = toWorkspaceUuid(workspaceId)
    const { data: galpao, error: gErr } = await supabase
      .from("wms_galpoes")
      .select("*")
      .or(`workspace_key.eq.${workspaceId},id_galpao.eq.${wsUuid}`)
      .maybeSingle()

    if (gErr || !galpao) return null

    const [{ data: objRows, error: oErr }, { data: posRows, error: pErr }] = await Promise.all([
      supabase
        .from("wms_objetos")
        .select("*")
        .eq("id_galpao", galpao.id_galpao)
        .order("data_criacao", { ascending: true }),
      supabase
        .from("wms_posicoes")
        .select("*")
        .eq("id_galpao", galpao.id_galpao)
        .order("canal_ordem", { ascending: true })
        .order("nivel", { ascending: true })
        .order("profundidade_ordem", { ascending: true }),
    ])

    if (oErr || !Array.isArray(objRows) || objRows.length === 0) return null
    const safePos = !pErr && Array.isArray(posRows) ? (posRows as WmsPosicaoRow[]) : []

    objectsCacheByWs.set(wsUuid, objRows as WmsObjetoRow[])
    positionsCacheByWs.set(wsUuid, safePos)

    const visCfg = (galpao.configuracoes_visuais || {}) as Record<string, unknown>
    const objects = buildMapObjectsFromRelationalRows(objRows as WmsObjetoRow[], safePos)

    return {
      galpao: galpao as WmsGalpaoRow,
      objects,
      positions: safePos,
      levelsConfig: visCfg.levelsConfig as DimensionConfig | undefined,
      depthConfig: visCfg.depthConfig as DimensionConfig | undefined,
      modelDefaults: visCfg.modelDefaults as Record<string, unknown> | undefined,
    }
  } catch (err) {
    console.warn("Aviso ao carregar mapa relacional WMS:", err)
    return null
  }
}

/**
 * Hidrata todas as ocupações ativas (`v_wms_ocupacao_atual`) do galpão para o cache
 * operacional usado por Konva 2D, Three.js 3D, Sidebar e Modais.
 */
export async function hydrateWmsItemsFromRelationalDb(workspaceId: string): Promise<boolean> {
  const available = await isRelationalWmsAvailable()
  if (!available) return false

  try {
    const wsUuid = toWorkspaceUuid(workspaceId)
    const { data: occRows, error } = await supabase
      .from("v_wms_ocupacao_atual")
      .select("*")
      .eq("id_galpao", wsUuid)

    if (error || !Array.isArray(occRows)) return false

    const rows = occRows as WmsOcupacaoAtualRow[]
    const mappedItems: MapeamentoItem[] = []

    for (const r of rows) {
      const basePosicaoLabel =
        r.canal_ordem > 0 && r.objeto_codigo
          ? `${r.objeto_codigo}-C${String(r.canal_ordem).padStart(2, "0")}`
          : r.canal_nome || r.endereco || r.objeto_nome

      const mapeamentoId = r.system_id
        ? `sys_${r.system_id}_${r.legacy_object_id}`
        : r.objeto_tipo === "compartment"
        ? `comp_${workspaceId}_${r.legacy_object_id}`
        : `ws_${workspaceId}_${r.legacy_object_id}`

      const ops = (r.dados_operacionais && typeof r.dados_operacionais === "object"
        ? r.dados_operacionais
        : {}) as Record<string, unknown>

      const mixItems = Array.isArray(ops.itens_mix)
        ? (ops.itens_mix as Array<Record<string, unknown>>)
        : null

      if (mixItems && mixItems.length > 0) {
        mixItems.forEach((mixEntry, idx) => {
          const itemId =
            typeof mixEntry.legacy_item_id === "string" && mixEntry.legacy_item_id
              ? mixEntry.legacy_item_id
              : `wms_${r.id_ocupacao}_${idx}`
          const mixCustom =
            mixEntry.customValues && typeof mixEntry.customValues === "object"
              ? (mixEntry.customValues as Record<string, unknown>)
              : {}

          mappedItems.push({
            id: itemId,
            mapeamentoId,
            posicao: basePosicaoLabel,
            nivel: Number(r.nivel) || 0,
            profundidade: Number(r.profundidade_ordem) || 0,
            sku: String(mixEntry.sku || r.material),
            descricao: String(mixEntry.descricao || r.descricao || mixEntry.sku || r.material),
            quantidade: Number(mixEntry.quantidade) || 0,
            idPalete: String(ops.codigo_palete_visual || r.codigo_palete),
            customValues: {
              ...mixCustom,
              wms_id_palete: r.id_palete,
              wms_codigo_palete: r.codigo_palete,
              wms_id_ocupacao: r.id_ocupacao,
              wms_id_posicao: r.id_posicao,
              wms_endereco: r.endereco,
            },
            criadoEm: r.data_entrada || new Date().toISOString(),
            atualizadoEm: r.data_entrada || new Date().toISOString(),
          })
        })
      } else {
        const legacyId =
          typeof ops.legacy_item_id === "string" && ops.legacy_item_id
            ? ops.legacy_item_id
            : `wms_${r.id_ocupacao}`

        const customValues: Record<string, unknown> = {
          ...(ops.customValues && typeof ops.customValues === "object"
            ? (ops.customValues as Record<string, unknown>)
            : {}),
          wms_id_palete: r.id_palete,
          wms_codigo_palete: r.codigo_palete,
          wms_id_ocupacao: r.id_ocupacao,
          wms_id_posicao: r.id_posicao,
          wms_endereco: r.endereco,
        }

        mappedItems.push({
          id: legacyId,
          mapeamentoId,
          posicao: basePosicaoLabel,
          nivel: Number(r.nivel) || 0,
          profundidade: Number(r.profundidade_ordem) || 0,
          sku: r.material,
          descricao: r.descricao || r.material,
          quantidade: Number(r.quantidade) || 0,
          idPalete: String(ops.codigo_palete_visual || r.codigo_palete),
          customValues,
          criadoEm: r.data_entrada || new Date().toISOString(),
          atualizadoEm: r.data_entrada || new Date().toISOString(),
        })
      }
    }

    // Substitui apenas itens pertencentes a este workspace mantendo outros escopos (como /g300/avarias) intactos
    const wsPrefix = `ws_${workspaceId}_`
    const compPrefix = `comp_${workspaceId}_`
    const { data: wsSystems } = await supabase
      .from("business_systems")
      .select("id")
      .eq("workspace_id", wsUuid)

    const sysPrefixes = new Set(
      ((wsSystems as Array<{ id: string }> | null) || []).map((s) => `sys_${s.id}_`)
    )

    const outsideScope = getLocalItems().filter((it) => {
      if (it.mapeamentoId.startsWith(wsPrefix) || it.mapeamentoId.startsWith(compPrefix)) {
        return false
      }
      for (const p of sysPrefixes) {
        if (it.mapeamentoId.startsWith(p)) return false
      }
      return true
    })

    saveLocalItems([...outsideScope, ...mappedItems])
    return true
  } catch (err) {
    console.warn("Aviso ao hidratar ocupações relacionais WMS:", err)
    return false
  }
}

/**
 * Sincroniza as alterações visuais e estruturais dos objetos com `wms_galpoes`, `wms_objetos` e `wms_posicoes`.
 * Bloqueia automaticamente reduções de grade ou exclusões de objetos com ocupações ativas.
 */
export async function syncWorkspaceLayoutToWms(params: {
  workspaceId: string
  workspaceName: string
  workspaceDescription?: string
  ownerEmail?: string
  objects: MapObject[]
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
  modelDefaults?: Record<string, unknown>
}): Promise<{ success: boolean; error?: string }> {
  const available = await isRelationalWmsAvailable()
  if (!available) {
    return { success: true }
  }

  try {
    const wsUuid = toWorkspaceUuid(params.workspaceId)
    const sanitized = sanitizeWorkspaceObjects(params.objects, params.workspaceId)

    const { data: existingGalpao } = await supabase
      .from("wms_galpoes")
      .select("id_galpao, codigo")
      .or(`workspace_key.eq.${params.workspaceId},id_galpao.eq.${wsUuid}`)
      .maybeSingle()

    const galpaoCodigo =
      existingGalpao?.codigo ||
      (params.workspaceId === "ws_demo_g300"
        ? "G300"
        : `WS_${params.workspaceId.slice(0, 12).toUpperCase()}`)

    const { data: upsertedGalpao, error: gErr } = await supabase
      .from("wms_galpoes")
      .upsert(
        {
          id_galpao: existingGalpao?.id_galpao || wsUuid,
          workspace_key: params.workspaceId,
          codigo: galpaoCodigo,
          nome: params.workspaceName,
          descricao: params.workspaceDescription || "",
          owner_email: params.ownerEmail || null,
          configuracoes_visuais: {
            levelsConfig: params.levelsConfig || {},
            depthConfig: params.depthConfig || {},
            modelDefaults: params.modelDefaults || {},
          },
          ativo: true,
        },
        { onConflict: "workspace_key" }
      )
      .select("id_galpao")
      .single()

    if (gErr || !upsertedGalpao) {
      return { success: false, error: gErr?.message || "Falha ao sincronizar wms_galpoes." }
    }

    const galpaoId = upsertedGalpao.id_galpao
    const activeLegacyIds = new Set<string>()

    // Carrega objetos e posições existentes (inclusive inativos) para evitar colisões com uq_wms_posicoes_galpao_endereco
    const [{ data: allDbObjs }, { data: allDbPositions }] = await Promise.all([
      supabase
        .from("wms_objetos")
        .select("id_objeto, legacy_object_id, codigo, ativo")
        .eq("id_galpao", galpaoId),
      supabase
        .from("wms_posicoes")
        .select("id_objeto, endereco")
        .eq("id_galpao", galpaoId),
    ])

    const objIdByLegacy = new Map<string, string>()
    for (const row of allDbObjs || []) {
      if (row.legacy_object_id && row.id_objeto) {
        objIdByLegacy.set(String(row.legacy_object_id), String(row.id_objeto))
      }
    }

    const prefixesByObjId = new Map<string, Set<string>>()
    for (const pos of allDbPositions || []) {
      const objId = String(pos.id_objeto || "")
      const addr = String(pos.endereco || "").trim().toUpperCase()
      if (!objId || !addr) continue
      const prefix = addr.replace(/(?:-C\d+-N\d+-P\d+|-AREA)$/i, "")
      const set = prefixesByObjId.get(objId) || new Set<string>()
      set.add(prefix)
      prefixesByObjId.set(objId, set)
    }

    const usedSyncCodes = new Set<string>()
    const hasAddressPrefixCollision = (candidateCode: string, ownObjId?: string): boolean => {
      const upper = candidateCode.trim().toUpperCase()
      if (!upper) return true
      if (usedSyncCodes.has(upper)) return true
      for (const [otherObjId, prefixSet] of prefixesByObjId.entries()) {
        if (ownObjId && otherObjId === ownObjId) continue
        if (prefixSet.has(upper)) return true
      }
      return false
    }

    for (const obj of sanitized) {
      activeLegacyIds.add(obj.id)
      const props = obj.props || {}
      const isGrid = obj.type === "drive_in" || obj.type === "drive_through" || obj.type === "pallet_rack"
      const lanes = isGrid ? Math.max(1, Number(props.lanes || 1)) : 0
      const levels = isGrid ? Math.max(1, Number(props.levels || 4)) : 0
      const depth = isGrid ? Math.max(1, Number(props.depth || 4)) : 0

      const existingDbObjId = objIdByLegacy.get(obj.id)
      const baseCode = String(props.code || obj.id).trim() || obj.id.slice(0, 10).toUpperCase()
      let resolvedCode = baseCode
      let collisionSuffix = 2
      while (hasAddressPrefixCollision(resolvedCode, existingDbObjId)) {
        resolvedCode = `${baseCode}-${collisionSuffix}`
        collisionSuffix++
      }
      usedSyncCodes.add(resolvedCode.toUpperCase())

      const channels = isGrid ? ensureDriveChannels(obj) : []
      const canalNomes: Record<string, string> = {}
      const channelSystems: Record<string, string> = {}
      const channelModes: Record<string, string> = {}
      const channelStatuses: Record<string, string> = {}
      const channelNotes: Record<string, string> = {}
      const channelModuleIds: Record<string, string> = {}
      const channelPalletModels: Record<string, string> = {}

      channels.forEach((ch) => {
        const k = String(ch.laneIndex)
        canalNomes[k] = ch.name || `Canal ${ch.laneIndex}`
        if (ch.stockSystemRef) channelSystems[k] = ch.stockSystemRef
        if (ch.stockControlMode) channelModes[k] = ch.stockControlMode
        if (ch.status && ch.status !== "operacional") channelStatuses[k] = ch.status
        if (ch.notes) channelNotes[k] = ch.notes
        if (ch.moduleId) channelModuleIds[k] = ch.moduleId
        if (ch.palletModelId) channelPalletModels[k] = ch.palletModelId
      })

      const visualCfg: Record<string, unknown> = {
        ...props,
        code: resolvedCode,
        locked: Boolean(obj.locked),
        visible: obj.visible !== false,
        layerId: obj.layerId,
        color: obj.color,
        strokeColor: obj.strokeColor,
        opacity: obj.opacity,
        classification: obj.classification,
        parentId: obj.parentId,
        physicalDimensions: obj.physicalDimensions,
        channelSystems,
        channelModes,
        channelStatuses,
        channelNotes,
        channelModuleIds,
        channelPalletModels,
      }
      delete visualCfg.channels
      delete visualCfg.occupiedPositions
      delete visualCfg.occupancy
      delete visualCfg.currentOccupancy

      const { data: syncedObjId, error: rpcErr } = await supabase.rpc("wms_sincronizar_objeto_e_posicoes", {
        p_id_galpao: galpaoId,
        p_legacy_object_id: obj.id,
        p_tipo: obj.type,
        p_categoria: obj.category || "storage",
        p_nome: String(obj.label || obj.id),
        p_codigo: resolvedCode,
        p_canais: lanes,
        p_niveis: levels,
        p_profundidade: depth,
        p_pos_x: Number(obj.x) || 0,
        p_pos_y: Number(obj.y) || 0,
        p_pos_z: Number(obj.physicalDimensions?.elevationZ) || 0,
        p_largura: Number(obj.width) || 100,
        p_altura: Number(obj.height) || 100,
        p_comprimento: Number(obj.physicalDimensions?.height) || 0,
        p_rotacao: Number(obj.rotation) || 0,
        p_pallet_model: String(props.palletModel || "pbr1"),
        p_bloco: props.bloco ? String(props.bloco) : null,
        p_lado: props.lado ? String(props.lado) : null,
        p_rua_nome: props.streetName ? String(props.streetName) : null,
        p_eh_rascunho_teste: false,
        p_ativo: true,
        p_configuracoes_json: visualCfg,
        p_canal_nomes: canalNomes,
      })

      if (rpcErr) {
        return { success: false, error: rpcErr.message }
      }
      if (typeof syncedObjId === "string" && syncedObjId) {
        prefixesByObjId.set(syncedObjId, new Set([resolvedCode.toUpperCase()]))
      }
    }

    // Desativa objetos removidos do canvas (apenas se não houver ocupação ativa)
    const activeDbObjs = (allDbObjs || []).filter((o) => o.ativo !== false)

    for (const dbObj of activeDbObjs) {
      if (!activeLegacyIds.has(dbObj.legacy_object_id)) {
        const { error: deactErr } = await supabase.rpc("wms_desativar_objeto_seguro", {
          p_id_objeto: dbObj.id_objeto,
        })
        if (deactErr) {
          return { success: false, error: deactErr.message }
        }
        // Remove posições vazias sem histórico de ocupação/movimentação para liberar endereços
        await supabase
          .from("wms_posicoes")
          .delete()
          .eq("id_objeto", dbObj.id_objeto)
      }
    }

    positionsCacheByWs.delete(wsUuid)
    objectsCacheByWs.delete(wsUuid)
    return { success: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao sincronizar layout com WMS relacional."
    return { success: false, error: msg }
  }
}

/**
 * Resolve o `id_posicao` exato na tabela `wms_posicoes` a partir de objeto + canal + nível + profundidade.
 */
export async function resolveWmsPositionId(params: {
  workspaceId: string
  legacyObjectId: string
  channelCodeOrOrder?: string | number
  level: number
  depth: number
}): Promise<WmsPosicaoRow | null> {
  const available = await isRelationalWmsAvailable()
  if (!available) return null

  const wsUuid = toWorkspaceUuid(params.workspaceId)
  let positions = positionsCacheByWs.get(wsUuid)
  let objs = objectsCacheByWs.get(wsUuid)

  if (!positions || !objs) {
    const [{ data: oRows }, { data: pRows }] = await Promise.all([
      supabase.from("wms_objetos").select("*").eq("id_galpao", wsUuid),
      supabase.from("wms_posicoes").select("*").eq("id_galpao", wsUuid),
    ])
    if (Array.isArray(oRows)) {
      objs = oRows as WmsObjetoRow[]
      objectsCacheByWs.set(wsUuid, objs)
    }
    if (Array.isArray(pRows)) {
      positions = pRows as WmsPosicaoRow[]
      positionsCacheByWs.set(wsUuid, positions)
    }
  }

  const targetObj = objs?.find((o) => o.legacy_object_id === params.legacyObjectId)
  if (!targetObj || !positions) return null

  // Se for piso/compartimento, usa a posição área (canal_ordem = 0)
  if (params.level === 0 || targetObj.tipo === "floor_concrete" || targetObj.tipo === "floor" || targetObj.tipo === "compartment") {
    return (
      positions.find((p) => p.id_objeto === targetObj.id_objeto && p.canal_ordem === 0) || null
    )
  }

  let canalOrdem = 1
  if (typeof params.channelCodeOrOrder === "number") {
    canalOrdem = Math.max(1, params.channelCodeOrOrder)
  } else if (typeof params.channelCodeOrOrder === "string") {
    const m = params.channelCodeOrOrder.match(/-C(\d+)$/i)
    if (m) {
      canalOrdem = Math.max(1, Number(m[1]))
    } else {
      const byName = positions.find(
        (p) =>
          p.id_objeto === targetObj.id_objeto &&
          (p.canal_nome === params.channelCodeOrOrder || p.canal === params.channelCodeOrOrder)
      )
      if (byName) canalOrdem = byName.canal_ordem
    }
  }

  return (
    positions.find(
      (p) =>
        p.id_objeto === targetObj.id_objeto &&
        p.canal_ordem === canalOrdem &&
        p.nivel === Math.max(1, params.level) &&
        p.profundidade_ordem === Math.max(1, params.depth)
    ) || null
  )
}

/**
 * Registra uma transferência ou baixa/entrada relacional quando disponível,
 * garantindo histórico em `wms_movimentacoes` e integridade em `wms_ocupacoes`.
 */
export async function syncWmsPositionSnapshot(params: {
  workspaceId: string
  legacyObjectId: string
  systemId?: string | null
  items: MapeamentoItem[]
  responsible?: string | null
}): Promise<void> {
  const available = await isRelationalWmsAvailable()
  if (!available) return

  try {
    const wsUuid = toWorkspaceUuid(params.workspaceId)
    const { data: objRow } = await supabase
      .from("wms_objetos")
      .select("id_objeto, id_galpao")
      .eq("id_galpao", wsUuid)
      .eq("legacy_object_id", params.legacyObjectId)
      .maybeSingle()

    if (!objRow) return

    const { data: activeOccs } = await supabase
      .from("v_wms_ocupacao_atual")
      .select("*")
      .eq("id_objeto", objRow.id_objeto)

    const allObjOccs = (activeOccs as WmsOcupacaoAtualRow[] | null) || []
    const scopedOccs = allObjOccs.filter((occ) =>
      params.systemId ? occ.system_id === params.systemId : !occ.system_id
    )

    // Agrupa itens por unidade física de palete (suporta 1 SKU ou palete MIX na mesma posição)
    type PalletGroup = {
      groupKey: string
      targetPos: WmsPosicaoRow
      items: MapeamentoItem[]
      totalQty: number
      desiredVisualPalletCode?: string
    }

    const groupsMap = new Map<string, PalletGroup>()
    for (const it of params.items) {
      if ((Number(it.quantidade) || 0) <= 0) continue
      let targetPos = await resolveWmsPositionId({
        workspaceId: params.workspaceId,
        legacyObjectId: params.legacyObjectId,
        channelCodeOrOrder: it.posicao,
        level: Number(it.nivel) || 0,
        depth: Number(it.profundidade) || 0,
      })
      if (!targetPos) {
        positionsCacheByWs.delete(wsUuid)
        objectsCacheByWs.delete(wsUuid)
        targetPos = await resolveWmsPositionId({
          workspaceId: params.workspaceId,
          legacyObjectId: params.legacyObjectId,
          channelCodeOrOrder: it.posicao,
          level: Number(it.nivel) || 0,
          depth: Number(it.profundidade) || 0,
        })
      }
      if (!targetPos) continue

      const palletRef = String(it.idPalete || "").trim()
      const groupKey = !targetPos.permite_multi_ocupacao
        ? `pos::${targetPos.id_posicao}`
        : palletRef
        ? `pos::${targetPos.id_posicao}::plt::${palletRef}`
        : `pos::${targetPos.id_posicao}::item::${it.id}`

      const prev = groupsMap.get(groupKey)
      if (prev) {
        prev.items.push(it)
        prev.totalQty += Number(it.quantidade) || 0
        if (!prev.desiredVisualPalletCode && palletRef) {
          prev.desiredVisualPalletCode = palletRef
        }
      } else {
        groupsMap.set(groupKey, {
          groupKey,
          targetPos,
          items: [it],
          totalQty: Number(it.quantidade) || 0,
          desiredVisualPalletCode: palletRef || undefined,
        })
      }
    }

    const groups = Array.from(groupsMap.values())
    const matchedOccPalletIds = new Set<string>()
    const groupMatchMap = new Map<string, WmsOcupacaoAtualRow>()

    // Associa grupos aos paletes atualmente ativos neste objeto/sistema
    for (const grp of groups) {
      const grpItemIds = new Set(grp.items.map((i) => i.id))
      const grpWmsPalletIds = new Set(
        grp.items
          .map((i) => i.customValues?.wms_id_palete)
          .filter((v): v is string => typeof v === "string" && v.length > 0)
      )

      const match = scopedOccs.find((occ) => {
        if (matchedOccPalletIds.has(occ.id_palete)) return false
        if (grpWmsPalletIds.has(occ.id_palete)) return true

        const ops = (occ.dados_operacionais && typeof occ.dados_operacionais === "object"
          ? occ.dados_operacionais
          : {}) as Record<string, unknown>

        if (typeof ops.legacy_item_id === "string" && grpItemIds.has(ops.legacy_item_id)) {
          return true
        }
        if (Array.isArray(ops.legacy_item_ids)) {
          if ((ops.legacy_item_ids as unknown[]).some((lid) => typeof lid === "string" && grpItemIds.has(lid))) {
            return true
          }
        }
        if (!grp.targetPos.permite_multi_ocupacao && occ.id_posicao === grp.targetPos.id_posicao) {
          return true
        }
        return false
      })

      if (match) {
        matchedOccPalletIds.add(match.id_palete)
        groupMatchMap.set(grp.groupKey, match)
      }
    }

    // 1. Registra saída nos paletes do escopo que não existem mais no snapshot
    for (const occ of scopedOccs) {
      if (!matchedOccPalletIds.has(occ.id_palete)) {
        const { error: outErr } = await supabase.rpc("wms_registrar_saida", {
          p_id_palete: occ.id_palete,
          p_usuario_responsavel: params.responsible || "operador_workspace",
          p_documento_referencia: "ATUALIZACAO_POSICAO",
          p_observacao: "Saída/remoção via grid do Workspace",
        })
        if (outErr) {
          console.error("Erro ao registrar saída no WMS relacional:", outErr.message)
        }
      }
    }

    // 2. Atualiza ou insere cada grupo de palete
    for (const grp of groups) {
      const isMix = grp.items.length > 1
      const primaryItem = grp.items[0]
      const materialLabel = isMix ? "MIX" : primaryItem.sku.toUpperCase()
      const descLabel = isMix
        ? grp.items.map((i) => `${i.sku.toUpperCase()} (${i.quantidade})`).join(" + ")
        : primaryItem.descricao || primaryItem.sku

      const dadosOps: Record<string, unknown> = {
        legacy_item_id: primaryItem.id,
        legacy_item_ids: grp.items.map((i) => i.id),
        customValues: primaryItem.customValues || {},
        ...(grp.desiredVisualPalletCode ? { codigo_palete_visual: grp.desiredVisualPalletCode } : {}),
        ...(isMix
          ? {
              itens_mix: grp.items.map((i) => ({
                legacy_item_id: i.id,
                sku: i.sku.toUpperCase(),
                descricao: i.descricao || i.sku,
                quantidade: Number(i.quantidade) || 0,
                customValues: i.customValues || {},
              })),
            }
          : {}),
      }

      const existing = groupMatchMap.get(grp.groupKey)

      if (existing) {
        if (existing.id_posicao !== grp.targetPos.id_posicao) {
          const { error: trErr } = await supabase.rpc("wms_transferir_palete", {
            p_id_palete: existing.id_palete,
            p_id_posicao_destino: grp.targetPos.id_posicao,
            p_usuario_responsavel: params.responsible || "operador_workspace",
            p_documento_referencia: "REALOCACAO_POSICAO",
            p_observacao: `Movido de ${existing.endereco} para ${grp.targetPos.endereco}`,
          })
          if (trErr) {
            console.error("Erro ao transferir palete no WMS relacional:", trErr.message)
          }
        }

        const { error: palUpdErr } = await supabase
          .from("wms_paletes")
          .update({
            material: materialLabel,
            descricao: descLabel,
            quantidade: grp.totalQty,
            dados_operacionais: dadosOps,
            atualizado_em: new Date().toISOString(),
          })
          .eq("id_palete", existing.id_palete)
        if (palUpdErr) {
          console.error("Erro ao atualizar palete no WMS relacional:", palUpdErr.message)
        }
      } else {
        // Verifica se posição unitária está livre após saídas da etapa 1
        let canInsertAtPos = true
        if (!grp.targetPos.permite_multi_ocupacao) {
          const { data: occAtTarget } = await supabase
            .from("wms_ocupacoes")
            .select("id_ocupacao")
            .eq("id_posicao", grp.targetPos.id_posicao)
            .eq("ativa", true)
            .eq("permite_multi_ocupacao", false)
            .maybeSingle()

          if (occAtTarget) {
            canInsertAtPos = false
          }
        }

        if (canInsertAtPos) {
          let uniquePalletCode: string | null = grp.desiredVisualPalletCode || null
          if (uniquePalletCode) {
            const { data: clash } = await supabase
              .from("wms_paletes")
              .select("id_palete")
              .eq("codigo_palete", uniquePalletCode)
              .maybeSingle()
            if (clash) {
              uniquePalletCode = `${uniquePalletCode}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
            }
          }

          const { error: inErr } = await supabase.rpc("wms_registrar_entrada", {
            p_id_galpao: objRow.id_galpao,
            p_id_posicao: grp.targetPos.id_posicao,
            p_material: materialLabel,
            p_descricao: descLabel,
            p_lote: null,
            p_quantidade: grp.totalQty,
            p_unidade_medida: "un",
            p_codigo_palete: uniquePalletCode,
            p_system_id: params.systemId || null,
            p_status: "disponivel",
            p_usuario_responsavel: params.responsible || "operador_workspace",
            p_documento_referencia: "ALOCACAO_WORKSPACE",
            p_observacao: `Entrada na posição ${grp.targetPos.endereco}`,
            p_dados_operacionais: dadosOps,
          })
          if (inErr) {
            console.error("Erro ao registrar entrada no WMS relacional:", inErr.message)
          }
        }
      }
    }
  } catch (err) {
    console.warn("Aviso ao sincronizar snapshot WMS relacional:", err)
  }
}

/**
 * Busca histórico auditável de movimentações do galpão (`wms_movimentacoes`).
 */
export async function fetchWmsMovements(
  workspaceId: string,
  limit = 100
): Promise<WmsMovimentacaoRow[]> {
  const available = await isRelationalWmsAvailable()
  if (!available) return []

  try {
    const wsUuid = toWorkspaceUuid(workspaceId)
    const { data, error } = await supabase
      .from("wms_movimentacoes")
      .select("*")
      .eq("id_galpao", wsUuid)
      .order("data_hora", { ascending: false })
      .limit(limit)

    if (error || !Array.isArray(data)) return []
    return data as WmsMovimentacaoRow[]
  } catch {
    return []
  }
}
