"use client"

import React from "react"
import { Package, AlertCircle, Droplet, Lock, ArrowLeft, RefreshCw, Edit2, Trash2, Check, CheckSquare, Square, PlusSquare, XSquare, X, Layers } from "lucide-react"
import { motion, AnimatePresence, useMotionValue, useTransform } from "framer-motion"
import { cn } from "@/lib/utils"
import { supabase } from "@/lib/supabase"
import { AddPalletModal, PalletItemForm } from "./AddPalletModal"
import {
  ClassificacaoPalete,
  CLASSIFICACAO_OPTIONS,
  isDevolucao,
  normalizeClassificacao,
  normalizePalletId,
  recomputePalletCounts,
} from "@/lib/mapeamentoUtils"

interface Product {
  sku: string
  descricao: string
  nivel: string | number
  quantidade: number
  paletes: number
  profundidade: string | number
  qtd_por_palete: number
  qtd_tombada: number
  qtd_molhado: number
  id_palete?: string
  id?: number | string
  fracao_paletes?: number
  classificacao?: string
}

type LocalProduct = Product & { _original_nivel: string | number; _original_profundidade: string | number }

let nextGridTempId = 1;

interface DriveInGridProps {
  products: Product[]
  capacity: number
  levelCount: number
  isBlocked?: boolean
  observation?: string
  positionId?: string
  onEditSuccess?: () => void
  availableStocks?: { produto: string; available: number }[]
  mapeamentoData?: any[]
  pendingChanges: any[]
  setPendingChanges: React.Dispatch<React.SetStateAction<any[]>>
}

