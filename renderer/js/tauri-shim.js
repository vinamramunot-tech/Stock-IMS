/**
 * Tauri & Capacitor Universal Global Bridge Shim for Jewel Vault
 * Seamlessly bridges the Electron `window.electronAPI` interfaces to Tauri v2 and Capacitor context.
 */
(function() {
  window.isMobilePlatform = function() {
    return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  };

  function getTauriCore() {
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      return window.__TAURI__.core;
    }
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
      return window.__TAURI_INTERNALS__;
    }
    return null;
  }

  async function safeInvoke(cmd, args, timeoutMs = 3500) {
    const core = getTauriCore();
    if (!core) {
      throw new Error("Tauri IPC bridge not ready");
    }
    return Promise.race([
      core.invoke(cmd, args),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout invoking " + cmd)), timeoutMs))
    ]);
  }

  function isCapacitor() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  function getCapacitorPlugin(name) {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) {
      return window.Capacitor.Plugins[name];
    }
    return null;
  }

  // ── Helper Utilities for Binary, AES-256-CBC Encryption & Gzip Processing ──

  const VAULT_SECRET = "jewel-vault-jewelry-inventory-security-key-2026";
  // Precomputed SHA-256 hash of VAULT_SECRET (32 bytes) for instant key import
  const RAW_KEY_BYTES = new Uint8Array([231,116,229,72,97,199,141,180,47,159,81,48,91,106,78,127,170,148,61,153,239,244,199,0,68,40,42,24,207,69,111,107]);
  // Pre-derived legacy 32-byte key for seamless read-only fallback on previously created vaults
  const LEGACY_RAW_KEY_BYTES = new Uint8Array([29,46,29,31,12,172,20,255,184,70,245,63,154,149,70,25,74,74,246,248,31,158,42,130,214,241,196,219,170,15,237,62]);
  let cachedCryptoKey = null;
  let cachedLegacyCryptoKey = null;

  async function getCryptoKey(legacy = false) {
    if (legacy && cachedLegacyCryptoKey) return cachedLegacyCryptoKey;
    if (!legacy && cachedCryptoKey) return cachedCryptoKey;
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      try {
        const keyBytes = legacy ? LEGACY_RAW_KEY_BYTES : RAW_KEY_BYTES;
        const imported = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
        if (legacy) cachedLegacyCryptoKey = imported; else cachedCryptoKey = imported;
        return imported;
      } catch (e) {
        console.warn("Crypto key import error:", e);
      }
    }
    return null;
  }

  function looksLikeValidDecryptedVault(u8) {
    if (!u8 || u8.length === 0) return false;
    if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) return true; // Gzip
    try {
      const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(32, u8.length))).trimStart();
      if (head.startsWith('{')) return true;
    } catch (_) {}
    const b0 = u8[0];
    return (b0 >= 0x80 && b0 <= 0x8f) || b0 === 0xde || b0 === 0xdf; // MsgPack map
  }

  function decryptAesCbcWithCryptoJS(bytes, keyBytes = RAW_KEY_BYTES) {
    if (typeof CryptoJS === 'undefined' || !bytes || bytes.length <= 16) return bytes;
    try {
      const iv = bytes.subarray(0, 16);
      const ciphertext = bytes.subarray(16);
      const keyWA = CryptoJS.lib.WordArray.create(keyBytes);
      const ivWA = CryptoJS.lib.WordArray.create(iv);
      const cipherWA = CryptoJS.lib.WordArray.create(ciphertext);
      const cipherParams = CryptoJS.lib.CipherParams.create({ ciphertext: cipherWA });
      const decrypted = CryptoJS.AES.decrypt(cipherParams, keyWA, {
        iv: ivWA,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7
      });
      const words = decrypted.words;
      const sigBytes = decrypted.sigBytes;
      if (!sigBytes || sigBytes <= 0) return bytes;
      const u8 = new Uint8Array(sigBytes);
      for (let i = 0; i < sigBytes; i++) {
        u8[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
      }
      return u8;
    } catch (e) {
      console.warn("CryptoJS decrypt fallback note:", e);
      return bytes;
    }
  }

  async function decryptAesCbcBytes(bytes) {
    if (!bytes || bytes.length <= 16) return bytes;
    const iv = bytes.subarray(0, 16);
    const ciphertext = bytes.subarray(16);

    // Try current key first, then legacy key fallback for previously created vaults
    for (const isLegacy of [false, true]) {
      // 1. Try native WebCrypto first (hardware accelerated, ~35ms)
      try {
        const key = await getCryptoKey(isLegacy);
        if (key) {
          const decryptedBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, ciphertext);
          const candidate = new Uint8Array(decryptedBuf);
          if (looksLikeValidDecryptedVault(candidate)) {
            return candidate;
          }
        }
      } catch (_) {}

      // 2. Pure JS fallback via CryptoJS (~290ms, works in all webviews)
      try {
        const jsDecrypted = decryptAesCbcWithCryptoJS(bytes, isLegacy ? LEGACY_RAW_KEY_BYTES : RAW_KEY_BYTES);
        if (jsDecrypted && jsDecrypted !== bytes && looksLikeValidDecryptedVault(jsDecrypted)) {
          return jsDecrypted;
        }
      } catch (_) {}
    }
    return bytes;
  }

  function encryptAesCbcWithCryptoJS(bytes) {
    if (typeof CryptoJS === 'undefined' || !bytes || bytes.length === 0) return bytes;
    try {
      const iv = new Uint8Array(16);
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(iv);
      } else {
        for (let i = 0; i < 16; i++) iv[i] = Math.floor(Math.random() * 256);
      }
      const keyWA = CryptoJS.lib.WordArray.create(RAW_KEY_BYTES);
      const ivWA = CryptoJS.lib.WordArray.create(iv);
      const plainWA = CryptoJS.lib.WordArray.create(bytes);
      const encrypted = CryptoJS.AES.encrypt(plainWA, keyWA, {
        iv: ivWA,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7
      });
      const cipherWords = encrypted.ciphertext.words;
      const cipherLen = encrypted.ciphertext.sigBytes;
      const combined = new Uint8Array(16 + cipherLen);
      combined.set(iv, 0);
      for (let i = 0; i < cipherLen; i++) {
        combined[16 + i] = (cipherWords[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
      }
      return combined;
    } catch (e) {
      console.warn("CryptoJS encrypt note:", e);
      return bytes;
    }
  }

  async function encryptAesCbcBytes(bytes) {
    if (!bytes || bytes.length === 0) return bytes;
    // 1. Try native WebCrypto
    try {
      const key = await getCryptoKey();
      if (key && typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const iv = crypto.getRandomValues(new Uint8Array(16));
        const ciphertextBuf = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, bytes);
        const ciphertext = new Uint8Array(ciphertextBuf);
        const combined = new Uint8Array(16 + ciphertext.length);
        combined.set(iv, 0);
        combined.set(ciphertext, 16);
        return combined;
      }
    } catch (e) {
      console.warn("WebCrypto encrypt note:", e.message);
    }
    // 2. Pure JS fallback via CryptoJS
    return encryptAesCbcWithCryptoJS(bytes);
  }

  function uint8ArrayToBase64(bytes) {
    let binary = '';
    const len = bytes.byteLength;
    const chunkSize = 0x8000; // 32KB chunking to prevent stack overflow
    for (let i = 0; i < len; i += chunkSize) {
      const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
      binary += String.fromCharCode.apply(null, chunk);
    }
    return btoa(binary);
  }

  function base64ToUint8Array(base64Str) {
    let clean = (base64Str || '').trim();
    if (clean.includes(',')) clean = clean.split(',')[1];
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function decodeMsgPack(bytes) {
    if (!bytes || bytes.length === 0) return null;
    try {
      let offset = 0;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const textDecoder = new TextDecoder("utf-8");

      function read() {
        if (offset >= bytes.length) throw new Error("Unexpected end of MsgPack stream");
        const byte = bytes[offset++];
        if (byte <= 0x7f) return byte;
        if (byte >= 0x80 && byte <= 0x8f) return readMap(byte & 0x0f);
        if (byte >= 0x90 && byte <= 0x9f) return readArray(byte & 0x0f);
        if (byte >= 0xa0 && byte <= 0xbf) return readString(byte & 0x1f);
        if (byte === 0xc0) return null;
        if (byte === 0xc2) return false;
        if (byte === 0xc3) return true;
        if (byte === 0xc4) return readBinary(view.getUint8(offset++));
        if (byte === 0xc5) { const len = view.getUint16(offset); offset += 2; return readBinary(len); }
        if (byte === 0xc6) { const len = view.getUint32(offset); offset += 4; return readBinary(len); }
        if (byte === 0xca) { const val = view.getFloat32(offset); offset += 4; return val; }
        if (byte === 0xcb) { const val = view.getFloat64(offset); offset += 8; return val; }
        if (byte === 0xcc) return view.getUint8(offset++);
        if (byte === 0xcd) { const val = view.getUint16(offset); offset += 2; return val; }
        if (byte === 0xce) { const val = view.getUint32(offset); offset += 4; return val; }
        if (byte === 0xcf) {
          const hi = view.getUint32(offset);
          const lo = view.getUint32(offset + 4);
          offset += 8;
          return hi * 4294967296 + lo;
        }
        if (byte === 0xd0) return view.getInt8(offset++);
        if (byte === 0xd1) { const val = view.getInt16(offset); offset += 2; return val; }
        if (byte === 0xd2) { const val = view.getInt32(offset); offset += 4; return val; }
        if (byte === 0xd3) {
          const hi = view.getInt32(offset);
          const lo = view.getUint32(offset + 4);
          offset += 8;
          return hi * 4294967296 + lo;
        }
        if (byte === 0xd9) { const len = view.getUint8(offset++); return readString(len); }
        if (byte === 0xda) { const len = view.getUint16(offset); offset += 2; return readString(len); }
        if (byte === 0xdb) { const len = view.getUint32(offset); offset += 4; return readString(len); }
        if (byte === 0xdc) { const len = view.getUint16(offset); offset += 2; return readArray(len); }
        if (byte === 0xdd) { const len = view.getUint32(offset); offset += 4; return readArray(len); }
        if (byte === 0xde) { const len = view.getUint16(offset); offset += 2; return readMap(len); }
        if (byte === 0xdf) { const len = view.getUint32(offset); offset += 4; return readMap(len); }
        if (byte >= 0xe0) return byte - 0x100;
        throw new Error("Unsupported MsgPack byte: 0x" + byte.toString(16));
      }
      function readString(len) {
        const sub = bytes.subarray(offset, offset + len);
        offset += len;
        return textDecoder.decode(sub);
      }
      function readBinary(len) {
        const sub = bytes.subarray(offset, offset + len);
        offset += len;
        return sub;
      }
      function readArray(len) {
        const arr = new Array(len);
        for (let i = 0; i < len; i++) arr[i] = read();
        return arr;
      }
      function readMap(len) {
        const obj = {};
        for (let i = 0; i < len; i++) {
          const key = read();
          const val = read();
          obj[key] = val;
        }
        return obj;
      }
      return read();
    } catch (e) {
      return null;
    }
  }

  function decompressGzipBytesSync(uint8Array) {
    if (!uint8Array || uint8Array.length < 2) return null;
    if (uint8Array[0] !== 0x1f || uint8Array[1] !== 0x8b) return null;
    if (typeof pako !== 'undefined' && typeof pako.ungzip === 'function') {
      try {
        return pako.ungzip(uint8Array, { to: 'string' });
      } catch (e) {
        try {
          const raw = pako.ungzip(uint8Array);
          return new TextDecoder('utf-8').decode(raw);
        } catch (_) {}
      }
    }
    return null;
  }

  async function decompressGzipRawBytes(uint8Array) {
    if (typeof pako !== 'undefined' && typeof pako.ungzip === 'function') {
      try {
        return pako.ungzip(uint8Array);
      } catch (pakoErr) {
        console.warn("pako.ungzip error:", pakoErr);
      }
    }
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('gzip');
        const writer = ds.writable.getWriter();
        await writer.write(uint8Array);
        await writer.close();
        const output = [];
        const reader = ds.readable.getReader();
        let totalSize = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          output.push(value);
          totalSize += value.byteLength;
        }
        const concatenated = new Uint8Array(totalSize);
        let offset = 0;
        for (const chunk of output) {
          concatenated.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return concatenated;
      } catch (streamErr) {
        console.warn("DecompressionStream error:", streamErr);
      }
    }
    return uint8Array;
  }

  async function decompressGzipBytes(uint8Array) {
    const syncResult = decompressGzipBytesSync(uint8Array);
    if (syncResult) return syncResult;
    const raw = await decompressGzipRawBytes(uint8Array);
    return new TextDecoder('utf-8').decode(raw);
  }

  async function compressGzipString(utf8String) {
    if (typeof pako !== 'undefined' && typeof pako.gzip === 'function') {
      try {
        return pako.gzip(utf8String, { level: 1 });
      } catch (e) {
        console.warn("pako.gzip error:", e);
      }
    }
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        await writer.write(new TextEncoder().encode(utf8String));
        await writer.close();
        const output = [];
        const reader = cs.readable.getReader();
        let totalSize = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          output.push(value);
          totalSize += value.byteLength;
        }
        const concatenated = new Uint8Array(totalSize);
        let offset = 0;
        for (const chunk of output) {
          concatenated.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return concatenated;
      } catch (streamErr) {
        console.warn("CompressionStream error:", streamErr);
      }
    }
    return new TextEncoder().encode(utf8String);
  }

  async function parseVaultPayload(raw) {
    if (!raw) return null;
    if (typeof raw === 'object' && !Array.isArray(raw) && !(raw instanceof Uint8Array) && !(raw instanceof ArrayBuffer)) {
      return JSON.stringify(raw);
    }

    let bytes = null;
    if (raw instanceof ArrayBuffer) {
      bytes = new Uint8Array(raw);
    } else if (raw instanceof Uint8Array) {
      bytes = raw;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        return trimmed;
      }
      try {
        bytes = base64ToUint8Array(trimmed);
      } catch (e) {
        return trimmed;
      }
    }

    if (bytes && bytes.length > 0) {
      // 1. Direct UTF-8 JSON check
      try {
        const directText = new TextDecoder('utf-8').decode(bytes).trim();
        if (directText.startsWith('{') && directText.endsWith('}')) {
          return directText;
        }
      } catch (_) {}

      // 2. Decrypt with AES-256-CBC (standard desktop vault format)
      let payloadBytes = await decryptAesCbcBytes(bytes);

      // 3. Decompress Gzip if magic bytes present [0x1f, 0x8b]
      if (payloadBytes.length >= 2 && payloadBytes[0] === 0x1f && payloadBytes[1] === 0x8b) {
        const pakoString = decompressGzipBytesSync(payloadBytes);
        if (pakoString && pakoString.trim().startsWith('{') && pakoString.trim().endsWith('}')) {
          return pakoString.trim();
        }

        const decompressedRaw = await decompressGzipRawBytes(payloadBytes);
        try {
          const text = new TextDecoder('utf-8').decode(decompressedRaw).trim();
          if (text.startsWith('{') && text.endsWith('}')) {
            return text;
          }
        } catch (_) {}

        // Try MsgPack inside decompressed Gzip
        const msgpackObj = decodeMsgPack(decompressedRaw);
        if (msgpackObj && typeof msgpackObj === 'object') {
          return JSON.stringify(msgpackObj);
        }
      }

      // 4. Try UTF-8 on decrypted payload bytes
      try {
        const text = new TextDecoder('utf-8').decode(payloadBytes).trim();
        if (text.startsWith('{') && text.endsWith('}')) {
          return text;
        }
      } catch (_) {}

      // 5. Try MsgPack on decrypted payload bytes
      const decryptedMsgpack = decodeMsgPack(payloadBytes);
      if (decryptedMsgpack && typeof decryptedMsgpack === 'object') {
        return JSON.stringify(decryptedMsgpack);
      }

      // 6. Fallback for unencrypted Gzip bytes
      if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const pakoString = decompressGzipBytesSync(bytes);
        if (pakoString && pakoString.trim().startsWith('{') && pakoString.trim().endsWith('}')) {
          return pakoString.trim();
        }

        const decompressedRaw = await decompressGzipRawBytes(bytes);
        try {
          const text = new TextDecoder('utf-8').decode(decompressedRaw).trim();
          if (text.startsWith('{') && text.endsWith('}')) {
            return text;
          }
        } catch (_) {}

        const msgpackObj = decodeMsgPack(decompressedRaw);
        if (msgpackObj && typeof msgpackObj === 'object') {
          return JSON.stringify(msgpackObj);
        }
      }

      // 7. Try MsgPack on raw unencrypted bytes
      const rawMsgpack = decodeMsgPack(bytes);
      if (rawMsgpack && typeof rawMsgpack === 'object') {
        return JSON.stringify(rawMsgpack);
      }
    }

    return typeof raw === 'string' ? raw : null;
  }

  async function encodeVaultPayload(jsonString) {
    // 1. Gzip compression
    const gzipped = await compressGzipString(jsonString);
    // 2. AES-256-CBC encryption with 16-byte random IV
    const encrypted = await encryptAesCbcBytes(gzipped);
    // 3. Return base64 string
    return uint8ArrayToBase64(encrypted);
  }

  // ── IndexedDB Storage Driver (Unlimited Quota Storage on iOS) ──────────────

  const IDB_NAME = "JewelVaultDB";
  const IDB_STORE = "vault_files";
  const IDB_VERSION = 1;
  let cachedIDB = null;

  function openIndexedDB() {
    if (cachedIDB) return Promise.resolve(cachedIDB);
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => {
        console.warn("IndexedDB open timed out; continuing without IDB cache");
        done(null);
      }, 2000);
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = (e) => {
          cachedIDB = e.target.result;
          done(cachedIDB);
        };
        req.onerror = (e) => {
          console.warn("IndexedDB open error:", e);
          done(null);
        };
        req.onblocked = () => {
          console.warn("IndexedDB open blocked; continuing without IDB cache");
          done(null);
        };
      } catch (e) {
        console.warn("IndexedDB exception:", e);
        done(null);
      }
    });
  }

  async function idbGet(key) {
    try {
      const db = await openIndexedDB();
      if (!db) return null;
      return new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        };
        const timer = setTimeout(() => done(null), 2000);
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const req = store.get(key);
          req.onsuccess = () => done(req.result || null);
          req.onerror = () => done(null);
        } catch (e) {
          done(null);
        }
      });
    } catch (e) {
      return null;
    }
  }

  async function idbSet(key, value) {
    try {
      const db = await openIndexedDB();
      if (!db) return false;
      return new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        };
        const timer = setTimeout(() => done(false), 2000);
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          const req = store.put(value, key);
          req.onsuccess = () => done(true);
          req.onerror = () => done(false);
        } catch (e) {
          done(false);
        }
      });
    } catch (e) {
      return false;
    }
  }

  console.log("💎 Initializing universal translation bridge for Jewel Vault (Tauri & Capacitor dual-mode)...");

  // Helper to handle native file picking from iOS Files / OneDrive / document picker
  async function pickAndImportMobileFile() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = "*/*";
      input.style.position = 'fixed';
      input.style.top = '-10000px';
      input.style.left = '-10000px';
      input.style.opacity = '0';
      input.style.pointerEvents = 'none';
      document.body.appendChild(input);

      let resolved = false;
      const cleanup = () => {
        if (input.parentNode) {
          input.parentNode.removeChild(input);
        }
      };

      input.onchange = async (e) => {
        if (resolved) return;
        const file = e.target.files && e.target.files[0];
        if (!file) {
          resolved = true;
          cleanup();
          resolve(null);
          return;
        }

        if (window.UI && typeof window.UI.showToast === 'function') {
          window.UI.showToast("Reading database from OneDrive...", false);
        }

        const reader = new FileReader();
        reader.onerror = () => {
          cleanup();
          if (!resolved) {
            resolved = true;
            const msg = reader.error ? reader.error.message : "File read error";
            alert("Unable to read selected file from OneDrive: " + msg);
            resolve(null);
          }
        };

        reader.onload = async (evt) => {
          try {
            const arrayBuffer = evt.target.result;
            if (!arrayBuffer || arrayBuffer.byteLength === 0) {
              throw new Error("Selected database file is empty (0 bytes). Please ensure the file has downloaded from OneDrive in the Files app.");
            }

            const jsonString = await parseVaultPayload(arrayBuffer);
            if (!jsonString) {
              throw new Error("Unable to parse database file. Format must be a valid .db or .json file.");
            }

            // Validate that it parses as JSON object
            const parsed = JSON.parse(jsonString);
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
              throw new Error("Invalid database schema in selected file.");
            }

            const targetName = file.name || 'jewel_vault_stock.db';

            // 1. Save to IndexedDB (completely handles 25MB+ databases on iOS without quota errors)
            await idbSet("vault_" + targetName, jsonString);
            await idbSet("vault_jewel_vault_stock.db", jsonString);
            await idbSet("lastActiveDbPath", targetName);
            await idbSet("lastActiveDbPayload", jsonString);

            // 2. Save to Capacitor native Filesystem Documents folder
            const fs = getCapacitorPlugin('Filesystem');
            if (fs) {
              try {
                const base64Data = await encodeVaultPayload(jsonString);
                await fs.writeFile({
                  path: targetName,
                  data: base64Data,
                  directory: 'DOCUMENTS',
                  recursive: true
                });
              } catch (fsErr) {
                console.warn("Capacitor Filesystem writeFile note:", fsErr.message);
              }
            }

            // 3. Save lastActiveDbPath to localStorage
            try {
              localStorage.setItem("lastActiveDbPath", targetName);
            } catch (lsErr) {
              console.warn("localStorage note:", lsErr);
            }

            // 4. If Desktop Tauri is available, import via IPC too
            const core = getTauriCore();
            if (core) {
              try {
                const base64Data = uint8ArrayToBase64(new Uint8Array(arrayBuffer));
                await safeInvoke('import_db_file', {
                  base64_data: base64Data,
                  base64Data,
                  custom_path: targetName,
                  customPath: targetName
                }, 10000);
              } catch (coreErr) {
                console.warn("Tauri import_db_file fallback:", coreErr);
              }
            }

            cleanup();
            resolved = true;
            resolve(targetName);
          } catch (err) {
            cleanup();
            alert("Failed to load database file: " + err.message);
            resolved = true;
            resolve(null);
          }
        };
        reader.readAsArrayBuffer(file);
      };

      // Safely handle cancel on window regain focus
      const focusListener = () => {
        setTimeout(() => {
          if (!resolved && (!input.files || input.files.length === 0)) {
            cleanup();
            resolved = true;
            resolve(null);
          }
        }, 1500);
      };
      window.addEventListener('focus', focusListener, { once: true });

      input.click();
    });
  }

  window.electronAPI = {
    // Basic configuration getters/setters
    getLastDbPath: async () => {
      try {
        const core = getTauriCore();
        if (core) {
          const res = await safeInvoke('get_last_db_path', {}, 2500);
          if (res) return res;
        }
      } catch (e) {}
      const idbPath = await idbGet("lastActiveDbPath");
      if (idbPath) return idbPath;
      return localStorage.getItem('lastActiveDbPath') || '';
    },

    setLastDbPath: async (dbPath) => {
      try {
        if (dbPath) {
          await idbSet("lastActiveDbPath", dbPath);
          try { localStorage.setItem('lastActiveDbPath', dbPath); } catch (_) {}
        } else {
          try { localStorage.removeItem('lastActiveDbPath'); } catch (_) {}
        }
        const core = getTauriCore();
        if (core) {
          return await safeInvoke('set_last_db_path', { db_path: dbPath, dbPath }, 2500);
        }
      } catch (e) {
        console.warn("setLastDbPath IPC fallback:", e.message);
      }
      return true;
    },

    // Native file/folder picker dialogs
    createDbDialog: async () => {
      const core = getTauriCore();
      if (core && !window.isMobilePlatform()) {
        try {
          return await safeInvoke('create_db_dialog', {}, 10000);
        } catch (e) {
          console.warn("createDbDialog failed:", e);
        }
      }
      return "jewel_vault_stock.db";
    },
    
    openDbDialog: async () => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        return await pickAndImportMobileFile();
      } else {
        const core = getTauriCore();
        if (core) {
          try {
            return await safeInvoke('open_db_dialog', {}, 10000);
          } catch (e) {
            console.warn("openDbDialog failed:", e);
          }
        }
        return prompt("Enter path of database to open:", "jewel_vault_stock.db");
      }
    },

    selectDirectory: async () => {
      const core = getTauriCore();
      if (core) {
        try {
          return await safeInvoke('select_directory', {}, 10000);
        } catch (e) {
          console.warn("selectDirectory failed:", e);
        }
      }
      return "/mock/directory";
    },

    exportBackupDialog: async (defaultName) => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        return "MOBILE_SHARE_PATH:" + (defaultName || "jewel_vault_stock_backup.db");
      }
      const core = getTauriCore();
      if (core) {
        try {
          return await core.invoke('export_backup_dialog', { _default_name: defaultName, default_name: defaultName, defaultName });
        } catch (e) {
          console.warn("exportBackupDialog failed:", e);
          return null;
        }
      }
      return null;
    },
    
    importBackupDialog: async () => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        return await pickAndImportMobileFile();
      } else {
        const core = getTauriCore();
        if (core) {
          try {
            return await safeInvoke('import_backup_dialog', {}, 10000);
          } catch (e) {
            console.warn("importBackupDialog failed:", e);
          }
        }
        return "jewel_vault_stock_backup.db";
      }
    },

    // Mobile-only: pick a .db file from the document picker
    mobilePickAndLoadDb: async () => {
      return await pickAndImportMobileFile();
    },

    // Database reads and writes
    readVault: async (customPath) => {
      const fileName = (customPath || 'jewel_vault_stock.db').split('/').pop() || 'jewel_vault_stock.db';
      const isDefaultVault = !customPath || fileName === 'jewel_vault_stock.db';

      // 1. Desktop Tauri IPC first (macOS / Windows) — disk .db file is authoritative on desktop
      const core = getTauriCore();
      if (core) {
        try {
          const res = await safeInvoke('read_vault', { custom_path: customPath, customPath }, 15000);
          if (res && res.exists && res.data) {
            const jsonStr = await parseVaultPayload(res.data);
            if (jsonStr) {
              // Cache to IndexedDB asynchronously so IDB never delays startup
              idbSet("vault_" + fileName, jsonStr).catch(() => {});
              return { exists: true, data: jsonStr, path: res.path || customPath || fileName };
            }
            return res;
          }
          if (res && res.exists === false && !isDefaultVault) {
            return { exists: false, data: null, path: customPath || fileName };
          }
        } catch (e) {
          console.warn("readVault IPC failed, checking storage fallback:", e.message);
        }
      }

      // 2. Check IndexedDB cache (unlimited quota, primary persistent store on iOS/Web)
      try {
        let idbData = await idbGet("vault_" + fileName);
        if (!idbData && isDefaultVault) {
          idbData = await idbGet("vault_jewel_vault_stock.db") || await idbGet("lastActiveDbPayload");
        }
        if (idbData) {
          const jsonStr = await parseVaultPayload(idbData);
          if (jsonStr) {
            return { exists: true, data: jsonStr, path: fileName };
          }
        }
      } catch (idbErr) {
        console.warn("idbGet note:", idbErr);
      }

      // 3. Capacitor Native Filesystem (iOS Documents)
      const fs = getCapacitorPlugin('Filesystem');
      if (fs) {
        try {
          const res = await fs.readFile({
            path: fileName,
            directory: 'DOCUMENTS'
          });
          if (res && res.data) {
            const jsonStr = await parseVaultPayload(res.data);
            if (jsonStr) {
              await idbSet("vault_" + fileName, jsonStr);
              return { exists: true, data: jsonStr, path: fileName };
            }
          }
        } catch (capErr) {
          console.log("Capacitor readFile note:", capErr.message);
        }
      }

      // 4. LocalStorage fallback
      const key = "mock_db_" + fileName;
      const data = localStorage.getItem(key) || (customPath ? localStorage.getItem("mock_db_" + customPath) : null);
      if (data) {
        const jsonStr = await parseVaultPayload(data);
        if (jsonStr) {
          return { exists: true, data: jsonStr, path: fileName };
        }
      }

      return { exists: false, data: null };
    },

    writeVault: async (payload, customPath) => {
      const fileName = (customPath || 'jewel_vault_stock.db').split('/').pop() || 'jewel_vault_stock.db';
      const content = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);

      // 1. Update IndexedDB cache immediately (unlimited quota, fast non-blocking primary store on iOS)
      await idbSet("vault_" + fileName, content);
      await idbSet("lastActiveDbPath", fileName);

      // 2. Capacitor Native Filesystem (iOS Documents directory) — throttled & deferred off the hot sync path
      //    so 30MB+ gzip/AES-256/base64 encoding never freezes the WKWebView UI thread or stalls network syncs.
      const fs = getCapacitorPlugin('Filesystem');
      if (fs) {
        window._jvPendingCapMirror = { fileName, content };
        if (!window._jvCapMirrorTimer) {
          const MIRROR_THROTTLE_MS = 30000;
          const now = Date.now();
          const lastMirrorAt = window._jvLastCapMirrorAt || 0;
          const delay = Math.max(1500, MIRROR_THROTTLE_MS - (now - lastMirrorAt));
          window._jvCapMirrorTimer = setTimeout(async () => {
            window._jvCapMirrorTimer = null;
            const pending = window._jvPendingCapMirror;
            window._jvPendingCapMirror = null;
            if (!pending) return;
            try {
              const base64Data = await encodeVaultPayload(pending.content);
              await fs.writeFile({
                path: pending.fileName,
                data: base64Data,
                directory: 'DOCUMENTS',
                recursive: true
              });
              window._jvLastCapMirrorAt = Date.now();
            } catch (capErr) {
              console.warn("Capacitor background writeFile note:", capErr.message);
            }
          }, delay);
        }
        return { success: true, path: fileName };
      }

      // 3. Desktop Tauri IPC (macOS / Windows)
      const core = getTauriCore();
      if (core) {
        try {
          return await safeInvoke('write_vault', { payload: content, custom_path: customPath, customPath }, 6000);
        } catch (e) {
          console.warn("writeVault IPC failed:", e.message);
        }
      }

      return { success: true, path: customPath };
    },

    // Local utility functions
    copyFile: async (sourcePath, destPath) => {
      if (destPath && destPath.startsWith("MOBILE_SHARE_PATH:")) {
        const filename = destPath.substring("MOBILE_SHARE_PATH:".length);
        try {
          const fileInfo = await window.electronAPI.readVault(sourcePath);
          if (fileInfo && fileInfo.data) {
            const str = typeof fileInfo.data === 'string' ? fileInfo.data : JSON.stringify(fileInfo.data);
            const base64Data = await encodeVaultPayload(str);
            return await window.electronAPI.savePdfFile(base64Data, destPath);
          }
        } catch (e) {
          console.warn("Mobile share backup fallback:", e);
        }
      }
      const core = getTauriCore();
      if (core) {
        try {
          return await safeInvoke('copy_file', { source_path: sourcePath, sourcePath, dest_path: destPath, destPath }, 5000);
        } catch (e) {
          console.warn("copyFile IPC failed:", e);
        }
      }
      const data = localStorage.getItem("mock_db_" + sourcePath);
      if (data) {
        localStorage.setItem("mock_db_" + destPath, data);
      }
      return true;
    },
    
    // PDF / Image saving dialog and file writing
    saveFileDialog: async (defaultName) => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        return "MOBILE_SHARE_PATH:" + defaultName;
      } else {
        const core = getTauriCore();
        if (core) {
          try {
            // Interactive file save dialog: do not apply short timeout so user has time to choose save folder
            return await core.invoke('save_file_dialog', { _default_name: defaultName, default_name: defaultName, defaultName });
          } catch (e) {
            console.warn("saveFileDialog failed:", e);
            return null;
          }
        }
        return null;
      }
    },

    savePdfFile: async (base64Data, path) => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        const rawFilename = (path && path.startsWith("MOBILE_SHARE_PATH:"))
          ? path.substring("MOBILE_SHARE_PATH:".length)
          : (path || 'report.pdf');
        const filename = rawFilename.split('/').pop() || 'report.pdf';
        let cleanBase64 = base64Data || '';
        if (cleanBase64.includes(',')) cleanBase64 = cleanBase64.split(',')[1];

        // 1. Capacitor Native Filesystem + Share Sheet
        const fs = getCapacitorPlugin('Filesystem');
        const share = getCapacitorPlugin('Share');
        if (fs && share) {
          try {
            const writeRes = await fs.writeFile({
              path: filename,
              data: cleanBase64,
              directory: 'CACHE',
              recursive: true
            });
            if (writeRes && writeRes.uri) {
              await share.share({
                title: filename,
                url: writeRes.uri,
                dialogTitle: 'Share ' + filename
              });
              return true;
            }
          } catch (capShareErr) {
            console.warn("Capacitor share failed, trying Web Share fallback:", capShareErr);
          }
        }

        // 2. Web Share API fallback
        try {
          const byteCharacters = atob(cleanBase64);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          let mimeType = 'application/pdf';
          if (filename.toLowerCase().endsWith('.png')) mimeType = 'image/png';
          else if (filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg')) mimeType = 'image/jpeg';
          else if (filename.toLowerCase().endsWith('.db') || filename.toLowerCase().endsWith('.json')) mimeType = 'application/octet-stream';

          const blob = new Blob([byteArray], { type: mimeType });
          if (navigator.canShare && navigator.share) {
            const file = new File([blob], filename, { type: mimeType });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({ files: [file], title: filename, text: 'Exported from Jewel Vault' });
              return true;
            }
          }

          // 3. Fallback: Blob download link
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
          return true;
        } catch (e) {
          if (e.name === 'AbortError') return true;
          console.error("Mobile share/save PDF failed:", e);
          if (window.UI) UI.showToast("Failed to share file: " + e.message, true);
          return false;
        }
      } else {
        const core = getTauriCore();
        if (core) {
          return await safeInvoke('save_pdf_file', { base64_data: base64Data, base64Data, path }, 60000);
        }
        // Browser download fallback
        try {
          let cleanBase64 = base64Data || '';
          if (cleanBase64.includes(',')) cleanBase64 = cleanBase64.split(',')[1];
          const byteCharacters = atob(cleanBase64);
          const byteNumbers = new Uint8Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) byteNumbers[i] = byteCharacters.charCodeAt(i);
          const blob = new Blob([byteNumbers], { type: 'application/pdf' });
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = (path || 'report.pdf').split('/').pop() || 'report.pdf';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        } catch (e) {
          console.warn("Browser PDF fallback failed:", e);
        }
        return true;
      }
    },

    // Native OS Print Dialog (Tauri WebviewWindow::print)
    printCurrentWindow: async () => {
      const core = getTauriCore();
      if (!core) return false;
      try {
        return await core.invoke('print_current_window');
      } catch (e) {
        console.warn("printCurrentWindow IPC failed:", e);
        return false;
      }
    },

    // Native PDF print/viewer launch (writes temp PDF and opens in Preview / system PDF viewer)
    printPdfFile: async (base64Data, filename) => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        return await window.electronAPI.savePdfFile(base64Data, "MOBILE_SHARE_PATH:" + (filename || 'report.pdf'));
      }
      const core = getTauriCore();
      if (!core) return false;
      try {
        return await safeInvoke('print_pdf_file', {
          base64_data: base64Data,
          base64Data,
          filename: filename || 'report.pdf'
        }, 15000);
      } catch (e) {
        console.warn("printPdfFile IPC failed:", e);
        return false;
      }
    },

    // Excel (.xlsx) file saver
    saveXlsxFile: async (base64Data, path) => {
      const isMobile = window.isMobilePlatform() || isCapacitor();
      if (isMobile) {
        const rawFilename = (path && path.startsWith("MOBILE_SHARE_PATH:"))
          ? path.substring("MOBILE_SHARE_PATH:".length)
          : (path || 'report.xlsx');
        const filename = rawFilename.split('/').pop() || 'report.xlsx';
        let cleanBase64 = base64Data || '';
        if (cleanBase64.includes(',')) cleanBase64 = cleanBase64.split(',')[1];

        // 1. Capacitor Native Filesystem + Share Sheet
        const fs = getCapacitorPlugin('Filesystem');
        const share = getCapacitorPlugin('Share');
        if (fs && share) {
          try {
            const writeRes = await fs.writeFile({
              path: filename,
              data: cleanBase64,
              directory: 'CACHE',
              recursive: true
            });
            if (writeRes && writeRes.uri) {
              await share.share({
                title: filename,
                url: writeRes.uri,
                dialogTitle: 'Share ' + filename
              });
              return true;
            }
          } catch (capShareErr) {
            console.warn("Capacitor share failed, trying Web Share fallback:", capShareErr);
          }
        }

        // 2. Web Share API fallback
        try {
          const byteCharacters = atob(cleanBase64);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          const blob = new Blob([byteArray], { type: mimeType });
          if (navigator.canShare && navigator.share) {
            const file = new File([blob], filename, { type: mimeType });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({ files: [file], title: filename, text: 'Exported from Jewel Vault' });
              return true;
            }
          }
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
          return true;
        } catch (e) {
          if (e.name === 'AbortError') return true;
          console.error("Mobile share/save XLSX failed:", e);
          if (window.UI) UI.showToast("Failed to save Excel file: " + e.message, true);
          return false;
        }
      } else {
        const core = getTauriCore();
        if (core) {
          return await safeInvoke('save_pdf_file', { base64_data: base64Data, base64Data, path }, 60000);
        }
        // Browser download fallback
        try {
          let cleanBase64 = base64Data || '';
          if (cleanBase64.includes(',')) cleanBase64 = cleanBase64.split(',')[1];
          const byteCharacters = atob(cleanBase64);
          const byteNumbers = new Uint8Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) byteNumbers[i] = byteCharacters.charCodeAt(i);
          const blob = new Blob([byteNumbers], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = (path || 'report.xlsx').split('/').pop() || 'report.xlsx';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        } catch (e) {
          console.warn("Browser XLSX fallback failed:", e);
        }
        return true;
      }
    },

    // Real-time Database File Change Hook (Tauri Events)
    onDatabaseChanged: (callback) => {
      try {
        if (window.__TAURI__ && window.__TAURI__.event && typeof window.__TAURI__.event.listen === 'function') {
          window.__TAURI__.event.listen('database-file-changed', (event) => {
            console.log("📝 Database changed externally, reloading:", event.payload);
            callback(event.payload);
          });
        }
      } catch (e) {
        console.warn("Event listener not registered:", e);
      }
    }
  };

  // Capacitor iOS: Handle files opened via "Open in Jewel Vault" from OneDrive or Files app
  if (isCapacitor() && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    try {
      window.Capacitor.Plugins.App.addListener('appUrlOpen', async (data) => {
        if (data && data.url) {
          try {
            console.log("💎 Jewel Vault received external file URL:", data.url);
            if (window.UI && typeof window.UI.showToast === 'function') {
              window.UI.showToast("Importing database from OneDrive...", false);
            }
            const response = await fetch(data.url);
            const arrayBuffer = await response.arrayBuffer();
            if (arrayBuffer && arrayBuffer.byteLength > 0) {
              const jsonString = await parseVaultPayload(arrayBuffer);
              if (jsonString) {
                const fileName = data.url.split('/').pop() || 'jewel_vault_stock.db';
                await idbSet("vault_" + fileName, jsonString);
                await idbSet("vault_jewel_vault_stock.db", jsonString);
                await idbSet("lastActiveDbPath", fileName);
                await idbSet("lastActiveDbPayload", jsonString);
                if (window.Startup && typeof window.Startup.bootstrapDatabase === 'function') {
                  await window.Startup.bootstrapDatabase(fileName);
                }
              }
            }
          } catch (urlErr) {
            console.warn("appUrlOpen handling note:", urlErr);
          }
        }
      });
    } catch (_) {}
  }
})();
