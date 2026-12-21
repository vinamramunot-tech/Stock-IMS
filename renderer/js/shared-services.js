/**
 * Shared Services Module for Jewel Vault
 * Single source of truth for:
 *  1. TAB_REGISTRY — suite tabs, admin guards, shortcuts, command palette metadata
 *  2. Pricing — unified live selling price evaluation across Catalog, Detail, Export, Presentation & Memos
 *  3. CatalogFilter — unified status normalization, statusLabel ("On Memo"), category matching & S.No map
 *  4. SaleService — unified monotonic sale numbering, manufacturing cost source & profit/holding metrics
 *  5. MemoCore — shared memo aging, overdue threshold, remaining weight/pieces, badge HTML & deletion guards
 */

(function (root) {
  'use strict';

  // =========================================================================
  // 1. TAB_REGISTRY
  // =========================================================================
  const TAB_REGISTRY = [
    // Jewelry Suite
    { id: 'tab-catalog', suite: 'jewelry', label: 'Catalog', desc: 'Browse jewelry inventory', adminOnly: false, navSlot: 'catalog', shortcut: 'Cmd+1', icon: '💎', defaultForSuite: true },
    { id: 'tab-jewelry-photos', suite: 'jewelry', label: 'Jewelry Photos', desc: 'Visual media gallery', adminOnly: false, navSlot: 'catalog', shortcut: '', icon: '🖼️' },
    { id: 'tab-jewelry-memos', suite: 'jewelry', label: 'Memos', desc: 'Active consignments & approvals', adminOnly: true, navSlot: 'memos', shortcut: 'Cmd+2', icon: '📝' },
    { id: 'tab-jewelry-sales', suite: 'jewelry', label: 'Sales', desc: 'Closed sales & profit analysis', adminOnly: true, navSlot: 'sales', shortcut: 'Cmd+3', icon: '💰' },
    { id: 'tab-jewelry-analyzer', suite: 'jewelry', label: 'Insights', desc: 'Portfolio dashboard & metrics', adminOnly: true, navSlot: 'catalog', shortcut: '', icon: '📊' },

    // Emerald Suite
    { id: 'tab-emerald-catalog', suite: 'emerald', label: 'Catalog', desc: 'Browse emerald pudia lots', adminOnly: false, navSlot: 'catalog', shortcut: 'Cmd+4', icon: '🟢', defaultForSuite: true },
    { id: 'tab-emerald-photos', suite: 'emerald', label: 'Emerald Photos', desc: 'Emerald media gallery', adminOnly: false, navSlot: 'catalog', shortcut: '', icon: '🖼️' },
    { id: 'tab-memos', suite: 'emerald', label: 'Memos', desc: 'Emerald approval memos', adminOnly: true, navSlot: 'memos', shortcut: '', icon: '📝' },
    { id: 'tab-emerald-sales', suite: 'emerald', label: 'Sales', desc: 'Emerald sales history', adminOnly: true, navSlot: 'sales', shortcut: '', icon: '💰' },
    { id: 'tab-emerald-analysis', suite: 'emerald', label: 'Insights', desc: 'Emerald portfolio analytics', adminOnly: true, navSlot: 'catalog', shortcut: '', icon: '📊' },

    // Loose Stones Suite
    { id: 'tab-stone-catalog', suite: 'stone', label: 'Catalog', desc: 'Loose diamonds, pearls & gemstones', adminOnly: false, navSlot: 'catalog', shortcut: 'Cmd+5', icon: '✨', defaultForSuite: true },
    { id: 'tab-jewel-stone-memos', suite: 'stone', label: 'Stone Memos', desc: 'Manufacturer stone memos', adminOnly: true, navSlot: 'memos', shortcut: '', icon: '📄' },

    // System
    { id: 'tab-logs', suite: 'system', label: 'Activity Logs', desc: 'Audit trail and changes', adminOnly: true, navSlot: null, shortcut: '', icon: '📜' },
    { id: 'tab-directory', suite: 'system', label: 'Directory', desc: 'Brokers, clients & manufacturers', adminOnly: true, navSlot: null, shortcut: '', icon: '👥' },
    { id: 'tab-settings', suite: 'system', label: 'Settings', desc: 'Sync, backup, security & theme', adminOnly: true, navSlot: null, shortcut: '', icon: '⚙️' }
  ];

  const TabRegistryAPI = {
    tabs: TAB_REGISTRY,
    getTab(tabId) {
      return TAB_REGISTRY.find(t => t.id === tabId) || null;
    },
    getAdminTabIds() {
      return TAB_REGISTRY.filter(t => t.adminOnly).map(t => t.id);
    },
    isAdminTab(tabId) {
      const t = this.getTab(tabId);
      return Boolean(t && t.adminOnly);
    },
    getSuiteTabs(suite) {
      return TAB_REGISTRY.filter(t => t.suite === suite);
    },
    getDefaultTab(suite) {
      const def = TAB_REGISTRY.find(t => t.suite === suite && t.defaultForSuite);
      return def ? def.id : 'tab-catalog';
    },
    getAllTabIds() {
      return TAB_REGISTRY.map(t => t.id);
    }
  };

  // =========================================================================
  // 2. Pricing — Single source of truth for live jewelry selling price
  // =========================================================================
  const Pricing = {
    getSellingPrice(item, opts = {}) {
      if (!item) return 0;
      const calcEngine = opts.calc || (typeof Calc !== 'undefined' ? Calc : root.Calc);
      const goldRate = Number(opts.goldRate || 0);
      const multiplier = (opts.multiplier !== undefined && Number.isFinite(Number(opts.multiplier)) && Number(opts.multiplier) > 0)
        ? Number(opts.multiplier)
        : 1.0;
      const hasCustomProfit = opts.customProfitPct !== undefined &&
        opts.customProfitPct !== null &&
        opts.customProfitPct !== '' &&
        Number.isFinite(Number(opts.customProfitPct)) &&
        Number(opts.customProfitPct) >= 0;

      if (calcEngine && typeof calcEngine.evaluateItem === 'function') {
        const evalOpts = hasCustomProfit ? { profitPercentage: Number(opts.customProfitPct) } : undefined;
        const ev = calcEngine.evaluateItem(item, goldRate, undefined, evalOpts);
        const base = Number((ev && (ev.sellingPrice || ev.marketCostPrice)) || item.sellingPrice || 0);
        return Number((base * multiplier).toFixed(2));
      }
      return Number((Number(item.sellingPrice || 0) * multiplier).toFixed(2));
    },

    getManufacturingCost(item, goldRate = 0, fallbackMemoCost = 0, calcEngine = null) {
      if (item && item.mfgCostPrice && Number(item.mfgCostPrice) > 0) {
        return Number(item.mfgCostPrice);
      }
      const engine = calcEngine || (typeof Calc !== 'undefined' ? Calc : root.Calc);
      if (item && engine && typeof engine.evaluateItem === 'function') {
        const ev = engine.evaluateItem(item, Number(goldRate || 0));
        if (ev && ev.mfgGrandTotal > 0) return Number(ev.mfgGrandTotal);
        if (ev && ev.marketCostPrice > 0) return Number(ev.marketCostPrice);
      }
      return Number(fallbackMemoCost || 0);
    }
  };

  // =========================================================================
  // 3. CatalogFilter — Unified status, label ("On Memo"), category & S.No map
  // =========================================================================
  const CatalogFilter = {
    normalizeStatus(raw) {
      const s = String(raw || '').trim().toLowerCase();
      if (!s || s === 'in stock' || s === 'available' || s === 'active') return 'In Stock';
      if (s === 'sold') return 'Sold';
      if (s === 'issued' || s === 'on memo' || s === 'memo' || s === 'on approval') return 'Issued';
      return 'In Stock';
    },

    statusLabel(itemOrStatus) {
      const raw = (itemOrStatus && typeof itemOrStatus === 'object')
        ? (itemOrStatus.sold ? 'Sold' : (itemOrStatus.memoId && !itemOrStatus.status ? 'Issued' : itemOrStatus.status))
        : itemOrStatus;
      const norm = this.normalizeStatus(raw);
      if (norm === 'Sold') return 'Sold';
      if (norm === 'Issued') return 'On Memo';
      return 'In Stock';
    },

    statusClass(itemOrStatus) {
      const norm = this.normalizeStatus(
        itemOrStatus && typeof itemOrStatus === 'object' ? itemOrStatus.status : itemOrStatus
      );
      if (norm === 'Sold') return 'sold';
      if (norm === 'Issued') return 'issued';
      return 'stock';
    },

    matchesCategory(itemCat, filterCat) {
      if (!filterCat) return true;
      const norm = (str) => String(str || '').trim().toLowerCase().replace(/s$/, '');
      return norm(itemCat) === norm(filterCat);
    },

    getSnoMap(items) {
      const active = (Array.isArray(items) ? items : []).filter(i => i && this.normalizeStatus(i.status) !== 'Sold');
      active.sort((a, b) => {
        const snoA = (typeof a.sno === 'number' && !isNaN(a.sno) && a.sno > 0) ? a.sno : Infinity;
        const snoB = (typeof b.sno === 'number' && !isNaN(b.sno) && b.sno > 0) ? b.sno : Infinity;
        if (snoA !== snoB) return snoA - snoB;
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : Number(String(a.id || '').split('_')[1] || 0);
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : Number(String(b.id || '').split('_')[1] || 0);
        return tA - tB;
      });
      const map = new Map();
      active.forEach((it, idx) => {
        map.set(it.id, (typeof it.sno === 'number' && !isNaN(it.sno) && it.sno > 0) ? it.sno : (idx + 1));
      });
      return map;
    }
  };

  // =========================================================================
  // 4. SaleService — Unified monotonic numbering & profit/holding math
  // =========================================================================
  const SaleService = {
    getNextSaleNumber(database) {
      const db = database || (typeof DBManager !== 'undefined' ? DBManager.database : null);
      const existing = (db && Array.isArray(db.jewelrySales)) ? db.jewelrySales : [];
      const maxExisting = existing.reduce((max, s) => {
        const m = (s && s.saleNumber) ? String(s.saleNumber).match(/JS-(\d+)/) : null;
        return m ? Math.max(max, parseInt(m[1], 10)) : max;
      }, 0);
      const settings = (db && db.settings) ? db.settings : {};
      const persisted = Number(settings.lastJewelrySaleSeq || 0);
      const next = Math.max(maxExisting, persisted) + 1;
      if (db) {
        if (!db.settings) db.settings = {};
        db.settings.lastJewelrySaleSeq = next;
      }
      return 'JS-' + String(next).padStart(4, '0');
    },

    computeSaleMetrics({ soldPrice, mfgCost, replacementCost, mfgDate, saleDate }) {
      const sp = Number(soldPrice || 0);
      const mc = Number(mfgCost || 0);
      const rc = Number(replacementCost || mc);
      const profit = sp - mc;
      const marginPct = mc > 0 ? (profit / mc) * 100 : 0;
      const replacementProfit = sp - rc;
      const replacementMarginPct = rc > 0 ? (replacementProfit / rc) * 100 : 0;
      const goldCommodityGain = rc - mc;

      const sDate = saleDate || new Date().toISOString().split('T')[0];
      const mDate = mfgDate || sDate;
      const mfgTime = new Date(mDate + 'T00:00:00').getTime();
      const saleTime = new Date(sDate + 'T00:00:00').getTime();
      const diffMs = (!isNaN(mfgTime) && !isNaN(saleTime)) ? Math.max(0, saleTime - mfgTime) : 0;
      const daysElapsed = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const monthsElapsed = Math.max(0.1, Number((daysElapsed / 30.4375).toFixed(2)));
      const monthlyProfitPct = Number((marginPct / monthsElapsed).toFixed(2));

      return {
        mfgDate: mDate,
        saleDate: sDate,
        daysElapsed,
        monthsElapsed,
        mfgCost: mc,
        replacementCost: rc,
        soldPrice: sp,
        profit,
        mfgProfit: profit,
        marginPct,
        mfgMarginPct: marginPct,
        replacementProfit,
        replacementMarginPct,
        goldCommodityGain,
        monthlyProfitPct
      };
    }
  };

  // =========================================================================
  // 5. MemoCore — Unified Memo Aging, Remaining, Status & Guard Helpers
  // =========================================================================
  const MemoCore = {
    getOverdueThresholdDays() {
      if (typeof Settings !== 'undefined' && typeof Settings.getMemoOverdueDays === 'function') {
        return Settings.getMemoOverdueDays();
      }
      if (typeof DBManager !== 'undefined' && DBManager.getSettings) {
        const dbVal = Number(DBManager.getSettings().memoOverdueDays);
        if (Number.isFinite(dbVal) && dbVal >= 1) return Math.round(dbVal);
      }
      return 7;
    },

    computeDaysOpen(dateStr, refDate = null) {
      if (!dateStr) return 0;
      const d = new Date(String(dateStr).includes('T') ? dateStr : `${dateStr}T00:00:00`);
      if (isNaN(d.getTime())) return 0;
      const today = refDate ? new Date(refDate) : new Date();
      today.setHours(0, 0, 0, 0);
      return Math.max(0, Math.floor((today - d) / (1000 * 60 * 60 * 24)));
    },

    getAgingInfo(memo, thresholdDays = null, refDate = null) {
      const threshold = thresholdDays !== null ? Number(thresholdDays) : this.getOverdueThresholdDays();
      const dateStr = (memo && (memo.date || (memo.createdAt ? memo.createdAt.split('T')[0] : ''))) || '';
      const daysOpen = this.computeDaysOpen(dateStr, refDate);
      const isOpen = Boolean(memo && memo.status === 'open');
      const isOverdue = isOpen && daysOpen > threshold;
      const isDueSoon = isOpen && !isOverdue && daysOpen >= Math.max(2, threshold - 3);
      return { daysOpen, isOverdue, isDueSoon, threshold };
    },

    computeRemaining(item, settledField = 'soldCarats', settledPiecesField = 'soldPieces') {
      if (!item) return { carats: 0, pieces: 0 };
      const totalCts = Number(item.carats || 0);
      const retCts = Number(item.returnedCarats || 0);
      const setCts = Number(item[settledField] || 0);
      const totalPcs = Number(item.pieces || 0);
      const retPcs = Number(item.returnedPieces || 0);
      const setPcs = Number(item[settledPiecesField] || 0);
      return {
        carats: Math.max(0, Number((totalCts - retCts - setCts).toFixed(3))),
        pieces: Math.max(0, totalPcs - retPcs - setPcs)
      };
    },

    canDeleteMemo(memo, settledField = 'soldCarats') {
      if (!memo || memo.status !== 'open') return false;
      const items = Array.isArray(memo.items) ? memo.items : [];
      return !items.some(it => {
        if (!it) return false;
        if (it.status === 'sold') return true;
        return Number(it[settledField] || 0) > 0.001;
      });
    },

    renderAgingBadgeHtml(memo, opts = {}) {
      const { daysOpen, isOverdue, isDueSoon } = this.getAgingInfo(memo, opts.thresholdDays);
      if (memo && memo.status === 'open') {
        if (isOverdue) {
          return `<span class="badge-overdue" style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(239,68,68,0.15);color:#ef4444;border:1px solid rgba(239,68,68,0.3);" title="${daysOpen} days open (Overdue)">🚨 Overdue (${daysOpen}d)</span>`;
        }
        if (isDueSoon) {
          return `<span class="badge-due-soon" style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(245,158,11,0.15);color:#f59e0b;border:1px solid rgba(245,158,11,0.3);" title="${daysOpen} days open">⚠️ ${daysOpen}d open</span>`;
        }
        const activeLabel = opts.activeLabel || 'Active';
        return `<span class="badge-active-memo" style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:rgba(80,200,120,0.15);color:#50c878;border:1px solid rgba(80,200,120,0.3);" title="${daysOpen} days open">${activeLabel} (${daysOpen}d)</span>`;
      }
      const status = (memo && memo.status) ? String(memo.status) : 'closed';
      const palette = {
        returned: { bg: 'rgba(140,140,160,0.15)', color: 'var(--text-muted)' },
        sold: { bg: 'rgba(212,175,55,0.15)', color: 'var(--text-gold-dark)' },
        closed: { bg: 'rgba(140,140,160,0.15)', color: 'var(--text-muted)' }
      };
      const st = palette[status] || palette.closed;
      return `<span style="display:inline-block;padding:2px 10px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:${st.bg};color:${st.color};">${status.toUpperCase()}</span>`;
    }
  };

  // Expose globally in browser and via CommonJS in Node tests
  const SharedServices = {
    TAB_REGISTRY: TabRegistryAPI,
    Pricing,
    CatalogFilter,
    SaleService,
    MemoCore
  };

  if (typeof window !== 'undefined') {
    window.TAB_REGISTRY = TabRegistryAPI;
    window.Pricing = Pricing;
    window.CatalogFilter = CatalogFilter;
    window.SaleService = SaleService;
    window.MemoCore = MemoCore;
    window.SharedServices = SharedServices;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SharedServices;
  }
})(typeof window !== 'undefined' ? window : globalThis);
