/**
 * Master Application Coordinator for Jewel Vault (Direct-Access Edition)
 * Manages view states, direct boot loaders, logs, and acts as the entry point.
 */

const App = {
  activeTab: 'tab-jewelry-analyzer',

  async init() {
    // 1. Pre-load saved CloudSync credentials BEFORE Startup/Settings boot so saved Firebase config is immediately active
    try { if (window.CloudSync && typeof window.CloudSync.loadConfig === 'function') CloudSync.loadConfig(); } catch (e) { console.error("CloudSync.loadConfig error:", e); }
    // 2. Initialize Modules safely
    try { Startup.init(); } catch (e) { console.error("Startup.init error:", e); }
    try { Catalog.init(); } catch (e) { console.error("Catalog.init error:", e); }
    try { Settings.init(); } catch (e) { console.error("Settings.init error:", e); }
    try { if (window.BiometricAuth) BiometricAuth.init(); } catch (e) { console.error("BiometricAuth.init error:", e); }
    try { if (window.BackupManager) BackupManager.init(); } catch (e) { console.error("BackupManager.init error:", e); }
    try { if (window.CloudSync) CloudSync.init(); } catch (e) { console.error("CloudSync.init error:", e); }
    try { this.initTheme(); } catch (e) { console.error("initTheme error:", e); }
    if (window.EmeraldController) { try { EmeraldController.init(); } catch (e) { console.error(e); } }
    if (window.EmeraldDashboardController) { try { EmeraldDashboardController.init(); } catch (e) { console.error(e); } }
    if (window.MemoController) { try { MemoController.init(); } catch (e) { console.error(e); } }
    if (window.StoneController) { try { StoneController.init(); } catch (e) { console.error(e); } }
    if (window.JewelStoneMemoController) { try { JewelStoneMemoController.init(); } catch (e) { console.error(e); } }
    if (window.JewelryMemoController) { try { JewelryMemoController.init(); } catch (e) { console.error(e); } }
    if (window.JewelrySalesController) { try { JewelrySalesController.init(); } catch (e) { console.error(e); } }
    if (window.SalesController) { try { SalesController.init(); } catch (e) { console.error(e); } }
    if (window.ContactsController) { try { ContactsController.init(); } catch (e) { console.error("ContactsController.init error:", e); } }
    try { UI.initScrollToTop(); } catch (e) { console.error("initScrollToTop error:", e); }
    try { this.initMobileBottomNav(); } catch (e) { console.error("initMobileBottomNav error:", e); }
    try { this.initOrientationHandler(); } catch (e) { console.error("initOrientationHandler error:", e); }
    try { this.initCommandPalette(); } catch (e) { console.error("initCommandPalette error:", e); }
    try { this.initGlobalPowerShortcuts(); } catch (e) { console.error("initGlobalPowerShortcuts error:", e); }
    try { this.initFullscreenLightbox(); } catch (e) { console.error("initFullscreenLightbox error:", e); }
    try { this.initLogs(); } catch (e) { console.error("initLogs error:", e); }
    try { this.initAccessibility(); } catch (e) { console.error("initAccessibility error:", e); }

    // 2. Tab switching navigation listeners
    const navItems = document.querySelectorAll('.nav-item[data-target]');
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        const target = item.getAttribute('data-target');
        this.switchTab(target);
      });
    });


    // 3. Modal close elements wire up — close ONLY the button's own parent modal
    const closeTriggers = document.querySelectorAll('.modal-close-trigger');
    closeTriggers.forEach(btn => {
      btn.addEventListener('click', () => {
        const parentModal = btn.closest('.modal-overlay');
        if (parentModal && parentModal.id) {
          UI.closeModal(parentModal.id);
          if (parentModal.id === 'modal-jewelry-item') {
            UI.resetForm();
          }
        }
      });
    });

    // Allow clicking the backdrop (.modal-overlay) to dismiss non-critical modals
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          const isDangerous = overlay.querySelector('.dangerous-card');
          if (!isDangerous && overlay.id) {
            UI.closeModal(overlay.id);
          }
        }
      });
    });

    const detailCloseTriggers = document.querySelectorAll('.modal-close-trigger-detail');
    detailCloseTriggers.forEach(btn => {
      btn.addEventListener('click', () => {
        UI.closeModal('modal-jewelry-detail');
      });
    });

    const shareCloseTriggers = document.querySelectorAll('.modal-close-trigger-share-emerald');
    shareCloseTriggers.forEach(btn => {
      btn.addEventListener('click', () => {
        UI.closeModal('modal-share-emerald');
      });
    });

    // Item modal tab controllers initialization
    UI.initModalTabs();
    UI.initImageUploader();
    UI.initStoneSelectors();
    try { UI.initBottomSheetSwipeGestures(); } catch (e) { console.error(e); }

    // SKU helper updates on category change
    const itemCatEl = document.getElementById('item-category');
    if (itemCatEl) {
      itemCatEl.addEventListener('change', () => {
        UI.updateSkuSuggestion();
      });
    }

    // Real-time duplicate SKU detection & notification
    const itemSkuEl = document.getElementById('item-sku');
    if (itemSkuEl) {
      itemSkuEl.addEventListener('input', () => {
        itemSkuEl.dataset.autoFilled = 'false';
        const matched = UI.checkSkuDuplicate(itemSkuEl.value);
        UI.renderSkuDuplicateWarning(matched);
      });
    }

    // Dynamic metal row button click
    const btnAddMetalPart = document.getElementById('btn-add-metal-part');
    if (btnAddMetalPart) {
      btnAddMetalPart.addEventListener('click', () => {
        UI.createMetalPartRow();
        UI.updateFormCalculations();
      });
    }

    // Commission manual typing listener
    const commInput = document.getElementById('item-commission');
    if (commInput) {
      commInput.addEventListener('input', () => {
        if (UI.activeItemState) {
          UI.activeItemState.commission = {
            value: Number(commInput.value || 0),
            isManual: true
          };
        }
        UI.updateFormCalculations();
      });
    }

    // Labour cost, profit percentage, gross weight, karat, wastage, and per-item gold rate change listeners
    const itemLabourEl = document.getElementById('item-labour');
    if (itemLabourEl) itemLabourEl.addEventListener('input', () => UI.updateFormCalculations());
    const itemProfitEl = document.getElementById('item-profit-pct');
    if (itemProfitEl) itemProfitEl.addEventListener('input', () => UI.updateFormCalculations());
    const emDiscountInput = document.getElementById('item-emerald-discount-pct');
    if (emDiscountInput) {
      emDiscountInput.addEventListener('input', () => UI.updateFormCalculations());
    }
    const itemGoldRateInput = document.getElementById('item-gold-rate-24kt');
    if (itemGoldRateInput) {
      itemGoldRateInput.addEventListener('input', () => UI.updateFormCalculations());
      itemGoldRateInput.addEventListener('change', () => UI.updateFormCalculations());
      itemGoldRateInput.addEventListener('keyup', () => UI.updateFormCalculations());
    }
    
    const grossWtInput = document.getElementById('item-gross-weight');
    if (grossWtInput) {
      grossWtInput.addEventListener('input', () => UI.updateFormCalculations());
    }
    const karatInput = document.getElementById('item-karat');
    if (karatInput) {
      karatInput.addEventListener('input', () => UI.updateFormCalculations());
      karatInput.addEventListener('change', () => UI.updateFormCalculations());
    }
    const _wastageEl = document.getElementById('item-wastage');
    if (_wastageEl) {
      _wastageEl.addEventListener('input', () => UI.updateFormCalculations());
    }

    // Per-item gold rate: reset button restores global rate
    const _btnResetGoldRate = document.getElementById('btn-reset-gold-rate');
    const _itemGoldRateEl = document.getElementById('item-gold-rate-24kt');
    if (_btnResetGoldRate && _itemGoldRateEl) {
      _btnResetGoldRate.addEventListener('click', () => {
        const globalRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
        _itemGoldRateEl.value = globalRate > 0 ? globalRate : '';
        UI.updateFormCalculations();
      });
    }

    // Listen for external database changes to support instant hot-reloading
    window.electronAPI.onDatabaseChanged((filePath) => this.handleExternalDbChange(filePath));

    const photoSearchInput = document.getElementById('photo-search-input');
    if (photoSearchInput) {
      photoSearchInput.addEventListener('input', UI.debounce(() => this.renderJewelryPhotos(), 200));
    }

    const emeraldPhotoSearchInput = document.getElementById('emerald-photo-search-input');
    if (emeraldPhotoSearchInput) {
      emeraldPhotoSearchInput.addEventListener('input', UI.debounce(() => this.renderEmeraldPhotos(), 200));
    }

    // Mobile Menu Wire up
    const btnMobileMenu = document.getElementById('btn-mobile-menu');
    const mobileMenuOverlay = document.getElementById('mobile-menu-overlay');
    const btnCloseMobileMenu = document.getElementById('btn-close-mobile-menu');

    if (btnMobileMenu && mobileMenuOverlay) {
      btnMobileMenu.addEventListener('click', () => {
        mobileMenuOverlay.classList.remove('hidden');
        document.body.classList.add('modal-open');
      });
    }

    if (btnCloseMobileMenu && mobileMenuOverlay) {
      btnCloseMobileMenu.addEventListener('click', () => {
        mobileMenuOverlay.classList.add('hidden');
        document.body.classList.remove('modal-open');
        if (this.dirtyTabs && this.dirtyTabs.has(this.activeTab || 'tab-catalog')) {
          this.refreshAllDisplays();
        }
      });
      // Click outside content to close
      mobileMenuOverlay.addEventListener('click', (e) => {
        if (e.target === mobileMenuOverlay) {
          mobileMenuOverlay.classList.add('hidden');
          document.body.classList.remove('modal-open');
          if (this.dirtyTabs && this.dirtyTabs.has(this.activeTab || 'tab-catalog')) {
            this.refreshAllDisplays();
          }
        }
      });
    }

    // Handle mobile menu clicks
    const mobileMenuItems = document.querySelectorAll('.mobile-menu-item');
    mobileMenuItems.forEach(item => {
      item.addEventListener('click', () => {
        const action = item.getAttribute('data-action');
        mobileMenuOverlay.classList.add('hidden');
        document.body.classList.remove('modal-open');

        if (action === 'tab-jewelry-analyzer' || action === 'tab-catalog' || action === 'tab-jewelry-sales' || action === 'tab-emerald-catalog' || action === 'tab-emerald-analysis' || action === 'tab-emerald-sales' || action === 'tab-memos' || action === 'tab-logs' || action === 'tab-settings' || action === 'tab-stone-catalog' || action === 'tab-jewel-stone-memos' || action === 'tab-jewelry-memos' || action === 'tab-jewelry-photos' || action === 'tab-emerald-photos' || action === 'tab-directory') {
          this.switchTab(action);
        } else if (action === 'add-jewelry') {
          const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
          if (!goldRate || goldRate <= 0) {
            UI.showToast("Please set the Universal 24KT Gold Rate at the top of the screen before adding jewelry pieces.", true);
            return;
          }
          UI.resetForm();
          UI.openModal('modal-jewelry-item');
        } else if (action === 'add-emerald') {
          if (window.EmeraldController) {
            window.EmeraldController.openAddModal();
          }
        } else if (action === 'add-memo') {
          if (window.MemoController) {
            window.MemoController.openCreateMemoModal();
          }
        } else if (action === 'add-stone') {
          if (window.StoneController) {
            window.StoneController.openAddModal();
          }
        } else if (action === 'add-jewel-stone-memo') {
          if (window.JewelStoneMemoController) {
            window.JewelStoneMemoController.openCreateMemoModal();
          }
        } else if (action === 'add-jewelry-memo') {
          if (window.JewelryMemoController) {
            window.JewelryMemoController.openCreateMemoModal();
          }
        } else if (action === 'switch-app') {
          this.showLauncher();
        }
      });
    });

    // Wire up Launcher Portal Buttons
    const btnLaunchJewelry = document.getElementById('btn-launch-jewelry');
    if (btnLaunchJewelry) {
      btnLaunchJewelry.addEventListener('click', () => this.launchApp('jewelry'));
    }
    const btnLaunchEmerald = document.getElementById('btn-launch-emerald');
    if (btnLaunchEmerald) {
      btnLaunchEmerald.addEventListener('click', () => this.launchApp('emerald'));
    }
    const btnLaunchStone = document.getElementById('btn-launch-stone');
    if (btnLaunchStone) {
      btnLaunchStone.addEventListener('click', () => this.launchApp('stone'));
    }
    const btnLauncherDisconnect = document.getElementById('btn-launcher-disconnect');
    if (btnLauncherDisconnect) {
      btnLauncherDisconnect.addEventListener('click', () => {
        this.launchApp(this.previousApp || 'jewelry');
        this.switchTab('tab-settings');
      });
    }
    const btnLauncherClose = document.getElementById('btn-launcher-close');
    if (btnLauncherClose) {
      btnLauncherClose.addEventListener('click', () => {
        this.launchApp(this.previousApp || 'jewelry');
      });
    }
    const btnLauncherReturn = document.getElementById('btn-launcher-return');
    if (btnLauncherReturn) {
      btnLauncherReturn.addEventListener('click', () => {
        this.launchApp(this.previousApp || 'jewelry');
      });
    }
    const btnSidebarSwitchApp = document.getElementById('btn-sidebar-switch-app');
    if (btnSidebarSwitchApp) {
      btnSidebarSwitchApp.addEventListener('click', () => this.showLauncher());
    }

    this.initLauncherKeyboardNav();

    // Header Suite Switcher Dropdown
    const btnSuiteSwitcher = document.getElementById('btn-suite-switcher');
    const suiteMenu = document.getElementById('suite-dropdown-menu');
    if (btnSuiteSwitcher && suiteMenu) {
      btnSuiteSwitcher.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.rates-popover:not(.hidden), .toolbar-overflow-menu:not(.hidden)').forEach(m => m.classList.add('hidden'));
        suiteMenu.classList.toggle('hidden');
      });
      suiteMenu.querySelectorAll('.suite-dropdown-item[data-suite]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const suite = btn.getAttribute('data-suite');
          suiteMenu.classList.add('hidden');
          if (suite) this.launchApp(suite);
        });
      });
    }

    // Header Unified Rates Chip & Popover
    const btnRatesChip = document.getElementById('btn-rates-chip');
    const ratesPopover = document.getElementById('rates-popover');
    if (btnRatesChip && ratesPopover) {
      btnRatesChip.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.suite-dropdown-menu:not(.hidden), .toolbar-overflow-menu:not(.hidden)').forEach(m => m.classList.add('hidden'));
        ratesPopover.classList.toggle('hidden');
      });
      ratesPopover.querySelectorAll('#btn-edit-gold-rate, #btn-edit-usd-rate').forEach(btn => {
        btn.addEventListener('click', () => {
          ratesPopover.classList.add('hidden');
        });
      });
    }

    // Back-to-Catalog buttons on Photo Gallery views
    const btnPhotosBack = document.getElementById('btn-photos-back-to-catalog');
    if (btnPhotosBack) btnPhotosBack.addEventListener('click', () => this.switchTab('tab-catalog'));
    const btnEmPhotosBack = document.getElementById('btn-emerald-photos-back-to-catalog');
    if (btnEmPhotosBack) btnEmPhotosBack.addEventListener('click', () => this.switchTab('tab-emerald-catalog'));

    // Close any open overflow menus or popovers when clicking outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.row-overflow-wrap, .toolbar-overflow-wrap, .rates-popover-wrap, .suite-dropdown-wrap')) {
        document.querySelectorAll('.row-overflow-menu:not(.hidden), .toolbar-overflow-menu:not(.hidden), .rates-popover:not(.hidden), .suite-dropdown-menu:not(.hidden)').forEach(m => {
          m.classList.add('hidden');
        });
      }
    });

    // Real-Time Cloud Sync Listener: auto-refresh UI displays whenever remote updates land
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('jv:cloud-synced', (e) => {
        if (e && e.detail && e.detail.updated) {
          this.refreshAllDisplays();
        }
      });
    }
  },

  async handleExternalDbChange(filePath) {
    if (!DBManager.isLoaded || DBManager.activePath !== filePath) return;
    
    // Suppress reload if triggered by our own save in the last 3 seconds
    if (DBManager._lastSelfSaveTime && (Date.now() - DBManager._lastSelfSaveTime < 3000)) {
      return;
    }

    try {
      // Reload vault state from disk silently
      const loadResult = await DBManager.loadVault(filePath);
      if (loadResult.success) {
        this.refreshAllDisplays();
      }
    } catch (err) {
      console.error("Failed to hot-reload database:", err);
    }
  },

  dirtyTabs: new Set(),

  /**
   * Render a specific tab by ID
   */
  renderTab(tabId) {
    switch (tabId) {
      case 'tab-catalog':
        Catalog.renderCatalogGrid();
        Catalog.renderDashboard();
        break;
      case 'tab-jewelry-analyzer':
        Catalog.renderDashboard();
        break;
      case 'tab-jewelry-photos':
        this.renderJewelryPhotos();
        break;
      case 'tab-jewelry-memos':
        if (window.JewelryMemoController) JewelryMemoController.renderMemoList();
        break;
      case 'tab-jewelry-sales':
        if (window.JewelrySalesController) JewelrySalesController.renderSalesList();
        break;
      case 'tab-emerald-catalog':
        if (window.EmeraldController) {
          EmeraldController.renderEmeraldGrid();
          EmeraldController.populateGroupAutocomplete();
          EmeraldController.populateShapeAutocomplete();
          EmeraldController.populateMmAutocomplete();
        }
        break;
      case 'tab-emerald-photos':
        this.renderEmeraldPhotos();
        break;
      case 'tab-emerald-analysis':
        if (window.EmeraldDashboardController) EmeraldDashboardController.renderDashboard();
        break;
      case 'tab-memos':
        if (window.MemoController) MemoController.renderMemoList();
        break;
      case 'tab-stone-catalog':
        if (window.StoneController) {
          StoneController.renderStoneGrid();
          StoneController.populateGroupAutocomplete();
          StoneController.populateShapeAutocomplete();
          StoneController.populateMmAutocomplete();
          StoneController.populateGradeAutocomplete();
        }
        break;
      case 'tab-jewel-stone-memos':
        if (window.JewelStoneMemoController) JewelStoneMemoController.renderMemoList();
        break;
      case 'tab-sales':
      case 'tab-emerald-sales':
        if (window.SalesController) SalesController.renderSalesList();
        break;
      case 'tab-logs':
        this.renderActivityLogs();
        break;
      case 'tab-directory':
        if (window.ContactsController) ContactsController.render();
        break;
      case 'tab-settings':
      case 'tab-vault':
        if (window.BiometricAuth && typeof window.BiometricAuth.updateSettingsUI === 'function') {
          window.BiometricAuth.updateSettingsUI();
        }
        break;
      default:
        break;
    }
  },

  /**
   * Refresh views (Active tab rendered immediately, other tabs marked dirty for on-demand lazy rendering)
   */
  refreshAllDisplays() {
    const activeTab = this.activeTab || 'tab-catalog';
    const allTabIds = [
      'tab-jewelry-analyzer', 'tab-catalog', 'tab-jewelry-photos', 'tab-jewelry-memos', 'tab-jewelry-sales',
      'tab-emerald-catalog', 'tab-emerald-photos', 'tab-emerald-analysis', 'tab-memos',
      'tab-stone-catalog', 'tab-jewel-stone-memos', 'tab-sales', 'tab-emerald-sales', 'tab-logs', 'tab-directory',
      'tab-settings', 'tab-vault'
    ];

    // 1. If an active interactive modal is open, do not disrupt the user's active workflow
    const openModals = document.querySelectorAll('.modal-overlay:not(.hidden), .modal:not(.hidden), .mobile-menu-overlay:not(.hidden)');
    let hasInteractiveModal = false;
    openModals.forEach(m => {
      if (m.classList.contains('active') || (m.style && m.style.display && m.style.display !== 'none') || !m.classList.contains('hidden')) {
        hasInteractiveModal = true;
      }
    });

    if (hasInteractiveModal) {
      allTabIds.forEach(id => this.dirtyTabs.add(id));
      this.dirtyTabs.add(activeTab);
      return;
    }

    // 2. Preserve scroll position so view doesn't jump
    const mainWorkArea = document.querySelector('.workspace-main');
    const prevScrollTop = mainWorkArea ? mainWorkArea.scrollTop : (window.scrollY || document.documentElement.scrollTop);

    // 3. Immediately render active tab and header metrics
    if (activeTab !== 'tab-catalog') {
      Catalog.renderDashboard();
    }
    this.renderTab(activeTab);

    // 4. Mark all other tabs as dirty so they only render when clicked
    allTabIds.forEach(id => {
      if (id !== activeTab) {
        this.dirtyTabs.add(id);
      } else {
        this.dirtyTabs.delete(id);
      }
    });

    // 5. Restore scroll position
    if (mainWorkArea && prevScrollTop > 0) {
      mainWorkArea.scrollTop = prevScrollTop;
    } else if (prevScrollTop > 0) {
      window.scrollTo(0, prevScrollTop);
    }

    const pathEl = document.getElementById('settings-vault-path');
    if (pathEl) pathEl.textContent = DBManager.activePath || '';
  },

  ADMIN_TABS: [
    'tab-jewelry-analyzer',
    'tab-jewelry-sales',
    'tab-jewelry-memos',
    'tab-memos',
    'tab-emerald-sales',
    'tab-emerald-analysis',
    'tab-jewel-stone-memos',
    'tab-logs',
    'tab-directory',
    'tab-settings'
  ],

  isShowroomMode() {
    return Boolean(typeof document !== 'undefined' && document.body && document.body.classList.contains('showroom-client-mode'));
  },

  getSuiteCatalogTab(suite) {
    const s = suite || this.activeApp || 'jewelry';
    if (typeof window !== 'undefined' && window.TAB_REGISTRY) {
      return window.TAB_REGISTRY.getDefaultTab(s);
    }
    if (s === 'emerald') return 'tab-emerald-catalog';
    if (s === 'stone') return 'tab-stone-catalog';
    return 'tab-catalog';
  },

  isAdminTab(tabId) {
    if (typeof window !== 'undefined' && window.TAB_REGISTRY) {
      return window.TAB_REGISTRY.isAdminTab(tabId);
    }
    return this.ADMIN_TABS.includes(tabId);
  },

  switchTab(tabId) {
    // Enforce Showroom privacy programmatically via TAB_REGISTRY: never allow admin/financial tabs while in Showroom Mode
    if (this.isShowroomMode() && this.isAdminTab(tabId)) {
      const fallbackTab = this.getSuiteCatalogTab();
      const currentlyVisible = document.querySelector('.tab-content:not(.hidden)');
      if (currentlyVisible && !this.isAdminTab(currentlyVisible.id)) {
        UI.showToast('Exit Showroom Mode to access trade & admin tools.');
        return;
      }
      tabId = fallbackTab;
    }

    this.activeTab = tabId;

    // Nav active toggle
    const navItems = document.querySelectorAll('.nav-item[data-target]');
    navItems.forEach(item => {
      const target = item.getAttribute('data-target');
      if (target === tabId) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    // Content active toggle
    const contents = document.querySelectorAll('.tab-content');
    contents.forEach(c => {
      if (c.id === tabId) {
        c.classList.remove('hidden');
        c.classList.add('active');
      } else {
        c.classList.remove('active');
        c.classList.add('hidden');
      }
    });

    const mainWorkArea = document.querySelector('.workspace-main');
    if (mainWorkArea) {
      mainWorkArea.scrollTop = 0;
    }
    if (UI.updateScrollToTop) {
      UI.updateScrollToTop();
    }

    // Lazy load tab if marked dirty
    if (this.dirtyTabs.has(tabId)) {
      this.dirtyTabs.delete(tabId);
      this.renderTab(tabId);
    }

    // Refresh header dashboard counters
    Catalog.renderDashboard();

    // Sync mobile bottom navigation active state
    this.syncMobileBottomNav(tabId);

    if (tabId === 'tab-settings' && window.BiometricAuth) {
      BiometricAuth.updateSettingsUI();
    }
  },

  syncMobileBottomNav(tabId) {
    const bottomNavBtns = document.querySelectorAll('.mobile-nav-btn[data-nav-target]');
    bottomNavBtns.forEach(btn => {
      const navTarget = btn.getAttribute('data-nav-target');
      let isMatch = false;
      if (navTarget === 'catalog') {
        isMatch = ['tab-jewelry-analyzer', 'tab-catalog', 'tab-jewelry-photos', 'tab-emerald-catalog', 'tab-emerald-analysis', 'tab-emerald-photos', 'tab-stone-catalog'].includes(tabId);
      } else if (navTarget === 'memos') {
        isMatch = ['tab-jewelry-memos', 'tab-memos', 'tab-jewel-stone-memos'].includes(tabId);
      } else if (navTarget === 'sales') {
        isMatch = ['tab-jewelry-sales', 'tab-emerald-sales'].includes(tabId);
      }
      if (isMatch) {
        btn.classList.add('active');
      } else if (navTarget !== 'add' && navTarget !== 'menu') {
        btn.classList.remove('active');
      }
    });

    const addLabel = document.getElementById('mobile-nav-add-label');
    if (addLabel) {
      if (['tab-jewelry-memos', 'tab-memos', 'tab-jewel-stone-memos'].includes(tabId)) {
        addLabel.textContent = 'New Memo';
      } else if (['tab-jewelry-sales', 'tab-emerald-sales'].includes(tabId)) {
        addLabel.textContent = 'New Sale';
      } else if (['tab-emerald-catalog', 'tab-emerald-analysis', 'tab-emerald-photos'].includes(tabId)) {
        addLabel.textContent = 'New Pudia';
      } else if (['tab-stone-catalog'].includes(tabId)) {
        addLabel.textContent = 'New Stone';
      } else {
        addLabel.textContent = 'New Piece';
      }
    }
  },

  triggerHaptic(type = 'light') {
    try {
      if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics) {
        window.Capacitor.Plugins.Haptics.impact({ style: type });
      } else if (navigator.vibrate) {
        navigator.vibrate(type === 'medium' ? 25 : 12);
      }
    } catch (e) {
      // ignore if unsupported
    }
  },

  initOrientationHandler() {
    const handleOrientation = () => {
      const isLandscape = window.innerWidth > window.innerHeight;
      const isTouchDevice = (window.isMobilePlatform && window.isMobilePlatform()) || (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
      // Distinguish handheld phones (shortest side <= 600px) from iPads/tablets (shortest side > 600px)
      // so iPads in landscape preserve the full desktop sidebar instead of a cramped phone bottom nav.
      const isPhoneViewport = Math.min(window.innerWidth, window.innerHeight) <= 600;
      const isMobile = Boolean(isTouchDevice && isPhoneViewport);
      const isTablet = Boolean(isTouchDevice && !isPhoneViewport);
      document.body.classList.toggle('orientation-landscape', isLandscape);
      document.body.classList.toggle('orientation-portrait', !isLandscape);
      document.body.classList.toggle('platform-mobile', isMobile);
      document.body.classList.toggle('platform-tablet', isTablet);
    };
    handleOrientation();
    window.addEventListener('resize', handleOrientation);
    window.addEventListener('orientationchange', handleOrientation);
    if (window.screen && window.screen.orientation) {
      window.screen.orientation.addEventListener('change', handleOrientation);
    }
  },

  initMobileBottomNav() {
    const bottomNavBtns = document.querySelectorAll('.mobile-nav-btn[data-nav-target]');
    bottomNavBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        this.triggerHaptic('light');
        const target = btn.getAttribute('data-nav-target');
        const suite = this.activeApp || 'jewelry';

        if (target === 'catalog') {
          if (suite === 'jewelry') this.switchTab('tab-catalog');
          else if (suite === 'emerald') this.switchTab('tab-emerald-catalog');
          else if (suite === 'stone') this.switchTab('tab-stone-catalog');
        } else if (target === 'memos') {
          if (suite === 'jewelry') this.switchTab('tab-jewelry-memos');
          else if (suite === 'emerald') this.switchTab('tab-memos');
          else if (suite === 'stone') this.switchTab('tab-jewel-stone-memos');
        } else if (target === 'sales') {
          if (suite === 'jewelry') this.switchTab('tab-jewelry-sales');
          else if (suite === 'emerald') this.switchTab('tab-emerald-sales');
          else if (suite === 'stone') this.switchTab('tab-jewel-stone-memos');
        } else if (target === 'add') {
          const currentTab = this.activeTab || 'tab-catalog';
          if (currentTab === 'tab-jewelry-memos') {
            if (window.JewelryMemoController) window.JewelryMemoController.openCreateMemoModal();
            return;
          }
          if (currentTab === 'tab-memos') {
            if (window.MemoController) window.MemoController.openCreateMemoModal();
            return;
          }
          if (currentTab === 'tab-jewel-stone-memos') {
            if (window.JewelStoneMemoController) window.JewelStoneMemoController.openCreateMemoModal();
            return;
          }
          if (currentTab === 'tab-jewelry-sales' || currentTab === 'tab-emerald-sales') {
            UI.showToast("Select a piece or memo to finalize a sale.", false);
            return;
          }

          if (suite === 'jewelry') {
            const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
            if (!goldRate || goldRate <= 0) {
              UI.showToast("Please set the Universal 24KT Gold Rate at the top of the screen before adding jewelry pieces.", true);
              return;
            }
            UI.resetForm();
            UI.openModal('modal-jewelry-item');
          } else if (suite === 'emerald') {
            if (window.EmeraldController) window.EmeraldController.openAddModal();
          } else if (suite === 'stone') {
            if (window.StoneController) window.StoneController.openAddModal();
          }
        } else if (target === 'menu') {
          const mobileMenuOverlay = document.getElementById('mobile-menu-overlay');
          if (mobileMenuOverlay) {
            const willOpen = mobileMenuOverlay.classList.contains('hidden');
            mobileMenuOverlay.classList.toggle('hidden');
            if (willOpen) {
              document.body.classList.add('modal-open');
            } else {
              const anyOtherModal = document.querySelector('.modal-overlay:not(.hidden)');
              if (!anyOtherModal) {
                document.body.classList.remove('modal-open');
                if (this.dirtyTabs && this.dirtyTabs.has(this.activeTab || 'tab-catalog')) {
                  this.refreshAllDisplays();
                }
              }
            }
          }
        }
      });
    });

    // Showroom Privacy Mode Toggles
    const btnShowroomMobile = document.getElementById('btn-client-showroom-mode');
    const btnShowroomDesktop = document.getElementById('btn-toggle-showroom');
    const btnExitShowroomBar = document.getElementById('btn-exit-showroom-bar');
    const handleShowroomToggle = () => this.toggleShowroomMode();
    if (btnShowroomMobile) btnShowroomMobile.addEventListener('click', handleShowroomToggle);
    if (btnShowroomDesktop) btnShowroomDesktop.addEventListener('click', handleShowroomToggle);
    if (btnExitShowroomBar) btnExitShowroomBar.addEventListener('click', handleShowroomToggle);

    // Restore showroom mode if persisted
    try {
      if (localStorage.getItem('jv-showroom-mode') === 'true') {
        document.body.classList.add('showroom-client-mode');
        this.updateShowroomUI(true);
      }
    } catch (e) {}
  },

  toggleShowroomMode() {
    this.triggerHaptic('medium');
    const isShowroom = document.body.classList.toggle('showroom-client-mode');
    try {
      localStorage.setItem('jv-showroom-mode', isShowroom ? 'true' : 'false');
    } catch (e) {}

    this.updateShowroomUI(isShowroom);

    // If client mode enabled and currently on an admin/financial tab, switch to Catalog presentation tab
    if (isShowroom) {
      const activeTabEl = document.querySelector('.tab-content:not(.hidden)');
      if (activeTabEl && this.ADMIN_TABS.includes(activeTabEl.id)) {
        this.switchTab(this.getSuiteCatalogTab());
      }
    }

    const msg = isShowroom 
      ? "✨ Client Showroom Mode ON: Trade costs, margins & admin tools hidden." 
      : "Client Showroom Mode OFF: Full financial data visible.";
    UI.showToast(msg);
  },

  updateShowroomUI(isShowroom) {
    const textEl = document.getElementById('showroom-mode-text');
    if (textEl) {
      textEl.textContent = isShowroom ? 'Exit View' : 'Showroom';
    }
    const mobileBtn = document.getElementById('btn-client-showroom-mode');
    if (mobileBtn) {
      mobileBtn.title = isShowroom ? 'Exit Client Showroom View' : 'Toggle Client Showroom View (Hides cost prices & margins)';
    }
    const desktopBtn = document.getElementById('btn-toggle-showroom');
    if (desktopBtn) {
      desktopBtn.title = isShowroom ? 'Exit Client Showroom View' : 'Toggle Client Showroom View (Hides trade margins & costs)';
    }
  },

  initAccessibility() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    // Guarantee every modal close button & icon-only button has an accessible aria-label
    document.querySelectorAll('.btn-close:not([aria-label])').forEach(btn => {
      btn.setAttribute('aria-label', btn.getAttribute('title') || 'Close dialog');
    });
    document.querySelectorAll('button.btn-icon:not([aria-label]), button.btn-view-toggle:not([aria-label])').forEach(btn => {
      const label = btn.getAttribute('title') || (btn.textContent || '').trim();
      if (label) btn.setAttribute('aria-label', label);
    });
  },

  initLogs() {
    const searchInp = document.getElementById('logs-search-input');
    if (searchInp) {
      searchInp.addEventListener('input', UI.debounce(() => this.renderActivityLogs(), 200));
    }

    const actionFilter = document.getElementById('logs-filter-action');
    if (actionFilter) {
      actionFilter.addEventListener('change', () => this.renderActivityLogs());
    }

    const dateFrom = document.getElementById('logs-filter-date-from');
    if (dateFrom) {
      dateFrom.addEventListener('change', () => this.renderActivityLogs());
    }

    const dateTo = document.getElementById('logs-filter-date-to');
    if (dateTo) {
      dateTo.addEventListener('change', () => this.renderActivityLogs());
    }

    const clearFilterBtn = document.getElementById('logs-filter-clear');
    if (clearFilterBtn) {
      clearFilterBtn.addEventListener('click', () => {
        if (searchInp) searchInp.value = '';
        if (actionFilter) actionFilter.value = '';
        if (dateFrom) dateFrom.value = '';
        if (dateTo) dateTo.value = '';
        this.renderActivityLogs();
      });
    }
  },

  /**
   * Activity logs table rendering strictly scoped to the active suite
   */
  renderActivityLogs() {
    const tbody = document.getElementById('logs-tbody');
    const emptyState = document.getElementById('logs-empty-state');
    if (!tbody) return;

    const currentSuite = this.activeApp || 'jewelry';
    const suiteTitles = {
      jewelry: 'Jewelry Suite Audit & Activity Logs',
      emerald: 'Emerald Suite Audit & Activity Logs',
      stone: 'Loose Stones Suite Audit & Activity Logs'
    };
    const suiteDescs = {
      jewelry: 'Change history and inventory audit trail for the Jewelry Suite.',
      emerald: 'Change history and lot activity audit trail for the Emerald Suite.',
      stone: 'Change history and stone stock audit trail for the Loose Stones Suite.'
    };

    const titleEl = document.getElementById('logs-suite-title');
    const descEl = document.getElementById('logs-suite-desc');
    if (titleEl) titleEl.textContent = suiteTitles[currentSuite] || 'Audit Trail & Activity Logs';
    if (descEl) descEl.textContent = suiteDescs[currentSuite] || 'Audit trail and activity log history.';

    // Fetch logs strictly for active suite
    const suiteLogs = DBManager.getLogs(currentSuite);

    // Filter logs
    const searchInp = document.getElementById('logs-search-input');
    const query = (searchInp?.value || '').toLowerCase().trim();
    const actionFilter = document.getElementById('logs-filter-action')?.value || '';
    const dateFrom = document.getElementById('logs-filter-date-from')?.value || '';
    const dateTo = document.getElementById('logs-filter-date-to')?.value || '';

    const filtered = suiteLogs.filter(log => {
      // Action filter
      if (actionFilter && log.action !== actionFilter) {
        return false;
      }

      // Date filter
      const lDate = log.timestamp ? log.timestamp.split('T')[0] : '';
      if (dateFrom && lDate < dateFrom) return false;
      if (dateTo && lDate > dateTo) return false;

      // Query search
      if (query) {
        const match =
          (log.targetName || '').toLowerCase().includes(query) ||
          (log.targetId || '').toLowerCase().includes(query) ||
          (log.details || '').toLowerCase().includes(query) ||
          (log.action || '').toLowerCase().includes(query) ||
          (log.changes || []).some(c => (c.field || '').toLowerCase().includes(query) || String(c.old).toLowerCase().includes(query) || String(c.new).toLowerCase().includes(query));
        if (!match) return false;
      }

      return true;
    });

    // Ensure logs are strictly sorted newest first
    filtered.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      tbody.parentElement.classList.add('hidden');
      if (emptyState) emptyState.classList.remove('hidden');
      return;
    }

    if (emptyState) emptyState.classList.add('hidden');
    tbody.parentElement.classList.remove('hidden');

    const fragment = document.createDocumentFragment();

    filtered.forEach(log => {
      const row = document.createElement('tr');
      
      const badgeClass = UI.escapeHtml((log.action || 'info').toLowerCase() === 'gold_rate_update' ? 'gold' : (log.action || 'info').toLowerCase());
      const actionLabel = UI.escapeHtml((log.action || 'INFO').replace(/_/g, ' '));

      const timeFormatted = new Date(log.timestamp).toLocaleString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      });

      // Diff visual rendering if edits exist (strictly escaped)
      let diffHtml = '';
      if (log.changes && log.changes.length > 0) {
        diffHtml = `<div class="log-diff-box" style="margin-top:6px;">`;
        log.changes.forEach(c => {
          diffHtml += `
            <div class="log-diff-item">
              <span class="diff-field">${UI.escapeHtml(String(c.field ?? ''))}:</span>
              <span class="diff-old">${UI.escapeHtml(String(c.old ?? ''))}</span>
              <span class="diff-arrow">&rarr;</span>
              <span class="diff-new">${UI.escapeHtml(String(c.new ?? ''))}</span>
            </div>
          `;
        });
        diffHtml += `</div>`;
      }

      row.innerHTML = `
        <td class="log-time" style="font-size:12px;color:var(--text-muted);white-space:nowrap;">${timeFormatted}</td>
        <td><span class="badge-action ${badgeClass}">${actionLabel}</span></td>
        <td class="log-target" style="font-weight:600;color:var(--text-main);">${UI.escapeHtml(log.targetName || 'Vault')}</td>
        <td>
          <div class="log-summary" style="font-size:13px;color:var(--text-main);">${UI.escapeHtml(log.details || '')}</div>
          ${diffHtml}
        </td>
      `;

      fragment.appendChild(row);
    });

    tbody.appendChild(fragment);
  },

  initTheme() {
    // Wire up header toggle button
    const toggleBtn = document.getElementById('btn-toggle-theme');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    // Wire up mobile header toggle button
    const mobileToggleBtn = document.getElementById('btn-mobile-toggle-theme');
    if (mobileToggleBtn) {
      mobileToggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    // Wire up startup screen toggle button
    const startupToggleBtn = document.getElementById('btn-startup-toggle-theme');
    if (startupToggleBtn) {
      startupToggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    // Wire up launcher screen toggle button
    const launcherToggleBtn = document.getElementById('btn-launcher-toggle-theme');
    if (launcherToggleBtn) {
      launcherToggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    // Wire up Settings tab theme preference buttons
    const btnLight = document.getElementById('btn-theme-light');
    const btnDark = document.getElementById('btn-theme-dark');
    const btnReset = document.getElementById('btn-theme-reset');

    if (btnLight) btnLight.addEventListener('click', () => this.applyTheme('light'));
    if (btnDark) btnDark.addEventListener('click', () => this.applyTheme('dark'));
    if (btnReset) btnReset.addEventListener('click', () => this.applyTheme(null));

    // Listen to system preference changes at runtime
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      // Only react if there is no explicit override in localStorage
      if (!localStorage.getItem('color-scheme')) {
        this.updateThemeAttributes(null);
      }
    });

    // Initial load sync highlight on settings page buttons
    this.highlightActiveThemeButton();
  },

  toggleTheme() {
    const currentTheme = localStorage.getItem('color-scheme');
    let targetTheme;

    if (currentTheme === 'dark') {
      targetTheme = 'light';
    } else if (currentTheme === 'light') {
      targetTheme = 'dark';
    } else {
      // If no override, check the current system state
      const isSystemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      targetTheme = isSystemDark ? 'light' : 'dark';
    }

    this.applyTheme(targetTheme);
  },

  applyTheme(theme) {
    if (theme) {
      localStorage.setItem('color-scheme', theme);
    } else {
      localStorage.removeItem('color-scheme');
    }
    this.updateThemeAttributes(theme);
    this.highlightActiveThemeButton();
  },

  updateThemeAttributes(theme) {
    const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
    
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      if (metaColorScheme) metaColorScheme.content = 'dark';
    } else if (theme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
      if (metaColorScheme) metaColorScheme.content = 'light';
    } else {
      // System default
      document.documentElement.removeAttribute('data-theme');
      if (metaColorScheme) metaColorScheme.content = 'light dark';
    }
  },

  highlightActiveThemeButton() {
    const theme = localStorage.getItem('color-scheme');
    const btnLight = document.getElementById('btn-theme-light');
    const btnDark = document.getElementById('btn-theme-dark');
    const btnReset = document.getElementById('btn-theme-reset');

    if (!btnLight || !btnDark || !btnReset) return;

    [btnLight, btnDark, btnReset].forEach(b => b.classList.remove('is-active'));
    const activeBtn = theme === 'light' ? btnLight : (theme === 'dark' ? btnDark : btnReset);
    if (activeBtn) activeBtn.classList.add('is-active');
  },

  renderJewelryPhotos() {
    const gridContainer = document.getElementById('jewelry-photos-grid');
    const emptyState = document.getElementById('jewelry-photos-empty-state');
    if (!gridContainer || !emptyState) return;

    const queryInput = document.getElementById('photo-search-input');
    const query = queryInput ? queryInput.value.toLowerCase().trim() : '';

    // Retrieve all active items & compute canonical S.No map via shared CatalogFilter
    const allItems = DBManager.getItems();
    const itemSnoMap = (typeof window !== 'undefined' && window.CatalogFilter)
      ? window.CatalogFilter.getSnoMap(allItems)
      : (() => {
          const activeDbItems = allItems.filter(i => i.status !== 'Sold');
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

    // Filter items: exclude sold pieces and match search query (SKU, Name, Category, or S.No)
    let filtered = allItems.filter(item => {
      if (item.status === 'Sold') return false;
      if (!query) return true;
      const matchSku = (item.sku || '').toLowerCase().includes(query);
      const matchName = (item.name || '').toLowerCase().includes(query);
      const matchCat = (item.category || '').toLowerCase().includes(query);
      const snoStr = String(itemSnoMap.get(item.id) || item.sno || '');
      return matchSku || matchName || matchCat || snoStr.includes(query);
    });

    // Consistently sort by S.No (Ascending) so pieces always stay in their exact fixed slots
    filtered.sort((a, b) => (itemSnoMap.get(a.id) || a.sno || 0) - (itemSnoMap.get(b.id) || b.sno || 0));

    gridContainer.innerHTML = '';

    if (filtered.length === 0) {
      gridContainer.classList.add('hidden');
      emptyState.classList.remove('hidden');
      return;
    }

    gridContainer.classList.remove('hidden');
    emptyState.classList.add('hidden');

    const fragment = document.createDocumentFragment();

    filtered.forEach(item => {
      const card = document.createElement('div');
      card.className = 'photo-card';
      const serialNumber = itemSnoMap.get(item.id) || item.sno || 1;
      
      const imgContent = item.image
        ? `<img src="${item.image}" alt="${UI.escapeHtml(item.name || 'Jewelry Photo')}" class="photo-card-img" loading="lazy" decoding="async">`
        : `<div class="product-img-placeholder-content" style="padding: 20px;">
             <svg class="product-img-placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
               <rect x="3" y="3" width="18" height="18" rx="3" ry="3"/>
               <circle cx="8.5" cy="8.5" r="1.5"/>
               <path d="M21 15l-5-5L5 21"/>
             </svg>
             <span class="product-img-placeholder-text">NO PHOTO</span>
             <span style="font-size: 10px; color: var(--text-gold-light); text-decoration: underline; margin-top: 2px;">+ Add Photo</span>
           </div>`;

      card.innerHTML = `
        <div class="photo-card-img-box ${!item.image ? 'product-img-box-placeholder' : ''}">
          ${imgContent}
        </div>
        <div class="photo-card-body">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
            <span class="product-sno-badge" style="font-family: var(--font-mono); font-weight: 800; font-size: 11px; background: var(--bg-gold-subtle, rgba(212, 175, 55, 0.15)); color: var(--text-gold-dark, #b8860b); border: 1px solid var(--border-gold-subtle, rgba(212, 175, 55, 0.3)); padding: 1px 6px; border-radius: 4px;">S.No: ${serialNumber}</span>
            <div class="photo-card-sku">${UI.escapeHtml(item.sku || 'SKU-NONE')}</div>
          </div>
          <div class="photo-card-name">${UI.escapeHtml(item.name || 'Unnamed Piece')}</div>
        </div>
      `;

      // Always open Detail view consistently (Detail modal provides "+ Upload Photo" if missing)
      card.addEventListener('click', () => {
        this.openJewelryDetailModal(item);
      });

      fragment.appendChild(card);
    });

    gridContainer.appendChild(fragment);
  },

  renderEmeraldPhotos() {
    const gridContainer = document.getElementById('emerald-photos-grid');
    const emptyState = document.getElementById('emerald-photos-empty-state');
    if (!gridContainer || !emptyState) return;

    const queryInput = document.getElementById('emerald-photo-search-input');
    const query = queryInput ? queryInput.value.toLowerCase().trim() : '';

    // Retrieve all emeralds
    const allEmeralds = DBManager.getEmeralds();

    // Filter items: must have an image, and must match query (Group, Shape, Pudia #, or Lustre)
    let filtered = allEmeralds.filter(item => {
      if (!item.image) return false;
      if (!query) return true;
      const matchGroup = (item.group || '').toLowerCase().includes(query);
      const matchShape = (item.shape || '').toLowerCase().includes(query);
      const matchColor = String(item.color || '').toLowerCase().includes(query);
      const matchLustre = (item.lustreGrade || '').toLowerCase().includes(query);
      return matchGroup || matchShape || matchColor || matchLustre;
    });

    // Sort by Pudia/Color number
    filtered.sort((a, b) => (Number(a.color) || 0) - (Number(b.color) || 0));

    gridContainer.innerHTML = '';

    if (filtered.length === 0) {
      gridContainer.classList.add('hidden');
      emptyState.classList.remove('hidden');
      return;
    }

    gridContainer.classList.remove('hidden');
    emptyState.classList.add('hidden');

    const fragment = document.createDocumentFragment();

    filtered.forEach(item => {
      const card = document.createElement('div');
      card.className = 'photo-card';
      
      card.innerHTML = `
        <div class="photo-card-img-box">
          <img src="${item.image}" alt="Pudia #${item.color}" class="photo-card-img" loading="lazy" decoding="async">
        </div>
        <div class="photo-card-body">
          <div class="photo-card-sku">${item.group || 'Lot'} #${item.color || 'N/A'}</div>
          <div class="photo-card-name">${item.shape || 'Mixed Shapes'}</div>
        </div>
      `;

      // Allow clicking the photo card to view details (by triggering share modal)
      card.addEventListener('click', () => {
        if (window.EmeraldController) {
          EmeraldController.openShareModal(item);
        }
      });

      fragment.appendChild(card);
    });

    gridContainer.appendChild(fragment);
  },

  openJewelryDetailModal(item) {
    if (!item) return;

    // 1. Populate image and notes
    const imgEl = document.getElementById('detail-jewelry-image');
    let placeholderEl = document.getElementById('detail-jewelry-image-placeholder');
    
    if (imgEl) {
      const parentContainer = imgEl.parentElement;
      if (placeholderEl) {
        placeholderEl.remove();
        placeholderEl = null;
      }

      if (item.image) {
        imgEl.src = item.image;
        imgEl.style.display = 'block';
        imgEl.style.cursor = 'zoom-in';
        imgEl.title = 'Click to view high-res photo (Pinch to zoom / fullscreen)';
        imgEl.onclick = () => this.openFullscreenLightbox(item);
      } else {
        imgEl.src = '';
        imgEl.style.display = 'none';
        
        placeholderEl = document.createElement('div');
        placeholderEl.id = 'detail-jewelry-image-placeholder';
        placeholderEl.style.cssText = 'display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--text-muted); opacity: 0.7; cursor: pointer; height: 100%; width: 100%;';
        placeholderEl.innerHTML = `
          <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
          </svg>
          <span style="font-size: 12px; font-weight: 600; text-transform: uppercase;">No Photo Attached</span>
          <button type="button" class="btn btn-secondary btn-small" id="btn-detail-add-photo" style="font-size: 11px;">+ Upload Photo</button>
        `;
        parentContainer.appendChild(placeholderEl);
        
        placeholderEl.querySelector('#btn-detail-add-photo').addEventListener('click', () => {
          UI.closeModal('modal-jewelry-detail');
          document.getElementById('jewelry-modal-title').textContent = "Edit Jewelry Piece & Add Photo";
          UI.loadItemIntoForm(item);
          UI.openModal('modal-jewelry-item');
        });
      }
    }

    const descEl = document.getElementById('detail-jewelry-description');
    if (descEl) {
      descEl.textContent = item.description || 'No description / notes recorded for this piece.';
    }

    // 2. Populate basic meta
    const snoVal = item.sno || (window.Catalog && Catalog.getItemSno ? Catalog.getItemSno(item) : '—');
    const snoEl = document.getElementById('detail-jewelry-sno');
    if (snoEl) {
      snoEl.textContent = `S.No: ${snoVal}`;
    }

    document.getElementById('detail-jewelry-name').textContent = item.name || 'Unnamed Piece';
    document.getElementById('detail-jewelry-sku').textContent = item.sku || 'SKU-NONE';
    document.getElementById('detail-jewelry-category').textContent = item.category || 'Jewelry';

    // 3. Status Badge (unified via CatalogFilter)
    const statusBadge = document.getElementById('detail-jewelry-status');
    if (statusBadge) {
      statusBadge.className = 'badge-status';
      const label = (typeof window !== 'undefined' && window.CatalogFilter)
        ? window.CatalogFilter.statusLabel(item)
        : ((item.sold || (item.status || '').toLowerCase() === 'sold') ? 'Sold' : ((item.memoId || ['issued', 'on memo'].includes((item.status || '').toLowerCase())) ? 'On Memo' : 'In Stock'));
      const statusClass = label === 'Sold' ? 'sold' : (label === 'On Memo' ? 'memo' : 'stock');
      statusBadge.classList.add(statusClass);
      statusBadge.textContent = label;
    }

    // 4. Metals List
    const metalsList = document.getElementById('detail-jewelry-metals-list');
    const netMetals = Calc.getNetMetals(item);
    if (metalsList) {
      metalsList.innerHTML = '';
      if (netMetals.length === 0) {
        metalsList.innerHTML = '<div style="color: var(--text-muted);">No metal components recorded.</div>';
      } else {
        const isShowroomMode = document.body.classList.contains('showroom-client-mode');
        netMetals.forEach(m => {
          const div = document.createElement('div');
          const valTag = (!isShowroomMode && (m.directValue || m.totalValue)) ? ` · <span style="color: var(--text-gold-light); font-weight: 600;">₹${Number(m.directValue || m.totalValue).toLocaleString('en-IN')} (Direct Value)</span>` : '';
          const ktPart = (m.karat !== undefined && m.karat !== null && String(m.karat).trim() !== '') ? `${UI.escapeHtml(String(m.karat))}KT Gold` : 'Gold';
          div.innerHTML = `<strong>${UI.escapeHtml(m.name || 'Metal')} (${ktPart}):</strong> Gross: ${Number(m.grossWeight || 0).toFixed(3)}g (Net: ${Number(m.netWeight || 0).toFixed(3)}g, Wastage: ${Number(m.wastage || 0).toFixed(2)}%)${valTag}`;
          metalsList.appendChild(div);
        });
      }
    }

    // 5. Weight summary
    let totalGemWeight = 0;
    (item.stones || []).forEach(s => totalGemWeight += Number(s.weight || s.carats || s.cts || s.totalWeight || 0));
    (item.diamondsPolki || []).forEach(d => totalGemWeight += Number(d.weight || d.carats || d.cts || d.totalWeight || 0));

    const totalGrossWeight = netMetals.reduce((sum, m) => sum + Number(m.grossWeight || 0), 0);
    const netMetalWeight = netMetals.reduce((sum, m) => sum + Number(m.netWeight || 0), 0);

    document.getElementById('detail-jewelry-gross-wt').textContent = totalGrossWeight.toFixed(3);
    document.getElementById('detail-jewelry-net-wt').textContent = netMetalWeight.toFixed(3);
    document.getElementById('detail-jewelry-gem-wt').textContent = totalGemWeight.toFixed(2);

    const mfgDateEl = document.getElementById('detail-jewelry-mfg-date');
    if (mfgDateEl) mfgDateEl.textContent = item.mfgDate || (item.createdAt ? item.createdAt.split('T')[0] : 'N/A');

    const mfgRate = item.mfgGoldRate24kt || item.goldRateAtAddition || 0;
    const mfgGoldRateEl = document.getElementById('detail-jewelry-mfg-gold-rate');
    if (mfgGoldRateEl) mfgGoldRateEl.textContent = mfgRate > 0 ? `₹${mfgRate.toLocaleString()}/g` : 'N/A';

    const commVal = typeof item.commission === 'object' ? Number(item.commission.value || 0) : Number(item.commission || 0);
    const metaCommEl = document.getElementById('detail-jewelry-meta-commission');
    if (metaCommEl) {
      metaCommEl.textContent = `₹${commVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }

    const isShowroom = document.body.classList.contains('showroom-client-mode');

    // 6. Gemstones Breakdown
    const gemCard = document.getElementById('detail-jewelry-gemstones-card');
    const gemList = document.getElementById('detail-jewelry-gemstones-list');
    if (gemCard && gemList) {
      gemList.innerHTML = '';
      const stones = item.stones || [];
      if (stones.length > 0) {
        gemCard.style.display = 'block';
        stones.forEach(s => {
          const div = document.createElement('div');
          if (isShowroom) {
            div.innerHTML = `• <strong>${UI.escapeHtml(s.type || 'Stone')} (${UI.escapeHtml(s.shape || 'Any')}):</strong> ${Number(s.weight || 0).toFixed(2)} cts total (${s.pieces || 1} ${Number(s.pieces) === 1 ? 'pc' : 'pcs'})`;
          } else {
            div.innerHTML = `• <strong>${UI.escapeHtml(s.type || 'Stone')} (${UI.escapeHtml(s.shape || 'Any')}):</strong> ${Number(s.weight || 0).toFixed(2)} cts @ ₹${Number(s.ratePerCarat || 0).toLocaleString()}/ct (Total: ₹${Number(s.totalValue || 0).toLocaleString()})`;
          }
          gemList.appendChild(div);
        });
      } else {
        gemCard.style.display = 'none';
      }
    }

    // 7. Diamonds Breakdown
    const diaCard = document.getElementById('detail-jewelry-diamonds-card');
    const diaList = document.getElementById('detail-jewelry-diamonds-list');
    if (diaCard && diaList) {
      diaList.innerHTML = '';
      const diamonds = item.diamondsPolki || [];
      if (diamonds.length > 0) {
        diaCard.style.display = 'block';
        diamonds.forEach(d => {
          const div = document.createElement('div');
          if (isShowroom) {
            div.innerHTML = `• <strong>${UI.escapeHtml(d.type || 'Diamond')} (${UI.escapeHtml(d.shape || 'Any')}):</strong> ${Number(d.weight || 0).toFixed(2)} cts total (${d.pieces || 1} ${Number(d.pieces) === 1 ? 'pc' : 'pcs'})`;
          } else {
            div.innerHTML = `• <strong>${UI.escapeHtml(d.type || 'Diamond')} (${UI.escapeHtml(d.shape || 'Any')}):</strong> ${Number(d.weight || 0).toFixed(2)} cts @ ₹${Number(d.ratePerCarat || 0).toLocaleString()}/ct (Total: ₹${Number(d.totalValue || 0).toLocaleString()})`;
          }
          diaList.appendChild(div);
        });
      } else {
        diaCard.style.display = 'none';
      }
    }

    // 8. Valuations
    const canonicalItem = (DBManager.getItems() || []).find(i => i.id === item.id) || item;
    const savedProfitPct = Number(canonicalItem.profitPercentage !== undefined ? canonicalItem.profitPercentage : 40);
    const catalogCustomProfit = (window.Catalog && typeof Catalog.getActiveCustomProfitMargin === 'function')
      ? Catalog.getActiveCustomProfitMargin()
      : null;
    const initialProfitPct = catalogCustomProfit !== null ? catalogCustomProfit : savedProfitPct;

    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const baseEvaluation = Calc.evaluateItem(canonicalItem, goldRate);
    const initialEvaluation = Calc.evaluateItem(canonicalItem, goldRate, undefined, { profitPercentage: initialProfitPct });
    
    document.getElementById('detail-jewelry-market-price').textContent = `₹${baseEvaluation.marketCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    
    const mfgPriceEl = document.getElementById('detail-jewelry-mfg-price');
    if (mfgPriceEl) {
      mfgPriceEl.textContent = `₹${baseEvaluation.mfgGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
    
    const homeCostWrapper = document.getElementById('detail-jewelry-home-cost-wrapper');
    if (baseEvaluation.hasEmerald) {
      if (homeCostWrapper) homeCostWrapper.style.display = 'block';
      document.getElementById('detail-jewelry-home-price').textContent = `₹${baseEvaluation.homeCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    } else {
      if (homeCostWrapper) homeCostWrapper.style.display = 'none';
    }

    const detailCommEl = document.getElementById('detail-jewelry-commission');
    if (detailCommEl) {
      detailCommEl.textContent = `₹${commVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }
    
    document.getElementById('detail-jewelry-selling-price').textContent = `₹${initialEvaluation.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    // 8b. Interactive Custom Profit Margin % (Excluding Emeralds) Preview in Detail View
    const savedBadgeEl = document.getElementById('detail-jewelry-saved-profit-badge');
    if (savedBadgeEl) {
      savedBadgeEl.textContent = `Saved: ${savedProfitPct.toFixed(1)}%`;
    }

    const updateDetailCustomProfitView = (rawVal) => {
      const sellingPriceEl = document.getElementById('detail-jewelry-selling-price');
      const noteEl = document.getElementById('detail-jewelry-custom-profit-note');
      const resetBtnEl = document.getElementById('btn-detail-reset-profit-pct');
      const parsed = (rawVal !== '' && rawVal !== null && rawVal !== undefined) ? Number(rawVal) : NaN;
      const effectivePct = (Number.isFinite(parsed) && parsed >= 0) ? parsed : savedProfitPct;
      const customEval = Calc.evaluateItem(canonicalItem, goldRate, undefined, { profitPercentage: effectivePct });

      if (sellingPriceEl) {
        sellingPriceEl.textContent = `₹${customEval.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      }

      const isOverridden = Number.isFinite(parsed) && parsed >= 0 && Math.abs(parsed - savedProfitPct) > 0.0001;
      if (resetBtnEl) {
        resetBtnEl.style.display = isOverridden ? 'inline-flex' : 'none';
      }
      if (noteEl) {
        if (isOverridden) {
          noteEl.textContent = `Custom ${effectivePct.toFixed(1)}% applied (Emeralds excluded) • Saved (${savedProfitPct.toFixed(1)}%) SP: ₹${baseEvaluation.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
          noteEl.style.color = 'var(--text-gold-dark)';
        } else {
          noteEl.textContent = 'Applies profit % strictly on non-emerald cost (Emeralds added at 1.0x without markup). Preview only — saved item is unchanged.';
          noteEl.style.color = 'var(--text-muted)';
        }
      }
    };

    const profitInputEl = document.getElementById('detail-jewelry-custom-profit-pct');
    if (profitInputEl) {
      const freshInput = profitInputEl.cloneNode(true);
      freshInput.value = Number(initialProfitPct).toFixed(1);
      profitInputEl.parentNode.replaceChild(freshInput, profitInputEl);
      freshInput.addEventListener('input', () => updateDetailCustomProfitView(freshInput.value));
      freshInput.addEventListener('change', () => updateDetailCustomProfitView(freshInput.value));
    }

    const resetProfitBtn = document.getElementById('btn-detail-reset-profit-pct');
    if (resetProfitBtn) {
      const freshResetBtn = resetProfitBtn.cloneNode(true);
      resetProfitBtn.parentNode.replaceChild(freshResetBtn, resetProfitBtn);
      freshResetBtn.addEventListener('click', () => {
        const inp = document.getElementById('detail-jewelry-custom-profit-pct');
        if (inp) inp.value = savedProfitPct.toFixed(1);
        updateDetailCustomProfitView(savedProfitPct);
      });
    }

    updateDetailCustomProfitView(initialProfitPct);

    // 9. Edit & Sell button wire up
    const btnEdit = document.getElementById('btn-detail-edit-item');
    if (btnEdit) {
      const newBtn = btnEdit.cloneNode(true);
      btnEdit.parentNode.replaceChild(newBtn, btnEdit);
      newBtn.addEventListener('click', () => {
        UI.closeModal('modal-jewelry-detail');
        document.getElementById('jewelry-modal-title').textContent = "Edit Jewelry Piece";
        UI.loadItemIntoForm(canonicalItem);
        UI.openModal('modal-jewelry-item');
      });
    }

    const btnSell = document.getElementById('btn-detail-sell-item');
    if (btnSell) {
      const newSellBtn = btnSell.cloneNode(true);
      btnSell.parentNode.replaceChild(newSellBtn, btnSell);
      if (item.status === 'Sold') {
        newSellBtn.textContent = "Item Sold";
        newSellBtn.disabled = true;
        newSellBtn.style.opacity = '0.6';
      } else {
        newSellBtn.textContent = "Record Sale";
        newSellBtn.disabled = false;
        newSellBtn.style.opacity = '1';
        newSellBtn.addEventListener('click', () => {
          UI.closeModal('modal-jewelry-detail');
          if (window.JewelryMemoController) {
            JewelryMemoController.openCompleteSaleModal(null, -1, item);
          }
        });
      }
    }

    UI.openModal('modal-jewelry-detail');
  },

  activeApp: null,

  launchApp(appName) {
    this.activeApp = appName;
    this.previousApp = appName;
    
    // Hide Launcher Portal Screen
    const ls = document.getElementById('app-launcher-screen');
    if (ls) {
      ls.classList.add('hidden');
      ls.style.display = 'none';
    }
    // Show Main Workspace
    const ws = document.getElementById('app-workspace');
    if (ws) {
      ws.classList.remove('hidden');
      ws.style.display = '';
    }

    // Filter sidebar navigation groups
    const appGroups = document.querySelectorAll('.sidebar-app-group[data-app-group]');
    appGroups.forEach(group => {
      const groupName = group.getAttribute('data-app-group');
      if (groupName === appName || groupName === 'system') {
        group.classList.remove('hidden');
      } else {
        group.classList.add('hidden');
      }
    });

    // Also filter mobile menu items based on active app suite
    const mobileItems = document.querySelectorAll('.mobile-menu-item[data-action]');
    mobileItems.forEach(item => {
      const action = item.getAttribute('data-action');
      let show = false;
      if (appName === 'jewelry') {
        show = ['tab-jewelry-analyzer', 'tab-catalog', 'tab-jewelry-photos', 'tab-jewelry-memos', 'tab-jewelry-sales', 'tab-logs', 'tab-directory', 'tab-settings', 'add-jewelry', 'add-jewelry-memo', 'switch-app'].includes(action);
      } else if (appName === 'emerald') {
        show = ['tab-emerald-catalog', 'tab-emerald-analysis', 'tab-emerald-photos', 'tab-memos', 'tab-emerald-sales', 'tab-logs', 'tab-directory', 'tab-settings', 'add-emerald', 'add-memo', 'switch-app'].includes(action);
      } else if (appName === 'stone') {
        show = ['tab-stone-catalog', 'tab-jewel-stone-memos', 'tab-logs', 'tab-directory', 'tab-settings', 'add-stone', 'add-jewel-stone-memo', 'switch-app'].includes(action);
      }
      
      if (show) {
        item.style.display = 'flex';
      } else {
        item.style.display = 'none';
      }
    });

    // Automatically boot into the first/default tab of the selected app suite
    let defaultTab = 'tab-catalog';
    const suiteBadge = document.getElementById('active-suite-badge');
    const navCatalogLabel = document.getElementById('mobile-nav-catalog-label');
    const navAddLabel = document.getElementById('mobile-nav-add-label');

    if (appName === 'jewelry') {
      defaultTab = 'tab-catalog';
      if (suiteBadge) suiteBadge.textContent = 'JEWELRY SUITE';
      if (navCatalogLabel) navCatalogLabel.textContent = 'Catalog';
      if (navAddLabel) navAddLabel.textContent = 'New Piece';
    } else if (appName === 'emerald') {
      defaultTab = 'tab-emerald-catalog';
      if (suiteBadge) suiteBadge.textContent = 'EMERALD SUITE';
      if (navCatalogLabel) navCatalogLabel.textContent = 'Emeralds';
      if (navAddLabel) navAddLabel.textContent = 'New Pudia';
    } else if (appName === 'stone') {
      defaultTab = 'tab-stone-catalog';
      if (suiteBadge) suiteBadge.textContent = 'LOOSE STONES';
      if (navCatalogLabel) navCatalogLabel.textContent = 'Stones';
      if (navAddLabel) navAddLabel.textContent = 'New Stone';
    }

    this.switchTab(defaultTab);
  },

  launcherFocusIndex: 0,
  launcherFocusableIds: [
    'btn-launch-jewelry',
    'btn-launch-emerald',
    'btn-launch-stone',
    'btn-launcher-return',
    'btn-launcher-disconnect',
    'btn-launcher-toggle-theme',
    'btn-launcher-close'
  ],

  workspaceFocusIndex: -1,

  getVisibleWorkspaceFocusableElements() {
    const elements = [];
    
    // 1. Visible Sidebar navigation items for current suite
    const visibleNavItems = document.querySelectorAll('.workspace-sidebar .sidebar-app-group:not(.hidden) .nav-item');
    visibleNavItems.forEach(el => elements.push(el));

    // 2. Header rates edit buttons
    const btnEditGold = document.getElementById('btn-edit-gold-rate');
    if (btnEditGold) elements.push(btnEditGold);
    const btnEditUsd = document.getElementById('btn-edit-usd-rate');
    if (btnEditUsd) elements.push(btnEditUsd);

    // 3. Header Theme Toggle
    const btnToggleTheme = document.getElementById('btn-toggle-theme');
    if (btnToggleTheme) elements.push(btnToggleTheme);

    // 4. Header Browse Vault / Switch Database button
    const btnBrowseVault = document.getElementById('btn-browse-vault');
    if (btnBrowseVault) elements.push(btnBrowseVault);

    // 5. Active Tab interactive controls & buttons (Catalog / Memos / Sales etc.)
    const activeTabEl = document.querySelector('.tab-content.active:not(.hidden), .tab-content:not(.hidden)');
    if (activeTabEl) {
      // Find filter bar inputs, selects, buttons inside active tab
      const tabControls = activeTabEl.querySelectorAll(
        '.filter-bar input:not([type="hidden"]), .filter-bar select, .filter-bar button:not([disabled]), .filter-bar label.btn, ' +
        '.metrics-bar button:not([disabled]), .analysis-filter-bar select, .analysis-filter-bar button, ' +
        '.empty-state-card:not(.hidden) button, .tab-header-row button, .tab-header-row input'
      );
      tabControls.forEach(el => {
        // Only include visibly displayed controls
        if (el.offsetParent !== null && !elements.includes(el)) {
          elements.push(el);
        }
      });

      // 6. Action buttons inside catalog items/cards or list rows (first few actionable items)
      const itemActionBtns = activeTabEl.querySelectorAll(
        '.catalog-grid-container button, .emerald-pudia-grid button, .logs-table tbody button'
      );
      itemActionBtns.forEach(btn => {
        if (btn.offsetParent !== null && !elements.includes(btn)) {
          elements.push(btn);
        }
      });
    }

    return elements;
  },

  initWorkspaceKeyboardNav() {
    window.addEventListener('keydown', (e) => {
      const workspace = document.getElementById('app-workspace');
      if (!workspace || workspace.classList.contains('hidden')) return;

      // Never intercept keys when any modal, confirmation dialog, or mobile drawer is open
      const openModal = document.querySelector('.modal-overlay:not(.hidden), .confirm-modal-overlay:not(.hidden), .mobile-menu-overlay:not(.hidden)');
      if (openModal) return;

      // Never hijack native browser Tab focus order
      if (e.key === 'Tab') return;

      // When user is interacting with any input/textarea/select/contentEditable, let native keys work
      const activeEl = document.activeElement;
      const isInputActive = activeEl && (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName) || activeEl.isContentEditable);

      if (isInputActive) {
        if (e.key === 'Escape') {
          activeEl.blur();
        }
        return;
      }

      const elements = this.getVisibleWorkspaceFocusableElements();
      if (elements.length === 0) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.workspaceFocusIndex = (this.workspaceFocusIndex + 1) % elements.length;
        this.updateWorkspaceFocus(elements);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        this.workspaceFocusIndex = (this.workspaceFocusIndex - 1 + elements.length) % elements.length;
        this.updateWorkspaceFocus(elements);
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (this.workspaceFocusIndex >= 0 && this.workspaceFocusIndex < elements.length) {
          e.preventDefault();
          const target = elements[this.workspaceFocusIndex];
          if (target) {
            target.click();
            if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
              target.focus();
            }
          }
        }
      }
    });

    // Reset workspace focus when mouse is clicked anywhere
    window.addEventListener('mousedown', (e) => {
      const workspace = document.getElementById('app-workspace');
      if (workspace && !workspace.classList.contains('hidden')) {
        this.clearWorkspaceHighlights();
        this.workspaceFocusIndex = -1;
      }
    });
  },

  updateWorkspaceFocus(elements) {
    elements.forEach((el, idx) => {
      if (idx === this.workspaceFocusIndex) {
        el.classList.add('kb-highlight');
        el.focus({ preventScroll: false });
        if (typeof el.scrollIntoViewIfNeeded === 'function') {
          el.scrollIntoViewIfNeeded();
        }
      } else {
        el.classList.remove('kb-highlight');
      }
    });
  },

  clearWorkspaceHighlights() {
    const allHighlighted = document.querySelectorAll('.kb-highlight');
    allHighlighted.forEach(el => el.classList.remove('kb-highlight'));
  },

  initLauncherKeyboardNav() {
    this.initWorkspaceKeyboardNav();

    window.addEventListener('keydown', (e) => {
      const launcherScreen = document.getElementById('app-launcher-screen');
      if (!launcherScreen || launcherScreen.classList.contains('hidden')) return;

      // Ignore if typing inside any input or textarea
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        this.launchApp(this.previousApp || 'jewelry');
        return;
      }

      const ids = this.launcherFocusableIds;

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        this.launcherFocusIndex = (this.launcherFocusIndex + 1) % ids.length;
        this.updateLauncherFocus();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault();
        this.launcherFocusIndex = (this.launcherFocusIndex - 1 + ids.length) % ids.length;
        this.updateLauncherFocus();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.triggerFocusedLauncherItem();
      }
    });

    // Hovering with mouse should smoothly synchronize the keyboard focus index
    this.launcherFocusableIds.forEach((id, idx) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('mouseenter', () => {
          this.launcherFocusIndex = idx;
          this.updateLauncherFocus();
        });
      }
    });
  },

  updateLauncherFocus() {
    this.launcherFocusableIds.forEach((id, idx) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (idx === this.launcherFocusIndex) {
        el.classList.add('kb-highlight');
        el.focus({ preventScroll: true });
      } else {
        el.classList.remove('kb-highlight');
      }
    });
  },

  triggerFocusedLauncherItem() {
    const currentId = this.launcherFocusableIds[this.launcherFocusIndex];
    const el = document.getElementById(currentId);
    if (el) {
      // Add quick press animation
      el.click();
    }
  },

  showLauncher() {
    this.previousApp = this.activeApp || 'jewelry';
    this.activeApp = null;
    this.clearWorkspaceHighlights();
    this.workspaceFocusIndex = -1;
    const ws = document.getElementById('app-workspace');
    if (ws) {
      ws.classList.add('hidden');
      ws.style.display = 'none';
    }
    const ss = document.getElementById('startup-screen');
    if (ss) {
      ss.classList.add('hidden');
      ss.style.display = 'none';
    }
    const ls = document.getElementById('app-launcher-screen');
    if (ls) {
      ls.classList.remove('hidden');
      ls.style.display = 'flex';
    }

    const dbPathText = document.getElementById('launcher-db-path-text');
    if (dbPathText) {
      const activeProject = (window.CloudSync && window.CloudSync.config && window.CloudSync.config.projectId) || 'mava-gems-ios';
      dbPathText.textContent = `Synchronized (${activeProject})`;
    }

    // Default highlighter to first suite (Jewelry Suite) on launcher open
    this.launcherFocusIndex = 0;
    this.updateLauncherFocus();
  },

  initCommandPalette() {
    const paletteModal = document.getElementById('modal-command-palette');
    const headerCmdBtn = document.getElementById('btn-header-command-palette');
    if (headerCmdBtn) {
      headerCmdBtn.addEventListener('click', () => this.toggleCommandPalette(true));
    }
    const input = document.getElementById('command-palette-input');
    const resultsContainer = document.getElementById('command-palette-results');
    if (!paletteModal || !input) return;

    // Toggle on Cmd+K / Ctrl+K
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.toggleCommandPalette();
      }
    });

    // Close on backdrop click
    paletteModal.addEventListener('click', (e) => {
      if (e.target === paletteModal) {
        this.toggleCommandPalette(false);
      }
    });

    // Close on badge click
    const badge = paletteModal.querySelector('.command-palette-badge');
    if (badge) {
      badge.addEventListener('click', () => this.toggleCommandPalette(false));
    }

    // Input search typing
    input.addEventListener('input', () => {
      this.renderCommandPaletteResults(input.value.trim());
    });

    // Arrow keys & Enter inside palette
    input.addEventListener('keydown', (e) => {
      const items = resultsContainer.querySelectorAll('.command-palette-item');
      if (!items.length) return;

      let activeIndex = -1;
      items.forEach((it, idx) => {
        if (it.classList.contains('active')) activeIndex = idx;
      });

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = (activeIndex + 1) % items.length;
        items.forEach((it, idx) => it.classList.toggle('active', idx === nextIdx));
        items[nextIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = (activeIndex - 1 + items.length) % items.length;
        items.forEach((it, idx) => it.classList.toggle('active', idx === prevIdx));
        items[prevIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const activeItem = items[activeIndex >= 0 ? activeIndex : 0];
        if (activeItem) activeItem.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleCommandPalette(false);
      }
    });
  },

  toggleCommandPalette(forceOpen = null) {
    const paletteModal = document.getElementById('modal-command-palette');
    const input = document.getElementById('command-palette-input');
    if (!paletteModal || !input) return;

    const isCurrentlyOpen = !paletteModal.classList.contains('hidden');
    const shouldOpen = forceOpen !== null ? forceOpen : !isCurrentlyOpen;

    if (shouldOpen) {
      UI.openModal('modal-command-palette');
      input.value = '';
      this.renderCommandPaletteResults('');
      setTimeout(() => input.focus(), 50);
    } else {
      UI.closeModal('modal-command-palette');
      input.blur();
    }
  },

  getCommandPaletteActions() {
    const allActions = [
      { id: 'nav-catalog', title: 'Jewelry Catalog', desc: 'Browse stock inventory', group: 'Navigation', shortcut: 'Cmd+1', icon: '💎', action: () => { if (this.activeApp !== 'jewelry') this.launchApp('jewelry'); else this.switchTab('tab-catalog'); } },
      { id: 'nav-analyzer', title: 'Jewelry Analyzer', desc: 'Portfolio dashboard & metrics', group: 'Navigation', shortcut: '', icon: '📊', adminOnly: true, action: () => { if (this.activeApp !== 'jewelry') this.launchApp('jewelry'); this.switchTab('tab-jewelry-analyzer'); } },
      { id: 'nav-memos', title: 'Jewelry Memos', desc: 'Active consignments & approvals', group: 'Navigation', shortcut: 'Cmd+2', icon: '📝', adminOnly: true, action: () => { if (this.activeApp !== 'jewelry') this.launchApp('jewelry'); this.switchTab('tab-jewelry-memos'); } },
      { id: 'nav-sales', title: 'Jewelry Sales', desc: 'Closed sales & profit analysis', group: 'Navigation', shortcut: 'Cmd+3', icon: '💰', adminOnly: true, action: () => { if (this.activeApp !== 'jewelry') this.launchApp('jewelry'); this.switchTab('tab-jewelry-sales'); } },
      { id: 'nav-photos', title: 'Jewelry Photos', desc: 'Visual media gallery', group: 'Navigation', shortcut: '', icon: '🖼️', action: () => { if (this.activeApp !== 'jewelry') this.launchApp('jewelry'); this.switchTab('tab-jewelry-photos'); } },
      { id: 'nav-emerald', title: 'Emerald Suite', desc: 'Switch to Emerald Pudias catalog', group: 'Navigation', shortcut: 'Cmd+4', icon: '🟢', action: () => { this.switchAppSuite('emerald'); this.switchTab('tab-emerald-catalog'); } },
      { id: 'nav-stone', title: 'Loose Stones Suite', desc: 'Switch to Loose Stones catalog', group: 'Navigation', shortcut: 'Cmd+5', icon: '✨', action: () => { this.switchAppSuite('stone'); this.switchTab('tab-stone-catalog'); } },
      { id: 'nav-logs', title: 'Activity Logs', desc: 'System audit trail and changes', group: 'Navigation', shortcut: '', icon: '📜', adminOnly: true, action: () => this.switchTab('tab-logs') },
      { id: 'nav-directory', title: 'Directory', desc: 'Brokers, clients & manufacturers with statements', group: 'Navigation', shortcut: '', icon: '👥', adminOnly: true, action: () => this.switchTab('tab-directory') },

      { id: 'act-add-piece', title: 'Add New Jewelry Piece', desc: 'Create a new inventory piece', group: 'Quick Actions', shortcut: 'Cmd+N', icon: '➕', adminOnly: true, action: () => {
        const titleEl = document.getElementById('jewelry-modal-title');
        if (titleEl) titleEl.textContent = "Add New Jewelry Piece";
        UI.resetForm();
        UI.openModal('modal-jewelry-item');
      } },
      { id: 'act-new-memo', title: 'Issue New Memo', desc: 'Create a memo consignment challan', group: 'Quick Actions', shortcut: '', icon: '📑', adminOnly: true, action: () => {
        if (window.JewelryMemoController) JewelryMemoController.openCreateMemoModal();
      } },
      { id: 'act-toggle-showroom', title: 'Toggle Showroom Mode', desc: 'Hide costs & margins for clients', group: 'Quick Actions', shortcut: 'Cmd+Shift+S', icon: '👁️', action: () => this.toggleShowroomMode() },
      { id: 'act-gold-rate', title: 'Update 24KT Gold Rate', desc: 'Set live bullion gold price / gram', group: 'Quick Actions', shortcut: '', icon: '🪙', adminOnly: true, action: () => UI.openModal('modal-gold-rate') },
      { id: 'act-usd-rate', title: 'Update USD/INR Rate', desc: 'Set currency exchange multiplier', group: 'Quick Actions', shortcut: '', icon: '💵', adminOnly: true, action: () => UI.openModal('modal-usd-rate') },
      { id: 'act-toggle-theme', title: 'Toggle Dark / Light Theme', desc: 'Switch color scheme', group: 'Quick Actions', shortcut: '', icon: '🌓', action: () => this.toggleTheme() },
      { id: 'act-export-excel', title: 'Export Inventory to Excel', desc: 'Download comprehensive .xlsx spreadsheet', group: 'Quick Actions', shortcut: '', icon: '📥', adminOnly: true, action: () => {
        if (window.Catalog && Catalog.openExportModal) Catalog.openExportModal();
      } }
    ];
    return this.isShowroomMode() ? allActions.filter(a => !a.adminOnly) : allActions;
  },

  renderCommandPaletteResults(query = '') {
    const container = document.getElementById('command-palette-results');
    if (!container) return;
    container.innerHTML = '';

    const q = query.toLowerCase().trim();
    const actions = this.getCommandPaletteActions();
    const matchedActions = actions.filter(a => !q || a.title.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q) || a.group.toLowerCase().includes(q));

    // Also search active inventory pieces if query is provided
    let matchedPieces = [];
    if (q.length >= 1 && window.DBManager) {
      const items = DBManager.getItems() || [];
      matchedPieces = items.filter(it => {
        const skuMatch = (it.sku || '').toLowerCase().includes(q);
        const nameMatch = (it.name || '').toLowerCase().includes(q);
        const snoMatch = String(it.sno || '').includes(q);
        return skuMatch || nameMatch || snoMatch;
      }).slice(0, 8);
    }

    if (!matchedActions.length && !matchedPieces.length) {
      container.innerHTML = `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 13px;">
          No commands or inventory pieces found matching "<strong style="color: var(--text-main);">${UI.escapeHtml(query)}</strong>"
        </div>
      `;
      return;
    }

    let isFirst = true;

    // Render Actions Grouped
    const groups = ['Quick Actions', 'Navigation'];
    groups.forEach(groupName => {
      const groupItems = matchedActions.filter(a => a.group === groupName);
      if (groupItems.length > 0) {
        const titleEl = document.createElement('div');
        titleEl.className = 'command-palette-group-title';
        titleEl.textContent = groupName;
        container.appendChild(titleEl);

        groupItems.forEach(item => {
          const row = document.createElement('div');
          row.className = 'command-palette-item' + (isFirst ? ' active' : '');
          if (isFirst) isFirst = false;

          row.innerHTML = `
            <div class="command-palette-item-left">
              <span class="command-palette-item-icon">${item.icon}</span>
              <div>
                <strong>${UI.escapeHtml(item.title)}</strong>
                <span class="command-palette-item-desc">${UI.escapeHtml(item.desc)}</span>
              </div>
            </div>
            ${item.shortcut ? `<span class="command-palette-shortcut">${item.shortcut}</span>` : ''}
          `;

          row.addEventListener('click', () => {
            this.toggleCommandPalette(false);
            try { item.action(); } catch (e) { console.error(e); }
          });
          container.appendChild(row);
        });
      }
    });

    // Render Matched Inventory Pieces
    if (matchedPieces.length > 0) {
      const pieceTitleEl = document.createElement('div');
      pieceTitleEl.className = 'command-palette-group-title';
      pieceTitleEl.textContent = 'Inventory Pieces';
      container.appendChild(pieceTitleEl);

      matchedPieces.forEach(piece => {
        const row = document.createElement('div');
        row.className = 'command-palette-item' + (isFirst ? ' active' : '');
        if (isFirst) isFirst = false;

        const sno = piece.sno ? `S.No: ${piece.sno} • ` : '';
        const cat = piece.category || 'Jewelry';
        row.innerHTML = `
          <div class="command-palette-item-left">
            <span class="command-palette-item-icon">💎</span>
            <div>
              <strong>${UI.escapeHtml(piece.name || 'Piece')}</strong>
              <span class="command-palette-item-desc">${sno}${UI.escapeHtml(piece.sku || '')} (${cat})</span>
            </div>
          </div>
          <span class="command-palette-shortcut">Jump to Piece &rarr;</span>
        `;

        row.addEventListener('click', () => {
          this.toggleCommandPalette(false);
          this.openJewelryDetailModal(piece);
        });
        container.appendChild(row);
      });
    }
  },

  initGlobalPowerShortcuts() {
    window.addEventListener('keydown', (e) => {
      const activeEl = document.activeElement;
      const isInput = activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);

      // 1. Esc closes modal, lightbox, palette, or mobile menu
      if (e.key === 'Escape') {
        const palette = document.getElementById('modal-command-palette');
        if (palette && !palette.classList.contains('hidden')) {
          this.toggleCommandPalette(false);
          return;
        }
        const lightbox = document.getElementById('modal-image-lightbox');
        if (lightbox && !lightbox.classList.contains('hidden')) {
          UI.closeModal('modal-image-lightbox');
          return;
        }
        const mobileMenu = document.getElementById('mobile-menu-overlay');
        if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
          mobileMenu.classList.add('hidden');
          document.body.classList.remove('modal-open');
          return;
        }
        // Dismiss top-most active modal (using LIFO modal stack when available)
        const openModals = Array.from(document.querySelectorAll('.modal-overlay:not(.hidden)'));
        if (openModals.length > 0) {
          const topStackId = UI.getTopOpenModalId ? UI.getTopOpenModalId() : null;
          const topModal = (topStackId && document.getElementById(topStackId)) || openModals[openModals.length - 1];
          if (topModal && topModal.id) {
            if (topModal.id === 'modal-generic-confirm' || topModal.id === 'modal-generic-prompt') {
              const cancelBtn = topModal.querySelector('.btn-secondary');
              if (cancelBtn) {
                cancelBtn.click();
                return;
              }
            }
            const isDangerous = topModal.querySelector('.dangerous-card');
            if (!isDangerous) {
              UI.closeModal(topModal.id);
              if (topModal.id === 'modal-jewelry-item') {
                UI.resetForm();
              }
            }
            return;
          }
        }
      }

      // If user is actively typing in a form input, skip single-key accelerators
      if (isInput) return;

      // 2. '/' focuses active tab search
      if (e.key === '/') {
        e.preventDefault();
        const activeSearch = document.querySelector('.tab-content:not(.hidden) input[type="search"], .tab-content:not(.hidden) .search-box input');
        if (activeSearch) {
          activeSearch.focus();
          activeSearch.select();
        }
        return;
      }

      // 3. Cmd+Shift+S: Toggle Showroom Mode
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.toggleShowroomMode();
        return;
      }

      // 4. Cmd+N: Suite-aware New Item / New Memo (blocked in Showroom Mode)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        if (this.isShowroomMode()) {
          UI.showToast('Exit Showroom Mode to add or edit items.');
          return;
        }
        const activeTabEl = document.querySelector('.tab-content:not(.hidden)');
        const currentTab = activeTabEl ? activeTabEl.id : (this.activeTab || 'tab-catalog');
        if (currentTab === 'tab-jewelry-memos') {
          if (window.JewelryMemoController) JewelryMemoController.openCreateMemoModal();
        } else if (currentTab === 'tab-memos') {
          if (window.MemoController) MemoController.openCreateMemoModal();
        } else if (currentTab === 'tab-jewel-stone-memos') {
          if (window.JewelStoneMemoController) JewelStoneMemoController.openCreateMemoModal();
        } else if (this.activeApp === 'emerald') {
          if (window.EmeraldController) EmeraldController.openAddModal();
        } else if (this.activeApp === 'stone') {
          if (window.StoneController) StoneController.openAddModal();
        } else {
          const titleEl = document.getElementById('jewelry-modal-title');
          if (titleEl) titleEl.textContent = "Add New Jewelry Piece";
          UI.resetForm();
          UI.openModal('modal-jewelry-item');
        }
        return;
      }

      // 5. Cmd+1 to Cmd+5: Quick Tab Switching (respects Showroom Mode & active suite)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
        e.preventDefault();
        const suite = this.activeApp || 'jewelry';
        if (e.key === '1') {
          this.switchTab(this.getSuiteCatalogTab(suite));
        } else if (e.key === '2') {
          if (suite === 'emerald') this.switchTab('tab-memos');
          else if (suite === 'stone') this.switchTab('tab-jewel-stone-memos');
          else this.switchTab('tab-jewelry-memos');
        } else if (e.key === '3') {
          if (suite === 'emerald') this.switchTab('tab-emerald-sales');
          else if (suite === 'stone') this.switchTab('tab-jewel-stone-memos');
          else this.switchTab('tab-jewelry-sales');
        } else if (e.key === '4') {
          this.switchAppSuite('emerald');
          this.switchTab('tab-emerald-catalog');
        } else if (e.key === '5') {
          this.switchAppSuite('stone');
          this.switchTab('tab-stone-catalog');
        }
        return;
      }
    });
  },

  initFullscreenLightbox() {
    const lightboxModal = document.getElementById('modal-image-lightbox');
    const closeBtn = document.getElementById('btn-lightbox-close');
    const zoomInBtn = document.getElementById('btn-lightbox-zoom-in');
    const zoomResetBtn = document.getElementById('btn-lightbox-zoom-reset');
    const shareBtn = document.getElementById('btn-lightbox-share');
    const stage = document.getElementById('lightbox-stage');
    const img = document.getElementById('lightbox-image');
    if (!lightboxModal || !img) return;

    let currentScale = 1;
    let translateX = 0;
    let translateY = 0;
    let isDragging = false;
    let startX = 0;
    let startY = 0;

    const updateTransform = () => {
      img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${currentScale})`;
    };

    const resetZoom = () => {
      currentScale = 1;
      translateX = 0;
      translateY = 0;
      updateTransform();
    };

    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        UI.closeModal('modal-image-lightbox');
        resetZoom();
      });
    }

    if (zoomInBtn) {
      zoomInBtn.addEventListener('click', () => {
        currentScale = Math.min(currentScale + 0.5, 3.5);
        updateTransform();
      });
    }

    if (zoomResetBtn) {
      zoomResetBtn.addEventListener('click', resetZoom);
    }

    // Double tap/click to zoom toggle
    stage.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (currentScale > 1) {
        resetZoom();
      } else {
        currentScale = 2.0;
        updateTransform();
      }
    });

    // Mouse wheel zoom
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.2 : -0.2;
      currentScale = Math.max(1, Math.min(currentScale + delta, 4));
      if (currentScale === 1) {
        translateX = 0;
        translateY = 0;
      }
      updateTransform();
    }, { passive: false });

    // Drag to pan when zoomed
    stage.addEventListener('mousedown', (e) => {
      if (currentScale > 1) {
        isDragging = true;
        startX = e.clientX - translateX;
        startY = e.clientY - translateY;
        stage.classList.add('dragging');
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (isDragging) {
        translateX = e.clientX - startX;
        translateY = e.clientY - startY;
        updateTransform();
      }
    });

    window.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        stage.classList.remove('dragging');
      }
    });

    // Touch pinch-to-zoom on iOS
    let initialDistance = 0;
    let initialScale = 1;

    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        initialDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        initialScale = currentScale;
      } else if (e.touches.length === 1 && currentScale > 1) {
        isDragging = true;
        startX = e.touches[0].clientX - translateX;
        startY = e.touches[0].clientY - translateY;
      }
    }, { passive: true });

    stage.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && initialDistance > 0) {
        const currentDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        currentScale = Math.max(1, Math.min(initialScale * (currentDistance / initialDistance), 4));
        updateTransform();
      } else if (e.touches.length === 1 && isDragging) {
        translateX = e.touches[0].clientX - startX;
        translateY = e.touches[0].clientY - startY;
        updateTransform();
      }
    }, { passive: true });

    stage.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) initialDistance = 0;
      if (e.touches.length === 0) isDragging = false;
    });

    // Native share handler
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        const item = this.activeLightboxItem;
        if (!item) return;

        const shareText = `*${item.name || 'Jewelry Piece'}* (${item.sku || ''})\n` +
          `• Composition: ${item.karat || 18}KT Gold\n` +
          `• Gross Weight: ${Number(item.grossWeight || 0).toFixed(3)}g\n` +
          `• Net Metal Weight: ${Number(item.netMetalWeight || item.grossWeight || 0).toFixed(3)}g\n` +
          `• Price: ₹${(item.evaluation?.sellingPrice || 0).toLocaleString()}`;

        if (window.Capacitor?.isPluginAvailable('Share')) {
          try {
            await window.Capacitor.Plugins.Share.share({
              title: item.name || 'Jewelry Piece',
              text: shareText,
              dialogTitle: 'Share with Client'
            });
            return;
          } catch (e) {
            console.log("Capacitor share canceled / error:", e);
          }
        }

        if (navigator.share) {
          try {
            await navigator.share({
              title: item.name || 'Jewelry Piece',
              text: shareText
            });
            return;
          } catch (e) {
            console.log("Web share canceled / error:", e);
          }
        }

        // Fallback: Copy summary to clipboard
        try {
          await navigator.clipboard.writeText(shareText);
          UI.showToast("📋 Client details copied to clipboard!");
        } catch (e) {
          UI.showToast("Unable to share automatically.", true);
        }
      });
    }
  },

  openFullscreenLightbox(item) {
    if (!item) return;
    this.activeLightboxItem = item;

    const lightboxModal = document.getElementById('modal-image-lightbox');
    const img = document.getElementById('lightbox-image');
    if (!lightboxModal || !img) return;

    img.src = item.image || '';
    document.getElementById('lightbox-item-title').textContent = item.name || 'Jewelry Piece';
    document.getElementById('lightbox-item-sku').textContent = item.sku || '';

    const goldRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const activeCustomProfit = (window.Catalog && typeof Catalog.getActiveCustomProfitMargin === 'function')
      ? Catalog.getActiveCustomProfitMargin()
      : null;
    const evaluation = Calc.evaluateItem(
      item,
      goldRate,
      undefined,
      activeCustomProfit !== null ? { profitPercentage: activeCustomProfit } : undefined
    );
    item.evaluation = evaluation;

    const netMetals = Calc.getNetMetals(item);
    const uniqueKarats = [...new Set(netMetals.map(m => `${m.karat}KT`))];
    const metalsStr = uniqueKarats.length > 0 ? `${uniqueKarats.join(', ')} Gold` : (item.karat ? `${item.karat}KT Gold` : '18KT Gold');

    let stonesSum = 0;
    (item.stones || []).forEach(s => stonesSum += Number(s.weight || 0));
    (item.diamondsPolki || []).forEach(d => stonesSum += Number(d.weight || 0));

    const grossWt = (evaluation.totalGrossWeight !== undefined)
      ? evaluation.totalGrossWeight
      : (Number(item.grossWeight || 0) || netMetals.reduce((sum, m) => sum + Number(m.grossWeight || 0), 0));
    const netWt = (evaluation.totalNetMetalWeight !== undefined)
      ? evaluation.totalNetMetalWeight
      : netMetals.reduce((sum, m) => sum + Number(m.netWeight || 0), 0);

    document.getElementById('lightbox-specs-gold').textContent = metalsStr;
    document.getElementById('lightbox-specs-gross').textContent = `Gross: ${grossWt.toFixed(3)}g`;
    document.getElementById('lightbox-specs-net').textContent = `Net: ${netWt.toFixed(3)}g`;
    document.getElementById('lightbox-specs-stones').textContent = stonesSum > 0 ? `Stones: ${stonesSum.toFixed(2)} cts` : 'Solitaire';
    document.getElementById('lightbox-specs-price').textContent = `₹${evaluation.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    UI.openModal('modal-image-lightbox');
  },

  switchAppSuite(suite) {
    if (suite === 'emerald') {
      const btn = document.getElementById('btn-launch-emerald');
      if (btn) btn.click();
    } else if (suite === 'stone') {
      const btn = document.getElementById('btn-launch-stone');
      if (btn) btn.click();
    } else {
      const btn = document.getElementById('btn-launch-jewelry');
      if (btn) btn.click();
    }
  }
};

window.App = App;

// Bootstrap Application safely regardless of whether DOMContentLoaded already fired
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => {
    App.init();
  });
} else {
  App.init();
}
