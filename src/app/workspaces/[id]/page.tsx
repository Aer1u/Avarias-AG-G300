"use client"

import dynamic from "next/dynamic"
import { Suspense, useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Map, Lock, Loader2 } from "lucide-react"
import { useIAM } from "@/providers/IAMProvider"
import { workspacesService, canUserEditWorkspace, type WorkspaceMap } from "@/lib/workspacesService"
import { GlobalAdminBar } from "@/components/IAM/GlobalAdminBar"

// ── Mesmo motor do Lab — importação dinâmica sem SSR (Konva/Three.js) ──
const UniversalMapEditor = dynamic(
  () => import("@/components/laboratorio/UniversalMapEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-[#080d18] text-slate-400 text-xs font-light gap-2">
        <Loader2 size={14} className="animate-spin text-emerald-400" />
        <span>Carregando editor de mapeamento...</span>
      </div>
    ),
  }
)

function WorkspaceEditorContent() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { userEmail, isAuthenticated, loading: iamLoading, isAdminForWorkspace } = useIAM()

  const workspaceId = typeof params?.id === "string" ? params.id : ""
  const initialSystemId = searchParams.get("system")
  const initialObjectId = searchParams.get("object")
  const isAdmin = isAdminForWorkspace(workspaceId)

  const [workspace, setWorkspace] = useState<WorkspaceMap | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  // O padrão é SEMPRE entrar como Visualizador (leitura).
  // Editores autorizados/donos precisam clicar conscientemente para habilitar o Modo Edição.
  const [isEditMode, setIsEditMode] = useState(false)

  useEffect(() => {
    if (!workspaceId) return
    let active = true

    Promise.resolve()
      .then(async () => {
        if (!active) return
        const localWs = workspacesService.getWorkspaceById(workspaceId)
        if (localWs) {
          setWorkspace(localWs)
          setNotFound(false)
          setLoading(false)
        } else {
          setLoading(true)
          setNotFound(false)
        }

        const remoteWs = await workspacesService.fetchWorkspaceById(workspaceId)
        if (!active) return
        if (remoteWs) {
          setWorkspace(remoteWs)
          setNotFound(false)
        } else if (!localWs) {
          setNotFound(true)
        }
      })
      .catch(() => {
        if (!active) return
        if (!workspacesService.getWorkspaceById(workspaceId)) {
          setNotFound(true)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [workspaceId])

  // ── Estados de carregamento / não autenticado ──────────────────
  if (iamLoading || loading) {
    return (
      <div className="min-h-screen w-full bg-[#080d18] flex items-center justify-center text-slate-400 text-xs font-light gap-2">
        <Loader2 size={15} className="animate-spin text-emerald-400" />
        <span>Carregando workspace...</span>
      </div>
    )
  }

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
        <p className="text-sm font-light">Você precisa estar autenticado para acessar este workspace.</p>
        <button
          onClick={() => router.push("/workspaces")}
          className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-xs font-normal text-slate-200 transition-colors cursor-pointer"
        >
          Voltar aos Workspaces
        </button>
      </div>
    )
  }

  if (notFound || !workspace) {
    return (
      <div className="min-h-screen w-full bg-[#080d18] flex flex-col items-center justify-center gap-4 text-slate-400 font-light">
        <Map size={32} className="text-slate-600" />
        <p className="text-sm font-light">Workspace não encontrado.</p>
        <button
          onClick={() => router.push("/workspaces")}
          className="px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-xs font-normal text-slate-200 transition-colors cursor-pointer"
        >
          Voltar aos Workspaces
        </button>
      </div>
    )
  }

  // ── Regra de Autorização ──────────────────────────────────────
  // Todos podem entrar como visualizador (padrão inicial).
  // Apenas o dono ou Administradores têm permissão para ativar o modo de edição.
  const hasEditPermission = canUserEditWorkspace(workspace, userEmail, isAdmin)
  const isReadOnly = !hasEditPermission || !isEditMode

  return (
    <div className="h-screen w-full bg-[#080d18] text-slate-200 font-light flex flex-col">
      <GlobalAdminBar currentWorkspaceId={workspaceId} />

      {/* Editor — barra superior unificada + motor espacial (readOnly quando visualizador) */}
      <UniversalMapEditor
        workspaceId={workspaceId}
        workspaceName={workspace.name}
        workspaceOwnerEmail={userEmail || undefined}
        workspaceIsAdmin={isAdmin}
        initialSystemId={initialSystemId}
        initialObjectId={initialObjectId}
        readOnly={isReadOnly}
        canEnableEditMode={hasEditPermission}
        onEnableEditMode={() => setIsEditMode(true)}
        onBackToWorkspaces={() => router.push("/workspaces")}
        onExitEditMode={hasEditPermission && isEditMode ? () => setIsEditMode(false) : undefined}
        onWorkspaceSaved={(count) => {
          setWorkspace((prev) =>
            prev ? { ...prev, objectsCount: count, updatedAt: new Date().toISOString() } : prev
          )
        }}
      />
    </div>
  )
}

export default function WorkspaceEditorPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-[#080d18] flex items-center justify-center text-slate-400 text-xs font-light gap-2">
          <Loader2 size={15} className="animate-spin text-emerald-400" />
          <span>Carregando workspace...</span>
        </div>
      }
    >
      <WorkspaceEditorContent />
    </Suspense>
  )
}
