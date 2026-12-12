"use client"

import React, { useState, useEffect, useMemo, useRef } from "react"
import {
  Plus,
  Save,
  Search,
  RefreshCw,
  Check,
  X,
  Trash2,
  RotateCcw,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { type BaseCodigoItem } from "@/components/Resources/baseCodigosService"
import {
  computeUnloadingDuration,
  formatNumber,
  maskDateBrInput,
  maskDateTimeBrInput,
  maskTimeInput,
  parseBrDateTimeToIso,
  parseBrDateToIso,
  parseQuantityInput,
  parseTimeInput,
  sanitizeQuantityInput,
  type RecebimentoGridRow,
} from "./types"

type EditableField =
  | "data_efetiva_chegada"
  | "data_hora_prevista"
  | "nota_fiscal"
  | "transportadora"
  | "motorista"
  | "placa_veiculo"
  | "lacre"
  | "codigo_produto"
  | "quantidade_nota"
  | "quantidade_fisica"
  | "avarias"
  | "horario_inicio_desova"
  | "horario_fim_desova"

const PASTE_FIELD_ORDER: EditableField[] = [
  "data_efetiva_chegada",
  "data_hora_prevista",
  "nota_fiscal",
  "transportadora",
  "motorista",
  "placa_veiculo",
  "lacre",
  "codigo_produto",
  "quantidade_nota",
  "quantidade_fisica",
  "avarias",
  "horario_inicio_desova",
  "horario_fim_desova",
]

interface RecebimentosGridProps {
  rows: RecebimentoGridRow[]
  baseCodigosList: BaseCodigoItem[]
  baseCodigosMap: Map<string, string>
  loading: boolean
  loadError: string | null
  savingAll: boolean
  savingRowKey: string | null
  deletingId: number | null
  feedback: { type: "success" | "error"; message: string } | null
  onDismissFeedback: () => void
  onRefresh: () => void
  onAddRow: () => string
  onUpdateCell: (rowKey: string, field: EditableField, value: string) => void
  onSelectSku: (rowKey: string, codigo: string, descricao: string) => void
  onPasteBlock: (
    startRowKey: string,
    startColIdx: number,
    matrix: string[][],
    fieldOrder: EditableField[]
  ) => void
  onSaveRow: (rowKey: string) => void
  onSaveAll: () => void
  onDiscardRow: (rowKey: string) => void
  onDeleteSavedRow: (id: number) => void
}

const CELL_INPUT_BASE =
  "w-full h-9 px-2 bg-transparent border-0 text-[12px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400/75 dark:placeholder:text-slate-600 focus:outline-none focus:bg-blue-50/70 dark:focus:bg-blue-500/10 focus:ring-1 focus:ring-inset focus:ring-blue-500/70 transition-colors"

export function RecebimentosGrid({
  rows,
  baseCodigosList,
  baseCodigosMap,
  loading,
  loadError,
  savingAll,
  savingRowKey,
  deletingId,
  feedback,
  onDismissFeedback,
  onRefresh,
  onAddRow,
  onUpdateCell,
  onSelectSku,
  onPasteBlock,
  onSaveRow,
  onSaveAll,
  onDiscardRow,
  onDeleteSavedRow,
}: RecebimentosGridProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [focusRowKey, setFocusRowKey] = useState<string | null>(null)

  // SKU autocomplete floating dropdown
  const [activeSkuRowKey, setActiveSkuRowKey] = useState<string | null>(null)
  const [skuQuery, setSkuQuery] = useState("")
  const [dropdownPos, setDropdownPos] = useState<{
    top: number
    left: number
    width: number
    openUpwards: boolean
  } | null>(null)

  const dropdownRef = useRef<HTMLDivElement>(null)
  const skuInputRefs = useRef<Map<string, HTMLInputElement>>(new Map())
  const dateInputRefs = useRef<Map<string, HTMLInputElement>>(new Map())

  useEffect(() => {
    if (!focusRowKey) return
    const raf = requestAnimationFrame(() => {
      const el = dateInputRefs.current.get(focusRowKey)
      if (el) {
        el.scrollIntoView({ block: "nearest", inline: "nearest" })
        el.focus()
        el.select()
      }
    })
    const clearTimer = setTimeout(() => setFocusRowKey(null), 80)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(clearTimer)
    }
  }, [focusRowKey, rows.length])

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && dropdownRef.current.contains(e.target as Node)) return
      if (activeSkuRowKey) {
        const inputEl = skuInputRefs.current.get(activeSkuRowKey)
        if (inputEl && inputEl.contains(e.target as Node)) return
      }
      setActiveSkuRowKey(null)
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveSkuRowKey(null)
    }
    document.addEventListener("mousedown", handleOutside)
    document.addEventListener("keydown", handleEscape)
    return () => {
      document.removeEventListener("mousedown", handleOutside)
      document.removeEventListener("keydown", handleEscape)
    }
  }, [activeSkuRowKey])

  const skuSuggestions = useMemo(() => {
    const q = skuQuery.trim().toUpperCase()
    if (!activeSkuRowKey || !q) return []
    const prefixMatches: BaseCodigoItem[] = []
    const otherMatches: BaseCodigoItem[] = []
    for (const item of baseCodigosList) {
      const code = String(item["Código"] || "").trim().toUpperCase()
      const desc = String(item["Descrição"] || "").trim().toUpperCase()
      if (code.startsWith(q)) {
        prefixMatches.push(item)
      } else if (code.includes(q) || desc.includes(q)) {
        otherMatches.push(item)
      }
      if (prefixMatches.length >= 15) break
    }
    return [...prefixMatches, ...otherMatches].slice(0, 15)
  }, [activeSkuRowKey, skuQuery, baseCodigosList])

  const updateDropdownPosition = (rowKey: string, el: HTMLInputElement | null) => {
    if (!el) return
    const rect = el.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openUpwards = spaceBelow < 240 && rect.top > 240
    setDropdownPos({
      top: openUpwards ? rect.top - 4 : rect.bottom + 4,
      left: Math.min(rect.left, window.innerWidth - 320),
      width: Math.max(rect.width, 290),
      openUpwards,
    })
    setActiveSkuRowKey(rowKey)
  }

  const pendingRows = useMemo(
    () => rows.filter((r) => (r.isNew && r.isTouched) || (!r.isNew && r.isDirty)),
    [rows]
  )

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => {
      if (r.isNew) return true
      return (
        r.nota_fiscal.toLowerCase().includes(q) ||
        r.codigo_produto.toLowerCase().includes(q) ||
        r.descricao_produto.toLowerCase().includes(q) ||
        r.transportadora.toLowerCase().includes(q) ||
        r.motorista.toLowerCase().includes(q) ||
        r.placa_veiculo.toLowerCase().includes(q) ||
        r.lacre.toLowerCase().includes(q) ||
        r.data_efetiva_chegada.toLowerCase().includes(q)
      )
    })
  }, [rows, searchQuery])

  const summaryStats = useMemo(() => {
    let savedOrTouchedCount = 0
    let totalNota = 0
    let totalFisica = 0
    let totalAvarias = 0
    for (const r of filteredRows) {
      if (r.isNew && !r.isTouched) continue
      savedOrTouchedCount += 1
      totalNota += parseQuantityInput(r.quantidade_nota)
      totalFisica += parseQuantityInput(r.quantidade_fisica)
      totalAvarias += parseQuantityInput(r.avarias)
    }
    return {
      count: savedOrTouchedCount,
      totalNota,
      totalFisica,
      totalAvarias,
    }
  }, [filteredRows])

  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowKey: string,
    field: EditableField
  ) => {
    const text = e.clipboardData.getData("text/plain")
    if (!text) return
    const hasGridShape = text.includes("\t") || text.includes("\n")
    if (!hasGridShape) return

    e.preventDefault()
    const colIdx = PASTE_FIELD_ORDER.indexOf(field)
    if (colIdx === -1) return

    const lines = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ""))

    if (lines.length === 0) return
    const matrix = lines.map((line) => line.split("\t"))
    onPasteBlock(rowKey, colIdx, matrix, PASTE_FIELD_ORDER)
  }

  const formatCellForInput = (field: EditableField, rawValue: string): string => {
    switch (field) {
      case "data_efetiva_chegada":
        return maskDateBrInput(rawValue)
      case "data_hora_prevista":
        return maskDateTimeBrInput(rawValue)
      case "horario_inicio_desova":
      case "horario_fim_desova":
        return maskTimeInput(rawValue)
      case "quantidade_nota":
      case "quantidade_fisica":
      case "avarias":
        return sanitizeQuantityInput(rawValue)
      case "placa_veiculo":
      case "codigo_produto":
      case "nota_fiscal":
      case "lacre":
        return rawValue.toUpperCase()
      default:
        return rawValue
    }
  }

  return (
    <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
      {/* Barra de Indicadores */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30">
        <div className="px-5 py-3.5 border-b lg:border-b-0 border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Linhas registradas</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {summaryStats.count.toLocaleString("pt-BR")}
          </p>
        </div>
        <div className="px-5 py-3.5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total indicado na nota</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatNumber(summaryStats.totalNota)}
          </p>
        </div>
        <div className="px-5 py-3.5 border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total físico recebido</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatNumber(summaryStats.totalFisica)}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total de avarias</p>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
            {formatNumber(summaryStats.totalAvarias)}
          </p>
        </div>
      </div>

      {/* Barra de Ferramentas */}
      <div className="px-4 sm:px-5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-md">
            <Search
              size={14}
              className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar por NF, produto, transportadora, motorista ou placa..."
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
            />
          </div>

          {pendingRows.length > 0 && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
              {pendingRows.length === 1
                ? "1 linha com alterações pendentes"
                : `${pendingRows.length} linhas com alterações pendentes`}
            </p>
          )}
        </div>

        <div className="flex items-center flex-wrap gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || Boolean(loadError)}
            onClick={() => {
              const newKey = onAddRow()
              setFocusRowKey(newKey)
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <Plus size={14} />
            <span>Registro</span>
          </button>

          <button
            type="button"
            onClick={onSaveAll}
            disabled={pendingRows.length === 0 || savingAll}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {savingAll ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Save size={14} />
            )}
            <span>
              {savingAll
                ? "Salvando..."
                : pendingRows.length > 0
                ? `Salvar (${pendingRows.length})`
                : "Salvar"}
            </span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Atualizar registros"
            title="Atualizar registros"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
          >
            <RefreshCw size={14} className={cn(loading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Mensagem de retorno operacional */}
      {feedback && (
        <div
          role="status"
          className={cn(
            "px-5 py-2.5 flex items-center justify-between gap-3 border-b text-xs font-medium",
            feedback.type === "success"
              ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300"
              : "bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-300"
          )}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 size={14} className="shrink-0" />
            ) : (
              <AlertCircle size={14} className="shrink-0" />
            )}
            <span>{feedback.message}</span>
          </span>
          <button
            type="button"
            onClick={onDismissFeedback}
            aria-label="Fechar aviso"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Conteúdo da Planilha em Linhas */}
      {loadError ? (
        <div className="p-10 text-center space-y-3">
          <AlertCircle size={24} className="text-rose-500 mx-auto" />
          <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{loadError}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : loading ? (
        <div className="p-4 space-y-2">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-9 w-full rounded-md bg-slate-100 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full border-collapse text-left min-w-[1340px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-600 dark:text-slate-400 select-none">
                <th className="py-2.5 px-2 w-8 text-center border-r border-slate-200/80 dark:border-slate-800/80">
                  #
                </th>
                <th className="py-2.5 px-2 w-[92px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Chegada efetiva
                </th>
                <th className="py-2.5 px-2 w-[126px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Data/hora prevista
                </th>
                <th className="py-2.5 px-2 w-[84px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  NF *
                </th>
                <th className="py-2.5 px-2 min-w-[115px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Transportadora
                </th>
                <th className="py-2.5 px-2 min-w-[105px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Motorista
                </th>
                <th className="py-2.5 px-2 w-[78px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Placa
                </th>
                <th className="py-2.5 px-2 w-[78px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Lacre
                </th>
                <th className="py-2.5 px-2 w-[94px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Cód. produto *
                </th>
                <th className="py-2.5 px-2 min-w-[140px] border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Descrição
                </th>
                <th className="py-2.5 px-2 w-[74px] text-right border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Qtd. nota
                </th>
                <th className="py-2.5 px-2 w-[76px] text-right border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Qtd. física
                </th>
                <th className="py-2.5 px-2 w-[72px] text-right border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Diverg.
                </th>
                <th className="py-2.5 px-2 w-[66px] text-right border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Avarias
                </th>
                <th className="py-2.5 px-2 w-[66px] text-center border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Início
                </th>
                <th className="py-2.5 px-2 w-[66px] text-center border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Fim
                </th>
                <th className="py-2.5 px-2 w-[76px] text-center border-r border-slate-200/80 dark:border-slate-800/80 whitespace-nowrap">
                  Duração
                </th>
                <th className="py-2.5 px-2 w-[72px] text-right whitespace-nowrap">
                  Ações
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={18} className="px-6 py-12 text-center">
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                        {searchQuery.trim()
                          ? "Nenhum recebimento encontrado para esse filtro."
                          : "Nenhum recebimento registrado."}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {searchQuery.trim()
                          ? "Ajuste ou limpe o termo de busca para visualizar as linhas salvas."
                          : "Clique em + Registro para adicionar a primeira linha de recebimento."}
                      </p>
                      {!searchQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            const newKey = onAddRow()
                            setFocusRowKey(newKey)
                          }}
                          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer transition-colors"
                        >
                          <Plus size={14} />
                          <span>Registro</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, rowIdx) => {
                const isPending =
                  (row.isNew && row.isTouched) || (!row.isNew && row.isDirty)
                const isRowSaving = savingRowKey === row.rowKey

                const notaNum = parseQuantityInput(row.quantidade_nota)
                const fisicaNum = parseQuantityInput(row.quantidade_fisica)
                const hasAnyQty =
                  row.quantidade_nota.trim() !== "" ||
                  row.quantidade_fisica.trim() !== ""
                const divergence = fisicaNum - notaNum

                const duration = computeUnloadingDuration(
                  row.horario_inicio_desova,
                  row.horario_fim_desova
                )

                const chegadaValid = parseBrDateToIso(row.data_efetiva_chegada).valid
                const previstoValid = parseBrDateTimeToIso(row.data_hora_prevista).valid
                const inicioValid = parseTimeInput(row.horario_inicio_desova).valid
                const fimValid =
                  parseTimeInput(row.horario_fim_desova).valid && !duration.invalid

                return (
                  <tr
                    key={row.rowKey}
                    className={cn(
                      "transition-colors group",
                      row.isNew && row.isTouched
                        ? "bg-emerald-50/45 dark:bg-emerald-950/20"
                        : !row.isNew && row.isDirty
                        ? "bg-blue-50/50 dark:bg-blue-950/25"
                        : row.isNew
                        ? "bg-slate-50/50 dark:bg-slate-950/30"
                        : "hover:bg-slate-50/70 dark:hover:bg-slate-800/35"
                    )}
                  >
                    {/* # */}
                    <td className="px-2 py-0 text-center font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 border-r border-slate-200/70 dark:border-slate-800/70 select-none">
                      {row.isNew ? "+" : rowIdx + 1}
                    </td>

                    {/* Data efetiva de chegada */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        ref={(el) => {
                          if (el) dateInputRefs.current.set(row.rowKey, el)
                          else dateInputRefs.current.delete(row.rowKey)
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="dd/mm/aaaa"
                        value={row.data_efetiva_chegada}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "data_efetiva_chegada",
                            formatCellForInput("data_efetiva_chegada", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "data_efetiva_chegada")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "font-mono tabular-nums",
                          row.data_efetiva_chegada &&
                            !chegadaValid &&
                            "ring-1 ring-inset ring-rose-500/80 bg-rose-50/50 dark:bg-rose-950/25"
                        )}
                      />
                    </td>

                    {/* Data e horário previstos */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={16}
                        placeholder="dd/mm/aaaa hh:mm"
                        value={row.data_hora_prevista}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "data_hora_prevista",
                            formatCellForInput("data_hora_prevista", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "data_hora_prevista")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "font-mono tabular-nums",
                          row.data_hora_prevista &&
                            !previstoValid &&
                            "ring-1 ring-inset ring-rose-500/80 bg-rose-50/50 dark:bg-rose-950/25"
                        )}
                      />
                    </td>

                    {/* Nota fiscal */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        placeholder="Nº NF"
                        value={row.nota_fiscal}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "nota_fiscal",
                            formatCellForInput("nota_fiscal", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "nota_fiscal")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "font-mono tabular-nums font-semibold"
                        )}
                      />
                    </td>

                    {/* Transportadora */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        placeholder="Transportadora"
                        value={row.transportadora}
                        onChange={(e) =>
                          onUpdateCell(row.rowKey, "transportadora", e.target.value)
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "transportadora")}
                        className={CELL_INPUT_BASE}
                      />
                    </td>

                    {/* Motorista */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        placeholder="Motorista"
                        value={row.motorista}
                        onChange={(e) =>
                          onUpdateCell(row.rowKey, "motorista", e.target.value)
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "motorista")}
                        className={CELL_INPUT_BASE}
                      />
                    </td>

                    {/* Placa */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        maxLength={10}
                        placeholder="ABC1D23"
                        value={row.placa_veiculo}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "placa_veiculo",
                            formatCellForInput("placa_veiculo", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "placa_veiculo")}
                        className={cn(CELL_INPUT_BASE, "font-mono uppercase")}
                      />
                    </td>

                    {/* Lacre */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        placeholder="Lacre"
                        value={row.lacre}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "lacre",
                            formatCellForInput("lacre", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "lacre")}
                        className={cn(CELL_INPUT_BASE, "font-mono uppercase")}
                      />
                    </td>

                    {/* Código do produto */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70 relative">
                      <input
                        ref={(el) => {
                          if (el) skuInputRefs.current.set(row.rowKey, el)
                          else skuInputRefs.current.delete(row.rowKey)
                        }}
                        type="text"
                        autoComplete="off"
                        placeholder="Código SKU"
                        value={row.codigo_produto}
                        onFocus={(e) => {
                          setSkuQuery(e.target.value)
                          if (e.target.value.trim()) {
                            updateDropdownPosition(row.rowKey, e.target)
                          }
                        }}
                        onChange={(e) => {
                          const nextVal = formatCellForInput("codigo_produto", e.target.value)
                          onUpdateCell(row.rowKey, "codigo_produto", nextVal)
                          setSkuQuery(nextVal)
                          if (nextVal.trim()) {
                            updateDropdownPosition(row.rowKey, e.target)
                          } else {
                            setActiveSkuRowKey(null)
                          }
                        }}
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "codigo_produto")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "font-mono uppercase font-semibold text-blue-600 dark:text-blue-400"
                        )}
                      />
                    </td>

                    {/* Descrição do produto (puxada diretamente da base_codigos) */}
                    <td className="px-2 py-0 border-r border-slate-200/70 dark:border-slate-800/70 max-w-[220px] select-none">
                      {(() => {
                        const skuKey = row.codigo_produto.trim().toUpperCase()
                        const resolvedDesc =
                          (skuKey ? baseCodigosMap.get(skuKey) : undefined) ||
                          row.descricao_produto
                        if (resolvedDesc) {
                          return (
                            <span
                              title={resolvedDesc}
                              className="block text-[12px] text-slate-600 dark:text-slate-300 truncate"
                            >
                              {resolvedDesc}
                            </span>
                          )
                        }
                        if (skuKey) {
                          return (
                            <span className="block text-[11px] text-amber-600/80 dark:text-amber-400/80 truncate">
                              Não encontrado na base
                            </span>
                          )
                        }
                        return (
                          <span className="block text-[12px] text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )
                      })()}
                    </td>

                    {/* Quantidade na nota */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.quantidade_nota}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "quantidade_nota",
                            formatCellForInput("quantidade_nota", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "quantidade_nota")}
                        className={cn(CELL_INPUT_BASE, "text-right font-mono tabular-nums")}
                      />
                    </td>

                    {/* Quantidade física recebida */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.quantidade_fisica}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "quantidade_fisica",
                            formatCellForInput("quantidade_fisica", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "quantidade_fisica")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "text-right font-mono tabular-nums font-semibold"
                        )}
                      />
                    </td>

                    {/* Divergência (auto) */}
                    <td
                      className={cn(
                        "px-2.5 py-0 text-right font-mono tabular-nums text-[12px] border-r border-slate-200/70 dark:border-slate-800/70 whitespace-nowrap select-none",
                        !hasAnyQty
                          ? "text-slate-400 dark:text-slate-600"
                          : divergence === 0
                          ? "text-emerald-600 dark:text-emerald-400 font-medium"
                          : divergence < 0
                          ? "text-rose-600 dark:text-rose-400 font-semibold"
                          : "text-amber-600 dark:text-amber-400 font-semibold"
                      )}
                    >
                      {!hasAnyQty
                        ? "—"
                        : divergence === 0
                        ? "0"
                        : divergence > 0
                        ? `+${formatNumber(divergence)}`
                        : formatNumber(divergence)}
                    </td>

                    {/* Avarias */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.avarias}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "avarias",
                            formatCellForInput("avarias", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "avarias")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "text-right font-mono tabular-nums",
                          parseQuantityInput(row.avarias) > 0 &&
                            "text-rose-600 dark:text-rose-400 font-semibold"
                        )}
                      />
                    </td>

                    {/* Horário de início da desova */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={5}
                        placeholder="hh:mm"
                        value={row.horario_inicio_desova}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "horario_inicio_desova",
                            formatCellForInput("horario_inicio_desova", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "horario_inicio_desova")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "text-center font-mono tabular-nums",
                          row.horario_inicio_desova &&
                            !inicioValid &&
                            "ring-1 ring-inset ring-rose-500/80 bg-rose-50/50 dark:bg-rose-950/25"
                        )}
                      />
                    </td>

                    {/* Horário de fim da desova */}
                    <td className="p-0 border-r border-slate-200/70 dark:border-slate-800/70">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={5}
                        placeholder="hh:mm"
                        value={row.horario_fim_desova}
                        onChange={(e) =>
                          onUpdateCell(
                            row.rowKey,
                            "horario_fim_desova",
                            formatCellForInput("horario_fim_desova", e.target.value)
                          )
                        }
                        onPaste={(e) => handleCellPaste(e, row.rowKey, "horario_fim_desova")}
                        className={cn(
                          CELL_INPUT_BASE,
                          "text-center font-mono tabular-nums",
                          row.horario_fim_desova &&
                            !fimValid &&
                            "ring-1 ring-inset ring-rose-500/80 bg-rose-50/50 dark:bg-rose-950/25"
                        )}
                      />
                    </td>

                    {/* Duração da desova (auto) */}
                    <td
                      className={cn(
                        "px-2 py-0 text-center font-mono tabular-nums text-[11px] border-r border-slate-200/70 dark:border-slate-800/70 whitespace-nowrap select-none",
                        duration.invalid
                          ? "text-rose-600 dark:text-rose-400 font-semibold"
                          : "text-slate-500 dark:text-slate-400"
                      )}
                    >
                      {duration.label}
                    </td>

                    {/* Ações da linha */}
                    <td className="px-2 py-0 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        {(row.isNew || isPending) && (
                          <>
                            <button
                              type="button"
                              disabled={isRowSaving || savingAll}
                              onClick={() => onSaveRow(row.rowKey)}
                              title="Salvar linha"
                              aria-label="Salvar linha"
                              className="p-1.5 rounded-md text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer disabled:opacity-50 transition-colors"
                            >
                              {isRowSaving ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <Check size={14} />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isRowSaving || savingAll}
                              onClick={() => onDiscardRow(row.rowKey)}
                              title={row.isNew ? "Remover linha" : "Desfazer alteração"}
                              aria-label={row.isNew ? "Remover linha" : "Desfazer alteração"}
                              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                            >
                              {row.isNew ? <X size={14} /> : <RotateCcw size={13} />}
                            </button>
                          </>
                        )}

                        {!row.isNew && row.id !== null && (
                          confirmDeleteId === row.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === row.id}
                                onClick={() => {
                                  onDeleteSavedRow(row.id!)
                                  setConfirmDeleteId(null)
                                }}
                                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer"
                              >
                                {deletingId === row.id ? "..." : "Excluir"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              title="Excluir recebimento"
                              aria-label="Excluir recebimento"
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Autocomplete flutuante de SKU (evita corte por overflow horizontal) */}
      {activeSkuRowKey && dropdownPos && skuQuery.trim().length > 0 && (
        <div
          ref={dropdownRef}
          style={{
            position: "fixed",
            top: dropdownPos.openUpwards ? undefined : dropdownPos.top,
            bottom: dropdownPos.openUpwards
              ? window.innerHeight - dropdownPos.top
              : undefined,
            left: dropdownPos.left,
            width: dropdownPos.width,
          }}
          className="z-50 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        >
          {skuSuggestions.length === 0 ? (
            <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
              Nenhum produto encontrado para &ldquo;{skuQuery}&rdquo;.
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {skuSuggestions.map((item) => (
                <button
                  key={item["Código"]}
                  type="button"
                  onClick={() => {
                    onSelectSku(
                      activeSkuRowKey,
                      item["Código"].trim().toUpperCase(),
                      item["Descrição"].trim()
                    )
                    setActiveSkuRowKey(null)
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {item["Código"]}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                    {item["Descrição"]}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
