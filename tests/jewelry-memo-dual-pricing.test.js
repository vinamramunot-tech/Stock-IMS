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

  await t.test('4. Print Memo button is visible in Memo Detail header, Print button exists in Preview, and printReceipt clears stale PDFs', () => {
    // Verify Print Memo button sits in the Memo Detail header (never clipped off-screen by footer overflow)
    const detailHeaderMatch = htmlCode.match(/id="modal-jewelry-memo-detail"[\s\S]*?<div class="modal-header"[\s\S]*?<\/div>\s*<div class="modal-body">/);
    assert.ok(detailHeaderMatch, 'Memo detail header block should exist');
    assert.ok(detailHeaderMatch[0].includes('id="btn-jewelry-memo-print-receipt"'), 'Print Memo button must be in the Memo Detail header');

    // Verify footer wraps cleanly and Print Preview has a direct Print button
    assert.ok(htmlCode.includes('id="btn-print-preview-now"'), 'Print Preview modal must include a direct Print button');
    assert.ok(memoCode.includes('btn-print-memo-menu'), 'Memo row overflow menu must include Print Memo');

    // Verify printReceipt clears stale PDF references on other controllers and names the file with the memo number
    const { ctx } = createMemoEnv(sampleDb());
    const { JewelryMemoController } = ctx;
    const fakeDoc = { output: () => 'data:application/pdf;base64,AAAA' };
    JewelryMemoController.generatePDF = () => fakeDoc;
    ctx.EmeraldController = { activePdfDocument: { stale: true } };
    ctx.Catalog = { activePdfDocument: { stale: true } };
    ctx.StoneController = { activePdfDocument: { stale: true } };
    ctx.JewelrySalesController = { activePdfDocument: { stale: true } };

    JewelryMemoController.printReceipt({ id: 'm1', memoNumber: 'JM-007', items: [], totalValue: 440000 });

    assert.equal(ctx.EmeraldController.activePdfDocument, null);
    assert.equal(ctx.Catalog.activePdfDocument, null);
    assert.equal(ctx.StoneController.activePdfDocument, null);
    assert.equal(ctx.JewelrySalesController.activePdfDocument, null);
    assert.equal(JewelryMemoController.activePdfDocument, fakeDoc);
    assert.equal(ctx.UI.activePdfDocument, fakeDoc);
    assert.ok(JewelryMemoController.activePdfFilename.includes('JM-007'));
  });

  await t.test('5. Memo Print PDF includes Gross Wt, Net Wt, Diamond Wt, Other Stones Wt, and Totals row', () => {
    const db = sampleDb();
    // Populate realistic jewelry specs on EAR-01 (gross 16.180g, 31.16ct Emerald + 2.28ct Diamond => 33.44ct = 6.688g stones => net 9.492g)
    db.items[0] = {
      id: 'p1',
      sku: 'EAR-01',
      name: 'Emd Cab & Dia Earrings',
      category: 'Earrings',
      status: 'Issued',
      grossWeight: 16.18,
      karat: 14.5,
      metals: [],
      stones: [{ type: 'Emerald', weight: 31.16, ratePerCarat: 5000 }],
      diamondsPolki: [{ type: 'Diamond', weight: 2.28, ratePerCarat: 40000 }]
    };
    // EAR-03: gross 6.314g, 2.28ct Diamond => 0.456g => net 5.858g, 0 other stones
    db.items[1] = {
      id: 'p2',
      sku: 'EAR-03',
      name: 'Snowflake Earring',
      category: 'Earrings',
      status: 'Issued',
      grossWeight: 6.314,
      karat: 14.5,
      metals: [],
      stones: [],
      diamondsPolki: [{ type: 'Diamond', weight: 2.28, ratePerCarat: 40000 }]
    };

    const { ctx } = createMemoEnv(db);
    const { JewelryMemoController } = ctx;

    // Verify getMemoItemSpecs math
    const s1 = JewelryMemoController.getMemoItemSpecs({ itemId: 'p1', sku: 'EAR-01' }, db.items[0]);
    assert.equal(s1.grossWeight, 16.18);
    assert.equal(s1.netWeight, 9.492);
    assert.equal(s1.diamondWeight, 2.28);
    assert.equal(s1.otherStonesWeight, 31.16);
    assert.equal(s1.metalPurity, '14.5KT Gold');
    assert.equal(s1.otherStoneTypes, 'Emerald');

    // Capture all text rendered into jsPDF
    const printedTexts = [];
    ctx.jspdf = {
      jsPDF: function MockJsPDF() {
        return {
          setFont() {},
          setFontSize() {},
          setDrawColor() {},
          setLineWidth() {},
          setTextColor() {},
          line() {},
          addPage() {},
          addImage() {},
          text(str) { printedTexts.push(String(str)); },
          output() { return 'data:application/pdf;base64,MOCK'; }
        };
      }
    };

    JewelryMemoController.generatePDF({
      id: 'memo_spec_1',
      memoNumber: 'JM-012',
      personName: 'Abhishek Lodha',
      brokerName: 'Vinamra',
      date: '2026-12-22',
      status: 'open',
      totalValue: 674883,
      items: [
        { itemId: 'p1', sku: 'EAR-01', name: 'Emd Cab & Dia Earrings', category: 'Earrings', sellingPrice: 438645, status: 'open' },
        { itemId: 'p2', sku: 'EAR-03', name: 'Snowflake Earring', category: 'Earrings', sellingPrice: 236238, status: 'open' }
      ]
    });

    // Verify column headers exist
    assert.ok(printedTexts.includes('Gross Wt'));
    assert.ok(printedTexts.includes('Net Wt'));
    assert.ok(printedTexts.includes('Diamond'));
    assert.ok(printedTexts.includes('Other Stones'));

    // Verify per-item weights & stone types appear
    assert.ok(printedTexts.includes('16.180 g'), 'Gross weight of EAR-01 should print');
    assert.ok(printedTexts.includes('9.492 g'), 'Net weight of EAR-01 should print');
    assert.ok(printedTexts.includes('2.28 ct'), 'Diamond weight should print');
    assert.ok(printedTexts.includes('31.16 ct'), 'Other stones weight should print');
    assert.ok(printedTexts.some(t => t.includes('Emerald')), 'Other stone type label should print');
    assert.ok(printedTexts.includes('6.314 g'), 'Gross weight of EAR-03 should print');
    assert.ok(printedTexts.includes('5.858 g'), 'Net weight of EAR-03 should print');

    // Verify Totals row sums across both items (Gross: 22.494g, Net: 15.350g, Diamond: 4.56ct, Other Stones: 31.16ct)
    assert.ok(printedTexts.includes('TOTAL (2 pcs)'));
    assert.ok(printedTexts.includes('22.494 g'), 'Total gross weight should print');
    assert.ok(printedTexts.includes('15.350 g'), 'Total net weight should print');
    assert.ok(printedTexts.includes('4.56 ct'), 'Total diamond weight should print');

    // Verify native HTML print stage markup & buildPrintableMemoHtml for reliable OS window.print()
    assert.ok(htmlCode.includes('id="native-print-stage"'), 'index.html must include #native-print-stage');
    const printableHtml = JewelryMemoController.buildPrintableMemoHtml({
      id: 'memo_spec_1',
      memoNumber: 'JM-012',
      personName: 'Abhishek Lodha',
      brokerName: 'Vinamra',
      date: '2026-12-22',
      status: 'open',
      totalValue: 674883,
      items: [
        { itemId: 'p1', sku: 'EAR-01', name: 'Emd Cab & Dia Earrings', category: 'Earrings', sellingPrice: 438645, status: 'open' },
        { itemId: 'p2', sku: 'EAR-03', name: 'Snowflake Earring', category: 'Earrings', sellingPrice: 236238, status: 'open' }
      ]
    });
    assert.ok(printableHtml.includes('16.180 g'));
    assert.ok(printableHtml.includes('9.492 g'));
    assert.ok(printableHtml.includes('2.28 ct'));
    assert.ok(printableHtml.includes('31.16 ct'));
    assert.ok(printableHtml.includes('Emerald'));
    assert.ok(printableHtml.includes('TOTAL (2 pcs)'));

    // Verify native Tauri Rust print commands and tauri-shim bridge exist for macOS WKWebView
    const rustCode = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
    const shimCode = fs.readFileSync(path.join(__dirname, '../renderer/js/tauri-shim.js'), 'utf8');
    assert.ok(rustCode.includes('fn print_current_window'), 'Rust backend must define print_current_window');
    assert.ok(rustCode.includes('async fn print_pdf_file'), 'Rust backend must define print_pdf_file');
    assert.ok(shimCode.includes('printCurrentWindow:'), 'tauri-shim must expose printCurrentWindow');
    assert.ok(shimCode.includes('printPdfFile:'), 'tauri-shim must expose printPdfFile');

    // Verify Tauri v2 ACL allowlist explicitly permits print_pdf_file and print_current_window
    const permToml = fs.readFileSync(path.join(__dirname, '../src-tauri/permissions/allow-db-commands.toml'), 'utf8');
    assert.ok(permToml.includes('"print_pdf_file"'), 'Tauri ACL must allow print_pdf_file');
    assert.ok(permToml.includes('"print_current_window"'), 'Tauri ACL must allow print_current_window');

    // Verify EmeraldController.handlePrintPreviewNow routes Tauri desktop directly to printPdfFile (not WKWebView no-op printCurrentWindow)
    const emeraldCode = fs.readFileSync(path.join(__dirname, '../renderer/js/emerald.js'), 'utf8');
    const printIdx = emeraldCode.indexOf('async handlePrintPreviewNow()');
    const saveIdx = emeraldCode.indexOf('async handleSavePdfClick()', printIdx);
    const handlerBody = emeraldCode.slice(printIdx, saveIdx);
    assert.ok(handlerBody.includes('window.electronAPI.printPdfFile'), 'Tauri desktop print must call printPdfFile');
    assert.ok(!handlerBody.includes('printCurrentWindow'), 'Tauri desktop print must NOT rely on macOS WKWebView no-op printCurrentWindow');
  });
});
