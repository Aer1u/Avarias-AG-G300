"use client"

import React, { useState, useMemo } from "react"
import { Search, RefreshCw, AlertCircle, Edit2, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import type { RecebimentoAgendaRecord } from "@/lib/g300RecebimentosService"
import {
  computeUnloadingDuration,
  formatDisplayDate,
  formatDisplayDateTime,
  formatDisplayTime,
  formatNumber,
} from "./types"

interface RecebimentosTableProps {
  records: RecebimentoAgendaRecord[]
  loading: boolean
  loadError: string | null
  deletingId: number | null
  onRefresh: () => void
  onEdit: (record: RecebimentoAgendaRecord) => void
  onDelete: (id: number) => void
}

export function RecebimentosTable({
  records,
  loading,
  loadError,
  deletingId,
  onRefresh,
  onEdit,
  onDelete,
}: RecebimentosTableProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return records
    return records.filter((r) => {
      return (
        r.nota_fiscal.toLowerCase().includes(q) ||
        r.codigo_produto.toLowerCase().includes(q) ||
        (r.descricao_produto || "").toLowerCase().includes(q) ||
        (r.transportadora || "").toLowerCase().includes(q) ||
        (r.motorista || "").toLowerCase().includes(q) ||
        (r.placa_veiculo || "").toLowerCase().includes(q) ||
        (r.lacre || "").toLowerCase().includes(q)
      )
    })
  }, [records, searchQuery])

  const summaryStats = useMemo(() => {
    let totalNota = 0
    let totalFisica = 0
    let totalAvarias = 0
    for (const r of filteredRecords) {
      totalNota += Number(r.quantidade_nota) || 0
      totalFisica += Number(r.quantidade_fisica) || 0
      totalAvarias += Number(r.avarias) || 0
    }
    return {
      count: filteredRecords.length,
      totalNota,
      totalFisica,
      totalAvarias,
    }
  }, [filteredRecords])

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
      {/* Barra de Sumário */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-slate-200 dark:border-slate-800">
        <div className="px-5 py-4 border-b lg:border-b-0 border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Recebimentos registrados</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {summaryStats.count.toLocaleString("pt-BR")}
          </p>
        </div>
        <div className="px-5 py-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Quantidade na nota</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatNumber(summaryStats.totalNota)}
          </p>
        </div>
        <div className="px-5 py-4 border-r border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Quantidade física recebida</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatNumber(summaryStats.totalFisica)}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total de avarias</p>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1">
            {formatNumber(summaryStats.totalAvarias)}
          </p>
        </div>
      </div>

      {/* Barra de Busca e Atualização */}
      <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
        <div className="relative flex-1 max-w-md">
          <Search
            size={15}
            className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrar por NF, produto, transportadora, motorista ou placa..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700/80 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw size={13} className={cn(loading && "animate-spin")} />
          <span>Atualizar lista</span>
        </button>
      </div>

      {/* Estados de carregamento, erro, vazio e tabela */}
      {loadError ? (
        <div className="p-8 text-center space-y-3">
          <AlertCircle size={24} className="text-rose-500 mx-auto" />
          <p className="text-sm text-rose-600 dark:text-rose-400 font-medium">{loadError}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : loading ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-10 w-full rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {searchQuery
              ? "Nenhum recebimento encontrado para esse filtro."
              : "Nenhum recebimento cadastrado ainda."}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {searchQuery
              ? "Ajuste o termo de busca ou limpe o filtro para visualizar todos os registros."
              : "Preencha o formulário acima e clique em Salvar Recebimento para iniciar a base."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-3 whitespace-nowrap">Chegada Efetiva</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Previsto</th>
                <th className="py-2.5 px-3 whitespace-nowrap">NF</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Transportadora / Motorista</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Placa / Lacre</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Produto</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Qtd. Nota</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Qtd. Física</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Divergência</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Avarias</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Desova</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {filteredRecords.map((rec) => {
                const div = (Number(rec.quantidade_fisica) || 0) - (Number(rec.quantidade_nota) || 0)
                const dur = computeUnloadingDuration(
                  rec.horario_inicio_desova,
                  rec.horario_fim_desova
                )
                return (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {formatDisplayDate(rec.data_efetiva_chegada)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatDisplayDateTime(rec.data_hora_prevista)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {rec.nota_fiscal}
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {rec.transportadora || "—"}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {rec.motorista || "—"}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">
                        {rec.placa_veiculo || "—"}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {rec.lacre ? `Lacre ${rec.lacre}` : "—"}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[220px]">
                      <div className="font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        {rec.codigo_produto}
                      </div>
                      {rec.descricao_produto && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {rec.descricao_produto}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatNumber(rec.quantidade_nota)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatNumber(rec.quantidade_fisica)}
                    </td>
                    <td
                      className={cn(
                        "py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-medium",
                        div === 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : div < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-amber-600 dark:text-amber-400"
                      )}
                    >
                      {div === 0
                        ? "0"
                        : div > 0
                        ? `+${formatNumber(div)}`
                        : formatNumber(div)}
                    </td>
                    <td
                      className={cn(
                        "py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap",
                        rec.avarias > 0
                          ? "text-rose-600 dark:text-rose-400 font-semibold"
                          : "text-slate-500 dark:text-slate-400"
                      )}
                    >
                      {formatNumber(rec.avarias)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-700 dark:text-slate-200">
                        {formatDisplayTime(rec.horario_inicio_desova)} –{" "}
                        {formatDisplayTime(rec.horario_fim_desova)}
                      </div>
                      {dur.label !== "—" && !dur.invalid && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {dur.label}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onEdit(rec)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                          title="Editar recebimento"
                        >
                          <Edit2 size={14} />
                        </button>
                        {confirmDeleteId === rec.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === rec.id}
                              onClick={() => {
                                onDelete(rec.id)
                                setConfirmDeleteId(null)
                              }}
                              className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer"
                            >
                              {deletingId === rec.id ? "..." : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                            title="Excluir recebimento"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
