import type { ComponentType } from "react"
import {
  CalendarDays,
  ClipboardPlus,
  Upload,
  BarChart2,
  FileSpreadsheet,
} from "lucide-react"
import type { RecebimentoAgendaRecord } from "@/lib/g300RecebimentosService"

export type AgendaSubTabId =
  | "agenda"
  | "recebimentos"
  | "importador"
  | "analisador"
  | "relatorios"

export interface AgendaSubTabDef {
  id: AgendaSubTabId
  label: string
  icon: ComponentType<{ size?: number; className?: string }>
  enabled: boolean
}

export const AGENDA_SUB_TABS: AgendaSubTabDef[] = [
  { id: "agenda", label: "Agenda", icon: CalendarDays, enabled: false },
  { id: "recebimentos", label: "Recebimentos", icon: ClipboardPlus, enabled: true },
  { id: "importador", label: "Importador", icon: Upload, enabled: false },
  { id: "analisador", label: "Analisador", icon: BarChart2, enabled: false },
  { id: "relatorios", label: "Relatórios", icon: FileSpreadsheet, enabled: false },
]

export interface RecebimentoFormState {
  data_efetiva_chegada: string
  data_hora_prevista: string
  nota_fiscal: string
  transportadora: string
  motorista: string
  placa_veiculo: string
  lacre: string
  codigo_produto: string
  descricao_produto: string
  quantidade_nota: string
  quantidade_fisica: string
  avarias: string
  horario_inicio_desova: string
  horario_fim_desova: string
}

export function getTodayDateStr(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function createEmptyRecebimentoForm(): RecebimentoFormState {
  return {
    data_efetiva_chegada: getTodayDateStr(),
    data_hora_prevista: "",
    nota_fiscal: "",
    transportadora: "",
    motorista: "",
    placa_veiculo: "",
    lacre: "",
    codigo_produto: "",
    descricao_produto: "",
    quantidade_nota: "",
    quantidade_fisica: "",
    avarias: "0",
    horario_inicio_desova: "",
    horario_fim_desova: "",
  }
}

export function toLocalDateTimeInput(isoStr: string | null): string {
  if (!isoStr) return ""
  const dt = new Date(isoStr)
  if (Number.isNaN(dt.getTime())) return ""
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, "0")
  const d = String(dt.getDate()).padStart(2, "0")
  const hh = String(dt.getHours()).padStart(2, "0")
  const mm = String(dt.getMinutes()).padStart(2, "0")
  return `${y}-${m}-${d}T${hh}:${mm}`
}

export function fromLocalDateTimeInput(localStr: string): string | null {
  const trimmed = localStr.trim()
  if (!trimmed) return null
  const dt = new Date(trimmed)
  if (Number.isNaN(dt.getTime())) return null
  return dt.toISOString()
}

export function recordToFormState(rec: RecebimentoAgendaRecord): RecebimentoFormState {
  return {
    data_efetiva_chegada: rec.data_efetiva_chegada || "",
    data_hora_prevista: toLocalDateTimeInput(rec.data_hora_prevista),
    nota_fiscal: rec.nota_fiscal || "",
    transportadora: rec.transportadora || "",
    motorista: rec.motorista || "",
    placa_veiculo: rec.placa_veiculo || "",
    lacre: rec.lacre || "",
    codigo_produto: rec.codigo_produto || "",
    descricao_produto: rec.descricao_produto || "",
    quantidade_nota: String(rec.quantidade_nota ?? ""),
    quantidade_fisica: String(rec.quantidade_fisica ?? ""),
    avarias: String(rec.avarias ?? 0),
    horario_inicio_desova: rec.horario_inicio_desova ? rec.horario_inicio_desova.slice(0, 5) : "",
    horario_fim_desova: rec.horario_fim_desova ? rec.horario_fim_desova.slice(0, 5) : "",
  }
}

export function formatDisplayDate(dateStr: string | null): string {
  if (!dateStr) return "—"
  const [y, m, d] = dateStr.slice(0, 10).split("-")
  if (!y || !m || !d) return dateStr
  return `${d}/${m}/${y}`
}

export function formatDisplayDateTime(isoStr: string | null): string {
  if (!isoStr) return "—"
  const dt = new Date(isoStr)
  if (Number.isNaN(dt.getTime())) return "—"
  const d = String(dt.getDate()).padStart(2, "0")
  const m = String(dt.getMonth() + 1).padStart(2, "0")
  const y = dt.getFullYear()
  const hh = String(dt.getHours()).padStart(2, "0")
  const mm = String(dt.getMinutes()).padStart(2, "0")
  return `${d}/${m}/${y} ${hh}:${mm}`
}

export function formatDisplayTime(timeStr: string | null): string {
  if (!timeStr) return "—"
  return timeStr.slice(0, 5)
}

export function computeUnloadingDuration(
  start: string | null,
  end: string | null
): { label: string; invalid: boolean } {
  if (!start || !end) return { label: "—", invalid: false }
  const [sh, sm] = start.split(":").map(Number)
  const [eh, em] = end.split(":").map(Number)
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) {
    return { label: "—", invalid: false }
  }
  const diff = eh * 60 + em - (sh * 60 + sm)
  if (diff < 0) {
    return { label: "Fim anterior ao início", invalid: true }
  }
  const hours = Math.floor(diff / 60)
  const mins = diff % 60
  return {
    label: `${String(hours).padStart(2, "0")}h ${String(mins).padStart(2, "0")}min`,
    invalid: false,
  }
}

export function formatNumber(val: number): string {
  return Number(val || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: Number.isInteger(val) ? 0 : 1,
    maximumFractionDigits: 3,
  })
}
