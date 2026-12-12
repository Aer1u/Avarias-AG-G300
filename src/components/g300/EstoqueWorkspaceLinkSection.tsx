// =============================================================================
// SYSTEM: MÓDULO G300 — GESTÃO DE EMBALAGENS (ESTOQUE G300)
// OWNER:  Workspace Admin G300 (Nível 3)
// SCOPE:  Vínculo do Estoque G300 com Sistema do Workspace
// PURPOSE: Permite vincular um sistema cadastrado nos Workspaces dentro da
//          aba Estoque G300 e acessar diretamente suas posições no mapa.
// =============================================================================

"use client"

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import {
  Building2,
  Link2,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  MapPin,
  Layers,
  Rows3,
  Package,
  Unlink,
  Search,
  ChevronRight,
  Loader2,
  ArrowRight,
  Warehouse,
  FileText,
  AlertCircle,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { isOpenSystem } from "@/lib/systemVisuals"
import { ITEMS_UPDATED_EVENT } from "@/lib/driveOccupancy"
import {
  fetchWorkspacesWithSystems,
  fetchEstoqueWorkspaceLink,
  getLocalEstoqueWorkspaceLink,
  saveEstoqueWorkspaceLink,
  clearEstoqueWorkspaceLink,
  computeSystemSkuStockSummary,
  type EstoqueWorkspaceLink,
  type WorkspaceWithSystemsGroup,
  type WorkspaceSystemEntry,
} from "@/lib/estoqueWorkspaceLink"

interface EstoqueWorkspaceLinkSectionProps {
  user?: { email?: string | null } | null
  searchQuery?: string
}

export function EstoqueWorkspaceLinkSection({ user, searchQuery = "" }: EstoqueWorkspaceLinkSectionProps) {
  const router = useRouter()

  const [groups, setGroups] = useState<WorkspaceWithSystemsGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [linkedInfo, setLinkedInfo] = useState<EstoqueWorkspaceLink | null>(() =>
    getLocalEstoqueWorkspaceLink()
  )
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("")
  const [systemSearch, setSystemSearch] = useState("")
  const [showPicker, setShowPicker] = useState<boolean>(() => !getLocalEstoqueWorkspaceLink())
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const isHydratingRef = useRef(false)

  const loadData = useCallback(async (manualRefresh = false) => {
    isHydratingRef.current = true
    setLoading(true)
    if (manualRefresh) setFeedback(null)
    try {
      const [wsGroups, savedLink] = await Promise.all([
        fetchWorkspacesWithSystems(),
        fetchEstoqueWorkspaceLink(),
      ])
      setGroups(wsGroups)
      setLinkedInfo(savedLink)
      if (!savedLink) {
        setShowPicker(true)
      }

      setSelectedWorkspaceId((prev) => {
        if (prev && wsGroups.some((g) => g.workspace.id === prev)) return prev
        if (savedLink && wsGroups.some((g) => g.workspace.id === savedLink.workspaceId)) {
          return savedLink.workspaceId
        }
        const firstWithSystems = wsGroups.find((g) => g.systems.length > 0)
        return firstWithSystems?.workspace.id || wsGroups[0]?.workspace.id || ""
      })

      setRefreshTick((t) => t + 1)
      if (manualRefresh) {
        setFeedback({
          type: "ok",
          text: "Sistemas e saldos do Workspace atualizados.",
        })
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Não foi possível atualizar os sistemas do Workspace."
      setFeedback({ type: "err", text: msg })
    } finally {
      isHydratingRef.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => {
      if (active) void loadData(false)
    })
    const onItemsUpdated = () => {
      if (!active || isHydratingRef.current) return
      setRefreshTick((t) => t + 1)
    }
    window.addEventListener(ITEMS_UPDATED_EVENT, onItemsUpdated)
    return () => {
      active = false
      window.removeEventListener(ITEMS_UPDATED_EVENT, onItemsUpdated)
    }
  }, [loadData])

  const linkedEntry: WorkspaceSystemEntry | null = useMemo(() => {
    if (!linkedInfo) return null
    for (const grp of groups) {
      if (grp.workspace.id === linkedInfo.workspaceId) {
        const found = grp.systems.find(
          (entry) =>
            entry.system.id === linkedInfo.systemId ||
            (linkedInfo.systemCode && entry.system.code === linkedInfo.systemCode)
        )
        if (found) return found
      }
    }
    return null
  }, [groups, linkedInfo])

  const currentWorkspaceGroup = useMemo(() => {
    return groups.find((g) => g.workspace.id === selectedWorkspaceId) || groups[0] || null
  }, [groups, selectedWorkspaceId])

  const filteredSystems = useMemo(() => {
    if (!currentWorkspaceGroup) return []
    const q = systemSearch.trim().toLowerCase()
    if (!q) return currentWorkspaceGroup.systems
    return currentWorkspaceGroup.systems.filter(
      (entry) =>
        entry.system.name.toLowerCase().includes(q) ||
        entry.system.code.toLowerCase().includes(q) ||
        entry.system.description.toLowerCase().includes(q)
    )
  }, [currentWorkspaceGroup, systemSearch])

  const handleLinkSystem = async (entry: WorkspaceSystemEntry) => {
    setSaving(true)
    setFeedback(null)
    const nextLink: EstoqueWorkspaceLink = {
      workspaceId: entry.workspace.id,
      workspaceName: entry.workspace.name,
      systemId: entry.system.id,
      systemCode: entry.system.code,
      systemName: entry.system.name,
      systemColor: entry.system.color || "#10b981",
      systemIcon: entry.system.icon || "📦",
      updatedAt: new Date().toISOString(),
      updatedBy: user?.email || null,
    }

    const res = await saveEstoqueWorkspaceLink(nextLink)
    setLinkedInfo(nextLink)
    setShowPicker(false)
    setSaving(false)
    if (res.error) {
      setFeedback({
        type: "ok",
        text: `Sistema "${entry.system.name}" vinculado localmente ao Estoque G300 (sincronização pendente).`,
      })
    } else {
      setFeedback({
        type: "ok",
        text: `Sistema "${entry.system.name}" vinculado ao Estoque G300.`,
      })
    }
  }

  const handleUnlink = async () => {
    setSaving(true)
    setFeedback(null)
    await clearEstoqueWorkspaceLink()
    setLinkedInfo(null)
    setShowPicker(true)
    setSaving(false)
  }

  const handleGoToPositions = (objectId?: string) => {
    if (!linkedInfo) return
    const wsId = linkedEntry?.workspace.id || linkedInfo.workspaceId
    const sysId = linkedEntry?.system.id || linkedInfo.systemId
    const base = `/workspaces/${encodeURIComponent(wsId)}?system=${encodeURIComponent(sysId)}`
    const url = objectId ? `${base}&object=${encodeURIComponent(objectId)}` : base
    router.push(url)
  }

  const totalSystemsAvailable = useMemo(
    () => groups.reduce((sum, g) => sum + g.systems.length, 0),
    [groups]
  )

  const skuStockSummary = useMemo(() => {
    void refreshTick
    const sysId = linkedEntry?.system.id || linkedInfo?.systemId || ""
    return computeSystemSkuStockSummary(sysId)
  }, [linkedEntry, linkedInfo, groups, refreshTick])

  const filteredSkuItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return skuStockSummary.items
    return skuStockSummary.items.filter(
      (it) =>
        it.sku.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q)
    )
  }, [skuStockSummary.items, searchQuery])

  const handleExportSkuCsv = () => {
    if (filteredSkuItems.length === 0) return
    let csv = "\uFEFFCód. Produto;Descrição;Posições;Quantidade (CD)\n"
    filteredSkuItems.forEach((it) => {
      csv += `"${it.sku}";"${it.description.replace(/"/g, '""')}";${it.positionsCount};${it.quantity}\n`
    })
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.setAttribute("download", `estoque_g300_sistema_${new Date().toISOString().split("T")[0]}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho do Vínculo no Estoque G300 */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-xl bg-[#0B1120] border border-white/[0.06]">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
              <Link2 size={14} />
            </div>
            <h3 className="text-sm font-semibold tracking-tight text-white">
              Vínculo com Workspace · Estoque G300
            </h3>
            {linkedInfo && (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/25">
                <CheckCircle2 size={11} />
                {linkedEntry?.system.name || linkedInfo.systemName || "Sistema vinculado"}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            Vincule um dos sistemas cadastrados no Workspace e acesse diretamente suas posições no mapa.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? "animate-spin text-emerald-400" : ""} />
            <span>Atualizar sistemas</span>
          </button>

          {linkedInfo && (
            <>
              <button
                type="button"
                onClick={() => setShowPicker((prev) => !prev)}
                className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11px] font-medium text-slate-300 transition-colors cursor-pointer"
              >
                {showPicker ? "Ocultar seletor" : "Trocar sistema"}
              </button>
              <button
                type="button"
                onClick={() => void handleUnlink()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[11px] font-medium text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Unlink size={12} />
                <span>Desvincular</span>
              </button>
              <button
                type="button"
                onClick={() => handleGoToPositions()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shadow-lg shadow-emerald-600/20 transition-all active:scale-95 cursor-pointer"
              >
                <MapPin size={13} />
                <span>Ir para posições no Workspace</span>
                <ExternalLink size={12} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback de Ação */}
      {feedback && (
        <div
          className={cn(
            "px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3",
            feedback.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/25 text-rose-300"
          )}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "err" ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Card do Sistema Vinculado + Atalho Direto para as Posições */}
      {linkedInfo && (
        <div className="rounded-xl bg-[#0B1120] border border-white/[0.06] overflow-hidden">
          {/* Resumo + Posições vinculadas no Workspace */}
          {loading && !linkedEntry ? (
            <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 size={14} className="animate-spin text-emerald-500" />
              <span>Carregando posições do sistema no Workspace...</span>
            </div>
          ) : linkedEntry ? (
            <div className="p-5 space-y-4">
              {/* KPIs do Sistema */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                    <span>Estruturas / Posições</span>
                    <Warehouse size={12} className="text-sky-400" />
                  </div>
                  <div className="text-lg font-semibold text-white mt-1 tabular-nums">
                    {linkedEntry.totalPositionsCount}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                    <span>Canais</span>
                    <Rows3 size={12} className="text-violet-400" />
                  </div>
                  <div className="text-lg font-semibold text-white mt-1 tabular-nums">
                    {linkedEntry.totalChannelsCount}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                    <span>Paletes Ocupados</span>
                    <Layers size={12} className="text-amber-400" />
                  </div>
                  <div className="text-lg font-semibold text-white mt-1 tabular-nums">
                    {linkedEntry.occupiedSlots.toLocaleString("pt-BR")}
                    {linkedEntry.totalSlots > 0 && (
                      <span className="text-xs font-normal text-slate-400 ml-1">
                        / {linkedEntry.totalSlots.toLocaleString("pt-BR")}
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                    <span>Unidades Alocadas</span>
                    <Package size={12} className="text-emerald-400" />
                  </div>
                  <div className="text-lg font-semibold text-white mt-1 tabular-nums">
                    {linkedEntry.totalUnits.toLocaleString("pt-BR")}
                  </div>
                </div>
              </div>

              {/* Lista de Posições Vinculadas com Atalho Direto */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Posições vinculadas a este sistema ({linkedEntry.linkedStructures.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => handleGoToPositions()}
                    className="text-xs font-medium text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Ver mapa completo</span>
                    <ChevronRight size={13} />
                  </button>
                </div>

                {linkedEntry.linkedStructures.length === 0 ? (
                  <div className="p-5 rounded-xl border border-dashed border-white/[0.08] text-center space-y-2">
                    <p className="text-xs text-slate-400">
                      Este sistema ainda não possui Drive-Ins ou compartimentos vinculados no Workspace.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleGoToPositions()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                    >
                      <MapPin size={13} />
                      <span>Abrir Workspace para mapear posições</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {linkedEntry.linkedStructures.map((st) => (
                      <button
                        key={st.storageObjectId}
                        type="button"
                        onClick={() => handleGoToPositions(st.storageObjectId)}
                        className="group text-left p-3 rounded-xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-emerald-500/40 transition-all flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-white truncate">
                              {st.storageObjectLabel || st.storageObjectId}
                            </span>
                            {st.isOrigin && (
                              <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">
                                Origem
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-400">
                            <span>
                              {st.isCompartment
                                ? "Compartimento"
                                : `${st.linkedChannels.length || st.totalChannelsCount} ${
                                    (st.linkedChannels.length || st.totalChannelsCount) === 1
                                      ? "canal"
                                      : "canais"
                                  }`}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {st.occupiedSlots} pal. / {st.totalUnits.toLocaleString("pt-BR")} un.
                            </span>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 opacity-80 group-hover:opacity-100 shrink-0">
                          <span>Ir</span>
                          <ExternalLink size={12} />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Estoque Contado por Produto (SKU) — fonte do Disponível CD no Painel Comparativo */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                      Estoque G300 Contado por Produto ({filteredSkuItems.length})
                    </h4>
                    <p className="text-[10px] text-slate-500">
                      Quantidades somadas a partir das posições mapeadas deste sistema e consideradas como Disponível CD no Painel Comparativo.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportSkuCsv}
                    disabled={filteredSkuItems.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[10.5px] font-semibold text-slate-300 transition-colors cursor-pointer disabled:opacity-40 self-start sm:self-auto"
                  >
                    <FileText size={12} className="text-emerald-400" />
                    <span>Exportar CSV</span>
                  </button>
                </div>

                {filteredSkuItems.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/[0.08] text-center text-xs text-slate-500">
                    {skuStockSummary.items.length === 0
                      ? "Nenhum produto com saldo alocado nas posições deste sistema."
                      : `Nenhum produto encontrado para "${searchQuery}".`}
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-white/[0.06] bg-white/[0.01]">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.05] bg-white/[0.02]">
                          <th className="px-3.5 py-2 text-[9.5px] font-semibold text-slate-400 uppercase tracking-widest w-[130px]">Cód. Produto</th>
                          <th className="px-3.5 py-2 text-[9.5px] font-semibold text-slate-400 uppercase tracking-widest">Descrição</th>
                          <th className="px-3.5 py-2 text-[9.5px] font-semibold text-slate-400 uppercase tracking-widest text-center w-[100px]">Posições</th>
                          <th className="px-3.5 py-2 text-[9.5px] font-semibold text-slate-400 uppercase tracking-widest text-right w-[130px]">Quantidade (CD)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {filteredSkuItems.map((row) => (
                          <tr key={row.sku} className="hover:bg-white/[0.02] transition-colors">
                            <td className="px-3.5 py-2 text-[11px] font-mono font-semibold text-emerald-400">
                              {row.sku}
                            </td>
                            <td className="px-3.5 py-2 text-[11px] text-slate-300">
                              {row.description || "—"}
                            </td>
                            <td className="px-3.5 py-2 text-[11px] font-mono text-slate-400 text-center tabular-nums">
                              {row.positionsCount}
                            </td>
                            <td className="px-3.5 py-2 text-[11px] font-mono font-semibold text-white text-right tabular-nums">
                              {row.quantity.toLocaleString("pt-BR")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-5 text-xs text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>
                O sistema vinculado ({linkedInfo.systemName || linkedInfo.systemCode}) não foi encontrado nos dados locais atuais. Você pode abrir o Workspace ou selecionar outro sistema abaixo.
              </span>
              <button
                type="button"
                onClick={() => handleGoToPositions()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                <ExternalLink size={13} />
                <span>Abrir Workspace</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Painel de Escolha / Vinculação de Workspace e Sistema */}
      {showPicker && (
        <div className="rounded-xl bg-[#0B1120] border border-white/[0.06] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-white">
                Selecionar sistema do Workspace
              </h4>
              <p className="text-[11px] text-slate-400">
                Escolha o Workspace e selecione qual sistema deseja vincular ao Estoque G300 ({totalSystemsAvailable} {totalSystemsAvailable === 1 ? "sistema encontrado" : "sistemas encontrados"}).
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={systemSearch}
                onChange={(e) => setSystemSearch(e.target.value)}
                placeholder="Buscar sistema..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {loading && groups.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 size={15} className="animate-spin text-emerald-500" />
              <span>Buscando workspaces e sistemas no servidor...</span>
            </div>
          ) : groups.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 space-y-3">
              <Building2 size={24} className="mx-auto text-slate-500 opacity-60" />
              <p>Nenhum Workspace encontrado.</p>
              <button
                type="button"
                onClick={() => router.push("/workspaces")}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
              >
                <span>Ir para Workspaces</span>
                <ArrowRight size={13} />
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Workspace
                </label>
                <div className="flex flex-wrap gap-2">
                  {groups.map((grp) => {
                    const active = grp.workspace.id === currentWorkspaceGroup?.workspace.id
                    return (
                      <button
                        key={grp.workspace.id}
                        type="button"
                        onClick={() => setSelectedWorkspaceId(grp.workspace.id)}
                        className={cn(
                          "inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer",
                          active
                            ? "bg-emerald-500/12 border-emerald-500/40 text-emerald-300"
                            : "bg-white/[0.025] hover:bg-white/[0.05] border-white/[0.06] text-slate-300"
                        )}
                      >
                        <Building2 size={12} className={active ? "text-emerald-400" : "text-slate-400"} />
                        <span className="truncate max-w-[220px]">{grp.workspace.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] tabular-nums">
                          {grp.systems.length}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {currentWorkspaceGroup && (
                <div className="space-y-2">
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                    Sistemas disponíveis em {currentWorkspaceGroup.workspace.name}
                  </label>

                  {filteredSystems.length === 0 ? (
                    <div className="py-8 px-4 rounded-xl border border-dashed border-white/[0.08] text-center space-y-2">
                      <p className="text-xs text-slate-400">
                        {currentWorkspaceGroup.systems.length === 0
                          ? "Este Workspace ainda não possui sistemas cadastrados."
                          : "Nenhum sistema encontrado para a busca informada."}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          router.push(`/workspaces/${encodeURIComponent(currentWorkspaceGroup.workspace.id)}`)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-slate-200 cursor-pointer"
                      >
                        <span>Abrir Workspace</span>
                        <ExternalLink size={12} />
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {filteredSystems.map((entry) => {
                        const isCurrentlyLinked =
                          linkedInfo?.workspaceId === entry.workspace.id &&
                          linkedInfo?.systemId === entry.system.id
                        const openSys = isOpenSystem(entry.system)

                        return (
                          <div
                            key={entry.system.id}
                            className={cn(
                              "p-4 rounded-xl border transition-all flex flex-col justify-between gap-3",
                              isCurrentlyLinked
                                ? "bg-emerald-500/10 border-emerald-500/40"
                                : "bg-white/[0.025] border-white/[0.06] hover:border-white/[0.14]"
                            )}
                          >
                            <div className="flex items-start gap-3">
                              <div
                                className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0 border"
                                style={{
                                  backgroundColor: `${entry.system.color}20`,
                                  borderColor: `${entry.system.color}45`,
                                }}
                              >
                                {entry.system.icon || "📦"}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: entry.system.color }}
                                  />
                                  <span className="text-xs font-semibold text-white truncate">
                                    {entry.system.name}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300">
                                    {entry.system.code}
                                  </span>
                                  <span
                                    className={cn(
                                      "text-[10px] font-medium px-1.5 py-0.5 rounded",
                                      openSys
                                        ? "bg-emerald-500/12 text-emerald-300"
                                        : "bg-sky-500/12 text-sky-300"
                                    )}
                                  >
                                    {openSys ? "Livre" : "Saldo"}
                                  </span>
                                </div>
                                {entry.system.description && (
                                  <p className="text-[11px] text-slate-400 line-clamp-2">
                                    {entry.system.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {entry.totalPositionsCount}{" "}
                                {entry.totalPositionsCount === 1 ? "posição" : "posições"} ·{" "}
                                {entry.occupiedSlots} pal.
                              </span>

                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleLinkSystem(entry)}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer disabled:opacity-50",
                                  isCurrentlyLinked
                                    ? "bg-emerald-600 text-white"
                                    : "bg-emerald-600 hover:bg-emerald-500 text-white"
                                )}
                              >
                                {isCurrentlyLinked ? (
                                  <>
                                    <CheckCircle2 size={12} />
                                    <span>Vinculado</span>
                                  </>
                                ) : (
                                  <>
                                    <Link2 size={12} />
                                    <span>Vincular</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default EstoqueWorkspaceLinkSection
