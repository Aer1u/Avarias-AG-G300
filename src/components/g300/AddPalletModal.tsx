import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, X, Box, Check, AlertCircle, Droplet } from 'lucide-react'
import { cn } from '@/lib/utils'
import { supabase } from '@/lib/supabase'
import { ClassificacaoPalete, CLASSIFICACAO_OPTIONS } from '@/lib/mapeamentoUtils'

export interface PalletItemForm {
  id: string;
  sku: string;
  qty: number | '';
  qtyWet: number | '';
  qtyTilted: number | '';
  descricao?: string;
  classificacao?: ClassificacaoPalete;
}

interface AddPalletModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (items: PalletItemForm[], generatedId: string) => void;
  availableStocks?: { produto: string; available: number; descricao?: string }[];
  nextId: string;
  destinationLevel: number | null;
  destinationDepth: number | null;
  selectedSlotsCount?: number;
  existingPalletId?: string | null;
  existingProductsCount?: number;
}

const normText = (s: string) =>
  String(s || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const normSkuCompact = (s: string) => normText(s).replace(/[\s\-_]/g, '');

let cachedG300DescBySku: Record<string, string> = {};
let cachedG300CatalogAt = 0;
const CATALOG_CACHE_TTL_MS = 60_000;

export function AddPalletModal(props: AddPalletModalProps) {
  if (!props.isOpen) return null;
  return <AddPalletModalContent {...props} />;
}

function AddPalletModalContent({
  onClose,
  onSave,
  availableStocks = [],
  nextId,
  destinationLevel,
  destinationDepth,
  selectedSlotsCount = 1,
  existingPalletId = null,
  existingProductsCount = 0
}: AddPalletModalProps) {
  const [items, setItems] = useState<PalletItemForm[]>(() => [
    { id: Date.now().toString(), sku: '', qty: '', qtyWet: '', qtyTilted: '', descricao: '', classificacao: '' }
  ]);
  const [currentTime] = useState<string>(() =>
    new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  );
  const [activeSearch, setActiveSearch] = useState<{ index: number; field: 'sku' | 'desc' } | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [descBySku, setDescBySku] = useState<Record<string, string>>(() => ({ ...cachedG300DescBySku }));
  const [dropdownRect, setDropdownRect] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  } | null>(null);

  const dropdownRefs = useRef<(HTMLDivElement | null)[]>([]);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const dropdownPortalRef = useRef<HTMLDivElement | null>(null);

  const slotsCount = selectedSlotsCount > 0 ? selectedSlotsCount : 1;

  useEffect(() => {
    let active = true;
    const now = Date.now();
    if (Object.keys(cachedG300DescBySku).length > 0 && now - cachedG300CatalogAt < CATALOG_CACHE_TTL_MS) {
      return;
    }
    void (async () => {
      try {
        const map: Record<string, string> = { ...cachedG300DescBySku };
        let from = 0;
        while (from < 50_000 && active) {
          const { data, error } = await supabase
            .from('base_codigos')
            .select('"Código", "Descrição"')
            .range(from, from + 999);
          if (error || !data || data.length === 0) break;
          let added = false;
          data.forEach((r: { Código?: string; codigo?: string; Descrição?: string; descricao?: string }) => {
            const c = normSkuCompact(String(r['Código'] || r.codigo || ''));
            const d = String(r['Descrição'] || r.descricao || '').trim();
            if (c && d && map[c] !== d) {
              map[c] = d;
              added = true;
            }
          });
          if (added && active) {
            setDescBySku({ ...map });
          }
          if (data.length < 1000) break;
          from += 1000;
        }
        if (Object.keys(map).length > 0) {
          cachedG300DescBySku = map;
          cachedG300CatalogAt = Date.now();
          if (active) setDescBySku({ ...map });
        }
      } catch {
        // ignore catalog enrichment error
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const updateDropdownPosition = useCallback(() => {
    if (!activeSearch) {
      setDropdownRect(null);
      return;
    }
    const el = inputRefs.current[`${activeSearch.index}-${activeSearch.field}`];
    if (!el) {
      setDropdownRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom;
    const spaceAbove = rect.top;
    const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
    const desiredW = Math.min(Math.max(rect.width * 1.45, 360), viewportW - 24);
    const clampedLeft = Math.max(12, Math.min(rect.left, viewportW - desiredW - 12));
    setDropdownRect({
      top: placeAbove ? rect.top - 4 : rect.bottom + 4,
      left: clampedLeft,
      width: desiredW,
      placeAbove,
    });
  }, [activeSearch]);

  useEffect(() => {
    if (!activeSearch) return;
    const rafId = window.requestAnimationFrame(updateDropdownPosition);
    const timerId = window.setTimeout(updateDropdownPosition, 160);
    window.addEventListener('scroll', updateDropdownPosition, true);
    window.addEventListener('resize', updateDropdownPosition);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.removeEventListener('resize', updateDropdownPosition);
    };
  }, [activeSearch, items.length, updateDropdownPosition]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const isInsideAny = dropdownRefs.current.some(ref => ref && ref.contains(target));
      const isInsidePortal = Boolean(dropdownPortalRef.current && dropdownPortalRef.current.contains(target));
      if (!isInsideAny && !isInsidePortal) setActiveSearch(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getStockDescription = (stock: { produto: string; descricao?: string }) => {
    const official = descBySku[normSkuCompact(stock.produto)];
    if (official) return official;
    const raw = String(stock.descricao || '').trim();
    if (!raw || raw.toUpperCase() === 'ITEM DO SISTEMA' || raw.toUpperCase() === 'ITEM MAPEADO') {
      return '';
    }
    return raw;
  };

  const getFilteredStocks = (query: string) => {
    const qNorm = normText(query);
    const qComp = normSkuCompact(query);
    if (!qNorm) return availableStocks.slice(0, 25);

    const tokens = qNorm.split(/\s+/).filter(Boolean);
    const exact: typeof availableStocks = [];
    const prefix: typeof availableStocks = [];
    const wordPrefix: typeof availableStocks = [];
    const partial: typeof availableStocks = [];

    for (const s of availableStocks) {
      const pNorm = normText(s.produto);
      const pComp = normSkuCompact(s.produto);
      const dNorm = normText(getStockDescription(s));
      if (pNorm === qNorm || dNorm === qNorm || (qComp && pComp === qComp)) {
        exact.push(s);
      } else if (pNorm.startsWith(qNorm) || (qComp && pComp.startsWith(qComp)) || dNorm.startsWith(qNorm)) {
        prefix.push(s);
      } else if (
        tokens.length > 0 &&
        dNorm.split(/\s+/).some((w) => w.startsWith(tokens[0])) &&
        tokens.every((t) => pNorm.includes(t) || dNorm.includes(t))
      ) {
        wordPrefix.push(s);
      } else if (
        (qComp && pComp.includes(qComp)) ||
        tokens.every((t) => pNorm.includes(t) || dNorm.includes(t))
      ) {
        partial.push(s);
      }
    }
    return [...exact, ...prefix, ...wordPrefix, ...partial].slice(0, 25);
  };

  // Filter valid lines
  const activeProductsCount = items.filter(i => i.sku.trim() !== '').length;
  // MIX é verdadeiro se a célula já possuir produtos (está agregando) ou se o modal contiver mais de 1 produto
  const isExistingSlotOccupied = Boolean(existingProductsCount && existingProductsCount > 0);
  const isMix = isExistingSlotOccupied || Boolean(existingPalletId) || activeProductsCount > 1;
  const targetMixId = existingPalletId || nextId;

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      { id: Date.now().toString(), sku: '', qty: '', qtyWet: '', qtyTilted: '', descricao: '', classificacao: '' }
    ]);
  };

  const handleRemoveItem = (id: string) => {
    setItems(prev => prev.filter(i => i.id !== id));
  };

  const handleChangeSku = (id: string, sku: string, descricao?: string) => {
    const exactStock = availableStocks.find(s => normSkuCompact(s.produto) === normSkuCompact(sku));
    const resolvedDesc = descricao ?? (exactStock ? getStockDescription(exactStock) : descBySku[normSkuCompact(sku)] || '');
    setItems(prev => prev.map(i => {
      if (i.id !== id) return i;
      const skuChanged = normSkuCompact(i.sku) !== normSkuCompact(sku);
      return {
        ...i,
        sku,
        descricao: !sku.trim() ? '' : resolvedDesc,
        qty: skuChanged ? '' : i.qty,
        qtyWet: skuChanged ? '' : i.qtyWet,
        qtyTilted: skuChanged ? '' : i.qtyTilted,
      };
    }));
  };

  const handleChangeDescription = (id: string, descText: string) => {
    const qNorm = normText(descText);
    const matching = qNorm ? getFilteredStocks(descText) : [];
    const exactMatch = qNorm ? matching.find(s => normText(getStockDescription(s)) === qNorm) : undefined;
    const autoMatch = exactMatch || (matching.length === 1 && descText.trim().length >= 2 ? matching[0] : undefined);

    setItems(prev => prev.map(i => {
      if (i.id !== id) return i;
      if (!qNorm) {
        return { ...i, descricao: descText, sku: '', qty: '', qtyWet: '', qtyTilted: '' };
      }
      if (autoMatch) {
        const skuChanged = normSkuCompact(i.sku) !== normSkuCompact(autoMatch.produto);
        return {
          ...i,
          descricao: descText,
          sku: autoMatch.produto,
          qty: skuChanged ? '' : i.qty,
          qtyWet: skuChanged ? '' : i.qtyWet,
          qtyTilted: skuChanged ? '' : i.qtyTilted,
        };
      }
      const curStock = i.sku ? availableStocks.find(s => normSkuCompact(s.produto) === normSkuCompact(i.sku)) : undefined;
      const curDescNorm = normText(i.sku ? getStockDescription(curStock || { produto: i.sku }) : '');
      const keepsSku = Boolean(curDescNorm && curDescNorm === qNorm);
      return {
        ...i,
        descricao: descText,
        sku: keepsSku ? i.sku : '',
        qty: keepsSku ? i.qty : '',
        qtyWet: keepsSku ? i.qtyWet : '',
        qtyTilted: keepsSku ? i.qtyTilted : '',
      };
    }));
  };

  const handleChangeClassificacao = (id: string, classificacao: ClassificacaoPalete) => {
    setItems(prev => prev.map(i => i.id === id ? { ...i, classificacao } : i));
  };

  const handleChangeQtyRaw = (id: string, field: 'qty' | 'qtyWet' | 'qtyTilted', val: string) => {
    const numVal = val === '' ? '' : Math.floor(Number(val));
    const item = items.find(i => i.id === id);
    if (!item) return;
    
    let sanitized: number | '' = typeof numVal === 'number' && isNaN(numVal) ? '' : numVal;
    
    const normSku = (s: string) => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');

    // Validation against floor stock (multiplied by slots count)
    if (field === 'qty' && typeof sanitized === 'number') {
        const stockInfo = availableStocks.find(s => normSku(s.produto) === normSku(item.sku));
        const totalAvailable = stockInfo ? stockInfo.available : 0; 
        const maxPerCell = Math.floor(totalAvailable / slotsCount);
        if (sanitized > maxPerCell) sanitized = maxPerCell;
        if (sanitized < 0) sanitized = 0;
    }

    // Validation for damages (cannot exceed total qty)
    if ((field === 'qtyWet' || field === 'qtyTilted') && typeof sanitized === 'number') {
        const total = typeof item.qty === 'number' ? item.qty : 0;
        if (sanitized > total) sanitized = total;
        if (sanitized < 0) sanitized = 0;
    }

    setItems(prev => prev.map(i => i.id === id ? { ...i, [field]: sanitized } : i));
  };

  const normSku = (s: string) => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');

  const handleSave = () => {
    const validItems = items.filter(i => {
        const stockInfo = availableStocks.find(s => normSku(s.produto) === normSku(i.sku));
        const totalReq = (typeof i.qty === 'number' ? i.qty : 0) * slotsCount;
        return i.sku.trim() !== '' && stockInfo && typeof i.qty === 'number' && i.qty > 0 && totalReq <= stockInfo.available;
    });
    if (validItems.length === 0) return;
    
    // Preserva o ID do palete existente se houver, ou usa targetMixId se for MIX, ou vazio se for mono novo
    const finalPalletId = isMix ? targetMixId : "";
    onSave(validItems, finalPalletId);
  };

  // Valid if there is at least 1 fully filled item AND its SKU exists in available stock AND totalReq <= available
  const hasAtLeastOneValid = items.some(i => {
    const stockInfo = availableStocks.find(s => normSku(s.produto) === normSku(i.sku));
    const totalReq = (typeof i.qty === 'number' ? i.qty : 0) * slotsCount;
    return i.sku.trim() !== '' && stockInfo && typeof i.qty === 'number' && i.qty > 0 && totalReq <= stockInfo.available;
  });
  
  return (
    <>
      <AnimatePresence>
        <div key="g300-add-pallet-overlay" className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={onClose}
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 16 }}
            onAnimationComplete={updateDropdownPosition}
            className="bg-white dark:bg-[#0d131f] w-full max-w-5xl rounded-2xl shadow-2xl flex flex-col relative z-10 border border-slate-200 dark:border-slate-800/80 max-h-[92vh] overflow-y-auto"
          >
          {/* ── Header ── */}
          <div className="flex items-center justify-between px-3 py-3 sm:px-5 sm:py-4 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/20 rounded-t-2xl">
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="h-7 w-7 sm:h-8 sm:w-8 rounded-lg bg-blue-100 dark:bg-blue-500/20 text-blue-600 flex items-center justify-center shrink-0">
                <Box size={14} className="sm:w-4 sm:h-4" strokeWidth={2.5} />
              </div>
              <div>
                <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white tracking-tight">
                  {existingPalletId
                    ? `Adicionar ao Palete Existente (${existingPalletId})`
                    : isExistingSlotOccupied
                    ? "Adicionar Produto (Novo MIX)"
                    : "Adicionar Palete"}
                </h2>
                <span className="text-[9px] sm:text-[10px] font-medium text-slate-400 flex flex-wrap items-center gap-1 sm:gap-2">
                  <span>Nível {destinationLevel} · Prof. {destinationDepth}</span>
                  {slotsCount > 1 && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded-full text-[8px] sm:text-[9px] uppercase tracking-wider">
                      Mapeando em {slotsCount} células
                    </span>
                  )}
                  {isMix && (
                    <span className="text-blue-500 font-semibold">
                      · MIX {targetMixId}
                      {existingProductsCount > 0 ? ` (${existingProductsCount} item(ns) no palete)` : ''}
                    </span>
                  )}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <span className="text-[9px] sm:text-[10px] font-mono text-slate-400 tabular-nums hidden sm:inline">{currentTime}</span>
              <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X size={16} />
              </button>
            </div>
          </div>

          {/* ── Table ── */}
          <div className="w-full overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[740px] sm:min-w-0 text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700/50">
                  <th className="text-left px-3 py-2.5 text-[10px] font-semibold text-slate-400 uppercase tracking-widest w-[18%]">Código</th>
                  <th className="text-left px-3 py-2.5 text-[10px] font-semibold text-slate-400 uppercase tracking-widest w-[26%]">Descrição</th>
                  <th className="text-center px-2 py-2.5 text-[10px] font-semibold text-slate-400 uppercase tracking-widest w-[8%]">Disp.</th>
                  <th className="text-center px-2 py-2.5 text-[10px] font-semibold text-slate-400 uppercase tracking-widest w-[11%]">Total</th>
                  <th className="text-center px-2 py-2.5 text-[10px] font-semibold text-blue-400 uppercase tracking-widest w-[11%]">
                    <span className="flex items-center justify-center gap-1"><Droplet size={9} />Molhado</span>
                  </th>
                  <th className="text-center px-2 py-2.5 text-[10px] font-semibold text-rose-400 uppercase tracking-widest w-[11%]">
                    <span className="flex items-center justify-center gap-1"><AlertCircle size={9} />Tombado</span>
                  </th>
                  <th className="text-center px-2 py-2.5 text-[10px] font-semibold text-amber-500 uppercase tracking-widest w-[12%]">Classif.</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => {
                  const stockInfo = availableStocks.find(s => normSkuCompact(s.produto) === normSkuCompact(item.sku));
                  const isMaxedOut = typeof item.qty === 'number' && stockInfo && item.qty >= stockInfo.available;
                  const isSkuActive = activeSearch?.index === index && activeSearch.field === 'sku';
                  const isDescActive = activeSearch?.index === index && activeSearch.field === 'desc';

                  return (
                    <tr
                      key={item.id}
                      ref={el => { dropdownRefs.current[index] = el as HTMLDivElement | null; }}
                      className="border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                    >

                      {/* CÓDIGO — searchable */}
                      <td className={cn("px-2.5 py-2 relative", isSkuActive ? "z-50" : "z-10")}>
                        <div className="relative">
                          <input
                            ref={el => { inputRefs.current[`${index}-sku`] = el; }}
                            type="text"
                            value={item.sku}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              handleChangeSku(item.id, val);
                              setActiveSearch({ index, field: 'sku' });
                              setSelectedIndex(0);
                            }}
                            onFocus={() => {
                              setActiveSearch({ index, field: 'sku' });
                              setSelectedIndex(0);
                            }}
                            onKeyDown={(e) => {
                              if (isSkuActive) {
                                const filtered = getFilteredStocks(item.sku);
                                if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  setSelectedIndex(p => (p + 1) % (filtered.length || 1));
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  setSelectedIndex(p => (p - 1 + (filtered.length || 1)) % (filtered.length || 1));
                                } else if (e.key === 'Enter' && filtered[selectedIndex]) {
                                  e.preventDefault();
                                  const picked = filtered[selectedIndex];
                                  handleChangeSku(item.id, picked.produto, getStockDescription(picked));
                                  setActiveSearch(null);
                                } else if (e.key === 'Escape') {
                                  setActiveSearch(null);
                                }
                              }
                            }}
                            placeholder="Buscar SKU..."
                            className={cn(
                             "w-full h-9 px-2.5 rounded-lg outline-none text-xs font-semibold font-mono transition-all border",
                              "bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700",
                              "text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500",
                              "focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15",
                              item.sku && !stockInfo ? "border-rose-400 bg-rose-50 dark:bg-rose-900/10 text-rose-600 dark:text-rose-400" :
                              item.sku && stockInfo ? "border-blue-400/60 dark:border-blue-500/50" : ""
                            )}
                          />
                        </div>
                      </td>

                      {/* DESCRIÇÃO — searchable com exibição de códigos possíveis */}
                      <td className={cn("px-2.5 py-2 relative", isDescActive ? "z-50" : "z-10")}>
                        <div className="relative">
                          <input
                            ref={el => { inputRefs.current[`${index}-desc`] = el; }}
                            type="text"
                            value={item.descricao || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              handleChangeDescription(item.id, val);
                              setActiveSearch({ index, field: 'desc' });
                              setSelectedIndex(0);
                            }}
                            onFocus={() => {
                              setActiveSearch({ index, field: 'desc' });
                              setSelectedIndex(0);
                            }}
                            onKeyDown={(e) => {
                              if (isDescActive) {
                                const filtered = getFilteredStocks(item.descricao || '');
                                if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  setSelectedIndex(p => (p + 1) % (filtered.length || 1));
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  setSelectedIndex(p => (p - 1 + (filtered.length || 1)) % (filtered.length || 1));
                                } else if (e.key === 'Enter' && filtered[selectedIndex]) {
                                  e.preventDefault();
                                  const picked = filtered[selectedIndex];
                                  handleChangeSku(item.id, picked.produto, getStockDescription(picked));
                                  setActiveSearch(null);
                                } else if (e.key === 'Escape') {
                                  setActiveSearch(null);
                                }
                              }
                            }}
                            placeholder="Buscar descrição..."
                            className={cn(
                              "w-full h-9 px-2.5 rounded-lg outline-none text-xs transition-all border",
                              "bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700",
                              "text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500",
                              "focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15",
                              !item.sku && item.descricao ? "border-amber-400/80" : ""
                            )}
                          />
                        </div>
                      </td>

                      {/* DISP. */}
                      <td className="px-2 py-2 text-center">
                        <div className="flex flex-col items-center">
                          <span className={cn(
                            "text-xs font-semibold tabular-nums",
                            !stockInfo ? "text-slate-300 dark:text-slate-700" :
                            stockInfo.available > 0 ? "text-slate-600 dark:text-slate-300" : "text-red-500"
                          )}>
                            {stockInfo ? stockInfo.available : '—'}
                          </span>
                          {slotsCount > 1 && stockInfo && stockInfo.available > 0 && (
                            <span className="text-[8px] font-bold text-emerald-600 dark:text-emerald-400">
                              (máx {Math.floor(stockInfo.available / slotsCount)}/célula)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* TOTAL */}
                      <td className="px-2 py-2">
                        <input type="number" disabled={!item.sku} value={item.qty}
                          onChange={(e) => handleChangeQtyRaw(item.id, 'qty', e.target.value)}
                          min={0} placeholder="0"
                          className={cn(
                            "w-full h-9 px-1 rounded-lg border outline-none text-sm font-semibold text-center transition-all",
                            "bg-white dark:bg-slate-800/80",
                            !item.sku ? "opacity-30 cursor-not-allowed border-slate-200 dark:border-slate-700" :
                            isMaxedOut ? "border-amber-400 text-amber-600 bg-amber-50/30" : "border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                          )}
                        />
                      </td>

                      {/* MOLHADO */}
                      <td className="px-2 py-2">
                        <input type="number" disabled={!item.sku || !item.qty} value={item.qtyWet}
                          onChange={(e) => handleChangeQtyRaw(item.id, 'qtyWet', e.target.value)}
                          min={0} placeholder="0"
                          className={cn(
                            "w-full h-9 px-1 rounded-lg border outline-none text-sm font-semibold text-center transition-all bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-600",
                            (!item.sku || !item.qty) ? "opacity-30 cursor-not-allowed" : "text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-500/40"
                          )}
                        />
                      </td>

                      {/* TOMBADO */}
                      <td className="px-2 py-2">
                        <input type="number" disabled={!item.sku || !item.qty} value={item.qtyTilted}
                          onChange={(e) => handleChangeQtyRaw(item.id, 'qtyTilted', e.target.value)}
                          min={0} placeholder="0"
                          className={cn(
                            "w-full h-9 px-1 rounded-lg border outline-none text-sm font-semibold text-center transition-all bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-600",
                            (!item.sku || !item.qty) ? "opacity-30 cursor-not-allowed" : "text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-500/40"
                          )}
                        />
                      </td>

                      {/* CLASSIFICAÇÃO POR LINHA */}
                      <td className="px-2 py-2">
                        <select
                          disabled={!item.sku}
                          value={item.classificacao || ''}
                          onChange={(e) => handleChangeClassificacao(item.id, e.target.value as ClassificacaoPalete)}
                          className={cn(
                            "w-full h-9 px-2 rounded-lg border outline-none text-[11px] font-semibold transition-all bg-white dark:bg-slate-800/80",
                            !item.sku ? "opacity-30 cursor-not-allowed border-slate-200 dark:border-slate-700" :
                            item.classificacao === 'Devolução'
                              ? "border-amber-500 text-amber-600 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20"
                              : "border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200"
                          )}
                        >
                          {CLASSIFICACAO_OPTIONS.map(opt => (
                            <option key={opt.value || 'empty'} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </td>

                      {/* REMOVE */}
                      <td className="px-2 py-2 text-center">
                        {items.length > 1 && (
                          <button onClick={() => handleRemoveItem(item.id)}
                            className="h-7 w-7 flex items-center justify-center rounded-lg text-slate-300 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-all mx-auto"
                          >
                            <X size={13} strokeWidth={3} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* ── Add Row Button ── */}
          <button onClick={handleAddItem}
            className="mx-5 my-3 h-9 flex items-center justify-center gap-2 border border-dashed border-slate-200 dark:border-slate-700 text-slate-400 font-bold text-xs uppercase tracking-widest rounded-xl hover:bg-blue-50 dark:hover:bg-blue-500/10 hover:border-blue-300 hover:text-blue-500 transition-all"
          >
            <Plus size={14} strokeWidth={3} /> + Produto (MIX)
          </button>

          {/* ── Footer ── */}
          <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
            <button onClick={onClose}
              className="px-5 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-all"
            >
              Cancelar
            </button>
            <button onClick={handleSave} disabled={!hasAtLeastOneValid}
              className={cn(
                "px-6 py-2 rounded-xl text-sm font-semibold text-white flex items-center gap-2 transition-all",
                hasAtLeastOneValid ? "bg-blue-600 hover:bg-blue-700 shadow-md shadow-blue-500/20" : "bg-slate-300 dark:bg-slate-700 text-slate-400 cursor-not-allowed"
              )}
            >
              Confirmar <Check size={15} strokeWidth={3} />
            </button>
          </div>
        </motion.div>
      </div>
      </AnimatePresence>

      {/* Portal do Dropdown de Sugestões fora de AnimatePresence (ReactPortal não passa em isValidElement) */}
      {typeof document !== 'undefined' &&
        activeSearch &&
        dropdownRect &&
        items[activeSearch.index] &&
        (() => {
          const activeItem = items[activeSearch.index];
          const queryTerm = activeSearch.field === 'desc' ? (activeItem.descricao || '') : activeItem.sku;
          const filtered = getFilteredStocks(queryTerm);
          return createPortal(
            <div
              ref={dropdownPortalRef}
              style={{
                position: 'fixed',
                left: dropdownRect.left,
                width: dropdownRect.width,
                ...(dropdownRect.placeAbove
                  ? { bottom: window.innerHeight - dropdownRect.top }
                  : { top: dropdownRect.top }),
                zIndex: 9999,
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden"
            >
              <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>
                  {activeSearch.field === 'desc' ? 'Possíveis Códigos' : 'Possíveis Resultados'} ({filtered.length})
                </span>
              </div>
              <div className="max-h-56 overflow-y-auto custom-scrollbar">
                {filtered.map((stock, idx) => {
                  const desc = getStockDescription(stock);
                  return (
                    <button
                      key={`${stock.produto}-${idx}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleChangeSku(activeItem.id, stock.produto, desc);
                        setActiveSearch(null);
                      }}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={cn(
                        "w-full px-3 py-2 flex items-center justify-between gap-2 text-left border-b border-slate-50 dark:border-slate-800 last:border-0 transition-colors cursor-pointer",
                        selectedIndex === idx ? "bg-blue-50 dark:bg-blue-500/15" : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      )}
                    >
                      <div className="min-w-0">
                        {activeSearch.field === 'desc' ? (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-semibold font-mono px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 shrink-0">
                              {stock.produto}
                            </span>
                            {desc && (
                              <span className="text-[11px] text-slate-700 dark:text-slate-200 truncate block">
                                {desc}
                              </span>
                            )}
                          </div>
                        ) : (
                          <>
                            <span className="text-xs font-semibold font-mono text-slate-900 dark:text-white block">
                              {stock.produto}
                            </span>
                            {desc && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block mt-0.5">
                                {desc}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <span className={cn(
                        "shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded",
                        stock.available > 0 ? "bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300" : "bg-red-100 text-red-600"
                      )}>
                        {stock.available} un
                      </span>
                    </button>
                  );
                })}
                {filtered.length === 0 && (
                  <div className="py-4 text-center text-[10px] font-medium text-slate-400 uppercase tracking-widest">
                    Nenhum produto encontrado
                  </div>
                )}
              </div>
            </div>,
            document.body
          );
        })()}
    </>
  )
}
