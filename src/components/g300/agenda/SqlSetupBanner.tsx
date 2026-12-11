"use client"

import React, { useState } from "react"
import { Database, Copy, Check, RefreshCw, ChevronUp, ChevronDown } from "lucide-react"
import { G300_RECEBIMENTOS_SQL } from "@/lib/g300RecebimentosService"

interface SqlSetupBannerProps {
  onVerifyTable: () => void
}

export function SqlSetupBanner({ onVerifyTable }: SqlSetupBannerProps) {
  const [showSqlPreview, setShowSqlPreview] = useState(false)
  const [copiedSql, setCopiedSql] = useState(false)

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(G300_RECEBIMENTOS_SQL)
      setCopiedSql(true)
      setTimeout(() => setCopiedSql(false), 2500)
    } catch {
      setShowSqlPreview(true)
    }
  }

  return (
    <div className="rounded-xl border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3.5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Database size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-0.5">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Tabela SQL dedicada pendente no Supabase (salvamento temporário ativo)
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              Seus registros já estão sendo salvos na nuvem. Execute o script de{" "}
              <span className="font-mono text-slate-800 dark:text-slate-200">
                g300_recebimentos
              </span>{" "}
              no SQL Editor do Supabase para ativar a tabela dedicada e migrar os lançamentos automaticamente.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {copiedSql ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedSql ? "SQL copiado" : "Copiar SQL"}</span>
          </button>
          <button
            type="button"
            onClick={onVerifyTable}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RefreshCw size={13} />
            <span>Verificar tabela</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSqlPreview((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>SQL</span>
            {showSqlPreview ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>
      {showSqlPreview && (
        <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 border border-slate-800 text-[11px] font-mono overflow-x-auto max-h-56">
          {G300_RECEBIMENTOS_SQL}
        </pre>
      )}
    </div>
  )
}
