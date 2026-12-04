"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import {
  Map,
  Plus,
  Search,
  Layers,
  Clock,
  User,
  Archive,
  Trash2,
  Edit3,
  FolderOpen,
  ChevronLeft,
  ArrowRight,
  Box,
  Lock,
  RefreshCcw,
  Eye,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react"
import { useIAM } from "@/providers/IAMProvider"
import {
  workspacesService,
  canUserCreateWorkspace,
  canUserEditWorkspace,
  type WorkspaceMap,
} from "@/lib/workspacesService"
import { GlobalAdminBar } from "@/components/IAM/GlobalAdminBar"

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function relativeTime(iso: string): string {
  try {
    const diff = Date.now() - new Date(iso).getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return "agora mesmo"
    if (mins < 60) return `há ${mins} min`
    const hours = Math.floor(mins / 60)
    if (hours < 24) return `há ${hours}h`
    const days = Math.floor(hours / 24)
    return `há ${days} dia${days > 1 ? "s" : ""}`
  } catch {
    return ""
  }
}

// ─── Componente Principal ───────────────────────────────────────────────────

export default function WorkspacesPage() {
  const router = useRouter()
  const { userEmail, userName, isAuthenticated, isAnyAdmin, authorityLevel } = useIAM()

  const isAdmin = isAnyAdmin || (authorityLevel !== null && authorityLevel <= 3)

  const [workspaces, setWorkspaces] = useState<WorkspaceMap[]>([])
  const [search, setSearch] = useState("")
  const [showArchived, setShowArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState("")
  const [newDesc, setNewDesc] = useState("")
  const [createError, setCreateError] = useState("")
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Modal de gerenciamento de criadores autorizados (Admin)
  const [managingCreators, setManagingCreators] = useState(false)
  const [authorizedCreators, setAuthorizedCreators] = useState<string[]>([])
  const [newCreatorEmail, setNewCreatorEmail] = useState("")
  const [creatorError, setCreatorError] = useState("")

  // Permissão de criação para o usuário atual
  const canCreate = canUserCreateWorkspace(userEmail, isAdmin)

  // Carrega workspaces (TODOS visualizam TODOS os workspaces)
  const load = useCallback(() => {
    const list = workspacesService.getAllWorkspaces()
    setWorkspaces(list)
    setAuthorizedCreators(workspacesService.getAuthorizedCreators())

    // Sincroniza do Supabase em segundo plano
    workspacesService.syncFromSupabase().then((synced) => {
      setWorkspaces(synced)
      setAuthorizedCreators(workspacesService.getAuthorizedCreators())
    })
  }, [])

  useEffect(() => {
    Promise.resolve().then(() => {
      load()
    })
  }, [load])

  // ─── Criar Workspace ──────────────────────────────────────────
  async function handleCreate() {
    if (!newName.trim()) {
      setCreateError("O nome é obrigatório.")
      return
    }
    const result = await workspacesService.createWorkspaceAsync(
      {
        name: newName.trim(),
        description: newDesc.trim(),
        ownerEmail: userEmail || "desconhecido@nexus.corp",
        ownerName: userName || userEmail || "Usuário",
      },
      isAdmin
    )
    if (!result.success || !result.workspace) {
      setCreateError(result.error || "Erro ao criar workspace.")
      return
    }
    setCreating(false)
    setNewName("")
    setNewDesc("")
    setCreateError("")
    router.push(`/workspaces/${result.workspace.id}`)
  }

  // ─── Gerenciar Criadores Autorizados ──────────────────────────
  function handleAddCreator() {
    if (!newCreatorEmail.trim()) return
    const res = workspacesService.addAuthorizedCreator(newCreatorEmail.trim(), isAdmin)
    if (!res.success) {
      setCreatorError(res.error || "Erro ao autorizar criador.")
      return
    }
    setNewCreatorEmail("")
    setCreatorError("")
    setAuthorizedCreators(workspacesService.getAuthorizedCreators())
  }

  function handleRemoveCreator(email: string) {
    workspacesService.removeAuthorizedCreator(email, isAdmin)
    setAuthorizedCreators(workspacesService.getAuthorizedCreators())
  }

  // ─── Arquivar / Restaurar ─────────────────────────────────────
  function handleArchive(ws: WorkspaceMap) {
    if (ws.status === "archived") {
      workspacesService.restoreWorkspace(ws.id, userEmail || "", isAdmin)
    } else {
      workspacesService.archiveWorkspace(ws.id, userEmail || "", isAdmin)
    }
    load()
  }

  // ─── Excluir ──────────────────────────────────────────────────
  function handleDelete(id: string) {
    workspacesService.deleteWorkspace(id, userEmail || "", isAdmin)
    setDeletingId(null)
    load()
  }

  // ─── Filtros ──────────────────────────────────────────────────
  const filtered = workspaces.filter((ws) => {
    if (!showArchived && ws.status === "archived") return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      ws.name.toLowerCase().includes(q) ||
      ws.description.toLowerCase().includes(q) ||
      ws.ownerName.toLowerCase().includes(q) ||
      ws.ownerEmail.toLowerCase().includes(q)
    )
  })

  const active = workspaces.filter((ws) => ws.status === "active")
  const archived = workspaces.filter((ws) => ws.status === "archived")

  // ─── Guard: Não autenticado ──────────────────────────────────
  if (!isAuthenticated || !userEmail) {
    return (
      <div
        className="min-h-screen w-full bg-[#080d18] flex flex-col items-center justify-center gap-4 text-slate-400 font-light"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 80% 35% at 50% -10%, rgba(16,185,129,0.07), rgba(56,189,248,0.05) 45%, transparent 75%)",
        }}
      >
        <Lock size={32} className="text-emerald-400/80" />
        <p className="text-sm font-light">
          Você precisa estar autenticado para acessar a galeria de Workspaces.
        </p>
        <button
          onClick={() => router.push("/")}
          className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-xs font-normal text-slate-200 transition-colors cursor-pointer"
        >
          Voltar ao início
        </button>
      </div>
    )
  }

  return (
    <div
      className="min-h-screen w-full flex flex-col bg-[#080d18] text-slate-200 font-light"
      style={{
        backgroundImage:
          "radial-gradient(ellipse 80% 35% at 50% -10%, rgba(16,185,129,0.07), rgba(56,189,248,0.05) 45%, transparent 75%)",
      }}
    >
      <GlobalAdminBar />

      {/* Header */}
      <header className="relative z-20 w-full border-b border-white/[0.06] bg-[#080d18]/85 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 shrink-0 min-w-0">
            <button
              onClick={() => router.push("/")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 -ml-2.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.05] text-xs font-normal transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft size={14} />
              <span>Voltar</span>
            </button>

            <div className="h-4 w-px bg-white/[0.08] hidden sm:block" />

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-medium text-emerald-400 hidden sm:inline">AG</span>
              <span className="text-slate-600 text-xs hidden sm:inline">/</span>
              <h1 className="text-base font-normal text-white tracking-tight truncate">
                Workspaces
              </h1>
              <span className="hidden md:inline text-xs font-light text-slate-500">
                · Galeria Pública · Todos Podem Visualizar
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Botão de gestão de criadores exclusivo para Admin */}
            {isAdmin && (
              <button
                onClick={() => setManagingCreators(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 hover:text-white text-xs font-normal transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Definir quais usuários podem criar workspaces"
              >
                <ShieldCheck size={13} className="text-sky-400" />
                <span>Definir Criadores</span>
                {authorizedCreators.length > 0 && (
                  <span className="px-1.5 py-px rounded bg-sky-500/15 text-[10px] text-sky-300 font-normal tabular-nums">
                    {authorizedCreators.length}
                  </span>
                )}
              </button>
            )}

            {/* Botão criar workspace (com restrição por regra) */}
            {canCreate ? (
              <button
                onClick={() => {
                  setCreating(true)
                  setCreateError("")
                  setNewName("")
                  setNewDesc("")
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-normal transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus size={14} />
                <span>Novo Workspace</span>
              </button>
            ) : (
              <div className="relative group">
                <button
                  disabled
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.03] text-slate-500 text-xs font-light cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <Lock size={12} className="text-slate-500" />
                  <span>Novo Workspace</span>
                </button>
                <div className="absolute right-0 top-full mt-1.5 w-60 p-2.5 rounded-lg bg-[#0c121e] border border-white/[0.08] text-[11px] font-light text-slate-400 shadow-2xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-30">
                  A criação de novos workspaces é restrita a administradores e usuários autorizados pelo gestor.
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Conteúdo principal */}
      <main className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Métricas rápidas (barra aberta sem card grosso) */}
        <div className="pb-3 border-b border-white/[0.05] flex flex-wrap items-center justify-between gap-3 text-xs font-light text-slate-400">
          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <span className="inline-flex items-center gap-1.5">
              <Layers size={13} className="text-emerald-400/90" />
              <strong className="font-normal text-slate-100 tabular-nums">{active.length}</strong>{" "}
              mapas disponíveis
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Archive size={13} className="text-slate-500" />
              <strong className="font-normal text-slate-300 tabular-nums">{archived.length}</strong>{" "}
              arquivados
            </span>
            <span className="hidden lg:inline-flex items-center gap-1.5 text-slate-500">
              <Eye size={13} className="text-sky-400/80" />
              Qualquer colaborador pode navegar e inspecionar em 2D, 3D e Isométrico
            </span>
          </div>

          <div className="text-xs font-light text-slate-400">
            Conectado como{" "}
            <strong className="font-normal text-slate-200">{userName || userEmail}</strong>{" "}
            <span className="text-slate-600">·</span>{" "}
            {canCreate ? (
              <span className="text-emerald-300 font-normal">Autorizado a criar</span>
            ) : (
              <span className="text-slate-500">Modo visualizador</span>
            )}
          </div>
        </div>

        {/* Barra de busca + filtros */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar mapas por nome, descrição ou autor..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs font-light text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/40 transition-colors"
            />
          </div>
          <button
            onClick={() => setShowArchived((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showArchived
                ? "bg-sky-500/18 text-sky-200 font-normal"
                : "bg-white/[0.03] hover:bg-white/[0.05] text-slate-400 hover:text-slate-200 font-light"
            }`}
          >
            <Archive size={13} className={showArchived ? "text-sky-300" : ""} />
            <span>Arquivados</span>
          </button>
          <button
            onClick={load}
            className="p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Atualizar lista"
          >
            <RefreshCcw size={13} className="text-sky-400" />
          </button>
        </div>

        {/* Grid de Workspaces */}
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center gap-4 border-t border-white/[0.05]">
            <div className="w-12 h-12 rounded-xl bg-white/[0.03] flex items-center justify-center">
              <Map size={22} className="text-slate-500" />
            </div>
            <div>
              <p className="text-sm font-normal text-slate-200 mb-1">
                {search ? "Nenhum workspace encontrado" : "Nenhum workspace cadastrado"}
              </p>
              <p className="text-xs font-light text-slate-500">
                {search
                  ? "Tente outro termo de busca."
                  : canCreate
                  ? 'Clique em "Novo Workspace" para criar seu primeiro mapa.'
                  : "Solicite a um administrador permissão para criar workspaces."}
              </p>
            </div>
            {!search && canCreate && (
              <button
                onClick={() => {
                  setCreating(true)
                  setCreateError("")
                  setNewName("")
                  setNewDesc("")
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/18 hover:bg-emerald-500/28 text-emerald-200 text-xs font-normal transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Criar primeiro workspace</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filtered.map((ws) => (
              <WorkspaceCard
                key={ws.id}
                ws={ws}
                isAdmin={isAdmin}
                currentUserEmail={userEmail || ""}
                onOpen={() => router.push(`/workspaces/${ws.id}`)}
                onArchive={() => handleArchive(ws)}
                onDeleteRequest={() => setDeletingId(ws.id)}
              />
            ))}
          </div>
        )}
      </main>

      {/* Modal Criar Workspace */}
      {creating && (
        <div
          className="fixed inset-0 z-50 bg-[#04070d]/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setCreating(false)}
        >
          <div
            className="w-full max-w-md bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.06] mb-5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                  <Map size={18} />
                </div>
                <div>
                  <h2 className="text-sm font-normal text-white">Novo Workspace</h2>
                  <p className="text-xs font-light text-slate-400">
                    Você será o proprietário deste mapa.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setCreating(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-normal text-slate-300 mb-1.5 block">
                  Nome do mapa *
                </label>
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  placeholder="Ex: Galpão Central — Setor Leste"
                  className="w-full px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-sm font-light text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500/40"
                />
              </div>
              <div>
                <label className="text-xs font-normal text-slate-300 mb-1.5 block">
                  Descrição (opcional)
                </label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Descreva o propósito deste mapa..."
                  className="w-full px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-sm font-light text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500/40 resize-none"
                />
              </div>
            </div>

            {createError && (
              <p className="mt-3 text-xs font-light text-rose-300 bg-rose-500/10 rounded-lg px-3 py-2">
                {createError}
              </p>
            )}

            <div className="flex gap-2 mt-6">
              <button
                onClick={() => setCreating(false)}
                className="flex-1 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 text-xs font-normal transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleCreate}
                className="flex-1 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-normal transition-colors cursor-pointer"
              >
                Criar e Abrir Editor
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Gerenciar Criadores Autorizados (Exclusivo Administrador) */}
      {managingCreators && (
        <div
          className="fixed inset-0 z-50 bg-[#04070d]/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setManagingCreators(false)}
        >
          <div
            className="w-full max-w-lg bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.06] mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-sky-500/15 flex items-center justify-center text-sky-400">
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <h2 className="text-sm font-normal text-white">
                    Criadores de Workspaces Autorizados
                  </h2>
                  <p className="text-xs font-light text-slate-400">
                    Defina quem além dos administradores pode criar novos mapas.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setManagingCreators(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Input adicionar criador */}
            <div className="flex gap-2 mb-4">
              <input
                type="email"
                value={newCreatorEmail}
                onChange={(e) => setNewCreatorEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddCreator()}
                placeholder="Digite o e-mail do usuário (ex: maria@nexus.corp)..."
                className="flex-1 px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs font-light text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500/40"
              />
              <button
                onClick={handleAddCreator}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/18 hover:bg-emerald-500/28 text-emerald-200 text-xs font-normal transition-colors cursor-pointer"
              >
                <UserPlus size={13} />
                <span>Autorizar</span>
              </button>
            </div>

            {creatorError && (
              <p className="mb-3 text-xs font-light text-rose-300 bg-rose-500/10 rounded-lg px-3 py-1.5">
                {creatorError}
              </p>
            )}

            {/* Lista de autorizados */}
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              <div className="p-2.5 rounded-lg bg-white/[0.025] border border-white/[0.05] flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span className="text-slate-200 font-normal">
                    Administradores da Plataforma
                  </span>
                </div>
                <span className="text-[11px] text-emerald-300 font-light bg-emerald-500/12 px-2 py-0.5 rounded-md">
                  Acesso Nativo
                </span>
              </div>

              {authorizedCreators.length === 0 ? (
                <div className="p-4 text-center text-xs font-light text-slate-500 bg-white/[0.015] rounded-lg border border-dashed border-white/[0.06]">
                  Nenhum usuário avulso autorizado no momento. Apenas administradores podem criar.
                </div>
              ) : (
                authorizedCreators.map((email) => (
                  <div
                    key={email}
                    className="p-2.5 rounded-lg bg-white/[0.025] border border-white/[0.05] flex items-center justify-between text-xs"
                  >
                    <span className="text-slate-200 font-mono text-[11px]">{email}</span>
                    <button
                      onClick={() => handleRemoveCreator(email)}
                      className="text-slate-500 hover:text-rose-400 p-1 rounded hover:bg-white/[0.05] transition-colors cursor-pointer"
                      title="Revogar permissão de criação"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="mt-5 pt-3 border-t border-white/[0.06] text-right">
              <button
                onClick={() => setManagingCreators(false)}
                className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 text-xs font-normal transition-colors cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Confirmar Exclusão */}
      {deletingId && (
        <div
          className="fixed inset-0 z-50 bg-[#04070d]/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDeletingId(null)}
        >
          <div
            className="w-full max-w-sm bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-6 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-11 h-11 rounded-xl bg-rose-500/12 flex items-center justify-center mx-auto mb-4">
              <Trash2 size={20} className="text-rose-400" />
            </div>
            <h3 className="text-sm font-normal text-white mb-1">Excluir workspace?</h3>
            <p className="text-xs font-light text-slate-400 mb-5">
              Essa ação é irreversível. O mapa e todas as suas configurações serão excluídos.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setDeletingId(null)}
                className="flex-1 py-2 rounded-lg bg-white/[0.04] text-slate-300 text-xs font-normal hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={() => handleDelete(deletingId)}
                className="flex-1 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-normal transition-colors cursor-pointer"
              >
                Excluir permanentemente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Card de Workspace ───────────────────────────────────────────────────────

interface WorkspaceCardProps {
  ws: WorkspaceMap
  isAdmin: boolean
  currentUserEmail: string
  onOpen: () => void
  onArchive: () => void
  onDeleteRequest: () => void
}

function WorkspaceCard({
  ws,
  isAdmin,
  currentUserEmail,
  onOpen,
  onArchive,
  onDeleteRequest,
}: WorkspaceCardProps) {
  const isOwner = (ws.ownerEmail || "").toLowerCase() === (currentUserEmail || "").toLowerCase()
  const canEdit = canUserEditWorkspace(ws, currentUserEmail, isAdmin)
  const isArchived = ws.status === "archived"

  return (
    <div
      className={`group relative rounded-xl border flex flex-col overflow-hidden transition-colors duration-150 cursor-pointer ${
        isArchived
          ? "border-white/[0.04] bg-white/[0.015] opacity-60"
          : "border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.04] hover:border-emerald-500/30"
      }`}
      onClick={onOpen}
    >
      {/* Thumbnail / Preview */}
      <div className="relative h-32 bg-black/25 flex items-center justify-center overflow-hidden border-b border-white/[0.05]">
        {ws.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ws.thumbnail} alt={ws.name} className="w-full h-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-slate-600">
            <Box size={26} strokeWidth={1.5} />
            <span className="text-[11px] font-light">Prévia Espacial</span>
          </div>
        )}

        {/* Status arquivado */}
        {isArchived && (
          <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#080d18]/85 text-[10px] font-light text-slate-300 flex items-center gap-1 backdrop-blur-sm">
            <Archive size={10} />
            <span>Arquivado</span>
          </div>
        )}

        {/* Papel do usuário no mapa */}
        <div className="absolute top-2.5 right-2.5">
          {canEdit ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/18 text-[10px] font-normal text-emerald-300 flex items-center gap-1 backdrop-blur-sm">
              <Edit3 size={9} />
              <span>Editor</span>
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-sky-500/18 text-[10px] font-normal text-sky-300 flex items-center gap-1 backdrop-blur-sm">
              <Eye size={9} />
              <span>Visualizador</span>
            </span>
          )}
        </div>

        {/* Contagem de objetos */}
        <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-[#080d18]/80 text-[10px] font-light text-slate-300 flex items-center gap-1 tabular-nums backdrop-blur-sm">
          <Layers size={9} className="text-slate-400" />
          <span>{ws.objectsCount} obj.</span>
        </div>
      </div>

      {/* Conteúdo */}
      <div className="p-4 flex flex-col gap-2 flex-1">
        <div>
          <h3 className="text-sm font-normal text-white leading-snug truncate group-hover:text-emerald-200 transition-colors">
            {ws.name}
          </h3>
          {ws.description && (
            <p className="text-xs font-light text-slate-400 mt-1 line-clamp-2 leading-relaxed">
              {ws.description}
            </p>
          )}
        </div>

        {/* Criador do mapa */}
        <div className="flex items-center gap-1.5 text-[11px] font-light text-slate-400 mt-1">
          <User size={11} className="text-slate-500 shrink-0" />
          <span className="truncate">
            Criado por:{" "}
            <strong className="font-normal text-slate-200">
              {isOwner ? "Você" : ws.ownerName || ws.ownerEmail}
            </strong>
          </span>
        </div>

        {/* Rodapé do card */}
        <div className="flex items-center justify-between text-[11px] font-light text-slate-500 pt-2.5 border-t border-white/[0.05] mt-auto">
          <div className="flex items-center gap-1 tabular-nums">
            <Clock size={10} />
            <span title={formatDate(ws.updatedAt)}>{relativeTime(ws.updatedAt)}</span>
          </div>

          <span
            className={`font-normal inline-flex items-center gap-1 transition-colors ${
              canEdit
                ? "text-emerald-300 group-hover:text-emerald-200"
                : "text-sky-300 group-hover:text-sky-200"
            }`}
          >
            {canEdit ? (
              <>
                <span>Editar mapa</span>
                <ArrowRight size={11} />
              </>
            ) : (
              <>
                <Eye size={11} />
                <span>Visualizar mapa</span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Ações de Gestão (Apenas para Dono ou Admin) */}
      {canEdit && (
        <div
          className="absolute top-2.5 left-2.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity bg-[#080d18]/90 p-1 rounded-lg border border-white/[0.08] backdrop-blur-sm"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={onArchive}
            title={isArchived ? "Restaurar" : "Arquivar"}
            className="p-1 rounded text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
          >
            {isArchived ? <FolderOpen size={11} /> : <Archive size={11} />}
          </button>
          <button
            onClick={onDeleteRequest}
            title="Excluir workspace"
            className="p-1 rounded text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
          >
            <Trash2 size={11} />
          </button>
        </div>
      )}
    </div>
  )
}
