const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const htmlCode = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const calcCode = fs.readFileSync(path.join(__dirname, '../renderer/js/calc.js'), 'utf8');
const dbMgrCode = fs.readFileSync(path.join(__dirname, '../renderer/js/db-manager.js'), 'utf8');
const memoCode = fs.readFileSync(path.join(__dirname, '../renderer/js/jewelry-memo.js'), 'utf8');

function createMockElement(tag = 'div', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  let _innerHTML = '';
  return {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    get innerHTML() { return _innerHTML; },
    set innerHTML(v) {
      _innerHTML = String(v ?? '');
      if (_innerHTML === '') this.children = [];
    },
    style: {},
    dataset: {},
    children: [],
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) { classes.delete(c); return false; }
          classes.add(c); return true;
        }
        if (force) classes.add(c); else classes.delete(c);
        return !!force;
      }
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...args) { this.children = args; },
    addEventListener(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    dispatchEvent(evtName, evtObj = {}) {
      (listeners[evtName] || []).forEach(fn => fn(evtObj));
    },
    querySelector(sel) {
      if (sel === '.btn-danger') return createMockElement('button');
      return null;
    },
    querySelectorAll() { return []; },
    focus() {},
    select() {}
  };
}

function createMemoEnv(dbState) {
  const elements = {};
  const ensure = (id, tag = 'div') => {
    if (!elements[id]) elements[id] = createMockElement(tag, id);
    return elements[id];
  };

  [
    'jewelry-memo-modal-title',
    'btn-save-jewelry-memo',
    'jewelry-memo-create-item-picker',
    'jewelry-memo-person-name',
    'jewelry-memo-broker-name',
    'jewelry-memo-brokers-list',
    'jewelry-memo-date',
    'jewelry-memo-notes',
    'jewelry-memo-create-search',
    'jewelry-memo-create-category',
    'jewelry-memo-create-select',
    'jewelry-memo-search-warning',
    'jewelry-memo-selected-tbody',
    'btn-jewelry-memo-mode-custom',
    'btn-jewelry-memo-mode-percent',
    'jewelry-memo-percent-controls',
    'jewelry-memo-markup-pct',
    'jewelry-memo-item-count',
    'jewelry-memo-stock-total',
    'jewelry-memo-total-value',
    'jewelry-memo-total-diff'
  ].forEach(id => ensure(id));

  elements['jewelry-memo-markup-pct'].value = '10';
  elements['jewelry-memo-percent-controls'].classList.add('hidden');

  const presetBtns = [0, 5, 10, 15, 20].map(p => {
    const b = createMockElement('button');
    b.dataset.pct = String(p);
    return b;
  });

  const savedItems = [];
  const documentMock = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => createMockElement(tag),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '.memo-pct-preset' ? presetBtns : [])
  };

  const ctx = {
    window: {},
    document: documentMock,
    console,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {},
    UI: {
      escapeHtml: (s) => String(s ?? ''),
      debounce: (fn) => fn,
      openModal: () => {},
      closeModal: () => {},
      showToast: () => {}
    },
    App: {
      refreshAllDisplays: () => {},
      openJewelryDetailModal: () => {}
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
    if (col === 'jewel_catalog_jewelry_memos') {
      const idx = ctx.DBManager.database.jewelryMemos.findIndex(m => m.id === obj.id);
      if (idx >= 0) ctx.DBManager.database.jewelryMemos[idx] = obj;
      else ctx.DBManager.database.jewelryMemos.push(obj);
    }
    return { success: true };
  };
  ctx.DBManager.saveVault = async () => ({ success: true });
  ctx.DBManager.saveSettings = () => {};
  ctx.DBManager.addLog = () => {};

  vm.runInContext(memoCode, ctx);
  return { ctx, elements, presetBtns, savedItems };
}

