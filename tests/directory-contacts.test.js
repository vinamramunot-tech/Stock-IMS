const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { ContactsService } = require(path.join(ROOT, 'renderer/js/contacts.js'));
const SharedServices = require(path.join(ROOT, 'renderer/js/shared-services.js'));

const html = read('renderer/index.html');
const appJs = read('renderer/js/app.js');
const cloudSyncJs = read('renderer/js/cloud-sync.js');
const dbMgrJs = read('renderer/js/db-manager.js');

function makeDb() {
  return {
    settings: {},
    contacts: [],
    items: [
      { id: 'item_1001', sku: 'MG-201', name: 'Emerald Ring', status: 'Issued', issuedTo: 'Sharma Jewellers', issuedBroker: 'vinamra ', issuedMemoNumber: 'JM-001' },
      { id: 'item_1002', sku: 'MG-202', name: 'Diamond Studs', status: 'Sold', soldTo: 'Anand Mehra', soldBroker: 'Vinamra' }
    ],
    jewelryMemos: [
      {
        id: 'jm1', memoNumber: 'JM-001', personName: 'Sharma Jewellers', brokerName: 'vinamra ', date: '2026-12-01', status: 'open',
        items: [
          { itemId: 'item_1001', sku: 'MG-201', name: 'Emerald Ring', sellingPrice: 150000, status: 'open', issuedBroker: 'vinamra ' },
          { itemId: 'item_0999', sku: 'MG-199', name: 'Old Pendant', sellingPrice: 50000, status: 'returned' }
        ]
      },
      { id: 'jm2', memoNumber: 'JM-002', personName: 'Anand Mehra', brokerName: 'Vinamra', date: '2026-11-01', status: 'closed', items: [] }
    ],
    jewelrySales: [
      { id: 'js1', saleNumber: 'JS-0001', itemId: 'item_1002', sku: 'MG-202', name: 'Diamond Studs', customerName: 'Anand Mehra', brokerName: 'Vinamra', soldPrice: 220000, saleDate: '2026-11-10' },
      { id: 'js2', saleNumber: 'JS-0002', itemId: 'item_0500', sku: 'MG-150', name: 'Bangle', customerName: 'Direct Sale', brokerName: '—', soldPrice: 90000, saleDate: '2026-10-01' }
    ],
    emeralds: [{ id: 'em1', color: '101', group: 'Zambian A', pricePerCarat: 5000 }],
    memos: [
      {
        id: 'memo1', memoNumber: 'M-010', brokerName: 'Vinamara', clientName: null, date: '2026-12-15', status: 'open',
        items: [{ emeraldId: 'em1', emeraldSnapshot: { color: '101', group: 'Zambian A' }, carats: 10, pieces: 5, returnedCarats: 2, soldCarats: 3, returnedPieces: 1, soldPieces: 1 }],
        saleHistory: [{ carats: 3, rate: 6000, date: '2026-12-18' }]
      }
    ],
    jewelStoneMemos: [
      { id: 'sm1', memoNumber: 'SM-001', manufacturerName: 'Karigar Works', date: '2026-12-10', status: 'open', items: [{ stoneId: 'st1', carats: 4, returnedCarats: 1, mountedCarats: 0, pieces: 10, type: 'Diamond' }] }
    ],
    sales: [],
    logs: [],
    stockLedger: []
  };
}

test('Directory: name normalization, placeholders & typo detection', async (t) => {
  await t.test('normalizeName collapses case/space/punctuation and drops placeholders', () => {
    assert.equal(ContactsService.normalizeName('  Vinamra   Jain. '), 'vinamra jain');
    assert.equal(ContactsService.normalizeName('vinamra '), ContactsService.normalizeName('Vinamra'));
    for (const p of ['—', '-', 'Direct Sale', 'N/A', '', null, undefined]) {
      assert.equal(ContactsService.normalizeName(p), '', `${p} should be treated as no name`);
    }
  });

  await t.test('isLikelySameName catches spacing & small typos but not short or different names', () => {
    assert.equal(ContactsService.isLikelySameName('Vinamra', 'Vinamara'), true);
    assert.equal(ContactsService.isLikelySameName('Sharma Jewellers', 'Sharma Jewelers'), true);
    assert.equal(ContactsService.isLikelySameName('Vinamra Jain', 'VinamraJain'), true);
    assert.equal(ContactsService.isLikelySameName('Ravi', 'Ravi'), true);
    assert.equal(ContactsService.isLikelySameName('Ravi', 'Rani'), false, 'Short names must not fuzzy-match');
    assert.equal(ContactsService.isLikelySameName('Anand Mehra', 'Sharma Jewellers'), false);
  });
});

