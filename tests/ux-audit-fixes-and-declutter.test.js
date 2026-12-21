const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const SharedServices = require(path.join(ROOT, 'renderer/js/shared-services.js'));
const Calc = require(path.join(ROOT, 'renderer/js/calc.js'));

const html = read('renderer/index.html');
const css = read('renderer/css/custom.css');
const appJs = read('renderer/js/app.js');
const uiJs = read('renderer/js/ui.js');
const settingsJs = read('renderer/js/settings.js');
const startupJs = read('renderer/js/startup.js');
const bioJs = read('renderer/js/biometric-auth.js');
const catalogJs = read('renderer/js/catalog.js');
const jewelryMemoJs = read('renderer/js/jewelry-memo.js');
const jewelrySalesJs = read('renderer/js/jewelry-sales.js');
const emeraldJs = read('renderer/js/emerald.js');
const memoJs = read('renderer/js/memo.js');
const jewelStoneMemoJs = read('renderer/js/jewel-stone-memo.js');
const emeraldSalesJs = read('renderer/js/emerald-sales.js');

// =========================================================================
// 1. SHARED SERVICES (Sprint 3) — Runtime Unit Tests
// =========================================================================
test('Sprint 3: SharedServices module — TAB_REGISTRY, Pricing, CatalogFilter, SaleService, MemoCore', async (t) => {
  const { TAB_REGISTRY, Pricing, CatalogFilter, SaleService, MemoCore } = SharedServices;

  await t.test('TAB_REGISTRY enforces showroom admin tabs and default tabs per suite', () => {
    assert.equal(TAB_REGISTRY.getDefaultTab('jewelry'), 'tab-catalog');
    assert.equal(TAB_REGISTRY.getDefaultTab('emerald'), 'tab-emerald-catalog');
    assert.equal(TAB_REGISTRY.getDefaultTab('stone'), 'tab-stone-catalog');

    for (const id of ['tab-catalog', 'tab-jewelry-photos', 'tab-emerald-catalog', 'tab-emerald-photos', 'tab-stone-catalog']) {
      assert.equal(TAB_REGISTRY.isAdminTab(id), false, `${id} should be allowed in Showroom Mode`);
    }
    for (const id of [
      'tab-jewelry-memos', 'tab-jewelry-sales', 'tab-jewelry-analyzer',
      'tab-memos', 'tab-emerald-sales', 'tab-emerald-analysis',
      'tab-jewel-stone-memos', 'tab-logs', 'tab-settings'
    ]) {
      assert.equal(TAB_REGISTRY.isAdminTab(id), true, `${id} must be adminOnly`);
    }
  });

  await t.test('Pricing.getSellingPrice evaluates live selling price, multiplier, and custom profit (excluding emeralds)', () => {
    const sampleItem = {
      id: 'item_p1',
      sku: 'RING-99',
      metals: [{ karat: 18, grossWeight: 10, netWeight: 10 }],
      stones: [{ type: 'Emerald', weight: 2, ratePerCarat: 10000 }],
      diamondsPolki: [{ weight: 1, ratePerCarat: 50000 }],
      labourCost: 5000,
      profitPercentage: 25
    };

    const basePrice = Pricing.getSellingPrice(sampleItem, { calc: Calc, goldRate: 8000 });
    const doubledPrice = Pricing.getSellingPrice(sampleItem, { calc: Calc, goldRate: 8000, multiplier: 2 });
    const higherProfitPrice = Pricing.getSellingPrice(sampleItem, { calc: Calc, goldRate: 8000, customProfitPct: 50 });

    assert.ok(basePrice > 0, `Base selling price should be positive (got ${basePrice})`);
    assert.equal(doubledPrice, Number((basePrice * 2).toFixed(2)), '2x multiplier must double selling price');
    assert.ok(higherProfitPrice > basePrice, 'Custom 50% profit must exceed default 25% profit');
    assert.equal(Pricing.getSellingPrice(null), 0);
  });

  await t.test('CatalogFilter normalizes status, formats "On Memo", and generates contiguous S.No map excluding Sold', () => {
    assert.equal(CatalogFilter.statusLabel({ status: 'Issued' }), 'On Memo');
    assert.equal(CatalogFilter.statusLabel('on approval'), 'On Memo');
    assert.equal(CatalogFilter.statusLabel({ status: 'Sold' }), 'Sold');
    assert.equal(CatalogFilter.statusLabel({ status: 'In Stock' }), 'In Stock');
    assert.equal(CatalogFilter.matchesCategory('Rings', 'Ring'), true);
    assert.equal(CatalogFilter.matchesCategory('Necklace', 'Ring'), false);

    const snoMap = CatalogFilter.getSnoMap([
      { id: 'a', status: 'In Stock', sno: 2 },
      { id: 'b', status: 'Sold', sno: 1 },
      { id: 'c', status: 'Issued', sno: 5 }
    ]);
    assert.equal(snoMap.has('b'), false, 'Sold items should be excluded from active S.No map');
    assert.equal(snoMap.get('a'), 2);
    assert.equal(snoMap.get('c'), 5);
  });

  await t.test('SaleService.getNextSaleNumber is monotonic across sale deletions and persists lastJewelrySaleSeq', () => {
    const db = {
      settings: {},
      jewelrySales: [{ id: 's1', saleNumber: 'JS-0005' }]
    };
    const next1 = SaleService.getNextSaleNumber(db);
    assert.equal(next1, 'JS-0006');
    assert.equal(db.settings.lastJewelrySaleSeq, 6);

    db.jewelrySales = [];
    const next2 = SaleService.getNextSaleNumber(db);
    assert.equal(next2, 'JS-0007');
    assert.equal(db.settings.lastJewelrySaleSeq, 7);

    const m = SaleService.computeSaleMetrics({
      soldPrice: 150000,
      mfgCost: 100000,
      replacementCost: 110000,
      mfgDate: '2026-01-01',
      saleDate: '2026-03-01'
    });
    assert.equal(m.profit, 50000);
    assert.equal(m.marginPct, 50);
    assert.equal(m.replacementProfit, 40000);
    assert.equal(m.goldCommodityGain, 10000);
    assert.ok(m.daysElapsed >= 59);
  });

  await t.test('MemoCore computes aging, overdue status, remaining balances, and delete eligibility', () => {
    const ref = new Date('2026-06-20T00:00:00');
    const overdueMemo = { id: 'm1', status: 'open', date: '2026-06-05', items: [{ carats: 10, pieces: 5, returnedCarats: 2, returnedPieces: 1, soldCarats: 0, soldPieces: 0 }] };
    const aging = MemoCore.getAgingInfo(overdueMemo, 7, ref);
    assert.equal(aging.daysOpen, 15);
    assert.equal(aging.isOverdue, true);
    assert.equal(MemoCore.canDeleteMemo(overdueMemo), true);

    const rem = MemoCore.computeRemaining(overdueMemo.items[0]);
    assert.deepEqual(rem, { carats: 8, pieces: 4 });

    const partialSoldMemo = { id: 'm2', status: 'open', date: '2026-06-18', items: [{ carats: 10, soldCarats: 1 }] };
    assert.equal(MemoCore.canDeleteMemo(partialSoldMemo), false);
    assert.equal(MemoCore.canDeleteMemo({ id: 'm3', status: 'returned', items: [] }), false);

    const badgeOverdue = MemoCore.renderAgingBadgeHtml(overdueMemo, { thresholdDays: 7 });
    assert.ok(badgeOverdue.includes('badge-overdue'));
    const badgeReturned = MemoCore.renderAgingBadgeHtml({ status: 'returned' });
    assert.ok(badgeReturned.includes('RETURNED'));
  });
});