function sampleDb() {
  return {
    settings: { goldRate24kt: { ratePerGram: 10000 } },
    items: [
      {
        id: 'p1',
        sku: 'EAR-01',
        name: 'Emd Cab & Dia Earrings',
        category: 'Earrings',
        status: 'In Stock',
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 10 }],
        stones: [],
        diamondsPolki: [],
        makingCharges: 0,
        wastagePct: 0,
        profitPct: 0,
        customSellingPrice: 400000
      },
      {
        id: 'p2',
        sku: 'EAR-03',
        name: 'Snowflake Earring',
        category: 'Earrings',
        status: 'In Stock',
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 5 }],
        stones: [],
        diamondsPolki: [],
        makingCharges: 0,
        wastagePct: 0,
        profitPct: 0,
        customSellingPrice: 200000
      },
      {
        id: 'p3',
        sku: 'EAR-04',
        name: 'Fancy Yellow Earrings',
        category: 'Earrings',
        status: 'In Stock',
        metals: [{ metalType: 'Gold', purity: '18KT', netWeight: 8 }],
        stones: [],
        diamondsPolki: [],
        makingCharges: 0,
        wastagePct: 0,
        profitPct: 0,
        customSellingPrice: 150000
      }
    ],
    jewelryMemos: [],
    jewelrySales: [],
    logs: []
  };
}

