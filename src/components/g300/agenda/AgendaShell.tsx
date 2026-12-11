"use client"

import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react"
import Link from "next/link"
import { ChevronLeft, CalendarDays, Sun, Moon, Repeat2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { supabase } from "@/lib/supabase"
import { GlobalAdminBar } from "@/components/IAM/GlobalAdminBar"
import { searchBaseCodigos } from "@/components/Resources/baseCodigosService"
import {
  listRecebimentos,
  createRecebimento,
  updateRecebimento,
  deleteRecebimento,
  type RecebimentoAgendaRecord,
  type RecebimentosStorageMode,
} from "@/lib/g300RecebimentosService"
import {
  AGENDA_SUB_TABS,
  computeUnloadingDuration,
  createEmptyRecebimentoForm,
  fromLocalDateTimeInput,
  recordToFormState,
  type AgendaSubTabId,
  type RecebimentoFormState,
} from "./types"
import { SqlSetupBanner } from "./SqlSetupBanner"
import { RecebimentoForm } from "./RecebimentoForm"
import { RecebimentosTable } from "./RecebimentosTable"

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

export function AgendaShell() {
  const [activeSubTab, setActiveSubTab] = useState<AgendaSubTabId>("recebimentos")
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => "dark")
  const [userEmail, setUserEmail] = useState<string | null>(null)

  const [records, setRecords] = useState<RecebimentoAgendaRecord[]>([])
  const [storageMode, setStorageMode] = useState<RecebimentosStorageMode>("table")
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [form, setForm] = useState<RecebimentoFormState>(() => createEmptyRecebimentoForm())
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null)

  const formSectionRef = useRef<HTMLElement | null>(null)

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

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [{ data: sessionData }, res] = await Promise.all([
          supabase.auth.getSession(),
          listRecebimentos(),
        ])
        if (!active) return
        setUserEmail(sessionData.session?.user?.email ?? null)
        setRecords(res.data)
        setStorageMode(res.mode)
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
  }, [])

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await listRecebimentos()
      setRecords(res.data)
      setStorageMode(res.mode)
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Não foi possível carregar os recebimentos."
      )
    } finally {
      setLoading(false)
    }
  }, [])

  const handleFieldChange = useCallback(
    (field: keyof RecebimentoFormState, value: string) => {
      setForm((prev) => ({ ...prev, [field]: value }))
      setFeedback(null)
    },
    []
  )

  const handleChangeSkuInput = useCallback((codigo: string) => {
    setForm((prev) => ({
      ...prev,
      codigo_produto: codigo,
      descricao_produto: "",
    }))
    setFeedback(null)
  }, [])

  const handleSelectSku = useCallback((codigo: string, descricao: string) => {
    setForm((prev) => ({
      ...prev,
      codigo_produto: codigo,
      descricao_produto: descricao,
    }))
  }, [])

  const handleResetForm = useCallback(() => {
    setForm(createEmptyRecebimentoForm())
    setEditingId(null)
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)

    const nf = form.nota_fiscal.trim()
    const sku = form.codigo_produto.trim().toUpperCase()
    if (!nf) {
      setFeedback({ type: "error", message: "Informe a Nota Fiscal (NF)." })
      return
    }
    if (!sku) {
      setFeedback({ type: "error", message: "Informe o Código do produto." })
      return
    }
    const dur = computeUnloadingDuration(form.horario_inicio_desova, form.horario_fim_desova)
    if (dur.invalid) {
      setFeedback({
        type: "error",
        message: "O horário de fim da desova não pode ser anterior ao horário de início.",
      })
      return
    }

    const qtdNota = Number(form.quantidade_nota) || 0
    const qtdFisica = Number(form.quantidade_fisica) || 0
    const qtdAvarias = Number(form.avarias) || 0
    if (qtdNota < 0 || qtdFisica < 0 || qtdAvarias < 0) {
      setFeedback({ type: "error", message: "As quantidades não podem ser negativas." })
      return
    }

    setSaving(true)
    try {
      let resolvedDesc = form.descricao_produto.trim() || null
      if (!resolvedDesc) {
        const res = await searchBaseCodigos(sku, 5)
        const exact = res.data.find((it) => it["Código"].trim().toUpperCase() === sku)
        if (exact) resolvedDesc = exact["Descrição"]
      }

      const payload = {
        data_efetiva_chegada: form.data_efetiva_chegada || null,
        data_hora_prevista: fromLocalDateTimeInput(form.data_hora_prevista),
        nota_fiscal: nf,
        transportadora: form.transportadora || null,
        motorista: form.motorista || null,
        placa_veiculo: form.placa_veiculo || null,
        lacre: form.lacre || null,
        codigo_produto: sku,
        descricao_produto: resolvedDesc,
        quantidade_nota: qtdNota,
        quantidade_fisica: qtdFisica,
        avarias: qtdAvarias,
        horario_inicio_desova: form.horario_inicio_desova || null,
        horario_fim_desova: form.horario_fim_desova || null,
        criado_por: userEmail,
      }

      if (editingId !== null) {
        const { record, mode } = await updateRecebimento(editingId, payload)
        setStorageMode(mode)
        setRecords((prev) => prev.map((r) => (r.id === editingId ? record : r)))
        setFeedback({
          type: "success",
          message: `Recebimento NF ${record.nota_fiscal} atualizado.`,
        })
      } else {
        const { record, mode } = await createRecebimento(payload)
        setStorageMode(mode)
        setRecords((prev) => [record, ...prev])
        setFeedback({
          type: "success",
          message: `Recebimento NF ${record.nota_fiscal} registrado.`,
        })
      }

      handleResetForm()
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Erro ao salvar recebimento.",
      })
    } finally {
      setSaving(false)
    }
  }

  const handleStartEdit = (rec: RecebimentoAgendaRecord) => {
    setEditingId(rec.id)
    setForm(recordToFormState(rec))
    setFeedback(null)
    formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleDelete = async (id: number) => {
    setDeletingId(id)
    try {
      const { mode } = await deleteRecebimento(id)
      setStorageMode(mode)
      setRecords((prev) => prev.filter((r) => r.id !== id))
      if (editingId === id) handleResetForm()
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

      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/g300"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <ChevronLeft size={14} />
              <span>G300</span>
            </Link>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
                <CalendarDays size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Módulo G300</span>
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
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50/70 dark:bg-emerald-500/10 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-500/20 transition-colors"
            >
              <Repeat2 size={14} />
              <span>Módulos</span>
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

        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pb-3">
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
                      ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm border border-slate-200/80 dark:border-slate-700"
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

      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 pb-12">
        {storageMode === "buffer" && <SqlSetupBanner onVerifyTable={() => void loadData()} />}

        {activeSubTab === "recebimentos" && (
          <div className="space-y-8">
            <RecebimentoForm
              form={form}
              editingId={editingId}
              saving={saving}
              feedback={feedback}
              formSectionRef={formSectionRef}
              onChangeField={handleFieldChange}
              onChangeSkuInput={handleChangeSkuInput}
              onSelectSku={handleSelectSku}
              onDismissFeedback={() => setFeedback(null)}
              onReset={handleResetForm}
              onSubmit={(e) => void handleSubmit(e)}
            />

            <RecebimentosTable
              records={records}
              loading={loading}
              loadError={loadError}
              deletingId={deletingId}
              onRefresh={() => void loadData()}
              onEdit={handleStartEdit}
              onDelete={(id) => void handleDelete(id)}
            />
          </div>
        )}
      </main>
    </div>
  )
}
