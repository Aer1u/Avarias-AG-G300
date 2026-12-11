"use client"

import { supabase } from "./supabase"

export interface RecebimentoAgendaRecord {
  id: number
  data_efetiva_chegada: string | null
  data_hora_prevista: string | null
  nota_fiscal: string
  transportadora: string | null
  motorista: string | null
  placa_veiculo: string | null
  lacre: string | null
  codigo_produto: string
  descricao_produto: string | null
  quantidade_nota: number
  quantidade_fisica: number
  avarias: number
  horario_inicio_desova: string | null
  horario_fim_desova: string | null
  criado_por: string | null
  created_at: string
  updated_at: string
}

export interface RecebimentoAgendaInput {
  data_efetiva_chegada: string | null
  data_hora_prevista: string | null
  nota_fiscal: string
  transportadora: string | null
  motorista: string | null
  placa_veiculo: string | null
  lacre: string | null
  codigo_produto: string
  descricao_produto: string | null
  quantidade_nota: number
  quantidade_fisica: number
  avarias: number
  horario_inicio_desova: string | null
  horario_fim_desova: string | null
  criado_por?: string | null
}

export type RecebimentosStorageMode = "table" | "buffer"

const TABLE_NAME = "g300_recebimentos"
const BUFFER_CONFIG_KEY = "g300_agenda_recebimentos_v1"

export const G300_RECEBIMENTOS_SQL = `CREATE TABLE IF NOT EXISTS public.g300_recebimentos (
  id                     BIGSERIAL PRIMARY KEY,
  data_efetiva_chegada   DATE,
  data_hora_prevista     TIMESTAMPTZ,
  nota_fiscal            TEXT NOT NULL,
  transportadora         TEXT,
  motorista              TEXT,
  placa_veiculo          TEXT,
  lacre                  TEXT,
  codigo_produto         TEXT NOT NULL,
  descricao_produto      TEXT,
  quantidade_nota        NUMERIC(14,3) NOT NULL DEFAULT 0,
  quantidade_fisica      NUMERIC(14,3) NOT NULL DEFAULT 0,
  avarias                NUMERIC(14,3) NOT NULL DEFAULT 0,
  horario_inicio_desova  TIME,
  horario_fim_desova     TIME,
  criado_por             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_data_chegada
  ON public.g300_recebimentos (data_efetiva_chegada DESC NULLS LAST, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_nf
  ON public.g300_recebimentos (nota_fiscal);
CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_produto
  ON public.g300_recebimentos (codigo_produto);

ALTER TABLE public.g300_recebimentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all on g300_recebimentos" ON public.g300_recebimentos;
CREATE POLICY "Allow authenticated all on g300_recebimentos"
  ON public.g300_recebimentos FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on g300_recebimentos" ON public.g300_recebimentos;
CREATE POLICY "Allow anon all on g300_recebimentos"
  ON public.g300_recebimentos FOR ALL TO anon USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.g300_recebimentos TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.g300_recebimentos TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.g300_recebimentos_id_seq TO anon;
GRANT USAGE, SELECT ON SEQUENCE public.g300_recebimentos_id_seq TO authenticated;`

function isTableMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as { code?: string; message?: string; status?: number }
  const code = String(e.code || "")
  const msg = String(e.message || "").toLowerCase()
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist")
  )
}