test('Jewelry Memo Dual Pricing Mode (Separate Price vs % Markup on All Items)', async (t) => {
  await t.test('1. index.html includes both pricing mode buttons, % markup input, presets, and draft summary', () => {
    assert.ok(htmlCode.includes('id="btn-jewelry-memo-mode-custom"'));
    assert.ok(htmlCode.includes('id="btn-jewelry-memo-mode-percent"'));
    assert.ok(htmlCode.includes('id="jewelry-memo-markup-pct"'));
    assert.ok(htmlCode.includes('id="jewelry-memo-percent-controls"'));
    assert.ok(htmlCode.includes('id="jewelry-memo-stock-total"'));
    assert.ok(htmlCode.includes('id="jewelry-memo-total-value"'));
    assert.ok(htmlCode.includes('data-pct="10"'));
  });

  await t.test('2. Applying +10% markup updates all selected items together and auto-applies to newly added items', () => {
    const { ctx, elements } = createMemoEnv(sampleDb());
    const { JewelryMemoController } = ctx;

    // Override stock selling price evaluation deterministically for clean math verification
    JewelryMemoController._getStockSellingPrice = (item) => Number(item.customSellingPrice || 0);
    const origEval = ctx.Calc.evaluateItem.bind(ctx.Calc);
    ctx.Calc.evaluateItem = (item, rate) => ({
      ...origEval(item, rate),
      sellingPrice: Number(item.customSellingPrice || 0)
    });

    JewelryMemoController.openCreateMemoModal();
    assert.equal(JewelryMemoController.pricingMode, 'custom');

    // Add first two items in Separate Price mode
    elements['jewelry-memo-create-select'].value = 'p1';
    JewelryMemoController.handleAddItemToSelected();
    elements['jewelry-memo-create-select'].value = 'p2';
    JewelryMemoController.handleAddItemToSelected();

    assert.equal(JewelryMemoController.selectedItems[0]._memoSellingPrice, 400000);
    assert.equal(JewelryMemoController.selectedItems[1]._memoSellingPrice, 200000);
    assert.ok(elements['jewelry-memo-selected-tbody'].children[0].innerHTML.includes('memo-draft-item-price'));

    // Switch to % on Selling Price (All) — defaults to +10% and updates ALL pieces together
    JewelryMemoController.setPricingMode('percent');
    assert.equal(JewelryMemoController.pricingMode, 'percent');
    assert.equal(JewelryMemoController.markupPercent, 10);
    assert.equal(elements['jewelry-memo-percent-controls'].classList.contains('hidden'), false);
    assert.equal(JewelryMemoController.selectedItems[0]._memoSellingPrice, 440000);
    assert.equal(JewelryMemoController.selectedItems[1]._memoSellingPrice, 220000);
    assert.ok(elements['jewelry-memo-selected-tbody'].children[0].innerHTML.includes('memo-draft-calc-price'));
    assert.ok(!elements['jewelry-memo-selected-tbody'].children[0].innerHTML.includes('memo-draft-item-price'));

    // Add a 3rd piece while in +10% mode — automatically gets +10% on its selling price (150,000 -> 165,000)
    elements['jewelry-memo-create-select'].value = 'p3';
    JewelryMemoController.handleAddItemToSelected();
    assert.equal(JewelryMemoController.selectedItems.length, 3);
    assert.equal(JewelryMemoController.selectedItems[2]._memoSellingPrice, 165000);

    // Verify Draft Totals Summary (Stock: 750,000 | Quoted: 825,000)
    assert.equal(elements['jewelry-memo-item-count'].textContent, 3);
    assert.equal(Number(elements['jewelry-memo-stock-total'].textContent.replace(/[^0-9.-]/g, '')), 750000);
    assert.equal(Number(elements['jewelry-memo-total-value'].textContent.replace(/[^0-9.-]/g, '')), 825000);

    // Changing global % to +15% updates ALL 3 items together
    JewelryMemoController.applyMarkupPercentToAll(15);
    assert.equal(JewelryMemoController.selectedItems[0]._memoSellingPrice, 460000);
    assert.equal(JewelryMemoController.selectedItems[1]._memoSellingPrice, 230000);
    assert.equal(JewelryMemoController.selectedItems[2]._memoSellingPrice, 172500);

    // Switching back to Separate Price (₹) keeps the calculated prices editable per piece
    JewelryMemoController.setPricingMode('custom');
    assert.equal(JewelryMemoController.pricingMode, 'custom');
    assert.equal(elements['jewelry-memo-percent-controls'].classList.contains('hidden'), true);
    assert.equal(JewelryMemoController.selectedItems[0]._memoSellingPrice, 460000);
    assert.equal(JewelryMemoController.selectedItems[1]._memoSellingPrice, 230000);
    assert.ok(elements['jewelry-memo-selected-tbody'].children[0].innerHTML.includes('memo-draft-item-price'));
  });

  await t.test('3. Saving a memo in % mode persists marked-up sellingPrice & metadata, and Edit Memo restores mode without mutating saved prices', async () => {
    const db = sampleDb();
    const { ctx, elements, savedItems } = createMemoEnv(db);
    const { JewelryMemoController } = ctx;

    JewelryMemoController._getStockSellingPrice = (item) => Number(item.customSellingPrice || 0);
    const origEval = ctx.Calc.evaluateItem.bind(ctx.Calc);
    ctx.Calc.evaluateItem = (item, rate) => ({
      ...origEval(item, rate),
      sellingPrice: Number(item.customSellingPrice || 0)
    });

    JewelryMemoController.openCreateMemoModal();
    elements['jewelry-memo-person-name'].value = 'Abhishek Lodha';
    elements['jewelry-memo-broker-name'].value = 'Vinamra';
    elements['jewelry-memo-date'].value = '2026-12-22';

    elements['jewelry-memo-create-select'].value = 'p1';
    JewelryMemoController.handleAddItemToSelected();
    elements['jewelry-memo-create-select'].value = 'p2';
    JewelryMemoController.handleAddItemToSelected();

    // Apply +10% across all items and issue memo
    JewelryMemoController.setPricingMode('percent');
    await JewelryMemoController.handleSaveMemo();

    const savedMemoEntry = savedItems.find(s => s.col === 'jewel_catalog_jewelry_memos');
    assert.ok(savedMemoEntry, 'Memo should be saved');
    const savedMemo = savedMemoEntry.obj;
    assert.equal(savedMemo.pricingMode, 'percent');
    assert.equal(savedMemo.markupPercent, 10);
    assert.equal(savedMemo.items[0].sellingPrice, 440000);
    assert.equal(savedMemo.items[1].sellingPrice, 220000);
    assert.equal(savedMemo.totalValue, 660000);

    // Even if stock price later changes, opening Edit Memo restores % mode and keeps exact saved line prices until user edits %
    db.items[0].customSellingPrice = 420000;
    JewelryMemoController.openEditMemoModal(savedMemo.id);
    assert.equal(JewelryMemoController.pricingMode, 'percent');
    assert.equal(JewelryMemoController.markupPercent, 10);
    assert.equal(JewelryMemoController.selectedItems[0]._memoSellingPrice, 440000, 'Historical memo price should stay intact until user actively adjusts %');
  });
});
