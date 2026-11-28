// ============================================================
// NEXUS ERP — Systems / SystemPositionMoveModal.tsx
// Modal Unificado de Movimentação entre Posições, Canais e Chão (Origem)
// Garante conservação estrita de saldo:
//   Entradas - Saídas = Origem (Chão) + Σ Posições
// ============================================================

"use client"

import React, { useState, useMemo, useEffect } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Send, X, AlertCircle, Layers, Package } from "lucide-react"
import type { BusinessSystem } from "./types"
import type { MapObject } from "../MapLibrary/types"
import type { MapeamentoItem } from "@/lib/mapeamentosStorage"
import { ensureDriveChannels } from "../MapLibrary/spatialContainment"
import { resolveSystemForChannel } from "@/lib/systemVisuals"
import {
  getOriginObjectId,
  moveSkuBetweenSystemPositions,
  movePalletGroupBetweenSystemPositions,
} from "./systemBalanceService"
import { cn } from "@/lib/utils"

export type MoveTargetPayload =
  | { mode: "item"; item: MapeamentoItem }
  | { mode: "pallet"; items: MapeamentoItem[]; label?: string }

interface SystemPositionMoveModalProps {
  isOpen: boolean
  onClose: () => void
  system: BusinessSystem
  fromObjectId: string
  fromChannelCode?: string
  allObjects: MapObject[]
  target: MoveTargetPayload | null
  onSuccess?: () => void
}

const fmtNum = (val: number) =>
  val !== 0 && Math.abs(val) < 1
    ? val.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
    : Math.round(val).toLocaleString("pt-BR")

