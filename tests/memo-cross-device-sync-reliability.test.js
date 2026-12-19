const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Mock localStorage for Node environment
const mockStorage = new Map();
global.localStorage = {
  getItem: (key) => (mockStorage.has(key) ? mockStorage.get(key) : null),
  setItem: (key, val) => mockStorage.set(key, String(val)),
  removeItem: (key) => mockStorage.delete(key),
  clear: () => mockStorage.clear()
};

const CloudSync = require(path.join(__dirname, '../renderer/js/cloud-sync.js'));
const DBManager = require(path.join(__dirname, '../renderer/js/db-manager.js'));
const Calc = require(path.join(__dirname, '../renderer/js/calc.js'));

function resetCloudSync() {
  mockStorage.clear();
  CloudSync.init({
    projectId: 'your-firebase-project',
    apiKey: 'AIzaSyTestKey',
    databaseId: '(default)',
    collectionPrefix: 'jewel_catalog',
    realtimeStreamEnabled: false
  });
  CloudSync.lastSyncTime = null;
  CloudSync.syncInProgress = false;
  CloudSync._syncPending = false;
  CloudSync._syncPendingForceFull = false;
  CloudSync._syncPendingReconcileMemos = false;
  CloudSync._queuedSyncOptions = {};
}

test('Cross-Device Memo Sync Reliability Suite (Desktop -> Firestore -> iOS)', async (t) => {
  t.beforeEach(() => {
    resetCloudSync();
  });

  await t.test('1. Base64 images embedded in memo/sale docs are stripped before Firestore writes & offline queue (preventing >1 MiB 400 errors)', async () => {
    const hugeBase64 = 'data:image/jpeg;base64,' + 'A'.repeat(300000); // ~300 KB per piece
    const httpsUrl = 'https://firebasestorage.googleapis.com/v0/b/your-firebase-project/o/pic.jpg?alt=media';

    const oversizedMemo = {
      id: 'jewelry_memo_big_1',
      memoNumber: 'JM-501',
      personName: 'VIP Client',
      status: 'open',
      updatedAt: '2026-12-15T04:00:00.000Z',
      items: [
        { itemId: 'it_1', sku: 'NL-1', name: 'Necklace 1', image: hugeBase64, status: 'open', sellingPrice: 100000 },
        { itemId: 'it_2', sku: 'NL-2', name: 'Necklace 2', image: hugeBase64, status: 'open', sellingPrice: 200000 },
        { itemId: 'it_3', sku: 'NL-3', name: 'Necklace 3', image: hugeBase64, status: 'open', sellingPrice: 300000 },
        { itemId: 'it_4', sku: 'NL-4', name: 'Necklace 4', image: httpsUrl, status: 'open', sellingPrice: 400000 }
      ]
    };

    // Catalog items themselves must NOT have their primary image stripped
    const catalogItem = { id: 'it_1', sku: 'NL-1', name: 'Necklace 1', image: hugeBase64 };
    const sanitizedItem = CloudSync._sanitizeDocForFirestore('jewel_catalog_items', catalogItem);
    assert.equal(sanitizedItem.image, hugeBase64, 'Catalog item photo must remain intact');

    // Capture wire payload in setDocument
    let sentBodyStr = null;
    const origFetch = CloudSync._fetchWithTimeout;
    CloudSync._fetchWithTimeout = async (url, options = {}) => {
      if (options.method === 'PATCH' && url.includes('jewel_catalog_jewelry_memos')) {
        sentBodyStr = options.body;
        return {
          ok: true,
          status: 200,
          json: async () => ({ updateTime: '2026-12-15T04:00:01Z', fields: {} })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    try {
      await CloudSync.setDocument('jewel_catalog_jewelry_memos', oversizedMemo.id, oversizedMemo);
      assert.ok(sentBodyStr, 'PATCH payload was sent');
      assert.ok(sentBodyStr.length < 10000, `Expected sanitized memo payload < 10KB, got ${sentBodyStr.length} bytes`);
      assert.ok(!sentBodyStr.includes('data:image/jpeg;base64,'), 'Base64 blob stripped on the wire');
      assert.ok(sentBodyStr.includes(httpsUrl), 'Lightweight HTTPS image URL preserved');

      // Offline enqueueMutation must also strip base64 blobs so localStorage never hits quota
      CloudSync.enqueueMutation('jewel_catalog_jewelry_memos', oversizedMemo.id, oversizedMemo, 'set');
      const queuedRaw = mockStorage.get(CloudSync.STORAGE_KEY_QUEUE);
      assert.ok(queuedRaw.length < 5000, 'Offline queue entry stays compact (<5KB)');
      assert.ok(!queuedRaw.includes('data:image/jpeg;base64,'), 'No base64 blob persisted in offline queue');
    } finally {
      CloudSync._fetchWithTimeout = origFetch;
    }
  });

  await t.test('2. batchWrite isolates HTTP 400 errors per-document so one bad doc never poisons valid memos in the batch', async () => {
    const individualWrites = [];
    const origFetch = CloudSync._fetchWithTimeout;
    CloudSync._fetchWithTimeout = async (url, options = {}) => {
      if (url.includes(':batchWrite')) {
        return { ok: false, status: 400, text: async () => 'INVALID_ARGUMENT: one doc invalid' };
      }
      if (options.method === 'PATCH') {
        individualWrites.push(url);
        if (url.includes('bad_doc')) {
          return { ok: false, status: 400, text: async () => 'INVALID_ARGUMENT' };
        }
        return { ok: true, status: 200, json: async () => ({ updateTime: '2026-12-15T04:05:00Z', fields: {} }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    try {
      const res = await CloudSync.batchWrite([
        { collection: 'jewel_catalog_items', id: 'bad_doc', op: 'set', data: { id: 'bad_doc', name: 'Bad' } },
        { collection: 'jewel_catalog_jewelry_memos', id: 'good_memo_1', op: 'set', data: { id: 'good_memo_1', memoNumber: 'JM-10', personName: 'Client' } }
      ]);
      assert.equal(res.success, true);
      assert.equal(CloudSync._batchWriteForbidden, false, 'HTTP 400 must not permanently disable batchWrite');
      assert.ok(individualWrites.some(u => u.includes('jewel_catalog_jewelry_memos/good_memo_1')), 'Valid memo was still committed individually');
    } finally {
      CloudSync._fetchWithTimeout = origFetch;
    }
  });

  await t.test('3. JewelryMemoController strips base64 photos, pushes memo BEFORE catalog items, and awaits Firestore commit', async () => {
    const pushOrder = [];
    const hugeBase64 = 'data:image/jpeg;base64,' + 'B'.repeat(250000);

    const elements = new Map();
    const makeEl = (id = '') => ({
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      style: {},
      classList: { add() {}, remove() {}, contains() { return false; } },
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      appendChild() {}
    });
    const getEl = (id) => {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    };

    getEl('jewelry-memo-person-name').value = 'Mehta Jewellers';
    getEl('jewelry-memo-broker-name').value = 'Ramesh';
    getEl('jewelry-memo-date').value = '2026-12-15';
    getEl('jewelry-memo-notes').value = 'Priority showcase';

    const db = {
      settings: { goldRate24kt: { ratePerGram: 8000 } },
      items: [
        {
          id: 'item_ring_1',
          sku: 'RG-101',
          name: 'Emerald Solitaire Ring',
          category: 'Rings',
          status: 'In Stock',
          karat: 18,
          grossWeight: 8.5,
          wastage: 15,
          profitPercentage: 40,
          image: hugeBase64,
          metals: [],
          stones: []
        }
      ],
      jewelryMemos: [],
      jewelrySales: [],
      logs: []
    };

    const DBManagerStub = {
      database: db,
      getItems: () => db.items,
      getJewelryMemos: () => db.jewelryMemos,
      getSettings: () => db.settings,
      saveSettings: () => {},
      addLog: () => {},
      saveVault: async () => true,
      async saveItem(col, rec, opts = {}) {
        const key = col.includes('memo') ? 'jewelryMemos' : 'items';
        const idx = db[key].findIndex(x => x.id === rec.id);
        if (idx >= 0) db[key][idx] = rec; else db[key].push(rec);
        // Simulate async Firestore write latency so ordering is tested faithfully
        await new Promise(r => setTimeout(r, 10));
        pushOrder.push({ col, id: rec.id, awaitCloud: Boolean(opts.awaitCloud), rec });
        return true;
      }
    };

    const context = {
      console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise,
      parseFloat, parseInt, isNaN, isFinite, setTimeout, clearTimeout,
      document: {
        getElementById: getEl,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => makeEl()
      },
      Calc,
      DBManager: DBManagerStub,
      CloudSync: { isEnabled: () => false },
      UI: { closeModal() {}, showToast() {}, escapeHtml: s => String(s || '') },
      App: { refreshAllDisplays() {} }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../renderer/js/jewelry-memo.js'), 'utf8'),
      context,
      { filename: 'jewelry-memo.js' }
    );

    const JMC = context.JewelryMemoController;
    JMC.selectedItems = [{ ...db.items[0], _memoSellingPrice: 125000 }];
    await JMC.handleSaveMemo();

    assert.equal(pushOrder.length, 2, 'Both memo and issued item were pushed');
    assert.equal(pushOrder[0].col, 'jewel_catalog_jewelry_memos', 'Memo MUST be pushed to Firestore BEFORE catalog item');
    assert.equal(pushOrder[0].awaitCloud, true, 'Memo save MUST await cloud commit');
    assert.equal(pushOrder[1].col, 'jewel_catalog_items', 'Catalog item pushed AFTER memo commit');
    assert.equal(pushOrder[0].rec.items[0].image, null, 'Base64 image stripped from memo item on creation');
    assert.equal(db.items[0].image, hugeBase64, 'Original catalog item retains its photo intact');
  });

  await t.test('4. reconcileMemos performs full reconciliation on lightweight memos while keeping heavy catalogs on fast delta sync, and catches stranded unsynced local memos', async () => {
    const listedCols = [];
    const deltaQueriedCols = [];
    const uploadedOps = [];

    const origList = CloudSync.listDocuments;
    const origQuery = CloudSync.queryUpdatedDocuments;
    const origBatch = CloudSync.batchWrite;
    const origGet = CloudSync.getDocument;

    const nowMs = Date.now();
    const oneHourAgoIso = new Date(nowMs - 3600000).toISOString();
    const yesterdayIso = new Date(nowMs - 86400000).toISOString();

    CloudSync.getDocument = async () => null;
    CloudSync.listDocuments = async (col) => {
      listedCols.push(col);
      if (col === 'jewel_catalog_jewelry_memos') {
        // Remote memo with an OLD updatedAt that would have been missed by delta query!
        return [
          {
            id: 'jm_remote_old',
            memoNumber: 'JM-077',
            personName: 'Remote Client',
            status: 'open',
            updatedAt: yesterdayIso
          }
        ];
      }
      return [];
    };
    CloudSync.queryUpdatedDocuments = async (col) => {
      deltaQueriedCols.push(col);
      return [];
    };
    CloudSync.batchWrite = async (ops) => {
      uploadedOps.push(...ops);
      return { success: true, count: ops.length };
    };

    try {
      // Device synced 1 hour ago — remote memo from yesterday would be missed by plain delta sync
      CloudSync.lastSyncTime = oneHourAgoIso;

      const localDb = {
        settings: {},
        items: [{ id: 'item_1', sku: 'NL-1', name: 'Piece 1', updatedAt: yesterdayIso }],
        emeralds: [],
        stones: [],
        // Unsynced local emerald memo with stale updatedAt (predates lastSyncTime)
        memos: [
          {
            id: 'memo_stranded_local',
            memoNumber: 'M-042',
            brokerName: 'Local Broker',
            status: 'open',
            updatedAt: yesterdayIso
          }
        ],
        jewelryMemos: [],
        jewelStoneMemos: [],
        jewelrySales: [],
        sales: [],
        stockLedger: []
      };

      const res = await CloudSync.syncAll(localDb, { reconcileMemos: true });
      assert.equal(res.success, true);
      assert.equal(res.updated, true);

      // Heavy catalog collections stayed on fast delta sync
      assert.ok(deltaQueriedCols.includes('jewel_catalog_items'), 'Items stayed on fast delta query');
      assert.ok(deltaQueriedCols.includes('jewel_catalog_emeralds'), 'Emeralds stayed on fast delta query');
      assert.ok(deltaQueriedCols.includes('jewel_catalog_stones'), 'Stones stayed on fast delta query');

      // All 3 lightweight memo collections ran full reconciliation
      assert.ok(listedCols.includes('jewel_catalog_jewelry_memos'), 'Jewelry memos reconciled fully');
      assert.ok(listedCols.includes('jewel_catalog_emerald_memos'), 'Emerald memos reconciled fully');
      assert.ok(listedCols.includes('jewel_catalog_jewel_stone_memos'), 'Jewel stone memos reconciled fully');

      // Missed remote memo from yesterday was recovered into iOS DB
      assert.ok(localDb.jewelryMemos.some(m => m.id === 'jm_remote_old'), 'Remote memo recovered regardless of old updatedAt');

      // Stranded local memo was uploaded with bumped updatedAt so other devices' delta sync sees it immediately
      const strandedUpload = uploadedOps.find(op => op.id === 'memo_stranded_local');
      assert.ok(strandedUpload, 'Stranded local memo uploaded');
      assert.ok(
        new Date(strandedUpload.data.updatedAt).getTime() > new Date(oneHourAgoIso).getTime(),
        'Bumped updatedAt on stranded memo so iOS delta queries immediately pick it up'
      );
    } finally {
      CloudSync.listDocuments = origList;
      CloudSync.queryUpdatedDocuments = origQuery;
      CloudSync.batchWrite = origBatch;
      CloudSync.getDocument = origGet;
    }
  });

  await t.test('5. forceFull: true is preserved when manual sync is triggered while another sync is in progress', async () => {
    let queuedOpts = null;
    const origQueueSync = CloudSync.queueSync;
    CloudSync.queueSync = (_delay, opts) => {
      queuedOpts = opts;
    };

    try {
      CloudSync.syncInProgress = true;
      const res = await CloudSync.syncAll({ items: [] }, { forceFull: true });
      assert.equal(res.success, false);
      assert.equal(CloudSync._syncPending, true);
      assert.equal(CloudSync._syncPendingForceFull, true);

      // Simulate active sync finishing by running syncAll's finally behavior via a real non-overlapping call
      CloudSync.syncInProgress = false;
      const origGet = CloudSync.getDocument;
      const origQuery = CloudSync.queryUpdatedDocuments;
      const origList = CloudSync.listDocuments;
      CloudSync.getDocument = async () => null;
      CloudSync.queryUpdatedDocuments = async () => [];
      CloudSync.listDocuments = async () => [];
      CloudSync.lastSyncTime = '2026-12-15T09:00:00.000Z';

      try {
        await CloudSync.syncAll({
          items: [], emeralds: [], stones: [], memos: [], jewelryMemos: [],
          jewelStoneMemos: [], jewelrySales: [], sales: [], stockLedger: []
        });
      } finally {
        CloudSync.getDocument = origGet;
        CloudSync.queryUpdatedDocuments = origQuery;
        CloudSync.listDocuments = origList;
      }

      assert.equal(queuedOpts?.forceFull, true, 'Deferred follow-up sync preserved forceFull: true');
    } finally {
      CloudSync.queueSync = origQueueSync;
    }
  });

  await t.test('6. :listen real-time race guard prevents reverting newly Issued item to In Stock before its memo lands on iOS', () => {
    const localDb = {
      settings: {},
      items: [
        { id: 'item_race_1', sku: 'NL-99', name: 'Emerald Necklace', status: 'In Stock', updatedAt: '2026-12-15T08:00:00.000Z' }
      ],
      jewelryMemos: [],
      jewelrySales: []
    };

    let queuedArgs = null;
    const origQueueSync = CloudSync.queueSync;
    CloudSync.queueSync = (delay, opts) => {
      queuedArgs = { delay, opts };
    };

    const prevWindow = global.window;
    global.window = {
      DBManager: {
        database: localDb,
        _isBooting: false,
        _resolveCollectionNames: DBManager._resolveCollectionNames.bind(DBManager),
        healJewelrySales: DBManager.healJewelrySales.bind(DBManager),
        resequenceJewelrySno: () => {},
        _rebuildIndexes: () => {},
        scheduleVaultFlush: () => {}
      },
      dispatchEvent: () => {}
    };

    try {
      // Simulate :listen pushing an Issued item BEFORE iOS has downloaded its memo
      CloudSync.applyRemoteDocumentChange('jewel_catalog_items', 'item_race_1', {
        id: 'item_race_1',
        sku: 'NL-99',
        name: 'Emerald Necklace',
        status: 'Issued',
        activeMemoId: 'jewelry_memo_new_99',
        issuedMemoNumber: 'JM-099',
        issuedTo: 'Client X',
        updatedAt: '2026-12-15T09:10:00.000Z'
      }, false);

      assert.equal(localDb.items[0].status, 'Issued', 'Item status must NOT be prematurely reverted to In Stock');
      assert.ok(queuedArgs && queuedArgs.opts && queuedArgs.opts.reconcileMemos === true, 'Immediately queued reconcileMemos pull');
    } finally {
      CloudSync.queueSync = origQueueSync;
      if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    }
  });
});
