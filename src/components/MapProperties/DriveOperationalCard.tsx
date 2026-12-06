// ============================================================
// NEXUS ERP — MapProperties / DriveOperationalCard.tsx
// Painel de Configuração Estrutural & Restrições do Drive-In
// MODO MAPEAMENTO & CONFIGURAÇÃO:
// Define a estrutura física, canais, capacidades nominais,
// restrições de armazenagem e parâmetros técnicos de utilização.
// (NÃO executa operações nem cadastra estoques/avarias)
// ============================================================

"use client"

import React, { useMemo, useState, useEffect, useCallback, useRef } from "react"
import { Save, CheckCircle2, AlertCircle, RotateCcw, Loader2 } from "lucide-react"
import type { MapObject } from "../MapLibrary/types"
import type { DimensionConfig, StorageChannel } from "../MapLibrary/dimensionsTypes"
import { DEFAULT_G300_LEVELS_CONFIG, DEFAULT_G300_DEPTH_CONFIG } from "../MapLibrary/dimensionManager"
import { STANDARD_PALLET_MODELS, calculateDrivePhysicalDimensions } from "../MapLibrary/palletModels"
import { ensureDriveChannels } from "../MapLibrary/spatialContainment"
import DriveTunnelPositionsViewer from "./DriveTunnelPositionsViewer"
import ObjectDimensionConfigSection from "./ObjectDimensionConfigSection"
import { useSystemStore } from "../Systems/useSystemStore"
import { findSystemByRef, isOpenSystem } from "@/lib/systemVisuals"
import { getLocalItems } from "@/lib/mapeamentosStorage"
import {
  filterItemsForDriveChannel,
  getChannelOccupiedSlots,
  parsePositionKeyParts,
} from "@/lib/driveOccupancy"

interface DriveDraftState {
  label: string
  parentId: string | undefined
  width: number
  height: number
  props: Record<string, unknown>
}

function buildDriveDraft(obj: MapObject): DriveDraftState {
  const rawProps: Record<string, unknown> = { ...(obj.props || {}) }
  const derivedChannels = ensureDriveChannels({ ...obj, props: rawProps })
  if (!Array.isArray(rawProps.channels) || rawProps.channels.length !== derivedChannels.length) {
    rawProps.channels = derivedChannels
  }
  return {
    label: String(obj.label || ""),
    parentId: obj.parentId,
    width: obj.width,
    height: obj.height,
    props: rawProps,
  }
}

interface DriveOperationalCardProps {
  selectedObject: MapObject
  selectedChannelId?: string | null
  onUpdateObject: (partial: Partial<MapObject>) => void
  onUpdateProp: (key: string, value: unknown) => void
  levelsConfig?: DimensionConfig
  depthConfig?: DimensionConfig
  allObjects?: MapObject[]
  workspaceId?: string
  onCommitAndSave?: (
    objectId: string,
    updater: (currentObj: MapObject) => MapObject
  ) => Promise<{ success: boolean; error?: string }>
  flushDraftRef?: React.MutableRefObject<(() => Promise<boolean>) | null>
  onDirtyChange?: (dirty: boolean) => void
}

