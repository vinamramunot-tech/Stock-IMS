/**
 * Cloud Synchronization Module for Jewel Vault (Option A: Firebase Cloud Firestore)
 * 
 * Provides real-time and background synchronization across desktop and mobile devices.
 * Guarantees zero data loss by treating local disk vaults as primary ground truth,
 * with non-blocking, bidirectional delta synchronization and safe merging.
 */

(function (global) {
  'use strict';

  // Default configuration derived from GoogleService-Info.plist
  const DEFAULT_CONFIG = {
    enabled: true,
    projectId: 'mava-gems-ios',
    apiKey: 'AIzaSyALEzdipzOrS4U0_wAj69UHTSIpIBAhvsc',
    storageBucket: 'mava-gems-ios.firebasestorage.app',
    databaseId: '(default)',
    collectionPrefix: 'mava_catalog',
    autoSyncIntervalMs: 15000, // 15 seconds fast active sync
    fastWatchIntervalMs: 3000, // 3 seconds ultra-lightweight (~200B) change-signal watch
    fastWatchEnabled: true,
    idleSyncIntervalMs: 60000, // 60 seconds when application is idle
    idleThresholdMs: 120000,   // 2 minutes inactivity considered idle
    fullReconIntervalCycles: 15, // Periodic full catalog check (cycles)
    realtimeStreamEnabled: true, // Phase 1: Real-time Firestore push streaming
    heavyCollectionPageSize: 15, // Small pages for image-heavy collections so mobile never times out
    lightCollectionPageSize: 100,
    timeoutMs: 15000,
    listTimeoutMs: 35000 // Generous timeout for paginated full/large delta pulls on mobile
  };

  const CloudSync = {
    config: { ...DEFAULT_CONFIG },
    status: 'idle', // 'idle' | 'syncing' | 'online' | 'offline' | 'error'
    lastSyncTime: null,
    lastSyncLatencyMs: null,
    lastError: null,
    syncInProgress: false,
    _syncPending: false,
    _syncPendingForceFull: false,
    _syncPendingReconcileMemos: false,
    _queuedSyncOptions: {},
    _syncTimeout: null,
    _fastWatchInterval: null,
    _fastWatchInFlight: false,
    _lastSeenSyncStateAt: null,
    _pendingSignalCollections: new Set(),
    _signalTimer: null,
    _collectionSyncTimes: {},
    _listeners: [],
    _syncedDocVersions: new Map(),
    _snapshotCache: null,
    _lastUserActivity: Date.now(),
    _lastSyncAttempt: Date.now(),
    STORAGE_KEY_QUEUE: 'jv_offline_sync_queue',
    STORAGE_KEY_TOMBSTONES: 'jv_offline_tombstones',
    STORAGE_KEY_SNAPSHOTS: 'jv_sync_snapshots',
    STORAGE_KEY_LAST_SYNC: 'jv_last_sync_timestamp',
    STORAGE_KEY_LAST_FULL_SYNC: 'jv_last_full_sync_timestamp',
    STORAGE_KEY_COL_SYNC: 'jv_collection_sync_timestamps',

    _isAppBooting() {
      return Boolean(typeof window !== 'undefined' && window.DBManager && window.DBManager._isBooting);
    },

    /**
     * Initialize CloudSync with stored settings and event bindings
     */
    init(customConfig = {}) {
      this._batchWriteForbidden = false;
      this._syncCount = 0;
      this._syncPending = false;
      this._syncPendingForceFull = false;
      this._syncPendingReconcileMemos = false;
      this._queuedSyncOptions = {};
      this._syncedDocVersions = new Map();
      this._snapshotCache = null;
      this._collectionSyncTimes = {};
      this._lastSeenSyncStateAt = null;
      this._pendingSignalCollections = new Set();
      if (this.realtime) {
        this.realtime.streamUnsupported = false;
      }
      if (this._signalTimer) {
        clearTimeout(this._signalTimer);
        this._signalTimer = null;
      }
      this._lastUserActivity = Date.now();
      this._lastSyncAttempt = Date.now();
      this.loadConfig();
      try {
        if (typeof localStorage !== 'undefined') {
          const savedLastSync = localStorage.getItem(this.STORAGE_KEY_LAST_SYNC);
          if (savedLastSync && !isNaN(new Date(savedLastSync).getTime())) {
            this.lastSyncTime = savedLastSync;
          }
          const savedLastFull = localStorage.getItem(this.STORAGE_KEY_LAST_FULL_SYNC);
          if (savedLastFull && !isNaN(new Date(savedLastFull).getTime())) {
            this.lastFullSyncTime = savedLastFull;
          }
          const savedColSync = localStorage.getItem(this.STORAGE_KEY_COL_SYNC);
          if (savedColSync) {
            const parsedCols = JSON.parse(savedColSync);
            if (parsedCols && typeof parsedCols === 'object' && !Array.isArray(parsedCols)) {
              this._collectionSyncTimes = parsedCols;
            }
          }
        }
      } catch (_) {}
      if (customConfig && typeof customConfig === 'object') {
        this.config = { ...this.config, ...customConfig };
      }
      if (this.presence && typeof this.presence.init === 'function') {
        this.presence.init();
      }
      this.updateStatus('idle', 'Cloud Sync initialized');
      this.setupAutoSync();
      if (this.config.realtimeStreamEnabled && typeof window !== 'undefined' &&
          this.config.projectId && this.config.projectId !== 'your-firebase-project') {
        this.startRealtimeListener().catch(() => {});
        if (this.config.fastWatchEnabled !== false) {
          this.startFastWatch();
        }
      }
    },

    getCollectionSyncTime(collectionName) {
      if (collectionName && this._collectionSyncTimes && this._collectionSyncTimes[collectionName]) {
        return this._collectionSyncTimes[collectionName];
      }
      return this.lastSyncTime || null;
    },

    setCollectionSyncTime(collectionName, timestampIso) {
      if (!collectionName || !timestampIso) return;
      if (!this._collectionSyncTimes || typeof this._collectionSyncTimes !== 'object') {
        this._collectionSyncTimes = {};
      }
      this._collectionSyncTimes[collectionName] = timestampIso;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(this.STORAGE_KEY_COL_SYNC, JSON.stringify(this._collectionSyncTimes));
        }
      } catch (_) {}
    },

    _isHeavyImageCollection(collectionName) {
      const col = String(collectionName || '');
      return col.endsWith('_items') || col.endsWith('_emeralds') || col.endsWith('_jewelry_memos');
    },

    /**
     * Debounced fire-and-forget notification into `{prefix}_meta/sync_state` (~200 bytes)
     * so sibling devices watching every 3s pull changed records almost instantaneously.
     */
    _scheduleSyncStateSignal(collectionName) {
      if (!collectionName || !this.isEnabled()) return;
      const prefix = this.config.collectionPrefix || 'jewel_catalog';
      if (collectionName === `${prefix}_presence` || collectionName === `${prefix}_meta`) return;
      if (typeof setTimeout === 'undefined') return;

      if (!this._pendingSignalCollections) this._pendingSignalCollections = new Set();
      this._pendingSignalCollections.add(String(collectionName));

      if (this._signalTimer) clearTimeout(this._signalTimer);
      this._signalTimer = setTimeout(() => {
        this._signalTimer = null;
        const cols = Array.from(this._pendingSignalCollections || []);
        this._pendingSignalCollections.clear();
        if (cols.length > 0 && this.isEnabled()) {
          this.publishSyncSignal(cols).catch(() => {});
        }
      }, 250);
      if (this._signalTimer && typeof this._signalTimer.unref === 'function') {
        this._signalTimer.unref();
      }
    },

    async publishSyncSignal(collectionsList = []) {
      if (!this.isEnabled()) return false;
      const prefix = this.config.collectionPrefix || 'jewel_catalog';
      const nowIso = new Date().toISOString();
      const deviceId = (this.presence && this.presence.deviceId) || 'unknown';

      const payload = {
        lastMutationAt: nowIso,
        deviceId,
        updatedAt: nowIso
      };
      const fieldPaths = ['lastMutationAt', 'deviceId', 'updatedAt'];

      const safeCols = Array.isArray(collectionsList) ? collectionsList : [collectionsList];
      for (const col of safeCols) {
        if (!col) continue;
        const fieldKey = `col_${String(col).replace(/[^a-zA-Z0-9_]/g, '_')}`;
        payload[fieldKey] = nowIso;
        fieldPaths.push(fieldKey);
      }

      const baseUrl = this.getBaseUrl();
      const params = [];
      if (this.config.apiKey) params.push(`key=${encodeURIComponent(this.config.apiKey)}`);
      for (const fp of fieldPaths) {
        params.push(`updateMask.fieldPaths=${encodeURIComponent(fp)}`);
      }
      const url = `${baseUrl}/${encodeURIComponent(`${prefix}_meta`)}/sync_state?${params.join('&')}`;

      try {
        const res = await this._fetchWithTimeout(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.objectToFirestoreDocument(payload)),
          timeoutMs: 6000,
          _noRetry: true
        });
        if (res && res.ok) {
          this._lastSeenSyncStateAt = nowIso;
          return true;
        }
      } catch (_) {}
      return false;
    },

    async checkSyncSignal() {
      if (!this.isEnabled() || this.syncInProgress || this._fastWatchInFlight || this._isAppBooting()) {
        return { changed: false };
      }
      if (typeof window === 'undefined' || !window.DBManager || !window.DBManager.database) {
        return { changed: false };
      }

      this._fastWatchInFlight = true;
      try {
        const prefix = this.config.collectionPrefix || 'jewel_catalog';
        const baseUrl = this.getBaseUrl();
        const apiKey = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
        const url = `${baseUrl}/${encodeURIComponent(`${prefix}_meta`)}/sync_state${apiKey}`;

        const res = await this._fetchWithTimeout(url, {
          method: 'GET',
          timeoutMs: 5000,
          _noRetry: true
        });
        if (!res || res.status === 404 || !res.ok) {
          return { changed: false };
        }

        const rawDoc = await res.json();
        const state = this.firestoreDocumentToObject(rawDoc);
        if (!state || !state.lastMutationAt) {
          return { changed: false };
        }

        const remoteMutationMs = new Date(state.lastMutationAt).getTime();
        if (!Number.isFinite(remoteMutationMs) || remoteMutationMs <= 0) {
          return { changed: false };
        }

        const lastSeenMs = this._lastSeenSyncStateAt ? new Date(this._lastSeenSyncStateAt).getTime() : 0;
        const globalSyncMs = this.lastSyncTime ? new Date(this.lastSyncTime).getTime() : 0;
        const myDeviceId = (this.presence && this.presence.deviceId) || null;

        // Ignore our own device's echo unless another collection is ahead
        if (remoteMutationMs <= lastSeenMs && lastSeenMs > 0) {
          return { changed: false };
        }

        // Identify specifically which collections changed since their local cursor
        const knownCols = [
          `${prefix}_items`,
          `${prefix}_emeralds`,
          `${prefix}_stones`,
          `${prefix}_emerald_memos`,
          `${prefix}_jewelry_memos`,
          `${prefix}_jewel_stone_memos`,
          `${prefix}_jewelry_sales`,
          `${prefix}_emerald_sales`,
          `${prefix}_stock_ledger`,
          `${prefix}_contacts`
        ];
        const changedCols = [];
        for (const colName of knownCols) {
          const fieldKey = `col_${colName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
          const colTs = state[fieldKey];
          if (!colTs) continue;
          const colRemoteMs = new Date(colTs).getTime();
          const colLocalCursor = this.getCollectionSyncTime(colName);
          const colLocalMs = colLocalCursor ? new Date(colLocalCursor).getTime() : 0;
          if (Number.isFinite(colRemoteMs) && colRemoteMs > colLocalMs) {
            changedCols.push(colName);
          }
        }

        const deletionTs = state[`col_${`${prefix}_deletions`.replace(/[^a-zA-Z0-9_]/g, '_')}`];
        const hasNewDeletion = Boolean(deletionTs && new Date(deletionTs).getTime() > Math.max(lastSeenMs, globalSyncMs));
        const settingsTs = state[`col_${`${prefix}_settings`.replace(/[^a-zA-Z0-9_]/g, '_')}`];
        const hasNewSettings = Boolean(settingsTs && new Date(settingsTs).getTime() > Math.max(lastSeenMs, globalSyncMs));

        const fromAnotherDevice = !myDeviceId || !state.deviceId || state.deviceId !== myDeviceId;
        const shouldSync = (fromAnotherDevice && remoteMutationMs > Math.max(lastSeenMs, globalSyncMs)) ||
          changedCols.length > 0 || hasNewDeletion || hasNewSettings;

        if (!shouldSync) {
          this._lastSeenSyncStateAt = state.lastMutationAt;
          return { changed: false };
        }

        this._lastSeenSyncStateAt = state.lastMutationAt;

        // Trigger immediate targeted delta pull (takes ~200-500ms instead of scanning all 9 collections)
        const syncOpts = { reason: 'fast-watch' };
        if (changedCols.length > 0 && !hasNewDeletion) {
          syncOpts.targetCollections = changedCols;
          syncOpts.includeSettings = hasNewSettings;
        }
        const syncRes = await this.syncAll(window.DBManager.database, syncOpts);
        return { changed: true, targetCollections: changedCols, syncRes };
      } catch (_) {
        return { changed: false };
      } finally {
        this._fastWatchInFlight = false;
      }
    },

    startFastWatch() {
      if (typeof setInterval === 'undefined') return;
      if (this._fastWatchInterval) clearInterval(this._fastWatchInterval);
      const intervalMs = Math.max(2000, (this.config && this.config.fastWatchIntervalMs) || 3000);
      this._fastWatchInterval = setInterval(() => {
        if (!this.isEnabled() || this.syncInProgress || this._isAppBooting()) return;
        if (this.isIdle()) return;
        this.checkSyncSignal().catch(() => {});
      }, intervalMs);
      if (this._fastWatchInterval && typeof this._fastWatchInterval.unref === 'function') {
        this._fastWatchInterval.unref();
      }
    },

    stopFastWatch() {
      if (this._fastWatchInterval) {
        clearInterval(this._fastWatchInterval);
        this._fastWatchInterval = null;
      }
    },

    /**
     * Load configuration overrides from local storage
     */
    loadConfig() {
      try {
        if (typeof localStorage !== 'undefined') {
          const saved = localStorage.getItem('jv_cloud_sync_config');
          if (saved) {
            const parsed = JSON.parse(saved);
            // Auto-migrate stale placeholder config so devices immediately connect to mava-gems-ios
            const isPlaceholder = !parsed || !parsed.projectId || parsed.projectId === 'your-firebase-project';
            if (isPlaceholder) {
              this.config = {
                ...DEFAULT_CONFIG,
                ...parsed,
                projectId: DEFAULT_CONFIG.projectId,
                apiKey: parsed && parsed.apiKey ? parsed.apiKey : DEFAULT_CONFIG.apiKey,
                storageBucket: DEFAULT_CONFIG.storageBucket,
                collectionPrefix: (!parsed || !parsed.collectionPrefix || parsed.collectionPrefix === 'jewel_catalog')
                  ? DEFAULT_CONFIG.collectionPrefix
                  : parsed.collectionPrefix
              };
              try { localStorage.setItem('jv_cloud_sync_config', JSON.stringify(this.config)); } catch (_) {}
            } else {
              this.config = {
                ...DEFAULT_CONFIG,
                ...parsed,
                apiKey: parsed.apiKey || DEFAULT_CONFIG.apiKey
              };
            }
          }
        }
      } catch (e) {
        console.warn('Failed to load cloud sync config:', e);
      }
    },

    /**
     * Persist configuration to local storage and live-reconfigure listeners/cursors
     */
    saveConfig(newConfig) {
      try {
        const prevProject = this.config && this.config.projectId;
        const prevPrefix = this.config && this.config.collectionPrefix;
        this.config = { ...this.config, ...newConfig };
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('jv_cloud_sync_config', JSON.stringify(this.config));
        }

        // If target Firebase project or collection prefix changed, reset sync cursors so
        // the new backend performs a clean reconciliation instead of reusing stale timestamps.
        const targetChanged = (this.config.projectId !== prevProject) || (this.config.collectionPrefix !== prevPrefix);
        if (targetChanged) {
          this.lastSyncTime = null;
          this.lastFullSyncTime = null;
          this._collectionSyncTimes = {};
          this._lastSeenSyncStateAt = null;
          this._syncedDocVersions = new Map();
          this._batchWriteForbidden = false;
          if (this.realtime) this.realtime.streamUnsupported = false;
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.removeItem(this.STORAGE_KEY_LAST_SYNC);
              localStorage.removeItem(this.STORAGE_KEY_LAST_FULL_SYNC);
              localStorage.removeItem(this.STORAGE_KEY_COL_SYNC);
            }
          } catch (_) {}
        }

        // Live-restart or stop real-time/fast-watch watchers when running in browser/app
        if (typeof window !== 'undefined') {
          this.stopRealtimeListener();
          if (this.isEnabled() && this.config.projectId && this.config.projectId !== 'your-firebase-project') {
            if (this.config.realtimeStreamEnabled) {
              this.startRealtimeListener().catch(() => {});
            }
            if (this.config.fastWatchEnabled !== false) {
              this.startFastWatch();
            }
          }
          if (typeof window.dispatchEvent === 'function') {
            try {
              window.dispatchEvent(new CustomEvent('jv:cloud-config-changed', {
                detail: { config: { ...this.config }, targetChanged }
              }));
            } catch (_) {}
          }
        }

        this.updateStatus('idle', 'Configuration updated');
      } catch (e) {
        console.warn('Failed to save cloud sync config:', e);
      }
    },

    isEnabled() {
      return Boolean(this.config && this.config.enabled);
    },

    /**
     * Register listeners for status updates
     */
    onStatusChange(fn) {
      if (typeof fn === 'function') {
        this._listeners.push(fn);
      }
    },

    updateStatus(status, message = null) {
      this.status = status;
      if (status === 'error' || status === 'offline') {
        this.lastError = message;
      } else if (status === 'online') {
        this.lastError = null;
      }
      const meta = {
        latencyMs: this.lastSyncLatencyMs,
        pendingQueueCount: this.getPendingQueueCount()
      };
      this._listeners.forEach(fn => {
        try { fn(this.status, message, this.lastSyncTime, meta); } catch (_) {}
      });
    },

    /**
     * Firestore REST API Base URL
     */
    getBaseUrl() {
      const { projectId, databaseId } = this.config;
      return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
    },

    /**
     * Convert standard JavaScript object/primitives to Firestore Value format
     */
    MAX_DOC_SIZE_BYTES: 1048576, // 1 MiB Firestore document limit

    /**
     * Strip duplicate inline base64 data URI images embedded inside memo/sale
     * documents before writing to Firestore or queuing in localStorage.
     * Memo & sale UI views resolve photos live from the catalog item via itemId/sku,
     * so omitting duplicate base64 blobs keeps memos tiny (<10 KB) and prevents
     * hitting Firestore's 1 MiB document size limit or localStorage quota.
     */
    _sanitizeDocForFirestore(collectionName, dataObj) {
      if (!dataObj || typeof dataObj !== 'object') return dataObj;
      const col = String(collectionName || '');
      const isMemoOrSale = col.endsWith('_jewelry_memos') ||
        col.endsWith('_emerald_memos') ||
        col.endsWith('_jewel_stone_memos') ||
        col.endsWith('_jewelry_sales');
      if (!isMemoOrSale) return dataObj;

      let cloned = null;
      if (Array.isArray(dataObj.items)) {
        let itemsModified = false;
        const cleanItems = dataObj.items.map(it => {
          if (it && typeof it === 'object' && typeof it.image === 'string' && it.image.startsWith('data:')) {
            itemsModified = true;
            return { ...it, image: null };
          }
          return it;
        });
        if (itemsModified) {
          cloned = { ...dataObj, items: cleanItems };
        }
      }

      if (dataObj.itemSnapshot && typeof dataObj.itemSnapshot === 'object' &&
          typeof dataObj.itemSnapshot.image === 'string' && dataObj.itemSnapshot.image.startsWith('data:')) {
        cloned = cloned || { ...dataObj };
        cloned.itemSnapshot = { ...dataObj.itemSnapshot, image: null };
      }

      return cloned || dataObj;
    },

    /**
     * Estimate UTF-8 byte size of an object when serialized
     */
    estimateDocSize(obj) {
      if (!obj) return 0;
      try {
        const jsonStr = JSON.stringify(obj);
        if (typeof Blob !== 'undefined') {
          return new Blob([jsonStr]).size;
        }
        if (typeof Buffer !== 'undefined') {
          return Buffer.byteLength(jsonStr, 'utf8');
        }
        return jsonStr.length;
      } catch (_) {
        return 0;
      }
    },

    /**
     * Convert standard JavaScript object/primitives to Firestore Value format
     * Includes cycle detection and maximum recursion depth safeguards.
     */
    toFirestoreValue(value, seen = new WeakSet(), depth = 0) {
      if (value === null || value === undefined) {
        return { nullValue: null };
      }
      if (typeof value === 'boolean') {
        return { booleanValue: value };
      }
      if (typeof value === 'number') {
        if (Number.isNaN(value) || !Number.isFinite(value)) {
          return { nullValue: null };
        }
        if (Number.isInteger(value)) {
          return { integerValue: String(value) };
        }
        return { doubleValue: value };
      }
      if (typeof value === 'string') {
        return { stringValue: value };
      }
      if (value instanceof Date) {
        return { timestampValue: value.toISOString() };
      }
      if (depth > 32) {
        return { stringValue: '[Max Depth Exceeded]' };
      }
      if (typeof value === 'object') {
        if (seen.has(value)) {
          return { stringValue: '[Circular]' };
        }
        seen.add(value);

        if (Array.isArray(value)) {
          return {
            arrayValue: {
              values: value.map(v => this.toFirestoreValue(v, seen, depth + 1))
            }
          };
        }

        const fields = {};
        for (const [k, v] of Object.entries(value)) {
          // Avoid undefined properties
          if (v !== undefined) {
            fields[k] = this.toFirestoreValue(v, seen, depth + 1);
          }
        }
        return { mapValue: { fields } };
      }
      return { stringValue: String(value) };
    },

    /**
     * Convert JavaScript object to Firestore Document format: { fields: { ... } }
     */
    objectToFirestoreDocument(obj) {
      const fields = {};
      const seen = new WeakSet();
      if (obj && typeof obj === 'object') {
        seen.add(obj);
        for (const [k, v] of Object.entries(obj)) {
          if (v !== undefined) {
            fields[k] = this.toFirestoreValue(v, seen, 1);
          }
        }
      }
      return { fields };
    },

    /**
     * Convert Firestore Value format back to standard JavaScript primitive/object
     */
    fromFirestoreValue(valueObj) {
      if (!valueObj || typeof valueObj !== 'object') return null;

      if ('nullValue' in valueObj) return null;
      if ('booleanValue' in valueObj) return Boolean(valueObj.booleanValue);
      if ('integerValue' in valueObj) return parseInt(valueObj.integerValue, 10);
      if ('doubleValue' in valueObj) return parseFloat(valueObj.doubleValue);
      if ('stringValue' in valueObj) return String(valueObj.stringValue);
      if ('timestampValue' in valueObj) return String(valueObj.timestampValue);
      if ('arrayValue' in valueObj) {
        const list = valueObj.arrayValue && Array.isArray(valueObj.arrayValue.values)
          ? valueObj.arrayValue.values
          : [];
        return list.map(v => this.fromFirestoreValue(v));
      }
      if ('mapValue' in valueObj) {
        const fields = (valueObj.mapValue && valueObj.mapValue.fields) || {};
        const result = {};
        for (const [k, v] of Object.entries(fields)) {
          result[k] = this.fromFirestoreValue(v);
        }
        return result;
      }
      return null;
    },

    /**
     * Convert Firestore Document back to standard JavaScript object
     */
    firestoreDocumentToObject(doc) {
      if (!doc || !doc.fields) return null;
      const result = {};
      for (const [k, v] of Object.entries(doc.fields)) {
        result[k] = this.fromFirestoreValue(v);
      }
      if (doc.updateTime) {
        result._serverUpdateTime = doc.updateTime;
      }
      return result;
    },

    /**
     * Track a successfully synced document version to avoid redundant delta re-uploads
     */
    recordSyncedDoc(collectionName, docId, localUpdatedAt, serverUpdateTime = null) {
      if (!this._syncedDocVersions) {
        this._syncedDocVersions = new Map();
      }
      // Bound cache to 5,000 entries
      if (this._syncedDocVersions.size > 5000) {
        const firstKey = this._syncedDocVersions.keys().next().value;
        this._syncedDocVersions.delete(firstKey);
      }
      const key = `${collectionName}__${docId}`;
      this._syncedDocVersions.set(key, {
        localUpdatedAt: localUpdatedAt || null,
        serverUpdateTime: serverUpdateTime || null,
        timestamp: Date.now()
      });
    },

    /**
     * Check if this exact version of a document has already been committed to Firestore
     */
    isAlreadySynced(collectionName, docId, localUpdatedAt) {
      if (!this._syncedDocVersions || !localUpdatedAt) return false;
      const key = `${collectionName}__${docId}`;
      const entry = this._syncedDocVersions.get(key);
      if (!entry) return false;
      return entry.localUpdatedAt === localUpdatedAt;
    },

    /**
     * Canonical, key-order-independent deep equality check ignoring transient sync metadata
     * (`_serverUpdateTime`) and `undefined` properties.
     */
    _deepEqualIgnoringMeta(a, b, depth = 0) {
      if (a === b) return true;
      if (Number.isNaN(a) && Number.isNaN(b)) return true;
      if (a === null || b === null || a === undefined || b === undefined) return false;
      if (typeof a !== typeof b) return false;
      if (typeof a !== 'object') return false;
      if (depth > 32) return true;

      if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b)) return false;
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (!this._deepEqualIgnoringMeta(a[i], b[i], depth + 1)) return false;
        }
        return true;
      }

      const keysA = Object.keys(a).filter(k => k !== '_serverUpdateTime' && a[k] !== undefined);
      const keysB = Object.keys(b).filter(k => k !== '_serverUpdateTime' && b[k] !== undefined);
      if (keysA.length !== keysB.length) return false;
      keysA.sort();
      keysB.sort();
      for (let i = 0; i < keysA.length; i++) {
        if (keysA[i] !== keysB[i]) return false;
        const k = keysA[i];
        if (!this._deepEqualIgnoringMeta(a[k], b[k], depth + 1)) return false;
      }
      return true;
    },

    /**
     * Compacts large base64 data URIs into lightweight deterministic hashes so snapshots
     * fit safely inside localStorage without exceeding quota.
     */
    _compactForSnapshot(val, depth = 0) {
      if (val === null || val === undefined) return val;
      if (typeof val === 'string') {
        if (val.length > 512 && val.startsWith('data:')) {
          return `[__b64_hash__:${val.length}:${val.slice(0, 48)}:${val.slice(-32)}]`;
        }
        return val;
      }
      if (typeof val !== 'object' || depth > 16) return val;
      if (Array.isArray(val)) {
        return val.map(v => this._compactForSnapshot(v, depth + 1));
      }
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (k === '_serverUpdateTime' || v === undefined) continue;
        out[k] = this._compactForSnapshot(v, depth + 1);
      }
      return out;
    },

    _snapshotFieldEquals(docVal, snapVal) {
      const normDoc = docVal === undefined ? undefined : this._compactForSnapshot(docVal);
      const normSnap = snapVal === undefined ? undefined : this._compactForSnapshot(snapVal);
      if (normDoc === undefined && normSnap === undefined) return true;
      return this._deepEqualIgnoringMeta(normDoc, normSnap);
    },

    _loadSnapshotMap() {
      if (this._snapshotCache && typeof this._snapshotCache === 'object') {
        return this._snapshotCache;
      }
      this._snapshotCache = {};
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(this.STORAGE_KEY_SNAPSHOTS);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              this._snapshotCache = parsed;
            }
          }
        }
      } catch (e) {
        this._snapshotCache = {};
      }
      return this._snapshotCache;
    },

    _persistSnapshotMap() {
      if (!this._snapshotCache || typeof localStorage === 'undefined') return;
      try {
        const keys = Object.keys(this._snapshotCache);
        // Bound snapshot map to 3,000 entries to keep localStorage fast and compact
        if (keys.length > 3000) {
          const toDrop = keys.slice(0, keys.length - 2500);
          for (const k of toDrop) delete this._snapshotCache[k];
        }
        localStorage.setItem(this.STORAGE_KEY_SNAPSHOTS, JSON.stringify(this._snapshotCache));
      } catch (quotaErr) {
        try {
          const keys = Object.keys(this._snapshotCache);
          const half = Math.ceil(keys.length / 2);
          for (let i = 0; i < half; i++) delete this._snapshotCache[keys[i]];
          localStorage.setItem(this.STORAGE_KEY_SNAPSHOTS, JSON.stringify(this._snapshotCache));
        } catch (_) {}
      }
    },

    saveDocSnapshot(docId, doc, collectionName = '') {
      if (!docId || !doc || typeof doc !== 'object') return;
      const map = this._loadSnapshotMap();
      const compacted = this._compactForSnapshot(doc);
      const idStr = String(docId);
      if (collectionName) {
        map[`${collectionName}__${idStr}`] = compacted;
      }
      map[`__any__${idStr}`] = compacted;
      this._persistSnapshotMap();
    },

    getDocSnapshot(docId, collectionName = '') {
      if (!docId) return null;
      const map = this._loadSnapshotMap();
      const idStr = String(docId);
      if (collectionName && map[`${collectionName}__${idStr}`]) {
        return map[`${collectionName}__${idStr}`];
      }
      return map[`__any__${idStr}`] || null;
    },

    removeDocSnapshot(docId, collectionName = '') {
      if (!docId) return;
      const map = this._loadSnapshotMap();
      const idStr = String(docId);
      let changed = false;
      if (collectionName && map[`${collectionName}__${idStr}`]) {
        delete map[`${collectionName}__${idStr}`];
        changed = true;
      }
      if (map[`__any__${idStr}`]) {
        delete map[`__any__${idStr}`];
        changed = true;
      }
      if (changed) this._persistSnapshotMap();
    },

    clearSnapshots() {
      this._snapshotCache = {};
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(this.STORAGE_KEY_SNAPSHOTS);
        }
      } catch (_) {}
    },

    /**
     * 3-way field-level merge using last-synced base snapshot.
     * Preserves concurrent disjoint field edits across devices (e.g. Device A edits price
     * while Device B issues on memo), resolving true same-field conflicts via LWW.
     */
    mergeDocumentWithSnapshot(localItem, remoteItem, baseSnapshot) {
      const localTime = new Date((localItem && (localItem.updatedAt || localItem.createdAt)) || 0).getTime();
      const remoteTime = new Date((remoteItem && (remoteItem.updatedAt || remoteItem.createdAt)) || 0).getTime();

      if (!baseSnapshot || typeof baseSnapshot !== 'object' || !localItem || !remoteItem) {
        return { mergedDoc: null, usedThreeWay: false, remoteNeedsUpdate: false };
      }

      const META_KEYS = new Set(['updatedAt', 'createdAt', '_serverUpdateTime']);
      const allKeys = new Set([
        ...Object.keys(baseSnapshot),
        ...Object.keys(localItem),
        ...Object.keys(remoteItem)
      ]);

      const localOnlyFields = [];
      const remoteOnlyFields = [];
      const sameFieldConflicts = [];

      for (const k of allKeys) {
        if (META_KEYS.has(k)) continue;
        const localChanged = !this._snapshotFieldEquals(localItem[k], baseSnapshot[k]);
        const remoteChanged = !this._snapshotFieldEquals(remoteItem[k], baseSnapshot[k]);

        if (localChanged && !remoteChanged) {
          localOnlyFields.push(k);
        } else if (!localChanged && remoteChanged) {
          remoteOnlyFields.push(k);
        } else if (localChanged && remoteChanged) {
          if (!this._deepEqualIgnoringMeta(localItem[k], remoteItem[k])) {
            sameFieldConflicts.push(k);
          }
        }
      }

      // Activate 3-way merge when local has unique field changes AND remote also diverged from base
      if (localOnlyFields.length > 0 && (remoteOnlyFields.length > 0 || sameFieldConflicts.length > 0)) {
        const mergedDoc = remoteTime >= localTime
          ? { ...localItem, ...remoteItem }
          : { ...remoteItem, ...localItem };

        for (const k of localOnlyFields) {
          if (localItem[k] === undefined) {
            delete mergedDoc[k];
          } else {
            mergedDoc[k] = localItem[k];
          }
        }
        for (const k of remoteOnlyFields) {
          if (remoteItem[k] === undefined) {
            delete mergedDoc[k];
          } else {
            mergedDoc[k] = remoteItem[k];
          }
        }
        for (const k of sameFieldConflicts) {
          const winner = remoteTime >= localTime ? remoteItem : localItem;
          if (winner[k] === undefined) {
            delete mergedDoc[k];
          } else {
            mergedDoc[k] = winner[k];
          }
        }

        const nextTs = Math.max(Date.now(), localTime + 1, remoteTime + 1);
        mergedDoc.updatedAt = new Date(nextTs).toISOString();
        if (remoteItem._serverUpdateTime) {
          mergedDoc._serverUpdateTime = remoteItem._serverUpdateTime;
        }

        return {
          mergedDoc,
          usedThreeWay: true,
          remoteNeedsUpdate: true
        };
      }

      return { mergedDoc: null, usedThreeWay: false, remoteNeedsUpdate: false };
    },

    /**
     * Record user interaction to reset idle backoff
     */
    recordActivity() {
      const wasIdle = this.isIdle();
      this._lastUserActivity = Date.now();
      if (wasIdle && this.isEnabled() && !this.syncInProgress) {
        this.queueSync(200);
      }
    },

    /**
     * Determine if application is currently idle
     */
    isIdle() {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return true;
      }
      const idleThreshold = (this.config && this.config.idleThresholdMs) || 120000;
      return (Date.now() - (this._lastUserActivity || 0)) > idleThreshold;
    },

    /**
     * Fetch document from Firestore REST API
     */
    async getDocument(collectionName, docId) {
      const baseUrl = this.getBaseUrl();
      const apiKey = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
      const url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${apiKey}`;

      const res = await this._fetchWithTimeout(url, { method: 'GET' });
      if (res.status === 404) return null;
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Firestore GET failed (${res.status}): ${errText}`);
      }
      const data = await res.json();
      return this.firestoreDocumentToObject(data);
    },

    /**
     * Document Resource Name in Firestore format
     */
    getDocumentPath(collectionName, docId) {
      const { projectId, databaseId } = this.config;
      return `projects/${projectId}/databases/${databaseId}/documents/${collectionName}/${docId}`;
    },

    /**
     * Atomic/Batched multi-document writes via Firestore REST documents:batchWrite.
     * Supports up to 500 writes per request (chunks automatically if > 500).
     */
    async batchWrite(operations = []) {
      if (!Array.isArray(operations) || operations.length === 0) {
        return { success: true, count: 0 };
      }

      // Helper for concurrent granular execution when batchWrite endpoint is forbidden on API key
      const executeChunkConcurrently = async (chunk) => {
        const CONCURRENCY = 6;
        let count = 0;
        for (let j = 0; j < chunk.length; j += CONCURRENCY) {
          const slice = chunk.slice(j, j + CONCURRENCY);
          await Promise.all(slice.map(async op => {
            if (op.op === 'delete') {
              await this.deleteDocument(op.collection, op.id);
            } else {
              await this.setDocument(op.collection, op.id, op.data);
            }
            count++;
          }));
        }
        return count;
      };

      if (this._batchWriteForbidden) {
        const count = await executeChunkConcurrently(operations);
        return { success: true, count };
      }

      const { projectId, databaseId, apiKey } = this.config;
      const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:batchWrite`;
      const apiKeyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
      const url = `${baseUrl}${apiKeyParam}`;

      const CHUNK_SIZE = 500;
      let totalCommitted = 0;

      for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const chunk = operations.slice(i, i + CHUNK_SIZE);
        const writes = chunk.map(op => {
          const docPath = this.getDocumentPath(op.collection, op.id);
          if (op.op === 'delete') {
            return { delete: docPath };
          }
          const safeData = this._sanitizeDocForFirestore(op.collection, op.data || {});
          const docPayload = this.objectToFirestoreDocument(safeData);
          return {
            update: {
              name: docPath,
              fields: docPayload.fields
            }
          };
        });

        const res = await this._fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ writes })
        });

        if (!res.ok) {
          if (res.status === 403) {
            // Client API key does not have IAM batchWrite permission.
            // Seamlessly fall back to concurrent granular document writes which ARE permitted by Firebase rules.
            this._batchWriteForbidden = true;
            const remainingOps = operations.slice(i);
            const fallbackCount = await executeChunkConcurrently(remainingOps);
            totalCommitted += fallbackCount;
            break;
          }
          if (res.status === 400) {
            // A single oversized or malformed document must not block valid memos/items in the same batch.
            // Isolate writes per-document for this chunk.
            const fallbackCount = await executeChunkConcurrently(chunk);
            totalCommitted += fallbackCount;
            continue;
          }
          const errText = await res.text();
          throw new Error(`Firestore batchWrite failed (${res.status}): ${errText}`);
        }

        const data = await res.json();
        totalCommitted += (data.writeResults ? data.writeResults.length : chunk.length);

        // Deduplication & 3-Way Merge Snapshots: Record all successfully batch-written items
        chunk.forEach((op, opIdx) => {
          if (!op) return;
          if (op.op === 'delete') {
            this.removeDocSnapshot(op.id, op.collection);
            this._scheduleSyncStateSignal(op.collection);
            this._scheduleSyncStateSignal(`${this.config.collectionPrefix || 'jewel_catalog'}_deletions`);
            return;
          }
          if (op.data) {
            if (op.data.updatedAt) {
              const serverTime = data.writeResults && data.writeResults[opIdx] ? data.writeResults[opIdx].updateTime : null;
              this.recordSyncedDoc(op.collection, op.id, op.data.updatedAt, serverTime);
            }
            this.saveDocSnapshot(op.id, op.data, op.collection);
          }
          this._scheduleSyncStateSignal(op.collection);
        });
      }

      return { success: true, count: totalCommitted };
    },

    /**
     * Persistent Offline Tombstones (survives app reload so offline deletes never resurrect)
     */
    getPendingTombstones() {
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(this.STORAGE_KEY_TOMBSTONES);
          if (raw) {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          }
        }
      } catch (e) {
        console.warn('Failed to read offline tombstones:', e);
      }
      return Array.isArray(this._pendingTombstones) ? [...this._pendingTombstones] : [];
    },

    savePendingTombstones(tombstones) {
      const clean = Array.isArray(tombstones) ? tombstones : [];
      this._pendingTombstones = [...clean];
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(this.STORAGE_KEY_TOMBSTONES, JSON.stringify(clean));
        }
      } catch (e) {
        console.warn('Failed to save offline tombstones:', e);
      }
    },

    enqueueTombstone(collection, docId) {
      if (!collection || !docId) return;
      const list = this.getPendingTombstones();
      const idStr = String(docId);
      const nowIso = new Date().toISOString();
      const idx = list.findIndex(t => t && t.collection === collection && String(t.docId) === idStr);
      const entry = { collection, docId: idStr, deletedAt: nowIso };
      if (idx >= 0) {
        list[idx] = entry;
      } else {
        list.push(entry);
      }
      this.savePendingTombstones(list);
    },

    removePendingTombstone(collection, docId) {
      if (!collection || !docId) return;
      const list = this.getPendingTombstones();
      if (list.length === 0) return;
      const idStr = String(docId);
      const next = list.filter(t => !(t && t.collection === collection && String(t.docId) === idStr));
      if (next.length !== list.length) {
        this.savePendingTombstones(next);
      }
    },

    async flushPendingTombstones() {
      const pending = this.getPendingTombstones();
      if (!pending || pending.length === 0) return { flushed: 0 };
      if (!this.isEnabled()) return { flushed: 0 };

      const remaining = [];
      let flushed = 0;
      for (const t of pending) {
        if (!t || !t.collection || !t.docId) continue;
        const ok = await this.recordRemoteDeletion(t.collection, t.docId, t.deletedAt);
        if (ok) {
          flushed++;
        } else {
          remaining.push(t);
        }
      }
      this.savePendingTombstones(remaining);
      return { flushed, remaining: remaining.length };
    },

    /**
     * Offline Queue methods for write-ahead resilience
     */
    getPendingQueue() {
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(this.STORAGE_KEY_QUEUE);
          if (raw) {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          }
        }
      } catch (e) {
        console.warn('Failed to read offline sync queue:', e);
      }
      return [];
    },

    savePendingQueue(queue) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(this.STORAGE_KEY_QUEUE, JSON.stringify(queue || []));
        }
      } catch (e) {
        console.warn('Failed to save offline sync queue:', e);
      }
      this.notifyQueueChanged();
    },

    enqueueMutation(collection, id, data = null, op = 'set') {
      const queue = this.getPendingQueue();
      const existingIdx = queue.findIndex(q => q.collection === collection && String(q.id) === String(id));
      const safeData = (op === 'delete' || !data) ? data : this._sanitizeDocForFirestore(collection, data);
      const entry = {
        collection,
        id: String(id),
        op,
        data: safeData,
        queuedAt: new Date().toISOString()
      };

      if (existingIdx >= 0) {
        queue[existingIdx] = entry;
      } else {
        queue.push(entry);
      }
      this.savePendingQueue(queue);

      if (op === 'delete') {
        this.enqueueTombstone(collection, id);
        this.removeDocSnapshot(id, collection);
      } else {
        this.removePendingTombstone(collection, id);
      }
    },

    getPendingQueueCount() {
      return this.getPendingQueue().length;
    },

    clearPendingQueue() {
      this.savePendingQueue([]);
    },

    notifyQueueChanged() {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
          window.dispatchEvent(new CustomEvent('jv:queue-changed', {
            detail: { count: this.getPendingQueueCount() }
          }));
        } catch (_) {}
      }
    },

    async drainPendingQueue() {
      const queue = this.getPendingQueue();
      if (!queue || queue.length === 0) return { drained: 0 };
      if (!this.isEnabled()) return { drained: 0, reason: 'Sync disabled' };

      try {
        const drainIso = new Date().toISOString();
        const ops = queue.map(q => {
          let payload = q.data;
          if (q.op !== 'delete' && payload && typeof payload === 'object') {
            const prevUpdatedAt = payload.updatedAt;
            payload = { ...payload, updatedAt: drainIso };
            // Keep matching in-memory local record timestamp aligned if untouched since queueing
            if (typeof window !== 'undefined' && window.DBManager && window.DBManager.database && typeof window.DBManager._resolveCollectionNames === 'function') {
              const { dbKey } = window.DBManager._resolveCollectionNames(q.collection);
              const list = dbKey ? window.DBManager.database[dbKey] : null;
              if (Array.isArray(list)) {
                const match = list.find(it => it && String(it.id) === String(q.id));
                if (match && (!prevUpdatedAt || match.updatedAt === prevUpdatedAt)) {
                  match.updatedAt = drainIso;
                }
              }
            }
          }
          return {
            collection: q.collection,
            id: q.id,
            op: q.op,
            data: payload
          };
        });

        await this.batchWrite(ops);
        this.clearPendingQueue();
        return { drained: ops.length, success: true };
      } catch (err) {
        console.warn('Offline queue drain deferred (network offline):', err.message);
        return { drained: 0, error: err.message };
      }
    },

    /**
     * Measure network round-trip latency to Firestore in milliseconds.
     */
    async measureLatency() {
      const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const baseUrl = this.getBaseUrl();
        const apiKeyParam = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
        const url = `${baseUrl}${apiKeyParam}`;
        const res = await this._fetchWithTimeout(url, { method: 'GET' });
        const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const ms = Math.round(endTime - startTime);
        this.lastSyncLatencyMs = ms;
        return { ok: res.ok, status: res.status, latencyMs: ms };
      } catch (err) {
        const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return { ok: false, error: err.message, latencyMs: Math.round(endTime - startTime) };
      }
    },

    /**
     * Save or Patch document in Firestore REST API (with offline queue fallback,
     * granular updateMask fieldPaths, optimistic concurrency preconditions, and auto-conflict retry)
     */
    async setDocument(collectionName, docId, dataObj, options = {}) {
      try {
        const baseUrl = this.getBaseUrl();
        const queryParams = [];

        if (this.config.apiKey) {
          queryParams.push(`key=${encodeURIComponent(this.config.apiKey)}`);
        }

        // Granular Field-Level Updates via updateMask.fieldPaths
        if (Array.isArray(options.fieldPaths) && options.fieldPaths.length > 0) {
          for (const fp of options.fieldPaths) {
            queryParams.push(`updateMask.fieldPaths=${encodeURIComponent(fp)}`);
          }
        }

        // Optimistic Concurrency Control (Preconditions)
        if (options.precondition) {
          if (options.precondition.updateTime) {
            queryParams.push(`currentDocument.updateTime=${encodeURIComponent(options.precondition.updateTime)}`);
          }
          if (options.precondition.exists !== undefined) {
            queryParams.push(`currentDocument.exists=${Boolean(options.precondition.exists)}`);
          }
        }

        const queryString = queryParams.length > 0 ? `?${queryParams.join('&')}` : '';
        const url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${queryString}`;

        if (dataObj && typeof dataObj === 'object' && !dataObj.updatedAt) {
          dataObj.updatedAt = new Date().toISOString();
        }

        // Prepare payload: filter by fieldPaths if specified & strip duplicate inline base64 blobs from memo/sale docs
        let payloadSource = this._sanitizeDocForFirestore(collectionName, dataObj);
        if (Array.isArray(options.fieldPaths) && options.fieldPaths.length > 0) {
          const filtered = {};
          for (const fp of options.fieldPaths) {
            if (payloadSource && payloadSource[fp] !== undefined) {
              filtered[fp] = payloadSource[fp];
            }
          }
          payloadSource = filtered;
        }

        const docPayload = this.objectToFirestoreDocument(payloadSource);
        const res = await this._fetchWithTimeout(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(docPayload)
        });

        // Handle Optimistic Concurrency Conflict (412 Precondition Failed)
        if (res.status === 412 && options.retryOnConflict !== false) {
          console.warn(`Firestore 412 Precondition Failed for ${collectionName}/${docId}. Resolving conflict...`);
          try {
            const remoteDoc = await this.getDocument(collectionName, docId);
            if (remoteDoc) {
              // Use 3-way snapshot merge if base snapshot exists, otherwise overlay local onto remote
              const baseSnap = this.getDocSnapshot(docId, collectionName);
              const threeWay = baseSnap ? this.mergeDocumentWithSnapshot(dataObj, remoteDoc, baseSnap) : null;
              const mergedData = (threeWay && threeWay.usedThreeWay && threeWay.mergedDoc)
                ? threeWay.mergedDoc
                : { ...remoteDoc, ...dataObj };
              mergedData.updatedAt = new Date().toISOString();
              const newPrecondition = remoteDoc._serverUpdateTime ? { updateTime: remoteDoc._serverUpdateTime } : null;
              return await this.setDocument(collectionName, docId, mergedData, {
                ...options,
                precondition: newPrecondition,
                retryOnConflict: false
              });
            } else {
              // Remote document was removed or missing, retry without updateTime
              return await this.setDocument(collectionName, docId, dataObj, {
                ...options,
                precondition: null,
                retryOnConflict: false
              });
            }
          } catch (retryErr) {
            console.warn(`Conflict auto-retry for ${collectionName}/${docId} failed:`, retryErr.message);
          }
        }

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Firestore PATCH failed (${res.status}): ${errText}`);
        }
        const data = await res.json();
        // Remove any old deletion record in the background
        this.removePendingTombstone(collectionName, docId);
        this.removeRemoteDeletion(collectionName, docId).catch(() => {});
        const converted = this.firestoreDocumentToObject(data);

        // Server Timestamp & UpdateTime Preservation
        if (data && data.updateTime) {
          if (converted && typeof converted === 'object') {
            converted._serverUpdateTime = data.updateTime;
          }
          if (dataObj && typeof dataObj === 'object') {
            dataObj._serverUpdateTime = data.updateTime;
          }
        }

        // Deduplication & 3-Way Merge Snapshot: Record this document version as synced
        this.recordSyncedDoc(collectionName, docId, dataObj.updatedAt, data && data.updateTime);
        if (!Array.isArray(options.fieldPaths) || options.fieldPaths.length === 0) {
          this.saveDocSnapshot(docId, converted || dataObj, collectionName);
        }

        // Notify sibling devices via debounced ~200B watermark so they pull within seconds
        const prefix = this.config.collectionPrefix || 'jewel_catalog';
        if (collectionName === `${prefix}_meta` && docId === 'settings') {
          this._scheduleSyncStateSignal(`${prefix}_settings`);
        } else {
          this._scheduleSyncStateSignal(collectionName);
        }

        return converted || dataObj;
      } catch (err) {
        console.warn(`setDocument ${collectionName}/${docId} offline fallback:`, err.message);
        this.enqueueMutation(collectionName, docId, dataObj, 'set');
        const isAuthErr = /\(401\)/.test(err.message || '');
        this.updateStatus(
          isAuthErr ? 'error' : 'offline',
          isAuthErr ? 'Authentication error (401): Mutation queued locally' : 'Offline: Mutation queued for cloud sync'
        );
        return dataObj;
      }
    },

    /**
     * List all documents in a collection from Firestore REST API.
     * Uses smaller page sizes for image-heavy collections and generous timeout
     * so mobile devices never time out downloading large base64 payloads in one shot.
     */
    async listDocuments(collectionName, pageSize = null) {
      const baseUrl = this.getBaseUrl();
      const apiKeyParam = this.config.apiKey ? `&key=${encodeURIComponent(this.config.apiKey)}` : '';
      const effectivePageSize = (typeof pageSize === 'number' && pageSize > 0)
        ? pageSize
        : (this._isHeavyImageCollection(collectionName)
          ? (this.config.heavyCollectionPageSize || 15)
          : (this.config.lightCollectionPageSize || 100));
      const listTimeoutMs = this.config.listTimeoutMs || 35000;
      let allDocs = [];
      let pageToken = '';

      do {
        const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const url = `${baseUrl}/${encodeURIComponent(collectionName)}?pageSize=${effectivePageSize}${apiKeyParam}${tokenParam}`;

        const res = await this._fetchWithTimeout(url, { method: 'GET', timeoutMs: listTimeoutMs });
        if (res.status === 404) break;
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Firestore LIST failed (${res.status}): ${errText}`);
        }
        const data = await res.json();
        const docs = Array.isArray(data.documents) ? data.documents : [];
        allDocs.push(...docs);
        pageToken = data.nextPageToken || '';
      } while (pageToken);

      return allDocs.map(d => this.firestoreDocumentToObject(d)).filter(Boolean);
    },

    /**
     * Delete document from Firestore REST API (with offline queue fallback)
     */
    async deleteDocument(collectionName, docId) {
      try {
        const baseUrl = this.getBaseUrl();
        const apiKey = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
        const url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${apiKey}`;

        const res = await this._fetchWithTimeout(url, { method: 'DELETE' });
        if (res.status === 404 || res.ok) {
          this.removeDocSnapshot(docId, collectionName);
          this.recordRemoteDeletion(collectionName, docId).then(ok => {
            if (ok) {
              this.removePendingTombstone(collectionName, docId);
            } else {
              this.enqueueTombstone(collectionName, docId);
            }
          }).catch(() => {
            this.enqueueTombstone(collectionName, docId);
          });
          const prefix = this.config.collectionPrefix || 'jewel_catalog';
          this._scheduleSyncStateSignal(collectionName);
          this._scheduleSyncStateSignal(`${prefix}_deletions`);
          return true;
        }
        const errText = await res.text();
        throw new Error(`Firestore DELETE failed (${res.status}): ${errText}`);
      } catch (err) {
        console.warn(`deleteDocument ${collectionName}/${docId} offline fallback:`, err.message);
        this.enqueueMutation(collectionName, docId, null, 'delete');
        const isAuthErr = /\(401\)/.test(err.message || '');
        this.updateStatus(
          isAuthErr ? 'error' : 'offline',
          isAuthErr ? 'Authentication error (401): Deletion queued locally' : 'Offline: Deletion queued for cloud sync'
        );
        return true;
      }
    },

    /**
     * Record a deletion event in the cloud deletions log
     */
    async recordRemoteDeletion(collectionName, docId, deletedAtIso = null) {
      try {
        const prefix = this.config.collectionPrefix || 'jewel_catalog';
        const delCol = `${prefix}_deletions`;
        const delDocId = `${collectionName}__${docId}`;
        const baseUrl = this.getBaseUrl();
        const apiKey = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
        const url = `${baseUrl}/${encodeURIComponent(delCol)}/${encodeURIComponent(delDocId)}${apiKey}`;
        const ts = deletedAtIso || new Date().toISOString();

        const payload = this.objectToFirestoreDocument({
          collection: collectionName,
          docId: String(docId),
          deletedAt: ts,
          updatedAt: new Date().toISOString()
        });

        const res = await this._fetchWithTimeout(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        return Boolean(res && res.ok);
      } catch (_) {
        return false;
      }
    },

    /**
     * Remove a deletion record if document is restored/recreated
     */
    async removeRemoteDeletion(collectionName, docId) {
      try {
        const prefix = this.config.collectionPrefix || 'jewel_catalog';
        const delCol = `${prefix}_deletions`;
        const delDocId = `${collectionName}__${docId}`;
        const baseUrl = this.getBaseUrl();
        const apiKey = this.config.apiKey ? `?key=${encodeURIComponent(this.config.apiKey)}` : '';
        const url = `${baseUrl}/${encodeURIComponent(delCol)}/${encodeURIComponent(delDocId)}${apiKey}`;
        await this._fetchWithTimeout(url, { method: 'DELETE' });
      } catch (_) {}
    },

    /**
     * Convert base64 data to binary Uint8Array or Buffer
     */
    base64ToUint8Array(base64Data) {
      let clean = base64Data || '';
      if (clean.includes(',')) clean = clean.split(',')[1];
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(clean, 'base64');
      }
      const binaryStr = atob(clean);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return bytes;
    },

    /**
     * Upload binary photo to Firebase Cloud Storage.
     * Decouples heavy image binaries from Firestore documents.
     * If storage bucket is unreachable or not yet configured, returns base64 safely as fallback.
     */
    async uploadImage(base64Str, remotePath) {
      if (!base64Str || typeof base64Str !== 'string') return null;
      // If already a remote URL, return directly
      if (base64Str.startsWith('http://') || base64Str.startsWith('https://')) {
        return base64Str;
      }
      if (!this.config.storageBucket) {
        return base64Str;
      }

      const bucket = this.config.storageBucket;
      const cleanPath = remotePath || `images/items/img_${Date.now()}.jpg`;
      const mime = base64Str.includes('image/png') ? 'image/png' : 'image/jpeg';
      const binaryData = this.base64ToUint8Array(base64Str);

      const apiKeyParam = this.config.apiKey ? `&key=${encodeURIComponent(this.config.apiKey)}` : '';
      const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?name=${encodeURIComponent(cleanPath)}&uploadType=media${apiKeyParam}`;

      try {
        const res = await this._fetchWithTimeout(url, {
          method: 'POST',
          headers: {
            'Content-Type': mime
          },
          body: binaryData
        });

        if (res.ok) {
          const data = await res.json();
          const token = data.downloadTokens ? `&token=${encodeURIComponent(data.downloadTokens)}` : '';
          const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(cleanPath)}?alt=media${token}`;
          return downloadUrl;
        } else {
          // If storage returns 404/403 (bucket pending), fallback gracefully to base64
          return base64Str;
        }
      } catch (uploadErr) {
        console.warn('Cloud storage upload fallback note:', uploadErr.message);
        return base64Str;
      }
    },

    /**
     * Decouple heavy media binaries from an item (Pillar 4: Decoupled Binary Media & LQIP).
     * If the item contains large base64 image data (e.g. item.image or item.images),
     * this uploads the high-res binary to cloud storage and keeps a lightweight compact URL/LQIP,
     * preventing database bloat and maintaining instantaneous local vault write speeds.
     * @param {object} item - Inventory item or gemstone parcel
     * @param {string} [folder='items'] - Storage folder path
     * @returns {Promise<object>} Item with decoupled media URLs
     */
    async decoupleMedia(item, folder = 'items') {
      if (!item || typeof item !== 'object') return item;
      const copy = { ...item };
      const itemKey = copy.id || copy.sku || `item_${Date.now()}`;

      // Single primary image
      if (typeof copy.image === 'string' && copy.image.startsWith('data:image/')) {
        const ext = copy.image.includes('image/png') ? 'png' : 'jpg';
        const remotePath = `media/${folder}/${itemKey}_primary.${ext}`;
        const url = await this.uploadImage(copy.image, remotePath);
        if (url && url !== copy.image) {
          copy.imageUrl = url;
          copy.image = url;
        }
      }

      // Array of images
      if (Array.isArray(copy.images) && copy.images.length > 0) {
        const newImages = [];
        for (let idx = 0; idx < copy.images.length; idx++) {
          const img = copy.images[idx];
          if (typeof img === 'string' && img.startsWith('data:image/')) {
            const ext = img.includes('image/png') ? 'png' : 'jpg';
            const remotePath = `media/${folder}/${itemKey}_photo_${idx + 1}.${ext}`;
            const url = await this.uploadImage(img, remotePath);
            newImages.push(url || img);
          } else {
            newImages.push(img);
          }
        }
        copy.images = newImages;
      }

      return copy;
    },

    /**
     * Internal fetch with timeout, caller AbortSignal chaining, 429/5xx backoff retry, & 401 auth surfacing
     */
    async _fetchWithTimeout(url, options = {}) {
      const fetchFn = (typeof window !== 'undefined' && window.fetch) || global.fetch;
      if (!fetchFn) {
        throw new Error('Native fetch API is not available in current environment');
      }

      const timeout = options.timeoutMs || this.config.timeoutMs || 10000;
      const callerSignal = options.signal || null;
      const maxRetries = options._noRetry ? 0 : 1;
      const retryableStatuses = new Set([429, 500, 502, 503, 504]);
      const isListenStream = typeof url === 'string' && url.includes(':listen');

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (callerSignal && callerSignal.aborted) {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        // Never apply a short request timeout to long-lived :listen push streams
        const id = (controller && !isListenStream) ? setTimeout(() => controller.abort(), timeout) : null;
        const onCallerAbort = () => {
          if (controller) {
            try { controller.abort(); } catch (_) {}
          }
        };
        if (callerSignal && controller && typeof callerSignal.addEventListener === 'function') {
          callerSignal.addEventListener('abort', onCallerAbort, { once: true });
        }

        try {
          const opt = { ...options };
          delete opt._noRetry;
          delete opt._retryDelayMs;
          delete opt.timeoutMs;
          if (controller) opt.signal = controller.signal;

          const response = await fetchFn(url, opt);

          if (response && response.status === 401) {
            this.updateStatus('error', 'Authentication error (401): Cloud credentials rejected');
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
              try {
                window.dispatchEvent(new CustomEvent('jv:cloud-auth-error', {
                  detail: { status: 401, url }
                }));
              } catch (_) {}
            }
            return response;
          }

          if (response && retryableStatuses.has(response.status) && attempt < maxRetries) {
            let delayMs = typeof options._retryDelayMs === 'number' ? options._retryDelayMs : 500;
            if (response.status === 429 && response.headers && typeof response.headers.get === 'function') {
              const retryAfterRaw = response.headers.get('Retry-After');
              if (retryAfterRaw && typeof options._retryDelayMs !== 'number') {
                const parsedSec = Number(retryAfterRaw);
                if (Number.isFinite(parsedSec) && parsedSec >= 0) {
                  delayMs = Math.min(2000, Math.max(100, Math.round(parsedSec * 1000)));
                }
              }
            }
            await new Promise(resolve => setTimeout(resolve, delayMs));
            continue;
          }

          return response;
        } finally {
          if (id) clearTimeout(id);
          if (!isListenStream && callerSignal && controller && typeof callerSignal.removeEventListener === 'function') {
            try { callerSignal.removeEventListener('abort', onCallerAbort); } catch (_) {}
          }
        }
      }
    },

    /**
     * Identifies phantom or test items that should never enter production inventory
     */
    isCorruptOrPhantom(item, id = '') {
      if (!item || typeof item !== 'object') return true;
      const itemId = String(id || item.id || '');
      const sku = String(item.sku || '');
      const name = String(
        item.name ||
        item.personName ||
        item.customerName ||
        item.manufacturerName ||
        item.brokerName ||
        item.clientName ||
        item.issuedTo ||
        item.soldTo ||
        item.pudiaNumber ||
        item.memoNumber ||
        item.saleNumber ||
        ''
      );

      // Explicit phantom items from historical unmocked test runs: piece_100/200/300 with no catalog name
      if (itemId === 'piece_100' || itemId === 'piece_200' || itemId === 'piece_300') {
        if (!name.trim()) return true;
      }

      // Phantom test ledger records
      if (itemId.startsWith('led_MG-100') || itemId.startsWith('led_MG-200') || itemId.startsWith('led_MG-300')) {
        return true;
      }

      // Unidentified reserved items without basic piece details
      if (item.status === 'Reserved' && !name.trim() && (!item.metals || item.metals.length === 0)) {
        if (itemId.startsWith('piece_')) return true;
      }

      const hasColor = item.color !== undefined && item.color !== null && String(item.color).trim() !== '';

      // Valid loose stones (diamonds, rubies, etc.) have type and identifying packet/group attributes
      const isStone = Boolean(item.type && (hasColor || item.packetNumber || item.group || item.weight !== undefined || item.sizes));
      if (isStone) return false;

      // Valid emerald pudias have pudia number / color (including numeric 0) or group+shape+weight/sizes
      const isEmerald = Boolean(
        ((hasColor || item.pudiaNumber) && (item.group || item.weight !== undefined || item.totalCarats !== undefined || item.sizes)) ||
        (item.group && item.shape && (Number(item.weight) > 0 || (Array.isArray(item.sizes) && item.sizes.length > 0)))
      );
      if (isEmerald) return false;

      // Valid stock ledger entries have eventType and standard ledger ID
      const isLedger = Boolean(item.eventType && itemId.startsWith('led_'));
      if (isLedger) return false;

      // Future-proofing safety valve: preserve structured domain records with >= 3 meaningful non-meta fields
      if (!name.trim() && !sku.trim()) {
        const META_FIELDS = new Set(['id', 'createdAt', 'updatedAt', '_serverUpdateTime', 'clientMutationId', 'status']);
        let meaningfulCount = 0;
        for (const [k, v] of Object.entries(item)) {
          if (META_FIELDS.has(k) || v === undefined || v === null) continue;
          if (typeof v === 'string' && !v.trim()) continue;
          if (Array.isArray(v) && v.length === 0) continue;
          meaningfulCount++;
        }
        if (meaningfulCount >= 3) return false;
        return true;
      }

      return false;
    },

    /**
     * Safe bidirectional merge between local database array and remote records.
     * ZERO data loss: Never deletes local records missing from remote during normal sync.
     * Resolves conflicts via 3-way snapshot merge (when base snapshot exists) or LWW timestamps.
     * Supports idempotent clientMutationId deduplication (Pillar 3).
     */
    mergeArray(localArray = [], remoteArray = [], idKey = 'id', deletedIds = new Set(), collectionName = '') {
      const merged = [...localArray];
      const localMap = new Map();
      const localMutationMap = new Map();

      merged.forEach((item, index) => {
        if (item && item[idKey]) {
          localMap.set(String(item[idKey]), index);
        }
        if (item && item.clientMutationId) {
          localMutationMap.set(String(item.clientMutationId), index);
        }
      });

      const itemsToUpload = [];
      let updatedRemoteCount = 0;

      for (const remoteItem of remoteArray) {
        if (!remoteItem || !remoteItem[idKey]) continue;
        const rKey = String(remoteItem[idKey]);
        if (deletedIds && deletedIds.has(rKey)) continue;
        if (this.isCorruptOrPhantom(remoteItem, rKey)) continue;

        // Check for match either by primary idKey OR by clientMutationId (idempotent matching)
        let localIndex = localMap.get(rKey);
        if (localIndex === undefined && remoteItem.clientMutationId && localMutationMap.has(String(remoteItem.clientMutationId))) {
          localIndex = localMutationMap.get(String(remoteItem.clientMutationId));
        }

        if (localIndex !== undefined) {
          const localItem = merged[localIndex];
          const baseSnap = this.getDocSnapshot(rKey, collectionName);
          const threeWay = baseSnap ? this.mergeDocumentWithSnapshot(localItem, remoteItem, baseSnap) : null;

          if (threeWay && threeWay.usedThreeWay && threeWay.mergedDoc) {
            if (!this._deepEqualIgnoringMeta(localItem, threeWay.mergedDoc)) {
              merged[localIndex] = threeWay.mergedDoc;
              updatedRemoteCount++;
            } else {
              merged[localIndex] = threeWay.mergedDoc;
            }
            if (threeWay.remoteNeedsUpdate) {
              itemsToUpload.push(threeWay.mergedDoc);
            } else {
              this.saveDocSnapshot(rKey, threeWay.mergedDoc, collectionName);
            }
          } else {
            const localTime = new Date(localItem.updatedAt || localItem.createdAt || 0).getTime();
            const remoteTime = new Date(remoteItem.updatedAt || remoteItem.createdAt || 0).getTime();

            if (remoteTime >= localTime) {
              // Remote is newer (or equal timestamp tie): merge remote over local
              const candidate = { ...localItem, ...remoteItem };
              if (!this._deepEqualIgnoringMeta(localItem, candidate)) {
                merged[localIndex] = candidate;
                updatedRemoteCount++;
              } else if (remoteItem._serverUpdateTime && merged[localIndex]) {
                merged[localIndex]._serverUpdateTime = remoteItem._serverUpdateTime;
              }
              this.saveDocSnapshot(rKey, candidate, collectionName);
            } else {
              // Local is strictly newer: keep local, flag for upload to cloud
              itemsToUpload.push(localItem);
            }
          }
        } else {
          // New record from cloud: add to local inventory
          merged.push(remoteItem);
          const newIdx = merged.length - 1;
          localMap.set(rKey, newIdx);
          if (remoteItem.clientMutationId) {
            localMutationMap.set(String(remoteItem.clientMutationId), newIdx);
          }
          this.saveDocSnapshot(rKey, remoteItem, collectionName);
          updatedRemoteCount++;
        }
      }

      // Any local items that weren't in remote at all should be uploaded to cloud
      for (const localItem of localArray) {
        if (localItem && localItem[idKey]) {
          const lKey = String(localItem[idKey]);
          if (deletedIds && deletedIds.has(lKey)) continue;
          const existsInRemote = remoteArray.some(r => {
            if (!r) return false;
            if (String(r[idKey]) === lKey) return true;
            if (localItem.clientMutationId && r.clientMutationId && String(localItem.clientMutationId) === String(r.clientMutationId)) return true;
            return false;
          });
          if (!existsInRemote) {
            itemsToUpload.push(localItem);
          }
        }
      }

      return { merged, itemsToUpload, updatedRemoteCount };
    },

    /**
     * Query documents modified after a specific ISO timestamp using Firestore runQuery.
     * Dramatically reduces bandwidth by fetching only edited records.
     */
    async queryUpdatedDocuments(collectionName, sinceTimestamp) {
      if (!sinceTimestamp) return [];
      const { projectId, databaseId, apiKey } = this.config;
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:runQuery?key=${encodeURIComponent(apiKey)}`;

      const body = {
        structuredQuery: {
          from: [{ collectionId: collectionName }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'updatedAt' },
              op: 'GREATER_THAN',
              value: { stringValue: sinceTimestamp }
            }
          }
        }
      };

      const res = await this._fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: this.config.listTimeoutMs || 35000
      });

      if (!res.ok) {
        throw new Error(`Firestore delta runQuery failed (${res.status})`);
      }

      const results = await res.json();
      if (!Array.isArray(results)) return [];
      return results
        .filter(r => r && r.document)
        .map(r => this.firestoreDocumentToObject(r.document));
    },

    /**
     * Full and delta bidirectional sync routine.
     * Safely migrates local data to cloud and merges remote updates with zero data loss.
     */
    async syncAll(localDb, options = {}) {
      if (!this.isEnabled()) return { success: false, reason: 'Sync disabled' };
      if (!localDb || typeof localDb !== 'object') {
        return { success: false, reason: 'No active local database provided' };
      }
      if (this.syncInProgress) {
        this._syncPending = true;
        if (options.forceFull) this._syncPendingForceFull = true;
        if (options.reconcileMemos) this._syncPendingReconcileMemos = true;
        return { success: false, reason: 'Sync already in progress' };
      }

      const syncStartTime = new Date().toISOString();
      const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.syncInProgress = true;
      const isTargetedSync = Array.isArray(options.targetCollections) && options.targetCollections.length > 0 && !options.forceFull;
      if (!isTargetedSync) {
        this._syncCount = (this._syncCount || 0) + 1;
      }
      const reconInterval = (this.config && this.config.fullReconIntervalCycles) || 15;
      const isDelta = Boolean(
        this.lastSyncTime &&
        !options.forceFull &&
        (isTargetedSync || (this._syncCount % reconInterval !== 0))
      );
      this.updateStatus('syncing', isDelta ? 'Checking cloud for updates...' : 'Syncing full catalog with cloud...');

      // Drain any pending write-ahead mutations and persistent tombstones before reconciling
      try {
        await this.drainPendingQueue();
        await this.flushPendingTombstones();
        if (this._pendingTombstones && this._pendingTombstones.length > 0) {
          const pending = [...this._pendingTombstones];
          this._pendingTombstones = [];
          for (const t of pending) {
            const ok = await this.recordRemoteDeletion(t.collection, t.docId, t.deletedAt);
            if (!ok) this.enqueueTombstone(t.collection, t.docId, t.deletedAt);
          }
        }
      } catch (_) {}

      const prefix = this.config.collectionPrefix || 'jewel_catalog';
      // Interleave heavy image collections (_items, _emeralds) with lightweight collections
      // so full sync batches never compete for 25+ MB simultaneously on mobile connections.
      const collections = [
        { name: `${prefix}_items`, key: 'items', idKey: 'id' },
        { name: `${prefix}_stones`, key: 'stones', idKey: 'id' },
        { name: `${prefix}_emeralds`, key: 'emeralds', idKey: 'id' },
        { name: `${prefix}_emerald_memos`, key: 'memos', idKey: 'id' },
        { name: `${prefix}_jewelry_memos`, key: 'jewelryMemos', idKey: 'id' },
        { name: `${prefix}_jewel_stone_memos`, key: 'jewelStoneMemos', idKey: 'id' },
        { name: `${prefix}_jewelry_sales`, key: 'jewelrySales', idKey: 'id' },
        { name: `${prefix}_emerald_sales`, key: 'sales', idKey: 'id' },
        { name: `${prefix}_stock_ledger`, key: 'stockLedger', idKey: 'id' },
        { name: `${prefix}_contacts`, key: 'contacts', idKey: 'id' }
      ];
      const targetSet = isTargetedSync ? new Set(options.targetCollections) : null;
      const activeCollections = isTargetedSync
        ? collections.filter(c => targetSet.has(c.name) || targetSet.has(c.key))
        : collections;
      const collectionsToSync = activeCollections.length > 0 ? activeCollections : collections;

      let anyUpdates = false;

      try {
        // 1. Sync Settings Document with intelligent deep merge and zero-rate protection
        if (!isTargetedSync || options.includeSettings) {
        try {
          const remoteSettings = await this.getDocument(`${prefix}_meta`, 'settings');
          if (remoteSettings) {
            const localGold = localDb.settings?.goldRate24kt || {};
            const remoteGold = remoteSettings?.goldRate24kt || {};
            const localUsd = localDb.settings?.usdToInr || {};
            const remoteUsd = remoteSettings?.usdToInr || {};

            const localGoldRate = Number(localGold.ratePerGram || 0);
            const remoteGoldRate = Number(remoteGold.ratePerGram || 0);
            const localUsdRate = Number(localUsd.rate || 0);
            const remoteUsdRate = Number(remoteUsd.rate || 0);

            let mergedGold = { ...localGold };
            if (remoteGoldRate > 0 && localGoldRate <= 0) {
              // Local has default/zero placeholder rate, remote has real rate: adopt remote unconditionally
              mergedGold = { ...remoteGold };
            } else if (localGoldRate > 0 && remoteGoldRate <= 0) {
              // Local has real rate, remote is missing rate: keep local
              mergedGold = { ...localGold };
            } else if (remoteGoldRate > 0 && localGoldRate > 0) {
              // Both have rates: newer timestamp wins
              const localGTime = new Date(localGold.updatedAt || 0).getTime();
              const remoteGTime = new Date(remoteGold.updatedAt || 0).getTime();
              mergedGold = remoteGTime > localGTime ? { ...remoteGold } : { ...localGold };
            }

            let mergedUsd = { ...localUsd };
            if (remoteUsdRate > 0 && localUsdRate <= 0) {
              mergedUsd = { ...remoteUsd };
            } else if (localUsdRate > 0 && remoteUsdRate <= 0) {
              mergedUsd = { ...localUsd };
            } else if (remoteUsdRate > 0 && localUsdRate > 0) {
              const localUTime = new Date(localUsd.updatedAt || 0).getTime();
              const remoteUTime = new Date(remoteUsd.updatedAt || 0).getTime();
              mergedUsd = remoteUTime > localUTime ? { ...remoteUsd } : { ...localUsd };
            }

            const localSettingsTime = new Date(localDb.settings?.updatedAt || 0).getTime();
            const remoteSettingsTime = new Date(remoteSettings.updatedAt || 0).getTime();

            const mergedSettings = {
              ...localDb.settings,
              ...remoteSettings,
              goldRate24kt: mergedGold,
              usdToInr: mergedUsd,
              updatedAt: new Date(Math.max(
                localSettingsTime,
                remoteSettingsTime,
                new Date(mergedGold.updatedAt || 0).getTime(),
                new Date(mergedUsd.updatedAt || 0).getTime()
              )).toISOString()
            };

            if (!this._deepEqualIgnoringMeta(localDb.settings, mergedSettings)) {
              localDb.settings = mergedSettings;
              anyUpdates = true;
            }

            // Only push local settings to cloud if local actually has valid rates and remote was missing them,
            // or if local is strictly newer and NOT sending zeroes
            const localHasValidRates = localGoldRate > 0 || localUsdRate > 0;
            const remoteMissingRates = remoteGoldRate <= 0 || remoteUsdRate <= 0;
            if (localHasValidRates && (remoteMissingRates || localSettingsTime > remoteSettingsTime)) {
              await this.setDocument(`${prefix}_meta`, 'settings', localDb.settings);
            }
          } else if (localDb.settings) {
            // Only push if local has valid, non-zero rates
            const hasRates = Number(localDb.settings.goldRate24kt?.ratePerGram || 0) > 0 ||
                             Number(localDb.settings.usdToInr?.rate || 0) > 0;
            if (hasRates) {
              await this.setDocument(`${prefix}_meta`, 'settings', localDb.settings);
            }
          }
        } catch (settingsErr) {
          console.warn('Settings cloud sync note:', settingsErr.message);
        }
        }

        // 2. Sync Deletions across devices (combining cloud deletions + any still-unflushed local tombstones)
        const knownDeletions = new Set();
        try {
          let remoteDeletions = [];
          if (isDelta) {
            // Fix: Widen clock-skew buffer to 5 min (was 60s) so phone edits made just before
            // the laptop's last sync timestamp are never missed due to device clock drift.
            const safeDelSince = new Date(Math.max(0, new Date(this.lastSyncTime).getTime() - 300000)).toISOString();
            remoteDeletions = await this.queryUpdatedDocuments(`${prefix}_deletions`, safeDelSince);
          } else {
            remoteDeletions = await this.listDocuments(`${prefix}_deletions`);
          }

          const localTombstones = this.getPendingTombstones();
          const combinedDeletionMap = new Map();
          for (const d of [...(Array.isArray(remoteDeletions) ? remoteDeletions : []), ...localTombstones]) {
            if (!d || !d.collection || !d.docId) continue;
            const fullKey = `${d.collection}__${d.docId}`;
            const existing = combinedDeletionMap.get(fullKey);
            if (!existing) {
              combinedDeletionMap.set(fullKey, d);
            } else {
              const prevTs = new Date(existing.deletedAt || existing.updatedAt || 0).getTime();
              const nextTs = new Date(d.deletedAt || d.updatedAt || 0).getTime();
              if (nextTs >= prevTs) combinedDeletionMap.set(fullKey, d);
            }
          }

          for (const [fullKey, del] of combinedDeletionMap.entries()) {
            const delTime = new Date(del.deletedAt || del.updatedAt || 0).getTime();
            const targetCol = collections.find(c => c.name === del.collection);

            if (targetCol && Array.isArray(localDb[targetCol.key])) {
              const localMatch = localDb[targetCol.key].find(i => i && String(i[targetCol.idKey]) === String(del.docId));
              const localTime = localMatch ? new Date(localMatch.updatedAt || localMatch.createdAt || 0).getTime() : 0;

              // Timestamp guard: Do NOT delete a local item that was restored or recreated AFTER the deletion event
              if (localMatch && delTime > 0 && localTime > delTime) {
                this.removePendingTombstone(del.collection, del.docId);
                this.removeRemoteDeletion(del.collection, del.docId).catch(() => {});
                continue;
              }

              knownDeletions.add(fullKey);
              this.removeDocSnapshot(del.docId, del.collection);
              const prevCount = localDb[targetCol.key].length;
              localDb[targetCol.key] = localDb[targetCol.key].filter(i => i && String(i[targetCol.idKey]) !== String(del.docId));
              if (localDb[targetCol.key].length !== prevCount) {
                anyUpdates = true;
              }
            } else {
              knownDeletions.add(fullKey);
              this.removeDocSnapshot(del.docId, del.collection);
            }
          }
        } catch (delSyncErr) {
          console.warn('Deletions sync note:', delSyncErr.message);
        }

        // 3. Sync inventory collections in parallel chunks for maximum launch & active throughput
        let failedCount = 0;
        const failedCollections = [];
        let lastErr = null;
        const memoCollections = new Set([
          `${prefix}_emerald_memos`,
          `${prefix}_jewelry_memos`,
          `${prefix}_jewel_stone_memos`
        ]);

        const syncSingleCollection = async (col) => {
          if (!Array.isArray(localDb[col.key])) {
            localDb[col.key] = [];
          }
          const localList = localDb[col.key];
          const isMemoCol = memoCollections.has(col.name);
          const colCursor = this.getCollectionSyncTime(col.name);
          const useDeltaForCol = Boolean(isDelta && colCursor && !(options.reconcileMemos && isMemoCol));

          const colDeletedIds = new Set();
          for (const k of knownDeletions) {
            if (k.startsWith(`${col.name}__`)) {
              colDeletedIds.add(k.substring(col.name.length + 2));
            }
          }

          if (useDeltaForCol) {
            // Delta path: Fetch remote documents modified since this collection's last successful sync.
            // Widen clock-skew buffer to 5 min so edits from other devices are never missed.
            try {
              const forceUploadIds = new Set();
              const safeSince = new Date(Math.max(0, new Date(colCursor).getTime() - 300000)).toISOString();
              const updatedDocs = await this.queryUpdatedDocuments(col.name, safeSince);
              if (updatedDocs && updatedDocs.length > 0) {
                for (const remoteItem of updatedDocs) {
                  if (!remoteItem || !remoteItem[col.idKey]) continue;
                  const rId = String(remoteItem[col.idKey]);
                  if (colDeletedIds.has(rId)) continue;
                  if (this.isCorruptOrPhantom(remoteItem, rId)) continue;

                  const idx = localList.findIndex(l => {
                    if (!l) return false;
                    if (String(l[col.idKey]) === rId) return true;
                    if (remoteItem.clientMutationId && l.clientMutationId && String(l.clientMutationId) === String(remoteItem.clientMutationId)) return true;
                    return false;
                  });
                  if (idx >= 0) {
                    const baseSnap = this.getDocSnapshot(rId, col.name);
                    const threeWay = baseSnap ? this.mergeDocumentWithSnapshot(localList[idx], remoteItem, baseSnap) : null;

                    if (threeWay && threeWay.usedThreeWay && threeWay.mergedDoc) {
                      if (!this._deepEqualIgnoringMeta(localList[idx], threeWay.mergedDoc)) {
                        localList[idx] = threeWay.mergedDoc;
                        anyUpdates = true;
                      } else {
                        localList[idx] = threeWay.mergedDoc;
                      }
                      if (threeWay.remoteNeedsUpdate) {
                        if (this._syncedDocVersions) this._syncedDocVersions.delete(`${col.name}__${rId}`);
                        forceUploadIds.add(rId);
                      } else {
                        this.saveDocSnapshot(rId, threeWay.mergedDoc, col.name);
                      }
                    } else {
                      const localTime = new Date(localList[idx].updatedAt || localList[idx].createdAt || 0).getTime();
                      const remoteTime = new Date(remoteItem.updatedAt || remoteItem.createdAt || 0).getTime();
                      if (remoteTime >= localTime) {
                        const mergedItem = { ...localList[idx], ...remoteItem };
                        if (!this._deepEqualIgnoringMeta(localList[idx], mergedItem)) {
                          localList[idx] = mergedItem;
                          anyUpdates = true;
                        } else if (remoteItem._serverUpdateTime && localList[idx]) {
                          localList[idx]._serverUpdateTime = remoteItem._serverUpdateTime;
                        }
                        this.saveDocSnapshot(rId, mergedItem, col.name);
                      } else {
                        // Local version is strictly newer than stale remote delta: re-push local version
                        if (this._syncedDocVersions) this._syncedDocVersions.delete(`${col.name}__${rId}`);
                        forceUploadIds.add(rId);
                      }
                    }
                  } else {
                    localList.push(remoteItem);
                    this.saveDocSnapshot(rId, remoteItem, col.name);
                    anyUpdates = true;
                  }
                }
              }

              // PUSH LOCAL DELTA: Scan localList for records created or updated after lastSyncTime (or flagged for conflict push)
              const lastSyncMs = new Date(colCursor).getTime();
              const localDeltaUploads = localList.filter(item => {
                if (!item || !item[col.idKey]) return false;
                const rId = String(item[col.idKey]);
                if (colDeletedIds.has(rId)) return false;
                if (forceUploadIds.has(rId)) return true;

                const itemTime = new Date(item.updatedAt || item.createdAt || 0).getTime();
                // For memo collections, also catch any local memo that was never confirmed in cloud
                // (no snapshot recorded yet), even if lastSyncTime raced past its original updatedAt.
                const neverSyncedMemo = isMemoCol && !this.getDocSnapshot(rId, col.name);
                if (!neverSyncedMemo && itemTime <= lastSyncMs) return false;

                // Deduplication: Avoid re-uploading an item version already directly synced
                if (this.isAlreadySynced(col.name, rId, item.updatedAt)) {
                  return false;
                }
                return true;
              });

              if (localDeltaUploads.length > 0) {
                const uploadNowIso = new Date().toISOString();
                const uploadOps = localDeltaUploads.map(item => {
                  const prevMs = new Date(item.updatedAt || 0).getTime();
                  if (!item.updatedAt || (isMemoCol && prevMs <= lastSyncMs)) {
                    item.updatedAt = uploadNowIso;
                  }
                  return {
                    collection: col.name,
                    id: String(item[col.idKey]),
                    op: 'set',
                    data: item
                  };
                });

                try {
                  await this.batchWrite(uploadOps);
                } catch (batchErr) {
                  console.warn(`Delta batch upload for ${col.name} failed, queueing items:`, batchErr.message);
                  for (const op of uploadOps) {
                    this.enqueueMutation(op.collection, op.id, op.data, 'set');
                  }
                }
              }

              // Advance only THIS collection's sync cursor after it succeeds
              this.setCollectionSyncTime(col.name, syncStartTime);
            } catch (deltaErr) {
              const errMsg = String((deltaErr && deltaErr.message) || '');
              const isQueryRejected = /\(400\)/.test(errMsg);
              if (!isQueryRejected) {
                // Transient network/timeout error: do NOT escalate into a 20MB full list download.
                // Keep this collection's cursor unchanged so the next cycle retries the fast delta.
                console.warn(`Delta query for ${col.name} timed out/failed (preserving cursor for fast retry):`, errMsg);
                failedCount++;
                failedCollections.push(col.name);
                lastErr = deltaErr;
                return;
              }

              console.warn(`Delta query for ${col.name} rejected (400), falling back to paginated list:`, errMsg);
              // Fallback to paginated full list only when query itself was rejected
              try {
                const remoteList = await this.listDocuments(col.name);
                const { merged, itemsToUpload, updatedRemoteCount } = this.mergeArray(localList, remoteList, col.idKey, colDeletedIds, col.name);
                if (updatedRemoteCount > 0 || merged.length !== localList.length) {
                  localDb[col.key] = merged;
                  anyUpdates = true;
                }
                if (itemsToUpload.length > 0) {
                  const uploadNowIso = new Date().toISOString();
                  const uploadOps = itemsToUpload
                    .filter(item => item && item[col.idKey] && !colDeletedIds.has(String(item[col.idKey])))
                    .map(item => {
                      const prevMs = new Date(item.updatedAt || 0).getTime();
                      if (!item.updatedAt || (isMemoCol && prevMs < Date.now() - 60000)) {
                        item.updatedAt = uploadNowIso;
                      }
                      return {
                        collection: col.name,
                        id: String(item[col.idKey]),
                        op: 'set',
                        data: item
                      };
                    });
                  if (uploadOps.length > 0) {
                    await this.batchWrite(uploadOps);
                  }
                }
                this.setCollectionSyncTime(col.name, syncStartTime);
              } catch (listErr) {
                failedCount++;
                failedCollections.push(col.name);
                lastErr = listErr;
              }
            }
          } else {
            // Full reconciliation path (paginated so mobile connections stay responsive)
            let remoteList = [];
            try {
              remoteList = await this.listDocuments(col.name);
            } catch (listErr) {
              console.warn(`Could not list remote ${col.name}:`, listErr.message);
              failedCount++;
              failedCollections.push(col.name);
              lastErr = listErr;
              return;
            }

            const { merged, itemsToUpload, updatedRemoteCount } = this.mergeArray(localList, remoteList, col.idKey, colDeletedIds, col.name);

            if (updatedRemoteCount > 0 || merged.length !== localList.length) {
              localDb[col.key] = merged;
              anyUpdates = true;
            }

            if (itemsToUpload.length > 0) {
              const uploadNowIso = new Date().toISOString();
              const uploadOps = itemsToUpload
                .filter(item => item && item[col.idKey] && !colDeletedIds.has(String(item[col.idKey])))
                .map(item => {
                  const prevMs = new Date(item.updatedAt || 0).getTime();
                  // Bump stale updatedAt on previously unsynced memos so other devices'
                  // delta queries (updatedAt > lastSyncTime - 5m) pick them up immediately.
                  if (!item.updatedAt || (isMemoCol && prevMs < Date.now() - 60000)) {
                    item.updatedAt = uploadNowIso;
                  }
                  return {
                    collection: col.name,
                    id: String(item[col.idKey]),
                    op: 'set',
                    data: item
                  };
                });
              if (uploadOps.length > 0) {
                try {
                  await this.batchWrite(uploadOps);
                } catch (batchErr) {
                  console.warn(`Batch upload for ${col.name} failed, queueing items:`, batchErr.message);
                  for (const op of uploadOps) {
                    this.enqueueMutation(op.collection, op.id, op.data, 'set');
                  }
                }
              }
            }

            this.setCollectionSyncTime(col.name, syncStartTime);
          }
        };

        // Run sync in parallel batches (3 for lightweight delta, 2 for full reconciliation to avoid mobile bandwidth saturation)
        const PARALLEL_BATCH_SIZE = isDelta ? 3 : 2;
        for (let i = 0; i < collectionsToSync.length; i += PARALLEL_BATCH_SIZE) {
          const colBatch = collectionsToSync.slice(i, i + PARALLEL_BATCH_SIZE);
          await Promise.all(colBatch.map(col => syncSingleCollection(col)));
        }

        if (failedCount === collectionsToSync.length) {
          throw new Error(lastErr ? lastErr.message : 'All remote collections unreachable');
        }

        const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.lastSyncLatencyMs = Math.max(1, Math.round(endTime - startTime));

        // If changes were made to local state, heal lifecycle first, then resequence sno, rebuild indexes, and persist
        if (anyUpdates && typeof window !== 'undefined') {
          if (window.DBManager) {
            if (typeof window.DBManager.healJewelrySales === 'function') {
              try { window.DBManager.healJewelrySales(localDb); } catch (_) {}
            }
            if (typeof window.DBManager.resequenceJewelrySno === 'function') {
              try { window.DBManager.resequenceJewelrySno(); } catch (_) {}
            }
            if (typeof window.DBManager._rebuildIndexes === 'function') {
              try { window.DBManager._rebuildIndexes(); } catch (_) {}
            }
            if (typeof window.DBManager.scheduleVaultFlush === 'function') {
              window.DBManager.scheduleVaultFlush(1500);
            }
          }
          if (typeof window.dispatchEvent === 'function') {
            try {
              window.dispatchEvent(new CustomEvent('jv:cloud-synced', {
                detail: { updated: anyUpdates, timestamp: syncStartTime }
              }));
            } catch (_) {}
          }
        }

        // Partial failure guard: NEVER advance global lastSyncTime when any collection failed,
        // so missed collections are cleanly retried without losing updates!
        if (failedCount > 0) {
          const errMsg = lastErr ? lastErr.message : `${failedCount} collection(s) failed`;
          const isAuthErr = /\(401\)/.test(errMsg || '');
          this.updateStatus(
            isAuthErr ? 'error' : 'offline',
            `Partial sync: ${failedCollections.length} collection(s) timed out, retrying...`
          );
          this.queueSync(5000);
          return {
            success: false,
            partial: true,
            updated: anyUpdates,
            failedCollections,
            error: errMsg,
            timestamp: this.lastSyncTime || syncStartTime
          };
        }

        if (!isTargetedSync) {
          this.lastSyncTime = syncStartTime;
          if (!isDelta) {
            this.lastFullSyncTime = syncStartTime;
          }
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(this.STORAGE_KEY_LAST_SYNC, this.lastSyncTime);
              if (!isDelta) {
                localStorage.setItem(this.STORAGE_KEY_LAST_FULL_SYNC, this.lastFullSyncTime);
              }
            }
          } catch (_) {}
        }
        this.updateStatus('online', `Sync complete (${this.lastSyncLatencyMs}ms)`);

        return { success: true, updated: anyUpdates, timestamp: this.lastSyncTime || syncStartTime };
      } catch (err) {
        console.warn('Cloud sync error (local database safely protected):', err.message);
        const isAuthErr = /\(401\)/.test(err.message || '');
        this.updateStatus(
          isAuthErr ? 'error' : 'offline',
          isAuthErr ? `Authentication error (401): ${err.message}` : `Offline / Local Vault Protected (${err.message})`
        );
        return { success: false, error: err.message };
      } finally {
        this.syncInProgress = false;
        if (this._syncPending) {
          const nextOpts = {};
          if (this._syncPendingForceFull) nextOpts.forceFull = true;
          if (this._syncPendingReconcileMemos) nextOpts.reconcileMemos = true;
          this._syncPending = false;
          this._syncPendingForceFull = false;
          this._syncPendingReconcileMemos = false;
          this.queueSync(300, nextOpts);
        }
      }
    },

    /**
     * Non-blocking trigger to queue a background sync.
     * Merges options so sticky flags (forceFull / reconcileMemos) are never downgraded.
     */
    queueSync(delayMs = 400, options = {}) {
      if (!this.isEnabled()) return;
      if (!this._queuedSyncOptions) this._queuedSyncOptions = {};
      if (options && options.forceFull) this._queuedSyncOptions.forceFull = true;
      if (options && options.reconcileMemos) this._queuedSyncOptions.reconcileMemos = true;
      if (this._syncTimeout) clearTimeout(this._syncTimeout);

      this._syncTimeout = setTimeout(async () => {
        if (this._isAppBooting()) {
          this.queueSync(Math.max(400, delayMs), this._queuedSyncOptions);
          return;
        }
        const runOpts = { ...(this._queuedSyncOptions || {}) };
        this._queuedSyncOptions = {};
        if (typeof window !== 'undefined' && window.DBManager && window.DBManager.database) {
          await this.syncAll(window.DBManager.database, runOpts);
        }
      }, delayMs);
      if (this._syncTimeout && typeof this._syncTimeout.unref === 'function') {
        this._syncTimeout.unref();
      }
    },

    /**
     * Start recurring background auto-sync and real-time wake listeners
     */
    setupAutoSync() {
      this._lastUserActivity = Date.now();
      this._lastSyncAttempt = Date.now();

      const onActivity = () => {
        this.recordActivity();
      };

      // 1. Instant sync when app regains focus or user unlocks mobile screen
      if (typeof window !== 'undefined' && window.addEventListener && !this._listenersBound) {
        this._listenersBound = true;
        window.addEventListener('focus', () => {
          onActivity();
          if (this._isAppBooting()) return;
          if (this.isEnabled() && !this.syncInProgress) {
            // Drain the offline write-ahead queue first, then reconcile memos + delta catalog
            this.drainPendingQueue()
              .then(() => this.queueSync(200, { reconcileMemos: true }))
              .catch(() => this.queueSync(200, { reconcileMemos: true }));
          }
        });
        window.addEventListener('online', () => {
          onActivity();
          if (this._isAppBooting()) return;
          this.drainPendingQueue().then(() => {
            this.queueSync(200, { reconcileMemos: true });
          });
        });
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              onActivity();
              if (this._isAppBooting()) return;
              if (this.isEnabled() && !this.syncInProgress) {
                // Drain queue and run fast delta + memo reconciliation when returning to foreground
                this.drainPendingQueue()
                  .then(() => this.queueSync(250, { reconcileMemos: true }))
                  .catch(() => this.queueSync(250, { reconcileMemos: true }));
              }
            }
          });

          // Debounced user activity listeners to wake from idle state
          let activityThrottle = null;
          const handleUserInteraction = () => {
            if (!activityThrottle) {
              activityThrottle = setTimeout(() => {
                activityThrottle = null;
                onActivity();
              }, 3000);
            }
          };
          ['mousedown', 'keydown', 'touchstart'].forEach(evt => {
            try {
              document.addEventListener(evt, handleUserInteraction, { passive: true });
            } catch (_) {}
          });
        }

        // Native iOS / Android Capacitor appStateChange resume listener
        // On iOS WKWebView with Face ID curtain, native appStateChange fires reliably even when visibilitychange lags.
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App &&
            typeof window.Capacitor.Plugins.App.addListener === 'function') {
          try {
            window.Capacitor.Plugins.App.addListener('appStateChange', (state) => {
              if (state && state.isActive) {
                onActivity();
                if (this._isAppBooting()) return;
                if (this.isEnabled()) {
                  // Allow 350ms for iOS network interface & Face ID resume before pulling updates
                  setTimeout(() => {
                    if (!this.isEnabled() || this._isAppBooting()) return;
                    this.drainPendingQueue()
                      .then(() => this.queueSync(100, { reconcileMemos: true }))
                      .catch(() => this.queueSync(100, { reconcileMemos: true }));
                  }, 350);
                }
              }
            });
          } catch (_) {}
        }
      }

      // 2. Active & Adaptive recurring interval
      // Note: Even when :listen is active on `${prefix}_items`, keep 15s delta sync running
      // so memos, sales, emeralds, stones, settings, and deletions stay synchronized promptly.
      if (typeof setInterval === 'undefined') return;
      if (this._autoSyncInterval) clearInterval(this._autoSyncInterval);
      const baseInterval = Math.max(10000, this.config.autoSyncIntervalMs || 15000);

      this._autoSyncInterval = setInterval(() => {
        if (!this.isEnabled() || this.syncInProgress || this._isAppBooting()) return;

        const now = Date.now();
        const isIdle = this.isIdle();
        const idleInterval = (this.config && this.config.idleSyncIntervalMs) || 60000;

        if (isIdle) {
          // In idle mode, only trigger sync once per idle interval
          if (now - this._lastSyncAttempt >= idleInterval) {
            this._lastSyncAttempt = now;
            this.queueSync(500);
          }
        } else {
          // In active mode, sync every baseInterval
          this._lastSyncAttempt = now;
          this.queueSync(500);
        }
      }, baseInterval);

      if (this._autoSyncInterval && typeof this._autoSyncInterval.unref === 'function') {
        this._autoSyncInterval.unref();
      }
    },

    // =========================================================================
    // Phase 1: Real-Time Push Streaming via Firestore REST :listen
    // =========================================================================
    realtime: {
      connected: false,
      abortController: null,
      reconnectTimeout: null,
      streamUnsupported: false,
      _manuallyStopped: false
    },

    /**
     * Extracts complete top-level JSON objects from a chunked HTTP stream buffer.
     * Supports both NDJSON and Firestore REST's multi-line `[ {...}, {...} ]` JSON array stream.
     */
    _extractJsonObjectsFromBuffer(buffer) {
      const objects = [];
      if (!buffer) return { objects, remaining: '' };

      let inString = false;
      let escaped = false;
      let depth = 0;
      let objStart = -1;

      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }

        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          if (depth > 0) {
            depth--;
            if (depth === 0 && objStart >= 0) {
              const slice = buffer.slice(objStart, i + 1);
              try {
                objects.push(JSON.parse(slice));
              } catch (_) {}
              objStart = -1;
            }
          }
        }
      }

      const remaining = (depth > 0 && objStart >= 0) ? buffer.slice(objStart) : '';
      return { objects, remaining };
    },

    async startRealtimeListener() {
      if (!this.isEnabled()) return;
      if (this.realtime.connected || this.realtime.abortController || this.realtime.streamUnsupported) return;

      const { projectId, databaseId, apiKey, collectionPrefix } = this.config;
      if (!projectId || !apiKey) return;

      this.realtime._manuallyStopped = false;
      if (this.realtime.reconnectTimeout) {
        clearTimeout(this.realtime.reconnectTimeout);
        this.realtime.reconnectTimeout = null;
      }

      const prefix = collectionPrefix || 'jewel_catalog';
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      this.realtime.abortController = controller;

      try {
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:listen?key=${encodeURIComponent(apiKey)}`;

        const targetBody = {
          database: `projects/${projectId}/databases/${databaseId}`,
          addTarget: {
            query: {
              parent: `projects/${projectId}/databases/${databaseId}/documents`,
              structuredQuery: {
                from: [{ collectionId: `${prefix}_items` }]
              }
            },
            targetId: 1
          }
        };

        const res = await this._fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(targetBody),
          signal: controller ? controller.signal : undefined,
          _noRetry: true
        });

        if (!res.ok) {
          // Firestore REST :listen is gRPC-only in many environments (400/404/405/501).
          // Stop spamming failed :listen reconnects and rely on the 3s fast-watch watermark instead.
          if (res.status === 400 || res.status === 404 || res.status === 405 || res.status === 501) {
            this.realtime.streamUnsupported = true;
          }
          this.realtime.connected = false;
          this.realtime.abortController = null;
          return;
        }

        this.realtime.connected = true;
        this.updateStatus('online', 'Real-time sync active (Push Stream)');

        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
          let buffer = '';

          while (this.realtime.connected) {
            const { value, done } = await reader.read();
            if (done) break;

            if (decoder) {
              buffer += decoder.decode(value, { stream: true });
            } else if (typeof Buffer !== 'undefined') {
              buffer += Buffer.from(value).toString('utf8');
            }

            const extracted = this._extractJsonObjectsFromBuffer(buffer);
            buffer = extracted.remaining;
            for (const message of extracted.objects) {
              this.handleRealtimeMessage(message);
            }
          }
        }
      } catch (_) {
        // Reconnect handled uniformly in finally
      } finally {
        this.realtime.connected = false;
        this.realtime.abortController = null;
        if (this.isEnabled() && this.config.realtimeStreamEnabled && !this.realtime._manuallyStopped && !this.realtime.streamUnsupported && typeof setTimeout !== 'undefined') {
          if (this.realtime.reconnectTimeout) clearTimeout(this.realtime.reconnectTimeout);
          this.realtime.reconnectTimeout = setTimeout(() => {
            if (!this.realtime.connected && !this.realtime._manuallyStopped && !this.realtime.streamUnsupported) {
              this.startRealtimeListener().catch(() => {});
            }
          }, 15000);
          if (this.realtime.reconnectTimeout && typeof this.realtime.reconnectTimeout.unref === 'function') {
            this.realtime.reconnectTimeout.unref();
          }
        }
      }
    },

    stopRealtimeListener() {
      this.realtime._manuallyStopped = true;
      this.realtime.connected = false;
      this.stopFastWatch();
      if (this.realtime.abortController) {
        try { this.realtime.abortController.abort(); } catch (_) {}
        this.realtime.abortController = null;
      }
      if (this.realtime.reconnectTimeout) {
        clearTimeout(this.realtime.reconnectTimeout);
        this.realtime.reconnectTimeout = null;
      }
    },

    isRealtimeConnected() {
      return Boolean(this.realtime && this.realtime.connected);
    },

    handleRealtimeMessage(message) {
      if (!message || typeof message !== 'object') return;

      if (message.documentChange && message.documentChange.document) {
        const doc = message.documentChange.document;
        const name = doc.name || '';
        const parts = name.split('/documents/')[1]?.split('/') || [];
        if (parts.length >= 2) {
          const collectionName = parts[0];
          const docId = parts.slice(1).join('/');
          const dataObj = this.firestoreDocumentToObject(doc);
          this.applyRemoteDocumentChange(collectionName, docId, dataObj, false);
        }
      }

      if (message.documentDelete && message.documentDelete.document) {
        const name = message.documentDelete.document;
        const parts = name.split('/documents/')[1]?.split('/') || [];
        if (parts.length >= 2) {
          const collectionName = parts[0];
          const docId = parts.slice(1).join('/');
          this.applyRemoteDocumentChange(collectionName, docId, null, true);
        }
      }
    },

    applyRemoteDocumentChange(collectionName, docId, dataObj, isDelete = false) {
      if (typeof window === 'undefined' || !window.DBManager || !window.DBManager.database) {
        return;
      }
      if (this._isAppBooting()) {
        this.queueSync(500);
        return;
      }
      const localDb = window.DBManager.database;
      const { dbKey } = window.DBManager._resolveCollectionNames(collectionName);
      if (!dbKey || !Array.isArray(localDb[dbKey])) return;

      const arr = localDb[dbKey];
      const idx = arr.findIndex(i => i && String(i.id) === String(docId));

      let changed = false;
      if (isDelete) {
        this.removeDocSnapshot(docId, collectionName);
        if (idx >= 0) {
          arr.splice(idx, 1);
          changed = true;
        }
      } else if (dataObj) {
        if (this.isCorruptOrPhantom(dataObj, docId)) return;
        if (idx >= 0) {
          const existing = arr[idx];
          const baseSnap = this.getDocSnapshot(docId, collectionName);
          const threeWay = baseSnap ? this.mergeDocumentWithSnapshot(existing, dataObj, baseSnap) : null;

          if (threeWay && threeWay.usedThreeWay && threeWay.mergedDoc) {
            if (!this._deepEqualIgnoringMeta(existing, threeWay.mergedDoc)) {
              arr[idx] = threeWay.mergedDoc;
              changed = true;
            } else {
              arr[idx] = threeWay.mergedDoc;
            }
            if (threeWay.remoteNeedsUpdate) {
              this.queueSync(400);
            } else {
              this.saveDocSnapshot(docId, threeWay.mergedDoc, collectionName);
            }
          } else {
            const localTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
            const remoteTime = new Date(dataObj.updatedAt || dataObj.createdAt || 0).getTime();
            if (remoteTime >= localTime) {
              const merged = { ...existing, ...dataObj };
              if (!this._deepEqualIgnoringMeta(existing, merged)) {
                arr[idx] = merged;
                changed = true;
              } else if (dataObj._serverUpdateTime && arr[idx]) {
                arr[idx]._serverUpdateTime = dataObj._serverUpdateTime;
              }
              this.saveDocSnapshot(docId, merged, collectionName);
            }
          }
        } else {
          arr.push(dataObj);
          this.saveDocSnapshot(docId, dataObj, collectionName);
          changed = true;
        }
      }

      if (changed) {
        // Guard against :listen race: if a remote catalog item arrives marked Issued/On Memo
        // before its companion jewelry memo document has landed on this device, do NOT let
        // healJewelrySales prematurely revert it back to In Stock—pull memos immediately instead.
        let awaitingRemoteMemo = false;
        if (!isDelete && dataObj && String(collectionName || '').endsWith('_items') &&
            (dataObj.status === 'Issued' || dataObj.status === 'On Memo')) {
          const localMemos = Array.isArray(localDb.jewelryMemos) ? localDb.jewelryMemos : [];
          const hasMatchingOpenMemo = localMemos.some(m => {
            if (!m || m.status === 'closed') return false;
            if (dataObj.activeMemoId && String(m.id) === String(dataObj.activeMemoId)) return true;
            if (dataObj.issuedMemoNumber && m.memoNumber &&
                String(m.memoNumber).trim().toUpperCase() === String(dataObj.issuedMemoNumber).trim().toUpperCase()) return true;
            return Array.isArray(m.items) && m.items.some(mi =>
              mi && mi.status === 'open' && (
                (mi.itemId && String(mi.itemId) === String(docId)) ||
                (mi.sku && dataObj.sku && String(mi.sku).trim().toLowerCase() === String(dataObj.sku).trim().toLowerCase())
              )
            );
          });
          if (!hasMatchingOpenMemo) {
            awaitingRemoteMemo = true;
            this.queueSync(150, { reconcileMemos: true });
          }
        }

        if (window.DBManager) {
          if (!awaitingRemoteMemo && typeof window.DBManager.healJewelrySales === 'function') {
            try { window.DBManager.healJewelrySales(localDb); } catch (_) {}
          }
          if (typeof window.DBManager.resequenceJewelrySno === 'function') {
            try { window.DBManager.resequenceJewelrySno(); } catch (_) {}
          }
          if (typeof window.DBManager._rebuildIndexes === 'function') {
            try { window.DBManager._rebuildIndexes(); } catch (_) {}
          }
          if (typeof window.DBManager.scheduleVaultFlush === 'function') {
            window.DBManager.scheduleVaultFlush(500);
          }
        }
        if (typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('jv:record-updated', {
            detail: { collection: collectionName, id: docId, isDelete, data: dataObj }
          }));
          window.dispatchEvent(new CustomEvent('jv:cloud-synced', {
            detail: { updated: true, realTime: true, timestamp: new Date().toISOString() }
          }));
        }
      }
    },

    // =========================================================================
    // Phase 3: Showroom Multi-User Presence
    // =========================================================================
    presence: {
      deviceId: null,
      staffName: 'Staff',
      activeView: 'catalog',
      activeSku: null,
      onlineStaff: new Map(),
      _heartbeatInterval: null,

      init(staffName = null) {
        if (!this.deviceId) {
          try {
            this.deviceId = (typeof localStorage !== 'undefined' && localStorage.getItem('jv_device_id')) ||
              `dev_${Math.random().toString(36).substr(2, 9)}`;
            if (typeof localStorage !== 'undefined') localStorage.setItem('jv_device_id', this.deviceId);
          } catch (_) {
            this.deviceId = `dev_${Date.now()}`;
          }
        }
        if (staffName) this.staffName = staffName;
        this.startHeartbeat();
      },

      setStaffIdentity(name) {
        if (name) {
          this.staffName = name;
          this.broadcastPresence().catch(() => {});
        }
      },

      updateView(viewName, activeSku = null) {
        this.activeView = viewName || this.activeView;
        this.activeSku = activeSku;
        this.broadcastPresence().catch(() => {});
      },

      async broadcastPresence() {
        if (!CloudSync.isEnabled()) return;
        const payload = {
          deviceId: this.deviceId,
          staffName: this.staffName,
          activeView: this.activeView,
          activeSku: this.activeSku,
          lastSeen: new Date().toISOString()
        };
        const prefix = CloudSync.config.collectionPrefix || 'jewel_catalog';
        try {
          await CloudSync.setDocument(`${prefix}_presence`, this.deviceId, payload);
        } catch (_) {}
      },

      async pollPresence() {
        if (!CloudSync.isEnabled()) return [];
        const prefix = CloudSync.config.collectionPrefix || 'jewel_catalog';
        try {
          const records = await CloudSync.listDocuments(`${prefix}_presence`);
          const now = Date.now();
          const active = [];
          this.onlineStaff.clear();

          for (const r of (records || [])) {
            if (!r || !r.lastSeen) continue;
            const seenTime = new Date(r.lastSeen).getTime();
            if (now - seenTime <= 120000) {
              this.onlineStaff.set(r.deviceId || r.staffName, r);
              active.push(r);
            }
          }

          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('jv:presence-changed', { detail: { online: active } }));
          }
          return active;
        } catch (_) {
          return [];
        }
      },

      getStaffViewingSku(sku) {
        if (!sku) return [];
        const viewers = [];
        for (const p of this.onlineStaff.values()) {
          if (p.activeSku && String(p.activeSku).toLowerCase() === String(sku).toLowerCase() && p.deviceId !== this.deviceId) {
            viewers.push(p.staffName);
          }
        }
        return viewers;
      },

      startHeartbeat() {
        if (this._heartbeatInterval) clearInterval(this._heartbeatInterval);
        this._heartbeatInterval = setInterval(() => {
          this.broadcastPresence().catch(() => {});
          this.pollPresence().catch(() => {});
        }, 60000);
        if (this._heartbeatInterval && typeof this._heartbeatInterval.unref === 'function') {
          this._heartbeatInterval.unref();
        }
      }
    }
  };

  // Export to global scope
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CloudSync;
  }
  global.CloudSync = CloudSync;

})(typeof window !== 'undefined' ? window : globalThis);
