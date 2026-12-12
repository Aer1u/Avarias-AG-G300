"use client"

import React, { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore } from "react"
import Link from "next/link"
import { ChevronLeft, CalendarDays, Sun, Moon, Repeat2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { supabase } from "@/lib/supabase"
import { GlobalAdminBar } from "@/components/IAM/GlobalAdminBar"
import {
  fetchAllBaseCodigos,
  searchBaseCodigos,
  type BaseCodigoItem,
} from "@/components/Resources/baseCodigosService"
import {
  listRecebimentos,
  createRecebimento,
  updateRecebimento,
  deleteRecebimento,
  type RecebimentoAgendaInput,
  type RecebimentoAgendaRecord,
} from "@/lib/g300RecebimentosService"
import {
  AGENDA_SUB_TABS,
  computeUnloadingDuration,
  createEmptyGridRow,
  formatIsoDateToBr,
  formatIsoDateTimeToBr,
  maskDateBrInput,
  maskDateTimeBrInput,
  maskTimeInput,
  parseBrDateTimeToIso,
  parseBrDateToIso,
  parseQuantityInput,
  parseTimeInput,
  recordToGridRow,
  sanitizeQuantityInput,
  type AgendaSubTabId,
  type RecebimentoGridRow,
} from "./types"
import { RecebimentosGrid } from "./RecebimentosGrid"

const THEME_EVENT = "g300-theme-change"

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener("storage", callback)
  window.addEventListener(THEME_EVENT, callback)
  return () => {
    window.removeEventListener("storage", callback)
    window.removeEventListener(THEME_EVENT, callback)
  }
}

function getThemeSnapshot(): "light" | "dark" {
  return localStorage.getItem("g300_theme") === "light" ? "light" : "dark"
}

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

function isRowContentPresent(row: RecebimentoGridRow): boolean {
  return Boolean(
    row.data_efetiva_chegada.trim() ||
      row.data_hora_prevista.trim() ||
      row.nota_fiscal.trim() ||
      row.transportadora.trim() ||
      row.motorista.trim() ||
      row.placa_veiculo.trim() ||
      row.lacre.trim() ||
      row.codigo_produto.trim() ||
      row.descricao_produto.trim() ||
      row.quantidade_nota.trim() ||
      row.quantidade_fisica.trim() ||
      row.avarias.trim() ||
      row.horario_inicio_desova.trim() ||
      row.horario_fim_desova.trim()
  )
}