export default function DriveOperationalCard({
  selectedObject,
  selectedChannelId,
  onUpdateObject,
  onUpdateProp: _onUpdateProp,
  levelsConfig = DEFAULT_G300_LEVELS_CONFIG,
  depthConfig = DEFAULT_G300_DEPTH_CONFIG,
  allObjects = [],
  workspaceId,
  onCommitAndSave,
  flushDraftRef,
  onDirtyChange,
}: DriveOperationalCardProps) {
  void _onUpdateProp

  // ── Rascunho local: evita auto-save a cada tecla e garante save explícito ──
  const [draft, setDraft] = useState<DriveDraftState>(() => buildDriveDraft(selectedObject))
  const [syncedSource, setSyncedSource] = useState<MapObject>(selectedObject)
  const [isDirty, setIsDirty] = useState(false)
  const [saveState, setSaveState] = useState<{
    status: "idle" | "saving" | "saved" | "error"
    message?: string
    savedAt?: string
  }>({ status: "idle" })

  if (selectedObject !== syncedSource) {
    setSyncedSource(selectedObject)
    if (!isDirty) {
      setDraft(buildDriveDraft(selectedObject))
    }
  }

  const draftAsObject: MapObject = useMemo(
    () => ({
      ...selectedObject,
      label: draft.label,
      parentId: draft.parentId,
      width: draft.width,
      height: draft.height,
      props: draft.props,
    }),
    [selectedObject, draft]
  )

  const markDirty = useCallback(() => {
    setIsDirty(true)
    onDirtyChange?.(true)
    setSaveState((prev) => (prev.status !== "idle" ? { status: "idle" } : prev))
  }, [onDirtyChange])

  const updateDraftObject = useCallback(
    (partial: Partial<DriveDraftState>) => {
      setDraft((prev) => ({
        ...prev,
        ...partial,
        props: partial.props ? { ...prev.props, ...partial.props } : prev.props,
      }))
      markDirty()
    },
    [markDirty]
  )

  const updateDraftProp = useCallback(
    (key: string, value: unknown) => {
      setDraft((prev) => ({
        ...prev,
        props: { ...prev.props, [key]: value },
      }))
      markDirty()
    },
    [markDirty]
  )

  const updateDraftPropsBatch = useCallback(
    (propsPatch: Record<string, unknown>, objectPatch?: Partial<Omit<DriveDraftState, "props">>) => {
      setDraft((prev) => ({
        ...prev,
        ...(objectPatch || {}),
        props: { ...prev.props, ...propsPatch },
      }))
      markDirty()
    },
    [markDirty]
  )

  const props = draft.props
  const code = String(props.code || draft.label || selectedObject.id.slice(0, 8))
  const chao = String(props.chao || "001")
  const bloco = String(props.bloco || "1")
  const lado = String(props.lado || "PAR")
  const responsible = String(props.responsible || "Supervisão Logística G300")
  const purpose = String(props.purpose || "Armazenagem Geral")

  // Vínculos Estruturais (Rua, Bloco, Área Pai)
  const streetId = String(props.streetId || "")
  const streetName = String(props.streetName || "")
  const blocoId = String(props.blocoId || "")

  const streetOptions = useMemo(() => {
    return allObjects.filter(
      (o) =>
        o.classification === "rua" ||
        o.classification === "circulacao" ||
        (o.category === "area" && (o.label || "").toLowerCase().includes("rua"))
    )
  }, [allObjects])

  const blockOptions = useMemo(() => {
    return allObjects.filter(
      (o) =>
        o.classification === "bloco" ||
        (o.category === "area" && (o.label || "").toLowerCase().includes("bloco"))
    )
  }, [allObjects])

  const parentAreaOptions = useMemo(() => {
    return allObjects.filter(
      (o) => (o.category === "area" || o.type === "floor") && o.id !== selectedObject.id
    )
  }, [allObjects, selectedObject.id])

  const handleSelectStreet = (stId: string) => {
    if (!stId) {
      updateDraftPropsBatch({ streetId: undefined, streetName: undefined })
      return
    }
    const found = streetOptions.find((s) => s.id === stId)
    if (found) {
      updateDraftPropsBatch(
        { streetId: found.id, streetName: found.label || found.id },
        found.parentId && !draft.parentId ? { parentId: found.parentId } : undefined
      )
    }
  }

  const handleSelectBlock = (bId: string) => {
    if (!bId) {
      updateDraftProp("blocoId", undefined)
      return
    }
    const found = blockOptions.find((b) => b.id === bId)
    if (found) {
      updateDraftPropsBatch({
        blocoId: found.id,
        bloco: found.label || found.id,
      })
    }
  }

  // Dimensões Estruturais
  const levels = Math.max(1, Number(props.levels || 4))
  const depth = Math.max(1, Number(props.depth || 4))
  const lanes = Math.max(1, Number(props.lanes || 1))

  // Capacidade Nominal Estrita (somente leitura derivada)
  const capacity = levels * depth * lanes
  const palletModelId = String(props.palletModel || "pbr1")
  const selectedPallet =
    STANDARD_PALLET_MODELS.find((m) => m.id === palletModelId) || STANDARD_PALLET_MODELS[0]
  void selectedPallet

  // Limites Físicos & Parâmetros Estruturais
  const maxLoadKgPerPosition = Number(props.maxLoadKgPerPosition || 1200)
  const maxLoadTonPerLane = Number(props.maxLoadTonPerLane || 15)
  const maxHeightPerLevelM = Number(props.maxHeightPerLevelM || 1.65)

  // Controle de Preenchimento & Vínculo de Saldo
  const { systems, linkStorageToSystem, unlinkStorageFromSystem } = useSystemStore(workspaceId)
  const stockControlMode = String(props.stockControlMode || "livre") as "livre" | "vinculado_saldo"
  const stockSystemRef = String(props.stockSystemRef || "")

  // Restrições de Armazenagem & Regras de Utilização
  const allowedCategories = String(
    props.allowedCategories || "Produtos Gerais, Secos, Embalados"
  )
  const forbiddenCategories = String(
    props.forbiddenCategories || "Inflamáveis, Químicos Corrosivos"
  )
  const allowedEquipment = String(
    props.allowedEquipment || "Empilhadeira Retrátil / Patolada com Guia"
  )
  const flowRule = String(props.flowRule || "LIFO (Last-In, First-Out)")

  // Nomenclatura específica DESTE objeto
  const objectLevelsConfig: DimensionConfig =
    (props.levelsConfig as DimensionConfig) || levelsConfig
  const objectDepthConfig: DimensionConfig =
    (props.depthConfig as DimensionConfig) || depthConfig

  const [itemsTick, setItemsTick] = useState(0)
  const [dimensionGuardError, setDimensionGuardError] = useState<string | null>(null)

  useEffect(() => {
    const bump = () => setItemsTick((t) => t + 1)
    window.addEventListener("storage", bump)
    window.addEventListener("nexus:items-updated", bump)
    return () => {
      window.removeEventListener("storage", bump)
      window.removeEventListener("nexus:items-updated", bump)
    }
  }, [])

  const allLocalItems = useMemo(() => {
    void itemsTick
    return getLocalItems()
  }, [itemsTick])

  const objectActiveItems = useMemo(() => {
    return allLocalItems.filter((it) => {
      if ((Number(it.quantidade) || 0) <= 0) return false
      const parsed = parsePositionKeyParts(it.mapeamentoId, workspaceId)
      return parsed.objectId === selectedObject.id
    })
  }, [allLocalItems, selectedObject.id, workspaceId])

  // Canais de Armazenagem do Drive-In (derivados do rascunho atual)
  const channels: StorageChannel[] = useMemo(() => {
    return ensureDriveChannels(draftAsObject)
  }, [draftAsObject])

  const [prevSelectedChannelId, setPrevSelectedChannelId] = useState(selectedChannelId)
  const [expandedChannelId, setExpandedChannelId] = useState<string | null>(() => {
    if (selectedChannelId) {
      const match = channels.find(
        (c) => c.id === selectedChannelId || c.code === selectedChannelId
      )
      return match ? match.id : selectedChannelId
    }
    return channels.length > 0 ? channels[0].id : null
  })

  if (selectedChannelId !== prevSelectedChannelId) {
    setPrevSelectedChannelId(selectedChannelId)
    if (selectedChannelId) {
      const match = channels.find(
        (c) => c.id === selectedChannelId || c.code === selectedChannelId
      )
      setExpandedChannelId(match ? match.id : selectedChannelId)
    }
  }

  const handleUpdateChannelProp = (channelId: string, partial: Partial<StorageChannel>) => {
    const updated = channels.map((c) => (c.id === channelId ? { ...c, ...partial } : c))
    updateDraftProp("channels", updated)
  }

  const handleUpdateChannelName = (channelId: string, newName: string) => {
    handleUpdateChannelProp(channelId, { name: newName })
  }

  const syncChannelSystemMembership = useCallback(
    (
      updatedChannels: StorageChannel[],
      nextDriveRef: string = stockSystemRef,
      nextLabel: string = draft.label || selectedObject.id
    ) => {
      const activeSystemIds = new Set<string>()
      const driveSys = findSystemByRef(nextDriveRef, systems)
      if (driveSys) activeSystemIds.add(driveSys.id)
      updatedChannels.forEach((ch) => {
        const chSys = findSystemByRef(ch.stockSystemRef, systems)
        if (chSys) activeSystemIds.add(chSys.id)
      })

      systems.forEach((s) => {
        const isParticipant = s.participants?.some((p) => p.storageObjectId === selectedObject.id)
        const shouldBeParticipant = activeSystemIds.has(s.id)
        if (shouldBeParticipant && !isParticipant) {
          linkStorageToSystem(s.id, {
            storageObjectId: selectedObject.id,
            storageObjectLabel: String(nextLabel || selectedObject.id),
            storageType: selectedObject.type,
            role: "armazenamento",
            stockControlMode: isOpenSystem(s) ? "livre" : "vinculado_saldo",
            permissions: {
              allowInbound: true,
              allowOutbound: true,
              allowReturnToOrigin: true,
            },
            configuredAt: new Date().toISOString(),
          })
        } else if (!shouldBeParticipant && isParticipant) {
          unlinkStorageFromSystem(s.id, selectedObject.id)
        }
      })
    },
    [
      stockSystemRef,
      draft.label,
      selectedObject.id,
      selectedObject.type,
      systems,
      linkStorageToSystem,
      unlinkStorageFromSystem,
    ]
  )

  // Aplica o modo de controle a todos os canais no rascunho
  const handleApplyModeToAllChannels = (mode: "livre" | "vinculado_saldo", systemRef?: string) => {
    const resolvedRef = mode === "livre" ? "" : (systemRef ?? "")
    const updated = channels.map((c) => ({
      ...c,
      stockControlMode: mode,
      stockSystemRef: mode === "livre" ? "" : (systemRef ?? c.stockSystemRef ?? ""),
    }))
    updateDraftPropsBatch({
      channels: updated,
      stockControlMode: mode,
      stockSystemRef: resolvedRef,
    })
  }

  const handleSaveDraft = useCallback(async (): Promise<boolean> => {
    if (saveState.status === "saving") return false
    setSaveState({ status: "saving" })

    const resolvedChannels = ensureDriveChannels(draftAsObject)
    const finalProps: Record<string, unknown> = {
      ...draft.props,
      channels: resolvedChannels,
    }
    const finalLabel = draft.label
    const finalParentId = draft.parentId
    const finalWidth = draft.width
    const finalHeight = draft.height

    let result: { success: boolean; error?: string } = { success: true }
    if (onCommitAndSave) {
      result = await onCommitAndSave(selectedObject.id, (currentObj) => ({
        ...currentObj,
        label: finalLabel,
        parentId: finalParentId,
        width: finalWidth,
        height: finalHeight,
        props: {
          ...currentObj.props,
          ...finalProps,
        },
      }))
    } else {
      onUpdateObject({
        label: finalLabel,
        parentId: finalParentId,
        width: finalWidth,
        height: finalHeight,
        props: {
          ...selectedObject.props,
          ...finalProps,
        },
      })
    }

    if (result.success) {
      syncChannelSystemMembership(
        resolvedChannels,
        String(finalProps.stockSystemRef || ""),
        finalLabel || selectedObject.id
      )
      setIsDirty(false)
      onDirtyChange?.(false)
      const savedAt = new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
      setSaveState({ status: "saved", savedAt })
      return true
    }

    setSaveState({
      status: "error",
      message: result.error || "Não foi possível salvar as alterações no servidor.",
    })
    return false
  }, [
    saveState.status,
    draftAsObject,
    draft,
    onCommitAndSave,
    selectedObject.id,
    selectedObject.props,
    onUpdateObject,
    syncChannelSystemMembership,
    onDirtyChange,
  ])

  const handleDiscardDraft = useCallback(() => {
    setDraft(buildDriveDraft(selectedObject))
    setIsDirty(false)
    onDirtyChange?.(false)
    setDimensionGuardError(null)
    setSaveState({ status: "idle" })
  }, [selectedObject, onDirtyChange])

  const handleSaveDraftRef = useRef(handleSaveDraft)
  useEffect(() => {
    handleSaveDraftRef.current = handleSaveDraft
  }, [handleSaveDraft])

  useEffect(() => {
    if (!flushDraftRef) return
    if (isDirty) {
      flushDraftRef.current = () => handleSaveDraftRef.current()
    } else if (flushDraftRef.current) {
      flushDraftRef.current = null
    }
    return () => {
      if (flushDraftRef) {
        flushDraftRef.current = null
      }
    }
  }, [flushDraftRef, isDirty])

  // Redimensionamento Físico Dinâmico do Túnel no rascunho
  const getDriveGeometry = (newDepth: number, newLanes: number, modelId: string) => {
    const dims = calculateDrivePhysicalDimensions(newDepth, newLanes, modelId)
    const ppm = Number(draft.props?.pixelsPerMeter) || 20
    return {
      width: Math.round(dims.realWidthM * ppm),
      height: Math.round(dims.realLengthM * ppm),
    }
  }

  const handleUpdateLevels = (newLevels: number) => {
    const val = Math.max(1, newLevels)
    if (val < levels) {
      const blocking = objectActiveItems.filter((it) => (Number(it.nivel) || 0) > val)
      if (blocking.length > 0) {
        setDimensionGuardError(
          `Não é possível reduzir para ${val} níveis: existem ${blocking.length} posição(ões) ocupada(s) acima do nível ${val}.`
        )
        return
      }
    }
    setDimensionGuardError(null)
    updateDraftPropsBatch({
      levels: val,
      capacity: val * depth * lanes,
    })
  }

  const handleUpdateDepth = (newDepth: number) => {
    const val = Math.max(1, newDepth)
    if (val < depth) {
      const blocking = objectActiveItems.filter((it) => (Number(it.profundidade) || 0) > val)
      if (blocking.length > 0) {
        setDimensionGuardError(
          `Não é possível reduzir para ${val} profundidades: existem ${blocking.length} posição(ões) ocupada(s) além da profundidade ${val}.`
        )
        return
      }
    }
    setDimensionGuardError(null)
    const geo = getDriveGeometry(val, lanes, palletModelId)
    updateDraftPropsBatch(
      { depth: val, capacity: levels * val * lanes },
      geo
    )
  }

  const handleUpdateLanes = (newLanes: number) => {
    const val = Math.max(1, newLanes)
    if (val < lanes) {
      const removedChannels = channels.filter((c) => c.laneIndex > val)
      const objLabel = String(draft.label || draft.props?.label || draft.props?.code || "").trim()
      const occupiedRemoved = removedChannels.filter(
        (c) => filterItemsForDriveChannel(objectActiveItems, c, channels, objLabel).length > 0
      )
      if (occupiedRemoved.length > 0) {
        setDimensionGuardError(
          `Não é possível reduzir para ${val} vãos: o(s) canal(is) ${occupiedRemoved
            .map((c) => c.name || c.code)
            .join(", ")} possui(em) paletes ativos.`
        )
        return
      }
    }
    setDimensionGuardError(null)
    const geo = getDriveGeometry(depth, val, palletModelId)
    const nextChannels = ensureDriveChannels({
      ...draftAsObject,
      props: { ...draft.props, lanes: val },
    })
    updateDraftPropsBatch(
      { lanes: val, capacity: levels * depth * val, channels: nextChannels },
      geo
    )
  }

  const handleSelectPalletModel = (modelId: string) => {
    const geo = getDriveGeometry(depth, lanes, modelId)
    updateDraftPropsBatch({ palletModel: modelId }, geo)
  }

  const tunnelDims = calculateDrivePhysicalDimensions(depth, lanes, palletModelId)

  return (
    <div className="space-y-3.5 p-3.5 bg-slate-950/60 rounded-xl border border-slate-800 text-slate-100 text-xs">
      {/* ── 1. IDENTIFICAÇÃO & LOCALIZAÇÃO FÍSICA ──────────────── */}
      <div className="space-y-2 pb-2.5 border-b border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase font-bold text-amber-500 tracking-wider">
            Estrutura de Armazenagem · Drive-In
          </span>
          <span className="text-[9px] bg-slate-900 border border-slate-700/80 text-slate-300 font-mono px-1.5 py-0.5 rounded">
            LIFO
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-slate-400 block mb-0.5">Código Técnico</label>
            <input
              type="text"
              value={code}
              onChange={(e) => updateDraftProp("code", e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-xs text-amber-300 font-bold focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400 block mb-0.5">Nome / Etiqueta</label>
            <input
              type="text"
              value={draft.label}
              onChange={(e) => updateDraftObject({ label: e.target.value })}
              placeholder="Ex: Drive Sul 01"
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[11px] bg-slate-900/80 p-2 rounded-lg border border-slate-800/60">
          <div>
            <span className="text-[9px] text-slate-500 block">Chão / Corredor</span>
            <input
              type="text"
              value={chao}
              onChange={(e) => updateDraftProp("chao", e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 font-mono mt-0.5"
            />
          </div>
          <div>
            <span className="text-[9px] text-slate-500 block">Bloco Físico</span>
            <input
              type="text"
              value={bloco}
              onChange={(e) => updateDraftProp("bloco", e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 font-mono mt-0.5"
            />
          </div>
          <div>
            <span className="text-[9px] text-slate-500 block">Lado</span>
            <select
              value={lado}
              onChange={(e) => updateDraftProp("lado", e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-xs text-slate-200 mt-0.5"
            >
              <option value="PAR">PAR</option>
              <option value="IMPAR">ÍMPAR</option>
              <option value="G">G (Esquerdo)</option>
              <option value="D">D (Direito)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <div>
            <label className="text-[9px] text-slate-400 block mb-0.5">Finalidade de Armazenagem</label>
            <select
              value={purpose}
              onChange={(e) => updateDraftProp("purpose", e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
            >
              <option value="Armazenagem Geral">Armazenagem Geral</option>
              <option value="Triagem de Avarias">Triagem de Avarias</option>
              <option value="Quarentena Técnica">Quarentena Técnica</option>
              <option value="Pulmão de Entrada">Pulmão de Entrada</option>
              <option value="Staging de Expedição">Staging de Expedição</option>
            </select>
          </div>
          <div>
            <label className="text-[9px] text-slate-400 block mb-0.5">Responsável Técnico</label>
            <input
              type="text"
              value={responsible}
              onChange={(e) => updateDraftProp("responsible", e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
            />
          </div>
        </div>
      </div>

      {/* ── 2. VÍNCULO ESTRUTURAL & ENDEREÇAMENTO (RUA & BLOCO) ──── */}
      <div className="space-y-2 p-2.5 bg-amber-950/20 rounded-lg border border-amber-800/40">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase font-bold text-amber-400 tracking-wider flex items-center gap-1.5">
            <span>🔗</span>
            <span>Vínculo Estrutural & Endereçamento</span>
          </span>
          {streetName && (
            <span className="text-[9px] bg-amber-900/60 text-amber-300 border border-amber-700/50 px-1.5 py-0.2 rounded font-mono">
              🛣️ {streetName}
            </span>
          )}
        </div>

        {/* Seleção da Rua / Corredor de Acesso */}
        <div className="space-y-1">
          <label className="text-[10px] text-slate-300 font-medium flex items-center justify-between">
            <span>Rua / Corredor de Acesso</span>
            {streetId && (
              <button
                type="button"
                onClick={() => handleSelectStreet("")}
                className="text-[9px] text-red-400 hover:text-red-300"
              >
                Desvincular
              </button>
            )}
          </label>
          <select
            value={streetId}
            onChange={(e) => handleSelectStreet(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 font-medium focus:outline-none focus:border-amber-500"
          >
            <option value="">— Selecionar Rua no Mapa —</option>
            {streetOptions.map((st) => (
              <option key={st.id} value={st.id}>
                🛣️ {st.label || st.id} ({st.classification || "rua"})
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 mt-1">
            <input
              type="text"
              placeholder="Ou digite o nome da rua (ex: Rua 01)..."
              value={streetName}
              onChange={(e) => updateDraftProp("streetName", e.target.value)}
              className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-[11px] text-slate-300 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* Seleção do Bloco Estrutural e Área Pai */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-amber-900/30">
          <div>
            <label className="text-[9px] text-slate-400 block mb-0.5">Bloco Estrutural</label>
            <select
              value={blocoId}
              onChange={(e) => handleSelectBlock(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded px-1.5 py-1 text-[11px] text-slate-200"
            >
              <option value="">— Selecionar Bloco —</option>
              {blockOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  🧱 {b.label || b.id}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[9px] text-slate-400 block mb-0.5">Área / Galpão Pai</label>
            <select
              value={draft.parentId || ""}
              onChange={(e) => updateDraftObject({ parentId: e.target.value || undefined })}
              className="w-full bg-slate-900 border border-slate-800 rounded px-1.5 py-1 text-[11px] text-slate-200"
            >
              <option value="">— Nível Raiz / Sem Pai —</option>
              {parentAreaOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.type === "floor" ? "🏢" : "📐"} {p.label || p.id}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Visualizador de Endereço Hierárquico Completo */}
        <div className="mt-1 p-1.5 bg-slate-950/70 rounded border border-slate-800/80 text-[10px] text-slate-400 flex items-center gap-1 font-mono">
          <span className="text-amber-400">Hierarquia:</span>
          <span className="text-slate-300 truncate">
            {draft.parentId ? "Galpão" : "Raiz"} ➔ {bloco ? `Bloco ${bloco}` : "Bloco 1"} ➔ {streetName ? streetName : "Sem Rua"} ➔ {code}
          </span>
        </div>
      </div>

      {/* ── 2. ESTRUTURA FÍSICA & DIMENSÕES ────────────────────── */}
      <div className="space-y-2 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
          Estrutura Física & Dimensões
        </span>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="text-[10px] text-slate-500 block">Níveis Verticais</label>
            <input
              type="number"
              min={1}
              max={12}
              value={levels}
              onChange={(e) => handleUpdateLevels(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-xs text-amber-400 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500 block">Profundidade</label>
            <input
              type="number"
              min={1}
              max={20}
              value={depth}
              onChange={(e) => handleUpdateDepth(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-xs text-amber-400 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500 block">Vãos Frontais</label>
            <input
              type="number"
              min={1}
              max={10}
              value={lanes}
              onChange={(e) => handleUpdateLanes(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-xs text-amber-400 font-bold"
            />
          </div>
        </div>

        {dimensionGuardError && (
          <div className="p-2 rounded bg-red-950/70 border border-red-700/60 text-[10px] text-red-200 flex items-center justify-between gap-2">
            <span>{dimensionGuardError}</span>
            <button
              type="button"
              onClick={() => setDimensionGuardError(null)}
              className="text-red-300 hover:text-white font-bold px-1 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Pallet de Referência */}
        <div className="pt-1.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400">Pallet de Referência:</span>
            <span className="text-[10px] font-mono text-cyan-400">
              {tunnelDims.realWidthM.toFixed(2)}m larg. × {tunnelDims.realLengthM.toFixed(2)}m comp.
            </span>
          </div>
          <select
            value={palletModelId}
            onChange={(e) => handleSelectPalletModel(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
          >
            {STANDARD_PALLET_MODELS.map((m) => (
              <option key={m.id} value={m.id} className="bg-slate-900 text-slate-200">
                {m.name} ({m.widthM.toFixed(2)}m × {m.lengthM.toFixed(2)}m)
              </option>
            ))}
          </select>
          <p className="text-[9px] text-slate-500">
            Dimensionamento proporcional com folgas ABNT/RMI (12cm entre pallets + 20cm embocadura + 40cm trilhos).
          </p>
        </div>
      </div>

      {/* ── 3. CANAIS DE ARMAZENAGEM (VÃOS / TÚNEIS) ───────────── */}
      <div className="space-y-2 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px]">🏷️</span>
            <span className="text-[10px] uppercase font-bold text-amber-400 tracking-wider">
              Canais de Armazenagem ({channels.length})
            </span>
          </div>
          <span className="text-[9px] text-slate-400 font-mono">
            {lanes} vão(s) frontal(is)
          </span>
        </div>

        <p className="text-[10px] text-slate-400 leading-tight">
          Cada canal possui código único global e exibe a ocupação real calculada diretamente das posições ativas:
        </p>

        <div className="space-y-2">
          {channels.map((chan) => {
            const isExpanded = expandedChannelId === chan.id
            const hasChannelOverride =
              chan.stockControlMode === "livre" || chan.stockControlMode === "vinculado_saldo"
            const chanMode = chan.stockControlMode ?? stockControlMode
            const chanSys = hasChannelOverride
              ? chan.stockSystemRef ?? ""
              : chan.stockSystemRef ?? stockSystemRef
            const resolvedChanSys = findSystemByRef(chanSys, systems)
            const isChanOpenSys = isOpenSystem(resolvedChanSys)
            const realOccupiedSlots = getChannelOccupiedSlots(
              draftAsObject,
              chan,
              channels,
              objectActiveItems,
              false
            )
            const occupiedCount = realOccupiedSlots.length

            return (
              <div
                key={chan.id}
                className={`p-2.5 rounded-lg border transition-all ${
                  isExpanded
                    ? "bg-slate-950 border-amber-500/50 shadow-lg ring-1 ring-amber-500/20"
                    : "bg-slate-950/70 border-slate-800/80 hover:border-slate-700"
                } space-y-2`}
              >
                {/* Header do Canal */}
                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    {resolvedChanSys && (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
                        style={{ backgroundColor: resolvedChanSys.color }}
                        title={`Sistema: ${resolvedChanSys.name}`}
                      />
                    )}
                    <span
                      className="text-[10px] font-mono text-amber-300 font-bold truncate max-w-[155px]"
                      title={`Código técnico: ${chan.code}`}
                    >
                      {chan.name?.trim() || chan.code}
                    </span>
                    <span className="text-[9px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded font-mono">
                      Vão {chan.laneIndex}
                    </span>
                  </div>

                  {/* Badges de Modo e Ocupação */}
                  <div className="flex items-center gap-1.5">
                    {resolvedChanSys ? (
                      <span
                        className="text-[9px] font-semibold px-1.5 py-0.5 rounded border"
                        style={{
                          backgroundColor: `${resolvedChanSys.color}22`,
                          borderColor: `${resolvedChanSys.color}66`,
                          color: "#f8fafc",
                        }}
                      >
                        {resolvedChanSys.icon} {resolvedChanSys.code}
                        {isChanOpenSys ? " · Livre" : ""}
                      </span>
                    ) : (
                      <span
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                          chanMode === "vinculado_saldo"
                            ? "bg-blue-950/80 text-blue-300 border-blue-700/60"
                            : "bg-emerald-950/60 text-emerald-300 border-emerald-700/50"
                        }`}
                      >
                        {chanMode === "vinculado_saldo" ? "🔒 Saldo" : "🟢 Livre"}
                      </span>
                    )}

                    {occupiedCount > 0 && (
                      <span className="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded font-mono font-bold animate-pulse">
                        {occupiedCount} 📦
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedChannelId(isExpanded ? null : chan.id)}
                      className="text-[10px] text-slate-400 hover:text-white px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 transition-colors"
                      title={isExpanded ? "Recolher canal" : "Configurar e testar canal"}
                    >
                      {isExpanded ? "▲ Fechar" : "▼ Ajustar & Testar"}
                    </button>
                  </div>
                </div>

                {/* Nome do Canal */}
                <input
                  type="text"
                  value={chan.name}
                  onChange={(e) => handleUpdateChannelName(chan.id, e.target.value)}
                  placeholder="Nome do Canal (ex: Canal MKLOG, Canal Jaqueline)"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded px-2 py-1 text-xs text-amber-300 font-semibold focus:outline-none focus:border-amber-500"
                />

                {/* Opções Expandidas do Canal (Controle Individual + Teste de Preenchimento) */}
                {isExpanded && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-2.5 animate-in fade-in duration-150">
                    {/* ── CONTROLE DE PREENCHIMENTO INDIVIDUAL DESTE CANAL ── */}
                    <div className="bg-slate-900/90 p-2 rounded border border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold text-slate-300 flex items-center gap-1">
                          <span>🔐</span>
                          <span>Controle deste Canal:</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                              hasChannelOverride
                                ? "bg-amber-950/60 border-amber-700/50 text-amber-300"
                                : "bg-slate-950 border-slate-800 text-slate-400"
                            }`}
                          >
                            {hasChannelOverride
                              ? chanMode === "vinculado_saldo"
                                ? isChanOpenSys
                                  ? "Individual · Sist. Livre"
                                  : "Individual · Saldo"
                                : "Individual · Livre"
                              : "Herdado do Drive"}
                          </span>
                          {hasChannelOverride && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = channels.map((c) =>
                                  c.id === chan.id
                                    ? { ...c, stockControlMode: undefined, stockSystemRef: undefined }
                                    : c
                                )
                                updateDraftProp("channels", updated)
                              }}
                              className="text-[9px] text-slate-400 hover:text-white underline cursor-pointer"
                              title="Remover regra individual e voltar a seguir a regra geral do Drive-In"
                            >
                              Seguir geral
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            const updated = channels.map((c) =>
                              c.id === chan.id
                                ? { ...c, stockControlMode: "livre" as const, stockSystemRef: "" }
                                : c
                            )
                            updateDraftProp("channels", updated)
                          }}
                          className={`px-2 py-1 rounded text-[10px] font-semibold border text-center transition-colors ${
                            chanMode === "livre"
                              ? "bg-slate-700 border-slate-500 text-white shadow-sm"
                              : "bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700"
                          }`}
                        >
                          🟢 Livre
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = channels.map((c) =>
                              c.id === chan.id
                                ? {
                                    ...c,
                                    stockControlMode: "vinculado_saldo" as const,
                                    stockSystemRef: c.stockSystemRef ?? "",
                                  }
                                : c
                            )
                            updateDraftProp("channels", updated)
                          }}
                          className={`px-2 py-1 rounded text-[10px] font-semibold border text-center transition-colors ${
                            chanMode === "vinculado_saldo"
                              ? "bg-blue-900/80 border-blue-500 text-blue-200 shadow-sm"
                              : "bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700"
                          }`}
                        >
                          🔗 Vincular Sistema
                        </button>
                      </div>

                      {/* Dropdown de Sistema para este Canal */}
                      {chanMode === "vinculado_saldo" && (
                        <div className="pt-1.5 space-y-1">
                          <label className="text-[9px] text-blue-300 font-medium block">
                            Sistema Vinculado a este Canal:
                          </label>
                          <select
                            value={chanSys}
                            onChange={(e) => {
                              const chosenCode = e.target.value
                              const updated = channels.map((c) =>
                                c.id === chan.id
                                  ? {
                                      ...c,
                                      stockControlMode: "vinculado_saldo" as const,
                                      stockSystemRef: chosenCode,
                                    }
                                  : c
                              )
                              updateDraftProp("channels", updated)
                            }}
                            className="w-full bg-blue-950/70 border border-blue-700/60 rounded px-2 py-1 text-[11px] text-blue-100 font-semibold focus:outline-none focus:border-blue-400"
                          >
                            <option value="">— Selecionar Sistema —</option>
                            {systems.map((s) => (
                              <option key={s.id} value={s.code}>
                                {s.icon} {s.name} ({s.code}) {isOpenSystem(s) ? "· Sistema Livre (Sem Saldo)" : "· Com Saldo"}
                              </option>
                            ))}
                          </select>
                          {resolvedChanSys && isChanOpenSys && (
                            <p className="text-[9px] text-emerald-300 leading-tight">
                              Sistema Livre: sem registro de saldo — posições preenchidas diretamente e visualizadas pela cor do sistema.
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* ── OCUPAÇÃO REAL DAS POSIÇÕES (2D & 3D) ── */}
                    <div className="bg-slate-950/60 p-2 rounded border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-amber-300 uppercase tracking-wide">
                          Ocupação Real das Posições
                        </span>
                        <span className="text-[9px] font-mono text-amber-400">
                          {occupiedCount}/{levels * depth} ocupados
                        </span>
                      </div>

                      <p className="text-[9px] text-slate-400 leading-tight">
                        Visualização em tempo real vinculada às ocupações ativas (movimentações são feitas no Modo Visualizador).
                      </p>

                      {/* Grade Visual dos Slots: Níveis (de cima para baixo N4..N1) x Profundidades (P1..P4) */}
                      <div className="space-y-1 bg-slate-950/80 p-1.5 rounded border border-slate-800">
                        {Array.from({ length: levels }, (_, lIdx) => {
                          const lvlNum = levels - lIdx // Nível mais alto no topo
                          const isFloorLevel = lvlNum === 1
                          return (
                            <div key={lvlNum} className="flex items-center gap-1">
                              <span
                                className={`text-[8px] font-mono font-bold w-9 flex-shrink-0 text-right ${
                                  isFloorLevel ? "text-amber-400" : "text-slate-500"
                                }`}
                                title={isFloorLevel ? "Nível 1: Chão / Piso do armazém (sem trilho aéreo)" : `Nível ${lvlNum}: Trilho aéreo suspenso`}
                              >
                                {isFloorLevel ? "N1 [Piso]" : `N${lvlNum}`}
                              </span>
                              <div className="grid grid-flow-col auto-cols-fr gap-1 flex-1">
                                {Array.from({ length: depth }, (_, dIdx) => {
                                  const depNum = depth - dIdx
                                  const isOccupied = realOccupiedSlots.some(
                                    (p) => p.level === lvlNum && p.depth === depNum
                                  )

                                  return (
                                    <div
                                      key={depNum}
                                      className={`h-6 rounded text-[8px] font-mono font-bold flex items-center justify-center gap-0.5 border ${
                                        isOccupied
                                          ? "bg-amber-500 border-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300"
                                          : "bg-slate-900 border-slate-800 text-slate-500"
                                      }`}
                                      title={`Nível ${lvlNum} (${isFloorLevel ? "Piso" : "Trilho Aéreo"}) · Profundidade ${depNum} (${isOccupied ? "Ocupado com estoque real" : "Vazio"})`}
                                    >
                                      {isOccupied ? "📦" : `P${depNum}`}
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* ── 4. CAPACIDADES NOMINAIS & LIMITES DE CARGA ─────────── */}
      <div className="space-y-2 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
          Capacidade Nominal & Limites Físicos
        </span>

        {/* Capacidade Nominal Calculada */}
        <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-lg flex items-center justify-between">
          <div>
            <span className="text-[11px] text-amber-300 font-medium block">
              Capacidade Nominal Total:
            </span>
            <span className="text-[9px] text-slate-400">
              {levels} Níveis × {depth} Profundidades {lanes > 1 ? `× ${lanes} Vãos` : ""}
            </span>
          </div>
          <span className="font-mono font-bold text-amber-400 text-sm">
            {capacity} pallets
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[10px]">
          <div>
            <label className="text-slate-400 block mb-0.5">Carga Máx / Posição</label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={maxLoadKgPerPosition}
                onChange={(e) => updateDraftProp("maxLoadKgPerPosition", Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-right font-mono text-slate-200"
              />
              <span className="text-slate-500 text-[9px]">kg</span>
            </div>
          </div>
          <div>
            <label className="text-slate-400 block mb-0.5">Carga Máx / Vão</label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={maxLoadTonPerLane}
                onChange={(e) => updateDraftProp("maxLoadTonPerLane", Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-right font-mono text-slate-200"
              />
              <span className="text-slate-500 text-[9px]">ton</span>
            </div>
          </div>
          <div>
            <label className="text-slate-400 block mb-0.5">Altura Útil Máx</label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.05"
                value={maxHeightPerLevelM}
                onChange={(e) => updateDraftProp("maxHeightPerLevelM", Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-right font-mono text-slate-200"
              />
              <span className="text-slate-500 text-[9px]">m</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── 5. RESTRIÇÕES DE ARMAZENAGEM & REGRAS DE USO ──────── */}
      <div className="space-y-2 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
          Restrições de Armazenagem & Regras
        </span>

        <div className="space-y-1.5">
          <div>
            <label className="text-[10px] text-slate-400 block mb-0.5">
              Categorias de Produtos Permitidos
            </label>
            <input
              type="text"
              value={allowedCategories}
              onChange={(e) => updateDraftProp("allowedCategories", e.target.value)}
              placeholder="Ex: Secos, Alimentos, Embalados"
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="text-[10px] text-slate-400 block mb-0.5">
              Categorias Proibidas / Restritas
            </label>
            <input
              type="text"
              value={forbiddenCategories}
              onChange={(e) => updateDraftProp("forbiddenCategories", e.target.value)}
              placeholder="Ex: Inflamáveis, Corrosivos, Perecíveis"
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-red-300 focus:outline-none focus:border-red-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <div>
              <label className="text-[9px] text-slate-400 block mb-0.5">Equipamento Compatível</label>
              <input
                type="text"
                value={allowedEquipment}
                onChange={(e) => updateDraftProp("allowedEquipment", e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
              />
            </div>
            <div>
              <label className="text-[9px] text-slate-400 block mb-0.5">Regra de Fluxo Físico</label>
              <select
                value={flowRule}
                onChange={(e) => updateDraftProp("flowRule", e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
              >
                <option value="LIFO (Last-In, First-Out)">LIFO (Drive-In)</option>
                <option value="FIFO (First-In, First-Out)">FIFO (Drive-Through)</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* ── 6. CONTROLE DE ACESSO A PREENCHIMENTO ────────────── */}
      <div className="space-y-2.5 p-2.5 rounded-lg border border-slate-700/60"
        style={{ background: stockControlMode === "vinculado_saldo" ? "rgba(16,30,54,0.85)" : "rgba(15,23,42,0.80)" }}>
        {/* Cabeçalho */}
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase font-bold tracking-wider flex items-center gap-1.5"
            style={{ color: stockControlMode === "vinculado_saldo" ? "#60a5fa" : "#94a3b8" }}>
            <span>🔐</span>
            <span>Controle Geral do Drive-In</span>
          </span>
          {/* Badge de modo atual */}
          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded font-mono border ${
            stockControlMode === "vinculado_saldo"
              ? "bg-blue-900/60 border-blue-700/50 text-blue-300"
              : "bg-slate-800/80 border-slate-700/50 text-slate-400"
          }`}>
            {stockControlMode === "vinculado_saldo" ? "Saldo Obrigatório" : "Livre"}
          </span>
        </div>

        {/* Seleção do modo — radio visual */}
        <div className="space-y-1.5">
          <p className="text-[10px] text-slate-400">
            Regra padrão para canais que não tiverem configuração individual definida. Canais com regra própria sempre têm prioridade sobre este padrão geral:
          </p>

          {/* Opção: Livre */}
          <button
            type="button"
            onClick={() => {
              updateDraftPropsBatch({
                stockControlMode: "livre",
                stockSystemRef: "",
              })
            }}
            className={`w-full flex items-start gap-2.5 p-2 rounded-lg border text-left transition-colors ${
              stockControlMode === "livre"
                ? "bg-slate-800/80 border-slate-600 ring-1 ring-slate-500/60"
                : "bg-slate-900/50 border-slate-800/60 hover:border-slate-700"
            }`}
          >
            <span className={`mt-0.5 w-3.5 h-3.5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${
              stockControlMode === "livre"
                ? "border-slate-400 bg-slate-400"
                : "border-slate-600 bg-transparent"
            }`}>
              {stockControlMode === "livre" && (
                <span className="w-1.5 h-1.5 rounded-full bg-slate-950 block" />
              )}
            </span>
            <div>
              <span className={`text-[11px] font-semibold block ${
                stockControlMode === "livre" ? "text-slate-200" : "text-slate-500"
              }`}>Livre — sem verificação de saldo</span>
              <span className="text-[9px] text-slate-500 leading-tight">
                As posições podem ser preenchidas manualmente, sem consulta ao sistema de saldo.
                Indicado para Drives de uso interno, triagem ou quarentena.
              </span>
            </div>
          </button>

          {/* Opção: Vinculado ao Saldo */}
          <button
            type="button"
            onClick={() => updateDraftProp("stockControlMode", "vinculado_saldo")}
            className={`w-full flex items-start gap-2.5 p-2 rounded-lg border text-left transition-colors ${
              stockControlMode === "vinculado_saldo"
                ? "bg-blue-950/50 border-blue-700/60 ring-1 ring-blue-600/40"
                : "bg-slate-900/50 border-slate-800/60 hover:border-slate-700"
            }`}
          >
            <span className={`mt-0.5 w-3.5 h-3.5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${
              stockControlMode === "vinculado_saldo"
                ? "border-blue-400 bg-blue-400"
                : "border-slate-600 bg-transparent"
            }`}>
              {stockControlMode === "vinculado_saldo" && (
                <span className="w-1.5 h-1.5 rounded-full bg-slate-950 block" />
              )}
            </span>
            <div>
              <span className={`text-[11px] font-semibold block ${
                stockControlMode === "vinculado_saldo" ? "text-blue-300" : "text-slate-500"
              }`}>Vinculado a um Sistema — Saldo ou Sistema Livre</span>
              <span className="text-[9px] text-slate-500 leading-tight">
                Associa este Drive-In a um sistema do workspace. Sistemas com Saldo exigem saldo no chão; Sistemas Livres permitem preenchimento direto sem saldo prévio.
              </span>
            </div>
          </button>
        </div>

        {/* Campo: Sistema Vinculado — aparece só quando vinculado */}
        {stockControlMode === "vinculado_saldo" && (() => {
          const driveSelectedSys = findSystemByRef(stockSystemRef, systems)
          const isDriveSelectedOpen = isOpenSystem(driveSelectedSys)
          return (
            <div className="pt-1.5 border-t border-blue-900/40 space-y-1.5 animate-in fade-in duration-200">
              <label className="text-[10px] text-blue-300 font-medium flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <span>📋</span>
                  <span>Sistema Vinculado</span>
                </span>
                {stockSystemRef && (
                  <span className="text-[9px] text-blue-400 font-mono">
                    {stockSystemRef}
                  </span>
                )}
              </label>

              {/* Dropdown com os Sistemas do Catálogo */}
              <select
                value={stockSystemRef}
                onChange={(e) => {
                  updateDraftProp("stockSystemRef", e.target.value)
                }}
                className="w-full bg-blue-950/60 border border-blue-700/60 rounded px-2 py-1 text-xs text-blue-100 font-semibold focus:outline-none focus:border-blue-400"
              >
                <option value="">— Selecionar Sistema —</option>
                {systems.map((s) => (
                  <option key={s.id} value={s.code}>
                    {s.icon} {s.name} ({s.code}){" "}
                    {isOpenSystem(s)
                      ? "· Sistema Livre (Sem Saldo)"
                      : s.originStorageLabel
                      ? `— Origem: ${s.originStorageLabel}`
                      : "· Com Saldo"}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={stockSystemRef}
                  onChange={(e) => updateDraftProp("stockSystemRef", e.target.value)}
                  placeholder="Ou digite o código do sistema (ex: AVARIAS_G300, RETRABALHO)..."
                  className="w-full bg-blue-950/40 border border-blue-800/50 rounded px-2 py-0.5 text-[11px] text-blue-200 placeholder-blue-800/70 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <p className="text-[9px] text-blue-400/80 leading-tight">
                {isDriveSelectedOpen
                  ? "Sistema Livre: não exige registro de saldo no chão. Os canais recebem a cor deste sistema e alimentam o Confronto."
                  : "Sistema com Saldo: requer saldo registrado no objeto CHÃO/Origem antes de alocar mercadorias neste Drive."}
              </p>
            </div>
          )
        })()}

        {/* Botão de Aplicação Rápida em Lote */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => handleApplyModeToAllChannels(stockControlMode, stockSystemRef)}
            className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-[10px] font-bold text-amber-300 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
          >
            <span>⚡</span>
            <span>Aplicar este Modo a Todos os Canais ({channels.length})</span>
          </button>
        </div>

        {/* Aviso de escopo */}
        <div className="flex items-start gap-1.5 p-1.5 bg-amber-950/30 border border-amber-900/40 rounded text-[9px] text-amber-700/80 leading-tight">
          <span className="text-amber-600 flex-shrink-0 mt-0.5">⚠️</span>
          <span>
            Esta é uma <strong className="text-amber-600">configuração estrutural</strong>. O controle
            efetivo de saldo será aplicado pelo módulo operacional futuro — não pelo editor de mapeamento.
          </span>
        </div>
      </div>

      {/* ── 7. NOMENCLATURA & IDENTIFICAÇÃO DE DIMENSÕES ──────── */}
      <ObjectDimensionConfigSection
        levelsCount={levels}
        depthCount={depth}
        objectLevelsConfig={objectLevelsConfig}
        objectDepthConfig={objectDepthConfig}
        onUpdateProp={updateDraftProp}
      />

      {/* ── 8. INSPETOR ESTRUTURAL DE ENDEREÇAMENTO ───────────── */}
      <DriveTunnelPositionsViewer
        structureId={selectedObject.id}
        structureCode={code}
        levelsCount={levels}
        depthCount={depth}
        capacity={capacity}
        levelsConfig={objectLevelsConfig}
        depthConfig={objectDepthConfig}
        channels={channels}
      />

      {/* ── BARRA FIXA DE SALVAMENTO EXPLÍCITO DO DRIVE-IN / CANAL ── */}
      <div
        className={`sticky bottom-1 z-30 rounded-xl border p-2.5 backdrop-blur-md shadow-2xl transition-colors space-y-2 ${
          saveState.status === "error"
            ? "bg-rose-950/95 border-rose-500/40"
            : isDirty
            ? "bg-[#0c121e]/95 border-amber-500/40"
            : saveState.status === "saved"
            ? "bg-[#0c121e]/95 border-emerald-500/40"
            : "bg-[#0c121e]/95 border-white/[0.08]"
        }`}
      >
        {/* Status / Mensagem de garantia */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          {saveState.status === "saving" ? (
            <span className="flex items-center gap-1.5 text-sky-300 font-normal">
              <Loader2 size={13} className="animate-spin shrink-0" />
              <span>Salvando e validando no servidor...</span>
            </span>
          ) : saveState.status === "error" ? (
            <span className="flex items-center gap-1.5 text-rose-300 font-normal">
              <AlertCircle size={13} className="shrink-0" />
              <span className="truncate">{saveState.message}</span>
            </span>
          ) : saveState.status === "saved" && !isDirty ? (
            <span className="flex items-center gap-1.5 text-emerald-300 font-normal">
              <CheckCircle2 size={13} className="shrink-0" />
              <span>Salvo no servidor ({saveState.savedAt})</span>
            </span>
          ) : isDirty ? (
            <span className="flex items-center gap-1.5 text-amber-300 font-normal">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
              <span>Alterações pendentes no Drive-In / Canal</span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-slate-400 font-light">
              <CheckCircle2 size={13} className="text-emerald-400/70 shrink-0" />
              <span>Drive-In e canais sincronizados</span>
            </span>
          )}
        </div>

        {/* Botões */}
        <div className="flex flex-wrap items-center gap-2">
          {isDirty && saveState.status !== "saving" && (
            <button
              type="button"
              onClick={handleDiscardDraft}
              className="px-2.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 hover:text-white text-[11px] font-normal flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              title="Descartar alterações não salvas"
            >
              <RotateCcw size={12} />
              <span>Descartar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleSaveDraft()}
            disabled={saveState.status === "saving"}
            className={`flex-1 py-2 px-3 rounded-lg text-[11px] font-normal flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              saveState.status === "error"
                ? "bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200"
                : isDirty
                ? "bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 shadow-lg shadow-emerald-950/30"
                : "bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 hover:text-white"
            }`}
          >
            {saveState.status === "saving" ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Salvando...</span>
              </>
            ) : saveState.status === "error" ? (
              <>
                <Save size={13} />
                <span>Tentar Salvar Novamente</span>
              </>
            ) : isDirty ? (
              <>
                <Save size={13} />
                <span>Salvar Drive-In / Canal</span>
              </>
            ) : (
              <>
                <Save size={13} />
                <span>Salvar Agora</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
