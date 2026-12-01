// =============================================================================
// SYSTEM: MÓDULO G300 (ESTOQUE, AVARIAS & DRIVE-IN)
// PURPOSE: Exportações Excel (.xlsx) do módulo G300:
//   1. Confronto (com linha de TOTAL dinâmico via SUBTOTAL e linhas zeradas ocultas)
//   2. Mapeamento Inteiro (2 planilhas na mesma pasta de trabalho:
//      Detalhado + Consolidado juntando por Código)
// =============================================================================

import * as XLSX from "xlsx"
import { supabase } from "@/lib/supabase"

export interface ConfrontoExcelRowInput {
  produto: string
  descricao: string
  qtdFisica: number
  qtdSistema: number
  diferenca: number
  qtdRetrabalho?: number
  reservaAberta?: number
  ajusteManual?: number
  motivoAjuste?: string
}

export interface ExportG300ConfrontoOptions {
  confrontoType: "fisico_x_a501" | "a501_x_g501"
  filterLabel?: string
  rows: ConfrontoExcelRowInput[]
  hideZeroRows?: boolean
  hideZeroBalance?: boolean
}

export interface MapeamentoG300RawRow {
  id?: string | number
  posicao?: string | null
  nivel?: string | number | null
  profundidade?: string | number | null
  id_palete?: string | null
  produto?: string | null
  sku?: string | null
  descricao?: string | null
  quantidade_total?: number | string | null
  paletes?: number | string | null
  qtd_molhado?: number | string | null
  qtd_tombada?: number | string | null
  classificacao?: string | null
  status?: string | null
  observacao?: string | null
  is_empty?: boolean
  is_unallocated_source?: boolean
}