test('Directory: discovering names, seeding contacts & statements across all suites', async (t) => {
  await t.test('collectRecordNames merges spelling variants and records roles from every suite', () => {
    const names = ContactsService.collectRecordNames(makeDb());
    const vin = names.get('vinamra');
    assert.ok(vin, 'Vinamra should be discovered');
    assert.equal(vin.display, 'Vinamra', 'Most common / properly cased spelling wins');
    assert.ok(vin.roles.has('broker'));
    assert.ok(names.get('karigar works').roles.has('manufacturer'));
    assert.ok(names.get('sharma jewellers').roles.has('client'));
    assert.equal(names.has(''), false, 'Placeholders like "—" and "Direct Sale" are never contacts');
  });

  await t.test('buildSeedContacts creates one contact per person with aliases for variant spellings', () => {
    const db = makeDb();
    const seeds = ContactsService.buildSeedContacts(db);
    const vin = seeds.find(c => c.name === 'Vinamra');
    assert.ok(vin);
    assert.ok(vin.aliases.includes('vinamra'), 'Lower-case variant kept as alias');
    assert.ok(vin.roles.includes('broker'));
    assert.ok(seeds.every(c => c.id.startsWith('contact_')));
    db.contacts = seeds;
    assert.equal(ContactsService.getUnlinkedNames(db).length, 0, 'After import, nothing is left unlinked');
  });

  await t.test('getContactActivity totals jewelry goods on memo, emerald carats, stone carats and sales', () => {
    const db = makeDb();
    db.contacts = ContactsService.buildSeedContacts(db);
    const now = '2026-12-21T00:00:00';

    const vin = db.contacts.find(c => c.name === 'Vinamra');
    const vinAct = ContactsService.getContactActivity(db, vin, { now, overdueDays: 7, memoCore: SharedServices.MemoCore });
    assert.equal(vinAct.summary.openMemoCount, 1, 'Only JM-001 is open with Vinamra (M-010 is "Vinamara" until merged)');
    assert.equal(vinAct.summary.openValue, 150000, 'Only the OPEN line counts (returned line excluded)');
    assert.equal(vinAct.summary.overdueMemoCount, 1, 'JM-001 is 20 days old > 7 day threshold');
    assert.equal(vinAct.summary.salesValue, 220000);
    assert.equal(vinAct.summary.salesCount, 1);

    const karigar = db.contacts.find(c => c.name === 'Karigar Works');
    const kAct = ContactsService.getContactActivity(db, karigar, { now, overdueDays: 7, memoCore: SharedServices.MemoCore });
    assert.equal(kAct.summary.openCarats, 3, 'Stone memo: 4 issued − 1 returned');
    assert.deepEqual(kAct.rolesSeen, ['manufacturer']);

    const vinamara = db.contacts.find(c => c.name === 'Vinamara');
    const eAct = ContactsService.getContactActivity(db, vinamara, { now, overdueDays: 7, memoCore: SharedServices.MemoCore });
    assert.equal(eAct.summary.openCarats, 5, 'Emerald memo: 10 − 2 returned − 3 sold');
    assert.equal(eAct.summary.openValue, 25000, '5 cts × ₹5,000/ct');
    assert.equal(eAct.summary.salesValue, 18000, 'Sale history: 3 cts × ₹6,000');
    assert.equal(eAct.summary.overdueMemoCount, 0, '6 days open is not overdue');
  });
});

