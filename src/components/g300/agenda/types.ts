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

export interface RecebimentoGridRow {
  rowKey: string
  id: number | null
  isNew: boolean
  isDirty: boolean
  isTouched: boolean
  data_efetiva_chegada: string // DD/MM/AAAA
  data_hora_prevista: string // DD/MM/AAAA HH:MM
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
  horario_inicio_desova: string // HH:MM
  horario_fim_desova: string // HH:MM
}

let draftCounter = 1

export function getTodayBrDateStr(): string {
  const now = new Date()
  const d = String(now.getDate()).padStart(2, "0")
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const y = now.getFullYear()
  return `${d}/${m}/${y}`
}

export function createEmptyGridRow(prefillToday = false): RecebimentoGridRow {
  return {
    rowKey: `draft-${Date.now()}-${draftCounter++}`,
    id: null,
    isNew: true,
    isDirty: false,
    isTouched: false,
    data_efetiva_chegada: prefillToday ? getTodayBrDateStr() : "",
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
    avarias: "",
    horario_inicio_desova: "",
    horario_fim_desova: "",
  }
}

export function formatIsoDateToBr(isoDate: string | null): string {
  if (!isoDate) return ""
  const match = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return ""
  return `${match[3]}/${match[2]}/${match[1]}`
}

export function formatIsoDateTimeToBr(isoStr: string | null): string {
  if (!isoStr) return ""
  const dt = new Date(isoStr)
  if (Number.isNaN(dt.getTime())) return ""
  const d = String(dt.getDate()).padStart(2, "0")
  const m = String(dt.getMonth() + 1).padStart(2, "0")
  const y = dt.getFullYear()
  const hh = String(dt.getHours()).padStart(2, "0")
  const mm = String(dt.getMinutes()).padStart(2, "0")
  return `${d}/${m}/${y} ${hh}:${mm}`
}

export function formatQuantityForInput(val: number | null | undefined): string {
  if (val === null || val === undefined) return ""
  const num = Number(val)
  if (Number.isNaN(num)) return ""
  return String(num).replace(".", ",")
}

export function recordToGridRow(rec: RecebimentoAgendaRecord): RecebimentoGridRow {
  return {
    rowKey: `saved-${rec.id}`,
    id: rec.id,
    isNew: false,
    isDirty: false,
    isTouched: true,
    data_efetiva_chegada: formatIsoDateToBr(rec.data_efetiva_chegada),
    data_hora_prevista: formatIsoDateTimeToBr(rec.data_hora_prevista),
    nota_fiscal: rec.nota_fiscal || "",
    transportadora: rec.transportadora || "",
    motorista: rec.motorista || "",
    placa_veiculo: rec.placa_veiculo || "",
    lacre: rec.lacre || "",
    codigo_produto: rec.codigo_produto || "",
    descricao_produto: rec.descricao_produto || "",
    quantidade_nota: formatQuantityForInput(rec.quantidade_nota),
    quantidade_fisica: formatQuantityForInput(rec.quantidade_fisica),
    avarias: formatQuantityForInput(rec.avarias),
    horario_inicio_desova: rec.horario_inicio_desova ? rec.horario_inicio_desova.slice(0, 5) : "",
    horario_fim_desova: rec.horario_fim_desova ? rec.horario_fim_desova.slice(0, 5) : "",
  }
}

export function maskDateBrInput(raw: string): string {
  const trimmed = raw.trim()
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`
  }
  const digits = raw.replace(/\D/g, "").slice(0, 8)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
}

export function maskDateTimeBrInput(raw: string): string {
  const trimmed = raw.trim()
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]} ${isoMatch[4]}:${isoMatch[5]}`
  }
  const digits = raw.replace(/\D/g, "").slice(0, 12)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`
  if (digits.length <= 8) return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
  if (digits.length <= 10) {
    return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 8)} ${digits.slice(8)}`
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 8)} ${digits.slice(8, 10)}:${digits.slice(10)}`
}

export function maskTimeInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4)
  if (digits.length <= 2) return digits
  return `${digits.slice(0, 2)}:${digits.slice(2)}`
}

export function sanitizeQuantityInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.,]/g, "")
  const firstSep = cleaned.search(/[.,]/)
  if (firstSep === -1) return cleaned
  const head = cleaned.slice(0, firstSep)
  const sep = cleaned[firstSep]
  const tail = cleaned.slice(firstSep + 1).replace(/[.,]/g, "")
  return `${head}${sep}${tail.slice(0, 3)}`
}

export function parseQuantityInput(raw: string): number {
  const trimmed = raw.trim()
  if (!trimmed) return 0
  const normalized = trimmed.includes(",")
    ? trimmed.replace(/\./g, "").replace(",", ".")
    : trimmed
  const num = Number(normalized)
  return Number.isFinite(num) && num >= 0 ? num : 0
}

function isValidCalendarDate(day: number, month: number, year: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }
  const dt = new Date(year, month - 1, day)
  return (
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  )
}

export function parseBrDateToIso(br: string): { iso: string | null; valid: boolean } {
  const trimmed = br.trim()
  if (!trimmed) return { iso: null, valid: true }
  const match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!match) return { iso: null, valid: false }
  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  if (!isValidCalendarDate(day, month, year)) {
    return { iso: null, valid: false }
  }
  return {
    iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    valid: true,
  }
}

export function parseBrDateTimeToIso(br: string): { iso: string | null; valid: boolean } {
  const trimmed = br.trim()
  if (!trimmed) return { iso: null, valid: true }
  const match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/)
  if (!match) return { iso: null, valid: false }
  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  const hh = Number(match[4])
  const mm = Number(match[5])
  if (!isValidCalendarDate(day, month, year) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return { iso: null, valid: false }
  }
  const dt = new Date(year, month - 1, day, hh, mm, 0, 0)
  return { iso: dt.toISOString(), valid: true }
}

export function parseTimeInput(val: string): { time: string | null; valid: boolean } {
  const trimmed = val.trim()
  if (!trimmed) return { time: null, valid: true }
  const match = trimmed.match(/^(\d{2}):(\d{2})$/)
  if (!match) return { time: null, valid: false }
  const hh = Number(match[1])
  const mm = Number(match[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return { time: null, valid: false }
  }
  return { time: `${match[1]}:${match[2]}`, valid: true }
}

export function computeUnloadingDuration(
  start: string | null,
  end: string | null
): { label: string; invalid: boolean } {
  if (!start || !end) return { label: "—", invalid: false }
  const parsedStart = parseTimeInput(start)
  const parsedEnd = parseTimeInput(end)
  if (!parsedStart.valid || !parsedEnd.valid || !parsedStart.time || !parsedEnd.time) {
    return { label: "—", invalid: false }
  }
  const [sh, sm] = parsedStart.time.split(":").map(Number)
  const [eh, em] = parsedEnd.time.split(":").map(Number)
  const diff = eh * 60 + em - (sh * 60 + sm)
  if (diff < 0) {
    return { label: "Inválido", invalid: true }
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