export default function SystemPositionMoveModal({
  isOpen,
  onClose,
  system,
  fromObjectId,
  fromChannelCode,
  allObjects,
  target,
  onSuccess,
}: SystemPositionMoveModalProps) {
  const [destObjectId, setDestObjectId] = useState<string>("")
  const [destChannelCode, setDestChannelCode] = useState<string>("")
  const [qtyInput, setQtyInput] = useState<string>("")
  const [moveLevel, setMoveLevel] = useState<number>(1)
  const [moveDepth, setMoveDepth] = useState<number>(1)
  const [errorMsg, setErrorMsg] = useState<string>("")

  const originObjectId = useMemo(() => getOriginObjectId(system), [system])
  const isFromOrigin = Boolean(originObjectId && originObjectId === fromObjectId)
  const srcParticipant = useMemo(
    () => system.participants?.find((p) => p.storageObjectId === fromObjectId),
    [system.participants, fromObjectId]
  )

  const destinations = useMemo(() => {
    const seen = new Set<string>()
    const list: {
      id: string
      label: string
      isCompartment: boolean
      isOrigin: boolean
      role: string
      channels: ReturnType<typeof ensureDriveChannels>
      levels: number
      depth: number
      disabledReason?: string
    }[] = []

    const addParticipant = (
      id: string,
      label: string,
      role: string,
      storageType?: string,
      allowInbound?: boolean
    ) => {
      if (!id || seen.has(id)) return
      const obj = allObjects.find((o) => o.id === id)
      const isComp = obj?.type === "compartment" || storageType === "compartment"
      const isOrig = Boolean(originObjectId && originObjectId === id)
      const channels = !isComp && obj ? ensureDriveChannels(obj) : []

      // Só inclui a própria estrutura se ela tiver > 1 canal (para transferência entre canais)
      if (id === fromObjectId && channels.length <= 1) return

      let disabledReason: string | undefined
      if (!isFromOrigin && srcParticipant?.permissions?.allowOutbound === false) {
        disabledReason = "A estrutura de origem está bloqueada para saídas."
      } else if (isOrig && !isFromOrigin && srcParticipant?.permissions?.allowReturnToOrigin === false) {
        disabledReason = "A estrutura de origem não permite devolução direta ao Chão."
      } else if (!isOrig && allowInbound === false) {
        disabledReason = "A estrutura de destino está bloqueada para entradas."
      } else if (id === fromObjectId) {
        const otherOperable = channels.filter((ch) => {
          const code = ch.code || ch.name || ch.id
          return code !== fromChannelCode && ch.status !== "bloqueado"
        })
        if (otherOperable.length === 0) {
          disabledReason = "Não há outro canal operacional disponível nesta estrutura."
        }
      }

      seen.add(id)
      list.push({
        id,
        label: obj?.label || label || id,
        isCompartment: isComp,
        isOrigin: isOrig,
        role,
        channels,
        levels: isComp ? 0 : Math.max(1, Number(obj?.props?.levels) || 4),
        depth: isComp ? 0 : Math.max(1, Number(obj?.props?.depth) || 4),
        disabledReason,
      })
    }

    ;(system.participants || []).forEach((p) => {
      addParticipant(
        p.storageObjectId,
        p.storageObjectLabel,
        p.role,
        p.storageType,
        p.permissions?.allowInbound
      )
    })

    if (originObjectId && !seen.has(originObjectId)) {
      const origObj = allObjects.find((o) => o.id === originObjectId)
      addParticipant(
        originObjectId,
        system.originStorageLabel || origObj?.label || "CHÃO (Origem)",
        "origem",
        origObj?.type,
        true
      )
    }

    return list
  }, [system, allObjects, originObjectId, fromObjectId, fromChannelCode, isFromOrigin, srcParticipant])

  // Inicializa destino/canal/quantidade ao abrir
  const targetKey = target
    ? target.mode === "item"
      ? `item_${target.item.id}`
      : `pallet_${target.items.map((i) => i.id).join(",")}`
    : ""

  useEffect(() => {
    if (!isOpen || !target) return
    const timer = setTimeout(() => {
      setErrorMsg("")
      const firstAllowed = destinations.find((d) => !d.disabledReason) || destinations[0]
      const nextDestId = firstAllowed?.id || ""
      setDestObjectId(nextDestId)

      if (firstAllowed && !firstAllowed.isCompartment && firstAllowed.channels.length > 0) {
        const eligibleChannels = firstAllowed.channels.filter((ch) => {
          const code = ch.code || ch.name || ch.id
          if (firstAllowed.id === fromObjectId && code === fromChannelCode) return false
          return ch.status !== "bloqueado"
        })
        const preferred =
          eligibleChannels.find((ch) => {
            const obj = allObjects.find((o) => o.id === firstAllowed.id)
            if (!obj) return false
            return resolveSystemForChannel(obj, ch, [system])?.id === system.id
          }) ||
          eligibleChannels[0] ||
          firstAllowed.channels[0]
        setDestChannelCode(preferred ? String(preferred.code || preferred.name || preferred.id) : "")
      } else {
        setDestChannelCode("")
      }

      setQtyInput(target.mode === "item" ? String(target.item.quantidade || 1) : "")
      setMoveLevel(1)
      setMoveDepth(1)
    }, 0)

    return () => clearTimeout(timer)
  }, [isOpen, targetKey, destinations, fromObjectId, fromChannelCode, allObjects, system, target])

  const selectedDest = destinations.find((d) => d.id === destObjectId) || null
  const destChannels = useMemo(() => selectedDest?.channels || [], [selectedDest])
  const selectedChannel = useMemo(() => {
    if (!selectedDest || selectedDest.isCompartment || destChannels.length === 0) return null
    return (
      destChannels.find(
        (c) => (c.code || c.name || c.id) === destChannelCode || c.id === destChannelCode
      ) || destChannels[0]
    )
  }, [selectedDest, destChannels, destChannelCode])

  const maxLevels = selectedDest?.isCompartment
    ? 0
    : Math.max(1, Number(selectedChannel?.levels || selectedDest?.levels) || 4)
  const maxDepth = selectedDest?.isCompartment
    ? 0
    : Math.max(1, Number(selectedChannel?.depth || selectedDest?.depth) || 4)

  if (!isOpen || !target) return null

  const isPalletMode = target.mode === "pallet"
  const palletTotalQty = isPalletMode
    ? target.items.reduce((sum, i) => sum + (Number(i.quantidade) || 0), 0)
    : 0
  const maxItemQty = !isPalletMode ? Number(target.item.quantidade) || 0 : 0
  const parsedQty = !isPalletMode ? parseFloat(qtyInput.replace(",", ".")) : palletTotalQty
  const isQtyValid = isPalletMode
    ? target.items.length > 0 && palletTotalQty > 0
    : Number.isFinite(parsedQty) && parsedQty > 0 && parsedQty <= maxItemQty

  const isSameChannelSelected = Boolean(
    selectedDest &&
      selectedDest.id === fromObjectId &&
      selectedChannel &&
      String(selectedChannel.code || selectedChannel.name || selectedChannel.id) ===
        String(fromChannelCode || "")
  )

  const canConfirm = Boolean(
    selectedDest &&
      !selectedDest.disabledReason &&
      !isSameChannelSelected &&
      selectedChannel?.status !== "bloqueado" &&
      isQtyValid
  )

  const handleDestChange = (nextId: string) => {
    setErrorMsg("")
    setDestObjectId(nextId)
    const dest = destinations.find((d) => d.id === nextId)
    if (dest && !dest.isCompartment && dest.channels.length > 0) {
      const eligible = dest.channels.filter((ch) => {
        const code = ch.code || ch.name || ch.id
        if (dest.id === fromObjectId && code === fromChannelCode) return false
        return ch.status !== "bloqueado"
      })
      const preferred =
        eligible.find((ch) => {
          const obj = allObjects.find((o) => o.id === dest.id)
          if (!obj) return false
          return resolveSystemForChannel(obj, ch, [system])?.id === system.id
        }) ||
        eligible[0] ||
        dest.channels[0]
      setDestChannelCode(preferred ? String(preferred.code || preferred.name || preferred.id) : "")
    } else {
      setDestChannelCode("")
    }
    setMoveLevel(1)
    setMoveDepth(1)
  }

  const handleConfirm = () => {
    if (!selectedDest || !canConfirm) return
    setErrorMsg("")

    const resolvedToChannelCode = !selectedDest.isCompartment
      ? String(
          selectedChannel?.code ||
            selectedChannel?.name ||
            selectedChannel?.id ||
            destChannelCode ||
            selectedDest.label
        )
      : undefined

    const targetLabelDisplay = resolvedToChannelCode
      ? `${selectedDest.label} · ${selectedChannel?.name || resolvedToChannelCode}`
      : selectedDest.label

    const res = isPalletMode
      ? movePalletGroupBetweenSystemPositions({
          system,
          fromObjectId,
          toObjectId: selectedDest.id,
          toPositionLabel: targetLabelDisplay,
          fromChannelCode,
          toChannelCode: resolvedToChannelCode,
          isTargetCompartment: selectedDest.isCompartment,
          sourceItems: target.items,
          targetLevel: selectedDest.isCompartment ? 0 : Math.min(maxLevels, Math.max(1, moveLevel)),
          targetDepth: selectedDest.isCompartment ? 0 : Math.min(maxDepth, Math.max(1, moveDepth)),
        })
      : moveSkuBetweenSystemPositions({
          system,
          fromObjectId,
          toObjectId: selectedDest.id,
          toPositionLabel: targetLabelDisplay,
          fromChannelCode,
          toChannelCode: resolvedToChannelCode,
          isTargetCompartment: selectedDest.isCompartment,
          sourceItem: target.item,
          quantityToMove: parsedQty,
          targetLevel: selectedDest.isCompartment ? 0 : Math.min(maxLevels, Math.max(1, moveLevel)),
          targetDepth: selectedDest.isCompartment ? 0 : Math.min(maxDepth, Math.max(1, moveDepth)),
        })

    if (!res.ok) {
      setErrorMsg(res.errorMessage)
      return
    }

    onSuccess?.()
    onClose()
  }

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[320] flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm"
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 12 }}
          className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl text-slate-100 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                {isPalletMode ? <Layers size={18} /> : <Send size={18} />}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">
                  {isPalletMode
                    ? `Mover Palete ${target.label || target.items.find((i) => i.idPalete)?.idPalete || "MIX"}`
                    : "Mover Saldo / Devolver ao Chão"}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono truncate">
                  {isPalletMode
                    ? `${target.items.length} SKU(s) · Total: ${fmtNum(palletTotalQty)} un.`
                    : `${target.item.sku} · Disp. no item: ${fmtNum(maxItemQty)} un.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            >
              <X size={16} />
            </button>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-950/70 border border-rose-700/60 text-xs text-rose-200">
              <AlertCircle size={14} className="text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isPalletMode && (
            <div className="max-h-28 overflow-y-auto custom-scrollbar rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 space-y-1">
              {target.items.map((it) => (
                <div key={it.id} className="flex items-center justify-between text-[11px]">
                  <span className="font-mono font-bold text-slate-200 flex items-center gap-1.5 truncate">
                    <Package size={11} className="text-purple-400 shrink-0" />
                    {it.sku}
                  </span>
                  <span className="font-mono text-emerald-300 font-bold shrink-0">
                    {fmtNum(Number(it.quantidade) || 0)} un.
                  </span>
                </div>
              ))}
            </div>
          )}

          {destinations.length === 0 ? (
            <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400 text-center">
              Nenhuma outra estrutura ou canal vinculado ao sistema{" "}
              <strong className="text-white">{system.code}</strong> para receber esta movimentação.
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                  Posição de Destino ({system.code})
                </label>
                <select
                  value={destObjectId}
                  onChange={(e) => handleDestChange(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  {destinations.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.isOrigin ? "📍" : d.isCompartment ? "📦" : "📥"}{" "}
                      {d.id === fromObjectId ? `${d.label} (Outro Canal)` : d.label}
                      {d.isOrigin ? " (Origem / Chão)" : ""}
                      {d.disabledReason ? " — Bloqueado" : ""}
                    </option>
                  ))}
                </select>
                {selectedDest?.disabledReason && (
                  <p className="mt-1 text-[11px] text-rose-400">{selectedDest.disabledReason}</p>
                )}
              </div>

              {/* Seleção de canal quando o destino é Drive-In */}
              {selectedDest && !selectedDest.isCompartment && destChannels.length > 1 && (
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                    Canal do Drive-In de Destino
                  </label>
                  <select
                    value={String(selectedChannel?.code || selectedChannel?.name || selectedChannel?.id || destChannelCode)}
                    onChange={(e) => {
                      setDestChannelCode(e.target.value)
                      setMoveLevel(1)
                      setMoveDepth(1)
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    {destChannels.map((ch, idx) => {
                      const code = String(ch.code || ch.name || ch.id)
                      const isSame = selectedDest.id === fromObjectId && code === String(fromChannelCode || "")
                      const isBlk = ch.status === "bloqueado"
                      const destObj = allObjects.find((o) => o.id === selectedDest.id)
                      const chanSys = destObj ? resolveSystemForChannel(destObj, ch, [system]) : undefined
                      const sysTag = chanSys?.id === system.id ? `✓ ${system.code}` : "Sem vínculo"
                      return (
                        <option key={ch.id || idx} value={code} disabled={isSame || isBlk}>
                          {ch.name || ch.code || `Canal ${idx + 1}`} ({sysTag})
                          {isSame ? " — Canal atual" : isBlk ? " — Bloqueado" : ""}
                        </option>
                      )
                    })}
                  </select>
                </div>
              )}

              {!isPalletMode && (
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                    Quantidade a Mover (máx. {fmtNum(maxItemQty)})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={maxItemQty}
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    className={cn(
                      "w-full h-11 rounded-xl bg-slate-950 border text-center text-base font-bold text-white focus:outline-none",
                      isQtyValid
                        ? "border-slate-700 focus:border-amber-500"
                        : "border-rose-600 focus:border-rose-500"
                    )}
                  />
                </div>
              )}

              {selectedDest && !selectedDest.isCompartment && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                      Nível (1-{maxLevels})
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={maxLevels}
                      value={moveLevel}
                      onChange={(e) =>
                        setMoveLevel(
                          Math.min(maxLevels, Math.max(1, Math.floor(Number(e.target.value) || 1)))
                        )
                      }
                      className="w-full h-9 rounded-xl bg-slate-950 border border-slate-700 text-center text-xs font-bold text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                      Profundidade (1-{maxDepth})
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={maxDepth}
                      value={moveDepth}
                      onChange={(e) =>
                        setMoveDepth(
                          Math.min(maxDepth, Math.max(1, Math.floor(Number(e.target.value) || 1)))
                        )
                      }
                      className="w-full h-9 rounded-xl bg-slate-950 border border-slate-700 text-center text-xs font-bold text-white"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={handleConfirm}
              className="flex-[2] py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-bold text-white flex items-center justify-center gap-1.5"
            >
              <Send size={13} />
              {selectedDest?.isOrigin ? "Devolver ao Chão" : "Confirmar Movimentação"}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  )
}