test('Directory: duplicate detection, rename planning & merge', async (t) => {
  await t.test('findDuplicateGroups flags Vinamra vs Vinamara and respects dismissed pairs', () => {
    const db = makeDb();
    db.contacts = ContactsService.buildSeedContacts(db);
    const groups = ContactsService.findDuplicateGroups(db);
    const vinGroup = groups.find(g => g.members.some(m => m.display === 'Vinamra'));
    assert.ok(vinGroup, 'Vinamra / Vinamara should be grouped');
    assert.ok(vinGroup.members.some(m => m.display === 'Vinamara'));
    assert.ok(!groups.some(g => g.members.some(m => m.display === 'Anand Mehra')), 'Unrelated names are not grouped');

    const dismissed = [ContactsService._pairKey('vinamra', 'vinamara')];
    assert.equal(ContactsService.findDuplicateGroups(db, dismissed).length, 0, '"Not the same" hides the group');
  });

  await t.test('planRename rewrites top-level and nested line-item names, skipping exact matches and placeholders', () => {
    const db = makeDb();
    const plan = ContactsService.planRename(db, ['vinamra', 'Vinamara'], 'Vinamra');
    const touched = plan.map(p => `${p.collectionKey}:${p.record.id}`).sort();
    assert.deepEqual(touched, ['items:item_1001', 'jewelryMemos:jm1', 'memos:memo1'].sort());
    const jm1 = plan.find(p => p.record.id === 'jm1');
    assert.ok(jm1.changes.some(c => c.path === 'brokerName'));
    assert.ok(jm1.changes.some(c => c.path === 'items[0].issuedBroker'), 'Nested memo line names are included');
    assert.equal(db.jewelryMemos[0].brokerName, 'vinamra ', 'planRename must not mutate');

    const changed = ContactsService.applyRenamePlanInMemory(plan, 'Vinamra');
    assert.ok(changed >= 4);
    assert.equal(db.jewelryMemos[0].brokerName, 'Vinamra');
    assert.equal(db.jewelryMemos[0].items[0].issuedBroker, 'Vinamra');
    assert.equal(db.memos[0].brokerName, 'Vinamra');
    assert.equal(db.items[0].issuedBroker, 'Vinamra');
    assert.equal(db.jewelrySales[1].brokerName, '—', 'Placeholders untouched');
  });

  await t.test('buildMerge keeps the first contact id, unions roles/details/aliases, and removes the rest', () => {
    const db = makeDb();
    db.contacts = ContactsService.buildSeedContacts(db);
    const a = db.contacts.find(c => c.name === 'Vinamra');
    const b = db.contacts.find(c => c.name === 'Vinamara');
    b.phone = '+91 98290 00000';
    b.city = 'Jaipur';
    const group = ContactsService.findDuplicateGroups(db).find(g => g.members.some(m => m.contactId === a.id));
    const merge = ContactsService.buildMerge(db, group.members, 'Vinamra');
    assert.equal(merge.primary.name, 'Vinamra');
    assert.ok([a.id, b.id].includes(merge.primary.id));
    assert.equal(merge.removeIds.length, 1);
    assert.equal(merge.primary.phone, '+91 98290 00000', 'Details carried over from the merged contact');
    assert.ok(merge.primary.aliases.includes('Vinamara'));
    assert.ok(merge.primary.roles.includes('broker'));

    // After merging + rename, the combined statement covers both memos
    const plan = ContactsService.planRename(db, merge.renameFrom, 'Vinamra');
    ContactsService.applyRenamePlanInMemory(plan, 'Vinamra');
    db.contacts = [merge.primary];
    const act = ContactsService.getContactActivity(db, merge.primary, { now: '2026-12-21T00:00:00', overdueDays: 7, memoCore: SharedServices.MemoCore });
    assert.equal(act.summary.openMemoCount, 2, 'JM-001 + M-010 now under one person');
    assert.equal(act.summary.openValue, 175000);
  });

  await t.test('suggestExisting offers the known spelling for a new typo, but not for exact or brand-new names', () => {
    const db = makeDb();
    db.contacts = [ContactsService.createContact({ name: 'Sharma Jewellers', roles: ['client'] })];
    assert.equal(ContactsService.suggestExisting(db, 'Sharma Jewelers'), 'Sharma Jewellers');
    assert.equal(ContactsService.suggestExisting(db, 'sharma jewellers'), null, 'Exact (case-insensitive) match needs no hint');
    assert.equal(ContactsService.suggestExisting(db, 'Completely New Buyer'), null);
  });
});

