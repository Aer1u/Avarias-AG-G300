// =============================================================================
// SYSTEM: NEXUS ERP — PORTAL CENTRAL DO DASHBOARD
// OWNER:  Platform Owner (Nível 1) & Governança Global
// SCOPE:  Portal principal de entrada para todos os módulos e workspaces
// PURPOSE: Ponto de entrada limpo. Itens administrativos (IAM, Laboratório,
//          banner de administração, cargo do usuário) ocultos por padrão
//          para todos — incluindo o email supremo.
//          Ativar modo desenvolvedor: Ctrl+Shift+D.
// =============================================================================

"use client"

import { useState, useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import {
  Tv,
  Fan,
  LayoutGrid,
  ArrowRight,
  FlaskConical,
  Shield,
  Crown,
  Building,
  Building2,
  UserCheck,
  Code2,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useIAM } from "@/providers/IAMProvider"

interface ModuleCard {
  id: string
  name: string
  href: string
  icon: React.ReactNode
  devOnly?: boolean
}

const emptySubscribe = () => () => {}

export default function HomePage() {
  const router = useRouter()
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
  const [devMode, setDevMode] = useState(false)

  const {
    userEmail,
    userName,
    authorityLevel,
    isAuthenticated,
    isPlatformOwner,
    isPlatformAdmin,
  } = useIAM()

  const isPrivileged =
    isPlatformOwner || isPlatformAdmin || authorityLevel === 1 || authorityLevel === 2

  // Ctrl+Shift+D — ativa/desativa modo dev (apenas para privilegiados)
  useEffect(() => {
    if (!isPrivileged) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "D") {
        e.preventDefault()
        setDevMode((prev) => !prev)
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [isPrivileged])

  const modules: ModuleCard[] = [
    {
      id: "workspaces",
      name: "Workspaces",
      href: "/workspaces",
      icon: <Building2 size={20} strokeWidth={1.75} />,
    },
    {
      id: "g300",
      name: "G300",
      href: "/g300/avarias",
      icon: <Tv size={20} strokeWidth={1.75} />,
    },
    {
      id: "mkbr",
      name: "MKBR",
      href: "/mkbr",
      icon: (
        <span className="inline-flex animate-[spin_2s_linear_infinite]">
          <Fan size={20} strokeWidth={1.75} />
        </span>
      ),
    },
    {
      id: "mapeamentos",
      name: "Mapeamentos",
      href: "/mapeamentos",
      icon: <LayoutGrid size={20} strokeWidth={1.75} />,
    },
    {
      id: "laboratorio",
      name: "Laboratório",
      href: "/laboratorio",
      icon: <FlaskConical size={20} strokeWidth={1.75} />,
      devOnly: true,
    },
    {
      id: "iam",
      name: "IAM & Governança",
      href: "/iam",
      icon: <Shield size={20} strokeWidth={1.75} />,
      devOnly: true,
    },
  ]

  const visibleModules = modules.filter((mod) => {
    if (mod.devOnly) return devMode && isPrivileged
    return true
  })

  if (!mounted) return null

  const iconStyleMap: Record<string, string> = {
    workspaces: "bg-amber-500/12 text-amber-400",
    g300: "bg-sky-500/12 text-sky-400",
    mkbr: "bg-emerald-500/12 text-emerald-400",
    mapeamentos: "bg-violet-500/12 text-violet-400",
    laboratorio: "bg-orange-500/12 text-orange-400",
    iam: "bg-amber-500/12 text-amber-400",
  }

  return (
    <div className="min-h-screen w-full bg-[#0b0f17] text-slate-100 flex flex-col justify-center px-6 py-12 md:px-12">
      <main className="max-w-4xl w-full mx-auto">
        {/* Sessão e Banner Admin Global — visível apenas em modo dev */}
        {devMode && isPrivileged && (
          <div className="mb-8 space-y-4">
            {isAuthenticated && (
              <div className="flex justify-end">
                <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-white/[0.03] text-xs">
                  <UserCheck size={14} className="text-emerald-400" />
                  <div className="flex flex-col text-right">
                    <span className="font-medium text-slate-200 leading-tight">
                      {userName || userEmail}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] font-medium",
                        authorityLevel === 1
                          ? "text-amber-400"
                          : authorityLevel === 2
                          ? "text-indigo-400"
                          : authorityLevel === 3
                          ? "text-sky-400"
                          : "text-slate-400"
                      )}
                    >
                      {authorityLevel === 1
                        ? "Proprietário Global"
                        : authorityLevel === 2
                        ? "Administrador Global"
                        : authorityLevel === 3
                        ? "Administrador Local"
                        : "Operador"}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-amber-500/[0.06] border border-amber-500/15">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-amber-500/15 flex items-center justify-center text-amber-400">
                    <Crown size={18} />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Administração Global
                    </h3>
                    <p className="text-xs text-slate-400">
                      Workspaces, permissões e auditoria.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => router.push("/iam")}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    <Shield size={14} />
                    Console IAM
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push("/workspaces")}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Building size={14} />
                    Workspaces
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Título discreto */}
        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Módulos
          </h1>
        </div>

        {/* Grade Minimalista de Módulos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {visibleModules.map((mod) => (
            <button
              key={mod.id}
              type="button"
              onClick={() => router.push(mod.href)}
              className="group relative flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.065] border border-white/[0.05] hover:border-white/[0.12] px-4 py-4 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={cn(
                    "w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105",
                    iconStyleMap[mod.id] ?? "bg-slate-800 text-slate-300"
                  )}
                >
                  {mod.icon}
                </div>
                <span className="text-[15px] font-medium tracking-tight text-slate-100 group-hover:text-white truncate">
                  {mod.name}
                </span>
              </div>

              <ArrowRight
                size={15}
                strokeWidth={1.75}
                className="text-slate-600 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all duration-150 shrink-0"
              />
            </button>
          ))}
        </div>
      </main>

      {/* Botão Sutil de Modo Desenvolvedor (apenas Nível 1 ou 2) */}
      {isPrivileged && (
        <button
          type="button"
          onClick={() => setDevMode((prev) => !prev)}
          className={cn(
            "fixed bottom-4 right-4 z-40 p-2 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer",
            devMode
              ? "bg-white/[0.07] text-amber-300 opacity-90 hover:opacity-100"
              : "bg-white/[0.02] text-slate-600 hover:text-slate-300 opacity-35 hover:opacity-100"
          )}
          title={devMode ? "Ocultar opções de desenvolvimento" : "Opções de desenvolvimento"}
        >
          <Code2 size={15} />
          {devMode && (
            <span className="text-[10px] font-medium uppercase tracking-wider pr-1">
              Dev
            </span>
          )}
        </button>
      )}
    </div>
  )
}
