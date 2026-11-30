"use client"

import React, { useState, useEffect, useRef, useCallback } from "react"
import { createPortal } from "react-dom"
import { X, Plus, Box, Check, Trash2 } from "lucide-react"
import { motion, AnimatePresence } from "framer-motion"
import { MapeamentoConfig, MapeamentoItem } from "@/lib/mapeamentosStorage"
import { supabase } from "@/lib/supabase"
import { cn } from "@/lib/utils"

interface CatalogEntry {
  codigo: string
  descricao: string
}

let cachedGlobalCatalog: CatalogEntry[] = []
let cachedGlobalCatalogAt = 0
const CATALOG_CACHE_TTL_MS = 60_000

export interface PalletItemRow {
  id: string
  sku: string
  descricao: string
  qty: number | ""
  customValues: Record<string, unknown>
}

export interface AvailableStockEntry {
  sku: string
  descricao?: string
  available: number
}

export interface MapeamentoItemModalProps {
  isOpen: boolean
  onClose: () => void
  onSave: (items: MapeamentoItem[] | MapeamentoItem) => void | boolean | Promise<void | boolean>
  config: MapeamentoConfig
  posicao: string
  posicoesDisponiveis?: string[]
  nivelInicial: number
  profundidadeInicial: number
  itemParaEditar?: MapeamentoItem | null
  itensParaEditar?: MapeamentoItem[] | null
  batchCoords?: { lvl: number; prof: number }[] | null
  isOpenSpace?: boolean
  availableStocks?: AvailableStockEntry[]
  enforceStockLimit?: boolean
  levelLabel?: string
  depthLabel?: string
}

export function MapeamentoItemModal(props: MapeamentoItemModalProps) {
  if (!props.isOpen) return null
  const editSessionKey = `${props.posicao}|${props.nivelInicial}|${props.profundidadeInicial}|${props.itemParaEditar?.id || ""}|${(props.itensParaEditar || []).map((i) => i.id).join(",")}`
  return <MapeamentoItemModalContent key={editSessionKey} {...props} />
}

