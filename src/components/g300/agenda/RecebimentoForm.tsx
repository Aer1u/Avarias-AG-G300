"use client"

import React, { useState, useEffect, useMemo, useRef } from "react"
import { Check, Loader2, AlertCircle, CheckCircle2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { searchBaseCodigos, type BaseCodigoItem } from "@/components/Resources/baseCodigosService"
import {
  computeUnloadingDuration,
  formatNumber,
  type RecebimentoFormState,
} from "./types"

interface RecebimentoFormProps {
  form: RecebimentoFormState
  editingId: number | null
  saving: boolean
  feedback: { type: "success" | "error"; message: string } | null
  formSectionRef: React.RefObject<HTMLElement | null>
  onChangeField: (field: keyof RecebimentoFormState, value: string) => void
  onChangeSkuInput: (codigo: string) => void
  onSelectSku: (codigo: string, descricao: string) => void
  onDismissFeedback: () => void
  onReset: () => void
  onSubmit: (e: React.FormEvent) => void
}

const INPUT_CLASS =
  "w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-colors"
const LABEL_CLASS = "block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"

export function RecebimentoForm({
  form,
  editingId,
  saving,
  feedback,
  formSectionRef,
  onChangeField,
  onChangeSkuInput,
  onSelectSku,
  onDismissFeedback,
  onReset,
  onSubmit,
}: RecebimentoFormProps) {
  const [skuSuggestions, setSkuSuggestions] = useState<BaseCodigoItem[]>([])
  const [showSkuDropdown, setShowSkuDropdown] = useState(false)
  const [searchingSku, setSearchingSku] = useState(false)
  const skuContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (skuContainerRef.current && !skuContainerRef.current.contains(e.target as Node)) {
        setShowSkuDropdown(false)
      }
    }
    document.addEventListener("mousedown", handleOutsideClick)
    return () => document.removeEventListener("mousedown", handleOutsideClick)
  }, [])

  useEffect(() => {
    const q = form.codigo_produto.trim()
    if (!q || !showSkuDropdown) return

    let cancelled = false
    const timer = setTimeout(async () => {
      setSearchingSku(true)
      const res = await searchBaseCodigos(q, 10)
      if (!cancelled) {
        setSkuSuggestions(res.data)
        const exact = res.data.find(
          (item) => item["Código"].trim().toUpperCase() === q.toUpperCase()
        )
        if (exact && !form.descricao_produto) {
          onSelectSku(exact["Código"].trim().toUpperCase(), exact["Descrição"].trim())
          setShowSkuDropdown(true)
        }
        setSearchingSku(false)
      }
    }, 220)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [form.codigo_produto, form.descricao_produto, showSkuDropdown, onSelectSku])

  const liveDivergence = useMemo(() => {
    const hasNota = form.quantidade_nota.trim() !== ""
    const hasFisica = form.quantidade_fisica.trim() !== ""
    if (!hasNota && !hasFisica) return null
    return (Number(form.quantidade_fisica) || 0) - (Number(form.quantidade_nota) || 0)
  }, [form.quantidade_nota, form.quantidade_fisica])

  const liveDuration = useMemo(
    () => computeUnloadingDuration(form.horario_inicio_desova, form.horario_fim_desova),
    [form.horario_inicio_desova, form.horario_fim_desova]
  )

  return (
    <section
      ref={formSectionRef}
      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {editingId !== null
              ? `Editar Recebimento · NF ${form.nota_fiscal || editingId}`
              : "Cadastro de Recebimento"}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Registre chegada prevista, dados do veículo, conferência física e tempos de desova.
          </p>
        </div>
        {editingId !== null && (
          <button
            type="button"
            onClick={() => {
              setShowSkuDropdown(false)
              onReset()
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <X size={14} />
            <span>Cancelar Edição</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className={cn(
            "flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium",
            feedback.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300"
              : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-300"
          )}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 size={15} className="shrink-0" />
            ) : (
              <AlertCircle size={15} className="shrink-0" />
            )}
            <span>{feedback.message}</span>
          </span>
          <button
            type="button"
            onClick={onDismissFeedback}
            className="opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-6">
        {/* Bloco 1: Programação e Desova */}
        <div className="space-y-4">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            01. Programação, Chegada e Desova
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="rec-data-efetiva" className={LABEL_CLASS}>
                Data efetiva de chegada
              </label>
              <input
                id="rec-data-efetiva"
                type="date"
                value={form.data_efetiva_chegada}
                onChange={(e) => onChangeField("data_efetiva_chegada", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <label htmlFor="rec-data-prevista" className={LABEL_CLASS}>
                Data e horário previstos
              </label>
              <input
                id="rec-data-prevista"
                type="datetime-local"
                value={form.data_hora_prevista}
                onChange={(e) => onChangeField("data_hora_prevista", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <label htmlFor="rec-inicio-desova" className={LABEL_CLASS}>
                Horário de início da desova
              </label>
              <input
                id="rec-inicio-desova"
                type="time"
                value={form.horario_inicio_desova}
                onChange={(e) => onChangeField("horario_inicio_desova", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="rec-fim-desova"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Horário de fim da desova
                </label>
                {liveDuration.label !== "—" && (
                  <span
                    className={cn(
                      "text-[11px] font-mono tabular-nums",
                      liveDuration.invalid
                        ? "text-rose-600 dark:text-rose-400 font-semibold"
                        : "text-slate-500 dark:text-slate-400"
                    )}
                  >
                    Duração: {liveDuration.label}
                  </span>
                )}
              </div>
              <input
                id="rec-fim-desova"
                type="time"
                value={form.horario_fim_desova}
                onChange={(e) => onChangeField("horario_fim_desova", e.target.value)}
                className={cn(
                  INPUT_CLASS,
                  "font-mono tabular-nums",
                  liveDuration.invalid && "border-rose-500 dark:border-rose-500"
                )}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800" />

        {/* Bloco 2: Transporte e Documentação */}
        <div className="space-y-4">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            02. Transporte e Documentação Fiscal
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label htmlFor="rec-nf" className={LABEL_CLASS}>
                Nota fiscal (NF) <span className="text-rose-500">*</span>
              </label>
              <input
                id="rec-nf"
                type="text"
                required
                placeholder="Ex: 123456"
                value={form.nota_fiscal}
                onChange={(e) => onChangeField("nota_fiscal", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <label htmlFor="rec-transportadora" className={LABEL_CLASS}>
                Transportadora
              </label>
              <input
                id="rec-transportadora"
                type="text"
                placeholder="Nome da transportadora"
                value={form.transportadora}
                onChange={(e) => onChangeField("transportadora", e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="rec-motorista" className={LABEL_CLASS}>
                Motorista
              </label>
              <input
                id="rec-motorista"
                type="text"
                placeholder="Nome do motorista"
                value={form.motorista}
                onChange={(e) => onChangeField("motorista", e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="rec-placa" className={LABEL_CLASS}>
                Placa do veículo
              </label>
              <input
                id="rec-placa"
                type="text"
                placeholder="Ex: ABC1D23"
                value={form.placa_veiculo}
                onChange={(e) => onChangeField("placa_veiculo", e.target.value.toUpperCase())}
                className={cn(INPUT_CLASS, "font-mono uppercase")}
              />
            </div>

            <div>
              <label htmlFor="rec-lacre" className={LABEL_CLASS}>
                Lacre
              </label>
              <input
                id="rec-lacre"
                type="text"
                placeholder="Número do lacre"
                value={form.lacre}
                onChange={(e) => onChangeField("lacre", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800" />

        {/* Bloco 3: Produto e Conferência */}
        <div className="space-y-4">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            03. Produto e Conferência de Quantidades
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
            <div ref={skuContainerRef} className="relative sm:col-span-2 lg:col-span-1">
              <label htmlFor="rec-codigo-produto" className={LABEL_CLASS}>
                Código do produto <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  id="rec-codigo-produto"
                  type="text"
                  required
                  autoComplete="off"
                  placeholder="Ex: 1077-02 ou descrição"
                  value={form.codigo_produto}
                  onFocus={() => setShowSkuDropdown(true)}
                  onChange={(e) => {
                    const nextVal = e.target.value.toUpperCase()
                    setShowSkuDropdown(Boolean(nextVal.trim()))
                    if (!nextVal.trim()) setSkuSuggestions([])
                    onChangeSkuInput(nextVal)
                  }}
                  className={cn(INPUT_CLASS, "font-mono uppercase pr-8")}
                />
                {searchingSku && (
                  <Loader2
                    size={14}
                    className="animate-spin text-slate-400 absolute right-3 top-1/2 -translate-y-1/2"
                  />
                )}
              </div>
              {form.descricao_produto && (
                <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400 truncate">
                  {form.descricao_produto}
                </p>
              )}

              {showSkuDropdown && form.codigo_produto.trim().length > 0 && skuSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
                  {skuSuggestions.map((item) => (
                    <button
                      key={item["Código"]}
                      type="button"
                      onClick={() => {
                        onSelectSku(item["Código"].trim().toUpperCase(), item["Descrição"].trim())
                        setShowSkuDropdown(false)
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 border-b border-slate-100 dark:border-slate-800 last:border-b-0 transition-colors cursor-pointer"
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

            <div>
              <label htmlFor="rec-qtd-nota" className={LABEL_CLASS}>
                Quantidade indicada na nota
              </label>
              <input
                id="rec-qtd-nota"
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={form.quantidade_nota}
                onChange={(e) => onChangeField("quantidade_nota", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="rec-qtd-fisica"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Quantidade física recebida
                </label>
                {liveDivergence !== null && (
                  <span
                    className={cn(
                      "text-[11px] font-mono tabular-nums font-medium",
                      liveDivergence === 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : liveDivergence < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-amber-600 dark:text-amber-400"
                    )}
                  >
                    {liveDivergence === 0
                      ? "Sem divergência"
                      : liveDivergence < 0
                      ? `Falta ${formatNumber(Math.abs(liveDivergence))}`
                      : `Sobra +${formatNumber(liveDivergence)}`}
                  </span>
                )}
              </div>
              <input
                id="rec-qtd-fisica"
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={form.quantidade_fisica}
                onChange={(e) => onChangeField("quantidade_fisica", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>

            <div>
              <label htmlFor="rec-avarias" className={LABEL_CLASS}>
                Avarias
              </label>
              <input
                id="rec-avarias"
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={form.avarias}
                onChange={(e) => onChangeField("avarias", e.target.value)}
                className={cn(INPUT_CLASS, "font-mono tabular-nums")}
              />
            </div>
          </div>
        </div>

        {/* Ações do Formulário */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setShowSkuDropdown(false)
              onReset()
            }}
            disabled={saving}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {editingId !== null ? "Cancelar Edição" : "Limpar Campos"}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-sm"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            <span>
              {saving
                ? "Salvando..."
                : editingId !== null
                ? "Atualizar Recebimento"
                : "Salvar Recebimento"}
            </span>
          </button>
        </div>
      </form>
    </section>
  )
}
