/**
 * Finished Jewelry Memos Controller Module
 * Manages issuing finished jewelry pieces to people/clients with broker tracking.
 * Updates jewelry item statuses to "Issued", "Sold", or reverts to "In Stock".
 */

const JewelryMemoController = {
  selectedItems: [], // Array of jewelry item objects (catalog items)
  activePdfDocument: null,
  editingMemoId: null,        // When set, we are editing an existing memo
  lockedMemoItems: [],        // Sold/returned memo items shown read-only during edit
  originalOpenItemIds: [],    // Item IDs that were open at the start of edit (for diffing)
  pricingMode: 'custom',      // 'custom' (separate ₹ price per item) | 'percent' (% markup applied to all items)
  markupPercent: 10,          // Default % markup on selling price when in 'percent' mode

  /**
   * Returns a Firestore-safe lightweight image reference for memo items.
   * Inline base64 data URIs are omitted because memo detail/PDF views resolve
   * photos live from the catalog item via itemId/sku, preventing multi-item
   * memos from exceeding Firestore's 1 MiB single-document limit.
   */
  _safeMemoItemImage(img) {
    if (!img || typeof img !== 'string') return null;
    if (img.startsWith('data:')) return null;
    return img;
  },

  /**
   * Immediately push a jewelry memo to Firestore (or queue it offline).
   * Stamps updatedAt on the memo before pushing.
   * @param {object|null} memo - The memo object to push (null triggers delete path).
   * @param {boolean} isDelete - If true, deletes the document from Firestore.
   * @param {string} memoId - Required when isDelete=true.
   */
  _pushToCloud(memo, isDelete = false, memoId = null) {
    // If DBManager is active, DBManager.saveItem / deleteItem already performs
    // granular cloud sync with optimistic concurrency and deduplication.
    if (typeof window !== 'undefined' && window.DBManager) return;
    if (!window.CloudSync || !window.CloudSync.isEnabled()) return;
    const prefix = (window.CloudSync.config && window.CloudSync.config.collectionPrefix) || 'jewel_catalog';
    const col = `${prefix}_jewelry_memos`;
    try {
      if (isDelete) {
        const id = memoId || (memo && memo.id);
        if (id) {
          window.CloudSync.deleteDocument(col, String(id)).catch(err =>
            console.warn('Jewelry memo cloud delete note:', err.message)
          );
        }
      } else if (memo) {
        memo.updatedAt = new Date().toISOString();
        window.CloudSync.setDocument(col, String(memo.id), memo).catch(err =>
          console.warn('Jewelry memo cloud push note:', err.message)
        );
      }
    } catch (e) {
      console.warn('Jewelry memo _pushToCloud error:', e.message);
    }
  },

  init() {
    // Nav triggers
    const btnNavCreate = document.getElementById('btn-nav-create-jewelry-memo');
    if (btnNavCreate) {
      btnNavCreate.addEventListener('click', () => this.openCreateMemoModal());
    }
    const btnCreate = document.getElementById('btn-create-jewelry-memo');
    if (btnCreate) {
      btnCreate.addEventListener('click', () => this.openCreateMemoModal());
    }
    const btnEmpty = document.getElementById('btn-empty-create-jewelry-memo');
    if (btnEmpty) {
      btnEmpty.addEventListener('click', () => this.openCreateMemoModal());
    }

    const btnSave = document.getElementById('btn-save-jewelry-memo');
    if (btnSave) {
      btnSave.addEventListener('click', () => this.handleSaveMemo());
    }

    // Close buttons inside jewelry memo modals — reset editingMemoId on close/cancel
    document.querySelectorAll('.modal-close-trigger-jewelry-memo').forEach(btn => {
      btn.addEventListener('click', () => {
        this.editingMemoId = null;
        UI.closeModal('modal-create-jewelry-memo');
      });
    });
    document.querySelectorAll('.modal-close-trigger-jewelry-memo-detail').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-jewelry-memo-detail'));
    });
    document.querySelectorAll('.modal-close-trigger-jewelry-sale').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-complete-jewelry-sale'));
    });
    document.querySelectorAll('.modal-close-trigger-jewelry-batch-sale').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-batch-jewelry-sale'));
    });

    // Create Modal Search/Filters (debounced single input listener)
    const searchInp = document.getElementById('jewelry-memo-create-search');
    if (searchInp) {
      const debouncedFilter = (window.UI && typeof UI.debounce === 'function')
        ? UI.debounce(() => this.filterCreateJewelry(), 180)
        : () => this.filterCreateJewelry();
      searchInp.addEventListener('input', debouncedFilter);
    }
    const catSelect = document.getElementById('jewelry-memo-create-category');
    if (catSelect) {
      catSelect.addEventListener('change', () => this.filterCreateJewelry());
    }

    // Add selected item button
    const btnAddItem = document.getElementById('btn-jewelry-memo-add-item');
    if (btnAddItem) {
      btnAddItem.addEventListener('click', () => this.handleAddItemToSelected());
    }

    // Dual Pricing Mode toggle & global % markup controls
    const btnModeCustom = document.getElementById('btn-jewelry-memo-mode-custom');
    if (btnModeCustom) {
      btnModeCustom.addEventListener('click', () => this.setPricingMode('custom'));
    }
    const btnModePercent = document.getElementById('btn-jewelry-memo-mode-percent');
    if (btnModePercent) {
      btnModePercent.addEventListener('click', () => this.setPricingMode('percent'));
    }
    const markupPctInp = document.getElementById('jewelry-memo-markup-pct');
    if (markupPctInp) {
      markupPctInp.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (!isNaN(val)) {
          this.applyMarkupPercentToAll(val);
        }
      });
    }
    document.querySelectorAll('.memo-pct-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const pct = parseFloat(btn.dataset.pct);
        if (!isNaN(pct)) {
          this.pricingMode = 'percent';
          this._syncPricingModeUI();
          this.applyMarkupPercentToAll(pct);
        }
      });
    });

    // Filter and search in main list
    const statusFilter = document.getElementById('jewelry-memo-filter-status');
    if (statusFilter) {
      statusFilter.addEventListener('change', () => this.renderMemoList());
    }
    const searchInput = document.getElementById('jewelry-memo-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', UI.debounce(() => this.renderMemoList(), 200));
    }

    const resetJewelryMemoBtn = document.getElementById('btn-reset-jewelry-memo-filters');
    if (resetJewelryMemoBtn) resetJewelryMemoBtn.addEventListener('click', () => this.clearFilters());

    // Wire up Confirm Sale Modal inputs
    const finalPriceInp = document.getElementById('jewelry-sale-final-price');
    if (finalPriceInp) {
      finalPriceInp.addEventListener('input', () => this.updateSaleProfitCalculation());
    }

    const btnConfirmSale = document.getElementById('btn-confirm-jewelry-sale');
    if (btnConfirmSale) {
      btnConfirmSale.addEventListener('click', () => this.handleConfirmJewelrySale());
    }

    const btnConfirmBatchSale = document.getElementById('btn-confirm-jewelry-batch-sale');
    if (btnConfirmBatchSale) {
      btnConfirmBatchSale.addEventListener('click', () => this.handleConfirmBatchSale());
    }
  },

  /**
   * Resets all Jewelry Memo list filters and re-renders.
   */
  clearFilters() {
    const searchEl = document.getElementById('jewelry-memo-search-input');
    if (searchEl) searchEl.value = '';
    const statusEl = document.getElementById('jewelry-memo-filter-status');
    if (statusEl) statusEl.value = '';
    if (window.App && typeof App.triggerHaptic === 'function') App.triggerHaptic('light');
    this.renderMemoList();
  },

  /**
   * Returns the next sequential memo number by checking BOTH the local DB and
   * Firestore cloud, so memos created on other devices (e.g. mobile) that have
   * not yet synced locally are never skipped or duplicated.
   * Falls back to local-only calculation if offline or CloudSync is unavailable.
   */
  async getNextMemoNumber() {
    // 1. Local max + persisted monotonic sequence counter
    const localMemos = DBManager.getJewelryMemos();
    const localNums = localMemos.map(m => {
      const match = (m.memoNumber || '').match(/JM-(\d+)/);
      return match ? parseInt(match[1], 10) : 0;
    });
    const localMax = localNums.length > 0 ? Math.max(...localNums) : 0;
    const settingsMax = Number((DBManager.getSettings && DBManager.getSettings().lastJewelryMemoSeq) || 0);

    // 2. Cloud max — query Firestore for the highest memo number seen in the cloud
    let cloudMax = 0;
    try {
      if (window.CloudSync && window.CloudSync.isEnabled()) {
        const prefix = (window.CloudSync.config && window.CloudSync.config.collectionPrefix) || 'jewel_catalog';
        const cloudMemos = await window.CloudSync.listDocuments(`${prefix}_jewelry_memos`);
        if (Array.isArray(cloudMemos)) {
          const cloudNums = cloudMemos.map(m => {
            const match = (m.memoNumber || '').match(/JM-(\d+)/);
            return match ? parseInt(match[1], 10) : 0;
          });
          cloudMax = cloudNums.length > 0 ? Math.max(...cloudNums) : 0;
        }
      }
    } catch (e) {
      console.warn('getNextMemoNumber: cloud check failed, using local count only.', e.message);
    }

    const next = Math.max(localMax, cloudMax, settingsMax) + 1;
    return `JM-${String(next).padStart(3, '0')}`;
  },

  getAllPastBrokers() {
    const brokers = new Set();
    DBManager.getJewelryMemos().forEach(m => {
      if (m.brokerName) brokers.add(m.brokerName);
    });
    return Array.from(brokers).sort();
  },

  openCreateMemoModal() {
    this.editingMemoId = null;
    this.selectedItems = [];
    this.resetCreateMemoForm();
    const titleEl = document.getElementById('jewelry-memo-modal-title');
    if (titleEl) titleEl.textContent = 'Issue Finished Jewelry Memo';
    const saveBtn = document.getElementById('btn-save-jewelry-memo');
    if (saveBtn) saveBtn.textContent = 'Issue Memo';
    const pickerEl = document.getElementById('jewelry-memo-create-item-picker');
    if (pickerEl) pickerEl.style.display = '';
    UI.openModal('modal-create-jewelry-memo');
  },

  /**
   * Pre-loads selected catalog items with quoted client prices into a new memo draft
   * and opens the Create Memo modal.
   * @param {Array<object>} items - Catalog item objects containing _memoSellingPrice
   */
  openCreateMemoWithItems(items) {
    if (window.App && typeof window.App.switchTab === 'function') {
      window.App.switchTab('tab-jewelry-memos');
    }
    this.editingMemoId = null;
    this.resetCreateMemoForm();
    this.selectedItems = Array.isArray(items) ? items : [];
    const titleEl = document.getElementById('jewelry-memo-modal-title');
    if (titleEl) titleEl.textContent = 'Issue Finished Jewelry Memo';
    const saveBtn = document.getElementById('btn-save-jewelry-memo');
    if (saveBtn) saveBtn.textContent = 'Issue Memo';
    const pickerEl = document.getElementById('jewelry-memo-create-item-picker');
    if (pickerEl) pickerEl.style.display = '';
    this.filterCreateJewelry();
    this.renderSelectedItemsTable();
    UI.openModal('modal-create-jewelry-memo');
    UI.showToast(`Loaded ${this.selectedItems.length} piece(s) with quoted prices into memo draft.`);
  },

  _lineKey(obj) {
    if (!obj) return '';
    const id = obj.itemId || obj.id;
    if (id !== undefined && id !== null && String(id).trim() !== '' && String(id) !== 'undefined') {
      return 'id:' + String(id);
    }
    if (obj.sku && String(obj.sku).trim() !== '') {
      return 'sku:' + String(obj.sku).trim().toLowerCase();
    }
    return '';
  },

  getNextSaleNumber() {
    if (typeof window !== 'undefined' && window.SaleService && typeof window.SaleService.getNextSaleNumber === 'function') {
      return window.SaleService.getNextSaleNumber(DBManager.database);
    }
    const existing = (DBManager.database && Array.isArray(DBManager.database.jewelrySales))
      ? DBManager.database.jewelrySales
      : [];
    const maxExisting = existing.reduce((max, s) => {
      const m = (s && s.saleNumber) ? String(s.saleNumber).match(/JS-(\d+)/) : null;
      return m ? Math.max(max, parseInt(m[1], 10)) : max;
    }, 0);
    const settings = (DBManager.database && DBManager.database.settings) ? DBManager.database.settings : {};
    const persisted = Number(settings.lastJewelrySaleSeq || 0);
    const next = Math.max(maxExisting, persisted) + 1;
    if (DBManager.database) {
      if (!DBManager.database.settings) DBManager.database.settings = {};
      DBManager.database.settings.lastJewelrySaleSeq = next;
    }
    return 'JS-' + String(next).padStart(4, '0');
  },

  openEditMemoModal(memoId) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo) return;

    this.editingMemoId = memoId;

    // Separate open items (editable) from sold/returned (locked)
    const openMemoItems = (memo.items || []).filter(mi => mi.status === 'open');
    const lockedItems = (memo.items || []).filter(mi => mi.status !== 'open');

    // Resolve catalog objects for open items; preserve unresolved legacy lines as locked so they are NEVER deleted on save
    const resolvedSelected = [];
    const unresolvedOpen = [];
    const originalKeys = new Set();

    openMemoItems.forEach(mi => {
      const lineKey = this._lineKey(mi);
      const item = DBManager.getItems().find(i =>
        (mi.itemId && i.id === mi.itemId) ||
        (mi.sku && i.sku && i.sku.trim().toLowerCase() === mi.sku.trim().toLowerCase())
      );
      if (item) {
        const itemCopy = JSON.parse(JSON.stringify(item));
        itemCopy._memoSellingPrice = Number(mi.sellingPrice !== undefined ? mi.sellingPrice : (item.sellingPrice || 0));
        itemCopy._originalLineKey = lineKey;
        resolvedSelected.push(itemCopy);
        if (item.id) originalKeys.add('id:' + String(item.id));
        if (item.sku) originalKeys.add('sku:' + String(item.sku).trim().toLowerCase());
        if (lineKey) originalKeys.add(lineKey);
      } else {
        unresolvedOpen.push({ ...mi, _unresolvedOpen: true });
      }
    });

    this.selectedItems = resolvedSelected;
    this.unresolvedOpenMemoItems = unresolvedOpen;

    // Store locked items (sold/returned + unresolved open lines) and original keys for diffing on save
    this.lockedMemoItems = [...lockedItems, ...unresolvedOpen];
    this.originalOpenItemIds = resolvedSelected.map(i => i.id);
    this.originalOpenKeys = originalKeys;

    // Pre-fill header fields
    const personInput = document.getElementById('jewelry-memo-person-name');
    if (personInput) personInput.value = memo.personName || memo.customerName || memo.issuedTo || '';
    const brokerInput = document.getElementById('jewelry-memo-broker-name');
    if (brokerInput) brokerInput.value = (memo.brokerName && memo.brokerName !== '—') ? memo.brokerName : '';
    const dateInput = document.getElementById('jewelry-memo-date');
    if (dateInput) dateInput.value = memo.date || '';
    const notesInput = document.getElementById('jewelry-memo-notes');
    if (notesInput) notesInput.value = memo.notes || '';

    this.populateBrokerDatalist();

    // Clear search fields
    const searchInp = document.getElementById('jewelry-memo-create-search');
    if (searchInp) searchInp.value = '';
    const catSelect = document.getElementById('jewelry-memo-create-category');
    if (catSelect) catSelect.value = '';

    // Show item picker — items CAN be changed in edit mode
    const pickerEl = document.getElementById('jewelry-memo-create-item-picker');
    if (pickerEl) pickerEl.style.display = '';

    // Update modal title & save button label
    const titleEl = document.getElementById('jewelry-memo-modal-title');
    if (titleEl) titleEl.textContent = `Edit Jewelry Memo — ${memo.memoNumber || '—'}`;
    const saveBtn = document.getElementById('btn-save-jewelry-memo');
    if (saveBtn) saveBtn.textContent = 'Save Changes';

    // Restore memo's pricing mode without mutating existing open line prices until user adjusts %
    if (memo.pricingMode === 'percent' && memo.markupPercent !== undefined && memo.markupPercent !== null && !isNaN(Number(memo.markupPercent))) {
      this.pricingMode = 'percent';
      this.markupPercent = Number(memo.markupPercent);
    } else {
      this.pricingMode = 'custom';
      this.markupPercent = 10;
    }
    this._syncPricingModeUI();

    // Render tables & refresh picker
    this.filterCreateJewelry();
    this.renderSelectedItemsTable();

    UI.closeModal('modal-jewelry-memo-detail');
    UI.openModal('modal-create-jewelry-memo');
  },

  resetCreateMemoForm() {
    const personInput = document.getElementById('jewelry-memo-person-name');
    if (personInput) personInput.value = '';
    const brokerInput = document.getElementById('jewelry-memo-broker-name');
    if (brokerInput) brokerInput.value = '';
    const dateInput = document.getElementById('jewelry-memo-date');
    if (dateInput) dateInput.value = new Date().toISOString().split('T')[0];
    const notesInput = document.getElementById('jewelry-memo-notes');
    if (notesInput) notesInput.value = '';

    const searchInp = document.getElementById('jewelry-memo-create-search');
    if (searchInp) searchInp.value = '';
    const catSelect = document.getElementById('jewelry-memo-create-category');
    if (catSelect) catSelect.value = '';

    this.pricingMode = 'custom';
    this.markupPercent = 10;
    this._syncPricingModeUI();

    this.populateBrokerDatalist();
    this.filterCreateJewelry();
    this.renderSelectedItemsTable();
  },

  /**
   * Computes a jewelry piece's current catalog selling price (base for % markup).
   */
  _getStockSellingPrice(item) {
    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const evalItem = Calc.evaluateItem(item, goldRate);
    return Math.round(evalItem ? evalItem.sellingPrice : 0);
  },

  /**
   * Synchronizes the Pricing Mode toggle buttons, % controls visibility, input value, and preset chips.
   */
  _syncPricingModeUI() {
    const isPercent = this.pricingMode === 'percent';
    const btnCustom = document.getElementById('btn-jewelry-memo-mode-custom');
    const btnPercent = document.getElementById('btn-jewelry-memo-mode-percent');
    const pctControls = document.getElementById('jewelry-memo-percent-controls');
    const pctInput = document.getElementById('jewelry-memo-markup-pct');

    if (btnCustom) {
      btnCustom.classList.toggle('active', !isPercent);
      btnCustom.setAttribute('aria-selected', String(!isPercent));
    }
    if (btnPercent) {
      btnPercent.classList.toggle('active', isPercent);
      btnPercent.setAttribute('aria-selected', String(isPercent));
    }
    if (pctControls) {
      pctControls.classList.toggle('hidden', !isPercent);
    }
    if (pctInput && Number.isFinite(Number(this.markupPercent))) {
      pctInput.value = String(this.markupPercent);
    }
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.memo-pct-preset').forEach(btn => {
        const val = parseFloat(btn.dataset.pct);
        btn.classList.toggle('active', isPercent && !isNaN(val) && Math.abs(val - Number(this.markupPercent)) < 0.001);
      });
    }
  },

  /**
   * Switches between 'custom' (separate price per item) and 'percent' (% on selling price applied to all items).
   */
  setPricingMode(mode) {
    const normalized = mode === 'percent' ? 'percent' : 'custom';
    this.pricingMode = normalized;
    this._syncPricingModeUI();

    if (normalized === 'percent') {
      const pctInput = document.getElementById('jewelry-memo-markup-pct');
      const parsed = pctInput ? parseFloat(pctInput.value) : NaN;
      const pct = !isNaN(parsed) ? parsed : (Number.isFinite(Number(this.markupPercent)) ? Number(this.markupPercent) : 10);
      this.applyMarkupPercentToAll(pct);
    } else {
      // Preserve current calculated prices on items so user can tweak individual pieces freely
      this.renderSelectedItemsTable();
    }
  },

  /**
   * Applies a single percentage markup/discount on top of each item's selling price across ALL open items together.
   */
  applyMarkupPercentToAll(percent) {
    const pct = Number(percent);
    const safePct = Number.isFinite(pct) ? pct : 0;
    this.markupPercent = safePct;
    this._syncPricingModeUI();

    this.selectedItems.forEach(item => {
      const stockVal = this._getStockSellingPrice(item);
      item._memoSellingPrice = Math.round(stockVal * (1 + safePct / 100));
    });

    this.renderSelectedItemsTable();
  },

  populateBrokerDatalist() {
    const list = document.getElementById('jewelry-memo-brokers-list');
    if (!list) return;
    list.innerHTML = '';
    this.getAllPastBrokers().forEach(b => {
      const opt = document.createElement('option');
      opt.value = b;
      list.appendChild(opt);
    });
  },

  filterCreateJewelry() {
    const selectEl = document.getElementById('jewelry-memo-create-select');
    if (!selectEl) return;
    selectEl.innerHTML = '';

    const query = (document.getElementById('jewelry-memo-create-search')?.value || '').toLowerCase().trim();
    const catSelect = document.getElementById('jewelry-memo-create-category');
    const catVal = catSelect ? catSelect.value : '';

    // In edit mode, items that are "Issued" to THIS memo but not yet in selectedItems are also eligible to re-add
    const editingMemo = this.editingMemoId
      ? DBManager.getJewelryMemos().find(m => m.id === this.editingMemoId)
      : null;

    const items = DBManager.getItems();
    const filtered = items.filter(item => {
      const status = item.status || 'In Stock';
      const isInStock = status === 'In Stock';
      const isIssuedToThisMemo = editingMemo && status === 'Issued'
        && item.issuedMemoNumber === editingMemo.memoNumber;

      if (!isInStock && !isIssuedToThisMemo) return false;

      // Must not be already in our selections
      if (this.selectedItems.some(sel => sel.id === item.id)) return false;

      // Category filter check (only if category is selected)
      if (catVal && (item.category || '').toLowerCase() !== catVal.toLowerCase()) return false;

      if (query) {
        const name = (item.name || '').toLowerCase();
        const sku = (item.sku || '').toLowerCase();
        const desc = (item.description || '').toLowerCase();
        const cat = (item.category || '').toLowerCase();
        const sno = String(item.sno || '');

        // Also match stones & metals inside the piece
        const stonesMatch = (item.stones || []).some(s => (s.type || '').toLowerCase().includes(query) || (s.name || '').toLowerCase().includes(query));
        const metalsMatch = (item.metals || []).some(m => (m.name || '').toLowerCase().includes(query) || String(m.karat || '').includes(query));

        return name.includes(query) || sku.includes(query) || desc.includes(query) || cat.includes(query) || sno.includes(query) || stonesMatch || metalsMatch;
      }
      return true;
    });

    // Notify user if any pieces matching search query cannot be added because they were already sold or are out on another memo
    const warnEl = document.getElementById('jewelry-memo-search-warning');
    if (warnEl) {
      if (query) {
        const unavailableMatches = items.filter(item => {
          const status = item.status || 'In Stock';
          const isUnavailable = (status === 'Sold') || (status === 'Issued' && (!editingMemo || item.issuedMemoNumber !== editingMemo.memoNumber));
          if (!isUnavailable) return false;
          if (catVal && (item.category || '').toLowerCase() !== catVal.toLowerCase()) return false;

          const name = (item.name || '').toLowerCase();
          const sku = (item.sku || '').toLowerCase();
          const desc = (item.description || '').toLowerCase();
          return name.includes(query) || sku.includes(query) || desc.includes(query);
        });

        if (unavailableMatches.length > 0) {
          warnEl.style.display = 'block';
          warnEl.replaceChildren();

          const header = document.createElement('div');
          header.style.fontWeight = '700';
          header.style.marginBottom = '6px';
          header.style.color = '#ef4444';
          header.style.display = 'flex';
          header.style.alignItems = 'center';
          header.style.gap = '6px';
          header.innerHTML = `<span>⚠️</span><span>Matching piece(s) found that cannot be added to memo:</span>`;
          warnEl.appendChild(header);

          unavailableMatches.slice(0, 5).forEach(mItem => {
            const itemRow = document.createElement('div');
            itemRow.style.fontSize = '11px';
            itemRow.style.padding = '3px 0';
            itemRow.style.color = 'var(--text-main)';
            if (mItem.status === 'Sold') {
              itemRow.innerHTML = `• <strong style="color:#ef4444;">[ALREADY SOLD]</strong> SKU <strong>${UI.escapeHtml(mItem.sku || 'N/A')}</strong> (${UI.escapeHtml(mItem.name)}) was sold to <strong>${UI.escapeHtml(mItem.soldTo || 'client')}</strong> on ${UI.escapeHtml(mItem.soldDate || 'past date')}${mItem.issuedMemoNumber ? ' (Memo ' + UI.escapeHtml(mItem.issuedMemoNumber) + ')' : ''}`;
            } else {
              itemRow.innerHTML = `• <strong style="color:#38bdf8;">[OUT ON MEMO]</strong> SKU <strong>${UI.escapeHtml(mItem.sku || 'N/A')}</strong> (${UI.escapeHtml(mItem.name)}) is currently issued on <strong>Memo ${UI.escapeHtml(mItem.issuedMemoNumber || '')}</strong> to <strong>${UI.escapeHtml(mItem.issuedTo || 'client')}</strong>`;
            }
            warnEl.appendChild(itemRow);
          });
        } else {
          warnEl.style.display = 'none';
          warnEl.replaceChildren();
        }
      } else {
        warnEl.style.display = 'none';
        warnEl.replaceChildren();
      }
    }

    if (filtered.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- No available jewelry pieces in stock --';
      selectEl.appendChild(opt);
      return;
    }

    filtered.forEach(item => {
      const opt = document.createElement('option');
      opt.value = item.id;
      const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
      const evaluation = Calc.evaluateItem(item, goldRate);
      const commVal = typeof item.commission === 'object' ? Number(item.commission.value || 0) : Number(item.commission || 0);
      const commStr = commVal > 0 ? ` | Comm: ₹${commVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '';
      opt.textContent = `${item.sku || 'No SKU'} — ${item.name || 'Untitled'} (${item.category || 'Piece'} | Val: ₹${evaluation.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}${commStr})`;
      selectEl.appendChild(opt);
    });
  },

  handleAddItemToSelected() {
    const selectEl = document.getElementById('jewelry-memo-create-select');
    if (!selectEl || !selectEl.value) {
      UI.showToast('Please select a jewelry item to add.', true);
      return;
    }

    const itemId = selectEl.value;
    const item = DBManager.getItems().find(i => i.id === itemId);
    if (!item) return;

    if (this.selectedItems.some(s => String(s.id) === String(item.id))) {
      UI.showToast(`SKU "${item.sku}" is already added to this memo draft.`, true);
      return;
    }

    if (item.status === 'Sold') {
      UI.showToast(`Cannot add to memo: SKU "${item.sku}" was already SOLD to ${item.soldTo || 'client'} on ${item.soldDate || 'past date'}.`, true);
      return;
    }
    const editingMemo = this.editingMemoId
      ? DBManager.getJewelryMemos().find(m => m.id === this.editingMemoId)
      : null;
    if ((item.status === 'Issued' || item.status === 'On Memo') && (!editingMemo || item.issuedMemoNumber !== editingMemo.memoNumber)) {
      UI.showToast(`Cannot add to memo: SKU "${item.sku}" is currently OUT ON MEMO ${item.issuedMemoNumber || ''} to ${item.issuedTo || 'client'}.`, true);
      return;
    }

    const stockPrice = this._getStockSellingPrice(item);

    const itemCopy = JSON.parse(JSON.stringify(item));
    if (this.pricingMode === 'percent') {
      const pct = Number.isFinite(Number(this.markupPercent)) ? Number(this.markupPercent) : 0;
      itemCopy._memoSellingPrice = Math.round(stockPrice * (1 + pct / 100));
    } else {
      itemCopy._memoSellingPrice = stockPrice;
    }

    this.selectedItems.push(itemCopy);
    this.filterCreateJewelry();
    this.renderSelectedItemsTable();

    // Focus the inline editable quoted-price field in Custom Price mode
    if (this.pricingMode !== 'percent') {
      const newIdx = this.selectedItems.length - 1;
      const priceInput = (typeof document !== 'undefined' && typeof document.querySelector === 'function')
        ? document.querySelector(`.memo-draft-item-price[data-index="${newIdx}"]`)
        : null;
      if (priceInput) {
        priceInput.focus();
        priceInput.select();
      }
    }
  },

  renderSelectedItemsTable() {
    const tbody = document.getElementById('jewelry-memo-selected-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const hasLocked = this.editingMemoId && this.lockedMemoItems.length > 0;

    if (this.selectedItems.length === 0 && !hasLocked) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:15px;color:var(--text-muted);">No pieces added to memo. Select a piece above and click "Add Piece".</td></tr>';
      this.updateSelectedTotals();
      return;
    }

    // Render active / open items with either separate editable ₹ price OR global % markup readout
    const isPercentMode = this.pricingMode === 'percent';
    this.selectedItems.forEach((item, index) => {
      const evalItem = Calc.evaluateItem(item, goldRate);
      const stockVal = Math.round(evalItem ? evalItem.sellingPrice : 0);
      const currentPrice = item._memoSellingPrice !== undefined ? item._memoSellingPrice : stockVal;
      const diff = currentPrice - stockVal;
      const effPct = stockVal > 0 ? ((diff / stockVal) * 100) : 0;
      let diffHtml = '';
      if (Math.abs(diff) >= 1) {
        const sign = diff > 0 ? '+' : '-';
        const color = diff > 0 ? '#22c55e' : '#f59e0b';
        const pctStr = stockVal > 0 ? ` · ${sign}${Math.abs(effPct).toFixed(1).replace(/\.0$/, '')}%` : '';
        diffHtml = ` <span style="font-size:10px;font-weight:700;color:${color};">(${sign}₹${Math.round(Math.abs(diff)).toLocaleString('en-IN')}${pctStr})</span>`;
      }

      const commVal = typeof item.commission === 'object' ? Number(item.commission.value || 0) : Number(item.commission || 0);
      const commHtml = commVal > 0 ? `<div style="font-size:10px;color:var(--text-muted);font-weight:400;margin-top:2px;">Comm: ₹${commVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>` : '';
      const tr = document.createElement('tr');
      const imgHtml = item.image
        ? `<img src="${item.image}" alt="${UI.escapeHtml(item.name)}" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);cursor:pointer;" class="memo-thumb-img">`
        : `<div style="width:36px;height:36px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);display:flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:0.6;"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;

      const pctSign = Number(this.markupPercent) > 0 ? '+' : '';
      const pctBadgeColor = Number(this.markupPercent) > 0 ? '#22c55e' : (Number(this.markupPercent) < 0 ? '#f59e0b' : 'var(--text-muted)');
      const priceCellContent = isPercentMode
        ? `
          <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;">
            <span class="memo-draft-percent-badge" style="font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(212,175,55,0.14);color:${pctBadgeColor};white-space:nowrap;">${pctSign}${Number(this.markupPercent)}%</span>
            <strong class="memo-draft-calc-price" data-index="${index}" style="color:var(--text-gold-dark);font-size:13px;font-variant-numeric:tabular-nums;">₹${Math.round(currentPrice).toLocaleString('en-IN')}</strong>
          </div>
          <div class="memo-draft-diff-container" style="font-size:10px;color:var(--text-muted);margin-top:2px;">Stock: ₹${stockVal.toLocaleString('en-IN')}${diffHtml}</div>
          ${commHtml}
        `
        : `
          <div style="display:flex;align-items:center;justify-content:flex-end;gap:4px;">
            <span style="font-size:12px;color:var(--text-muted);font-weight:600;">₹</span>
            <input type="number" step="0.01" min="0" class="memo-draft-item-price" data-index="${index}" value="${currentPrice}" style="width:125px;height:28px;text-align:right;padding:2px 6px;border:1px solid var(--text-gold-dark);border-radius:4px;background:var(--bg-base);color:var(--text-gold-dark);font-weight:700;font-size:12px;" title="Quoted price for this client">
          </div>
          <div class="memo-draft-diff-container" style="font-size:10px;color:var(--text-muted);margin-top:2px;">Stock: ₹${stockVal.toLocaleString('en-IN')}${diffHtml}</div>
          ${commHtml}
        `;

      tr.innerHTML = `
        <td style="padding:6px 10px;text-align:center;">${imgHtml}</td>
        <td style="padding:8px 12px;font-weight:700;">${UI.escapeHtml(item.sku)}</td>
        <td style="padding:8px 12px;">${UI.escapeHtml(item.name)}</td>
        <td style="padding:8px 12px;">${UI.escapeHtml(item.category)}</td>
        <td style="padding:6px 10px;text-align:right;">
          ${priceCellContent}
        </td>
        <td style="padding:8px 12px;text-align:center;">
          <button type="button" class="btn btn-danger btn-small" style="font-size:10px;padding:3px 6px;" data-index="${index}">Remove</button>
        </td>
      `;

      const thumbImg = tr.querySelector('.memo-thumb-img');
      if (thumbImg) thumbImg.addEventListener('click', () => App.openJewelryDetailModal(item));

      const priceInp = tr.querySelector('.memo-draft-item-price');
      const diffContainer = tr.querySelector('.memo-draft-diff-container');
      if (priceInp) {
        priceInp.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          if (!isNaN(val) && this.selectedItems[index]) {
            this.selectedItems[index]._memoSellingPrice = val;
            this.updateSelectedTotals();
            if (diffContainer) {
              const newDiff = val - stockVal;
              if (Math.abs(newDiff) >= 1) {
                const sign = newDiff > 0 ? '+' : '-';
                const color = newDiff > 0 ? '#22c55e' : '#f59e0b';
                const pctStr = stockVal > 0 ? ` · ${sign}${Math.abs((newDiff / stockVal) * 100).toFixed(1).replace(/\.0$/, '')}%` : '';
                diffContainer.innerHTML = `Stock: ₹${stockVal.toLocaleString('en-IN')} <span style="font-size:10px;font-weight:700;color:${color};">(${sign}₹${Math.round(Math.abs(newDiff)).toLocaleString('en-IN')}${pctStr})</span>`;
              } else {
                diffContainer.textContent = `Stock: ₹${stockVal.toLocaleString('en-IN')}`;
              }
            }
          }
        });
      }

      tr.querySelector('.btn-danger').addEventListener('click', () => {
        this.selectedItems.splice(index, 1);
        this.filterCreateJewelry();
        this.renderSelectedItemsTable();
      });

      tbody.appendChild(tr);
    });

    // In edit mode, render locked (sold/returned/unresolved) items as read-only rows at the bottom
    if (hasLocked) {
      const dividerTr = document.createElement('tr');
      dividerTr.innerHTML = `<td colspan="6" style="padding:6px 10px;background:var(--bg-base);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);border-top:2px solid var(--border-light);">Locked Lines (Sold / Returned / Unresolved — Preserved)</td>`;
      tbody.appendChild(dividerTr);

      this.lockedMemoItems.forEach(mi => {
        const mainItem = DBManager.getItems().find(i => (mi.itemId && i.id === mi.itemId) || (mi.sku && i.sku === mi.sku));
        const imgSrc = mi.image || (mainItem ? mainItem.image : null);
        const imgHtml = imgSrc
          ? `<img src="${imgSrc}" alt="${UI.escapeHtml(mi.name)}" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);opacity:0.5;">`
          : `<div style="width:36px;height:36px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);opacity:0.4;"></div>`;
        const badge = mi._unresolvedOpen
          ? `<span style="padding:2px 8px;border-radius:12px;font-size:10px;font-weight:700;background:rgba(245,158,11,0.16);color:#f59e0b;" title="Catalog item not found locally; line preserved safely">LOCKED</span>`
          : (mi.status === 'sold'
            ? `<span style="padding:2px 8px;border-radius:12px;font-size:10px;font-weight:700;background:rgba(212,175,55,0.15);color:var(--text-gold-dark);">SOLD</span>`
            : `<span style="padding:2px 8px;border-radius:12px;font-size:10px;font-weight:700;background:rgba(80,200,120,0.12);color:var(--success-color);">RETURNED</span>`);
        const tr = document.createElement('tr');
        tr.style.opacity = '0.6';
        tr.innerHTML = `
          <td style="padding:6px 10px;text-align:center;">${imgHtml}</td>
          <td style="padding:8px 12px;font-weight:700;">${UI.escapeHtml(mi.sku || '—')}</td>
          <td style="padding:8px 12px;">${UI.escapeHtml(mi.name || 'Preserved Line')}</td>
          <td style="padding:8px 12px;">${UI.escapeHtml(mi.category || '—')}</td>
          <td style="padding:8px 12px;text-align:right;font-weight:700;color:var(--text-muted);">₹${(mi.sellingPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
          <td style="padding:8px 12px;text-align:center;">${badge}</td>
        `;
        tbody.appendChild(tr);
      });
    }

    this.updateSelectedTotals();
  },

  updateSelectedTotals() {
    const countEl = document.getElementById('jewelry-memo-item-count');
    const stockEl = document.getElementById('jewelry-memo-stock-total');
    const valueEl = document.getElementById('jewelry-memo-total-value');
    const diffEl = document.getElementById('jewelry-memo-total-diff');
    if (!countEl || !valueEl) return;

    countEl.textContent = this.selectedItems.length;

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    let totalStock = 0;
    let totalVal = 0;
    this.selectedItems.forEach(item => {
      const evalItem = Calc.evaluateItem(item, goldRate);
      const stockPrice = Math.round(evalItem ? evalItem.sellingPrice : 0);
      totalStock += stockPrice;
      const price = item._memoSellingPrice !== undefined ? Number(item._memoSellingPrice) : stockPrice;
      totalVal += (isNaN(price) ? 0 : price);
    });

    if (stockEl) {
      stockEl.textContent = `₹${totalStock.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    }
    valueEl.textContent = `₹${totalVal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (diffEl) {
      const netDiff = totalVal - totalStock;
      if (this.selectedItems.length > 0 && Math.abs(netDiff) >= 1) {
        const sign = netDiff > 0 ? '+' : '-';
        const pct = totalStock > 0 ? ((netDiff / totalStock) * 100) : 0;
        const pctStr = totalStock > 0 ? ` · ${sign}${Math.abs(pct).toFixed(1).replace(/\.0$/, '')}%` : '';
        diffEl.textContent = `(${sign}₹${Math.round(Math.abs(netDiff)).toLocaleString('en-IN')}${pctStr})`;
        diffEl.style.color = netDiff > 0 ? '#22c55e' : '#f59e0b';
      } else {
        diffEl.textContent = '';
      }
    }
  },

  async handleSaveMemo() {
    const personName = (document.getElementById('jewelry-memo-person-name').value || '').trim();
    const brokerName = (document.getElementById('jewelry-memo-broker-name').value || '').trim();
    const date = document.getElementById('jewelry-memo-date').value;
    const notes = (document.getElementById('jewelry-memo-notes').value || '').trim();

    if (!personName) { UI.showToast('Please enter the person / client name to whom the items are issued.', true); return; }
    if (!date) { UI.showToast('Please select an issue date.', true); return; }

    // ── EDIT MODE ──────────────────────────────────────────────────────────────
    if (this.editingMemoId) {
      const memo = DBManager.getJewelryMemos().find(m => m.id === this.editingMemoId);
      if (!memo) { UI.showToast('Memo not found.', true); return; }

      const hasLockedItems = Array.isArray(this.lockedMemoItems) && this.lockedMemoItems.length > 0;
      if (this.selectedItems.length === 0 && !hasLockedItems) {
        UI.showToast('A memo must contain at least one jewelry piece. Add a piece or delete the memo instead.', true);
        return;
      }

      const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;

      // Diff on canonical item identity (id OR sku) while preserving unresolved open lines
      const newOpenIds = new Set(this.selectedItems.map(i => i.id).filter(Boolean));
      const newOpenSkus = new Set(this.selectedItems.map(i => (i.sku || '').trim().toLowerCase()).filter(Boolean));
      const originalIds = new Set((this.originalOpenItemIds || []).filter(Boolean));
      const originalKeys = this.originalOpenKeys instanceof Set ? this.originalOpenKeys : new Set();
      const unresolvedKeys = new Set((this.unresolvedOpenMemoItems || []).map(mi => this._lineKey(mi)).filter(Boolean));

      const isOriginallyOnMemo = (item) => {
        if (!item) return false;
        if (item.id && (originalIds.has(item.id) || originalKeys.has('id:' + String(item.id)))) return true;
        if (item.sku && originalKeys.has('sku:' + String(item.sku).trim().toLowerCase())) return true;
        if (item._originalLineKey && originalKeys.has(item._originalLineKey)) return true;
        return false;
      };

      const removedIds = [...originalIds].filter(id => !newOpenIds.has(id));
      const addedItems = this.selectedItems.filter(i => !isOriginallyOnMemo(i));

      // Concurrency check for newly added items
      const unavailableAdded = [];
      for (const item of addedItems) {
        const liveItem = (DBManager.getItems() || []).find(i => i.id === item.id);
        if (!liveItem || liveItem.status === 'Sold' || liveItem.status === 'Issued' || liveItem.status === 'On Memo') {
          unavailableAdded.push(item.sku || 'Piece');
        }
      }
      if (unavailableAdded.length > 0) {
        UI.showToast(`Cannot add items: ${unavailableAdded.join(', ')} are no longer available in stock.`, true);
        return;
      }

      const nowIso = new Date().toISOString();

      // Process removals: revert catalog item to In Stock, remove resolved line from memo.items (never touch unresolved lines)
      removedIds.forEach(id => {
        const mainItem = DBManager.database.items.find(i => i.id === id);
        const removedSkuLower = mainItem && mainItem.sku ? mainItem.sku.trim().toLowerCase() : '';
        if (mainItem) {
          mainItem.status = 'In Stock';
          mainItem.issuedTo = null;
          mainItem.issuedBroker = null;
          mainItem.issuedMemoNumber = null;
          mainItem.activeMemoId = null;
          mainItem.statusChangedAt = nowIso;
          mainItem.updatedAt = nowIso;
        }
        memo.items = memo.items.filter(mi => {
          if (mi.status !== 'open') return true;
          const k = this._lineKey(mi);
          if (k && unresolvedKeys.has(k)) return true;
          if (mi.itemId && String(mi.itemId) === String(id)) return false;
          if (!mi.itemId && removedSkuLower && mi.sku && mi.sku.trim().toLowerCase() === removedSkuLower && !newOpenSkus.has(removedSkuLower)) return false;
          return true;
        });
      });

      // Process additions: add to memo.items and mark catalog item as Issued
      addedItems.forEach(item => {
        const evalItem = Calc.evaluateItem(item, goldRate);
        const mfgCost = (evalItem && evalItem.mfgGrandTotal) ? evalItem.mfgGrandTotal : (item.mfgCostPrice || evalItem.marketCostPrice || 0);
        const customPrice = item._memoSellingPrice !== undefined ? Number(item._memoSellingPrice) : evalItem.sellingPrice;
        const specs = this.getMemoItemSpecs(item, item);
        memo.items.push({
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          category: item.category,
          image: this._safeMemoItemImage(item.image),
          grossWeight: specs.grossWeight,
          netWeight: specs.netWeight,
          diamondWeight: specs.diamondWeight,
          otherStonesWeight: specs.otherStonesWeight,
          metalPurity: specs.metalPurity,
          otherStoneTypes: specs.otherStoneTypes,
          mfgCost,
          sellingPrice: isNaN(customPrice) ? evalItem.sellingPrice : customPrice,
          status: 'open'
        });
        const mainItem = DBManager.database.items.find(i => i.id === item.id);
        if (mainItem) {
          mainItem.status = 'Issued';
          mainItem.issuedTo = personName;
          mainItem.issuedBroker = brokerName || '—';
          mainItem.issuedMemoNumber = memo.memoNumber;
          mainItem.activeMemoId = memo.id;
          mainItem.statusChangedAt = nowIso;
          mainItem.updatedAt = nowIso;
        }
      });

      if (removedIds.length > 0) {
        DBManager.resequenceJewelrySno();
      }

      // Update selling prices and issuedTo / issuedBroker on existing open items (cloud push deferred until memo is committed)
      const updatedOpenMainItems = [];
      memo.items.filter(mi => mi.status === 'open').forEach(mi => {
        const matchedSel = this.selectedItems.find(i => i.id === mi.itemId || i.sku === mi.sku);
        if (matchedSel && matchedSel._memoSellingPrice !== undefined) {
          mi.sellingPrice = Number(matchedSel._memoSellingPrice);
        }
        const mainItem = DBManager.database.items.find(i => i.id === mi.itemId || i.sku === mi.sku);
        if (mainItem) {
          mainItem.issuedTo = personName;
          mainItem.issuedBroker = brokerName || '—';
          mainItem.activeMemoId = memo.id;
          mainItem.updatedAt = nowIso;
          updatedOpenMainItems.push(mainItem);
        }
      });

      // Auto-close memo if all remaining items are already settled (sold/returned)
      const openRemaining = memo.items.filter(mi => mi.status === 'open');
      if (memo.items.length > 0 && openRemaining.length === 0) {
        memo.status = 'closed';
        if (!memo.closedAt) memo.closedAt = nowIso;
        memo.totalValue = memo.items.reduce((sum, mi) => sum + (Number(mi.soldPrice ?? mi.sellingPrice) || 0), 0);
      } else {
        memo.status = 'open';
        memo.closedAt = null;
        memo.totalValue = openRemaining.reduce((sum, mi) => sum + (mi.sellingPrice || 0), 0);
      }

      // Update header fields
      memo.personName = personName;
      memo.brokerName = brokerName || '—';
      memo.date = date;
      memo.notes = notes;
      memo.pricingMode = this.pricingMode;
      memo.markupPercent = this.pricingMode === 'percent' ? Number(this.markupPercent || 0) : null;
      memo.updatedAt = nowIso;

      // Save & push the memo FIRST so remote devices (iOS) receive the memo before Issued item updates
      const memoPushPromise = window.DBManager
        ? DBManager.saveItem('jewel_catalog_jewelry_memos', memo, { awaitCloud: true })
        : Promise.resolve(true);

      DBManager.addLog(
        'EDIT', memo.id, `Jewelry Memo ${memo.memoNumber}`,
        `Edited Jewelry Memo ${memo.memoNumber} — ${removedIds.length} piece(s) removed, ${addedItems.length} piece(s) added. Person: "${personName}", Broker: "${brokerName || '—'}".`,
        []
      );

      this._pushToCloud(memo);

      try {
        this.editingMemoId = null;
        this.lockedMemoItems = [];
        this.originalOpenItemIds = [];
        UI.closeModal('modal-create-jewelry-memo');
        UI.showToast(`Jewelry Memo ${memo.memoNumber} updated successfully.`);
        App.refreshAllDisplays();
        await DBManager.saveVault();
        await memoPushPromise;
        if (window.DBManager) {
          const pushedItemIds = new Set();
          const itemsToPush = [];
          removedIds.forEach(id => {
            const mainItem = DBManager.database.items.find(i => i.id === id);
            if (mainItem && !pushedItemIds.has(mainItem.id)) {
              pushedItemIds.add(mainItem.id);
              itemsToPush.push(mainItem);
            }
          });
          addedItems.forEach(item => {
            const mainItem = DBManager.database.items.find(i => i.id === item.id);
            if (mainItem && !pushedItemIds.has(mainItem.id)) {
              pushedItemIds.add(mainItem.id);
              itemsToPush.push(mainItem);
            }
          });
          updatedOpenMainItems.forEach(mainItem => {
            if (mainItem && !pushedItemIds.has(mainItem.id)) {
              pushedItemIds.add(mainItem.id);
              itemsToPush.push(mainItem);
            }
          });
          await Promise.all(itemsToPush.map(mi => DBManager.saveItem('jewel_catalog_items', mi, { awaitCloud: true })));
        }
      } catch (err) {
        UI.showToast(err.message, true);
      }
      return;
    }

    // ── CREATE MODE ────────────────────────────────────────────────────────────
    if (this.selectedItems.length === 0) {
      const selectEl = document.getElementById('jewelry-memo-create-select');
      if (selectEl && selectEl.value) {
        this.handleAddItemToSelected();
      }
    }

    if (this.selectedItems.length === 0) {
      UI.showToast('Please select and add at least one jewelry piece to issue on memo.', true);
      return;
    }

    // Concurrency / Race Condition safeguard: verify none of the selected items were marked Sold or Issued
    const unavailableItems = [];
    for (const sel of this.selectedItems) {
      const liveItem = (DBManager.getItems() || []).find(i => i.id === sel.id);
      if (!liveItem) {
        unavailableItems.push(`${sel.sku || 'Piece'} (deleted)`);
      } else if (liveItem.status === 'Sold') {
        unavailableItems.push(`${sel.sku || liveItem.name} (already Sold)`);
      } else if (liveItem.status === 'Issued' || liveItem.status === 'On Memo') {
        unavailableItems.push(`${sel.sku || liveItem.name} (already on Memo ${liveItem.issuedMemoNumber || ''})`);
      }
    }
    if (unavailableItems.length > 0) {
      UI.showToast(`Cannot issue memo: ${unavailableItems.join(', ')}. Please refresh and select available pieces.`, true);
      return;
    }

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    // Await cloud-checked memo number to avoid duplicate numbers with mobile-created memos
    const memoNumber = await this.getNextMemoNumber();
    const seqMatch = String(memoNumber || '').match(/JM-(\d+)/);
    if (seqMatch && window.DBManager && typeof DBManager.saveSettings === 'function') {
      const seqNum = parseInt(seqMatch[1], 10);
      const prevSeq = Number((DBManager.getSettings && DBManager.getSettings().lastJewelryMemoSeq) || 0);
      if (seqNum > prevSeq) {
        DBManager.saveSettings({ lastJewelryMemoSeq: seqNum });
      }
    }

    const memoItems = this.selectedItems.map(item => {
      const evalItem = Calc.evaluateItem(item, goldRate);
      const mfgCost = (evalItem && evalItem.mfgGrandTotal) ? evalItem.mfgGrandTotal : (item.mfgCostPrice || evalItem.marketCostPrice || 0);
      const customPrice = item._memoSellingPrice !== undefined ? Number(item._memoSellingPrice) : evalItem.sellingPrice;
      const specs = this.getMemoItemSpecs(item, item);

      return {
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        category: item.category,
        image: this._safeMemoItemImage(item.image),
        grossWeight: specs.grossWeight,
        netWeight: specs.netWeight,
        diamondWeight: specs.diamondWeight,
        otherStonesWeight: specs.otherStonesWeight,
        metalPurity: specs.metalPurity,
        otherStoneTypes: specs.otherStoneTypes,
        mfgCost,
        sellingPrice: isNaN(customPrice) ? evalItem.sellingPrice : customPrice,
        status: 'open' // open | returned | sold
      };
    });

    const totalValue = memoItems.reduce((sum, item) => sum + item.sellingPrice, 0);
    const createdNow = new Date().toISOString();

    const memo = {
      id: 'jewelry_memo_' + Date.now(),
      memoNumber,
      personName,
      brokerName: brokerName || '—',
      date,
      status: 'open', // open | closed
      createdAt: createdNow,
      updatedAt: createdNow,
      closedAt: null,
      notes,
      pricingMode: this.pricingMode,
      markupPercent: this.pricingMode === 'percent' ? Number(this.markupPercent || 0) : null,
      items: memoItems,
      totalValue
    };

    // Update statuses of jewelry pieces to 'Issued' in memory immediately so UI & local vault stay consistent
    const issuedMainItems = [];
    this.selectedItems.forEach(sel => {
      const item = DBManager.database.items.find(i => i.id === sel.id);
      if (item) {
        item.status = 'Issued';
        item.issuedTo = personName;
        item.issuedBroker = brokerName || '—';
        item.issuedMemoNumber = memoNumber;
        item.activeMemoId = memo.id;
        item.statusChangedAt = createdNow;
        item.updatedAt = createdNow;
        issuedMainItems.push(item);
      }
    });

    // Save & push the memo to Firestore FIRST so iOS never receives Issued items before their memo exists
    if (!DBManager.database.jewelryMemos) DBManager.database.jewelryMemos = [];
    let memoPushPromise = Promise.resolve(true);
    if (window.DBManager) {
      memoPushPromise = DBManager.saveItem('jewel_catalog_jewelry_memos', memo, { awaitCloud: true });
    } else {
      DBManager.database.jewelryMemos.push(memo);
    }

    DBManager.addLog(
      'ADD', memo.id, `Jewelry Memo ${memoNumber}`,
      `Issued ${memoItems.length} pieces on Memo ${memoNumber} to ${personName} (Broker: ${brokerName || 'None'}): ₹${totalValue.toLocaleString()}`,
      []
    );

    this._pushToCloud(memo);

    try {
      UI.closeModal('modal-create-jewelry-memo');
      UI.showToast(`Jewelry Memo ${memoNumber} successfully issued to ${personName}`);
      App.refreshAllDisplays();
      await DBManager.saveVault();
      await memoPushPromise;
      if (window.DBManager && issuedMainItems.length > 0) {
        await Promise.all(issuedMainItems.map(item =>
          DBManager.saveItem('jewel_catalog_items', item, { awaitCloud: true })
        ));
      }
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  renderMemoList(force = false) {
    const memos = DBManager.getJewelryMemos();
    const openMemos = memos.filter(m => m.status === 'open');
    const totalValOnMemo = openMemos.reduce((s, m) => s + (Number(m.totalValue) || 0), 0);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const overdueThreshold = (window.Settings && typeof Settings.getMemoOverdueDays === 'function') ? Settings.getMemoOverdueDays() : 7;
    const overdueCount = openMemos.filter(m => {
      const d = new Date((m.date || m.createdAt?.split('T')[0] || '') + 'T00:00:00');
      if (isNaN(d.getTime())) return false;
      const days = Math.floor((today - d) / (1000 * 60 * 60 * 24));
      return days > overdueThreshold;
    }).length;

    const elCount = document.getElementById('metric-jewelry-memo-open-count');
    const elVal = document.getElementById('metric-jewelry-memo-value');
    const elOverdue = document.getElementById('metric-jewelry-memo-overdue-count');
    if (elCount) elCount.textContent = openMemos.length;
    if (elVal) elVal.textContent = '₹' + totalValOnMemo.toLocaleString(undefined, { minimumFractionDigits: 2 });
    if (elOverdue) elOverdue.textContent = overdueCount;

    const statusFilter = document.getElementById('jewelry-memo-filter-status');
    const searchInput = document.getElementById('jewelry-memo-search-input');
    const filterVal = statusFilter ? statusFilter.value : '';
    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

    let filtered = memos.filter(m => {
      const d = new Date((m.date || m.createdAt?.split('T')[0] || '') + 'T00:00:00');
      const days = !isNaN(d.getTime()) ? Math.floor((today - d) / (1000 * 60 * 60 * 24)) : 0;
      const isOverdue = m.status === 'open' && days > overdueThreshold;

      let matchStatus = true;
      if (filterVal === 'overdue') {
        matchStatus = isOverdue;
      } else if (filterVal) {
        matchStatus = m.status === filterVal;
      }

      const matchSearch = !query ||
        (m.personName || m.customerName || m.issuedTo || '').toLowerCase().includes(query) ||
        (m.brokerName || '').toLowerCase().includes(query) ||
        (m.memoNumber || '').toLowerCase().includes(query) ||
        (m.items || []).some(it =>
          (it.name || '').toLowerCase().includes(query) ||
          (it.sku || '').toLowerCase().includes(query) ||
          (it.category || '').toLowerCase().includes(query)
        );
      return matchStatus && matchSearch;
    });

    filtered.sort((a, b) => {
      const timeB = new Date(b.createdAt || b.date || 0).getTime() || 0;
      const timeA = new Date(a.createdAt || a.date || 0).getTime() || 0;
      return timeB - timeA;
    });

    const tbody = document.getElementById('jewelry-memo-list-tbody');
    const emptyEl = document.getElementById('jewelry-memo-empty-state');
    if (!tbody) return;

    // Fingerprint check to prevent redundant DOM destruction and screen flickering
    const memoFingerprint = `${filterVal}|${query}|${filtered.length}|` +
      filtered.map(m => `${m.id}_${m.updatedAt || ''}_${m.status}_${m.totalValue}_${(m.items || []).map(it => `${it.itemId || it.sku}:${it.status}:${it.soldPrice || it.sellingPrice || 0}`).join(',')}`).join(';');

    if (!force && this._lastMemoFingerprint === memoFingerprint && tbody.children.length > 0) {
      return;
    }
    this._lastMemoFingerprint = memoFingerprint;

    // Preserve scroll position and lock tbody height to avoid scroll jump
    const scrollParent = tbody.closest('.scrollable-table') || tbody.closest('.table-container') || window;
    const prevScroll = scrollParent === window ? (window.scrollY || document.documentElement.scrollTop) : scrollParent.scrollTop;
    const prevHeight = tbody.offsetHeight;
    if (prevHeight > 0) tbody.style.minHeight = prevHeight + 'px';

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      tbody.style.minHeight = '';
      tbody.closest('table').classList.add('hidden');
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        const hasFilters = Boolean(filterVal || query);
        const titleEl = emptyEl.querySelector('h2, h3');
        const descEl = emptyEl.querySelector('p');
        if (memos.length > 0 && hasFilters) {
          if (titleEl) titleEl.textContent = 'No Jewelry Memos Match Your Filters';
          if (descEl) descEl.textContent = 'Try adjusting your search or resetting the status filter.';
        } else {
          if (titleEl) titleEl.textContent = 'No Jewelry Memos Yet';
          if (descEl) descEl.textContent = 'Issue a finished jewelry memo to start tracking client consignments.';
        }
      }
      return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');
    tbody.closest('table').classList.remove('hidden');

    const statusStyle = {
      open: { bg: 'rgba(245, 158, 11, 0.18)', color: '#f59e0b', border: 'rgba(245, 158, 11, 0.35)' },
      closed: { bg: 'rgba(140,140,160,0.15)', color: 'var(--text-muted)', border: 'transparent' }
    };

    const fragment = document.createDocumentFragment();

    filtered.forEach(memo => {
      let dateFmt = '—';
      const d = memo.date ? new Date(memo.date.includes('T') ? memo.date : memo.date + 'T00:00:00') : new Date(memo.createdAt || 0);
      const daysOpen = !isNaN(d.getTime()) ? Math.max(0, Math.floor((today - d) / (1000 * 60 * 60 * 24))) : 0;
      if (!isNaN(d.getTime())) {
        dateFmt = d.toLocaleDateString('en-IN', {
          day: '2-digit', month: 'short', year: 'numeric'
        });
      }

      let badgeHtml = '';
      if (memo.status === 'open' && typeof window !== 'undefined' && window.MemoCore && typeof window.MemoCore.renderAgingBadgeHtml === 'function') {
        badgeHtml = window.MemoCore.renderAgingBadgeHtml(memo, { thresholdDays: overdueThreshold, activeLabel: 'On Memo' });
      } else if (memo.status === 'open') {
        if (daysOpen > overdueThreshold) {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(239,68,68,0.15);color:#ef4444;border:1px solid rgba(239,68,68,0.3);" title="${daysOpen} days open (Overdue)">🚨 Overdue (${daysOpen}d)</span>`;
        } else if (daysOpen >= Math.max(2, overdueThreshold - 3)) {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(245,158,11,0.15);color:#f59e0b;border:1px solid rgba(245,158,11,0.3);" title="${daysOpen} days open">⚠️ ${daysOpen}d open</span>`;
        } else {
          badgeHtml = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(80,200,120,0.15);color:#50c878;border:1px solid rgba(80,200,120,0.3);" title="${daysOpen} days open">On Memo (${daysOpen}d)</span>`;
        }
      } else {
        const st = statusStyle[memo.status] || statusStyle.closed;
        badgeHtml = `<span style="display:inline-block;padding:2px 10px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:${st.bg};color:${st.color};border:1px solid ${st.border};">${memo.status === 'open' ? 'ON MEMO' : 'CLOSED'}</span>`;
      }

      const person = memo.personName || memo.customerName || memo.issuedTo;
      const broker = memo.brokerName && memo.brokerName !== '—' ? memo.brokerName : '';
      const recipientDisplay = person
        ? `<div><strong style="color:var(--text-main);">${UI.escapeHtml(person)}</strong>${broker ? `<br><span style="font-size:11px;color:var(--text-muted);">Broker: ${UI.escapeHtml(broker)}</span>` : ''}</div>`
        : UI.escapeHtml(broker || '—');

      const memoNumberDisplay = memo.memoNumber || '—';
      const totalVal = Number(memo.totalValue) || 0;
      const itemCount = Array.isArray(memo.items) ? memo.items.length : 0;
      const hasSoldItems = (memo.items || []).some(it => it.status === 'sold');
      const canDelete = memo.status === 'open' && !hasSoldItems;

      const tr = document.createElement('tr');
      tr.className = 'clickable-memo-row';
      tr.innerHTML = `
        <td data-label="Memo #" style="font-weight:700;font-family:var(--font-serif);">${UI.escapeHtml(memoNumberDisplay)}</td>
        <td data-label="Date">${dateFmt}</td>
        <td data-label="Recipient">${recipientDisplay}</td>
        <td data-label="Value" style="text-align:right;font-weight:700;color:var(--text-gold-dark);">₹${totalVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
        <td data-label="Pieces" style="text-align:center;">${itemCount}</td>
        <td data-label="Status">${badgeHtml}</td>
        <td data-label="Actions">
          <div style="display:flex;gap:6px;justify-content:center;align-items:center;">
            ${memo.status === 'open'
              ? `<button type="button" class="btn btn-primary btn-small btn-sell-memo" style="font-size:11px;background:#22c55e;border-color:#22c55e;color:#fff;">Sell</button>`
              : `<button type="button" class="btn btn-secondary btn-small btn-view-memo" style="font-size:11px;">View</button>`
            }
            <div class="row-overflow-wrap" style="position:relative;">
              <button type="button" class="btn btn-secondary btn-small btn-memo-row-overflow" aria-label="More actions for ${UI.escapeHtml(memoNumberDisplay)}" style="padding:3px 8px;font-size:14px;line-height:1;">⋯</button>
              <div class="row-overflow-menu hidden" style="position:absolute;right:0;top:100%;margin-top:4px;min-width:155px;background:var(--bg-card);border:1px solid var(--border-light);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,0.28);z-index:40;padding:4px;display:flex;flex-direction:column;gap:2px;">
                <button type="button" class="toolbar-overflow-item btn-view-memo-menu">View Details</button>
                <button type="button" class="toolbar-overflow-item btn-print-memo-menu">🖨️ Print Memo</button>
                ${memo.status === 'open' ? `<button type="button" class="toolbar-overflow-item btn-edit-memo-menu">✏️ Edit Memo</button>` : ''}
                ${memo.status === 'open' ? `<button type="button" class="toolbar-overflow-item btn-return-memo">↩️ Return All</button>` : ''}
                ${canDelete ? `<button type="button" class="toolbar-overflow-item btn-delete-memo" style="color:var(--danger-red, #ef4444);">🗑️ Delete Memo</button>` : ''}
              </div>
            </div>
          </div>
        </td>
      `;

      tr.addEventListener('click', (e) => {
        if (e.target.closest('button, .row-overflow-wrap')) return;
        this.openMemoDetail(memo.id);
      });
      const overflowBtn = tr.querySelector('.btn-memo-row-overflow');
      const overflowMenu = tr.querySelector('.row-overflow-menu');
      if (overflowBtn && overflowMenu) {
        overflowBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          document.querySelectorAll('.row-overflow-menu:not(.hidden)').forEach(m => { if (m !== overflowMenu) m.classList.add('hidden'); });
          overflowMenu.classList.toggle('hidden');
        });
      }
      const viewBtn = tr.querySelector('.btn-view-memo');
      if (viewBtn) viewBtn.addEventListener('click', () => this.openMemoDetail(memo.id));
      const viewMenuBtn = tr.querySelector('.btn-view-memo-menu');
      if (viewMenuBtn) viewMenuBtn.addEventListener('click', () => { if (overflowMenu) overflowMenu.classList.add('hidden'); this.openMemoDetail(memo.id); });
      const printMenuBtn = tr.querySelector('.btn-print-memo-menu');
      if (printMenuBtn) printMenuBtn.addEventListener('click', () => { if (overflowMenu) overflowMenu.classList.add('hidden'); this.printReceipt(memo); });
      const editMenuBtn = tr.querySelector('.btn-edit-memo-menu');
      if (editMenuBtn) editMenuBtn.addEventListener('click', () => { if (overflowMenu) overflowMenu.classList.add('hidden'); this.openEditMemoModal(memo.id); });
      const retBtn = tr.querySelector('.btn-return-memo');
      const sellBtn = tr.querySelector('.btn-sell-memo');
      const delBtn = tr.querySelector('.btn-delete-memo');
      if (retBtn) retBtn.addEventListener('click', () => { if (overflowMenu) overflowMenu.classList.add('hidden'); this.handleBatchMemoAction(memo.id, 'returned'); });
      if (sellBtn) sellBtn.addEventListener('click', () => this.handleBatchMemoAction(memo.id, 'sold'));
      if (delBtn) delBtn.addEventListener('click', () => { if (overflowMenu) overflowMenu.classList.add('hidden'); this.handleDeleteMemo(memo.id); });

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);

    requestAnimationFrame(() => {
      tbody.style.minHeight = '';
      if (scrollParent === window) {
        window.scrollTo({ top: prevScroll, behavior: 'instant' });
      } else {
        scrollParent.scrollTop = prevScroll;
      }
    });
  },

  openMemoDetail(memoId) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo) return;

    let dateFmt = '—';
    if (memo.date) {
      const d = new Date(memo.date.includes('T') ? memo.date : memo.date + 'T00:00:00');
      if (!isNaN(d.getTime())) {
        dateFmt = d.toLocaleDateString('en-IN', {
          day: '2-digit', month: 'short', year: 'numeric'
        });
      }
    }

    const memoNumEl = document.getElementById('jewelry-memo-detail-number');
    if (memoNumEl) memoNumEl.textContent = memo.memoNumber || '—';
    const personEl = document.getElementById('jewelry-memo-detail-person');
    if (personEl) personEl.textContent = memo.personName || memo.customerName || memo.issuedTo || '—';
    const brokerEl = document.getElementById('jewelry-memo-detail-broker');
    if (brokerEl) brokerEl.textContent = memo.brokerName || '—';
    const dateEl = document.getElementById('jewelry-memo-detail-date');
    if (dateEl) dateEl.textContent = dateFmt;
    const statusEl = document.getElementById('jewelry-memo-detail-status');
    if (statusEl) statusEl.textContent = memo.status === 'open' ? 'ON MEMO' : 'CLOSED';
    const notesEl = document.getElementById('jewelry-memo-detail-notes');
    if (notesEl) notesEl.textContent = memo.notes || '—';
    const valEl = document.getElementById('jewelry-memo-detail-total-value');
    if (valEl) valEl.textContent = '₹' + (Number(memo.totalValue) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 });

    const closedRow = document.getElementById('jewelry-memo-detail-closed-row');
    if (memo.closedAt && closedRow) {
      const cd = new Date(memo.closedAt);
      const cdFmt = !isNaN(cd.getTime()) ? cd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
      const closedAtEl = document.getElementById('jewelry-memo-detail-closed-at');
      if (closedAtEl) closedAtEl.textContent = cdFmt;
      closedRow.classList.remove('hidden');
    } else if (closedRow) {
      closedRow.classList.add('hidden');
    }

    const tbody = document.getElementById('jewelry-memo-detail-items-tbody');
    if (tbody) {
      tbody.innerHTML = '';

      (memo.items || []).forEach((item, index) => {
        const mainItem = DBManager.getItems().find(i => i.id === item.itemId || i.sku === item.sku);
        const imgSrc = item.image || (mainItem ? mainItem.image : null);
        const sku = item.sku || mainItem?.sku || '—';
        const name = item.name || mainItem?.name || 'Unnamed Piece';
        const category = item.category || mainItem?.category || '—';
        const price = Number(item.sellingPrice !== undefined ? item.sellingPrice : (mainItem?.sellingPrice || 0));

        const imgHtml = imgSrc
          ? `<img src="${imgSrc}" alt="${UI.escapeHtml(name)}" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);cursor:pointer;" class="memo-detail-thumb-img">`
          : `<div style="width:36px;height:36px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);display:flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:0.6;"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;

        const statusBadge = item.status === 'open'
          ? `<span style="display:inline-block;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:700;background:rgba(245,158,11,0.18);color:#f59e0b;border:1px solid rgba(245,158,11,0.35);">ON MEMO</span>`
          : item.status === 'returned'
            ? `<span style="display:inline-block;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:700;background:rgba(80,200,120,0.15);color:var(--success-color);">RETURNED</span>`
            : `<span style="display:inline-block;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:700;background:rgba(212,175,55,0.15);color:var(--text-gold-dark);">SOLD</span>`;

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td style="padding:6px 10px;text-align:center;">${imgHtml}</td>
          <td style="padding:8px 10px;font-weight:700;">${UI.escapeHtml(sku)}</td>
          <td style="padding:8px 10px;">${UI.escapeHtml(name)}</td>
          <td style="padding:8px 10px;">${UI.escapeHtml(category)}</td>
          <td style="padding:8px 10px;text-align:right;font-weight:700;color:var(--text-gold-dark);">₹${price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
          <td style="padding:8px 10px;text-align:center;">
            ${statusBadge}
          </td>
          <td style="padding:8px 10px;text-align:center;">
            ${memo.status === 'open' && item.status === 'open' ? `
              <div style="display:flex;gap:6px;justify-content:center;">
                <button type="button" class="btn btn-secondary btn-small btn-row-return" style="font-size:11px;padding:3px 8px;" data-index="${index}">Return to Stock</button>
                <button type="button" class="btn btn-primary btn-small btn-row-sell" style="font-size:11px;padding:3px 8px;background:#22c55e;border-color:#22c55e;color:#fff;" data-index="${index}">Sell Item</button>
              </div>
            ` : '—'}
          </td>
        `;

        const thumbImg = tr.querySelector('.memo-detail-thumb-img');
        if (thumbImg) {
          thumbImg.addEventListener('click', () => {
            App.openJewelryDetailModal(mainItem || item);
          });
        }

        if (memo.status === 'open' && item.status === 'open') {
          tr.querySelector('.btn-row-return').addEventListener('click', () => this.handleReturnMemoItem(memo.id, index));
          tr.querySelector('.btn-row-sell').addEventListener('click', () => this.openCompleteSaleModal(memo.id, index));
        }

        tbody.appendChild(tr);
      });
    }

    // Wire Batch Actions & Delete in footer
    const actionsFooter = document.getElementById('jewelry-memo-detail-actions');
    if (actionsFooter) {
      actionsFooter.innerHTML = `
        ${memo.status === 'open' ? `
          <button type="button" class="btn btn-secondary" id="btn-memo-detail-edit-memo" style="font-size:12px;">✏️ Edit Memo</button>
          <button type="button" class="btn btn-secondary" id="btn-memo-detail-return-all">Return All to Stock</button>
          <button type="button" class="btn btn-primary" id="btn-memo-detail-sell-all" style="background:#22c55e;border-color:#22c55e;color:#fff;">Sell All Pieces</button>
        ` : ''}
        <button type="button" class="btn btn-secondary" id="btn-memo-detail-delete-memo" style="color:var(--danger-red, #ef4444);border-color:rgba(239,68,68,0.3);">Delete Memo</button>
      `;
      const editBtn = document.getElementById('btn-memo-detail-edit-memo');
      if (editBtn) editBtn.onclick = () => this.openEditMemoModal(memo.id);
      const retAllBtn = document.getElementById('btn-memo-detail-return-all');
      if (retAllBtn) retAllBtn.onclick = () => this.handleBatchMemoAction(memo.id, 'returned');
      const sellAllBtn = document.getElementById('btn-memo-detail-sell-all');
      if (sellAllBtn) sellAllBtn.onclick = () => this.handleBatchMemoAction(memo.id, 'sold');
      const delMemoBtn = document.getElementById('btn-memo-detail-delete-memo');
      if (delMemoBtn) delMemoBtn.onclick = () => this.handleDeleteMemo(memo.id);
    }

    // Print Receipt button wire up
    const btnPrintReceipt = document.getElementById('btn-jewelry-memo-print-receipt');
    if (btnPrintReceipt) {
      btnPrintReceipt.onclick = () => this.printReceipt(memo);
    }

    UI.openModal('modal-jewelry-memo-detail');
  },

  async handleDeleteMemo(memoId) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo) return;

    UI.confirm(
      `Are you sure you want to permanently delete Memo ${memo.memoNumber}?\n\nThis will remove the memo record and restore any unsold pieces back to "In Stock" inventory.`,
      async () => {
        let restoredCount = 0;
        const restoredItems = [];
        const nowIso = new Date().toISOString();

        // Restore items attached to this memo back to In Stock if not sold
        (memo.items || []).forEach(memoItem => {
          const mainItem = DBManager.database.items.find(i =>
            (memoItem.itemId && i.id === memoItem.itemId) ||
            (memoItem.sku && i.sku && i.sku.trim().toLowerCase() === memoItem.sku.trim().toLowerCase())
          );
          if (mainItem) {
            if (memoItem.status === 'open') {
              mainItem.status = 'In Stock';
              mainItem.issuedTo = null;
              mainItem.issuedBroker = null;
              mainItem.issuedMemoNumber = null;
              mainItem.activeMemoId = null;
              mainItem.statusChangedAt = nowIso;
              mainItem.updatedAt = nowIso;
              restoredItems.push(mainItem);
              restoredCount++;
            }
          }
        });

        if (restoredItems.length > 0) {
          DBManager.resequenceJewelrySno();
          if (window.DBManager) {
            restoredItems.forEach(mi => DBManager.saveItem('jewel_catalog_items', mi));
          }
        }

        // Delete memo from storage (via DBManager.deleteItem first so indexes and cloud tombstones stay clean)
        if (window.DBManager) {
          await DBManager.deleteItem('jewel_catalog_jewelry_memos', memoId);
        } else {
          DBManager.database.jewelryMemos = (DBManager.database.jewelryMemos || []).filter(m => m.id !== memoId);
        }

        DBManager.addLog(
          'DELETE',
          memo.id,
          `Jewelry Memo ${memo.memoNumber}`,
          `Deleted Jewelry Memo ${memo.memoNumber} (${memo.personName || 'No recipient'}). ${restoredCount > 0 ? `Restored ${restoredCount} piece(s) back to In Stock.` : ''}`,
          []
        );

        this._pushToCloud(null, true, memo.id);

        try {
          await DBManager.saveVault();
          UI.closeModal('modal-jewelry-memo-detail');
          UI.showToast(`Jewelry Memo ${memo.memoNumber} deleted successfully.`);
          App.refreshAllDisplays();
          this.renderMemoList();
        } catch (err) {
          UI.showToast("Error deleting memo: " + err.message, true);
        }
      }
    );
  },

  // ── Handle Return Item Back to Inventory ────────────────────────────────────

  async handleReturnMemoItem(memoId, index) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo) return;

    const item = memo.items[index];
    if (!item || item.status !== 'open') return;

    UI.confirm(`Take SKU: ${item.sku} back to inventory stock?`, async () => {
      const nowIso = new Date().toISOString();
      item.status = 'returned';

      // Revert piece in main inventory back to 'In Stock'
      const mainItem = DBManager.database.items.find(i =>
        (item.itemId && i.id === item.itemId) ||
        (item.sku && i.sku && i.sku.trim().toLowerCase() === item.sku.trim().toLowerCase())
      );
      if (mainItem) {
        mainItem.status = 'In Stock';
        mainItem.issuedTo = null;
        mainItem.issuedBroker = null;
        mainItem.issuedMemoNumber = null;
        mainItem.activeMemoId = null;
        mainItem.statusChangedAt = nowIso;
        mainItem.updatedAt = nowIso;
      }

      DBManager.resequenceJewelrySno();
      if (mainItem && window.DBManager) {
        DBManager.saveItem('jewel_catalog_items', mainItem);
      }

      // Check if all items in memo are resolved
      const allDone = memo.items.every(it => it.status !== 'open');
      if (allDone) {
        memo.status = 'closed';
        memo.closedAt = nowIso;
      } else {
        memo.totalValue = memo.items
          .filter(it => it.status === 'open')
          .reduce((sum, it) => sum + (Number(it.sellingPrice) || 0), 0);
      }
      memo.updatedAt = nowIso;
      if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_memos', memo);

      DBManager.addLog(
        'EDIT', memo.id, `Jewelry Memo ${memo.memoNumber}`,
        `Returned SKU: ${item.sku} back to stock from Memo ${memo.memoNumber}`,
        []
      );

      this._pushToCloud(memo);

      try {
        UI.showToast(`Piece ${item.sku} returned to stock.`);
        App.refreshAllDisplays();
        this.openMemoDetail(memo.id);
        await DBManager.saveVault();
      } catch (err) {
        UI.showToast(err.message, true);
      }
    });
  },

  // ── Complete Sale Modal & Execution ────────────────────────────────────────

  openCompleteSaleModal(memoId, index, directItem = null) {
    let memo = null;
    let memoItem = null;
    let mainItem = null;

    const titleEl = document.getElementById('jewelry-sale-modal-title');
    if (titleEl) titleEl.textContent = "Complete Jewelry Sale";
    const btnConfirm = document.getElementById('btn-confirm-jewelry-sale');
    if (btnConfirm) btnConfirm.textContent = "Confirm & Finalize Sale";
    const saleIdInput = document.getElementById('jewelry-sale-id');
    if (saleIdInput) saleIdInput.value = '';

    if (directItem) {
      mainItem = directItem;
      // Auto-detect if this piece is currently open on an active memo so selling directly settles that memo cleanly
      let linkedMemo = null;
      let linkedIdx = -1;
      for (const m of (DBManager.getJewelryMemos() || [])) {
        if (!m || m.status === 'closed' || !Array.isArray(m.items)) continue;
        const idx = m.items.findIndex(it =>
          it && it.status === 'open' && (
            (it.itemId && String(it.itemId) === String(mainItem.id)) ||
            (it.sku && mainItem.sku && String(it.sku).trim().toLowerCase() === String(mainItem.sku).trim().toLowerCase())
          )
        );
        if (idx >= 0) {
          linkedMemo = m;
          linkedIdx = idx;
          break;
        }
      }

      if (linkedMemo && linkedIdx >= 0) {
        memo = linkedMemo;
        memoItem = linkedMemo.items[linkedIdx];
        document.getElementById('jewelry-sale-memo-id').value = linkedMemo.id;
        document.getElementById('jewelry-sale-item-index').value = String(linkedIdx);
      } else {
        document.getElementById('jewelry-sale-memo-id').value = '';
        document.getElementById('jewelry-sale-item-index').value = '-1';
      }
      document.getElementById('jewelry-sale-item-id').value = mainItem.id;

      document.getElementById('jewelry-sale-piece-name').textContent = mainItem.name || 'Unnamed Piece';
      document.getElementById('jewelry-sale-piece-sku').textContent = `SKU: ${mainItem.sku || 'N/A'} | Category: ${mainItem.category || 'Jewelry'}`;

      const defaultCustomer = (memo && memo.personName) || mainItem.issuedTo || '';
      const rawBroker = (memo && memo.brokerName) || mainItem.issuedBroker || '';
      document.getElementById('jewelry-sale-customer-name').value = defaultCustomer;
      document.getElementById('jewelry-sale-broker-name').value = (rawBroker && rawBroker !== '—') ? rawBroker : '';
    } else {
      memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
      if (!memo) return;

      memoItem = memo.items[index];
      if (!memoItem || memoItem.status !== 'open') return;

      mainItem = DBManager.getItems().find(i => i.id === memoItem.itemId || i.sku === memoItem.sku);

      document.getElementById('jewelry-sale-memo-id').value = memo.id;
      document.getElementById('jewelry-sale-item-index').value = index;
      document.getElementById('jewelry-sale-item-id').value = memoItem.itemId;

      document.getElementById('jewelry-sale-piece-name').textContent = memoItem.name;
      document.getElementById('jewelry-sale-piece-sku').textContent = `SKU: ${memoItem.sku} | Category: ${memoItem.category}`;

      document.getElementById('jewelry-sale-customer-name').value = memo.personName || '';
      document.getElementById('jewelry-sale-broker-name').value = (memo.brokerName && memo.brokerName !== '—') ? memo.brokerName : '';
    }

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const evalItem = mainItem ? Calc.evaluateItem(mainItem, goldRate) : null;
    const mfgCost = (mainItem && mainItem.mfgCostPrice && Number(mainItem.mfgCostPrice) > 0)
      ? Number(mainItem.mfgCostPrice)
      : ((evalItem && evalItem.mfgGrandTotal) ? evalItem.mfgGrandTotal : (memoItem?.mfgCost || (mainItem?.mfgCostPrice || 0)));
    const replacementCost = (evalItem && evalItem.marketCostPrice) ? evalItem.marketCostPrice : mfgCost;

    const mfgCostEl = document.getElementById('jewelry-sale-mfg-cost');
    if (mfgCostEl) {
      mfgCostEl.value = `₹${mfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      mfgCostEl.dataset.mfgCost = mfgCost;
    }

    const repCostEl = document.getElementById('jewelry-sale-replacement-cost');
    if (repCostEl) {
      repCostEl.value = `₹${replacementCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      repCostEl.dataset.replacementCost = replacementCost;
    }

    // Populate Reference Stock Price & Quoted Memo Price banner
    const stockPrice = Math.round(evalItem ? evalItem.sellingPrice : 0);
    const refStockEl = document.getElementById('jewelry-sale-ref-stock-price');
    if (refStockEl) {
      refStockEl.textContent = `₹${stockPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    }

    const memoWrapper = document.getElementById('jewelry-sale-ref-memo-wrapper');
    const memoPriceEl = document.getElementById('jewelry-sale-ref-memo-price');
    if (memoItem && memoItem.sellingPrice !== undefined) {
      if (memoWrapper) memoWrapper.style.display = '';
      if (memoPriceEl) memoPriceEl.textContent = `₹${Number(memoItem.sellingPrice).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    } else {
      if (memoWrapper) memoWrapper.style.display = 'none';
    }

    const initialPrice = memoItem ? memoItem.sellingPrice : (evalItem ? evalItem.sellingPrice : 0);
    document.getElementById('jewelry-sale-final-price').value = initialPrice;
    document.getElementById('jewelry-sale-date').value = new Date().toISOString().split('T')[0];
    document.getElementById('jewelry-sale-notes').value = '';

    this.updateSaleProfitCalculation();
    UI.openModal('modal-complete-jewelry-sale');

    // Focus the final price input right inside the modal (no duplicate prompt popup)
    const finalPriceInp = document.getElementById('jewelry-sale-final-price');
    if (finalPriceInp) {
      setTimeout(() => {
        finalPriceInp.focus();
        finalPriceInp.select();
      }, 60);
    }
  },

  updateSaleProfitCalculation() {
    const mfgCost = parseFloat(document.getElementById('jewelry-sale-mfg-cost')?.dataset.mfgCost || 0);
    const repCost = parseFloat(document.getElementById('jewelry-sale-replacement-cost')?.dataset.replacementCost || mfgCost);
    const finalPrice = parseFloat(document.getElementById('jewelry-sale-final-price')?.value || 0);

    const mfgProfitEl = document.getElementById('jewelry-sale-mfg-profit-display');
    const repProfitEl = document.getElementById('jewelry-sale-rep-profit-display');

    const mfgProfit = finalPrice - mfgCost;
    const mfgMarginPct = mfgCost > 0 ? ((mfgProfit / mfgCost) * 100).toFixed(2) : '0.00';
    const mfgSign = mfgProfit >= 0 ? '+' : '';
    const mfgColor = mfgProfit >= 0 ? '#22c55e' : '#ef4444';

    if (mfgProfitEl) {
      mfgProfitEl.textContent = `₹${mfgProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${mfgSign}${mfgMarginPct}%)`;
      mfgProfitEl.style.color = mfgColor;
    }

    const repProfit = finalPrice - repCost;
    const repMarginPct = repCost > 0 ? ((repProfit / repCost) * 100).toFixed(2) : '0.00';
    const repSign = repProfit >= 0 ? '+' : '';
    const repColor = repProfit >= 0 ? 'var(--info-color, #38bdf8)' : '#ef4444';

    if (repProfitEl) {
      repProfitEl.textContent = `₹${repProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${repSign}${repMarginPct}%)`;
      repProfitEl.style.color = repColor;
    }
  },

  async handleConfirmJewelrySale() {
    const saleId = document.getElementById('jewelry-sale-id')?.value;
    const memoId = document.getElementById('jewelry-sale-memo-id').value;
    const index = parseInt(document.getElementById('jewelry-sale-item-index').value, 10);
    const itemId = document.getElementById('jewelry-sale-item-id').value;
    const customerName = (document.getElementById('jewelry-sale-customer-name').value || '').trim();
    const brokerName = (document.getElementById('jewelry-sale-broker-name').value || '').trim();
    const finalSoldPrice = parseFloat(document.getElementById('jewelry-sale-final-price').value || 0);
    const saleDate = document.getElementById('jewelry-sale-date').value;
    const notes = (document.getElementById('jewelry-sale-notes').value || '').trim();

    if (!customerName) {
      UI.showToast('Please enter the customer / client name.', true);
      return;
    }
    if (isNaN(finalSoldPrice) || finalSoldPrice <= 0) {
      UI.showToast('Please enter a valid final sold price.', true);
      return;
    }
    if (!saleDate) {
      UI.showToast('Please select the sale date.', true);
      return;
    }

    const mfgCost = parseFloat(document.getElementById('jewelry-sale-mfg-cost')?.dataset.mfgCost || 0);
    const replacementCost = parseFloat(document.getElementById('jewelry-sale-replacement-cost')?.dataset.replacementCost || mfgCost);
    const profit = finalSoldPrice - mfgCost;
    const marginPct = mfgCost > 0 ? (profit / mfgCost) * 100 : 0;
    const replacementProfit = finalSoldPrice - replacementCost;
    const replacementMarginPct = replacementCost > 0 ? (replacementProfit / replacementCost) * 100 : 0;
    const goldCommodityGain = replacementCost - mfgCost;

    let mainItem = DBManager.database.items.find(i => i.id === itemId || i.sku === itemId);
    let pieceName = mainItem?.name || 'Jewelry Piece';
    let pieceSku = mainItem?.sku || 'N/A';
    let pieceCategory = mainItem?.category || 'Jewelry';

    const mfgDate = (mainItem && mainItem.mfgDate)
      ? mainItem.mfgDate
      : (mainItem && mainItem.createdAt ? mainItem.createdAt.split('T')[0] : saleDate);
    const mfgTime = new Date(mfgDate + 'T00:00:00').getTime();
    const saleTime = new Date(saleDate + 'T00:00:00').getTime();
    const diffMs = Math.max(0, saleTime - mfgTime);
    const daysElapsed = Math.round(diffMs / (1000 * 60 * 60 * 24));
    const monthsElapsed = Math.max(0.1, Number((daysElapsed / 30.4375).toFixed(2)));
    const monthlyProfitPct = Number((marginPct / monthsElapsed).toFixed(2));

    if (!DBManager.database.jewelrySales) DBManager.database.jewelrySales = [];

    if (saleId) {
      // ── Updating an existing sale record (match strictly by sale id first to avoid colliding on reused SKUs) ──
      const nowIso = new Date().toISOString();
      const targetItemId = mainItem ? mainItem.id : itemId;
      let existingSale = DBManager.database.jewelrySales.find(s => s && s.id === saleId);
      if (!existingSale && targetItemId) {
        existingSale = DBManager.database.jewelrySales.find(s => s && s.itemId && String(s.itemId) === String(targetItemId));
      }
      if (!existingSale && !targetItemId && pieceSku && pieceSku !== 'N/A') {
        existingSale = DBManager.database.jewelrySales.find(s => s && s.sku && s.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase());
      }
      if (existingSale) {
        if (!existingSale.itemId && targetItemId) existingSale.itemId = targetItemId;
        existingSale.soldPrice = finalSoldPrice;
        existingSale.mfgCost = mfgCost;
        existingSale.replacementCost = replacementCost;
        existingSale.profit = profit;
        existingSale.mfgProfit = profit;
        existingSale.marginPct = marginPct;
        existingSale.mfgMarginPct = marginPct;
        existingSale.replacementProfit = replacementProfit;
        existingSale.replacementMarginPct = replacementMarginPct;
        existingSale.goldCommodityGain = goldCommodityGain;
        existingSale.daysElapsed = daysElapsed;
        existingSale.monthsElapsed = monthsElapsed;
        existingSale.monthlyProfitPct = monthlyProfitPct;
        existingSale.customerName = customerName;
        existingSale.brokerName = brokerName || '—';
        existingSale.saleDate = saleDate;
        existingSale.notes = notes;
        existingSale.updatedAt = nowIso;
      } else {
        const deterministicId = targetItemId
          ? `jsale_${targetItemId}`
          : (saleId.startsWith('legacy_') ? `jsale_${String(pieceSku || Date.now()).toLowerCase().replace(/[^a-z0-9_-]/g, '')}` : saleId);
        existingSale = {
          id: deterministicId,
          saleNumber: this.getNextSaleNumber(),
          saleDate,
          mfgDate,
          daysElapsed,
          monthsElapsed,
          memoId: memoId || null,
          memoNumber: (mainItem && mainItem.issuedMemoNumber) || '—',
          itemId: targetItemId,
          sku: pieceSku,
          name: pieceName,
          category: pieceCategory,
          customerName,
          brokerName: brokerName || '—',
          mfgCost,
          replacementCost,
          soldPrice: finalSoldPrice,
          profit,
          mfgProfit: profit,
          marginPct,
          mfgMarginPct: marginPct,
          replacementProfit,
          replacementMarginPct,
          goldCommodityGain,
          monthlyProfitPct,
          notes,
          itemSnapshot: mainItem ? JSON.parse(JSON.stringify(mainItem)) : null,
          createdAt: nowIso,
          updatedAt: nowIso
        };
      }

      const targetMemoId = memoId || existingSale.memoId || null;
      const memo = (DBManager.getJewelryMemos() || []).find(m => {
        if (!m || !Array.isArray(m.items)) return false;
        if (targetMemoId && m.id === targetMemoId) return true;
        return m.items.some(it =>
          it && (it.status === 'sold' || it.status === 'open') && (
            (targetItemId && it.itemId === targetItemId) ||
            (pieceSku && pieceSku !== 'N/A' && it.sku && it.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase())
          )
        );
      });

      if (memo && Array.isArray(memo.items)) {
        const mItem = memo.items.find(it =>
          it && (
            (targetItemId && it.itemId === targetItemId) ||
            (pieceSku && pieceSku !== 'N/A' && it.sku && it.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase())
          )
        );
        if (mItem) {
          mItem.status = 'sold';
          mItem.soldPrice = finalSoldPrice;
          if (!existingSale.memoId) existingSale.memoId = memo.id;
          if (!existingSale.memoNumber || existingSale.memoNumber === '—') existingSale.memoNumber = memo.memoNumber;
        }
        const allDone = memo.items.every(it => it.status !== 'open');
        if (allDone && memo.status !== 'closed') {
          memo.status = 'closed';
          memo.closedAt = nowIso;
        }
        memo.updatedAt = nowIso;
        if (window.DBManager) await DBManager.saveItem('jewel_catalog_jewelry_memos', memo);
        this._pushToCloud(memo);
      }

      if (window.DBManager) {
        await DBManager.saveItem('jewel_catalog_jewelry_sales', existingSale);
      } else if (!DBManager.database.jewelrySales.includes(existingSale)) {
        DBManager.database.jewelrySales.push(existingSale);
      }

      if (mainItem) {
        mainItem.status = 'Sold';
        mainItem.sno = null;
        mainItem.soldPrice = finalSoldPrice;
        mainItem.soldDate = saleDate;
        mainItem.soldTo = customerName;
        mainItem.soldBroker = brokerName;
        mainItem.activeSaleId = existingSale.id;
        mainItem.updatedAt = nowIso;
        if (window.DBManager) await DBManager.saveItem('jewel_catalog_items', mainItem);
      }

      DBManager.addLog(
        'EDIT',
        mainItem ? mainItem.id : itemId,
        `Sale Price Updated`,
        `Updated sale price for ${pieceSku} (${pieceName}) to ₹${finalSoldPrice.toLocaleString()} (Profit: ₹${profit.toLocaleString()})`,
        []
      );

      try {
        UI.closeModal('modal-complete-jewelry-sale');
        UI.showToast(`Sale price updated for SKU: ${pieceSku} to ₹${finalSoldPrice.toLocaleString()}!`);
        App.refreshAllDisplays();
        if (window.JewelrySalesController) window.JewelrySalesController.renderSalesList();
        await DBManager.saveVault();
      } catch (err) {
        UI.showToast(err.message, true);
      }
      return;
    }

    // ── Creating a new sale record ────────────────────────────────────
    const nowIso = new Date().toISOString();
    const saleTargetId = mainItem ? mainItem.id : (itemId || pieceSku || Date.now());
    const canonicalSaleId = `jsale_${saleTargetId}`;

    // Remove any non-canonical duplicate sale records for the same piece so there is strictly 1 sale per piece
    const staleDuplicates = (DBManager.database.jewelrySales || []).filter(s =>
      s && s.id !== canonicalSaleId && (
        (saleTargetId && s.itemId && String(s.itemId) === String(saleTargetId)) ||
        (pieceSku && pieceSku !== 'N/A' && s.sku && s.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase())
      )
    );
    for (const dup of staleDuplicates) {
      if (window.DBManager) {
        await DBManager.deleteItem('jewel_catalog_jewelry_sales', dup.id);
      } else {
        DBManager.database.jewelrySales = DBManager.database.jewelrySales.filter(x => x.id !== dup.id);
      }
    }

    // Auto-resolve open memo if piece was sold directly while out on an open memo
    let resolvedMemo = memoId ? DBManager.getJewelryMemos().find(m => m.id === memoId) : null;
    let resolvedIndex = index;
    if (!resolvedMemo) {
      for (const m of (DBManager.getJewelryMemos() || [])) {
        if (!m || m.status === 'closed' || !Array.isArray(m.items)) continue;
        const foundIdx = m.items.findIndex(it =>
          it && it.status === 'open' && (
            (saleTargetId && it.itemId && String(it.itemId) === String(saleTargetId)) ||
            (pieceSku && pieceSku !== 'N/A' && it.sku && it.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase())
          )
        );
        if (foundIdx >= 0) {
          resolvedMemo = m;
          resolvedIndex = foundIdx;
          break;
        }
      }
    }

    const saleRecord = {
      id: canonicalSaleId,
      saleNumber: this.getNextSaleNumber(),
      saleDate,
      mfgDate,
      daysElapsed,
      monthsElapsed,
      memoId: resolvedMemo ? resolvedMemo.id : (memoId || null),
      memoNumber: resolvedMemo ? resolvedMemo.memoNumber : '—',
      itemId: mainItem ? mainItem.id : itemId,
      sku: pieceSku,
      name: pieceName,
      category: pieceCategory,
      customerName,
      brokerName: brokerName || '—',
      mfgCost,
      replacementCost,
      soldPrice: finalSoldPrice,
      profit,
      mfgProfit: profit,
      marginPct,
      mfgMarginPct: marginPct,
      replacementProfit,
      replacementMarginPct,
      goldCommodityGain,
      monthlyProfitPct,
      notes,
      itemSnapshot: mainItem ? JSON.parse(JSON.stringify(mainItem)) : null,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    if (resolvedMemo) {
      saleRecord.memoNumber = resolvedMemo.memoNumber;
      const memoItem = (resolvedIndex >= 0 && resolvedMemo.items[resolvedIndex])
        ? resolvedMemo.items[resolvedIndex]
        : (resolvedMemo.items || []).find(it =>
            it && (
              (saleTargetId && it.itemId && String(it.itemId) === String(saleTargetId)) ||
              (pieceSku && pieceSku !== 'N/A' && it.sku && it.sku.trim().toLowerCase() === pieceSku.trim().toLowerCase())
            )
          );
      if (memoItem) {
        memoItem.status = 'sold';
        memoItem.soldPrice = finalSoldPrice;
        pieceName = memoItem.name || pieceName;
        pieceSku = memoItem.sku || pieceSku;
        pieceCategory = memoItem.category || pieceCategory;
        saleRecord.name = pieceName;
        saleRecord.sku = pieceSku;
        saleRecord.category = pieceCategory;
      }

      const allDone = resolvedMemo.items.every(it => it.status !== 'open');
      if (allDone) {
        resolvedMemo.status = 'closed';
        resolvedMemo.closedAt = nowIso;
      } else {
        resolvedMemo.totalValue = resolvedMemo.items
          .filter(it => it.status === 'open')
          .reduce((sum, it) => sum + (Number(it.sellingPrice) || 0), 0);
      }
      resolvedMemo.updatedAt = nowIso;
      if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_memos', resolvedMemo);
    }

    if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_sales', saleRecord);

    // Mark item as Sold in main catalog
    if (mainItem) {
      mainItem.status = 'Sold';
      mainItem.sno = null;
      mainItem.soldPrice = finalSoldPrice;
      mainItem.soldDate = saleDate;
      mainItem.soldTo = customerName;
      mainItem.soldBroker = brokerName;
      mainItem.activeSaleId = saleRecord.id;
      mainItem.statusChangedAt = nowIso;
      mainItem.updatedAt = nowIso;
    }

    // Resequence remaining active inventory serial numbers before pushing sold item
    DBManager.resequenceJewelrySno();
    if (mainItem && window.DBManager) {
      DBManager.saveItem('jewel_catalog_items', mainItem);
    }

    DBManager.addLog(
      'EDIT',
      mainItem ? mainItem.id : itemId,
      `Jewelry Sale ${saleRecord.saleNumber}`,
      `Sold ${pieceSku} to ${customerName} (Broker: ${brokerName || 'None'}) for ₹${finalSoldPrice.toLocaleString()} (Profit: ₹${profit.toLocaleString()})`,
      []
    );

    try {
      UI.closeModal('modal-complete-jewelry-sale');
      UI.showToast(`Sale recorded for SKU: ${pieceSku} to ${customerName}!`);
      App.refreshAllDisplays();
      if (window.JewelrySalesController) window.JewelrySalesController.renderSalesList();
      if (memoId && resolvedMemo) this.openMemoDetail(resolvedMemo.id);
      await DBManager.saveVault();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  // ── Batch Process All Items on a Memo ──────────────────────────────────────

  async handleBatchMemoAction(memoId, action) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo || memo.status !== 'open') return;

    if (action === 'sold') {
      this.openBatchSaleModal(memoId);
      return;
    }

    // Action: Returned
    UI.confirm(`Are you sure you want to return ALL remaining pieces from Memo ${memo.memoNumber} back to In Stock inventory?`, async () => {
      const nowIso = new Date().toISOString();
      const returnedMainItems = [];
      (memo.items || []).forEach(item => {
        if (item.status === 'open') {
          item.status = 'returned';

          const mainItem = DBManager.database.items.find(i =>
            (item.itemId && i.id === item.itemId) ||
            (item.sku && i.sku && i.sku.trim().toLowerCase() === item.sku.trim().toLowerCase())
          );
          if (mainItem) {
            mainItem.status = 'In Stock';
            mainItem.issuedTo = null;
            mainItem.issuedBroker = null;
            mainItem.issuedMemoNumber = null;
            mainItem.activeMemoId = null;
            mainItem.statusChangedAt = nowIso;
            mainItem.updatedAt = nowIso;
            returnedMainItems.push(mainItem);
          }
        }
      });

      // Resequence remaining active inventory serial numbers before syncing items
      DBManager.resequenceJewelrySno();
      if (window.DBManager) {
        returnedMainItems.forEach(mi => DBManager.saveItem('jewel_catalog_items', mi));
      }

      memo.status = 'closed';
      memo.closedAt = nowIso;
      memo.updatedAt = nowIso;
      if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_memos', memo);

      DBManager.addLog(
        'EDIT', memo.id, `Jewelry Memo ${memo.memoNumber}`,
        `Closed Memo ${memo.memoNumber} (Returned All to Stock)`,
        []
      );

      this._pushToCloud(memo);

      try {
        UI.closeModal('modal-jewelry-memo-detail');
        UI.showToast(`Memo ${memo.memoNumber} marked as Returned to Stock.`);
        App.refreshAllDisplays();
        if (window.JewelrySalesController) window.JewelrySalesController.renderSalesList();
        await DBManager.saveVault();
      } catch (err) {
        UI.showToast(err.message, true);
      }
    });
  },

  openBatchSaleModal(memoId) {
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo || memo.status !== 'open') return;

    const openItems = (memo.items || []).filter(mi => mi.status === 'open');
    if (openItems.length === 0) {
      UI.showToast('No open pieces on this memo to sell.', true);
      return;
    }

    const titleEl = document.getElementById('jewelry-batch-sale-modal-title');
    if (titleEl) titleEl.textContent = `Sell Memo Pieces — ${memo.memoNumber}`;

    const memoIdInp = document.getElementById('jewelry-batch-sale-memo-id');
    if (memoIdInp) memoIdInp.value = memo.id;

    const custInp = document.getElementById('jewelry-batch-sale-customer-name');
    if (custInp) custInp.value = memo.personName || memo.customerName || memo.issuedTo || '';

    const brokerInp = document.getElementById('jewelry-batch-sale-broker-name');
    if (brokerInp) brokerInp.value = (memo.brokerName && memo.brokerName !== '—') ? memo.brokerName : '';

    const dateInp = document.getElementById('jewelry-batch-sale-date');
    if (dateInp) dateInp.value = new Date().toISOString().split('T')[0];

    const notesInp = document.getElementById('jewelry-batch-sale-notes');
    if (notesInp) notesInp.value = memo.notes || '';

    const tbody = document.getElementById('jewelry-batch-sale-tbody');
    if (tbody) {
      tbody.innerHTML = '';
      const goldRate = DBManager.getSettings().goldRate24kt ? Number(DBManager.getSettings().goldRate24kt.ratePerGram || 0) : 0;

      (memo.items || []).forEach((memoItem, memoIndex) => {
        if (!memoItem || memoItem.status !== 'open') return;
        const mainItem = DBManager.getItems().find(i =>
          (memoItem.itemId && i.id === memoItem.itemId) ||
          (memoItem.sku && i.sku && i.sku.trim().toLowerCase() === memoItem.sku.trim().toLowerCase())
        );
        const evalItem = (mainItem && typeof Calc !== 'undefined' && Calc.evaluateItem) ? Calc.evaluateItem(mainItem, goldRate) : null;
        const imgSrc = memoItem.image || (mainItem ? mainItem.image : null);
        const imgHtml = imgSrc
          ? `<img src="${imgSrc}" alt="${UI.escapeHtml(memoItem.name)}" style="width:32px;height:32px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);">`
          : `<div style="width:32px;height:32px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);display:flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:0.6;"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;

        // Unified manufacturing cost source matching single-sale flow
        const mfgCost = (mainItem && mainItem.mfgCostPrice && Number(mainItem.mfgCostPrice) > 0)
          ? Number(mainItem.mfgCostPrice)
          : ((evalItem && evalItem.mfgGrandTotal) ? Number(evalItem.mfgGrandTotal) : Number(memoItem.mfgCost || (evalItem ? evalItem.marketCostPrice : 0) || 0));
        const initialSellingPrice = Number(memoItem.sellingPrice !== undefined ? memoItem.sellingPrice : (evalItem ? evalItem.sellingPrice : (mainItem?.sellingPrice || 0)));

        const tr = document.createElement('tr');
        tr.dataset.memoIndex = String(memoIndex);
        tr.dataset.itemId = memoItem.itemId ? String(memoItem.itemId) : '';
        tr.dataset.sku = memoItem.sku || (mainItem ? mainItem.sku : '') || '';
        tr.dataset.mfgCost = mfgCost;

        tr.innerHTML = `
          <td style="padding:6px 8px;text-align:center;">
            <input type="checkbox" class="batch-sale-item-include" checked aria-label="Include ${UI.escapeHtml(memoItem.sku || memoItem.name || 'piece')} in sale">
          </td>
          <td style="padding:6px 10px;text-align:center;">${imgHtml}</td>
          <td style="padding:6px 10px;">
            <div style="font-weight:700;color:var(--text-main);">${UI.escapeHtml(memoItem.sku || mainItem?.sku || '—')}</div>
            <div style="font-size:11px;color:var(--text-muted);">${UI.escapeHtml(memoItem.name || mainItem?.name || 'Unnamed')}</div>
          </td>
          <td style="padding:6px 10px;color:var(--text-muted);">${UI.escapeHtml(memoItem.category || mainItem?.category || '—')}</td>
          <td style="padding:6px 10px;text-align:right;font-weight:600;color:var(--text-main);">₹${mfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
          <td style="padding:6px 10px;text-align:right;">
            <div style="font-size:10px;color:var(--text-muted);font-weight:600;">Quoted: ₹${Number(memoItem.sellingPrice || 0).toLocaleString('en-IN')}</div>
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:4px;margin-top:2px;">
              <span style="font-size:11px;color:var(--text-muted);font-weight:600;">₹</span>
              <input type="number" step="0.01" min="0.01" class="batch-sale-item-price" value="${initialSellingPrice}" style="width:115px;height:28px;text-align:right;padding:2px 6px;border:1px solid var(--text-gold-dark);border-radius:4px;background:var(--bg-base);color:var(--text-gold-dark);font-weight:700;font-size:12px;" title="Finished Price negotiated with customer">
            </div>
          </td>
          <td style="padding:6px 10px;text-align:right;font-weight:700;" class="batch-sale-item-profit">₹0.00</td>
        `;

        const includeCb = tr.querySelector('.batch-sale-item-include');
        const priceInp = tr.querySelector('.batch-sale-item-price');
        if (includeCb) {
          includeCb.addEventListener('change', () => {
            tr.style.opacity = includeCb.checked ? '1' : '0.45';
            if (priceInp) priceInp.disabled = !includeCb.checked;
            this.updateBatchSaleTotals();
          });
        }
        if (priceInp) {
          priceInp.addEventListener('input', () => this.updateBatchSaleTotals());
        }

        tbody.appendChild(tr);
      });
    }

    this.updateBatchSaleTotals();
    UI.openModal('modal-batch-jewelry-sale');
  },

  updateBatchSaleTotals() {
    const tbody = document.getElementById('jewelry-batch-sale-tbody');
    if (!tbody) return;

    let totalMfg = 0;
    let totalPrice = 0;
    let totalProfit = 0;
    let count = 0;

    const rows = tbody.querySelectorAll('tr');
    rows.forEach(tr => {
      const includeCb = tr.querySelector('.batch-sale-item-include');
      const isIncluded = includeCb ? includeCb.checked : true;
      const mfgCost = parseFloat(tr.dataset.mfgCost || 0);
      const priceInp = tr.querySelector('.batch-sale-item-price');
      const price = parseFloat(priceInp?.value || 0);
      const profit = price - mfgCost;
      const marginPct = mfgCost > 0 ? ((profit / mfgCost) * 100).toFixed(1) : '0.0';
      const sign = profit >= 0 ? '+' : '';
      const color = profit >= 0 ? '#22c55e' : '#ef4444';

      const profitEl = tr.querySelector('.batch-sale-item-profit');
      if (profitEl) {
        if (!isIncluded) {
          profitEl.textContent = 'Skipped';
          profitEl.style.color = 'var(--text-muted)';
        } else {
          profitEl.textContent = `₹${profit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${sign}${marginPct}%)`;
          profitEl.style.color = color;
        }
      }

      if (!isIncluded) return;
      count++;
      totalMfg += mfgCost;
      totalPrice += isNaN(price) ? 0 : price;
      totalProfit += isNaN(profit) ? 0 : profit;
    });

    const countEl = document.getElementById('jewelry-batch-sale-total-count');
    if (countEl) countEl.textContent = count;

    const totalMfgEl = document.getElementById('jewelry-batch-sale-total-mfg');
    if (totalMfgEl) totalMfgEl.textContent = `₹${totalMfg.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    const totalPriceEl = document.getElementById('jewelry-batch-sale-total-price');
    if (totalPriceEl) totalPriceEl.textContent = `₹${totalPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    const totalProfitEl = document.getElementById('jewelry-batch-sale-total-profit');
    if (totalProfitEl) {
      const overallMarginPct = totalMfg > 0 ? ((totalProfit / totalMfg) * 100).toFixed(1) : '0.0';
      const sign = totalProfit >= 0 ? '+' : '';
      totalProfitEl.textContent = `₹${totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${sign}${overallMarginPct}%)`;
      totalProfitEl.style.color = totalProfit >= 0 ? '#22c55e' : '#ef4444';
    }
  },

  async handleConfirmBatchSale() {
    const memoId = document.getElementById('jewelry-batch-sale-memo-id')?.value;
    const memo = DBManager.getJewelryMemos().find(m => m.id === memoId);
    if (!memo || memo.status !== 'open') return;

    const customerName = (document.getElementById('jewelry-batch-sale-customer-name')?.value || '').trim();
    const brokerName = (document.getElementById('jewelry-batch-sale-broker-name')?.value || '').trim();
    const saleDate = document.getElementById('jewelry-batch-sale-date')?.value;
    const notes = (document.getElementById('jewelry-batch-sale-notes')?.value || '').trim();

    if (!customerName) {
      UI.showToast('Please enter the customer / client name.', true);
      return;
    }
    if (!saleDate) {
      UI.showToast('Please select the sale date.', true);
      return;
    }

    const tbody = document.getElementById('jewelry-batch-sale-tbody');
    const allRows = tbody ? Array.from(tbody.querySelectorAll('tr')) : [];
    const includedRows = allRows.filter(tr => {
      const cb = tr.querySelector('.batch-sale-item-include');
      return cb ? cb.checked : true;
    });
    if (includedRows.length === 0) {
      UI.showToast('Please select at least one piece to sell.', true);
      return;
    }

    // Strict validation pass BEFORE mutating any record: every included piece must have a valid price > 0
    for (const tr of includedRows) {
      const priceInp = tr.querySelector('.batch-sale-item-price');
      const rawVal = priceInp ? String(priceInp.value ?? '').trim() : '';
      const parsedPrice = Number(rawVal);
      if (rawVal === '' || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        const skuLabel = tr.dataset.sku || tr.dataset.itemId || 'piece';
        UI.showToast(`Please enter a valid final sold price (> ₹0) for ${skuLabel}.`, true);
        if (priceInp) {
          priceInp.focus();
          priceInp.select();
        }
        return;
      }
    }

    if (!DBManager.database.jewelrySales) DBManager.database.jewelrySales = [];

    let soldCount = 0;
    let totalSaleVal = 0;
    const nowIso = new Date().toISOString();
    const goldRate = DBManager.getSettings().goldRate24kt ? Number(DBManager.getSettings().goldRate24kt.ratePerGram || 0) : 0;
    const soldMainItems = [];

    includedRows.forEach(tr => {
      const memoIndex = tr.dataset.memoIndex !== undefined ? parseInt(tr.dataset.memoIndex, 10) : -1;
      const itemId = tr.dataset.itemId && tr.dataset.itemId !== 'undefined' ? tr.dataset.itemId : '';
      const rowSku = (tr.dataset.sku || '').trim().toLowerCase();
      const mfgCost = parseFloat(tr.dataset.mfgCost || 0);
      const priceInp = tr.querySelector('.batch-sale-item-price');
      const finalSoldPrice = parseFloat(priceInp?.value || 0);

      let memoItem = (memoIndex >= 0 && memo.items && memo.items[memoIndex] && memo.items[memoIndex].status === 'open')
        ? memo.items[memoIndex]
        : (memo.items || []).find(mi =>
            mi && mi.status === 'open' && (
              (itemId && mi.itemId && String(mi.itemId) === String(itemId)) ||
              (rowSku && mi.sku && mi.sku.trim().toLowerCase() === rowSku)
            )
          );
      if (!memoItem) return;

      memoItem.status = 'sold';
      memoItem.soldPrice = finalSoldPrice;

      const mainItem = DBManager.database.items.find(i =>
        (itemId && i.id === itemId) ||
        (memoItem.itemId && i.id === memoItem.itemId) ||
        (memoItem.sku && i.sku && i.sku.trim().toLowerCase() === memoItem.sku.trim().toLowerCase())
      );
      const targetId = (mainItem && mainItem.id) || memoItem.itemId || memoItem.sku || (Date.now() + '_' + Math.random().toString(36).substr(2, 4));
      const canonicalSaleId = `jsale_${targetId}`;

      const evalItem = (mainItem && typeof Calc !== 'undefined' && Calc.evaluateItem) ? Calc.evaluateItem(mainItem, goldRate) : null;
      const replacementCost = (evalItem && evalItem.marketCostPrice) ? evalItem.marketCostPrice : mfgCost;
      const profit = finalSoldPrice - mfgCost;
      const marginPct = mfgCost > 0 ? (profit / mfgCost) * 100 : 0;
      const replacementProfit = finalSoldPrice - replacementCost;
      const replacementMarginPct = replacementCost > 0 ? (replacementProfit / replacementCost) * 100 : 0;
      const goldCommodityGain = replacementCost - mfgCost;
      const mfgDate = (mainItem && mainItem.mfgDate)
        ? mainItem.mfgDate
        : (mainItem && mainItem.createdAt ? mainItem.createdAt.split('T')[0] : saleDate);
      const mfgTime = new Date(mfgDate + 'T00:00:00').getTime();
      const saleTime = new Date(saleDate + 'T00:00:00').getTime();
      const diffMs = Math.max(0, saleTime - mfgTime);
      const daysElapsed = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const monthsElapsed = Math.max(0.1, Number((daysElapsed / 30.4375).toFixed(2)));
      const monthlyProfitPct = Number((marginPct / monthsElapsed).toFixed(2));

      const saleRecord = {
        id: canonicalSaleId,
        saleNumber: this.getNextSaleNumber(),
        saleDate,
        mfgDate,
        daysElapsed,
        monthsElapsed,
        memoId: memo.id,
        memoNumber: memo.memoNumber,
        itemId: (mainItem && mainItem.id) || memoItem.itemId,
        sku: memoItem.sku || (mainItem && mainItem.sku),
        name: memoItem.name || (mainItem && mainItem.name),
        category: memoItem.category || (mainItem && mainItem.category),
        customerName,
        brokerName: brokerName || '—',
        mfgCost,
        replacementCost,
        soldPrice: finalSoldPrice,
        profit,
        mfgProfit: profit,
        marginPct,
        mfgMarginPct: marginPct,
        replacementProfit,
        replacementMarginPct,
        goldCommodityGain,
        monthlyProfitPct,
        notes: notes || memo.notes || '',
        itemSnapshot: mainItem ? JSON.parse(JSON.stringify(mainItem)) : null,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_sales', saleRecord);

      if (mainItem) {
        mainItem.status = 'Sold';
        mainItem.sno = null;
        mainItem.soldPrice = finalSoldPrice;
        mainItem.soldDate = saleDate;
        mainItem.soldTo = customerName;
        mainItem.soldBroker = brokerName;
        mainItem.activeSaleId = saleRecord.id;
        mainItem.statusChangedAt = nowIso;
        mainItem.updatedAt = nowIso;
        soldMainItems.push(mainItem);
      }

      soldCount++;
      totalSaleVal += finalSoldPrice;
    });

    // Resequence remaining active inventory serial numbers before syncing sold items
    DBManager.resequenceJewelrySno();
    if (window.DBManager) {
      soldMainItems.forEach(mi => DBManager.saveItem('jewel_catalog_items', mi));
    }

    // Check if all items in memo are resolved
    const allDone = (memo.items || []).every(it => it.status !== 'open');
    if (allDone) {
      memo.status = 'closed';
      memo.closedAt = nowIso;
    } else {
      memo.totalValue = (memo.items || [])
        .filter(it => it.status === 'open')
        .reduce((sum, it) => sum + (Number(it.sellingPrice) || 0), 0);
    }
    memo.updatedAt = nowIso;
    if (window.DBManager) DBManager.saveItem('jewel_catalog_jewelry_memos', memo);
    this._pushToCloud(memo);

    DBManager.addLog(
      'EDIT', memo.id, `Jewelry Memo ${memo.memoNumber}`,
      `Batch sold ${soldCount} piece(s) from Memo ${memo.memoNumber} to ${customerName} (Broker: ${brokerName || 'None'}): ₹${totalSaleVal.toLocaleString()}`,
      []
    );

    try {
      UI.closeModal('modal-batch-jewelry-sale');
      UI.closeModal('modal-jewelry-memo-detail');
      UI.showToast(`Batch sale completed for ${soldCount} piece(s) (Total: ₹${totalSaleVal.toLocaleString()}).`);
      App.refreshAllDisplays();
      if (window.JewelrySalesController) window.JewelrySalesController.renderSalesList();
      await DBManager.saveVault();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  // ── Print PDF Receipt ──────────────────────────────────────────────────────

  printReceipt(memo) {
    const doc = this.generatePDF(memo);
    // Clear stale PDF references on other suites so Save PDF & Print always use this memo
    if (window.EmeraldController) window.EmeraldController.activePdfDocument = null;
    if (window.Catalog) window.Catalog.activePdfDocument = null;
    if (window.StoneController) window.StoneController.activePdfDocument = null;
    if (window.JewelrySalesController) window.JewelrySalesController.activePdfDocument = null;

    this.activePdfDocument = doc;
    this.activeMemoForPrint = memo;
    const safeMemoNo = String((memo && memo.memoNumber) || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '_');
    this.activePdfFilename = `jewelry_memo_${safeMemoNo}_${new Date().toISOString().split('T')[0]}.pdf`;
    if (window.UI) window.UI.activePdfDocument = doc;

    const iframe = document.getElementById('print-preview-iframe');
    if (iframe) {
      if (this._activePreviewBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(this._activePreviewBlobUrl); } catch (_) {}
        this._activePreviewBlobUrl = null;
      }
      let previewSrc = '';
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof doc.output === 'function') {
        try {
          const blob = doc.output('blob');
          if (blob) {
            this._activePreviewBlobUrl = URL.createObjectURL(blob);
            previewSrc = this._activePreviewBlobUrl;
          }
        } catch (_) {}
      }
      iframe.src = previewSrc || doc.output('datauristring');
    }
    const btnPrintNow = document.getElementById('btn-print-preview-now');
    if (btnPrintNow && window.EmeraldController && typeof window.EmeraldController.handlePrintPreviewNow === 'function') {
      btnPrintNow.onclick = () => window.EmeraldController.handlePrintPreviewNow();
    }
    UI.closeModal('modal-jewelry-memo-detail');
    UI.openModal('modal-print-preview');
  },

  /**
   * Builds a crisp HTML version of the Jewelry Memo Receipt for native OS window.print()
   * so Print works reliably across macOS WKWebView (Tauri), Safari, Chrome, and Edge.
   */
  buildPrintableMemoHtml(memo) {
    if (!memo) return '';
    const esc = (s) => (window.UI && typeof UI.escapeHtml === 'function')
      ? UI.escapeHtml(String(s ?? ''))
      : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    let dateFmt = '—';
    if (memo.date) {
      const d = new Date(memo.date.includes('T') ? memo.date : memo.date + 'T00:00:00');
      if (!isNaN(d.getTime())) dateFmt = d.toLocaleDateString('en-IN');
    }

    const itemsList = memo.items || [];
    let totalGross = 0;
    let totalNet = 0;
    let totalDiamond = 0;
    let totalOtherStones = 0;
    let computedTotalVal = 0;

    const rowsHtml = itemsList.map(item => {
      const mainItem = DBManager.getItems().find(i =>
        (item.itemId && i.id === item.itemId) ||
        (item.sku && i.sku && i.sku.trim().toLowerCase() === String(item.sku).trim().toLowerCase())
      );
      const specs = this.getMemoItemSpecs(item, mainItem);
      const imgSrc = item.image || (mainItem ? mainItem.image : null);
      const hasImg = imgSrc && typeof imgSrc === 'string' && (imgSrc.startsWith('data:image/') || imgSrc.startsWith('http'));

      const sku = item.sku || mainItem?.sku || '—';
      const name = item.name || mainItem?.name || 'Unnamed Piece';
      const category = item.category || mainItem?.category || 'Jewelry';
      const price = Number(item.sellingPrice !== undefined ? item.sellingPrice : (mainItem?.sellingPrice || 0));
      const statusLabel = ({ open: 'ON MEMO', sold: 'SOLD', returned: 'RETURNED' }[String(item.status || 'open').toLowerCase()] || String(item.status || 'ON MEMO').toUpperCase());

      totalGross += specs.grossWeight;
      totalNet += specs.netWeight;
      totalDiamond += specs.diamondWeight;
      totalOtherStones += specs.otherStonesWeight;
      computedTotalVal += price;

      const metaLine = [category, specs.metalPurity].filter(Boolean).join(' | ');
      const stonesLine = specs.otherStoneTypes ? `Stones: ${specs.otherStoneTypes}` : '';

      return `
        <tr>
          <td>
            <strong>${esc(sku)}</strong>
            <div class="print-memo-sub">${esc(statusLabel)}</div>
            ${hasImg ? `<img src="${imgSrc}" alt="${esc(name)}" class="print-memo-thumb">` : ''}
          </td>
          <td>
            <strong>${esc(name)}</strong>
            ${metaLine ? `<div class="print-memo-sub">${esc(metaLine)}</div>` : ''}
            ${stonesLine ? `<div class="print-memo-sub">${esc(stonesLine)}</div>` : ''}
          </td>
          <td class="num">${specs.grossWeight > 0 ? `${specs.grossWeight.toFixed(3)} g` : '—'}</td>
          <td class="num">${specs.netWeight > 0 ? `${specs.netWeight.toFixed(3)} g` : '—'}</td>
          <td class="num">${specs.diamondWeight > 0 ? `${specs.diamondWeight.toFixed(2)} ct` : '—'}</td>
          <td class="num">${specs.otherStonesWeight > 0 ? `${specs.otherStonesWeight.toFixed(2)} ct` : '—'}</td>
          <td class="num"><strong>Rs ${Math.round(price).toLocaleString('en-IN')}</strong></td>
        </tr>
      `;
    }).join('');

    const finalMemoTotal = Number(memo.totalValue) || computedTotalVal;
    const notesHtml = memo.notes
      ? `<div class="print-memo-notes"><strong>Notes:</strong> ${esc(memo.notes)}</div>`
      : '';

    return `
      <div class="print-memo-doc">
        <div class="print-memo-title">JEWEL VAULT - JEWELRY MEMO RECEIPT</div>
        <div class="print-memo-meta">
          <div><strong>Memo Number:</strong> ${esc(memo.memoNumber || '—')}</div>
          <div><strong>Issue Date:</strong> ${esc(dateFmt)}</div>
          <div><strong>Issued To:</strong> ${esc(memo.personName || memo.customerName || memo.issuedTo || '—')}</div>
          <div><strong>Status:</strong> ${memo.status === 'open' ? 'ON MEMO' : 'CLOSED'}</div>
          <div><strong>Broker:</strong> ${esc(memo.brokerName || '—')}</div>
          <div><strong>Total Pieces:</strong> ${itemsList.length}</div>
        </div>
        <table class="print-memo-table">
          <thead>
            <tr>
              <th style="width:14%;">SKU / Status</th>
              <th style="width:30%;">Item / Details</th>
              <th class="num" style="width:11%;">Gross Wt</th>
              <th class="num" style="width:11%;">Net Wt</th>
              <th class="num" style="width:10%;">Diamond</th>
              <th class="num" style="width:11%;">Other Stones</th>
              <th class="num" style="width:13%;">Price (INR)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <td colspan="2">TOTAL (${itemsList.length} ${itemsList.length === 1 ? 'pc' : 'pcs'})</td>
              <td class="num">${totalGross > 0 ? `${totalGross.toFixed(3)} g` : '—'}</td>
              <td class="num">${totalNet > 0 ? `${totalNet.toFixed(3)} g` : '—'}</td>
              <td class="num">${totalDiamond > 0 ? `${totalDiamond.toFixed(2)} ct` : '—'}</td>
              <td class="num">${totalOtherStones > 0 ? `${totalOtherStones.toFixed(2)} ct` : '—'}</td>
              <td class="num">Rs ${Math.round(finalMemoTotal).toLocaleString('en-IN')}</td>
            </tr>
          </tfoot>
        </table>
        ${notesHtml}
      </div>
    `;
  },

  /**
   * Computes Gross Weight (g), Net Weight (g), Metal Purity, Diamond/Polki Weight (cts),
   * and Other Stones Weight (cts) for a memo item using its live catalog item (with snapshot fallback).
   */
  getMemoItemSpecs(memoItem, mainItem) {
    const src = mainItem || memoItem || {};
    const goldRate = (DBManager.getSettings && DBManager.getSettings().goldRate24kt)
      ? Number(DBManager.getSettings().goldRate24kt.ratePerGram || 0)
      : 0;

    const hasLiveDetails = Boolean(
      mainItem ||
      (Array.isArray(src.metals) && src.metals.length > 0) ||
      (Array.isArray(src.stones) && src.stones.length > 0) ||
      (Array.isArray(src.diamondsPolki) && src.diamondsPolki.length > 0)
    );

    let grossWeight = 0;
    let netWeight = 0;
    let metalPurity = '';
    let diamondWeight = 0;
    let otherStonesWeight = 0;
    const otherStoneTypeSet = new Set();

    const extractWeight = (entry) => {
      if (!entry) return 0;
      const w = Number(entry.weight ?? entry.carats ?? entry.cts ?? entry.totalWeight ?? 0);
      return Number.isFinite(w) && w > 0 ? w : 0;
    };

    if (hasLiveDetails && typeof Calc !== 'undefined' && typeof Calc.evaluateItem === 'function') {
      const evalItem = Calc.evaluateItem(src, goldRate);
      const netMetals = typeof Calc.getNetMetals === 'function' ? Calc.getNetMetals(src) : [];

      grossWeight = Number((evalItem && evalItem.totalGrossWeight) || src.grossWeight || src.grossWt || 0);
      netWeight = Number((evalItem && evalItem.totalNetMetalWeight) || 0);

      const karats = [...new Set(netMetals.map(m => m && m.karat ? `${m.karat}KT` : '').filter(Boolean))];
      if (karats.length > 0) {
        metalPurity = `${karats.join(', ')} Gold`;
      } else if (src.karat) {
        metalPurity = `${src.karat}KT Gold`;
      } else if (memoItem && memoItem.metalPurity) {
        metalPurity = String(memoItem.metalPurity);
      }

      // Diamonds & Polki array
      (src.diamondsPolki || []).forEach(dp => {
        diamondWeight += extractWeight(dp);
      });

      // Colored / other stones array (route any Diamond/Polki entries to diamondWeight)
      (src.stones || []).forEach(st => {
        const w = extractWeight(st);
        if (w <= 0) return;
        const label = String(st.type || st.name || '').trim();
        if (/diamond|polki/i.test(label)) {
          diamondWeight += w;
        } else {
          otherStonesWeight += w;
          if (label && label.toLowerCase() !== 'other') {
            otherStoneTypeSet.add(label);
          }
        }
      });
    } else {
      grossWeight = Number(memoItem?.grossWeight || 0);
      netWeight = Number(memoItem?.netWeight || 0);
      diamondWeight = Number(memoItem?.diamondWeight || 0);
      otherStonesWeight = Number(memoItem?.otherStonesWeight || 0);
      metalPurity = String(memoItem?.metalPurity || '');
      if (memoItem?.otherStoneTypes) {
        String(memoItem.otherStoneTypes).split(',').map(s => s.trim()).filter(Boolean).forEach(s => otherStoneTypeSet.add(s));
      }
    }

    return {
      grossWeight: Number((Number.isFinite(grossWeight) ? grossWeight : 0).toFixed(3)),
      netWeight: Number((Number.isFinite(netWeight) ? netWeight : 0).toFixed(3)),
      diamondWeight: Number((Number.isFinite(diamondWeight) ? diamondWeight : 0).toFixed(2)),
      otherStonesWeight: Number((Number.isFinite(otherStonesWeight) ? otherStonesWeight : 0).toFixed(2)),
      metalPurity,
      otherStoneTypes: Array.from(otherStoneTypeSet).join(', ')
    };
  },

  generatePDF(memo) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    // Receipt header
    doc.setFont("georgia", "bold");
    doc.setFontSize(18);
    doc.text("JEWEL VAULT - JEWELRY MEMO RECEIPT", 14, 22);

    let dateFmt = '—';
    if (memo.date) {
      const d = new Date(memo.date.includes('T') ? memo.date : memo.date + 'T00:00:00');
      if (!isNaN(d.getTime())) {
        dateFmt = d.toLocaleDateString('en-IN');
      }
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.text(`Memo Number: ${memo.memoNumber || '—'}`, 14, 30);
    doc.text(`Issued To: ${memo.personName || memo.customerName || memo.issuedTo || '—'}`, 14, 35);
    doc.text(`Broker: ${memo.brokerName || '—'}`, 14, 40);
    doc.text(`Issue Date: ${dateFmt}`, 125, 30);
    doc.text(`Status: ${memo.status === 'open' ? 'ON MEMO' : 'CLOSED'}`, 125, 35);
    doc.text(`Total Pieces: ${(memo.items || []).length}`, 125, 40);

    const drawTableHeader = (startY) => {
      doc.setDrawColor(180);
      doc.setLineWidth(0.35);
      doc.line(14, startY - 4, 196, startY - 4);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(40, 40, 40);
      doc.text("SKU / Status", 14, startY);
      doc.text("Item / Details", 38, startY);
      doc.text("Gross Wt", 106, startY, { align: 'right' });
      doc.text("Net Wt", 125, startY, { align: 'right' });
      doc.text("Diamond", 144, startY, { align: 'right' });
      doc.text("Other Stones", 165, startY, { align: 'right' });
      doc.text("Price (INR)", 196, startY, { align: 'right' });
      doc.line(14, startY + 2.5, 196, startY + 2.5);
      doc.setTextColor(0, 0, 0);
      return startY + 7;
    };

    let y = drawTableHeader(49);

    let totalGross = 0;
    let totalNet = 0;
    let totalDiamond = 0;
    let totalOtherStones = 0;
    let computedTotalVal = 0;

    const itemsList = memo.items || [];
    itemsList.forEach((item, idx) => {
      const mainItem = DBManager.getItems().find(i =>
        (item.itemId && i.id === item.itemId) ||
        (item.sku && i.sku && i.sku.trim().toLowerCase() === String(item.sku).trim().toLowerCase())
      );
      const specs = this.getMemoItemSpecs(item, mainItem);
      const imgSrc = item.image || (mainItem ? mainItem.image : null);
      const hasImg = imgSrc && typeof imgSrc === 'string' && imgSrc.startsWith('data:image/');

      const sku = item.sku || mainItem?.sku || '—';
      const name = item.name || mainItem?.name || 'Unnamed Piece';
      const category = item.category || mainItem?.category || 'Jewelry';
      const price = Number(item.sellingPrice !== undefined ? item.sellingPrice : (mainItem?.sellingPrice || 0));
      const statusLabel = ({ open: 'ON MEMO', sold: 'SOLD', returned: 'RETURNED' }[String(item.status || 'open').toLowerCase()] || String(item.status || 'ON MEMO').toUpperCase());

      totalGross += specs.grossWeight;
      totalNet += specs.netWeight;
      totalDiamond += specs.diamondWeight;
      totalOtherStones += specs.otherStonesWeight;
      computedTotalVal += price;

      const metaParts = [category];
      if (specs.metalPurity) metaParts.push(specs.metalPurity);
      const metaLine = metaParts.join(' | ');
      const stonesLine = specs.otherStoneTypes ? `Stones: ${specs.otherStoneTypes}` : '';

      const rowHeight = hasImg ? 18 : (stonesLine ? 13.5 : 11);

      if (y + rowHeight > 268) {
        doc.addPage();
        y = drawTableHeader(22);
      }

      // Col 1: SKU + Status (+ Thumbnail photo if available)
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(0, 0, 0);
      doc.text(String(sku).substring(0, 13), 14, y);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(110, 110, 110);
      doc.text(statusLabel, 14, y + 3.5);

      if (hasImg) {
        try {
          const format = imgSrc.includes('png') ? 'PNG' : 'JPEG';
          doc.addImage(imgSrc, format, 14, y + 5, 11, 10);
        } catch (e) {
          // ignore PDF image rendering errors gracefully
        }
      }

      // Col 2: Item Name + Category/Purity + Stone Types
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(0, 0, 0);
      const trimmedName = String(name).length > 29 ? String(name).substring(0, 28) + '…' : String(name);
      doc.text(trimmedName, 38, y);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(95, 95, 95);
      doc.text(metaLine.substring(0, 32), 38, y + 3.8);
      if (stonesLine) {
        doc.text(stonesLine.substring(0, 32), 38, y + 7.2);
      }

      // Col 3..6: Weights (Gross, Net, Diamond, Other Stones)
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(0, 0, 0);
      doc.text(specs.grossWeight > 0 ? `${specs.grossWeight.toFixed(3)} g` : '—', 106, y, { align: 'right' });
      doc.text(specs.netWeight > 0 ? `${specs.netWeight.toFixed(3)} g` : '—', 125, y, { align: 'right' });
      doc.text(specs.diamondWeight > 0 ? `${specs.diamondWeight.toFixed(2)} ct` : '—', 144, y, { align: 'right' });
      doc.text(specs.otherStonesWeight > 0 ? `${specs.otherStonesWeight.toFixed(2)} ct` : '—', 165, y, { align: 'right' });

      // Col 7: Quoted Selling Price
      doc.setFont("helvetica", "bold");
      doc.text(`Rs ${Math.round(price).toLocaleString('en-IN')}`, 196, y, { align: 'right' });

      // Light row divider
      if (idx < itemsList.length - 1) {
        doc.setDrawColor(232);
        doc.setLineWidth(0.2);
        doc.line(14, y + rowHeight - 3.5, 196, y + rowHeight - 3.5);
      }

      y += rowHeight;
    });

    // Totals Summary Row
    if (y + 18 > 278) {
      doc.addPage();
      y = 24;
    }

    doc.setDrawColor(140);
    doc.setLineWidth(0.4);
    doc.line(14, y - 1, 196, y - 1);
    y += 4.5;

    const finalMemoTotal = Number(memo.totalValue) || computedTotalVal;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.text(`TOTAL (${itemsList.length} ${itemsList.length === 1 ? 'pc' : 'pcs'})`, 14, y);
    doc.text(totalGross > 0 ? `${totalGross.toFixed(3)} g` : '—', 106, y, { align: 'right' });
    doc.text(totalNet > 0 ? `${totalNet.toFixed(3)} g` : '—', 125, y, { align: 'right' });
    doc.text(totalDiamond > 0 ? `${totalDiamond.toFixed(2)} ct` : '—', 144, y, { align: 'right' });
    doc.text(totalOtherStones > 0 ? `${totalOtherStones.toFixed(2)} ct` : '—', 165, y, { align: 'right' });
    doc.text(`Rs ${Math.round(finalMemoTotal).toLocaleString('en-IN')}`, 196, y, { align: 'right' });

    doc.setDrawColor(140);
    doc.line(14, y + 2.5, 196, y + 2.5);

    if (memo.notes) {
      y += 10;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("Notes:", 14, y);
      doc.setFont("helvetica", "normal");
      doc.text(String(memo.notes), 14, y + 4.5, { maxWidth: 180 });
    }

    return doc;
  }
};

window.JewelryMemoController = JewelryMemoController;