function MapeamentoItemModalContent({
  onClose,
  onSave,
  config,
  posicao,
  posicoesDisponiveis = [],
  nivelInicial,
  profundidadeInicial,
  itemParaEditar,
  itensParaEditar,
  batchCoords,
  isOpenSpace = false,
  availableStocks = [],
  enforceStockLimit = false,
  levelLabel,
  depthLabel,
}: MapeamentoItemModalProps) {
  const initialItemsToLoad =
    itensParaEditar && itensParaEditar.length > 0
      ? itensParaEditar
      : itemParaEditar
      ? [itemParaEditar]
      : null

  const [currentPosicao, setCurrentPosicao] = useState(
    initialItemsToLoad?.[0]?.posicao || posicao || posicoesDisponiveis[0] || ""
  )
  const [destinationLevel, setDestinationLevel] = useState<number>(
    initialItemsToLoad?.[0] ? (isOpenSpace ? 0 : Number(initialItemsToLoad[0].nivel) || 1) : nivelInicial
  )
  const [destinationDepth, setDestinationDepth] = useState<number>(
    initialItemsToLoad?.[0] ? (isOpenSpace ? 0 : Number(initialItemsToLoad[0].profundidade) || 1) : profundidadeInicial
  )

  const [items, setItems] = useState<PalletItemRow[]>(() => {
    if (initialItemsToLoad && initialItemsToLoad.length > 0) {
      return initialItemsToLoad.map((it) => {
        const skuStr = String(it.sku || "")
        const cached = cachedGlobalCatalog.find(
          (c) => c.codigo.trim().toUpperCase() === skuStr.trim().toUpperCase()
        )
        const fromStock = availableStocks.find(
          (s) => s.sku.trim().toUpperCase() === skuStr.trim().toUpperCase()
        )
        const fallbackDesc = String(it.descricao || "")
        const up = fallbackDesc.trim().toUpperCase()
        const resolvedDesc =
          cached?.descricao ||
          (fromStock?.descricao && fromStock.descricao.trim().toUpperCase() !== "ITEM MAPEADO" && fromStock.descricao.trim().toUpperCase() !== "ITEM DO SISTEMA"
            ? fromStock.descricao.trim()
            : "") ||
          (!up || up === "ITEM MAPEADO" || up === "ITEM DO SISTEMA" ? "" : fallbackDesc)
        return {
          id: it.id,
          sku: skuStr,
          descricao: resolvedDesc,
          qty: Number(it.quantidade) || 1,
          customValues: it.customValues || {},
        }
      })
    }
    return [{ id: "row_1", sku: "", descricao: "", qty: "", customValues: {} }]
  })

  // Busca na base_codigos (ou saldo disponível na origem quando enforceStockLimit=true)
  const [activeSearchField, setActiveSearchField] = useState<{ index: number; field: "sku" | "desc" } | null>(null)
  const [searchResults, setSearchResults] = useState<{ codigo: string; descricao: string; available?: number }[]>([])
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [isSearching, setIsSearching] = useState(false)
  const [validationError, setValidationError] = useState<string>("")
  const [dropdownRect, setDropdownRect] = useState<{
    top: number
    left: number
    width: number
    placeAbove: boolean
  } | null>(null)

  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([])
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const dropdownPortalRef = useRef<HTMLDivElement | null>(null)
  const catalogListRef = useRef<CatalogEntry[]>([])
  const catalogBySkuRef = useRef<Map<string, CatalogEntry>>(new Map())
  const catalogByDescRef = useRef<Map<string, CatalogEntry>>(new Map())
  const catalogLoadedRef = useRef(false)
  const searchSeqRef = useRef(0)
  const activeSearchFieldRef = useRef<{ index: number; field: "sku" | "desc" } | null>(null)
  const itemsRef = useRef<PalletItemRow[]>(items)

  useEffect(() => {
    activeSearchFieldRef.current = activeSearchField
  }, [activeSearchField])

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  const normCode = (s: string) =>
    String(s || "")
      .trim()
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")

  const normCompact = (s: string) => normCode(s).replace(/[\s\-_.]/g, "")

  const isPlaceholderDesc = (d: string) => {
    const up = d.trim().toUpperCase()
    return !up || up === "ITEM MAPEADO" || up === "ITEM DO SISTEMA"
  }

  const cacheCatalogEntries = (entries: CatalogEntry[]) => {
    entries.forEach((entry) => {
      const codigo = String(entry.codigo || "").trim().toUpperCase()
      const rawDesc = String(entry.descricao || "").trim()
      if (!codigo) return
      const skuKey = normCode(codigo)
      const compKey = normCompact(codigo)
      const existing = catalogBySkuRef.current.get(skuKey) || (compKey ? catalogBySkuRef.current.get(compKey) : undefined)
      const bestDesc = !isPlaceholderDesc(rawDesc) ? rawDesc : existing?.descricao || ""
      const normalizedEntry: CatalogEntry = { codigo, descricao: bestDesc }
      catalogBySkuRef.current.set(skuKey, normalizedEntry)
      if (compKey) {
        catalogBySkuRef.current.set(compKey, normalizedEntry)
      }
      if (bestDesc) {
        catalogByDescRef.current.set(normCode(bestDesc), normalizedEntry)
      }
      if (!existing) {
        catalogListRef.current.push(normalizedEntry)
      } else if (bestDesc && existing.descricao !== bestDesc) {
        existing.descricao = bestDesc
      }
    })
  }

  const findLocalCatalogMatches = (query: string, limit = 25, allowEmpty = false): CatalogEntry[] => {
    const qNorm = normCode(query)
    const qComp = normCompact(query)
    if (!qNorm) {
      return allowEmpty ? catalogListRef.current.slice(0, limit) : []
    }
    const tokens = qNorm.split(" ").filter(Boolean)
    const exactMatches: CatalogEntry[] = []
    const prefixMatches: CatalogEntry[] = []
    const wordPrefixMatches: CatalogEntry[] = []
    const partialMatches: CatalogEntry[] = []

    for (const entry of catalogListRef.current) {
      if (!entry.descricao && !entry.codigo) continue
      const cNorm = normCode(entry.codigo)
      const dNorm = normCode(entry.descricao)
      const cComp = normCompact(entry.codigo)
      if (dNorm === qNorm || cNorm === qNorm || (qComp && cComp === qComp)) {
        exactMatches.push(entry)
      } else if (dNorm.startsWith(qNorm) || cNorm.startsWith(qNorm) || (qComp && cComp.startsWith(qComp))) {
        prefixMatches.push(entry)
      } else if (
        tokens.length > 0 &&
        dNorm.split(/\s+/).some((w) => w.startsWith(tokens[0])) &&
        tokens.every((t) => dNorm.includes(t) || cNorm.includes(t))
      ) {
        wordPrefixMatches.push(entry)
      } else if (
        (qComp && cComp.includes(qComp)) ||
        tokens.every((t) => dNorm.includes(t) || cNorm.includes(t))
      ) {
        partialMatches.push(entry)
      }
    }
    return [...exactMatches, ...prefixMatches, ...wordPrefixMatches, ...partialMatches].slice(0, limit)
  }

  const getOfficialDescription = (sku: string, fallbackDesc?: string): string => {
    const key = normCode(sku)
    const compKey = normCompact(sku)
    if (!key) return fallbackDesc || ""
    const cached = catalogBySkuRef.current.get(key) || (compKey ? catalogBySkuRef.current.get(compKey) : undefined)
    if (cached?.descricao) return cached.descricao
    const fromStock = availableStocks.find(
      (s) => normCode(s.sku) === key || (compKey && normCompact(s.sku) === compKey)
    )
    if (fromStock?.descricao && !isPlaceholderDesc(fromStock.descricao)) {
      return fromStock.descricao.trim()
    }
    return fallbackDesc || ""
  }

  const filterOriginStocks = (query: string, limit = 25) => {
    const qNorm = normCode(query)
    const qComp = normCompact(query)
    if (!qNorm) {
      return availableStocks.slice(0, limit).map((s) => ({
        codigo: s.sku,
        descricao: getOfficialDescription(s.sku, s.descricao) || "Disponível no Chão",
        available: s.available,
      }))
    }
    const tokens = qNorm.split(" ").filter(Boolean)
    const exact: { codigo: string; descricao: string; available: number }[] = []
    const prefix: { codigo: string; descricao: string; available: number }[] = []
    const wordPrefix: { codigo: string; descricao: string; available: number }[] = []
    const partial: { codigo: string; descricao: string; available: number }[] = []

    for (const s of availableStocks) {
      const desc = getOfficialDescription(s.sku, s.descricao) || "Disponível no Chão"
      const cNorm = normCode(s.sku)
      const dNorm = normCode(desc)
      const cComp = normCompact(s.sku)
      const entry = { codigo: s.sku, descricao: desc, available: s.available }

      if (cNorm === qNorm || dNorm === qNorm || (qComp && cComp === qComp)) {
        exact.push(entry)
      } else if (cNorm.startsWith(qNorm) || dNorm.startsWith(qNorm) || (qComp && cComp.startsWith(qComp))) {
        prefix.push(entry)
      } else if (
        tokens.length > 0 &&
        dNorm.split(/\s+/).some((w) => w.startsWith(tokens[0])) &&
        tokens.every((t) => cNorm.includes(t) || dNorm.includes(t))
      ) {
        wordPrefix.push(entry)
      } else if (
        (qComp && cComp.includes(qComp)) ||
        tokens.every((t) => cNorm.includes(t) || dNorm.includes(t))
      ) {
        partial.push(entry)
      }
    }
    return [...exact, ...prefix, ...wordPrefix, ...partial].slice(0, limit)
  }

  const mergeSearchResults = (
    primary: { codigo: string; descricao: string; available?: number }[],
    secondary: { codigo: string; descricao: string; available?: number }[],
    limit = 25
  ) => {
    const seen = new Set<string>()
    const merged: { codigo: string; descricao: string; available?: number }[] = []
    for (const r of [...primary, ...secondary]) {
      const key = normCode(r.codigo)
      if (!key || seen.has(key)) continue
      seen.add(key)
      merged.push(r)
      if (merged.length >= limit) break
    }
    return merged
  }

  const itemsToLoad = initialItemsToLoad

  useEffect(() => {
    // Semeia cache com os SKUs do saldo disponível no Chão e catálogo global já carregado
    if (availableStocks.length > 0) {
      cacheCatalogEntries(
        availableStocks.map((s) => ({
          codigo: s.sku,
          descricao: s.descricao || "",
        }))
      )
    }
    if (cachedGlobalCatalog.length > 0) {
      cacheCatalogEntries(cachedGlobalCatalog)
      catalogLoadedRef.current = true
    }

    const refreshOpenDropdown = () => {
      const active = activeSearchFieldRef.current
      if (!active) return
      const row = itemsRef.current[active.index]
      if (!row) return
      const term = active.field === "desc" ? row.descricao || "" : row.sku || ""
      if (enforceStockLimit) {
        setSearchResults(filterOriginStocks(term, 25))
      } else {
        const matches = findLocalCatalogMatches(term, 25, !term.trim())
        if (matches.length > 0) {
          setSearchResults((prev) => mergeSearchResults(matches, prev, 25))
        }
      }
    }

    // Carrega e mantém cache completo da base_codigos para busca bidirecional instantânea (SKU <-> Descrição)
    let preloadActive = true
    void (async () => {
      try {
        const now = Date.now()
        let catalogEntries: CatalogEntry[] = []
        if (cachedGlobalCatalog.length > 0 && now - cachedGlobalCatalogAt < CATALOG_CACHE_TTL_MS) {
          catalogEntries = cachedGlobalCatalog
        } else {
          const collected: CatalogEntry[] = []
          let from = 0
          while (from < 50_000 && preloadActive) {
            const { data, error } = await supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .range(from, from + 999)
            if (error || !data || data.length === 0) break
            const pageEntries: CatalogEntry[] = []
            data.forEach((r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => {
              const codigo = String(r["Código"] || r.codigo || "").trim().toUpperCase()
              const descricao = String(r["Descrição"] || r.descricao || "").trim()
              if (codigo) {
                const entry = { codigo, descricao }
                collected.push(entry)
                pageEntries.push(entry)
              }
            })
            if (pageEntries.length > 0 && preloadActive) {
              cacheCatalogEntries(pageEntries)
              refreshOpenDropdown()
            }
            if (data.length < 1000) break
            from += 1000
          }
          if (collected.length > 0) {
            cachedGlobalCatalog = collected
            cachedGlobalCatalogAt = Date.now()
            catalogEntries = collected
          }
        }

        if (preloadActive && catalogEntries.length > 0) {
          cacheCatalogEntries(catalogEntries)
          catalogLoadedRef.current = true
          refreshOpenDropdown()
          setItems((prev) =>
            prev.map((row) => {
              const bySku = row.sku.trim() ? catalogBySkuRef.current.get(normCode(row.sku)) : undefined
              if (bySku?.descricao) {
                return { ...row, sku: bySku.codigo, descricao: bySku.descricao }
              }
              if (!row.sku.trim() && row.descricao.trim()) {
                const byDesc = catalogByDescRef.current.get(normCode(row.descricao))
                if (byDesc?.codigo) {
                  return { ...row, sku: byDesc.codigo, descricao: byDesc.descricao || row.descricao }
                }
              }
              return row
            })
          )
        }
      } catch {
        // ignore catalog preload errors
      }
    })()

    return () => {
      preloadActive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const updateDropdownPosition = useCallback(() => {
    if (!activeSearchField) {
      setDropdownRect(null)
      return
    }
    const key = `${activeSearchField.index}-${activeSearchField.field}`
    const el = inputRefs.current[key]
    if (!el) {
      setDropdownRect(null)
      return
    }
    const rect = el.getBoundingClientRect()
    const viewportH = window.innerHeight
    const viewportW = window.innerWidth
    const spaceBelow = viewportH - rect.bottom
    const spaceAbove = rect.top
    const placeAbove = spaceBelow < 250 && spaceAbove > spaceBelow
    const desiredW = Math.min(Math.max(rect.width * 1.35, 340), viewportW - 24)
    const clampedLeft = Math.max(12, Math.min(rect.left, viewportW - desiredW - 12))
    setDropdownRect({
      top: placeAbove ? rect.top - 6 : rect.bottom + 6,
      left: clampedLeft,
      width: desiredW,
      placeAbove,
    })
  }, [activeSearchField])

  useEffect(() => {
    if (!activeSearchField) return
    const rafId = window.requestAnimationFrame(updateDropdownPosition)
    const timerId = window.setTimeout(updateDropdownPosition, 160)
    window.addEventListener("scroll", updateDropdownPosition, true)
    window.addEventListener("resize", updateDropdownPosition)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(timerId)
      window.removeEventListener("scroll", updateDropdownPosition, true)
      window.removeEventListener("resize", updateDropdownPosition)
    }
  }, [activeSearchField, items.length, searchResults.length, updateDropdownPosition])

  // Fechar dropdown ao clicar fora
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      const isInsideRow = rowRefs.current.some(ref => ref && ref.contains(target))
      const isInsidePortal = Boolean(dropdownPortalRef.current && dropdownPortalRef.current.contains(target))
      if (!isInsideRow && !isInsidePortal) setActiveSearchField(null)
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  const handleAddItem = () => {
    setItems(prev => [
      ...prev,
      {
        id: Date.now().toString() + "_" + Math.random().toString(36).substring(2, 5),
        sku: "",
        descricao: "",
        qty: "",
        customValues: {},
      },
    ])
  }

  const handleRemoveItem = (id: string) => {
    if (items.length <= 1) return
    setItems(prev => prev.filter(i => i.id !== id))
  }

  const getAvailableForSku = (sku: string): number => {
    const target = normCode(sku)
    if (!target) return 0
    const stock = availableStocks.find((s) => normCode(s.sku) === target)
    const originAvail = stock ? stock.available : 0
    const editingOwnQty = (itemsToLoad || [])
      .filter((it) => normCode(it.sku) === target)
      .reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0)
    return originAvail + editingOwnQty
  }

  const sanitizeFilter = (val: string) => val.replace(/[,()%_]/g, " ").trim()

  const handleSearchSku = async (index: number, term: string, fromFocus = false) => {
    const upper = term.toUpperCase()
    const targetNorm = normCode(upper)
    setValidationError("")
    setHighlightedIndex(0)

    if (!fromFocus) {
      const exactOriginMatch = enforceStockLimit
        ? availableStocks.find((s) => normCode(s.sku) === targetNorm)
        : undefined
      const cachedMatch = catalogBySkuRef.current.get(targetNorm)
      const resolvedDesc =
        (exactOriginMatch ? getOfficialDescription(exactOriginMatch.sku, exactOriginMatch.descricao) : "") ||
        cachedMatch?.descricao ||
        ""

      setItems(prev =>
        prev.map((it, i) =>
          i === index
            ? {
                ...it,
                sku: upper,
                descricao: !targetNorm ? "" : resolvedDesc,
              }
            : it
        )
      )
    }

    if (enforceStockLimit) {
      const stockMatches = filterOriginStocks(upper, 20)
      setSearchResults(stockMatches)
      setActiveSearchField({ index, field: "sku" })
      return
    }

    // Resultados instantâneos do catálogo em memória conforme digita
    const localMatches = findLocalCatalogMatches(upper, 25, fromFocus && !upper.trim())
    if (!upper.trim()) {
      setSearchResults(localMatches)
      setActiveSearchField(fromFocus && localMatches.length > 0 ? { index, field: "sku" } : null)
      if (!fromFocus || localMatches.length > 0) return
    } else {
      setSearchResults(localMatches)
      setActiveSearchField({ index, field: "sku" })
    }

    if (catalogLoadedRef.current && localMatches.length >= 25) {
      return
    }

    const reqId = ++searchSeqRef.current
    try {
      setIsSearching(true)
      setActiveSearchField({ index, field: "sku" })
      const safeQ = sanitizeFilter(upper)
      const wildcardQ = safeQ.split(/\s+/).filter(Boolean).join("%")
      const [byCodeRes, byDescRes, exactRes] = await Promise.all([
        wildcardQ
          ? supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .ilike("Código", `%${wildcardQ}%`)
              .order("Código", { ascending: true })
              .limit(25)
          : supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .order("Código", { ascending: true })
              .limit(25),
        wildcardQ
          ? supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .ilike("Descrição", `%${wildcardQ}%`)
              .order("Código", { ascending: true })
              .limit(15)
          : Promise.resolve({ data: [], error: null }),
        upper.trim()
          ? supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .ilike("Código", upper.trim())
              .limit(1)
          : Promise.resolve({ data: [], error: null }),
      ])

      if (reqId !== searchSeqRef.current) return

      const rawRows = [
        ...(!byCodeRes.error && byCodeRes.data ? byCodeRes.data : []),
        ...(!byDescRes.error && byDescRes.data ? byDescRes.data : []),
      ]
      const listMapped = rawRows.map(
        (r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => ({
          codigo: String(r["Código"] || r.codigo || "").trim().toUpperCase(),
          descricao: String(r["Descrição"] || r.descricao || "").trim(),
        })
      )
      const exactMapped = (!exactRes.error && exactRes.data ? exactRes.data : []).map(
        (r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => ({
          codigo: String(r["Código"] || r.codigo || "").trim().toUpperCase(),
          descricao: String(r["Descrição"] || r.descricao || "").trim(),
        })
      )
      cacheCatalogEntries([...listMapped, ...exactMapped])
      const combined = mergeSearchResults(
        localMatches,
        [...exactMapped, ...listMapped],
        25
      )
      setSearchResults(combined)

      const exact =
        exactMapped.find((r) => normCode(r.codigo) === targetNorm) ||
        listMapped.find((r) => normCode(r.codigo) === targetNorm)
      if (exact && exact.descricao) {
        setItems((prev) =>
          prev.map((it, i) =>
            i === index && normCode(it.sku) === targetNorm
              ? { ...it, descricao: exact.descricao }
              : it
          )
        )
      }
    } catch (err) {
      console.warn("Erro ao buscar SKU:", err)
    } finally {
      if (reqId === searchSeqRef.current) setIsSearching(false)
    }
  }

  const handleSearchDescription = async (index: number, term: string, fromFocus = false) => {
    setValidationError("")
    setHighlightedIndex(0)
    const qDesc = normCode(term)
    const exactCached = qDesc ? catalogByDescRef.current.get(qDesc) : undefined

    if (!fromFocus) {
      setItems(prev =>
        prev.map((it, i) => {
          if (i !== index) return it
          if (!qDesc) {
            return { ...it, descricao: term, sku: "" }
          }
          if (exactCached && (!enforceStockLimit || availableStocks.some((s) => normCode(s.sku) === normCode(exactCached.codigo)))) {
            return { ...it, descricao: term, sku: exactCached.codigo }
          }
          const curOfficialDesc = getOfficialDescription(it.sku)
          const keepsExistingSku = Boolean(curOfficialDesc && normCode(curOfficialDesc) === qDesc)
          return {
            ...it,
            descricao: term,
            sku: keepsExistingSku ? it.sku : "",
          }
        })
      )
    }

    if (enforceStockLimit) {
      const stockMatches = filterOriginStocks(term, 25)
      setSearchResults(stockMatches)
      setActiveSearchField({ index, field: "desc" })

      if (!fromFocus && qDesc) {
        const exactStock = stockMatches.find((s) => normCode(s.descricao) === qDesc)
        const autoStock = exactStock || (stockMatches.length === 1 && term.trim().length >= 2 ? stockMatches[0] : null)
        if (autoStock) {
          setItems((prev) =>
            prev.map((it, i) =>
              i === index && normCode(it.descricao) === qDesc
                ? { ...it, sku: autoStock.codigo }
                : it
            )
          )
        }
      }
      return
    }

    // Busca instantânea no catálogo em memória conforme digita
    const localMatches = findLocalCatalogMatches(term, 25, fromFocus && !qDesc)
    if (!qDesc) {
      setSearchResults(localMatches)
      setActiveSearchField(fromFocus && localMatches.length > 0 ? { index, field: "desc" } : null)
      if (!fromFocus || localMatches.length > 0) return
    } else {
      setSearchResults(localMatches)
      setActiveSearchField({ index, field: "desc" })
      const exactLocal = localMatches.find((r) => normCode(r.descricao) === qDesc)
      const autoLocal = exactLocal || (catalogLoadedRef.current && localMatches.length === 1 && term.trim().length >= 2 ? localMatches[0] : null)
      if (autoLocal) {
        setItems((prev) =>
          prev.map((it, i) =>
            i === index && normCode(it.descricao) === qDesc
              ? { ...it, sku: autoLocal.codigo }
              : it
          )
        )
      }
      if (catalogLoadedRef.current && (exactLocal || localMatches.length >= 25)) {
        return
      }
    }

    if (qDesc && term.trim().length < 2 && localMatches.length > 0 && catalogLoadedRef.current) {
      return
    }

    const reqId = ++searchSeqRef.current
    try {
      setIsSearching(true)
      setActiveSearchField({ index, field: "desc" })
      const descPattern = sanitizeFilter(term)
      const wildcardDesc = descPattern.split(/\s+/).filter(Boolean).join("%")
      const [byDescRes, byCodeRes] = await Promise.all([
        wildcardDesc
          ? supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .ilike("Descrição", `%${wildcardDesc}%`)
              .order("Código", { ascending: true })
              .limit(25)
          : supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .order("Código", { ascending: true })
              .limit(25),
        wildcardDesc
          ? supabase
              .from("base_codigos")
              .select('"Código", "Descrição"')
              .ilike("Código", `%${wildcardDesc}%`)
              .order("Código", { ascending: true })
              .limit(15)
          : Promise.resolve({ data: [], error: null }),
      ])

      if (reqId !== searchSeqRef.current) return

      const combinedRaw = [
        ...(!byDescRes.error && byDescRes.data ? byDescRes.data : []),
        ...(!byCodeRes.error && byCodeRes.data ? byCodeRes.data : []),
      ]
      if (combinedRaw.length > 0) {
        const mapped = combinedRaw.map(
          (r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => ({
            codigo: String(r["Código"] || r.codigo || "").trim().toUpperCase(),
            descricao: String(r["Descrição"] || r.descricao || "").trim(),
          })
        )
        cacheCatalogEntries(mapped)
        const combined = mergeSearchResults(localMatches, mapped, 25)
        setSearchResults(combined)

        if (qDesc) {
          const exactDesc = combined.find((r) => normCode(r.descricao) === qDesc)
          const autoMatch = exactDesc || (combined.length === 1 ? combined[0] : null)
          if (autoMatch) {
            setItems((prev) =>
              prev.map((it, i) =>
                i === index && normCode(it.descricao) === qDesc
                  ? { ...it, sku: autoMatch.codigo }
                  : it
              )
            )
          }
        }
      } else {
        setSearchResults(localMatches)
      }
    } catch (err) {
      console.warn("Erro ao buscar descrição:", err)
    } finally {
      if (reqId === searchSeqRef.current) setIsSearching(false)
    }
  }

  const handleSelectSku = (index: number, item: { codigo: string; descricao: string }) => {
    setValidationError("")
    cacheCatalogEntries([item])
    setItems(prev =>
      prev.map((it, i) =>
        i === index
          ? { ...it, sku: item.codigo, descricao: item.descricao }
          : it
      )
    )
    setActiveSearchField(null)
    setSearchResults([])
    setHighlightedIndex(0)
  }

  const handleChangeQty = (index: number, val: string) => {
    setValidationError("")
    if (val === "") {
      setItems(prev => prev.map((it, i) => (i === index ? { ...it, qty: "" } : it)))
      return
    }
    const parsed = Math.floor(Number(val))
    const num = Number.isFinite(parsed) ? Math.max(1, parsed) : ""
    setItems(prev =>
      prev.map((it, i) => (i === index ? { ...it, qty: num } : it))
    )
  }

  const handleSave = async () => {
    setValidationError("")
    // Garante vínculo obrigatório SKU <-> Descrição antes de validar/salvar
    let normalizedItems = items.map((it) => {
      let sku = it.sku.trim().toUpperCase()
      let descricao = it.descricao.trim()
      if (!sku && descricao) {
        const qDesc = normCode(descricao)
        const byDesc = catalogByDescRef.current.get(qDesc)
        if (byDesc && (!enforceStockLimit || availableStocks.some((s) => normCode(s.sku) === normCode(byDesc.codigo)))) {
          sku = byDesc.codigo
          descricao = byDesc.descricao || descricao
        } else if (enforceStockLimit) {
          const tokens = qDesc.split(" ").filter(Boolean)
          const matches = availableStocks.filter((s) => {
            const dNorm = normCode(getOfficialDescription(s.sku, s.descricao))
            return dNorm === qDesc || (tokens.length > 0 && tokens.every((t) => dNorm.includes(t)))
          })
          if (matches.length === 1) {
            sku = matches[0].sku.trim().toUpperCase()
            descricao = getOfficialDescription(sku, matches[0].descricao) || descricao
          }
        } else {
          const localMatches = findLocalCatalogMatches(descricao, 3)
          const exactLocal = localMatches.find((m) => normCode(m.descricao) === qDesc)
          const chosen = exactLocal || (localMatches.length === 1 ? localMatches[0] : null)
          if (chosen?.codigo) {
            sku = chosen.codigo
            descricao = chosen.descricao || descricao
          }
        }
      }
      return { ...it, sku, descricao }
    })

    // Caso o usuário tenha digitado/colado uma descrição e clicado em salvar antes do autocomplete concluir
    if (!enforceStockLimit) {
      const pendingDescRows = normalizedItems.filter((it) => !it.sku && it.descricao.trim())
      if (pendingDescRows.length > 0) {
        const resolvedMap = new Map<string, { codigo: string; descricao: string }>()
        await Promise.all(
          pendingDescRows.map(async (row) => {
            const descTrim = row.descricao.trim()
            try {
              const { data } = await supabase
                .from("base_codigos")
                .select('"Código", "Descrição"')
                .ilike("Descrição", `%${descTrim}%`)
                .limit(5)
              const mapped = (data || []).map(
                (r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => ({
                  codigo: String(r["Código"] || r.codigo || "").trim().toUpperCase(),
                  descricao: String(r["Descrição"] || r.descricao || "").trim(),
                })
              )
              cacheCatalogEntries(mapped)
              const exact = mapped.find((m) => normCode(m.descricao) === normCode(descTrim))
              const chosen = exact || (mapped.length === 1 ? mapped[0] : null)
              if (chosen?.codigo) {
                resolvedMap.set(row.id, chosen)
              }
            } catch {
              // ignore lookup failure
            }
          })
        )
        if (resolvedMap.size > 0) {
          normalizedItems = normalizedItems.map((it) => {
            const resolved = resolvedMap.get(it.id)
            return resolved ? { ...it, sku: resolved.codigo, descricao: resolved.descricao } : it
          })
        }
      }
    }

    // Busca descrições oficiais faltantes na base_codigos antes de validar o vínculo obrigatório
    const skusMissingDesc = normalizedItems
      .filter((i) => i.sku !== "")
      .map((i) => i.sku)
      .filter((sku) => !getOfficialDescription(sku))
    if (skusMissingDesc.length > 0) {
      try {
        const { data } = await supabase
          .from("base_codigos")
          .select('"Código", "Descrição"')
          .in("Código", Array.from(new Set(skusMissingDesc)))
        if (data && data.length > 0) {
          cacheCatalogEntries(
            data.map((r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => ({
              codigo: String(r["Código"] || r.codigo || "").trim().toUpperCase(),
              descricao: String(r["Descrição"] || r.descricao || "").trim(),
            }))
          )
        }
      } catch {
        // fallback gracioso
      }
    }

    // Atualiza visualização da tabela com os vínculos resolvidos
    setItems(
      normalizedItems.map((it) => {
        const off = it.sku ? getOfficialDescription(it.sku, it.descricao) : it.descricao
        return { ...it, descricao: off }
      })
    )

    // Proíbe expressamente salvar Descrição sem Código OU Código sem Descrição
    const rowDescWithoutSku = normalizedItems.find((i) => i.descricao.trim() !== "" && i.sku === "")
    if (rowDescWithoutSku) {
      setValidationError(
        `A descrição "${rowDescWithoutSku.descricao}" não possui Código SKU vinculado. Selecione o produto na lista para puxar o código equivalente.`
      )
      return
    }

    const rowSkuWithoutDesc = normalizedItems.find((i) => {
      if (!i.sku) return false
      const officialDesc = getOfficialDescription(i.sku, i.descricao)
      return !officialDesc || officialDesc.trim().toUpperCase() === "ITEM MAPEADO"
    })
    if (rowSkuWithoutDesc) {
      setValidationError(
        `O código SKU "${rowSkuWithoutDesc.sku}" não possui descrição oficial vinculada na base de códigos. Selecione um produto válido.`
      )
      return
    }

    const rowWithMissingQty = normalizedItems.find(
      (i) => i.sku !== "" && (typeof i.qty !== "number" || !Number.isFinite(i.qty) || i.qty <= 0)
    )
    if (rowWithMissingQty) {
      setValidationError(
        `Informe uma quantidade maior que zero para o produto ${rowWithMissingQty.sku}.`
      )
      return
    }

    const validItems = normalizedItems.filter(
      i => i.sku !== "" && typeof i.qty === "number" && Number.isFinite(i.qty) && i.qty > 0
    )
    if (validItems.length === 0) {
      setValidationError("Preencha ao menos um código, descrição e quantidade válida.")
      return
    }

    const isBatch = !itemsToLoad && batchCoords && batchCoords.length > 1
    const targets = isBatch ? batchCoords : [{ lvl: destinationLevel, prof: destinationDepth }]

    if (enforceStockLimit) {
      const requestedBySku = new Map<string, number>()
      validItems.forEach((it) => {
        const k = normCode(it.sku)
        requestedBySku.set(k, (requestedBySku.get(k) || 0) + Number(it.qty) * targets.length)
      })
      for (const [skuKey, reqQty] of requestedBySku.entries()) {
        const avail = getAvailableForSku(skuKey)
        if (avail <= 0) {
          setValidationError(
            `O SKU ${skuKey} não possui saldo disponível no Chão (Origem). Este canal está vinculado a um sistema de saldo e só permite adicionar saldos disponíveis no Chão.`
          )
          return
        }
        if (reqQty > avail) {
          setValidationError(
            `Saldo insuficiente no Chão (Origem) para ${skuKey}. Disponível no Chão: ${avail} un. · Solicitado: ${reqQty} un.`
          )
          return
        }
      }
    }

    const isMix = validItems.length > 1
    const isEditingSingleSubItem = Boolean(
      itemParaEditar && !(itensParaEditar && itensParaEditar.length > 0)
    )
    const existingPalletId = itemsToLoad?.find(it => it.idPalete)?.idPalete
    const now = new Date().toISOString()

    const mapeamentoItemsToSave: MapeamentoItem[] = []

    targets.forEach((tgt) => {
      const cellPalletId = isMix
        ? (isBatch || !existingPalletId
            ? "MIX-" + Math.random().toString(36).substring(2, 6).toUpperCase()
            : existingPalletId)
        : isEditingSingleSubItem
        ? itemParaEditar?.idPalete
        : isOpenSpace && existingPalletId
        ? existingPalletId
        : undefined

      validItems.forEach((item, itemIdx) => {
        const isExistingDbItem = itemsToLoad?.some(orig => orig.id === item.id)
        const finalId = isExistingDbItem && !isBatch
          ? item.id
          : "item_" + Date.now() + "_" + itemIdx + "_" + Math.random().toString(36).substring(2, 7)

        const officialDesc = getOfficialDescription(item.sku, item.descricao)

        mapeamentoItemsToSave.push({
          id: finalId,
          mapeamentoId: config.id,
          posicao: currentPosicao,
          nivel: tgt.lvl,
          profundidade: tgt.prof,
          sku: item.sku,
          descricao: officialDesc,
          quantidade: Math.max(1, Math.floor(Number(item.qty) || 1)),
          idPalete: cellPalletId,
          customValues: item.customValues || {},
          criadoEm: itemsToLoad?.find(orig => orig.id === item.id)?.criadoEm || now,
          atualizadoEm: now,
        })
      })
    })

    try {
      const saveResult = await onSave(mapeamentoItemsToSave)
      if (saveResult === false) {
        setValidationError("Não foi possível salvar os itens na posição. Verifique o saldo ou a posição selecionada.")
        return
      }
      onClose()
    } catch (err) {
      console.error("Erro ao confirmar salvamento do item:", err)
      setValidationError("Erro inesperado ao salvar o item na posição.")
    }
  }

  const isMix = items.filter(i => i.sku.trim() !== "").length > 1

  return (
    <>
      <AnimatePresence>
        <div key="mapeamento-item-modal-overlay" className="fixed inset-0 z-[260] flex items-center justify-center p-2 sm:p-4 bg-slate-950/85">
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 14 }}
            onAnimationComplete={updateDropdownPosition}
            className="bg-slate-900 border border-slate-800 w-full max-w-3xl rounded-3xl shadow-2xl flex flex-col relative z-10 max-h-[92vh] overflow-hidden"
          >
          {/* Header estilo G300 */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60 shrink-0">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
                <Box size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                    {itemsToLoad
                      ? "Editar Palete / Itens"
                      : batchCoords && batchCoords.length > 1
                      ? `Mapear em Lote (${batchCoords.length} Células)`
                      : "Adicionar Palete na Posição"}
                  </h2>
                  {isMix && (
                    <span className="text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 px-2 py-0.5 rounded-full uppercase">
                      Palete MIX
                    </span>
                  )}
                  {batchCoords && batchCoords.length > 1 && (
                    <span className="text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full uppercase">
                      Lote: {batchCoords.length} Células
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                  <span className="font-mono font-bold text-white bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                    {currentPosicao}
                  </span>
                  {isOpenSpace ? (
                    <>
                      <span>•</span>
                      <span>Armazenamento Aberto</span>
                    </>
                  ) : batchCoords && batchCoords.length > 1 ? (
                    <>
                      <span>•</span>
                      <span>Aplicando em {batchCoords.length} células selecionadas</span>
                    </>
                  ) : (
                    <>
                      <span>•</span>
                      <span>Nível {levelLabel ?? destinationLevel}</span>
                      <span>•</span>
                      <span>Profundidade {depthLabel ?? destinationDepth}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>

          {/* Corpo com Tabela de Produtos (estilo G300 AddPalletModal) */}
          <div className="p-6 flex-1 overflow-y-auto custom-scrollbar space-y-4">
            {enforceStockLimit && (
              <div
                className={cn(
                  "px-4 py-2.5 rounded-xl border text-xs font-medium",
                  availableStocks.length > 0
                    ? "bg-blue-950/50 border-blue-700/50 text-blue-200"
                    : "bg-amber-950/50 border-amber-700/50 text-amber-200"
                )}
              >
                {availableStocks.length > 0
                  ? `Canal vinculado ao sistema de saldo: somente os ${availableStocks.length} SKU(s) com saldo disponível no Chão podem ser adicionados.`
                  : itemsToLoad && itemsToLoad.length > 0
                  ? "Canal vinculado ao sistema de saldo: não há saldo adicional livre no Chão no momento (apenas manutenção/devolução dos itens já alocados)."
                  : "Canal vinculado ao sistema de saldo: não há nenhum saldo disponível no Chão no momento. Registre uma entrada ou devolva itens ao Chão antes de alocar."}
              </div>
            )}
            {validationError && (
              <div className="px-4 py-2.5 rounded-xl bg-rose-950/60 border border-rose-700/60 text-xs text-rose-200 font-medium">
                {validationError}
              </div>
            )}
            <div className="w-full overflow-visible border border-slate-800 rounded-2xl bg-slate-950/40">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-950/80 border-b border-slate-800 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    <th className="text-left px-4 py-3 w-[40%]">Código SKU</th>
                    <th className="text-left px-4 py-3 w-[32%]">Descrição</th>
                    {enforceStockLimit && (
                      <th className="text-center px-2 py-3 w-[12%] text-amber-400">Disp. Chão</th>
                    )}
                    <th className="text-center px-3 py-3 w-[14%]">Quantidade</th>
                    <th className="w-10 px-2 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {items.map((item, index) => {
                    const isSkuActive =
                      activeSearchField?.index === index && activeSearchField.field === "sku"
                    const isDescActive =
                      activeSearchField?.index === index && activeSearchField.field === "desc"
                    const availForLine = enforceStockLimit ? getAvailableForSku(item.sku) : null

                    return (
                      <tr
                        key={item.id}
                        ref={el => {
                          rowRefs.current[index] = el
                        }}
                        className="hover:bg-slate-800/20 transition-colors"
                      >
                        {/* Campo de Código com Busca Autocomplete */}
                        <td className="px-3 py-2.5 relative">
                          <div className="relative">
                            <input
                              ref={el => {
                                inputRefs.current[`${index}-sku`] = el
                              }}
                              type="text"
                              value={item.sku}
                              onChange={e => handleSearchSku(index, e.target.value)}
                              onFocus={() => handleSearchSku(index, item.sku, true)}
                              onKeyDown={e => {
                                if (isSkuActive && searchResults.length > 0) {
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault()
                                    setHighlightedIndex(p => (p + 1) % searchResults.length)
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault()
                                    setHighlightedIndex(p => (p - 1 + searchResults.length) % searchResults.length)
                                  } else if (e.key === "Enter") {
                                    e.preventDefault()
                                    const chosen =
                                      searchResults[highlightedIndex] ||
                                      searchResults.find((r) => normCode(r.codigo) === normCode(item.sku)) ||
                                      searchResults[0]
                                    if (chosen) handleSelectSku(index, chosen)
                                  } else if (e.key === "Escape") {
                                    setActiveSearchField(null)
                                  }
                                } else if (e.key === "Escape" && isSkuActive) {
                                  setActiveSearchField(null)
                                }
                              }}
                              onBlur={() => {
                                const official = catalogBySkuRef.current.get(normCode(item.sku))
                                if (official?.descricao) {
                                  setItems(prev =>
                                    prev.map((it, i) =>
                                      i === index ? { ...it, sku: official.codigo, descricao: official.descricao } : it
                                    )
                                  )
                                }
                              }}
                              placeholder={
                                enforceStockLimit
                                  ? "Selecionar saldo do Chão..."
                                  : "Buscar SKU (ex: 100234)..."
                              }
                              className={cn(
                                "w-full h-9 px-3 rounded-xl border bg-slate-800/90 text-xs font-mono font-bold text-white placeholder-slate-500 focus:outline-none uppercase transition-colors",
                                !item.sku.trim() && item.descricao.trim()
                                  ? "border-amber-500/80 focus:border-amber-400"
                                  : "border-slate-700 focus:border-blue-500"
                              )}
                            />
                            {isSearching && isSkuActive && (
                              <div className="absolute right-3 top-2.5 text-blue-400 text-xs animate-pulse">
                                ...
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Descrição com Busca Reversa e Sincronização Obrigatória com SKU */}
                        <td className="px-3 py-2.5 relative">
                          <div className="relative">
                            <input
                              ref={el => {
                                inputRefs.current[`${index}-desc`] = el
                              }}
                              type="text"
                              value={item.descricao}
                              onChange={e => handleSearchDescription(index, e.target.value)}
                              onFocus={() => handleSearchDescription(index, item.descricao, true)}
                              onKeyDown={e => {
                                if (isDescActive && searchResults.length > 0) {
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault()
                                    setHighlightedIndex(p => (p + 1) % searchResults.length)
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault()
                                    setHighlightedIndex(p => (p - 1 + searchResults.length) % searchResults.length)
                                  } else if (e.key === "Enter") {
                                    e.preventDefault()
                                    const chosen =
                                      searchResults[highlightedIndex] ||
                                      searchResults.find((r) => normCode(r.descricao) === normCode(item.descricao)) ||
                                      searchResults[0]
                                    if (chosen) handleSelectSku(index, chosen)
                                  } else if (e.key === "Escape") {
                                    setActiveSearchField(null)
                                  }
                                } else if (e.key === "Escape" && isDescActive) {
                                  setActiveSearchField(null)
                                }
                              }}
                              onBlur={() => {
                                const officialDesc = getOfficialDescription(item.sku)
                                const officialObj = catalogBySkuRef.current.get(normCode(item.sku))
                                if (item.sku.trim() && officialDesc) {
                                  setItems(prev =>
                                    prev.map((it, i) =>
                                      i === index
                                        ? {
                                            ...it,
                                            sku: officialObj?.codigo || it.sku,
                                            descricao: officialDesc,
                                          }
                                        : it
                                    )
                                  )
                                  return
                                }
                                // Se digitou descrição exata ou única sem clicar no dropdown, vincula código automaticamente
                                if (!item.sku.trim() && item.descricao.trim()) {
                                  const qDesc = normCode(item.descricao)
                                  const byDesc = catalogByDescRef.current.get(qDesc)
                                  const fallbackMatches = !byDesc ? findLocalCatalogMatches(item.descricao, 2) : []
                                  const matched =
                                    byDesc ||
                                    (fallbackMatches.length === 1 && normCode(fallbackMatches[0].descricao) === qDesc
                                      ? fallbackMatches[0]
                                      : fallbackMatches.length === 1 && item.descricao.trim().length >= 2
                                      ? fallbackMatches[0]
                                      : null)
                                  if (matched && (!enforceStockLimit || availableStocks.some((s) => normCode(s.sku) === normCode(matched.codigo)))) {
                                    setItems(prev =>
                                      prev.map((it, i) =>
                                        i === index
                                          ? {
                                              ...it,
                                              sku: matched.codigo,
                                              descricao: matched.descricao || it.descricao,
                                            }
                                          : it
                                      )
                                    )
                                  }
                                }
                              }}
                              placeholder="Descrição do produto..."
                              className={cn(
                                "w-full h-9 px-3 rounded-xl border bg-slate-800/60 text-xs text-slate-200 placeholder-slate-500 focus:outline-none transition-colors",
                                item.sku.trim() && !item.descricao.trim()
                                  ? "border-amber-500/80 focus:border-amber-400"
                                  : "border-slate-700 focus:border-blue-500"
                              )}
                            />
                            {isSearching && isDescActive && (
                              <div className="absolute right-3 top-2.5 text-blue-400 text-xs animate-pulse">
                                ...
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Disponível na Origem (Chão) */}
                        {enforceStockLimit && (
                          <td className="px-2 py-2.5 text-center">
                            <span
                              className={cn(
                                "inline-block px-2 py-1 rounded-lg font-mono text-xs font-bold border",
                                (availForLine || 0) > 0
                                  ? "bg-amber-950/60 border-amber-700/60 text-amber-300"
                                  : "bg-slate-800 border-slate-700 text-slate-500"
                              )}
                            >
                              {availForLine ?? 0}
                            </span>
                          </td>
                        )}

                        {/* Quantidade */}
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="number"
                            min={1}
                            max={enforceStockLimit && availForLine !== null ? availForLine : undefined}
                            value={item.qty}
                            onChange={e => handleChangeQty(index, e.target.value)}
                            placeholder="Qtd"
                            className="w-full h-9 px-2 rounded-xl border border-slate-700 bg-slate-800/90 text-xs font-bold text-center text-white focus:outline-none focus:border-blue-500"
                          />
                        </td>

                        {/* Excluir linha */}
                        <td className="px-2 py-2.5 text-center">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                              title="Remover linha"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Botão + Produto (MIX) estilo G300 */}
            {!itemParaEditar && (
              <button
                type="button"
                onClick={handleAddItem}
                className="w-full h-10 flex items-center justify-center gap-2 border border-dashed border-slate-700 hover:border-blue-500 text-slate-400 hover:text-blue-400 font-semibold text-xs uppercase rounded-xl transition-colors cursor-pointer"
              >
                <Plus size={15} /> + Adicionar Produto no Mesmo Palete (MIX)
              </button>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between shrink-0">
            <span className="text-xs text-slate-500">
              Total de itens: <strong className="text-slate-300">{items.length} produto(s)</strong>
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={handleSave}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white shadow-lg shadow-blue-500/20 transition-all cursor-pointer flex items-center gap-2"
              >
                <Check size={16} /> Confirmar e Mapear {batchCoords && batchCoords.length > 1 ? `(${batchCoords.length} Células)` : ""}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
      </AnimatePresence>

      {/* Portal do Dropdown de Sugestões fora de AnimatePresence (ReactPortal não passa em isValidElement) */}
      {typeof document !== "undefined" &&
        activeSearchField &&
        dropdownRect &&
        createPortal(
          <div
            ref={dropdownPortalRef}
            style={{
              position: "fixed",
              left: dropdownRect.left,
              width: dropdownRect.width,
              ...(dropdownRect.placeAbove
                ? { bottom: window.innerHeight - dropdownRect.top }
                : { top: dropdownRect.top }),
              zIndex: 9999,
            }}
            className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-3 py-1.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <span>
                {enforceStockLimit
                  ? "Saldo no Chão"
                  : activeSearchField.field === "desc"
                  ? "Possíveis Códigos"
                  : "Possíveis Resultados"}{" "}
                ({searchResults.length})
              </span>
              {isSearching && (
                <span className="text-blue-400 normal-case font-medium animate-pulse">
                  Buscando...
                </span>
              )}
            </div>
            {searchResults.length > 0 ? (
              <div className="p-1.5 max-h-60 overflow-y-auto custom-scrollbar divide-y divide-slate-800">
                {searchResults.map((res, sIdx) => (
                  <button
                    key={`${res.codigo}-${sIdx}`}
                    type="button"
                    onMouseDown={e => {
                      e.preventDefault()
                      handleSelectSku(activeSearchField.index, res)
                    }}
                    onMouseEnter={() => setHighlightedIndex(sIdx)}
                    className={cn(
                      "w-full p-2.5 rounded-xl cursor-pointer transition-colors flex items-center justify-between gap-2 text-left",
                      highlightedIndex === sIdx
                        ? "bg-blue-600/25 border border-blue-500/40"
                        : "hover:bg-blue-600/15 border border-transparent"
                    )}
                  >
                    <div className="min-w-0">
                      {activeSearchField.field === "desc" ? (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[11px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 shrink-0">
                              {res.codigo}
                            </span>
                            <p className="text-[11px] font-medium text-slate-100 truncate">
                              {res.descricao || "Sem descrição"}
                            </p>
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="font-mono font-bold text-xs text-blue-400">
                            {res.codigo}
                          </p>
                          <p className="text-[11px] text-slate-300 truncate mt-0.5">
                            {res.descricao || "Sem descrição"}
                          </p>
                        </>
                      )}
                    </div>
                    {res.available !== undefined && (
                      <span className="shrink-0 px-2 py-0.5 rounded-lg bg-emerald-950/80 border border-emerald-700/50 text-[10px] font-mono font-bold text-emerald-300">
                        Disp: {res.available}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ) : isSearching ? (
              <div className="p-4 text-[11px] text-blue-300 text-center">
                Buscando produtos na base...
              </div>
            ) : (
              <div className="p-4 text-[11px] text-amber-300 text-center">
                {enforceStockLimit
                  ? "Nenhum saldo disponível no Chão para este filtro."
                  : "Nenhum produto encontrado na base para esta digitação."}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
