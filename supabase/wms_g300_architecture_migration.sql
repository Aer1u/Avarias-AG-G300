-- ==============================================================================
-- NEXUS ERP — REESTRUTURAÇÃO RELACIONAL DE ARMAZENAGEM G300 (WORKSPACE)
-- Versão: 1.0 (Idempotente e Não Destrutivo)
--
-- OBJETIVOS:
--   1. Separar desenho/geometria (JSON enxuto) de endereçamento e estoque operacional.
--   2. Criar entidades relacionais definitivas:
--        - wms_galpoes       (Cadastro geral do galpão / workspace)
--        - wms_objetos       (Drive-Ins, pisos e demais estruturas físicas)
--        - wms_posicoes      (Mapeamento global de TODAS as posições físicas)
--        - wms_paletes       (Estoque/paletes independentes dos objetos)
--        - wms_ocupacoes     (Vínculo ativo palete <-> posição; fonte única de ocupação)
--        - wms_movimentacoes (Histórico auditável de entradas, transferências e saídas)
--   3. Preservar 100% intacto o módulo legado G300 (/g300/avarias: mapeamentos_*).
--   4. Realizar backup automático, normalizar duplicidades do G300 e migrar saldos reais.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ==============================================================================
-- 0. TABELA DE BACKUP (SNAPSHOT IMUTÁVEL ANTES DA MIGRAÇÃO)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public._backup_ws_migration_2026 (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    migration_tag   TEXT NOT NULL,
    source_table    TEXT NOT NULL,
    row_count       INT NOT NULL,
    snapshot        JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT uq_backup_ws_mig_tag_table UNIQUE (migration_tag, source_table)
);

INSERT INTO public._backup_ws_migration_2026 (migration_tag, source_table, row_count, snapshot)
SELECT
    'wms_g300_v1',
    'business_systems',
    COUNT(*),
    COALESCE(jsonb_agg(to_jsonb(bs)), '[]'::jsonb)
FROM public.business_systems bs
ON CONFLICT (migration_tag, source_table) DO NOTHING;

INSERT INTO public._backup_ws_migration_2026 (migration_tag, source_table, row_count, snapshot)
SELECT
    'wms_g300_v1',
    'system_storage_participants',
    COUNT(*),
    COALESCE(jsonb_agg(to_jsonb(ssp)), '[]'::jsonb)
FROM public.system_storage_participants ssp
ON CONFLICT (migration_tag, source_table) DO NOTHING;

INSERT INTO public._backup_ws_migration_2026 (migration_tag, source_table, row_count, snapshot)
SELECT
    'wms_g300_v1',
    'universal_records',
    COUNT(*),
    COALESCE(jsonb_agg(to_jsonb(ur)), '[]'::jsonb)
FROM public.universal_records ur
ON CONFLICT (migration_tag, source_table) DO NOTHING;

INSERT INTO public._backup_ws_migration_2026 (migration_tag, source_table, row_count, snapshot)
SELECT
    'wms_g300_v1',
    'universal_balances',
    COUNT(*),
    COALESCE(jsonb_agg(to_jsonb(ub)), '[]'::jsonb)
FROM public.universal_balances ub
ON CONFLICT (migration_tag, source_table) DO NOTHING;

-- ==============================================================================
-- 1. FUNÇÃO AUXILIAR DE UUID DETERMINÍSTICO & UPDATED_AT
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.wms_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.atualizado_em := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.wms_touch_data_atualizacao()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.data_atualizacao := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

-- ==============================================================================
-- 2. ENTIDADE: GALPÕES (wms_galpoes)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_galpoes (
    id_galpao               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_key           TEXT NOT NULL UNIQUE,          -- ex: 'ws_demo_g300'
    codigo                  TEXT NOT NULL UNIQUE,          -- ex: 'G300'
    nome                    TEXT NOT NULL,
    descricao               TEXT,
    status                  TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'arquivado', 'manutencao')),
    largura_m               NUMERIC(10,3) DEFAULT 48.0,
    comprimento_m           NUMERIC(10,3) DEFAULT 46.15,
    altura_m                NUMERIC(10,3) DEFAULT 12.0,
    escala_ppm              NUMERIC(10,2) NOT NULL DEFAULT 20,
    owner_email             TEXT,
    configuracoes_visuais   JSONB NOT NULL DEFAULT '{}'::jsonb, -- levelsConfig, depthConfig, modelDefaults
    ativo                   BOOLEAN NOT NULL DEFAULT true,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

DROP TRIGGER IF EXISTS trg_wms_galpoes_updated_at ON public.wms_galpoes;
CREATE TRIGGER trg_wms_galpoes_updated_at
    BEFORE UPDATE ON public.wms_galpoes
    FOR EACH ROW EXECUTE FUNCTION public.wms_touch_updated_at();