test('Directory: storage, cloud sync, navigation & privacy wiring', async (t) => {
  await t.test('DBManager registers contacts collection and getter', () => {
    const ctx = { window: {}, console, setTimeout, clearTimeout };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(dbMgrJs, ctx);
    const res = ctx.DBManager._resolveCollectionNames('contacts');
    assert.equal(res.dbKey, 'contacts');
    assert.ok(res.firestoreCol.endsWith('_contacts'));
    assert.ok(Array.isArray(ctx.DBManager.getDefaultStructure().contacts));
    ctx.DBManager.database.contacts = [{ id: 'c1', name: 'A' }, { id: '', name: 'bad' }, null];
    assert.equal(ctx.DBManager.getContacts().length, 1);
  });

  await t.test('CloudSync syncs and watches the contacts collection', () => {
    assert.ok(cloudSyncJs.includes("{ name: `${prefix}_contacts`, key: 'contacts', idKey: 'id' }"), 'Contacts included in full/delta sync');
    assert.ok(cloudSyncJs.includes('`${prefix}_contacts`'), 'Contacts included in change-detection list');
  });

  await t.test('Directory tab is admin-only and hidden from Showroom Mode', () => {
    assert.equal(SharedServices.TAB_REGISTRY.isAdminTab('tab-directory'), true);
    assert.ok(appJs.includes("'tab-directory',\n    'tab-settings'"), 'App.ADMIN_TABS includes Directory');
    assert.ok(html.includes('data-target="tab-directory"'), 'Sidebar entry exists');
    assert.ok(html.includes('data-action="tab-directory"'), 'Mobile menu entry exists');
    assert.ok(/class="nav-item admin-tab-item" data-target="tab-directory"/.test(html), 'Sidebar entry is admin-only');
    assert.ok(appJs.includes("case 'tab-directory':"), 'Tab renders on switch');
    assert.ok(appJs.includes('ContactsController.init()'), 'Controller initialised at startup');
    assert.ok(html.indexOf('js/contacts.js') > html.indexOf('js/shared-services.js'), 'contacts.js loads after shared services');
  });

  await t.test('Directory markup has the modals, table and accessible labels', () => {
    for (const id of ['tab-directory', 'directory-list-tbody', 'modal-contact-edit', 'modal-contact-statement', 'modal-contact-merge', 'btn-save-contact', 'btn-contact-statement-pdf', 'directory-search-input']) {
      assert.ok(html.includes(`id="${id}"`), `${id} present`);
    }
    assert.ok(html.includes('aria-label="Search directory"'));
  });
});

// -------------------------------------------------------------------------
// Controller smoke tests with a minimal stub DOM (no jsdom dependency)
// -------------------------------------------------------------------------
function createStubDom() {
  const byId = new Map();
  const makeEl = (id = '', tag = 'div') => {
    const classes = new Set();
    const listeners = {};
    const qsCache = new Map();
    const el = {
      id, tagName: tag.toUpperCase(), value: '', checked: false, textContent: '', innerHTML: '', dataset: {}, style: {}, children: [],
      attributes: {},
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        toggle: (c, force) => { const on = force === undefined ? !classes.has(c) : !!force; on ? classes.add(c) : classes.delete(c); return on; },
        contains: (c) => classes.has(c)
      },
      setAttribute(k, v) { this.attributes[k] = v; },
      getAttribute(k) { return this.attributes[k]; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      dispatchEvent(evt) { (listeners[evt.type] || []).forEach(fn => fn(evt)); },
      click() { (listeners.click || []).forEach(fn => fn({ target: el, stopPropagation() {} })); },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...kids) { this.children = kids; this.innerHTML = ''; },
      querySelector(sel) { if (!qsCache.has(sel)) qsCache.set(sel, makeEl('', 'div')); return qsCache.get(sel); },
      querySelectorAll() { return []; },
      insertAdjacentElement(_pos, node) { this._adjacent = node; },
      remove() {},
      focus() {},
      closest() { return null; },
      nextElementSibling: null
    };
    return el;
  };
  const document = {
    body: makeEl('body'),
    getElementById(id) { if (!byId.has(id)) byId.set(id, makeEl(id)); return byId.get(id); },
    createElement: (tag) => makeEl('', tag),
    createDocumentFragment: () => makeEl('', 'fragment'),
    querySelectorAll: () => []
  };
  return { document, byId };
}