// =========================================================================
// 2. SPRINT 1 — App Shell, Modal Stack, Showroom Privacy & Biometrics
// =========================================================================
test('Sprint 1: App Shell, LIFO Modal Stack, Toast, Showroom Guards & Disconnect', async (t) => {
  await t.test('Confirm/Prompt modal cancel buttons do NOT carry .modal-close-trigger', () => {
    const confirmSection = html.slice(html.indexOf('id="modal-generic-confirm"'), html.indexOf('id="modal-generic-prompt"'));
    const promptSection = html.slice(html.indexOf('id="modal-generic-prompt"'), html.indexOf('id="modal-generic-prompt"') + 1800);
    assert.ok(!confirmSection.includes('modal-close-trigger'), 'Confirm modal must not use .modal-close-trigger');
    assert.ok(!promptSection.includes('modal-close-trigger'), 'Prompt modal must not use .modal-close-trigger');
  });

  await t.test('UI LIFO modal stack tracks nested modals, unlocks body on empty, and cancels overlapping toasts', () => {
    const makeNode = (id, initialClasses = []) => {
      const set = new Set(initialClasses);
      return {
        id,
        textContent: '',
        className: '',
        style: {},
        attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        classList: {
          add(...c) { c.forEach(x => set.add(x)); },
          remove(...c) { c.forEach(x => set.delete(x)); },
          contains(c) { return set.has(c); }
        }
      };
    };

    const modals = {
      'modal-a': makeNode('modal-a', ['modal-overlay', 'hidden']),
      'modal-b': makeNode('modal-b', ['modal-overlay', 'hidden']),
      'toast-alert': makeNode('toast-alert', ['toast', 'hidden']),
      'toast-message': makeNode('toast-message', [])
    };
    const bodyClasses = new Set();
    let timerCount = 0;
    let clearedCount = 0;

    const ctx = {
      window: {},
      document: {
        body: {
          classList: {
            add(...c) { c.forEach(x => bodyClasses.add(x)); },
            remove(...c) { c.forEach(x => bodyClasses.delete(x)); },
            contains(c) { return bodyClasses.has(c); }
          }
        },
        getElementById: (id) => modals[id] || null,
        querySelector: (sel) => {
          if (sel.includes('.modal-overlay:not(.hidden)')) {
            return Object.values(modals).find(m => m.classList.contains('modal-overlay') && !m.classList.contains('hidden')) || null;
          }
          return null;
        },
        querySelectorAll: (sel) => {
          if (sel === '.modal-overlay:not(.hidden)') {
            return Object.values(modals).filter(m => m.classList.contains('modal-overlay') && !m.classList.contains('hidden'));
          }
          return [];
        }
      },
      setTimeout: () => { timerCount++; return timerCount; },
      clearTimeout: () => { clearedCount++; },
      console
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(uiJs, ctx);

    ctx.UI.openModal('modal-a');
    ctx.UI.openModal('modal-b');
    assert.equal(ctx.UI.getTopOpenModalId(), 'modal-b', 'Top-most modal should be modal-b');
    assert.equal(bodyClasses.has('modal-open'), true);

    ctx.UI.closeModal('modal-b');
    assert.equal(ctx.UI.getTopOpenModalId(), 'modal-a', 'After closing modal-b, modal-a should be top-most');
    assert.equal(bodyClasses.has('modal-open'), true, 'Body must stay locked while modal-a is open');

    ctx.UI.closeModal('modal-a');
    assert.equal(ctx.UI.getTopOpenModalId(), null);
    assert.equal(bodyClasses.has('modal-open'), false, 'Body scroll should unlock when stack is empty');

    ctx.UI.showToast('First message', false);
    assert.equal(modals['toast-alert'].attributes['role'], 'status');
    assert.equal(modals['toast-alert'].attributes['aria-live'], 'polite');
    assert.equal(modals['toast-message'].textContent, 'First message');

    ctx.UI.showToast('Error message', true);
    assert.equal(clearedCount, 1, 'Second toast must clear first timer to prevent overlap');
    assert.equal(modals['toast-alert'].attributes['role'], 'alert');
    assert.equal(modals['toast-alert'].attributes['aria-live'], 'assertive');
  });

  await t.test('App.init initializes Activity Logs & escapes diff HTML; Showroom guards & keyboard nav safety', () => {
    assert.ok(appJs.includes('this.initLogs();'), 'App.init() must call this.initLogs()');
    assert.ok(appJs.includes('UI.escapeHtml(String(c.field'), 'Activity log diffs must HTML-escape field names');
    assert.ok(appJs.includes('UI.escapeHtml(String(c.old'), 'Activity log diffs must HTML-escape old values');
    assert.ok(appJs.includes('UI.escapeHtml(String(c.new'), 'Activity log diffs must HTML-escape new values');
    assert.ok(appJs.includes('showroom-client-mode'), 'App.js must enforce showroom-client-mode guards');
    assert.ok(appJs.includes('isAdminTab'), 'App.switchTab must check TAB_REGISTRY admin tab guard');
    assert.ok(appJs.includes('isContentEditable') && appJs.includes('getTopOpenModalId'), 'Workspace keyboard nav must yield to inputs & open modals');
  });

  await t.test('Settings Disconnect Vault routes through Startup without dead view-* IDs; Startup.init guards double binding', () => {
    assert.ok(!settingsJs.includes('view-settings'), 'Stale view-settings reference must be removed');
    assert.ok(!settingsJs.includes('view-dashboard'), 'Stale view-dashboard reference must be removed');
    assert.ok(!settingsJs.includes('view-catalog'), 'Stale view-catalog reference must be removed');
    assert.ok(settingsJs.includes('Startup.showStartupScreen'), 'Disconnect Vault must call Startup.showStartupScreen()');
    assert.ok(startupJs.includes('this._initialized'), 'Startup.init must have one-time _initialized guard');
  });

  await t.test('BiometricAuth guards against Face ID resume loops with grace period, min background time, and auth lock', () => {
    assert.ok(bioJs.includes('lastUnlockTime') && bioJs.includes('resumeGraceMs'), 'BiometricAuth must enforce unlock grace period');
    assert.ok(bioJs.includes('lastBackgroundTime'), 'BiometricAuth must require minimum background duration');
    assert.ok(bioJs.includes('isCurrentlyAuthenticating'), 'BiometricAuth must prevent concurrent auth loops');
  });
});

// =========================================================================
// 3. SPRINT 1 — Jewelry Suite Fixes (Memos, Batch Sales, Return Sale, Export)
// =========================================================================
test('Sprint 1: Jewelry Suite — Memo Edit, Batch Sale, Return Sale by ID & Export Intersection', async (t) => {
  await t.test('Return Sale matches strictly by sale.id so two sales with same SKU never collide (runtime)', async () => {
    const db = {
      settings: { goldRate24kt: { ratePerGram: 8000 } },
      items: [
        { id: 'item_A', sku: 'DUP-01', name: 'Ring A', status: 'Sold', soldPrice: 100000 },
        { id: 'item_B', sku: 'DUP-01', name: 'Ring B', status: 'Sold', soldPrice: 120000 }
      ],
      jewelryMemos: [],
      jewelrySales: [
        { id: 'sale_A', saleNumber: 'JS-0001', itemId: 'item_A', sku: 'DUP-01', name: 'Ring A', soldPrice: 100000 },
        { id: 'sale_B', saleNumber: 'JS-0002', itemId: 'item_B', sku: 'DUP-01', name: 'Ring B', soldPrice: 120000 }
      ]
    };

    let confirmPromise = null;
    const ctx = {
      window: {},
      document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => []
      },
      DBManager: {
        database: db,
        getJewelrySales: () => db.jewelrySales,
        getItems: () => db.items,
        getJewelryMemos: () => db.jewelryMemos,
        getSettings: () => db.settings,
        resequenceJewelrySno: () => {},
        deleteItem: async (col, id) => {
          if (col === 'jewel_catalog_jewelry_sales') {
            db.jewelrySales = db.jewelrySales.filter(s => s.id !== id);
          }
        },
        saveItem: async (col, item) => {
          if (col === 'jewel_catalog_items') {
            const idx = db.items.findIndex(i => i.id === item.id);
            if (idx >= 0) db.items[idx] = item;
          }
        },
        saveVault: async () => {},
        addLog: () => {}
      },
      UI: {
        confirm: (_msg, cb) => {
          confirmPromise = cb();
          return confirmPromise;
        },
        showToast: () => {},
        formatCurrency: (v) => String(v),
        escapeHtml: (s) => String(s || '')
      },
      App: { refreshAllDisplays: () => {} },
      setTimeout: (fn) => fn(),
      console
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(jewelrySalesJs, ctx);
    ctx.JewelrySalesController.renderSalesList = () => {};

    await ctx.JewelrySalesController.handleReturnSale(db.jewelrySales[1]);
    if (confirmPromise) await confirmPromise;

    assert.equal(db.jewelrySales.length, 1, 'Only Sale B should be deleted');
    assert.equal(db.jewelrySales[0].id, 'sale_A', 'Sale A sharing the same SKU must remain intact');
    assert.equal(db.items[0].status, 'Sold', 'Item A must remain Sold');
    assert.equal(db.items[1].status, 'In Stock', 'Item B must be restored to In Stock');
  });

  await t.test('Jewelry Memo Edit preserves unresolved open lines and Batch Sale has include checkboxes + >0 price validation', () => {
    assert.ok(jewelryMemoJs.includes('unresolvedOpenMemoItems'), 'Edit Memo must preserve unresolved open items');
    assert.ok(jewelryMemoJs.includes('batch-sale-item-include'), 'Batch Sale must support per-row include checkboxes');
    assert.ok(html.includes('>Sell<'), 'Batch Sale table must render Sell checkbox column');
    assert.ok(jewelryMemoJs.includes('!Number.isFinite(parsedPrice) || parsedPrice <= 0'), 'Batch Sale must reject blank or <= 0 prices before mutating');
  });

  await t.test('Export modal exports visible intersection, Presentation shallow-copies without mutating DB, and Sold cards hide Edit/Delete', () => {
    assert.ok(catalogJs.includes('getFilteredPrintItems()'), 'Export/Print must intersect selection with visible filtered items');
    assert.ok(catalogJs.includes('hidden by filter'), 'Export/Print badge must warn when selected items are hidden by filter');
    assert.ok(catalogJs.includes('const previewCopies = selectedItems.map(item => ({'), 'Presentation mode must shallow-copy items instead of mutating live DB objects');
    assert.ok(catalogJs.includes("isSold") && catalogJs.includes(`: \`<button type="button" class="btn btn-secondary btn-small btn-edit"`), 'Sold catalog cards must hide Edit/Delete buttons');
  });
});

// =========================================================================
// 4. SPRINT 1 & 3 — Emerald & Loose Stone Fixes + MemoCore Parity
// =========================================================================
test('Sprint 1 & 3: Emerald Split Conservation, Merge Atomicity, Memo Retention & Loose Stone Parity', async (t) => {
  await t.test('Emerald Split strictly conserves pieces and carats across multi-size lots (runtime)', async () => {
    const parentLot = {
      id: 'em_parent_1',
      color: '101',
      group: 'Zambian A',
      stockType: 'Calibrated Series',
      pricePerCarat: 5000,
      origin: 'Zambia',
      lustreGrade: 'AAA',
      sizes: [
        { shape: 'Oval', mm: '6x4', pieces: 3, weight: 3.0 },
        { shape: 'Oval', mm: '7x5', pieces: 2, weight: 4.0 },
        { shape: 'Emerald', mm: '8x6', pieces: 2, weight: 3.0 }
      ]
    };
    const dbEmeralds = [JSON.parse(JSON.stringify(parentLot))];
    const inputs = {
      'split-child-color': { value: '101-B' },
      'split-child-group': { value: 'Zambian A' },
      'split-child-stock-type': { value: 'Calibrated Series' },
      'split-child-price': { value: '5500' },
      'split-carats-input': { value: '3.33' },
      'split-pieces-input': { value: '3' },
      'split-child-layout-category': { value: '' },
      'split-child-layout-progression': { value: '' }
    };

    const ctx = {
      window: {},
      document: {
        getElementById: (id) => inputs[id] || null,
        querySelectorAll: () => []
      },
      DBManager: {
        database: { emeralds: dbEmeralds, settings: {} },
        getEmeralds: () => dbEmeralds,
        saveItem: async (_col, lot) => {
          const idx = dbEmeralds.findIndex(e => e.id === lot.id);
          if (idx >= 0) dbEmeralds[idx] = lot;
          else dbEmeralds.push(lot);
        },
        saveVault: async () => {},
        addLog: () => {}
      },
      MemoController: { getOpenMemoCaratsForEmerald: () => 0 },
      UI: {
        showToast: (msg, isErr) => { if (isErr) throw new Error('Unexpected error toast: ' + msg); },
        closeModal: () => {},
        formatCurrency: (v) => String(v),
        escapeHtml: (s) => String(s || '')
      },
      console
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(emeraldJs, ctx);

    ctx.EmeraldController.activeSplitItem = dbEmeralds[0];
    ctx.EmeraldController.renderEmeraldGrid = () => {};
    await ctx.EmeraldController.handleConfirmSplit();

    assert.equal(dbEmeralds.length, 2, 'Split must save parent and create 1 child lot');
    const updatedParent = dbEmeralds.find(e => e.id === parentLot.id);
    const child = dbEmeralds.find(e => e.id !== parentLot.id);

    const parentPcs = ctx.EmeraldController.getEmeraldPieces(updatedParent);
    const childPcs = ctx.EmeraldController.getEmeraldPieces(child);
    const parentCts = ctx.EmeraldController.getEmeraldWeight(updatedParent);
    const childCts = ctx.EmeraldController.getEmeraldWeight(child);

    assert.equal(parentPcs + childPcs, 7, `Total pieces must be conserved (got ${parentPcs} + ${childPcs})`);
    assert.equal(childPcs, 3, 'Child pieces must match requested split pieces');
    assert.ok(Math.abs((parentCts + childCts) - 10.0) < 0.01, `Total carats must be conserved (got ${parentCts} + ${childCts})`);
  });

  await t.test('Emerald Merge has no double-counting checkbox; Edit preserves lineage; Accordion actions respect showroom privacy', () => {
    assert.ok(!html.includes('merge-remove-sources-chk'), 'Double-counting merge checkbox must be removed from HTML');
    assert.ok(!emeraldJs.includes('merge-remove-sources-chk'), 'Double-counting merge checkbox must be removed from emerald.js');
    assert.ok(emeraldJs.includes('...(isEdit && this.activeEmeraldState ? this.activeEmeraldState : {})'), 'Emerald Edit must preserve lineage metadata');
    assert.ok(emeraldJs.includes('btn-split" data-client-hide') && emeraldJs.includes('btn-edit" data-client-hide') && emeraldJs.includes('btn-delete" data-client-hide'), 'Pudia Split/Edit/Delete controls must be hidden in Showroom Mode');
    assert.ok(emeraldJs.includes('DELETE'), 'Group/Grade bulk delete must require typing DELETE confirmation');
  });

  await t.test('Emerald Memo retains returned memos, supports per-entry sale reversal, and removed dead handleCloseMemo', () => {
    assert.ok(!memoJs.includes('handleCloseMemo('), 'Dead handleCloseMemo should be removed from memo.js');
    assert.ok(memoJs.includes("status = 'returned'"), 'Full-returned emerald memos must be retained with status=returned');
    assert.ok(memoJs.includes('reverseSale(memoId, historyIndex = null)'), 'Emerald Memo must support per-entry sale reversal');
    assert.ok(html.includes('memo-action-sold-meta'), 'Emerald Memo partial action must include optional sold rate/date inputs');
  });

  await t.test('Jewel Stone Memo fixes metric IDs, resets disabled inputs, and achieves full MemoCore parity', () => {
    assert.ok(jewelStoneMemoJs.includes('metric-jewel-stone-memo-open-count'), 'Must update actual HTML open count metric ID');
    assert.ok(jewelStoneMemoJs.includes('metric-jewel-stone-memo-carats'), 'Must update actual HTML memo carats metric ID');
    assert.ok(jewelStoneMemoJs.includes('caratsInp.disabled = false') && jewelStoneMemoJs.includes('piecesInp.disabled = false'), 'Must reset disabled=false on memo action inputs');
    assert.ok(jewelStoneMemoJs.includes('openEditMemoModal('), 'Loose Stone Memo must support editing open memos');
    assert.ok(jewelStoneMemoJs.includes('reverseMount('), 'Loose Stone Memo must support reversing mounted entries');
    assert.ok(jewelStoneMemoJs.includes('deleteMemo('), 'Loose Stone Memo must support deleting untouched open memos');
    assert.ok(html.includes('value="overdue"') && jewelStoneMemoJs.includes('overdue'), 'Loose Stone Memo must support Overdue filter');
  });

  await t.test('Emerald Sales computes summary metrics from filtered rows (not all unfiltered sales)', () => {
    assert.ok(
      emeraldSalesJs.includes('filtered.forEach(s =>') || emeraldSalesJs.includes('filtered.reduce('),
      'Emerald Sales summary metrics must aggregate over filtered rows'
    );
  });
});

// =========================================================================
// 5. SPRINT 2 & 4 — Screen Decluttering, Mobile Cards, CSS Hygiene & A11y
// =========================================================================
test('Sprint 2 & 4: Decluttered Navigation, Cards, Modals, Tables, Mobile Cards & Accessibility', async (t) => {
  await t.test('Header uses Suite Switcher dropdown & unified Rates chip; no duplicate header theme buttons', () => {
    assert.ok(html.includes('id="btn-suite-switcher"'), 'Header must have interactive Suite Switcher button');
    assert.ok(html.includes('id="suite-dropdown-menu"'), 'Header must have Suite Switcher dropdown menu');
    assert.ok(html.includes('id="btn-rates-chip"'), 'Header must have unified Rates chip');
    assert.ok(html.includes('id="rates-popover"'), 'Header must have unified Rates popover');
    assert.ok(!html.includes('id="btn-toggle-theme"'), 'Duplicate desktop header theme toggle should be removed');
    assert.ok(!html.includes('id="btn-mobile-toggle-theme"'), 'Duplicate mobile header theme toggle should be removed');
    assert.ok(html.includes('id="setting-memo-overdue-days"'), 'Settings must include configurable Memo Overdue threshold');
  });

  await t.test('Photos moved into Catalog view toggle; sticky bulk selection bar; cost collapse & disclosures', () => {
    assert.ok(html.includes('id="btn-view-photos"'), 'Jewelry Photos must be integrated into Catalog view toggle');
    assert.ok(html.includes('id="btn-emerald-view-photos"'), 'Emerald Photos must be integrated into Emerald view toggle');
    assert.ok(html.includes('id="catalog-selection-bar"'), 'Bulk selection actions must live in sticky bottom bar');
    assert.ok(css.includes('body:not(.catalog-show-card-costs)'), 'Catalog cards must hide cost/margin breakdown by default');
    assert.ok(html.includes('detail-pricing-disclosure'), 'Detail modal must collapse trade cost details in <details>');
    assert.ok(html.includes('id="btn-export-format-pdf"') && html.includes('id="btn-export-format-excel"'), 'Export modal must toggle PDF vs Excel format');
    assert.ok(html.includes('id="jewelry-export-excel-divisor-row"'), 'Export modal must isolate Excel Divisor row');
    assert.ok(emeraldJs.includes('pudia-usd-disclosure'), 'Emerald pudia USD valuation must be collapsed in <details>');
  });

  await t.test('Compact 6-column Jewelry Sales table + responsive-card-table across all 5 memo & sales tables', () => {
    assert.ok(jewelrySalesJs.includes('colspan="6"'), 'Jewelry Sales expandable sub-row must span 6 compact columns');
    const responsiveTableMatches = html.match(/class="[^"]*responsive-card-table[^"]*"/g) || [];
    assert.ok(responsiveTableMatches.length >= 6, 'All 5 memo/sales tables plus the Directory table must carry .responsive-card-table');
    for (const tbodyId of ['jewelry-memo-list-tbody', 'memo-list-tbody', 'jewel-stone-memo-list-tbody', 'jewelry-sales-list-tbody', 'directory-list-tbody']) {
      const idx = html.indexOf(`id="${tbodyId}"`);
      if (idx === -1) continue;
      const tableOpen = html.lastIndexOf('<table', idx);
      assert.ok(html.slice(tableOpen, idx).includes('responsive-card-table'), `${tbodyId} table must use responsive-card-table`);
    }
    assert.ok(
      css.includes('@media (max-width: 600px)') && css.includes('td[data-label]::before'),
      'Mobile stacked card table CSS must exist for <=600px'
    );
    assert.ok(emeraldSalesJs.includes('data-label="Memo #"') && emeraldSalesJs.includes('data-label="Sale Value"'), 'Emerald sales rows must set data-label attributes for mobile cards');
  });

  await t.test('Accessibility & CSS Hygiene: pinch-zoom, aria-label, focus-visible, 44px touch targets & .is-active', () => {
    const viewportMeta = html.match(/<meta[^>]*name="viewport"[^>]*>/i)?.[0] || '';
    assert.ok(viewportMeta.length > 0, 'Viewport meta tag must exist');
    assert.ok(!viewportMeta.includes('user-scalable=no'), 'Viewport must NOT disable pinch-to-zoom');
    assert.ok(!viewportMeta.includes('maximum-scale=1'), 'Viewport must NOT cap maximum-scale at 1.0');
    assert.ok(appJs.includes('initAccessibility()'), 'App must run initAccessibility() to wire ARIA labels');
    assert.ok(css.includes('touch-action: manipulation'), 'CSS must use touch-action: manipulation instead of JS touchend blocking');
    assert.ok(css.includes(':focus-visible'), 'CSS must provide keyboard :focus-visible rings');
    assert.ok(css.includes('min-height: 44px'), 'Mobile touch targets must meet 44px minimum');
    assert.ok(css.includes('#btn-theme-light.is-active'), 'Active theme button must use CSS .is-active class instead of inline styles');
    assert.ok(html.includes('id="toast-alert"') && html.includes('aria-live="polite"'), 'Toast container must declare aria-live region');
  });
});

// =========================================================================
// 6. SPRINT 5 — Remaining Medium Issues
// =========================================================================
test('Sprint 5: Real SKUs never treated as test data, live PDF pricing, clear labels & shared memo badges', async (t) => {
  const dbMgrJs = read('renderer/js/db-manager.js');

  const loadDBManager = () => {
    const ctx = { window: {}, console, setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(dbMgrJs, ctx);
    return ctx.DBManager;
  };

  await t.test('isPhantomTestId matches only hardcoded fixture IDs, never generated item IDs', () => {
    const DBManager = loadDBManager();
    for (const id of ['item_1', 'piece_100', 'piece_101', 'piece_200', 'piece_300', 'item_test_event']) {
      assert.equal(DBManager.isPhantomTestId(id), true, `${id} should be a phantom fixture ID`);
    }
    for (const id of ['item_1720000000000', 'item_10', 'piece_1000', null, undefined, '']) {
      assert.equal(DBManager.isPhantomTestId(id), false, `${id} must NOT be treated as phantom`);
    }
  });

  await t.test('db-manager no longer filters, purges, or skips cloud sync by SKU text (MG-01 / MG-100 / SKU-101 / "test")', () => {
    assert.ok(!/sku === 'MG-0?1?0?0?'/.test(dbMgrJs), 'No SKU equality checks against MG-xx fixtures');
    assert.ok(!dbMgrJs.includes("sku === 'MG-01'"), 'MG-01 SKU must not be special-cased');
    assert.ok(!dbMgrJs.includes("sku === 'SKU-101'"), 'SKU-101 must not be special-cased');
    assert.ok(!dbMgrJs.includes("=== 'MG-100'"), 'MG-100 must not be special-cased');
    assert.ok(!dbMgrJs.includes("sku.toLowerCase().includes('test')"), 'Ledger entries must not be dropped because the SKU contains "test"');
  });

  await t.test('PDF/print export prefers live evaluation over stale stored item.sellingPrice', () => {
    assert.ok(!catalogJs.includes('item.sellingPrice || evaluation.sellingPrice'), 'Print checklist must not prefer stored price');
    assert.ok(!catalogJs.includes('item.sellingPrice || evalData.sellingPrice'), 'PDF catalog must not prefer stored price');
    assert.ok(catalogJs.includes('evalData.sellingPrice || evalData.marketCostPrice || item.sellingPrice'), 'PDF catalog must use live price with stored fallback');
  });

  await t.test('Presentation multiplier is labelled as markup on cost, distinct from Export selling-price multiplier', () => {
    assert.ok(html.includes('Markup on Cost (× Market Cost Price'), 'Presentation price-mode option/label must say "Markup on Cost"');
    assert.ok(!html.includes('>Multiplier on Market Cost Price<'), 'Ambiguous "Multiplier on Market Cost Price" option must be renamed');
    assert.ok(catalogJs.includes('Markup on Cost (× Market Cost Price — not Selling Price)'), 'Dynamic presentation label must match');
  });

  await t.test('Jewelry memo screens and PDFs show "ON MEMO" instead of "ISSUED"', () => {
    assert.ok(!jewelryMemoJs.includes("'ISSUED'"), 'No ISSUED status text in memo detail/PDF');
    assert.ok(!jewelryMemoJs.includes('>ISSUED<'), 'No ISSUED badge in memo detail rows');
    assert.ok(jewelryMemoJs.includes("open: 'ON MEMO'"), 'Memo PDF line statuses must map open -> ON MEMO');
  });

  await t.test('Emerald and Jewelry memo lists render open-memo aging badges via shared MemoCore', () => {
    assert.ok(memoJs.includes('MemoCore.renderAgingBadgeHtml(memo'), 'Emerald memo list must use MemoCore badges');
    assert.ok(jewelryMemoJs.includes('window.MemoCore.renderAgingBadgeHtml(memo'), 'Jewelry memo list must use MemoCore badges');
    assert.ok(jewelStoneMemoJs.includes('MemoCore.renderAgingBadgeHtml(memo'), 'Stone memo list must use MemoCore badges');
  });
});
