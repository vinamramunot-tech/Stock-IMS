const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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

function resetCloudSync() {
  mockStorage.clear();
  CloudSync.stopRealtimeListener();
  CloudSync.init({
    projectId: 'your-firebase-project',
    apiKey: 'AIzaSyTestKey',
    databaseId: '(default)',
    collectionPrefix: 'jewel_catalog',
    realtimeStreamEnabled: false,
    fastWatchEnabled: false
  });
  CloudSync.lastSyncTime = null;
  CloudSync.syncInProgress = false;
  CloudSync._syncPending = false;
  CloudSync._syncPendingForceFull = false;
  CloudSync._syncPendingReconcileMemos = false;
  CloudSync._queuedSyncOptions = {};
  CloudSync._collectionSyncTimes = {};
  CloudSync._lastSeenSyncStateAt = null;
}

test('Real-Time Fast-Watch, Pagination, Partial-Failure & iOS Sync Resilience Suite', async (t) => {
  t.beforeEach(() => {
    resetCloudSync();
  });

  await t.test('1. Fast-Watch Watermark: publishSyncSignal & checkSyncSignal pull ONLY changed collections in ~1 request', async () => {
    const origFetch = CloudSync._fetchWithTimeout;
    const origQuery = CloudSync.queryUpdatedDocuments;
    const origGet = CloudSync.getDocument;
    const origBatch = CloudSync.batchWrite;

    const patchedUrls = [];
    const queriedCols = [];

    CloudSync._fetchWithTimeout = async (url, options = {}) => {
      if (options.method === 'PATCH' && url.includes('/jewel_catalog_meta/sync_state')) {
        patchedUrls.push({ url, body: JSON.parse(options.body) });
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if ((options.method || 'GET') === 'GET' && url.includes('/jewel_catalog_meta/sync_state')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            fields: {
              lastMutationAt: { stringValue: '2026-12-19T13:05:00.000Z' },
              deviceId: { stringValue: 'dev_desktop_mac' },
              col_jewel_catalog_items: { stringValue: '2026-12-19T13:05:00.000Z' }
            }
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    CloudSync.getDocument = async () => null;
    CloudSync.batchWrite = async () => ({ success: true, count: 0 });
    CloudSync.queryUpdatedDocuments = async (col) => {
      queriedCols.push(col);
      if (col === 'jewel_catalog_items') {
        return [{
          id: 'item_fast_1',
          sku: 'NL-FAST',
          name: 'Updated on Desktop',
          status: 'In Stock',
          updatedAt: '2026-12-19T13:05:00.000Z'
        }];
      }
      return [];
    };

    const prevWindow = global.window;
    const localDb = {
      settings: {},
      items: [{ id: 'item_fast_1', sku: 'NL-FAST', name: 'Old Name', status: 'In Stock', updatedAt: '2026-12-19T12:00:00.000Z' }],
      emeralds: [],
      stones: [],
      memos: [],
      jewelryMemos: [],
      jewelStoneMemos: [],
      jewelrySales: [],
      sales: [],
      stockLedger: []
    };

    global.window = {
      DBManager: {
        database: localDb,
        _isBooting: false,
        healJewelrySales: () => {},
        resequenceJewelrySno: () => {},
        _rebuildIndexes: () => {},
        scheduleVaultFlush: () => {}
      },
      dispatchEvent: () => {}
    };

    try {
      // Device A publishes lightweight signal with updateMask
      CloudSync.presence.deviceId = 'dev_desktop_mac';
      const published = await CloudSync.publishSyncSignal(['jewel_catalog_items']);
      assert.equal(published, true);
      assert.equal(patchedUrls.length, 1);
      assert.ok(patchedUrls[0].url.includes('updateMask.fieldPaths=col_jewel_catalog_items'), 'Uses field mask to merge per-collection timestamps safely');

      // Device B (iPhone) checks sync signal
      CloudSync.presence.deviceId = 'dev_iphone_15';
      CloudSync.lastSyncTime = '2026-12-19T13:00:00.000Z';
      CloudSync._lastSeenSyncStateAt = '2026-12-19T13:00:00.000Z';

      const watchRes = await CloudSync.checkSyncSignal();
      assert.equal(watchRes.changed, true, 'Detected remote mutation via sync_state');
      assert.deepEqual(watchRes.targetCollections, ['jewel_catalog_items']);
      assert.equal(localDb.items[0].name, 'Updated on Desktop', 'iPhone received update immediately');

      // Untouched heavy collections (emeralds, jewelryMemos, etc.) were NOT queried
      assert.ok(queriedCols.includes('jewel_catalog_items'), 'Targeted items collection queried');
      assert.ok(!queriedCols.includes('jewel_catalog_emeralds'), 'Untouched emeralds collection skipped');
      assert.ok(!queriedCols.includes('jewel_catalog_jewelry_memos'), 'Untouched memos collection skipped');

      // Repeat check with unchanged sync_state does nothing
      queriedCols.length = 0;
      const secondCheck = await CloudSync.checkSyncSignal();
      assert.equal(secondCheck.changed, false, 'Unchanged watermark triggers zero collection queries');
      assert.equal(queriedCols.length, 0);
    } finally {
      CloudSync._fetchWithTimeout = origFetch;
      CloudSync.queryUpdatedDocuments = origQuery;
      CloudSync.getDocument = origGet;
      CloudSync.batchWrite = origBatch;
      if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    }
  });

  await t.test('2. Partial sync failure NEVER advances global lastSyncTime or failed collection cursor', async () => {
    const origList = CloudSync.listDocuments;
    const origGet = CloudSync.getDocument;
    const origBatch = CloudSync.batchWrite;
    const origQueueSync = CloudSync.queueSync;

    let retryScheduledDelay = null;
    CloudSync.queueSync = (delay) => { retryScheduledDelay = delay; };
    CloudSync.getDocument = async () => null;
    CloudSync.batchWrite = async () => ({ success: true, count: 0 });
    CloudSync.listDocuments = async (col) => {
      if (col === 'jewel_catalog_items') {
        throw new Error('The operation was aborted');
      }
      if (col === 'jewel_catalog_stones') {
        return [{ id: 'st_1', type: 'Diamond', weight: 1.25, updatedAt: '2026-12-19T13:10:00.000Z' }];
      }
      return [];
    };

    try {
      const initialSyncTime = '2026-12-19T12:00:00.000Z';
      CloudSync.lastSyncTime = initialSyncTime;

      const localDb = {
        settings: {},
        items: [],
        emeralds: [],
        stones: [],
        memos: [],
        jewelryMemos: [],
        jewelStoneMemos: [],
        jewelrySales: [],
        sales: [],
        stockLedger: []
      };

      const res = await CloudSync.syncAll(localDb, { forceFull: true });
      assert.equal(res.success, false, 'Partial sync must NOT report full success');
      assert.equal(res.partial, true, 'Flags partial sync cleanly');
      assert.deepEqual(res.failedCollections, ['jewel_catalog_items']);
      assert.equal(res.updated, true, 'Successful collections still applied updates');
      assert.equal(localDb.stones.length, 1, 'Successful stones collection merged into local DB');
      assert.equal(CloudSync.lastSyncTime, initialSyncTime, 'Global lastSyncTime MUST NOT advance when items failed');
      assert.equal(CloudSync.getCollectionSyncTime('jewel_catalog_items'), initialSyncTime, 'Failed collection retains old cursor');
      assert.notEqual(CloudSync.getCollectionSyncTime('jewel_catalog_stones'), initialSyncTime, 'Succeeded collection advances its own cursor');
      assert.ok(retryScheduledDelay && retryScheduledDelay <= 5000, 'Schedules quick automatic retry');
    } finally {
      CloudSync.listDocuments = origList;
      CloudSync.getDocument = origGet;
      CloudSync.batchWrite = origBatch;
      CloudSync.queueSync = origQueueSync;
    }
  });

  await t.test('3. Delta query timeout preserves cursor and does NOT escalate into 20MB full listDocuments download', async () => {
    const origQuery = CloudSync.queryUpdatedDocuments;
    const origList = CloudSync.listDocuments;
    const origGet = CloudSync.getDocument;
    const origBatch = CloudSync.batchWrite;
    const origQueueSync = CloudSync.queueSync;

    const listCalls = [];
    CloudSync.queueSync = () => {};
    CloudSync.getDocument = async () => null;
    CloudSync.batchWrite = async () => ({ success: true, count: 0 });
    CloudSync.listDocuments = async (col) => {
      listCalls.push(col);
      return [];
    };

    try {
      CloudSync.lastSyncTime = '2026-12-19T12:00:00.000Z';
      const localDb = {
        settings: {}, items: [], emeralds: [], stones: [], memos: [],
        jewelryMemos: [], jewelStoneMemos: [], jewelrySales: [], sales: [], stockLedger: []
      };

      // Case A: Transient AbortError / timeout -> MUST NOT fall back to listDocuments
      CloudSync.queryUpdatedDocuments = async (col) => {
        if (col === 'jewel_catalog_items') {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        return [];
      };

      const timeoutRes = await CloudSync.syncAll(localDb);
      assert.equal(timeoutRes.partial, true);
      assert.ok(!listCalls.includes('jewel_catalog_items'), 'Timeout MUST NOT trigger 20MB listDocuments fallback');

      // Case B: HTTP 400 (query rejected) -> SHOULD fall back to paginated listDocuments
      listCalls.length = 0;
      CloudSync.queryUpdatedDocuments = async (col) => {
        if (col === 'jewel_catalog_items') {
          throw new Error('Firestore delta runQuery failed (400)');
        }
        return [];
      };

      const badQueryRes = await CloudSync.syncAll(localDb);
      assert.equal(badQueryRes.success, true);
      assert.ok(listCalls.includes('jewel_catalog_items'), 'HTTP 400 falls back to paginated listDocuments');
    } finally {
      CloudSync.queryUpdatedDocuments = origQuery;
      CloudSync.listDocuments = origList;
      CloudSync.getDocument = origGet;
      CloudSync.batchWrite = origBatch;
      CloudSync.queueSync = origQueueSync;
    }
  });

  await t.test('4. Smart Pagination & Generous Timeout: image-heavy collections use pageSize=15 and 35s timeout', async () => {
    const origFetch = CloudSync._fetchWithTimeout;
    const captured = [];

    CloudSync._fetchWithTimeout = async (url, options = {}) => {
      captured.push({ url, timeoutMs: options.timeoutMs });
      return { ok: true, status: 200, json: async () => ({ documents: [] }) };
    };

    try {
      await CloudSync.listDocuments('jewel_catalog_items');
      await CloudSync.listDocuments('jewel_catalog_emeralds');
      await CloudSync.listDocuments('jewel_catalog_stones');

      assert.ok(captured[0].url.includes('pageSize=15'), 'Items uses small pageSize=15 for mobile resilience');
      assert.equal(captured[0].timeoutMs, 35000, 'Items uses 35s timeout');
      assert.ok(captured[1].url.includes('pageSize=15'), 'Emeralds uses small pageSize=15');
      assert.ok(captured[2].url.includes('pageSize=100'), 'Lightweight stones uses pageSize=100');
    } finally {
      CloudSync._fetchWithTimeout = origFetch;
    }
  });

  await t.test('5. REST :listen stream stops spamming reconnects on unsupported 404/400 status', async () => {
    const origFetch = CloudSync._fetchWithTimeout;
    let listenCalls = 0;

    CloudSync._fetchWithTimeout = async (url) => {
      if (url.includes(':listen')) {
        listenCalls++;
        return { ok: false, status: 404, text: async () => 'Not Found' };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    try {
      CloudSync.config.realtimeStreamEnabled = true;
      await CloudSync.startRealtimeListener();
      assert.equal(CloudSync.realtime.streamUnsupported, true, 'Marks REST :listen unsupported on 404');
      assert.equal(CloudSync.realtime.reconnectTimeout, null, 'Does not schedule infinite failing reconnect loop');

      // Second call should be a no-op
      await CloudSync.startRealtimeListener();
      assert.equal(listenCalls, 1, 'Did not retry unsupported :listen endpoint');
    } finally {
      CloudSync._fetchWithTimeout = origFetch;
      CloudSync.stopRealtimeListener();
    }
  });

  await t.test('6. DBManager.healVaultData strips duplicate inline base64 photos from memos & sales snapshots while keeping catalog photos', () => {
    const base64Img = 'data:image/jpeg;base64,' + 'Z'.repeat(5000);
    const httpsImg = 'https://firebasestorage.googleapis.com/v0/b/your-firebase-project/o/ring.jpg?alt=media';

    const db = {
      settings: {},
      items: [{ id: 'it_1', sku: 'RG-1', name: 'Gold Ring', image: base64Img, status: 'Issued' }],
      jewelryMemos: [{
        id: 'jm_1',
        memoNumber: 'JM-001',
        personName: 'Client A',
        status: 'open',
        items: [
          { itemId: 'it_1', sku: 'RG-1', name: 'Gold Ring', image: base64Img, status: 'open' },
          { itemId: 'it_2', sku: 'RG-2', name: 'Ruby Ring', image: httpsImg, status: 'open' }
        ]
      }],
      jewelrySales: [{
        id: 'jsale_1',
        itemId: 'it_sold',
        sku: 'RG-3',
        name: 'Sold Ring',
        itemSnapshot: { sku: 'RG-3', image: base64Img }
      }],
      emeralds: [],
      stones: [],
      memos: [],
      jewelStoneMemos: [],
      logs: [],
      stockLedger: []
    };

    DBManager.healVaultData(db);

    assert.equal(db.items[0].image, base64Img, 'Catalog item photo MUST remain untouched');
    assert.equal(db.jewelryMemos[0].items[0].image, null, 'Duplicate base64 photo stripped from jewelry memo');
    assert.equal(db.jewelryMemos[0].items[1].image, httpsImg, 'Lightweight HTTPS URL preserved in memo');
    assert.equal(db.jewelrySales[0].itemSnapshot.image, null, 'Duplicate base64 photo stripped from sale snapshot');
  });

  await t.test('7. UI Sync buttons & iOS Capacitor hooks enforce fast delta-first sync, lock state, and non-blocking writes', () => {
    const startupJs = fs.readFileSync(path.join(__dirname, '../renderer/js/startup.js'), 'utf8');
    const cloudSyncJs = fs.readFileSync(path.join(__dirname, '../renderer/js/cloud-sync.js'), 'utf8');
    const tauriShimJs = fs.readFileSync(path.join(__dirname, '../renderer/js/tauri-shim.js'), 'utf8');

    // Mobile & popover sync buttons disable while syncing and check syncInProgress
    assert.match(startupJs, /btnMobileSync\.disabled\s*=\s*true/, 'Mobile sync button disables while syncing');
    assert.match(startupJs, /CloudSync\.syncInProgress/, 'Sync buttons guard against overlapping syncs');
    assert.match(startupJs, /reconcileMemos:\s*true/, 'Manual sync defaults to fast delta + memo reconciliation');
    assert.match(startupJs, /res\s*&&\s*res\.partial/, 'Manual sync surfaces partial sync status accurately');

    // Capacitor native appStateChange resume listener wired in CloudSync
    assert.match(cloudSyncJs, /addListener\('appStateChange'/, 'CloudSync listens to native iOS Capacitor appStateChange');

    // iOS Capacitor writeVault defers/throttles heavy Filesystem.writeFile mirror off the hot path
    assert.match(tauriShimJs, /MIRROR_THROTTLE_MS/, 'iOS Capacitor writeVault throttles encrypted Filesystem mirror');
  });

  await t.test('8. Dynamic CloudSync.saveConfig resets cursors on project/prefix change & memo controllers honor custom prefix', () => {
    CloudSync.lastSyncTime = '2026-12-19T12:00:00.000Z';
    CloudSync.setCollectionSyncTime('jewel_catalog_items', '2026-12-19T12:00:00.000Z');

    let configEventFired = false;
    const prevWindow = global.window;
    global.window = {
      dispatchEvent: (evt) => {
        if (evt && evt.type === 'jv:cloud-config-changed') configEventFired = true;
      }
    };

    try {
      CloudSync.saveConfig({
        projectId: 'my-live-store-prod',
        apiKey: 'AIzaSyLiveTest',
        collectionPrefix: 'custom_store'
      });

      assert.equal(CloudSync.lastSyncTime, null, 'Switching project/prefix resets global lastSyncTime for clean initial pull');
      assert.deepEqual(CloudSync._collectionSyncTimes, {}, 'Switching project/prefix clears per-collection sync cursors');
      assert.equal(configEventFired, true, 'Dispatches jv:cloud-config-changed to refresh UI labels live');

      const jmJs = fs.readFileSync(path.join(__dirname, '../renderer/js/jewelry-memo.js'), 'utf8');
      const memoJs = fs.readFileSync(path.join(__dirname, '../renderer/js/memo.js'), 'utf8');
      const jsmJs = fs.readFileSync(path.join(__dirname, '../renderer/js/jewel-stone-memo.js'), 'utf8');
      const settingsJs = fs.readFileSync(path.join(__dirname, '../renderer/js/settings.js'), 'utf8');

      assert.doesNotMatch(jmJs, /listDocuments\(['"]jewel_catalog_jewelry_memos['"]\)/, 'jewelry-memo.js uses dynamic collectionPrefix');
      assert.doesNotMatch(memoJs, /const col = ['"]jewel_catalog_emerald_memos['"]/, 'memo.js uses dynamic collectionPrefix');
      assert.doesNotMatch(jsmJs, /const col = ['"]jewel_catalog_jewel_stone_memos['"]/, 'jewel-stone-memo.js uses dynamic collectionPrefix');
      assert.match(settingsJs, /refreshCloudProjectDisplay/, 'settings.js refreshes project ID labels live after saving config');

      // Stale placeholder saved in localStorage auto-migrates to live mava-gems-ios config
      mockStorage.set('jv_cloud_sync_config', JSON.stringify({
        enabled: true,
        projectId: 'your-firebase-project',
        apiKey: '',
        storageBucket: 'your-firebase-project.firebasestorage.app',
        collectionPrefix: 'jewel_catalog'
      }));
      CloudSync.loadConfig();
      assert.equal(CloudSync.config.projectId, 'mava-gems-ios', 'Placeholder projectId auto-migrates to mava-gems-ios');
      assert.equal(CloudSync.config.collectionPrefix, 'mava_catalog', 'Placeholder prefix auto-migrates to mava_catalog');
      assert.ok(CloudSync.config.apiKey.startsWith('AIzaSy'), 'Restores live Firebase API key when saved key was blank');
    } finally {
      CloudSync.stopRealtimeListener();
      if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    }
  });
});
