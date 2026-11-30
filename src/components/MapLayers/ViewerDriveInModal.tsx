// ============================================================
// NEXUS ERP — MapLayers / ViewerDriveInModal.tsx
// Modal de Posição / Drive-In / Compartimento do Workspace
// Integrado ao motor de conservação de saldo (systemBalanceService)
// e isolado das tabelas legadas do módulo G300.
// ============================================================

"use client"

import React, { useState, useEffect, useMemo, useCallback } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { MapPin, X, AlertCircle, Package, Printer } from "lucide-react"
import type { MapObject } from "../MapLibrary/types"
import type { DimensionConfig } from "../MapLibrary/dimensionsTypes"
import {
  DEFAULT_G300_LEVELS_CONFIG,
  DEFAULT_G300_DEPTH_CONFIG,
  generateDimensionItems,
} from "../MapLibrary/dimensionManager"
import { ensureDriveChannels } from "../MapLibrary/spatialContainment"
import { MapeamentoDriveInGrid } from "@/components/mapeamentos/MapeamentoDriveInGrid"
import { MapeamentoItemModal } from "@/components/mapeamentos/MapeamentoItemModal"
import CompartmentRelationView from "./CompartmentRelationView"
import DriveIn3DPreviewFrame from "./DriveIn3DPreviewFrame"
import WorkspacePrintModal from "./WorkspacePrintModal"
import SystemPositionMoveModal, { type MoveTargetPayload } from "../Systems/SystemPositionMoveModal"
import { useSystemStore } from "../Systems/useSystemStore"
import {
  getLocalItems,
  saveLocalItems,
  type MapeamentoConfig,
  type MapeamentoItem,
} from "@/lib/mapeamentosStorage"
import {
  fetchAndSyncSystemBalances,
  getOriginObjectId,
  getAvailableStocksFromOrigin,
  applyNonOriginPositionChange,
  syncSupabaseUniversalBalances,
} from "../Systems/systemBalanceService"
import {
  hydratePositionKeyFromSupabase,
  hydrateSystemItemsFromSupabase,
  persistPositionItemsToSupabase,
} from "@/lib/workspaceItemsSync"
import {
  filterItemsForDriveChannel,
  ITEMS_UPDATED_EVENT,
} from "@/lib/driveOccupancy"
import { isOpenSystem, resolveSystemForChannel } from "@/lib/systemVisuals"
import { LocalErrorBoundary } from "../LocalErrorBoundary"
import { cn } from "@/lib/utils"

interface ChannelInfo {
  id: string
  code: string
  name: string
  laneIndex?: number
  levels?: number
  depth?: number
  capacity?: number
  occupancy?: number
  status?: "operacional" | "bloqueado" | "manutencao"
  stockControlMode?: "livre" | "vinculado_saldo"
  stockSystemRef?: string
}

interface ViewerDriveInModalProps {
  isOpen: boolean
  onClose: () => void
  object: MapObject | null
  initialChannelId?: string
  isAdmin: boolean
  workspaceId?: string
  allObjects?: MapObject[]
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
}

