const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const calcCode = fs.readFileSync(path.join(__dirname, '../renderer/js/calc.js'), 'utf8');
const dbMgrCode = fs.readFileSync(path.join(__dirname, '../renderer/js/db-manager.js'), 'utf8');
const catalogCode = fs.readFileSync(path.join(__dirname, '../renderer/js/catalog.js'), 'utf8');
const jewelrySalesCode = fs.readFileSync(path.join(__dirname, '../renderer/js/jewelry-sales.js'), 'utf8');

function createMockElement(tag = 'div', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  let _innerHTML = '';
  const el = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    get innerHTML() { return _innerHTML; },
    set innerHTML(val) {
      _innerHTML = String(val ?? '');
      if (_innerHTML === '') this.children = [];
    },
    style: {},
    dataset: {},
    children: [],
    offsetHeight: 0,
    scrollTop: 0,
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c) => {
        if (classes.has(c)) { classes.delete(c); return false; }
        classes.add(c);
        return true;
      }
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    appendChild(child) {
      if (child && child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
      return child;
    },
    remove() { this._removed = true; },
    closest() {
      if (!this._closestTable) {
        this._closestTable = createMockElement('table');
      }
      return this._closestTable;
    },
    addEventListener(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    querySelector(sel) {
      if (sel.startsWith('tr[data-sale-id=')) {
        const val = sel.match(/"([^"]+)"/)?.[1];
        return this.children.find(c => c.getAttribute && c.getAttribute('data-sale-id') === val) || null;
      }
      if (sel.startsWith('tr[data-sale-detail-for=')) {
        const val = sel.match(/"([^"]+)"/)?.[1];
        return this.children.find(c => c.getAttribute && c.getAttribute('data-sale-detail-for') === val) || null;
      }
      return null;
    },
    querySelectorAll() { return []; }
  };
  return el;
}

function createEnv(dbState) {
  const elements = {};
  const ensureEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement('div', id);
    return elements[id];
  };

  // Pre-seed DOM elements used by JewelrySalesController & CatalogController
  [
    'jewelry-sales-list-tbody',
    'jewelry-sales-empty-state',
    'jewelry-sales-search-input',
    'jewelry-sales-filter-date-from',
    'jewelry-sales-filter-date-to',
    'sales-page-metric-revenue',
    'sales-page-metric-mfg-profit',
    'sales-page-metric-rep-profit',
    'sales-page-metric-gold-gain',
    'analyzer-sales-metric-revenue',
    'analyzer-sales-metric-profit',
    'analyzer-sales-metric-replacement-profit',
    'analyzer-sales-metric-gold-gain',
    'analyzer-sales-metric-count',
    'analyzer-sales-metric-time-elapsed',
    'analyzer-sales-metric-monthly-roi',
    'analyzer-sales-price-range-container',
    'analyzer-sales-active-ranges-badge',
    'analyzer-sales-insight-most-sold',
    'analyzer-sales-insight-most-sold-sub',
    'analyzer-sales-insight-highest-monthly-roi',
    'analyzer-sales-insight-highest-monthly-roi-sub',
    'analyzer-sales-insight-most-profitable',
    'analyzer-sales-insight-most-profitable-sub',
    'analyzer-customer-tbody',
    'analyzer-customer-empty-state',
    'analyzer-customer-count-badge',
    'analyzer-customer-metric-total',
    'analyzer-customer-metric-top-spend',
    'analyzer-customer-metric-top-spend-sub',
    'analyzer-customer-metric-top-profit',
    'analyzer-customer-metric-top-profit-sub',
    'analyzer-customer-metric-avg-ltv',
    'analyzer-broker-tbody',
    'analyzer-broker-empty-state',
    'analyzer-broker-count-badge',
    'analyzer-shield-gold-gain',
    'analyzer-shield-craft-margin',
    'analyzer-shield-sales-gold-gain',
    'analyzer-vip-matches-container',
    'analyzer-vip-empty-state'
  ].forEach(ensureEl);

  const savedItems = [];
  let vaultSaves = 0;
  const toasts = [];
  let confirmPrompt = null;
  let lastConfirmPromise = null;

  const documentMock = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => createMockElement(tag),
    createDocumentFragment: () => ({
      isFragment: true,
      children: [],
      appendChild(c) { this.children.push(c); return c; }
    }),
    documentElement: { scrollTop: 0 },
    querySelectorAll: () => []
  };

  const ctx = {
    window: {},
    document: documentMock,
    console,
    scrollY: 0,
    scrollTo: () => {},
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn) => fn(),
    clearTimeout: () => {},
    UI: {
      escapeHtml: (s) => String(s ?? ''),
      debounce: (fn) => fn,
      confirm: (msg, onYes) => {
        confirmPrompt = msg;
        lastConfirmPromise = Promise.resolve(onYes());
        return lastConfirmPromise;
      },
      showToast: (msg, isErr) => { toasts.push({ msg, isErr: !!isErr }); },
      openModal: () => {}
    },
    App: {
      refreshAllDisplays: () => {}
    }
  };
  ctx.window = ctx;

  vm.createContext(ctx);
  vm.runInContext(calcCode, ctx);
  vm.runInContext(dbMgrCode, ctx);

  ctx.DBManager.database = dbState;
  ctx.DBManager.isLoaded = true;
  ctx.DBManager.saveItem = async (col, obj) => {
    savedItems.push({ col, obj: JSON.parse(JSON.stringify(obj)) });
    return { success: true };
  };
  ctx.DBManager.saveVault = async () => {
    vaultSaves++;
    return { success: true };
  };
  ctx.DBManager.addLog = () => {};

  vm.runInContext(catalogCode, ctx);
  vm.runInContext(jewelrySalesCode, ctx);

  return {
    ctx,
    elements,
    savedItems,
    toasts,
    getConfirmPrompt: () => confirmPrompt,
    awaitConfirm: async () => { if (lastConfirmPromise) await lastConfirmPromise; },
    getVaultSaves: () => vaultSaves
  };
}

