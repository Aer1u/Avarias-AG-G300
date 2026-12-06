// ============================================================
// NEXUS ERP — MapToolbar / MapToolbar.tsx
// Barra de ferramentas superior do editor de mapeamento
// ============================================================

"use client"

import React, { useState, useRef, useEffect } from "react"
import {
  Camera,
  MoreVertical,
  ChevronDown,
  Check,
  Hand,
  MousePointerClick,
  Maximize2,
  Edit3,
  Search,
  Eye,
  ArrowLeft,
  Compass,
  Map as MapIcon,
  Box,
  Layers,
  Database,
  Printer,
  CheckSquare,
  FileSpreadsheet,
  Loader2,
} from "lucide-react"
import type { SpatialViewMode } from "../Map3D/types"
import type { MapObject } from "../MapLibrary/types"
import type { BusinessSystem } from "../Systems/types"
import { getLinkedStructuresForSystem, isOpenSystem } from "@/lib/systemVisuals"

interface MapToolbarProps {
  tool: "select" | "pan" | "draw_area" | "draw_floor"
  snapEnabled: boolean
  gridSize: number
  zoom: number
  objectsCount: number
  spatialMode?: SpatialViewMode
  readOnly?: boolean
  canEnableEditMode?: boolean
  onEnableEditMode?: () => void
  onBackToWorkspaces?: () => void
  onExitEditMode?: () => void
  onOpenSystemDataPanel?: () => void
  onSpatialModeChange?: (mode: SpatialViewMode) => void
  systems?: BusinessSystem[]
  objects?: MapObject[]
  activeSystemFilterId?: string | null
  onSelectSystemFilter?: (systemId: string | null) => void
  onToolChange: (tool: "select" | "pan" | "draw_area" | "draw_floor") => void
  onToggleSnap: () => void
  onGridSizeChange: (size: number) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onFitToScreen?: () => void
  onClear: () => void
  onLoadTemplate: () => void
  onOpenMassGenerator: () => void
  onOpenHierarchyConfig: () => void
  onOpenModuleBuilder: () => void
  onOpenDimensionConfig: () => void
  onOpenSearch: () => void
  onOpenNewFloor: () => void
  onOpenResourceEngine?: () => void
  onOpenSystemManager?: () => void
  onOpenIAM?: () => void
  canUndo?: boolean
  canRedo?: boolean
  onUndo?: () => void
  onRedo?: () => void
  onOpenPrintModal?: (mode?: "all" | "selection") => void
  isPrintSelectionMode?: boolean
  onTogglePrintSelectionMode?: () => void
  printSelectedCount?: number
  onExportExcel?: (mode?: "all" | "selection") => void
  isExportingExcel?: boolean
}

const VIEWER_CAMERA_MODES: Array<{
  id: SpatialViewMode
  label: string
  description: string
  badgeClass: string
  icon: "birdseye" | "fulltop" | "3d" | "2d"
}> = [
  {
    id: "birdseye",
    label: "Bird's-Eye 3D",
    description: "Ortográfica superior com inclinação de 20°",
    badgeClass: "text-emerald-400 bg-emerald-950/60 border-emerald-700/50",
    icon: "birdseye",
  },
  {
    id: "fulltop",
    label: "Full Top",
    description: "Visão ortográfica vertical a 90°",
    badgeClass: "text-sky-400 bg-sky-950/60 border-sky-700/50",
    icon: "fulltop",
  },
  {
    id: "3d",
    label: "3D Livre",
    description: "Câmera perspectiva com órbita 360°",
    badgeClass: "text-purple-400 bg-purple-950/60 border-purple-700/50",
    icon: "3d",
  },
  {
    id: "2d",
    label: "Planta 2D",
    description: "Visualização plana vetorial",
    badgeClass: "text-blue-400 bg-blue-950/60 border-blue-700/50",
    icon: "2d",
  },
]

function renderCameraModeIcon(kind: "birdseye" | "fulltop" | "3d" | "2d") {
  if (kind === "birdseye") return <Compass size={14} className="text-emerald-400 shrink-0" />
  if (kind === "fulltop") return <MapIcon size={14} className="text-sky-400 shrink-0" />
  if (kind === "3d") return <Box size={14} className="text-purple-400 shrink-0" />
  return <Layers size={14} className="text-blue-400 shrink-0" />
}