-- ==============================================================================
-- 3. ENTIDADE A: OBJETOS FÍSICOS (wms_objetos)
--    Cada Drive-In, piso ou área é um registro independente (sem tabela por Drive).
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_objetos (
    id_objeto               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_object_id        TEXT NOT NULL,                 -- ID usado no canvas Konva/Three.js (ex: 'drive_G300004G0301')
    id_galpao               UUID NOT NULL REFERENCES public.wms_galpoes(id_galpao) ON DELETE RESTRICT,
    tipo                    TEXT NOT NULL,                 -- 'drive_in', 'drive_through', 'pallet_rack', 'floor_concrete', 'compartment', etc.
    categoria               TEXT NOT NULL DEFAULT 'storage',
    nome                    TEXT NOT NULL,
    codigo                  TEXT,                          -- Código único por galpão para objetos ativos oficiais
    quantidade_canais       INT NOT NULL DEFAULT 0 CHECK (quantidade_canais >= 0),
    quantidade_niveis       INT NOT NULL DEFAULT 0 CHECK (quantidade_niveis >= 0),
    profundidade            INT NOT NULL DEFAULT 0 CHECK (profundidade >= 0),
    capacidade_nominal      INT GENERATED ALWAYS AS (quantidade_canais * quantidade_niveis * profundidade) STORED,
    pos_x                   NUMERIC(12,3) NOT NULL DEFAULT 0,
    pos_y                   NUMERIC(12,3) NOT NULL DEFAULT 0,
    pos_z                   NUMERIC(12,3) NOT NULL DEFAULT 0,
    largura                 NUMERIC(12,3) NOT NULL DEFAULT 100,
    altura                  NUMERIC(12,3) NOT NULL DEFAULT 100,
    comprimento             NUMERIC(12,3) NOT NULL DEFAULT 0,
    rotacao                 NUMERIC(8,3) NOT NULL DEFAULT 0,
    escala_ppm              NUMERIC(10,2) NOT NULL DEFAULT 20,
    pallet_model            TEXT DEFAULT 'pbr1',
    bloco                   TEXT,
    lado                    TEXT,
    rua_nome                TEXT,
    eh_rascunho_teste       BOOLEAN NOT NULL DEFAULT false,
    ativo                   BOOLEAN NOT NULL DEFAULT true,
    configuracoes_json      JSONB NOT NULL DEFAULT '{}'::jsonb, -- Estritamente visual/estrutural (cores, rótulos de canais, etc. SEM estoque!)
    data_criacao            TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    data_atualizacao        TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT uq_wms_objetos_galpao_legacy UNIQUE (id_galpao, legacy_object_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wms_objetos_codigo_ativo
    ON public.wms_objetos (id_galpao, codigo)
    WHERE ativo = true AND eh_rascunho_teste = false AND codigo IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wms_objetos_galpao ON public.wms_objetos(id_galpao, ativo);

DROP TRIGGER IF EXISTS trg_wms_objetos_updated_at ON public.wms_objetos;
CREATE TRIGGER trg_wms_objetos_updated_at
    BEFORE UPDATE ON public.wms_objetos
    FOR EACH ROW EXECUTE FUNCTION public.wms_touch_data_atualizacao();

-- ==============================================================================
-- 4. ENTIDADE B: MAPEAMENTO GLOBAL / POSIÇÕES (wms_posicoes)
--    Tabela centralizada de TODAS as posições físicas individuais (inclusive vazias).
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_posicoes (
    id_posicao              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_galpao               UUID NOT NULL REFERENCES public.wms_galpoes(id_galpao) ON DELETE RESTRICT,
    id_objeto               UUID NOT NULL REFERENCES public.wms_objetos(id_objeto) ON DELETE RESTRICT,
    canal                   TEXT NOT NULL DEFAULT '00',    -- '01'..'15' ou '00' para piso/área aberta
    canal_ordem             INT NOT NULL DEFAULT 0 CHECK (canal_ordem >= 0),
    canal_nome              TEXT,                          -- ex: '0261', '0011', 'CHAO AVARIAS'
    nivel                   INT NOT NULL DEFAULT 0 CHECK (nivel >= 0),
    profundidade            TEXT NOT NULL DEFAULT '0',     -- ex: '1'..'4' ou 'A'..'D'
    profundidade_ordem      INT NOT NULL DEFAULT 0 CHECK (profundidade_ordem >= 0),
    endereco                TEXT NOT NULL,                 -- Único globalmente dentro do galpão (ex: 'G300-B1GP-C01-N1-P1')
    permite_multi_ocupacao  BOOLEAN NOT NULL DEFAULT false,-- false para slots de Drive-In; true para Chão/Compartimento aberto
    status_estrutura        TEXT NOT NULL DEFAULT 'disponivel' CHECK (status_estrutura IN ('disponivel', 'bloqueada', 'manutencao')),
    data_criacao            TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    data_atualizacao        TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT uq_wms_posicoes_galpao_endereco UNIQUE (id_galpao, endereco),
    CONSTRAINT uq_wms_posicoes_objeto_coord UNIQUE (id_objeto, canal_ordem, nivel, profundidade_ordem)
);

CREATE INDEX IF NOT EXISTS idx_wms_posicoes_objeto ON public.wms_posicoes(id_objeto, canal_ordem, nivel, profundidade_ordem);
CREATE INDEX IF NOT EXISTS idx_wms_posicoes_galpao ON public.wms_posicoes(id_galpao, status_estrutura);

DROP TRIGGER IF EXISTS trg_wms_posicoes_updated_at ON public.wms_posicoes;
CREATE TRIGGER trg_wms_posicoes_updated_at
    BEFORE UPDATE ON public.wms_posicoes
    FOR EACH ROW EXECUTE FUNCTION public.wms_touch_data_atualizacao();

-- ==============================================================================
-- 5. ENTIDADE C: PALETES / ESTOQUE (wms_paletes)
--    Entidade operacional totalmente independente dos objetos visuais.
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_paletes (
    id_palete               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo_palete           TEXT NOT NULL UNIQUE,          -- Identificador único operacional do palete
    id_galpao               UUID NOT NULL REFERENCES public.wms_galpoes(id_galpao) ON DELETE RESTRICT,
    system_id               UUID REFERENCES public.business_systems(id) ON DELETE SET NULL,
    material                TEXT NOT NULL,                 -- SKU do produto
    descricao               TEXT,
    lote                    TEXT,
    quantidade              NUMERIC(14,3) NOT NULL CHECK (quantidade > 0),
    unidade_medida          TEXT NOT NULL DEFAULT 'un',
    status                  TEXT NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel', 'reservado', 'bloqueado', 'avariado', 'expedido')),
    dados_operacionais      JSONB NOT NULL DEFAULT '{}'::jsonb,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_wms_paletes_galpao_material ON public.wms_paletes(id_galpao, material);
CREATE INDEX IF NOT EXISTS idx_wms_paletes_system ON public.wms_paletes(system_id) WHERE system_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_wms_paletes_updated_at ON public.wms_paletes;
CREATE TRIGGER trg_wms_paletes_updated_at
    BEFORE UPDATE ON public.wms_paletes
    FOR EACH ROW EXECUTE FUNCTION public.wms_touch_updated_at();

-- ==============================================================================
-- 6. ENTIDADE D: OCUPAÇÕES (wms_ocupacoes)
--    Relacionamento operacional palete <-> posição.
--    Fonte única da verdade para calcular ocupação (sem contadores manuais).
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_ocupacoes (
    id_ocupacao             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_galpao               UUID NOT NULL REFERENCES public.wms_galpoes(id_galpao) ON DELETE RESTRICT,
    id_palete               UUID NOT NULL REFERENCES public.wms_paletes(id_palete) ON DELETE RESTRICT,
    id_posicao              UUID NOT NULL REFERENCES public.wms_posicoes(id_posicao) ON DELETE RESTRICT,
    permite_multi_ocupacao  BOOLEAN NOT NULL DEFAULT false,
    data_entrada            TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    data_saida              TIMESTAMPTZ,
    ativa                   BOOLEAN NOT NULL DEFAULT true
);

-- Regra 1: Um palete NÃO pode ocupar 2 posições simultaneamente
CREATE UNIQUE INDEX IF NOT EXISTS uq_wms_ocupacoes_palete_ativo
    ON public.wms_ocupacoes (id_palete)
    WHERE ativa = true;

-- Regra 2: Uma posição física unitária (Drive-In) NÃO pode ter 2 paletes ativos simultaneamente
CREATE UNIQUE INDEX IF NOT EXISTS uq_wms_ocupacoes_posicao_unica_ativa
    ON public.wms_ocupacoes (id_posicao)
    WHERE ativa = true AND NOT permite_multi_ocupacao;

CREATE INDEX IF NOT EXISTS idx_wms_ocupacoes_posicao_ativa
    ON public.wms_ocupacoes (id_posicao)
    WHERE ativa = true;

CREATE INDEX IF NOT EXISTS idx_wms_ocupacoes_galpao_ativa
    ON public.wms_ocupacoes (id_galpao, ativa);

-- Trigger de integridade para sincronizar `permite_multi_ocupacao` e validar status da posição
CREATE OR REPLACE FUNCTION public.wms_validate_ocupacao()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_pos public.wms_posicoes%ROWTYPE;
BEGIN
    SELECT * INTO v_pos FROM public.wms_posicoes WHERE id_posicao = NEW.id_posicao;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Posição física % não encontrada em wms_posicoes.', NEW.id_posicao;
    END IF;

    IF NEW.id_galpao IS NULL THEN
        NEW.id_galpao := v_pos.id_galpao;
    ELSIF NEW.id_galpao <> v_pos.id_galpao THEN
        RAISE EXCEPTION 'Posição % pertence a outro galpão.', NEW.id_posicao;
    END IF;

    NEW.permite_multi_ocupacao := v_pos.permite_multi_ocupacao;

    IF NEW.ativa = true AND v_pos.status_estrutura <> 'disponivel' THEN
        RAISE EXCEPTION 'Posição % está com status "%" e não pode receber ocupação ativa.', v_pos.endereco, v_pos.status_estrutura;
    END IF;

    IF NEW.ativa = false AND NEW.data_saida IS NULL THEN
        NEW.data_saida := timezone('utc'::text, now());
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wms_validate_ocupacao ON public.wms_ocupacoes;
CREATE TRIGGER trg_wms_validate_ocupacao
    BEFORE INSERT OR UPDATE ON public.wms_ocupacoes
    FOR EACH ROW EXECUTE FUNCTION public.wms_validate_ocupacao();

-- ==============================================================================
-- 7. ENTIDADE E: MOVIMENTAÇÕES (wms_movimentacoes)
--    Histórico operacional imutável e auditável.
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.wms_movimentacoes (
    id_movimentacao         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_galpao               UUID NOT NULL REFERENCES public.wms_galpoes(id_galpao) ON DELETE RESTRICT,
    id_palete               UUID NOT NULL REFERENCES public.wms_paletes(id_palete) ON DELETE RESTRICT,
    id_posicao_origem       UUID REFERENCES public.wms_posicoes(id_posicao) ON DELETE RESTRICT,
    id_posicao_destino      UUID REFERENCES public.wms_posicoes(id_posicao) ON DELETE RESTRICT,
    tipo_movimentacao       TEXT NOT NULL CHECK (tipo_movimentacao IN ('entrada', 'transferencia', 'saida', 'ajuste', 'estorno')),
    quantidade              NUMERIC(14,3) NOT NULL CHECK (quantidade > 0),
    usuario_responsavel     TEXT,
    documento_referencia    TEXT,
    observacao              TEXT,
    data_hora               TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_wms_movimentacoes_galpao_data ON public.wms_movimentacoes(id_galpao, data_hora DESC);
CREATE INDEX IF NOT EXISTS idx_wms_movimentacoes_palete ON public.wms_movimentacoes(id_palete, data_hora DESC);

-- ==============================================================================
-- 8. VIEWS OPERACIONAIS (OCUPAÇÃO CALCULADA EXCLUSIVAMENTE POR VÍNCULOS ATIVOS)
-- ==============================================================================
CREATE OR REPLACE VIEW public.v_wms_ocupacao_atual AS
SELECT
    oc.id_ocupacao,
    oc.id_galpao,
    g.codigo                    AS galpao_codigo,
    g.workspace_key,
    p.id_posicao,
    p.endereco,
    p.canal,
    p.canal_ordem,
    p.canal_nome,
    p.nivel,
    p.profundidade,
    p.profundidade_ordem,
    p.status_estrutura,
    o.id_objeto,
    o.legacy_object_id,
    o.codigo                    AS objeto_codigo,
    o.nome                      AS objeto_nome,
    o.tipo                      AS objeto_tipo,
    pal.id_palete,
    pal.codigo_palete,
    pal.system_id,
    pal.material,
    pal.descricao,
    pal.lote,
    pal.quantidade,
    pal.unidade_medida,
    pal.status                  AS palete_status,
    pal.dados_operacionais,
    oc.data_entrada
FROM public.wms_ocupacoes oc
JOIN public.wms_posicoes p ON p.id_posicao = oc.id_posicao
JOIN public.wms_objetos o ON o.id_objeto = p.id_objeto
JOIN public.wms_galpoes g ON g.id_galpao = oc.id_galpao
JOIN public.wms_paletes pal ON pal.id_palete = oc.id_palete
WHERE oc.ativa = true;

CREATE OR REPLACE VIEW public.v_wms_resumo_objetos AS
SELECT
    o.id_objeto,
    o.id_galpao,
    o.legacy_object_id,
    o.codigo,
    o.nome,
    o.tipo,
    o.ativo,
    o.eh_rascunho_teste,
    o.quantidade_canais,
    o.quantidade_niveis,
    o.profundidade,
    o.capacidade_nominal,
    COUNT(p.id_posicao)                                                 AS posicoes_cadastradas,
    COUNT(DISTINCT CASE WHEN oc.id_ocupacao IS NOT NULL THEN p.id_posicao END) AS posicoes_ocupadas,
    COUNT(oc.id_ocupacao)                                               AS paletes_ativos,
    COALESCE(SUM(pal.quantidade), 0)                                    AS unidades_totais
FROM public.wms_objetos o
LEFT JOIN public.wms_posicoes p ON p.id_objeto = o.id_objeto
LEFT JOIN public.wms_ocupacoes oc ON oc.id_posicao = p.id_posicao AND oc.ativa = true
LEFT JOIN public.wms_paletes pal ON pal.id_palete = oc.id_palete
GROUP BY o.id_objeto;

CREATE OR REPLACE VIEW public.v_wms_resumo_canais AS
SELECT
    o.id_galpao,
    o.id_objeto,
    o.legacy_object_id,
    o.codigo                                                            AS objeto_codigo,
    o.nome                                                              AS objeto_nome,
    p.canal,
    p.canal_ordem,
    MAX(p.canal_nome)                                                   AS canal_nome,
    COUNT(p.id_posicao)                                                 AS capacidade_real,
    COUNT(DISTINCT CASE WHEN oc.id_ocupacao IS NOT NULL THEN p.id_posicao END) AS ocupacao_real,
    COUNT(oc.id_ocupacao)                                               AS paletes_ativos,
    COALESCE(SUM(pal.quantidade), 0)                                    AS unidades_totais,
    CASE
        WHEN COUNT(p.id_posicao) > 0
        THEN ROUND((COUNT(DISTINCT CASE WHEN oc.id_ocupacao IS NOT NULL THEN p.id_posicao END)::numeric / COUNT(p.id_posicao)::numeric) * 100, 1)
        ELSE 0
    END                                                                 AS taxa_ocupacao_pct
FROM public.wms_objetos o
JOIN public.wms_posicoes p ON p.id_objeto = o.id_objeto
LEFT JOIN public.wms_ocupacoes oc ON oc.id_posicao = p.id_posicao AND oc.ativa = true
LEFT JOIN public.wms_paletes pal ON pal.id_palete = oc.id_palete
WHERE p.canal_ordem > 0
GROUP BY o.id_galpao, o.id_objeto, o.legacy_object_id, o.codigo, o.nome, p.canal, p.canal_ordem;

-- ==============================================================================
-- 9. FUNÇÕES TRANSACIONAIS ATÔMICAS (RPCs)
-- ==============================================================================

-- 9.1. Entrada de Palete em Posição
CREATE OR REPLACE FUNCTION public.wms_registrar_entrada(
    p_id_galpao             UUID,
    p_id_posicao            UUID,
    p_material              TEXT,
    p_descricao             TEXT DEFAULT NULL,
    p_lote                  TEXT DEFAULT NULL,
    p_quantidade            NUMERIC DEFAULT 1,
    p_unidade_medida        TEXT DEFAULT 'un',
    p_codigo_palete         TEXT DEFAULT NULL,
    p_system_id             UUID DEFAULT NULL,
    p_status                TEXT DEFAULT 'disponivel',
    p_usuario_responsavel   TEXT DEFAULT NULL,
    p_documento_referencia  TEXT DEFAULT NULL,
    p_observacao            TEXT DEFAULT NULL,
    p_dados_operacionais    JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (
    id_palete UUID,
    id_ocupacao UUID,
    id_movimentacao UUID,
    codigo_palete TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_palete_id UUID;
    v_ocupacao_id UUID;
    v_mov_id UUID;
    v_codigo TEXT;
BEGIN
    IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
        RAISE EXCEPTION 'Quantidade deve ser maior que zero.';
    END IF;

    v_codigo := COALESCE(
        NULLIF(TRIM(p_codigo_palete), ''),
        'PLT-' || TO_CHAR(timezone('utc'::text, now()), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::text, 1, 8))
    );

    INSERT INTO public.wms_paletes (
        codigo_palete, id_galpao, system_id, material, descricao, lote,
        quantidade, unidade_medida, status, dados_operacionais
    )
    VALUES (
        v_codigo, p_id_galpao, p_system_id, UPPER(TRIM(p_material)), p_descricao, p_lote,
        p_quantidade, COALESCE(NULLIF(TRIM(p_unidade_medida), ''), 'un'),
        COALESCE(NULLIF(TRIM(p_status), ''), 'disponivel'),
        COALESCE(p_dados_operacionais, '{}'::jsonb)
    )
    RETURNING wms_paletes.id_palete INTO v_palete_id;

    INSERT INTO public.wms_ocupacoes (id_galpao, id_palete, id_posicao, ativa)
    VALUES (p_id_galpao, v_palete_id, p_id_posicao, true)
    RETURNING wms_ocupacoes.id_ocupacao INTO v_ocupacao_id;

    INSERT INTO public.wms_movimentacoes (
        id_galpao, id_palete, id_posicao_origem, id_posicao_destino,
        tipo_movimentacao, quantidade, usuario_responsavel, documento_referencia, observacao
    )
    VALUES (
        p_id_galpao, v_palete_id, NULL, p_id_posicao,
        'entrada', p_quantidade, p_usuario_responsavel, p_documento_referencia, p_observacao
    )
    RETURNING wms_movimentacoes.id_movimentacao INTO v_mov_id;

    RETURN QUERY SELECT v_palete_id, v_ocupacao_id, v_mov_id, v_codigo;
END;
$$;

-- 9.2. Transferência Atômica de Palete Entre Posições
CREATE OR REPLACE FUNCTION public.wms_transferir_palete(
    p_id_palete             UUID,
    p_id_posicao_destino    UUID,
    p_usuario_responsavel   TEXT DEFAULT NULL,
    p_documento_referencia  TEXT DEFAULT NULL,
    p_observacao            TEXT DEFAULT NULL
)
RETURNS TABLE (
    id_ocupacao_nova UUID,
    id_movimentacao UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_oc_atual public.wms_ocupacoes%ROWTYPE;
    v_palete public.wms_paletes%ROWTYPE;
    v_new_oc_id UUID;
    v_mov_id UUID;
BEGIN
    SELECT * INTO v_palete FROM public.wms_paletes WHERE id_palete = p_id_palete FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Palete % não encontrado.', p_id_palete;
    END IF;

    SELECT * INTO v_oc_atual
    FROM public.wms_ocupacoes
    WHERE id_palete = p_id_palete AND ativa = true
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Palete % não possui ocupação ativa para transferir.', v_palete.codigo_palete;
    END IF;

    IF v_oc_atual.id_posicao = p_id_posicao_destino THEN
        RAISE EXCEPTION 'A posição de destino é idêntica à posição atual.';
    END IF;

    UPDATE public.wms_ocupacoes
    SET ativa = false, data_saida = timezone('utc'::text, now())
    WHERE id_ocupacao = v_oc_atual.id_ocupacao;

    INSERT INTO public.wms_ocupacoes (id_galpao, id_palete, id_posicao, ativa)
    VALUES (v_palete.id_galpao, p_id_palete, p_id_posicao_destino, true)
    RETURNING wms_ocupacoes.id_ocupacao INTO v_new_oc_id;

    INSERT INTO public.wms_movimentacoes (
        id_galpao, id_palete, id_posicao_origem, id_posicao_destino,
        tipo_movimentacao, quantidade, usuario_responsavel, documento_referencia, observacao
    )
    VALUES (
        v_palete.id_galpao, p_id_palete, v_oc_atual.id_posicao, p_id_posicao_destino,
        'transferencia', v_palete.quantidade, p_usuario_responsavel, p_documento_referencia, p_observacao
    )
    RETURNING wms_movimentacoes.id_movimentacao INTO v_mov_id;

    RETURN QUERY SELECT v_new_oc_id, v_mov_id;
END;
$$;

-- 9.3. Saída / Baixa Atômica de Palete
CREATE OR REPLACE FUNCTION public.wms_registrar_saida(
    p_id_palete             UUID,
    p_usuario_responsavel   TEXT DEFAULT NULL,
    p_documento_referencia  TEXT DEFAULT NULL,
    p_observacao            TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_oc_atual public.wms_ocupacoes%ROWTYPE;
    v_palete public.wms_paletes%ROWTYPE;
    v_mov_id UUID;
BEGIN
    SELECT * INTO v_palete FROM public.wms_paletes WHERE id_palete = p_id_palete FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Palete % não encontrado.', p_id_palete;
    END IF;

    SELECT * INTO v_oc_atual
    FROM public.wms_ocupacoes
    WHERE id_palete = p_id_palete AND ativa = true
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.wms_ocupacoes
        SET ativa = false, data_saida = timezone('utc'::text, now())
        WHERE id_ocupacao = v_oc_atual.id_ocupacao;
    END IF;

    UPDATE public.wms_paletes
    SET status = 'expedido'
    WHERE id_palete = p_id_palete;

    INSERT INTO public.wms_movimentacoes (
        id_galpao, id_palete, id_posicao_origem, id_posicao_destino,
        tipo_movimentacao, quantidade, usuario_responsavel, documento_referencia, observacao
    )
    VALUES (
        v_palete.id_galpao, p_id_palete, v_oc_atual.id_posicao, NULL,
        'saida', v_palete.quantidade, p_usuario_responsavel, p_documento_referencia, p_observacao
    )
    RETURNING wms_movimentacoes.id_movimentacao INTO v_mov_id;

    RETURN v_mov_id;
END;
$$;

-- 9.4. Sincronização Segura de Objeto e Geração Integral de Posições (Inclusive Vazias)
CREATE OR REPLACE FUNCTION public.wms_sincronizar_objeto_e_posicoes(
    p_id_galpao             UUID,
    p_legacy_object_id      TEXT,
    p_tipo                  TEXT,
    p_categoria             TEXT,
    p_nome                  TEXT,
    p_codigo                TEXT,
    p_canais                INT,
    p_niveis                INT,
    p_profundidade          INT,
    p_pos_x                 NUMERIC,
    p_pos_y                 NUMERIC,
    p_pos_z                 NUMERIC,
    p_largura               NUMERIC,
    p_altura                NUMERIC,
    p_comprimento           NUMERIC,
    p_rotacao               NUMERIC,
    p_pallet_model          TEXT DEFAULT 'pbr1',
    p_bloco                 TEXT DEFAULT NULL,
    p_lado                  TEXT DEFAULT NULL,
    p_rua_nome              TEXT DEFAULT NULL,
    p_eh_rascunho_teste     BOOLEAN DEFAULT false,
    p_ativo                 BOOLEAN DEFAULT true,
    p_configuracoes_json    JSONB DEFAULT '{}'::jsonb,
    p_canal_nomes           JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_obj_id UUID;
    v_galpao_cod TEXT;
    v_occupied_out_of_bounds INT;
    v_c INT;
    v_n INT;
    v_p INT;
    v_canal_str TEXT;
    v_canal_nome TEXT;
    v_addr TEXT;
BEGIN
    SELECT codigo INTO v_galpao_cod FROM public.wms_galpoes WHERE id_galpao = p_id_galpao;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Galpão % não encontrado.', p_id_galpao;
    END IF;

    INSERT INTO public.wms_objetos (
        legacy_object_id, id_galpao, tipo, categoria, nome, codigo,
        quantidade_canais, quantidade_niveis, profundidade,
        pos_x, pos_y, pos_z, largura, altura, comprimento, rotacao,
        pallet_model, bloco, lado, rua_nome, eh_rascunho_teste, ativo, configuracoes_json
    )
    VALUES (
        p_legacy_object_id, p_id_galpao, p_tipo, p_categoria, p_nome, NULLIF(TRIM(p_codigo), ''),
        GREATEST(0, COALESCE(p_canais, 0)), GREATEST(0, COALESCE(p_niveis, 0)), GREATEST(0, COALESCE(p_profundidade, 0)),
        COALESCE(p_pos_x, 0), COALESCE(p_pos_y, 0), COALESCE(p_pos_z, 0),
        COALESCE(p_largura, 100), COALESCE(p_altura, 100), COALESCE(p_comprimento, 0), COALESCE(p_rotacao, 0),
        COALESCE(p_pallet_model, 'pbr1'), p_bloco, p_lado, p_rua_nome,
        COALESCE(p_eh_rascunho_teste, false), COALESCE(p_ativo, true),
        (COALESCE(p_configuracoes_json, '{}'::jsonb) - 'occupiedPositions'::text - 'occupancy'::text - 'currentOccupancy'::text)
    )
    ON CONFLICT (id_galpao, legacy_object_id) DO UPDATE SET
        tipo                = EXCLUDED.tipo,
        categoria           = EXCLUDED.categoria,
        nome                = EXCLUDED.nome,
        codigo              = EXCLUDED.codigo,
        quantidade_canais   = EXCLUDED.quantidade_canais,
        quantidade_niveis   = EXCLUDED.quantidade_niveis,
        profundidade        = EXCLUDED.profundidade,
        pos_x               = EXCLUDED.pos_x,
        pos_y               = EXCLUDED.pos_y,
        pos_z               = EXCLUDED.pos_z,
        largura             = EXCLUDED.largura,
        altura              = EXCLUDED.altura,
        comprimento         = EXCLUDED.comprimento,
        rotacao             = EXCLUDED.rotacao,
        pallet_model        = EXCLUDED.pallet_model,
        bloco               = EXCLUDED.bloco,
        lado                = EXCLUDED.lado,
        rua_nome            = EXCLUDED.rua_nome,
        eh_rascunho_teste   = EXCLUDED.eh_rascunho_teste,
        ativo               = EXCLUDED.ativo,
        configuracoes_json  = EXCLUDED.configuracoes_json
    RETURNING id_objeto INTO v_obj_id;

    -- Estruturas com grade (Drive-In / Drive-Through / Porta-Paletes)
    IF p_tipo IN ('drive_in', 'drive_through', 'pallet_rack') AND p_canais > 0 AND p_niveis > 0 AND p_profundidade > 0 THEN
        -- Verifica se redução de grade atingiria posições ocupadas
        SELECT COUNT(*) INTO v_occupied_out_of_bounds
        FROM public.wms_posicoes pos
        JOIN public.wms_ocupacoes oc ON oc.id_posicao = pos.id_posicao AND oc.ativa = true
        WHERE pos.id_objeto = v_obj_id
          AND pos.canal_ordem > 0
          AND (pos.canal_ordem > p_canais OR pos.nivel > p_niveis OR pos.profundidade_ordem > p_profundidade);

        IF v_occupied_out_of_bounds > 0 THEN
            RAISE EXCEPTION 'Não é possível reduzir as dimensões do objeto % pois há % posição(ões) ocupada(s) fora do novo limite.', p_nome, v_occupied_out_of_bounds;
        END IF;

        -- Remove posições excedentes vazias
        DELETE FROM public.wms_posicoes pos
        WHERE pos.id_objeto = v_obj_id
          AND pos.canal_ordem > 0
          AND (pos.canal_ordem > p_canais OR pos.nivel > p_niveis OR pos.profundidade_ordem > p_profundidade)
          AND NOT EXISTS (SELECT 1 FROM public.wms_ocupacoes oc WHERE oc.id_posicao = pos.id_posicao)
          AND NOT EXISTS (SELECT 1 FROM public.wms_movimentacoes mv WHERE mv.id_posicao_origem = pos.id_posicao OR mv.id_posicao_destino = pos.id_posicao);

        -- Gera ou atualiza todas as posições da matriz (canais x niveis x profundidades)
        FOR v_c IN 1..p_canais LOOP
            v_canal_str := LPAD(v_c::text, 2, '0');
            v_canal_nome := COALESCE(NULLIF(p_canal_nomes->>v_c::text, ''), 'Canal ' || v_c::text);
            FOR v_n IN 1..p_niveis LOOP
                FOR v_p IN 1..p_profundidade LOOP
                    v_addr := COALESCE(NULLIF(TRIM(p_codigo), ''), UPPER(LEFT(p_legacy_object_id, 12)))
                              || '-C' || v_canal_str || '-N' || v_n::text || '-P' || v_p::text;

                    INSERT INTO public.wms_posicoes (
                        id_galpao, id_objeto, canal, canal_ordem, canal_nome,
                        nivel, profundidade, profundidade_ordem, endereco,
                        permite_multi_ocupacao, status_estrutura
                    )
                    VALUES (
                        p_id_galpao, v_obj_id, v_canal_str, v_c, v_canal_nome,
                        v_n, v_p::text, v_p, v_addr,
                        false,
                        CASE WHEN p_ativo = false OR p_eh_rascunho_teste = true THEN 'bloqueada' ELSE 'disponivel' END
                    )
                    ON CONFLICT (id_objeto, canal_ordem, nivel, profundidade_ordem) DO UPDATE SET
                        canal_nome       = EXCLUDED.canal_nome,
                        endereco         = EXCLUDED.endereco,
                        status_estrutura = CASE
                            WHEN wms_posicoes.status_estrutura = 'manutencao' THEN 'manutencao'
                            ELSE EXCLUDED.status_estrutura
                        END;
                END LOOP;
            END LOOP;
        END LOOP;
    ELSIF p_tipo IN ('floor_concrete', 'floor', 'compartment') THEN
        v_addr := COALESCE(NULLIF(TRIM(p_codigo), ''), UPPER(LEFT(p_legacy_object_id, 12))) || '-AREA';
        INSERT INTO public.wms_posicoes (
            id_galpao, id_objeto, canal, canal_ordem, canal_nome,
            nivel, profundidade, profundidade_ordem, endereco,
            permite_multi_ocupacao, status_estrutura
        )
        VALUES (
            p_id_galpao, v_obj_id, '00', 0, p_nome,
            0, '0', 0, v_addr,
            true, 'disponivel'
        )
        ON CONFLICT (id_objeto, canal_ordem, nivel, profundidade_ordem) DO UPDATE SET
            canal_nome = EXCLUDED.canal_nome;
    END IF;

    RETURN v_obj_id;
END;
$$;

-- 9.5. Desativação Segura de Objeto (Bloqueia se houver ocupação ativa)
CREATE OR REPLACE FUNCTION public.wms_desativar_objeto_seguro(p_id_objeto UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_ativas INT;
BEGIN
    SELECT COUNT(*) INTO v_ativas
    FROM public.wms_ocupacoes oc
    JOIN public.wms_posicoes pos ON pos.id_posicao = oc.id_posicao
    WHERE pos.id_objeto = p_id_objeto AND oc.ativa = true;

    IF v_ativas > 0 THEN
        RAISE EXCEPTION 'Bloqueado: o objeto possui % ocupação(ões) ativa(s). Transfira ou dê saída nos paletes antes de desativar/excluir.', v_ativas;
    END IF;

    UPDATE public.wms_objetos SET ativo = false WHERE id_objeto = p_id_objeto;
    UPDATE public.wms_posicoes SET status_estrutura = 'bloqueada' WHERE id_objeto = p_id_objeto;

    -- Remove posições vazias sem histórico para evitar colisões futuras em uq_wms_posicoes_galpao_endereco
    DELETE FROM public.wms_posicoes pos
    WHERE pos.id_objeto = p_id_objeto
      AND NOT EXISTS (SELECT 1 FROM public.wms_ocupacoes oc WHERE oc.id_posicao = pos.id_posicao)
      AND NOT EXISTS (SELECT 1 FROM public.wms_movimentacoes mv WHERE mv.id_posicao_origem = pos.id_posicao OR mv.id_posicao_destino = pos.id_posicao);

    RETURN true;
END;
$$;

-- ==============================================================================
-- 10. ROW LEVEL SECURITY (RLS)
-- ==============================================================================
ALTER TABLE public.wms_galpoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wms_objetos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wms_posicoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wms_paletes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wms_ocupacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wms_movimentacoes ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wms_galpoes','wms_objetos','wms_posicoes','wms_paletes','wms_ocupacoes','wms_movimentacoes'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS "Allow authenticated all on %I" ON public.%I', t, t);
        EXECUTE format('CREATE POLICY "Allow authenticated all on %I" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)', t, t);
        EXECUTE format('DROP POLICY IF EXISTS "Allow anon all on %I" ON public.%I', t, t);
        EXECUTE format('CREATE POLICY "Allow anon all on %I" ON public.%I FOR ALL TO anon USING (true) WITH CHECK (true)', t, t);
    END LOOP;
END $$;

-- ==============================================================================
-- 11. MIGRAÇÃO DOS DADOS ATUAIS DO GALPÃO G300 (ws_demo_g300)
-- ==============================================================================
DO $$
DECLARE
    v_ws_uuid UUID := '8a9a5a80-ded5-4495-8aef-dbd4a7cbafab';
    v_galpao_id UUID;
    v_sys_avarias UUID := '6ea4d0d0-e9e5-4d2e-b89e-cd10ffa73b6a';
    v_sys_conserto UUID := 'b8107531-5493-4a5d-a776-41faa5be2b43';
    v_sys_emb UUID := '65dda5f0-ae57-4e4d-b8b9-5f47f9f1d30c';

    v_obj_piso UUID;
    v_obj_1gp UUID;
    v_obj_1gi UUID;
    v_obj_2gp UUID;
    v_obj_2gi UUID;
    v_obj_3gp UUID;
    v_obj_copia UUID;

    v_pos_id UUID;
    v_palete_id UUID;
    v_chao_pos_id UUID;

    v_ws_state JSONB;
    v_map_data JSONB;
    v_levels_cfg JSONB;
    v_depth_cfg JSONB;
    v_model_defs JSONB;

    v_clean_objects JSONB := '[]'::jsonb;
    v_obj JSONB;
    v_new_code TEXT;
    v_new_channels JSONB;
    v_ch JSONB;
    v_ch_idx INT;
BEGIN
    -- Extrai configurações visuais atuais de business_systems (__NEXUS_WORKSPACE_STATE__) se disponíveis
    SELECT (description::jsonb) INTO v_ws_state
    FROM public.business_systems
    WHERE workspace_id = v_ws_uuid AND code = '__NEXUS_WORKSPACE_STATE__'
    LIMIT 1;

    IF v_ws_state IS NOT NULL AND v_ws_state ? 'mapData' THEN
        v_map_data := CASE
            WHEN jsonb_typeof(v_ws_state->'mapData') = 'string'
                THEN (v_ws_state->>'mapData')::jsonb
            ELSE v_ws_state->'mapData'
        END;
        v_levels_cfg := COALESCE(v_map_data->'levelsConfig', '{}'::jsonb);
        v_depth_cfg  := COALESCE(v_map_data->'depthConfig', '{}'::jsonb);
        v_model_defs := COALESCE(v_map_data->'modelDefaults', '{}'::jsonb);
    ELSE
        v_levels_cfg := '{}'::jsonb;
        v_depth_cfg  := '{}'::jsonb;
        v_model_defs := '{}'::jsonb;
    END IF;

    -- 11.1. Cadastro do Galpão G300
    INSERT INTO public.wms_galpoes (
        id_galpao, workspace_key, codigo, nome, descricao, status,
        largura_m, comprimento_m, altura_m, escala_ppm, owner_email, configuracoes_visuais
    )
    VALUES (
        v_ws_uuid,
        'ws_demo_g300',
        'G300',
        COALESCE(v_ws_state->>'name', 'Galpão Operacional G300 — Mapeamento Central'),
        COALESCE(v_ws_state->>'description', 'Layout oficial do armazém central G300.'),
        'ativo',
        48.0, 46.15, 12.0, 20,
        COALESCE(v_ws_state->>'ownerEmail', 'profissionaltrgm@gmail.com'),
        jsonb_build_object(
            'levelsConfig', v_levels_cfg,
            'depthConfig', v_depth_cfg,
            'modelDefaults', v_model_defs
        )
    )
    ON CONFLICT (workspace_key) DO UPDATE SET
        nome = EXCLUDED.nome,
        configuracoes_visuais = EXCLUDED.configuracoes_visuais
    RETURNING id_galpao INTO v_galpao_id;

    -- 11.2. Cadastro dos 7 objetos normalizados e geração de todas as posições físicas

    -- (1) Piso: Concreto Industrial
    v_obj_piso := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, '8ea0208d-2912-48ac-916f-c09ab1c4567a',
        'floor_concrete', 'area', 'Concreto Industrial', 'G300-PISO',
        0, 0, 0,
        40, -250, 0, 960, 923, 2.5, 0,
        'pbr1', NULL, NULL, NULL, false, true,
        '{"floorMaterial":"concrete","surfaceName":"Concreto Industrial","classification":"piso_geral"}'::jsonb,
        '{}'::jsonb
    );

    -- Posição operacional de chão vinculada ao piso para saldo na Origem (AVARIAS_AG)
    INSERT INTO public.wms_posicoes (
        id_galpao, id_objeto, canal, canal_ordem, canal_nome,
        nivel, profundidade, profundidade_ordem, endereco,
        permite_multi_ocupacao, status_estrutura
    )
    VALUES (
        v_galpao_id, v_obj_piso, '00', 0, 'CHÃO AVARIAS G300',
        0, '0', 0, 'G300-CHAO-AVARIAS',
        true, 'disponivel'
    )
    ON CONFLICT (id_objeto, canal_ordem, nivel, profundidade_ordem) DO UPDATE SET
        endereco = 'G300-CHAO-AVARIAS',
        canal_nome = 'CHÃO AVARIAS G300'
    RETURNING id_posicao INTO v_chao_pos_id;

    -- (2) BLOCO 1G PAR (13 canais x 4 níveis x 3 prof. = 156 posições)
    v_obj_1gp := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, 'drive_G300004G0301',
        'drive_in', 'storage', 'BLOCO 1G PAR', 'G300-B1GP',
        13, 4, 3,
        950, 655, 0, 364, 83, 0, 180,
        'pbr1', 'G', 'PAR', 'Rua 01G', false, true,
        '{"chao":"001","stockControlMode":"vinculado_saldo","stockSystemRef":"AVARIAS_AG","channelSystems":{"1":"AVA_CONSERTO","2":"AVA_CONSERTO","3":"AVA_CONSERTO","4":"AVA_CONSERTO","5":"AVA_CONSERTO","6":"AVA_CONSERTO"}}'::jsonb,
        '{"1":"0261","2":"0241","3":"0221","4":"0201","5":"0181","6":"0161","7":"0141","8":"0121","9":"0101","10":"0081","11":"0061","12":"0041","13":"0021"}'::jsonb
    );

    -- (3) BLOCO 1G (15 canais x 4 níveis x 4 prof. = 240 posições)
    v_obj_1gi := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, '5a953615-a4aa-4561-abb5-49198b0cf0fd',
        'drive_in', 'storage', 'BLOCO 1G', 'G300-B1GI',
        15, 4, 4,
        560, 365, 0, 420, 110, 0, 0,
        'pbr1', 'G', 'IMPAR', 'Rua 01', false, true,
        '{"chao":"001","stockControlMode":"vinculado_saldo","stockSystemRef":"AVARIAS_AG"}'::jsonb,
        '{"1":"0011","2":"0031","3":"0051","4":"0071","5":"0091","6":"0111","7":"0131","8":"0151","9":"0171","10":"0191","11":"0211","12":"0231","13":"0251","14":"0271","15":"0291"}'::jsonb
    );

    -- (4) BLOCO 2G PAR (15 canais x 4 níveis x 4 prof. = 240 posições)
    v_obj_2gp := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, '472763fd-7948-4e07-a820-aefce1821b40',
        'drive_in', 'storage', 'BLOCO 2G PAR', 'G300-B2GP',
        15, 4, 4,
        980, 360, 0, 420, 110, 0, 180,
        'pbr1', 'G', 'PAR', 'Rua 01', false, true,
        '{"chao":"002","stockControlMode":"vinculado_saldo","stockSystemRef":"AVARIAS_AG"}'::jsonb,
        '{"1":"0291","2":"0271","3":"0251","4":"0231","5":"0211","6":"0191","7":"0171","8":"0151","9":"0131","10":"0111","11":"0091","12":"0071","13":"0051","14":"0031","15":"0011"}'::jsonb
    );

    -- (5) BLOCO 2G IMPAR (15 canais x 4 níveis x 4 prof. = 240 posições; lado corrigido para IMPAR)
    v_obj_2gi := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, 'aa1ff9ff-8093-464d-a796-20da70063de4',
        'drive_in', 'storage', 'BLOCO 2G IMPAR', 'G300-B2GI',
        15, 4, 4,
        560, 50, 0, 420, 110, 0, 0,
        'pbr1', 'G', 'IMPAR', 'Rua 01', false, true,
        '{"chao":"002","stockControlMode":"vinculado_saldo","stockSystemRef":"AVARIAS_AG"}'::jsonb,
        '{"1":"0011","2":"0031","3":"0051","4":"0071","5":"0091","6":"0111","7":"0131","8":"0151","9":"0171","10":"0191","11":"0211","12":"0231","13":"0251","14":"0271","15":"0291"}'::jsonb
    );

    -- (6) BLOCO 3G PAR (15 canais x 4 níveis x 4 prof. = 240 posições)
    v_obj_3gp := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, '7cc9397f-305c-4c4d-9a95-e9971e819990',
        'drive_in', 'storage', 'BLOCO 3G PAR', 'G300-B3GP',
        15, 4, 4,
        980, 45, 0, 420, 110, 0, 180,
        'pbr1', 'G', 'PAR', 'Rua 01', false, true,
        '{"chao":"002","stockControlMode":"vinculado_saldo","stockSystemRef":"AVARIAS_AG","channelSystems":{"1":"EMB","2":"EMB"}}'::jsonb,
        '{"1":"0281","2":"0261","3":"0051","4":"0071","5":"0091","6":"0111","7":"0131","8":"0151","9":"0171","10":"0191","11":"0211","12":"0231","13":"0251","14":"0271","15":"0291"}'::jsonb
    );

    -- (7) BLOCO 1G (Cópia) -> Marcado como rascunho/inativo (excluído do estoque oficial)
    v_obj_copia := public.wms_sincronizar_objeto_e_posicoes(
        v_galpao_id, 'b072b253-4d1f-48fe-97d7-2688514578d4',
        'drive_in', 'storage', 'BLOCO 1G (Cópia)', 'G300-B1G-COPIA',
        15, 4, 4,
        45, 365, 0, 420, 110, 0, 0,
        'pbr1', 'G', 'IMPAR', 'Rua 01', true, false,
        '{"chao":"001","nota_migracao":"Cópia desativada na reestruturação G300"}'::jsonb,
        '{"1":"0011","2":"0031","3":"0051","4":"0071","5":"0091","6":"0111","7":"0131","8":"0151","9":"0171","10":"0191","11":"0211","12":"0231","13":"0251","14":"0271","15":"0291"}'::jsonb
    );

    -- 11.3. Migração dos 7 itens reais de estoque para wms_paletes + wms_ocupacoes + wms_movimentacoes

    -- Helper inline: apenas insere se codigo_palete ainda não foi migrado
    -- Item 1: BLOCO 1G PAR C02 N4 P1 -> SKU 4899-01 (12 un)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B1GP-C02-N4P1') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B1GP-C02-N4-P1';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '4899-01', 'BOOMBOX AWS-BBS-01-B BIVOLT', NULL, 12, 'un',
            'PLT-MIG-B1GP-C02-N4P1', v_sys_conserto, 'avariado', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1795470549760_0_u9on1)',
            '{"legacy_item_id":"item_1795470549760_0_u9on1"}'::jsonb
        );
    END IF;

    -- Item 2: BLOCO 1G PAR C01 N4 P1 -> SKU 4899-01 (12 un)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B1GP-C01-N4P1') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B1GP-C01-N4-P1';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '4899-01', 'BOOMBOX AWS-BBS-01-B BIVOLT', NULL, 12, 'un',
            'PLT-MIG-B1GP-C01-N4P1', v_sys_conserto, 'avariado', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1795471311933_0_2cbru)',
            '{"legacy_item_id":"item_1795471311933_0_2cbru"}'::jsonb
        );
    END IF;

    -- Item 3: BLOCO 1G PAR C01 N4 P2 -> SKU 5016-01 (2 un)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B1GP-C01-N4P2') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B1GP-C01-N4-P2';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '5016-01', 'TORRE DE SOM AWS-T2W-02 BIVOLT BLUETOOTH', NULL, 2, 'un',
            'PLT-MIG-B1GP-C01-N4P2', v_sys_conserto, 'avariado', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1795475224567_0_d44z5)',
            '{"legacy_item_id":"item_1795475224567_0_d44z5"}'::jsonb
        );
    END IF;

    -- Item 4: BLOCO 3G PAR C01 N4 P1 -> SKU 8843-03 (12 un, corrigindo código herdado G300004G0301-C01)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B3GP-C01-N4P1') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B3GP-C01-N4-P1';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '8843-03', 'TV 43 ANDROID BORD INF AWS-TV-43-BL-02-A', NULL, 12, 'un',
            'PLT-MIG-B3GP-C01-N4P1', v_sys_emb, 'disponivel', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1796062832367_0_xrdlx - endereço corrigido para G300-B3GP-C01)',
            '{"legacy_item_id":"item_1796062832367_0_xrdlx"}'::jsonb
        );
    END IF;

    -- Item 5: BLOCO 3G PAR C02 N4 P1 -> SKU 8843-03 (12 un, corrigindo código herdado G300004G0301-C02)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B3GP-C02-N4P1') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B3GP-C02-N4-P1';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '8843-03', 'TV 43 ANDROID BORD INF AWS-TV-43-BL-02-A', NULL, 12, 'un',
            'PLT-MIG-B3GP-C02-N4P1', v_sys_emb, 'disponivel', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1796068714810_0_0pw5o - endereço corrigido para G300-B3GP-C02)',
            '{"legacy_item_id":"item_1796068714810_0_0pw5o"}'::jsonb
        );
    END IF;

    -- Item 6: BLOCO 3G PAR C02 N4 P2 -> SKU 1063-01 (3 un, corrigindo código herdado G300004G0301-C02)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-B3GP-C02-N4P2') THEN
        SELECT id_posicao INTO v_pos_id FROM public.wms_posicoes WHERE id_galpao = v_galpao_id AND endereco = 'G300-B3GP-C02-N4-P2';
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_pos_id, '1063-01', 'CONJUNTO ESPECIAL KT-111 127V/60Hz', NULL, 3, 'un',
            'PLT-MIG-B3GP-C02-N4P2', v_sys_emb, 'disponivel', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Migrado de universal_records (item_1796068724045_0_0mqmy - endereço corrigido para G300-B3GP-C02)',
            '{"legacy_item_id":"item_1796068724045_0_0mqmy"}'::jsonb
        );
    END IF;

    -- Item 7: Órfão dfed1b1f-... (AVARIAS_AG Chão) -> G300-CHAO-AVARIAS (Concreto Industrial 8ea0208d-...)
    IF NOT EXISTS (SELECT 1 FROM public.wms_paletes WHERE codigo_palete = 'PLT-MIG-CHAO-4899-01') THEN
        PERFORM public.wms_registrar_entrada(
            v_galpao_id, v_chao_pos_id, '4899-01', 'BOOMBOX AWS-BBS-01-B BIVOLT', NULL, 10, 'un',
            'PLT-MIG-CHAO-4899-01', v_sys_avarias, 'avariado', 'migracao_wms_g300', 'MIGRACAO_INICIAL_G300',
            'Consolidado do compartimento órfão dfed1b1f-9a54-438e-bf40-ea85df9d26ad para Chão G300',
            '{"legacy_item_id":"item_org_1795198087918_k2wk9","previous_storage_id":"dfed1b1f-9a54-438e-bf40-ea85df9d26ad"}'::jsonb
        );
    END IF;

    -- 11.4. Higieniza o JSON de __NEXUS_WORKSPACE_STATE__ (remove occupancy/occupiedPositions, normaliza códigos e desativa cópia)
    IF v_map_data IS NOT NULL AND jsonb_typeof(v_map_data->'objects') = 'array' THEN
        FOR v_obj IN SELECT * FROM jsonb_array_elements(v_map_data->'objects') LOOP
            IF v_obj->>'id' = 'b072b253-4d1f-48fe-97d7-2688514578d4' THEN
                -- Remove cópia inativa do mapa oficial ativo (permanece registrada em wms_objetos com ativo = false)
                CONTINUE;
            END IF;

            v_new_code := CASE v_obj->>'id'
                WHEN '8ea0208d-2912-48ac-916f-c09ab1c4567a' THEN 'G300-PISO'
                WHEN 'drive_G300004G0301' THEN 'G300-B1GP'
                WHEN '5a953615-a4aa-4561-abb5-49198b0cf0fd' THEN 'G300-B1GI'
                WHEN '472763fd-7948-4e07-a820-aefce1821b40' THEN 'G300-B2GP'
                WHEN 'aa1ff9ff-8093-464d-a796-20da70063de4' THEN 'G300-B2GI'
                WHEN '7cc9397f-305c-4c4d-9a95-e9971e819990' THEN 'G300-B3GP'
                ELSE v_obj->'props'->>'code'
            END;

            IF jsonb_typeof(v_obj->'props'->'channels') = 'array' THEN
                v_new_channels := '[]'::jsonb;
                v_ch_idx := 0;
                FOR v_ch IN SELECT * FROM jsonb_array_elements(v_obj->'props'->'channels') LOOP
                    v_ch_idx := v_ch_idx + 1;
                    v_ch := (v_ch - 'occupiedPositions'::text - 'occupancy'::text)
                        || jsonb_build_object(
                            'id', 'chan_' || (v_obj->>'id') || '_' || COALESCE((v_ch->>'laneIndex'), v_ch_idx::text),
                            'driveId', v_obj->>'id',
                            'code', COALESCE(NULLIF(v_new_code, ''), v_obj->>'id') || '-C' || LPAD(COALESCE((v_ch->>'laneIndex'), v_ch_idx::text), 2, '0')
                        );
                    v_new_channels := v_new_channels || jsonb_build_array(v_ch);
                END LOOP;
                v_obj := jsonb_set(
                    v_obj,
                    '{props}',
                    (COALESCE(v_obj->'props', '{}'::jsonb) - 'currentOccupancy'::text)
                    || jsonb_build_object('code', COALESCE(v_new_code, ''), 'channels', v_new_channels)
                );
            ELSE
                v_obj := jsonb_set(
                    v_obj,
                    '{props}',
                    (COALESCE(v_obj->'props', '{}'::jsonb) - 'currentOccupancy'::text)
                    || jsonb_build_object('code', COALESCE(v_new_code, ''))
                );
            END IF;

            IF v_obj->>'id' = 'aa1ff9ff-8093-464d-a796-20da70063de4' THEN
                v_obj := jsonb_set(v_obj, '{props,lado}', '"IMPAR"'::jsonb);
            END IF;

            v_clean_objects := v_clean_objects || jsonb_build_array(v_obj);
        END LOOP;

        v_map_data := jsonb_set(v_map_data, '{objects}', v_clean_objects);
        v_ws_state := jsonb_set(
            jsonb_set(v_ws_state, '{objectsCount}', to_jsonb(jsonb_array_length(v_clean_objects))),
            '{mapData}',
            to_jsonb(v_map_data::text)
        );

        UPDATE public.business_systems
        SET description = v_ws_state::text,
            updated_at = timezone('utc'::text, now())
        WHERE workspace_id = v_ws_uuid AND code = '__NEXUS_WORKSPACE_STATE__';
    END IF;

    -- 11.5. Atualiza referências órfãs do Chão de AVARIAS_AG para Concreto Industrial (8ea0208d-...)
    UPDATE public.business_systems
    SET origin_storage_id = '8ea0208d-2912-48ac-916f-c09ab1c4567a',
        origin_storage_label = 'Concreto Industrial (Chão G300)'
    WHERE id = v_sys_avarias;

    DELETE FROM public.system_storage_participants
    WHERE system_id = v_sys_avarias
      AND storage_object_id IN ('dfed1b1f-9a54-438e-bf40-ea85df9d26ad', '2340b888-43ec-454f-9237-995b144f2ad6');

    INSERT INTO public.system_storage_participants (
        workspace_id, system_id, storage_object_id, storage_object_label,
        storage_type, role, stock_control_mode, allow_inbound, allow_outbound, allow_return_to_origin
    )
    VALUES (
        v_ws_uuid, v_sys_avarias, '8ea0208d-2912-48ac-916f-c09ab1c4567a', 'Concreto Industrial',
        'floor_concrete', 'origem', 'vinculado_saldo', true, true, true
    )
    ON CONFLICT (system_id, storage_object_id) DO UPDATE SET
        role = 'origem',
        storage_object_label = 'Concreto Industrial';

    UPDATE public.universal_balances
    SET storage_object_id = '8ea0208d-2912-48ac-916f-c09ab1c4567a'
    WHERE system_id = v_sys_avarias
      AND storage_object_id = 'dfed1b1f-9a54-438e-bf40-ea85df9d26ad';

    -- Corrige posicao nos snapshots legados do BLOCO 3G PAR para manter retrocompatibilidade imediata
    UPDATE public.universal_records
    SET metadata = jsonb_set(
        metadata,
        '{items}',
        COALESCE((
            SELECT jsonb_agg(
                CASE
                    WHEN item->>'posicao' = 'G300004G0301-C01' THEN jsonb_set(item, '{posicao}', '"G300-B3GP-C01"'::jsonb)
                    WHEN item->>'posicao' = 'G300004G0301-C02' THEN jsonb_set(item, '{posicao}', '"G300-B3GP-C02"'::jsonb)
                    ELSE item
                END
            )
            FROM jsonb_array_elements(metadata->'items') AS item
        ), '[]'::jsonb)
    )
    WHERE storage_object_id = '7cc9397f-305c-4c4d-9a95-e9971e819990'
      AND jsonb_typeof(metadata->'items') = 'array';

    -- Atualiza chave do item de origem órfão em universal_records
    UPDATE public.universal_records
    SET resource_id = 'sys_' || v_sys_avarias::text || '_8ea0208d-2912-48ac-916f-c09ab1c4567a',
        storage_object_id = '8ea0208d-2912-48ac-916f-c09ab1c4567a',
        metadata = jsonb_set(
            metadata,
            '{mapeamentoId}',
            to_jsonb('sys_' || v_sys_avarias::text || '_8ea0208d-2912-48ac-916f-c09ab1c4567a')
        )
    WHERE resource_id = 'sys_' || v_sys_avarias::text || '_dfed1b1f-9a54-438e-bf40-ea85df9d26ad';
END $$;