export function DriveInGrid({ 
  products, 
  capacity, 
  levelCount, 
  isBlocked, 
  observation, 
  positionId, 
  onEditSuccess,
  availableStocks = [],
  mapeamentoData = [],
  pendingChanges,
  setPendingChanges
}: DriveInGridProps) {
  const [selectedCoords, setSelectedCoords] = React.useState<{ lvl: number; d: number } | null>(null)
  const [draggingCoords, setDraggingCoords] = React.useState<{ lvl: number; d: number } | null>(null)
  const [isSubmitting, setIsSubmitting] = React.useState(false)
  
  // LocalProduct extends Product to track original coordinates for the swap/save logic
  const [localProducts, setLocalProducts] = React.useState<LocalProduct[]>(products.map(p => ({ ...p, _original_nivel: p.nivel, _original_profundidade: p.profundidade })))
  // Ref to block re-sync from parent when the update was triggered by an internal swap
  const isInternalSwap = React.useRef(false)
  // Ref to block the spurious onClick that fires after a drag-and-drop gesture ends
  const justDragged = React.useRef(false)

  React.useEffect(() => {
    // Skip sync if this render was caused by our own setPendingChanges (internal swap)
    if (isInternalSwap.current) {
      isInternalSwap.current = false
      return
    }
    setLocalProducts(products.map(p => ({ ...p, _original_nivel: p.nivel, _original_profundidade: p.profundidade })))
  }, [products])

  // Bulletproof cleanup: if dragging stops for any reason, thoroughly scrub out the DOM hover classes before paint
  React.useLayoutEffect(() => {
    if (!draggingCoords) {
      document.querySelectorAll('.drop-target-active').forEach(node => {
        node.classList.remove('drop-target-active')
      })
      document.body.classList.remove('grid-is-dragging')
    }
  }, [draggingCoords])
  
  // Edit State
  const [isEditModeActive, setIsEditModeActive] = React.useState(false)
  const [selectedGaps, setSelectedGaps] = React.useState<Set<string>>(new Set())
  const [isBatchMode, setIsBatchMode] = React.useState<boolean>(false)
  const isBatchAddActive = Boolean(isBatchMode || selectedGaps.size > 0)
  const [addingCoords, setAddingCoords] = React.useState<{ lvl: number; d: number } | null>(null)
  const [editingProduct, setEditingProduct] = React.useState<LocalProduct | null>(null)
  const [isSelectingProductToEdit, setIsSelectingProductToEdit] = React.useState(false)
  const [removeTargetModal, setRemoveTargetModal] = React.useState<{
    title: string;
    items: Product[];
    onConfirm: (targetPos: 'Chão' | 'Retrabalho') => void;
  } | null>(null)

  const executeMoveProductsToDestination = (items: Product[], targetPos: 'Chão' | 'Retrabalho') => {
    setIsSubmitting(true);
    try {
      const acao = targetPos === 'Retrabalho' ? 'ENVIAR_RETRABALHO' : 'MOVER_CHAO';
      const newDeleteChanges = items.map(p => ({
        id: p.id,
        type: 'DELETE',
        targetPosition: targetPos,
        payload: {
          id: p.id,
          'Código': p.sku,
          'Quantidade': p.quantidade,
          'Parte Tombada': p.qtd_tombada || 0,
          'Parte Molhada': p.qtd_molhado || 0,
          sku: p.sku,
          quantidade_total: p.quantidade,
          targetPosition: targetPos
        },
        audit: {
          acao: acao,
          sku: p.sku,
          posicao: positionId,
          nivel: p.nivel,
          profundidade: p.profundidade,
          quantidade: p.quantidade
        }
      }));

      setPendingChanges(prev => [...prev, ...newDeleteChanges]);
    } catch (err) {
      console.error("Move Destination Error:", err);
    } finally {
      setIsSubmitting(false);
      setRemoveTargetModal(null);
    }
  };

  const toggleGapSelection = (lvl: number, d: number) => {
    const key = `${lvl}-${d}`
    setSelectedGaps(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const selectAllGaps = () => {
    setSelectedGaps(prev => {
      if (prev.size === levels.length * depths.length) return new Set()
      const next = new Set<string>()
      levels.forEach(lvl => {
        depths.forEach(d => next.add(`${lvl}-${d}`))
      })
      return next
    })
  }

  // Local display hint only (may not reflect global state perfectly if not refreshed, but page.tsx syncs it)
  const maxPId = React.useMemo(() => {
    return mapeamentoData
      .map((row: any) => {
        const rawVal = row.id_palete || row['Id Palete']; // Fallback in case format varies
        if (!rawVal || typeof rawVal !== 'string') return 0;
        const val = rawVal.trim().toUpperCase();
        if (!val.startsWith('P.')) return 0;
        const num = parseInt(val.replace('P.', ''), 10);
        return isNaN(num) ? 0 : num;
      })
      .reduce((max, current) => Math.max(max, current), 0)
  }, [mapeamentoData])

  const nextPalletId = `P.${(maxPId + 1).toString().padStart(3, '0')}`

  // Fetch the true next pallet ID from Supabase to avoid conflicts
  const getNextPalletIdFromDB = async (): Promise<string> => {
    const { data, error } = await supabase
      .from('mapeamento')
      .select('Id Palete')
      .not('Id Palete', 'is', null)
      .order('Id Palete', { ascending: false })
      .limit(10); // Check last 10 just in case of formatting variations
    
    if (error || !data || data.length === 0) {
       return 'P.001';
    }
    
    const maxNum = data
      .map((row: any) => {
        const rawVal = row['Id Palete'];
        if (!rawVal || typeof rawVal !== 'string') return 0;
        const val = rawVal.trim().toUpperCase();
        if (!val.startsWith('P.')) return 0;
        const num = parseInt(val.replace('P.', ''), 10);
        return isNaN(num) ? 0 : num;
      })
      .reduce((max, n) => Math.max(max, n), 0);
    
    return `P.${(maxNum + 1).toString().padStart(3, '0')}`;
  }

  const handleModalSave = async (items: PalletItemForm[], generatedId: string) => {
    if (!addingCoords) return;
    
    setIsSubmitting(true)
    try {
      const targetKeys = selectedGaps.size > 0 && selectedGaps.has(`${addingCoords.lvl}-${addingCoords.d}`)
        ? Array.from(selectedGaps)
        : [`${addingCoords.lvl}-${addingCoords.d}`];

      const targetCount = targetKeys.length;

      // Validação estrita de saldo total necessário no Chão para cada SKU
      const requiredTotalPerSku: Record<string, number> = {};

      items.forEach(item => {
        if (item.sku && typeof item.qty === 'number' && item.qty > 0) {
          const sku = item.sku.trim().toUpperCase();
          const totalForThisItem = item.qty * targetCount;
          requiredTotalPerSku[sku] = (requiredTotalPerSku[sku] || 0) + totalForThisItem;
        }
      });

      const normSku = (s: string) => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');

      const floorStockErrors: string[] = [];
      for (const [sku, totalReq] of Object.entries(requiredTotalPerSku)) {
        const stockInfo = availableStocks.find(s => normSku(s.produto) === normSku(sku));
        const availableInFloor = stockInfo ? stockInfo.available : 0;

        if (totalReq > availableInFloor) {
          floorStockErrors.push(
            `• ${sku}: necessário ${totalReq} un (${targetCount} células × ${totalReq / targetCount} un/célula), mas há apenas ${availableInFloor} un disponíveis no Chão.`
          );
        }
      }

      if (floorStockErrors.length > 0) {
        alert(
          `⚠️ Impeditivo de Mapeamento — Saldo Insuficiente no Chão:\n\n` +
          floorStockErrors.join('\n') +
          `\n\nPor favor, reduza a quantidade por célula ou desfaça a seleção em lote.`
        );
        setIsSubmitting(false);
        return;
      }

      const batchMixId = targetKeys.length > 1 ? await getNextPalletIdFromDB() : null;
      let mixIdCounter = 0;

      const newPendingChanges: any[] = [];
      let index = 0;

      for (const key of targetKeys) {
        const [targetLvl, targetD] = key.split('-').map(Number);
        
        // Localiza produtos já existentes fisicamente nesta célula
        const existingInSlot = (grid[targetLvl]?.[targetD] || []).filter(
          p => p.sku && p.sku !== "Posição Vazia" && Number(p.quantidade) > 0
        );

        // Identifica IDs de palete já registrados nesta célula
        const existingIds = Array.from(
          new Set(
            existingInSlot
              .map(p => normalizePalletId(p.id_palete))
              .filter(Boolean)
          )
        );

        let finalId: string | null = null;

        if (existingIds.length > 0) {
          // 1. A célula JÁ possui um ID de palete (é MIX ou identificado)
          // O novo produto DEVE herdar esse mesmo ID para pertencer ao mesmo palete!
          finalId = existingIds[0];

          // Se a célula já possuía itens com IDs divergentes (ex: fragmentação prévia),
          // unifica todos os produtos deste slot para este mesmo finalId
          existingInSlot.forEach(ep => {
            if (ep.id && normalizePalletId(ep.id_palete) !== finalId) {
              newPendingChanges.push({
                id: ep.id,
                type: 'UPDATE',
                payload: {
                  id: ep.id,
                  'Posição': positionId,
                  'Código': ep.sku,
                  'Quantidade': ep.quantidade,
                  'Nível': targetLvl,
                  'Profundidade': targetD,
                  'Parte Tombada': ep.qtd_tombada || 0,
                  'Parte Molhada': ep.qtd_molhado || 0,
                  'Id Palete': finalId,
                  posicao: positionId,
                  produto: ep.sku,
                  quantidade_total: ep.quantidade,
                  nivel: targetLvl,
                  profundidade: targetD,
                  qtd_tombada: ep.qtd_tombada || 0,
                  qtd_molhado: ep.qtd_molhado || 0,
                  classificacao: ep.classificacao || null,
                  id_palete: finalId,
                  paletes: 0,
                  cod: ep.sku,
                  qtd: ep.quantidade,
                  nv: targetLvl,
                  pr: targetD
                },
                audit: {
                  acao: 'EDITAR',
                  sku: ep.sku,
                  posicao: positionId,
                  nivel: targetLvl,
                  profundidade: targetD,
                  quantidade: ep.quantidade,
                  id_palete: finalId,
                  detalhe: 'Unificação com ID do Palete MIX existente'
                }
              });
            }
          });
        } else if (existingInSlot.length > 0) {
          // 2. A célula já tem produto(s) mono sem ID de palete.
          // Com a adição de novos itens, este palete se torna MIX!
          // Geramos um novo ID MIX único e aplicamos tanto aos existentes quanto aos novos!
          const newMixId = (generatedId && generatedId.trim() !== "")
            ? generatedId
            : (batchMixId || await getNextPalletIdFromDB());
          finalId = newMixId;

          existingInSlot.forEach(ep => {
            if (ep.id) {
              newPendingChanges.push({
                id: ep.id,
                type: 'UPDATE',
                payload: {
                  id: ep.id,
                  'Posição': positionId,
                  'Código': ep.sku,
                  'Quantidade': ep.quantidade,
                  'Nível': targetLvl,
                  'Profundidade': targetD,
                  'Parte Tombada': ep.qtd_tombada || 0,
                  'Parte Molhada': ep.qtd_molhado || 0,
                  'Id Palete': newMixId,
                  posicao: positionId,
                  produto: ep.sku,
                  quantidade_total: ep.quantidade,
                  nivel: targetLvl,
                  profundidade: targetD,
                  qtd_tombada: ep.qtd_tombada || 0,
                  qtd_molhado: ep.qtd_molhado || 0,
                  classificacao: ep.classificacao || null,
                  id_palete: newMixId,
                  paletes: 1,
                  cod: ep.sku,
                  qtd: ep.quantidade,
                  nv: targetLvl,
                  pr: targetD
                },
                audit: {
                  acao: 'EDITAR',
                  sku: ep.sku,
                  posicao: positionId,
                  nivel: targetLvl,
                  profundidade: targetD,
                  quantidade: ep.quantidade,
                  id_palete: newMixId,
                  detalhe: 'Atribuição de ID MIX para itens existentes do slot'
                }
              });
            }
          });
        } else {
          // 3. Célula estava vazia
          const validItemsCount = items.filter(i => i.sku.trim() !== '' && Number(i.qty) > 0).length;
          if (validItemsCount > 1) {
            // MIX novo em célula vazia
            finalId = (generatedId && generatedId.trim() !== "")
              ? generatedId
              : (batchMixId || await getNextPalletIdFromDB());
          } else {
            // Mono em célula vazia: sem ID de palete (ou generatedId se explicitado)
            finalId = (generatedId && generatedId.trim() !== "") ? generatedId : null;
          }
        }

        items.forEach(item => {
          const tempId = `temp_${nextGridTempId++}`;
          const normClassif = normalizeClassificacao(item.classificacao);
          const changePayload = {
            id: tempId,
            'Posição': positionId,
            'Código': item.sku,
            'Quantidade': typeof item.qty === 'number' ? item.qty : 0,
            'Nível': targetLvl,
            'Profundidade': targetD,
            'Parte Tombada': typeof item.qtyTilted === 'number' ? item.qtyTilted : 0,
            'Parte Molhada': typeof item.qtyWet === 'number' ? item.qtyWet : 0,
            'Id Palete': finalId,
            // Sync with page.tsx reactive keys
            posicao: positionId,
            produto: item.sku,
            descricao: item.descricao || "Produto Adicionado",
            quantidade_total: typeof item.qty === 'number' ? item.qty : 0,
            nivel: targetLvl,
            profundidade: targetD,
            qtd_tombada: typeof item.qtyTilted === 'number' ? item.qtyTilted : 0,
            qtd_molhado: typeof item.qtyWet === 'number' ? item.qtyWet : 0,
            classificacao: normClassif || null,
            paletes: 1, // Recalculado pela Regra A em effectiveData e totalPallets
            // Aliases
            cod: item.sku,
            qtd: typeof item.qty === 'number' ? item.qty : 0,
            nv: targetLvl,
            pr: targetD
          };

          newPendingChanges.push({
            id: tempId,
            type: 'ADD',
            payload: changePayload,
            audit: {
              acao: 'ADICIONAR',
              sku: item.sku,
              posicao: positionId,
              nivel: targetLvl,
              profundidade: targetD,
              quantidade: item.qty,
              id_palete: finalId,
              classificacao: normClassif || null
            }
          });
        });
      }

      setPendingChanges(prev => [...prev, ...newPendingChanges]);
    } catch (err) {
      console.error("Error adding to pending changes:", err);
    } finally {
      setIsSubmitting(false)
      setAddingCoords(null)
      setSelectedGaps(new Set())
      setIsBatchMode(false)
    }
  }

  const handleBatchMoveToFloor = async () => {
    if (selectedGaps.size === 0) return;
    
    const itemsToMove: Product[] = [];
    selectedGaps.forEach(key => {
      const [lvl, d] = key.split('-').map(Number);
      if (grid[lvl] && grid[lvl][d]) {
        itemsToMove.push(...grid[lvl][d]);
      }
    });

    if (itemsToMove.length === 0) {
      setSelectedGaps(new Set());
      return;
    }

    setRemoveTargetModal({
      title: `Remover ${itemsToMove.length} item(ns) de ${selectedGaps.size} grade(s)`,
      items: itemsToMove,
      onConfirm: (targetPos) => {
        executeMoveProductsToDestination(itemsToMove, targetPos);
        setSelectedGaps(new Set());
      }
    });
  }


  // 1. Generate range of levels based on total height
  // If levelCount=4, we want [3, 2, 1, 0] to include floor and 3 shelves (labeled 4, 3, 2, 1)
  const levels = React.useMemo(() => Array.from({ length: levelCount }, (_, i) => i).sort((a, b) => b - a), [levelCount]);

  const { depths, maxDepth, grid } = React.useMemo(() => {
    // Calculate max depth
    const dataDepths = Array.from(new Set(localProducts.map(p => {
      const d = parseInt(String(p.profundidade).replace(/\D/g, ""))
      return isNaN(d) ? 0 : d
    }))).filter(d => d > 0)
    
    const calculatedMaxDepth = levelCount > 0 ? Math.ceil(capacity / levelCount) : 0
    const mDepth = Math.max(calculatedMaxDepth, ...dataDepths, 1)
    const dps = Array.from({ length: mDepth }, (_, i) => mDepth - i)

    // Distribution Logic
    const g: Record<number, Record<number, LocalProduct[]>> = {}
    levels.forEach(lvl => {
      g[lvl] = {}
      dps.forEach(d => { g[lvl][d] = [] })
    })

    // Group products by level
    levels.forEach(lvl => {
      const levelProducts = localProducts.filter(p => p.nivel === lvl)
      
      const remainingProducts: LocalProduct[] = []
      levelProducts.forEach(p => {
        const d = parseInt(String(p.profundidade).replace(/\D/g, ""))
        if (!isNaN(d) && d > 0 && d <= mDepth) {
          g[lvl][d].push(p)
        } else if (p.sku !== "Posição Vazia") {
          remainingProducts.push(p)
        }
      })

      const groupedById = new Map<string, LocalProduct[]>()
      const fractionals: LocalProduct[] = []
      const wholePallets: LocalProduct[] = []

      remainingProducts.forEach(p => {
        if (p.id_palete) {
          if (!groupedById.has(p.id_palete)) groupedById.set(p.id_palete, [])
          groupedById.get(p.id_palete)!.push(p)
        } else if (p.paletes > 0 && p.paletes < 0.99) {
          fractionals.push(p)
        } else {
          wholePallets.push(p)
        }
      })

      const finalGroups: LocalProduct[][] = Array.from(groupedById.values())
      
      let currentGroup: LocalProduct[] = []
      let currentSum = 0
      fractionals.forEach(p => {
        currentGroup.push(p)
        currentSum += p.paletes
        if (currentSum >= 0.95) {
          finalGroups.push(currentGroup)
          currentGroup = []
          currentSum = 0
        }
      })
      if (currentGroup.length > 0) finalGroups.push(currentGroup)
      wholePallets.forEach(p => finalGroups.push([p]))

      let currentDepth = 1
      finalGroups.forEach(group => {
        const totalPallets = group.reduce((sum, p) => sum + p.paletes, 0)
        let cellsNeeded = Math.max(1, Math.round(totalPallets))
        
        while (cellsNeeded > 0 && currentDepth <= mDepth) {
          if (g[lvl][currentDepth].length === 0) {
            g[lvl][currentDepth].push(...group)
            cellsNeeded--
          }
          currentDepth++
        }
      })
    })

    return { depths: dps, maxDepth: mDepth, grid: g }
  }, [localProducts, levels, capacity, levelCount]);

  const handleEditClick = (p: Product) => {
    setEditingProduct({ ...p, _original_nivel: p.nivel, _original_profundidade: p.profundidade })
    setIsEditModeActive(true)
  }

  React.useEffect(() => {
    const handleTriggerEdit = () => {
      setIsEditModeActive(prev => {
        if (prev) {
          setEditingProduct(null)
          setAddingCoords(null)
          setSelectedGaps(new Set())
          return false
        }
        return true
      })
    }

    window.addEventListener("trigger-drivein-edit", handleTriggerEdit)
    return () => window.removeEventListener("trigger-drivein-edit", handleTriggerEdit)
  }, [])

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingProduct) return
    
    setIsSubmitting(true)
    try {
      const rowIdToUpdate = editingProduct.id;
      if (!rowIdToUpdate) return;

      const newQty = Number(editingProduct.quantidade) || 0;
      const originalProduct = products.find(p => String(p.id) === String(editingProduct.id));
      const originalQty = originalProduct ? (Number(originalProduct.quantidade) || 0) : newQty;
      const diff = newQty - originalQty;

      const normSku = (s: string) => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');
      const floorStock = availableStocks.find(s => normSku(s.produto) === normSku(editingProduct.sku))?.available || 0;

      if (diff > floorStock) {
        alert(`⚠️ Impeditivo: Saldo insuficiente no Chão para aumentar a quantidade em ${diff} un. Saldo disponível no Chão para o SKU ${editingProduct.sku}: ${floorStock} un.`);
        setIsSubmitting(false);
        return;
      }

      const normClassif = normalizeClassificacao(editingProduct.classificacao);
      setPendingChanges(prev => [...prev, {
        id: rowIdToUpdate,
        type: 'UPDATE',
        payload: {
          id: rowIdToUpdate,
          'Quantidade': newQty,
          'Nível': parseFloat(String(editingProduct.nivel)),
          'Profundidade': editingProduct.profundidade,
          'Parte Tombada': parseFloat(String(editingProduct.qtd_tombada || 0)),
          'Parte Molhada': parseFloat(String(editingProduct.qtd_molhado || 0)),
          'Id Palete': editingProduct.id_palete,
          // Sync with page.tsx reactive keys
          sku: editingProduct.sku,
          quantidade_total: newQty,
          nivel: parseFloat(String(editingProduct.nivel)),
          profundidade: editingProduct.profundidade,
          qtd_tombada: parseFloat(String(editingProduct.qtd_tombada || 0)),
          qtd_molhado: parseFloat(String(editingProduct.qtd_molhado || 0)),
          classificacao: normClassif || null,
          nv: editingProduct.nivel,
          pr: editingProduct.profundidade
        },
        audit: {
          acao: 'EDITAR',
          sku: editingProduct.sku,
          posicao: positionId,
          nivel: editingProduct.nivel,
          profundidade: editingProduct.profundidade,
          quantidade: newQty,
          quantidade_anterior: originalQty,
          classificacao: normClassif || null
        }
      }]);

      setEditingProduct(null);
    } catch (err) {
      console.error("Error saving edit:", err);
    } finally {
      setIsSubmitting(false);
    }
  }


  // Unifica todos os produtos de uma célula sob um único ID de Palete MIX
  const handleUnifyCellPalletIds = async () => {
    if (!selectedCoords) return;
    const prods = (grid[selectedCoords.lvl]?.[selectedCoords.d] || []).filter(
      p => p.sku && p.sku !== "Posição Vazia" && Number(p.quantidade) > 0
    );
    if (prods.length <= 1) return;

    const existingId = prods.map(p => normalizePalletId(p.id_palete)).find(Boolean) || await getNextPalletIdFromDB();

    const updates: any[] = [];
    prods.forEach(p => {
      if (p.id && normalizePalletId(p.id_palete) !== existingId) {
        updates.push({
          id: p.id,
          type: 'UPDATE',
          payload: {
            id: p.id,
            'Posição': positionId,
            'Código': p.sku,
            'Quantidade': p.quantidade,
            'Nível': selectedCoords.lvl,
            'Profundidade': selectedCoords.d,
            'Parte Tombada': p.qtd_tombada || 0,
            'Parte Molhada': p.qtd_molhado || 0,
            'Id Palete': existingId,
            posicao: positionId,
            produto: p.sku,
            quantidade_total: p.quantidade,
            nivel: selectedCoords.lvl,
            profundidade: selectedCoords.d,
            qtd_tombada: p.qtd_tombada || 0,
            qtd_molhado: p.qtd_molhado || 0,
            classificacao: p.classificacao || null,
            id_palete: existingId,
            paletes: 0,
            cod: p.sku,
            qtd: p.quantidade,
            nv: selectedCoords.lvl,
            pr: selectedCoords.d
          },
          audit: {
            acao: 'EDITAR',
            sku: p.sku,
            posicao: positionId,
            nivel: selectedCoords.lvl,
            profundidade: selectedCoords.d,
            quantidade: p.quantidade,
            id_palete: existingId,
            detalhe: 'Unificação manual de IDs de Palete MIX'
          }
        });
      }
    });

    if (updates.length > 0) {
      setPendingChanges(prev => [...prev, ...updates]);
    }
  };

  const handleMoveItemToFloor = async (product: Product) => {
    if (!product.id) {
       console.error('[Lixeira] Item sem ID:', product);
       alert("Erro: Este item não possui ID no banco de dados. Recarregue a página.");
       return;
    }

    setRemoveTargetModal({
      title: `Remover item ${product.sku} (qtd: ${product.quantidade})`,
      items: [product],
      onConfirm: (targetPos) => executeMoveProductsToDestination([product], targetPos)
    });
  };

  const handleMoveCellToFloor = async (prods: Product[]) => {
    if (prods.length === 0) return;
    const validProds = prods.filter(p => p.id);
    if (validProds.length === 0) {
      alert("Erro: Nenhum item desta célula possui ID válido no banco de dados.");
      return;
    }

    setRemoveTargetModal({
      title: `Esvaziar Célula: Remover ${validProds.length} item(ns)`,
      items: validProds,
      onConfirm: (targetPos) => executeMoveProductsToDestination(validProds, targetPos)
    });
  };


  const handleSwap = (source: { lvl: number; d: number }, target: { lvl: number; d: number }) => {
    if (source.lvl === target.lvl && source.d === target.d) return
    
    const sourceProducts = localProducts.filter(p => p.nivel === source.lvl && p.profundidade === source.d);
    const targetProducts = localProducts.filter(p => p.nivel === target.lvl && p.profundidade === target.d);

    if (sourceProducts.length === 0 && targetProducts.length === 0) return;

    // Visual Update
    const newProducts = [...localProducts].map(p => {
      if (p.nivel === source.lvl && p.profundidade === source.d) {
        return { ...p, nivel: target.lvl, profundidade: target.d }
      }
      if (p.nivel === target.lvl && p.profundidade === target.d) {
        return { ...p, nivel: source.lvl, profundidade: source.d }
      }
      return p
    })
    setLocalProducts(newProducts)

    // Stage Changes
    const newChanges: any[] = [];
    
    // Items moving to TARGET
    sourceProducts.forEach(p => {
      newChanges.push({
        id: p.id,
        type: 'UPDATE',
        payload: { 
          id: p.id, 
          'Nível': target.lvl, 
          'Profundidade': target.d, 
          nivel: target.lvl, 
          profundidade: target.d,
          nv: target.lvl, 
          pr: target.d 
        },
        audit: { acao: 'MOVER', sku: p.sku, posicao: positionId, nivel: target.lvl, profundidade: target.d, nivel_anterior: p.nivel, prof_anterior: p.profundidade, quantidade: p.quantidade }
      });
    });

    // Items moving back to SOURCE (if any)
    targetProducts.forEach(p => {
      newChanges.push({
        id: p.id,
        type: 'UPDATE',
        payload: { 
          id: p.id, 
          'Nível': source.lvl, 
          'Profundidade': source.d, 
          nivel: source.lvl, 
          profundidade: source.d,
          nv: source.lvl, 
          pr: source.d 
        },
        audit: { acao: 'MOVER', sku: p.sku, posicao: positionId, nivel: source.lvl, profundidade: source.d, nivel_anterior: p.nivel, prof_anterior: p.profundidade, quantidade: p.quantidade }
      });
    });

    // Mark as internal so the useEffect doesn't overwrite localProducts on the next render
    isInternalSwap.current = true

    // Use startTransition so the visual swap (setLocalProducts above) renders first
    // and the expensive parent re-render (effectiveData + stats) happens at lower priority
    React.startTransition(() => {
      // Smart consolidation: instead of stacking, merge into existing pending changes.
      // If the item returns to its DB-original position, the pending change is cancelled (removed).
      setPendingChanges(prev => {
        let next = [...prev];

        for (const change of newChanges) {
          const itemId = String(change.id);
          const existingIdx = next.findIndex(c => String(c.id) === itemId && c.type === 'UPDATE');

          const localItem = localProducts.find(p => String(p.id) === itemId);
          const origNivel = localItem?._original_nivel;
          const origProf = localItem?._original_profundidade;

          const newNivel = change.payload.nivel;
          const newProf = change.payload.profundidade;

          const isReturnToOrigin = (
            origNivel !== undefined &&
            origProf !== undefined &&
            String(newNivel) === String(origNivel) &&
            String(newProf) === String(origProf)
          );

          if (existingIdx !== -1) {
            if (isReturnToOrigin) {
              next.splice(existingIdx, 1);
            } else {
              next[existingIdx] = change;
            }
          } else {
            if (!isReturnToOrigin) {
              next.push(change);
            }
          }
        }

        return next;
      });
    });
  }

  if (isBlocked) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-slate-50/50 dark:bg-slate-800/10 rounded-[2.5rem] border border-dashed border-slate-200 dark:border-slate-700 dark:border-slate-800">
        <div className="h-16 w-16 rounded-full bg-slate-100 dark:bg-slate-800/80 dark:bg-slate-800 flex items-center justify-center text-slate-400 mb-4">
          <Lock size={32} />
        </div>
        <h3 className="text-lg font-semibold text-slate-800 dark:text-slate-200 uppercase tracking-widest">Drive Bloqueado</h3>
        <p className="text-xs font-normal text-slate-400 uppercase mt-2">{observation || "Sem observações"}</p>
      </div>
    )
  }

  const selectedCellProducts = selectedCoords ? grid[selectedCoords.lvl][selectedCoords.d] : []
  const selectedProduct = selectedCellProducts[0] || null

  // Aggregated Position Stats - Use localProducts with Regra A (ID + Profundidade + Nível)
  const { totalQty, totalPallets, uniqueSkus, isMixed } = React.useMemo(() => {
    const activeItems = localProducts.filter(p => p.sku !== "Posição Vazia" && (Number(p.quantidade) || 0) > 0)
    const tQty = activeItems.reduce((sum, p) => sum + (Number(p.quantidade) || 0), 0)
    const counted = recomputePalletCounts(
      activeItems.map(p => ({ ...p, posicao: positionId || "", produto: p.sku, quantidade_total: p.quantidade }))
    )
    const tPallets = counted.reduce((sum, p) => sum + (Number(p.paletes) || 0), 0)
    const uSkus = new Set(activeItems.map(p => p.sku)).size
    return {
      totalQty: tQty,
      totalPallets: tPallets,
      uniqueSkus: uSkus,
      isMixed: uSkus > 1
    }
  }, [localProducts, positionId])

  // Cell Specific Stats
  const { cellUniqueSkus, isCellMixed, cellTotalQty, selectedCellPalletsCount, selectedCellIdSummary } = React.useMemo(() => {
    const u = new Set(selectedCellProducts.map(p => p.sku)).size
    const q = selectedCellProducts.reduce((sum, p) => sum + p.quantidade, 0)
    const countedCell = recomputePalletCounts(
      selectedCellProducts.map(p => ({ ...p, posicao: positionId || "", produto: p.sku, quantidade_total: p.quantidade }))
    )
    const pCount = countedCell.reduce((sum, p) => sum + (Number(p.paletes) || 0), 0)
    const idGroups = new Map<string, number>()
    selectedCellProducts.forEach(p => {
      const idKey = normalizePalletId(p.id_palete) || "SEM ID"
      idGroups.set(idKey, (idGroups.get(idKey) || 0) + 1)
    })
    return {
      cellUniqueSkus: u,
      isCellMixed: u > 1,
      cellTotalQty: q,
      selectedCellPalletsCount: pCount,
      selectedCellIdSummary: Array.from(idGroups.entries())
    }
  }, [selectedCellProducts, positionId])

  return (
    <div className="w-full flex flex-col gap-4 relative">
      <style>{`
        .grid-is-dragging .add-pallete-btn {
          opacity: 0 !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
        .drop-target-active {
          transform: scale(1.08) !important;
          border-color: #3b82f6 !important;
          border-width: 3px !important;
          background-color: rgba(59, 130, 246, 0.15) !important;
          box-shadow: 0 0 20px rgba(59, 130, 246, 0.3) !important;
          z-index: 40 !important;
        }
      `}</style>

      <AnimatePresence>
        {isSubmitting && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-[100] bg-white/20 dark:bg-black/20 backdrop-blur-sm flex items-center justify-center rounded-[2.5rem]"
          >
            <div className="bg-white dark:bg-slate-900 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-800 rounded-2xl p-6 shadow-2xl flex flex-col items-center gap-4">
              <RefreshCw className="animate-spin text-blue-600" size={32} />
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-900 dark:text-white dark:text-white">Efetuando Troca...</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* ── BATCH ADD MODE TOGGLE HEADER ───────────────────────────────── */}
      {isEditModeActive && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 mb-2 bg-slate-100/90 dark:bg-slate-800/70 rounded-xl border border-slate-200/80 dark:border-slate-700/60 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsBatchMode(prev => {
                  const next = !prev
                  if (!next) setSelectedGaps(new Set())
                  return next
                })
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-sm",
                isBatchAddActive
                  ? "bg-amber-600 hover:bg-amber-500 text-white shadow-amber-600/30 ring-2 ring-amber-500/30"
                  : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700"
              )}
            >
              <PlusSquare size={14} />
              <span>{isBatchAddActive ? "Modo Adicionar em Lote (Ativado)" : "Ativar Adicionar em Lote"}</span>
            </button>
            {isBatchAddActive && (
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                {selectedGaps.size > 0
                  ? `${selectedGaps.size} célula(s) selecionada(s)`
                  : "Clique nas células para selecionar em lote (o '+' azul fica oculto)"}
              </span>
            )}
          </div>

          {isBatchAddActive && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const emptySlots: string[] = []
                  levels.forEach(lvl => {
                    depths.forEach(d => {
                      if ((grid[lvl]?.[d] || []).length === 0) {
                        emptySlots.push(`${lvl}-${d}`)
                      }
                    })
                  })
                  setSelectedGaps(new Set(emptySlots))
                }}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-200/70 dark:bg-slate-700/70 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
              >
                Selecionar Todas Vazias
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsBatchMode(false)
                  setSelectedGaps(new Set())
                }}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 transition-colors cursor-pointer"
              >
                Cancelar Lote
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Edit Bar intentionally removed to simplify workflow */}
      <div className="w-full flex flex-col lg:flex-row gap-2 md:gap-8 pb-1 md:pb-4 relative">
      {/* Grid Section */}
      <div className="flex-1 overflow-x-auto custom-scrollbar pt-2">
        <div className="flex flex-col items-center min-w-full p-4">
          <div className="relative inline-block">
            {/* Axis Labels Header Row (Levels Only) */}
            <div className="flex mb-4">
               <div className="w-8 md:w-14 shrink-0 pr-1 md:pr-4 text-right">
                  <span className="text-[9px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                    NÍVEL
                  </span>
               </div>
            </div>

            {/* Main Grid Area (Levels + Front Indicator) */}
            <div className="flex items-start">
              {/* Grid Rows: Levels */}
              <div className="space-y-1.5 md:space-y-4 mb-4 md:mb-8 pr-2 md:pr-4">
                {levels.map(lvl => {
                  const val = parseFloat(String(lvl))
                  const displayLvl = isNaN(val) ? lvl : Math.floor(val).toString()
                  
                  return (
                    <div key={`row-${lvl}`} className="flex items-center">
                      {/* Level Label (Y-Axis) */}
                       <div className="w-8 md:w-14 shrink-0 pr-1 md:pr-4 text-right">
                        <span className="text-[13px] font-semibold text-slate-900 dark:text-white dark:text-white uppercase tracking-tighter">
                          {displayLvl}
                        </span>
                      </div>

                      {/* Cells */}
                      <div className="flex gap-1.5 md:gap-4">
                        {depths.map(d => {
                          const cellProducts = grid[lvl][d]
                          const isEmpty = cellProducts.length === 0
                          const isSelected = selectedCoords?.lvl === lvl && selectedCoords?.d === d
                          const hasWet = cellProducts.some(p => p.qtd_molhado > 0)
                          const hasTilted = cellProducts.some(p => p.qtd_tombada > 0)
                          const hasDevolucao = cellProducts.some(p => isDevolucao(p))
                          const isMixedCell = new Set(cellProducts.map(p => p.sku)).size > 1
                          // Um slot de drive-in = 1 palete físico. IDs distintos na mesma célula
                          // são fragmentação de dados, não paletes separados.
                          // Detectamos fragmentação para exibir o aviso de unificação, mas NÃO
                          // contamos como "2 PTs" — seria informação incorreta.
                          const cellDistinctIds = !isEmpty
                            ? Array.from(new Set(cellProducts.map(p => normalizePalletId(p.id_palete)).filter(Boolean)))
                            : []
                          // Fragmentação = múltiplos IDs de palete distintos no mesmo slot
                          const cellHasFragmentedIds = cellDistinctIds.length > 1
                          // Para fins de exibição, 1 slot = 1 palete (MIX ou mono)
                          const cellCountedPallets = isEmpty ? 0 : 1
                          const sku = !isEmpty ? (isMixedCell ? `${cellProducts.length} Prods` : cellProducts[0].sku) : ""
                          const description = !isEmpty ? (isMixedCell ? "Múltiplos produtos neste palete" : cellProducts[0].descricao) : ""
                          const qty = !isEmpty ? Math.round(cellProducts.reduce((sum, p) => sum + p.quantidade, 0)) : 0
                          const isGridSelected = selectedGaps.has(`${lvl}-${d}`)
                          
                          return (
                            <div 
                              key={`cell-${lvl}-${d}`} 
                              data-grid-slot="true"
                              data-lvl={lvl}
                              data-d={d}
                              onClick={() => {
                                // Block the spurious click that fires immediately after a drag gesture
                                if (justDragged.current) return
                                if (isEditModeActive) {
                                  toggleGapSelection(lvl, d)
                                } else if (!isEmpty) {
                                  setSelectedCoords(isSelected ? null : { lvl, d })
                                }
                              }}
                              className={cn(
                                "w-16 h-16 sm:w-28 sm:h-28 md:w-28 md:h-28 rounded-lg md:rounded-xl border relative group flex items-center justify-center p-0.5 sm:p-2 text-center transition-all duration-200 cursor-pointer shrink-0",
                                isEmpty 
                                  ? "bg-slate-50 dark:bg-slate-900/50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 dark:border-slate-800"
                                  : "bg-white dark:bg-slate-900 dark:bg-slate-800 border-slate-200 dark:border-slate-700 dark:border-slate-700",
                                !draggingCoords && "hover:scale-[1.04]",
                                isSelected && "border-[3px] border-blue-600 dark:border-blue-500 z-20 scale-[1.02]",
                                isGridSelected && "border-orange-500 ring-4 ring-orange-500/10 bg-orange-50/5 dark:bg-orange-950/10 z-20",
                                (draggingCoords?.lvl === lvl && draggingCoords?.d === d) && "z-[60]"
                              )}
                            >
                              {/* Multi-Selection Indicator */}
                              {isEditModeActive && (
                                <div className="absolute top-2 right-2 z-30">
                                  {isGridSelected ? (
                                    <div className="bg-orange-500 text-white rounded-md p-0.5 shadow-sm">
                                      <Check size={12} strokeWidth={4} />
                                    </div>
                                  ) : (
                                    <div className="bg-white/50 dark:bg-slate-800/50 text-slate-300 dark:text-slate-600 rounded-md p-0.5 opacity-40 group-hover:opacity-100 transition-opacity">
                                      <Square size={12} />
                                    </div>
                                  )}
                                </div>
                              )}
                              {!isEmpty ? (
                                <motion.div 
                                  key={cellProducts.map(p => p.id).join('-')}
                                  drag={isEditModeActive}
                                  dragMomentum={false}
                                  dragElastic={0}
                                  onClick={(e) => {
                                    // In edit mode, prevent the drag-release click from bubbling
                                    // to the cell container and triggering toggleGapSelection
                                    if (isEditModeActive) e.stopPropagation()
                                  }}
                                  onDragStart={() => {
                                    justDragged.current = false
                                    document.body.classList.add('grid-is-dragging')
                                    setDraggingCoords({ lvl, d })
                                  }}
                                  onDrag={(e, info) => {
                                    if (!document.body.classList.contains('grid-is-dragging')) return;
                                    const clientX = 'clientX' in e ? (e as any).clientX : (e as any).touches?.[0]?.clientX || (e as any).changedTouches?.[0]?.clientX;
                                    const clientY = 'clientY' in e ? (e as any).clientY : (e as any).touches?.[0]?.clientY || (e as any).changedTouches?.[0]?.clientY;
                                    if (clientX && clientY) {
                                      const elements = document.elementsFromPoint(clientX, clientY);
                                      const cell = elements.find(el => el?.getAttribute?.('data-grid-slot') === "true");
                                      
                                      // Clear old styling directly
                                      document.querySelectorAll('.drop-target-active').forEach(node => {
                                        node.classList.remove('drop-target-active');
                                      });

                                      if (cell) {
                                        const targetLvl = Number(cell.getAttribute('data-lvl'));
                                        const targetD = Number(cell.getAttribute('data-d'));
                                        
                                        // Ignore hover trigger if it is the element's origin slot to avoid visual glitch inside its own box
                                        if (targetLvl !== lvl || targetD !== d) {
                                          cell.classList.add('drop-target-active');
                                        }
                                      }
                                    }
                                  }}
                                  onDragEnd={(e, info) => {
                                    // Block the next click event on ANY cell (fires within ~200ms after drag)
                                    justDragged.current = true
                                    setTimeout(() => { justDragged.current = false }, 300)

                                    document.body.classList.remove('grid-is-dragging')
                                    setDraggingCoords(null)
                                    
                                    // Clear drop styles
                                    document.querySelectorAll('.drop-target-active').forEach(node => {
                                      node.classList.remove('drop-target-active');
                                    });
                                    const clientX = 'clientX' in e ? (e as any).clientX : (e as any).touches?.[0]?.clientX || (e as any).changedTouches?.[0]?.clientX;
                                    const clientY = 'clientY' in e ? (e as any).clientY : (e as any).touches?.[0]?.clientY || (e as any).changedTouches?.[0]?.clientY;
                                    
                                    if (clientX && clientY) {
                                      // Get all elements under cursor at drop point
                                      const elements = document.elementsFromPoint(clientX, clientY);
                                      // Find the first element that is a valid grid slot
                                      const cell = elements.find(el => el?.getAttribute?.('data-grid-slot') === "true");
                                      
                                      if (cell) {
                                        const targetLvl = Number(cell.getAttribute('data-lvl'));
                                        const targetD = Number(cell.getAttribute('data-d'));
                                        // Ignore swap attempt if it dropped upon itself
                                        if (!isNaN(targetLvl) && !isNaN(targetD) && (targetLvl !== lvl || targetD !== d)) {
                                          handleSwap({ lvl, d }, { lvl: targetLvl, d: targetD });
                                        }
                                      }
                                    }
                                  }}
                                  whileDrag={{ 
                                    scale: 1.1, 
                                    zIndex: 100, 
                                    rotate: 2,
                                    boxShadow: "0 20px 40px rgba(0,0,0,0.2)",
                                    opacity: 0.9
                                  }}
                                  className={cn(
                                    "w-[94%] h-[94%] rounded-xl flex flex-col items-center justify-between overflow-hidden relative transition-colors touch-none shadow-md",
                                    isEditModeActive ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                                    "bg-[#1e293b] dark:bg-slate-800",
                                    hasWet 
                                      ? "shadow-[inset_0_0_20px_rgba(37,99,235,0.25)] border-[1.5px] border-blue-500/40" 
                                      : hasTilted
                                      ? "shadow-[inset_0_0_20px_rgba(220,38,38,0.25)] border-[1.5px] border-red-500/40"
                                      : hasDevolucao
                                      ? "shadow-[inset_0_0_20px_rgba(245,158,11,0.25)] border-[1.5px] border-amber-400/60"
                                      : isMixedCell
                                      ? "shadow-[inset_0_0_20px_rgba(217,119,6,0.25)] border-[1.5px] border-amber-500/40"
                                      : "shadow-[inset_0_1px_2px_rgba(255,255,255,0.1)] border-[1.5px] border-slate-700 hover:brightness-110"
                                  )}
                                >
                                  {/* Absolute Devolução Badge - Top Left */}
                                  {hasDevolucao && (
                                    <div className="absolute top-0.5 left-0.5 sm:top-1.5 sm:left-1.5 z-20">
                                      <div className="px-1 sm:px-1.5 h-3 sm:h-3.5 rounded-full bg-amber-500 flex items-center justify-center shadow-lg" title="Contém item classificado como Devolução">
                                        <span className="text-[6px] sm:text-[8px] font-bold text-slate-950 uppercase">DEV</span>
                                      </div>
                                    </div>
                                  )}

                                  {/* Absolute Status Icons - Top Right */}
                                  <div className="absolute top-0.5 right-0.5 sm:top-1.5 sm:right-1.5 flex gap-0.5 sm:gap-1 z-20">
                                      {/* Badge de fragmentação: aparece quando o slot tem IDs de palete divergentes (dado legado).
                                          Não significa "2 paletes físicos" — significa que os registros precisam ser unificados. */}
                                      {cellHasFragmentedIds && (
                                          <div
                                            className="px-1 sm:px-1.5 h-3 sm:h-3.5 rounded-full bg-amber-500 flex items-center justify-center shadow-lg"
                                            title={`IDs fragmentados nesta célula: ${cellDistinctIds.join(', ')} — Entre no modo edição e clique em "Unificar"`}
                                          >
                                              <span className="text-[6px] sm:text-[8px] font-bold text-white uppercase">⚠️ ID</span>
                                          </div>
                                      )}
                                      {hasWet && (
                                          <div className="h-3 w-3 sm:h-4 sm:w-4 rounded-full bg-blue-500 flex items-center justify-center shadow-lg">
                                              <Droplet size={8} className="text-white fill-white sm:w-2.5 sm:h-2.5" />
                                          </div>
                                      )}
                                      {hasTilted && (
                                          <div className="h-3 w-3 sm:h-4 sm:w-4 rounded-full bg-red-500 flex items-center justify-center shadow-lg">
                                              <AlertCircle size={8} className="text-white fill-white sm:w-2.5 sm:h-2.5" />
                                          </div>
                                      )}
                                      {isMixedCell && !hasWet && !hasTilted && (
                                          <div className="px-1 sm:px-1.5 h-3 sm:h-3.5 rounded-full bg-amber-500 flex items-center justify-center shadow-lg">
                                              <span className="text-[6px] sm:text-[8px] font-semibold text-white uppercase">Mix</span>
                                          </div>
                                      )}
                                  </div>

                                  {/* The 3D Box & Pallet Graphic */}
                                  <div className="flex-1 flex flex-col items-center justify-center w-full mt-0.5 sm:mt-2">
                                    <div className="relative group-hover:-translate-y-0.5 transition-transform duration-300 flex flex-col items-center">
                                      {/* Box */}
                                      <span className="text-sm sm:text-2xl md:text-[32px] drop-shadow-md inline-block relative z-10 leading-none">📦</span>
                                      {/* Subdued Pallet */}
                                      <div className="w-6 sm:w-11 h-[3px] sm:h-[5px] bg-[#8B5A2B] rounded-sm mx-auto flex justify-around items-end pt-[1px] sm:pt-[2px] relative z-0 -mt-[1px] sm:-mt-[2px] shadow-sm">
                                        <div className="w-[3px] sm:w-[5px] h-[2px] sm:h-[3px] bg-[#4A2E12] rounded-t-[1px]"></div>
                                        <div className="w-[3px] sm:w-[5px] h-[2px] sm:h-[3px] bg-[#4A2E12] rounded-t-[1px]"></div>
                                        <div className="w-[3px] sm:w-[5px] h-[2px] sm:h-[3px] bg-[#4A2E12] rounded-t-[1px]"></div>
                                      </div>
                                    </div>
                                  </div>

                                  {/* The Dark Information Pill */}
                                  <div className="w-[96%] sm:w-[88%] bg-[#0B1120] rounded sm:rounded-lg py-0.5 sm:py-1.5 flex flex-col items-center justify-center mb-0.5 sm:mb-1.5 border border-white/5 shadow-inner px-0.5">
                                    <span className="text-[8px] sm:text-[12px] leading-tight font-bold text-white tracking-tight sm:tracking-widest truncate max-w-full">{sku}</span>
                                    <span className="text-[7px] sm:text-[10px] leading-tight text-slate-400 font-medium whitespace-nowrap">{qty.toLocaleString('pt-BR')} un</span>
                                  </div>
                                </motion.div>
                               ) : (
                                <div className="flex flex-col items-center justify-center w-full h-full gap-1 opacity-40 group-hover:opacity-100 transition-opacity">
                                  {isEditModeActive && !isBatchAddActive ? (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setAddingCoords({ lvl, d })
                                      }}
                                      className="add-pallete-btn h-10 w-10 flex items-center justify-center bg-blue-600 rounded-full text-white shadow-lg hover:scale-110 hover:bg-blue-500 transition-all cursor-pointer opacity-100 ring-4 ring-blue-500/20"
                                    >
                                      <span className="text-2xl font-light mb-1">+</span>
                                    </button>
                                  ) : (
                                    <span className={cn(
                                      "text-[8px] font-medium uppercase tracking-widest text-center px-1",
                                      isBatchAddActive && isGridSelected
                                        ? "text-orange-500 font-bold"
                                        : "text-slate-400 group-hover:opacity-20"
                                    )}>
                                      {isBatchAddActive && isGridSelected ? "SELECIONADO" : "VAZIO"}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Front indicator on the right (Minimalist) */}
              <div className="self-stretch flex flex-col items-center justify-center pl-4 mb-8">
                 <div className="flex flex-col items-center gap-1 opacity-40 hover:opacity-100 transition-opacity">
                    <ArrowLeft size={16} className="text-slate-900 dark:text-white dark:text-white" />
                    <span className="text-[9px] font-semibold uppercase tracking-[0.3em] text-slate-900 dark:text-white dark:text-white">FRENTE</span>
                 </div>
              </div>
            </div>

            {/* Footer Row: Numeric Indicators (No P) */}
            <div className="flex gap-1.5 md:gap-4 ml-8 md:ml-14 mb-2 md:mb-4">
              {depths.map(d => (
                <div key={`head-${d}`} className="w-16 sm:w-28 md:w-28 shrink-0 text-center">
                  <span className="text-[11px] font-semibold text-slate-900 dark:text-white dark:text-white uppercase tracking-tighter">
                    {d}
                  </span>
                </div>
              ))}
            </div>

            {/* Footer Axis Label Header */}
            <div className="flex ml-8 md:ml-14 pt-2 border-t border-slate-100 dark:border-slate-800/50">
               <div className="flex-1 flex justify-center">
                  <span className="text-[9px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                    PROFUNDIDADE
                  </span>
               </div>
            </div>
          </div>
        </div>
      </div>

      {/* Selection Detail Sidebar */}
      <motion.div 
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="w-full lg:w-72 shrink-0 transition-all duration-500"
      >
        <div className="bg-white dark:bg-slate-900 dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 rounded-[2rem] p-3 md:p-5 shadow-xl shadow-slate-200/40 dark:shadow-none sticky top-4">
          {selectedProduct ? (
            <div className="space-y-3 md:space-y-5">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-[10px] font-medium text-blue-500/80 uppercase tracking-widest mb-0.5 block">
                    Célula
                  </span>
                  <h3 className="text-xl font-semibold text-slate-900 dark:text-white dark:text-white uppercase tracking-tighter">
                    N{selectedCoords ? selectedCoords.lvl : ""} • P{selectedCoords ? selectedCoords.d : ""}
                  </h3>
                </div>
                <div className="flex gap-2">
                  {isEditModeActive && (
                    <button 
                      onClick={() => handleMoveCellToFloor(selectedProduct?.id ? [selectedProduct] : grid[selectedCoords!.lvl][selectedCoords!.d])}
                      className="px-3 py-1 bg-rose-50 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400 text-[10px] font-semibold rounded-lg border border-rose-200 dark:border-rose-800/50 hover:bg-rose-100 transition-colors uppercase tracking-tight"
                      title="Mover tudo para o Chão"
                    >
                      Esvaziar
                    </button>
                  )}
                  <button 
                    onClick={() => setSelectedCoords(null)}
                    className="p-1.5 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-800 rounded-lg transition-colors group"
                  >
                    <Lock size={14} className="text-slate-400 group-hover:text-slate-900 dark:text-white dark:group-hover:text-white" />
                  </button>
                </div>
              </div>

              {selectedCellPalletsCount > 1 && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[10px] text-rose-700 dark:text-rose-300 space-y-1">
                  <div className="font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <AlertCircle size={12} className="shrink-0 text-rose-500" />
                    {selectedCellPalletsCount} paletes nesta célula (Regra A)
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {selectedCellIdSummary.map(([idLabel, count]) => (
                      <span
                        key={idLabel}
                        className="px-1.5 py-0.5 rounded bg-white/70 dark:bg-slate-800 font-mono text-[9px] font-semibold text-slate-800 dark:text-slate-200 border border-rose-500/20"
                      >
                        {idLabel} ({count} {count === 1 ? "item" : "itens"})
                      </span>
                    ))}
                  </div>
                  <p className="text-[9px] leading-snug opacity-85">
                    IDs diferentes na mesma coordenada (Prof. + Nível) somam paletes separados. Se for um único palete físico, clique abaixo para unificar sob o mesmo ID de Palete MIX.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (!isEditModeActive) setIsEditModeActive(true);
                      handleUnifyCellPalletIds();
                    }}
                    className="mt-1.5 w-full py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 shadow transition-colors cursor-pointer"
                  >
                    <Layers size={13} /> Unificar em 1 Palete MIX
                  </button>
                </div>
              )}

              <div className="max-h-[35vh] md:max-h-[60vh] overflow-y-auto pr-1 custom-scrollbar">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-700/50">
                      <th className="py-2 text-[9px] font-semibold text-slate-400 uppercase tracking-widest w-[45%]">Produto</th>
                      <th className="py-2 text-center text-[9px] font-semibold text-slate-400 uppercase tracking-widest">Qtd / Palete</th>
                      <th className="py-2 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                    {selectedCellProducts.map((p, idx) => (
                      <tr key={idx} className="group hover:bg-slate-50 dark:bg-slate-900/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 pr-2">
                          <div className="flex flex-col">
                            <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                              <span className="text-xs font-semibold text-slate-900 dark:text-white leading-none">{p.sku}</span>
                              {isDevolucao(p) ? (
                                <span className="text-[8px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                                  Devolução
                                </span>
                              ) : normalizeClassificacao(p.classificacao) === 'Normal' ? (
                                <span className="text-[8px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                  Normal
                                </span>
                              ) : null}
                            </div>
                            <span className="text-[9px] text-slate-500 font-medium line-clamp-1 italic">{p.descricao}</span>
                            {p.id_palete && (
                              <span className="text-[8px] font-mono text-blue-500 dark:text-blue-400 mt-0.5">ID: {p.id_palete}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 text-center">
                          <div className="flex flex-col items-center">
                            <span className="text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                              {Math.round(p.quantidade)} <span className="text-[8px] opacity-40 font-bold uppercase">Un</span>
                            </span>
                            <span className="text-[8px] font-medium text-slate-400 uppercase">
                              {Number(p.fracao_paletes !== undefined ? p.fracao_paletes : p.paletes).toFixed(2).replace(/\.?0+$/, '')} PT
                            </span>
                          </div>
                        </td>
                        <td className="py-3 text-right">
                          <div className="flex gap-1 justify-end min-h-[32px]">
                            {isEditModeActive && (
                              <>
                                <button 
                                  onClick={(e) => { e.stopPropagation(); setEditingProduct({ ...p, _original_nivel: p.nivel, _original_profundidade: p.profundidade }); }}
                                  className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 hover:scale-110 transition-all shadow-sm"
                                  title="Editar"
                                >
                                  <Edit2 size={12} strokeWidth={3} />
                                </button>
                                <button 
                                  onClick={(e) => { e.stopPropagation(); handleMoveItemToFloor(p); }}
                                  className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400 hover:scale-110 transition-all shadow-sm"
                                  title="Mover para o Chão"
                                >
                                  <Trash2 size={12} strokeWidth={3} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
                <button 
                  onClick={() => setSelectedCoords(null)}
                  className="w-full bg-slate-100 dark:bg-slate-800/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 py-3 rounded-xl font-semibold uppercase text-[10px] tracking-widest hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-95 mt-4"
                >
                  Fechar Detalhes
                </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <span className="text-[10px] font-medium text-slate-400 uppercase tracking-widest mb-0.5 block">
                  Dashboard de Posição
                </span>
                <h3 className="text-xl font-semibold text-slate-900 dark:text-white dark:text-white uppercase tracking-tighter">
                  {positionId || "Drive-In"}
                </h3>
              </div>

              {/* Minimalist Summary Grid */}
              <div className="space-y-5">
                {/* Integrated Occupation */}
                <div>
                  <div className="flex justify-between items-end mb-2">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-widest">Ocupação</span>
                    <span className="text-lg font-semibold text-slate-900 dark:text-white dark:text-white">
                      {totalPallets} <span className="text-[11px] text-slate-400 font-bold">/ {capacity} PTs</span>
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800/80 dark:bg-slate-800 rounded-full overflow-hidden">
                    <motion.div 
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min((totalPallets / capacity) * 100, 100)}%` }}
                      className={cn(
                        "h-full rounded-full transition-colors",
                        (totalPallets / capacity) > 0.9 ? "bg-red-500" : "bg-blue-600"
                      )}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div className="bg-slate-50/50 dark:bg-slate-800/30 rounded-2xl p-4 border border-slate-100 dark:border-slate-800/50">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[9px] font-semibold text-slate-400 uppercase tracking-widest">Total SKUs</span>
                      <span className={cn(
                        "text-[8px] font-semibold px-1.5 py-0.5 rounded uppercase",
                        isMixed ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"
                      )}>
                        {isMixed ? "Misturado" : "Mono"}
                      </span>
                    </div>
                    <p className="text-2xl font-light text-slate-900 dark:text-white dark:text-white">{uniqueSkus}</p>
                  </div>

                  <div className="bg-slate-50/50 dark:bg-slate-800/30 rounded-2xl p-4 border border-slate-100 dark:border-slate-800/50">
                    <span className="text-[9px] font-semibold text-slate-400 uppercase tracking-widest block mb-1">Unidades Físicas</span>
                    <p className="text-2xl font-light text-slate-900 dark:text-white dark:text-white">{totalQty.toLocaleString('pt-BR')}</p>
                  </div>
                </div>

                <p className="text-[9px] text-center font-bold text-slate-400 uppercase tracking-widest animate-pulse pt-2">
                  Selecione p/ mais detalhes
                </p>
              </div>
            </div>
          )}
        </div>
      </motion.div>

      {/* Batch Action Bar - Only in Edit Mode */}
      <AnimatePresence>
        {isEditModeActive && selectedGaps.size > 0 && (
          <motion.div
            initial={{ y: 50, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 50, opacity: 0 }}
            className="fixed bottom-4 sm:bottom-12 left-1/2 -translate-x-1/2 z-[130] w-[95vw] sm:w-full max-w-xl px-2 sm:px-4"
          >
            <div className="bg-slate-900 shadow-2xl rounded-2xl p-2.5 sm:p-3 border border-white/10 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4 backdrop-blur-md">
              <div className="flex items-center gap-4 pl-4 border-r border-white/10 pr-6">
                <div className="h-10 w-10 rounded-xl bg-orange-600 flex items-center justify-center text-white font-semibold shadow-lg shadow-orange-500/30">
                  {selectedGaps.size}
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-white tracking-tight leading-none">Grades Selecionadas</h4>
                  <p className="text-[8px] font-semibold text-slate-400 uppercase tracking-widest mt-1">Ação em lote</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const first = Array.from(selectedGaps)[0];
                    const [lvl, d] = first.split('-').map(Number);
                    setAddingCoords({ lvl, d });
                  }}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold uppercase tracking-widest transition-all shadow-lg shadow-emerald-500/20 flex items-center gap-2"
                >
                  <PlusSquare size={16} /> Adicionar em Lote
                </button>
                <button
                  onClick={handleBatchMoveToFloor}
                  className="h-10 px-4 rounded-xl bg-white/10 hover:bg-rose-600 text-white text-[10px] font-semibold uppercase tracking-widest transition-all flex items-center gap-2 border border-white/10"
                >
                  <Trash2 size={16} /> Esvaziar
                </button>
                <button
                  onClick={() => {
                    setSelectedGaps(new Set())
                    setIsBatchMode(false)
                  }}
                  className="h-10 w-10 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {/* MODAL DE SENHA E EDIÇÃO/ADIÇÃO */}
      {(isSelectingProductToEdit || editingProduct) && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm rounded-none">
          <div className="bg-white dark:bg-slate-900 dark:bg-slate-900 p-6 rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 dark:border-slate-700 dark:border-slate-700">
            {isSelectingProductToEdit && !editingProduct ? (
              <div className="space-y-4">
                <div className="flex justify-between items-center mb-2">
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-white dark:text-white uppercase leading-none">Qual Item Editar?</h3>
                  <button type="button" onClick={() => setIsSelectingProductToEdit(false)} className="text-slate-400 hover:text-slate-900 dark:text-white dark:hover:text-white font-semibold text-[10px] uppercase">X Fechar</button>
                </div>
                <div className="max-h-[60vh] overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                  {products.map((p, idx) => (
                    <button
                      key={`${p.sku}-${idx}`}
                      onClick={() => setEditingProduct({ ...p, _original_nivel: p.nivel, _original_profundidade: p.profundidade })}
                      className="w-full text-left p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:bg-slate-900/50 dark:hover:bg-slate-800/50 transition-colors flex justify-between items-center"
                    >
                      <span className="font-bold text-slate-700 dark:text-slate-200">{p.sku}</span>
                      <span className="text-xs text-slate-500 font-medium">{p.quantidade} un</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : editingProduct ? (
              <form onSubmit={handleSaveEdit} className="space-y-4">
                <div className="flex justify-between items-center mb-2">
                  <div className="flex items-center gap-2">
                    <Edit2 size={16} className="text-blue-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white uppercase leading-none">Editar Item de Posição</h3>
                  </div>
                  <button type="button" onClick={() => setEditingProduct(null)} className="text-slate-400 hover:text-slate-900 dark:hover:text-white font-semibold text-[10px] uppercase">X Fechar</button>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200/60 dark:border-slate-800 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-semibold text-slate-400 uppercase">Item Atual</p>
                    <p className="font-bold text-slate-900 dark:text-white text-sm font-mono">{editingProduct.sku}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-400 block">Posição Original</span>
                    <span className="text-xs font-bold text-blue-600 dark:text-blue-400">N{editingProduct._original_nivel} · P{editingProduct._original_profundidade}</span>
                  </div>
                </div>

                {(() => {
                  const originalProduct = products.find(p => String(p.id) === String(editingProduct.id));
                  const originalQty = originalProduct ? (Number(originalProduct.quantidade) || 0) : Number(editingProduct.quantidade) || 0;
                  const normSku = (s: string) => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');
                  const floorStock = availableStocks.find(s => normSku(s.produto) === normSku(editingProduct.sku))?.available || 0;
                  const currentInputQty = Number(editingProduct.quantidade) || 0;
                  const diff = currentInputQty - originalQty;
                  const isOverFloor = diff > floorStock;

                  return (
                    <div className="space-y-3">
                      {/* Qtd Total + Chão Badge */}
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <label className="text-[9px] font-semibold text-slate-400 uppercase">Quantidade Total *</label>
                          <span className={cn(
                            "text-[9px] font-semibold uppercase tracking-widest px-2 py-0.5 rounded-full border",
                            floorStock > 0 
                              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20" 
                              : "bg-slate-500/10 text-slate-500 border-slate-500/20"
                          )}>
                            Saldo no Chão: {floorStock} un
                          </span>
                        </div>

                        <input 
                          type="number" 
                          value={editingProduct.quantidade ?? ""} 
                          onChange={e => setEditingProduct({...editingProduct, quantidade: Math.max(0, Math.floor(Number(e.target.value)))})} 
                          className={cn(
                            "w-full text-sm bg-slate-50 dark:bg-slate-800 border p-2.5 rounded-xl font-bold font-mono outline-none transition-colors",
                            isOverFloor
                              ? "border-rose-500 text-rose-600 focus:ring-2 focus:ring-rose-500/30"
                              : "border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500"
                          )}
                          required 
                        />

                        {/* Status Messages */}
                        {isOverFloor ? (
                          <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-500 text-[10px] font-semibold flex items-center gap-1.5">
                            <AlertCircle size={13} className="shrink-0" />
                            <span>Impeditivo: Saldo insuficiente no Chão (+{diff} un &gt; {floorStock} un disp.).</span>
                          </div>
                        ) : diff < 0 ? (
                          <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                            ℹ️ {Math.abs(diff)} un retornarão automaticamente para a posição Chão ao salvar.
                          </div>
                        ) : diff > 0 ? (
                          <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 text-[10px] font-semibold">
                            ℹ️ {diff} un serão consumidas da posição Chão ao salvar.
                          </div>
                        ) : null}
                      </div>

                      {/* Tombado / Molhado */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-400 uppercase">Qtd Tombada</label>
                          <input type="number" value={editingProduct.qtd_tombada ?? ""} onChange={e => setEditingProduct({...editingProduct, qtd_tombada: Math.max(0, Math.floor(Number(e.target.value)))})} className="w-full text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2 rounded-lg text-slate-900 dark:text-white outline-none" />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-400 uppercase">Qtd Molhado</label>
                          <input type="number" value={editingProduct.qtd_molhado ?? ""} onChange={e => setEditingProduct({...editingProduct, qtd_molhado: Math.max(0, Math.floor(Number(e.target.value)))})} className="w-full text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2 rounded-lg text-slate-900 dark:text-white outline-none" />
                        </div>
                      </div>

                      {/* Novo Nível / Nova Profundidade */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-400 uppercase">Novo Nível *</label>
                          <input type="number" value={editingProduct.nivel ?? ""} onChange={e => setEditingProduct({...editingProduct, nivel: Number(e.target.value)})} className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-blue-500 p-2 rounded-lg text-slate-900 dark:text-white font-bold outline-none" required />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-400 uppercase">Nova Profundidade *</label>
                          <input type="number" value={editingProduct.profundidade ?? ""} onChange={e => setEditingProduct({...editingProduct, profundidade: Number(e.target.value)})} className="w-full text-xs bg-slate-50 dark:bg-slate-800 border border-blue-500 p-2 rounded-lg text-slate-900 dark:text-white font-bold outline-none" required />
                        </div>
                      </div>

                      {/* Classificação Individual da Linha */}
                      <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-slate-400 uppercase">Classificação desta Linha</label>
                        <select
                          value={normalizeClassificacao(editingProduct.classificacao)}
                          onChange={e => setEditingProduct({...editingProduct, classificacao: e.target.value as ClassificacaoPalete})}
                          className={cn(
                            "w-full text-xs bg-slate-50 dark:bg-slate-800 border p-2 rounded-lg font-bold outline-none transition-colors",
                            isDevolucao(editingProduct)
                              ? "border-amber-500 text-amber-600 dark:text-amber-400"
                              : "border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                          )}
                        >
                          {CLASSIFICACAO_OPTIONS.map(opt => (
                            <option key={opt.value || 'empty'} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>

                      {/* Modal Action Buttons */}
                      <div className="space-y-2 pt-2">
                        <button 
                          type="submit" 
                          disabled={isSubmitting || isOverFloor} 
                          className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-blue-600/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                        >
                          {isSubmitting ? "Salvando..." : "Salvar Alterações"}
                        </button>

                        <button 
                          type="button" 
                          onClick={() => {
                            const prodToMove = { ...editingProduct };
                            setEditingProduct(null);
                            handleMoveItemToFloor(prodToMove);
                          }}
                          className="w-full py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-500 dark:text-rose-400 font-semibold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Trash2 size={13} /> Remover Item (Enviar para Chão / Retrabalho)
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </form>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal de Escolha de Destino ao Remover */}
      {removeTargetModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[99999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Trash2 className="text-rose-500" size={18} />
                Escolha o Destino
              </h3>
              <button 
                onClick={() => setRemoveTargetModal(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-300 font-medium">
              {removeTargetModal.title}. Para onde deseja enviar o saldo?
            </p>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                onClick={() => removeTargetModal.onConfirm('Chão')}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-400 font-semibold text-xs transition-all hover:scale-[1.02] cursor-pointer"
              >
                <Package size={24} className="text-amber-400" />
                <span>Enviar para o Chão</span>
              </button>

              <button
                onClick={() => removeTargetModal.onConfirm('Retrabalho')}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-400 font-semibold text-xs transition-all hover:scale-[1.02] cursor-pointer"
              >
                <RefreshCw size={24} className="text-blue-400" />
                <span>Enviar para Retrabalho</span>
              </button>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setRemoveTargetModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Adição Novo */}
      {(() => {
        const targetProds = addingCoords 
          ? (grid[addingCoords.lvl]?.[addingCoords.d] || []).filter(p => p.sku && p.sku !== "Posição Vazia" && Number(p.quantidade) > 0)
          : [];
        const existingPalletId = targetProds.map(p => normalizePalletId(p.id_palete)).find(Boolean) || null;

        return (
          <AddPalletModal 
             isOpen={!!addingCoords}
             onClose={() => setAddingCoords(null)}
             onSave={handleModalSave}
             availableStocks={availableStocks}
             nextId={nextPalletId}
             destinationLevel={addingCoords?.lvl ?? null}
             destinationDepth={addingCoords?.d ?? null}
             existingPalletId={existingPalletId}
             existingProductsCount={targetProds.length}
             selectedSlotsCount={
               addingCoords && selectedGaps.size > 0 && selectedGaps.has(`${addingCoords.lvl}-${addingCoords.d}`)
                 ? selectedGaps.size
                 : 1
             }
          />
        );
      })()}

      {/* Printable Sheet Element (only visible during print) */}
      <div
        className="hidden print:block fixed inset-0 bg-white text-black p-8 z-[99999] overflow-visible antialiased"
        style={{ fontFamily: "'Inter', Arial, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}
      >
        <div className="flex justify-between items-center border-b border-slate-900 pb-4 mb-4">
          <div>
            <h1 className="text-xl font-light uppercase tracking-tight text-slate-950">Ficha de Inventário &amp; Mapeamento de Avarias</h1>
            <p className="text-sm font-normal text-slate-700">POSIÇÃO / RUA: <span className="font-medium text-base text-slate-950">{positionId || "GERAL"}</span></p>
          </div>
          <div className="text-right text-xs font-light text-slate-600">
            <p>Data: ____ / ____ / ________</p>
            <p>Conferido por: ________________________</p>
          </div>
        </div>

        <div className="mb-6">
          <h2 className="font-medium mb-2 uppercase text-xs tracking-wider text-slate-800">Estrutura Atual dos Vãos (Nível x Profundidade)</h2>
          <div className="grid gap-2 border border-slate-300 p-2">
            {Array.from({ length: levelCount }).map((_, lvlIdx) => {
              const currentLevel = levelCount - lvlIdx;
              return (
                <div key={lvlIdx} className="flex gap-2 items-center">
                  <span className="w-16 font-medium text-center text-xs text-slate-700">Nível {currentLevel}</span>
                  <div className="flex-1 grid grid-cols-4 gap-2">
                    {Array.from({ length: capacity }).map((_, dIdx) => {
                      const depth = dIdx + 1;
                      const item = localProducts.find(p => Number(p.nivel) === currentLevel && Number(p.profundidade) === depth);
                      return (
                        <div key={dIdx} className="border border-dashed border-slate-300 p-2 h-20 rounded flex flex-col justify-between text-xs">
                          <div className="flex justify-between font-medium text-[10px] text-slate-800">
                            <span>P{depth}</span>
                            <span className="truncate max-w-[100px]">{item ? item.sku : '--- VAZIO ---'}</span>
                          </div>
                          {item ? (
                            <div className="text-[10px] space-y-0.5">
                              <div className="truncate font-light text-slate-700">{item.descricao}</div>
                              <div className="font-medium text-slate-900">Qtd Avaria: {item.quantidade} un</div>
                            </div>
                          ) : (
                            <div className="text-[9px] font-light text-slate-500">
                              <span>Cod: ____________</span><br/>
                              <span>Qtd Avaria: _______</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="font-medium mb-2 uppercase text-xs tracking-wider text-slate-800">Apontamento Manual de Novos Itens Avariados / Divergências</h2>
          <table className="w-full border-collapse border border-slate-800 text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-800">
                <th className="border border-slate-800 p-1.5 w-10 text-center font-medium">#</th>
                <th className="border border-slate-800 p-1.5 w-28 font-medium">Código / SKU</th>
                <th className="border border-slate-800 p-1.5 font-medium">Descrição do Produto Avariado</th>
                <th className="border border-slate-800 p-1.5 w-20 text-center font-medium">Nível / Prof.</th>
                <th className="border border-slate-800 p-1.5 w-20 text-center font-medium">Qtd Avaria</th>
                <th className="border border-slate-800 p-1.5 font-medium">Observação / Defeito</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className="h-7">
                  <td className="border border-slate-800 p-1 text-center font-normal tabular-nums">{i + 1}</td>
                  <td className="border border-slate-800 p-1"></td>
                  <td className="border border-slate-800 p-1"></td>
                  <td className="border border-slate-800 p-1"></td>
                  <td className="border border-slate-800 p-1"></td>
                  <td className="border border-slate-800 p-1"></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
