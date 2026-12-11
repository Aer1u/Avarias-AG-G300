-- =============================================================================
-- G300 — MÓDULO AGENDA / RECEBIMENTOS
-- Tabela principal para registro e controle de recebimentos de mercadorias
-- Execute no Supabase Dashboard → SQL Editor → New Query
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.g300_recebimentos (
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

CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_data_prevista
  ON public.g300_recebimentos (data_hora_prevista DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_nf
  ON public.g300_recebimentos (nota_fiscal);

CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_produto
  ON public.g300_recebimentos (codigo_produto);

CREATE INDEX IF NOT EXISTS idx_g300_recebimentos_transportadora
  ON public.g300_recebimentos (transportadora);

CREATE OR REPLACE FUNCTION public.g300_recebimentos_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_g300_recebimentos_updated_at ON public.g300_recebimentos;
CREATE TRIGGER trg_g300_recebimentos_updated_at
  BEFORE UPDATE ON public.g300_recebimentos
  FOR EACH ROW
  EXECUTE FUNCTION public.g300_recebimentos_set_updated_at();

ALTER TABLE public.g300_recebimentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all on g300_recebimentos" ON public.g300_recebimentos;
CREATE POLICY "Allow authenticated all on g300_recebimentos"
  ON public.g300_recebimentos
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow anon all on g300_recebimentos" ON public.g300_recebimentos;
CREATE POLICY "Allow anon all on g300_recebimentos"
  ON public.g300_recebimentos
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.g300_recebimentos TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.g300_recebimentos TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.g300_recebimentos_id_seq TO anon;
GRANT USAGE, SELECT ON SEQUENCE public.g300_recebimentos_id_seq TO authenticated;