function normalizeTextOrNull(val?: string | null): string | null {
  const trimmed = String(val ?? "").trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeTimeOrNull(val?: string | null): string | null {
  const trimmed = String(val ?? "").trim()
  if (!trimmed) return null
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed
  return trimmed
}

function normalizeInput(input: RecebimentoAgendaInput) {
  return {
    data_efetiva_chegada: normalizeTextOrNull(input.data_efetiva_chegada),
    data_hora_prevista: normalizeTextOrNull(input.data_hora_prevista),
    nota_fiscal: String(input.nota_fiscal || "").trim().toUpperCase(),
    transportadora: normalizeTextOrNull(input.transportadora)?.toUpperCase() ?? null,
    motorista: normalizeTextOrNull(input.motorista)?.toUpperCase() ?? null,
    placa_veiculo: normalizeTextOrNull(input.placa_veiculo)?.toUpperCase() ?? null,
    lacre: normalizeTextOrNull(input.lacre)?.toUpperCase() ?? null,
    codigo_produto: String(input.codigo_produto || "").trim().toUpperCase(),
    descricao_produto: normalizeTextOrNull(input.descricao_produto),
    quantidade_nota: Math.max(0, Number(input.quantidade_nota) || 0),
    quantidade_fisica: Math.max(0, Number(input.quantidade_fisica) || 0),
    avarias: Math.max(0, Number(input.avarias) || 0),
    horario_inicio_desova: normalizeTimeOrNull(input.horario_inicio_desova),
    horario_fim_desova: normalizeTimeOrNull(input.horario_fim_desova),
    criado_por: normalizeTextOrNull(input.criado_por),
  }
}

function coerceRow(raw: Record<string, unknown>): RecebimentoAgendaRecord {
  return {
    id: Number(raw.id) || 0,
    data_efetiva_chegada: raw.data_efetiva_chegada ? String(raw.data_efetiva_chegada).slice(0, 10) : null,
    data_hora_prevista: raw.data_hora_prevista ? String(raw.data_hora_prevista) : null,
    nota_fiscal: String(raw.nota_fiscal || ""),
    transportadora: raw.transportadora ? String(raw.transportadora) : null,
    motorista: raw.motorista ? String(raw.motorista) : null,
    placa_veiculo: raw.placa_veiculo ? String(raw.placa_veiculo) : null,
    lacre: raw.lacre ? String(raw.lacre) : null,
    codigo_produto: String(raw.codigo_produto || ""),
    descricao_produto: raw.descricao_produto ? String(raw.descricao_produto) : null,
    quantidade_nota: Number(raw.quantidade_nota) || 0,
    quantidade_fisica: Number(raw.quantidade_fisica) || 0,
    avarias: Number(raw.avarias) || 0,
    horario_inicio_desova: raw.horario_inicio_desova ? String(raw.horario_inicio_desova).slice(0, 8) : null,
    horario_fim_desova: raw.horario_fim_desova ? String(raw.horario_fim_desova).slice(0, 8) : null,
    criado_por: raw.criado_por ? String(raw.criado_por) : null,
    created_at: String(raw.created_at || new Date().toISOString()),
    updated_at: String(raw.updated_at || raw.created_at || new Date().toISOString()),
  }
}

async function readBufferRecords(): Promise<RecebimentoAgendaRecord[]> {
  const { data, error } = await supabase
    .from("app_configs")
    .select("valor")
    .eq("chave", BUFFER_CONFIG_KEY)
    .maybeSingle()

  if (error) {
    throw new Error(error.message)
  }

  const rawList = (data?.valor as { items?: Record<string, unknown>[] } | null)?.items
  if (!Array.isArray(rawList)) return []
  return rawList.map(coerceRow).sort((a, b) => b.created_at.localeCompare(a.created_at))
}

async function writeBufferRecords(items: RecebimentoAgendaRecord[]): Promise<void> {
  const { error } = await supabase
    .from("app_configs")
    .upsert(
      {
        chave: BUFFER_CONFIG_KEY,
        valor: {
          updated_at: new Date().toISOString(),
          items,
        },
      },
      { onConflict: "chave" }
    )

  if (error) {
    throw new Error(error.message)
  }
}

async function syncBufferToDedicatedTable(): Promise<void> {
  try {
    const buffered = await readBufferRecords()
    if (buffered.length === 0) return

    const payloads = buffered.map((item) => ({
      data_efetiva_chegada: item.data_efetiva_chegada,
      data_hora_prevista: item.data_hora_prevista,
      nota_fiscal: item.nota_fiscal,
      transportadora: item.transportadora,
      motorista: item.motorista,
      placa_veiculo: item.placa_veiculo,
      lacre: item.lacre,
      codigo_produto: item.codigo_produto,
      descricao_produto: item.descricao_produto,
      quantidade_nota: item.quantidade_nota,
      quantidade_fisica: item.quantidade_fisica,
      avarias: item.avarias,
      horario_inicio_desova: item.horario_inicio_desova,
      horario_fim_desova: item.horario_fim_desova,
      criado_por: item.criado_por,
    }))

    const { error } = await supabase.from(TABLE_NAME).insert(payloads)
    if (!error) {
      await writeBufferRecords([])
    }
  } catch {
    // Non-fatal sync attempt
  }
}

export async function listRecebimentos(): Promise<{
  data: RecebimentoAgendaRecord[]
  mode: RecebimentosStorageMode
}> {
  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select("*")
    .order("data_efetiva_chegada", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(500)

  if (error) {
    if (isTableMissingError(error)) {
      const buffered = await readBufferRecords()
      return { data: buffered, mode: "buffer" }
    }
    throw new Error(error.message)
  }

  await syncBufferToDedicatedTable()

  const { data: refreshed, error: refErr } = await supabase
    .from(TABLE_NAME)
    .select("*")
    .order("data_efetiva_chegada", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(500)

  if (refErr) {
    return { data: (data || []).map((r) => coerceRow(r as Record<string, unknown>)), mode: "table" }
  }

  return {
    data: (refreshed || []).map((r) => coerceRow(r as Record<string, unknown>)),
    mode: "table",
  }
}

export async function createRecebimento(
  input: RecebimentoAgendaInput
): Promise<{ record: RecebimentoAgendaRecord; mode: RecebimentosStorageMode }> {
  const payload = normalizeInput(input)

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .insert([payload])
    .select()
    .single()

  if (error) {
    if (isTableMissingError(error)) {
      const existing = await readBufferRecords()
      const now = new Date().toISOString()
      const newRec: RecebimentoAgendaRecord = coerceRow({
        ...payload,
        id: Date.now(),
        created_at: now,
        updated_at: now,
      })
      await writeBufferRecords([newRec, ...existing])
      return { record: newRec, mode: "buffer" }
    }
    throw new Error(error.message)
  }

  return { record: coerceRow(data as Record<string, unknown>), mode: "table" }
}

export async function updateRecebimento(
  id: number,
  input: RecebimentoAgendaInput
): Promise<{ record: RecebimentoAgendaRecord; mode: RecebimentosStorageMode }> {
  const payload = normalizeInput(input)

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .update(payload)
    .eq("id", id)
    .select()
    .single()

  if (error) {
    if (isTableMissingError(error)) {
      const existing = await readBufferRecords()
      const now = new Date().toISOString()
      let updated: RecebimentoAgendaRecord | null = null
      const next = existing.map((item) => {
        if (item.id !== id) return item
        updated = coerceRow({
          ...item,
          ...payload,
          id,
          updated_at: now,
        })
        return updated
      })
      if (!updated) {
        throw new Error("Registro não encontrado para atualização.")
      }
      await writeBufferRecords(next)
      return { record: updated, mode: "buffer" }
    }
    throw new Error(error.message)
  }

  return { record: coerceRow(data as Record<string, unknown>), mode: "table" }
}

export async function deleteRecebimento(
  id: number
): Promise<{ mode: RecebimentosStorageMode }> {
  const { error } = await supabase.from(TABLE_NAME).delete().eq("id", id)

  if (error) {
    if (isTableMissingError(error)) {
      const existing = await readBufferRecords()
      await writeBufferRecords(existing.filter((item) => item.id !== id))
      return { mode: "buffer" }
    }
    throw new Error(error.message)
  }

  return { mode: "table" }
}