function buildSampleDb() {
  return {
    settings: { goldRate24kt: { ratePerGram: 10000 } },
    items: [
      {
        id: 'item_a',
        sku: 'RNG-01',
        name: 'Emerald Solitaire Ring',
        category: 'Rings',
        status: 'Sold',
        mfgDate: '2025-01-01',
        mfgCostPrice: 100000,
        soldPrice: 150000,
        soldDate: '2025-03-02',
        soldTo: 'Aarav Sharma',
        soldBroker: 'Karan Mehta',
        issuedMemoNumber: 'JM-0001',
        activeSaleId: 'jsale_item_a',
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 10 }]
      },
      {
        id: 'item_b',
        sku: 'EAR-02',
        name: 'Diamond Drop Earrings',
        category: 'Earrings',
        status: 'Sold',
        mfgDate: '2025-01-15',
        mfgCostPrice: 200000,
        soldPrice: 260000,
        soldDate: '2025-03-16',
        soldTo: 'Neha Kapoor',
        soldBroker: '—',
        activeSaleId: 'jsale_item_b',
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 12 }]
      },
      {
        id: 'item_c',
        sku: 'RNG-09',
        name: 'Ruby Cocktail Ring',
        category: 'Rings',
        status: 'In Stock',
        mfgDate: '2025-02-01',
        mfgCostPrice: 90000,
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 8 }]
      }
    ],
    jewelryMemos: [
      {
        id: 'memo_1',
        memoNumber: 'JM-0001',
        date: '2025-02-20',
        personName: 'Aarav Sharma',
        brokerName: 'Karan Mehta',
        status: 'closed',
        items: [
          { itemId: 'item_a', sku: 'RNG-01', status: 'sold', soldPrice: 150000 }
        ]
      }
    ],
    jewelrySales: [
      {
        id: 'jsale_item_a',
        saleNumber: 'JS-0001',
        saleDate: '2025-03-02',
        mfgDate: '2025-01-01',
        daysElapsed: 60,
        monthsElapsed: 1.97,
        memoId: 'memo_1',
        memoNumber: 'JM-0001',
        itemId: 'item_a',
        sku: 'RNG-01',
        name: 'Emerald Solitaire Ring',
        category: 'Rings',
        customerName: 'Aarav Sharma',
        brokerName: 'Karan Mehta',
        mfgCost: 100000,
        replacementCost: 115000,
        soldPrice: 150000,
        profit: 50000,
        mfgProfit: 50000,
        marginPct: 50,
        mfgMarginPct: 50,
        replacementProfit: 35000,
        replacementMarginPct: 30.43,
        goldCommodityGain: 15000,
        monthlyProfitPct: 25.38,
        notes: 'VIP cash buyer',
        itemSnapshot: {
          id: 'item_a',
          sku: 'RNG-01',
          name: 'Emerald Solitaire Ring',
          soldTo: 'Aarav Sharma',
          soldBroker: 'Karan Mehta'
        },
        createdAt: '2025-03-02T10:00:00.000Z',
        updatedAt: '2025-03-02T10:00:00.000Z'
      },
      {
        id: 'jsale_item_b',
        saleNumber: 'JS-0002',
        saleDate: '2025-03-16',
        mfgDate: '2025-01-15',
        daysElapsed: 60,
        monthsElapsed: 1.97,
        memoId: null,
        memoNumber: '—',
        itemId: 'item_b',
        sku: 'EAR-02',
        name: 'Diamond Drop Earrings',
        category: 'Earrings',
        customerName: 'Neha Kapoor',
        brokerName: '—',
        mfgCost: 200000,
        replacementCost: 210000,
        soldPrice: 260000,
        profit: 60000,
        mfgProfit: 60000,
        marginPct: 30,
        mfgMarginPct: 30,
        replacementProfit: 50000,
        replacementMarginPct: 23.81,
        goldCommodityGain: 10000,
        monthlyProfitPct: 15.23,
        notes: '',
        createdAt: '2025-03-16T10:00:00.000Z',
        updatedAt: '2025-03-16T10:00:00.000Z'
      }
    ],
    logs: []
  };
}

