/**
 * Broker / Client / Manufacturer Directory for Jewel Vault
 *
 * ContactsService  — pure, DOM-free logic (unit-testable in Node):
 *   • name normalization & placeholder detection ("—", "Direct Sale", …)
 *   • discovery of names already typed into memos, sales and catalog items
 *   • per-contact statement (goods out on memo, overdue, sales) across all 3 suites
 *   • duplicate / near-duplicate detection ("Vinamra" vs "vinamra " vs "Vinamara")
 *   • rename / merge planning that rewrites every record so all devices converge
 *
 * ContactsController — Directory tab UI, contact editor, statement + PDF,
 *   duplicate merge tool, shared name autocomplete and "Did you mean…?" hints.
 *
 * Records keep storing plain names (backwards compatible with every existing
 * memo/sale). Contacts link to them by normalized name + aliases, and merges
 * rewrite the stored names to the canonical spelling.
 */

(function (root) {
  'use strict';

  const ROLES = ['broker', 'client', 'manufacturer'];
  const ROLE_LABELS = { broker: 'Broker', client: 'Client', manufacturer: 'Manufacturer' };

  const PLACEHOLDER_NAMES = new Set([
    '', '-', '—', '–', 'n/a', 'na', 'none', 'nil', 'null', 'undefined',
    'direct sale', 'direct', 'walk-in', 'walk in', 'walkin', 'unknown', 'client'
  ]);

  /**
   * Where names live today. collectionKey is accepted by DBManager.saveItem().
   */
  const NAME_SOURCES = [
    { dbKey: 'jewelryMemos', collectionKey: 'jewelryMemos', field: 'personName', role: 'client', suite: 'jewelry' },
    { dbKey: 'jewelryMemos', collectionKey: 'jewelryMemos', field: 'brokerName', role: 'broker', suite: 'jewelry' },
    { dbKey: 'jewelrySales', collectionKey: 'jewelrySales', field: 'customerName', role: 'client', suite: 'jewelry' },
    { dbKey: 'jewelrySales', collectionKey: 'jewelrySales', field: 'brokerName', role: 'broker', suite: 'jewelry' },
    { dbKey: 'memos', collectionKey: 'memos', field: 'brokerName', role: 'broker', suite: 'emerald' },
    { dbKey: 'memos', collectionKey: 'memos', field: 'clientName', role: 'client', suite: 'emerald' },
    { dbKey: 'jewelStoneMemos', collectionKey: 'jewelStoneMemos', field: 'manufacturerName', role: 'manufacturer', suite: 'stone' },
    { dbKey: 'items', collectionKey: 'items', field: 'issuedTo', role: 'client', suite: 'jewelry' },
    { dbKey: 'items', collectionKey: 'items', field: 'issuedBroker', role: 'broker', suite: 'jewelry' },
    { dbKey: 'items', collectionKey: 'items', field: 'soldTo', role: 'client', suite: 'jewelry' },
    { dbKey: 'items', collectionKey: 'items', field: 'soldBroker', role: 'broker', suite: 'jewelry' }
  ];

  /** Name fields that may also appear on line items nested inside memo/sale records */
  const NESTED_NAME_FIELDS = ['issuedTo', 'issuedBroker', 'soldTo', 'soldBroker', 'customerName', 'brokerName', 'personName', 'clientName', 'manufacturerName'];

  const ContactsService = {
    ROLES,
    ROLE_LABELS,
    NAME_SOURCES,

    // ───────────────────────────── Name helpers ─────────────────────────────
    normalizeName(raw) {
      if (raw === undefined || raw === null) return '';
      let s = String(raw);
      if (typeof s.normalize === 'function') s = s.normalize('NFKC');
      s = s.toLowerCase().replace(/[.,'"`()\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
      return PLACEHOLDER_NAMES.has(s) ? '' : s;
    },

    cleanDisplayName(raw) {
      return String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim();
    },

    compactKey(raw) {
      return this.normalizeName(raw).replace(/[^a-z0-9]/g, '');
    },

    isPlaceholder(raw) {
      return this.normalizeName(raw) === '';
    },

    levenshtein(a, b, maxDist = 3) {
      if (a === b) return 0;
      const la = a.length;
      const lb = b.length;
      if (Math.abs(la - lb) > maxDist) return maxDist + 1;
      let prev = new Array(lb + 1);
      for (let j = 0; j <= lb; j++) prev[j] = j;
      for (let i = 1; i <= la; i++) {
        const cur = [i];
        let rowMin = i;
        for (let j = 1; j <= lb; j++) {
          const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
          if (cur[j] < rowMin) rowMin = cur[j];
        }
        if (rowMin > maxDist) return maxDist + 1;
        prev = cur;
      }
      return prev[lb];
    },

    /**
     * Two names are "probably the same person" if, ignoring case/spaces/punctuation,
     * they are identical, or differ by a small typo relative to their length.
     */
    isLikelySameName(a, b) {
      const ca = this.compactKey(a);
      const cb = this.compactKey(b);
      if (!ca || !cb) return false;
      if (ca === cb) return true;
      const minLen = Math.min(ca.length, cb.length);
      if (minLen < 5) return false;
      const allowed = minLen >= 9 ? 2 : 1;
      return this.levenshtein(ca, cb, allowed) <= allowed;
    },

    _recordDate(rec) {
      if (!rec) return '';
      const d = rec.saleDate || rec.date || rec.soldDate || rec.closedAt || rec.createdAt || rec.updatedAt || '';
      return String(d).split('T')[0];
    },

    _arr(db, key) {
      return (db && Array.isArray(db[key])) ? db[key].filter(r => r && typeof r === 'object') : [];
    },

    _jewelryMemos(db) {
      // Mirror DBManager.getJewelryMemos() filtering of misallocated log entries
      return this._arr(db, 'jewelryMemos').filter(m => !m.action && !m.targetId && !(m.details && m.suite));
    },

    // ─────────────────────────── Contact lookups ────────────────────────────
    getContacts(db) {
      return this._arr(db, 'contacts').filter(c => c.id && c.name);
    },

    getContactKeys(contact) {
      const keys = new Set();
      if (!contact) return keys;
      const k = this.normalizeName(contact.name);
      if (k) keys.add(k);
      (Array.isArray(contact.aliases) ? contact.aliases : []).forEach(a => {
        const ak = this.normalizeName(a);
        if (ak) keys.add(ak);
      });
      return keys;
    },

    buildContactLookup(db) {
      const map = new Map();
      this.getContacts(db).forEach(c => {
        this.getContactKeys(c).forEach(k => {
          if (!map.has(k)) map.set(k, c);
        });
      });
      return map;
    },

    findContactByName(db, name) {
      const key = this.normalizeName(name);
      if (!key) return null;
      return this.buildContactLookup(db).get(key) || null;
    },

    // ───────────────────── Names already used in records ────────────────────
    /**
     * Returns Map<normalizedKey, { key, display, variants: Map<display,count>, roles:Set, count, lastDate }>
     */
    collectRecordNames(db) {
      const out = new Map();
      for (const src of NAME_SOURCES) {
        const records = src.dbKey === 'jewelryMemos' ? this._jewelryMemos(db) : this._arr(db, src.dbKey);
        for (const rec of records) {
          const raw = rec[src.field];
          const key = this.normalizeName(raw);
          if (!key) continue;
          const display = this.cleanDisplayName(raw);
          if (!out.has(key)) {
            out.set(key, { key, display, variants: new Map(), roles: new Set(), count: 0, lastDate: '' });
          }
          const entry = out.get(key);
          entry.variants.set(display, (entry.variants.get(display) || 0) + 1);
          entry.roles.add(src.role);
          entry.count += 1;
          const d = this._recordDate(rec);
          if (d && d > entry.lastDate) entry.lastDate = d;
        }
      }
      // Choose the most frequently typed spelling (ties → the one with more capital letters, i.e. "proper" casing)
      out.forEach(entry => {
        let best = entry.display;
        let bestCount = -1;
        entry.variants.forEach((cnt, disp) => {
          const caps = (disp.match(/[A-Z]/g) || []).length;
          const bestCaps = (best.match(/[A-Z]/g) || []).length;
          if (cnt > bestCount || (cnt === bestCount && caps > bestCaps)) {
            best = disp;
            bestCount = cnt;
          }
        });
        entry.display = best;
      });
      return out;
    },

    /** Names typed in memos/sales that are not yet in the Directory */
    getUnlinkedNames(db) {
      const lookup = this.buildContactLookup(db);
      const names = this.collectRecordNames(db);
      const unlinked = [];
      names.forEach((entry, key) => {
        if (!lookup.has(key)) unlinked.push(entry);
      });
      return unlinked.sort((a, b) => b.count - a.count || a.display.localeCompare(b.display));
    },

    generateId() {
      return 'contact_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    },

    createContact(fields = {}) {
      const now = new Date().toISOString();
      const roles = (Array.isArray(fields.roles) ? fields.roles : []).filter(r => ROLES.includes(r));
      return {
        id: fields.id || this.generateId(),
        name: this.cleanDisplayName(fields.name),
        roles: Array.from(new Set(roles)),
        phone: this.cleanDisplayName(fields.phone),
        email: this.cleanDisplayName(fields.email),
        city: this.cleanDisplayName(fields.city),
        gstin: this.cleanDisplayName(fields.gstin).toUpperCase(),
        notes: String(fields.notes || '').trim(),
        aliases: Array.from(new Set((fields.aliases || []).map(a => this.cleanDisplayName(a)).filter(Boolean))),
        createdAt: fields.createdAt || now,
        updatedAt: now
      };
    },

    /**
     * Build contact objects (not yet persisted) for every unlinked record name.
     * Spelling variants of the same normalized name collapse into one contact with aliases.
     */
    buildSeedContacts(db) {
      return this.getUnlinkedNames(db).map(entry => {
        const aliases = Array.from(entry.variants.keys()).filter(v => v !== entry.display);
        return this.createContact({ name: entry.display, roles: Array.from(entry.roles), aliases });
      });
    },

    // ───────────────────────────── Statement ────────────────────────────────
    _agingFor(memo, opts) {
      const threshold = Number.isFinite(Number(opts && opts.overdueDays)) ? Number(opts.overdueDays) : null;
      const refDate = opts && opts.now ? opts.now : null;
      const core = (opts && opts.memoCore) || root.MemoCore;
      if (core && typeof core.getAgingInfo === 'function') {
        return core.getAgingInfo(memo, threshold, refDate);
      }
      const dateStr = memo.date || (memo.createdAt ? String(memo.createdAt).split('T')[0] : '');
      const d = new Date(String(dateStr).includes('T') ? dateStr : `${dateStr}T00:00:00`);
      const today = refDate ? new Date(refDate) : new Date();
      today.setHours(0, 0, 0, 0);
      const daysOpen = isNaN(d.getTime()) ? 0 : Math.max(0, Math.floor((today - d) / 86400000));
      const t = threshold !== null ? threshold : 7;
      return { daysOpen, isOverdue: memo.status === 'open' && daysOpen > t, threshold: t };
    },

    /**
     * Complete activity for a contact across Jewelry, Emerald and Loose Stone suites.
     * opts: { now, overdueDays, memoCore }
     */
    getContactActivity(db, contact, opts = {}) {
      const keys = this.getContactKeys(contact);
      const matches = (v) => keys.has(this.normalizeName(v));
      const openGoods = [];
      const memos = [];
      const sales = [];
      const rolesSeen = new Set();
      const emeraldsById = new Map(this._arr(db, 'emeralds').map(e => [String(e.id), e]));

      // Jewelry memos
      for (const memo of this._jewelryMemos(db)) {
        const asClient = matches(memo.personName);
        const asBroker = matches(memo.brokerName);
        if (!asClient && !asBroker) continue;
        const role = asBroker && asClient ? 'broker & client' : (asBroker ? 'broker' : 'client');
        if (asClient) rolesSeen.add('client');
        if (asBroker) rolesSeen.add('broker');
        const aging = this._agingFor(memo, opts);
        let openValue = 0;
        let openCount = 0;
        if (memo.status === 'open') {
          (memo.items || []).forEach(it => {
            if (!it) return;
            const st = String(it.status || 'open').toLowerCase();
            if (st !== 'open') return;
            const value = Number(it.sellingPrice || 0);
            openValue += value;
            openCount += 1;
            openGoods.push({
              suite: 'jewelry', memoId: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
              daysOpen: aging.daysOpen, isOverdue: aging.isOverdue, role,
              label: it.name || 'Jewelry piece', ref: it.sku || '', carats: 0, pieces: 1, value
            });
          });
        }
        memos.push({
          suite: 'jewelry', id: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
          status: memo.status || 'open', role, daysOpen: aging.daysOpen, isOverdue: aging.isOverdue && openCount > 0,
          openValue, openCarats: 0, openItems: openCount
        });
      }

      // Jewelry sales
      for (const sale of this._arr(db, 'jewelrySales')) {
        const asClient = matches(sale.customerName);
        const asBroker = matches(sale.brokerName);
        if (!asClient && !asBroker) continue;
        if (asClient) rolesSeen.add('client');
        if (asBroker) rolesSeen.add('broker');
        sales.push({
          suite: 'jewelry', id: sale.id, date: sale.saleDate || (sale.createdAt ? String(sale.createdAt).split('T')[0] : ''),
          ref: sale.saleNumber || '', label: [sale.name, sale.sku].filter(Boolean).join(' · ') || 'Jewelry sale',
          role: asBroker && asClient ? 'broker & client' : (asBroker ? 'broker' : 'client'),
          value: Number(sale.soldPrice || 0), carats: 0
        });
      }

      // Emerald memos (goods out + sales recorded on the memo)
      for (const memo of this._arr(db, 'memos')) {
        const asBroker = matches(memo.brokerName);
        const asClient = matches(memo.clientName);
        if (!asBroker && !asClient) continue;
        if (asClient) rolesSeen.add('client');
        if (asBroker) rolesSeen.add('broker');
        const role = asBroker && asClient ? 'broker & client' : (asBroker ? 'broker' : 'client');
        const aging = this._agingFor(memo, opts);
        let openValue = 0;
        let openCarats = 0;
        let openItems = 0;
        if (memo.status === 'open') {
          (memo.items || []).forEach(it => {
            if (!it) return;
            const remCts = Math.max(0, Number(((it.carats || 0) - (it.returnedCarats || 0) - (it.soldCarats || 0)).toFixed(3)));
            if (remCts <= 0.001) return;
            const remPcs = Math.max(0, (it.pieces || 0) - (it.returnedPieces || 0) - (it.soldPieces || 0));
            const emerald = emeraldsById.get(String(it.emeraldId));
            const rate = Number((emerald && emerald.pricePerCarat) || it.pricePerCarat || 0);
            const value = Math.round(remCts * rate);
            const snap = it.emeraldSnapshot || {};
            openValue += value;
            openCarats += remCts;
            openItems += 1;
            openGoods.push({
              suite: 'emerald', memoId: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
              daysOpen: aging.daysOpen, isOverdue: aging.isOverdue, role,
              label: `Pudia #${snap.color || (emerald && emerald.color) || '?'}${snap.group ? ' · ' + snap.group : ''}`,
              ref: snap.shape || '', carats: remCts, pieces: remPcs, value
            });
          });
        }
        memos.push({
          suite: 'emerald', id: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
          status: memo.status || 'open', role, daysOpen: aging.daysOpen, isOverdue: aging.isOverdue && openItems > 0,
          openValue, openCarats: Number(openCarats.toFixed(3)), openItems
        });

        const history = Array.isArray(memo.saleHistory) ? memo.saleHistory : [];
        if (history.length > 0) {
          history.forEach((h, idx) => {
            if (!h) return;
            const cts = Number(h.carats || 0);
            const val = (h.value !== null && h.value !== undefined && h.value !== '')
              ? Number(h.value)
              : Math.round(Number(h.rate || 0) * cts);
            sales.push({
              suite: 'emerald', id: `${memo.id}_h${idx}`, date: String(h.date || memo.saleDate || memo.closedAt || memo.date || '').split('T')[0],
              ref: memo.memoNumber || '', label: `Emerald sale · ${cts.toFixed(2)} cts`, role, value: val || 0, carats: cts
            });
          });
        } else {
          const soldCts = (memo.items || []).reduce((s, it) => s + Number((it && it.soldCarats) || 0), 0);
          if (soldCts > 0.001) {
            sales.push({
              suite: 'emerald', id: `${memo.id}_sale`, date: String(memo.saleDate || memo.closedAt || memo.date || '').split('T')[0],
              ref: memo.memoNumber || '', label: `Emerald sale · ${soldCts.toFixed(2)} cts`, role,
              value: memo.saleRate ? Math.round(Number(memo.saleRate) * soldCts) : 0, carats: Number(soldCts.toFixed(3))
            });
          }
        }
      }

      // Loose stone memos issued to manufacturers
      for (const memo of this._arr(db, 'jewelStoneMemos')) {
        if (!matches(memo.manufacturerName)) continue;
        rolesSeen.add('manufacturer');
        const aging = this._agingFor(memo, opts);
        let openCarats = 0;
        let openItems = 0;
        if (memo.status === 'open') {
          (memo.items || []).forEach(it => {
            if (!it) return;
            const remCts = Math.max(0, Number(((it.carats || 0) - (it.returnedCarats || 0) - (it.mountedCarats || 0)).toFixed(3)));
            if (remCts <= 0.001) return;
            const remPcs = Math.max(0, (it.pieces || 0) - (it.returnedPieces || 0) - (it.mountedPieces || 0));
            const snap = it.stoneSnapshot || it.snapshot || {};
            openCarats += remCts;
            openItems += 1;
            openGoods.push({
              suite: 'stone', memoId: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
              daysOpen: aging.daysOpen, isOverdue: aging.isOverdue, role: 'manufacturer',
              label: snap.type || it.type || 'Loose stone', ref: snap.group || snap.packetNumber || it.packetNumber || '',
              carats: remCts, pieces: remPcs, value: 0
            });
          });
        }
        memos.push({
          suite: 'stone', id: memo.id, memoNumber: memo.memoNumber || '', date: memo.date || '',
          status: memo.status || 'open', role: 'manufacturer', daysOpen: aging.daysOpen, isOverdue: aging.isOverdue && openItems > 0,
          openValue: 0, openCarats: Number(openCarats.toFixed(3)), openItems
        });
      }

      const openMemos = memos.filter(m => m.status === 'open' && m.openItems > 0);
      const dates = [...memos.map(m => m.date), ...sales.map(s => s.date)].filter(Boolean).sort();

      openGoods.sort((a, b) => b.daysOpen - a.daysOpen);
      memos.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      sales.sort((a, b) => String(b.date).localeCompare(String(a.date)));

      return {
        openGoods,
        memos,
        sales,
        rolesSeen: Array.from(rolesSeen),
        summary: {
          openMemoCount: openMemos.length,
          overdueMemoCount: openMemos.filter(m => m.isOverdue).length,
          maxDaysOpen: openMemos.reduce((mx, m) => Math.max(mx, m.daysOpen), 0),
          openValue: Math.round(openGoods.reduce((s, g) => s + (g.value || 0), 0)),
          openCarats: Number(openGoods.reduce((s, g) => s + (g.carats || 0), 0).toFixed(3)),
          openPieces: openGoods.reduce((s, g) => s + (g.pieces || 0), 0),
          salesCount: sales.length,
          salesValue: Math.round(sales.reduce((s, x) => s + (x.value || 0), 0)),
          totalMemos: memos.length,
          firstActivity: dates[0] || '',
          lastActivity: dates[dates.length - 1] || ''
        }
      };
    },

    // ─────────────────────────── Duplicate finder ───────────────────────────
    _pairKey(a, b) {
      return [a, b].sort().join('|');
    },

    /**
     * Groups of names (contacts and/or unlinked record names) that probably refer to the same person.
     * Each group: { members: [{ key, display, count, contactId|null, keys:[] }] }
     */
    findDuplicateGroups(db, dismissedPairs = []) {
      const dismissed = new Set(dismissedPairs || []);
      const recordNames = this.collectRecordNames(db);
      const nodes = [];
      const coveredKeys = new Set();

      this.getContacts(db).forEach(c => {
        const keys = Array.from(this.getContactKeys(c));
        keys.forEach(k => coveredKeys.add(k));
        const count = keys.reduce((s, k) => s + ((recordNames.get(k) && recordNames.get(k).count) || 0), 0);
        nodes.push({ key: this.normalizeName(c.name), display: c.name, count, contactId: c.id, keys });
      });
      recordNames.forEach((entry, key) => {
        if (coveredKeys.has(key)) return;
        nodes.push({ key, display: entry.display, count: entry.count, contactId: null, keys: [key] });
      });

      // Union-find over likely-same pairs
      const parent = nodes.map((_, i) => i);
      const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          if (dismissed.has(this._pairKey(nodes[i].key, nodes[j].key))) continue;
          const same = nodes[i].keys.some(a => nodes[j].keys.some(b => this.isLikelySameName(a, b)));
          if (same) parent[find(i)] = find(j);
        }
      }
      const groups = new Map();
      nodes.forEach((n, i) => {
        const r = find(i);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(n);
      });
      return Array.from(groups.values())
        .filter(members => members.length > 1)
        .map(members => ({
          members: members.sort((a, b) => (b.contactId ? 1 : 0) - (a.contactId ? 1 : 0) || b.count - a.count)
        }));
    },

    /** Best existing contact / spelling to suggest while typing a new name */
    suggestExisting(db, typedName) {
      const key = this.normalizeName(typedName);
      if (!key) return null;
      const contact = this.findContactByName(db, typedName);
      if (contact) return null; // exact match — nothing to suggest
      const recordNames = this.collectRecordNames(db);
      if (recordNames.has(key)) return null; // already used verbatim before
      for (const c of this.getContacts(db)) {
        for (const k of this.getContactKeys(c)) {
          if (this.isLikelySameName(k, key)) return c.name;
        }
      }
      let best = null;
      recordNames.forEach(entry => {
        if (!best && this.isLikelySameName(entry.key, key)) best = entry.display;
      });
      return best;
    },

    // ─────────────────────────── Rename / merge ─────────────────────────────
    /**
     * Plan (without mutating) every record field that should change so names in
     * `fromNames` become `toName`. Includes nested memo line items.
     * Returns [{ collectionKey, record, changes: [{ path, field, oldValue, itemIndex }] }]
     */
    planRename(db, fromNames, toName) {
      const target = this.cleanDisplayName(toName);
      const fromKeys = new Set((fromNames || []).map(n => this.normalizeName(n)).filter(Boolean));
      if (!target || fromKeys.size === 0) return [];
      const plan = new Map();
      const addChange = (collectionKey, record, change) => {
        const id = `${collectionKey}::${record.id || ''}`;
        if (!plan.has(id)) plan.set(id, { collectionKey, record, changes: [] });
        plan.get(id).changes.push(change);
      };
      const shouldChange = (v) => typeof v === 'string' && fromKeys.has(this.normalizeName(v)) && v !== target;

      const seenCollections = new Set();
      for (const src of NAME_SOURCES) {
        const records = this._arr(db, src.dbKey);
        for (const rec of records) {
          if (shouldChange(rec[src.field])) {
            addChange(src.collectionKey, rec, { path: src.field, field: src.field, oldValue: rec[src.field], itemIndex: null });
          }
        }
        if (seenCollections.has(src.dbKey) || src.dbKey === 'items') continue;
        seenCollections.add(src.dbKey);
        for (const rec of records) {
          if (!Array.isArray(rec.items)) continue;
          rec.items.forEach((it, idx) => {
            if (!it || typeof it !== 'object') return;
            NESTED_NAME_FIELDS.forEach(f => {
              if (shouldChange(it[f])) {
                addChange(src.collectionKey, rec, { path: `items[${idx}].${f}`, field: f, oldValue: it[f], itemIndex: idx });
              }
            });
          });
        }
      }
      return Array.from(plan.values()).filter(p => p.record && p.record.id);
    },

    /** Mutates records in a plan to the new name. Returns number of fields changed. */
    applyRenamePlanInMemory(plan, toName) {
      const target = this.cleanDisplayName(toName);
      let changed = 0;
      (plan || []).forEach(p => {
        p.changes.forEach(ch => {
          if (ch.itemIndex === null || ch.itemIndex === undefined) {
            p.record[ch.field] = target;
          } else if (p.record.items && p.record.items[ch.itemIndex]) {
            p.record.items[ch.itemIndex][ch.field] = target;
          }
          changed += 1;
        });
      });
      return changed;
    },

    /**
     * Combine several contacts (and/or raw names) into one contact object.
     * Returns { primary, removeIds, renameFrom }
     */
    buildMerge(db, members, canonicalName) {
      const name = this.cleanDisplayName(canonicalName);
      const contactsById = new Map(this.getContacts(db).map(c => [c.id, c]));
      const memberContacts = members.map(m => m.contactId && contactsById.get(m.contactId)).filter(Boolean);
      const base = memberContacts[0] || null;
      const allNames = new Set();
      members.forEach(m => {
        if (m.display) allNames.add(this.cleanDisplayName(m.display));
        const c = m.contactId && contactsById.get(m.contactId);
        if (c) {
          allNames.add(c.name);
          (c.aliases || []).forEach(a => allNames.add(a));
        }
      });
      const recordNames = this.collectRecordNames(db);
      const rolesUnion = new Set();
      memberContacts.forEach(c => (c.roles || []).forEach(r => rolesUnion.add(r)));
      members.forEach(m => (m.keys || [m.key]).forEach(k => {
        const e = recordNames.get(k);
        if (e) {
          e.roles.forEach(r => rolesUnion.add(r));
          e.variants.forEach((_, disp) => allNames.add(disp));
        }
      }));
      const pick = (field) => {
        for (const c of memberContacts) if (c[field]) return c[field];
        return '';
      };
      const notes = memberContacts.map(c => c.notes).filter(Boolean);
      const aliases = Array.from(allNames).filter(n => n && this.normalizeName(n) && n !== name);
      const primary = this.createContact({
        id: base ? base.id : undefined,
        createdAt: base ? base.createdAt : undefined,
        name,
        roles: Array.from(rolesUnion),
        phone: pick('phone'),
        email: pick('email'),
        city: pick('city'),
        gstin: pick('gstin'),
        notes: Array.from(new Set(notes)).join('\n'),
        aliases
      });
      return {
        primary,
        removeIds: memberContacts.slice(1).map(c => c.id),
        renameFrom: Array.from(allNames)
      };
    }
  };

  // =========================================================================
  // UI Controller
  // =========================================================================
  const NAME_INPUT_ROLES = {
    'memo-broker-name': 'broker',
    'memo-client-name': 'client',
    'jewel-stone-memo-manufacturer-name': 'manufacturer',
    'jewelry-memo-person-name': 'client',
    'jewelry-memo-broker-name': 'broker',
    'jewelry-sale-customer-name': 'client',
    'jewelry-sale-broker-name': 'broker',
    'jewelry-batch-sale-customer-name': 'client',
    'jewelry-batch-sale-broker-name': 'broker'
  };

  const ContactsController = {
    _initialized: false,
    activeContactId: null,
    _statementCache: new Map(),

    _db() {
      return (root.DBManager && root.DBManager.database) ? root.DBManager.database : {};
    },

    _esc(s) {
      return (root.UI && typeof root.UI.escapeHtml === 'function')
        ? root.UI.escapeHtml(String(s === undefined || s === null ? '' : s))
        : String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },

    _inr(n) {
      return '₹' + Math.round(Number(n || 0)).toLocaleString('en-IN');
    },

    _fmtDate(d) {
      if (!d) return '—';
      const dt = new Date(String(d).includes('T') ? d : `${d}T00:00:00`);
      return isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    },

    _overdueDays() {
      if (root.MemoCore && typeof root.MemoCore.getOverdueThresholdDays === 'function') return root.MemoCore.getOverdueThresholdDays();
      return 7;
    },

    _dismissedPairs() {
      const s = (root.DBManager && typeof root.DBManager.getSettings === 'function') ? root.DBManager.getSettings() : {};
      return Array.isArray(s.contactsDismissedDuplicates) ? s.contactsDismissedDuplicates : [];
    },

    init() {
      if (this._initialized || typeof document === 'undefined') return;
      this._initialized = true;

      const on = (id, evt, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(evt, fn);
      };
      const debounce = (root.UI && typeof root.UI.debounce === 'function') ? (fn) => root.UI.debounce(fn, 180) : (fn) => fn;

      on('directory-search-input', 'input', debounce(() => this.render()));
      on('directory-filter-role', 'change', () => this.render());
      on('directory-sort', 'change', () => this.render());
      on('btn-directory-add-contact', 'click', () => this.openEditModal(null));
      on('btn-directory-empty-add', 'click', () => this.openEditModal(null));
      on('btn-directory-empty-import', 'click', () => this.importUnlinkedNames());
      on('btn-save-contact', 'click', () => this.saveContactFromForm());
      on('btn-contact-statement-edit', 'click', () => { if (this.activeContactId) this.openEditModal(this.activeContactId); });
      on('btn-contact-statement-pdf', 'click', () => { if (this.activeContactId) this.exportStatementPdf(this.activeContactId); });

      this.attachNameInputs();
    },

    // ─────────────────── Shared autocomplete + typo hints ───────────────────
    attachNameInputs() {
      if (typeof document === 'undefined') return;
      ROLES.forEach(role => {
        if (!document.getElementById(`contacts-datalist-${role}`)) {
          const dl = document.createElement('datalist');
          dl.id = `contacts-datalist-${role}`;
          document.body.appendChild(dl);
        }
      });
      Object.entries(NAME_INPUT_ROLES).forEach(([id, role]) => {
        const input = document.getElementById(id);
        if (!input || input.dataset.contactRole) return;
        input.dataset.contactRole = role;
        input.setAttribute('list', `contacts-datalist-${role}`);
        input.setAttribute('autocomplete', 'off');
        input.addEventListener('focus', () => this.refreshDatalist(role));
        input.addEventListener('change', () => this.showNameHint(input));
        input.addEventListener('input', () => this.clearNameHint(input));
      });
    },

    getNameSuggestions(role) {
      const db = this._db();
      const out = [];
      const seen = new Set();
      const push = (name) => {
        const k = ContactsService.normalizeName(name);
        if (!k || seen.has(k)) return;
        seen.add(k);
        out.push(ContactsService.cleanDisplayName(name));
      };
      const contacts = ContactsService.getContacts(db).slice().sort((a, b) => a.name.localeCompare(b.name));
      contacts.filter(c => (c.roles || []).includes(role)).forEach(c => push(c.name));
      contacts.filter(c => !(c.roles || []).length).forEach(c => push(c.name));
      const lookup = ContactsService.buildContactLookup(db);
      ContactsService.getUnlinkedNames(db)
        .filter(e => e.roles.has(role))
        .forEach(e => { if (!lookup.has(e.key)) push(e.display); });
      contacts.forEach(c => push(c.name));
      return out;
    },

    refreshDatalist(role) {
      const dl = document.getElementById(`contacts-datalist-${role}`);
      if (!dl) return;
      dl.replaceChildren();
      this.getNameSuggestions(role).forEach(name => {
        const opt = document.createElement('option');
        opt.value = name;
        dl.appendChild(opt);
      });
    },

    clearNameHint(input) {
      const next = input && input.nextElementSibling;
      if (next && next.classList && next.classList.contains('contact-name-hint')) next.remove();
    },

    showNameHint(input) {
      this.clearNameHint(input);
      const suggestion = ContactsService.suggestExisting(this._db(), input.value);
      if (!suggestion) return;
      const hint = document.createElement('div');
      hint.className = 'contact-name-hint';
      hint.setAttribute('role', 'status');
      hint.innerHTML = `Did you mean <button type="button" class="contact-name-hint-btn">${this._esc(suggestion)}</button>? <button type="button" class="contact-name-hint-dismiss" aria-label="Keep the name as typed">Keep as typed</button>`;
      hint.querySelector('.contact-name-hint-btn').addEventListener('click', () => {
        input.value = suggestion;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        this.clearNameHint(input);
      });
      hint.querySelector('.contact-name-hint-dismiss').addEventListener('click', () => this.clearNameHint(input));
      input.insertAdjacentElement('afterend', hint);
    },

    // ─────────────────────────── Directory list ─────────────────────────────
    _buildRows() {
      const db = this._db();
      const opts = { overdueDays: this._overdueDays() };
      return ContactsService.getContacts(db).map(c => {
        const activity = ContactsService.getContactActivity(db, c, opts);
        const roles = Array.from(new Set([...(c.roles || []), ...activity.rolesSeen]));
        return { contact: c, activity, roles };
      });
    },

    render() {
      if (typeof document === 'undefined') return;
      const tbody = document.getElementById('directory-list-tbody');
      if (!tbody) return;
      const db = this._db();

      const query = ContactsService.normalizeName((document.getElementById('directory-search-input') || {}).value || '');
      const roleFilter = (document.getElementById('directory-filter-role') || {}).value || '';
      const sortVal = (document.getElementById('directory-sort') || {}).value || 'outstanding';

      const allRows = this._buildRows();
      const unlinked = ContactsService.getUnlinkedNames(db);
      const dupGroups = ContactsService.findDuplicateGroups(db, this._dismissedPairs());

      // Metrics (whole directory, independent of filters)
      const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      setText('metric-directory-count', String(allRows.length));
      setText('metric-directory-with-goods', String(allRows.filter(r => r.activity.summary.openMemoCount > 0).length));
      setText('metric-directory-overdue', String(allRows.filter(r => r.activity.summary.overdueMemoCount > 0).length));
      setText('metric-directory-outstanding', this._inr(allRows.reduce((s, r) => s + r.activity.summary.openValue, 0)));

      this.renderBanners(unlinked, dupGroups);

      let rows = allRows.filter(r => {
        if (roleFilter === 'overdue') { if (r.activity.summary.overdueMemoCount === 0) return false; }
        else if (roleFilter === 'with-goods') { if (r.activity.summary.openMemoCount === 0) return false; }
        else if (roleFilter && !r.roles.includes(roleFilter)) return false;
        if (!query) return true;
        const hay = ContactsService.normalizeName([r.contact.name, ...(r.contact.aliases || []), r.contact.phone, r.contact.city, r.contact.gstin].join(' '));
        return hay.includes(query);
      });

      rows.sort((a, b) => {
        const sa = a.activity.summary;
        const sb = b.activity.summary;
        if (sortVal === 'name') return a.contact.name.localeCompare(b.contact.name);
        if (sortVal === 'recent') return String(sb.lastActivity).localeCompare(String(sa.lastActivity)) || a.contact.name.localeCompare(b.contact.name);
        if (sortVal === 'sales') return sb.salesValue - sa.salesValue || a.contact.name.localeCompare(b.contact.name);
        return (sb.overdueMemoCount - sa.overdueMemoCount) || (sb.openValue - sa.openValue) || (sb.openCarats - sa.openCarats) || a.contact.name.localeCompare(b.contact.name);
      });

      const emptyEl = document.getElementById('directory-empty-state');
      const emptyTitle = document.getElementById('directory-empty-title');
      const emptyDesc = document.getElementById('directory-empty-desc');
      const importBtn = document.getElementById('btn-directory-empty-import');
      tbody.replaceChildren();

      if (rows.length === 0) {
        if (emptyEl) emptyEl.classList.remove('hidden');
        const filtersActive = Boolean(query || roleFilter);
        if (emptyTitle) emptyTitle.textContent = filtersActive ? 'No matching contacts' : 'Your Directory is empty';
        if (emptyDesc) {
          emptyDesc.textContent = filtersActive
            ? 'No contacts match your search or filter.'
            : (unlinked.length > 0
              ? `${unlinked.length} broker/client name${unlinked.length === 1 ? ' is' : 's are'} already used in your memos and sales. Import them to start.`
              : 'Add your brokers, clients and manufacturers to track goods on memo and sales per person.');
        }
        if (importBtn) importBtn.classList.toggle('hidden', filtersActive || unlinked.length === 0);
        return;
      }
      if (emptyEl) emptyEl.classList.add('hidden');

      const fragment = document.createDocumentFragment();
      rows.forEach(({ contact, activity, roles }) => {
        const s = activity.summary;
        const tr = document.createElement('tr');
        tr.className = 'clickable-memo-row';
        tr.dataset.contactId = contact.id;
        const roleChips = roles.length
          ? roles.map(r => `<span class="contact-role-chip contact-role-${r}">${ROLE_LABELS[r] || r}</span>`).join(' ')
          : '<span style="color:var(--text-muted);font-size:12px;">—</span>';
        const openParts = [];
        if (s.openValue > 0) openParts.push(this._inr(s.openValue));
        if (s.openCarats > 0) openParts.push(`${s.openCarats.toFixed(2)} cts`);
        const openHtml = s.openMemoCount > 0
          ? `<div style="font-weight:700;">${openParts.join(' · ') || `${s.openPieces} pcs`}</div><div style="font-size:11px;color:var(--text-muted);">${s.openMemoCount} open memo${s.openMemoCount === 1 ? '' : 's'}</div>`
          : '<span style="color:var(--text-muted);">Nothing out</span>';
        const overdueHtml = s.overdueMemoCount > 0
          ? `<span class="badge-overdue" style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;background:rgba(239,68,68,0.15);color:#ef4444;border:1px solid rgba(239,68,68,0.3);">🚨 ${s.overdueMemoCount} · ${s.maxDaysOpen}d</span>`
          : (s.openMemoCount > 0 ? `<span style="font-size:12px;color:var(--text-muted);">${s.maxDaysOpen}d max</span>` : '<span style="color:var(--text-muted);">—</span>');
        const subline = [contact.phone, contact.city].filter(Boolean).map(v => this._esc(v)).join(' · ');

        tr.innerHTML = `
          <td data-label="Name"><div style="font-weight:700;">${this._esc(contact.name)}</div>${subline ? `<div style="font-size:11px;color:var(--text-muted);">${subline}</div>` : ''}</td>
          <td data-label="Role">${roleChips}</td>
          <td data-label="Out on Memo">${openHtml}</td>
          <td data-label="Overdue">${overdueHtml}</td>
          <td data-label="Sales" style="text-align:right;">${s.salesCount > 0 ? `<div style="font-weight:700;">${this._inr(s.salesValue)}</div><div style="font-size:11px;color:var(--text-muted);">${s.salesCount} sale${s.salesCount === 1 ? '' : 's'}</div>` : '<span style="color:var(--text-muted);">—</span>'}</td>
          <td data-label="Last Activity">${this._fmtDate(s.lastActivity)}</td>
          <td data-label="Actions">
            <div class="row-actions-compact" style="display:flex;gap:6px;align-items:center;justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-small btn-contact-view">Statement</button>
              <div class="row-overflow-wrap" style="position:relative;">
                <button type="button" class="btn btn-secondary btn-small btn-row-overflow" aria-label="More actions for ${this._esc(contact.name)}" aria-haspopup="true">⋯</button>
                <div class="row-overflow-menu hidden" role="menu">
                  <button type="button" class="toolbar-overflow-item btn-contact-edit" role="menuitem">Edit details</button>
                  <button type="button" class="toolbar-overflow-item btn-contact-delete" role="menuitem" style="color:var(--danger-red);">Remove from Directory</button>
                </div>
              </div>
            </div>
          </td>`;

        tr.addEventListener('click', (e) => {
          if (e.target.closest('button, a, .row-overflow-wrap')) return;
          this.openStatement(contact.id);
        });
        tr.querySelector('.btn-contact-view').addEventListener('click', () => this.openStatement(contact.id));
        const menu = tr.querySelector('.row-overflow-menu');
        tr.querySelector('.btn-row-overflow').addEventListener('click', (e) => {
          e.stopPropagation();
          document.querySelectorAll('.row-overflow-menu:not(.hidden)').forEach(m => { if (m !== menu) m.classList.add('hidden'); });
          menu.classList.toggle('hidden');
        });
        tr.querySelector('.btn-contact-edit').addEventListener('click', () => { menu.classList.add('hidden'); this.openEditModal(contact.id); });
        tr.querySelector('.btn-contact-delete').addEventListener('click', () => { menu.classList.add('hidden'); this.deleteContact(contact.id); });
        fragment.appendChild(tr);
      });
      tbody.appendChild(fragment);
    },

    renderBanners(unlinked, dupGroups) {
      const box = document.getElementById('directory-banners');
      if (!box) return;
      box.replaceChildren();
      const hasContacts = ContactsService.getContacts(this._db()).length > 0;

      if (unlinked.length > 0 && hasContacts) {
        const b = document.createElement('div');
        b.className = 'directory-banner';
        const preview = unlinked.slice(0, 4).map(e => this._esc(e.display)).join(', ');
        b.innerHTML = `<div><strong>${unlinked.length} name${unlinked.length === 1 ? '' : 's'} in your memos & sales ${unlinked.length === 1 ? 'is' : 'are'} not in the Directory yet</strong><div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${preview}${unlinked.length > 4 ? '…' : ''}</div></div><button type="button" class="btn btn-primary btn-small">Add ${unlinked.length === 1 ? 'it' : 'all'}</button>`;
        b.querySelector('button').addEventListener('click', () => this.importUnlinkedNames());
        box.appendChild(b);
      }
      if (dupGroups.length > 0) {
        const b = document.createElement('div');
        b.className = 'directory-banner directory-banner-warn';
        const sample = dupGroups[0].members.slice(0, 3).map(m => `“${this._esc(m.display)}”`).join(' / ');
        b.innerHTML = `<div><strong>${dupGroups.length} possible duplicate${dupGroups.length === 1 ? '' : 's'} found</strong><div style="font-size:12px;color:var(--text-muted);margin-top:2px;">e.g. ${sample}</div></div><button type="button" class="btn btn-secondary btn-small">Review & merge</button>`;
        b.querySelector('button').addEventListener('click', () => this.openMergeModal());
        box.appendChild(b);
      }
    },

    async importUnlinkedNames() {
      const db = this._db();
      const seeds = ContactsService.buildSeedContacts(db);
      if (seeds.length === 0) {
        if (root.UI) root.UI.showToast('All names in your records are already in the Directory.');
        return;
      }
      for (const c of seeds) {
        await root.DBManager.saveItem('contacts', c);
      }
      if (typeof root.DBManager.addLog === 'function') {
        root.DBManager.addLog('ADD', 'directory', 'Directory', `Imported ${seeds.length} contact(s) from existing memos and sales.`, []);
      }
      await root.DBManager.saveVault();
      if (root.UI) root.UI.showToast(`Added ${seeds.length} contact${seeds.length === 1 ? '' : 's'} to the Directory.`);
      this.render();
    },

    // ─────────────────────────── Add / edit contact ─────────────────────────
    openEditModal(contactId) {
      const db = this._db();
      const contact = contactId ? ContactsService.getContacts(db).find(c => c.id === contactId) : null;
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
      set('contact-edit-id', contact ? contact.id : '');
      set('contact-edit-name', contact ? contact.name : '');
      set('contact-edit-phone', contact ? contact.phone : '');
      set('contact-edit-email', contact ? contact.email : '');
      set('contact-edit-city', contact ? contact.city : '');
      set('contact-edit-gstin', contact ? contact.gstin : '');
      set('contact-edit-notes', contact ? contact.notes : '');
      ROLES.forEach(r => {
        const cb = document.getElementById(`contact-edit-role-${r}`);
        if (cb) cb.checked = Boolean(contact && (contact.roles || []).includes(r));
      });
      const aliasEl = document.getElementById('contact-edit-aliases');
      if (aliasEl) {
        const aliases = contact && contact.aliases && contact.aliases.length ? contact.aliases : [];
        aliasEl.textContent = aliases.length ? `Also matches: ${aliases.join(', ')}` : '';
        aliasEl.classList.toggle('hidden', aliases.length === 0);
      }
      const title = document.getElementById('contact-edit-title');
      if (title) title.textContent = contact ? 'Edit Contact' : 'Add Contact';
      root.UI.openModal('modal-contact-edit');
      setTimeout(() => { const n = document.getElementById('contact-edit-name'); if (n) n.focus(); }, 50);
    },

    async saveContactFromForm() {
      const db = this._db();
      const val = (id) => ((document.getElementById(id) || {}).value || '').trim();
      const id = val('contact-edit-id');
      const name = ContactsService.cleanDisplayName(val('contact-edit-name'));
      if (!ContactsService.normalizeName(name)) {
        root.UI.showToast('Please enter a valid name.', true);
        return;
      }
      const roles = ROLES.filter(r => { const cb = document.getElementById(`contact-edit-role-${r}`); return cb && cb.checked; });
      const gstin = val('contact-edit-gstin').toUpperCase();
      if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) {
        root.UI.showToast('GSTIN should be 15 letters/digits (leave blank if not known).', true);
        return;
      }

      const existing = id ? ContactsService.getContacts(db).find(c => c.id === id) : null;
      const clash = ContactsService.findContactByName(db, name);
      if (clash && (!existing || clash.id !== existing.id)) {
        root.UI.showToast(`“${clash.name}” is already in the Directory. Use Review & merge to combine contacts.`, true);
        return;
      }

      const contact = ContactsService.createContact({
        id: existing ? existing.id : undefined,
        createdAt: existing ? existing.createdAt : undefined,
        name,
        roles,
        phone: val('contact-edit-phone'),
        email: val('contact-edit-email'),
        city: val('contact-edit-city'),
        gstin,
        notes: val('contact-edit-notes'),
        aliases: existing ? (existing.aliases || []) : []
      });

      // Renaming an existing contact: offer to update every memo/sale that used the old spelling
      if (existing && existing.name !== name) {
        const oldNames = [existing.name, ...(existing.aliases || [])];
        const plan = ContactsService.planRename(db, oldNames, name);
        if (plan.length > 0) {
          const ok = await root.UI.confirm(
            `Also update ${plan.length} memo/sale record${plan.length === 1 ? '' : 's'} from “${existing.name}” to “${name}”? This keeps every device and report consistent.`,
            null,
            { title: 'Update records?', confirmText: 'Update records', cancelText: 'Only rename contact' }
          );
          if (ok) await this._commitRename(plan, name);
        }
        if (!contact.aliases.includes(existing.name)) contact.aliases.push(existing.name);
      }
      contact.aliases = contact.aliases.filter(a => a !== contact.name);

      await root.DBManager.saveItem('contacts', contact);
      if (typeof root.DBManager.addLog === 'function') {
        root.DBManager.addLog(existing ? 'EDIT' : 'ADD', contact.id, contact.name, `${existing ? 'Updated' : 'Added'} directory contact ${contact.name}.`, []);
      }
      await root.DBManager.saveVault();
      root.UI.closeModal('modal-contact-edit');
      root.UI.showToast(existing ? 'Contact updated.' : 'Contact added to Directory.');
      this.render();
      if (this.activeContactId === contact.id) this.renderStatement(contact.id);
    },

    async deleteContact(contactId) {
      const contact = ContactsService.getContacts(this._db()).find(c => c.id === contactId);
      if (!contact) return;
      const ok = await root.UI.confirm(
        `Remove “${contact.name}” from the Directory? Their memos and sales are NOT deleted, and the name will show up again under “not in the Directory yet”.`,
        null,
        { title: 'Remove contact?', confirmText: 'Remove', cancelText: 'Cancel' }
      );
      if (!ok) return;
      await root.DBManager.deleteItem('contacts', contactId);
      if (typeof root.DBManager.addLog === 'function') {
        root.DBManager.addLog('DELETE', contactId, contact.name, `Removed directory contact ${contact.name}.`, []);
      }
      await root.DBManager.saveVault();
      root.UI.showToast('Contact removed.');
      this.render();
    },

    async _commitRename(plan, toName) {
      ContactsService.applyRenamePlanInMemory(plan, toName);
      for (const p of plan) {
        p.record.updatedAt = new Date().toISOString();
        await root.DBManager.saveItem(p.collectionKey, p.record);
      }
      if (typeof root.DBManager.addLog === 'function') {
        root.DBManager.addLog('EDIT', 'directory', toName, `Renamed party to “${toName}” across ${plan.length} record(s).`, []);
      }
    },

    // ─────────────────────────── Merge duplicates ───────────────────────────
    openMergeModal() {
      this.renderMergeModal();
      root.UI.openModal('modal-contact-merge');
    },

    renderMergeModal() {
      const body = document.getElementById('contact-merge-body');
      if (!body) return;
      const groups = ContactsService.findDuplicateGroups(this._db(), this._dismissedPairs());
      body.replaceChildren();
      if (groups.length === 0) {
        body.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:20px 0;">No possible duplicates left. 🎉</p>';
        return;
      }
      const intro = document.createElement('p');
      intro.style.cssText = 'font-size:13px;color:var(--text-muted);margin:0 0 12px;';
      intro.textContent = 'Pick the correct spelling for each person. Merging updates every memo and sale to that spelling and combines contact details.';
      body.appendChild(intro);

      groups.forEach((group, gi) => {
        const card = document.createElement('div');
        card.className = 'contact-merge-group';
        const options = group.members.map((m, mi) => `
          <label class="contact-merge-option">
            <input type="radio" name="merge-group-${gi}" value="${mi}" ${mi === 0 ? 'checked' : ''}>
            <span style="font-weight:700;">${this._esc(m.display)}</span>
            <span style="font-size:11px;color:var(--text-muted);">${m.contactId ? 'In Directory · ' : ''}${m.count} record${m.count === 1 ? '' : 's'}</span>
          </label>`).join('');
        card.innerHTML = `${options}
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-small btn-merge-dismiss">Not the same</button>
            <button type="button" class="btn btn-primary btn-small btn-merge-apply">Merge</button>
          </div>`;
        card.querySelector('.btn-merge-apply').addEventListener('click', () => {
          const sel = card.querySelector(`input[name="merge-group-${gi}"]:checked`);
          const idx = sel ? Number(sel.value) : 0;
          this.applyMerge(group, group.members[idx].display);
        });
        card.querySelector('.btn-merge-dismiss').addEventListener('click', () => this.dismissGroup(group));
        body.appendChild(card);
      });
    },

    async applyMerge(group, canonicalName) {
      const db = this._db();
      const merge = ContactsService.buildMerge(db, group.members, canonicalName);
      const plan = ContactsService.planRename(db, merge.renameFrom, canonicalName);
      const ok = await root.UI.confirm(
        `Merge ${group.members.length} names into “${canonicalName}”?\n\n${plan.length} memo/sale record${plan.length === 1 ? '' : 's'} will be updated to this spelling.`,
        null,
        { title: 'Merge contacts?', confirmText: 'Merge', cancelText: 'Cancel' }
      );
      if (!ok) return;
      await this._commitRename(plan, canonicalName);
      await root.DBManager.saveItem('contacts', merge.primary);
      for (const id of merge.removeIds) {
        await root.DBManager.deleteItem('contacts', id);
      }
      await root.DBManager.saveVault();
      root.UI.showToast(`Merged into “${canonicalName}”.`);
      if (root.App && typeof root.App.refreshAllDisplays === 'function') root.App.refreshAllDisplays();
      this.renderMergeModal();
      this.render();
    },

    async dismissGroup(group) {
      const pairs = new Set(this._dismissedPairs());
      const keys = group.members.map(m => m.key);
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) pairs.add(ContactsService._pairKey(keys[i], keys[j]));
      }
      if (typeof root.DBManager.saveSettings === 'function') {
        await root.DBManager.saveSettings({ ...root.DBManager.getSettings(), contactsDismissedDuplicates: Array.from(pairs) });
      }
      this.renderMergeModal();
      this.render();
    },

    // ───────────────────────────── Statement ────────────────────────────────
    openStatement(contactId) {
      this.activeContactId = contactId;
      this.renderStatement(contactId);
      root.UI.openModal('modal-contact-statement');
    },

    renderStatement(contactId) {
      const db = this._db();
      const contact = ContactsService.getContacts(db).find(c => c.id === contactId);
      const body = document.getElementById('contact-statement-body');
      if (!contact || !body) return;
      const activity = ContactsService.getContactActivity(db, contact, { overdueDays: this._overdueDays() });
      const s = activity.summary;
      const roles = Array.from(new Set([...(contact.roles || []), ...activity.rolesSeen]));

      const title = document.getElementById('contact-statement-title');
      if (title) title.textContent = contact.name;
      const meta = document.getElementById('contact-statement-meta');
      if (meta) {
        const parts = [];
        if (roles.length) parts.push(roles.map(r => ROLE_LABELS[r] || r).join(' · '));
        if (contact.phone) parts.push(`<a href="tel:${this._esc(contact.phone.replace(/[^\d+]/g, ''))}">${this._esc(contact.phone)}</a>`);
        if (contact.city) parts.push(this._esc(contact.city));
        if (contact.gstin) parts.push(`GSTIN ${this._esc(contact.gstin)}`);
        meta.innerHTML = parts.join(' &nbsp;•&nbsp; ') || '<span style="color:var(--text-muted);">No contact details yet — use Edit to add phone, city or GSTIN.</span>';
      }

      const suiteLabel = { jewelry: 'Jewelry', emerald: 'Emerald', stone: 'Stone' };
      const goodsRows = activity.openGoods.map(g => `
        <tr>
          <td data-label="Memo"><strong>${this._esc(g.memoNumber || '—')}</strong><div style="font-size:11px;color:var(--text-muted);">${suiteLabel[g.suite]} · ${this._fmtDate(g.date)}</div></td>
          <td data-label="Item">${this._esc(g.label)}${g.ref ? `<div style="font-size:11px;color:var(--text-muted);">${this._esc(g.ref)}</div>` : ''}</td>
          <td data-label="Qty" style="text-align:right;">${g.carats > 0 ? `${g.carats.toFixed(2)} cts` : ''}${g.carats > 0 && g.pieces ? ' · ' : ''}${g.pieces ? `${g.pieces} pc${g.pieces === 1 ? '' : 's'}` : ''}</td>
          <td data-label="Value" style="text-align:right;">${g.value > 0 ? this._inr(g.value) : '—'}</td>
          <td data-label="Days Out">${g.isOverdue ? `<span style="color:#ef4444;font-weight:700;">🚨 ${g.daysOpen}d</span>` : `${g.daysOpen}d`}</td>
        </tr>`).join('');

      const salesRows = activity.sales.map(x => `
        <tr>
          <td data-label="Date">${this._fmtDate(x.date)}</td>
          <td data-label="Ref"><strong>${this._esc(x.ref || '—')}</strong><div style="font-size:11px;color:var(--text-muted);">${suiteLabel[x.suite]} · as ${this._esc(x.role)}</div></td>
          <td data-label="Details">${this._esc(x.label)}</td>
          <td data-label="Value" style="text-align:right;">${x.value > 0 ? this._inr(x.value) : '—'}</td>
        </tr>`).join('');

      const historyRows = activity.memos.filter(m => !(m.status === 'open' && m.openItems > 0)).slice(0, 25).map(m => `
        <tr>
          <td data-label="Memo"><strong>${this._esc(m.memoNumber || '—')}</strong></td>
          <td data-label="Suite">${suiteLabel[m.suite]}</td>
          <td data-label="Date">${this._fmtDate(m.date)}</td>
          <td data-label="Status" style="text-transform:capitalize;">${this._esc(m.status)}</td>
        </tr>`).join('');

      body.innerHTML = `
        <section class="metrics-bar" style="margin-bottom:14px;">
          <div class="metrics-line-1">
            <div class="metric-card gold-border"><span class="metric-label">OUT ON MEMO</span><span class="metric-value text-gold">${s.openValue > 0 ? this._inr(s.openValue) : (s.openCarats > 0 ? `${s.openCarats.toFixed(2)} cts` : '—')}</span>${s.openValue > 0 && s.openCarats > 0 ? `<span style="font-size:11px;color:var(--text-muted);">+ ${s.openCarats.toFixed(2)} cts</span>` : ''}</div>
            <div class="metric-card"><span class="metric-label">OPEN MEMOS</span><span class="metric-value">${s.openMemoCount}</span></div>
            <div class="metric-card"><span class="metric-label">OVERDUE</span><span class="metric-value" style="${s.overdueMemoCount > 0 ? 'color:#ef4444;' : ''}">${s.overdueMemoCount}</span></div>
            <div class="metric-card"><span class="metric-label">TOTAL SALES</span><span class="metric-value">${s.salesValue > 0 ? this._inr(s.salesValue) : '—'}</span><span style="font-size:11px;color:var(--text-muted);">${s.salesCount} sale${s.salesCount === 1 ? '' : 's'}</span></div>
          </div>
        </section>
        <h4 class="contact-statement-heading">Goods currently out on memo</h4>
        ${goodsRows ? `<div class="logs-container"><table class="logs-table responsive-card-table"><thead><tr><th>MEMO</th><th>ITEM</th><th style="text-align:right;">QTY</th><th style="text-align:right;">VALUE</th><th>DAYS OUT</th></tr></thead><tbody>${goodsRows}</tbody></table></div>` : '<p class="contact-statement-empty">Nothing is out on memo with this contact.</p>'}
        <h4 class="contact-statement-heading">Sales</h4>
        ${salesRows ? `<div class="logs-container"><table class="logs-table responsive-card-table"><thead><tr><th>DATE</th><th>REF</th><th>DETAILS</th><th style="text-align:right;">VALUE</th></tr></thead><tbody>${salesRows}</tbody></table></div>` : '<p class="contact-statement-empty">No sales recorded yet.</p>'}
        ${historyRows ? `<details class="contact-statement-history"><summary>Closed / returned memos (${activity.memos.filter(m => !(m.status === 'open' && m.openItems > 0)).length})</summary><div class="logs-container"><table class="logs-table responsive-card-table"><thead><tr><th>MEMO</th><th>SUITE</th><th>DATE</th><th>STATUS</th></tr></thead><tbody>${historyRows}</tbody></table></div></details>` : ''}
        ${contact.notes ? `<h4 class="contact-statement-heading">Notes</h4><p style="white-space:pre-wrap;font-size:13px;">${this._esc(contact.notes)}</p>` : ''}
      `;
    },

    exportStatementPdf(contactId) {
      const db = this._db();
      const contact = ContactsService.getContacts(db).find(c => c.id === contactId);
      const JsPDF = root.jspdf && root.jspdf.jsPDF;
      if (!contact) return;
      if (!JsPDF) {
        root.UI.showToast('PDF engine is still loading. Please try again in a moment.', true);
        return;
      }
      const activity = ContactsService.getContactActivity(db, contact, { overdueDays: this._overdueDays() });
      const s = activity.summary;
      const rs = (n) => 'Rs ' + Math.round(Number(n || 0)).toLocaleString('en-IN');
      const doc = new JsPDF({ unit: 'mm', format: 'a4' });
      const pageH = doc.internal.pageSize.getHeight();
      let y = 16;
      const ensure = (h) => { if (y + h > pageH - 14) { doc.addPage(); y = 16; } };

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text('Statement', 14, y);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.text(`Generated ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`, 196, y, { align: 'right' });
      y += 8;
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.text(contact.name, 14, y);
      y += 6;
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      const metaLine = [contact.phone, contact.city, contact.gstin ? `GSTIN ${contact.gstin}` : ''].filter(Boolean).join('  |  ');
      if (metaLine) { doc.text(metaLine, 14, y); y += 6; }

      doc.setDrawColor(200);
      doc.line(14, y, 196, y);
      y += 6;
      doc.setFontSize(10);
      doc.text(`Out on memo: ${s.openValue > 0 ? rs(s.openValue) : '-'}${s.openCarats > 0 ? `  +  ${s.openCarats.toFixed(2)} cts` : ''}`, 14, y);
      doc.text(`Open memos: ${s.openMemoCount}   Overdue: ${s.overdueMemoCount}`, 120, y);
      y += 6;
      doc.text(`Total sales: ${s.salesValue > 0 ? rs(s.salesValue) : '-'} (${s.salesCount})`, 14, y);
      y += 9;

      const table = (heading, headers, cols, rows) => {
        ensure(14);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text(heading, 14, y);
        y += 6;
        if (rows.length === 0) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9);
          doc.text('None', 14, y);
          y += 8;
          return;
        }
        doc.setFontSize(8.5);
        headers.forEach((h, i) => doc.text(h, cols[i].x, y, cols[i].right ? { align: 'right' } : undefined));
        y += 2;
        doc.line(14, y, 196, y);
        y += 4;
        doc.setFont('helvetica', 'normal');
        rows.forEach(r => {
          ensure(6);
          r.forEach((cell, i) => {
            const txt = doc.splitTextToSize(String(cell || ''), cols[i].w)[0] || '';
            doc.text(txt, cols[i].x, y, cols[i].right ? { align: 'right' } : undefined);
          });
          y += 5.5;
        });
        y += 4;
      };

      const suiteLabel = { jewelry: 'Jewelry', emerald: 'Emerald', stone: 'Stone' };
      table('Goods currently out on memo',
        ['Memo', 'Date', 'Item', 'Qty', 'Value', 'Days'],
        [{ x: 14, w: 22 }, { x: 37, w: 22 }, { x: 60, w: 70 }, { x: 160, w: 28, right: true }, { x: 182, w: 24, right: true }, { x: 196, w: 12, right: true }],
        activity.openGoods.map(g => [
          g.memoNumber || '-',
          this._fmtDate(g.date),
          `${g.label}${g.ref ? ' (' + g.ref + ')' : ''} [${suiteLabel[g.suite]}]`,
          g.carats > 0 ? `${g.carats.toFixed(2)} cts` : `${g.pieces || 1} pc`,
          g.value > 0 ? rs(g.value) : '-',
          `${g.daysOpen}${g.isOverdue ? '!' : ''}`
        ]));
      table('Sales',
        ['Date', 'Ref', 'Details', 'Value'],
        [{ x: 14, w: 24 }, { x: 40, w: 26 }, { x: 68, w: 100 }, { x: 196, w: 28, right: true }],
        activity.sales.map(x => [this._fmtDate(x.date), x.ref || '-', `${x.label} [${suiteLabel[x.suite]}]`, x.value > 0 ? rs(x.value) : '-']));

      const safe = contact.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'contact';
      doc.save(`Statement_${safe}_${new Date().toISOString().split('T')[0]}.pdf`);
    }
  };

  if (typeof window !== 'undefined') {
    window.ContactsService = ContactsService;
    window.ContactsController = ContactsController;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ContactsService, ContactsController };
  }
})(typeof window !== 'undefined' ? window : globalThis);