export default function MapToolbar({
  tool,
  snapEnabled,
  gridSize,
  zoom,
  objectsCount,
  spatialMode = "2d",
  readOnly = false,
  canEnableEditMode = false,
  onEnableEditMode,
  onBackToWorkspaces,
  onExitEditMode,
  onOpenSystemDataPanel,
  onSpatialModeChange,
  systems = [],
  objects = [],
  activeSystemFilterId = null,
  onSelectSystemFilter,
  onToolChange,
  onToggleSnap,
  onGridSizeChange,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitToScreen,
  onClear,
  onLoadTemplate,
  onOpenMassGenerator,
  onOpenHierarchyConfig,
  onOpenModuleBuilder,
  onOpenDimensionConfig,
  onOpenSearch,
  onOpenNewFloor,
  onOpenResourceEngine,
  onOpenSystemManager,
  onOpenIAM,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onOpenPrintModal,
  isPrintSelectionMode = false,
  onTogglePrintSelectionMode,
  printSelectedCount = 0,
  onExportExcel,
  isExportingExcel = false,
}: MapToolbarProps) {
  const [isCameraMenuOpen, setIsCameraMenuOpen] = useState(false)
  const [isSystemMenuOpen, setIsSystemMenuOpen] = useState(false)
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false)
  const [isPrintMenuOpen, setIsPrintMenuOpen] = useState(false)
  const cameraMenuRef = useRef<HTMLDivElement>(null)
  const systemMenuRef = useRef<HTMLDivElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const printMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!readOnly) return
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (cameraMenuRef.current && !cameraMenuRef.current.contains(target)) {
        setIsCameraMenuOpen(false)
      }
      if (systemMenuRef.current && !systemMenuRef.current.contains(target)) {
        setIsSystemMenuOpen(false)
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setIsMoreMenuOpen(false)
      }
      if (printMenuRef.current && !printMenuRef.current.contains(target)) {
        setIsPrintMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCameraMenuOpen(false)
        setIsSystemMenuOpen(false)
        setIsMoreMenuOpen(false)
        setIsPrintMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", onMouseDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onMouseDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [readOnly])

  // ── MODO VISUALIZADOR: INTERFACE LIMPA COM MENU DE CÂMERA, SISTEMAS NO MAPA & 3 PONTINHOS ──
  if (readOnly) {
    const activeCamera =
      VIEWER_CAMERA_MODES.find((m) => m.id === spatialMode) || VIEWER_CAMERA_MODES[0]
    const activeSystem =
      activeSystemFilterId
        ? systems.find((s) => s.id === activeSystemFilterId) || null
        : null

    return (
      <header className="h-12 bg-[#080d18]/90 backdrop-blur-md border-b border-white/[0.06] px-3 sm:px-6 flex items-center justify-between text-slate-200 select-none shrink-0 gap-2 relative z-30">
        {/* Esquerda: Voltar aos Workspaces + Seletor de Câmera + Seletor Sistemas no Mapa */}
        <div className="flex items-center gap-2.5">
          {onBackToWorkspaces && (
            <>
              <button
                type="button"
                onClick={onBackToWorkspaces}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 -ml-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors text-xs font-normal cursor-pointer shrink-0"
              >
                <ArrowLeft size={14} />
                <span>Workspaces</span>
              </button>
              <div className="h-4 w-px bg-white/[0.08] shrink-0" />
            </>
          )}
          <div ref={cameraMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setIsCameraMenuOpen((prev) => !prev)
                setIsSystemMenuOpen(false)
                setIsMoreMenuOpen(false)
              }}
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-normal transition-colors cursor-pointer ${
                isCameraMenuOpen
                  ? "bg-white/[0.07] border-sky-500/40 text-white"
                  : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] text-slate-200"
              }`}
              title="Alterar modo de câmera"
            >
              <Camera size={14} className="text-sky-400 shrink-0" />
              <span>{activeCamera.label}</span>
              <ChevronDown
                size={13}
                className={`text-slate-400 transition-transform ${
                  isCameraMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {isCameraMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-64 bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-1.5 z-50 backdrop-blur-md">
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Modos de Câmera
                </div>
                <div className="space-y-0.5 mt-0.5">
                  {VIEWER_CAMERA_MODES.map((cam) => {
                    const isSelected = spatialMode === cam.id
                    return (
                      <button
                        key={cam.id}
                        type="button"
                        onClick={() => {
                          onSpatialModeChange?.(cam.id)
                          setIsCameraMenuOpen(false)
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-white/[0.07] border border-white/[0.1] text-white"
                            : "hover:bg-white/[0.04] border border-transparent text-slate-300"
                        }`}
                      >
                        {renderCameraModeIcon(cam.icon)}
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-normal leading-tight">
                            {cam.label}
                          </div>
                          <div className="text-[10px] font-light text-slate-400 truncate mt-0.5">
                            {cam.description}
                          </div>
                        </div>
                        {isSelected && <Check size={14} className="text-sky-400 shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Seletor Sistemas no Mapa (ao lado do seletor de câmeras) */}
          {systems.length > 0 && onSelectSystemFilter && (
            <div ref={systemMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsSystemMenuOpen((prev) => !prev)
                  setIsCameraMenuOpen(false)
                  setIsMoreMenuOpen(false)
                }}
                style={
                  activeSystem
                    ? {
                        backgroundColor: `${activeSystem.color}20`,
                        borderColor: `${activeSystem.color}66`,
                      }
                    : undefined
                }
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-normal transition-colors cursor-pointer ${
                  activeSystem
                    ? "text-white"
                    : isSystemMenuOpen
                    ? "bg-white/[0.07] border-emerald-500/40 text-white"
                    : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] text-slate-200"
                }`}
                title="Selecionar sistema no mapa"
              >
                {activeSystem ? (
                  <>
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/30"
                      style={{ backgroundColor: activeSystem.color }}
                    />
                    <span>{activeSystem.icon}</span>
                    <span className="font-mono font-medium">{activeSystem.code}</span>
                    <span className="hidden sm:inline truncate max-w-[110px] text-slate-200 font-light">
                      {activeSystem.name}
                    </span>
                  </>
                ) : (
                  <>
                    <Layers size={14} className="text-emerald-400 shrink-0" />
                    <span>Sistemas no Mapa</span>
                    <span className="text-[10px] font-mono px-1.5 py-px rounded bg-white/[0.05] text-slate-300 tabular-nums">
                      {systems.length}
                    </span>
                  </>
                )}
                <ChevronDown
                  size={13}
                  className={`text-slate-400 transition-transform ${
                    isSystemMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {isSystemMenuOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-80 max-h-96 overflow-y-auto custom-scrollbar bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-1.5 z-50 backdrop-blur-md">
                  <div className="px-2 py-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    <span>Sistemas no Mapa</span>
                    {activeSystem && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSystemFilter(null)
                          setIsSystemMenuOpen(false)
                        }}
                        className="text-sky-400 hover:text-sky-300 font-normal normal-case cursor-pointer"
                      >
                        Mostrar todos
                      </button>
                    )}
                  </div>

                  <div className="space-y-0.5 mt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSystemFilter(null)
                        setIsSystemMenuOpen(false)
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                        !activeSystemFilterId
                          ? "bg-white/[0.07] border border-white/[0.1] text-white font-normal"
                          : "hover:bg-white/[0.04] border border-transparent text-slate-300 font-light"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Layers size={14} className="text-slate-400 shrink-0" />
                        <span>Todos os sistemas (sem filtro)</span>
                      </span>
                      {!activeSystemFilterId && <Check size={14} className="text-sky-400 shrink-0" />}
                    </button>

                    <div className="my-1 border-t border-white/[0.06]" />

                    {systems.map((sys) => {
                      const isSelected = activeSystemFilterId === sys.id
                      const linkedCount = getLinkedStructuresForSystem(sys, objects).length
                      const isLivre = isOpenSystem(sys)
                      return (
                        <button
                          key={sys.id}
                          type="button"
                          onClick={() => {
                            onSelectSystemFilter(isSelected ? null : sys.id)
                            setIsSystemMenuOpen(false)
                          }}
                          style={
                            isSelected
                              ? {
                                  backgroundColor: `${sys.color}20`,
                                  borderColor: `${sys.color}66`,
                                }
                              : undefined
                          }
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors border cursor-pointer ${
                            isSelected
                              ? "text-white"
                              : "hover:bg-white/[0.04] border-transparent text-slate-300"
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 border border-white/30"
                            style={{ backgroundColor: sys.color }}
                          />
                          <span className="text-sm shrink-0">{sys.icon}</span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-mono font-medium text-white">
                                {sys.code}
                              </span>
                              <span className="text-xs font-normal text-slate-200 truncate">
                                {sys.name}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-light text-slate-400">
                              <span
                                className={`px-1 rounded font-mono ${
                                  isLivre
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-sky-500/15 text-sky-300"
                                }`}
                              >
                                {isLivre ? "Livre" : "Saldo"}
                              </span>
                              <span>· {linkedCount} estrutura{linkedCount !== 1 ? "s" : ""}</span>
                            </div>
                          </div>
                          {isSelected && <Check size={14} className="text-sky-400 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <span className="hidden lg:inline text-[11px] font-light text-slate-500 tabular-nums">
            {objectsCount} objetos
          </span>
        </div>

        {/* Direita: Busca + Zoom + Gerenciar Dados (ADM) + Menu 3 Pontinhos */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] text-slate-300 hover:text-white text-xs font-normal transition-colors cursor-pointer"
            title="Buscar estruturas no mapa (Ctrl+K)"
          >
            <Search size={13} className="text-slate-400" />
            <span className="hidden sm:inline">Buscar</span>
            <kbd className="text-[9px] bg-white/[0.06] px-1 py-0.5 rounded font-mono text-slate-400">
              ⌃K
            </kbd>
          </button>

          <div className="flex items-center gap-0.5 bg-white/[0.03] px-1.5 py-1 rounded-lg border border-white/[0.06]">
            <button
              type="button"
              onClick={onZoomOut}
              className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] text-xs cursor-pointer"
              title="Diminuir zoom"
            >
              −
            </button>
            <button
              type="button"
              onClick={onZoomReset}
              className="text-xs font-mono text-slate-300 px-1.5 hover:text-sky-300 min-w-[36px] text-center cursor-pointer tabular-nums"
              title="Resetar zoom para 100%"
            >
              {zoom}%
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] text-xs cursor-pointer"
              title="Aumentar zoom"
            >
              +
            </button>
          </div>

          {onOpenPrintModal && (
            <div ref={printMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsPrintMenuOpen((prev) => !prev)
                  setIsCameraMenuOpen(false)
                  setIsSystemMenuOpen(false)
                  setIsMoreMenuOpen(false)
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-normal transition-colors cursor-pointer ${
                  isPrintSelectionMode
                    ? "bg-sky-500/20 border-sky-500/40 text-sky-200"
                    : isPrintMenuOpen
                    ? "bg-white/[0.07] border-emerald-500/40 text-emerald-300"
                    : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] text-slate-200"
                }`}
                title="Imprimir mapeamento do Workspace (estilo G300 + Vista 3D Lateral)"
              >
                <Printer size={13} className={isPrintSelectionMode ? "text-sky-300" : "text-emerald-400"} />
                <span className="hidden md:inline">
                  {isPrintSelectionMode
                    ? `Selecionando (${printSelectedCount})`
                    : "Imprimir"}
                </span>
                <ChevronDown
                  size={12}
                  className={`transition-transform ${isPrintMenuOpen ? "rotate-180" : ""}`}
                />
              </button>

              {isPrintMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-64 bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-1.5 z-50 backdrop-blur-md">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Impressão do Mapeamento
                  </div>
                  <div className="space-y-1 mt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPrintMenuOpen(false)
                        onOpenPrintModal("all")
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.05] text-slate-200 transition-colors cursor-pointer"
                    >
                      <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                        <Printer size={14} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-normal leading-tight">Imprimir Tudo</div>
                        <div className="text-[10px] font-light text-slate-400 truncate mt-0.5">
                          Manifesto 3D Lateral e Relação SKU
                        </div>
                      </div>
                    </button>

                    {onTogglePrintSelectionMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsPrintMenuOpen(false)
                          onTogglePrintSelectionMode()
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                          isPrintSelectionMode
                            ? "bg-sky-500/15 border border-sky-500/30 text-sky-200"
                            : "hover:bg-white/[0.05] border border-transparent text-slate-200"
                        }`}
                      >
                        <div
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                            isPrintSelectionMode
                              ? "bg-sky-500/25 text-sky-300"
                              : "bg-sky-500/15 text-sky-400"
                          }`}
                        >
                          <CheckSquare size={14} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-normal leading-tight">
                            {isPrintSelectionMode ? "Sair da Seleção" : "Escolher Posições"}
                          </div>
                          <div className="text-[10px] font-light text-slate-400 truncate mt-0.5">
                            Seleção manual no mapa para PDF/Excel
                          </div>
                        </div>
                      </button>
                    )}

                    {onExportExcel && (
                      <button
                        type="button"
                        disabled={isExportingExcel}
                        onClick={() => {
                          setIsPrintMenuOpen(false)
                          onExportExcel("all")
                        }}
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.05] disabled:opacity-50 text-slate-200 transition-colors cursor-pointer"
                      >
                        <div className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                          {isExportingExcel ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-normal leading-tight">Exportar Excel (.xlsx)</div>
                          <div className="text-[10px] font-light text-slate-400 truncate mt-0.5">
                            Planilha detalhada + Resumo por SKU
                          </div>
                        </div>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {onOpenSystemDataPanel && (
            <button
              type="button"
              onClick={onOpenSystemDataPanel}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-normal bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 transition-colors cursor-pointer"
              title="Gerenciar dados dos sistemas (Registros, Mapeamento, Confronto)"
            >
              <Database size={13} />
              <span className="hidden md:inline">Gerenciar Dados</span>
            </button>
          )}

          {/* Menu 3 Pontinhos: Navegar, Inspecionar, Enquadrar e Modo Edição */}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setIsMoreMenuOpen((prev) => !prev)
                setIsCameraMenuOpen(false)
                setIsSystemMenuOpen(false)
                setIsPrintMenuOpen(false)
              }}
              aria-label="Mais opções do visualizador"
              title="Mais opções (Navegar, Inspecionar, Enquadrar)"
              className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                isMoreMenuOpen
                  ? "bg-white/[0.08] border-white/[0.15] text-white"
                  : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] text-slate-300 hover:text-white"
              }`}
            >
              <MoreVertical size={15} />
            </button>

            {isMoreMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-60 bg-[#0c121e] border border-white/[0.08] rounded-xl shadow-2xl p-1.5 z-50 backdrop-blur-md">
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Ferramentas
                </div>

                <div className="space-y-0.5 mt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onToolChange("pan")
                      setIsMoreMenuOpen(false)
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      tool === "pan"
                        ? "bg-sky-500/15 border border-sky-500/30 text-white font-normal"
                        : "hover:bg-white/[0.04] border border-transparent text-slate-300 font-light"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Hand size={14} className={tool === "pan" ? "text-sky-400" : "text-slate-400"} />
                      <span>Navegar</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <kbd className="text-[9px] bg-white/[0.06] px-1 py-0.5 rounded font-mono text-slate-400">
                        H
                      </kbd>
                      {tool === "pan" && <Check size={13} className="text-sky-400" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onToolChange("select")
                      setIsMoreMenuOpen(false)
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      tool === "select"
                        ? "bg-sky-500/15 border border-sky-500/30 text-white font-normal"
                        : "hover:bg-white/[0.04] border border-transparent text-slate-300 font-light"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <MousePointerClick
                        size={14}
                        className={tool === "select" ? "text-sky-400" : "text-slate-400"}
                      />
                      <span>Inspecionar</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <kbd className="text-[9px] bg-white/[0.06] px-1 py-0.5 rounded font-mono text-slate-400">
                        V
                      </kbd>
                      {tool === "select" && <Check size={13} className="text-sky-400" />}
                    </span>
                  </button>
                </div>

                {onFitToScreen && (
                  <>
                    <div className="my-1.5 border-t border-white/[0.06]" />
                    <button
                      type="button"
                      onClick={() => {
                        onFitToScreen()
                        setIsMoreMenuOpen(false)
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-light text-slate-300 hover:bg-white/[0.04] hover:text-white transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Maximize2 size={14} className="text-sky-400" />
                        <span>Enquadrar</span>
                      </span>
                      <kbd className="text-[9px] bg-white/[0.06] px-1 py-0.5 rounded font-mono text-slate-400">
                        ⇧1
                      </kbd>
                    </button>
                  </>
                )}

                {canEnableEditMode && onEnableEditMode && (
                  <>
                    <div className="my-1.5 border-t border-white/[0.06]" />
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false)
                        onEnableEditMode()
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-emerald-300 hover:bg-emerald-500/12 hover:text-emerald-200 transition-colors cursor-pointer font-normal"
                    >
                      <span className="flex items-center gap-2">
                        <Edit3 size={14} className="text-emerald-400" />
                        <span>Modo Edição</span>
                      </span>
                      <span className="text-[10px] text-emerald-400">Ativar →</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>
    )
  }

  // ── MODO EDITOR NORMAL (ADMIN / PROPRIETÁRIO) ─────────────────
  return (
    <header className="h-auto min-h-[3rem] bg-[#080d18]/95 backdrop-blur-md border-b border-white/[0.06] px-2.5 sm:px-3 py-2 flex flex-wrap items-center justify-between text-slate-200 font-light select-none shrink-0 gap-2">
      {/* Esquerda: Voltar + Modos de Visualização & Interação */}
      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap max-w-full">
        {onBackToWorkspaces && (
          <>
            <button
              type="button"
              onClick={onBackToWorkspaces}
              className="flex items-center gap-1.5 text-slate-400 hover:text-white transition-colors text-xs cursor-pointer shrink-0 whitespace-nowrap"
              title="Voltar aos Workspaces"
            >
              <ArrowLeft size={14} />
              <span className="hidden 2xl:inline">Workspaces</span>
            </button>
            <div className="h-5 w-px bg-white/[0.07] shrink-0" />
          </>
        )}
        {/* Alternador Compacto de Visualização: 2D · Bird's-Eye 3D · Full Top · 3D Livre */}
        <div className="flex bg-white/[0.03] p-0.5 rounded-lg border border-white/[0.06] gap-0.5 overflow-x-auto max-w-full scrollbar-none">
          <button
            onClick={() => onSpatialModeChange?.("2d")}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded text-[11px] sm:text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
              spatialMode === "2d"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Editor 2D — Planta Konva"
          >
            <span>📐</span>
            <span>2D</span>
          </button>

          <button
            onClick={() => onSpatialModeChange?.("birdseye")}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded text-[11px] sm:text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
              spatialMode === "birdseye"
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Bird's-Eye 3D (Padrão) — Câmera ortográfica superior com inclinação fixa de 20°"
          >
            <span>🦅</span>
            <span className="hidden sm:inline">Bird&apos;s-Eye 3D</span>
            <span className="sm:hidden">Bird</span>
          </button>

          <button
            onClick={() => onSpatialModeChange?.("fulltop")}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded text-[11px] sm:text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
              spatialMode === "fulltop"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Full Top — Câmera ortográfica estritamente vertical a 90°"
          >
            <span>🗺️</span>
            <span className="hidden sm:inline">Full Top</span>
            <span className="sm:hidden">Top</span>
          </button>

          <button
            onClick={() => onSpatialModeChange?.("3d")}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded text-[11px] sm:text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
              spatialMode === "3d"
                ? "bg-purple-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="3D Livre — Câmera Perspectiva com movimentação orbital 360°"
          >
            <span>🌐</span>
            <span className="hidden sm:inline">3D Livre</span>
            <span className="sm:hidden">3D</span>
          </button>
        </div>

        <div className="hidden sm:block h-5 w-px bg-slate-800 shrink-0" />

        <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 gap-0.5">
          {/* Selecionar */}
          <button
            onClick={() => onToolChange("select")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              tool === "select"
                ? "bg-blue-600 text-white"
                : "text-slate-400 hover:text-white"
            }`}
            title="Selecionar e mover elementos (V)"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 3l14 9-7 1-4 7z" />
            </svg>
            <span>Mover</span>
          </button>

          {/* Pan */}
          <button
            onClick={() => onToolChange("pan")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              tool === "pan"
                ? "bg-blue-600 text-white"
                : "text-slate-400 hover:text-white"
            }`}
            title="Navegar no Canvas (H)"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8" />
              <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8V9a2 2 0 1 1 4 0" />
            </svg>
            <span>Pan</span>
          </button>

          {/* Desenhar Área */}
          <button
            onClick={() => onToolChange("draw_area")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              tool === "draw_area"
                ? "bg-amber-600 text-white"
                : "text-slate-400 hover:text-amber-300"
            }`}
            title="Desenhar área livre: clique para adicionar vértices, duplo-clique ou retorne ao ponto inicial para fechar"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="3,20 12,4 21,20" />
              <circle cx="3" cy="20" r="2" fill="currentColor" />
              <circle cx="12" cy="4" r="2" fill="currentColor" />
              <circle cx="21" cy="20" r="2" fill="currentColor" />
            </svg>
            <span>Área</span>
          </button>

          {/* Piso */}
          <button
            onClick={() => onOpenNewFloor()}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              tool === "draw_floor"
                ? "bg-slate-500 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Criar novo piso configurável"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="13" width="20" height="8" rx="1" />
              <rect x="6" y="4" width="12" height="8" rx="1" />
              <line x1="8" y1="13" x2="8" y2="21" />
              <line x1="16" y1="13" x2="16" y2="21" />
            </svg>
            <span>Piso</span>
          </button>
        </div>

        <div className="h-5 w-px bg-slate-800 mx-0.5" />

        {/* Histórico: Desfazer e Refazer */}
        <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 gap-0.5">
          <button
            onClick={onUndo}
            disabled={!canUndo}
            className={`p-1 rounded text-xs transition-colors ${
              canUndo
                ? "text-slate-300 hover:text-white hover:bg-slate-800"
                : "text-slate-600 cursor-not-allowed"
            }`}
            title="Desfazer alteração (Ctrl+Z)"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 7v6h6" />
              <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
            </svg>
          </button>
          <button
            onClick={onRedo}
            disabled={!canRedo}
            className={`p-1 rounded text-xs transition-colors ${
              canRedo
                ? "text-slate-300 hover:text-white hover:bg-slate-800"
                : "text-slate-600 cursor-not-allowed"
            }`}
            title="Refazer alteração (Ctrl+Y)"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 7v6h-6" />
              <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13" />
            </svg>
          </button>
        </div>

        <div className="h-5 w-px bg-slate-800 mx-0.5" />

        {/* Snap e Grade */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-950 px-1.5 py-0.5 rounded-lg border border-slate-800 max-w-full">
          {/* Botão Snap on/off */}
          <button
            onClick={onToggleSnap}
            className={`px-2 py-1 rounded text-xs font-medium flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap ${
              snapEnabled
                ? "bg-emerald-950/60 text-emerald-400 border border-emerald-800/40"
                : "text-slate-500 hover:text-slate-300"
            }`}
            title={snapEnabled ? "Snap ativo — objetos encaixam na grade" : "Snap desativado — movimento livre"}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" />
            </svg>
            <span>Snap</span>
          </button>

          {/* Separador */}
          <div className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" />

          {/* Label */}
          <span className="text-[10px] text-slate-500 font-medium pr-0.5 hidden sm:inline">Grade:</span>

          {/* Chips de tamanho de grid */}
          {([5, 10, 20, 25, 50, 100] as const).map((size) => (
            <button
              key={size}
              onClick={() => onGridSizeChange(size)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors shrink-0 ${
                gridSize === size
                  ? "bg-blue-600 text-white"
                  : "text-slate-500 hover:text-slate-200 hover:bg-slate-800"
              }`}
              title={`Grade de ${size}px${size <= 10 ? " — Fino" : size <= 25 ? " — Médio" : " — Grosso"}`}
            >
              {size}
            </button>
          ))}

          {/* Input customizado */}
          <input
            type="number"
            min={1}
            max={200}
            value={gridSize}
            onChange={(e) => {
              const v = Number(e.target.value)
              if (v >= 1 && v <= 200) onGridSizeChange(v)
            }}
            className="w-10 bg-slate-900 border border-slate-700 text-[10px] text-slate-300 rounded px-1 py-0.5 text-center focus:outline-none focus:border-blue-500"
            title="Tamanho personalizado da grade (1–200px)"
          />
          <span className="text-[10px] text-slate-600 hidden sm:inline">px</span>
        </div>
      </div>

      {/* Centro: Ferramentas de Evolução Arquitetural */}
      <div className="flex items-center gap-1.5 overflow-x-auto max-w-full py-0.5 scrollbar-none">
        <button
          onClick={onOpenMassGenerator}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-950/70 hover:bg-blue-900/80 border border-blue-800/60 text-blue-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
          title="Criar centenas de drives automaticamente ou importar de planilha"
        >
          <span>⚡</span>
          <span>Geração em Massa</span>
        </button>

        <button
          onClick={onOpenHierarchyConfig}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-purple-950/70 hover:bg-purple-900/80 border border-purple-800/60 text-purple-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
          title="Configurar níveis hierárquicos e regras de código de endereçamento"
        >
          <span>🏢</span>
          <span>Hierarquia</span>
        </button>

        <button
          onClick={onOpenDimensionConfig}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-pink-950/70 hover:bg-pink-900/80 border border-pink-800/60 text-pink-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
          title="Configurar modelos padrão de nomenclatura de dimensões (Níveis, Profundidades, etc.) para novas importações"
        >
          <span>📏</span>
          <span>Padrões Dimensões</span>
        </button>

        <button
          onClick={onOpenModuleBuilder}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/70 hover:bg-amber-900/80 border border-amber-800/60 text-amber-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
          title="Criar e gerenciar módulos personalizados"
        >
          <span>🧱</span>
          <span>Módulos</span>
        </button>

        {onOpenResourceEngine && (
          <button
            onClick={onOpenResourceEngine}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-800/60 text-emerald-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
            title="Motor Universal de Recursos — Contabilizar Produtos, Embalagens, Equipamentos, Documentos e Vagas"
          >
            <span>🔷</span>
            <span>Recursos</span>
          </button>
        )}

        {onOpenSystemManager && (
          <button
            onClick={onOpenSystemManager}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-950/70 hover:bg-blue-900/80 border border-blue-800/60 text-blue-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
            title="Sistemas de Saldo — Gerenciar Avarias G300, Retrabalho, Quarentena, Origem (CHÃO) e Regras de Preenchimento"
          >
            <span>🔐</span>
            <span>Sistemas de Saldo</span>
          </button>
        )}

        {onOpenIAM && (
          <button
            onClick={onOpenIAM}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-950/70 hover:bg-indigo-900/80 border border-indigo-800/60 text-indigo-300 hover:text-white text-[11px] sm:text-xs font-bold transition-all shadow-sm shrink-0 whitespace-nowrap"
            title="NEXUS IAM — Gestão Central de Identidade, Papéis e Permissões"
          >
            <span>🛡️</span>
            <span>IAM & Permissões</span>
          </button>
        )}
      </div>

      {/* Direita: Search + Zoom + Ações */}
      <div className="flex flex-wrap items-center gap-1.5 max-w-full">
        {/* Busca Universal */}
        <button
          onClick={onOpenSearch}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/60 text-slate-300 hover:text-white text-xs font-medium transition-all shrink-0 whitespace-nowrap"
          title="Busca Universal — localizar qualquer elemento no mapa (Ctrl+K)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <span>Buscar</span>
          <kbd className="hidden sm:inline text-[9px] bg-slate-700 px-1 py-0.5 rounded font-mono">⌃K</kbd>
        </button>

        {/* Zoom */}
        <div className="flex items-center gap-0.5 bg-slate-950 px-1.5 py-1 rounded-lg border border-slate-800 shrink-0">
          <button
            onClick={onZoomOut}
            className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
          >
            −
          </button>
          <button
            onClick={onZoomReset}
            className="text-xs font-mono text-slate-300 px-1.5 hover:text-blue-400 min-w-[36px] text-center"
            title="Resetar para 100%"
          >
            {zoom}%
          </button>
          <button
            onClick={onZoomIn}
            className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
          >
            +
          </button>
        </div>

        {/* Botão Enquadrar Tudo */}
        {onFitToScreen && (
          <button
            onClick={onFitToScreen}
            className="p-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs transition-colors flex items-center gap-1 px-1.5 shrink-0 whitespace-nowrap"
            title="Enquadrar todo o conteúdo na tela (Shift+1)"
          >
            <span>🎯</span>
            <span className="text-[10px] hidden md:inline">Enquadrar</span>
          </button>
        )}

        <span className="text-[11px] font-mono text-slate-500 min-w-[36px] shrink-0">
          {objectsCount} obj
        </span>

        <button
          onClick={onLoadTemplate}
          className="px-2.5 py-1 text-xs font-medium rounded-lg bg-indigo-950/60 text-indigo-300 border border-indigo-800/40 hover:bg-indigo-900/60 transition-colors shrink-0 whitespace-nowrap"
          title="Carregar layout demonstrativo de CD"
        >
          Demo
        </button>

        <button
          onClick={onClear}
          className="px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-800 text-slate-400 hover:text-red-300 hover:bg-red-950/40 transition-colors shrink-0 whitespace-nowrap"
          title="Limpar todos os elementos"
        >
          Limpar
        </button>

        {onExportExcel && (
          <button
            type="button"
            disabled={isExportingExcel}
            onClick={() => onExportExcel("all")}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            title="Exportar mapeamento completo para Excel (.xlsx)"
          >
            {isExportingExcel ? <Loader2 size={12} className="animate-spin" /> : <FileSpreadsheet size={12} />}
            <span className="hidden xl:inline">Excel</span>
          </button>
        )}

        {onOpenPrintModal && (
          <button
            type="button"
            onClick={() => onOpenPrintModal("all")}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            title="Imprimir mapeamento completo (Manifesto + Vista 3D Lateral)"
          >
            <Printer size={12} />
            <span className="hidden xl:inline">Imprimir</span>
          </button>
        )}

        {onExitEditMode && (
          <button
            type="button"
            onClick={onExitEditMode}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            title="Sair do modo edição e voltar ao modo visualizador"
          >
            <Eye size={12} className="text-indigo-400" />
            <span>Visualizador</span>
          </button>
        )}
      </div>
    </header>
  )
}