test('Jewelry Sales Delete (Keep Analytics) workflow & reconciliation integrity', async (t) => {
  await t.test('1. Delete button renders and deletes sale from ledger, wipes buyer info, keeps piece Sold and Analytics intact', async () => {
    const db = buildSampleDb();
    const { ctx, elements, savedItems, getVaultSaves, awaitConfirm } = createEnv(db);
    const { JewelrySalesController, DBManager } = ctx;

    // Initial render should show both sales and include the Delete button
    JewelrySalesController.renderSalesList();
    const initialRows = elements['jewelry-sales-list-tbody'].children.filter(c => c.getAttribute('data-sale-id'));
    assert.equal(initialRows.length, 2);
    assert.ok(initialRows[0].innerHTML.includes('btn-delete-sale-keep-analytics'), 'Row should contain Delete button');

    // Capture Analyzer metrics before deletion
    const revBefore = elements['analyzer-sales-metric-revenue'].textContent;
    const profitBefore = elements['analyzer-sales-metric-profit'].textContent;
    const repProfitBefore = elements['analyzer-sales-metric-replacement-profit'].textContent;
    const goldGainBefore = elements['analyzer-sales-metric-gold-gain'].textContent;
    const countBefore = elements['analyzer-sales-metric-count'].textContent;
    const priceRangeBefore = elements['analyzer-sales-price-range-container'].innerHTML;

    assert.equal(countBefore, 2);

    // Delete Aarav Sharma's sale (jsale_item_a)
    const saleToDelete = JewelrySalesController.getSalesRecords().find(s => s.id === 'jsale_item_a');
    await JewelrySalesController.handleDeleteSaleKeepAnalytics(saleToDelete);
    await awaitConfirm();

    // Sale record is soft-deleted & buyer/party info is completely wiped
    const storedSale = DBManager.database.jewelrySales.find(s => s.id === 'jsale_item_a');
    assert.ok(storedSale, 'Sale record should remain in DB for financial analytics');
    assert.equal(storedSale.deletedFromSalesLedger, true);
    assert.ok(storedSale.deletedFromSalesAt);
    assert.equal(storedSale.customerName, null);
    assert.equal(storedSale.brokerName, null);
    assert.equal(storedSale.memoId, null);
    assert.equal(storedSale.memoNumber, '—');
    assert.equal(storedSale.notes, '');
    assert.equal(storedSale.itemSnapshot.soldTo, null);
    assert.equal(storedSale.itemSnapshot.soldBroker, null);

    // Financial figures preserved
    assert.equal(storedSale.soldPrice, 150000);
    assert.equal(storedSale.mfgProfit, 50000);
    assert.equal(storedSale.replacementProfit, 35000);
    assert.equal(storedSale.goldCommodityGain, 15000);

    // Linked catalog item stays Sold, with buyer/broker wiped
    const linkedItem = DBManager.database.items.find(i => i.id === 'item_a');
    assert.equal(linkedItem.status, 'Sold');
    assert.equal(linkedItem.soldTo, null);
    assert.equal(linkedItem.soldBroker, null);
    assert.equal(linkedItem.issuedMemoNumber, null);

    // Saved to cloud collections & vault
    assert.ok(savedItems.some(s => s.col === 'jewel_catalog_jewelry_sales' && s.obj.id === 'jsale_item_a' && s.obj.deletedFromSalesLedger === true));
    assert.ok(savedItems.some(s => s.col === 'jewel_catalog_items' && s.obj.id === 'item_a' && s.obj.soldTo === null));
    assert.ok(getVaultSaves() >= 1);

    // Visible Sales ledger now contains ONLY the remaining sale (Neha Kapoor)
    const visibleRecords = JewelrySalesController.getVisibleSalesRecords();
    assert.equal(visibleRecords.length, 1);
    assert.equal(visibleRecords[0].id, 'jsale_item_b');

    const visibleRows = elements['jewelry-sales-list-tbody'].children.filter(c => c.getAttribute('data-sale-id'));
    assert.equal(visibleRows.length, 1);
    assert.equal(visibleRows[0].getAttribute('data-sale-id'), 'jsale_item_b');

    // Sales page summary bar reflects ONLY visible sales (₹260,000 / ₹2,60,000)
    const visibleRevNum = Number(elements['sales-page-metric-revenue'].textContent.replace(/[^0-9.-]/g, ''));
    assert.equal(visibleRevNum, 260000);

    // Analyzer / Insights financial & velocity totals are 100% UNCHANGED!
    assert.equal(elements['analyzer-sales-metric-revenue'].textContent, revBefore);
    assert.equal(elements['analyzer-sales-metric-profit'].textContent, profitBefore);
    assert.equal(elements['analyzer-sales-metric-replacement-profit'].textContent, repProfitBefore);
    assert.equal(elements['analyzer-sales-metric-gold-gain'].textContent, goldGainBefore);
    assert.equal(elements['analyzer-sales-metric-count'].textContent, countBefore);
    assert.equal(elements['analyzer-sales-price-range-container'].innerHTML, priceRangeBefore);

    // Customer Intelligence excludes deleted sale (only Neha Kapoor remains; no Aarav Sharma or Direct/Anonymous)
    const custRows = elements['analyzer-customer-tbody'].children;
    assert.equal(custRows.length, 1);
    assert.ok(custRows[0].innerHTML.includes('Neha Kapoor'));
    assert.ok(!custRows[0].innerHTML.includes('Aarav Sharma'));
    assert.ok(!custRows[0].innerHTML.includes('Direct / Anonymous'));
  });

  await t.test('2. healJewelrySales never resurrects wiped buyer info or duplicates a deleted-from-ledger sale', async () => {
    const db = buildSampleDb();
    const { ctx, awaitConfirm } = createEnv(db);
    const { JewelrySalesController, DBManager } = ctx;

    const saleToDelete = JewelrySalesController.getSalesRecords().find(s => s.id === 'jsale_item_a');
    await JewelrySalesController.handleDeleteSaleKeepAnalytics(saleToDelete);
    await awaitConfirm();

    // Simulate a stale duplicate from another offline device still carrying buyer/memo details
    DBManager.database.jewelrySales.push({
      id: 'legacy_dup_item_a',
      itemId: 'item_a',
      sku: 'RNG-01',
      name: 'Emerald Solitaire Ring',
      customerName: 'Aarav Sharma',
      brokerName: 'Karan Mehta',
      memoId: 'memo_1',
      memoNumber: 'JM-0001',
      notes: 'Old synced copy',
      soldPrice: 150000,
      mfgCost: 100000,
      createdAt: '2025-03-02T10:00:00.000Z',
      updatedAt: '2025-03-02T10:00:00.000Z'
    });

    // Run reconciliation
    DBManager.healJewelrySales(DBManager.database);

    const matching = DBManager.database.jewelrySales.filter(s => s.itemId === 'item_a');
    assert.equal(matching.length, 1, 'Should deduplicate to exactly one sale record');
    assert.equal(matching[0].deletedFromSalesLedger, true);
    assert.equal(matching[0].customerName, null, 'healJewelrySales must NOT restore customerName');
    assert.equal(matching[0].brokerName, null, 'healJewelrySales must NOT restore brokerName');
    assert.equal(matching[0].memoId, null, 'healJewelrySales must NOT restore memoId from closed memo');
    assert.equal(matching[0].memoNumber, '—', 'healJewelrySales must NOT restore memoNumber from closed memo');
    assert.equal(matching[0].notes, '', 'healJewelrySales must NOT restore notes');

    const item = DBManager.database.items.find(i => i.id === 'item_a');
    assert.equal(item.status, 'Sold');
    assert.equal(item.soldTo, null);
    assert.equal(item.soldBroker, null);
  });

  await t.test('3. Catalog Live Margin Shield keeps deleted sale gold gain while VIP Target Matcher & getAllCatalogItems respect scrub', async () => {
    const db = buildSampleDb();
    const { ctx, elements, awaitConfirm } = createEnv(db);
    const { JewelrySalesController, Catalog, DBManager } = ctx;

    const saleToDelete = JewelrySalesController.getSalesRecords().find(s => s.id === 'jsale_item_a');
    await JewelrySalesController.handleDeleteSaleKeepAnalytics(saleToDelete);
    await awaitConfirm();

    const activeItems = DBManager.database.items.filter(i => i.status === 'In Stock');

    // Live Margin Shield must still include goldCommodityGain from BOTH sales (15,000 + 10,000 = 25,000)
    Catalog.renderLiveMarginShield(activeItems, 10000);
    const shieldGoldGainNum = Number(elements['analyzer-shield-sales-gold-gain'].textContent.replace(/[^0-9.-]/g, ''));
    assert.equal(
      shieldGoldGainNum,
      25000,
      `Expected ₹25,000 sales gold gain, got: ${elements['analyzer-shield-sales-gold-gain'].textContent}`
    );

    // VIP Target Matcher must skip deleted sale (Aarav Sharma must not appear)
    Catalog.renderVIPTargetMatcher(activeItems);
    const vipHtml = elements['analyzer-vip-matches-container'].children.map(c => c.innerHTML).join('\n');
    assert.ok(!vipHtml.includes('Aarav Sharma'), 'Deleted sale buyer must not appear in VIP matcher');
    assert.ok(vipHtml.includes('Neha Kapoor'), 'Active sale buyer should still appear in VIP matcher');

    // If item_a were removed from items array and reconstructed via getAllCatalogItems(), buyer fields remain null
    DBManager.database.items = DBManager.database.items.filter(i => i.id !== 'item_a');
    const allItems = Catalog.getAllCatalogItems();
    const reconstructed = allItems.find(i => i.id === 'item_a');
    assert.ok(reconstructed);
    assert.equal(reconstructed.status, 'Sold');
    assert.equal(reconstructed.soldTo, null);
    assert.equal(reconstructed.soldBroker, null);
  });
});
