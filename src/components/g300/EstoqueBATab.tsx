// =============================================================================
// SYSTEM: MÓDULO G300 (ESTOQUE, AVARIAS & DRIVE-IN)
// OWNER:  Workspace Admin G300 (Nível 3)
// SCOPE:  Aba Estoque BA (BA30001V9601)
// PURPOSE: Visualização, busca, exportação e importação em massa da base
//          de estoque BA (BA30001V9601) no Supabase.
// =============================================================================

"use client"

import React, { useState, useMemo } from "react"
import { motion } from "framer-motion"
import {
  Database,
  Search,
  RefreshCw,
  Upload,
  FileSpreadsheet,
  Package,
  Layers,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
} from "lucide-react"
import { cn } from "@/lib/utils"

interface BARecord {
  Produto?: string
  Código?: string
  Codigo?: string
  Descrição?: string
  Descricao?: string
  Quantidade?: number | string
  quantidade?: number | string
  [key: string]: unknown
}

interface EstoqueBATabProps {
  baRawList: BARecord[]
  loading?: boolean
  onRefresh?: () => void | Promise<void>
  onOpenImportBA?: () => void
}

const ITEMS_PER_PAGE = 50

export function EstoqueBATab({
  baRawList,
  loading = false,
  onRefresh,
  onOpenImportBA,
}: EstoqueBATabProps) {
  const [search, setSearch] = useState("")
  const [onlyPositive, setOnlyPositive] = useState(false)
  const [sortBy, setSortBy] = useState<"codigo" | "quantidade">("quantidade")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [page, setPage] = useState(1)

  const normalizedRows = useMemo(() => {
    return (baRawList || []).map((row, idx) => {
      const code = String(row.Código || row.Codigo || row.Produto || "").trim().toUpperCase()
      const prod = String(row.Produto || code).trim().toUpperCase()
      const desc = String(row.Descrição || row.Descricao || "-").trim()
      const qty = Number(row.Quantidade ?? row.quantidade ?? 0) || 0
      return {
        key: `${code}-${idx}`,
        code: code || prod || "-",
        prod: prod || code || "-",
        desc: desc || "-",
        qty,
      }
    })
  }, [baRawList])

  const stats = useMemo(() => {
    let totalUnits = 0
    let positiveCount = 0
    const distinctCodes = new Set<string>()
    normalizedRows.forEach((r) => {
      if (r.code && r.code !== "-") distinctCodes.add(r.code)
      totalUnits += r.qty
      if (r.qty > 0) positiveCount++
    })
    return {
      totalSkus: distinctCodes.size || normalizedRows.length,
      totalRows: normalizedRows.length,
      totalUnits,
      positiveCount,
    }
  }, [normalizedRows])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = normalizedRows.filter((r) => {
      if (onlyPositive && r.qty <= 0) return false
      if (!q) return true
      return (
        r.code.toLowerCase().includes(q) ||
        r.prod.toLowerCase().includes(q) ||
        r.desc.toLowerCase().includes(q)
      )
    })

    return [...list].sort((a, b) => {
      if (sortBy === "quantidade") {
        return sortDir === "desc" ? b.qty - a.qty : a.qty - b.qty
      }
      const cmp = a.code.localeCompare(b.code, "pt-BR", { numeric: true, sensitivity: "base" })
      return sortDir === "asc" ? cmp : -cmp
    })
  }, [normalizedRows, search, onlyPositive, sortBy, sortDir])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / ITEMS_PER_PAGE))
  const safePage = Math.min(page, totalPages)
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE
    return filteredRows.slice(start, start + ITEMS_PER_PAGE)
  }, [filteredRows, safePage])

  const handleToggleSort = (field: "codigo" | "quantidade") => {
    setPage(1)
    if (sortBy === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"))
    } else {
      setSortBy(field)
      setSortDir(field === "quantidade" ? "desc" : "asc")
    }
  }

  const handleExportCsv = () => {
    if (filteredRows.length === 0) return
    let csv = "\uFEFFCódigo;Descrição;Quantidade\n"
    filteredRows.forEach((r) => {
      csv += `"${r.code}";"${r.desc.replace(/"/g, '""')}";${r.qty}\n`
    })
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.setAttribute("download", `estoque_ba_BA30001V9601_${new Date().toISOString().split("T")[0]}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <motion.div
      key="estoque-ba-content"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="flex-1 overflow-auto space-y-5 pb-8"
    >
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-6 rounded-2xl bg-white dark:bg-[#0a101d] border border-slate-200 dark:border-white/[0.06] shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-8 h-8 rounded-lg bg-purple-500/12 border border-purple-500/25 flex items-center justify-center text-purple-500">
              <Database size={16} />
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
              Estoque BA
            </h2>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-300 border border-purple-500/20">
              BA30001V9601
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Base de saldo importada do depósito BA (BA30001V9601) usada nos confrontos de estoque.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {onRefresh && (
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={loading ? "animate-spin text-purple-500" : ""} />
              <span>Atualizar</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-40"
          >
            <FileSpreadsheet size={13} className="text-emerald-500" />
            <span>Exportar CSV</span>
          </button>

          {onOpenImportBA && (
            <button
              type="button"
              onClick={onOpenImportBA}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold shadow-lg shadow-purple-600/20 transition-all active:scale-95 cursor-pointer"
            >
              <Upload size={13} />
              <span>Importar BA30001V9601</span>
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#0a101d] border border-slate-200 dark:border-white/[0.06] shadow-sm">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>SKUs na Base</span>
            <Layers size={14} className="text-purple-500" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
            {stats.totalSkus.toLocaleString("pt-BR")}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#0a101d] border border-slate-200 dark:border-white/[0.06] shadow-sm">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Quantidade Total</span>
            <Package size={14} className="text-sky-500" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
            {stats.totalUnits.toLocaleString("pt-BR")}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#0a101d] border border-slate-200 dark:border-white/[0.06] shadow-sm">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span>Itens com Saldo</span>
            <CheckCircle2 size={14} className="text-emerald-500" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
            {stats.positiveCount.toLocaleString("pt-BR")}
          </div>
        </div>
      </div>

      {/* Filtros + Tabela */}
      <div className="rounded-2xl bg-white dark:bg-[#0a101d] border border-slate-200 dark:border-white/[0.06] shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Buscar por código ou descrição..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setOnlyPositive((v) => !v)
                setPage(1)
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer",
                onlyPositive
                  ? "bg-purple-500/12 border-purple-500/40 text-purple-600 dark:text-purple-300"
                  : "bg-slate-50 dark:bg-white/[0.03] border-slate-200 dark:border-white/[0.07] text-slate-600 dark:text-slate-400"
              )}
            >
              Somente saldo &gt; 0
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredRows.length.toLocaleString("pt-BR")} registro(s)
            </span>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-3">
            <Database size={28} className="mx-auto text-slate-400 opacity-60" />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {normalizedRows.length === 0
                ? "Nenhum registro carregado na base BA30001V9601."
                : "Nenhum item encontrado para o filtro aplicado."}
            </p>
            {normalizedRows.length === 0 && onOpenImportBA && (
              <button
                type="button"
                onClick={onOpenImportBA}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Upload size={13} />
                <span>Importar Base BA30001V9601</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02]">
                    <th className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 w-16">
                      #
                    </th>
                    <th className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 w-44">
                      <button
                        type="button"
                        onClick={() => handleToggleSort("codigo")}
                        className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                      >
                        <span>Código</span>
                        <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Descrição
                    </th>
                    <th className="px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right w-36">
                      <button
                        type="button"
                        onClick={() => handleToggleSort("quantidade")}
                        className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-white cursor-pointer ml-auto"
                      >
                        <span>Quantidade</span>
                        <ArrowUpDown size={11} />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                  {paginatedRows.map((row, idx) => (
                    <tr
                      key={row.key}
                      className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition-colors"
                    >
                      <td className="px-4 py-2.5 text-xs text-slate-400 tabular-nums">
                        {(safePage - 1) * ITEMS_PER_PAGE + idx + 1}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-mono font-semibold text-purple-600 dark:text-purple-300">
                        {row.code}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                        {row.desc}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-mono font-semibold text-right text-slate-900 dark:text-white tabular-nums">
                        {row.qty.toLocaleString("pt-BR")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Página {safePage} de {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-white/[0.08] disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-white/[0.08] disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </motion.div>
  )
}

export default EstoqueBATab