function normalizeSku(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

function isFloorPos(pos?: string | null): boolean {
  const p = String(pos || "").trim().toLowerCase()
  return (
    p === "" ||
    p === "chão" ||
    p === "chao" ||
    p === "s/p" ||
    p === "não informado" ||
    p === "nao informado" ||
    p === "-" ||
    p.startsWith("chão") ||
    p.startsWith("chao")
  )
}

function classifyPositionType(row: MapeamentoG300RawRow): string {
  const pos = String(row.posicao || "").trim()
  const lower = pos.toLowerCase()
  if (row.is_unallocated_source || isFloorPos(pos)) return "Chão / Não Alocado"
  if (lower.includes("retrabalho")) return "Retrabalho"
  if (lower.includes("quarentena")) return "Quarentena"
  return "Drive-In / Posição"
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100
}

function computeColWidths(rows: Record<string, string | number>[]): XLSX.ColInfo[] {
  if (rows.length === 0) return []
  const keys = Object.keys(rows[0])
  return keys.map((key) => {
    let maxLen = key.length
    for (const row of rows) {
      const val = row[key]
      const len = val !== null && val !== undefined ? String(val).length : 0
      if (len > maxLen) maxLen = len
    }
    return { wch: Math.min(Math.max(maxLen + 3, 11), 58) }
  })
}

function applySubtotalToTotalRow(
  ws: XLSX.WorkSheet,
  headers: string[],
  dataRowCount: number,
  numericColumns: { header: string; visibleTotal: number }[]
): void {
  if (dataRowCount <= 0) return
  const totalRowZeroBased = dataRowCount + 1 // row 0 = header, rows 1..dataRowCount = data
  const firstDataExcelRow = 2
  const lastDataExcelRow = dataRowCount + 1

  numericColumns.forEach(({ header, visibleTotal }) => {
    const colIdx = headers.indexOf(header)
    if (colIdx < 0) return
    const colLetter = XLSX.utils.encode_col(colIdx)
    const cellRef = XLSX.utils.encode_cell({ r: totalRowZeroBased, c: colIdx })
    ws[cellRef] = {
      t: "n",
      v: visibleTotal,
      f: `SUBTOTAL(109,${colLetter}${firstDataExcelRow}:${colLetter}${lastDataExcelRow})`,
    }
  })
}

/**
 * Exporta a aba Confrontos do G300 em .xlsx:
 * - Inclui linha TOTAL ao final usando SUBTOTAL(109, ...)
 * - Linhas zeradas vêm ocultadas nativamente no Excel (!rows hidden: true)
 */
export function exportG300ConfrontoToExcel({
  confrontoType,
  filterLabel = "tudo",
  rows,
  hideZeroRows = true,
  hideZeroBalance = true,
}: ExportG300ConfrontoOptions): boolean {
  if (rows.length === 0) return false

  const isFis = confrontoType === "fisico_x_a501"
  const colFisica = isFis ? "Qtd Física" : "Sist. A501"
  const colSistema = isFis ? "Qtd Sistema" : "Sist. G501"

  const hiddenFlags: boolean[] = []
  let visibleCount = 0
  let visibleTotalFisica = 0
  let visibleTotalSistema = 0
  let visibleTotalDiferenca = 0

  const sheetRows: Record<string, string | number>[] = rows.map((item) => {
    const qtdFisica = toNumber(item.qtdFisica)
    const qtdSistema = toNumber(item.qtdSistema)
    const diferenca = toNumber(item.diferenca)

    const isAllZero = qtdFisica === 0 && qtdSistema === 0 && diferenca === 0
    const isBalanceZero = diferenca === 0
    const shouldHide =
      (hideZeroRows && isAllZero) || (hideZeroBalance && isBalanceZero)

    hiddenFlags.push(shouldHide)
    if (!shouldHide) {
      visibleCount++
      visibleTotalFisica += qtdFisica
      visibleTotalSistema += qtdSistema
      visibleTotalDiferenca += diferenca
    }

    const status =
      diferenca === 0
        ? "Bateu"
        : diferenca > 0
        ? "Positivado (Sobra)"
        : "Negativo (Falta)"

    const row: Record<string, string | number> = {
      Código: item.produto,
      Descrição: item.descricao || "-",
      [colFisica]: qtdFisica,
      [colSistema]: qtdSistema,
      Saldo: diferenca,
      Status: status,
    }

    if (isFis) {
      row["Retrabalho (-)"] = toNumber(item.qtdRetrabalho)
      row["Reserva Aberta (-)"] = toNumber(item.reservaAberta)
      row["Ajuste Manual"] = toNumber(item.ajusteManual)
      row["Motivo / Obs."] = item.motivoAjuste?.trim() || "-"
    }

    return row
  })

  const totalSummaryDesc = `${visibleCount} item(ns)`

  const totalRow: Record<string, string | number> = {
    Código: "TOTAL",
    Descrição: totalSummaryDesc,
    [colFisica]: visibleTotalFisica,
    [colSistema]: visibleTotalSistema,
    Saldo: visibleTotalDiferenca,
    Status:
      visibleTotalDiferenca === 0
        ? "Bateu"
        : visibleTotalDiferenca > 0
        ? `+${visibleTotalDiferenca}`
        : String(visibleTotalDiferenca),
  }

  if (isFis) {
    const visibleRetrab = rows.reduce(
      (sum, r, idx) => (hiddenFlags[idx] ? sum : sum + toNumber(r.qtdRetrabalho)),
      0
    )
    const visibleReserva = rows.reduce(
      (sum, r, idx) => (hiddenFlags[idx] ? sum : sum + toNumber(r.reservaAberta)),
      0
    )
    const visibleAjuste = rows.reduce(
      (sum, r, idx) => (hiddenFlags[idx] ? sum : sum + toNumber(r.ajusteManual)),
      0
    )
    totalRow["Retrabalho (-)"] = visibleRetrab
    totalRow["Reserva Aberta (-)"] = visibleReserva
    totalRow["Ajuste Manual"] = visibleAjuste
    totalRow["Motivo / Obs."] = "-"
  }

  const allSheetRows = [...sheetRows, totalRow]
  const headers = Object.keys(allSheetRows[0])

  const ws = XLSX.utils.json_to_sheet(allSheetRows)
  ws["!cols"] = computeColWidths(allSheetRows)

  const rowInfos: XLSX.RowInfo[] = [{ hpt: 22 }]
  hiddenFlags.forEach((isHidden) => {
    rowInfos.push(isHidden ? { hidden: true } : {})
  })
  rowInfos.push({ hpt: 22 }) // TOTAL row
  ws["!rows"] = rowInfos

  const lastColLetter = XLSX.utils.encode_col(headers.length - 1)
  ws["!autofilter"] = { ref: `A1:${lastColLetter}${sheetRows.length + 1}` }

  const numericCols: { header: string; visibleTotal: number }[] = [
    { header: colFisica, visibleTotal: visibleTotalFisica },
    { header: colSistema, visibleTotal: visibleTotalSistema },
    { header: "Saldo", visibleTotal: visibleTotalDiferenca },
  ]
  if (isFis) {
    numericCols.push(
      {
        header: "Retrabalho (-)",
        visibleTotal: Number(totalRow["Retrabalho (-)"]),
      },
      {
        header: "Reserva Aberta (-)",
        visibleTotal: Number(totalRow["Reserva Aberta (-)"]),
      },
      {
        header: "Ajuste Manual",
        visibleTotal: Number(totalRow["Ajuste Manual"]),
      }
    )
  }

  applySubtotalToTotalRow(ws, headers, sheetRows.length, numericCols)

  const wb = XLSX.utils.book_new()
  const sheetName = isFis ? "Confronto_Fisico_x_Sist" : "Confronto_A501_x_G501"
  XLSX.utils.book_append_sheet(wb, ws, sheetName)

  const stamp = new Date().toISOString().slice(0, 10)
  const typeSlug = isFis ? "Fisico_vs_Sistema" : "A501_vs_G501"
  const safeFilter = filterLabel
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "tudo"

  XLSX.writeFile(wb, `confronto_g300_${typeSlug}_${safeFilter}_${stamp}.xlsx`)
  return true
}

/**
 * Exporta o Mapeamento Inteiro do G300 em .xlsx com 2 planilhas na mesma pasta de trabalho:
 * - Planilha 1 ("Mapeamento_Inteiro"): Todos os registros detalhados por posição/palete + TOTAL
 * - Planilha 2 ("Juntado_por_Codigo"): Consolidado agrupado por Código (SKU) comparando com A501 + TOTAL
 */
export async function exportG300MapeamentoCompletoToExcel(
  effectiveData: MapeamentoG300RawRow[]
): Promise<boolean> {
  const validItems = effectiveData.filter((item) => {
    if (item.is_empty) return false
    const sku = normalizeSku(item.produto ?? item.sku)
    const qty = toNumber(item.quantidade_total)
    return Boolean(sku) && sku !== "-" && sku !== "NAN" && qty > 0
  })

  if (validItems.length === 0) return false

  // Buscar saldos atuais do A501 no Supabase para comparação por código
  const a501Map = new Map<string, number>()
  try {
    const { data: a501Raw } = await supabase.from("A501").select("Produto, Quantidade")
    if (Array.isArray(a501Raw)) {
      a501Raw.forEach((row: { Produto?: unknown; Quantidade?: unknown }) => {
        const sku = normalizeSku(row.Produto)
        if (!sku) return
        a501Map.set(sku, (a501Map.get(sku) || 0) + toNumber(row.Quantidade))
      })
    }
  } catch {
    // Fallback silencioso caso offline
  }

  // Ordenar detalhado por Posição -> Nível -> Profundidade -> Código
  const sortedItems = [...validItems].sort((a, b) => {
    const posA = String(a.posicao || "S/P").trim()
    const posB = String(b.posicao || "S/P").trim()
    const posCmp = posA.localeCompare(posB, "pt-BR", { numeric: true })
    if (posCmp !== 0) return posCmp

    const nivCmp = toNumber(a.nivel) - toNumber(b.nivel)
    if (nivCmp !== 0) return nivCmp

    const profCmp = toNumber(a.profundidade) - toNumber(b.profundidade)
    if (profCmp !== 0) return profCmp

    return normalizeSku(a.produto ?? a.sku).localeCompare(
      normalizeSku(b.produto ?? b.sku),
      "pt-BR",
      { numeric: true }
    )
  })

  let totalQty = 0
  let totalPaletes = 0

  const detailRows: Record<string, string | number>[] = sortedItems.map((item) => {
    const pos = String(item.posicao || "S/P").trim() || "S/P"
    const sku = normalizeSku(item.produto ?? item.sku)
    const qty = toNumber(item.quantidade_total)
    const paletes = roundTwo(toNumber(item.paletes))

    totalQty += qty
    totalPaletes += paletes

    return {
      Posição: pos,
      "Local / Tipo": classifyPositionType(item),
      Nível:
        item.nivel !== null && item.nivel !== undefined && String(item.nivel).trim() !== ""
          ? String(item.nivel).trim()
          : "-",
      Profundidade:
        item.profundidade !== null &&
        item.profundidade !== undefined &&
        String(item.profundidade).trim() !== ""
          ? String(item.profundidade).trim()
          : "-",
      "ID Palete / MIX": String(item.id_palete || "-").trim() || "-",
      Código: sku,
      Descrição: String(item.descricao || "-").trim() || "-",
      Quantidade: qty,
      Paletes: paletes,
      Classificação: String(item.classificacao || "Normal").trim() || "Normal",
      "Status Posição": String(item.status || "Aberto").trim() || "Aberto",
      Observação: String(item.observacao || "-").trim() || "-",
    }
  })

  totalPaletes = roundTwo(totalPaletes)

  const detailTotalRow: Record<string, string | number> = {
    Posição: "TOTAL",
    "Local / Tipo": `${detailRows.length} registro(s)`,
    Nível: "-",
    Profundidade: "-",
    "ID Palete / MIX": "-",
    Código: "-",
    Descrição: "Soma geral do mapeamento",
    Quantidade: totalQty,
    Paletes: totalPaletes,
    Classificação: "-",
    "Status Posição": "-",
    Observação: "-",
  }

  const allDetailRows = [...detailRows, detailTotalRow]
  const detailHeaders = Object.keys(allDetailRows[0])
  const wsDetail = XLSX.utils.json_to_sheet(allDetailRows)
  wsDetail["!cols"] = computeColWidths(allDetailRows)
  const detailLastCol = XLSX.utils.encode_col(detailHeaders.length - 1)
  wsDetail["!autofilter"] = { ref: `A1:${detailLastCol}${detailRows.length + 1}` }
  applySubtotalToTotalRow(wsDetail, detailHeaders, detailRows.length, [
    { header: "Quantidade", visibleTotal: totalQty },
    { header: "Paletes", visibleTotal: totalPaletes },
  ])

  // ── Aba 2: Consolidado juntando por Código (com comparação A501) ──
  interface SkuAgg {
    sku: string
    descricao: string
    quantidadeTotal: number
    qtdPosicoes: number
    qtdChao: number
    paletes: number
    registros: number
    posQtyMap: Map<string, number>
  }

  const skuMap = new Map<string, SkuAgg>()

  sortedItems.forEach((item) => {
    const sku = normalizeSku(item.produto ?? item.sku)
    const pos = String(item.posicao || "S/P").trim() || "S/P"
    const qty = toNumber(item.quantidade_total)
    const paletes = toNumber(item.paletes)
    const isFloor = Boolean(item.is_unallocated_source) || isFloorPos(pos)
    const rawDesc = String(item.descricao || "").trim()

    let agg = skuMap.get(sku)
    if (!agg) {
      agg = {
        sku,
        descricao: rawDesc && rawDesc !== "-" ? rawDesc : "-",
        quantidadeTotal: 0,
        qtdPosicoes: 0,
        qtdChao: 0,
        paletes: 0,
        registros: 0,
        posQtyMap: new Map<string, number>(),
      }
      skuMap.set(sku, agg)
    } else if (agg.descricao === "-" && rawDesc && rawDesc !== "-") {
      agg.descricao = rawDesc
    }

    agg.quantidadeTotal += qty
    if (isFloor) {
      agg.qtdChao += qty
    } else {
      agg.qtdPosicoes += qty
    }
    agg.paletes += paletes
    agg.registros += 1
    agg.posQtyMap.set(pos, (agg.posQtyMap.get(pos) || 0) + qty)
  })

  const groupedList = Array.from(skuMap.values()).sort((a, b) =>
    a.sku.localeCompare(b.sku, "pt-BR", { numeric: true, sensitivity: "base" })
  )

  let sumPosicoes = 0
  let sumChao = 0
  let sumRegistros = 0
  let sumA501 = 0
  let sumDiferencaA501 = 0

  const skuSheetRows: Record<string, string | number>[] = groupedList.map((agg) => {
    sumPosicoes += agg.qtdPosicoes
    sumChao += agg.qtdChao
    sumRegistros += agg.registros

    const qtdA501 = a501Map.get(agg.sku) ?? 0
    const diferencaA501 = agg.quantidadeTotal - qtdA501
    sumA501 += qtdA501
    sumDiferencaA501 += diferencaA501

    const posList = Array.from(agg.posQtyMap.entries())
      .sort(([pa], [pb]) => pa.localeCompare(pb, "pt-BR", { numeric: true }))
      .map(([p, q]) => `${p} (${q})`)
      .join(", ")

    return {
      Código: agg.sku,
      Descrição: agg.descricao,
      "Quantidade Total": agg.quantidadeTotal,
      "Qtd. A501": qtdA501,
      "Diferença (Mapeado - A501)": diferencaA501,
      "Qtd. Posições": agg.qtdPosicoes,
      "Qtd. Chão / S/P": agg.qtdChao,
      "Total Paletes": roundTwo(agg.paletes),
      "Qtd. Registros": agg.registros,
      "Posições (Qtd)": posList,
    }
  })

  const skuTotalRow: Record<string, string | number> = {
    Código: "TOTAL",
    Descrição: `${skuSheetRows.length} código(s) distinto(s)`,
    "Quantidade Total": totalQty,
    "Qtd. A501": sumA501,
    "Diferença (Mapeado - A501)": sumDiferencaA501,
    "Qtd. Posições": sumPosicoes,
    "Qtd. Chão / S/P": sumChao,
    "Total Paletes": totalPaletes,
    "Qtd. Registros": sumRegistros,
    "Posições (Qtd)": "-",
  }

  const allSkuRows = [...skuSheetRows, skuTotalRow]
  const skuHeaders = Object.keys(allSkuRows[0])
  const wsSku = XLSX.utils.json_to_sheet(allSkuRows)
  wsSku["!cols"] = computeColWidths(allSkuRows)
  const skuLastCol = XLSX.utils.encode_col(skuHeaders.length - 1)
  wsSku["!autofilter"] = { ref: `A1:${skuLastCol}${skuSheetRows.length + 1}` }
  applySubtotalToTotalRow(wsSku, skuHeaders, skuSheetRows.length, [
    { header: "Quantidade Total", visibleTotal: totalQty },
    { header: "Qtd. A501", visibleTotal: sumA501 },
    { header: "Diferença (Mapeado - A501)", visibleTotal: sumDiferencaA501 },
    { header: "Qtd. Posições", visibleTotal: sumPosicoes },
    { header: "Qtd. Chão / S/P", visibleTotal: sumChao },
    { header: "Total Paletes", visibleTotal: totalPaletes },
    { header: "Qtd. Registros", visibleTotal: sumRegistros },
  ])

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, wsDetail, "Mapeamento_Inteiro")
  XLSX.utils.book_append_sheet(wb, wsSku, "Juntado_por_Codigo")

  const stamp = new Date().toLocaleDateString("pt-BR").replace(/\//g, "-")
  XLSX.writeFile(wb, `mapeamento_inteiro_g300_${stamp}.xlsx`)
  return true
}
