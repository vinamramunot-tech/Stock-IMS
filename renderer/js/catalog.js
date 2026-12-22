/**
 * Catalog Module
 * Manages rendering the dashboard, catalog grid, and item saving/deleting.
 */

const Catalog = {
  getDOM(prop, id) {
    if (!this._dom) this._dom = {};
    if (!this._dom[prop] || !this._dom[prop].isConnected) {
      this._dom[prop] = document.getElementById(id);
    }
    return this._dom[prop];
  },

  init() {
    this.selectedItemIds = new Set();

    // Search & Filter event listeners
    document.getElementById('search-input').addEventListener('input', UI.debounce(() => this.renderCatalogGrid(), 200));
    const statusFilterEl = document.getElementById('filter-jewelry-status');
    if (statusFilterEl) {
      statusFilterEl.addEventListener('change', () => this.renderCatalogGrid());
    }
    document.getElementById('filter-category').addEventListener('change', () => this.renderCatalogGrid());
    document.getElementById('filter-karat').addEventListener('change', () => this.renderCatalogGrid());
    document.getElementById('sort-items').addEventListener('change', () => this.renderCatalogGrid());

    // Mobile quick filter chips
    this.initMobileChips();

    // Bulk Select All Listener
    const selectAllCheckbox = document.getElementById('bulk-select-all');
    if (selectAllCheckbox) {
      selectAllCheckbox.addEventListener('change', (e) => {
        const query = document.getElementById('search-input').value.toLowerCase().trim();
        const statusFilter = document.getElementById('filter-jewelry-status')?.value || 'active';
        const filterCat = document.getElementById('filter-category').value;
        const filterKarat = document.getElementById('filter-karat').value;
        const allItems = this.getAllCatalogItems();

        const visibleItems = allItems.filter(item => {
          const normStatus = this.normalizeItemStatus(item.status);
          if (statusFilter === 'active' && normStatus === 'Sold') return false;
          if (statusFilter === 'In Stock' && normStatus !== 'In Stock') return false;
          if (statusFilter === 'Issued' && normStatus !== 'Issued') return false;
          if (statusFilter === 'Sold' && normStatus !== 'Sold') return false;

          const matchesSearch = !query ||
            (item.name || '').toLowerCase().includes(query) ||
            (item.sku || '').toLowerCase().includes(query) ||
            (item.description || '').toLowerCase().includes(query) ||
            (item.metals || []).some(m => (m.name || '').toLowerCase().includes(query));
          const matchesCat = this.itemMatchesCategory(item.category, filterCat);
          const matchesKarat = this.itemMatchesKarat(item, filterKarat);
          return matchesSearch && matchesCat && matchesKarat;
        });

        if (e.target.checked) {
          visibleItems.forEach(item => this.selectedItemIds.add(item.id));
        } else {
          visibleItems.forEach(item => this.selectedItemIds.delete(item.id));
        }

        this.renderCatalogGrid();
      });
    }

    // Bulk Delete Button Listener
    const bulkDeleteBtn = document.getElementById('btn-bulk-delete');
    if (bulkDeleteBtn) {
      bulkDeleteBtn.addEventListener('click', () => this.handleBulkDelete());
    }

    // Bulk Send to Memo Button Listener
    const bulkMemoBtn = document.getElementById('btn-bulk-send-to-memo');
    if (bulkMemoBtn) {
      bulkMemoBtn.addEventListener('click', () => this.handleSendSelectedToMemo());
    }

    // Catalog Send to Memo Modal close listeners
    document.querySelectorAll('.modal-close-trigger-catalog-memo').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-catalog-send-to-memo'));
    });

    // Bulk Unselect Button Listener
    const bulkUnselectBtn = document.getElementById('btn-bulk-unselect');
    if (bulkUnselectBtn) {
      bulkUnselectBtn.addEventListener('click', () => {
        this.selectedItemIds.clear();
        this.renderCatalogGrid();
      });
    }

    const openAddModal = () => {
      const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
      if (!goldRate || goldRate <= 0) {
        UI.showToast("Please set the Universal 24KT Gold Rate at the top of the screen before adding jewelry pieces to ensure correct metal valuations.", true);
        return;
      }
      UI.resetForm();
      UI.openModal('modal-jewelry-item');
    };

    const btnEmptyAdd = document.getElementById('btn-empty-add');
    if (btnEmptyAdd) {
      btnEmptyAdd.addEventListener('click', openAddModal);
    }

    const btnNavAddItem = document.getElementById('btn-nav-add-item');
    if (btnNavAddItem) {
      btnNavAddItem.addEventListener('click', openAddModal);
    }

    const btnAddJewelryPieceMain = document.getElementById('btn-add-jewelry-piece-main');
    if (btnAddJewelryPieceMain) {
      btnAddJewelryPieceMain.addEventListener('click', openAddModal);
    }

    // Custom Profit Margin % (Excluding Emeralds) toolbar controls
    const customProfitCheckbox = document.getElementById('catalog-apply-custom-profit');
    const customProfitInput = document.getElementById('catalog-custom-profit-input');
    if (customProfitCheckbox) {
      customProfitCheckbox.addEventListener('change', () => {
        this.updateCatalogCustomProfitUI();
        if (customProfitCheckbox.checked && customProfitInput) {
          customProfitInput.focus();
          customProfitInput.select();
        }
        this.renderCatalogGrid(true);
      });
    }
    if (customProfitInput) {
      customProfitInput.addEventListener('input', UI.debounce(() => {
        this.updateCatalogCustomProfitUI();
        this.renderCatalogGrid(true);
      }, 150));
      customProfitInput.addEventListener('change', () => {
        this.updateCatalogCustomProfitUI();
        this.renderCatalogGrid(true);
      });
    }

    // View toggle listeners
    this.viewType = localStorage.getItem('catalogViewType') || 'grid';
    this.updateViewToggleUI();

    document.getElementById('btn-view-grid').addEventListener('click', () => {
      this.setViewType('grid');
    });
    document.getElementById('btn-view-list').addEventListener('click', () => {
      this.setViewType('list');
    });
    const btnViewPhotos = document.getElementById('btn-view-photos');
    if (btnViewPhotos) {
      btnViewPhotos.addEventListener('click', () => {
        if (window.App && typeof App.switchTab === 'function') App.switchTab('tab-jewelry-photos');
      });
    }

    // Desktop Collapsible Filters Drawer Toggle
    const btnToggleCatalogFilters = document.getElementById('btn-toggle-catalog-filters');
    const catalogFiltersGroup = document.querySelector('#tab-catalog .filters-group');
    if (btnToggleCatalogFilters && catalogFiltersGroup) {
      btnToggleCatalogFilters.addEventListener('click', () => {
        const isCollapsed = catalogFiltersGroup.classList.toggle('desktop-collapsed');
        btnToggleCatalogFilters.setAttribute('aria-expanded', String(!isCollapsed));
      });
    }

    // Price View Popover & Card Costs Visibility Toggle
    const btnPriceView = document.getElementById('btn-toggle-price-view');
    const priceViewPop = document.getElementById('catalog-price-view-popover');
    if (btnPriceView && priceViewPop) {
      btnPriceView.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.toolbar-overflow-menu:not(.hidden)').forEach(m => { if (m !== priceViewPop) m.classList.add('hidden'); });
        priceViewPop.classList.toggle('hidden');
      });
    }

    const cardCostsCb = document.getElementById('toggle-catalog-card-costs');
    if (cardCostsCb) {
      try {
        const savedShowCosts = localStorage.getItem('jv-show-card-costs') === 'true';
        cardCostsCb.checked = savedShowCosts;
        document.body.classList.toggle('catalog-show-card-costs', savedShowCosts);
      } catch (_) {}
      cardCostsCb.addEventListener('change', () => {
        const show = cardCostsCb.checked;
        document.body.classList.toggle('catalog-show-card-costs', show);
        try { localStorage.setItem('jv-show-card-costs', show ? 'true' : 'false'); } catch (_) {}
      });
    }

    // Catalog Overflow Menu (Import Excel · Select All)
    const btnCatalogOverflow = document.getElementById('btn-catalog-overflow');
    const catalogOverflowMenu = document.getElementById('catalog-overflow-menu');
    if (btnCatalogOverflow && catalogOverflowMenu) {
      btnCatalogOverflow.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.toolbar-overflow-menu:not(.hidden)').forEach(m => { if (m !== catalogOverflowMenu) m.classList.add('hidden'); });
        catalogOverflowMenu.classList.toggle('hidden');
      });
      catalogOverflowMenu.querySelectorAll('.toolbar-overflow-item').forEach(item => {
        item.addEventListener('click', () => catalogOverflowMenu.classList.add('hidden'));
      });
    }

    const btnOverflowSelectAll = document.getElementById('btn-catalog-select-all-trigger');
    if (btnOverflowSelectAll) {
      btnOverflowSelectAll.addEventListener('click', () => {
        const masterCb = document.getElementById('bulk-select-all');
        if (masterCb) masterCb.click();
      });
    }

    const btnSelBarClear = document.getElementById('btn-selection-bar-clear');
    if (btnSelBarClear) {
      btnSelBarClear.addEventListener('click', () => {
        if (this.selectedItemIds) this.selectedItemIds.clear();
        this.renderCatalogGrid(true);
      });
    }

    document.getElementById('btn-save-jewelry-piece').addEventListener('click', () => this.handleSaveJewelryPiece());

    // Initialize print functionality
    this.initPrint();

    // Initialize Excel import functionality
    this.initExcelImport();

    // Initialize Presentation & Share functionality
    this.initPresentation();
  },

  initMobileChips() {
    const chips = document.querySelectorAll('#mobile-catalog-chips .mobile-chip');
    if (!chips || !chips.length) return;

    chips.forEach(chip => {
      chip.addEventListener('click', () => {
        const chipType = chip.getAttribute('data-chip-type');
        const chipVal = chip.getAttribute('data-chip-val') || '';

        chips.forEach(c => {
          if (c.getAttribute('data-chip-type') === chipType) {
            c.classList.remove('active');
          }
        });
        chip.classList.add('active');

        if (window.App && typeof App.triggerHaptic === 'function') {
          App.triggerHaptic('light');
        }

        if (chipType === 'status') {
          const statusSelect = document.getElementById('filter-jewelry-status');
          if (statusSelect) {
            statusSelect.value = chipVal;
            statusSelect.dispatchEvent(new Event('change'));
          }
        } else if (chipType === 'cat') {
          const catSelect = document.getElementById('filter-category');
          if (catSelect) {
            catSelect.value = chipVal;
            catSelect.dispatchEvent(new Event('change'));
          }
        }
      });
    });

    // Mobile Advanced Filters Drawer Toggle
    const toggleBtn = document.getElementById('btn-toggle-mobile-filters');
    const filtersGroup = document.querySelector('#tab-catalog .filters-group');
    if (toggleBtn && filtersGroup) {
      toggleBtn.addEventListener('click', () => {
        filtersGroup.classList.toggle('mobile-open');
        const arrow = toggleBtn.querySelector('.filter-toggle-arrow');
        if (arrow) arrow.textContent = filtersGroup.classList.contains('mobile-open') ? '▴' : '▾';
        if (window.App && typeof App.triggerHaptic === 'function') {
          App.triggerHaptic('light');
        }
      });
    }

    // One-tap Reset Filters button
    const resetBtn = document.getElementById('btn-reset-catalog-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => this.clearFilters());
    }
  },

  /**
   * Resets all Jewelry Catalog filters and search to defaults, then re-renders.
   */
  clearFilters() {
    const searchEl = document.getElementById('search-input');
    if (searchEl) searchEl.value = '';

    const statusEl = document.getElementById('filter-jewelry-status');
    if (statusEl) statusEl.value = 'active';

    const catEl = document.getElementById('filter-category');
    if (catEl) catEl.value = '';

    const karatEl = document.getElementById('filter-karat');
    if (karatEl) karatEl.value = '';

    const sortEl = document.getElementById('sort-items');
    if (sortEl) sortEl.value = 'sno-asc';

    const customProfitCb = document.getElementById('catalog-apply-custom-profit');
    if (customProfitCb) customProfitCb.checked = false;
    const customProfitInp = document.getElementById('catalog-custom-profit-input');
    if (customProfitInp) customProfitInp.value = '40.0';
    this.updateCatalogCustomProfitUI();

    // Reset mobile chips: reactivate the "Active" status chip, deactivate others
    const chips = document.querySelectorAll('#mobile-catalog-chips .mobile-chip');
    chips.forEach(c => c.classList.remove('active'));
    const activeChip = document.querySelector('#mobile-catalog-chips [data-chip-type="status"][data-chip-val="active"]');
    if (activeChip) activeChip.classList.add('active');

    if (window.App && typeof App.triggerHaptic === 'function') {
      App.triggerHaptic('light');
    }

    this.renderCatalogGrid();
  },


  setViewType(type) {
    this.viewType = type;
    localStorage.setItem('catalogViewType', type);
    this.updateViewToggleUI();
    this.renderCatalogGrid();
  },

  /**
   * Returns active custom profit margin % (excluding emeralds) from the Catalog screen toolbar,
   * or null if custom profit override is turned off.
   */
  getActiveCustomProfitMargin() {
    const cb = document.getElementById('catalog-apply-custom-profit');
    const inp = document.getElementById('catalog-custom-profit-input');
    if (!cb || !cb.checked || !inp) return null;
    const raw = String(inp.value ?? '').trim();
    if (raw === '') return null;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) return null;
    return val;
  },

  updateCatalogCustomProfitUI() {
    const cb = document.getElementById('catalog-apply-custom-profit');
    const wrap = document.getElementById('catalog-custom-profit-input-wrap');
    const pill = document.getElementById('catalog-custom-profit-pill');
    const toolbar = document.getElementById('catalog-custom-profit-toolbar');
    const isChecked = Boolean(cb && cb.checked);

    if (wrap) wrap.style.display = isChecked ? 'inline-flex' : 'none';
    if (pill) {
      const activeMargin = this.getActiveCustomProfitMargin();
      pill.style.display = isChecked ? 'inline-block' : 'none';
      if (isChecked) {
        pill.textContent = activeMargin !== null
          ? `${activeMargin}% (Emeralds 0% markup)`
          : 'Enter valid %';
      }
    }
    if (toolbar) {
      toolbar.style.borderColor = isChecked ? 'var(--text-gold-dark)' : 'var(--border-light)';
    }
  },

  updateViewToggleUI() {
    const gridBtn = document.getElementById('btn-view-grid');
    const listBtn = document.getElementById('btn-view-list');
    if (!gridBtn || !listBtn) return;

    if (this.viewType === 'list') {
      gridBtn.classList.remove('active');
      listBtn.classList.add('active');
    } else {
      listBtn.classList.remove('active');
      gridBtn.classList.add('active');
    }
  },

  /**
   * Retrieves all catalog items from database including sold pieces from items and jewelrySales snapshots.
   */
  getAllCatalogItems() {
    const items = [...(DBManager.getItems() || [])];
    const existingIds = new Set(items.map(i => i.id));
    const existingSkus = new Set(items.map(i => (i.sku || '').toLowerCase()));

    // Also include any sales records from jewelrySales that might be archived or missing from database.items
    const sales = DBManager.getJewelrySales ? DBManager.getJewelrySales() : (DBManager.database?.jewelrySales || []);
    sales.forEach(sale => {
      if (sale.itemSnapshot && typeof sale.itemSnapshot === 'object') {
        const snap = sale.itemSnapshot;
        if (!existingIds.has(snap.id) && (!snap.sku || !existingSkus.has(snap.sku.toLowerCase()))) {
          const itemCopy = JSON.parse(JSON.stringify(snap));
          itemCopy.status = 'Sold';
          itemCopy.soldPrice = sale.soldPrice || itemCopy.soldPrice;
          itemCopy.soldDate = sale.saleDate || itemCopy.soldDate;
          if (sale.deletedFromSalesLedger) {
            itemCopy.soldTo = null;
            itemCopy.soldBroker = null;
          } else {
            itemCopy.soldTo = sale.customerName || itemCopy.soldTo;
            itemCopy.soldBroker = sale.brokerName || itemCopy.soldBroker;
          }
          items.push(itemCopy);
          existingIds.add(itemCopy.id);
          if (itemCopy.sku) existingSkus.add(itemCopy.sku.toLowerCase());
        }
      } else if (sale.itemId || sale.sku) {
        const exists = items.some(i => (sale.itemId && i.id === sale.itemId) || (sale.sku && (i.sku || '').toLowerCase() === (sale.sku || '').toLowerCase()));
        if (!exists) {
          const saleItem = {
            id: sale.itemId || ('sold_' + sale.id),
            sku: sale.sku || '',
            name: sale.name || 'Sold Piece',
            category: sale.category || 'Other',
            status: 'Sold',
            soldPrice: sale.soldPrice,
            soldDate: sale.saleDate,
            soldTo: sale.deletedFromSalesLedger ? null : sale.customerName,
            soldBroker: sale.deletedFromSalesLedger ? null : sale.brokerName,
            mfgCostPrice: sale.mfgCost,
            mfgDate: sale.mfgDate,
            metals: [],
            stones: [],
            diamondsPolki: []
          };
          items.push(saleItem);
          existingIds.add(saleItem.id);
          if (saleItem.sku) existingSkus.add(saleItem.sku.toLowerCase());
        }
      }
    });

    return items;
  },

  /**
   * Robustly extracts all unique metal karat numbers from a jewelry item,
   * inspecting item.karat, item.purity, item.metalPurity, item.metals array,
   * metal part names, and hallmark numbers (750 -> 18, 916 -> 22, 585 -> 14, 999 -> 24).
   */
  extractItemKarats(item) {
    if (!item) return [];
    const karats = new Set();

    const parseKarat = (val) => {
      if (val === undefined || val === null || val === '') return null;
      if (typeof val === 'number') {
        if (!isNaN(val) && val > 0) return val;
        return null;
      }
      const str = String(val).trim();
      if (!str) return null;

      // Standard international hallmark conversion
      if (str === '750') return 18;
      if (str === '916') return 22;
      if (str === '585') return 14;
      if (str === '999') return 24;
      if (str === '417') return 10;
      if (str === '375') return 9;

      const m = str.match(/(\d+(?:\.\d+)?)/);
      if (m) {
        const num = parseFloat(m[1]);
        if (!isNaN(num) && num > 0) return num;
      }
      return null;
    };

    // 1. Primary item.karat (standard jewelry stock items)
    const primaryKarat = parseKarat(item.karat);
    if (primaryKarat !== null) {
      karats.add(primaryKarat);
    }

    // 2. Purity properties if defined
    const purityKarat = parseKarat(item.purity || item.metalPurity);
    if (purityKarat !== null) {
      karats.add(purityKarat);
    }

    // 3. Components in item.metals array (additional parts or Excel block imports)
    if (Array.isArray(item.metals)) {
      item.metals.forEach(m => {
        if (!m) return;
        const mk = parseKarat(m.karat);
        if (mk !== null) karats.add(mk);
        const mp = parseKarat(m.purity);
        if (mp !== null) karats.add(mp);
        if (m.name) {
          const matchName = String(m.name).match(/(\d+(?:\.\d+)?)\s*[kK][tT]/);
          if (matchName) {
            const parsed = parseFloat(matchName[1]);
            if (!isNaN(parsed) && parsed > 0) karats.add(parsed);
          }
        }
      });
    }

    // 4. Default fallback: if item has gross weight or metal value but no explicit karat, standard is 18KT
    if (karats.size === 0 && Number(item.grossWeight || 0) > 0) {
      karats.add(18);
    }

    return Array.from(karats);
  },

  /**
   * Checks if an item matches the requested karat filter
   */
  itemMatchesKarat(item, filterKarat) {
    if (!filterKarat || filterKarat === '' || filterKarat === 'all') return true;
    const targetKarat = Number(filterKarat);
    if (isNaN(targetKarat) || targetKarat <= 0) return true;

    const itemKarats = this.extractItemKarats(item);
    return itemKarats.some(kt => Math.abs(kt - targetKarat) < 0.001 || kt == targetKarat);
  },

  populateKaratFilterOptions() {
    const filterSelect = this.getDOM('filterKarat', 'filter-karat');
    if (!filterSelect) return;

    // Remember currently selected karat
    const currentSelected = filterSelect.value;

    // Gather all unique karats from catalog items (both active items and sales snapshots)
    const allItems = this.getAllCatalogItems();
    const uniqueKarats = new Set();

    allItems.forEach(item => {
      const karats = this.extractItemKarats(item);
      karats.forEach(kt => uniqueKarats.add(kt));
    });

    // Sort karats descending (e.g. 24, 22, 18, 14.5, 14, 10, 9)
    const sortedKarats = Array.from(uniqueKarats).sort((a, b) => b - a);

    // Build options HTML
    let optionsHtml = `<option value="">All Karats</option>`;
    sortedKarats.forEach(kt => {
      optionsHtml += `<option value="${kt}">${kt}KT Gold</option>`;
    });

    // To prevent infinite loops or cursor loss during keyup, only update DOM if options actually changed
    const currentOptionsString = Array.from(filterSelect.options).map(o => o.value).join(',');
    const newOptionsString = ["", ...sortedKarats].join(',');

    if (currentOptionsString !== newOptionsString) {
      filterSelect.innerHTML = optionsHtml;
      // Restore selected value if still valid
      if (currentSelected && sortedKarats.some(kt => Math.abs(kt - Number(currentSelected)) < 0.001 || String(kt) === String(currentSelected))) {
        filterSelect.value = currentSelected;
      } else {
        filterSelect.value = "";
      }
    }
  },

  /**
   * Normalizes category names to standard singular forms (e.g. 'Rings' -> 'Ring', 'Necklaces' -> 'Necklace')
   */
  normalizeCategory(cat) {
    if (!cat || typeof cat !== 'string') return 'Other';
    const c = cat.trim();
    const lower = c.toLowerCase();
    if (lower === 'ring' || lower === 'rings') return 'Ring';
    if (lower === 'necklace' || lower === 'necklaces') return 'Necklace';
    if (lower === 'earring' || lower === 'earrings') return 'Earrings';
    if (lower === 'bracelet' || lower === 'bracelets') return 'Bracelet';
    if (lower === 'pendant' || lower === 'pendants') return 'Pendant';
    if (lower === 'bangle' || lower === 'bangles') return 'Bracelet';
    if (lower === 'other' || lower === 'others') return 'Other';
    return c;
  },

  /**
   * Checks if an item matches the requested category filter, handling plural/singular mismatches
   */
  itemMatchesCategory(itemCategory, filterCategory) {
    if (!filterCategory || filterCategory === '' || filterCategory === 'all') return true;
    const itemNorm = this.normalizeCategory(itemCategory).toLowerCase();
    const filterNorm = this.normalizeCategory(filterCategory).toLowerCase();
    if (itemNorm === filterNorm) return true;
    return itemNorm.replace(/s$/, '') === filterNorm.replace(/s$/, '');
  },

  /**
   * Dynamically populates the Category filter dropdown based on all actual categories present in DB
   */
  populateCategoryFilterOptions() {
    const catSelect = this.getDOM('filterCat', 'filter-category');
    if (!catSelect) return;

    const currentSelected = catSelect.value;
    const allItems = this.getAllCatalogItems();

    // Standard baseline categories
    const standardCategories = ['Ring', 'Necklace', 'Earrings', 'Bracelet', 'Pendant', 'Other'];
    const categoriesSet = new Set(standardCategories);

    allItems.forEach(item => {
      if (item.category && typeof item.category === 'string' && item.category.trim()) {
        categoriesSet.add(this.normalizeCategory(item.category));
      }
    });

    const sortedCategories = Array.from(categoriesSet).sort((a, b) => {
      const idxA = standardCategories.indexOf(a);
      const idxB = standardCategories.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });

    let optionsHtml = `<option value="">All Categories</option>`;
    sortedCategories.forEach(cat => {
      const label = cat === 'Ring' ? 'Rings' :
                    cat === 'Necklace' ? 'Necklaces' :
                    cat === 'Earrings' ? 'Earrings' :
                    cat === 'Bracelet' ? 'Bracelets' :
                    cat === 'Pendant' ? 'Pendants' :
                    cat === 'Other' ? 'Others' : cat;
      optionsHtml += `<option value="${UI.escapeHtml(cat)}">${UI.escapeHtml(label)}</option>`;
    });

    const currentOptionsString = Array.from(catSelect.options).map(o => o.value).join(',');
    const newOptionsString = ["", ...sortedCategories].join(',');

    if (currentOptionsString !== newOptionsString) {
      catSelect.innerHTML = optionsHtml;
      if (currentSelected && sortedCategories.some(c => this.itemMatchesCategory(c, currentSelected))) {
        catSelect.value = currentSelected;
      } else {
        catSelect.value = "";
      }
    }
  },

  /**
   * Normalizes item status across various representations ('sold' -> 'Sold', 'issued'/'on memo' -> 'Issued', etc.)
   */
  normalizeItemStatus(status) {
    if (!status || typeof status !== 'string') return 'In Stock';
    const s = status.trim().toLowerCase();
    if (s === 'sold') return 'Sold';
    if (s === 'issued' || s === 'on memo' || s === 'on-memo' || s === 'memo') return 'Issued';
    if (s === 'in stock' || s === 'in-stock' || s === 'available' || s === 'instock') return 'In Stock';
    return status;
  },

  renderDashboard() {
    const goldSettings = DBManager.getSettings().goldRate24kt;
    const goldRate = goldSettings ? goldSettings.ratePerGram : 0;
    const items = DBManager.getItems().filter(i => i.status !== 'Sold');

    // Rates header rendering
    const dateStr = goldSettings ? goldSettings.effectiveDate : '';
    const formattedDate = dateStr ? new Date(dateStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

    document.getElementById('header-gold-rate').textContent = goldRate > 0 ? `₹${goldRate.toLocaleString()}/g` : '₹0.00/g';
    document.getElementById('header-gold-date').textContent = formattedDate ? `Effective: ${formattedDate}` : 'No date set';

    // USD/INR rate header rendering
    const usdRate = DBManager.getSettings().usdToInr ? DBManager.getSettings().usdToInr.rate : 0;
    const usdDateStr = DBManager.getSettings().usdToInr ? DBManager.getSettings().usdToInr.effectiveDate : '';
    const usdRateEl = document.getElementById('header-usd-rate');
    if (usdRateEl) usdRateEl.textContent = usdRate > 0 ? `₹${usdRate.toLocaleString()}` : '₹0.00';
    const usdDateEl = document.getElementById('header-usd-date');
    if (usdDateEl) usdDateEl.textContent = usdDateStr ? `Effective: ${new Date(usdDateStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : 'No date set';

    // Unified header Rates chip summary
    const ratesSummaryEl = document.getElementById('header-rates-summary');
    if (ratesSummaryEl) {
      const goldPart = goldRate > 0 ? `24K ₹${goldRate.toLocaleString('en-IN')}/g` : '24K Set Rate';
      const usdPart = usdRate > 0 ? `USD ₹${usdRate.toLocaleString('en-IN')}` : 'USD —';
      ratesSummaryEl.textContent = `${goldPart} · ${usdPart}`;
    }

    let totalPortfolioValuation = 0;
    let totalPortfolioMfgCost = 0;
    let totalPortfolioSellingValue = 0;
    let totalGoldWeight = 0;
    let totalJewelryGemWeight = 0;

    const gemTypeWeights = {};

    items.forEach(item => {
      const evaluation = Calc.evaluateItem(item, goldRate);
      totalPortfolioValuation += evaluation.marketCostPrice;
      totalPortfolioMfgCost += (evaluation.mfgGrandTotal || evaluation.marketCostPrice);
      totalPortfolioSellingValue += evaluation.sellingPrice;

      // Sum metals weight (net)
      const netMetals = Calc.getNetMetals(item);
      netMetals.forEach(m => totalGoldWeight += m.netWeight);

      // Sum stones weight (cts)
      const stones = item.stones || [];
      stones.forEach(s => {
        const w = Number(s.weight || 0);
        totalJewelryGemWeight += w;
        if (w > 0) {
          const type = s.type || 'Other';
          gemTypeWeights[type] = (gemTypeWeights[type] || 0) + w;
        }
      });

      // Sum diamonds weight (cts)
      const dp = item.diamondsPolki || [];
      dp.forEach(d => {
        const w = Number(d.weight || 0);
        totalJewelryGemWeight += w;
        if (w > 0) {
          const type = d.type || 'Other';
          gemTypeWeights[type] = (gemTypeWeights[type] || 0) + w;
        }
      });
    });

    const totalPLDiff = totalPortfolioValuation - totalPortfolioMfgCost;
    const totalPLPct = totalPortfolioMfgCost > 0 ? (totalPLDiff / totalPortfolioMfgCost) * 100 : 0;
    const totalPLSign = totalPLPct > 0 ? '+' : (totalPLPct < 0 ? '-' : '');
    const totalPLFormatted = `${totalPLSign}${Math.abs(totalPLPct).toFixed(2)}% (${totalPLDiff >= 0 ? '+' : ''}₹${totalPLDiff.toLocaleString(undefined, { minimumFractionDigits: 2 })})`;

    // Render Metrics Box
    const totalSellingValEl = document.getElementById('metric-total-selling-value');
    if (totalSellingValEl) {
      totalSellingValEl.textContent = `₹${totalPortfolioSellingValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
    const totalMfgCostEl = document.getElementById('metric-total-mfg-cost');
    if (totalMfgCostEl) {
      totalMfgCostEl.textContent = `₹${totalPortfolioMfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
    const totalValEl = document.getElementById('metric-total-valuation');
    if (totalValEl) {
      totalValEl.textContent = `₹${totalPortfolioValuation.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
    const totalPLEl = document.getElementById('metric-total-inventory-pl');
    if (totalPLEl) {
      totalPLEl.textContent = totalPLFormatted;
      if (totalPLPct > 0) {
        totalPLEl.style.color = '#22c55e';
      } else if (totalPLPct < 0) {
        totalPLEl.style.color = '#ef4444';
      } else {
        totalPLEl.style.color = 'var(--text-muted)';
      }
    }
    const totalPiecesEl = document.getElementById('metric-total-pieces');
    if (totalPiecesEl) totalPiecesEl.textContent = items.length;
    const goldWeightEl = document.getElementById('metric-gold-weight');
    if (goldWeightEl) goldWeightEl.textContent = `${totalGoldWeight.toFixed(3)} g`;
    const gemWeightEl = document.getElementById('metric-gem-weight');
    if (gemWeightEl) gemWeightEl.textContent = `${totalJewelryGemWeight.toFixed(2)} cts`;

    // Render bifurcation breakdown
    const breakdownEl = document.getElementById('metric-gem-breakdown');
    if (breakdownEl) {
      let breakdownHtml = '';
      if (totalJewelryGemWeight > 0) {
        const sortedTypes = Object.keys(gemTypeWeights).sort((a, b) => gemTypeWeights[b] - gemTypeWeights[a]);
        breakdownHtml = sortedTypes.map(type => {
          const weight = gemTypeWeights[type];
          const pct = ((weight / totalJewelryGemWeight) * 100).toFixed(1);
          return `<div style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; background-color: var(--bg-base); border: 1px solid var(--border-light); border-radius: 4px; white-space: nowrap;">
            <span style="font-weight: 600; font-size: 11px; text-transform: uppercase; color: var(--text-muted);">${type}</span>
            <span style="color: var(--text-main); font-weight: 700; font-size: 12px;">${weight.toFixed(2)} cts (${pct}%)</span>
          </div>`;
        }).join('');
      } else {
        breakdownHtml = `<div style="color: var(--text-muted); font-style: italic; font-size: 11px;">No gemstones added</div>`;
      }
      breakdownEl.innerHTML = breakdownHtml;
    }

    // Render Price Range & Valuation Distribution Analysis
    const priceDistContainer = document.getElementById('price-range-distribution-container');
    const priceDistCountEl = document.getElementById('price-distribution-active-count');

    if (priceDistContainer) {
      const priceBands = [
        { min: 0, max: 49999.99, label: '₹0 – ₹49,999 (0 - 50K)' },
        { min: 50000, max: 99999.99, label: '₹50,000 – ₹99,999 (50K - 1L)' }
      ];

      // 1L to 10L in 1 Lakh steps
      for (let l = 1; l < 10; l++) {
        const min = l * 100000;
        const max = (l + 1) * 100000 - 0.01;
        priceBands.push({ min, max, label: `₹${l} Lakh – ₹${l + 1} Lakh (${l}L - ${l + 1}L)` });
      }

      // 10L to 25L in 5 Lakh steps
      for (let l = 10; l < 25; l += 5) {
        const min = l * 100000;
        const max = (l + 5) * 100000 - 0.01;
        priceBands.push({ min, max, label: `₹${l} Lakh – ₹${l + 5} Lakh (${l}L - ${l + 5}L)` });
      }

      // 25L to 1 Crore in 25 Lakh steps
      for (let l = 25; l < 100; l += 25) {
        const min = l * 100000;
        const max = (l + 25) * 100000 - 0.01;
        const minLabel = l < 100 ? `${l} Lakh` : `${l / 100} Cr`;
        const nextL = l + 25;
        const maxLabel = nextL < 100 ? `${nextL} Lakh` : `${nextL / 100} Cr`;
        priceBands.push({ min, max, label: `₹${minLabel} – ₹${maxLabel}` });
      }

      // 1 Cr to 10 Cr in 1 Crore steps
      for (let cr = 1; cr < 10; cr++) {
        const min = cr * 10000000;
        const max = (cr + 1) * 10000000 - 0.01;
        priceBands.push({ min, max, label: `₹${cr} Crore – ₹${cr + 1} Crore (${cr} Cr - ${cr + 1} Cr)` });
      }

      // 10 Cr to 25 Cr in 5 Crore steps
      for (let cr = 10; cr < 25; cr += 5) {
        const min = cr * 10000000;
        const max = (cr + 5) * 10000000 - 0.01;
        priceBands.push({ min, max, label: `₹${cr} Crore – ₹${cr + 5} Crore (${cr} Cr - ${cr + 5} Cr)` });
      }

      // 25 Cr to 50 Cr in 25 Crore step
      priceBands.push({ min: 250000000, max: 500000000, label: '₹25 Crore – ₹50 Crore (25 Cr - 50 Cr)' });
      priceBands.push({ min: 500000000.01, max: Infinity, label: '₹50 Crore+ (Above 50 Cr)' });

      const bandStats = priceBands.map(b => ({
        ...b,
        count: 0,
        totalSellingPrice: 0,
        totalMarketCost: 0,
        items: []
      }));

      items.forEach(item => {
        const evaluation = item.evaluation || Calc.evaluateItem(item, goldRate);
        const price = Number(evaluation.sellingPrice || 0);
        const matchedBand = bandStats.find(b => price >= b.min && price <= b.max);
        if (matchedBand) {
          matchedBand.count++;
          matchedBand.totalSellingPrice += price;
          matchedBand.totalMarketCost += Number(evaluation.marketCostPrice || 0);
          matchedBand.items.push(item);
        }
      });

      // Filter out empty bands (Hide ranges with 0 items)
      const activeBands = bandStats.filter(b => b.count > 0);

      if (priceDistCountEl) {
        priceDistCountEl.textContent = `${activeBands.length} Active ${activeBands.length === 1 ? 'Bracket' : 'Brackets'}`;
      }

      if (activeBands.length === 0) {
        priceDistContainer.innerHTML = `<div style="color: var(--text-muted); font-style: italic; font-size: 12px; padding: 16px; text-align: center;">No active stock items to analyze.</div>`;
      } else {
        const maxCount = Math.max(...activeBands.map(b => b.count), 1);
        const totalItemsCount = items.length || 1;

        // Render Vertical Bar Columns
        const barColumnsHtml = activeBands.map(band => {
          const countPct = ((band.count / totalItemsCount) * 100).toFixed(1);
          // Scale bar height proportionally between 40px and 160px
          const barHeightPx = Math.max(38, Math.round((band.count / maxCount) * 155));
          const shortLabel = band.label.includes('(') ? band.label.split('(')[1].replace(')', '').trim() : band.label;
          const pieceNames = band.items.map(it => `${it.name || 'Piece'} (${it.sku || ''})`).join(', ');

          return `
            <div class="analyzer-bar-col" title="${UI.escapeHtml(band.label)}: ${band.count} item(s) (${UI.escapeHtml(pieceNames)}) — Total Retail: ₹${band.totalSellingPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}">
              <div class="analyzer-bar-metric-top">
                <div class="analyzer-bar-count-badge">${band.count} ${band.count === 1 ? 'Pc' : 'Pcs'}</div>
                <div class="analyzer-bar-pct">${countPct}%</div>
              </div>
              <div class="analyzer-bar-pillar" style="height: ${barHeightPx}px;"></div>
              <div class="analyzer-bar-axis-label">
                <span class="analyzer-bar-range-text">${UI.escapeHtml(shortLabel)}</span>
                <span class="analyzer-bar-retail-val">₹${band.totalSellingPrice.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              </div>
            </div>
          `;
        }).join('');

        // Grid lines calculation
        const gridStep = maxCount <= 3 ? 1 : Math.ceil(maxCount / 3);
        const gridCount = Math.min(3, maxCount);
        let gridLinesHtml = '';
        for (let i = 0; i <= gridCount; i++) {
          const val = i * gridStep;
          gridLinesHtml += `<div class="analyzer-chart-gridline"><span>${val}</span></div>`;
        }

        priceDistContainer.innerHTML = `
          <div class="analyzer-chart-wrapper">
            <div class="analyzer-chart-stage">
              <div class="analyzer-chart-gridlines">
                ${gridLinesHtml}
              </div>
              ${barColumnsHtml}
            </div>
          </div>
        `;
      }
    }

    // Strategic Business Intelligence calculations on Analyzer Page
    this.renderAgingVelocityIntelligence(items, goldRate);
    this.renderLiveMarginShield(items, goldRate);
    this.renderVIPTargetMatcher(items);

    // Also update Realized Sales, Holding Time & Profit Velocity on Analyzer
    if (window.JewelrySalesController && typeof window.JewelrySalesController.renderSalesList === 'function') {
      window.JewelrySalesController.renderSalesList();
    }
  },

  renderAgingVelocityIntelligence(activeItems, goldRate) {
    const alertBadge = document.getElementById('analyzer-aging-alert-badge');
    const tbody = document.getElementById('analyzer-aging-tbody');
    const emptyState = document.getElementById('analyzer-aging-empty-state');
    if (!alertBadge || !tbody) return;

    tbody.innerHTML = '';
    const now = Date.now();

    let tier1 = { count: 0, val: 0 }; // 0-90
    let tier2 = { count: 0, val: 0 }; // 91-180
    let tier3 = { count: 0, val: 0 }; // 181-365
    let tier4 = { count: 0, val: 0 }; // 365+
    const agingList = [];

    activeItems.forEach(item => {
      const evalItem = Calc.evaluateItem(item, goldRate);
      const val = evalItem.sellingPrice || evalItem.marketCostPrice || 0;
      const mfgCost = evalItem.mfgGrandTotal || evalItem.marketCostPrice || 0;

      const mDate = item.mfgDate ? item.mfgDate : (item.createdAt ? item.createdAt.split('T')[0] : '');
      const itemTime = mDate ? new Date(mDate + 'T00:00:00').getTime() : (item.createdAt ? new Date(item.createdAt).getTime() : now);
      const days = Math.max(0, Math.round((now - itemTime) / (1000 * 60 * 60 * 24)));

      if (days <= 90) {
        tier1.count++;
        tier1.val += val;
      } else if (days <= 180) {
        tier2.count++;
        tier2.val += val;
      } else if (days <= 365) {
        tier3.count++;
        tier3.val += val;
        agingList.push({ item, days, val, mfgCost, mDate, status: 'Aging (181-365d)' });
      } else {
        tier4.count++;
        tier4.val += val;
        agingList.push({ item, days, val, mfgCost, mDate, status: 'Stagnant (365d+)' });
      }
    });

    const totalCount = activeItems.length;
    const t1Pct = totalCount > 0 ? ((tier1.count / totalCount) * 100).toFixed(0) : 0;
    const t2Pct = totalCount > 0 ? ((tier2.count / totalCount) * 100).toFixed(0) : 0;
    const t3Pct = totalCount > 0 ? ((tier3.count / totalCount) * 100).toFixed(0) : 0;
    const t4Pct = totalCount > 0 ? ((tier4.count / totalCount) * 100).toFixed(0) : 0;

    const count1El = document.getElementById('analyzer-aging-tier1-count');
    const val1El = document.getElementById('analyzer-aging-tier1-val');
    const pct1El = document.getElementById('analyzer-aging-tier1-pct');
    if (count1El) count1El.textContent = `${tier1.count} Pieces`;
    if (val1El) val1El.textContent = `₹${tier1.val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    if (pct1El) pct1El.textContent = `${t1Pct}%`;

    const count2El = document.getElementById('analyzer-aging-tier2-count');
    const val2El = document.getElementById('analyzer-aging-tier2-val');
    const pct2El = document.getElementById('analyzer-aging-tier2-pct');
    if (count2El) count2El.textContent = `${tier2.count} Pieces`;
    if (val2El) val2El.textContent = `₹${tier2.val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    if (pct2El) pct2El.textContent = `${t2Pct}%`;

    const count3El = document.getElementById('analyzer-aging-tier3-count');
    const val3El = document.getElementById('analyzer-aging-tier3-val');
    const pct3El = document.getElementById('analyzer-aging-tier3-pct');
    if (count3El) count3El.textContent = `${tier3.count} Pieces`;
    if (val3El) val3El.textContent = `₹${tier3.val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    if (pct3El) pct3El.textContent = `${t3Pct}%`;

    const count4El = document.getElementById('analyzer-aging-tier4-count');
    const val4El = document.getElementById('analyzer-aging-tier4-val');
    const pct4El = document.getElementById('analyzer-aging-tier4-pct');
    if (count4El) count4El.textContent = `${tier4.count} Pieces`;
    if (val4El) val4El.textContent = `₹${tier4.val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    if (pct4El) pct4El.textContent = `${t4Pct}%`;

    const bar1 = document.getElementById('analyzer-aging-bar-1');
    const bar2 = document.getElementById('analyzer-aging-bar-2');
    const bar3 = document.getElementById('analyzer-aging-bar-3');
    const bar4 = document.getElementById('analyzer-aging-bar-4');
    if (bar1) bar1.style.width = `${t1Pct}%`;
    if (bar2) bar2.style.width = `${t2Pct}%`;
    if (bar3) bar3.style.width = `${t3Pct}%`;
    if (bar4) bar4.style.width = `${t4Pct}%`;

    alertBadge.textContent = `${tier4.count} Stagnant Pieces (>365d)`;
    alertBadge.style.color = tier4.count > 0 ? '#ef4444' : '#22c55e';
    alertBadge.style.borderColor = tier4.count > 0 ? 'rgba(239, 68, 68, 0.3)' : 'rgba(34, 197, 94, 0.3)';
    alertBadge.style.background = tier4.count > 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(34, 197, 94, 0.12)';

    agingList.sort((a, b) => b.days - a.days);

    if (agingList.length === 0) {
      if (emptyState) emptyState.classList.remove('hidden');
      if (tbody.closest('table')) tbody.closest('table').classList.add('hidden');
      return;
    }

    if (emptyState) emptyState.classList.add('hidden');
    if (tbody.closest('table')) tbody.closest('table').classList.remove('hidden');

    const fragment = document.createDocumentFragment();

    agingList.forEach(entry => {
      const isCritical = entry.days > 365;
      const statusColor = isCritical ? '#ef4444' : '#f59e0b';
      const statusBg = isCritical ? 'rgba(239, 68, 68, 0.12)' : 'rgba(245, 158, 11, 0.12)';
      const dateFmt = entry.mDate ? new Date(entry.mDate + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <strong style="color:var(--text-main);font-size:13px;cursor:pointer;" class="aging-row-link">${UI.escapeHtml(entry.item.name || 'Jewelry Piece')}</strong>
          <div style="font-size:11px;color:var(--text-muted);">${UI.escapeHtml(entry.item.sku || 'N/A')}</div>
        </td>
        <td style="font-size:12px;color:var(--text-muted);">${dateFmt}</td>
        <td style="text-align:center;font-weight:700;color:${statusColor};font-size:13px;">${entry.days} days</td>
        <td style="text-align:right;font-size:12px;color:var(--text-muted);">₹${entry.mfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
        <td style="text-align:right;font-weight:700;color:var(--text-gold-dark);font-size:13px;">₹${entry.val.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
        <td style="text-align:center;">
          <span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:700;color:${statusColor};background:${statusBg};">
            ${isCritical ? 'CRITICAL AGING' : 'ATTENTION'}
          </span>
        </td>
      `;

      tr.querySelector('.aging-row-link')?.addEventListener('click', () => {
        App.openJewelryDetailModal(entry.item);
      });

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
  },

  renderLiveMarginShield(activeItems, liveGoldRate) {
    const goldGainEl = document.getElementById('analyzer-shield-gold-gain');
    const craftMarginEl = document.getElementById('analyzer-shield-craft-margin');
    const salesGoldGainEl = document.getElementById('analyzer-shield-sales-gold-gain');
    if (!goldGainEl || !craftMarginEl) return;

    let totalStockGoldGain = 0;
    let totalStockSellingValue = 0;
    let totalStockMfgCost = 0;

    activeItems.forEach(item => {
      const evalItem = Calc.evaluateItem(item, liveGoldRate);
      totalStockSellingValue += evalItem.sellingPrice;
      const mfgCost = (item.mfgCostPrice && Number(item.mfgCostPrice) > 0)
        ? Number(item.mfgCostPrice)
        : (evalItem.mfgGrandTotal || evalItem.marketCostPrice);
      totalStockMfgCost += mfgCost;

      const gain = Math.max(0, evalItem.marketCostPrice - (evalItem.mfgGrandTotal || mfgCost));
      totalStockGoldGain += gain;
    });

    const totalStockCraftMargin = Math.max(0, totalStockSellingValue - totalStockMfgCost - totalStockGoldGain);

    goldGainEl.textContent = `+₹${totalStockGoldGain.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    craftMarginEl.textContent = `₹${totalStockCraftMargin.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    // Realized Sales Gold Gain & Replacement Profit
    const sales = window.JewelrySalesController ? window.JewelrySalesController.getSalesRecords() : (DBManager.database?.jewelrySales || []);
    let salesCommodityGain = 0;
    sales.forEach(sale => {
      const mfgCost = Number(sale.mfgCost || 0);
      const repCost = Number(sale.replacementCost || mfgCost);
      const gain = (sale.goldCommodityGain !== undefined && sale.goldCommodityGain !== null)
        ? Number(sale.goldCommodityGain)
        : Math.max(0, repCost - mfgCost);
      salesCommodityGain += gain;
    });

    if (salesGoldGainEl) {
      salesGoldGainEl.textContent = `+₹${salesCommodityGain.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
  },

  renderVIPTargetMatcher(activeItems) {
    const container = document.getElementById('analyzer-vip-matches-container');
    const emptyState = document.getElementById('analyzer-vip-empty-state');
    if (!container) return;

    container.innerHTML = '';

    const sales = DBManager.database?.jewelrySales || [];
    if (sales.length === 0 || activeItems.length === 0) {
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }

    const clientMap = new Map();
    sales.forEach(s => {
      if (!s || s.deletedFromSalesLedger) return;
      const name = (s.customerName || '').trim();
      if (!name || name === 'Direct / Anonymous') return;
      if (!clientMap.has(name)) {
        clientMap.set(name, { name, totalSpend: 0, categories: {}, itemsCount: 0, prices: [] });
      }
      const c = clientMap.get(name);
      c.totalSpend += Number(s.soldPrice || 0);
      c.itemsCount++;
      const cat = s.category || 'Jewelry';
      c.categories[cat] = (c.categories[cat] || 0) + 1;
      c.prices.push(Number(s.soldPrice || 0));
    });

    const topClients = Array.from(clientMap.values()).sort((a, b) => b.totalSpend - a.totalSpend).slice(0, 4);

    if (topClients.length === 0) {
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }

    if (emptyState) emptyState.classList.add('hidden');
    const fragment = document.createDocumentFragment();

    topClients.forEach(client => {
      let topCat = 'Jewelry';
      let maxC = 0;
      Object.entries(client.categories).forEach(([cat, count]) => {
        if (count > maxC) { maxC = count; topCat = cat; }
      });

      const avgPrice = client.prices.reduce((sum, p) => sum + p, 0) / (client.prices.length || 1);

      const matches = activeItems.filter(item => {
        const matchesCat = !topCat || item.category === topCat;
        return matchesCat;
      });

      const matchedItem = matches.length > 0 ? matches[0] : activeItems[0];
      if (!matchedItem) return;

      const card = document.createElement('div');
      card.style.cssText = 'background: var(--bg-base); border: 1px solid var(--border-light); border-radius: 6px; padding: 14px; display: flex; flex-direction: column; gap: 10px;';

      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div>
            <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--text-gold-dark);">VIP Client Target</div>
            <strong style="font-size: 14px; color: var(--text-main);">${UI.escapeHtml(client.name)}</strong>
          </div>
          <span style="font-size: 10px; font-weight: 700; color: var(--text-muted); background: var(--bg-card); border: 1px solid var(--border-light); padding: 2px 8px; border-radius: 10px;">
            Prefers ${UI.escapeHtml(topCat)}
          </span>
        </div>

        <div style="font-size: 11px; color: var(--text-muted);">
          Avg Price Point: <strong style="color: var(--text-main);">₹${avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</strong>
        </div>

        <div style="background: var(--bg-card); border: 1px solid var(--border-light); border-radius: 4px; padding: 8px; display: flex; align-items: center; gap: 10px;">
          ${matchedItem.image ? `<img src="${matchedItem.image}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);">` : '<div style="width:40px;height:40px;background:var(--bg-base);border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:16px;">💍</div>'}
          <div style="flex-grow:1; min-width:0;">
            <div style="font-size: 10px; font-weight: 700; color: #22c55e;">RECOMMENDED MATCH</div>
            <strong style="font-size: 12px; color: var(--text-main); display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${UI.escapeHtml(matchedItem.name)}</strong>
            <span style="font-size: 11px; color: var(--text-muted);">${UI.escapeHtml(matchedItem.sku)}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-small btn-view-vip-match" style="font-size: 10px; padding: 3px 8px; white-space:nowrap;">View</button>
        </div>
      `;

      card.querySelector('.btn-view-vip-match')?.addEventListener('click', () => {
        App.openJewelryDetailModal(matchedItem);
      });

      fragment.appendChild(card);
    });

    container.appendChild(fragment);
  },

  getItemSno(item, allItems = null) {
    if (!item) return '—';
    if (item.status === 'Sold') return item.sno || '—';
    if (typeof item.sno === 'number' && !isNaN(item.sno) && item.sno > 0) return item.sno;
    const items = (allItems || DBManager.getItems()).filter(i => i.status !== 'Sold');
    const chronological = [...items].sort((a, b) => {
      const snoA = (typeof a.sno === 'number' && !isNaN(a.sno) && a.sno > 0) ? a.sno : Infinity;
      const snoB = (typeof b.sno === 'number' && !isNaN(b.sno) && b.sno > 0) ? b.sno : Infinity;
      if (snoA !== snoB) return snoA - snoB;
      const tA = a.createdAt ? new Date(a.createdAt).getTime() : Number(a.id?.split('_')[1] || 0);
      const tB = b.createdAt ? new Date(b.createdAt).getTime() : Number(b.id?.split('_')[1] || 0);
      return tA - tB;
    });
    const index = chronological.findIndex(i => i.id === item?.id);
    return index !== -1 ? index + 1 : 1;
  },

  renderCatalogGrid(force = false) {
    const gridContainer = this.getDOM('gridContainer', 'catalog-grid');
    const emptyState = this.getDOM('emptyState', 'catalog-empty-state');
    if (!gridContainer || !emptyState) return;

    if (this.viewType === 'list') {
      gridContainer.classList.add('list-view');
    } else {
      gridContainer.classList.remove('list-view');
    }

    const searchInput = this.getDOM('searchInput', 'search-input');
    const query = (searchInput?.value || '').toLowerCase().trim();
    // Dynamically populate the category and karat dropdown filters based on actual catalog items
    this.populateCategoryFilterOptions();
    this.populateKaratFilterOptions();

    const filterCat = this.getDOM('filterCat', 'filter-category')?.value || '';
    const statusFilter = this.getDOM('statusFilter', 'filter-jewelry-status')?.value || 'active';
    const filterKarat = this.getDOM('filterKarat', 'filter-karat')?.value || '';
    const sortVal = this.getDOM('sortVal', 'sort-items')?.value || 'sno-asc';

    // Update desktop Filters button active-count badge & Price view active indicator
    const filterBadge = document.getElementById('catalog-active-filter-count');
    if (filterBadge) {
      let activeCount = 0;
      if (statusFilter && statusFilter !== 'active') activeCount++;
      if (filterCat) activeCount++;
      if (filterKarat) activeCount++;
      if (sortVal && sortVal !== 'sno-asc') activeCount++;
      filterBadge.textContent = String(activeCount);
      filterBadge.classList.toggle('hidden', activeCount === 0);
    }
    const priceViewDot = document.getElementById('catalog-price-view-badge');
    if (priceViewDot) {
      priceViewDot.classList.toggle('hidden', this.getActiveCustomProfitMargin() === null);
    }

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const allItems = this.getAllCatalogItems();

    // Canonical S.No map for active inventory items via shared CatalogFilter
    const itemSnoMap = (typeof window !== 'undefined' && window.CatalogFilter)
      ? window.CatalogFilter.getSnoMap(DBManager.getItems() || [])
      : (() => {
          const activeDbItems = (DBManager.getItems() || []).filter(i => i.status !== 'Sold');
          activeDbItems.sort((a, b) => {
            const snoA = (typeof a.sno === 'number' && !isNaN(a.sno) && a.sno > 0) ? a.sno : Infinity;
            const snoB = (typeof b.sno === 'number' && !isNaN(b.sno) && b.sno > 0) ? b.sno : Infinity;
            if (snoA !== snoB) return snoA - snoB;
            const tA = a.createdAt ? new Date(a.createdAt).getTime() : Number(a.id?.split('_')[1] || 0);
            const tB = b.createdAt ? new Date(b.createdAt).getTime() : Number(b.id?.split('_')[1] || 0);
            return tA - tB;
          });
          const m = new Map();
          activeDbItems.forEach((it, idx) => m.set(it.id, it.sno || (idx + 1)));
          return m;
        })();

    // Filter Items
    let filtered = allItems.filter(item => {
      // Status Filter (normalized across various casing and representations):
      const normStatus = this.normalizeItemStatus(item.status);
      if (statusFilter === 'active' && normStatus === 'Sold') return false;
      if (statusFilter === 'In Stock' && normStatus !== 'In Stock') return false;
      if (statusFilter === 'Issued' && normStatus !== 'Issued') return false;
      if (statusFilter === 'Sold' && normStatus !== 'Sold') return false;

      // 1. Text Search
      const matchesSearch = !query ||
        (item.name || '').toLowerCase().includes(query) ||
        (item.sku || '').toLowerCase().includes(query) ||
        (item.description || '').toLowerCase().includes(query) ||
        (item.metals || []).some(m => (m.name || '').toLowerCase().includes(query));

      // 2. Category Filter (plural/singular insensitive and normalized)
      const matchesCat = this.itemMatchesCategory(item.category, filterCat);

      // 3. Karat Filter
      const matchesKarat = this.itemMatchesKarat(item, filterKarat);

      return matchesSearch && matchesCat && matchesKarat;
    });

    // Evaluate valuation before sorting so we can sort dynamically by calculated values!
    const customProfitPct = this.getActiveCustomProfitMargin();
    const evalOptions = customProfitPct !== null ? { profitPercentage: customProfitPct } : undefined;
    filtered = filtered.map(item => {
      const evaluation = Calc.evaluateItem(item, goldRate, undefined, evalOptions);
      return {
        ...item,
        calculatedTotal: evaluation.marketCostPrice,
        evaluation: evaluation
      };
    });

    // Sort Items
    if (sortVal === 'sno-asc' || !sortVal) {
      filtered.sort((a, b) => (itemSnoMap.get(a.id) || a.sno || 0) - (itemSnoMap.get(b.id) || b.sno || 0));
    } else if (sortVal === 'sno-desc') {
      filtered.sort((a, b) => (itemSnoMap.get(b.id) || b.sno || 0) - (itemSnoMap.get(a.id) || a.sno || 0));
    } else if (sortVal === 'newest') {
      filtered.sort((a, b) => {
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : Number(a.id?.split('_')[1] || 0);
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : Number(b.id?.split('_')[1] || 0);
        return tB - tA;
      });
    } else if (sortVal === 'val-high') {
      filtered.sort((a, b) => b.calculatedTotal - a.calculatedTotal);
    } else if (sortVal === 'val-low') {
      filtered.sort((a, b) => a.calculatedTotal - b.calculatedTotal);
    } else if (sortVal === 'name-az') {
      filtered.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }

    // Fingerprint check to prevent redundant DOM destruction and screen flickering
    const fingerprint = `${query}|${filterCat}|${statusFilter}|${filterKarat}|${sortVal}|${this.viewType}|${goldRate}|${customProfitPct !== null ? customProfitPct : 'default'}|${this.selectedItemIds ? this.selectedItemIds.size : 0}|${filtered.length}|` +
      filtered.map(i => `${i.id}_${i.updatedAt || ''}_${i.status}_${itemSnoMap.get(i.id) || i.sno}_${Math.round(i.calculatedTotal || 0)}_${Math.round(i.evaluation?.sellingPrice || 0)}_${(this.selectedItemIds && this.selectedItemIds.has(i.id)) ? 1 : 0}_${(i.images && i.images.length) || 0}`).join(';');

    if (!force && this._lastGridFingerprint === fingerprint && gridContainer.children.length > 0) {
      this.updateBulkSelectionUI(filtered);
      return;
    }
    this._lastGridFingerprint = fingerprint;

    // Lock container minHeight and preserve scroll position before clearing to prevent viewport jump
    const mainWorkArea = document.querySelector('.workspace-main');
    const prevScrollTop = mainWorkArea ? mainWorkArea.scrollTop : (window.scrollY || document.documentElement.scrollTop);
    const prevHeight = gridContainer.offsetHeight;

    if (prevHeight > 0) {
      gridContainer.style.minHeight = `${prevHeight}px`;
    }

    // Clear grid
    gridContainer.innerHTML = '';

    if (filtered.length === 0) {
      gridContainer.style.minHeight = '';
      gridContainer.classList.add('hidden');
      emptyState.classList.remove('hidden');
      const hasActiveFilters = Boolean(query || filterCat || filterKarat || (statusFilter && statusFilter !== 'active'));
      const hasAnyItems = allItems.length > 0;
      const titleEl = emptyState.querySelector('h3');
      const descEl = emptyState.querySelector('p');
      let resetBtn = emptyState.querySelector('.btn-empty-reset-filters');
      if (hasAnyItems && hasActiveFilters) {
        if (titleEl) titleEl.textContent = 'No pieces match your filters';
        if (descEl) descEl.textContent = 'Try adjusting your search or clearing the active filters.';
        if (!resetBtn) {
          resetBtn = document.createElement('button');
          resetBtn.type = 'button';
          resetBtn.className = 'btn btn-secondary btn-empty-reset-filters';
          resetBtn.style.marginTop = '10px';
          resetBtn.textContent = 'Reset Filters';
          resetBtn.addEventListener('click', () => this.clearFilters());
          emptyState.appendChild(resetBtn);
        }
        resetBtn.classList.remove('hidden');
      } else {
        if (titleEl) titleEl.textContent = 'Your Catalog is Empty';
        if (descEl) descEl.textContent = 'Start by adding your first luxury jewelry piece using the button above.';
        if (resetBtn) resetBtn.classList.add('hidden');
      }
      return;
    }

    emptyState.classList.add('hidden');
    gridContainer.classList.remove('hidden');

    this.currentFilteredItems = filtered;
    this.itemSnoMap = itemSnoMap;
    this.currentRenderedIndex = 0;

    // Render enough initial items to cover the previous scroll position so scrollTop is never clamped
    const initialBatch = prevScrollTop > 0 ? Math.min(filtered.length, Math.max(30, Math.ceil(prevScrollTop / 40) + 12)) : 30;
    this.renderNextCatalogBatch(initialBatch);

    // Setup intersection observer for progressive scroll loading
    this.initCatalogLazyObserver();

    // Restore scroll position cleanly without jumping or flickering
    if (prevScrollTop > 0) {
      if (mainWorkArea) mainWorkArea.scrollTop = prevScrollTop;
      window.scrollTo(0, prevScrollTop);
      requestAnimationFrame(() => {
        if (mainWorkArea) mainWorkArea.scrollTop = prevScrollTop;
        window.scrollTo(0, prevScrollTop);
        setTimeout(() => {
          gridContainer.style.minHeight = '';
        }, 120);
      });
    } else {
      gridContainer.style.minHeight = '';
    }

    // Update Bulk action bar visibility and status
    this.updateBulkSelectionUI(filtered);
  },

  initCatalogLazyObserver() {
    if (this.catalogObserver) {
      this.catalogObserver.disconnect();
      this.catalogObserver = null;
    }
    const gridContainer = document.getElementById('catalog-grid');
    if (!gridContainer) return;

    let sentinel = document.getElementById('catalog-scroll-sentinel');
    if (!sentinel) {
      sentinel = document.createElement('div');
      sentinel.id = 'catalog-scroll-sentinel';
      sentinel.className = 'catalog-scroll-sentinel';
      sentinel.style.height = '12px';
      sentinel.style.width = '100%';
      sentinel.style.gridColumn = '1 / -1';
    }
    gridContainer.appendChild(sentinel);

    if (this.currentRenderedIndex >= (this.currentFilteredItems || []).length) {
      sentinel.style.display = 'none';
      return;
    }
    sentinel.style.display = 'block';

    if (window.IntersectionObserver) {
      this.catalogObserver = new IntersectionObserver((entries) => {
        if (entries[0] && entries[0].isIntersecting) {
          if (this.currentRenderedIndex < (this.currentFilteredItems || []).length) {
            this.renderNextCatalogBatch(30);
          } else {
            sentinel.style.display = 'none';
          }
        }
      }, { rootMargin: '400px' });
      this.catalogObserver.observe(sentinel);
    }
  },

  renderNextCatalogBatch(batchSize = 30) {
    const gridContainer = document.getElementById('catalog-grid');
    if (!gridContainer || !this.currentFilteredItems) return;

    const sentinel = document.getElementById('catalog-scroll-sentinel');
    const start = this.currentRenderedIndex;
    const end = Math.min(start + batchSize, this.currentFilteredItems.length);
    if (start >= end) return;

    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const item = this.currentFilteredItems[i];
      const serialNumber = item.sno || this.itemSnoMap?.get(item.id) || (i + 1);
      const card = this.createProductCard(item, serialNumber, this.currentFilteredItems);
      fragment.appendChild(card);
    }

    if (sentinel && sentinel.parentNode === gridContainer) {
      gridContainer.insertBefore(fragment, sentinel);
    } else {
      gridContainer.appendChild(fragment);
    }

    this.currentRenderedIndex = end;

    if (sentinel) {
      if (this.currentRenderedIndex >= this.currentFilteredItems.length) {
        sentinel.style.display = 'none';
      } else {
        sentinel.style.display = 'block';
      }
    }
  },

  createProductCard(item, serialNumber, filtered) {
    const card = document.createElement('div');
    card.setAttribute('data-id', item.id);

    const normStatus = this.normalizeItemStatus(item.status);
    let statusClass = 'stock';
    let statusLabel = 'In Stock';
    let cardStatusClass = '';
    if (normStatus === 'Issued') {
      statusClass = 'issued';
      statusLabel = 'On Memo';
      cardStatusClass = 'issued';
    } else if (normStatus === 'Sold') {
      statusClass = 'sold';
      statusLabel = 'Sold';
      cardStatusClass = 'sold';
    }

    card.className = 'product-card' + (cardStatusClass ? ' ' + cardStatusClass : '');

    // Build specs preview string
    const netMetals = Calc.getNetMetals(item);
    const uniqueKarats = [...new Set(netMetals.map(m => `${m.karat}KT`))];
    const metalsStr = uniqueKarats.length > 0 ? `${uniqueKarats.join(', ')} Gold` : (item.karat ? `${item.karat}KT Gold` : 'None added');

    let stonesSum = 0;
    (item.stones || []).forEach(s => stonesSum += Number(s.weight || 0));
    (item.diamondsPolki || []).forEach(d => stonesSum += Number(d.weight || 0));

    const grossWeight = (item.evaluation && item.evaluation.totalGrossWeight !== undefined)
      ? item.evaluation.totalGrossWeight
      : (Number(item.grossWeight || 0) || netMetals.reduce((sum, m) => sum + Number(m.grossWeight || 0), 0));
    const netMetalWeight = (item.evaluation && item.evaluation.totalNetMetalWeight !== undefined)
      ? item.evaluation.totalNetMetalWeight
      : netMetals.reduce((sum, m) => sum + Number(m.netWeight || 0), 0);

    const mfgCost = item.evaluation.mfgGrandTotal || item.evaluation.marketCostPrice;
    const marketCost = item.evaluation.marketCostPrice;
    let plPct = 0;
    if (mfgCost > 0) {
      plPct = ((marketCost - mfgCost) / mfgCost) * 100;
    }
    const plSign = plPct > 0 ? '+' : (plPct < 0 ? '-' : '');
    const plFormatted = plPct !== 0 ? `${plSign}${Math.abs(plPct).toFixed(2)}%` : '0.00%';

    const homeCostHtml = item.evaluation.hasEmerald
      ? `<div class="price-lbl cost-price-data">HOME COST PRICE</div>
         <div class="price-val cost-price-data" style="font-size: 15px; color: var(--text-muted); margin-bottom: 8px;">₹${item.evaluation.homeCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>`
      : '';

    const badgeStatusHtml = `<span class="badge-status product-card-badge-status ${statusClass}">${statusLabel}</span>`;

    const imgHtml = item.image
      ? `<div class="product-img-box loading" style="cursor: pointer;" title="Click to view photo & details">
           <img src="${item.image}" alt="${UI.escapeHtml(item.name || 'Jewelry Photo')}" class="product-img" loading="lazy" decoding="async" onload="this.parentElement.classList.remove('loading')">
         </div>`
      : `<div class="product-img-box product-img-box-placeholder" style="cursor: pointer;" title="Click to view details or add photo">
           <div class="product-img-placeholder-content">
             <svg class="product-img-placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
               <rect x="3" y="3" width="18" height="18" rx="3" ry="3"/>
               <circle cx="8.5" cy="8.5" r="1.5"/>
               <path d="M21 15l-5-5L5 21"/>
             </svg>
             <span class="product-img-placeholder-text">NO PHOTO</span>
           </div>
         </div>`;

    const isSelected = this.selectedItemIds && this.selectedItemIds.has(item.id);
    if (isSelected) card.classList.add('is-selected');

    const checkboxHtml = `<label class="catalog-select-label" data-client-hide title="Select piece">
      <input type="checkbox" class="catalog-item-select" data-item-id="${item.id}" ${isSelected ? 'checked' : ''}>
      <span class="catalog-custom-checkbox"></span>
    </label>`;

    const isPendingSync = window.CloudSync && typeof window.CloudSync.getPendingQueue === 'function' &&
      window.CloudSync.getPendingQueue().some(q => q.id === String(item.id));
    const cloudSyncDotHtml = isPendingSync
      ? `<span class="item-cloud-sync-dot pending" data-client-hide title="Queued locally for cloud sync"></span>`
      : `<span class="item-cloud-sync-dot synced" data-client-hide title="Synchronized with cloud catalog"></span>`;

    const commVal = typeof item.commission === 'object' ? Number(item.commission.value || 0) : Number(item.commission || 0);
    const commHtml = commVal > 0 ? `<div class="specs-line broker-comm-data cost-price-data"><strong>Commission:</strong> ₹${commVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>` : '';

    card.innerHTML = `
      ${checkboxHtml}
      ${badgeStatusHtml}
      ${imgHtml}
      <div class="product-body">
        <div class="product-meta">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;">
            <span class="product-sno-badge" style="font-family: var(--font-mono); font-weight: 800; font-size: 11px; background: var(--bg-gold-subtle, rgba(212, 175, 55, 0.15)); color: var(--text-gold-dark, #b8860b); border: 1px solid var(--border-gold-subtle, rgba(212, 175, 55, 0.3)); padding: 2px 7px; border-radius: 4px;" title="Serial Number #${serialNumber}">S.No: ${serialNumber}</span>
            <div class="product-sku" style="display: inline-flex; align-items: center; gap: 5px;">
              ${UI.escapeHtml(item.sku || 'SKU-NONE')}
              ${cloudSyncDotHtml}
            </div>
            <span style="font-size: 9px; font-weight: 700; text-transform: uppercase; background-color: var(--bg-base); border: 1px solid var(--border-light); padding: 2px 6px; border-radius: 4px; letter-spacing: 0.05em; color: var(--text-muted);">${UI.escapeHtml(item.category || 'Jewelry')}</span>
          </div>
          <h3 class="product-title" style="margin-top: 4px;">${UI.escapeHtml(item.name || 'Unnamed Piece')}</h3>
        </div>
        
        <div class="product-specs">
          <div class="specs-line specs-metal-info" title="${UI.escapeHtml(metalsStr)}"><strong>Metal:</strong> ${UI.escapeHtml(metalsStr) || 'None added'}</div>
          <div class="specs-line specs-gem-info"><strong>Gemstones:</strong> ${stonesSum > 0 ? stonesSum.toFixed(2) + ' cts total' : 'None added'}</div>
          <div class="specs-line specs-gross-wt"><strong>Gross Wt:</strong> ${grossWeight.toFixed(3)} g</div>
          <div class="specs-line specs-net-wt"><strong>Net Wt:</strong> ${netMetalWeight.toFixed(3)} g</div>
          <div class="specs-line specs-notes-info" title="${UI.escapeHtml(item.description || '')}"><strong>Notes:</strong> ${UI.escapeHtml(item.description || 'No description')}</div>
          <div class="specs-line specs-mfg-cost cost-price-data" style="margin-bottom:0;"><strong>Mfg Cost:</strong> ₹${(item.evaluation.mfgGrandTotal || item.evaluation.marketCostPrice).toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
        </div>
        
        <div class="product-price-row">
          <div class="product-price-specs">
            ${commHtml}
            <div class="specs-line specs-market-cost cost-price-data"><strong>Market Cost:</strong> ₹${item.evaluation.marketCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
            ${homeCostHtml ? `<div class="specs-line specs-home-cost cost-price-data"><strong>Home Cost:</strong> ₹${item.evaluation.homeCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>` : ''}
            <div class="specs-line specs-selling-price price-selling-highlight"><strong>Selling Price:</strong> ₹${item.evaluation.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}${this.getActiveCustomProfitMargin() !== null ? `<span class="margin-data" data-client-hide style="font-size: 10px; font-weight: 700; color: var(--text-gold-dark); margin-left: 5px;">(${this.getActiveCustomProfitMargin()}% excl. Em)</span>` : ''}</div>
            <div class="specs-line specs-pl margin-data" style="margin-bottom:0;"><strong>P/L:</strong> ${plFormatted}</div>
          </div>
          <div class="product-actions" data-client-hide>
            ${normStatus === 'Sold'
              ? `<button type="button" class="btn btn-secondary btn-small btn-view-sold" title="View piece details">Details</button>`
              : `<button type="button" class="btn btn-secondary btn-small btn-edit" title="Edit details">Edit</button>
                 <button type="button" class="btn btn-danger btn-small btn-delete" title="Delete piece">Delete</button>`
            }
          </div>
        </div>
      </div>
    `;

    // Event Wire up - tap card (including image) to view details once
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, input, label, a, .catalog-select-label')) return;
      App.openJewelryDetailModal(item);
    });

    const editBtn = card.querySelector('.btn-edit');
    if (editBtn) {
      editBtn.addEventListener('click', () => {
        document.getElementById('jewelry-modal-title').textContent = "Edit Jewelry Piece";
        const canonicalItem = (DBManager.getItems() || []).find(i => i.id === item.id) || item;
        UI.loadItemIntoForm(canonicalItem);
        UI.openModal('modal-jewelry-item');
      });
    }

    const deleteBtn = card.querySelector('.btn-delete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', () => {
        this.handleDeleteItem(item);
      });
    }

    const viewSoldBtn = card.querySelector('.btn-view-sold');
    if (viewSoldBtn) {
      viewSoldBtn.addEventListener('click', () => {
        App.openJewelryDetailModal(item);
      });
    }

    const checkbox = card.querySelector('.catalog-item-select');
    if (checkbox) {
      checkbox.addEventListener('change', (e) => {
        if (e.target.checked) {
          this.selectedItemIds.add(item.id);
          card.classList.add('is-selected');
        } else {
          this.selectedItemIds.delete(item.id);
          card.classList.remove('is-selected');
        }
        this.updateBulkSelectionUI(filtered);
      });
    }

    return card;
  },

  async handleSaveJewelryPiece() {
    const name = document.getElementById('item-name').value.trim();
    const sku = document.getElementById('item-sku').value.trim();
    const category = document.getElementById('item-category').value;
    const description = document.getElementById('item-description').value.trim();
    const labourCost = Number(document.getElementById('item-labour').value || 0);
    const mfgDate = document.getElementById('item-mfg-date')?.value || new Date().toISOString().split('T')[0];

    // Read global gold rate and per-item mfg gold rate from the form field
    const globalGoldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const itemRateEl = document.getElementById('item-gold-rate-24kt');
    const mfgGoldRate24kt = (itemRateEl && Number(itemRateEl.value) > 0) ? Number(itemRateEl.value) : globalGoldRate;
    const goldRateAtAddition = mfgGoldRate24kt;

    if (!globalGoldRate && (!mfgGoldRate24kt || mfgGoldRate24kt <= 0)) {
      UI.showToast("Please set the 24KT Gold Rate in the Summary tab (or the global rate) before saving.", true);
      return;
    }

    const grossWeight = Number(document.getElementById('item-gross-weight')?.value || 0);
    const karat = Number(document.getElementById('item-karat')?.value || 18);
    const wastage = Number(document.getElementById('item-wastage')?.value || 0);

    if (!name || !sku || !category) {
      UI.showToast("Please fill all required fields (*) in the General tab.", true);
      return;
    }

    if (grossWeight <= 0) {
      UI.showToast("Please enter a valid Gross Weight for the jewelry piece in the General tab.", true);
      return;
    }

    // Check duplicate SKUs (only if new, or modified on existing)
    const isEdit = UI.activeItemState && UI.activeItemState.id;
    const allItems = DBManager.getItems();
    const duplicateItem = allItems.find(i => i.sku && i.sku.toLowerCase().trim() === sku.toLowerCase().trim() && (!isEdit || i.id !== UI.activeItemState.id));
    if (duplicateItem) {
      if (duplicateItem.status === 'Sold') {
        UI.showToast(`Cannot save piece: SKU "${sku}" was already SOLD to ${duplicateItem.soldTo || 'client'} on ${duplicateItem.soldDate || 'past date'} for ₹${Number(duplicateItem.soldPrice || 0).toLocaleString()} (Memo ${duplicateItem.issuedMemoNumber || 'Direct'}). Cannot duplicate sold inventory.`, true);
      } else if (duplicateItem.status === 'Issued') {
        UI.showToast(`Cannot save piece: SKU "${sku}" is currently OUT ON MEMO ${duplicateItem.issuedMemoNumber || ''} to ${duplicateItem.issuedTo || 'client'}.`, true);
      } else {
        UI.showToast(`The SKU code "${sku}" is already in use by active piece "${duplicateItem.name}".`, true);
      }
      return;
    }

    const liveExisting = isEdit ? (DBManager.getItem(UI.activeItemState.id) || UI.activeItemState) : null;
    const oldSku = liveExisting ? (liveExisting.sku || UI.activeItemState.sku || '') : '';
    const preservedStatus = isEdit ? (liveExisting.status || 'In Stock') : 'In Stock';

    // Assign S.No (or read custom user-specified S.No)
    const activeItems = allItems.filter(i => i.status !== 'Sold');
    const customSnoInput = document.getElementById('item-sno')?.value;
    let sno = (customSnoInput !== undefined && customSnoInput !== null && customSnoInput.trim() !== '') ? Number(customSnoInput) : null;
    if (preservedStatus === 'Sold') {
      sno = null;
    } else if (!sno || isNaN(sno) || sno <= 0) {
      if (isEdit) {
        sno = liveExisting.sno || UI.activeItemState.sno || this.getItemSno(liveExisting, activeItems);
      } else {
        const maxSno = activeItems.reduce((max, it) => Math.max(max, it.sno || 0), 0);
        sno = (maxSno > 0) ? maxSno + 1 : (activeItems.length + 1);
      }
    }

    // Reconstruct updated / new item (preserving full lifecycle state on edit)
    const savedItem = {
      id: isEdit ? UI.activeItemState.id : 'item_' + Date.now(),
      sno,
      name,
      sku,
      category,
      description,
      mfgDate,
      mfgGoldRate24kt,
      goldRateAtAddition,
      grossWeight,
      karat,
      wastage,
      image: UI.activeItemState.image || null,
      metals: [],
      stones: [],
      diamondsPolki: [],
      labourCost,
      profitPercentage: Number(document.getElementById('item-profit-pct').value || 40),
      emeraldDiscountPercentage: Number(document.getElementById('item-emerald-discount-pct')?.value !== '' && document.getElementById('item-emerald-discount-pct') ? document.getElementById('item-emerald-discount-pct').value : 50),
      commission: {
        value: Number(document.getElementById('item-commission').value || 0),
        isManual: UI.activeItemState.commission ? UI.activeItemState.commission.isManual : false
      },
      status: preservedStatus,
      createdAt: isEdit ? (liveExisting.createdAt || UI.activeItemState.createdAt) : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (isEdit && liveExisting) {
      const lifecycleFields = [
        'issuedTo', 'issuedBroker', 'issuedMemoNumber', 'activeMemoId',
        'soldPrice', 'soldDate', 'soldTo', 'soldBroker', 'activeSaleId',
        'reservation', 'mfgCostPrice', 'statusChangedAt', '_serverUpdateTime'
      ];
      for (const field of lifecycleFields) {
        if (liveExisting[field] !== undefined) {
          savedItem[field] = liveExisting[field];
        }
      }
    }

    // Gather components
    // Additional Metals
    const metalRows = document.querySelectorAll('.metal-part-entry-card');
    metalRows.forEach(row => {
      const partName = row.querySelector('.metal-part-name').value.trim() || 'Additional Part';
      const partKarat = Number(row.querySelector('.metal-part-karat').value);
      const weight = Number(row.querySelector('.metal-part-weight').value || 0);
      const wastageVal = row.querySelector('.metal-part-wastage')?.value;
      const partWastage = (wastageVal !== undefined && wastageVal !== null && wastageVal.trim() !== '') ? Number(wastageVal) : null;
      const directValStr = row.querySelector('.metal-part-direct-value')?.value;
      const directValue = (directValStr !== undefined && directValStr !== null && directValStr.trim() !== '') ? Number(directValStr) : null;

      savedItem.metals.push({
        name: partName,
        karat: partKarat || savedItem.karat || 18,
        weight,
        wastage: partWastage,
        directValue,
        totalValue: directValue
      });
    });

    // Stones & Diamonds
    const stoneRows = document.querySelectorAll('.stone-entry-card');
    stoneRows.forEach(row => {
      const customTypeInput = row.querySelector('.stone-custom-type');
      const type = customTypeInput ? (customTypeInput.value.trim() || 'Other Stone') : (row.getAttribute('data-stone-type') || 'Emerald');
      const shape = row.querySelector('.stone-shape').value.trim() || 'Mixed';
      const pieces = Number(row.querySelector('.stone-pieces').value || 0);
      const weight = Number(row.querySelector('.stone-weight').value || 0);
      const ratePerCarat = Number(row.querySelector('.stone-rate').value || 0);
      const totalValue = Number(row.querySelector('.stone-total-val').value || 0);

      const component = { type, shape, pieces, weight, ratePerCarat, totalValue };
      if (type.toLowerCase().includes('diamond') || type.toLowerCase().includes('polki')) {
        savedItem.diamondsPolki.push(component);
      } else {
        savedItem.stones.push(component);
      }
    });

    // Recalculate dynamic subtotals for logging
    const evaluation = Calc.evaluateItem(savedItem, globalGoldRate, mfgGoldRate24kt);
    savedItem.commission.value = evaluation.commissionValue; // Cache calculated commission in JSON

    try {
      // Ensure image is compressed before pushing to DB & saving vault
      if (savedItem.image) {
        savedItem.image = await UI.compressBase64Image(savedItem.image);
        if (typeof window !== 'undefined' && window.CloudSync && typeof window.CloudSync.uploadImage === 'function' && window.CloudSync.config.storageBucket) {
          try {
            const photoPath = `images/pieces/${savedItem.sku || savedItem.id}_${Date.now()}.jpg`;
            const uploadedUrl = await window.CloudSync.uploadImage(savedItem.image, photoPath);
            if (uploadedUrl) savedItem.image = uploadedUrl;
          } catch (_) {}
        }
      }

      if (isEdit) {
        // Deep Diff
        const changes = Logs.diffItem(UI.activeItemState, savedItem);
        const summary = Logs.buildSummary(changes, `Updated ${savedItem.name}`);

        DBManager.addLog("EDIT", savedItem.id, savedItem.name, summary, changes);
        UI.showToast("Jewelry details updated successfully!");
      } else {
        // Add
        DBManager.addLog("ADD", savedItem.id, savedItem.name, `Added new jewelry item: ${savedItem.name}`, []);
        UI.showToast("New jewelry piece added successfully!");
      }

      // Fast granular cloud patch + in-memory store + debounced flush
      await DBManager.saveItem('jewel_catalog_items', savedItem);

      // Propagate identity updates (SKU, name, category, image) to linked Memos and Sales
      if (isEdit) {
        const oldSkuNorm = String(oldSku || '').trim().toLowerCase();
        const newSkuNorm = String(savedItem.sku || '').trim().toLowerCase();
        const memos = DBManager.getJewelryMemos() || [];
        for (const memo of memos) {
          if (!memo || !Array.isArray(memo.items)) continue;
          let memoChanged = false;
          for (const mi of memo.items) {
            if (!mi) continue;
            const matchId = mi.itemId && String(mi.itemId) === String(savedItem.id);
            const matchSku = !mi.itemId && mi.sku && (String(mi.sku).trim().toLowerCase() === oldSkuNorm || String(mi.sku).trim().toLowerCase() === newSkuNorm);
            if (matchId || matchSku) {
              if (!mi.itemId) { mi.itemId = savedItem.id; memoChanged = true; }
              if (mi.sku !== savedItem.sku) { mi.sku = savedItem.sku; memoChanged = true; }
              if (mi.name !== savedItem.name) { mi.name = savedItem.name; memoChanged = true; }
              if (mi.category !== savedItem.category) { mi.category = savedItem.category; memoChanged = true; }
              const safeMemoImg = (typeof savedItem.image === 'string' && !savedItem.image.startsWith('data:'))
                ? savedItem.image
                : null;
              if (mi.image !== safeMemoImg && (safeMemoImg !== null || (typeof mi.image === 'string' && mi.image.startsWith('data:')))) {
                mi.image = safeMemoImg;
                memoChanged = true;
              }
            }
          }
          if (memoChanged) {
            await DBManager.saveItem('jewel_catalog_jewelry_memos', memo);
          }
        }

        const sales = DBManager.getJewelrySales() || [];
        for (const sale of sales) {
          if (!sale) continue;
          const matchId = sale.itemId && String(sale.itemId) === String(savedItem.id);
          const matchSku = !sale.itemId && sale.sku && (String(sale.sku).trim().toLowerCase() === oldSkuNorm || String(sale.sku).trim().toLowerCase() === newSkuNorm);
          if (matchId || matchSku) {
            let saleChanged = false;
            if (!sale.itemId) { sale.itemId = savedItem.id; saleChanged = true; }
            if (sale.sku !== savedItem.sku) { sale.sku = savedItem.sku; saleChanged = true; }
            if (sale.name !== savedItem.name) { sale.name = savedItem.name; saleChanged = true; }
            if (sale.category !== savedItem.category) { sale.category = savedItem.category; saleChanged = true; }
            if (sale.itemSnapshot && typeof sale.itemSnapshot === 'object') {
              sale.itemSnapshot.sku = savedItem.sku;
              sale.itemSnapshot.name = savedItem.name;
              sale.itemSnapshot.category = savedItem.category;
              if (savedItem.image) sale.itemSnapshot.image = savedItem.image;
              saleChanged = true;
            }
            if (saleChanged) {
              await DBManager.saveItem('jewel_catalog_jewelry_sales', sale);
            }
          }
        }
      }

      // Resequence jewelry serial numbers to ensure unbroken 1..N order
      DBManager.resequenceJewelrySno();

      UI.closeModal('modal-jewelry-item');
      UI.resetForm();
      App.refreshAllDisplays();
    } catch (err) {
      UI.showToast(err.message, true);
    }
  },

  async handleDeleteItem(item) {
    if (item.status === 'Issued' || item.status === 'On Memo') {
      UI.showToast(`Cannot delete "${item.name}" (SKU: ${item.sku}) because it is currently out on Memo (${item.issuedMemoNumber || 'active'}). Return or settle the piece on memo first.`, true);
      return;
    }
    const openMemoHoldingItem = (DBManager.getJewelryMemos() || []).find(m =>
      m && m.status !== 'closed' && (m.items || []).some(mi =>
        mi && mi.status === 'open' && (
          (mi.itemId && String(mi.itemId) === String(item.id)) ||
          (mi.sku && item.sku && String(mi.sku).trim().toLowerCase() === String(item.sku).trim().toLowerCase())
        )
      )
    );
    if (openMemoHoldingItem) {
      UI.showToast(`Cannot delete "${item.name}" (SKU: ${item.sku}) because it is currently open on Memo ${openMemoHoldingItem.memoNumber || 'active'}. Return or settle the memo first.`, true);
      return;
    }
    if (item.status === 'Sold' || DBManager.getSaleByItemId(item.id) || (item.sku && DBManager.getSaleBySku(item.sku))) {
      UI.showToast(`Cannot delete "${item.name}" (SKU: ${item.sku}) because it has a recorded sale. Return/reverse the sale in Sales Ledger first.`, true);
      return;
    }

    UI.confirm(
      `Are you absolutely sure you want to delete "${item.name}" (SKU: ${item.sku}) from stock?\n\nThis will permanently remove this piece from inventory. This action cannot be undone.`,
      async () => {
        // 1. Locate card element in DOM for smooth in-place removal
        const card = document.querySelector(`.product-card[data-id="${item.id}"]`) ||
                     document.querySelector(`.catalog-item-select[data-item-id="${item.id}"]`)?.closest('.product-card');

        try {
          // 2. Add smooth exit animation class to card (no screen refresh, zero scroll jump)
          if (card) {
            card.classList.add('item-deleting');
          }

          // 3. Database & storage deletion + resequencing in memory
          DBManager.addLog("DELETE", item.id, item.name, `Deleted jewelry item: ${item.name}`, []);
          await DBManager.deleteItem('jewel_catalog_items', item.id);
          DBManager.resequenceJewelrySno();

          // 4. Update in-memory collections without destroying the DOM
          if (Array.isArray(this.currentFilteredItems)) {
            this.currentFilteredItems = this.currentFilteredItems.filter(i => i.id !== item.id);
          }
          if (this.selectedItemIds) {
            this.selectedItemIds.delete(item.id);
          }
          this._lastGridFingerprint = '';

          // 5. Remove card element from DOM after exit animation completes
          if (card) {
            setTimeout(() => {
              if (card && card.parentNode) {
                card.remove();
              }
              const gridContainer = document.getElementById('catalog-grid');
              const emptyState = document.getElementById('catalog-empty-state');
              if (gridContainer && (!gridContainer.querySelector('.product-card') || (this.currentFilteredItems && this.currentFilteredItems.length === 0))) {
                gridContainer.classList.add('hidden');
                if (emptyState) emptyState.classList.remove('hidden');
              }
              // Refresh S.No badges in place on remaining cards so serial numbers stay contiguous without scroll jump
              if (gridContainer) {
                const liveItems = DBManager.getItems() || [];
                const snoLookup = new Map(liveItems.map(it => [String(it.id), it.sno]));
                gridContainer.querySelectorAll('.product-card[data-id]').forEach(c => {
                  const newSno = snoLookup.get(String(c.getAttribute('data-id')));
                  const badge = c.querySelector('.product-sno-badge');
                  if (badge && newSno) {
                    badge.textContent = `S.No: ${newSno}`;
                    badge.title = `Serial Number #${newSno}`;
                  }
                });
              }
              this.updateBulkSelectionUI(this.currentFilteredItems || []);
            }, 280);
          } else {
            this.renderCatalogGrid(true);
          }

          // 6. Update dashboard counts and valuation metrics in background
          this.renderDashboard();

          // 7. High-contrast feedback toast
          UI.showToast(`"${item.name || item.sku}" deleted from stock.`);
        } catch (err) {
          if (card) card.classList.remove('item-deleting');
          UI.showToast(err.message, true);
        }
      },
      {
        title: 'Delete Jewelry Piece',
        confirmText: 'Delete'
      }
    );
  },

  // ==================== PRINT FUNCTIONALITY ====================

  activePdfDocument: null,

  initPrint() {
    const btnPrint = document.getElementById('btn-print-jewelry-catalog');
    if (btnPrint) {
      btnPrint.addEventListener('click', () => this.openPrintModal());
    }

    const closeTriggers = document.querySelectorAll('.modal-close-trigger-print-jewelry-catalog');
    closeTriggers.forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-print-jewelry-catalog'));
    });

    const statusSel = document.getElementById('jewelry-print-select-status');
    if (statusSel) {
      statusSel.addEventListener('change', () => {
        // When user switches status filter, re-sync printSelectedItemIds to default for that status
        this.resetPrintSelectionsForStatus(statusSel.value);
        this.populatePrintItemsChecklist();
      });
    }

    const catSel = document.getElementById('jewelry-print-select-category');
    if (catSel) {
      catSel.addEventListener('change', () => this.populatePrintItemsChecklist());
    }

    const karatSel = document.getElementById('jewelry-print-select-karat');
    if (karatSel) {
      karatSel.addEventListener('change', () => this.populatePrintItemsChecklist());
    }

    const searchInput = document.getElementById('jewelry-print-search-text');
    if (searchInput) {
      const debouncedPrintFilter = (window.UI && typeof UI.debounce === 'function')
        ? UI.debounce(() => this.populatePrintItemsChecklist(), 180)
        : () => this.populatePrintItemsChecklist();
      searchInput.addEventListener('input', debouncedPrintFilter);
    }

    const btnAll = document.getElementById('btn-jewelry-print-select-all');
    if (btnAll) {
      btnAll.addEventListener('click', () => this.toggleAllPrintItems());
    }

    const btnAllGlobal = document.getElementById('btn-jewelry-print-select-all-global');
    if (btnAllGlobal) {
      btnAllGlobal.addEventListener('click', () => this.toggleAllPrintItemsGlobal());
    }

    const btnExcelMain = document.getElementById('btn-export-excel-jewelry-catalog');
    if (btnExcelMain) {
      btnExcelMain.addEventListener('click', () => this.openPrintModal());
    }

    const btnSubmit = document.getElementById('btn-submit-print-jewelry-catalog');
    if (btnSubmit) {
      btnSubmit.addEventListener('click', () => this.printFromSelection());
    }

    const btnExcelSubmit = document.getElementById('btn-submit-export-excel-jewelry-catalog');
    if (btnExcelSubmit) {
      btnExcelSubmit.addEventListener('click', () => this.exportFromSelection());
    }

    // Export Format Toggle (PDF Report vs Excel Workbook — shows Divisor ONLY in Excel mode & 1 submit button)
    const btnFmtPdf = document.getElementById('btn-export-format-pdf');
    const btnFmtExcel = document.getElementById('btn-export-format-excel');
    const excelDivisorRow = document.getElementById('jewelry-export-excel-divisor-row');
    const setExportFormat = (fmt) => {
      const isExcel = fmt === 'excel';
      if (btnFmtPdf) {
        btnFmtPdf.classList.toggle('active', !isExcel);
        btnFmtPdf.setAttribute('aria-selected', String(!isExcel));
      }
      if (btnFmtExcel) {
        btnFmtExcel.classList.toggle('active', isExcel);
        btnFmtExcel.setAttribute('aria-selected', String(isExcel));
      }
      if (excelDivisorRow) excelDivisorRow.classList.toggle('hidden', !isExcel);
      if (btnSubmit) btnSubmit.classList.toggle('hidden', isExcel);
      if (btnExcelSubmit) btnExcelSubmit.classList.toggle('hidden', !isExcel);
    };
    if (btnFmtPdf) btnFmtPdf.addEventListener('click', () => setExportFormat('pdf'));
    if (btnFmtExcel) btnFmtExcel.addEventListener('click', () => setExportFormat('excel'));
    this._setExportFormat = setExportFormat;

    const multSelect = document.getElementById('jewelry-export-price-multiplier');
    const multCustom = document.getElementById('jewelry-export-price-multiplier-custom');
    if (multSelect && multCustom) {
      multSelect.addEventListener('change', () => {
        if (multSelect.value === 'custom') {
          multCustom.style.display = 'inline-block';
          multCustom.value = '1.0';
          multCustom.focus();
        } else {
          multCustom.style.display = 'none';
        }
        this.updatePrintMultiplierInfo();
        this.populatePrintItemsChecklist();
      });
      multCustom.addEventListener('input', () => {
        this.updatePrintMultiplierInfo();
        this.populatePrintItemsChecklist();
      });
    }

    const customProfitCb = document.getElementById('jewelry-export-apply-custom-profit');
    const customProfitInp = document.getElementById('jewelry-export-custom-profit-pct');
    if (customProfitCb && customProfitInp) {
      const syncExportProfitState = () => {
        const enabled = customProfitCb.checked;
        customProfitInp.disabled = !enabled;
        customProfitInp.style.opacity = enabled ? '1' : '0.6';
        customProfitInp.style.borderColor = enabled ? 'var(--text-gold-dark)' : 'var(--border-light)';
        this.updatePrintMultiplierInfo();
        this.populatePrintItemsChecklist();
      };
      customProfitCb.addEventListener('change', () => {
        syncExportProfitState();
        if (customProfitCb.checked) {
          customProfitInp.focus();
          customProfitInp.select();
        }
      });
      customProfitInp.addEventListener('input', () => {
        this.updatePrintMultiplierInfo();
        this.populatePrintItemsChecklist();
      });
      customProfitInp.addEventListener('change', () => {
        this.updatePrintMultiplierInfo();
        this.populatePrintItemsChecklist();
      });
    }

    const divisorInput = document.getElementById('jewelry-export-price-divisor');
    const divisorResetBtn = document.getElementById('btn-reset-jewelry-export-divisor');
    if (divisorInput) {
      divisorInput.addEventListener('input', () => this.updatePrintMultiplierInfo());
      divisorInput.addEventListener('change', () => this.updatePrintMultiplierInfo());
    }
    if (divisorResetBtn && divisorInput) {
      divisorResetBtn.addEventListener('click', () => {
        divisorInput.value = '1';
        this.updatePrintMultiplierInfo();
      });
    }
  },

  getPrintCustomProfitMargin() {
    const cb = document.getElementById('jewelry-export-apply-custom-profit');
    const inp = document.getElementById('jewelry-export-custom-profit-pct');
    if (!cb || !cb.checked || !inp) return null;
    const raw = String(inp.value ?? '').trim();
    if (raw === '') return null;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) return null;
    return val;
  },

  getPrintPriceDivisor({ validate = false } = {}) {
    const inp = document.getElementById('jewelry-export-price-divisor');
    if (!inp) return 1;
    const raw = String(inp.value ?? '').trim();
    if (raw === '') return 1;
    const val = Number(raw);
    if (!Number.isFinite(val) || val <= 0) {
      return validate ? null : 1;
    }
    return val;
  },

  updatePrintMultiplierInfo() {
    const multiplier = this.getPrintMultiplier();
    const customProfitPct = this.getPrintCustomProfitMargin();
    const divisorInput = document.getElementById('jewelry-export-price-divisor');
    const divisorPreview = document.getElementById('jewelry-export-divisor-preview');
    const divisorResetBtn = document.getElementById('btn-reset-jewelry-export-divisor');

    if (divisorPreview && divisorInput) {
      const rawDiv = String(divisorInput.value ?? '').trim();
      const parsedDiv = rawDiv === '' ? 1 : Number(rawDiv);
      if (!Number.isFinite(parsedDiv) || parsedDiv <= 0) {
        divisorPreview.textContent = 'Invalid divisor (must be > 0)';
        divisorPreview.style.color = '#ef4444';
        divisorPreview.style.borderColor = '#ef4444';
        if (divisorResetBtn) divisorResetBtn.style.display = 'inline-block';
      } else if (parsedDiv === 1) {
        divisorPreview.textContent = '1 (Actual Prices)';
        divisorPreview.style.color = 'var(--text-muted)';
        divisorPreview.style.borderColor = 'var(--border-light)';
        if (divisorResetBtn) divisorResetBtn.style.display = 'none';
      } else {
        const sampleCoded = Number((150000 / parsedDiv).toFixed(2));
        divisorPreview.textContent = `÷ ${parsedDiv} (e.g. ₹1,50,000 → ${sampleCoded.toLocaleString('en-IN')})`;
        divisorPreview.style.color = 'var(--text-gold)';
        divisorPreview.style.borderColor = 'rgba(212, 175, 55, 0.45)';
        if (divisorResetBtn) divisorResetBtn.style.display = 'inline-block';
      }
    }

    const targetEl = document.getElementById('jewelry-export-multiplier-target-text');
    const effectEl = document.getElementById('jewelry-export-multiplier-effect-text');
    if (!targetEl) return;

    const profitSuffix = customProfitPct !== null
      ? ` • Custom ${customProfitPct}% Profit (Excl. Emeralds)`
      : '';
    const divisorVal = this.getPrintPriceDivisor();
    const divisorSuffix = divisorVal !== 1 ? ` • Excel Coded ÷ ${divisorVal}` : '';

    if (multiplier === 1.0) {
      targetEl.textContent = `Base Selling Price (1.0x)${profitSuffix}${divisorSuffix}`;
      if (effectEl) {
        effectEl.textContent = customProfitPct !== null
          ? 'Emeralds kept at 1.0x without profit markup; database items remain strictly unchanged'
          : 'Cost prices (Mfg & Market Cost) remain strictly unaffected';
      }
    } else if (multiplier > 1.0) {
      const markupPct = Math.round((multiplier - 1.0) * 100);
      targetEl.textContent = `Applied on Base SP: ${multiplier.toFixed(2)}x (+${markupPct}% markup)${profitSuffix}${divisorSuffix}`;
      if (effectEl) effectEl.textContent = 'Multiplies Selling Price only; Cost prices remain strictly unaffected';
    } else {
      const discountPct = Math.round((1.0 - multiplier) * 100);
      targetEl.textContent = `Applied on Base SP: ${multiplier.toFixed(2)}x (-${discountPct}% discount)${profitSuffix}${divisorSuffix}`;
      if (effectEl) effectEl.textContent = 'Discounts Selling Price only; Cost prices remain strictly unaffected';
    }
  },

  getPrintMultiplier() {
    const multSelect = document.getElementById('jewelry-export-price-multiplier');
    const multCustom = document.getElementById('jewelry-export-price-multiplier-custom');
    let multiplier = 1.0;
    if (multSelect) {
      if (multSelect.value === 'custom') {
        multiplier = parseFloat(multCustom?.value) || 1.0;
      } else {
        multiplier = parseFloat(multSelect.value) || 1.0;
      }
    }
    if (isNaN(multiplier) || multiplier <= 0) multiplier = 1.0;
    return multiplier;
  },

  applyMultiplierToItems(items, goldRate, multiplier = 1.0, customProfitPct = null) {
    const rate = Number(goldRate || 0);
    const hasCustomProfit = customProfitPct !== null &&
      customProfitPct !== undefined &&
      customProfitPct !== '' &&
      Number.isFinite(Number(customProfitPct)) &&
      Number(customProfitPct) >= 0;
    const evalOptions = hasCustomProfit ? { profitPercentage: Number(customProfitPct) } : undefined;

    return items.map(item => {
      // Evaluate item with authentic unmultiplied gold rate and real component costs (unified via Pricing service)
      const evaluation = Calc.evaluateItem(item, rate, undefined, evalOptions);
      const defaultEvaluation = hasCustomProfit ? Calc.evaluateItem(item, rate) : evaluation;
      const standardSellingPrice = (typeof window !== 'undefined' && window.Pricing)
        ? window.Pricing.getSellingPrice(item, { goldRate: rate })
        : Number(defaultEvaluation.sellingPrice || defaultEvaluation.marketCostPrice || item.sellingPrice || 0);
      const baseSellingPrice = hasCustomProfit
        ? Number(evaluation.sellingPrice || 0)
        : standardSellingPrice;
      const multipliedSellingPrice = Number((baseSellingPrice * multiplier).toFixed(2));

      return {
        ...item,
        evaluation: {
          ...evaluation,
          standardSellingPrice: standardSellingPrice,
          baseSellingPrice: baseSellingPrice,
          multipliedSellingPrice: multipliedSellingPrice,
          sellingPrice: multipliedSellingPrice,
          unitSellingPrice: multipliedSellingPrice,
          customProfitApplied: hasCustomProfit,
          effectiveProfitPercentage: evaluation.profitPercentage,
          // Cost prices remain strictly original and unmultiplied
          marketCostPrice: evaluation.marketCostPrice,
          homeCostPrice: evaluation.homeCostPrice
        }
      };
    });
  },

  getStatusScopedPrintItems(statusOverride = null) {
    const selectedStatus = statusOverride !== null
      ? statusOverride
      : ((document.getElementById('jewelry-print-select-status') || {}).value || 'active');
    const allItems = this.getAllCatalogItems();
    return allItems.filter(item => {
      const norm = this.normalizeItemStatus(item.status);
      if ((selectedStatus === 'active' || !selectedStatus) && norm === 'Sold') return false;
      if (selectedStatus === 'In Stock' && norm !== 'In Stock') return false;
      if (selectedStatus === 'Issued' && norm !== 'Issued') return false;
      if (selectedStatus === 'Sold' && norm !== 'Sold') return false;
      return true;
    });
  },

  getFilteredPrintItems() {
    const statusItems = this.getStatusScopedPrintItems();
    const selectedCategory = (document.getElementById('jewelry-print-select-category') || {}).value || '';
    const selectedKarat = (document.getElementById('jewelry-print-select-karat') || {}).value || '';
    const searchText = (document.getElementById('jewelry-print-search-text')?.value || '').toLowerCase().trim();
    const allItems = this.getAllCatalogItems();

    return statusItems.filter(item => {
      const matchesCat = this.itemMatchesCategory(item.category, selectedCategory);
      const matchesKarat = this.itemMatchesKarat(item, selectedKarat);
      const matchesSearch = !searchText || (
        (item.name || '').toLowerCase().includes(searchText) ||
        (item.sku || '').toLowerCase().includes(searchText) ||
        (item.category || '').toLowerCase().includes(searchText) ||
        String(item.sno || this.getItemSno(item, allItems)).includes(searchText)
      );
      return matchesCat && matchesKarat && matchesSearch;
    });
  },

  updatePrintSelectedCountBadge() {
    const badge = document.getElementById('jewelry-print-selected-badge');
    const visibleItems = this.getFilteredPrintItems();
    const visibleIds = new Set(visibleItems.map(i => i.id));
    const selSet = this.printSelectedItemIds || new Set();
    let visibleSelected = 0;
    let hiddenSelected = 0;
    selSet.forEach(id => {
      if (visibleIds.has(id)) visibleSelected++;
      else hiddenSelected++;
    });
    if (badge) {
      badge.textContent = hiddenSelected > 0
        ? `${visibleSelected} visible selected (${hiddenSelected} hidden by filter)`
        : `${visibleSelected} selected`;
    }
    const statusItems = this.getStatusScopedPrintItems();
    const statusSelectedCount = statusItems.filter(i => selSet.has(i.id)).length;
    const btnAllGlobal = document.getElementById('btn-jewelry-print-select-all-global');
    if (btnAllGlobal) {
      const allSelected = statusItems.length > 0 && statusSelectedCount >= statusItems.length;
      btnAllGlobal.textContent = allSelected ? 'Clear All' : 'Select All';
    }
  },

  resetPrintSelectionsForStatus(status = 'active') {
    this.printSelectedItemIds = new Set();
    const allItems = this.getAllCatalogItems();
    allItems.forEach(item => {
      if (status === 'Sold') {
        if (item.status === 'Sold') this.printSelectedItemIds.add(item.id);
      } else if (status === 'In Stock') {
        if (item.status === 'In Stock' || !item.status) this.printSelectedItemIds.add(item.id);
      } else if (status === 'Issued') {
        if (item.status === 'Issued' || item.status === 'On Memo') this.printSelectedItemIds.add(item.id);
      } else if (status === 'all') {
        this.printSelectedItemIds.add(item.id);
      } else {
        // 'active': exclude sold
        if (item.status !== 'Sold') this.printSelectedItemIds.add(item.id);
      }
    });
  },

  openPrintModal() {
    const searchInput = document.getElementById('jewelry-print-search-text');
    if (searchInput) searchInput.value = '';
    const statusSel = document.getElementById('jewelry-print-select-status');
    if (statusSel) {
      // Default to active unsold stock so client reports never include sold items by default.
      // If user had a specific filter on main catalog ('In Stock' or 'Issued'), carry it over.
      const activeMainStatus = document.getElementById('filter-jewelry-status')?.value;
      if (activeMainStatus === 'In Stock' || activeMainStatus === 'Issued') {
        statusSel.value = activeMainStatus;
      } else {
        statusSel.value = 'active';
      }
    }
    const catSel = document.getElementById('jewelry-print-select-category');
    if (catSel) catSel.value = '';
    const karatSel = document.getElementById('jewelry-print-select-karat');
    if (karatSel) karatSel.value = '';
    const multSelect = document.getElementById('jewelry-export-price-multiplier');
    if (multSelect) multSelect.value = '1.0';
    const multCustom = document.getElementById('jewelry-export-price-multiplier-custom');
    if (multCustom) {
      multCustom.style.display = 'none';
      multCustom.value = '1.0';
    }

    // Inherit active Catalog screen Custom Profit % (Excl. Emeralds) if enabled, otherwise default off
    const activeCatalogProfit = this.getActiveCustomProfitMargin();
    const exportProfitCb = document.getElementById('jewelry-export-apply-custom-profit');
    const exportProfitInp = document.getElementById('jewelry-export-custom-profit-pct');
    if (exportProfitCb && exportProfitInp) {
      const shouldEnable = activeCatalogProfit !== null;
      exportProfitCb.checked = shouldEnable;
      exportProfitInp.value = shouldEnable ? Number(activeCatalogProfit).toFixed(1) : '40.0';
      exportProfitInp.disabled = !shouldEnable;
      exportProfitInp.style.opacity = shouldEnable ? '1' : '0.6';
      exportProfitInp.style.borderColor = shouldEnable ? 'var(--text-gold-dark)' : 'var(--border-light)';
    }

    const divisorInput = document.getElementById('jewelry-export-price-divisor');
    if (divisorInput) divisorInput.value = '1';

    this.updatePrintMultiplierInfo();

    // Initialize persistent printSelectedItemIds
    this.printSelectedItemIds = new Set();
    const allItems = this.getAllCatalogItems();
    const currentStatus = statusSel ? statusSel.value : 'active';
    const hasMainPreselection = this.selectedItemIds && this.selectedItemIds.size > 0;

    if (hasMainPreselection) {
      allItems.forEach(item => {
        if (this.selectedItemIds.has(item.id)) {
          if (currentStatus === 'Sold' || item.status !== 'Sold') {
            this.printSelectedItemIds.add(item.id);
          }
        }
      });
    } else {
      this.resetPrintSelectionsForStatus(currentStatus);
    }

    this.populatePrintCategoryFilter();
    this.populatePrintKaratFilter();
    this.populatePrintItemsChecklist();
    UI.openModal('modal-print-jewelry-catalog');
  },

  populatePrintCategoryFilter() {
    const catSel = document.getElementById('jewelry-print-select-category');
    if (!catSel) return;

    const currentVal = catSel.value;
    const allItems = this.getAllCatalogItems();
    const standardCategories = ['Ring', 'Necklace', 'Earrings', 'Bracelet', 'Pendant', 'Other'];
    const dynamicCategories = new Set(standardCategories);

    allItems.forEach(item => {
      if (item.category && typeof item.category === 'string' && item.category.trim()) {
        dynamicCategories.add(item.category.trim());
      }
    });

    let html = '<option value="">All Categories</option>';
    dynamicCategories.forEach(cat => {
      const label = cat === 'Ring' ? 'Rings' :
                    cat === 'Necklace' ? 'Necklaces' :
                    cat === 'Earrings' ? 'Earrings' :
                    cat === 'Bracelet' ? 'Bracelets' :
                    cat === 'Pendant' ? 'Pendants' :
                    cat === 'Other' ? 'Others' : cat;
      html += `<option value="${UI.escapeHtml(cat)}">${UI.escapeHtml(label)}</option>`;
    });

    catSel.innerHTML = html;
    if (currentVal && dynamicCategories.has(currentVal)) {
      catSel.value = currentVal;
    }
  },

  populatePrintKaratFilter() {
    const karatSel = document.getElementById('jewelry-print-select-karat');
    if (!karatSel) return;

    const currentVal = karatSel.value;
    const allItems = this.getAllCatalogItems();
    const karats = new Set();
    allItems.forEach(item => {
      const itemKarats = this.extractItemKarats(item);
      itemKarats.forEach(kt => karats.add(kt));
    });

    const sorted = Array.from(karats).sort((a, b) => b - a);
    let html = '<option value="">All Karats</option>';
    sorted.forEach(kt => {
      html += `<option value="${kt}">${kt}KT Gold</option>`;
    });
    karatSel.innerHTML = html;
    if (currentVal && karats.has(Number(currentVal))) {
      karatSel.value = currentVal;
    }
  },

  populatePrintItemsChecklist() {
    const container = document.getElementById('jewelry-print-items-container');
    if (!container) return;
    container.innerHTML = '';

    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const multiplier = this.getPrintMultiplier();
    const customProfitPct = this.getPrintCustomProfitMargin();
    const allItems = this.getAllCatalogItems();

    const filtered = this.getFilteredPrintItems();

    // Sort by S.No ascending
    filtered.sort((a, b) => {
      const snoA = a.sno || this.getItemSno(a, allItems);
      const snoB = b.sno || this.getItemSno(b, allItems);
      return snoA - snoB;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div style="font-size:12px; color:var(--text-muted); padding: 12px; text-align: center;">No items found for these criteria.</div>';
      this.updatePrintSelectedCountBadge();
      return;
    }

    filtered.forEach((item) => {
      const serialNumber = item.sno || this.getItemSno(item, allItems);
      const evaluatedItem = this.applyMultiplierToItems([item], goldRate, multiplier, customProfitPct)[0];
      const evaluation = evaluatedItem.evaluation;

      const normStatus = this.normalizeItemStatus(item.status);
      let statusClass = 'stock';
      let statusLabel = 'In Stock';
      if (normStatus === 'Issued') {
        statusClass = 'issued';
        statusLabel = 'On Memo';
      } else if (normStatus === 'Sold') {
        statusClass = 'sold';
        statusLabel = 'Sold';
      }

      // Checkbox state read from persistent Set
      const isChecked = this.printSelectedItemIds ? this.printSelectedItemIds.has(item.id) : false;

      const baseSellingPrice = evaluation.baseSellingPrice !== undefined
        ? evaluation.baseSellingPrice
        : Number(evaluation.sellingPrice || evaluation.marketCostPrice || item.sellingPrice || 0);
      const finalPrice = Math.round(evaluation.sellingPrice || (baseSellingPrice * multiplier));

      let priceHtml = '';
      if (customProfitPct !== null && multiplier !== 1.0) {
        priceHtml = `
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
            <span class="jewelry-print-val-tag" style="color: var(--text-gold); font-weight: 700;" title="Custom Profit + Multiplied Selling Price">₹${finalPrice.toLocaleString('en-IN')}</span>
            <span style="font-size: 10px; color: var(--text-muted); white-space: nowrap;">
              Custom ${customProfitPct}% SP (₹${Math.round(baseSellingPrice).toLocaleString('en-IN')}) × ${multiplier.toFixed(2)}x
            </span>
          </div>
        `;
      } else if (customProfitPct !== null) {
        priceHtml = `
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
            <span class="jewelry-print-val-tag" style="color: var(--text-gold); font-weight: 700;" title="Custom Profit Selling Price (Emeralds Excluded)">₹${finalPrice.toLocaleString('en-IN')}</span>
            <span style="font-size: 10px; color: var(--text-muted); white-space: nowrap;">
              Custom ${customProfitPct}% Profit (Excl. Emeralds)
            </span>
          </div>
        `;
      } else if (multiplier !== 1.0) {
        priceHtml = `
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
            <span class="jewelry-print-val-tag" style="color: var(--text-gold); font-weight: 700;" title="Multiplied Selling Price">₹${finalPrice.toLocaleString('en-IN')}</span>
            <span style="font-size: 10px; color: var(--text-muted); white-space: nowrap;">
              Applied on Base SP: <span style="text-decoration: line-through; opacity: 0.75;">₹${Math.round(baseSellingPrice).toLocaleString('en-IN')}</span> × ${multiplier.toFixed(2)}x
            </span>
          </div>
        `;
      } else {
        priceHtml = `
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
            <span class="jewelry-print-val-tag" title="Standard Base Selling Price">₹${finalPrice.toLocaleString('en-IN')}</span>
            <span style="font-size: 10px; color: var(--text-muted); white-space: nowrap;">
              Base Selling Price (1.0x)
            </span>
          </div>
        `;
      }

      const row = document.createElement('label');
      row.className = 'jewelry-print-item-row';
      row.innerHTML = `
        <div class="jewelry-print-item-left">
          <input type="checkbox" class="jewelry-print-item-checkbox" value="${item.id}" ${isChecked ? 'checked' : ''}>
          <div class="jewelry-print-item-info">
            <div class="jewelry-print-item-meta-row">
              <span class="jewelry-print-sno-badge">S.No: ${serialNumber}</span>
              <span class="jewelry-print-sku-tag">${UI.escapeHtml(item.sku || '')}</span>
              <span class="jewelry-print-cat-badge">${UI.escapeHtml(item.category || '—')}</span>
              <span class="jewelry-print-status-badge ${statusClass}">${statusLabel}</span>
            </div>
            <div class="jewelry-print-item-title-row">
              <span class="jewelry-print-item-name" title="${UI.escapeHtml(item.name || 'Unnamed Piece')}">${UI.escapeHtml(item.name || 'Unnamed Piece')}</span>
            </div>
          </div>
        </div>
        <div class="jewelry-print-item-right">
          ${priceHtml}
        </div>
      `;

      const cb = row.querySelector('.jewelry-print-item-checkbox');
      cb.addEventListener('change', (e) => {
        if (!this.printSelectedItemIds) this.printSelectedItemIds = new Set();
        if (e.target.checked) {
          this.printSelectedItemIds.add(item.id);
        } else {
          this.printSelectedItemIds.delete(item.id);
        }
        this.updatePrintSelectedCountBadge();
      });

      container.appendChild(row);
    });

    this.updatePrintSelectedCountBadge();
  },

  toggleAllPrintItems() {
    if (!this.printSelectedItemIds) this.printSelectedItemIds = new Set();
    const checkBoxes = Array.from(document.querySelectorAll('.jewelry-print-item-checkbox'));
    const allChecked = checkBoxes.length > 0 && checkBoxes.every(cb => cb.checked);
    checkBoxes.forEach(cb => {
      cb.checked = !allChecked;
      if (!allChecked) {
        this.printSelectedItemIds.add(cb.value);
      } else {
        this.printSelectedItemIds.delete(cb.value);
      }
    });
    this.updatePrintSelectedCountBadge();
  },

  toggleAllPrintItemsGlobal() {
    if (!this.printSelectedItemIds) this.printSelectedItemIds = new Set();
    const statusItems = this.getStatusScopedPrintItems();
    const selectedInStatus = statusItems.filter(i => this.printSelectedItemIds.has(i.id)).length;
    const allSelected = statusItems.length > 0 && selectedInStatus >= statusItems.length;
    if (allSelected) {
      this.printSelectedItemIds.clear();
    } else {
      this.printSelectedItemIds.clear();
      statusItems.forEach(item => this.printSelectedItemIds.add(item.id));
    }
    this.populatePrintItemsChecklist();
  },

  async printFromSelection() {
    if (!this.printSelectedItemIds || this.printSelectedItemIds.size === 0) {
      UI.showToast("Please select at least one jewelry piece to print.", true);
      return;
    }

    const multiplier = this.getPrintMultiplier();
    const customProfitPct = this.getPrintCustomProfitMargin();
    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    // Strictly export intersection of selected items and currently visible filtered items
    const visibleItems = this.getFilteredPrintItems();
    const selectedItems = visibleItems.filter(item => this.printSelectedItemIds.has(item.id));

    if (selectedItems.length === 0) {
      UI.showToast("No selected items are visible under the current filters.", true);
      return;
    }

    const filtered = this.applyMultiplierToItems(selectedItems, goldRate, multiplier, customProfitPct);

    UI.showToast("Generating PDF catalog report...", false);
    const doc = await this.generatePDF(filtered, goldRate, multiplier);
    this.activePdfDocument = doc;
    this.activePdfMultiplier = multiplier;
    // Clear emerald's active PDF so the shared save button picks this one
    if (window.EmeraldController) window.EmeraldController.activePdfDocument = null;

    const iframe = document.getElementById('print-preview-iframe');
    if (iframe) {
      iframe.src = doc.output('datauristring');
    }
    UI.closeModal('modal-print-jewelry-catalog');
    UI.openModal('modal-print-preview');
  },

  async generatePDF(filtered, goldRate, multiplier = 1.0) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const allDbItems = this.getAllCatalogItems();

    const totalItems = filtered.length;
    const marginL = 12;
    const marginR = 198;
    const contentWidth = marginR - marginL; // 186mm

    // Preload & prepare item photos in parallel
    const imageMap = new Map();
    try {
      const loadPromises = filtered.map(async (item) => {
        if (item.image) {
          try {
            const prep = await this.prepareImageForPdf(item.image);
            if (prep && prep.data) {
              imageMap.set(item.id, prep);
            }
          } catch (_) {}
        }
      });
      await Promise.all(loadPromises);
    } catch (e) {
      console.warn("Catalog PDF image preloading error:", e);
    }

    // Draw header on a page
    const drawPageHeader = (pageNum) => {
      if (pageNum === 1) {
        // Page 1 Luxury Header (Height = 28mm)
        doc.setFillColor(24, 28, 36);
        doc.rect(0, 0, 210, 28, 'F');

        // Gold top & bottom accent lines
        doc.setFillColor(212, 175, 55);
        doc.rect(0, 0, 210, 1.2, 'F');
        doc.rect(0, 27.2, 210, 0.8, 'F');

        // Brand title
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(212, 175, 55);
        doc.text("JEWEL VAULT", marginL, 11);

        // Document subtitle
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(255, 255, 255);
        const docSubTitle = "JEWELRY INVENTORY & CATALOG REPORT";
        doc.text(docSubTitle, marginL, 17.5);

        // Metadata line
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(190, 195, 205);
        const dateStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) +
          ' ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        doc.text(`Generated: ${dateStr}`, marginL, 23.5);

        // Right-side total pieces & multiplier badge
        doc.setFillColor(255, 255, 255, 0.1);
        doc.setDrawColor(212, 175, 55);
        doc.setLineWidth(0.3);
        doc.roundedRect(154, 7, 44, 14, 1.5, 1.5, 'FD');
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.5);
        doc.setTextColor(212, 175, 55);
        doc.text("TOTAL PIECES", 176, 12, { align: 'center' });

        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(255, 255, 255);
        doc.text(`${totalItems} ${totalItems === 1 ? 'Piece' : 'Pieces'}`, 176, 18, { align: 'center' });

        return 34;
      } else {
        // Page 2+ Compact Header (Height = 15mm)
        doc.setFillColor(24, 28, 36);
        doc.rect(0, 0, 210, 15, 'F');

        doc.setFillColor(212, 175, 55);
        doc.rect(0, 0, 210, 1, 'F');
        doc.rect(0, 14.4, 210, 0.6, 'F');

        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(212, 175, 55);
        doc.text("JEWEL VAULT  \u2022  JEWELRY STOCK REPORT", marginL, 10);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(190, 195, 205);
        doc.text(`Total: ${totalItems} Pieces`, marginR, 10, { align: 'right' });

        return 20;
      }
    };

    // Draw table column headers
    const drawTableHeader = (startY) => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.3);
      doc.rect(marginL, startY, contentWidth, 7, 'FD');

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);

      doc.text("#", 16, startY + 4.8, { align: 'center' });
      doc.text("PHOTO", 28, startY + 4.8, { align: 'center' });
      doc.text("SKU", 37, startY + 4.8);
      doc.text("ITEM & CATEGORY", 58, startY + 4.8);
      doc.text("METAL SPECS", 101, startY + 4.8);
      doc.text("STONES / DIAMONDS", 128, startY + 4.8);
      doc.text("GROSS WT", 174, startY + 4.8, { align: 'right' });
      doc.text("PRICE (INR)", 197, startY + 4.8, { align: 'right' });

      return startY + 7;
    };

    // Group items by category (track Selling Price)
    const groups = {};
    let grandTotalSellingPrice = 0;
    let grandTotalGrossWt = 0;
    let grandTotalNetMetalWt = 0;

    filtered.forEach(item => {
      const catName = item.category || 'Other';
      if (!groups[catName]) groups[catName] = { items: [], totalSelling: 0, totalGrossWt: 0 };
      groups[catName].items.push(item);

      const evalData = item.evaluation || Calc.evaluateItem(item, goldRate);
      const itemPrice = evalData.multipliedSellingPrice !== undefined
        ? Number(evalData.multipliedSellingPrice)
        : Number(((evalData.sellingPrice || evalData.marketCostPrice || item.sellingPrice || 0) * multiplier).toFixed(2));

      groups[catName].totalSelling += itemPrice;
      groups[catName].totalGrossWt += (evalData.totalGrossWeight || item.grossWeight || 0);
      grandTotalSellingPrice += itemPrice;
      grandTotalGrossWt += (evalData.totalGrossWeight || item.grossWeight || 0);
      grandTotalNetMetalWt += (evalData.totalNetMetalWeight || 0);
    });

    let currentPage = 1;
    let y = drawPageHeader(currentPage);
    y = drawTableHeader(y);

    const checkPageBreak = (neededHeight) => {
      if (y + neededHeight > 278) {
        doc.addPage();
        currentPage++;
        y = drawPageHeader(currentPage);
        y = drawTableHeader(y);
      }
    };

    const categoryOrder = ['Ring', 'Necklace', 'Earrings', 'Bracelet', 'Pendant', 'Other'];
    const sortedGroupNames = Object.keys(groups).sort((a, b) => {
      const ai = categoryOrder.indexOf(a);
      const bi = categoryOrder.indexOf(b);
      if (ai === -1 && bi === -1) return a.localeCompare(b);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });

    let rowIndex = 0;

    sortedGroupNames.forEach(catName => {
      const group = groups[catName];

      checkPageBreak(14);

      // Category Section Banner
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.rect(marginL, y, contentWidth, 6.5, 'FD');

      // Left Gold Accent Bar
      doc.setFillColor(212, 175, 55);
      doc.rect(marginL, y, 2.5, 6.5, 'F');

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(30, 41, 59);
      doc.text(`${catName.toUpperCase()}  \u2022  ${group.items.length} ${group.items.length === 1 ? 'Piece' : 'Pieces'}`, marginL + 5, y + 4.5);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(100, 116, 139);
      doc.text(`Subtotal: INR ${Math.round(group.totalSelling).toLocaleString('en-IN')}`, marginR - 3, y + 4.5, { align: 'right' });

      y += 7.5;

      group.items.sort((a, b) => {
        const snoA = a.sno || (this.getItemSno ? this.getItemSno(a, allDbItems) : 0);
        const snoB = b.sno || (this.getItemSno ? this.getItemSno(b, allDbItems) : 0);
        return snoA - snoB;
      });

      group.items.forEach(item => {
        rowIndex++;
        const serialNumber = item.sno || (this.getItemSno ? this.getItemSno(item, allDbItems) : rowIndex);
        const evalData = item.evaluation || Calc.evaluateItem(item, goldRate);

        // Format metals string
        const netMetals = Calc.getNetMetals ? Calc.getNetMetals(item) : (item.metals || []);
        const metalsStr = netMetals
          .map(m => `${m.karat}KT (${Number(m.weight || 0).toFixed(2)}g)`)
          .join(', ') || (item.karat ? `${item.karat}KT` : 'None');

        // Format stones string
        const allStonesArr = [];
        (item.stones || []).forEach(s => {
          if (Number(s.weight || 0) > 0) {
            allStonesArr.push(`${s.type || 'Stone'} ${Number(s.weight).toFixed(2)}ct`);
          }
        });
        (item.diamondsPolki || []).forEach(d => {
          if (Number(d.weight || 0) > 0) {
            allStonesArr.push(`${d.type || 'Diamond'} ${Number(d.weight).toFixed(2)}ct`);
          }
        });
        const stonesStr = allStonesArr.join(', ') || 'Plain Gold';

        const grossWt = evalData.totalGrossWeight || item.grossWeight || 0;
        const itemSellingPrice = evalData.multipliedSellingPrice !== undefined
          ? evalData.multipliedSellingPrice
          : Number(((evalData.sellingPrice || evalData.marketCostPrice || item.sellingPrice || 0) * multiplier).toFixed(2));

        // Split text to fit columns cleanly
        const nameLines = doc.splitTextToSize(item.name || 'Unnamed Piece', 40);
        const metalLines = doc.splitTextToSize(metalsStr, 25);
        const stoneLines = doc.splitTextToSize(stonesStr, 29);

        const textLinesCount = Math.max(nameLines.length + 1, metalLines.length, stoneLines.length, 1);
        const rowH = Math.max(14.5, textLinesCount * 3.6 + 2);

        checkPageBreak(rowH);

        // Alternating row background
        if (rowIndex % 2 === 1) {
          doc.setFillColor(250, 251, 253);
          doc.rect(marginL, y, contentWidth, rowH, 'F');
        }

        // Column 1: S.No (#)
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(String(serialNumber), 16, y + (rowH / 2) + 1.2, { align: 'center' });

        // Column 2: Photo Thumbnail
        const thumbW = 14;
        const thumbH = 12;
        const boxX = 21;
        const boxY = y + (rowH - thumbH) / 2;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.roundedRect(boxX, boxY, thumbW, thumbH, 1, 1, 'FD');

        const prep = imageMap.get(item.id);
        if (prep && prep.data) {
          try {
            const maxW = thumbW - 1;
            const maxH = thumbH - 1;
            let targetW = maxW;
            let targetH = maxW / (prep.aspect || 1.0);
            if (targetH > maxH) {
              targetH = maxH;
              targetW = maxH * (prep.aspect || 1.0);
            }
            const imgX = boxX + (thumbW - targetW) / 2;
            const imgY = boxY + (thumbH - targetH) / 2;
            doc.addImage(prep.data, prep.format, imgX, imgY, targetW, targetH);
          } catch (imgErr) {
            console.warn("Could not render thumbnail in PDF for item:", item.sku, imgErr);
          }
        } else {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(5.5);
          doc.setTextColor(160, 174, 192);
          doc.text("No Pic", boxX + thumbW / 2, boxY + thumbH / 2 + 1, { align: 'center' });
        }

        // Column 3: SKU
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        doc.text((item.sku || '—').substring(0, 14), 37, y + 5.2);

        // Column 4: Item Name & Category Tag
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        doc.text(nameLines[0] || 'Jewelry Piece', 58, y + 4.8);

        if (nameLines.length > 1) {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(7);
          doc.setTextColor(51, 65, 85);
          for (let i = 1; i < nameLines.length; i++) {
            doc.text(nameLines[i], 58, y + 4.8 + i * 3.5);
          }
        }

        const catY = y + 4.8 + nameLines.length * 3.4;
        doc.setFont("helvetica", "normal");
        const isSold = item.status === 'Sold';
        const statusSuffix = isSold ? ' \u2022 SOLD' : (item.status === 'Issued' || item.status === 'On Memo' ? ' \u2022 ISSUED' : '');
        doc.text(((item.category || 'Jewelry') + statusSuffix).toUpperCase(), 58, catY);

        // Column 5: Metal Specs
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(51, 65, 85);
        doc.text(metalLines, 101, y + 4.8);

        // Column 6: Stones & Diamonds
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(71, 85, 105);
        doc.text(stoneLines, 128, y + 4.8);

        // Column 7: Gross Weight
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        doc.text(`${grossWt.toFixed(2)} g`, 174, y + 5.2, { align: 'right' });

        // Column 8: Price
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        doc.text(`INR ${Math.round(itemSellingPrice).toLocaleString('en-IN')}`, 197, y + 5.2, { align: 'right' });

        // Subtle row bottom divider line
        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.15);
        doc.line(marginL, y + rowH, marginR, y + rowH);

        y += rowH;
      });

      // Category Subtotal row
      checkPageBreak(8);
      doc.setFillColor(248, 250, 252);
      doc.rect(marginL, y, contentWidth, 5.5, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.line(marginL, y, marginR, y);
      doc.line(marginL, y + 5.5, marginR, y + 5.5);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      doc.text(`Subtotal (${catName}) \u2014 ${group.items.length} ${group.items.length === 1 ? 'pc' : 'pcs'}`, 58, y + 3.8);

      doc.text(`${group.totalGrossWt.toFixed(2)} g`, 174, y + 3.8, { align: 'right' });
      doc.text(`INR ${Math.round(group.totalSelling).toLocaleString('en-IN')}`, 197, y + 3.8, { align: 'right' });

      y += 8;
    });

    // Executive Grand Total Summary Card
    checkPageBreak(32);
    const boxY = y + 2;
    const boxH = 26;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginL, boxY, contentWidth, boxH, 2, 2, 'FD');

    // Top gold accent bar on summary card
    doc.setFillColor(212, 175, 55);
    doc.rect(marginL, boxY, contentWidth, 1.2, 'F');

    const colW = contentWidth / 4;

    // Metric 1: Total Pieces
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("TOTAL PIECES", marginL + 6, boxY + 8);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`${totalItems} ${totalItems === 1 ? 'Piece' : 'Pieces'}`, marginL + 6, boxY + 16);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${sortedGroupNames.length} Category Groups`, marginL + 6, boxY + 22);

    // Metric 2: Total Gross Weight
    const m2X = marginL + colW + 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("TOTAL GROSS WEIGHT", m2X, boxY + 8);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`${grandTotalGrossWt.toFixed(2)} g`, m2X, boxY + 16);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Net Metal: ${grandTotalNetMetalWt.toFixed(2)} g`, m2X, boxY + 22);

    // Metric 3: Total Selling Valuation
    const m3X = marginL + colW * 2 + 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("TOTAL VALUATION", m3X, boxY + 8);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`INR ${Math.round(grandTotalSellingPrice).toLocaleString('en-IN')}`, m3X, boxY + 16);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Catalog retail selling value", m3X, boxY + 22);

    // Metric 4: Average Selling Price per Piece
    const m4X = marginL + colW * 3 + 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("AVG PRICE / PIECE", m4X, boxY + 8);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(184, 134, 11);
    const avgPrice = totalItems > 0 ? Math.round(grandTotalSellingPrice / totalItems) : 0;
    doc.text(`INR ${avgPrice.toLocaleString('en-IN')}`, m4X, boxY + 16);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Average piece selling price", m4X, boxY + 22);

    // Two-pass running footers on all pages
    const totalPages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.line(marginL, 287, marginR, 287);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text("JEWEL VAULT \u2022 HIGH JEWELLERY & GEMSTONES", marginL, 291.5);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(148, 163, 184);
      doc.text("CONFIDENTIAL \u2022 JEWELRY CATALOG & VALUATION REPORT", 105, 291.5, { align: 'center' });

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      doc.text(`Page ${p} of ${totalPages}`, marginR, 291.5, { align: 'right' });
    }

    return doc;
  },

  async handleSavePdfClick() {
    if (!this.activePdfDocument) return;

    try {
      const defaultName = `jewelry_catalog_report_${new Date().toISOString().split('T')[0]}.pdf`;
      const savePath = await window.electronAPI.saveFileDialog(defaultName);

      if (!savePath) return;

      const pdfBase64 = this.activePdfDocument.output('datauristring').split(',')[1];
      await window.electronAPI.savePdfFile(pdfBase64, savePath);
      UI.showToast("PDF saved successfully!");
      UI.closeModal('modal-print-preview');
    } catch (err) {
      UI.showToast("Failed to save PDF: " + err.message, true);
    }
  },

  // ==================== EXCEL EXPORT ====================

  async exportFromSelection() {
    if (!this.printSelectedItemIds || this.printSelectedItemIds.size === 0) {
      UI.showToast("Please select at least one jewelry piece to export.", true);
      return;
    }

    const priceDivisor = this.getPrintPriceDivisor({ validate: true });
    if (priceDivisor === null) {
      UI.showToast("Price coding divisor must be a valid number greater than 0.", true);
      return;
    }

    const multiplier = this.getPrintMultiplier();
    const customProfitPct = this.getPrintCustomProfitMargin();
    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    // Strictly export intersection of selected items and currently visible filtered items
    const visibleItems = this.getFilteredPrintItems();
    const selectedItems = visibleItems.filter(item => this.printSelectedItemIds.has(item.id));

    if (selectedItems.length === 0) {
      UI.showToast("No selected items are visible under the current filters.", true);
      return;
    }

    const filtered = this.applyMultiplierToItems(selectedItems, goldRate, multiplier, customProfitPct);

    UI.closeModal('modal-print-jewelry-catalog');
    UI.showToast("Generating Excel file with photos…");

    try {
      const xlsxBase64 = await this.generateExcel(filtered, goldRate, multiplier, {
        customProfitPct,
        priceDivisor
      });
      const today = new Date();
      const dd = String(today.getDate()).padStart(2, '0');
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const yyyy = today.getFullYear();
      const defaultName = `Jewelry Catalog ${dd}-${mm}-${yyyy}.xlsx`;
      const savePath = await window.electronAPI.saveFileDialog(defaultName);
      if (!savePath) return;
      await window.electronAPI.saveXlsxFile(xlsxBase64, savePath);
      UI.showToast("Excel file saved successfully!");
    } catch (err) {
      console.error('Excel export error:', err);
      UI.showToast("Failed to generate Excel: " + err.message, true);
    }
  },

  /**
   * Generate a "Latest Price" format Excel workbook matching the user's Jewelry structure,
   * including embedded jewelry photos in Column Q merged across the item rows.
   * Supports optional { customProfitPct, priceDivisor } for custom profit margins (excluding emeralds)
   * and coding all visible prices by dividing by any custom number.
   * Returns a base64 string of the .xlsx binary.
   */
  async generateExcel(filteredItems, goldRate, multiplier = 1.0, options = {}) {
    const ExcelJS = window.ExcelJS || (typeof require !== 'undefined' ? require('./exceljs.min.js') : null);
    if (!ExcelJS) {
      throw new Error("ExcelJS library not loaded. Please restart the app.");
    }

    const hasCustomProfit = options &&
      options.customProfitPct !== null &&
      options.customProfitPct !== undefined &&
      options.customProfitPct !== '' &&
      Number.isFinite(Number(options.customProfitPct)) &&
      Number(options.customProfitPct) >= 0;
    const customProfitPct = hasCustomProfit ? Number(options.customProfitPct) : null;

    const rawDivisor = (options && options.priceDivisor !== undefined && options.priceDivisor !== null && options.priceDivisor !== '')
      ? Number(options.priceDivisor)
      : 1;
    if (!Number.isFinite(rawDivisor) || rawDivisor <= 0) {
      throw new Error("Price coding divisor must be greater than 0.");
    }
    const priceDivisor = rawDivisor;
    const isCoded = priceDivisor !== 1;
    const divRate = (val) => isCoded
      ? Number((Number(val || 0) / priceDivisor).toFixed(6))
      : Number(Number(val || 0).toFixed(2));
    const divMoney = (val) => Number((Number(val || 0) / priceDivisor).toFixed(2));

    const itemsToExport = this.applyMultiplierToItems(filteredItems || [], goldRate, multiplier, customProfitPct);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'JEWEL VAULT';
    wb.created = new Date();

    const ws = wb.addWorksheet('latest price', {
      views: [{ state: 'frozen', ySplit: 7, showGridLines: true }]
    });

    // Helper: column letter from 1-based index
    const colLetter = (n) => {
      let s = '';
      while (n > 0) {
        const r = (n - 1) % 26;
        s = String.fromCharCode(65 + r) + s;
        n = Math.floor((n - 1) / 26);
      }
      return s;
    };

    // Column indices (1-based for ExcelJS)
    const C = {
      A: 1,  // SKU
      B: 2,  // Description
      C: 3,  // Date of MFG
      D: 4,  // Grading (karat)
      E: 5,  // Type
      F: 6,  // Gross WT / amounts
      G: 7,  // Net WT
      H: 8,  // Stone Description
      I: 9,  // Pieces
      J: 10, // CTS
      K: 11, // @ Rate
      L: 12, // Total
      M: 13, // Market CP
      N: 14, // Home CP
      O: 15, // SP for Market
      P: 16, // Spacer
      Q: 17, // Spacer
      R: 18  // Photo
    };

    ws.columns = [
      { key: 'A' }, // SKU
      { key: 'B' }, // Description
      { key: 'C' }, // Date of MFG
      { key: 'D' }, // Grading (karat)
      { key: 'E' }, // Type
      { key: 'F' }, // Gross WT
      { key: 'G' }, // Net WT
      { key: 'H' }, // Stone Description
      { key: 'I' }, // Pieces
      { key: 'J' }, // CTS
      { key: 'K' }, // @ Rate
      { key: 'L' }, // Total
      { key: 'M' }, // Market CP
      { key: 'N' }, // Mfg Cost
      { key: 'O' }, // Home CP
      { key: 'P' }, // SP for Market
      { key: 'Q', width: 4 }, // Spacer (fixed narrow)
      { key: 'R', width: 24 }  // Photo (fixed for image)
    ];

    const GLOBAL_WASTAGE = (itemsToExport[0] ? Number(itemsToExport[0].wastage || 15) : 15);
    const WASTAGE_FACTOR = 1 + GLOBAL_WASTAGE / 100;
    const EFFECTIVE_GOLD_RATE = Number(goldRate || 0);
    const GOLD_RATE_PER_10G = EFFECTIVE_GOLD_RATE * 10;
    const CODED_GOLD_RATE_PER_10G = isCoded ? divRate(GOLD_RATE_PER_10G) : GOLD_RATE_PER_10G;
    const today = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: '2-digit' });
    const goldDate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.effectiveDate : today;
    const goldDateFmt = goldDate ? new Date(goldDate).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: '2-digit' }) : today;

    // Fills & Borders
    const FILL_GREY = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    const FILL_ORANGE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
    const FILL_BLUE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
    const BORDER_THIN = { style: 'thin', color: { argb: 'FF000000' } };
    const BORDER_ALL = { top: BORDER_THIN, bottom: BORDER_THIN, left: BORDER_THIN, right: BORDER_THIN };
    const ALIGN_CENTER = { horizontal: 'center', vertical: 'middle' };
    const ALIGN_CENTER_WRAP = { horizontal: 'center', vertical: 'middle', wrapText: true };

    // =========================================================
    //  Pre-header rows (Rows 1-5)
    // =========================================================
    // Row 1: Title
    ws.getCell('A1').value = 'JEWEL VAULT — JEWELRY LATEST PRICE';
    ws.getCell('A1').font = { bold: true, size: 12, name: 'Calibri' };
    ws.getCell('A1').alignment = ALIGN_CENTER;
    ws.mergeCells('A1:C1');

    // Row 2: 24K anchor
    ws.getCell('A2').value = 'MTL 24K (10g)';
    ws.getCell('A2').font = { bold: true, size: 10, name: 'Calibri' };
    ws.getCell('A2').border = BORDER_ALL;
    ws.getCell('B2').value = CODED_GOLD_RATE_PER_10G;
    ws.getCell('B2').font = { size: 10, name: 'Calibri' };
    ws.getCell('B2').numFmt = '#,##0.00';
    ws.getCell('B2').alignment = ALIGN_CENTER;
    ws.getCell('B2').border = BORDER_ALL;
    ws.getCell('C2').value = goldDateFmt;
    ws.getCell('C2').font = { size: 10, name: 'Calibri' };
    ws.getCell('C2').alignment = ALIGN_CENTER;
    ws.getCell('C2').border = BORDER_ALL;

    // Multiplier not shown in client sheet

    // Row 3: Wastage multiplier
    ws.getCell('A3').value = 'wastage';
    ws.getCell('A3').font = { bold: true, size: 10, name: 'Calibri' };
    ws.getCell('A3').border = BORDER_ALL;
    ws.getCell('B3').value = WASTAGE_FACTOR;
    ws.getCell('B3').font = { size: 10, name: 'Calibri' };
    ws.getCell('B3').numFmt = '0.00';
    ws.getCell('B3').alignment = ALIGN_CENTER;
    ws.getCell('B3').border = BORDER_ALL;

    // Row 4-5: Legend
    ws.getCell('A4').value = 'To fill compulsory';
    ws.getCell('A4').font = { bold: true, size: 10, color: { argb: 'FFFF0000' }, name: 'Calibri' };
    ws.getCell('A4').border = BORDER_ALL;
    ws.getCell('B4').value = '';
    ws.getCell('B4').fill = FILL_ORANGE;
    ws.getCell('B4').border = BORDER_ALL;

    ws.getCell('A5').value = 'If required';
    ws.getCell('A5').font = { bold: true, size: 10, color: { argb: 'FF0000FF' }, name: 'Calibri' };
    ws.getCell('A5').border = BORDER_ALL;
    ws.getCell('B5').value = '';
    ws.getCell('B5').fill = FILL_BLUE;
    ws.getCell('B5').border = BORDER_ALL;

    // =========================================================
    //  Header Row (Row 7)
    // =========================================================
    const headers = [
      'SKU', 'Description', 'Date of MFG', 'Grading', 'Type',
      'Gross WT', 'Net WT', 'Stone Description', 'Pieces', 'CTS', '@', 'Total',
      'market C.P', 'mfg cost', 'home C.P', 'SP for market', '', 'Photo'
    ];
    const headerRow = ws.getRow(7);
    headerRow.height = 24;
    headers.forEach((h, idx) => {
      if (idx + 1 === C.Q) return; // leave spacer blank
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10, name: 'Calibri' };
      cell.alignment = ALIGN_CENTER_WRAP;
      cell.fill = FILL_GREY;
      cell.border = BORDER_ALL;
    });

    // =========================================================
    //  Data Rows (Row 8+)
    // =========================================================
    let rowIdx = 8;
    let sNo = 1;
    const itemMtlRows = [];

    itemsToExport.forEach((item) => {
      const mainKarat = Number(item.karat || (item.metals && item.metals[0] ? item.metals[0].karat : 18));
      const totalGrossWt = Number(item.grossWeight || (item.metals && item.metals[0] ? item.metals[0].weight : 0));
      const labour = Number(item.labourCost || 0);
      const stones = item.stones || [];
      const diamonds = item.diamondsPolki || [];
      const wFactor = 1 + Number(item.wastage || GLOBAL_WASTAGE) / 100;

      // Format mfgDate
      let mfgDateStr = '';
      if (item.mfgDate) {
        const rawDate = String(item.mfgDate).trim();
        const parts = rawDate.split(/[-/.]/);
        if (parts.length === 3) {
          let d, m, y;
          if (parts[0].length === 4) {
            y = parts[0]; m = parts[1]; d = parts[2];
          } else {
            d = parts[0]; m = parts[1]; y = parts[2];
          }
          d = parseInt(d, 10);
          m = parseInt(m, 10);
          if (y.length === 4) y = y.slice(-2);
          mfgDateStr = `${d}.${m}.${y}`;
        } else {
          try {
            const dt = new Date(rawDate);
            mfgDateStr = `${dt.getDate()}.${dt.getMonth() + 1}.${String(dt.getFullYear()).slice(-2)}`;
          } catch (e) {
            mfgDateStr = String(rawDate);
          }
        }
      }

      const mtlR = rowIdx;
      itemMtlRows.push(mtlR);
      ws.getRow(mtlR).height = 22;

      // MTL Row
      const cellA = ws.getCell(mtlR, C.A);
      cellA.value = item.sku ? String(item.sku) : String(sNo++);
      cellA.font = { bold: true, name: 'Calibri' };
      cellA.alignment = ALIGN_CENTER;
      cellA.border = BORDER_ALL;

      const cellB = ws.getCell(mtlR, C.B);
      cellB.value = item.name || 'Unnamed Piece';
      cellB.alignment = ALIGN_CENTER_WRAP;
      cellB.border = BORDER_ALL;

      const cellC = ws.getCell(mtlR, C.C);
      cellC.value = mfgDateStr;
      cellC.alignment = ALIGN_CENTER;
      cellC.border = BORDER_ALL;

      const cellD = ws.getCell(mtlR, C.D);
      cellD.value = mainKarat;
      cellD.numFmt = '0.00';
      cellD.fill = FILL_ORANGE;
      cellD.alignment = ALIGN_CENTER;
      cellD.border = BORDER_ALL;

      const cellE = ws.getCell(mtlR, C.E);
      cellE.value = 'MTL';
      cellE.alignment = ALIGN_CENTER;
      cellE.border = BORDER_ALL;

      const cellF = ws.getCell(mtlR, C.F);
      cellF.value = Number(totalGrossWt.toFixed(3));
      cellF.numFmt = '0.000';
      cellF.fill = FILL_ORANGE;
      cellF.alignment = ALIGN_CENTER;
      cellF.border = BORDER_ALL;

      const cellH = ws.getCell(mtlR, C.H);
      cellH.value = '';
      cellH.border = BORDER_ALL;

      const cellI = ws.getCell(mtlR, C.I);
      cellI.value = '';
      cellI.border = BORDER_ALL;

      const cellJ = ws.getCell(mtlR, C.J);
      cellJ.value = '-';
      cellJ.alignment = ALIGN_CENTER;
      cellJ.border = BORDER_ALL;

      const baseMfgRate24kt = Number(item.mfgGoldRate24kt || item.goldRateAtAddition || (goldRate ? goldRate : 0) || (GOLD_RATE_PER_10G / 10));
      const itemMfgRate24kt = baseMfgRate24kt * (multiplier || 1.0);
      const rawMfgKaratRate = (itemMfgRate24kt / 24) * mainKarat;
      const mfgKaratRate = divRate(rawMfgKaratRate);

      const cellK = ws.getCell(mtlR, C.K);
      cellK.value = mfgKaratRate;
      cellK.numFmt = '#,##0.00';
      cellK.alignment = ALIGN_CENTER;
      cellK.border = BORDER_ALL;

      rowIdx++;

      // ===================== ADDITIONAL METAL ROWS =====================
      const addMtlRows = [];
      const additionalMetals = item.metals || [];

      additionalMetals.forEach((m) => {
        const aR = rowIdx;
        ws.getRow(aR).height = 22;
        const mKarat = Number(m.karat || mainKarat);
        const mWt = Number(Number(m.weight || 0).toFixed(3));
        const mName = m.name || 'Additional Metal';
        const hasDirectVal = (m.directValue !== undefined && m.directValue !== null && m.directValue !== '') ||
          (m.totalValue !== undefined && m.totalValue !== null && m.totalValue !== '');
        const directValNum = hasDirectVal ? Number(m.directValue || m.totalValue || 0) : 0;
        const mWastage = 1 + Number(m.wastage !== undefined && m.wastage !== null && m.wastage !== '' ? m.wastage : GLOBAL_WASTAGE) / 100;
        const rawMfgPartKaratRate = (itemMfgRate24kt / 24) * mKarat;
        const mfgPartKaratRate = divRate(rawMfgPartKaratRate);

        ['A', 'B', 'C', 'M', 'N', 'O', 'P', 'R'].forEach(k => {
          const c = ws.getCell(aR, C[k]);
          c.border = { left: BORDER_THIN, right: BORDER_THIN };
        });

        const cD = ws.getCell(aR, C.D);
        cD.value = mKarat;
        cD.numFmt = '0.00';
        cD.fill = FILL_ORANGE;
        cD.alignment = ALIGN_CENTER;
        cD.border = BORDER_ALL;

        const cE = ws.getCell(aR, C.E);
        cE.value = mName;
        cE.alignment = ALIGN_CENTER_WRAP;
        cE.border = BORDER_ALL;

        const cF = ws.getCell(aR, C.F);
        cF.value = '-';
        cF.alignment = ALIGN_CENTER;
        cF.border = BORDER_ALL;

        const cG = ws.getCell(aR, C.G);
        cG.value = mWt;
        cG.numFmt = '0.000';
        cG.alignment = ALIGN_CENTER;
        cG.border = BORDER_ALL;

        const cH = ws.getCell(aR, C.H);
        cH.value = '';
        cH.border = BORDER_ALL;

        const cI = ws.getCell(aR, C.I);
        cI.value = '';
        cI.border = BORDER_ALL;

        const cJ = ws.getCell(aR, C.J);
        cJ.value = '-';
        cJ.alignment = ALIGN_CENTER;
        cJ.border = BORDER_ALL;

        const cK = ws.getCell(aR, C.K);
        if (hasDirectVal) {
          cK.value = '-';
          cK.alignment = ALIGN_CENTER;
          cK.border = BORDER_ALL;
        } else {
          cK.value = mfgPartKaratRate;
          cK.numFmt = '#,##0.00';
          cK.alignment = ALIGN_CENTER;
          cK.border = BORDER_ALL;
        }

        const cL = ws.getCell(aR, C.L);
        if (hasDirectVal) {
          cL.value = divMoney(directValNum);
          cL.numFmt = '#,##0.00';
          cL.alignment = ALIGN_CENTER;
          cL.border = BORDER_ALL;
        } else {
          const calcVal = mWt * mWastage * mfgPartKaratRate;
          cL.value = {
            formula: `ROUND(${colLetter(C.G)}${aR}*${mWastage.toFixed(4)}*${colLetter(C.K)}${aR}, 2)`,
            result: Number(calcVal.toFixed(2))
          };
          cL.numFmt = '#,##0.00';
          cL.alignment = ALIGN_CENTER;
          cL.border = BORDER_ALL;
        }

        addMtlRows.push({
          rowExcel: aR,
          weight: mWt,
          karat: mKarat,
          hasDirectVal,
          wastageFactor: mWastage,
          totalRef: `${colLetter(C.L)}${aR}`,
          weightRef: `${colLetter(C.G)}${aR}`
        });

        rowIdx++;
      });

      // Stone/Diamond Rows
      const stoneRows = [];
      const allComps = [
        ...stones.map(s => ({ ...s, isDiamond: false })),
        ...diamonds.map(d => ({ ...d, isDiamond: true }))
      ];

      allComps.forEach(comp => {
        const cR = rowIdx;
        ws.getRow(cR).height = 22;
        const isEm = (comp.type || '').toLowerCase() === 'emerald';
        const cts = Number(Number(comp.weight || 0).toFixed(2));
        const rawRate = Number(comp.ratePerCarat || (cts > 0 && comp.totalValue ? Number(comp.totalValue) / cts : 0));
        const rawTv = Number(comp.totalValue || (cts * rawRate) || 0);
        const rate = divRate(rawRate);
        const tv = divMoney(rawTv);

        ['A', 'B', 'C', 'M', 'N', 'O', 'P', 'R'].forEach(k => {
          const c = ws.getCell(cR, C[k]);
          c.border = { left: BORDER_THIN, right: BORDER_THIN };
        });

        const cE = ws.getCell(cR, C.E);
        cE.value = comp.type || 'stone';
        cE.alignment = ALIGN_CENTER_WRAP;
        cE.border = BORDER_ALL;

        const cF = ws.getCell(cR, C.F);
        cF.value = '-';
        cF.alignment = ALIGN_CENTER;
        cF.border = BORDER_ALL;

        const cG = ws.getCell(cR, C.G);
        cG.value = '-';
        cG.alignment = ALIGN_CENTER;
        cG.border = BORDER_ALL;

        const cH = ws.getCell(cR, C.H);
        cH.value = `${comp.shape || ''}`.trim();
        cH.alignment = ALIGN_CENTER;
        cH.border = BORDER_ALL;

        const cI = ws.getCell(cR, C.I);
        cI.value = comp.pieces || 0;
        cI.alignment = ALIGN_CENTER;
        cI.border = BORDER_ALL;

        const cJ = ws.getCell(cR, C.J);
        cJ.value = cts;
        cJ.numFmt = '0.00';
        cJ.fill = FILL_BLUE;
        cJ.alignment = ALIGN_CENTER;
        cJ.border = BORDER_ALL;

        const cK = ws.getCell(cR, C.K);
        cK.value = rate;
        cK.numFmt = '#,##0.00';
        cK.fill = FILL_BLUE;
        cK.alignment = ALIGN_CENTER;
        cK.border = BORDER_ALL;

        const cL = ws.getCell(cR, C.L);
        if (cts > 0) {
          cL.value = {
            formula: `ROUND(${colLetter(C.J)}${cR}*${colLetter(C.K)}${cR}, 2)`,
            result: tv
          };
        } else {
          cL.value = tv;
        }
        cL.numFmt = '#,##0.00';
        cL.alignment = ALIGN_CENTER;
        cL.border = BORDER_ALL;

        stoneRows.push({ rowExcel: cR, cts, rate, totalVal: tv, isEmerald: isEm });
        rowIdx++;
      });

      // Labour Row
      const labR = rowIdx;
      ws.getRow(labR).height = 22;

      ['A', 'B', 'C', 'M', 'N', 'O', 'P', 'R'].forEach(k => {
        const c = ws.getCell(labR, C[k]);
        c.border = { left: BORDER_THIN, right: BORDER_THIN };
      });

      const labE = ws.getCell(labR, C.E);
      labE.value = 'labour';
      labE.alignment = ALIGN_CENTER_WRAP;
      labE.border = BORDER_ALL;

      const labF = ws.getCell(labR, C.F);
      labF.value = divMoney(labour);
      labF.numFmt = '#,##0.00';
      labF.alignment = ALIGN_CENTER;
      labF.border = BORDER_ALL;

      for (let ci = C.G; ci <= C.L; ci++) {
        ws.getCell(labR, ci).border = { top: BORDER_THIN, bottom: BORDER_THIN };
      }
      ws.getCell(labR, C.L).border = { top: BORDER_THIN, bottom: BORDER_THIN, right: BORDER_THIN };

      rowIdx++;

      // TK Commission Row
      const commR = rowIdx;
      ws.getRow(commR).height = 22;

      ['A', 'B', 'C', 'M', 'N', 'O', 'P', 'R'].forEach(k => {
        const c = ws.getCell(commR, C[k]);
        c.border = { bottom: BORDER_THIN, left: BORDER_THIN, right: BORDER_THIN };
      });

      const commE = ws.getCell(commR, C.E);
      commE.value = 'tk commission';
      commE.alignment = ALIGN_CENTER_WRAP;
      commE.border = BORDER_ALL;

      // TK Commission value directly as a number (no formula / no rates tk sheet)
      const commResult = Calc.calculateCommission(item.evaluation.subtotal, item.commission);
      let commVal = 0;
      if (item.commission && item.commission.value !== undefined && item.commission.value !== null) {
        commVal = Number(item.commission.value);
      } else if (commResult && typeof commResult === 'object') {
        commVal = Number(commResult.value || 0);
      } else {
        commVal = Number(commResult || 0);
      }

      const commF = ws.getCell(commR, C.F);
      commF.value = divMoney(commVal || 0);
      commF.numFmt = '#,##0.00';
      commF.alignment = ALIGN_CENTER;
      commF.border = BORDER_ALL;

      for (let ci = C.G; ci <= C.L; ci++) {
        ws.getCell(commR, ci).border = { top: BORDER_THIN, bottom: BORDER_THIN };
      }
      ws.getCell(commR, C.L).border = { top: BORDER_THIN, bottom: BORDER_THIN, right: BORDER_THIN };

      rowIdx++;

      // Deferred MTL Calculations
      const totalStoneCTS = stoneRows.reduce((acc, s) => acc + s.cts, 0);
      const netMetalsResult = Calc.getNetMetals(item);
      const mainNetPiece = Array.isArray(netMetalsResult) ? netMetalsResult.find(m => m.isMain) : null;
      const netWt = mainNetPiece ? mainNetPiece.netWeight : Math.max(0, totalGrossWt - (totalStoneCTS * 0.2) - addMtlRows.reduce((s, m) => s + m.weight, 0));

      const stoneJCells = stoneRows.map(s => `${colLetter(C.J)}${s.rowExcel}`).join('+');
      const addMtlGCells = addMtlRows.map(m => m.weightRef).join('+');

      let netWtFormula = `${colLetter(C.F)}${mtlR}`;
      if (stoneJCells.length > 0 && addMtlGCells.length > 0) {
        netWtFormula = `ROUND(${colLetter(C.F)}${mtlR}-((${stoneJCells})/5)-(${addMtlGCells}), 3)`;
      } else if (stoneJCells.length > 0) {
        netWtFormula = `ROUND(${colLetter(C.F)}${mtlR}-((${stoneJCells})/5), 3)`;
      } else if (addMtlGCells.length > 0) {
        netWtFormula = `ROUND(${colLetter(C.F)}${mtlR}-(${addMtlGCells}), 3)`;
      } else {
        netWtFormula = `ROUND(${colLetter(C.F)}${mtlR}, 3)`;
      }

      const cellG = ws.getCell(mtlR, C.G);
      cellG.value = {
        formula: netWtFormula,
        result: Number(netWt.toFixed(3))
      };
      cellG.numFmt = '0.000';
      cellG.alignment = ALIGN_CENTER;
      cellG.border = BORDER_ALL;

      const mfgMetalTotal = netWt * wFactor * mfgKaratRate;
      const cellL = ws.getCell(mtlR, C.L);
      cellL.value = {
        formula: `ROUND(${colLetter(C.G)}${mtlR}*${wFactor.toFixed(4)}*${colLetter(C.K)}${mtlR}, 2)`,
        result: Number(mfgMetalTotal.toFixed(2))
      };
      cellL.numFmt = '#,##0.00';
      cellL.alignment = ALIGN_CENTER;
      cellL.border = BORDER_ALL;

      const lRefs = [
        `${colLetter(C.L)}${mtlR}`,
        ...addMtlRows.map(m => m.totalRef),
        ...stoneRows.map(s => `${colLetter(C.L)}${s.rowExcel}`)
      ];
      const labFRef = `${colLetter(C.F)}${labR}`;
      const commFRef = `${colLetter(C.F)}${commR}`;
      const emeraldLRefs = stoneRows.filter(s => s.isEmerald).map(s => `${colLetter(C.L)}${s.rowExcel}`);
      const nonEmeraldLRefs = [
        `${colLetter(C.L)}${mtlR}`,
        ...addMtlRows.map(m => m.totalRef),
        ...stoneRows.filter(s => !s.isEmerald).map(s => `${colLetter(C.L)}${s.rowExcel}`)
      ];

      // =========================================================
      //  Column M: Market Cost Price (Uses Global 24K Rate in $B$2)
      // =========================================================
      const stoneAndDirectRefs = [
        ...addMtlRows.filter(m => m.hasDirectVal).map(m => m.totalRef),
        ...stoneRows.map(s => `${colLetter(C.L)}${s.rowExcel}`),
        labFRef,
        commFRef
      ];
      const dynamicMetalMarketFormulas = [
        `(${colLetter(C.G)}${mtlR}*${wFactor.toFixed(4)}*($B$2/240)*${colLetter(C.D)}${mtlR})`,
        ...addMtlRows.filter(m => !m.hasDirectVal).map(m => `(${m.weightRef}*${m.wastageFactor.toFixed(4)}*($B$2/240)*${colLetter(C.D)}${m.rowExcel})`)
      ];

      const marketCPFormula = stoneAndDirectRefs.length > 0
        ? `ROUND(SUM(${stoneAndDirectRefs.join(',')})+${dynamicMetalMarketFormulas.join('+')}, 2)`
        : `ROUND(${dynamicMetalMarketFormulas.join('+')}, 2)`;

      const cellM = ws.getCell(mtlR, C.M);
      cellM.value = {
        formula: marketCPFormula,
        result: divMoney(item.evaluation.marketCostPrice)
      };
      cellM.numFmt = '#,##0.00';
      cellM.alignment = ALIGN_CENTER;
      cellM.border = BORDER_ALL;

      // =========================================================
      //  Column N: Manufacturing Cost (mfg cost = sum of Col L + Labour + Commission)
      // =========================================================
      const cellN = ws.getCell(mtlR, C.N);
      const mfgCostFormula = `ROUND(SUM(${lRefs.join(',')},${labFRef},${commFRef}), 2)`;
      const mfgCostVal = (item.evaluation.mfgGrandTotal || (item.evaluation.mfgSubtotal + (item.evaluation.commissionValue || 0)) || item.evaluation.homeCostPrice);
      cellN.value = {
        formula: mfgCostFormula,
        result: divMoney(mfgCostVal)
      };
      cellN.numFmt = '#,##0.00';
      cellN.alignment = ALIGN_CENTER;
      cellN.border = BORDER_ALL;

      // =========================================================
      //  Column O: Home Cost Price (Uses Global Gold Rate via Market CP + Emerald discount)
      // =========================================================
      const cellO = ws.getCell(mtlR, C.O);
      const emDiscountFactor = (item.evaluation?.emeraldDiscountPercentage !== undefined ? Number(item.evaluation.emeraldDiscountPercentage) : 50) / 100;
      if (emeraldLRefs.length > 0) {
        const emSum = emeraldLRefs.join('+');
        cellO.value = {
          formula: `ROUND(${colLetter(C.M)}${mtlR}-(${emSum})*${emDiscountFactor.toFixed(4)}, 2)`,
          result: divMoney(item.evaluation.homeCostPrice)
        };
      } else {
        cellO.value = {
          formula: `ROUND(${colLetter(C.M)}${mtlR}, 2)`,
          result: divMoney(item.evaluation.homeCostPrice)
        };
      }
      cellO.numFmt = '#,##0.00';
      cellO.alignment = ALIGN_CENTER;
      cellO.border = BORDER_ALL;

      // =========================================================
      //  Column P: SP for Market (Profit % markup on Market CP non-emeralds + Emeralds)
      // =========================================================
      const cellP = ws.getCell(mtlR, C.P);
      const itemProfitPct = hasCustomProfit
        ? customProfitPct
        : Number(item.profitPercentage !== undefined ? item.profitPercentage : 40);
      const baseProfitFactor = Number((1 + (itemProfitPct / 100)).toFixed(4));
      const effectiveMarkup = Number((baseProfitFactor * multiplier).toFixed(4));
      if (emeraldLRefs.length > 0) {
        const emSum = emeraldLRefs.join('+');
        cellP.value = {
          formula: multiplier === 1.0
            ? `ROUND((((${colLetter(C.M)}${mtlR}-(${emSum}))*${baseProfitFactor})+(${emSum})), 2)`
            : `ROUND((((${colLetter(C.M)}${mtlR}-(${emSum}))*${effectiveMarkup})+((${emSum})*${Number(multiplier.toFixed(4))})), 2)`,
          result: divMoney(item.evaluation.sellingPrice)
        };
      } else {
        cellP.value = {
          formula: `ROUND(${colLetter(C.M)}${mtlR}*${effectiveMarkup}, 2)`,
          result: divMoney(item.evaluation.sellingPrice)
        };
      }
      cellP.numFmt = '#,##0.00';
      cellP.alignment = ALIGN_CENTER;
      cellP.border = BORDER_ALL;

      // =========================================================
      //  Merges for Item Block
      // =========================================================
      // Merge Labour across Columns F to L
      ws.mergeCells(labR, C.F, labR, C.L);

      // Merge Commission across Columns F to L
      ws.mergeCells(commR, C.F, commR, C.L);

      // Vertical item block merges
      if (commR > mtlR) {
        ws.mergeCells(mtlR, C.A, commR, C.A); // SKU
        ws.mergeCells(mtlR, C.B, commR, C.B); // Description
        ws.mergeCells(mtlR, C.C, commR, C.C); // Date of MFG
        ws.mergeCells(mtlR, C.M, commR, C.M); // market C.P
        ws.mergeCells(mtlR, C.N, commR, C.N); // mfg cost
        ws.mergeCells(mtlR, C.O, commR, C.O); // home C.P
        ws.mergeCells(mtlR, C.P, commR, C.P); // SP for market
        ws.mergeCells(mtlR, C.R, commR, C.R); // Column R: Photo across item rows
      }

      // Column R Photo Embedding
      for (let r = mtlR; r <= commR; r++) {
        const rCell = ws.getCell(r, C.R);
        rCell.border = BORDER_ALL;
        rCell.alignment = ALIGN_CENTER;
      }

      if (item.image && typeof item.image === 'string' && item.image.length > 50) {
        try {
          const base64Data = item.image.includes(',') ? item.image.split(',')[1] : item.image;
          const isPng = item.image.includes('png') || item.image.includes('PNG');
          const imgId = wb.addImage({
            base64: base64Data,
            extension: isPng ? 'png' : 'jpeg'
          });
          ws.addImage(imgId, {
            tl: { col: 17, row: mtlR - 1 },
            br: { col: 18, row: commR },
            editAs: 'twoCell'
          });
        } catch (imgErr) {
          console.warn('Could not embed image in Excel for item:', item.sku, imgErr);
          ws.getCell(mtlR, C.R).value = 'No Photo';
          ws.getCell(mtlR, C.R).font = { italic: true, size: 9, color: { argb: 'FF888888' } };
        }
      } else {
        ws.getCell(mtlR, C.R).value = 'No Photo';
        ws.getCell(mtlR, C.R).font = { italic: true, size: 9, color: { argb: 'FF888888' } };
      }

      // Blank gap row between items
      rowIdx++;
    });

    // Grand Total Row
    const grandRow = rowIdx;
    ws.getRow(grandRow).height = 24;
    const firstItemRow = 8;
    const lastItemRow = Math.max(firstItemRow, grandRow - 1);

    const totalMarketCP = itemsToExport.reduce((acc, i) => acc + (i.evaluation ? i.evaluation.marketCostPrice : 0), 0);
    const totalMfgCost = itemsToExport.reduce((acc, i) => acc + (i.evaluation ? (i.evaluation.mfgGrandTotal || (i.evaluation.mfgSubtotal + (i.evaluation.commissionValue || 0)) || i.evaluation.homeCostPrice) : 0), 0);
    const totalHomeCP = itemsToExport.reduce((acc, i) => acc + (i.evaluation ? i.evaluation.homeCostPrice : 0), 0);
    const totalSellingPrice = itemsToExport.reduce((acc, i) => acc + (i.evaluation ? i.evaluation.sellingPrice : 0), 0);

    const gtA = ws.getCell(grandRow, C.A);
    gtA.value = 'GRAND TOTAL';
    gtA.font = { bold: true, name: 'Calibri' };
    gtA.border = BORDER_ALL;

    const gtB = ws.getCell(grandRow, C.B);
    gtB.value = itemsToExport.length;
    gtB.font = { bold: true, name: 'Calibri' };
    gtB.border = BORDER_ALL;

    const gtC = ws.getCell(grandRow, C.C);
    gtC.value = 'pieces';
    gtC.font = { bold: true, name: 'Calibri' };
    gtC.border = BORDER_ALL;

    // Format the SUM formulas using the exact first and last item row indices, or item rows
    const firstItemP = itemMtlRows.length > 0 ? itemMtlRows[0] : firstItemRow;
    const lastItemP = itemMtlRows.length > 0 ? itemMtlRows[itemMtlRows.length - 1] : lastItemRow;

    const gtM = ws.getCell(grandRow, C.M);
    gtM.value = {
      formula: itemMtlRows.length > 0
        ? `ROUND(${itemMtlRows.map(r => `${colLetter(C.M)}${r}`).join('+')}, 2)`
        : `ROUND(SUM(${colLetter(C.M)}${firstItemRow}:${colLetter(C.M)}${lastItemRow}), 2)`,
      result: divMoney(totalMarketCP)
    };
    gtM.font = { bold: true, name: 'Calibri' };
    gtM.numFmt = '#,##0.00';
    gtM.border = BORDER_ALL;

    const gtN = ws.getCell(grandRow, C.N);
    gtN.value = {
      formula: itemMtlRows.length > 0
        ? `ROUND(${itemMtlRows.map(r => `${colLetter(C.N)}${r}`).join('+')}, 2)`
        : `ROUND(SUM(${colLetter(C.N)}${firstItemRow}:${colLetter(C.N)}${lastItemRow}), 2)`,
      result: divMoney(totalMfgCost)
    };
    gtN.font = { bold: true, name: 'Calibri' };
    gtN.numFmt = '#,##0.00';
    gtN.border = BORDER_ALL;

    const gtO = ws.getCell(grandRow, C.O);
    gtO.value = {
      formula: itemMtlRows.length > 0
        ? `ROUND(${itemMtlRows.map(r => `${colLetter(C.O)}${r}`).join('+')}, 2)`
        : `ROUND(SUM(${colLetter(C.O)}${firstItemRow}:${colLetter(C.O)}${lastItemRow}), 2)`,
      result: divMoney(totalHomeCP)
    };
    gtO.font = { bold: true, name: 'Calibri' };
    gtO.numFmt = '#,##0.00';
    gtO.border = BORDER_ALL;

    const gtP = ws.getCell(grandRow, C.P);
    gtP.value = {
      formula: itemMtlRows.length > 0
        ? (itemMtlRows.length === 1
            ? `ROUND(${colLetter(C.P)}${itemMtlRows[0]}, 2)`
            : `ROUND(SUM(${colLetter(C.P)}${itemMtlRows[0]}:${colLetter(C.P)}${itemMtlRows[itemMtlRows.length - 1]}), 2)`)
        : `ROUND(SUM(${colLetter(C.P)}${firstItemRow}:${colLetter(C.P)}${lastItemRow}), 2)`,
      result: divMoney(totalSellingPrice)
    };
    gtP.font = { bold: true, name: 'Calibri' };
    gtP.numFmt = '#,##0.00';
    gtP.border = BORDER_ALL;

    // Auto-fit column widths — only measure header row (7) + data rows (8+)
    // Skip rows 1-6 (pre-header / merged title rows) which would inflate widths
    const AUTO_FIT_COLS = [C.A, C.B, C.C, C.D, C.E, C.F, C.G, C.H, C.I, C.J, C.K, C.L, C.M, C.N, C.O, C.P];
    const colMaxLen = {};
    AUTO_FIT_COLS.forEach(ci => { colMaxLen[ci] = 8; }); // enforce a minimum

    const DATA_START_ROW = 7; // row 7 is the column header row
    ws.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum < DATA_START_ROW) return; // skip merged pre-header rows
      AUTO_FIT_COLS.forEach(ci => {
        const cell = row.getCell(ci);
        let txt = '';
        if (cell.value !== null && cell.value !== undefined) {
          if (typeof cell.value === 'object' && cell.value.richText) {
            txt = cell.value.richText.map(r => r.text).join('');
          } else if (typeof cell.value === 'object' && cell.value.formula !== undefined) {
            txt = String(cell.value.result ?? '');
          } else {
            txt = String(cell.value);
          }
        }
        if (txt.length > colMaxLen[ci]) colMaxLen[ci] = txt.length;
      });
    });

    AUTO_FIT_COLS.forEach(ci => {
      ws.getColumn(ci).width = Math.min(colMaxLen[ci] + 3, 50); // +3 padding, cap at 50
    });

    // =========================================================
    //  SHEET 2: "Stock Sheet" — simplified layout matching reference image
    //  Cols: A=S.No | B=Description | C=Date | D=Purity | E=Type |
    //        F=Gross WT | G=Net WT | H=CTS | I=Selling Price | J=Photo
    // =========================================================
    const ws2 = wb.addWorksheet('Stock Sheet', {
      views: [{ state: 'frozen', ySplit: 8, showGridLines: true }]
    });

    // Column widths for sheet 2
    ws2.columns = [
      { key: 'A', width: 14 }, // SKU
      { key: 'B', width: 32 }, // Description
      { key: 'C', width: 12 }, // Date of MFG
      { key: 'D', width: 9  }, // Purity
      { key: 'E', width: 22 }, // Type
      { key: 'F', width: 13 }, // Gross WT
      { key: 'G', width: 13 }, // Net WT
      { key: 'H', width: 9  }, // CTS
      { key: 'I', width: 12 }, // Selling Price
      { key: 'J', width: 22 }, // Photo
    ];

    // Shared style helpers (reuse same fills/borders from sheet 1)
    const S2_FILL_ORANGE = FILL_ORANGE;
    const S2_FILL_BLUE   = FILL_BLUE;
    const S2_BORDER_ALL  = BORDER_ALL;
    const S2_BORDER_THIN = BORDER_THIN;
    const S2_ALIGN_CTR   = ALIGN_CENTER;
    const S2_ALIGN_WRAP  = ALIGN_CENTER_WRAP;

    // Header rows 1-7 (rows 1-7 frozen; data starts at row 8)
    // Row 1: blank separator
    // Rows 2-7: spacer (match sheet 1 layout visually)
    // Row 8: Column headers
    ws2.getRow(8).height = 28;
    const s2Headers = ['SKU', 'Description by 5', 'Date of MFG', 'Purity', '', 'Gross WT(gm)', 'Net WT(gm)', 'CTS', 'Selling Price', 'Image'];
    s2Headers.forEach((h, idx) => {
      const cell = ws2.getRow(8).getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10, name: 'Calibri' };
      cell.alignment = S2_ALIGN_CTR;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
      cell.border = S2_BORDER_ALL;
    });

    const s2ColLetter = colLetter; // reuse same helper

    let s2Row = 9; // data starts at row 9
    let s2SNo = 1;
    let s2CodedTotalSP = 0;

    itemsToExport.forEach((item) => {
      const s2Karat = Number(item.karat || (item.metals && item.metals[0] ? item.metals[0].karat : 18));
      const s2GrossWt = Number(item.grossWeight || (item.metals && item.metals[0] ? item.metals[0].weight : 0));
      const s2Stones = [...(item.stones || []), ...(item.diamondsPolki || [])];
      const s2StartRow = s2Row;

      // ── MTL row ──────────────────────────────────────────────
      ws2.getRow(s2Row).height = 22;

      ws2.getCell(s2Row, 1).value = item.sku ? String(item.sku) : String(s2SNo++);
      ws2.getCell(s2Row, 1).font  = { bold: true, name: 'Calibri' };
      ws2.getCell(s2Row, 1).alignment = S2_ALIGN_CTR;
      ws2.getCell(s2Row, 1).border = S2_BORDER_ALL;

      ws2.getCell(s2Row, 2).value = item.name || 'Unnamed Piece';
      ws2.getCell(s2Row, 2).alignment = S2_ALIGN_WRAP;
      ws2.getCell(s2Row, 2).border = S2_BORDER_ALL;

      ws2.getCell(s2Row, 3).value = (() => {
        if (!item.mfgDate) return '';
        const raw = String(item.mfgDate).trim();
        const parts = raw.split(/[-/.]/);
        if (parts.length === 3) {
          let d, m, y;
          if (parts[0].length === 4) { y = parts[0]; m = parts[1]; d = parts[2]; }
          else                       { d = parts[0]; m = parts[1]; y = parts[2]; }
          if (y.length === 4) y = y.slice(-2);
          return `${parseInt(d)}.${parseInt(m)}.${y}`;
        }
        try { const dt = new Date(raw); return `${dt.getDate()}.${dt.getMonth()+1}.${String(dt.getFullYear()).slice(-2)}`; } catch { return raw; }
      })();
      ws2.getCell(s2Row, 3).alignment = S2_ALIGN_CTR;
      ws2.getCell(s2Row, 3).border = S2_BORDER_ALL;

      // Col D: Purity (orange, MTL row only)
      const s2D = ws2.getCell(s2Row, 4);
      s2D.value = s2Karat;
      s2D.numFmt = '0.0';
      s2D.fill = S2_FILL_ORANGE;
      s2D.alignment = S2_ALIGN_CTR;
      s2D.border = S2_BORDER_ALL;

      // Col E: "MTL"
      const s2E = ws2.getCell(s2Row, 5);
      s2E.value = 'MTL';
      s2E.alignment = S2_ALIGN_CTR;
      s2E.border = S2_BORDER_ALL;

      // Col F: Gross WT (orange on MTL row)
      const s2F = ws2.getCell(s2Row, 6);
      s2F.value = Number(s2GrossWt.toFixed(3));
      s2F.numFmt = '0.000';
      s2F.fill = S2_FILL_ORANGE;
      s2F.alignment = S2_ALIGN_CTR;
      s2F.border = S2_BORDER_ALL;

      // Col G: Net WT — formula set after stone rows are collected (so we know their row refs)
      const s2StoneCTS_est = s2Stones.reduce((acc, s) => acc + Number(s.weight || 0), 0);
      const s2NetWt_est = Math.max(0, s2GrossWt - s2StoneCTS_est * 0.2);
      const s2G = ws2.getCell(s2Row, 7);
      // value will be set below after stone row indices are known
      s2G.numFmt = '0.000';
      s2G.alignment = S2_ALIGN_CTR;
      s2G.border = S2_BORDER_ALL;
      const s2StoneRowRefs = []; // collect H-column refs for each stone row

      // Col H: "-" on MTL row
      ws2.getCell(s2Row, 8).value = '-';
      ws2.getCell(s2Row, 8).alignment = S2_ALIGN_CTR;
      ws2.getCell(s2Row, 8).border = S2_BORDER_ALL;

      // Col I: Selling Price (merged vertically across entire item block)
      const rawS2SellingPrice = item.evaluation ? Number(item.evaluation.sellingPrice || 0) : 0;
      const s2SellingPrice = isCoded
        ? Number((rawS2SellingPrice / priceDivisor).toFixed(2))
        : Number(rawS2SellingPrice.toFixed(0));
      s2CodedTotalSP += s2SellingPrice;
      ws2.getCell(s2Row, 9).value = s2SellingPrice;
      ws2.getCell(s2Row, 9).numFmt = (!isCoded || Number.isInteger(s2SellingPrice)) ? '#,##0' : '#,##0.00';
      ws2.getCell(s2Row, 9).font = { bold: true, name: 'Calibri' };
      ws2.getCell(s2Row, 9).alignment = S2_ALIGN_CTR;
      ws2.getCell(s2Row, 9).border = S2_BORDER_ALL;

      s2Row++;

      // ── Stone rows ───────────────────────────────────────────
      s2Stones.forEach(comp => {
        ws2.getRow(s2Row).height = 22;

        // A, B, C, I, J: side borders only (they'll be merged)
        [1, 2, 3, 9, 10].forEach(ci => {
          ws2.getCell(s2Row, ci).border = { left: S2_BORDER_THIN, right: S2_BORDER_THIN };
        });

        // Col D: blank on stone rows
        ws2.getCell(s2Row, 4).border = { left: S2_BORDER_THIN, right: S2_BORDER_THIN };

        // Col E: stone type
        ws2.getCell(s2Row, 5).value = comp.type || 'stone';
        ws2.getCell(s2Row, 5).alignment = S2_ALIGN_WRAP;
        ws2.getCell(s2Row, 5).border = S2_BORDER_ALL;

        // Col F: "-"
        ws2.getCell(s2Row, 6).value = '-';
        ws2.getCell(s2Row, 6).alignment = S2_ALIGN_CTR;
        ws2.getCell(s2Row, 6).border = S2_BORDER_ALL;

        // Col G: "-"
        ws2.getCell(s2Row, 7).value = '-';
        ws2.getCell(s2Row, 7).alignment = S2_ALIGN_CTR;
        ws2.getCell(s2Row, 7).border = S2_BORDER_ALL;

        // Col H: CTS (blue)
        const cts = Number(Number(comp.weight || 0).toFixed(2));
        ws2.getCell(s2Row, 8).value = cts;
        ws2.getCell(s2Row, 8).numFmt = '0.00';
        ws2.getCell(s2Row, 8).fill = S2_FILL_BLUE;
        ws2.getCell(s2Row, 8).alignment = S2_ALIGN_CTR;
        ws2.getCell(s2Row, 8).border = S2_BORDER_ALL;

        s2StoneRowRefs.push(s2Row); // track for net weight formula
        s2Row++;
      });

      const s2EndRow = s2Row - 1;

      // Now set net weight formula using collected stone CTS row references (col H)
      if (s2StoneRowRefs.length > 0) {
        const stoneHCells = s2StoneRowRefs.map(r => `H${r}`).join('+');
        s2G.value = { formula: `ROUND(F${s2StartRow}-((${stoneHCells})/5),3)`, result: Number(s2NetWt_est.toFixed(3)) };
      } else {
        s2G.value = { formula: `ROUND(F${s2StartRow},3)`, result: Number(s2GrossWt.toFixed(3)) };
      }

      // ── Vertical merges across item block ────────────────────
      if (s2EndRow > s2StartRow) {
        ws2.mergeCells(s2StartRow, 1, s2EndRow, 1); // SKU
        ws2.mergeCells(s2StartRow, 2, s2EndRow, 2); // Description
        ws2.mergeCells(s2StartRow, 3, s2EndRow, 3); // Date
        ws2.mergeCells(s2StartRow, 9, s2EndRow, 9); // Selling Price
        ws2.mergeCells(s2StartRow, 10, s2EndRow, 10); // Photo
      }

      // ── Photo embedding ──────────────────────────────────────
      for (let r = s2StartRow; r <= s2EndRow; r++) {
        ws2.getCell(r, 10).border = S2_BORDER_ALL;
        ws2.getCell(r, 10).alignment = S2_ALIGN_CTR;
      }

      if (item.image && typeof item.image === 'string' && item.image.length > 50) {
        try {
          const base64Data = item.image.includes(',') ? item.image.split(',')[1] : item.image;
          const isPng = item.image.includes('png') || item.image.includes('PNG');
          const imgId2 = wb.addImage({ base64: base64Data, extension: isPng ? 'png' : 'jpeg' });
          ws2.addImage(imgId2, {
            tl: { col: 9, row: s2StartRow - 1 },
            br: { col: 10, row: s2EndRow },
            editAs: 'twoCell'
          });
        } catch (imgErr) {
          ws2.getCell(s2StartRow, 10).value = 'No Photo';
          ws2.getCell(s2StartRow, 10).font = { italic: true, size: 9, color: { argb: 'FF888888' } };
        }
      } else {
        ws2.getCell(s2StartRow, 10).value = 'No Photo';
        ws2.getCell(s2StartRow, 10).font = { italic: true, size: 9, color: { argb: 'FF888888' } };
      }

      // Blank gap row between items
      s2Row++;
    });

    // Grand Total row for sheet 2
    ws2.getRow(s2Row).height = 24;
    const s2TotalSP = itemsToExport.reduce((acc, i) => acc + (i.evaluation ? i.evaluation.sellingPrice : 0), 0);
    const s2DisplayTotal = isCoded
      ? Number(s2CodedTotalSP.toFixed(2))
      : Number(s2TotalSP.toFixed(0));
    ws2.getCell(s2Row, 1).value = 'TOTAL';
    ws2.getCell(s2Row, 1).font = { bold: true, name: 'Calibri' };
    ws2.getCell(s2Row, 1).border = S2_BORDER_ALL;
    ws2.getCell(s2Row, 2).value = itemsToExport.length;
    ws2.getCell(s2Row, 2).font = { bold: true, name: 'Calibri' };
    ws2.getCell(s2Row, 2).border = S2_BORDER_ALL;
    ws2.getCell(s2Row, 3).value = 'pieces';
    ws2.getCell(s2Row, 3).font = { bold: true, name: 'Calibri' };
    ws2.getCell(s2Row, 3).border = S2_BORDER_ALL;
    ws2.getCell(s2Row, 9).value = s2DisplayTotal;
    ws2.getCell(s2Row, 9).numFmt = (!isCoded || Number.isInteger(s2DisplayTotal)) ? '#,##0' : '#,##0.00';
    ws2.getCell(s2Row, 9).font = { bold: true, name: 'Calibri' };
    ws2.getCell(s2Row, 9).border = S2_BORDER_ALL;

    // Reorder sheets: Stock Sheet first, then Latest Price
    try {
      if (wb._worksheets && wb._worksheets[1] && wb._worksheets[2]) {
        const _latestPrice = wb._worksheets[1];
        const _stockSheet  = wb._worksheets[2];
        wb._worksheets[1] = _stockSheet;
        wb._worksheets[2] = _latestPrice;
        wb._worksheets[1].id = 1;
        wb._worksheets[2].id = 2;
      }
    } catch (e) { /* ignore if ExcelJS internals change */ }

    const buffer = await wb.xlsx.writeBuffer();
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  },

  updateBulkSelectionUI(filteredItems) {
    const selectCountEl = document.getElementById('bulk-select-count');
    const selectAllCheckbox = document.getElementById('bulk-select-all');
    const bulkDeleteBtn = document.getElementById('btn-bulk-delete');
    const selectAllLabel = document.getElementById('bulk-select-all-label');

    // Clean up selectedItemIds to only include visible/filtered ones
    const filteredIds = new Set(filteredItems.map(i => i.id));
    for (let id of this.selectedItemIds) {
      if (!filteredIds.has(id)) {
        this.selectedItemIds.delete(id);
      }
    }

    const selectedCount = this.selectedItemIds.size;

    if (selectCountEl) {
      selectCountEl.textContent = `${selectedCount} Selected`;
    }

    const allSelected = filteredItems.length > 0 && filteredItems.every(i => this.selectedItemIds.has(i.id));
    if (selectAllCheckbox) {
      selectAllCheckbox.checked = allSelected;
    }
    if (selectAllLabel) {
      selectAllLabel.textContent = (allSelected && filteredItems.length > 0) ? 'Deselect All' : 'Select All';
    }

    if (bulkDeleteBtn) {
      bulkDeleteBtn.disabled = (selectedCount === 0);
    }

    const bulkMemoBtn = document.getElementById('btn-bulk-send-to-memo');
    const bulkMemoText = document.getElementById('btn-bulk-send-to-memo-text');
    if (bulkMemoBtn) {
      bulkMemoBtn.disabled = (selectedCount === 0);
    }
    if (bulkMemoText) {
      bulkMemoText.textContent = selectedCount > 0 ? `Send to Memo (${selectedCount})` : 'Send to Memo';
    }

    const shareBtn = document.getElementById('btn-share-presentation');
    if (shareBtn) {
      shareBtn.disabled = (selectedCount === 0);
    }

    // Reveal sticky bottom selection bar ONLY while 1+ items are selected
    const selectionBar = document.getElementById('catalog-selection-bar');
    if (selectionBar) {
      selectionBar.classList.toggle('hidden', selectedCount === 0);
    }
  },

  handleSendSelectedToMemo() {
    const count = this.selectedItemIds.size;
    if (count === 0) {
      UI.showToast("Please select at least one jewelry piece to send to memo.", true);
      return;
    }

    const allItems = this.getAllCatalogItems();
    const selectedItems = allItems.filter(i => this.selectedItemIds.has(i.id));

    const availableItems = selectedItems.filter(i => this.normalizeItemStatus(i.status) === 'In Stock');
    const unavailableItems = selectedItems.filter(i => this.normalizeItemStatus(i.status) !== 'In Stock');

    if (availableItems.length === 0) {
      const skus = unavailableItems.map(i => i.sku || 'N/A').slice(0, 3).join(', ') + (unavailableItems.length > 3 ? '...' : '');
      UI.showToast(`Cannot issue to memo: selected piece(s) (${skus}) are already sold or out on memo.`, true);
      return;
    }

    const sendDirectlyToMemoDraft = (itemsToDraft) => {
      const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
      const activeCustomProfit = this.getActiveCustomProfitMargin();
      const memoEvalOptions = activeCustomProfit !== null ? { profitPercentage: activeCustomProfit } : undefined;
      const draftItems = itemsToDraft.map(item => {
        const evalItem = Calc.evaluateItem(item, goldRate, undefined, memoEvalOptions);
        const itemCopy = JSON.parse(JSON.stringify(item));
        itemCopy._memoSellingPrice = Math.round(evalItem ? evalItem.sellingPrice : 0);
        return itemCopy;
      });

      this.selectedItemIds.clear();
      this.updateBulkSelectionUI(this.getAllCatalogItems());
      this.renderCatalogGrid();

      if (window.JewelryMemoController && typeof window.JewelryMemoController.openCreateMemoWithItems === 'function') {
        window.JewelryMemoController.openCreateMemoWithItems(draftItems);
      } else {
        UI.showToast("Jewelry Memo Controller not available.", true);
      }
    };

    if (unavailableItems.length > 0) {
      const skippedSkus = unavailableItems.map(i => i.sku || 'N/A').slice(0, 4).join(', ') + (unavailableItems.length > 4 ? '...' : '');
      UI.confirm(
        `${unavailableItems.length} selected piece(s) (${skippedSkus}) are sold or already on memo.\n\nSkip them and continue issuing the ${availableItems.length} available piece(s)?`,
        () => sendDirectlyToMemoDraft(availableItems),
        { title: 'Skip Unavailable Pieces?', confirmText: `Continue (${availableItems.length})`, cancelText: 'Cancel' }
      );
      return;
    }

    // Open Create Memo directly with prefilled, inline-editable prices (no redundant quote-price intermediate modal)
    sendDirectlyToMemoDraft(availableItems);
  },

  openCatalogSendToMemoModal(items) {
    const modal = document.getElementById('modal-catalog-send-to-memo');
    if (!modal) return;

    const tbody = document.getElementById('catalog-send-to-memo-tbody');
    const countEl = document.getElementById('catalog-send-to-memo-count');
    const totalEl = document.getElementById('catalog-send-to-memo-total');
    const proceedBtn = document.getElementById('btn-proceed-catalog-send-to-memo');

    if (countEl) countEl.textContent = String(items.length);
    if (!tbody) return;
    tbody.innerHTML = '';

    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);

    const updateTotals = () => {
      let total = 0;
      tbody.querySelectorAll('.catalog-memo-quoted-price').forEach(inp => {
        const val = parseFloat(inp.value);
        if (!isNaN(val) && val >= 0) total += val;
      });
      if (totalEl) {
        totalEl.textContent = `₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
      }
    };

    const activeCustomProfit = this.getActiveCustomProfitMargin();
    const memoEvalOptions = activeCustomProfit !== null ? { profitPercentage: activeCustomProfit } : undefined;
    items.forEach(item => {
      const evalItem = Calc.evaluateItem(item, goldRate, undefined, memoEvalOptions);
      const stockPrice = Math.round(evalItem ? evalItem.sellingPrice : 0);

      const tr = document.createElement('tr');
      tr.dataset.itemId = item.id;
      tr.style.borderBottom = '1px solid var(--border-light)';

      const imgHtml = item.image
        ? `<img src="${item.image}" alt="${UI.escapeHtml(item.name || '')}" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);">`
        : `<div style="width:36px;height:36px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);display:flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:0.6;"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;

      tr.innerHTML = `
        <td style="padding:8px 10px;text-align:center;">${imgHtml}</td>
        <td style="padding:8px 10px;">
          <div style="font-weight:700;color:var(--text-main);">${UI.escapeHtml(item.sku || 'No SKU')}</div>
          <div style="font-size:11px;color:var(--text-muted);">${UI.escapeHtml(item.name || 'Untitled')} (${UI.escapeHtml(item.category || 'Piece')})</div>
        </td>
        <td style="padding:8px 10px;text-align:right;font-weight:600;color:var(--text-main);">
          ₹${stockPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
        </td>
        <td style="padding:8px 10px;text-align:right;">
          <div style="display:flex;align-items:center;justify-content:flex-end;gap:4px;">
            <span style="font-size:12px;color:var(--text-muted);font-weight:600;">₹</span>
            <input type="number" step="0.01" min="0" class="catalog-memo-quoted-price" data-id="${item.id}" value="${stockPrice}"
              style="width:130px;height:32px;text-align:right;padding:4px 8px;border:1px solid var(--text-gold-dark);border-radius:4px;background:var(--bg-base);color:var(--text-gold-dark);font-weight:700;font-size:13px;"
              title="Quoted Memo Price to customer">
          </div>
        </td>
      `;

      const inp = tr.querySelector('.catalog-memo-quoted-price');
      if (inp) {
        inp.addEventListener('input', updateTotals);
      }

      tbody.appendChild(tr);
    });

    updateTotals();

    if (proceedBtn) {
      proceedBtn.onclick = () => {
        const itemsToSend = [];
        tbody.querySelectorAll('tr').forEach(tr => {
          const id = tr.dataset.itemId;
          const originalItem = items.find(i => String(i.id) === String(id));
          if (!originalItem) return;

          const priceInp = tr.querySelector('.catalog-memo-quoted-price');
          const quotedVal = priceInp ? parseFloat(priceInp.value) : NaN;
          const evalItem = Calc.evaluateItem(originalItem, goldRate, undefined, memoEvalOptions);
          const stockPrice = Math.round(evalItem ? evalItem.sellingPrice : 0);

          const itemCopy = JSON.parse(JSON.stringify(originalItem));
          itemCopy._memoSellingPrice = (!isNaN(quotedVal) && quotedVal >= 0) ? quotedVal : stockPrice;
          itemsToSend.push(itemCopy);
        });

        UI.closeModal('modal-catalog-send-to-memo');

        // Clear catalog selection
        this.selectedItemIds.clear();
        this.updateBulkSelectionUI(this.getAllCatalogItems());
        this.renderCatalogGrid();

        if (window.JewelryMemoController && typeof window.JewelryMemoController.openCreateMemoWithItems === 'function') {
          window.JewelryMemoController.openCreateMemoWithItems(itemsToSend);
        } else {
          UI.showToast("Jewelry Memo Controller not available.", true);
        }
      };
    }

    UI.openModal('modal-catalog-send-to-memo');
  },

  async handleBulkDelete() {
    const count = this.selectedItemIds.size;
    if (count === 0) return;

    // Guard: Check if any selected items are currently out on Memo or already Sold
    const selectedItems = this.getAllCatalogItems().filter(i => this.selectedItemIds.has(i.id));
    const issuedItems = selectedItems.filter(i => i.status === 'Issued' || i.status === 'On Memo');
    if (issuedItems.length > 0) {
      const issuedSkus = issuedItems.map(i => i.sku).slice(0, 3).join(', ') + (issuedItems.length > 3 ? '...' : '');
      UI.showToast(`Cannot delete: ${issuedItems.length} selected item(s) (${issuedSkus}) are currently out on Memo. Return them from memo before deleting.`, true);
      return;
    }
    const soldItems = selectedItems.filter(i => i.status === 'Sold' || DBManager.getSaleByItemId(i.id) || (i.sku && DBManager.getSaleBySku(i.sku)));
    if (soldItems.length > 0) {
      const soldSkus = soldItems.map(i => i.sku).slice(0, 3).join(', ') + (soldItems.length > 3 ? '...' : '');
      UI.showToast(`Cannot delete: ${soldItems.length} selected item(s) (${soldSkus}) have recorded sales. Return/reverse their sales in Sales Ledger first.`, true);
      return;
    }

    UI.confirm(
      `Are you sure you want to delete all ${count} selected jewelry piece(s) from stock?\n\nThis will remove all ${count} pieces permanently. This action cannot be undone.`,
      async () => {
        try {
          const idsToDelete = Array.from(this.selectedItemIds);

          // Animate out selected cards in-place smoothly
          idsToDelete.forEach(id => {
            const card = document.querySelector(`.product-card[data-id="${id}"]`) ||
                         document.querySelector(`.catalog-item-select[data-item-id="${id}"]`)?.closest('.product-card');
            if (card) card.classList.add('item-deleting');
          });

          const initialCount = DBManager.database.items.length;
          // Propagate deletions via DBManager.deleteItem first so indexes and Firestore tombstones stay synchronized
          for (const id of idsToDelete) {
            await DBManager.deleteItem('jewel_catalog_items', id);
          }
          const deletedCount = initialCount - DBManager.database.items.length;

          // Resequence remaining active items
          DBManager.resequenceJewelrySno();

          // Log deletion
          DBManager.addLog("DELETE", "bulk_delete", "Multiple Pieces", `Bulk deleted ${deletedCount} jewelry piece(s) from stock`, []);
          UI.showToast(`Successfully deleted ${deletedCount} stock item(s).`);

          this.selectedItemIds.clear();

          // Remove cards from DOM after animation and update view
          setTimeout(() => {
            idsToDelete.forEach(id => {
              const card = document.querySelector(`.product-card[data-id="${id}"]`) ||
                           document.querySelector(`.catalog-item-select[data-item-id="${id}"]`)?.closest('.product-card');
              if (card && card.parentNode) card.remove();
            });
            this.renderCatalogGrid(true);
            this.renderDashboard();
          }, 280);

          await DBManager.saveVault();
        } catch (err) {
          UI.showToast("Failed to complete bulk deletion: " + err.message, true);
        }
      },
      {
        title: 'Bulk Delete Pieces',
        confirmText: 'Delete All'
      }
    );
  },

  // ==================== EXCEL IMPORT & DUPLICATE VERIFICATION ====================

  importState: {
    parsedItems: [],
    activeTab: 'all',
    selectedIds: new Set()
  },

  initExcelImport() {
    const btnImport = document.getElementById('btn-import-excel-jewelry-catalog');
    const fileInput = document.getElementById('input-import-excel-file');

    if (btnImport && fileInput) {
      btnImport.addEventListener('click', () => {
        const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
        if (!goldRate || goldRate <= 0) {
          UI.showToast("Please set the Universal 24KT Gold Rate at the top of the screen before importing jewelry pieces.", true);
          return;
        }
        fileInput.click();
      });

      fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleExcelFileSelect(e.target.files[0]);
          fileInput.value = ''; // Reset input
        }
      });
    }

    // Modal Controls
    const closeModal = () => UI.closeModal('modal-import-excel-preview');
    const btnClose = document.getElementById('btn-close-excel-import-modal');
    const btnCancel = document.getElementById('btn-excel-import-cancel');
    if (btnClose) btnClose.addEventListener('click', closeModal);
    if (btnCancel) btnCancel.addEventListener('click', closeModal);

    // Filter Tabs
    const tabAll = document.getElementById('tab-excel-import-all');
    const tabNew = document.getElementById('tab-excel-import-new');
    const tabDupes = document.getElementById('tab-excel-import-duplicates');

    if (tabAll && tabNew && tabDupes) {
      tabAll.addEventListener('click', () => {
        this.importState.activeTab = 'all';
        [tabAll, tabNew, tabDupes].forEach(t => t.classList.remove('active'));
        tabAll.classList.add('active');
        this.renderImportPreviewList();
      });

      tabNew.addEventListener('click', () => {
        this.importState.activeTab = 'new';
        [tabAll, tabNew, tabDupes].forEach(t => t.classList.remove('active'));
        tabNew.classList.add('active');
        this.renderImportPreviewList();
      });

      tabDupes.addEventListener('click', () => {
        this.importState.activeTab = 'duplicates';
        [tabAll, tabNew, tabDupes].forEach(t => t.classList.remove('active'));
        tabDupes.classList.add('active');
        this.renderImportPreviewList();
      });
    }

    // Bulk selection button inside import modal
    const btnSelectAllNew = document.getElementById('btn-excel-import-select-all-new');
    if (btnSelectAllNew) {
      btnSelectAllNew.addEventListener('click', () => {
        const newItems = (this.importState.parsedItems || []).filter(item => !item.isDuplicate);
        const allNewSelected = newItems.length > 0 && newItems.every(item => this.importState.selectedIds.has(item.tempId));
        if (allNewSelected) {
          newItems.forEach(item => this.importState.selectedIds.delete(item.tempId));
        } else {
          newItems.forEach(item => this.importState.selectedIds.add(item.tempId));
        }
        this.renderImportPreviewList();
      });
    }

    // Confirm button
    const btnConfirm = document.getElementById('btn-excel-import-confirm');
    if (btnConfirm) {
      btnConfirm.addEventListener('click', () => this.executeExcelImport());
    }
  },

  async handleExcelFileSelect(file) {
    const XLSX = window.XLSX;
    if (!XLSX) {
      UI.showToast("SheetJS Excel library is not available.", true);
      return;
    }

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });

      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        throw new Error("The selected Excel file contains no worksheets.");
      }

      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

      if (!rows || rows.length === 0) {
        throw new Error("The worksheet appears to be empty.");
      }

      const parsedItems = this.parseExcelRows(rows);
      if (parsedItems.length === 0) {
        UI.showToast("No valid jewelry items could be identified in the uploaded Excel file.", true);
        return;
      }

      this.detectDuplicates(parsedItems);

      // Initialize state
      this.importState.parsedItems = parsedItems;
      this.importState.activeTab = 'all';
      this.importState.selectedIds = new Set(
        parsedItems.filter(i => !i.isDuplicate).map(i => i.tempId)
      );

      // Reset tab button states
      const tabAll = document.getElementById('tab-excel-import-all');
      const tabNew = document.getElementById('tab-excel-import-new');
      const tabDupes = document.getElementById('tab-excel-import-duplicates');
      if (tabAll && tabNew && tabDupes) {
        [tabAll, tabNew, tabDupes].forEach(t => t.classList.remove('active'));
        tabAll.classList.add('active');
      }

      UI.openModal('modal-import-excel-preview');
      this.renderImportPreviewList();

    } catch (err) {
      console.error("Excel import error:", err);
      UI.showToast("Failed to parse Excel file: " + err.message, true);
    }
  },

  /**
   * Parse rows from Excel, supporting both multi-row block layouts (like Jewelry 23.04.26.xlsx)
   * and simple tabular layouts.
   *
   * Rules applied:
   *  - Gold / metal weights are rounded to 3 decimal places.
   *  - Stone weights (carats) are rounded to 2 decimal places.
   *  - Wastage is extracted from sheet header if present (B3 = wastage factor e.g. 1.15 → 15%).
   *  - Gold rate at addition is extracted from sheet header if present (B2 = rate per 10g).
   *  - Shape is inferred from the stone description column.
   *  - S.No > 0 check prevents spurious block starts on row 0 or blank sNo cells.
   */
  parseExcelRows(rows) {
    const settingsGoldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const parsed = [];

    // ── Precision helpers ──────────────────────────────────────────────────────
    /** Round to 3 decimal places — for gold / metal weights (grams) */
    const goldWt = (v) => {
      const n = parseRaw(v);
      return parseFloat(n.toFixed(3));
    };

    /** Round to 2 decimal places — for stone weights (carats) */
    const stoneWt = (v) => {
      const n = parseRaw(v);
      return parseFloat(n.toFixed(2));
    };

    /** Parse a raw cell value to a plain float */
    const parseRaw = (v) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = Number(String(v).replace(/[^0-9.-]+/g, ''));
      return isNaN(n) ? 0 : n;
    };

    /** Generic numeric parse (for karats, rates, counts etc.) */
    const num = parseRaw;

    // ── Stone-type helper ──────────────────────────────────────────────────────
    const getStoneType = (str) => {
      const s = String(str).toLowerCase();
      if (s.includes('polki')) return 'Polki';
      if (s.includes('dia') || s.includes('diamond')) return 'Diamond';
      if (s.includes('emd') || s.includes('emerald')) return 'Emerald';
      if (s.includes('ruby') || s.includes('rub')) return 'Ruby';
      if (s.includes('sapphire') || s.includes('sapp')) return 'Sapphire';
      if (s.includes('pearl')) return 'Pearl';
      if (s.includes('tsav') || s.includes('tsavorite')) return 'Tsavorite';
      if (s.includes('spessartite') || s.includes('garnet')) return 'Garnet';
      if (s.includes('amethyst') || s.includes('ame')) return 'Amethyst';
      if (s.includes('tanzanite') || s.includes('tanz')) return 'Tanzanite';
      if (s.includes('citrine')) return 'Citrine';
      if (s.includes('topaz')) return 'Topaz';
      if (s.includes('aqua') || s.includes('aquamarine')) return 'Aquamarine';
      if (s.includes('tourmaline') || s.includes('tour')) return 'Tourmaline';
      return 'Other Stone';
    };

    // ── Stone-shape helper ─────────────────────────────────────────────────────
    const getStoneShape = (str) => {
      const s = String(str).toLowerCase();
      if (s.includes('round') || s.includes('rd') || s.includes(' r ')) return 'Round';
      if (s.includes('oval') || s.includes('ov')) return 'Oval';
      if (s.includes('pear') || s.includes('drop')) return 'Pear';
      if (s.includes('cushion') || s.includes('cush')) return 'Cushion';
      if (s.includes('princess') || s.includes('sq')) return 'Princess';
      if (s.includes('emerald cut') || s.includes('emcut')) return 'Emerald Cut';
      if (s.includes('marquise') || s.includes('mq') || s.includes('nav')) return 'Marquise';
      if (s.includes('heart')) return 'Heart';
      if (s.includes('trillion') || s.includes('tri')) return 'Trillion';
      if (s.includes('baguette') || s.includes('bag')) return 'Baguette';
      if (s.includes('asscher')) return 'Asscher';
      if (s.includes('radiant')) return 'Radiant';
      if (s.includes('half moon') || s.includes('halfmoon')) return 'Half Moon';
      if (s.includes('cab') || s.includes('cabochon')) return 'Cabochon';
      return 'Mixed';
    };

    // ── Category helper ────────────────────────────────────────────────────────
    const guessCategory = (name) => {
      const s = String(name).toLowerCase();
      if (s.includes('earring') || s.includes('ear ring') || s.includes('jhumka') || s.includes('stud') || s.includes('huggies') || s.includes('hoop')) return 'Earrings';
      if (s.includes('ring') || s.includes('band') || s.includes('solitaire')) return 'Rings';
      if (s.includes('pendant') || s.includes('locket')) return 'Pendants';
      if (s.includes('necklace') || s.includes('haar') || s.includes('har')) return 'Necklaces';
      if (s.includes('bracelet') || s.includes('bangle') || s.includes('kada')) return 'Bracelets';
      if (s.includes('set')) return 'Necklaces'; // bridal sets
      return 'Earrings'; // Default fallback
    };

    // ── Detect layout type and extract sheet-level metadata ───────────────────
    //
    // VERIFIED COLUMN LAYOUT (from Jewelry 23.04.26.xlsx, openpyxl inspection):
    //
    //  Pre-header rows (before the "S No." header):
    //    Row idx 1: col0='MTL 24K (10g)', col1=rate_per_10g (e.g. 160000)
    //    Row idx 2: col0='wastage',        col1=factor (e.g. 1.15)
    //
    //  Header row (col indices):
    //    0=S No. | 1=Description by 5 | 2=Date of MFG | 3=Grading(karat) |
    //    4=RowType | 5=Gross WT | 6=Net WT | 7=CTS | 8=@ | 9=Total
    //
    //  Item "MTL" row (S.No > 0):
    //    col0=SNo, col1=Name, col2=Date, col3=Karat, col4='MTL',
    //    col5=GrossWt, col6=NetWt
    //
    //  Stone sub-rows (no S.No, E col = stone name):
    //    col4=StoneName, col7=Carats, col8=@Rate, col9=TotalValue
    //
    //  Labour sub-rows:
    //    col4='labour', col5=LabourAmount
    //
    //  Commission sub-rows:
    //    col4='tk commission', col5=CommissionAmount
    let isBlockLayout = false;
    let headerRowIdx = -1;
    let sheetGoldRate = settingsGoldRate;   // per gram — extracted from row 1
    let sheetWastage = 15;                 // % — extracted from row 2

    for (let r = 0; r < Math.min(rows.length, 20); r++) {
      const row = rows[r];
      const col0 = String(row[0] || '').toLowerCase().trim();
      const col1 = String(row[1] || '').toLowerCase().trim();
      const rowStr = row.map(c => String(c).toLowerCase().trim()).join(' ');

      // Extract gold rate per gram from "MTL 24K (10g)" header row
      if (col0.includes('mtl 24k') || col0.includes('mtl 24kt')) {
        const rateVal = num(row[1]);
        if (rateVal > 0) {
          // The stored value is rate per 10g, convert to per gram
          sheetGoldRate = parseFloat((rateVal / 10).toFixed(2));
        }
      }

      // Extract wastage factor from "wastage" header row
      if (col0 === 'wastage') {
        const wFactor = num(row[1]);
        if (wFactor > 1 && wFactor < 2) {
          // Factor like 1.15 → 15%
          sheetWastage = parseFloat(((wFactor - 1) * 100).toFixed(1));
        } else if (wFactor > 0 && wFactor <= 1) {
          // Plain percentage like 0.15 → 15%
          sheetWastage = parseFloat((wFactor * 100).toFixed(1));
        }
      }

      // Detect the header row: must contain 'S No.' or 'Description by 5' or 'SKU'
      if (rowStr.includes('s no') || rowStr.includes('description by 5') || rowStr.includes('sku')) {
        isBlockLayout = true;
        headerRowIdx = r;
        break;
      }
    }

    const goldRateToUse = sheetGoldRate || settingsGoldRate;

    // ── Helper: extract karat from item name string ───────────────────────────
    // e.g. "Emd Cab & Dia Earrings (14.5 KT)" → 14.5
    const karatFromName = (name) => {
      const m = String(name).match(/(\d+\.?\d*)\s*[kK][tT]/);
      return m ? parseFloat(m[1]) : 18;
    };

    if (isBlockLayout && headerRowIdx !== -1) {
      // ===== PARSE BLOCK LAYOUT =====
      let currentItem = null;

      for (let r = headerRowIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.length === 0) continue;

        // Read each column (with safe fallback to '')
        const col0 = row[0];                                   // A: S.No (number) or ''
        const col1 = String(row[1] || '').trim();              // B: Item name
        const col2 = String(row[2] || '').trim();              // C: Date of manufacture
        const col3 = num(row[3]);                              // D: Karat (grading)
        const col4 = String(row[4] || '').trim().toLowerCase();// E: Row type (MTL / dia / ruby / labour / tk commission …)
        const col5 = goldWt(row[5]);                           // F: Gross WT (grams, 3dp) OR labour amount
        const col6 = goldWt(row[6]);                           // G: Net WT (grams, 3dp)
        const col7 = stoneWt(row[7]);                          // H: Stone carats (2dp)
        const col8 = parseFloat(num(row[8]).toFixed(2));       // I: @ rate per carat
        const col9 = parseFloat(num(row[9]).toFixed(2));       // J: Stone / line total

        const rawCol0 = col0 !== null && col0 !== undefined ? String(col0).trim() : '';
        const sNoNum = Number(rawCol0);
        // A new item starts when A has a non-empty SKU/S.No AND E = 'MTL' (item header row)
        const isNewItem =
          rawCol0 !== '' &&
          rawCol0.toLowerCase() !== 'grand total' &&
          rawCol0.toLowerCase() !== 'total' &&
          col4 === 'mtl';

        if (isNewItem) {
          if (currentItem) parsed.push(currentItem);

          const karat = col3 > 0 ? col3 : karatFromName(col1);

          currentItem = {
            tempId: 'imp_' + parsed.length + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
            name: col1 || `Jewelry Piece #${rawCol0}`,
            sku: rawCol0,   // SKU or sequence from Excel
            category: guessCategory(col1),
            description: col1 + (col2 ? ` (MFG: ${col2})` : ''),
            mfgDate: col2 || '',
            metals: [{
              name: 'Body Component',
              karat: karat,
              weight: col5  // col5 = Gross WT on the MTL row
            }],
            stones: [],
            diamondsPolki: [],
            labourCost: 0,
            wastage: sheetWastage,
            profitPercentage: 40,
            goldRateAtAddition: goldRateToUse,
            commission: { value: 0, isManual: false },
            grossWt: col5,
            netWt: col6
          };

        } else if (currentItem) {
          // ── Sub-rows for the current item ──────────────────────────────────

          if (col4 === 'mtl') {
            // Another MTL sub-row (shouldn't normally happen, but update weights)
            if (col5 > 0) {
              currentItem.grossWt = col5;
              currentItem.metals[0].weight = col5;
            }
            if (col6 > 0) currentItem.netWt = col6;

          } else if (col4 === 'labour') {
            // Labour row — amount is in F (col5)
            if (col5 > 0) currentItem.labourCost = parseFloat(col5.toFixed(2));

          } else if (col4.includes('commission')) {
            // Commission row — amount is in F (col5); treat as manual commission
            if (col5 > 0) {
              currentItem.commission.value = parseFloat(col5.toFixed(2));
              currentItem.commission.isManual = true;
            }

          } else if (col4 === 'wastage') {
            // Wastage override row
            const wasteVal = col5 || 0;
            if (wasteVal > 0) {
              currentItem.wastage = wasteVal > 1
                ? parseFloat(((wasteVal - 1) * 100).toFixed(1))
                : parseFloat((wasteVal * 100).toFixed(1));
            }

          } else if (col4 !== '') {
            // Stone row — E = stone name/type, H = carats, I = @ rate, J = total
            const stoneType = getStoneType(col4);
            const stoneShape = getStoneShape(col4);
            const wt = col7;    // carats (2dp)
            const rate = col8;    // @ per carat
            // Use stored total if available; otherwise compute from wt × rate
            const val = col9 > 0
              ? col9
              : (wt > 0 && rate > 0 ? parseFloat((wt * rate).toFixed(2)) : 0);

            if (wt > 0) {
              const comp = {
                type: stoneType,
                shape: stoneShape,
                pieces: 1,
                weight: wt,
                ratePerCarat: rate,
                totalValue: val
              };
              if (stoneType === 'Diamond' || stoneType === 'Polki') {
                currentItem.diamondsPolki.push(comp);
              } else {
                currentItem.stones.push(comp);
              }
            }
          }
        }
      }

      // Push last item
      if (currentItem) parsed.push(currentItem);

    } else {
      // ===== PARSE STANDARD TABULAR LAYOUT =====
      let headerIdx = 0;
      let colMap = {
        name: -1, sku: -1, category: -1, karat: -1,
        gross: -1, net: -1, stoneCts: -1, stonePcs: -1,
        stoneRate: -1, stoneDesc: -1, labour: -1, wastage: -1, rate: -1
      };

      for (let r = 0; r < Math.min(rows.length, 15); r++) {
        const row = rows[r].map(c => String(c).toLowerCase().trim());
        row.forEach((cell, ci) => {
          if (cell.includes('name') || cell.includes('desc') || cell.includes('title')) colMap.name = ci;
          if ((cell.includes('sku') || cell.includes('s.no') || cell.includes('code')) && colMap.sku === -1) colMap.sku = ci;
          if (cell.includes('cat')) colMap.category = ci;
          if ((cell.includes('karat') || (cell.includes('kt') && !cell.includes('stock'))) && colMap.karat === -1) colMap.karat = ci;
          if ((cell.includes('gross') || cell === 'gr wt') && colMap.gross === -1) colMap.gross = ci;
          if ((cell.includes('net wt') || cell === 'net') && colMap.net === -1) colMap.net = ci;
          if ((cell.includes('cts') || cell.includes('carat') || cell.includes('stone wt')) && colMap.stoneCts === -1) colMap.stoneCts = ci;
          if ((cell.includes('pcs') || cell.includes('pieces')) && colMap.stonePcs === -1) colMap.stonePcs = ci;
          if ((cell === '@' || cell.includes('rate') || cell.includes('@ rate')) && colMap.stoneRate === -1) colMap.stoneRate = ci;
          if ((cell.includes('stone desc') || cell.includes('stone type')) && colMap.stoneDesc === -1) colMap.stoneDesc = ci;
          if ((cell.includes('labour') || cell.includes('making')) && colMap.labour === -1) colMap.labour = ci;
          if (cell.includes('wastage') && colMap.wastage === -1) colMap.wastage = ci;
        });

        if (colMap.name !== -1 || colMap.gross !== -1 || colMap.sku !== -1) {
          headerIdx = r;
          break;
        }
      }

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.length === 0) continue;

        const nameVal = colMap.name !== -1 ? String(row[colMap.name] || '').trim() : '';
        const grossVal = colMap.gross !== -1 ? goldWt(row[colMap.gross]) : 0;
        const netVal = colMap.net !== -1 ? goldWt(row[colMap.net]) : 0;

        if (!nameVal && grossVal === 0 && netVal === 0) continue;

        const skuVal = colMap.sku !== -1 ? String(row[colMap.sku] || '').trim() : '';
        const karatVal = colMap.karat !== -1 ? num(row[colMap.karat]) : 18;
        const catVal = colMap.category !== -1 ? String(row[colMap.category] || '').trim() : '';
        const labourVal = colMap.labour !== -1 ? parseFloat(num(row[colMap.labour]).toFixed(2)) : 0;
        const wastageVal = colMap.wastage !== -1 ? num(row[colMap.wastage]) : sheetWastage;
        const stoneCts = colMap.stoneCts !== -1 ? stoneWt(row[colMap.stoneCts]) : 0;
        const stonePcs = colMap.stonePcs !== -1 ? Math.round(num(row[colMap.stonePcs])) : 0;
        const stoneRate = colMap.stoneRate !== -1 ? parseFloat(num(row[colMap.stoneRate]).toFixed(2)) : 0;
        const stoneDescVal = colMap.stoneDesc !== -1 ? String(row[colMap.stoneDesc] || '').trim() : '';

        const effWastage = wastageVal > 1 ? parseFloat(((wastageVal - 1) * 100).toFixed(1)) : wastageVal;

        const item = {
          tempId: 'imp_' + parsed.length + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
          name: nameVal || `Jewelry Item #${parsed.length + 1}`,
          sku: skuVal,
          category: catVal || guessCategory(nameVal),
          description: nameVal,
          metals: [{
            name: 'Body Component',
            karat: karatVal || 18,
            weight: grossVal || netVal || 0
          }],
          stones: [],
          diamondsPolki: [],
          labourCost: labourVal,
          wastage: effWastage || sheetWastage,
          profitPercentage: 40,
          goldRateAtAddition: goldRateToUse,
          commission: { value: 0, isManual: false },
          grossWt: grossVal,
          netWt: netVal
        };

        if (stoneCts > 0) {
          const stoneSource = stoneDescVal || nameVal;
          const stoneType = getStoneType(stoneSource);
          const stoneShape = getStoneShape(stoneSource);
          const effRate = stoneRate > 0 ? stoneRate : 0;
          const stoneComp = {
            type: stoneType,
            shape: stoneShape,
            pieces: stonePcs || 1,
            weight: stoneCts,
            ratePerCarat: effRate,
            totalValue: parseFloat((stoneCts * effRate).toFixed(2))
          };
          if (stoneType === 'Diamond' || stoneType === 'Polki') {
            item.diamondsPolki.push(stoneComp);
          } else {
            item.stones.push(stoneComp);
          }
        }

        parsed.push(item);
      }
    }

    return parsed;
  },

  /**
   * Check for duplicate items in database based on SKU or exact weights & details.
   */
  detectDuplicates(parsedItems) {
    const existingItems = DBManager.getItems();

    parsedItems.forEach(parsed => {
      let isDup = false;
      let reason = '';
      let dupStatus = '';

      const pGross = parsed.grossWt || (parsed.metals[0] ? parsed.metals[0].weight : 0);
      const pNet = parsed.netWt || (parsed.metals[0] ? parsed.metals[0].weight : 0);
      const pKarat = parsed.metals[0] ? Number(parsed.metals[0].karat) : 18;
      const pName = (parsed.name || '').toLowerCase().trim();

      for (const exist of existingItems) {
        // 1. Check SKU match
        if (parsed.sku && exist.sku && parsed.sku.toLowerCase().trim() === exist.sku.toLowerCase().trim()) {
          isDup = true;
          dupStatus = exist.status || 'In Stock';
          if (exist.status === 'Sold') {
            reason = `Already SOLD to ${exist.soldTo || 'client'} on ${exist.soldDate || 'past date'} (SKU: "${exist.sku}")`;
          } else if (exist.status === 'Issued') {
            reason = `Currently OUT ON MEMO ${exist.issuedMemoNumber || ''} to ${exist.issuedTo || 'client'} (SKU: "${exist.sku}")`;
          } else {
            reason = `Existing active item in inventory with matching SKU "${exist.sku}" (${exist.name})`;
          }
          break;
        }

        // 2. Check exact weights & details match
        const eNetMetals = Calc.getNetMetals(exist);
        const eGross = (exist.metals || []).reduce((s, m) => s + Number(m.weight || 0), 0);
        const eNet = eNetMetals.reduce((s, m) => s + Number(m.netWeight || 0), 0);
        const eKarat = exist.metals && exist.metals[0] ? Number(exist.metals[0].karat) : 18;
        const eName = (exist.name || '').toLowerCase().trim();

        const grossMatch = Math.abs(pGross - eGross) < 0.01;
        const netMatch = Math.abs(pNet - eNet) < 0.01;
        const karatMatch = pKarat === eKarat;
        const nameMatch = pName === eName || (pName && eName && (pName.includes(eName) || eName.includes(pName)));

        if (grossMatch && netMatch && karatMatch && nameMatch) {
          isDup = true;
          dupStatus = exist.status || 'In Stock';
          if (exist.status === 'Sold') {
            reason = `Exact details match piece "${exist.name}" that was ALREADY SOLD to ${exist.soldTo || 'client'} on ${exist.soldDate || 'past date'}`;
          } else if (exist.status === 'Issued') {
            reason = `Exact details match piece "${exist.name}" currently OUT ON MEMO ${exist.issuedMemoNumber || ''} to ${exist.issuedTo || 'client'}`;
          } else {
            reason = `Exact details match existing active piece "${exist.name}" (Gross: ${eGross}g, Net: ${eNet}g, Karat: ${eKarat}KT)`;
          }
          break;
        }
      }

      parsed.isDuplicate = isDup;
      parsed.duplicateStatus = dupStatus;
      parsed.duplicateReason = reason;
    });
  },

  /**
   * Render the list of items in the Excel Import Preview modal.
   */
  renderImportPreviewList() {
    const container = document.getElementById('excel-import-items-container');
    const banner = document.getElementById('excel-import-stats-banner');
    if (!container) return;

    const items = this.importState.parsedItems;
    const tab = this.importState.activeTab;

    // Filter items according to active tab
    let visibleItems = items;
    if (tab === 'new') {
      visibleItems = items.filter(i => !i.isDuplicate);
    } else if (tab === 'duplicates') {
      visibleItems = items.filter(i => i.isDuplicate);
    }

    // Counts
    const totalCount = items.length;
    const newCount = items.filter(i => !i.isDuplicate).length;
    const dupeCount = items.filter(i => i.isDuplicate).length;

    document.getElementById('count-import-all').textContent = totalCount;
    document.getElementById('count-import-new').textContent = newCount;
    document.getElementById('count-import-duplicates').textContent = dupeCount;

    // Stats Banner HTML
    if (banner) {
      banner.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px;">
          <div style="font-size: 20px;">📊</div>
          <div>
            <div style="font-weight: 700; font-size: 14px;">Parsed ${totalCount} Item(s) from Excel</div>
            <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">
              <span style="color: var(--success-green); font-weight: 600;">${newCount} New Item(s) ready</span> &bull; 
              <span style="color: #e65100; font-weight: 600;">${dupeCount} Duplicate(s) auto-skipped</span>
            </div>
          </div>
        </div>
        ${dupeCount > 0 ? `
          <div style="font-size: 11px; background: rgba(230, 81, 0, 0.1); color: #e65100; padding: 6px 12px; border-radius: 6px; border: 1px solid rgba(230, 81, 0, 0.2); font-weight: 600;">
            ⚠️ Exact duplicate items detected in database are unchecked to prevent stock duplication.
          </div>
        ` : ''}
      `;
    }

    if (visibleItems.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 30px; color: var(--text-muted); font-size: 13px;">
          No items found in this category tab.
        </div>
      `;
      this.updateImportSelectionFooter();
      return;
    }

    let html = '';
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);

    visibleItems.forEach((item) => {
      const isSelected = this.importState.selectedIds.has(item.tempId);
      const evalRes = Calc.evaluateItem(item, goldRate);
      const totalStoneCts = [...(item.stones || []), ...(item.diamondsPolki || [])].reduce((s, x) => s + Number(x.weight || 0), 0);
      const karat = item.metals && item.metals[0] ? item.metals[0].karat : 18;

      html += `
        <div class="import-item-card ${item.isDuplicate ? 'is-duplicate' : ''} ${isSelected ? 'is-selected' : ''}" id="card-imp-${item.tempId}">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
            <div style="display: flex; align-items: flex-start; gap: 12px; flex: 1; min-width: 250px;">
              <input type="checkbox" id="chk-imp-${item.tempId}" 
                style="width: 18px; height: 18px; margin-top: 3px; accent-color: var(--text-gold-dark); cursor: pointer;"
                ${isSelected ? 'checked' : ''}
                onchange="Catalog.toggleImportItemSelection('${item.tempId}', this.checked)" />
              
              <div style="flex: 1;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <strong style="font-size: 14px; color: var(--text-main);">${UI.escapeHtml(item.name)}</strong>
                  ${item.isDuplicate
          ? (item.duplicateStatus === 'Sold'
              ? `<span class="badge-import-status" style="background:rgba(239,68,68,0.15);color:#ef4444;font-weight:700;">Already Sold - Skipped</span>`
              : item.duplicateStatus === 'Issued'
                ? `<span class="badge-import-status" style="background:rgba(59,130,246,0.15);color:#38bdf8;font-weight:700;">Out on Memo - Skipped</span>`
                : `<span class="badge-import-status badge-import-duplicate">Duplicate - Skipped</span>`)
          : `<span class="badge-import-status badge-import-new">Ready to Import</span>`}
                  <span style="font-size: 11px; background: var(--bg-base); border: 1px solid var(--border-light); padding: 2px 8px; border-radius: 4px; font-weight: 600; color: var(--text-muted);">${UI.escapeHtml(item.category)}</span>
                </div>

                ${item.isDuplicate ? `
                  <div style="font-size: 11px; color: ${item.duplicateStatus === 'Sold' ? '#ef4444' : (item.duplicateStatus === 'Issued' ? '#38bdf8' : '#e65100')}; margin-top: 4px; font-weight: 600;">
                    ⚠️ ${UI.escapeHtml(item.duplicateReason)}
                  </div>
                ` : ''}

                <div style="display: flex; gap: 16px; font-size: 12px; color: var(--text-muted); margin-top: 6px; flex-wrap: wrap;">
                  <span>Karat: <strong style="color: var(--text-main);">${karat}KT</strong></span>
                  <span>Gross Wt: <strong style="color: var(--text-main);">${(item.grossWt || 0).toFixed(3)}g</strong></span>
                  <span>Net Wt: <strong style="color: var(--text-main);">${(item.netWt || 0).toFixed(3)}g</strong></span>
                  <span>Stones: <strong style="color: var(--text-main);">${totalStoneCts.toFixed(2)} cts</strong></span>
                  <span>Calc. Valuation: <strong style="color: var(--text-gold-dark);">₹${Math.round(evalRes.marketCostPrice).toLocaleString('en-IN')}</strong></span>
                  ${item.commission && item.commission.isManual && item.commission.value > 0
          ? `<span>Sheet Total: <strong style="color: #4caf7d;">₹${Math.round(item.commission.value).toLocaleString('en-IN')}</strong></span>`
          : ''}
                </div>
              </div>
            </div>

            <button type="button" class="btn btn-secondary" style="font-size: 11px; padding: 4px 10px; height: 32px;"
              onclick="Catalog.toggleImportEditDrawer('${item.tempId}')">
              ✏️ Verify / Edit
            </button>
          </div>

          <!-- INLINE EDIT DRAWER -->
          <div id="drawer-imp-${item.tempId}" style="display: none; margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--border-light); background: var(--bg-base); padding: 12px; border-radius: 6px;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; margin-bottom: 8px; color: var(--text-muted);">Verify Item Details</div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px;">
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Item Name</label>
                <input type="text" value="${UI.escapeHtml(item.name)}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'name', this.value)" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">SKU Code</label>
                <input type="text" value="${UI.escapeHtml(item.sku || '')}" placeholder="Auto-generated if empty" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'sku', this.value)" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Category</label>
                <select style="width: 100%; padding: 4px 8px; font-size: 12px;" onchange="Catalog.updateImportItemField('${item.tempId}', 'category', this.value)">
                  <option value="Earrings" ${item.category === 'Earrings' ? 'selected' : ''}>Earrings</option>
                  <option value="Rings" ${item.category === 'Rings' ? 'selected' : ''}>Rings</option>
                  <option value="Pendants" ${item.category === 'Pendants' ? 'selected' : ''}>Pendants</option>
                  <option value="Necklaces" ${item.category === 'Necklaces' ? 'selected' : ''}>Necklaces</option>
                  <option value="Bracelets" ${item.category === 'Bracelets' ? 'selected' : ''}>Bracelets</option>
                  <option value="Other" ${item.category === 'Other' ? 'selected' : ''}>Other</option>
                </select>
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Karat</label>
                <input type="number" step="0.1" value="${karat}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'karat', Number(this.value))" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Gross Weight (g) <span style="color:var(--text-muted); font-weight:400;">3dp</span></label>
                <input type="number" step="0.001" value="${Number(item.grossWt || 0).toFixed(3)}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'grossWt', Number(this.value))" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Net Weight (g) <span style="color:var(--text-muted); font-weight:400;">3dp</span></label>
                <input type="number" step="0.001" value="${Number(item.netWt || 0).toFixed(3)}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'netWt', Number(this.value))" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Wastage (%)</label>
                <input type="number" step="0.1" value="${Number(item.wastage || 15).toFixed(1)}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'wastage', Number(this.value))" />
              </div>
              <div>
                <label style="font-size: 10px; font-weight: 600; display: block; margin-bottom: 2px;">Labour Cost (₹)</label>
                <input type="number" value="${Number(item.labourCost || 0).toFixed(2)}" style="width: 100%; padding: 4px 8px; font-size: 12px;"
                  onchange="Catalog.updateImportItemField('${item.tempId}', 'labourCost', Number(this.value))" />
              </div>
            </div>
            ${(item.stones.length > 0 || item.diamondsPolki.length > 0) ? `
              <div style="margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--border-light);">
                <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px;">Parsed Stones</div>
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                  ${[...item.stones, ...item.diamondsPolki].map(s => `
                    <span style="font-size: 11px; background: var(--bg-base); border: 1px solid var(--border-light); border-radius: 4px; padding: 3px 8px;">
                      <strong>${UI.escapeHtml(s.type)}</strong> ${UI.escapeHtml(s.shape)} · ${Number(s.weight).toFixed(2)} cts × ${s.pieces} pcs · ₹${s.ratePerCarat}/ct
                    </span>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
    this.updateImportSelectionFooter();
  },

  toggleImportItemSelection(tempId, isChecked) {
    if (isChecked) {
      this.importState.selectedIds.add(tempId);
    } else {
      this.importState.selectedIds.delete(tempId);
    }
    const card = document.getElementById(`card-imp-${tempId}`);
    if (card) {
      if (isChecked) card.classList.add('is-selected');
      else card.classList.remove('is-selected');
    }
    this.updateImportSelectionFooter();
  },

  toggleImportEditDrawer(tempId) {
    const drawer = document.getElementById(`drawer-imp-${tempId}`);
    if (drawer) {
      drawer.style.display = drawer.style.display === 'none' ? 'block' : 'none';
    }
  },

  updateImportItemField(tempId, field, value) {
    const item = this.importState.parsedItems.find(i => i.tempId === tempId);
    if (!item) return;

    if (field === 'name') {
      item.name = value.trim() || item.name;
    } else if (field === 'sku') {
      item.sku = value.trim();
    } else if (field === 'category') {
      item.category = value;
    } else if (field === 'karat') {
      if (item.metals && item.metals[0]) item.metals[0].karat = Number(value);
    } else if (field === 'grossWt') {
      // Gold weight: always 3 decimal places
      const wt = parseFloat(Number(value).toFixed(3));
      item.grossWt = wt;
      if (item.metals && item.metals[0]) item.metals[0].weight = wt;
    } else if (field === 'netWt') {
      // Net weight: always 3 decimal places
      item.netWt = parseFloat(Number(value).toFixed(3));
    } else if (field === 'labourCost') {
      item.labourCost = parseFloat(Number(value).toFixed(2));
    } else if (field === 'wastage') {
      item.wastage = parseFloat(Number(value).toFixed(1));
    }

    // Re-check duplicates after manual detail change
    this.detectDuplicates([item]);
    this.renderImportPreviewList();
  },

  updateImportSelectionFooter() {
    const count = this.importState.selectedIds.size;
    const countEl = document.getElementById('excel-import-selection-count');
    const btnConfirm = document.getElementById('btn-excel-import-confirm');
    const btnSelectAllNew = document.getElementById('btn-excel-import-select-all-new');

    if (countEl) {
      countEl.textContent = `${count} item(s) selected for import`;
    }
    if (btnConfirm) {
      btnConfirm.disabled = (count === 0);
      btnConfirm.textContent = `Confirm & Import (${count}) Items`;
    }
    if (btnSelectAllNew && this.importState && this.importState.parsedItems) {
      const newItems = this.importState.parsedItems.filter(item => !item.isDuplicate);
      const allNewSelected = newItems.length > 0 && newItems.every(item => this.importState.selectedIds.has(item.tempId));
      btnSelectAllNew.textContent = allNewSelected ? 'Deselect All' : 'Select All New';
    }
  },

  async executeExcelImport() {
    const selectedIds = this.importState.selectedIds;
    if (selectedIds.size === 0) {
      UI.showToast("Please select at least one item to import.", true);
      return;
    }

    const selectedItems = this.importState.parsedItems.filter(i => selectedIds.has(i.tempId));
    const allExistingItems = DBManager.getItems();
    const allExistingSkus = new Set(allExistingItems.map(i => i.sku));

    // Category → prefix map (same as manual SKU generator in ui.js)
    const CAT_PREFIXES = {
      'Earrings': 'EAR-',
      'Rings': 'RNG-',
      'Necklaces': 'NCK-',
      'Bracelets': 'BRC-',
      'Pendants': 'PND-',
      'Other': 'JWL-'
    };

    // Track max SKU number per category across both existing DB AND already-assigned in this batch
    const catMaxNum = {};
    allExistingItems.forEach(item => {
      const cat = item.category || 'Other';
      const prefix = CAT_PREFIXES[cat] || 'JWL-';
      if (item.sku && item.sku.startsWith(prefix)) {
        const m = item.sku.match(/(\d+)$/);
        if (m) {
          catMaxNum[cat] = Math.max(catMaxNum[cat] || 0, parseInt(m[1], 10));
        }
      }
    });

    const nextSkuForCategory = (cat) => {
      const prefix = CAT_PREFIXES[cat] || 'JWL-';
      catMaxNum[cat] = (catMaxNum[cat] || 0) + 1;
      let num = catMaxNum[cat];
      let sku = `${prefix}${String(num).padStart(2, '0')}`;
      // Ensure no collision with existing SKUs (very unlikely but safe)
      while (allExistingSkus.has(sku)) {
        num++;
        catMaxNum[cat] = num;
        sku = `${prefix}${String(num).padStart(2, '0')}`;
      }
      allExistingSkus.add(sku);
      return sku;
    };

    let importedCount = 0;
    const importedRecords = [];
    const now = new Date().toISOString();

    selectedItems.forEach((item, index) => {
      // Generate ID
      const newItemId = 'item_' + Date.now() + '_' + index + '_' + Math.floor(Math.random() * 1000);

      // Always generate a fresh category-based SKU for imported items
      const finalSku = nextSkuForCategory(item.category || 'Other');

      const itemGrossWeight = Number(item.grossWeight || item.grossWt || item.metals?.[0]?.weight || 0);
      const itemKarat = Number(item.karat || item.metals?.[0]?.karat || 18);
      const normalizedCategory = this.normalizeCategory(item.category || 'Other');

      const finalItem = {
        id: newItemId,
        name: item.name,
        sku: finalSku,
        category: normalizedCategory,
        description: item.description || item.name,
        image: null,
        grossWeight: itemGrossWeight,
        karat: itemKarat,
        status: 'In Stock',
        metals: item.metals && item.metals.length > 0 ? item.metals : [{ name: 'Body Component', karat: itemKarat, weight: itemGrossWeight }],
        stones: item.stones || [],
        diamondsPolki: item.diamondsPolki || [],
        labourCost: Number(item.labourCost || 0),
        wastage: Number(item.wastage !== undefined ? item.wastage : 15),
        profitPercentage: Number(item.profitPercentage || 40),
        goldRateAtAddition: Number(item.goldRateAtAddition || 0),
        commission: {
          value: Number(item.commission ? item.commission.value : 0),
          isManual: false
        },
        createdAt: now,
        updatedAt: now
      };

      // Recalculate commission cache
      const evaluation = Calc.evaluateItem(finalItem, finalItem.goldRateAtAddition);
      finalItem.commission.value = evaluation.commissionValue;

      // Add log & push to db
      DBManager.addLog("ADD", finalItem.id, finalItem.name, `Imported piece from Excel: ${finalItem.name} (SKU: ${finalItem.sku})`, []);
      DBManager.database.items.push(finalItem);
      importedRecords.push(finalItem);
      importedCount++;
    });

    // Resequence jewelry serial numbers after import before syncing items to cloud
    DBManager.resequenceJewelrySno();
    importedRecords.forEach(rec => {
      DBManager.saveItem('jewel_catalog_items', rec);
    });

    try {
      UI.closeModal('modal-import-excel-preview');
      App.refreshAllDisplays();
      if (window.CloudSync && typeof window.CloudSync.queueSync === 'function') {
        window.CloudSync.queueSync(200);
      }
      await DBManager.saveVault();
      UI.showToast(`Successfully imported ${importedCount} jewelry item(s) into stock!`);
    } catch (err) {
      UI.showToast("Import error: " + err.message, true);
    }
  },

  // ── Presentation & Client Showcase Module ────────────────────────────────────

  slideshowState: {
    items: [],
    currentIndex: 0,
    title: '',
    priceMode: 'selling',
    multiplier: 1.0,
    customProfitPct: 40.0,
    theme: 'gold'
  },

  presentationPreviewItems: [],

  getPresentationItemPrice(item, goldRate, priceMode = 'selling', multiplier = 1.0, customProfitPct = 40.0) {
    if (priceMode === 'hide') return null;
    if (priceMode === 'custom_profit') {
      const pct = (Number.isFinite(Number(customProfitPct)) && Number(customProfitPct) >= 0)
        ? Number(customProfitPct)
        : 40.0;
      const customEval = Calc.evaluateItem(item, goldRate, undefined, { profitPercentage: pct });
      return Math.round(customEval ? (customEval.sellingPrice || 0) : 0);
    }
    const stdEval = item.evaluation || Calc.evaluateItem(item, goldRate);
    if (priceMode === 'custom') {
      const baseMarketCost = stdEval ? (stdEval.marketCostPrice || stdEval.grandTotal || 0) : 0;
      const mult = (Number.isFinite(Number(multiplier)) && Number(multiplier) > 0) ? Number(multiplier) : 1.0;
      return Math.round(baseMarketCost * mult);
    }
    return Math.round(stdEval ? (stdEval.sellingPrice || 0) : 0);
  },

  renderPresentationItemsList() {
    const container = document.getElementById('presentation-items-list-container');
    if (!container) return;

    const selectedItems = this.presentationPreviewItems || [];
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const priceMode = document.getElementById('presentation-price-mode')?.value || 'selling';
    const multiplier = parseFloat(document.getElementById('presentation-price-multiplier')?.value || '1.0');
    const customProfitRaw = String(document.getElementById('presentation-custom-profit-pct')?.value ?? '').trim();
    const customProfitParsed = customProfitRaw === '' ? NaN : Number(customProfitRaw);
    const customProfitPct = (Number.isFinite(customProfitParsed) && customProfitParsed >= 0) ? customProfitParsed : 40.0;

    container.replaceChildren();
    selectedItems.forEach((item) => {
      const serialNumber = item.sno || this.getItemSno(item);
      const row = document.createElement('div');
      row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; background: var(--bg-card); border: 1px solid var(--border-light); border-radius: 4px; font-size: 12px;';

      const thumbHtml = item.image
        ? `<img src="${item.image}" style="width: 32px; height: 32px; object-fit: cover; border-radius: 4px; border: 1px solid var(--border-light);">`
        : `<div style="width: 32px; height: 32px; background: var(--bg-base); border-radius: 4px; display: flex; align-items: center; justify-content: center; font-size: 9px; color: var(--text-muted);">No Pic</div>`;

      const displayPrice = this.getPresentationItemPrice(item, goldRate, priceMode, multiplier, customProfitPct);
      const priceText = displayPrice === null
        ? 'Price Hidden'
        : `₹${displayPrice.toLocaleString('en-IN')}`;

      row.innerHTML = `
        <div style="display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0;">
          <span style="font-weight: 800; font-size: 11px; color: var(--text-gold-dark); background: var(--bg-base); border: 1px solid var(--border-light); padding: 2px 6px; border-radius: 4px; flex-shrink: 0;">S.No: ${serialNumber}</span>
          ${thumbHtml}
          <div style="min-width: 0; flex: 1;">
            <div style="font-weight: 700; color: var(--text-gold-dark); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${UI.escapeHtml(item.sku || '')} — <span style="color: var(--text-main); font-weight: 600;">${UI.escapeHtml(item.name || '')}</span></div>
            <div style="font-size: 10px; color: var(--text-muted);">${item.category || ''} | Gross: ${(item.grossWt || item.grossWeight || item.metals?.[0]?.weight || 0).toFixed(3)}g</div>
          </div>
        </div>
        <div style="font-weight: 700; color: ${displayPrice === null ? 'var(--text-muted)' : 'var(--text-gold-dark)'}; flex-shrink: 0; margin-left: 10px;">${priceText}</div>
      `;
      container.appendChild(row);
    });
  },

  initPresentation() {
    const btnShare = document.getElementById('btn-share-presentation');
    const closeTriggers = document.querySelectorAll('.modal-close-trigger-jewelry-presentation');
    closeTriggers.forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal('modal-jewelry-presentation'));
    });

    if (btnShare) {
      btnShare.addEventListener('click', () => this.openPresentationModal());
    }

    const priceModeSel = document.getElementById('presentation-price-mode');
    const multInput = document.getElementById('presentation-price-multiplier');
    const multLabel = document.getElementById('presentation-multiplier-label');
    const customProfitInput = document.getElementById('presentation-custom-profit-pct');

    const updateMultHelper = () => {
      const helper = document.getElementById('presentation-multiplier-help');
      if (!helper || !multInput) return;
      const val = parseFloat(multInput.value);

      if (multLabel) {
        multLabel.textContent = "Markup on Cost (× Market Cost Price — not Selling Price)";
      }

      if (isNaN(val) || val <= 0) {
        helper.textContent = "Please enter a valid multiplier (e.g. 1.25 on Market Cost Price)";
        return;
      }
      const pct = Math.round((val - 1.0) * 1000) / 10;
      const sign = pct >= 0 ? `+${pct}%` : `${pct}%`;
      helper.textContent = `Applied on: Market Cost Price • Multiplier ${val.toFixed(2)}x = ${sign} margin on Market Cost Price`;
    };

    const updateCustomProfitHelper = () => {
      const helper = document.getElementById('presentation-custom-profit-help');
      if (!helper || !customProfitInput) return;
      const raw = String(customProfitInput.value ?? '').trim();
      const val = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(val) || val < 0) {
        helper.textContent = "Please enter a valid profit margin % (0 or higher)";
        return;
      }
      helper.textContent = `Profit ${val.toFixed(1)}% applied strictly on non-emerald cost • Emeralds added at 1.0x without markup`;
    };

    if (priceModeSel) {
      priceModeSel.addEventListener('change', (e) => {
        const multGroup = document.getElementById('group-presentation-multiplier');
        const customProfitGroup = document.getElementById('group-presentation-custom-profit');
        const mode = e.target.value;
        if (multGroup) {
          multGroup.style.display = mode === 'custom' ? 'block' : 'none';
        }
        if (customProfitGroup) {
          customProfitGroup.style.display = mode === 'custom_profit' ? 'block' : 'none';
        }
        updateMultHelper();
        updateCustomProfitHelper();
        this.renderPresentationItemsList();
      });
    }

    if (multInput) {
      multInput.addEventListener('input', () => {
        updateMultHelper();
        this.renderPresentationItemsList();
      });
      multInput.addEventListener('change', () => {
        updateMultHelper();
        this.renderPresentationItemsList();
      });
    }

    if (customProfitInput) {
      customProfitInput.addEventListener('input', () => {
        updateCustomProfitHelper();
        this.renderPresentationItemsList();
      });
      customProfitInput.addEventListener('change', () => {
        updateCustomProfitHelper();
        this.renderPresentationItemsList();
      });
    }

    const btnStartSlideshow = document.getElementById('btn-start-slideshow');
    if (btnStartSlideshow) {
      btnStartSlideshow.addEventListener('click', () => this.launchSlideshow());
    }

    const btnExportPdf = document.getElementById('btn-export-presentation-pdf');
    if (btnExportPdf) {
      btnExportPdf.addEventListener('click', () => this.exportPresentationPdf());
    }

    const btnSlideshowExportPdf = document.getElementById('btn-slideshow-export-pdf');
    if (btnSlideshowExportPdf) {
      btnSlideshowExportPdf.addEventListener('click', () => this.exportPresentationPdf());
    }

    // Slideshow control listeners
    const btnPrev = document.getElementById('btn-slideshow-prev');
    const btnNext = document.getElementById('btn-slideshow-next');
    const btnClose = document.getElementById('btn-slideshow-close');

    if (btnPrev) btnPrev.addEventListener('click', () => this.navigateSlide(-1));
    if (btnNext) btnNext.addEventListener('click', () => this.navigateSlide(1));
    if (btnClose) btnClose.addEventListener('click', () => this.closeSlideshow());

    window.addEventListener('keydown', (e) => {
      const slideshowModal = document.getElementById('modal-jewelry-slideshow');
      if (slideshowModal && !slideshowModal.classList.contains('hidden')) {
        if (e.key === 'ArrowLeft') this.navigateSlide(-1);
        if (e.key === 'ArrowRight') this.navigateSlide(1);
        if (e.key === 'Escape') this.closeSlideshow();
      }
    });
  },

  openPresentationModal() {
    const selectedCount = this.selectedItemIds.size;
    if (selectedCount === 0) {
      UI.showToast("Please select at least one jewelry item to present.", true);
      return;
    }

    const allItems = this.getAllCatalogItems();
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    let selectedItems = allItems.filter(item => this.selectedItemIds.has(item.id));

    // Exclude previously sold items so client presentation never includes sold pieces
    const initialCount = selectedItems.length;
    selectedItems = selectedItems.filter(item => item.status !== 'Sold');

    if (selectedItems.length === 0) {
      UI.showToast("The selected item(s) are already sold and cannot be added to a client presentation.", true);
      return;
    }

    if (selectedItems.length < initialCount) {
      const excluded = initialCount - selectedItems.length;
      UI.showToast(`Excluded ${excluded} previously sold piece${excluded > 1 ? 's' : ''} from client presentation.`);
    }

    // Map to shallow copies so live DBManager items are never mutated with transient evaluation fields
    const previewCopies = selectedItems.map(item => ({
      ...item,
      evaluation: Calc.evaluateItem(item, goldRate)
    }));

    this.presentationPreviewItems = previewCopies;
    this.slideshowState.items = [];

    // Inherit active Catalog Custom Profit % (Excluding Emeralds) if turned on
    const activeCatalogProfit = this.getActiveCustomProfitMargin();
    const priceModeSel = document.getElementById('presentation-price-mode');
    const customProfitInput = document.getElementById('presentation-custom-profit-pct');
    const customProfitGroup = document.getElementById('group-presentation-custom-profit');
    const multGroup = document.getElementById('group-presentation-multiplier');

    if (activeCatalogProfit !== null && priceModeSel && customProfitInput) {
      priceModeSel.value = 'custom_profit';
      customProfitInput.value = Number(activeCatalogProfit).toFixed(1);
    }

    const activeMode = priceModeSel ? priceModeSel.value : 'selling';
    if (customProfitGroup) {
      customProfitGroup.style.display = activeMode === 'custom_profit' ? 'block' : 'none';
    }
    if (multGroup) {
      multGroup.style.display = activeMode === 'custom' ? 'block' : 'none';
    }

    const countInput = document.getElementById('presentation-item-count');
    if (countInput) countInput.value = `${selectedItems.length} item(s) selected`;

    const summaryCount = document.getElementById('presentation-items-summary-count');
    if (summaryCount) summaryCount.textContent = `${selectedItems.length} item(s)`;

    // Populate item list container dynamically according to current pricing mode
    this.renderPresentationItemsList();

    UI.openModal('modal-jewelry-presentation');
  },

  launchSlideshow() {
    const allItems = this.getAllCatalogItems();
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const selectedItems = allItems.filter(item => this.selectedItemIds.has(item.id) && item.status !== 'Sold');

    if (selectedItems.length === 0) {
      UI.showToast("No active (unsold) items selected for presentation.", true);
      return;
    }

    const title = document.getElementById('presentation-title').value.trim() || 'Jewelry Showcase';
    const priceMode = document.getElementById('presentation-price-mode').value;
    const multiplier = parseFloat(document.getElementById('presentation-price-multiplier').value || 1.0) || 1.0;
    const customProfitEl = document.getElementById('presentation-custom-profit-pct');
    const rawProfit = customProfitEl ? String(customProfitEl.value ?? '').trim() : '';
    const parsedProfit = rawProfit === '' ? NaN : Number(rawProfit);
    if (priceMode === 'custom_profit' && (!Number.isFinite(parsedProfit) || parsedProfit < 0)) {
      UI.showToast("Please enter a valid custom profit percentage (0 or higher).", true);
      return;
    }
    const customProfitPct = (Number.isFinite(parsedProfit) && parsedProfit >= 0) ? parsedProfit : 40.0;
    const theme = document.getElementById('presentation-theme').value;

    const slideItems = selectedItems.map(item => ({
      ...item,
      evaluation: Calc.evaluateItem(item, goldRate)
    }));

    this.slideshowState = {
      items: slideItems,
      currentIndex: 0,
      title,
      priceMode,
      multiplier,
      customProfitPct,
      theme
    };

    UI.closeModal('modal-jewelry-presentation');
    UI.openModal('modal-jewelry-slideshow');
    this.renderCurrentSlide();
  },

  renderCurrentSlide() {
    const { items, currentIndex, title, priceMode, multiplier, customProfitPct, theme } = this.slideshowState;
    if (!items || items.length === 0) return;

    const item = items[currentIndex];
    const headerTitle = document.getElementById('slideshow-header-title');
    const counter = document.getElementById('slideshow-counter');
    if (headerTitle) headerTitle.textContent = title;
    if (counter) counter.textContent = `${currentIndex + 1} / ${items.length}`;

    const stage = document.getElementById('slideshow-stage');
    if (!stage) return;

    // Apply theme styling
    let bgGradient = 'linear-gradient(135deg, #0f0c07 0%, #030303 100%)';
    let textMainColor = '#ffffff';
    let textMutedColor = '#aaaaaa';
    let accentColor = '#d4af37';
    let borderAccent = 'rgba(212, 175, 55, 0.4)';

    if (theme === 'emerald') {
      bgGradient = 'linear-gradient(135deg, #032411 0%, #011208 100%)';
      accentColor = '#2ecc71';
      borderAccent = 'rgba(46, 204, 113, 0.4)';
    } else if (theme === 'ivory') {
      bgGradient = 'linear-gradient(135deg, #fbf9f5 0%, #eee9e0 100%)';
      textMainColor = '#111111';
      textMutedColor = '#555555';
      accentColor = '#b8860b';
      borderAccent = 'rgba(184, 134, 11, 0.4)';
    }

    const container = document.getElementById('slideshow-container');
    if (container) container.style.background = bgGradient;

    // Calculate display price
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    let displayPriceHtml = '';
    if (priceMode === 'selling') {
      const sp = this.getPresentationItemPrice(item, goldRate, 'selling', multiplier, customProfitPct);
      displayPriceHtml = `<div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: ${textMutedColor}; letter-spacing: 0.1em; margin-bottom: 4px;">Selling Price</div>
                          <div style="font-size: 32px; font-weight: 700; font-family: var(--font-serif); color: ${accentColor};">₹${sp.toLocaleString('en-IN')}</div>`;
    } else if (priceMode === 'custom_profit') {
      const sp = this.getPresentationItemPrice(item, goldRate, 'custom_profit', multiplier, customProfitPct);
      displayPriceHtml = `<div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: ${textMutedColor}; letter-spacing: 0.1em; margin-bottom: 4px;">Selling Price</div>
                          <div style="font-size: 32px; font-weight: 700; font-family: var(--font-serif); color: ${accentColor};">₹${sp.toLocaleString('en-IN')}</div>`;
    } else if (priceMode === 'custom') {
      const sp = this.getPresentationItemPrice(item, goldRate, 'custom', multiplier, customProfitPct);
      displayPriceHtml = `<div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: ${textMutedColor}; letter-spacing: 0.1em; margin-bottom: 4px;">Price (${multiplier.toFixed(2)}x on Market Cost Price)</div>
                          <div style="font-size: 32px; font-weight: 700; font-family: var(--font-serif); color: ${accentColor};">₹${sp.toLocaleString('en-IN')}</div>`;
    }

    // Metal details string
    const netMetalsSlide = Calc.getNetMetals(item);
    const uniqueKaratsSlide = [...new Set(netMetalsSlide.map(m => `${m.karat}KT`))];
    const metalsStr = uniqueKaratsSlide.length > 0 ? `${uniqueKaratsSlide.join(', ')} Gold` : (item.karat ? `${item.karat}KT Gold` : '18KT Gold');

    // Stone details string
    const allStones = [...(item.stones || []), ...(item.diamondsPolki || [])];
    const totalStoneCts = allStones.reduce((sum, s) => sum + (Number(s.weight) || 0), 0);
    const stoneStr = allStones.map(s => `${s.type || 'Stone'} (${(s.weight || 0).toFixed(2)}ct)`).join(', ');

    const imgSlideHtml = item.image
      ? `<img src="${item.image}" alt="${UI.escapeHtml(item.name)}" style="max-width: 100%; max-height: 55vh; object-fit: contain; border-radius: 8px; border: 2px solid ${borderAccent}; box-shadow: 0 10px 40px rgba(0,0,0,0.5);">`
      : `<div style="width: 320px; height: 320px; border-radius: 8px; border: 2px dashed ${borderAccent}; display: flex; flex-direction: column; align-items: center; justify-content: center; color: ${textMutedColor}; gap: 12px; background: rgba(0,0,0,0.2);">
          <svg viewBox="0 0 24 24" width="54" height="54" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
          </svg>
          <span style="font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em;">No Photo</span>
         </div>`;

    stage.innerHTML = `
      <div style="display: flex; gap: 40px; align-items: center; justify-content: center; max-width: 1100px; width: 100%; flex-wrap: wrap;">
        <div style="flex: 1 1 380px; display: flex; justify-content: center;">
          ${imgSlideHtml}
        </div>
        <div style="flex: 1 1 360px; display: flex; flex-direction: column; gap: 16px; text-align: left;">
          <div>
            <div style="display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: ${accentColor}; border: 1px solid ${borderAccent}; padding: 3px 10px; border-radius: 4px; margin-bottom: 10px;">
              ${UI.escapeHtml(item.sku || 'SKU')} • ${UI.escapeHtml(item.category || 'Jewelry')}
            </div>
            <h1 style="font-size: 28px; font-weight: 700; font-family: var(--font-serif); color: ${textMainColor}; line-height: 1.2; margin: 0;">
              ${UI.escapeHtml(item.name || 'Jewelry Piece')}
            </h1>
          </div>

          <div style="display: flex; flex-direction: column; gap: 8px; background: rgba(255,255,255,0.04); border: 1px solid ${borderAccent}; padding: 16px; border-radius: 8px; font-size: 13px; color: ${textMutedColor};">
            <div><strong style="color: ${textMainColor};">Metal:</strong> ${UI.escapeHtml(metalsStr)}</div>
            <div><strong style="color: ${textMainColor};">Gross Weight:</strong> ${(item.evaluation?.totalGrossWeight || item.grossWeight || (item.metals || []).reduce((s, m) => s + Number(m.weight || 0), 0)).toFixed(3)} grams</div>
            <div><strong style="color: ${textMainColor};">Net Weight:</strong> ${(item.evaluation?.totalNetMetalWeight || item.grossWeight || 0).toFixed(3)} grams</div>
            ${totalStoneCts > 0 ? `<div><strong style="color: ${textMainColor};">Stones:</strong> ${totalStoneCts.toFixed(2)} cts total (${UI.escapeHtml(stoneStr)})</div>` : ''}
            ${item.description ? `<div><strong style="color: ${textMainColor};">Notes:</strong> ${UI.escapeHtml(item.description)}</div>` : ''}
          </div>

          ${displayPriceHtml}
        </div>
      </div>
    `;

    // Render Bottom Thumbnails Bar
    const thumbsBar = document.getElementById('slideshow-thumbs-bar');
    if (thumbsBar) {
      thumbsBar.replaceChildren();
      items.forEach((it, idx) => {
        const thumb = document.createElement('div');
        const isActive = idx === currentIndex;
        thumb.style.cssText = `width: 50px; height: 50px; border-radius: 6px; overflow: hidden; cursor: pointer; border: 2px solid ${isActive ? accentColor : 'rgba(255,255,255,0.2)'}; opacity: ${isActive ? 1 : 0.6}; transition: all 0.2s; flex-shrink: 0;`;

        const thumbImg = it.image
          ? `<img src="${it.image}" style="width: 100%; height: 100%; object-fit: cover;">`
          : `<div style="width: 100%; height: 100%; background: #222; display: flex; align-items: center; justify-content: center; font-size: 9px; color: #888;">${UI.escapeHtml(it.sku || '')}</div>`;

        thumb.innerHTML = thumbImg;
        thumb.addEventListener('click', () => {
          this.slideshowState.currentIndex = idx;
          this.renderCurrentSlide();
        });
        thumbsBar.appendChild(thumb);
      });
    }
  },

  navigateSlide(dir) {
    const { items, currentIndex } = this.slideshowState;
    if (!items || items.length === 0) return;
    let nextIdx = currentIndex + dir;
    if (nextIdx < 0) nextIdx = items.length - 1;
    if (nextIdx >= items.length) nextIdx = 0;
    this.slideshowState.currentIndex = nextIdx;
    this.renderCurrentSlide();
  },

  closeSlideshow() {
    UI.closeModal('modal-jewelry-slideshow');
  },

  async prepareImageForPdf(imgSrc) {
    if (!imgSrc || typeof imgSrc !== 'string') return null;

    // 1. Normalization: raw base64 without data URI scheme
    if (!imgSrc.startsWith('data:') && !imgSrc.startsWith('http') && imgSrc.length > 50) {
      const isPng = imgSrc.startsWith('iVBORw');
      imgSrc = `data:${isPng ? 'image/png' : 'image/jpeg'};base64,` + imgSrc;
    }

    // 2. Direct clean PNG or JPEG data URI
    if (imgSrc.startsWith('data:image/jpeg') || imgSrc.startsWith('data:image/png')) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          resolve({
            data: imgSrc,
            format: imgSrc.startsWith('data:image/png') ? 'PNG' : 'JPEG',
            width: img.naturalWidth || img.width || 400,
            height: img.naturalHeight || img.height || 400,
            aspect: (img.naturalWidth || img.width || 400) / (img.naturalHeight || img.height || 400)
          });
        };
        img.onerror = () => resolve(null);
        img.src = imgSrc;
      });
    }

    // 3. Remote HTTP / HTTPS URL: Fetch as Blob first to bypass canvas tainting where CORS/token allow
    if (imgSrc.startsWith('http://') || imgSrc.startsWith('https://')) {
      try {
        const resp = await fetch(imgSrc);
        if (resp.ok) {
          const blob = await resp.blob();
          const base64Data = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
          if (base64Data && typeof base64Data === 'string' && base64Data.startsWith('data:')) {
            return await this.prepareImageForPdf(base64Data);
          }
        }
      } catch (fetchErr) {
        // Fall back to Image loading below
      }
    }

    // 4. Convert other formats (e.g. WebP, Blob, local URL) via off-screen canvas
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
          try {
            const w = img.naturalWidth || img.width || 500;
            const h = img.naturalHeight || img.height || 500;
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const jpegData = canvas.toDataURL('image/jpeg', 0.92);
            resolve({
              data: jpegData,
              format: 'JPEG',
              width: w,
              height: h,
              aspect: w / h
            });
          } catch (e) {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = imgSrc;
      } catch (e) {
        resolve(null);
      }
    });
  },

  async exportPresentationPdf() {
    // 1. Gather configuration parameters (prefer active modal inputs, fallback to slideshow state)
    const slideshowModal = document.getElementById('modal-jewelry-slideshow');
    const isSlideshowOpen = Boolean(slideshowModal && !slideshowModal.classList.contains('hidden'));

    const titleInput = document.getElementById('presentation-title');
    const priceModeInput = document.getElementById('presentation-price-mode');
    const multiplierInput = document.getElementById('presentation-price-multiplier');
    const customProfitInput = document.getElementById('presentation-custom-profit-pct');
    const themeInput = document.getElementById('presentation-theme');

    const title = isSlideshowOpen
      ? (this.slideshowState?.title || (titleInput?.value || '').trim() || 'Jewelry Collection Showcase')
      : ((titleInput?.value || '').trim() || this.slideshowState?.title || 'Jewelry Collection Showcase');
    const priceMode = isSlideshowOpen
      ? (this.slideshowState?.priceMode || priceModeInput?.value || 'selling')
      : (priceModeInput?.value || this.slideshowState?.priceMode || 'selling');
    const multiplier = isSlideshowOpen
      ? (parseFloat(this.slideshowState?.multiplier || multiplierInput?.value || 1.0) || 1.0)
      : (parseFloat(multiplierInput?.value || this.slideshowState?.multiplier || 1.0) || 1.0);
    const theme = isSlideshowOpen
      ? (this.slideshowState?.theme || themeInput?.value || 'gold')
      : (themeInput?.value || this.slideshowState?.theme || 'gold');

    const rawProfitStr = customProfitInput ? String(customProfitInput.value ?? '').trim() : '';
    const parsedModalProfit = rawProfitStr === '' ? NaN : Number(rawProfitStr);
    const stateProfit = Number(this.slideshowState?.customProfitPct);
    const customProfitPct = isSlideshowOpen
      ? (Number.isFinite(stateProfit) && stateProfit >= 0 ? stateProfit : (Number.isFinite(parsedModalProfit) && parsedModalProfit >= 0 ? parsedModalProfit : 40.0))
      : (Number.isFinite(parsedModalProfit) && parsedModalProfit >= 0 ? parsedModalProfit : (Number.isFinite(stateProfit) && stateProfit >= 0 ? stateProfit : 40.0));

    if (!isSlideshowOpen && priceMode === 'custom_profit' && customProfitInput && (!Number.isFinite(parsedModalProfit) || parsedModalProfit < 0)) {
      UI.showToast("Please enter a valid custom profit percentage (0 or higher).", true);
      return;
    }

    // 2. Identify and prepare items
    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    let selectedItems = (this.slideshowState && this.slideshowState.items && this.slideshowState.items.length > 0)
      ? this.slideshowState.items.filter(item => item.status !== 'Sold')
      : this.getAllCatalogItems().filter(item => this.selectedItemIds.has(item.id) && item.status !== 'Sold');

    if (!selectedItems || selectedItems.length === 0) {
      UI.showToast("Please select at least one active (unsold) jewelry item to export presentation.", true);
      return;
    }

    // Ensure evaluations are computed for all items
    selectedItems.forEach(item => {
      item.evaluation = item.evaluation || Calc.evaluateItem(item, goldRate);
    });

    UI.showToast("Generating luxury presentation PDF...", false);

    try {
      const { jsPDF } = window.jspdf;
      // Standard A4 Landscape: 297mm x 210mm
      const pageW = 297;
      const pageH = 210;
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

      // Theme color palette definitions
      const themePalettes = {
        gold: {
          headerBg: [15, 12, 7],
          tableHeaderBg: [25, 21, 14],
          rowEvenBg: [18, 16, 12],
          rowOddBg: [12, 10, 8],
          rowBorder: [50, 42, 22],
          textMain: [255, 255, 255],
          textMuted: [180, 180, 180],
          textDim: [130, 130, 130],
          accent: [212, 175, 55],       // #d4af37 luxury gold
          accentDark: [184, 134, 11],
          badgeBg: [38, 30, 14],
          badgeBorder: [140, 115, 35],
          priceBg: [30, 24, 12],
          priceBorder: [160, 130, 35],
          footerLine: [60, 50, 25],
          isDark: true
        },
        emerald: {
          headerBg: [3, 28, 14],
          tableHeaderBg: [5, 38, 20],
          rowEvenBg: [6, 26, 15],
          rowOddBg: [4, 18, 10],
          rowBorder: [20, 65, 38],
          textMain: [255, 255, 255],
          textMuted: [180, 210, 195],
          textDim: [120, 150, 135],
          accent: [46, 204, 113],      // #2ecc71 emerald green
          accentDark: [39, 174, 96],
          badgeBg: [10, 42, 24],
          badgeBorder: [35, 120, 70],
          priceBg: [12, 45, 25],
          priceBorder: [46, 170, 95],
          footerLine: [20, 70, 40],
          isDark: true
        },
        ivory: {
          headerBg: [246, 243, 236],
          tableHeaderBg: [238, 233, 223],
          rowEvenBg: [255, 255, 255],
          rowOddBg: [250, 248, 243],
          rowBorder: [225, 218, 205],
          textMain: [20, 20, 20],
          textMuted: [80, 80, 80],
          textDim: [130, 130, 130],
          accent: [184, 134, 11],      // #b8860b deep gold
          accentDark: [150, 105, 10],
          badgeBg: [242, 236, 222],
          badgeBorder: [205, 185, 145],
          priceBg: [255, 251, 238],
          priceBorder: [215, 185, 120],
          footerLine: [215, 205, 190],
          isDark: false
        }
      };

      const pal = themePalettes[theme] || themePalettes.gold;
      const totalItems = selectedItems.length;

      // Table layout metrics
      const marginX = 10;
      const contentW = pageW - (marginX * 2); // 277mm
      const headerH = 22;                     // Top page ribbon
      const colHeaderH = 8;                   // Table columns header
      const rowH = 31;                        // Height per item row
      const itemsPerPage = 5;                 // 5 items per page in clean 1-row format
      const totalPages = Math.ceil(totalItems / itemsPerPage);

      // Column widths totaling 277mm:
      // [0] S.No: 15mm
      // [1] Photo: 28mm
      // [2] SKU & Category: 30mm
      // [3] Piece Name & Notes: 58mm
      // [4] Metal & Weights: 44mm
      // [5] Gemstones & Diamonds: 52mm
      // [6] Price / Offer: 50mm
      const cols = {
        sno: { x: marginX, w: 15 },
        photo: { x: marginX + 15, w: 28 },
        sku: { x: marginX + 43, w: 30 },
        name: { x: marginX + 73, w: 58 },
        metal: { x: marginX + 131, w: 44 },
        stones: { x: marginX + 175, w: 52 },
        price: { x: marginX + 227, w: 50 }
      };

      // Draw Top Page Banner Header
      const drawTopBanner = (pageNum) => {
        // Top luxury header background
        doc.setFillColor(...pal.headerBg);
        doc.rect(0, 0, pageW, headerH, 'F');

        // Gold top accent stripe
        doc.setFillColor(...pal.accent);
        doc.rect(0, 0, pageW, 1.5, 'F');

        // Gold hairline bottom separator
        doc.setFillColor(...pal.accentDark);
        doc.rect(0, headerH - 0.5, pageW, 0.5, 'F');

        // Brand & Title
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(...pal.accent);
        doc.text("JEWEL VAULT", marginX, 9);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(...pal.textMain);
        doc.text(title, marginX, 15.5);

        // Subtitle Metadata Line
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(...pal.textMuted);
        doc.text(`Date: ${new Date().toLocaleDateString('en-IN')}  |  Collection: ${totalItems} Item(s)`, marginX, 20);

        // Right side badge
        doc.setFillColor(...pal.badgeBg);
        doc.setDrawColor(...pal.badgeBorder);
        doc.setLineWidth(0.3);
        doc.roundedRect(pageW - marginX - 44, 4.5, 44, 13, 1.5, 1.5, 'FD');
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.5);
        doc.setTextColor(...pal.accent);
        doc.text("CLIENT PRESENTATION", pageW - marginX - 22, 9.5, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(...pal.textMain);
        doc.text(`PAGE ${pageNum} OF ${totalPages}`, pageW - marginX - 22, 15, { align: 'center' });
      };

      // Draw Table Column Headers
      const drawTableColumns = (startY) => {
        doc.setFillColor(...pal.tableHeaderBg);
        doc.setDrawColor(...pal.rowBorder);
        doc.setLineWidth(0.3);
        doc.rect(marginX, startY, contentW, colHeaderH, 'FD');

        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(...pal.accent);

        const yText = startY + 5.2;
        doc.text("S.NO", cols.sno.x + cols.sno.w / 2, yText, { align: 'center' });
        doc.text("PHOTO", cols.photo.x + cols.photo.w / 2, yText, { align: 'center' });
        doc.text("SKU / CATEGORY", cols.sku.x + 2, yText);
        doc.text("ITEM NAME & NOTES", cols.name.x + 2, yText);
        doc.text("METAL & WEIGHTS", cols.metal.x + 2, yText);
        doc.text("STONES & DIAMONDS", cols.stones.x + 2, yText);
        doc.text(priceMode === 'hide' ? "CERTIFICATION" : "PRICE (INR)", cols.price.x + cols.price.w - 3, yText, { align: 'right' });
      };

      // Render Each Page
      for (let p = 0; p < totalPages; p++) {
        if (p > 0) {
          doc.addPage('a4', 'landscape');
        }

        const pageNum = p + 1;

        // Fill background page color
        doc.setFillColor(...(pal.isDark ? pal.rowOddBg : [255, 255, 255]));
        doc.rect(0, 0, pageW, pageH, 'F');

        drawTopBanner(pageNum);

        const tableStartY = headerH + 3;
        drawTableColumns(tableStartY);

        const pageStartIdx = p * itemsPerPage;
        const pageEndIdx = Math.min(pageStartIdx + itemsPerPage, totalItems);

        for (let i = pageStartIdx; i < pageEndIdx; i++) {
          const item = selectedItems[i];
          const evalRes = item.evaluation || Calc.evaluateItem(item, goldRate);
          const serialNumber = item.sno || this.getItemSno(item);

          const slot = i - pageStartIdx;
          const rowY = tableStartY + colHeaderH + (slot * rowH);
          const isEven = slot % 2 === 0;

          // Row background box
          doc.setFillColor(...(isEven ? pal.rowEvenBg : pal.rowOddBg));
          doc.setDrawColor(...pal.rowBorder);
          doc.setLineWidth(0.3);
          doc.rect(marginX, rowY, contentW, rowH, 'FD');

          // ── Column 1: S.No Badge ──
          doc.setFillColor(...pal.badgeBg);
          doc.setDrawColor(...pal.badgeBorder);
          doc.setLineWidth(0.2);
          doc.roundedRect(cols.sno.x + 1.5, rowY + (rowH - 12) / 2, cols.sno.w - 3, 12, 1.5, 1.5, 'FD');
          doc.setFont("helvetica", "bold");
          doc.setFontSize(8.5);
          doc.setTextColor(...pal.accent);
          doc.text(String(serialNumber), cols.sno.x + cols.sno.w / 2, rowY + (rowH / 2) + 3, { align: 'center' });

          // ── Column 2: Photo Thumbnail ──
          const imgMargin = 2;
          const imgBoxX = cols.photo.x + imgMargin;
          const imgBoxY = rowY + imgMargin;
          const imgBoxW = cols.photo.w - (imgMargin * 2); // 24mm
          const imgBoxH = rowH - (imgMargin * 2);          // 27mm

          doc.setFillColor(...(pal.isDark ? [5, 5, 5] : [240, 240, 240]));
          doc.setDrawColor(...pal.rowBorder);
          doc.setLineWidth(0.2);
          doc.roundedRect(imgBoxX, imgBoxY, imgBoxW, imgBoxH, 1.5, 1.5, 'FD');

          let imgRendered = false;
          if (item.image) {
            try {
              const prep = await this.prepareImageForPdf(item.image);
              if (prep && prep.data) {
                const maxW = imgBoxW - 2;
                const maxH = imgBoxH - 2;
                let targetW = maxW;
                let targetH = maxW / (prep.aspect || 1.0);
                if (targetH > maxH) {
                  targetH = maxH;
                  targetW = maxH * (prep.aspect || 1.0);
                }
                const posX = imgBoxX + (imgBoxW - targetW) / 2;
                const posY = imgBoxY + (imgBoxH - targetH) / 2;
                doc.addImage(prep.data, prep.format, posX, posY, targetW, targetH);
                imgRendered = true;
              }
            } catch (e) {
              console.warn("Photo render warning:", e);
            }
          }
          if (!imgRendered) {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(6);
            doc.setTextColor(...pal.textDim);
            doc.text("No Photo", imgBoxX + imgBoxW / 2, imgBoxY + imgBoxH / 2 + 1, { align: 'center' });
          }

          // ── Column 3: SKU & Category ──
          const col3X = cols.sku.x + 2;
          doc.setFont("helvetica", "bold");
          doc.setFontSize(8);
          doc.setTextColor(...pal.accent);
          doc.text(item.sku || 'N/A', col3X, rowY + 9);

          doc.setFillColor(...pal.badgeBg);
          doc.setDrawColor(...pal.badgeBorder);
          doc.setLineWidth(0.2);
          const catStr = (item.category || 'Jewelry').toUpperCase();
          const catW = Math.min(cols.sku.w - 4, doc.getTextWidth(catStr) + 6);
          doc.roundedRect(col3X, rowY + 13, catW, 5.5, 1, 1, 'FD');
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6);
          doc.setTextColor(...pal.accent);
          doc.text(catStr, col3X + catW / 2, rowY + 16.8, { align: 'center' });

          if (item.mfgDate) {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(5.5);
            doc.setTextColor(...pal.textDim);
            doc.text(`Mfg: ${item.mfgDate}`, col3X, rowY + 24);
          }

          // ── Column 4: Item Name & Description ──
          const col4X = cols.name.x + 2;
          const col4W = cols.name.w - 4;

          doc.setFont("times", "bold");
          doc.setFontSize(10.5);
          doc.setTextColor(...pal.textMain);
          const nameLines = doc.splitTextToSize(item.name || 'Jewelry Piece', col4W);
          doc.text(nameLines.slice(0, 2), col4X, rowY + 8.5);

          const afterNameY = rowY + (nameLines.length > 1 ? 16 : 13);
          if (item.description) {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.5);
            doc.setTextColor(...pal.textMuted);
            const descLines = doc.splitTextToSize(item.description, col4W);
            doc.text(descLines.slice(0, 2), col4X, afterNameY);
          }

          // ── Column 5: Metal Specs & Weights ──
          const col5X = cols.metal.x + 2;
          const netMetalsSlide = Calc.getNetMetals(item);
          const uniqueKaratsSlide = [...new Set(netMetalsSlide.map(m => `${m.karat}KT`))];
          const metalsStr = uniqueKaratsSlide.length > 0 ? `${uniqueKaratsSlide.join(', ')} Gold` : (item.karat ? `${item.karat}KT Gold` : '18KT Gold');
          const grossVal = (evalRes?.totalGrossWeight || item.grossWeight || (item.metals || []).reduce((s, m) => s + Number(m.weight || 0), 0)).toFixed(3);
          const netVal = (evalRes?.totalNetMetalWeight || 0).toFixed(3);

          doc.setFont("helvetica", "bold");
          doc.setFontSize(7.5);
          doc.setTextColor(...pal.textMain);
          doc.text(metalsStr, col5X, rowY + 8.5);

          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.8);
          doc.setTextColor(...pal.textMuted);
          doc.text(`Gross: ${grossVal} g`, col5X, rowY + 14.5);
          doc.text(`Net Metal: ${netVal} g`, col5X, rowY + 20.5);

          // ── Column 6: Stones & Diamonds Breakdown ──
          const col6X = cols.stones.x + 2;
          const col6W = cols.stones.w - 4;
          const allStones = [...(item.stones || []), ...(item.diamondsPolki || [])];
          const totalStoneCts = allStones.reduce((sum, s) => sum + (Number(s.weight) || 0), 0);

          if (totalStoneCts > 0) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(7.5);
            doc.setTextColor(...pal.textMain);
            doc.text(`Total Stones: ${totalStoneCts.toFixed(2)} cts`, col6X, rowY + 8.5);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.5);
            doc.setTextColor(...pal.textMuted);
            const stoneDetailStr = allStones.map(s => `${s.type || 'Stone'}: ${(s.weight || 0).toFixed(2)}ct`).join(', ');
            const stoneLines = doc.splitTextToSize(stoneDetailStr, col6W);
            doc.text(stoneLines.slice(0, 2), col6X, rowY + 14.5);
          } else {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7);
            doc.setTextColor(...pal.textDim);
            doc.text("Plain Gold / No Stones", col6X, rowY + 12);
          }

          // ── Column 7: Price / Offer Box ──
          const col7X = cols.price.x + 2;
          const col7W = cols.price.w - 4;
          const priceBoxH = 21;
          const priceBoxY = rowY + (rowH - priceBoxH) / 2;

          if (priceMode === 'selling' || priceMode === 'custom' || priceMode === 'custom_profit') {
            const finalPrice = this.getPresentationItemPrice(item, goldRate, priceMode, multiplier, customProfitPct);

            doc.setFillColor(...pal.priceBg);
            doc.setDrawColor(...pal.priceBorder);
            doc.setLineWidth(0.4);
            doc.roundedRect(col7X, priceBoxY, col7W, priceBoxH, 2, 2, 'FD');

            doc.setFont("helvetica", "bold");
            doc.setFontSize(6);
            doc.setTextColor(...pal.textMuted);
            const pLabel = "PRICE";
            doc.text(pLabel, col7X + col7W / 2, priceBoxY + 6.5, { align: 'center' });

            doc.setFont("helvetica", "bold");
            doc.setFontSize(11);
            doc.setTextColor(...pal.accent);
            doc.text(`INR ${finalPrice.toLocaleString('en-IN')}`, col7X + col7W / 2, priceBoxY + 14.5, { align: 'center' });
          } else {
            // Price Hidden Mode
            doc.setFillColor(...pal.badgeBg);
            doc.setDrawColor(...pal.badgeBorder);
            doc.setLineWidth(0.3);
            doc.roundedRect(col7X, priceBoxY, col7W, priceBoxH, 2, 2, 'FD');

            doc.setFont("helvetica", "bold");
            doc.setFontSize(7);
            doc.setTextColor(...pal.accent);
            doc.text("PRICE UPON REQUEST", col7X + col7W / 2, priceBoxY + 11.5, { align: 'center' });
          }
        }

        // Bottom Page Footer
        doc.setDrawColor(...pal.footerLine);
        doc.setLineWidth(0.3);
        doc.line(marginX, pageH - 8, pageW - marginX, pageH - 8);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.5);
        doc.setTextColor(...pal.textDim);
        doc.text("JEWEL VAULT  \u2022  HIGH JEWELLERY & PRECIOUS GEMSTONES", marginX, pageH - 4);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        doc.text("CONFIDENTIAL  \u2022  CLIENT PRESENTATION CATALOG", pageW / 2, pageH - 4, { align: 'center' });

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.5);
        doc.setTextColor(...pal.textDim);
        doc.text(`Page ${pageNum} of ${totalPages}`, pageW - marginX, pageH - 4, { align: 'right' });
      }

      // Save / Export PDF
      const safeTitle = title.replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `${safeTitle}_Presentation_${Date.now()}.pdf`;

      if (window.electronAPI && window.electronAPI.saveFileDialog && window.electronAPI.savePdfFile) {
        const targetPath = await window.electronAPI.saveFileDialog(filename);
        if (targetPath) {
          const pdfOutput = doc.output('datauristring').split(',')[1];
          await window.electronAPI.savePdfFile(pdfOutput, targetPath);
          UI.showToast("Presentation PDF exported successfully!");
        }
      } else {
        doc.save(filename);
        UI.showToast("Presentation PDF downloaded successfully!");
      }

    } catch (err) {
      console.error("PDF presentation export failed:", err);
      UI.showToast("Failed to generate PDF presentation: " + err.message, true);
    }
  }
};

window.Catalog = Catalog;