export default function ViewerDriveInModal({
  isOpen,
  onClose,
  object,
  initialChannelId,
  isAdmin,
  workspaceId,
  allObjects = [],
  levelsConfig: mapLevelsConfig = DEFAULT_G300_LEVELS_CONFIG,
  depthConfig: mapDepthConfig = DEFAULT_G300_DEPTH_CONFIG,
}: ViewerDriveInModalProps) {
  const [isEditMode, setIsEditMode] = useState(false)
  const [itemsVersion, setItemsVersion] = useState(0)
  const [loading, setLoading] = useState(false)
  const [balanceError, setBalanceError] = useState<string>("")

  // Estado do sub-modal MapeamentoItemModal (para Drive-Ins)
  const [isItemModalOpen, setIsItemModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<MapeamentoItem | null>(null)
  const [editingSlotItems, setEditingSlotItems] = useState<MapeamentoItem[] | null>(null)
  const [itemCoords, setItemCoords] = useState<{ lvl: number; prof: number }>({
    lvl: 1,
    prof: 1,
  })
  const [batchCoords, setBatchCoords] = useState<{ lvl: number; prof: number }[] | null>(null)
  const [moveTarget, setMoveTarget] = useState<MoveTargetPayload | null>(null)
  const [isPrintOpen, setIsPrintOpen] = useState(false)
  const [channelOverride, setChannelOverride] = useState<{
    objectId: string
    initialKey: string
    channelId: string
  } | null>(null)

  const { systems } = useSystemStore(workspaceId)
  const isCompartment = object?.type === "compartment"

  // Extrai canais cadastrados ou derivados dos vãos do drive (nunca para compartimento)
  const channels: ChannelInfo[] = useMemo(() => {
    if (!object || isCompartment) return []
    return ensureDriveChannels(object)
  }, [object, isCompartment])

  // Canal ativo no modal (inicia no canal selecionado no mapa, podendo alternar pelos botões)
  const initialChannelKey = initialChannelId || ""
  const effectiveChannelId =
    channelOverride &&
    object &&
    channelOverride.objectId === object.id &&
    channelOverride.initialKey === initialChannelKey
      ? channelOverride.channelId
      : initialChannelId

  const currentChannel = useMemo(() => {
    if (channels.length === 0) return null
    if (effectiveChannelId) {
      const byIdOrCode = channels.find(
        (c) => c.id === effectiveChannelId || c.code === effectiveChannelId
      )
      if (byIdOrCode) return byIdOrCode
      const byName = channels.find((c) => c.name === effectiveChannelId)
      if (byName) return byName
    }
    return channels[0]
  }, [channels, effectiveChannelId])

  const findSystemByRef = useCallback(
    (ref: string) => {
      const norm = ref.trim().toUpperCase()
      if (!norm) return undefined
      return systems.find(
        (s) =>
          s.id.toUpperCase() === norm ||
          s.code.trim().toUpperCase() === norm ||
          s.name.trim().toUpperCase() === norm
      )
    },
    [systems]
  )

  // Sistema e Participante vinculados a este canal (ou objeto) no Workspace
  const { linkedSystem, linkedParticipant, channelForceFree } = useMemo(() => {
    if (!object) {
      return { linkedSystem: undefined, linkedParticipant: undefined, channelForceFree: false }
    }

    const originSys = systems.find((s) => s.originStorageId === object.id)
    const participantSys = systems.find((s) =>
      s.participants?.some((p) => p.storageObjectId === object.id)
    )
    const objMode = object.props?.stockControlMode as "livre" | "vinculado_saldo" | undefined
    const objSysRef = String(object.props?.stockSystemRef || "").trim()

    if (!isCompartment && currentChannel) {
      const chanMode = currentChannel.stockControlMode
      const chanSysRef = String(currentChannel.stockSystemRef || "").trim()

      // 1) Se o canal aponta diretamente para um sistema (inclusive Sistema Livre)
      if (chanSysRef) {
        const sys = findSystemByRef(chanSysRef)
        if (sys) {
          const part = sys.participants?.find((p) => p.storageObjectId === object.id)
          return {
            linkedSystem: sys,
            linkedParticipant: part,
            channelForceFree: chanMode === "livre" || isOpenSystem(sys),
          }
        }
      }

      // 2) Canal explicitamente configurado como "livre" sem sistema vinculado SEMPRE sobrepõe o Drive-In geral
      if (chanMode === "livre") {
        return { linkedSystem: undefined, linkedParticipant: undefined, channelForceFree: true }
      }
      // 3) Se chanMode === "vinculado_saldo" sem chanSysRef próprio, herda o sistema geral do Drive-In abaixo
    }

    // Fallback para configuração geral do Drive-In / Objeto
    if (objSysRef) {
      const sys = findSystemByRef(objSysRef)
      if (sys) {
        const part = sys.participants?.find((p) => p.storageObjectId === object.id)
        return {
          linkedSystem: sys,
          linkedParticipant: part,
          channelForceFree: objMode === "livre" || isOpenSystem(sys),
        }
      }
    }

    if (objMode === "livre" && !originSys) {
      return { linkedSystem: undefined, linkedParticipant: undefined, channelForceFree: true }
    }

    const sys = originSys || participantSys
    const part = sys?.participants?.find((p) => p.storageObjectId === object.id)
    return {
      linkedSystem: sys,
      linkedParticipant: part,
      channelForceFree: Boolean(sys && isOpenSystem(sys)),
    }
  }, [object, systems, isCompartment, currentChannel, findSystemByRef])

  const isLinkedOpenSystem = isOpenSystem(linkedSystem)

  // Chave de armazenamento isolada do G300
  const objectMapeamentoKey = useMemo(() => {
    if (!object) return ""
    if (linkedSystem) {
      return `sys_${linkedSystem.id}_${object.id}`
    }
    if (isCompartment) {
      return `comp_${workspaceId || "lab"}_${object.id}`
    }
    return `ws_${workspaceId || "lab"}_${object.id}`
  }, [object, linkedSystem, isCompartment, workspaceId])

  const handleClose = useCallback(() => {
    setIsEditMode(false)
    setBalanceError("")
    setIsItemModalOpen(false)
    setEditingItem(null)
    setEditingSlotItems(null)
    setBatchCoords(null)
    setMoveTarget(null)
    setIsPrintOpen(false)
    setChannelOverride(null)
    onClose()
  }, [onClose])

  // Sincroniza registros -> saldo na Origem (Chão) ou hidrata posição livre ao abrir
  useEffect(() => {
    if (!isOpen || !object) return
    let cancelled = false
    Promise.resolve()
      .then(async () => {
        if (cancelled) return
        setLoading(true)
        setBalanceError("")
        if (linkedSystem) {
          if (isLinkedOpenSystem) {
            await hydrateSystemItemsFromSupabase(linkedSystem)
          } else {
            await fetchAndSyncSystemBalances(linkedSystem)
          }
        } else {
          await hydratePositionKeyFromSupabase(objectMapeamentoKey, workspaceId)
        }
      })
      .then(() => {
        if (!cancelled) {
          setItemsVersion((v) => v + 1)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [isOpen, object, linkedSystem, isLinkedOpenSystem, objectMapeamentoKey, workspaceId])

  // Mantém a visualização sincronizada quando itens são hidratados ou editados externamente
  useEffect(() => {
    if (!isOpen) return
    const onItemsUpdated = () => setItemsVersion((v) => v + 1)
    window.addEventListener(ITEMS_UPDATED_EVENT, onItemsUpdated)
    return () => window.removeEventListener(ITEMS_UPDATED_EVENT, onItemsUpdated)
  }, [isOpen])

  // Nome fiel à nomenclatura do objeto
  const objectDisplayName = useMemo<string>(() => {
    if (!object) return ""
    return String(object.label || object.props?.label || object.props?.code || object.id || "")
  }, [object])

  // Código efetivo da posição / canal para persistência e filtro
  const effectivePositionCode = useMemo<string>(() => {
    if (currentChannel) {
      return String(currentChannel.code || currentChannel.name || currentChannel.id)
    }
    return String(object?.props?.code || object?.label || object?.id || "")
  }, [currentChannel, object])

  const positionDisplayName = useMemo<string>(() => {
    if (currentChannel) {
      const chanName = currentChannel.name || effectivePositionCode
      return objectDisplayName ? `${objectDisplayName} · ${chanName}` : chanName
    }
    return objectDisplayName || effectivePositionCode
  }, [currentChannel, objectDisplayName, effectivePositionCode])

  const posicoesDisponiveisList = useMemo<string[]>(
    () => (positionDisplayName ? [positionDisplayName] : []),
    [positionDisplayName]
  )

  const levelCount = Math.max(1, Number(currentChannel?.levels || object?.props?.levels) || 4)
  const depthCount = Math.max(1, Number(currentChannel?.depth || object?.props?.depth) || 4)
  const capacity = levelCount * depthCount

  // Nomenclatura específica DESTE objeto (ou fallback do mapa)
  const resolvedLevelsConfig: DimensionConfig = useMemo(() => {
    const cfg =
      (object?.props?.levelsConfig as DimensionConfig | undefined) || mapLevelsConfig
    return {
      ...cfg,
      defaultCount: levelCount,
      items: generateDimensionItems(
        levelCount,
        cfg.sequenceType,
        cfg.orientation,
        cfg.prefix,
        cfg.suffix,
        cfg.paddingDigits,
        cfg.customValues
      ),
    }
  }, [object?.props?.levelsConfig, mapLevelsConfig, levelCount])

  const resolvedDepthConfig: DimensionConfig = useMemo(() => {
    const cfg =
      (object?.props?.depthConfig as DimensionConfig | undefined) || mapDepthConfig
    return {
      ...cfg,
      defaultCount: depthCount,
      items: generateDimensionItems(
        depthCount,
        cfg.sequenceType,
        cfg.orientation,
        cfg.prefix,
        cfg.suffix,
        cfg.paddingDigits,
        cfg.customValues
      ),
    }
  }, [object?.props?.depthConfig, mapDepthConfig, depthCount])

  const levelRangeLabel = useMemo(() => {
    const items = resolvedLevelsConfig.items
    if (items.length === 0) return `1-${levelCount}`
    if (items.length === 1) return items[0].identifier
    return `${items[0].identifier}-${items[items.length - 1].identifier}`
  }, [resolvedLevelsConfig, levelCount])

  const depthRangeLabel = useMemo(() => {
    const items = resolvedDepthConfig.items
    if (items.length === 0) return `1-${depthCount}`
    if (items.length === 1) return items[0].identifier
    return `${items[0].identifier}-${items[items.length - 1].identifier}`
  }, [resolvedDepthConfig, depthCount])

  // Configuração visual para o MapeamentoDriveInGrid
  const driveConfig: MapeamentoConfig = useMemo(
    () => ({
      id: objectMapeamentoKey || "ws_drive",
      nome: linkedSystem ? linkedSystem.name : "Drive-In",
      descricao: linkedSystem
        ? `Vinculado ao sistema ${linkedSystem.name}`
        : "Estrutura do mapa",
      categoria: linkedSystem ? linkedSystem.name : "Workspace",
      cor: "blue",
      icone: "Box",
      camposPersonalizados: [],
      criadoEm: new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
    }),
    [objectMapeamentoKey, linkedSystem]
  )

  const originObjectId = useMemo(
    () => (linkedSystem && !isLinkedOpenSystem ? getOriginObjectId(linkedSystem) : null),
    [linkedSystem, isLinkedOpenSystem]
  )

  const isOriginObject = Boolean(
    object && !isLinkedOpenSystem && originObjectId && originObjectId === object.id
  )

  const enforceStockLimit = useMemo(() => {
    if (!linkedSystem || isLinkedOpenSystem || isOriginObject || channelForceFree) return false
    if (!isCompartment && currentChannel?.stockControlMode === "livre") {
      return false
    }
    if (!isCompartment && currentChannel?.stockControlMode === "vinculado_saldo") {
      return true
    }
    if (object?.props?.stockControlMode === "vinculado_saldo") {
      return true
    }
    if (object?.props?.stockControlMode === "livre") {
      return false
    }
    if (linkedParticipant?.stockControlMode === "livre") {
      return false
    }
    if (linkedParticipant?.stockControlMode === "vinculado_saldo") {
      return true
    }
    return Boolean(currentChannel?.stockSystemRef || object?.props?.stockSystemRef) || true
  }, [
    linkedSystem,
    isLinkedOpenSystem,
    isOriginObject,
    channelForceFree,
    isCompartment,
    currentChannel,
    object,
    linkedParticipant,
  ])

  const availableStocks = useMemo(() => {
    void itemsVersion
    if (!linkedSystem || isLinkedOpenSystem || isOriginObject) return []
    return getAvailableStocksFromOrigin(linkedSystem)
  }, [linkedSystem, isLinkedOpenSystem, isOriginObject, itemsVersion])

  // Todos os itens armazenados neste objeto (todos os canais do objeto)
  const allObjectItems: MapeamentoItem[] = useMemo(() => {
    void itemsVersion
    if (!objectMapeamentoKey) return []
    return getLocalItems().filter((it) => it.mapeamentoId === objectMapeamentoKey)
  }, [objectMapeamentoKey, itemsVersion])

  // Itens do canal ativo (somente o canal selecionado, sem colisão quando nomes se repetem)
  const visibleDriveItems: MapeamentoItem[] = useMemo(() => {
    return filterItemsForDriveChannel(
      allObjectItems,
      currentChannel as Parameters<typeof filterItemsForDriveChannel>[1],
      channels as Parameters<typeof filterItemsForDriveChannel>[2],
      objectDisplayName
    )
  }, [allObjectItems, channels, currentChannel, objectDisplayName])

  const matchingChannels = useMemo(() => {
    if (!object || isCompartment) return []
    return channels.filter((ch) => {
      const channelSys = resolveSystemForChannel(object, ch, systems)
      return linkedSystem ? channelSys?.id === linkedSystem.id : !channelSys
    })
  }, [isCompartment, channels, object, systems, linkedSystem])

  const channelOccupancyMap = useMemo(() => {
    const map = new Map<string, number>()
    matchingChannels.forEach((ch) => {
      const chItems = filterItemsForDriveChannel(
        allObjectItems,
        ch as Parameters<typeof filterItemsForDriveChannel>[1],
        channels as Parameters<typeof filterItemsForDriveChannel>[2],
        objectDisplayName
      )
      const slots = new Set<string>()
      chItems.forEach((it) => {
        if ((Number(it.quantidade) || 0) <= 0) return
        slots.add(`${Number(it.nivel) || 1}_${Number(it.profundidade) || 1}`)
      })
      map.set(ch.id || ch.code, slots.size)
    })
    return map
  }, [matchingChannels, allObjectItems, channels, objectDisplayName])

  const hasChannelSidebar = !isCompartment && matchingChannels.length > 1

  const occupiedCount = useMemo(() => {
    const slots = new Set<string>()
    visibleDriveItems.forEach((it) => {
      if ((Number(it.quantidade) || 0) <= 0) return
      slots.add(`${Number(it.nivel) || 1}_${Number(it.profundidade) || 1}`)
    })
    return slots.size
  }, [visibleDriveItems])

  const commitObjectItems = useCallback(
    (nextObjectItems: MapeamentoItem[]): boolean => {
      if (!isAdmin || !isEditMode) return false
      if (!object || !objectMapeamentoKey) return false
      setBalanceError("")
      const currentObjectItems = getLocalItems().filter(
        (it) => it.mapeamentoId === objectMapeamentoKey
      )

      if (linkedSystem && !isLinkedOpenSystem && !isOriginObject) {
        const res = applyNonOriginPositionChange(
          linkedSystem,
          object.id,
          currentObjectItems,
          nextObjectItems,
          { enforceStockLimit }
        )
        if (!res.ok) {
          setBalanceError(res.errorMessage)
          return false
        }
      } else {
        const others = getLocalItems().filter((it) => it.mapeamentoId !== objectMapeamentoKey)
        saveLocalItems([...others, ...nextObjectItems])
        persistPositionItemsToSupabase(
          objectMapeamentoKey,
          nextObjectItems,
          workspaceId || linkedSystem?.workspaceId
        ).catch(() => {})
        if (linkedSystem && !isLinkedOpenSystem) {
          syncSupabaseUniversalBalances(linkedSystem).catch(() => {})
        }
      }
      setItemsVersion((v) => v + 1)
      return true
    },
    [
      isAdmin,
      isEditMode,
      object,
      objectMapeamentoKey,
      linkedSystem,
      isLinkedOpenSystem,
      isOriginObject,
      enforceStockLimit,
      workspaceId,
    ]
  )

  const handleAddItem = (
    nivel: number,
    profundidade: number,
    batch?: { lvl: number; prof: number }[]
  ) => {
    if (!isAdmin || !isEditMode) return
    setBalanceError("")
    setItemCoords({ lvl: nivel, prof: profundidade })
    setBatchCoords(batch || null)
    setEditingItem(null)
    setEditingSlotItems(null)
    setIsItemModalOpen(true)
  }

  const handleEditItem = (updated: MapeamentoItem): boolean => {
    if (!isAdmin || !isEditMode) return false
    const currentObjectItems = getLocalItems().filter(
      (it) => it.mapeamentoId === objectMapeamentoKey
    )
    const nextObjectItems =
      updated.quantidade > 0
        ? currentObjectItems.map((it) => (it.id === updated.id ? updated : it))
        : currentObjectItems.filter((it) => it.id !== updated.id)
    return commitObjectItems(nextObjectItems)
  }

  const handleEditSlot = (slotItems: MapeamentoItem[]) => {
    if (!isAdmin || !isEditMode) return
    if (slotItems.length === 0) return
    setBalanceError("")
    setEditingItem(null)
    setEditingSlotItems(slotItems)
    setItemCoords({ lvl: slotItems[0].nivel, prof: slotItems[0].profundidade })
    setBatchCoords(null)
    setIsItemModalOpen(true)
  }

  const handleSaveModalItems = (saved: MapeamentoItem[] | MapeamentoItem): boolean => {
    if (!isAdmin || !isEditMode) return false
    const savedArr = Array.isArray(saved) ? saved : [saved]
    const formatted = savedArr.map((it) => ({
      ...it,
      mapeamentoId: objectMapeamentoKey,
      posicao: effectivePositionCode || object?.label || object?.id || "POS",
    }))

    const currentObjectItems = getLocalItems().filter(
      (it) => it.mapeamentoId === objectMapeamentoKey
    )
    const replacedIds = new Set<string>([
      ...formatted.map((it) => it.id),
      ...(editingSlotItems ? editingSlotItems.map((it) => it.id) : []),
    ])
    const remaining = currentObjectItems.filter((it) => !replacedIds.has(it.id))
    const ok = commitObjectItems([...remaining, ...formatted])
    if (ok) {
      setIsItemModalOpen(false)
      setEditingItem(null)
      setEditingSlotItems(null)
      setBatchCoords(null)
    }
    return ok
  }

  const handleDeleteItem = (itemId: string) => {
    if (!isAdmin || !isEditMode) return
    const currentObjectItems = getLocalItems().filter(
      (it) => it.mapeamentoId === objectMapeamentoKey
    )
    const nextObjectItems = currentObjectItems.filter((it) => it.id !== itemId)
    commitObjectItems(nextObjectItems)
  }

  const handleSwapItems = (
    source: { lvl: number; d: number },
    target: { lvl: number; d: number }
  ) => {
    if (!isAdmin || !isEditMode) return
    const all = getLocalItems()
    const objItems = all.filter((it) => it.mapeamentoId === objectMapeamentoKey)
    const channelIds = new Set(
      filterItemsForDriveChannel(
        objItems,
        currentChannel as Parameters<typeof filterItemsForDriveChannel>[1],
        channels as Parameters<typeof filterItemsForDriveChannel>[2],
        objectDisplayName
      ).map((it) => it.id)
    )
    const belongsToChannel = (it: MapeamentoItem) =>
      it.mapeamentoId === objectMapeamentoKey && channelIds.has(it.id)

    const now = new Date().toISOString()
    const srcItems = all.filter(
      (it) => belongsToChannel(it) && it.nivel === source.lvl && it.profundidade === source.d
    )
    const tgtItems = all.filter(
      (it) => belongsToChannel(it) && it.nivel === target.lvl && it.profundidade === target.d
    )
    const others = all.filter(
      (it) =>
        !(belongsToChannel(it) && it.nivel === source.lvl && it.profundidade === source.d) &&
        !(belongsToChannel(it) && it.nivel === target.lvl && it.profundidade === target.d)
    )
    const nextAll = [
      ...srcItems.map((it) => ({
        ...it,
        nivel: target.lvl,
        profundidade: target.d,
        atualizadoEm: now,
      })),
      ...tgtItems.map((it) => ({
        ...it,
        nivel: source.lvl,
        profundidade: source.d,
        atualizadoEm: now,
      })),
      ...others,
    ]
    saveLocalItems(nextAll)
    persistPositionItemsToSupabase(
      objectMapeamentoKey,
      nextAll.filter((it) => it.mapeamentoId === objectMapeamentoKey),
      workspaceId || linkedSystem?.workspaceId
    ).catch(() => {})
    setItemsVersion((v) => v + 1)
  }

  if (!isOpen || !object) return null

  const isOverflow = occupiedCount > capacity

  return (
    <>
      <AnimatePresence>
        <div key="viewer-drivein-overlay" className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-3 transition-colors">
          {/* Backdrop com blur escuro */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="absolute inset-0 bg-slate-950/80 backdrop-blur-md"
          />

          {/* Modal Principal — mesmo layout do Mapeamento de Posições com visualização 3D */}
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="relative w-full max-w-[96vw] 2xl:max-w-[1620px] max-h-[94vh] rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl flex flex-col overflow-hidden text-slate-100"
          >
            {/* ── HEADER ────────────────────────────────────────────────────── */}
            <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-800 bg-slate-950/60 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-md shrink-0 ${
                    isCompartment
                      ? "bg-amber-600/25 border border-amber-500/60 text-amber-300"
                      : "bg-blue-600/25 border border-blue-500/60 text-blue-300"
                  }`}
                >
                  {isCompartment ? <Package size={18} /> : <MapPin size={18} />}
                </div>
                <div className="text-left min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm md:text-base font-bold text-white leading-tight font-mono truncate">
                      {objectDisplayName || effectivePositionCode}
                      {!isCompartment && currentChannel
                        ? ` · ${currentChannel.name || currentChannel.code}`
                        : ""}
                    </h3>
                    {!isCompartment && Boolean(object?.props?.code) && String(object?.props?.code) !== objectDisplayName && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-amber-300 font-bold border border-slate-700">
                        {String(object?.props?.code)}
                      </span>
                    )}
                    {isCompartment && (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Espaço Aberto
                      </span>
                    )}
                    {linkedSystem && (
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded border"
                        style={{
                          backgroundColor: `${linkedSystem.color}22`,
                          borderColor: `${linkedSystem.color}66`,
                          color: "#ffffff",
                        }}
                      >
                        {linkedSystem.icon} {linkedSystem.name} ({linkedSystem.code})
                        {isLinkedOpenSystem
                          ? " · Sistema Livre"
                          : isOriginObject
                          ? " · ORIGEM / CHÃO"
                          : ""}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    {isCompartment ? (
                      <span className="text-[11px] text-slate-400">
                        Armazenamento Aberto • Sem Nível / Profundidade
                      </span>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-400 font-mono">
                          {occupiedCount} / {capacity} Paletes • {levelCount}{" "}
                          {resolvedLevelsConfig.displayName || "Níveis"} ({levelRangeLabel}) •{" "}
                          {depthCount} {resolvedDepthConfig.displayName || "Prof."} ({depthRangeLabel})
                        </span>
                        {isOverflow && (
                          <span className="flex items-center gap-1 rounded-full bg-red-900/40 px-2 py-0.5 text-[9px] font-semibold uppercase text-red-400 border border-red-800/60">
                            <AlertCircle size={10} /> Excesso
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Direita: Ações */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsPrintOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25 transition-colors cursor-pointer"
                  title="Imprimir ficha desta posição com Vista Lateral 3D (estilo G300)"
                >
                  <Printer size={13} />
                  <span className="hidden sm:inline">Imprimir</span>
                </button>

                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setIsEditMode((v) => !v)}
                    className={cn(
                      "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer",
                      isEditMode
                        ? "bg-amber-900/60 border-amber-700 text-amber-300"
                        : "bg-slate-800 border-slate-700 text-slate-400 hover:text-white"
                    )}
                  >
                    {isEditMode ? "✏️ Modo Edição Ativo" : "🔒 Modo Visualização"}
                  </button>
                ) : (
                  <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border bg-slate-800 border-slate-700 text-slate-400">
                    🔒 Modo Visualização
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleClose}
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* ── CORPO DO MODAL: LATERAL ESQUERDA (CANAIS) + ÁREA PRINCIPAL (GRADE & 3D) ──────── */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Barra Lateral Esquerda de Canais do Drive-In */}
              {hasChannelSidebar && (
                <aside className="w-full lg:w-64 xl:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/60 flex flex-col overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between shrink-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Canais ({matchingChannels.length})
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      {levelCount}N × {depthCount}P
                    </span>
                  </div>
                  <div className="p-2.5 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto custom-scrollbar flex-1 min-h-0">
                    {matchingChannels.map((ch, idx) => {
                      const active =
                        currentChannel?.id === ch.id || currentChannel?.code === ch.code
                      const channelSys = resolveSystemForChannel(object, ch, systems)
                      const chKey = ch.id || ch.code
                      const chOcc = channelOccupancyMap.get(chKey) || 0
                      const chCap =
                        Number(ch.capacity) ||
                        Math.max(1, Number(ch.levels) || levelCount) *
                          Math.max(1, Number(ch.depth) || depthCount)

                      return (
                        <button
                          key={ch.id || idx}
                          type="button"
                          onClick={() =>
                            setChannelOverride({
                              objectId: object.id,
                              initialKey: initialChannelKey,
                              channelId: ch.id || ch.code,
                            })
                          }
                          className={cn(
                            "shrink-0 lg:shrink lg:w-full px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center justify-between gap-2 text-left cursor-pointer",
                            active
                              ? "bg-blue-600 border-blue-500 text-white shadow-md shadow-blue-950/50"
                              : channelSys
                              ? "bg-slate-900/90 border-slate-700/80 text-slate-200 hover:bg-slate-800 hover:text-white"
                              : "bg-slate-900/50 border-slate-800 text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                          )}
                          title={
                            channelSys
                              ? `Vinculado ao sistema ${channelSys.code}`
                              : "Canal sem sistema vinculado"
                          }
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {channelSys && (
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                                style={{ backgroundColor: channelSys.color }}
                              />
                            )}
                            <span className="truncate">
                              {ch.name || ch.code || `Canal ${idx + 1}`}
                            </span>
                          </span>
                          <span
                            className={cn(
                              "shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border",
                              active
                                ? "bg-blue-700/80 border-blue-400/40 text-blue-50"
                                : "bg-slate-950/80 border-slate-800 text-slate-400"
                            )}
                          >
                            {chOcc}/{chCap}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </aside>
              )}

              {/* Área Principal (Grade do Canal + Prévia 3D) */}
              <div className="flex-1 min-w-0 overflow-y-auto custom-scrollbar p-4">
                {balanceError && (
                  <div className="mb-3 flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-rose-950/70 border border-rose-700/60 text-xs text-rose-200">
                    <span className="flex items-center gap-2">
                      <AlertCircle size={14} className="text-rose-400 shrink-0" />
                      <span>{balanceError}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setBalanceError("")}
                      className="text-rose-300 hover:text-white"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <LocalErrorBoundary fallbackTitle="Erro ao carregar conteúdo da posição">
                {isCompartment ? (
                  <CompartmentRelationView
                    mapeamentoId={objectMapeamentoKey}
                    positionLabel={String(object.props?.label || object.label || effectivePositionCode)}
                    canEdit={isAdmin && isEditMode}
                    onItemsChanged={() => setItemsVersion((v) => v + 1)}
                    system={linkedSystem}
                    objectId={object.id}
                    allObjects={allObjects}
                    workspaceId={workspaceId}
                    stockControlMode={
                      (object.props?.stockControlMode as "livre" | "vinculado_saldo" | undefined) ??
                      linkedParticipant?.stockControlMode
                    }
                  />
                ) : loading ? (
                  <div className="py-20 flex flex-col items-center justify-center text-slate-400 text-xs gap-3">
                    <span className="animate-spin text-2xl">⏳</span>
                    <span>Sincronizando saldos do canal...</span>
                  </div>
                ) : (
                  <MapeamentoDriveInGrid
                    key={currentChannel?.id || currentChannel?.code || object.id}
                    positionId={positionDisplayName}
                    items={visibleDriveItems}
                    capacity={capacity}
                    levelCount={levelCount}
                    startLevel={1}
                    levelsConfig={resolvedLevelsConfig}
                    depthConfig={resolvedDepthConfig}
                    isBlocked={currentChannel?.status === "bloqueado"}
                    observation={(object.props?.observation as string) || ""}
                    config={driveConfig}
                    isEditModeActive={isAdmin && isEditMode}
                    setIsEditModeActive={setIsEditMode}
                    onAddItem={handleAddItem}
                    onEditItem={handleEditItem}
                    onEditSlot={handleEditSlot}
                    onDeleteItem={handleDeleteItem}
                    onSwapItems={handleSwapItems}
                    onMoveItem={
                      linkedSystem && isAdmin && isEditMode
                        ? (item) => {
                            setBalanceError("")
                            setMoveTarget({ mode: "item", item })
                          }
                        : undefined
                    }
                    onMoveSlot={
                      linkedSystem && isAdmin && isEditMode
                        ? (slotItems) => {
                            setBalanceError("")
                            setMoveTarget({
                              mode: "pallet",
                              items: slotItems,
                              label: slotItems.find((i) => i.idPalete)?.idPalete,
                            })
                          }
                        : undefined
                    }
                    isLoggedIn={isAdmin && isEditMode}
                    sidePreview={
                      <LocalErrorBoundary compact fallbackTitle="Prévia 3D indisponível">
                        <DriveIn3DPreviewFrame
                          object={object}
                          channelId={currentChannel?.id || currentChannel?.code}
                          channelLabel={currentChannel?.name || currentChannel?.code}
                          systems={systems}
                        />
                      </LocalErrorBoundary>
                    }
                  />
                )}
                </LocalErrorBoundary>
              </div>
            </div>
          </motion.div>
        </div>
      </AnimatePresence>

      {/* Sub-modal de inserção / edição de Paletes (Drive-In) */}
      {isItemModalOpen && !isCompartment && (
        <MapeamentoItemModal
          isOpen={isItemModalOpen}
          onClose={() => {
            setIsItemModalOpen(false)
            setEditingItem(null)
            setEditingSlotItems(null)
            setBatchCoords(null)
          }}
          onSave={handleSaveModalItems}
          config={driveConfig}
          posicao={positionDisplayName}
          posicoesDisponiveis={posicoesDisponiveisList}
          nivelInicial={itemCoords.lvl}
          profundidadeInicial={itemCoords.prof}
          levelLabel={resolvedLevelsConfig.items[itemCoords.lvl - 1]?.identifier}
          depthLabel={resolvedDepthConfig.items[itemCoords.prof - 1]?.identifier}
          itemParaEditar={editingItem}
          itensParaEditar={editingSlotItems}
          batchCoords={batchCoords}
          availableStocks={!isOriginObject ? availableStocks : []}
          enforceStockLimit={enforceStockLimit}
        />
      )}

      {/* Modal de Movimentação entre Posições / Canais / Devolução ao Chão */}
      {linkedSystem && object && moveTarget && (
        <SystemPositionMoveModal
          isOpen={Boolean(moveTarget)}
          onClose={() => setMoveTarget(null)}
          system={linkedSystem}
          fromObjectId={object.id}
          fromChannelCode={currentChannel ? String(currentChannel.code || currentChannel.name || currentChannel.id) : undefined}
          allObjects={allObjects}
          target={moveTarget}
          onSuccess={() => setItemsVersion((v) => v + 1)}
        />
      )}

      {/* Modal de Impressão desta Posição / Canal com Vista 3D Lateral */}
      <WorkspacePrintModal
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        objects={allObjects.length > 0 ? allObjects : [object]}
        systems={systems}
        workspaceId={workspaceId}
        levelsConfig={resolvedLevelsConfig}
        depthConfig={resolvedDepthConfig}
        initialObjectIds={[object.id]}
        initialChannelId={!isCompartment ? currentChannel?.id || currentChannel?.code || null : null}
        initialSystemId={linkedSystem?.id || null}
      />
    </>
  )
}