test('Directory controller: render, statement, import & merge run end-to-end without errors', async () => {
  const { document, byId } = createStubDom();
  const db = makeDb();
  const toasts = [];
  const saved = [];
  const deleted = [];
  const ctx = {
    console, setTimeout: (fn) => fn(), clearTimeout() {}, Event: function (type) { this.type = type; },
    document,
    DBManager: {
      database: db,
      getSettings: () => db.settings,
      saveSettings: async (s) => { db.settings = s; },
      saveItem: async (col, rec) => {
        saved.push(`${col}:${rec.id}`);
        const key = { contacts: 'contacts', jewelryMemos: 'jewelryMemos', memos: 'memos', items: 'items', jewelrySales: 'jewelrySales', jewelStoneMemos: 'jewelStoneMemos' }[col];
        const arr = db[key];
        const i = arr.findIndex(r => r.id === rec.id);
        if (i >= 0) arr[i] = rec; else arr.push(rec);
      },
      deleteItem: async (col, id) => { deleted.push(`${col}:${id}`); db[col] = db[col].filter(r => r.id !== id); },
      saveVault: async () => {},
      addLog: () => {}
    },
    UI: {
      escapeHtml: (s) => String(s).replace(/</g, '&lt;'),
      showToast: (m, err) => toasts.push({ m, err }),
      openModal: () => {}, closeModal: () => {},
      confirm: async () => true,
      debounce: (fn) => fn
    },
    App: { refreshAllDisplays() {} }
  };
  ctx.window = ctx;
  ctx.MemoCore = SharedServices.MemoCore;
  vm.createContext(ctx);
  vm.runInContext(read('renderer/js/contacts.js'), ctx);
  const C = ctx.ContactsController;

  // Empty directory → empty state offers import
  C.render();
  assert.equal(byId.get('directory-empty-state').classList.contains('hidden'), false);
  assert.match(byId.get('directory-empty-desc').textContent, /already used in your memos and sales/);

  await C.importUnlinkedNames();
  assert.ok(db.contacts.length >= 5, 'Contacts seeded from records');
  assert.ok(saved.every(s => s.startsWith('contacts:')), 'Import only writes contacts (records untouched)');

  C.render();
  assert.equal(byId.get('directory-empty-state').classList.contains('hidden'), true);
  assert.equal(byId.get('directory-list-tbody').children[0].children.length, db.contacts.length, 'One row per contact');
  assert.equal(byId.get('metric-directory-count').textContent, String(db.contacts.length));
  assert.equal(byId.get('directory-banners').children.length, 1, 'Duplicate banner shown (Vinamra / Vinamara)');

  // Statement renders HTML with goods + sales
  const vin = db.contacts.find(c => c.name === 'Vinamra');
  C.openStatement(vin.id);
  const stmt = byId.get('contact-statement-body').innerHTML;
  assert.match(stmt, /JM-001/);
  assert.match(stmt, /JS-0001/);
  assert.match(stmt, /Goods currently out on memo/);

  // Merge via controller rewrites records and leaves one contact
  const group = ContactsService.findDuplicateGroups(db).find(g => g.members.some(m => m.contactId === vin.id));
  saved.length = 0;
  await C.applyMerge(group, 'Vinamra');
  assert.equal(db.memos[0].brokerName, 'Vinamra', 'Emerald memo renamed');
  assert.equal(db.jewelryMemos[0].brokerName, 'Vinamra', 'Jewelry memo spelling tidied');
  assert.ok(saved.includes('memos:memo1') && saved.includes('jewelryMemos:jm1'), 'Renamed records pushed through saveItem (cloud sync)');
  assert.equal(deleted.length, 1, 'Duplicate contact removed');
  assert.equal(db.contacts.filter(c => ContactsService.normalizeName(c.name).startsWith('vinam')).length, 1);

  // Dismissing a group persists to settings
  db.contacts.push(ContactsService.createContact({ name: 'Sharma Jewelers' }));
  const g2 = ContactsService.findDuplicateGroups(db).find(g => g.members.some(m => m.display === 'Sharma Jewelers'));
  assert.ok(g2);
  await C.dismissGroup(g2);
  assert.ok(db.settings.contactsDismissedDuplicates.length >= 1);
  assert.equal(ContactsService.findDuplicateGroups(db, db.settings.contactsDismissedDuplicates).some(g => g.members.some(m => m.display === 'Sharma Jewelers')), false);

  assert.equal(toasts.filter(t => t.err).length, 0, 'No error toasts');
});
