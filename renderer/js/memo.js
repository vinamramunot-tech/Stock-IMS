/**
 * Memo Controller Module
 * Manages emerald memo issuance to brokers: create, view, return, and sell memos.
 * Tracks "in company" vs "on memo" carats for each Pudia without modifying stock records
 * until a memo is explicitly marked as Sold.
 */

const MemoController = {
  selectedItems: [],
  activeCreateSelectedId: null,
  activeOutcomeContext: null,
  editingMemoId: null,           // When set, we are editing an existing memo
  lockedMemoItems: [], // Fully resolved (no remaining carats) memo items shown read-only
  originalOpenEmeraldIds: [], // EmeraldIds that were open at the start of edit (for diffing)

  /**
   * Immediately push an emerald memo to Firestore (or queue it offline).
   * @param {object|null} memo - The memo object (null = use memoId for delete).
   * @param {boolean} isDelete - If true, removes the document from Firestore.
   * @param {string} memoId - Required when isDelete=true.
   */
  _pushToCloud(memo, isDelete = false, memoId = null) {
    // If DBManager is active, DBManager.saveItem / deleteItem already performs
    // granular cloud sync with optimistic concurrency and deduplication.
    if (typeof window !== 'undefined' && window.DBManager) return;
    if (!window.CloudSync || !window.CloudSync.isEnabled()) return;
    const prefix = (window.CloudSync.config && window.CloudSync.config.collectionPrefix) || 'jewel_catalog';
    const col = `${prefix}_emerald_memos`;
    try {
      if (isDelete) {
        const id = memoId || (memo && memo.id);
        if (id) {
          window.CloudSync.deleteDocument(col, String(id)).catch(err =>
            console.warn('Emerald memo cloud delete note:', err.message)
          );
        }
      } else if (memo) {
        memo.updatedAt = new Date().toISOString();
        window.CloudSync.setDocument(col, String(memo.id), memo).catch(err =>
          console.warn('Emerald memo cloud push note:', err.message)
        );
      }
    } catch (e) {
      console.warn('MemoController _pushToCloud error:', e.message);
    }
  },

  // ── Initialisation ──────────────────────────────────────────────────────────

  init() {
    // Sidebar "Create Memo" nav button
    const btnNavCreateMemo = document.getElementById('btn-nav-create-memo');
    if (btnNavCreateMemo) {
      btnNavCreateMemo.addEventListener('click', () => this.openCreateMemoModal());
    }

    // "New Memo" button inside the memos tab header
    const btnCreateMemo = document.getElementById('btn-create-memo');
    if (btnCreateMemo) {
      btnCreateMemo.addEventListener('click', () => this.openCreateMemoModal());
    }
    const btnEmptyMemo = document.getElementById('btn-empty-create-memo');
    if (btnEmptyMemo) {
      btnEmptyMemo.addEventListener('click', () => this.openCreateMemoModal());
    }

    // Save memo button (inside create modal)
    const btnSaveMemo = document.getElementById('btn-save-memo');
    if (btnSaveMemo) {
      btnSaveMemo.addEventListener('click', () => this.handleSaveMemo());
    }

    // Close triggers for create modal
    document.querySelectorAll('.modal-close-trigger-memo').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-create-memo'));
    });

    // Close triggers for detail modal
    document.querySelectorAll('.modal-close-trigger-memo-detail').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-memo-detail'));
    });

    // Close triggers for partial action input modal
    document.querySelectorAll('.modal-close-trigger-memo-action').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-memo-action-input'));
    });

    // Save partial action button
    const btnSaveMemoAction = document.getElementById('btn-save-memo-action');
    if (btnSaveMemoAction) {
      btnSaveMemoAction.addEventListener('click', () => this.handleSaveMemoAction());
    }

    // ── Outcome Modal wiring ──────────────────────────────────────────────────
    document.querySelectorAll('.modal-close-trigger-memo-outcome').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-memo-outcome'));
    });

    // Outcome card clicks
    ['outcome-card-sale', 'outcome-card-partial', 'outcome-card-return'].forEach(cardId => {
      const card = document.getElementById(cardId);
      if (card) {
        card.addEventListener('click', () => {
          this.handleOutcomeSelect(card.getAttribute('data-outcome'));
        });
      }
    });

    // Save outcome button
    const btnSaveOutcome = document.getElementById('btn-save-memo-outcome');
    if (btnSaveOutcome) {
      btnSaveOutcome.addEventListener('click', () => this.handleSaveOutcome());
    }

    // Form control listeners for create modal
    const groupSelect = document.getElementById('memo-create-group');
    if (groupSelect) {
      groupSelect.addEventListener('change', () => this.handleCreateGroupChange());
    }

    const shapeSelect = document.getElementById('memo-create-shape');
    if (shapeSelect) {
      shapeSelect.addEventListener('change', () => this.handleCreateShapeChange());
    }

    const searchInp = document.getElementById('memo-create-search');
    if (searchInp) {
      searchInp.addEventListener('input', UI.debounce(() => this.handleCreateSearchInput(), 200));
    }

    const btnAddItem = document.getElementById('btn-memo-add-item');
    if (btnAddItem) {
      btnAddItem.addEventListener('click', () => this.handleAddItemToSelected());
    }

    // Filter and search in memo list tab
    const statusFilter = document.getElementById('memo-filter-status');
    if (statusFilter) statusFilter.addEventListener('change', () => this.renderMemoList());

    const searchInput = document.getElementById('memo-search-input');
    if (searchInput) searchInput.addEventListener('input', UI.debounce(() => this.renderMemoList(), 200));

    const resetMemoBtn = document.getElementById('btn-reset-memo-filters');
    if (resetMemoBtn) resetMemoBtn.addEventListener('click', () => this.clearFilters());
  },

  /**
   * Resets all Emerald Memo list filters and re-renders.
   */
  clearFilters() {
    const searchEl = document.getElementById('memo-search-input');
    if (searchEl) searchEl.value = '';
    const statusEl = document.getElementById('memo-filter-status');
    if (statusEl) statusEl.value = '';
    if (window.App && typeof App.triggerHaptic === 'function') App.triggerHaptic('light');
    this.renderMemoList();
  },

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /**
   * Auto-generate the next memo number (M-001, M-002, …)
   */
  getNextMemoNumber() {
    const memos = DBManager.getMemos();
    const settings = (window.DBManager && typeof DBManager.getSettings === 'function')
      ? DBManager.getSettings()
      : ((DBManager.database && DBManager.database.settings) || {});
    const lastSeq = Number(settings.lastEmeraldMemoSeq || 0);
    const nums = memos.map(m => {
      const match = (m.memoNumber || '').match(/M-(\d+)/);
      return match ? parseInt(match[1], 10) : 0;
    });
    const maxExisting = nums.length > 0 ? Math.max(...nums) : 0;
    const next = Math.max(lastSeq, maxExisting) + 1;
    return `M-${String(next).padStart(3, '0')}`;
  },

  /**
   * Distributes an integer count across buckets proportionally using largest-remainder
   * so the sum of returned integers strictly equals targetTotal.
   */
  _distributeIntegersProportionally(weights, targetTotal, caps = null) {
    const n = weights.length;
    const result = new Array(n).fill(0);
    if (n === 0 || targetTotal <= 0) return result;

    const totalWeight = weights.reduce((s, w) => s + Math.max(0, Number(w || 0)), 0);
    const remainders = [];
    let allocated = 0;

    for (let i = 0; i < n; i++) {
      const w = totalWeight > 0 ? Math.max(0, Number(weights[i] || 0)) : 1;
      const denom = totalWeight > 0 ? totalWeight : n;
      const exact = (w / denom) * targetTotal;
      const cap = caps ? Math.max(0, Number(caps[i] || 0)) : Infinity;
      const floored = Math.min(cap, Math.floor(exact));
      result[i] = floored;
      allocated += floored;
      remainders.push({ idx: i, rem: exact - Math.floor(exact), cap });
    }

    let leftover = targetTotal - allocated;
    if (leftover > 0) {
      remainders.sort((a, b) => b.rem - a.rem || a.idx - b.idx);
      let progress = true;
      while (leftover > 0 && progress) {
        progress = false;
        for (const entry of remainders) {
          if (leftover <= 0) break;
          if (result[entry.idx] < entry.cap) {
            result[entry.idx] += 1;
            leftover -= 1;
            progress = true;
          }
        }
      }
    }
    return result;
  },

  /**
   * Deducts carats and pieces from physical Emerald stock (emerald.weight & emerald.sizes)
   * when goods are issued on memo.
   */
  deductStockFromEmerald(emerald, caratsToDeduct, piecesToDeduct) {
    if (!emerald || caratsToDeduct <= 0) return;

    const currentWeight = EmeraldController.getEmeraldWeight(emerald);
    const newWeight = Math.max(0, Number((currentWeight - caratsToDeduct).toFixed(3)));
    const pcsToDeduct = Math.max(0, Math.round(Number(piecesToDeduct || 0)));

    if (Array.isArray(emerald.sizes) && emerald.sizes.length > 0) {
      if (currentWeight > 0 && newWeight > 0) {
        const ratio = newWeight / currentWeight;
        emerald.sizes.forEach(s => {
          s.weight = Number((Number(s.weight || 0) * ratio).toFixed(3));
        });
        const sumWeights = emerald.sizes.reduce((sum, s) => sum + Number(s.weight || 0), 0);
        const diff = Number((newWeight - sumWeights).toFixed(3));
        if (Math.abs(diff) >= 0.001) {
          let targetRow = emerald.sizes[emerald.sizes.length - 1];
          for (let i = emerald.sizes.length - 1; i >= 0; i--) {
            if (Number(emerald.sizes[i].weight || 0) + diff >= 0) {
              targetRow = emerald.sizes[i];
              break;
            }
          }
          targetRow.weight = Math.max(0, Number((Number(targetRow.weight || 0) + diff).toFixed(3)));
        }
      } else {
        emerald.sizes.forEach(s => { s.weight = 0; });
      }

      const sizePieces = emerald.sizes.map(s => Math.max(0, Math.round(Number(s.pieces || 0))));
      const totalSizePieces = sizePieces.reduce((a, b) => a + b, 0);
      if (pcsToDeduct > 0 && totalSizePieces > 0) {
        const actualDeduct = Math.min(totalSizePieces, pcsToDeduct);
        const deductions = this._distributeIntegersProportionally(sizePieces, actualDeduct, sizePieces);
        emerald.sizes.forEach((s, idx) => {
          s.pieces = Math.max(0, sizePieces[idx] - deductions[idx]);
        });
        emerald.pieces = emerald.sizes.reduce((sum, s) => sum + Math.max(0, Number(s.pieces || 0)), 0);
      } else if (pcsToDeduct > 0) {
        emerald.pieces = Math.max(0, Number(emerald.pieces || 0) - pcsToDeduct);
      }
    } else if (pcsToDeduct > 0) {
      emerald.pieces = Math.max(0, Number(emerald.pieces || 0) - pcsToDeduct);
    }

    emerald.weight = newWeight;
    emerald.updatedAt = new Date().toISOString();
  },

  /**
   * Restores carats and pieces back to physical Emerald stock (emerald.weight & emerald.sizes)
   * when goods are returned from memo or a memo is deleted/cancelled.
   */
  restoreStockToEmerald(emerald, caratsToRestore, piecesToRestore) {
    if (!emerald || caratsToRestore <= 0) return;

    const currentWeight = EmeraldController.getEmeraldWeight(emerald);
    const restoredWeight = Number((currentWeight + caratsToRestore).toFixed(3));
    const pcsToRestore = Math.max(0, Math.round(Number(piecesToRestore || 0)));

    if (Array.isArray(emerald.sizes) && emerald.sizes.length > 0) {
      const count = emerald.sizes.length;
      if (currentWeight > 0) {
        const ratio = restoredWeight / currentWeight;
        emerald.sizes.forEach(s => {
          s.weight = Number((Number(s.weight || 0) * ratio).toFixed(3));
        });
      } else {
        // Emerald was completely at 0 cts. Distribute restored weight across size rows.
        const perSizeWeight = Number((caratsToRestore / count).toFixed(3));
        emerald.sizes.forEach(s => {
          s.weight = perSizeWeight;
        });
      }
      const sumWeights = emerald.sizes.reduce((sum, s) => sum + Number(s.weight || 0), 0);
      const diff = Number((restoredWeight - sumWeights).toFixed(3));
      if (Math.abs(diff) >= 0.001) {
        const lastRow = emerald.sizes[count - 1];
        lastRow.weight = Math.max(0, Number((Number(lastRow.weight || 0) + diff).toFixed(3)));
      }

      if (pcsToRestore > 0) {
        const sizePieces = emerald.sizes.map(s => Math.max(0, Math.round(Number(s.pieces || 0))));
        const totalSizePieces = sizePieces.reduce((a, b) => a + b, 0);
        const basisWeights = totalSizePieces > 0
          ? sizePieces
          : emerald.sizes.map(s => Math.max(0, Number(s.weight || 0)));
        const additions = this._distributeIntegersProportionally(basisWeights, pcsToRestore);
        emerald.sizes.forEach((s, idx) => {
          s.pieces = sizePieces[idx] + additions[idx];
        });
        emerald.pieces = emerald.sizes.reduce((sum, s) => sum + Math.max(0, Number(s.pieces || 0)), 0);
      }
    } else if (pcsToRestore > 0) {
      emerald.pieces = Number(emerald.pieces || 0) + pcsToRestore;
    }

    emerald.weight = restoredWeight;
    emerald.updatedAt = new Date().toISOString();
  },

  /**
   * Restores stock to an existing emerald parcel, or recreates the parcel from
   * item.emeraldSnapshot if the source parcel was previously deleted.
   */
  _restoreOrRecreateEmerald(item, caratsToRestore, piecesToRestore) {
    if (!item || caratsToRestore <= 0) return null;
    if (!DBManager.database.emeralds) DBManager.database.emeralds = [];
    let emerald = DBManager.database.emeralds.find(e => e.id === item.emeraldId);
    if (emerald) {
      this.restoreStockToEmerald(emerald, caratsToRestore, piecesToRestore);
      if (window.DBManager) DBManager.saveItem('jewel_catalog_emeralds', emerald);
      return emerald;
    }
    const snap = item.emeraldSnapshot || {};
    const nowIso = new Date().toISOString();
    emerald = {
      id: item.emeraldId || ('em_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
      group: snap.group || 'Restored Parcel',
      lustreGrade: snap.lustreGrade || '',
      color: snap.color || '',
      shape: snap.shape || '',
      stockType: snap.stockType || 'Pudia',
      weight: Number(Number(caratsToRestore || 0).toFixed(3)),
      pieces: Math.max(0, Math.round(Number(piecesToRestore || 0))),
      sizes: [],
      notes: 'Auto-restored from reversed/deleted memo',
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (window.DBManager) {
      DBManager.saveItem('jewel_catalog_emeralds', emerald);
    } else {
      DBManager.database.emeralds.push(emerald);
    }
    return emerald;
  },

  /**
   * Returns total pieces currently OUT on open memos for a given emerald ID.
   */
  getOpenMemoPiecesForEmerald(emeraldId, excludeMemoId = null) {
    const memos = DBManager.getMemos();
    let total = 0;
    memos.forEach(memo => {
      if (memo.status === 'open' && memo.id !== excludeMemoId) {
        (memo.items || []).forEach(item => {
          if (item.emeraldId === emeraldId) {
            const remPcs = (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0);
            if (remPcs > 0) total += remPcs;
          }
        });
      }
    });
    return total;
  },

  /**
   * Returns total carats currently OUT on open memos for a given emerald ID.
   */
  getOpenMemoCaratsForEmerald(emeraldId) {
    const memos = DBManager.getMemos();
    let total = 0;
    memos.forEach(memo => {
      if (memo.status === 'open') {
        (memo.items || []).forEach(item => {
          if (item.emeraldId === emeraldId) {
            const rem = (item.carats || 0) - (item.returnedCarats || 0) - (item.soldCarats || 0);
            if (rem > 0) total += rem;
          }
        });
      }
    });
    return Number(total.toFixed(3));
  },

  /**
   * Builds a pre-computed emeraldId → memoCarats map from all open memos.
   * More efficient than calling getOpenMemoCaratsForEmerald() per-emerald in loops.
   */
  buildMemoCaratsMap() {
    const map = {};
    DBManager.getMemos().filter(m => m.status === 'open').forEach(memo => {
      (memo.items || []).forEach(item => {
        if (!map[item.emeraldId]) map[item.emeraldId] = 0;
        const rem = (item.carats || 0) - (item.returnedCarats || 0) - (item.soldCarats || 0);
        if (rem > 0) map[item.emeraldId] += rem;
      });
    });
    return map;
  },

  /**
   * Collect all unique broker names from existing memos (for datalist autocomplete).
   */
  getAllPastBrokers() {
    const brokers = new Set();
    DBManager.getMemos().forEach(m => { if (m.brokerName) brokers.add(m.brokerName); });
    return Array.from(brokers).sort();
  },

  /**
   * Collect all unique client names from existing memos (for datalist autocomplete).
   */
  getAllPastClients() {
    const clients = new Set();
    DBManager.getMemos().forEach(m => { if (m.clientName) clients.add(m.clientName); });
    return Array.from(clients).sort();
  },

  // ── Create Memo ─────────────────────────────────────────────────────────────

  openCreateMemoModal() {
    this.editingMemoId = null;
    this.selectedItems = [];
    this.activeCreateSelectedId = null;
    this.resetCreateMemoForm();
    const titleEl = document.getElementById('memo-modal-title');
    if (titleEl) titleEl.textContent = 'Issue Emerald Memo';
    const saveBtn = document.getElementById('btn-save-memo');
    if (saveBtn) saveBtn.textContent = 'Issue Memo';
    const pickerEl = document.getElementById('memo-create-item-picker');
    if (pickerEl) pickerEl.style.display = '';
    UI.openModal('modal-create-memo');
  },

  openEditMemoModal(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    this.editingMemoId = memoId;
    this.activeCreateSelectedId = null;

    // Separate open items (remaining carats > 0) from locked ones
    const openMemoItems   = (memo.items || []).filter(item => {
      const rem = (item.carats || 0) - (item.returnedCarats || 0) - (item.soldCarats || 0);
      return rem > 0.001;
    });
    const lockedItems = (memo.items || []).filter(item => {
      const rem = (item.carats || 0) - (item.returnedCarats || 0) - (item.soldCarats || 0);
      return rem <= 0.001;
    });

    // Populate selectedItems with open items (use shallow copies to avoid mutating memo)
    this.selectedItems       = openMemoItems.map(item => ({ ...item }));
    this.lockedMemoItems     = lockedItems;
    this.originalOpenEmeraldIds = openMemoItems.map(item => item.emeraldId);

    // Pre-fill header fields
    const brokerInput = document.getElementById('memo-broker-name');
    if (brokerInput) brokerInput.value = memo.brokerName || '';
    const clientInput = document.getElementById('memo-client-name');
    if (clientInput) clientInput.value = memo.clientName || '';
    const dateInput = document.getElementById('memo-date');
    if (dateInput) dateInput.value = memo.date || '';
    const notesInput = document.getElementById('memo-notes');
    if (notesInput) notesInput.value = memo.notes || '';

    this.populateBrokerDatalist();

    // Clear search/filter fields and reset picker
    const searchInp = document.getElementById('memo-create-search');
    if (searchInp) searchInp.value = '';
    const groupSel = document.getElementById('memo-create-group');
    if (groupSel) groupSel.value = '';
    const shapeSel = document.getElementById('memo-create-shape');
    if (shapeSel) shapeSel.value = '';

    // Show item picker — items CAN be changed in edit mode
    const pickerEl = document.getElementById('memo-create-item-picker');
    if (pickerEl) pickerEl.style.display = '';

    // Update modal title & save button label
    const titleEl = document.getElementById('memo-modal-title');
    if (titleEl) titleEl.textContent = `Edit Emerald Memo — ${memo.memoNumber}`;
    const saveBtn = document.getElementById('btn-save-memo');
    if (saveBtn) saveBtn.textContent = 'Save Changes';

    // Populate filters and render tables
    this.populateGroupSelect();
    this.populateShapeSelect();
    this.filterCreatePudias();
    this.renderSelectedItemsTable();

    UI.closeModal('modal-memo-detail');
    UI.openModal('modal-create-memo');
  },

  resetCreateMemoForm() {
    const brokerInput = document.getElementById('memo-broker-name');
    if (brokerInput) brokerInput.value = '';
    const clientInput = document.getElementById('memo-client-name');
    if (clientInput) clientInput.value = '';
    const dateInput = document.getElementById('memo-date');
    if (dateInput) dateInput.value = new Date().toISOString().split('T')[0];
    const notesInput = document.getElementById('memo-notes');
    if (notesInput) notesInput.value = '';
    
    // Reset inputs
    const searchInp = document.getElementById('memo-create-search');
    if (searchInp) searchInp.value = '';
    const caratsInp = document.getElementById('memo-create-carats');
    if (caratsInp) caratsInp.value = '';
    const piecesInp = document.getElementById('memo-create-pieces');
    if (piecesInp) piecesInp.value = '';
    
    const availLabel = document.getElementById('memo-create-avail-carats-lbl');
    if (availLabel) availLabel.textContent = '(Available: —)';

    this.activeCreateSelectedId = null;

    this.populateBrokerDatalist();
    this.populateGroupSelect();
    this.populateShapeSelect();
    this.filterCreatePudias();
    this.renderSelectedItemsTable();
  },

  populateBrokerDatalist() {
    const list = document.getElementById('memo-brokers-list');
    if (!list) return;
    list.innerHTML = '';
    this.getAllPastBrokers().forEach(broker => {
      const opt = document.createElement('option');
      opt.value = broker;
      list.appendChild(opt);
    });

    const clientList = document.getElementById('memo-clients-list');
    if (!clientList) return;
    clientList.innerHTML = '';
    this.getAllPastClients().forEach(client => {
      const opt = document.createElement('option');
      opt.value = client;
      clientList.appendChild(opt);
    });
  },

  populateGroupSelect() {
    const select = document.getElementById('memo-create-group');
    if (!select) return;
    select.innerHTML = '<option value="">-- All Groups --</option>';
    
    const groups = new Set();
    DBManager.getEmeralds().forEach(e => {
      if (e.group) groups.add(e.group);
    });
    
    Array.from(groups).sort().forEach(g => {
      const opt = document.createElement('option');
      opt.value = g;
      opt.textContent = g;
      select.appendChild(opt);
    });
  },

  populateShapeSelect() {
    const select = document.getElementById('memo-create-shape');
    if (!select) return;
    select.innerHTML = '<option value="">-- All Shapes --</option>';
    
    const shapes = new Set();
    DBManager.getEmeralds().forEach(e => {
      if (e.shape) shapes.add(e.shape);
    });
    
    Array.from(shapes).sort().forEach(s => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      select.appendChild(opt);
    });
  },

  handleCreateGroupChange() {
    const searchInp = document.getElementById('memo-create-search');
    if (searchInp) searchInp.value = '';
    this.filterCreatePudias();
  },

  handleCreateShapeChange() {
    const searchInp = document.getElementById('memo-create-search');
    if (searchInp) searchInp.value = '';
    this.filterCreatePudias();
  },

  handleCreateSearchInput() {
    const groupSelect = document.getElementById('memo-create-group');
    if (groupSelect) groupSelect.value = '';
    const shapeSelect = document.getElementById('memo-create-shape');
    if (shapeSelect) shapeSelect.value = '';
    this.filterCreatePudias();
  },

  filterCreatePudias() {
    const listContainer = document.getElementById('memo-create-pudia-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    const query = (document.getElementById('memo-create-search').value || '').toLowerCase().trim();
    const groupVal = document.getElementById('memo-create-group').value;
    const shapeVal = document.getElementById('memo-create-shape').value;

    // Do not auto-populate list if no query or filters are active
    if (!query && !groupVal && !shapeVal) {
      listContainer.innerHTML = '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:12px;font-style:italic;">Type search term or select filters to view Pudias</div>';
      return;
    }

    const emeralds = DBManager.getEmeralds();
    const curMemo = this.editingMemoId ? DBManager.getMemos().find(m => m.id === this.editingMemoId) : null;

    const computeAvailForEmerald = (e) => {
      const totalCts = EmeraldController.getEmeraldWeight(e);
      let openMemoCts = this.getOpenMemoCaratsForEmerald(e.id);
      if (curMemo && curMemo.status === 'open') {
        (curMemo.items || []).forEach(it => {
          if (it.emeraldId === e.id) {
            const rem = (it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0);
            if (rem > 0) openMemoCts = Math.max(0, openMemoCts - rem);
          }
        });
      }
      const stagedCts = this.selectedItems
        .filter(si => si.emeraldId === e.id)
        .reduce((sum, si) => sum + Math.max(0, (si.carats || 0) - (si.returnedCarats || 0) - (si.soldCarats || 0)), 0);
      const availCts = Math.max(0, Number((totalCts - openMemoCts - stagedCts).toFixed(3)));

      const totalPcs = EmeraldController.getEmeraldPieces(e);
      const openMemoPcs = this.getOpenMemoPiecesForEmerald(e.id, this.editingMemoId || null);
      const stagedPcs = this.selectedItems
        .filter(si => si.emeraldId === e.id)
        .reduce((sum, si) => sum + Math.max(0, (si.pieces || 0) - (si.returnedPieces || 0) - (si.soldPieces || 0)), 0);
      const availPcs = totalPcs > 0 ? Math.max(0, totalPcs - openMemoPcs - stagedPcs) : 0;

      return { availCts, availPcs, totalPcs };
    };

    const filtered = emeralds.filter(e => {
      const { availCts } = computeAvailForEmerald(e);
      if (availCts <= 0.001) return false;

      if (groupVal && e.group !== groupVal) {
        return false;
      }

      if (shapeVal && e.shape !== shapeVal) {
        return false;
      }

      if (query) {
        const matchGroup = (e.group || '').toLowerCase().includes(query);
        const matchGrade = (e.lustreGrade || '').toLowerCase().includes(query);
        const matchPudia = String(e.color || '').toLowerCase().includes(query);
        const matchShape = (e.shape || '').toLowerCase().includes(query);
        const matchCarats = String(availCts.toFixed(2)).includes(query) || String(availCts).includes(query);
        return matchGroup || matchGrade || matchPudia || matchShape || matchCarats;
      }

      return true;
    });

    if (filtered.length === 0) {
      listContainer.innerHTML = '<div style="padding:10px;text-align:center;color:var(--text-muted);font-size:12px;">No matching Pudias found</div>';
      return;
    }

    filtered.forEach(e => {
      const { availCts, availPcs } = computeAvailForEmerald(e);

      const div = document.createElement('div');
      div.className = 'pudia-picker-row';
      div.dataset.id = e.id;
      div.style = 'padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--border-light);display:flex;justify-content:space-between;align-items:center;font-size:13px;color:var(--text-main);transition:background var(--transition-fast);';
      const lustreDisplay = e.stockType === 'Single Pieces' ? 'Single Pieces' : (e.lustreGrade || '—');
      div.innerHTML = `
        <span><strong>#${e.color || 'N/A'}</strong> - ${UI.escapeHtml(e.group || '—')} (${UI.escapeHtml(e.shape || '—')}, ${UI.escapeHtml(lustreDisplay)})</span>
        <span style="font-weight:700;color:var(--text-gold-dark);">${availCts.toFixed(2)} cts</span>
      `;

      if (this.activeCreateSelectedId === e.id) {
        div.style.backgroundColor = 'var(--border-light)';
        div.style.fontWeight = '700';
      }

      div.addEventListener('click', () => {
        // Clear previous selection highlight
        listContainer.querySelectorAll('.pudia-picker-row').forEach(row => {
          row.style.backgroundColor = '';
          row.style.fontWeight = '';
        });

        // Highlight this item
        div.style.backgroundColor = 'var(--border-light)';
        div.style.fontWeight = '700';

        this.activeCreateSelectedId = e.id;
        
        // Fill inputs
        const lbl = document.getElementById('memo-create-avail-carats-lbl');
        const caratsInp = document.getElementById('memo-create-carats');
        const piecesInp = document.getElementById('memo-create-pieces');

        if (lbl) lbl.textContent = `(Available: ${availCts.toFixed(2)} cts${availPcs > 0 ? ` · ${availPcs} pcs` : ''})`;
        caratsInp.max = availCts;
        caratsInp.value = availCts;
        // Pre-fill remaining available pieces across all size rows
        piecesInp.value = availPcs || '';
      });

      listContainer.appendChild(div);
    });
  },

  handleAddItemToSelected() {
    const caratsInp = document.getElementById('memo-create-carats');
    const piecesInp = document.getElementById('memo-create-pieces');

    if (!caratsInp) return;

    const emeraldId = this.activeCreateSelectedId;
    if (!emeraldId) {
      UI.showToast('Please click on a Pudia from the list to select it.', true);
      return;
    }

    const inputCarats = Number(caratsInp.value || 0);
    const inputPieces = Math.max(0, Math.round(Number(piecesInp ? (piecesInp.value || 0) : 0)));

    const emerald = DBManager.getEmeralds().find(e => e.id === emeraldId);
    if (!emerald) return;

    const totalCts = EmeraldController.getEmeraldWeight(emerald);
    let openMemoCts = this.getOpenMemoCaratsForEmerald(emerald.id);
    if (this.editingMemoId) {
      const curMemo = DBManager.getMemos().find(m => m.id === this.editingMemoId);
      if (curMemo && curMemo.status === 'open') {
        (curMemo.items || []).forEach(it => {
          if (it.emeraldId === emerald.id) {
            const rem = (it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0);
            if (rem > 0) openMemoCts = Math.max(0, openMemoCts - rem);
          }
        });
      }
    }
    const stagedCts = this.selectedItems
      .filter(si => si.emeraldId === emerald.id)
      .reduce((sum, si) => sum + Math.max(0, (si.carats || 0) - (si.returnedCarats || 0) - (si.soldCarats || 0)), 0);
    const maxCts = Math.max(0, Number((totalCts - openMemoCts - stagedCts).toFixed(3)));

    const totalPcs = EmeraldController.getEmeraldPieces(emerald);
    const openMemoPcs = this.getOpenMemoPiecesForEmerald(emerald.id, this.editingMemoId || null);
    const stagedPcs = this.selectedItems
      .filter(si => si.emeraldId === emerald.id)
      .reduce((sum, si) => sum + Math.max(0, (si.pieces || 0) - (si.returnedPieces || 0) - (si.soldPieces || 0)), 0);
    const maxPcs = totalPcs > 0 ? Math.max(0, totalPcs - openMemoPcs - stagedPcs) : 0;

    if (inputCarats <= 0) {
      UI.showToast('Please enter a valid amount of carats.', true);
      return;
    }

    if (inputCarats > maxCts + 0.001) {
      UI.showToast(`Cannot issue more than available carats (${maxCts.toFixed(2)} cts).`, true);
      return;
    }

    if (totalPcs > 0 && inputPieces > maxPcs) {
      UI.showToast(`Cannot issue more than available pieces (${maxPcs} pcs).`, true);
      return;
    }

    const existingRow = this.selectedItems.find(si => si.emeraldId === emeraldId);
    if (existingRow) {
      existingRow.carats = Number(((existingRow.carats || 0) + inputCarats).toFixed(3));
      existingRow.pieces = (existingRow.pieces || 0) + inputPieces;
    } else {
      this.selectedItems.push({
        emeraldId,
        emeraldSnapshot: {
          group: emerald.group || '',
          lustreGrade: emerald.lustreGrade || '',
          color: emerald.color || '',
          shape: emerald.shape || '',
          stockType: emerald.stockType || ''
        },
        carats: Number(inputCarats.toFixed(3)),
        pieces: inputPieces,
        returnedCarats: 0,
        soldCarats: 0,
        returnedPieces: 0,
        soldPieces: 0
      });
    }

    this.activeCreateSelectedId = null;
    caratsInp.value = '';
    if (piecesInp) piecesInp.value = '';
    const lbl = document.getElementById('memo-create-avail-carats-lbl');
    if (lbl) lbl.textContent = '(Available: —)';

    this.filterCreatePudias();
    this.renderSelectedItemsTable();
  },

  renderSelectedItemsTable() {
    const tbody = document.getElementById('memo-selected-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const hasLocked = this.editingMemoId && this.lockedMemoItems.length > 0;

    if (this.selectedItems.length === 0 && !hasLocked) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:20px;color:var(--text-muted);">No items selected yet. Select a Pudia above and click "Add Item".</td></tr>';
      this.updateSelectedTotals();
      return;
    }

    // Render active / open items with Remove button
    this.selectedItems.forEach((item, index) => {
      const snap = item.emeraldSnapshot || {};
      const remCarats = Number(((item.carats || 0) - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3));
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="padding:10px 12px;font-weight:600;">${UI.escapeHtml(snap.group || '—')}</td>
        <td style="padding:10px 12px;text-align:center;font-weight:700;color:var(--text-gold-dark);">#${snap.color || 'N/A'}</td>
        <td style="padding:10px 12px;">${UI.escapeHtml(snap.shape || '—')}${snap.stockType === 'Single Pieces' ? '' : ` / ${UI.escapeHtml(snap.lustreGrade || '—')}`}</td>
        <td style="padding:10px 12px;text-align:right;font-weight:700;">${(item.carats || 0).toFixed(2)} cts${remCarats < item.carats ? `<br><span style="font-size:10px;color:var(--text-muted);">${remCarats.toFixed(2)} rem</span>` : ''}</td>
        <td style="padding:10px 12px;text-align:right;">${item.pieces || '—'}</td>
        <td style="padding:10px 12px;text-align:center;">
          <button type="button" class="btn btn-danger btn-small" style="font-size:10px;padding:3px 6px;" data-index="${index}">Remove</button>
        </td>
      `;

      tr.querySelector('.btn-danger').addEventListener('click', () => {
        this.selectedItems.splice(index, 1);
        this.filterCreatePudias();
        this.renderSelectedItemsTable();
      });

      tbody.appendChild(tr);
    });

    // In edit mode, render locked (fully resolved) items as read-only rows at the bottom
    if (hasLocked) {
      const dividerTr = document.createElement('tr');
      dividerTr.innerHTML = `<td colspan="6" style="padding:6px 10px;background:var(--bg-base);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);border-top:2px solid var(--border-light);">Fully Sold / Returned — Cannot Change</td>`;
      tbody.appendChild(dividerTr);

      this.lockedMemoItems.forEach(item => {
        const snap = item.emeraldSnapshot || {};
        const soldCts = item.soldCarats || 0;
        const retCts  = item.returnedCarats || 0;
        const badge = soldCts > 0
          ? `<span style="padding:2px 8px;border-radius:12px;font-size:10px;font-weight:700;background:rgba(212,175,55,0.15);color:var(--text-gold-dark);">SOLD ${soldCts.toFixed(2)} cts</span>`
          : `<span style="padding:2px 8px;border-radius:12px;font-size:10px;font-weight:700;background:rgba(80,200,120,0.12);color:var(--success-color);">RETURNED ${retCts.toFixed(2)} cts</span>`;
        const tr = document.createElement('tr');
        tr.style.opacity = '0.55';
        tr.innerHTML = `
          <td style="padding:10px 12px;font-weight:600;">${UI.escapeHtml(snap.group || '—')}</td>
          <td style="padding:10px 12px;text-align:center;font-weight:700;color:var(--text-muted);">#${snap.color || 'N/A'}</td>
          <td style="padding:10px 12px;">${UI.escapeHtml(snap.shape || '—')}${snap.stockType === 'Single Pieces' ? '' : ` / ${UI.escapeHtml(snap.lustreGrade || '—')}`}</td>
          <td style="padding:10px 12px;text-align:right;">${(item.carats || 0).toFixed(2)} cts</td>
          <td style="padding:10px 12px;text-align:right;">${item.pieces || '—'}</td>
          <td style="padding:10px 12px;text-align:center;">${badge}</td>
        `;
        tbody.appendChild(tr);
      });
    }

    this.updateSelectedTotals();
  },

  updateSelectedTotals() {
    const totalCts = this.selectedItems.reduce((sum, item) => sum + item.carats, 0);
    const totalEl = document.getElementById('memo-total-carats');
    const countEl = document.getElementById('memo-item-count');
    if (totalEl) totalEl.textContent = totalCts.toFixed(2);
    if (countEl) countEl.textContent = this.selectedItems.length;
  },

  async handleSaveMemo() {
    const brokerName = (document.getElementById('memo-broker-name').value || '').trim();
    const clientName = (document.getElementById('memo-client-name').value || '').trim();
    const date       = document.getElementById('memo-date').value;
    const notes      = (document.getElementById('memo-notes').value || '').trim();

    if (!brokerName) { UI.showToast('Please enter a broker name.', true); return; }
    if (!date)       { UI.showToast('Please select a memo date.', true); return; }

    // ── EDIT MODE ────────────────────────────────────────────────────────────
    if (this.editingMemoId) {
      const memo = DBManager.getMemos().find(m => m.id === this.editingMemoId);
      if (!memo) { UI.showToast('Memo not found.', true); return; }

      if (this.selectedItems.length === 0 && (!this.lockedMemoItems || this.lockedMemoItems.length === 0)) {
        UI.showToast('Memo must have at least one Pudia. Delete the memo instead if cancelling all items.', true);
        return;
      }

      // Diff: what changed vs what was originally open
      const selectedByEmeraldId = new Map();
      this.selectedItems.forEach(i => {
        selectedByEmeraldId.set(i.emeraldId, i);
      });
      const newOpenEmeraldIds   = new Set(selectedByEmeraldId.keys());
      const originalEmeraldIds  = new Set(this.originalOpenEmeraldIds);
      const removedEmeraldIds   = [...originalEmeraldIds].filter(id => !newOpenEmeraldIds.has(id));
      const addedItems          = this.selectedItems.filter(i => !originalEmeraldIds.has(i.emeraldId));

      // Validate that no existing open item was reduced below its already-settled (sold + returned) carats
      for (const mi of (memo.items || [])) {
        const remBefore = (mi.carats || 0) - (mi.returnedCarats || 0) - (mi.soldCarats || 0);
        if (remBefore > 0.001 && selectedByEmeraldId.has(mi.emeraldId)) {
          const updated = selectedByEmeraldId.get(mi.emeraldId);
          const settledCts = Number(((mi.soldCarats || 0) + (mi.returnedCarats || 0)).toFixed(3));
          if (Number(updated.carats || 0) + 0.001 < settledCts) {
            UI.showToast(`Cannot reduce Pudia #${(mi.emeraldSnapshot && mi.emeraldSnapshot.color) || 'N/A'} below settled amount (${settledCts.toFixed(2)} cts).`, true);
            return;
          }
        }
      }

      // Process updates & removals on open items while preserving any partially settled history
      const nextMemoItems = [];
      (memo.items || []).forEach(mi => {
        const remBefore = (mi.carats || 0) - (mi.returnedCarats || 0) - (mi.soldCarats || 0);
        if (remBefore <= 0.001) {
          // Locked / already resolved item: keep unchanged
          nextMemoItems.push(mi);
          return;
        }
        if (selectedByEmeraldId.has(mi.emeraldId)) {
          const updated = selectedByEmeraldId.get(mi.emeraldId);
          const settledCts = Number(((mi.soldCarats || 0) + (mi.returnedCarats || 0)).toFixed(3));
          const settledPcs = (mi.soldPieces || 0) + (mi.returnedPieces || 0);
          mi.carats = Number(Math.max(settledCts, Number(updated.carats || 0)).toFixed(3));
          mi.pieces = Math.max(settledPcs, Math.round(Number(updated.pieces || 0)));
          if (updated.emeraldSnapshot) mi.emeraldSnapshot = updated.emeraldSnapshot;
          nextMemoItems.push(mi);
        } else {
          // Item removed from open list: preserve settled portion if partial sale/return already occurred
          const settledCts = Number(((mi.soldCarats || 0) + (mi.returnedCarats || 0)).toFixed(3));
          const settledPcs = (mi.soldPieces || 0) + (mi.returnedPieces || 0);
          if (settledCts > 0.001) {
            mi.carats = settledCts;
            mi.pieces = settledPcs;
            nextMemoItems.push(mi);
          }
        }
      });

      // Process additions: append new items to memo.items
      addedItems.forEach(item => {
        nextMemoItems.push(item);
      });

      if (nextMemoItems.length === 0) {
        UI.showToast('Memo must have at least one Pudia.', true);
        return;
      }

      memo.items = nextMemoItems;

      // Update header fields
      const nowIso = new Date().toISOString();
      memo.brokerName = brokerName;
      memo.clientName = clientName || null;
      memo.date = date;
      memo.notes = notes;

      // Recalculate totalCarats and lifecycle status from all memo.items
      memo.totalCarats = Number(memo.items.reduce((sum, i) => sum + (i.carats || 0), 0).toFixed(3));
      const totalRemAfterEdit = memo.items.reduce((sum, i) => {
        return sum + Math.max(0, (i.carats || 0) - (i.returnedCarats || 0) - (i.soldCarats || 0));
      }, 0);
      if (totalRemAfterEdit <= 0.001) {
        const totalSoldAfter = memo.items.reduce((s, i) => s + (i.soldCarats || 0), 0);
        const totalRetAfter = memo.items.reduce((s, i) => s + (i.returnedCarats || 0), 0);
        if (totalSoldAfter > 0.001) {
          memo.status = totalRetAfter > 0.001 ? 'closed' : 'sold';
          memo.outcomeType = totalRetAfter > 0.001 ? 'partial-sale' : 'complete-sale';
        } else {
          memo.status = 'closed';
          memo.outcomeType = 'full-return';
        }
        memo.closedAt = memo.closedAt || nowIso;
      } else {
        memo.status = 'open';
        memo.closedAt = null;
      }

      memo.updatedAt = nowIso;
      const memoPushPromise = window.DBManager
        ? DBManager.saveItem('jewel_catalog_emerald_memos', memo, { awaitCloud: true })
        : Promise.resolve(true);

      DBManager.addLog(
        'EDIT', memo.id, `Memo ${memo.memoNumber}`,
        `Edited Memo ${memo.memoNumber}: ${removedEmeraldIds.length} Pudia(s) removed, ${addedItems.length} Pudia(s) added. Broker: "${brokerName}"${clientName ? `, Client: "${clientName}"` : ''}.`,
        []
      );

      this._pushToCloud(memo);

      try {
        this.editingMemoId = null;
        this.lockedMemoItems = [];
        this.originalOpenEmeraldIds = [];
        UI.closeModal('modal-create-memo');
        UI.showToast(`Memo ${memo.memoNumber} updated successfully.`);
        App.refreshAllDisplays();
        await DBManager.saveVault();
        await memoPushPromise;
      } catch (err) {
        UI.showToast(err.message, true);
      }
      return;
    }

    // ── CREATE MODE ───────────────────────────────────────────────────────────
    if (this.selectedItems.length === 0 && this.activeCreateSelectedId) {
      this.handleAddItemToSelected();
    }

    if (this.selectedItems.length === 0) {
      UI.showToast('Please add at least one Pudia to the memo.', true);
      return;
    }

    const totalCarats = Number(this.selectedItems.reduce((s, i) => s + i.carats, 0).toFixed(3));
    const memoNumber  = this.getNextMemoNumber();
    const seqMatch = (memoNumber || '').match(/M-(\d+)/);
    if (seqMatch && window.DBManager) {
      const seqNum = parseInt(seqMatch[1], 10);
      const settings = typeof DBManager.getSettings === 'function'
        ? DBManager.getSettings()
        : ((DBManager.database && DBManager.database.settings) || {});
      if (seqNum > Number(settings.lastEmeraldMemoSeq || 0)) {
        if (typeof DBManager.saveSettings === 'function') {
          DBManager.saveSettings({ ...settings, lastEmeraldMemoSeq: seqNum });
        } else if (DBManager.database && DBManager.database.settings) {
          DBManager.database.settings.lastEmeraldMemoSeq = seqNum;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const memo = {
      id: 'memo_' + Date.now(),
      memoNumber,
      brokerName,
      clientName: clientName || null,
      date,
      status: 'open',          // "open" | "returned" | "sold" | "closed"
      createdAt: nowIso,
      updatedAt: nowIso,
      closedAt: null,
      notes,
      items: this.selectedItems,
      totalCarats
    };

    if (!DBManager.database.memos) DBManager.database.memos = [];
    let memoPushPromise = Promise.resolve(true);
    if (window.DBManager) {
      memoPushPromise = DBManager.saveItem('jewel_catalog_emerald_memos', memo, { awaitCloud: true });
    } else {
      DBManager.database.memos.push(memo);
    }

    // Note: Stock weight is NOT deducted upon memo issuance (it remains in physical inventory valuation,
    // tagged as ON MEMO in the catalog view until actually sold).

    DBManager.addLog(
      'ADD', memo.id, `Memo ${memoNumber}`,
      `Issued memo ${memoNumber} to ${brokerName}${clientName ? ` (client: ${clientName})` : ''}: ${totalCarats.toFixed(2)} cts (${this.selectedItems.length} Pudia${this.selectedItems.length !== 1 ? 's' : ''})`,
      []
    );

    this._pushToCloud(memo);

    try {
      UI.closeModal('modal-create-memo');
      UI.showToast(`Memo ${memoNumber} issued to ${brokerName} — ${totalCarats.toFixed(2)} cts`);
      App.refreshAllDisplays();
      await DBManager.saveVault();
      await memoPushPromise;
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  // ── Memo List ────────────────────────────────────────────────────────────────

  renderMemoList(force = false) {
    const memos     = DBManager.getMemos();
    const openMemos = memos.filter(m => m.status === 'open');
    const totalOnMemo = openMemos.reduce((s, m) => {
      if (Array.isArray(m.items) && m.items.length > 0) {
        return s + m.items.reduce((isum, it) => {
          return isum + Math.max(0, (it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0));
        }, 0);
      }
      return s + (m.totalCarats || 0);
    }, 0);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Overdue count (> 7 days)
    const overdueCount = openMemos.filter(m => {
      const d = new Date((m.date || m.createdAt?.split('T')[0] || '') + 'T00:00:00');
      if (isNaN(d.getTime())) return false;
      const days = Math.floor((today - d) / (1000 * 60 * 60 * 24));
      return days > 7;
    }).length;

    // Update summary metrics
    const elCount = document.getElementById('metric-memo-open-count');
    const elCts   = document.getElementById('metric-memo-carats');
    const elOverdue = document.getElementById('metric-memo-overdue-count');
    if (elCount) elCount.textContent = openMemos.length;
    if (elCts)   elCts.textContent   = totalOnMemo.toFixed(2) + ' cts';
    if (elOverdue) elOverdue.textContent = overdueCount;

    // Read filters
    const statusFilter = document.getElementById('memo-filter-status');
    const searchInput  = document.getElementById('memo-search-input');
    const filterVal    = statusFilter ? statusFilter.value : '';
    const query        = searchInput  ? searchInput.value.toLowerCase().trim() : '';

    let filtered = memos.filter(m => {
      const d = new Date((m.date || m.createdAt?.split('T')[0] || '') + 'T00:00:00');
      const days = !isNaN(d.getTime()) ? Math.floor((today - d) / (1000 * 60 * 60 * 24)) : 0;
      const isOverdue = m.status === 'open' && days > 7;

      let matchStatus = !filterVal || m.status === filterVal;
      if (filterVal === 'overdue') {
        matchStatus = isOverdue;
      }

      const matchSearch = !query ||
        (m.brokerName  || '').toLowerCase().includes(query) ||
        (m.memoNumber  || '').toLowerCase().includes(query) ||
        (m.clientName  || '').toLowerCase().includes(query) ||
        (m.notes       || '').toLowerCase().includes(query) ||
        (m.items || []).some(it => {
          const snap = it.emeraldSnapshot || {};
          return ((snap.group || it.group || '').toLowerCase().includes(query)) ||
            (String(snap.color !== undefined ? snap.color : (it.color || '')).toLowerCase().includes(query)) ||
            ((snap.lustreGrade || it.lustreGrade || '').toLowerCase().includes(query)) ||
            ((snap.shape || it.shape || '').toLowerCase().includes(query));
        });
      return matchStatus && matchSearch;
    });

    // Newest first
    filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const tbody     = document.getElementById('memo-list-tbody');
    const emptyEl   = document.getElementById('memo-empty-state');
    if (!tbody) return;

    // Fingerprint check to prevent redundant DOM destruction and screen flickering
    const memoFingerprint = `${filterVal}|${query}|${filtered.length}|` +
      filtered.map(m => `${m.id}_${m.updatedAt || ''}_${m.status}_${m.totalCarats || 0}_${(m.items || []).map(it => `${it.carats || 0}:${it.soldCarats || 0}:${it.returnedCarats || 0}`).join(',')}`).join(';');

    if (!force && this._lastEmeraldMemoFingerprint === memoFingerprint && tbody.children.length > 0) {
      return;
    }
    this._lastEmeraldMemoFingerprint = memoFingerprint;

    // Preserve scroll position and lock tbody height to avoid scroll jump
    const scrollParent = tbody.closest('.scrollable-table') || tbody.closest('.table-container') || window;
    const prevScroll = scrollParent === window ? (window.scrollY || document.documentElement.scrollTop) : scrollParent.scrollTop;
    const prevHeight = tbody.offsetHeight;
    if (prevHeight > 0) tbody.style.minHeight = prevHeight + 'px';

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      tbody.style.minHeight = '';
      tbody.closest('table').classList.add('hidden');
      if (emptyEl) emptyEl.classList.remove('hidden');
      return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');
    tbody.closest('table').classList.remove('hidden');

    const statusStyle = {
      open:     { bg: 'rgba(80,200,120,0.15)', color: '#50c878' },
      returned: { bg: 'rgba(140,140,160,0.15)', color: 'var(--text-muted)' },
      sold:     { bg: 'rgba(212,175,55,0.15)',  color: 'var(--text-gold-dark)' },
      closed:   { bg: 'rgba(140,140,160,0.15)', color: 'var(--text-muted)' }
    };

    filtered.forEach(memo => {
      const d = new Date((memo.date || memo.createdAt?.split('T')[0] || '') + 'T00:00:00');
      const daysOpen = !isNaN(d.getTime()) ? Math.max(0, Math.floor((today - d) / (1000 * 60 * 60 * 24))) : 0;
      const dateFmt = !isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric'
      }) : (memo.date || '—');

      let badgeHtml = '';
      if (memo.status === 'open') {
        if (daysOpen > 7) {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(239,68,68,0.15);color:#ef4444;border:1px solid rgba(239,68,68,0.3);" title="${daysOpen} days open (Overdue)">🚨 Overdue (${daysOpen}d)</span>`;
        } else if (daysOpen >= 4) {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(245,158,11,0.15);color:#f59e0b;border:1px solid rgba(245,158,11,0.3);" title="${daysOpen} days open">⚠️ ${daysOpen}d open</span>`;
        } else {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(80,200,120,0.15);color:#50c878;border:1px solid rgba(80,200,120,0.3);" title="${daysOpen} days open">Active (${daysOpen}d)</span>`;
        }
      } else {
        const st = statusStyle[memo.status] || statusStyle.returned;
        badgeHtml = `<span style="display:inline-block;padding:2px 10px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:${st.bg};color:${st.color};">${memo.status}</span>`;
      }

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight:700;font-family:var(--font-serif);">${UI.escapeHtml(memo.memoNumber)}</td>
        <td>${dateFmt}</td>
        <td style="font-weight:600;">${UI.escapeHtml(memo.brokerName)}${memo.clientName ? `<br><span style="font-size:11px;font-weight:400;color:var(--text-muted);">Client: ${UI.escapeHtml(memo.clientName)}</span>` : ''}</td>
        <td style="text-align:right;font-weight:700;">${(memo.totalCarats || 0).toFixed(2)} cts</td>
        <td style="text-align:center;">${(memo.items || []).length}</td>
        <td>${badgeHtml}</td>
        <td>
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-secondary btn-small btn-view-memo">View</button>
            ${memo.status === 'open' ? `
              <button type="button" class="btn btn-secondary btn-small btn-whatsapp-memo" style="font-size:11px; white-space:nowrap; color:#25D366; border-color:rgba(37,211,102,0.4);" title="Send WhatsApp Reminder to Broker">
                <svg viewBox="0 0 24 24" width="12" height="12" style="vertical-align:-1px; fill:#25D366; margin-right:2px;">
                  <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm.01 1.67c4.54 0 8.24 3.7 8.24 8.24 0 2.2-.86 4.28-2.42 5.83a8.213 8.213 0 0 1-5.82 2.41c-1.47 0-2.92-.39-4.2-1.14l-.3-.18-3.12.82.83-3.04-.2-.31a8.188 8.188 0 0 1-1.25-4.39c0-4.54 3.7-8.24 8.24-8.24zm4.51 11.66c-.25-.12-1.47-.72-1.7-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.39-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.35-.77-1.85-.2-.49-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.84-.86 2.05 0 1.21.88 2.38 1 2.54.12.17 1.74 2.65 4.21 3.72.59.25 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.17-.48-.29z"/>
                </svg>
                WA
              </button>
              <button type="button" class="btn btn-primary btn-small btn-outcome-memo" style="font-size:11px; white-space:nowrap;">Outcome</button>
            ` : ''}
            ${(memo.items || []).some(it => (it.soldCarats || 0) > 0) ? `
              <button type="button" class="btn btn-secondary btn-small btn-reverse-memo" style="font-size:11px; white-space:nowrap; color:var(--text-gold-dark);">Reverse</button>
            ` : ''}
            <button type="button" class="btn btn-danger btn-small btn-delete-memo" style="font-size:11px;">Delete</button>
          </div>
        </td>
      `;

      tr.querySelector('.btn-view-memo').addEventListener('click', () => this.openMemoDetail(memo.id));
      const outcomeBtn = tr.querySelector('.btn-outcome-memo');
      if (outcomeBtn) outcomeBtn.addEventListener('click', () => this.openMemoOutcomeModal(memo.id));
      const waBtn = tr.querySelector('.btn-whatsapp-memo');
      if (waBtn) waBtn.addEventListener('click', () => this.openWhatsAppReminder(memo.id));
      const reverseBtn = tr.querySelector('.btn-reverse-memo');
      if (reverseBtn) reverseBtn.addEventListener('click', () => this.reverseSale(memo.id));
      const deleteBtn = tr.querySelector('.btn-delete-memo');
      if (deleteBtn) deleteBtn.addEventListener('click', () => this.deleteMemo(memo.id));

      tbody.appendChild(tr);
    });

    requestAnimationFrame(() => {
      tbody.style.minHeight = '';
      if (scrollParent === window) {
        window.scrollTo({ top: prevScroll, behavior: 'instant' });
      } else {
        scrollParent.scrollTop = prevScroll;
      }
    });
  },

  // ── Memo Detail ──────────────────────────────────────────────────────────────

  openMemoDetail(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    const dateFmt = new Date(memo.date + 'T00:00:00').toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric'
    });

    document.getElementById('memo-detail-number').textContent      = memo.memoNumber;
    document.getElementById('memo-detail-broker').textContent      = memo.brokerName;
    document.getElementById('memo-detail-date').textContent        = dateFmt;
    document.getElementById('memo-detail-status').textContent      = memo.status.toUpperCase();
    document.getElementById('memo-detail-notes').textContent       = memo.notes || '—';
    document.getElementById('memo-detail-total-carats').textContent = (memo.totalCarats || 0).toFixed(2) + ' cts';

    // Client name — show row if populated, hide if not
    const clientRowEl = document.getElementById('memo-detail-client-row');
    const clientEl    = document.getElementById('memo-detail-client');
    if (clientEl) clientEl.textContent = memo.clientName || '—';
    if (clientRowEl) clientRowEl.style.display = memo.clientName ? '' : 'none';

    if (memo.closedAt) {
      document.getElementById('memo-detail-closed-at').textContent =
        new Date(memo.closedAt).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
      document.getElementById('memo-detail-closed-row').classList.remove('hidden');
    } else {
      document.getElementById('memo-detail-closed-row').classList.add('hidden');
    }

    // Items table
    const tbody = document.getElementById('memo-detail-items-tbody');
    tbody.innerHTML = '';
    (memo.items || []).forEach((item, index) => {
      const snap = item.emeraldSnapshot || {};
      
      const rCarats = item.returnedCarats || 0;
      const sCarats = item.soldCarats || 0;
      const remCarats = Math.max(0, Number((item.carats - rCarats - sCarats).toFixed(3)));

      const rPieces = item.returnedPieces || 0;
      const sPieces = item.soldPieces || 0;
      const remPieces = Math.max(0, (item.pieces || 0) - rPieces - sPieces);

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="padding:10px 12px;">${UI.escapeHtml(snap.group || '—')}</td>
        <td style="padding:10px 12px;text-align:center;font-weight:700;color:var(--text-gold-dark);">#${snap.color || 'N/A'}</td>
        <td style="padding:10px 12px;">${UI.escapeHtml(snap.shape || '—')}${snap.stockType === 'Single Pieces' ? '' : ` / ${UI.escapeHtml(snap.lustreGrade || '—')}`}</td>
        <td style="padding:10px 12px;text-align:right;">${(item.carats || 0).toFixed(2)} cts<br><span style="font-size:10px;color:var(--text-muted);">${item.pieces || '—'} pcs</span></td>
        <td style="padding:10px 12px;text-align:right;color:var(--text-muted);">${rCarats > 0 ? `${rCarats.toFixed(2)} cts<br><span style="font-size:10px;">${rPieces} pcs</span>` : '—'}</td>
        <td style="padding:10px 12px;text-align:right;color:var(--text-gold-dark);">${sCarats > 0 ? `${sCarats.toFixed(2)} cts<br><span style="font-size:10px;">${sPieces} pcs</span>` : '—'}</td>
        <td style="padding:10px 12px;text-align:right;font-weight:700;color:var(--text-main);">${remCarats > 0 ? `${remCarats.toFixed(2)} cts<br><span style="font-size:10px;font-weight:normal;color:var(--text-muted);">${remPieces} pcs</span>` : '<span style="color:var(--success-green);font-size:11px;">CLOSED</span>'}</td>
        <td style="padding:10px 12px;text-align:center;">
          ${memo.status === 'open' && remCarats > 0 ? `
            <div style="display:flex;gap:4px;justify-content:center;">
              <button type="button" class="btn btn-secondary btn-small btn-row-return" style="font-size:10px;padding:3px 6px;" data-index="${index}">Return</button>
              <button type="button" class="btn btn-primary btn-small btn-row-sell" style="font-size:10px;padding:3px 6px;" data-index="${index}">Sold</button>
            </div>
          ` : '—'}
        </td>
      `;

      if (memo.status === 'open' && remCarats > 0) {
        tr.querySelector('.btn-row-return').addEventListener('click', () => this.openMemoActionInputModal(memo.id, index, 'returned'));
        tr.querySelector('.btn-row-sell').addEventListener('click', () => this.openMemoActionInputModal(memo.id, index, 'sold'));
      }

      tbody.appendChild(tr);
    });

    // Action buttons
    const actionsEl = document.getElementById('memo-detail-actions');
    if (actionsEl) {
      actionsEl.innerHTML = `
        ${memo.status === 'open' ? `
          <button type="button" class="btn btn-secondary" id="btn-detail-whatsapp" style="font-size:12px;color:#25D366;border-color:rgba(37,211,102,0.4);" title="Send WhatsApp Reminder">
            <svg viewBox="0 0 24 24" width="14" height="14" style="vertical-align:-2px;margin-right:4px;fill:#25D366;">
              <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm.01 1.67c4.54 0 8.24 3.7 8.24 8.24 0 2.2-.86 4.28-2.42 5.83a8.213 8.213 0 0 1-5.82 2.41c-1.47 0-2.92-.39-4.2-1.14l-.3-.18-3.12.82.83-3.04-.2-.31a8.188 8.188 0 0 1-1.25-4.39c0-4.54 3.7-8.24 8.24-8.24zm4.51 11.66c-.25-.12-1.47-.72-1.7-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.39-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.35-.77-1.85-.2-.49-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.84-.86 2.05 0 1.21.88 2.38 1 2.54.12.17 1.74 2.65 4.21 3.72.59.25 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.17-.48-.29z"/>
            </svg>
            WhatsApp Reminder
          </button>
          <button type="button" class="btn btn-secondary" id="btn-detail-edit" style="font-size:12px;">✏️ Edit Memo</button>
          <button type="button" class="btn btn-primary" id="btn-detail-outcome" style="min-width:140px;">
            Record Outcome
          </button>
        ` : ''}
        ${(memo.items || []).some(it => (it.soldCarats || 0) > 0) ? `
          <button type="button" class="btn btn-secondary" id="btn-detail-reverse" style="color:var(--text-gold-dark);">
            Reverse Sale
          </button>
        ` : ''}
        <button type="button" class="btn btn-danger" id="btn-detail-delete">
          Delete Memo
        </button>
      `;
      const btnWa = document.getElementById('btn-detail-whatsapp');
      if (btnWa) {
        btnWa.addEventListener('click', () => {
          this.openWhatsAppReminder(memo.id);
        });
      }
      const btnEdit = document.getElementById('btn-detail-edit');
      if (btnEdit) {
        btnEdit.addEventListener('click', () => {
          this.openEditMemoModal(memo.id);
        });
      }
      const btnOutcome = document.getElementById('btn-detail-outcome');
      if (btnOutcome) {
        btnOutcome.addEventListener('click', () => {
          UI.closeModal('modal-memo-detail');
          this.openMemoOutcomeModal(memo.id);
        });
      }
      const btnReverse = document.getElementById('btn-detail-reverse');
      if (btnReverse) {
        btnReverse.addEventListener('click', () => {
          UI.closeModal('modal-memo-detail');
          this.reverseSale(memo.id);
        });
      }
      const btnDelete = document.getElementById('btn-detail-delete');
      if (btnDelete) {
        btnDelete.addEventListener('click', () => {
          this.deleteMemo(memo.id);
        });
      }
    }

    UI.openModal('modal-memo-detail');
  },

  /**
   * Generates and previews a 1-tap WhatsApp reminder message for an Emerald Memo
   */
  openWhatsAppReminder(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    const d = new Date((memo.date || memo.createdAt?.split('T')[0] || '') + 'T00:00:00');
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const daysOpen = !isNaN(d.getTime()) ? Math.max(0, Math.floor((today - d) / (1000 * 60 * 60 * 24))) : 0;
    const dateFmt = !isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric'
    }) : (memo.date || '—');

    // Build items bullet points
    const lines = (memo.items || []).map(it => {
      const rem = Math.max(0, Number(((it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0)).toFixed(3)));
      const snap = it.emeraldSnapshot || {};
      const desc = `#${snap.color || it.color || 'N/A'} ${snap.group || it.group || ''} (${snap.shape || it.shape || 'Emerald'}${snap.lustreGrade ? ', ' + snap.lustreGrade : ''})`;
      return `• ${desc}: *${rem.toFixed(2)} cts*`;
    });

    const totalRemaining = (memo.items || []).reduce((sum, it) => {
      return sum + Math.max(0, (it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0));
    }, 0);

    const message = 
`*JEWEL VAULT — EMERALD MEMO RETURN REMINDER*

Namaste ${memo.brokerName || 'Sir'},
This is a gentle reminder regarding Emerald Approval Memo *#${memo.memoNumber}* issued on *${dateFmt}* (${daysOpen} day${daysOpen === 1 ? '' : 's'} open).

*Pending Goods on Memo:*
${lines.join('\n')}
*Total Outstanding:* *${totalRemaining.toFixed(2)} cts*

Kindly provide a client update or arrange for the return of the emerald parcel today.

Thank you,
*Jewel Vault*`;

    UI.openWhatsAppReminderModal({
      partyName: memo.brokerName || 'Broker',
      phone: memo.brokerPhone || '',
      reference: `Emerald Memo #${memo.memoNumber}`,
      daysOpen,
      message,
      onSavePhone: (phone) => {
        memo.brokerPhone = phone;
        memo.updatedAt = new Date().toISOString();
        if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);
        this._pushToCloud(memo);
        DBManager.saveVault();
      }
    });
  },

  // ── Single Item Action Form (Partial Return / Sale) ──────────────────────────

  openMemoActionInputModal(memoId, itemIndex, actionType) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    this.activeActionContext = { memoId, itemIndex, actionType };

    const titleEl    = document.getElementById('memo-action-title');
    const subtitleEl = document.getElementById('memo-action-subtitle');
    const selectorGroup = document.getElementById('memo-action-item-selector-group');
    const itemSelect = document.getElementById('memo-action-item-select');
    const caratsInp  = document.getElementById('memo-action-carats');
    const piecesInp  = document.getElementById('memo-action-pieces');

    titleEl.textContent = actionType === 'sold' ? 'Mark Goods as Sold' : 'Return Goods to Stock';

    // Reset dropdown change listener
    itemSelect.onchange = null;

    if (itemIndex !== null && itemIndex !== undefined) {
      // Direct item-level action (from details modal)
      selectorGroup.classList.add('hidden');
      const item = memo.items[itemIndex];
      const gradeHtml = item.emeraldSnapshot.stockType === 'Single Pieces' ? '' : `<br><strong>Grade:</strong> ${item.emeraldSnapshot.lustreGrade || '—'}`;
      subtitleEl.innerHTML = `<strong>Pudia:</strong> #${item.emeraldSnapshot.color || 'N/A'} (${item.emeraldSnapshot.group || '—'})${gradeHtml}`;
      this.setupActionInputRanges(item);
    } else {
      // Memo-level action (from main list view)
      selectorGroup.classList.remove('hidden');
      subtitleEl.innerHTML = `<strong>Memo:</strong> ${memo.memoNumber} | <strong>Broker:</strong> ${memo.brokerName}`;
      
      // Populate dropdown
      itemSelect.innerHTML = '<option value="all">-- Entire Memo (All Remaining Items) --</option>';
      memo.items.forEach((item, idx) => {
        const remCts = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
        if (remCts > 0) {
          const opt = document.createElement('option');
          opt.value = idx;
          opt.textContent = `#${item.emeraldSnapshot.color || 'N/A'} - ${item.emeraldSnapshot.group || '—'} (${remCts.toFixed(2)} cts left)`;
          itemSelect.appendChild(opt);
        }
      });

      // Update inputs based on dropdown selection
      const updateSelection = () => {
        const selectedVal = itemSelect.value;
        if (selectedVal === 'all') {
          // Bulk action totals
          const totalRemCarats = memo.items.reduce((sum, it) => sum + Math.max(0, Number((it.carats - (it.returnedCarats || 0) - (it.soldCarats || 0)).toFixed(3))), 0);
          const totalRemPieces = memo.items.reduce((sum, it) => sum + Math.max(0, (it.pieces || 0) - (it.returnedPieces || 0) - (it.soldPieces || 0)), 0);
          
          caratsInp.value = totalRemCarats.toFixed(3);
          caratsInp.max = totalRemCarats;
          caratsInp.disabled = true; // disable edits for bulk full memo action
          piecesInp.value = totalRemPieces;
          piecesInp.max = totalRemPieces;
          piecesInp.disabled = true;
          document.getElementById('memo-action-carats-max-label').textContent = `Total remaining: ${totalRemCarats.toFixed(2)} cts`;
          document.getElementById('memo-action-pieces-max-label').textContent = `Total remaining: ${totalRemPieces} pcs`;
        } else {
          // Specific item selected
          const idx = parseInt(selectedVal, 10);
          const item = memo.items[idx];
          caratsInp.disabled = false;
          piecesInp.disabled = false;
          this.setupActionInputRanges(item);
        }
      };

      itemSelect.onchange = updateSelection;
      updateSelection();
    }

    UI.openModal('modal-memo-action-input');
  },

  setupActionInputRanges(item) {
    const caratsInp = document.getElementById('memo-action-carats');
    const piecesInp = document.getElementById('memo-action-pieces');
    const remCarats = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
    const remPieces = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));

    caratsInp.value = remCarats;
    caratsInp.max = remCarats;
    document.getElementById('memo-action-carats-max-label').textContent = `Max: ${remCarats.toFixed(2)} cts`;

    piecesInp.value = remPieces;
    piecesInp.max = remPieces;
    document.getElementById('memo-action-pieces-max-label').textContent = `Max: ${remPieces} pcs`;
  },

  async handleSaveMemoAction() {
    if (!this.activeActionContext) return;
    const { memoId, itemIndex, actionType } = this.activeActionContext;

    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    const itemSelect = document.getElementById('memo-action-item-select');
    const selectedVal = (itemIndex !== null && itemIndex !== undefined) ? String(itemIndex) : itemSelect.value;

    if (selectedVal === 'all') {
      // Bulk closure of entire remaining items
      UI.closeModal('modal-memo-action-input');
      
      // Re-enable inputs just in case they were disabled
      document.getElementById('memo-action-carats').disabled = false;
      document.getElementById('memo-action-pieces').disabled = false;
      
      this.handleCloseMemo(memoId, actionType);
      return;
    }

    const idx = parseInt(selectedVal, 10);
    const item = memo.items[idx];
    if (!item) return;

    const inputCarats = Number(document.getElementById('memo-action-carats').value || 0);
    const inputPieces = Number(document.getElementById('memo-action-pieces').value || 0);

    const remCarats = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
    const remPieces = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));

    if (inputCarats <= 0) {
      UI.showToast('Please enter a valid weight in carats.', true);
      return;
    }
    if (inputCarats > remCarats + 0.001) {
      UI.showToast(`Cannot process more than remaining carats (${remCarats.toFixed(2)} cts).`, true);
      return;
    }
    if (inputPieces > remPieces) {
      UI.showToast(`Cannot process more than remaining pieces (${remPieces} pcs).`, true);
      return;
    }

    // Re-enable fields to prevent form reset bugs later
    document.getElementById('memo-action-carats').disabled = false;
    document.getElementById('memo-action-pieces').disabled = false;

    // Apply change
    if (actionType === 'returned') {
      item.returnedCarats = Number(((item.returnedCarats || 0) + inputCarats).toFixed(3));
      item.returnedPieces = (item.returnedPieces || 0) + inputPieces;
      // No physical stock addition needed (carats were never deducted on issue)
    } else {
      item.soldCarats = Number(((item.soldCarats || 0) + inputCarats).toFixed(3));
      item.soldPieces = (item.soldPieces || 0) + inputPieces;

      if (!Array.isArray(memo.saleHistory)) memo.saleHistory = [];
      const activeRate = Number(memo.saleRate || 0);
      memo.saleHistory.push({
        date: new Date().toISOString().split('T')[0],
        carats: Number(inputCarats.toFixed(3)),
        pieces: inputPieces,
        rate: activeRate > 0 ? activeRate : null,
        value: activeRate > 0 ? Math.round(activeRate * inputCarats) : null,
        notes: ''
      });

      // Permanently deduct sold goods from inventory stock
      const emerald = DBManager.database.emeralds.find(e => e.id === item.emeraldId);
      if (emerald) {
        this.deductStockFromEmerald(emerald, inputCarats, inputPieces);
        if (window.DBManager) DBManager.saveItem('jewel_catalog_emeralds', emerald);
      }
    }

    // Check if entire memo is fully completed
    const totalRemaining = memo.items.reduce((sum, it) => {
      const rem = it.carats - (it.returnedCarats || 0) - (it.soldCarats || 0);
      return sum + Math.max(0, rem);
    }, 0);

    let isDeleted = false;
    if (totalRemaining <= 0.001) {
      const totalSold = memo.items.reduce((sum, it) => sum + (it.soldCarats || 0), 0);
      if (totalSold <= 0.001) {
        // Delete memo completely since everything has been returned!
        if (window.DBManager) {
          DBManager.deleteItem('jewel_catalog_emerald_memos', memo.id);
        } else {
          DBManager.database.memos = DBManager.database.memos.filter(m => m.id !== memo.id);
        }
        isDeleted = true;
      } else {
        const totalReturned = memo.items.reduce((sum, it) => sum + (it.returnedCarats || 0), 0);
        if (totalReturned > 0.001) {
          memo.status = 'closed';
          memo.outcomeType = 'partial-sale';
        } else {
          memo.status = 'sold';
          memo.outcomeType = 'complete-sale';
        }
        memo.closedAt = new Date().toISOString();
        memo.updatedAt = new Date().toISOString();
        if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);
      }
    } else {
      if (actionType === 'sold') {
        memo.outcomeType = 'partial-sale';
      }
      memo.updatedAt = new Date().toISOString();
      if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);
    }

    DBManager.addLog(
      actionType === 'sold' ? 'DELETE' : 'EDIT',
      memo.id,
      `Memo ${memo.memoNumber}`,
      `Processed partial ${actionType} on Memo ${memo.memoNumber}: ${inputCarats.toFixed(2)} cts of Pudia #${item.emeraldSnapshot.color || 'N/A'}.`,
      []
    );

    try {
      await DBManager.saveVault();
      UI.closeModal('modal-memo-action-input');
      
      if (isDeleted) {
        UI.closeModal('modal-memo-detail');
        UI.showToast(`Memo ${memo.memoNumber} has been fully returned and deleted.`);
        this._pushToCloud(null, true, memo.id);
      } else {
        UI.showToast(`Successfully processed partial ${actionType} — ${inputCarats.toFixed(2)} cts`);
        this._pushToCloud(memo);
      }
      
      // Update UI displays
      App.refreshAllDisplays();

      // Re-render detail modal to stay open with new data if not deleted and itemIndex was passed
      if (!isDeleted && itemIndex !== null && itemIndex !== undefined) {
        this.openMemoDetail(memo.id);
      }
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  // ── Close Memo (Return / Sell All Remaining) ──────────────────────────────────

  handleCloseMemo(memoId, action) {
    const memos = DBManager.getMemos();
    const memo  = memos.find(m => m.id === memoId);
    if (!memo || memo.status !== 'open') return;

    const actionLabel = action === 'sold'
      ? 'mark ALL remaining goods as Sold — this will permanently deduct them from stock'
      : 'mark ALL remaining goods as Returned — they will return into company stock';

    UI.confirm(
      `Are you sure you want to ${actionLabel}?\n\nMemo: ${memo.memoNumber} | Broker: ${memo.brokerName}`,
      async () => {
        memo.status   = action;
        memo.closedAt = new Date().toISOString();
        let closedSoldCts = 0;
        let closedSoldPcs = 0;

        (memo.items || []).forEach(item => {
          const rem = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
          const remPcs = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
          if (rem <= 0) return;

          if (action === 'sold') {
            item.soldCarats = Number(((item.soldCarats || 0) + rem).toFixed(3));
            item.soldPieces = (item.soldPieces || 0) + remPcs;
            closedSoldCts += rem;
            closedSoldPcs += remPcs;

            // Deduct sold goods from emerald inventory stock
            const emerald = DBManager.database.emeralds.find(e => e.id === item.emeraldId);
            if (emerald) {
              this.deductStockFromEmerald(emerald, rem, remPcs);
              if (window.DBManager) DBManager.saveItem('jewel_catalog_emeralds', emerald);
            }
          } else {
            item.returnedCarats = Number(((item.returnedCarats || 0) + rem).toFixed(3));
            item.returnedPieces = (item.returnedPieces || 0) + remPcs;
          }
        });

        if (action === 'sold' && closedSoldCts > 0) {
          if (!Array.isArray(memo.saleHistory)) memo.saleHistory = [];
          const activeRate = Number(memo.saleRate || 0);
          memo.saleHistory.push({
            date: new Date().toISOString().split('T')[0],
            carats: Number(closedSoldCts.toFixed(3)),
            pieces: closedSoldPcs,
            rate: activeRate > 0 ? activeRate : null,
            value: activeRate > 0 ? Math.round(activeRate * closedSoldCts) : null,
            notes: ''
          });
        }

        // After processing remaining items, check if it was fully returned without any sales
        const totalSold = memo.items.reduce((sum, it) => sum + (it.soldCarats || 0), 0);
        const totalReturned = memo.items.reduce((sum, it) => sum + (it.returnedCarats || 0), 0);
        let isDeleted = false;

        if (totalSold <= 0.001) {
          // Delete memo completely
          if (window.DBManager) {
            DBManager.deleteItem('jewel_catalog_emerald_memos', memo.id);
          } else {
            DBManager.database.memos = DBManager.database.memos.filter(m => m.id !== memo.id);
          }
          isDeleted = true;
        } else {
          memo.status   = totalReturned > 0.001 ? 'closed' : 'sold';
          memo.outcomeType = totalReturned > 0.001 ? 'partial-sale' : 'complete-sale';
          memo.closedAt = new Date().toISOString();
          memo.updatedAt = new Date().toISOString();
          if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);
        }

        DBManager.addLog(
          isDeleted || action === 'sold' ? 'DELETE' : 'EDIT',
          memo.id,
          `Memo ${memo.memoNumber}`,
          isDeleted 
            ? `Memo ${memo.memoNumber} (${memo.brokerName}) fully returned and deleted.`
            : `Memo ${memo.memoNumber} (${memo.brokerName}) fully closed as ${action}.`,
          []
        );

        try {
          await DBManager.saveVault();
          if (isDeleted) {
            UI.closeModal('modal-memo-detail');
            UI.showToast(`Memo ${memo.memoNumber} fully returned and deleted.`);
            this._pushToCloud(null, true, memo.id);
          } else {
            UI.showToast(`Memo ${memo.memoNumber} fully closed as ${action}.`);
            this._pushToCloud(memo);
          }
          App.refreshAllDisplays();
        } catch (err) {
          UI.showToast(err.message, true);
        }
      }
    );
  },

  // ── Outcome Modal ─────────────────────────────────────────────────────────

  openMemoOutcomeModal(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    this.activeOutcomeContext = { memoId, selectedOutcome: null };

    // Subtitle
    const issuedDate = new Date(memo.date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    document.getElementById('memo-outcome-subtitle').textContent =
      `${memo.memoNumber} · ${memo.brokerName} · ${(memo.totalCarats || 0).toFixed(2)} cts · Issued ${issuedDate}`;

    // Reset card states
    ['outcome-card-sale', 'outcome-card-partial', 'outcome-card-return'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active-sale', 'active-partial', 'active-return');
    });

    // Hide all sections
    document.querySelectorAll('.outcome-section').forEach(s => s.classList.remove('active'));

    // Reset all inputs
    ['outcome-sale-rate', 'outcome-sale-date', 'outcome-sale-notes',
     'outcome-partial-sale-rate', 'outcome-partial-sale-date', 'outcome-partial-notes',
     'outcome-return-notes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    // Disable confirm & clear errors
    const btnSave = document.getElementById('btn-save-memo-outcome');
    if (btnSave) btnSave.disabled = true;
    const msg = document.getElementById('memo-outcome-validation-msg');
    if (msg) msg.textContent = '';

    UI.openModal('modal-memo-outcome');
  },

  handleOutcomeSelect(outcome) {
    if (!this.activeOutcomeContext) return;
    const memo = DBManager.getMemos().find(m => m.id === this.activeOutcomeContext.memoId);
    if (!memo) return;

    this.activeOutcomeContext.selectedOutcome = outcome;

    // Clear card active states
    document.getElementById('outcome-card-sale').classList.remove('active-sale', 'active-partial', 'active-return');
    document.getElementById('outcome-card-partial').classList.remove('active-sale', 'active-partial', 'active-return');
    document.getElementById('outcome-card-return').classList.remove('active-sale', 'active-partial', 'active-return');

    // Apply active class
    if (outcome === 'complete-sale')  document.getElementById('outcome-card-sale').classList.add('active-sale');
    if (outcome === 'partial-sale')   document.getElementById('outcome-card-partial').classList.add('active-partial');
    if (outcome === 'full-return')    document.getElementById('outcome-card-return').classList.add('active-return');

    // Hide all input sections
    document.querySelectorAll('.outcome-section').forEach(s => s.classList.remove('active'));

    // Show & populate relevant section
    if (outcome === 'complete-sale') {
      this._renderCompleteSaleSummary(memo);
      document.getElementById('outcome-section-complete-sale').classList.add('active');
    } else if (outcome === 'partial-sale') {
      this._renderPartialSaleTable(memo);
      document.getElementById('outcome-section-partial-sale').classList.add('active');
    } else if (outcome === 'full-return') {
      this._renderFullReturnSummary(memo);
      document.getElementById('outcome-section-full-return').classList.add('active');
    }

    // Clear validation message and enable confirm
    const msg = document.getElementById('memo-outcome-validation-msg');
    if (msg) msg.textContent = '';
    const btnSave = document.getElementById('btn-save-memo-outcome');
    if (btnSave) btnSave.disabled = false;
  },

  _renderCompleteSaleSummary(memo) {
    let totalRem = 0, totalRemPcs = 0;
    const pudiaLines = [];

    (memo.items || []).forEach(item => {
      const rem = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      const remPcs = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
      if (rem > 0) {
        totalRem += rem;
        totalRemPcs += remPcs;
        const snap = item.emeraldSnapshot || {};
        pudiaLines.push(`#${snap.color || 'N/A'} &mdash; ${UI.escapeHtml(snap.group || '—')} (${rem.toFixed(2)} cts)`);
      }
    });

    document.getElementById('outcome-sale-summary').innerHTML = `
      <div class="outcome-summary-row">
        <span style="color:var(--text-muted);">Carats to be marked as sold:</span>
        <span style="font-size:20px; font-weight:800; color:#30D158;">${totalRem.toFixed(2)} cts</span>
      </div>
      <div class="outcome-summary-row">
        <span style="color:var(--text-muted);">Pieces:</span>
        <span style="font-weight:600;">${totalRemPcs} pcs</span>
      </div>
      ${pudiaLines.length > 0 ? `
      <div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-light); font-size:12px; color:var(--text-muted); display:flex; flex-direction:column; gap:3px;">
        ${pudiaLines.map(l => `<span>${l}</span>`).join('')}
      </div>` : ''}
      <div style="margin-top:10px; padding:8px 12px; background:rgba(48,209,88,0.08); border:1px solid rgba(48,209,88,0.3); border-radius:6px; font-size:12px; color:#30D158; font-weight:600;">
        ⚡ These carats will be permanently deducted from stock.
      </div>
    `;
  },

  _renderPartialSaleTable(memo) {
    const tbody = document.getElementById('outcome-partial-tbody');
    tbody.innerHTML = '';

    (memo.items || []).forEach((item, idx) => {
      const rem = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      if (rem <= 0) return;

      const snap = item.emeraldSnapshot || {};
      const gradeText = snap.stockType === 'Single Pieces' ? '' : ` · ${UI.escapeHtml(snap.lustreGrade || '—')}`;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <span style="font-weight:700; color:var(--text-gold-dark);">#${snap.color || 'N/A'}</span><br>
          <span style="font-size:10px; color:var(--text-muted);">${UI.escapeHtml(snap.group || '—')} · ${UI.escapeHtml(snap.shape || '—')}${gradeText}</span>
        </td>
        <td style="text-align:right; color:var(--text-muted);">${(item.carats || 0).toFixed(2)}</td>
        <td style="text-align:right; font-weight:700;">${rem.toFixed(2)} cts</td>
        <td style="text-align:right;">
          <input type="number" class="outcome-partial-input outcome-sold-input"
            data-idx="${idx}" data-rem="${rem}"
            min="0" max="${rem}" step="0.001" value="0">
        </td>
        <td style="text-align:right;">
          <input type="number" class="outcome-partial-input outcome-returned-input"
            data-idx="${idx}" data-rem="${rem}"
            min="0" max="${rem}" step="0.001" value="0">
        </td>
        <td style="text-align:center;" id="outcome-partial-rem-${idx}">
          <span style="font-weight:700; font-size:13px;">${rem.toFixed(2)}</span>
        </td>
      `;

      const soldInput = tr.querySelector('.outcome-sold-input');
      const retInput  = tr.querySelector('.outcome-returned-input');

      const updateRow = () => {
        const sold = Number(soldInput.value || 0);
        const ret  = Number(retInput.value || 0);
        const after = Number((rem - sold - ret).toFixed(3));
        const remCell = document.getElementById(`outcome-partial-rem-${idx}`);
        if (!remCell) return;

        // Highlight error state if over-allocated
        const isOver = sold + ret > rem + 0.001;
        soldInput.classList.toggle('input-error', isOver);
        retInput.classList.toggle('input-error', isOver);

        if (isOver) {
          remCell.innerHTML = `<span style="color:var(--danger-red); font-weight:700; font-size:11px;">⚠ Exceeds</span>`;
        } else if (after <= 0) {
          remCell.innerHTML = `<span style="color:#30D158; font-weight:700; font-size:11px;">CLOSED ✓</span>`;
        } else {
          remCell.innerHTML = `<span style="font-weight:700; font-size:13px;">${after.toFixed(2)}</span>`;
        }
      };

      soldInput.addEventListener('input', updateRow);
      retInput.addEventListener('input', updateRow);

      tbody.appendChild(tr);
    });

    if (tbody.children.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--text-muted);">No remaining items on this memo.</td></tr>';
    }
  },

  _renderFullReturnSummary(memo) {
    let totalRem = 0, totalRemPcs = 0;
    (memo.items || []).forEach(item => {
      totalRem    += Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      totalRemPcs += Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
    });

    document.getElementById('outcome-return-summary').innerHTML = `
      <div style="font-size:36px; margin-bottom:10px;">↩️</div>
      <div style="font-size:16px; font-weight:700; color:var(--text-main); margin-bottom:6px;">
        ${totalRem.toFixed(2)} cts · ${totalRemPcs} pcs returned to stock
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">
        All remaining goods will be returned. No stock changes. Memo will be deleted.
      </div>
      <div style="display:inline-block; padding:6px 16px; background:rgba(140,140,160,0.1); border:1px solid rgba(140,140,160,0.3); border-radius:20px; font-size:11px; color:var(--text-muted); font-weight:700;">
        Broker: ${UI.escapeHtml(memo.brokerName)}
      </div>
    `;
  },

  async handleSaveOutcome() {
    if (!this.activeOutcomeContext) return;
    const { memoId, selectedOutcome } = this.activeOutcomeContext;
    const validationMsg = document.getElementById('memo-outcome-validation-msg');
    if (validationMsg) validationMsg.textContent = '';

    if (!selectedOutcome) {
      if (validationMsg) validationMsg.textContent = 'Please select an outcome above.';
      return;
    }

    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    if (selectedOutcome === 'complete-sale') {
      await this._executeCompleteSale(memo);
    } else if (selectedOutcome === 'partial-sale') {
      await this._executePartialSale(memo, validationMsg);
    } else if (selectedOutcome === 'full-return') {
      await this._executeFullReturn(memo);
    }
  },

  async _executeCompleteSale(memo) {
    const saleRate = Number(document.getElementById('outcome-sale-rate').value || 0);
    const saleDate = document.getElementById('outcome-sale-date').value || '';
    const saleNotes = (document.getElementById('outcome-sale-notes').value || '').trim();

    let totalSoldCts = 0;
    let totalSoldPcs = 0;

    (memo.items || []).forEach(item => {
      const rem    = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      const remPcs = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
      if (rem <= 0) return;

      item.soldCarats = Number(((item.soldCarats || 0) + rem).toFixed(3));
      item.soldPieces = (item.soldPieces || 0) + remPcs;
      totalSoldCts   += rem;
      totalSoldPcs   += remPcs;

      // Permanently deduct sold goods from emerald inventory stock
      const emerald = DBManager.database.emeralds.find(e => e.id === item.emeraldId);
      if (emerald) {
        this.deductStockFromEmerald(emerald, rem, remPcs);
        if (window.DBManager) DBManager.saveItem('jewel_catalog_emeralds', emerald);
      }
    });

    if (totalSoldCts > 0) {
      if (!Array.isArray(memo.saleHistory)) memo.saleHistory = [];
      memo.saleHistory.push({
        date: saleDate || new Date().toISOString().split('T')[0],
        carats: Number(totalSoldCts.toFixed(3)),
        pieces: totalSoldPcs,
        rate: saleRate > 0 ? saleRate : null,
        value: saleRate > 0 ? Math.round(saleRate * totalSoldCts) : null,
        notes: saleNotes || ''
      });
    }

    const totalRetAll = (memo.items || []).reduce((s, it) => s + (it.returnedCarats || 0), 0);
    memo.status      = totalRetAll > 0.001 ? 'closed' : 'sold';
    memo.closedAt    = new Date().toISOString();
    memo.updatedAt   = new Date().toISOString();
    memo.outcomeType = totalRetAll > 0.001 ? 'partial-sale' : 'complete-sale';
    if (saleRate > 0) memo.saleRate = saleRate;
    if (saleDate)     memo.saleDate = saleDate;
    if (saleNotes)    memo.outcomeNotes = saleNotes;
    if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);

    const rateNote = saleRate > 0 ? ` · Rate: ₹${saleRate.toLocaleString('en-IN')}/ct · Total: ₹${(saleRate * totalSoldCts).toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '';
    DBManager.addLog('DELETE', memo.id, `Memo ${memo.memoNumber}`,
      `Complete Sale: Memo ${memo.memoNumber} (${memo.brokerName}) — ${totalSoldCts.toFixed(2)} cts sold.${rateNote}`, []);

    try {
      await DBManager.saveVault();
      this._pushToCloud(memo);
      UI.closeModal('modal-memo-outcome');
      UI.showToast(`💰 Memo ${memo.memoNumber} — Complete Sale recorded. ${totalSoldCts.toFixed(2)} cts sold.`);
      App.refreshAllDisplays();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  async _executePartialSale(memo, validationMsg) {
    const soldInputs = document.querySelectorAll('#outcome-partial-tbody .outcome-sold-input');
    const retInputs  = document.querySelectorAll('#outcome-partial-tbody .outcome-returned-input');

    let hasAnyAction = false;
    let errorMsg     = null;
    const rowData    = [];

    soldInputs.forEach((soldInp, i) => {
      const retInp  = retInputs[i];
      const idx     = parseInt(soldInp.dataset.idx, 10);
      const rem     = parseFloat(soldInp.dataset.rem);
      const soldVal = Math.max(0, Number(soldInp.value || 0));
      const retVal  = Math.max(0, Number(retInp.value || 0));

      if (soldVal > 0 || retVal > 0) hasAnyAction = true;

      if (soldVal + retVal > rem + 0.001) {
        const snap = (memo.items[idx] || {}).emeraldSnapshot || {};
        errorMsg = `Pudia #${snap.color || idx + 1}: Sold + Returned (${(soldVal + retVal).toFixed(2)}) exceeds remaining (${rem.toFixed(2)}) cts.`;
      }

      rowData.push({ idx, soldVal, retVal, rem });
    });

    if (errorMsg) {
      if (validationMsg) validationMsg.textContent = errorMsg;
      return;
    }
    if (!hasAnyAction) {
      if (validationMsg) validationMsg.textContent = 'Please enter at least one sold or returned quantity.';
      return;
    }

    const saleRate  = Number(document.getElementById('outcome-partial-sale-rate').value || 0);
    const saleDate  = document.getElementById('outcome-partial-sale-date').value || '';
    const saleNotes = (document.getElementById('outcome-partial-notes').value || '').trim();

    let totalSoldCts = 0, totalRetCts = 0, totalSoldPcs = 0;

    rowData.forEach(({ idx, soldVal, retVal }) => {
      const item = memo.items[idx];
      if (!item) return;

      // Capture original remaining carats and pieces BEFORE mutating item fields
      const remCarats = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      const remPcs    = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
      const isFullRowResolution = Math.abs((soldVal + retVal) - remCarats) <= 0.001;

      let soldPcs = 0;
      let retPcs  = 0;
      if (soldVal > 0 && remCarats > 0) {
        soldPcs = (isFullRowResolution && retVal <= 0)
          ? remPcs
          : Math.min(remPcs, Math.floor((soldVal / remCarats) * remPcs));
      }
      if (retVal > 0 && remCarats > 0) {
        retPcs = isFullRowResolution
          ? Math.max(0, remPcs - soldPcs)
          : Math.min(Math.max(0, remPcs - soldPcs), Math.floor((retVal / remCarats) * remPcs));
      }

      if (soldVal > 0) {
        item.soldCarats  = Number(((item.soldCarats || 0) + soldVal).toFixed(3));
        item.soldPieces  = (item.soldPieces || 0) + soldPcs;
        totalSoldCts    += soldVal;
        totalSoldPcs    += soldPcs;

        // Permanently deduct sold goods from emerald inventory stock
        const emerald = DBManager.database.emeralds.find(e => e.id === item.emeraldId);
        if (emerald) {
          this.deductStockFromEmerald(emerald, soldVal, soldPcs);
          if (window.DBManager) DBManager.saveItem('jewel_catalog_emeralds', emerald);
        }
      }

      if (retVal > 0) {
        item.returnedCarats  = Number(((item.returnedCarats || 0) + retVal).toFixed(3));
        item.returnedPieces  = (item.returnedPieces || 0) + retPcs;
        totalRetCts         += retVal;
      }
    });

    if (totalSoldCts > 0) {
      if (!Array.isArray(memo.saleHistory)) memo.saleHistory = [];
      memo.saleHistory.push({
        date: saleDate || new Date().toISOString().split('T')[0],
        carats: Number(totalSoldCts.toFixed(3)),
        pieces: totalSoldPcs,
        rate: saleRate > 0 ? saleRate : null,
        value: saleRate > 0 ? Math.round(saleRate * totalSoldCts) : null,
        notes: saleNotes || ''
      });
    }

    // Check if memo is now fully resolved
    const remaining = memo.items.reduce((sum, it) =>
      sum + Math.max(0, it.carats - (it.returnedCarats || 0) - (it.soldCarats || 0)), 0);
    const totalSoldAll = memo.items.reduce((s, it) => s + (it.soldCarats || 0), 0);
    const totalRetAll = memo.items.reduce((s, it) => s + (it.returnedCarats || 0), 0);
    let isDeleted = false;

    if (remaining <= 0.001) {
      if (totalSoldAll <= 0.001) {
        if (window.DBManager) {
          DBManager.deleteItem('jewel_catalog_emerald_memos', memo.id);
        } else {
          DBManager.database.memos = DBManager.database.memos.filter(m => m.id !== memo.id);
        }
        isDeleted = true;
      } else {
        memo.status   = totalRetAll > 0.001 ? 'closed' : 'sold';
        memo.closedAt = new Date().toISOString();
      }
    }

    if (!isDeleted) {
      memo.outcomeType = (remaining <= 0.001 && totalRetAll <= 0.001 && totalSoldAll > 0.001)
        ? 'complete-sale'
        : 'partial-sale';
      if (saleRate > 0) memo.saleRate = saleRate;
      if (saleDate)     memo.saleDate = saleDate;
      if (saleNotes)    memo.outcomeNotes = saleNotes;
      memo.updatedAt    = new Date().toISOString();
      if (window.DBManager) {
        DBManager.saveItem('jewel_catalog_emerald_memos', memo);
      }
    }

    DBManager.addLog('EDIT', memo.id, `Memo ${memo.memoNumber}`,
      `Partial Sale: Memo ${memo.memoNumber} (${memo.brokerName}) — ${totalSoldCts.toFixed(2)} cts sold, ${totalRetCts.toFixed(2)} cts returned.`, []);

    try {
      await DBManager.saveVault();
      if (isDeleted) {
        this._pushToCloud(null, true, memo.id);
      } else {
        this._pushToCloud(memo);
      }
      UI.closeModal('modal-memo-outcome');
      UI.showToast(`⚖️ Memo ${memo.memoNumber} — Partial outcome recorded. ${totalSoldCts.toFixed(2)} cts sold, ${totalRetCts.toFixed(2)} cts returned.`);
      App.refreshAllDisplays();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  async _executeFullReturn(memo) {
    const notes = (document.getElementById('outcome-return-notes').value || '').trim();

    (memo.items || []).forEach(item => {
      const rem    = Math.max(0, Number((item.carats - (item.returnedCarats || 0) - (item.soldCarats || 0)).toFixed(3)));
      const remPcs = Math.max(0, (item.pieces || 0) - (item.returnedPieces || 0) - (item.soldPieces || 0));
      if (rem <= 0) return;
      item.returnedCarats  = Number(((item.returnedCarats || 0) + rem).toFixed(3));
      item.returnedPieces  = (item.returnedPieces || 0) + remPcs;
    });

    const totalSoldAll = memo.items.reduce((s, it) => s + (it.soldCarats || 0), 0);
    let isDeleted = false;

    if (totalSoldAll <= 0.001) {
      // No prior sales — delete memo entirely
      if (window.DBManager) {
        DBManager.deleteItem('jewel_catalog_emerald_memos', memo.id);
      } else {
        DBManager.database.memos = DBManager.database.memos.filter(m => m.id !== memo.id);
      }
      isDeleted = true;
    } else {
      memo.status      = 'closed';
      memo.closedAt    = new Date().toISOString();
      memo.updatedAt   = new Date().toISOString();
      memo.outcomeType = 'partial-sale';
      if (notes) memo.outcomeNotes = notes;
      if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);
    }

    DBManager.addLog(
      'EDIT',
      memo.id,
      `Memo ${memo.memoNumber}`,
      isDeleted
        ? `Full Return: Memo ${memo.memoNumber} (${memo.brokerName}) fully returned and deleted.`
        : `Full Return: Memo ${memo.memoNumber} (${memo.brokerName}) — all remaining goods returned, memo closed.`,
      []
    );

    try {
      await DBManager.saveVault();
      if (isDeleted) {
        this._pushToCloud(null, true, memo.id);
      } else {
        this._pushToCloud(memo);
      }
      UI.closeModal('modal-memo-outcome');
      UI.showToast(isDeleted
        ? `↩️ Memo ${memo.memoNumber} fully returned and deleted.`
        : `↩️ Memo ${memo.memoNumber} — Full return recorded.`);
      App.refreshAllDisplays();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  reverseSale(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    const totalSoldCts = (memo.items || []).reduce((s, it) => s + (it.soldCarats || 0), 0);
    if (totalSoldCts <= 0.001) {
      UI.showToast('This memo has no recorded sales to reverse.', true);
      return;
    }

    UI.confirm(
      `Reverse sale of ${totalSoldCts.toFixed(2)} cts for Memo ${memo.memoNumber}? This will return the sold goods back into company inventory stock and update Sales Data.`,
      async () => {
        let totalRestoredCts = 0;

        (memo.items || []).forEach(item => {
          const soldCts = item.soldCarats || 0;
          const soldPcs = item.soldPieces || 0;

          if (soldCts > 0) {
            // Restore physical stock to emerald inventory (or recreate parcel if previously deleted)
            this._restoreOrRecreateEmerald(item, soldCts, soldPcs);

            // Convert sold carats to returned carats on the memo item
            item.returnedCarats = Number(((item.returnedCarats || 0) + soldCts).toFixed(3));
            item.returnedPieces = (item.returnedPieces || 0) + soldPcs;
            item.soldCarats = 0;
            item.soldPieces = 0;

            totalRestoredCts += soldCts;
          }
        });

        // Update memo status
        const totalRemaining = memo.items.reduce((sum, it) => {
          const rem = it.carats - (it.returnedCarats || 0) - (it.soldCarats || 0);
          return sum + Math.max(0, rem);
        }, 0);

        if (totalRemaining <= 0.001) {
          memo.status = 'closed';
          memo.outcomeType = 'full-return';
        } else {
          memo.status = 'open';
        }

        memo.saleRate = null;
        memo.saleDate = null;
        memo.saleHistory = [];
        memo.updatedAt = new Date().toISOString();
        if (window.DBManager) DBManager.saveItem('jewel_catalog_emerald_memos', memo);

        DBManager.addLog(
          'EDIT',
          memo.id,
          `Memo ${memo.memoNumber}`,
          `Reversed sale on Memo ${memo.memoNumber} (${memo.brokerName}). Restored ${totalRestoredCts.toFixed(2)} cts back into company inventory stock.`,
          []
        );

        try {
          await DBManager.saveVault();
          this._pushToCloud(memo);
          UI.showToast(`↺ Sale reversed for Memo ${memo.memoNumber} — ${totalRestoredCts.toFixed(2)} cts returned to stock.`);
          App.refreshAllDisplays();
        } catch (err) {
          UI.showToast(err.message, true);
        }
      }
    );
  },

  deleteMemo(memoId) {
    const memo = DBManager.getMemos().find(m => m.id === memoId);
    if (!memo) return;

    UI.confirm(
      `Are you sure you want to delete Memo ${memo.memoNumber}? This will cancel the memo and restore any sold carats back into company stock.`,
      async () => {
        let totalRestoredCarats = 0;

        (memo.items || []).forEach(item => {
          const soldCarats = item.soldCarats || 0;
          const soldPieces = item.soldPieces || 0;

          // If any carats were sold on this memo, restore them to physical stock (or recreate parcel if deleted)
          if (soldCarats > 0) {
            this._restoreOrRecreateEmerald(item, soldCarats, soldPieces);
            totalRestoredCarats += soldCarats;
          }
        });

        // Delete memo from storage
        if (window.DBManager) {
          DBManager.deleteItem('jewel_catalog_emerald_memos', memoId);
        } else {
          DBManager.database.memos = (DBManager.database.memos || []).filter(m => m.id !== memoId);
        }

        DBManager.addLog(
          'DELETE',
          memo.id,
          `Memo ${memo.memoNumber}`,
          `Deleted Memo ${memo.memoNumber} (${memo.brokerName}). ${totalRestoredCarats > 0 ? `Restored ${totalRestoredCarats.toFixed(2)} cts sold carats to stock.` : ''}`,
          []
        );

        try {
          await DBManager.saveVault();
          this._pushToCloud(null, true, memo.id);
          UI.closeModal('modal-memo-detail');
          UI.showToast(`Deleted Memo ${memo.memoNumber}.`);
          App.refreshAllDisplays();
        } catch (err) {
          UI.showToast(err.message, true);
        }
      }
    );
  }
};

window.MemoController = MemoController;