export function AgendaShell() {
  const [activeSubTab, setActiveSubTab] = useState<AgendaSubTabId>("recebimentos")
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => "dark")
  const [userEmail, setUserEmail] = useState<string | null>(null)

  const [rows, setRows] = useState<RecebimentoGridRow[]>([])
  const [baseCodigosList, setBaseCodigosList] = useState<BaseCodigoItem[]>([])
  const savedMapRef = useRef<Map<number, RecebimentoAgendaRecord>>(new Map())
  const baseCodigosMapRef = useRef<Map<string, string>>(new Map())

  const baseCodigosMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of baseCodigosList) {
      const code = String(item["Código"] || "").trim().toUpperCase()
      const desc = String(item["Descrição"] || "").trim()
      if (code && desc) map.set(code, desc)
    }
    return map
  }, [baseCodigosList])

  useEffect(() => {
    baseCodigosMapRef.current = baseCodigosMap
  }, [baseCodigosMap])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [savingRowKey, setSavingRowKey] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null)

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark")
    } else {
      document.documentElement.classList.remove("dark")
    }
  }, [theme])

  const toggleTheme = () => {
    const next: "light" | "dark" = theme === "dark" ? "light" : "dark"
    localStorage.setItem("g300_theme", next)
    window.dispatchEvent(new Event(THEME_EVENT))
  }

  const hydrateFromRecords = useCallback(
    (list: RecebimentoAgendaRecord[], catalogMap?: Map<string, string>) => {
      const map = new Map<number, RecebimentoAgendaRecord>()
      for (const rec of list) map.set(rec.id, rec)
      savedMapRef.current = map
      const activeCatalog = catalogMap || baseCodigosMapRef.current
      const hydrated = list.map((rec) => {
        const gridRow = recordToGridRow(rec)
        const baseDesc = activeCatalog.get(gridRow.codigo_produto.trim().toUpperCase())
        return baseDesc ? { ...gridRow, descricao_produto: baseDesc } : gridRow
      })
      setRows((prev) => {
        const unsavedDrafts = prev.filter((r) => r.isNew)
        return unsavedDrafts.length > 0 ? [...unsavedDrafts, ...hydrated] : hydrated
      })
    },
    []
  )

  const enrichRowsWithCatalog = useCallback((catalogMap: Map<string, string>) => {
    setRows((prev) => {
      let changed = false
      const next = prev.map((row) => {
        const code = row.codigo_produto.trim().toUpperCase()
        if (!code) return row
        const matched = catalogMap.get(code)
        if (matched && matched !== row.descricao_produto) {
          changed = true
          return { ...row, descricao_produto: matched }
        }
        return row
      })
      return changed ? next : prev
    })
  }, [])

  useEffect(() => {
    let active = true

    supabase.auth
      .getSession()
      .then(({ data: sessionData }) => {
        if (active) setUserEmail(sessionData.session?.user?.email ?? null)
      })
      .catch(() => {})

    fetchAllBaseCodigos()
      .then((catalog) => {
        if (!active) return
        const catalogMap = new Map<string, string>()
        for (const item of catalog) {
          const code = String(item["Código"] || "").trim().toUpperCase()
          const desc = String(item["Descrição"] || "").trim()
          if (code && desc) catalogMap.set(code, desc)
        }
        baseCodigosMapRef.current = catalogMap
        setBaseCodigosList(catalog)
        enrichRowsWithCatalog(catalogMap)
      })
      .catch(() => {})

    ;(async () => {
      try {
        const res = await listRecebimentos()
        if (!active) return
        hydrateFromRecords(res.data)
        setLoadError(null)
      } catch (err) {
        if (!active) return
        setLoadError(
          err instanceof Error ? err.message : "Não foi possível carregar os recebimentos."
        )
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
    }
  }, [hydrateFromRecords, enrichRowsWithCatalog])

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [res, catalog] = await Promise.all([listRecebimentos(), fetchAllBaseCodigos()])
      const catalogMap = new Map<string, string>()
      for (const item of catalog) {
        const code = String(item["Código"] || "").trim().toUpperCase()
        const desc = String(item["Descrição"] || "").trim()
        if (code && desc) catalogMap.set(code, desc)
      }
      baseCodigosMapRef.current = catalogMap
      setBaseCodigosList(catalog)
      hydrateFromRecords(res.data, catalogMap)
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Não foi possível carregar os recebimentos."
      )
    } finally {
      setLoading(false)
    }
  }, [hydrateFromRecords])

  const handleAddRow = useCallback((): string => {
    const draft = createEmptyGridRow()
    setRows((prev) => [draft, ...prev])
    setFeedback(null)
    return draft.rowKey
  }, [])

  const handleUpdateCell = useCallback(
    (rowKey: string, field: EditableField, value: string) => {
      setFeedback(null)
      setRows((prev) =>
        prev.map((row) => {
          if (row.rowKey !== rowKey) return row
          const nextRow: RecebimentoGridRow = {
            ...row,
            [field]: value,
            ...(field === "codigo_produto"
              ? {
                  descricao_produto:
                    baseCodigosMap.get(value.trim().toUpperCase()) || "",
                }
              : {}),
          }
          return {
            ...nextRow,
            isTouched: row.isNew ? isRowContentPresent(nextRow) : true,
            isDirty: row.isNew ? row.isDirty : true,
          }
        })
      )
    },
    [baseCodigosMap]
  )

  const handleSelectSku = useCallback(
    (rowKey: string, codigo: string, descricao: string) => {
      setRows((prev) =>
        prev.map((row) => {
          if (row.rowKey !== rowKey) return row
          const nextRow: RecebimentoGridRow = {
            ...row,
            codigo_produto: codigo,
            descricao_produto: descricao,
          }
          return {
            ...nextRow,
            isTouched: row.isNew ? isRowContentPresent(nextRow) : true,
            isDirty: row.isNew ? row.isDirty : true,
          }
        })
      )
    },
    []
  )

  const handlePasteBlock = useCallback(
    (
      startRowKey: string,
      startColIdx: number,
      matrix: string[][],
      fieldOrder: EditableField[]
    ) => {
      setFeedback(null)
      setRows((prev) => {
        const next = [...prev]
        const startRowIdx = next.findIndex((r) => r.rowKey === startRowKey)
        if (startRowIdx === -1) return prev

        for (let rOffset = 0; rOffset < matrix.length; rOffset++) {
          const targetIdx = startRowIdx + rOffset
          if (targetIdx >= next.length) {
            next.push(createEmptyGridRow())
          }
          const targetRow = { ...next[targetIdx] }
          const pasteCols = matrix[rOffset]

          for (let cOffset = 0; cOffset < pasteCols.length; cOffset++) {
            const targetField = fieldOrder[startColIdx + cOffset]
            if (!targetField) continue
            const rawCell = pasteCols[cOffset].trim()

            if (targetField === "data_efetiva_chegada") {
              targetRow.data_efetiva_chegada = rawCell.includes("-")
                ? formatIsoDateToBr(rawCell)
                : maskDateBrInput(rawCell)
            } else if (targetField === "data_hora_prevista") {
              targetRow.data_hora_prevista = rawCell.includes("-")
                ? formatIsoDateTimeToBr(rawCell)
                : maskDateTimeBrInput(rawCell)
            } else if (
              targetField === "horario_inicio_desova" ||
              targetField === "horario_fim_desova"
            ) {
              targetRow[targetField] = maskTimeInput(rawCell)
            } else if (
              targetField === "quantidade_nota" ||
              targetField === "quantidade_fisica" ||
              targetField === "avarias"
            ) {
              targetRow[targetField] = sanitizeQuantityInput(rawCell)
            } else if (
              targetField === "codigo_produto" ||
              targetField === "placa_veiculo" ||
              targetField === "nota_fiscal" ||
              targetField === "lacre"
            ) {
              targetRow[targetField] = rawCell.toUpperCase()
            } else {
              targetRow[targetField] = rawCell
            }
          }

          if (targetRow.codigo_produto.trim()) {
            const matchedDesc = baseCodigosMap.get(targetRow.codigo_produto.trim().toUpperCase())
            if (matchedDesc) targetRow.descricao_produto = matchedDesc
          }

          targetRow.isTouched = targetRow.isNew ? isRowContentPresent(targetRow) : true
          targetRow.isDirty = targetRow.isNew ? targetRow.isDirty : true
          next[targetIdx] = targetRow
        }

        return next
      })
    },
    [baseCodigosMap]
  )

  const handleDiscardRow = useCallback((rowKey: string) => {
    setFeedback(null)
    setRows((prev) => {
      const target = prev.find((r) => r.rowKey === rowKey)
      if (!target) return prev

      if (target.isNew) {
        return prev.filter((r) => r.rowKey !== rowKey)
      }

      if (target.id !== null) {
        const original = savedMapRef.current.get(target.id)
        if (original) {
          return prev.map((r) => (r.rowKey === rowKey ? recordToGridRow(original) : r))
        }
      }
      return prev
    })
  }, [])

  const validateAndBuildInput = async (
    row: RecebimentoGridRow
  ): Promise<{ input: RecebimentoAgendaInput } | { error: string }> => {
    const nf = row.nota_fiscal.trim().toUpperCase()
    const sku = row.codigo_produto.trim().toUpperCase()
    if (!nf) {
      return { error: "Informe a Nota Fiscal (NF) antes de salvar." }
    }
    if (!sku) {
      return { error: `NF ${nf}: informe o Código do produto.` }
    }

    const parsedChegada = parseBrDateToIso(row.data_efetiva_chegada)
    if (!parsedChegada.valid) {
      return { error: `NF ${nf}: data efetiva de chegada inválida (use dd/mm/aaaa).` }
    }

    const parsedPrevisto = parseBrDateTimeToIso(row.data_hora_prevista)
    if (!parsedPrevisto.valid) {
      return { error: `NF ${nf}: data e horário previstos inválidos (use dd/mm/aaaa hh:mm).` }
    }

    const parsedInicio = parseTimeInput(row.horario_inicio_desova)
    if (!parsedInicio.valid) {
      return { error: `NF ${nf}: horário de início da desova inválido (use hh:mm).` }
    }

    const parsedFim = parseTimeInput(row.horario_fim_desova)
    if (!parsedFim.valid) {
      return { error: `NF ${nf}: horário de fim da desova inválido (use hh:mm).` }
    }

    const dur = computeUnloadingDuration(row.horario_inicio_desova, row.horario_fim_desova)
    if (dur.invalid) {
      return {
        error: `NF ${nf}: o horário de fim da desova não pode ser anterior ao horário de início.`,
      }
    }

    let resolvedDesc = baseCodigosMap.get(sku) || null
    if (!resolvedDesc) {
      const res = await searchBaseCodigos(sku, 5)
      const exact = res.data.find((it) => it["Código"].trim().toUpperCase() === sku)
      if (exact) resolvedDesc = exact["Descrição"].trim()
    }

    return {
      input: {
        data_efetiva_chegada: parsedChegada.iso,
        data_hora_prevista: parsedPrevisto.iso,
        nota_fiscal: nf,
        transportadora: row.transportadora.trim() || null,
        motorista: row.motorista.trim() || null,
        placa_veiculo: row.placa_veiculo.trim() || null,
        lacre: row.lacre.trim() || null,
        codigo_produto: sku,
        descricao_produto: resolvedDesc,
        quantidade_nota: parseQuantityInput(row.quantidade_nota),
        quantidade_fisica: parseQuantityInput(row.quantidade_fisica),
        avarias: parseQuantityInput(row.avarias),
        horario_inicio_desova: parsedInicio.time,
        horario_fim_desova: parsedFim.time,
        criado_por: userEmail,
      },
    }
  }

  const persistSingleRow = async (
    row: RecebimentoGridRow
  ): Promise<RecebimentoAgendaRecord> => {
    const validated = await validateAndBuildInput(row)
    if ("error" in validated) {
      throw new Error(validated.error)
    }
    if (row.isNew || row.id === null) {
      const { record } = await createRecebimento(validated.input)
      return record
    }
    const { record } = await updateRecebimento(row.id, validated.input)
    return record
  }

  const handleSaveRow = async (rowKey: string) => {
    const target = rows.find((r) => r.rowKey === rowKey)
    if (!target) return

    setFeedback(null)
    setSavingRowKey(rowKey)
    try {
      const saved = await persistSingleRow(target)
      savedMapRef.current.set(saved.id, saved)
      setRows((prev) =>
        prev.map((r) => (r.rowKey === rowKey ? recordToGridRow(saved) : r))
      )
      setFeedback({
        type: "success",
        message: target.isNew
          ? `Recebimento NF ${saved.nota_fiscal} registrado.`
          : `Recebimento NF ${saved.nota_fiscal} atualizado.`,
      })
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Erro ao salvar linha.",
      })
    } finally {
      setSavingRowKey(null)
    }
  }

  const handleSaveAll = async () => {
    const pending = rows.filter(
      (r) => (r.isNew && r.isTouched) || (!r.isNew && r.isDirty)
    )
    if (pending.length === 0) return

    setFeedback(null)
    setSavingAll(true)

    try {
      const results = new Map<string, RecebimentoAgendaRecord>()
      for (const row of pending) {
        const saved = await persistSingleRow(row)
        results.set(row.rowKey, saved)
        savedMapRef.current.set(saved.id, saved)
      }

      setRows((prev) =>
        prev.map((r) => {
          const saved = results.get(r.rowKey)
          return saved ? recordToGridRow(saved) : r
        })
      )

      setFeedback({
        type: "success",
        message:
          pending.length === 1
            ? "1 recebimento salvo com sucesso."
            : `${pending.length} recebimentos salvos com sucesso.`,
      })
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Erro ao salvar alterações.",
      })
    } finally {
      setSavingAll(false)
    }
  }

  const handleDeleteSavedRow = async (id: number) => {
    setDeletingId(id)
    setFeedback(null)
    try {
      await deleteRecebimento(id)
      savedMapRef.current.delete(id)
      setRows((prev) => prev.filter((r) => r.id !== id))
      setFeedback({
        type: "success",
        message: "Recebimento removido.",
      })
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Erro ao excluir recebimento.",
      })
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <GlobalAdminBar currentWorkspaceId="ws_g300" />

      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md">
        <div className="w-[98%] max-w-none mx-auto h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/g300"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ChevronLeft size={14} />
              <span>G300</span>
            </Link>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
                <CalendarDays size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <span>G300</span>
                  <span aria-hidden="true">/</span>
                  <span>Agenda</span>
                </div>
                <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                  Recebimento de Mercadorias
                </h1>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Repeat2 size={14} />
              <span>Trocar Módulo</span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition-colors"
            >
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>

        <div className="w-[98%] max-w-none mx-auto pb-3">
          <nav
            aria-label="Submódulos da Agenda"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full scrollbar-none"
          >
            {AGENDA_SUB_TABS.map((tab) => {
              const Icon = tab.icon
              const isActive = activeSubTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  disabled={!tab.enabled}
                  onClick={() => {
                    if (tab.enabled) setActiveSubTab(tab.id)
                  }}
                  title={
                    tab.enabled ? tab.label : `${tab.label} — disponível nas próximas etapas`
                  }
                  className={cn(
                    "flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors",
                    isActive
                      ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs border border-slate-200/80 dark:border-slate-700"
                      : tab.enabled
                      ? "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      : "text-slate-400 dark:text-slate-600 cursor-not-allowed"
                  )}
                >
                  <Icon size={14} className="shrink-0" />
                  <span>{tab.label}</span>
                  {!tab.enabled && (
                    <span className="text-[11px] font-normal text-slate-400 dark:text-slate-600">
                      · Em breve
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      <main className="w-[98%] max-w-none mx-auto py-5 pb-12">
        {activeSubTab === "recebimentos" && (
          <RecebimentosGrid
            rows={rows}
            baseCodigosList={baseCodigosList}
            baseCodigosMap={baseCodigosMap}
            loading={loading}
            loadError={loadError}
            savingAll={savingAll}
            savingRowKey={savingRowKey}
            deletingId={deletingId}
            feedback={feedback}
            onDismissFeedback={() => setFeedback(null)}
            onRefresh={() => void loadData()}
            onAddRow={handleAddRow}
            onUpdateCell={handleUpdateCell}
            onSelectSku={handleSelectSku}
            onPasteBlock={handlePasteBlock}
            onSaveRow={(rowKey) => void handleSaveRow(rowKey)}
            onSaveAll={() => void handleSaveAll()}
            onDiscardRow={handleDiscardRow}
            onDeleteSavedRow={(id) => void handleDeleteSavedRow(id)}
          />
        )}
      </main>
    </div>
  )
}
