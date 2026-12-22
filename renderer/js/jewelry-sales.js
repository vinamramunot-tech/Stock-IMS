/**
 * JewelrySalesController — Finished Jewelry Sales Ledger & Velocity Analytics Module
 * Analyzes sales performance, holding times (Mfg Date to Sale Date), monthly profit velocity (Profit % / Month),
 * and price range distribution intelligence across both Sales and Analyzer views.
 */

const JewelrySalesController = {

  init() {
    const searchInp = document.getElementById('jewelry-sales-search-input');
    if (searchInp) {
      searchInp.addEventListener('input', UI.debounce(() => this.renderSalesList(), 200));
    }

    const dateFrom = document.getElementById('jewelry-sales-filter-date-from');
    if (dateFrom) {
      dateFrom.addEventListener('change', () => this.renderSalesList());
    }

    const dateTo = document.getElementById('jewelry-sales-filter-date-to');
    if (dateTo) {
      dateTo.addEventListener('change', () => this.renderSalesList());
    }

    const clearBtn = document.getElementById('jewelry-sales-filter-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => this.clearFilters());
    }

    const printBtn = document.getElementById('btn-print-jewelry-sales');
    if (printBtn) {
      printBtn.addEventListener('click', () => this.printSalesReport());
    }

    const exportBtn = document.getElementById('btn-export-excel-jewelry-sales');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => this.exportSalesExcel());
    }
  },

  clearFilters() {
    const s = document.getElementById('jewelry-sales-search-input');
    if (s) s.value = '';
    const df = document.getElementById('jewelry-sales-filter-date-from');
    if (df) df.value = '';
    const dt = document.getElementById('jewelry-sales-filter-date-to');
    if (dt) dt.value = '';
    this.renderSalesList();
  },

  /**
   * Helper to normalize and compute all metrics for a sale record
   */
  enrichSaleRecord(sale) {
    const items = DBManager.getItems();
    const mainItem = (sale.itemId && items.find(i => i.id === sale.itemId)) ||
      (!sale.itemId && sale.sku && items.find(i => i.sku && i.sku.trim().toLowerCase() === String(sale.sku).trim().toLowerCase())) ||
      items.find(i => sale.sku && i.sku && i.sku.trim().toLowerCase() === String(sale.sku).trim().toLowerCase()) ||
      null;
    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;
    const evalItem = mainItem ? Calc.evaluateItem(mainItem, goldRate) : null;

    const saleDate = sale.saleDate || (sale.createdAt ? sale.createdAt.split('T')[0] : new Date().toISOString().split('T')[0]);
    const mfgDate = sale.mfgDate || (mainItem && mainItem.mfgDate) || (mainItem && mainItem.createdAt ? mainItem.createdAt.split('T')[0] : saleDate);

    const mfgTime = new Date(mfgDate + 'T00:00:00').getTime();
    const saleTime = new Date(saleDate + 'T00:00:00').getTime();
    const diffMs = Math.max(0, saleTime - mfgTime);
    const daysElapsed = (sale.daysElapsed !== undefined && sale.daysElapsed !== null)
      ? Number(sale.daysElapsed)
      : Math.round(diffMs / (1000 * 60 * 60 * 24));

    const monthsElapsed = Math.max(0.1, Number((daysElapsed / 30.4375).toFixed(2)));

    // Manufacturing cost: historical production cost
    let mfgCost = Number(sale.mfgCost || 0);
    if (!mfgCost && (evalItem || mainItem)) {
      mfgCost = (mainItem && mainItem.mfgCostPrice && Number(mainItem.mfgCostPrice) > 0)
        ? Number(mainItem.mfgCostPrice)
        : (evalItem ? (evalItem.mfgGrandTotal || evalItem.marketCostPrice) : 0);
    }

    // Replacement cost: preserve stored value if recorded at sale time so replacementProfit remains consistent
    let replacementCost = Number(sale.replacementCost || 0);
    let replacementCostRecomputed = false;
    if (!replacementCost && evalItem && evalItem.marketCostPrice) {
      replacementCost = evalItem.marketCostPrice;
      replacementCostRecomputed = true;
    }
    if (!replacementCost) replacementCost = mfgCost;

    const soldPrice = Number(sale.soldPrice) || 0;
    const mfgProfit = (sale.mfgProfit !== undefined && sale.mfgProfit !== null)
      ? Number(sale.mfgProfit)
      : (soldPrice - mfgCost);
    const mfgMarginPct = mfgCost > 0 ? ((mfgProfit / mfgCost) * 100) : 0;

    const replacementProfit = (!replacementCostRecomputed && sale.replacementProfit !== undefined && sale.replacementProfit !== null)
      ? Number(sale.replacementProfit)
      : (soldPrice - replacementCost);
    const replacementMarginPct = replacementCost > 0 ? ((replacementProfit / replacementCost) * 100) : 0;

    const goldCommodityGain = (!replacementCostRecomputed && sale.goldCommodityGain !== undefined && sale.goldCommodityGain !== null)
      ? Number(sale.goldCommodityGain)
      : (replacementCost - mfgCost);

    const profit = mfgProfit;
    const marginPct = mfgMarginPct;
    const monthlyProfitPct = (sale.monthlyProfitPct !== undefined && sale.monthlyProfitPct !== null)
      ? Number(sale.monthlyProfitPct)
      : Number((marginPct / monthsElapsed).toFixed(2));

    return {
      ...sale,
      saleDate,
      mfgDate,
      daysElapsed,
      monthsElapsed,
      mfgCost,
      replacementCost,
      soldPrice,
      profit,
      mfgProfit,
      marginPct,
      mfgMarginPct,
      replacementProfit,
      replacementMarginPct,
      goldCommodityGain,
      monthlyProfitPct
    };
  },

  getSalesRecords() {
    if (DBManager.healJewelrySales && DBManager.database) {
      DBManager.healJewelrySales(DBManager.database);
    }
    const rawSales = (DBManager.getJewelrySales ? DBManager.getJewelrySales() : (DBManager.database?.jewelrySales || []))
      .filter(Boolean);
    const records = rawSales.map(s => this.enrichSaleRecord(s));

    // Fallback: Check for any catalog items marked 'Sold' not yet recorded in array
    const items = DBManager.getItems();
    const goldRate = DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0;

    items.forEach(item => {
      if (item && item.status === 'Sold' && item.name && !records.some(r => (item.id && r.itemId === item.id) || (!r.itemId && item.sku && r.sku === item.sku))) {
        const evalItem = Calc.evaluateItem(item, goldRate);
        const mfgCost = (item.mfgCostPrice && Number(item.mfgCostPrice) > 0)
          ? Number(item.mfgCostPrice)
          : ((evalItem && evalItem.mfgGrandTotal) ? evalItem.mfgGrandTotal : (evalItem?.marketCostPrice || 0));
        const replacementCost = (evalItem && evalItem.marketCostPrice) ? evalItem.marketCostPrice : mfgCost;
        const soldPrice = Number(item.soldPrice) || (evalItem ? evalItem.sellingPrice : 0);
        const saleDate = item.soldDate || (item.updatedAt ? item.updatedAt.split('T')[0] : new Date().toISOString().split('T')[0]);
        const mfgDate = item.mfgDate || (item.createdAt ? item.createdAt.split('T')[0] : saleDate);

        const mfgTime = new Date(mfgDate + 'T00:00:00').getTime();
        const saleTime = new Date(saleDate + 'T00:00:00').getTime();
        const daysElapsed = Math.round(Math.max(0, saleTime - mfgTime) / (1000 * 60 * 60 * 24));
        const monthsElapsed = Math.max(0.1, Number((daysElapsed / 30.4375).toFixed(2)));
        
        const mfgProfit = soldPrice - mfgCost;
        const mfgMarginPct = mfgCost > 0 ? (mfgProfit / mfgCost) * 100 : 0;
        const replacementProfit = soldPrice - replacementCost;
        const replacementMarginPct = replacementCost > 0 ? (replacementProfit / replacementCost) * 100 : 0;
        const goldCommodityGain = replacementCost - mfgCost;
        const monthlyProfitPct = Number((mfgMarginPct / monthsElapsed).toFixed(2));

        records.push({
          id: 'legacy_sale_' + item.id,
          saleNumber: 'JS-LEGACY',
          saleDate,
          mfgDate,
          daysElapsed,
          monthsElapsed,
          memoId: null,
          memoNumber: item.issuedMemoNumber || '—',
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          category: item.category,
          customerName: item.soldTo || item.issuedTo || 'Direct Sale',
          brokerName: item.soldBroker || item.issuedBroker || '—',
          mfgCost,
          replacementCost,
          soldPrice,
          profit: mfgProfit,
          mfgProfit,
          marginPct: mfgMarginPct,
          mfgMarginPct,
          replacementProfit,
          replacementMarginPct,
          goldCommodityGain,
          monthlyProfitPct,
          notes: item.notes || '',
          createdAt: item.updatedAt || new Date().toISOString()
        });
      }
    });

    records.sort((a, b) => new Date(b.saleDate || b.createdAt) - new Date(a.saleDate || a.createdAt));
    return records;
  },

  /**
   * Returns only sales records visible in the Sales Data ledger (excludes records
   * removed from the Sales ledger while kept for financial analytics).
   */
  getVisibleSalesRecords() {
    return this.getSalesRecords().filter(r => r && !r.deletedFromSalesLedger);
  },

  /**
   * Generates standard price bands from 0 to 50 Cr+
   */
  getPriceBands() {
    const priceBands = [
      { min: 0, max: 49999.99, label: '₹0 – ₹49,999 (0 - 50K)' },
      { min: 50000, max: 99999.99, label: '₹50,000 – ₹99,999 (50K - 1L)' }
    ];

    // 1L to 10L in 1 Lakh steps
    for (let l = 1; l < 10; l++) {
      priceBands.push({
        min: l * 100000,
        max: (l + 1) * 100000 - 0.01,
        label: `₹${l} Lakh – ₹${l + 1} Lakh (${l}L - ${l + 1}L)`
      });
    }

    // 10L to 25L in 5 Lakh steps
    for (let l = 10; l < 25; l += 5) {
      priceBands.push({
        min: l * 100000,
        max: (l + 5) * 100000 - 0.01,
        label: `₹${l} Lakh – ₹${l + 5} Lakh (${l}L - ${l + 5}L)`
      });
    }

    // 25L to 1 Cr in 25 Lakh steps
    for (let l = 25; l < 100; l += 25) {
      const minLabel = `${l} Lakh`;
      const nextL = l + 25;
      const maxLabel = nextL < 100 ? `${nextL} Lakh` : `${nextL / 100} Cr`;
      priceBands.push({
        min: l * 100000,
        max: (l + 25) * 100000 - 0.01,
        label: `₹${minLabel} – ₹${maxLabel}`
      });
    }

    // 1 Cr to 10 Cr in 1 Crore steps
    for (let cr = 1; cr < 10; cr++) {
      priceBands.push({
        min: cr * 10000000,
        max: (cr + 1) * 10000000 - 0.01,
        label: `₹${cr} Crore – ₹${cr + 1} Crore (${cr} Cr - ${cr + 1} Cr)`
      });
    }

    // 10 Cr to 25 Cr in 5 Crore steps
    for (let cr = 10; cr < 25; cr += 5) {
      priceBands.push({
        min: cr * 10000000,
        max: (cr + 5) * 10000000 - 0.01,
        label: `₹${cr} Crore – ₹${cr + 5} Crore (${cr} Cr - ${cr + 5} Cr)`
      });
    }

    priceBands.push({
      min: 250000000,
      max: 500000000,
      label: '₹25 Crore – ₹50 Crore (25 Cr - 50 Cr)'
    });

    priceBands.push({
      min: 500000000.01,
      max: Infinity,
      label: '₹50 Crore+ (Above 50 Cr)'
    });

    return priceBands;
  },

  renderSalesList() {
    const records = this.getSalesRecords();
    const visibleSales = records.filter(r => !r.deletedFromSalesLedger);

    // 1. Compute Top Summary Metrics (includes archived/deleted-from-ledger sales for Analytics)
    const totalRevenue = records.reduce((sum, r) => sum + (Number(r.soldPrice) || 0), 0);
    const totalMfgProfit = records.reduce((sum, r) => sum + (Number(r.mfgProfit !== undefined ? r.mfgProfit : r.profit) || 0), 0);
    const totalReplacementProfit = records.reduce((sum, r) => {
      const rep = (r.replacementProfit !== undefined && r.replacementProfit !== null)
        ? Number(r.replacementProfit)
        : (Number(r.soldPrice || 0) - Number(r.replacementCost || r.mfgCost || 0));
      return sum + rep;
    }, 0);
    const totalGoldGain = totalMfgProfit - totalReplacementProfit;
    const totalPieces = records.length;

    const totalDays = records.reduce((sum, r) => sum + (Number(r.daysElapsed) || 0), 0);
    const avgDays = totalPieces > 0 ? Math.round(totalDays / totalPieces) : 0;
    const avgMonths = (avgDays / 30.4375).toFixed(1);

    const totalMonthlyRoi = records.reduce((sum, r) => sum + (Number(r.monthlyProfitPct) || 0), 0);
    const avgMonthlyRoi = totalPieces > 0 ? (totalMonthlyRoi / totalPieces).toFixed(2) : '0.00';

    // Populate Analyzer Page Top Metrics & Intelligence (unfiltered portfolio totals)
    this.updateMetricsElements('analyzer-sales', totalRevenue, totalMfgProfit, totalReplacementProfit, totalGoldGain, totalPieces, avgDays, avgMonths, avgMonthlyRoi);
    this.renderPriceRangeIntelligence(records, 'analyzer');
    this.renderCustomerIntelligence(visibleSales);
    this.renderBrokerIntelligence(visibleSales);

    // 3. Filter Table on Sales Page (only active visible Sales ledger records)
    const searchInp = document.getElementById('jewelry-sales-search-input');
    const dateFrom = document.getElementById('jewelry-sales-filter-date-from')?.value || '';
    const dateTo = document.getElementById('jewelry-sales-filter-date-to')?.value || '';
    const query = (searchInp?.value || '').toLowerCase().trim();

    const filtered = visibleSales.filter(r => {
      if (query) {
        const match =
          (r.sku || '').toLowerCase().includes(query) ||
          (r.name || '').toLowerCase().includes(query) ||
          (r.customerName || '').toLowerCase().includes(query) ||
          (r.brokerName || '').toLowerCase().includes(query) ||
          (r.memoNumber || '').toLowerCase().includes(query);
        if (!match) return false;
      }

      const sDate = r.saleDate ? r.saleDate.split('T')[0] : '';
      if (dateFrom && sDate < dateFrom) return false;
      if (dateTo && sDate > dateTo) return false;

      return true;
    });

    // Populate Sales Page Top Metrics Bar from FILTERED rows so ledger totals match visible table
    const filtRevenue = filtered.reduce((sum, r) => sum + (Number(r.soldPrice) || 0), 0);
    const filtMfgProfit = filtered.reduce((sum, r) => sum + (Number(r.mfgProfit !== undefined ? r.mfgProfit : r.profit) || 0), 0);
    const filtRepProfit = filtered.reduce((sum, r) => {
      const rep = (r.replacementProfit !== undefined && r.replacementProfit !== null)
        ? Number(r.replacementProfit)
        : (Number(r.soldPrice || 0) - Number(r.replacementCost || r.mfgCost || 0));
      return sum + rep;
    }, 0);
    const filtGoldGain = filtMfgProfit - filtRepProfit;
    this.updateSalesPageMetrics(filtRevenue, filtMfgProfit, filtRepProfit, filtGoldGain);

    const tbody = document.getElementById('jewelry-sales-list-tbody');
    const emptyEl = document.getElementById('jewelry-sales-empty-state');
    if (!tbody) return;

    // Preserve scroll position and lock tbody height to avoid scroll jump
    const scrollParent = tbody.closest('.scrollable-table') || tbody.closest('.table-container') || window;
    const prevScroll = scrollParent === window ? (window.scrollY || document.documentElement.scrollTop) : scrollParent.scrollTop;
    const prevHeight = tbody.offsetHeight;
    if (prevHeight > 0) tbody.style.minHeight = prevHeight + 'px';

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      tbody.style.minHeight = '';
      tbody.closest('table').classList.add('hidden');
      if (emptyEl) emptyEl.classList.remove('hidden');
      return;
    }

    if (emptyEl) emptyEl.classList.add('hidden');
    tbody.closest('table').classList.remove('hidden');

    const fragment = document.createDocumentFragment();

    filtered.forEach(sale => {
      const dateFmt = sale.saleDate
        ? new Date(sale.saleDate + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—';

      const mfgFmt = sale.mfgDate
        ? new Date(sale.mfgDate + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—';

      const allItems = DBManager.getItems();
      const mainItem = (sale.itemId && allItems.find(i => i.id === sale.itemId)) ||
        (sale.sku && allItems.find(i => i.sku && i.sku.trim().toLowerCase() === String(sale.sku).trim().toLowerCase())) ||
        null;
      const imgSrc = mainItem ? mainItem.image : null;

      const imgHtml = imgSrc
        ? `<img src="${imgSrc}" alt="${UI.escapeHtml(sale.name)}" style="width:30px;height:30px;object-fit:cover;border-radius:4px;border:1px solid var(--border-light);cursor:pointer;" class="sales-thumb-img" loading="lazy" decoding="async">`
        : `<div style="width:30px;height:30px;border-radius:4px;border:1px solid var(--border-light);background:var(--bg-base);display:inline-flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:0.6;"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;

      const mfgCost = Number(sale.mfgCost) || 0;
      const repCost = Number(sale.replacementCost) || mfgCost;
      const soldPrice = Number(sale.soldPrice) || 0;

      const mfgProfit = (sale.mfgProfit !== undefined && sale.mfgProfit !== null) ? Number(sale.mfgProfit) : (soldPrice - mfgCost);
      const mfgMarginPct = (sale.mfgMarginPct !== undefined && sale.mfgMarginPct !== null) ? Number(sale.mfgMarginPct) : (mfgCost > 0 ? (mfgProfit / mfgCost) * 100 : 0);
      const mfgSign = mfgProfit >= 0 ? '+' : '';
      const mfgColor = mfgProfit >= 0 ? '#22c55e' : '#ef4444';

      const repProfit = (sale.replacementProfit !== undefined && sale.replacementProfit !== null) ? Number(sale.replacementProfit) : (soldPrice - repCost);
      const repMarginPct = (sale.replacementMarginPct !== undefined && sale.replacementMarginPct !== null) ? Number(sale.replacementMarginPct) : (repCost > 0 ? (repProfit / repCost) * 100 : 0);
      const repSign = repProfit >= 0 ? '+' : '';
      const repColor = repProfit >= 0 ? 'var(--info-color, #38bdf8)' : '#ef4444';

      const tr = document.createElement('tr');
      tr.setAttribute('data-sale-id', sale.id);
      tr.innerHTML = `
        <td data-label="Date" style="font-size:11.5px;color:var(--text-main);font-weight:600;white-space:nowrap;">${dateFmt}</td>
        <td data-label="Piece">
          <div style="display:flex;align-items:center;gap:8px;">
            ${imgHtml}
            <div>
              <strong style="color:var(--text-main);font-size:12.5px;">${UI.escapeHtml(sale.name)}</strong>
              <div style="font-size:10.5px;color:var(--text-muted);">${UI.escapeHtml(sale.sku)} · ${UI.escapeHtml(sale.category || 'Jewelry')}</div>
            </div>
          </div>
        </td>
        <td data-label="Customer">
          <strong style="color:var(--text-main);font-size:12px;">${UI.escapeHtml(sale.customerName || '—')}</strong>
          ${sale.brokerName && sale.brokerName !== '—' ? `<div style="font-size:10.5px;color:var(--text-muted);">Broker: ${UI.escapeHtml(sale.brokerName)}</div>` : ''}
        </td>
        <td data-label="Sold Price" style="text-align:right;font-weight:700;color:var(--text-gold-dark);font-size:12.5px;cursor:pointer;white-space:nowrap;" class="btn-edit-sale-price-cell" title="Click to edit sale price">
          <div style="display:inline-flex;align-items:center;gap:4px;justify-content:flex-end;">
            <span>₹${soldPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
            <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" style="opacity:0.6;"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </div>
        </td>
        <td data-label="Profit" style="text-align:right;font-weight:700;font-size:12px;color:${mfgColor};white-space:nowrap;">
          ${mfgSign}₹${mfgProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          <div style="font-size:10px;font-weight:600;opacity:0.85;">(${mfgSign}${mfgMarginPct.toFixed(1)}%)</div>
        </td>
        <td data-label="Actions" style="text-align:center;">
          <div style="display:flex;gap:4px;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-small btn-toggle-sale-details" style="font-size:10px;padding:3px 7px;white-space:nowrap;" title="Show cost, holding days & replacement profit">
              Details ▾
            </button>
            <button type="button" class="btn btn-secondary btn-small btn-edit-sale-price" style="font-size:10px;padding:3px 7px;white-space:nowrap;" title="Change sale price">
              Edit
            </button>
            <button type="button" class="btn btn-secondary btn-small btn-return-sale" style="font-size:10px;padding:3px 7px;white-space:nowrap;color:#f59e0b;border-color:rgba(245,158,11,0.35);" title="Return piece back to In Stock inventory">
              Return
            </button>
            <button type="button" class="btn btn-secondary btn-small btn-delete-sale-keep-analytics" style="font-size:10px;padding:3px 7px;white-space:nowrap;color:var(--danger-red, #ef4444);border-color:rgba(239,68,68,0.35);" title="Delete from Sales & wipe buyer info (keeps financial analytics)">
              Delete
            </button>
          </div>
        </td>
      `;

      // Expandable details sub-row (Mfg Date, Holding Days, Mfg/Replacement Costs, Replacement Profit, Notes)
      const detailTr = document.createElement('tr');
      detailTr.className = 'sale-detail-subrow hidden';
      detailTr.setAttribute('data-sale-detail-for', sale.id);
      detailTr.innerHTML = `
        <td colspan="6" style="background: var(--bg-base); padding: 10px 16px; border-top: none;">
          <div class="sale-detail-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;font-size:11.5px;">
            <div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Mfg Date</span><strong>${mfgFmt}</strong></div>
            <div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Holding Period</span><strong>${sale.daysElapsed}d (${sale.monthsElapsed}m)</strong></div>
            <div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Mfg Cost</span><strong>₹${mfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></div>
            <div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Replacement Cost</span><strong>₹${repCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></div>
            <div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Replacement Profit</span><strong style="color:${repColor};">${repSign}₹${repProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${repSign}${repMarginPct.toFixed(1)}%)</strong></div>
            ${sale.memoNumber && sale.memoNumber !== '—' ? `<div><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Memo #</span><strong>${UI.escapeHtml(sale.memoNumber)}</strong></div>` : ''}
            ${sale.notes ? `<div style="grid-column:1 / -1;"><span style="color:var(--text-muted);display:block;font-size:10px;text-transform:uppercase;">Notes</span><span>${UI.escapeHtml(sale.notes)}</span></div>` : ''}
          </div>
        </td>
      `;

      const detailsBtn = tr.querySelector('.btn-toggle-sale-details');
      if (detailsBtn) {
        detailsBtn.addEventListener('click', () => {
          const isHidden = detailTr.classList.toggle('hidden');
          detailsBtn.textContent = isHidden ? 'Details ▾' : 'Hide ▴';
        });
      }

      const thumbImg = tr.querySelector('.sales-thumb-img');
      if (thumbImg && mainItem) {
        thumbImg.addEventListener('click', () => App.openJewelryDetailModal(mainItem));
      }

      const editBtn = tr.querySelector('.btn-edit-sale-price');
      if (editBtn) {
        editBtn.addEventListener('click', () => this.openEditSaleModal(sale));
      }

      const editCell = tr.querySelector('.btn-edit-sale-price-cell');
      if (editCell) {
        editCell.addEventListener('click', () => this.openEditSaleModal(sale));
      }

      const returnBtn = tr.querySelector('.btn-return-sale');
      if (returnBtn) {
        returnBtn.addEventListener('click', () => this.handleReturnSale(sale));
      }

      const deleteBtn = tr.querySelector('.btn-delete-sale-keep-analytics');
      if (deleteBtn) {
        deleteBtn.addEventListener('click', () => this.handleDeleteSaleKeepAnalytics(sale));
      }

      fragment.appendChild(tr);
      fragment.appendChild(detailTr);
    });

    tbody.appendChild(fragment);

    requestAnimationFrame(() => {
      tbody.style.minHeight = '';
      if (scrollParent === window) {
        window.scrollTo({ top: prevScroll, behavior: 'instant' });
      } else {
        scrollParent.scrollTop = prevScroll;
      }
    });
  },

  openEditSaleModal(saleRecord) {
    if (!saleRecord) return;

    const titleEl = document.getElementById('jewelry-sale-modal-title');
    if (titleEl) titleEl.textContent = "Edit Jewelry Sale Price";

    const btnConfirm = document.getElementById('btn-confirm-jewelry-sale');
    if (btnConfirm) btnConfirm.textContent = "Update Sale Price";

    const saleIdInp = document.getElementById('jewelry-sale-id');
    if (saleIdInp) saleIdInp.value = saleRecord.id || '';

    const memoIdInp = document.getElementById('jewelry-sale-memo-id');
    if (memoIdInp) memoIdInp.value = saleRecord.memoId || '';

    const itemIdxInp = document.getElementById('jewelry-sale-item-index');
    if (itemIdxInp) itemIdxInp.value = '-1';

    const itemIdInp = document.getElementById('jewelry-sale-item-id');
    if (itemIdInp) itemIdInp.value = saleRecord.itemId || '';

    const nameEl = document.getElementById('jewelry-sale-piece-name');
    if (nameEl) nameEl.textContent = saleRecord.name || 'Jewelry Piece';

    const skuEl = document.getElementById('jewelry-sale-piece-sku');
    if (skuEl) skuEl.textContent = `SKU: ${saleRecord.sku || 'N/A'} | Category: ${saleRecord.category || 'Jewelry'}`;

    const custInp = document.getElementById('jewelry-sale-customer-name');
    if (custInp) custInp.value = saleRecord.customerName || '';

    const brokerInp = document.getElementById('jewelry-sale-broker-name');
    if (brokerInp) brokerInp.value = (saleRecord.brokerName && saleRecord.brokerName !== '—') ? saleRecord.brokerName : '';

    const mfgCost = Number(saleRecord.mfgCost) || 0;
    const replacementCost = Number(saleRecord.replacementCost) || mfgCost;

    const mfgCostInp = document.getElementById('jewelry-sale-mfg-cost');
    if (mfgCostInp) {
      mfgCostInp.value = `₹${mfgCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      mfgCostInp.dataset.mfgCost = mfgCost;
    }

    const repCostInp = document.getElementById('jewelry-sale-replacement-cost');
    if (repCostInp) {
      repCostInp.value = `₹${replacementCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      repCostInp.dataset.replacementCost = replacementCost;
    }

    // Refresh reference price banner so previous sale's quote/valuation never leaks in
    const mainItem = (DBManager.getItems() || []).find(i =>
      (saleRecord.itemId && i.id === saleRecord.itemId) ||
      (!saleRecord.itemId && saleRecord.sku && i.sku === saleRecord.sku)
    );
    const goldRate = DBManager.getSettings().goldRate24kt ? Number(DBManager.getSettings().goldRate24kt.ratePerGram || 0) : 0;
    const evalItem = mainItem ? Calc.evaluateItem(mainItem, goldRate) : null;
    const refStockEl = document.getElementById('jewelry-sale-ref-stock-price');
    if (refStockEl) {
      const refStockPrice = evalItem ? Math.round(evalItem.sellingPrice) : Math.round(Number(saleRecord.soldPrice) || 0);
      refStockEl.textContent = `₹${refStockPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    }
    const memoWrapper = document.getElementById('jewelry-sale-ref-memo-wrapper');
    const memoPriceEl = document.getElementById('jewelry-sale-ref-memo-price');
    let linkedMemoItem = null;
    if (saleRecord.memoId) {
      const linkedMemo = (DBManager.getJewelryMemos ? DBManager.getJewelryMemos() : []).find(m => m.id === saleRecord.memoId);
      if (linkedMemo && Array.isArray(linkedMemo.items)) {
        linkedMemoItem = linkedMemo.items.find(mi =>
          (saleRecord.itemId && mi.itemId === saleRecord.itemId) ||
          (saleRecord.sku && mi.sku === saleRecord.sku)
        );
      }
    }
    if (linkedMemoItem && linkedMemoItem.sellingPrice !== undefined) {
      if (memoWrapper) memoWrapper.style.display = '';
      if (memoPriceEl) memoPriceEl.textContent = `₹${Number(linkedMemoItem.sellingPrice).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    } else if (memoWrapper) {
      memoWrapper.style.display = 'none';
    }

    const finalPriceInp = document.getElementById('jewelry-sale-final-price');
    if (finalPriceInp) {
      finalPriceInp.value = Number(saleRecord.soldPrice) || 0;
    }

    const dateInp = document.getElementById('jewelry-sale-date');
    if (dateInp) {
      dateInp.value = saleRecord.saleDate ? saleRecord.saleDate.split('T')[0] : new Date().toISOString().split('T')[0];
    }

    const notesInp = document.getElementById('jewelry-sale-notes');
    if (notesInp) {
      notesInp.value = saleRecord.notes || '';
    }

    if (window.JewelryMemoController) {
      JewelryMemoController.updateSaleProfitCalculation();
    }

    UI.openModal('modal-complete-jewelry-sale');
  },

  async handleReturnSale(saleRecord) {
    if (!saleRecord) return;

    const sku = saleRecord.sku || 'N/A';
    const name = saleRecord.name || 'Jewelry Piece';

    UI.confirm(`Are you sure you want to return "${name}" (${sku}) back to In Stock inventory?\n\nThis will reverse the sale ledger entry and restore all original specifications and valuations back into active stock.`, async () => {
      const nowIso = new Date().toISOString();
      if (!DBManager.database.items) DBManager.database.items = [];
      let mainItem = (saleRecord.itemId && DBManager.database.items.find(i => i.id === saleRecord.itemId)) ||
        (!saleRecord.itemId && saleRecord.sku && DBManager.database.items.find(i => i.sku && i.sku.trim().toLowerCase() === saleRecord.sku.trim().toLowerCase())) ||
        null;

      const clearLifecycleFields = (item) => {
        item.status = 'In Stock';
        item.soldPrice = null;
        item.soldDate = null;
        item.soldTo = null;
        item.soldBroker = null;
        item.activeSaleId = null;
        item.issuedTo = null;
        item.issuedBroker = null;
        item.issuedMemoNumber = null;
        item.activeMemoId = null;
        item.reservation = null;
        item.statusChangedAt = nowIso;
        item.updatedAt = nowIso;
      };

      if (mainItem) {
        clearLifecycleFields(mainItem);
      } else if (saleRecord.itemSnapshot) {
        // Re-inflate item from preserved snapshot if missing
        mainItem = JSON.parse(JSON.stringify(saleRecord.itemSnapshot));
        clearLifecycleFields(mainItem);
        DBManager.database.items.push(mainItem);
      }

      // Update any linked memo items (matched strictly by memoId + itemId/SKU so unrelated historical memos aren't altered)
      const memos = DBManager.database.jewelryMemos || [];
      const updatedMemos = [];
      for (const memo of memos) {
        if (!memo || !Array.isArray(memo.items)) continue;
        const isTargetMemo = (saleRecord.memoId && memo.id === saleRecord.memoId);
        let memoChanged = false;
        for (const mItem of memo.items) {
          if (!mItem) continue;
          const matchesPiece = saleRecord.itemId
            ? (mItem.itemId && String(mItem.itemId) === String(saleRecord.itemId))
            : (saleRecord.sku && mItem.sku && mItem.sku.trim().toLowerCase() === saleRecord.sku.trim().toLowerCase());
          if (matchesPiece && (isTargetMemo || mItem.status === 'sold')) {
            mItem.status = 'returned';
            mItem.soldPrice = null;
            memoChanged = true;
          }
        }
        if (memoChanged) {
          const hasOpen = memo.items.some(it => it.status === 'open');
          if (!hasOpen) {
            memo.status = 'closed';
            memo.closedAt = memo.closedAt || nowIso;
          }
          memo.updatedAt = nowIso;
          updatedMemos.push(memo);
        }
      }

      // Match sale record strictly by sale ID (plus same itemId duplicates); NEVER delete unrelated historical sales sharing a SKU
      const matchingSales = (DBManager.database.jewelrySales || []).filter(s => {
        if (!s) return false;
        if (saleRecord.id && s.id === saleRecord.id) return true;
        if (saleRecord.itemId && s.itemId && String(s.itemId) === String(saleRecord.itemId)) return true;
        if (!saleRecord.id && !saleRecord.itemId && saleRecord.sku && s.sku && s.sku.trim().toLowerCase() === saleRecord.sku.trim().toLowerCase()) return true;
        return false;
      });
      const saleIdsToDelete = matchingSales.length > 0
        ? Array.from(new Set(matchingSales.map(s => s.id).filter(Boolean)))
        : (saleRecord.id ? [saleRecord.id] : []);

      // Resequence active inventory serial numbers BEFORE pushing restored mainItem to cloud
      DBManager.resequenceJewelrySno();

      if (window.DBManager) {
        for (const sid of saleIdsToDelete) {
          await DBManager.deleteItem('jewel_catalog_jewelry_sales', sid);
        }
        if (mainItem) await DBManager.saveItem('jewel_catalog_items', mainItem);
        for (const memo of updatedMemos) {
          await DBManager.saveItem('jewel_catalog_jewelry_memos', memo);
        }
      } else if (DBManager.database.jewelrySales) {
        const delSet = new Set(saleIdsToDelete);
        DBManager.database.jewelrySales = DBManager.database.jewelrySales.filter(s => !delSet.has(s.id));
      }

      DBManager.addLog(
        "RETURN",
        mainItem ? mainItem.id : (saleRecord.itemId || 'item_' + Date.now()),
        name,
        `Returned sold piece ${name} (${sku}) back to inventory. Sale reversed and piece restored to In Stock.`,
        []
      );

      try {
        await DBManager.saveVault();
        UI.showToast(`Piece ${sku} successfully returned to stock with all specifications restored!`);

        // Smooth in-place row removal without jarring screen reloads
        const tbody = document.getElementById('jewelry-sales-list-tbody');
        const row = tbody ? tbody.querySelector(`tr[data-sale-id="${saleRecord.id}"]`) : null;
        if (row) {
          row.classList.add('item-deleting');
          setTimeout(() => {
            row.remove();
            this.renderSalesList();
            if (window.App && typeof App.refreshAllDisplays === 'function') App.refreshAllDisplays();
          }, 280);
        } else {
          this.renderSalesList();
          if (window.App && typeof App.refreshAllDisplays === 'function') App.refreshAllDisplays();
        }
      } catch (err) {
        UI.showToast("Error returning sale: " + err.message, true);
      }
    });
  },

  /**
   * Deletes a sale entry from the visible Sales Data ledger and wipes all buyer/party details,
   * while preserving its financial & velocity metrics for Analytics / Insights and keeping the piece Sold.
   */
  async handleDeleteSaleKeepAnalytics(saleRecord) {
    if (!saleRecord) return;

    const sku = saleRecord.sku || 'N/A';
    const name = saleRecord.name || 'Jewelry Piece';

    UI.confirm(
      `Remove "${name}" (${sku}) from Sales Data?\n\n` +
      `• Buyer name, broker, memo reference, and notes will be permanently erased.\n` +
      `• Revenue, profit, holding period, and price-band figures will stay in Analytics.\n` +
      `• The piece will remain marked Sold (it will NOT return to active stock).`,
      async () => {
        const nowIso = new Date().toISOString();
        const enriched = this.enrichSaleRecord(saleRecord);

        if (!DBManager.database.jewelrySales) DBManager.database.jewelrySales = [];
        if (!DBManager.database.items) DBManager.database.items = [];

        let targetSale = DBManager.database.jewelrySales.find(s =>
          s && (
            (saleRecord.id && s.id === saleRecord.id) ||
            (saleRecord.itemId && s.itemId && String(s.itemId) === String(saleRecord.itemId)) ||
            (!saleRecord.id && !saleRecord.itemId && saleRecord.sku && s.sku && s.sku.trim().toLowerCase() === String(saleRecord.sku).trim().toLowerCase())
          )
        ) || null;

        if (!targetSale) {
          const canonicalId = saleRecord.itemId
            ? `jsale_${saleRecord.itemId}`
            : (saleRecord.id && !String(saleRecord.id).startsWith('legacy_sale_') ? saleRecord.id : `jsale_${Date.now()}`);
          targetSale = {
            ...enriched,
            id: canonicalId,
            createdAt: saleRecord.createdAt || nowIso
          };
          DBManager.database.jewelrySales.push(targetSale);
        }

        // Lock in financial & velocity metrics so Analytics remains exact after scrubbing buyer info
        targetSale.saleDate = enriched.saleDate;
        targetSale.mfgDate = enriched.mfgDate;
        targetSale.daysElapsed = enriched.daysElapsed;
        targetSale.monthsElapsed = enriched.monthsElapsed;
        targetSale.mfgCost = enriched.mfgCost;
        targetSale.replacementCost = enriched.replacementCost;
        targetSale.soldPrice = enriched.soldPrice;
        targetSale.profit = enriched.profit;
        targetSale.mfgProfit = enriched.mfgProfit;
        targetSale.marginPct = enriched.marginPct;
        targetSale.mfgMarginPct = enriched.mfgMarginPct;
        targetSale.replacementProfit = enriched.replacementProfit;
        targetSale.replacementMarginPct = enriched.replacementMarginPct;
        targetSale.goldCommodityGain = enriched.goldCommodityGain;
        targetSale.monthlyProfitPct = enriched.monthlyProfitPct;
        if (!targetSale.itemId && saleRecord.itemId) targetSale.itemId = saleRecord.itemId;
        if (!targetSale.sku && saleRecord.sku) targetSale.sku = saleRecord.sku;
        if (!targetSale.name && saleRecord.name) targetSale.name = saleRecord.name;
        if (!targetSale.category && saleRecord.category) targetSale.category = saleRecord.category;

        // Permanently scrub buyer/party details and hide from Sales Data ledger
        targetSale.deletedFromSalesLedger = true;
        targetSale.deletedFromSalesAt = nowIso;
        targetSale.customerName = null;
        targetSale.brokerName = null;
        targetSale.memoId = null;
        targetSale.memoNumber = '—';
        targetSale.notes = '';
        targetSale.updatedAt = nowIso;

        if (targetSale.itemSnapshot && typeof targetSale.itemSnapshot === 'object') {
          targetSale.itemSnapshot.soldTo = null;
          targetSale.itemSnapshot.soldBroker = null;
          targetSale.itemSnapshot.issuedTo = null;
          targetSale.itemSnapshot.issuedBroker = null;
          targetSale.itemSnapshot.issuedMemoNumber = null;
          targetSale.itemSnapshot.activeMemoId = null;
        }

        // Also wipe buyer identity on the linked catalog item while keeping it marked Sold
        const mainItem = DBManager.database.items.find(i =>
          i && (
            (targetSale.itemId && String(i.id) === String(targetSale.itemId)) ||
            (!targetSale.itemId && targetSale.sku && i.sku && i.sku.trim().toLowerCase() === String(targetSale.sku).trim().toLowerCase())
          )
        ) || null;

        if (mainItem) {
          mainItem.status = 'Sold';
          if (mainItem.soldPrice === undefined || mainItem.soldPrice === null) mainItem.soldPrice = targetSale.soldPrice;
          if (!mainItem.soldDate) mainItem.soldDate = targetSale.saleDate;
          mainItem.activeSaleId = targetSale.id;
          mainItem.soldTo = null;
          mainItem.soldBroker = null;
          mainItem.issuedTo = null;
          mainItem.issuedBroker = null;
          mainItem.issuedMemoNumber = null;
          mainItem.activeMemoId = null;
          mainItem.updatedAt = nowIso;
        }

        if (window.DBManager && typeof DBManager.saveItem === 'function') {
          await DBManager.saveItem('jewel_catalog_jewelry_sales', targetSale);
          if (mainItem) await DBManager.saveItem('jewel_catalog_items', mainItem);
        }

        if (window.DBManager && typeof DBManager.addLog === 'function') {
          DBManager.addLog(
            'DELETE_SALE_LEDGER',
            mainItem ? mainItem.id : (targetSale.itemId || targetSale.id),
            name,
            `Removed sale entry for ${name} (${sku}) from Sales Data and scrubbed buyer details while retaining analytics.`,
            []
          );
        }

        try {
          if (window.DBManager && typeof DBManager.saveVault === 'function') {
            await DBManager.saveVault();
          }
          UI.showToast(`Removed ${sku} from Sales Data. Financial analytics preserved.`);

          const tbody = document.getElementById('jewelry-sales-list-tbody');
          const row = tbody ? tbody.querySelector(`tr[data-sale-id="${saleRecord.id}"]`) : null;
          const detailRow = tbody ? tbody.querySelector(`tr[data-sale-detail-for="${saleRecord.id}"]`) : null;
          if (row) {
            row.classList.add('item-deleting');
            if (detailRow) detailRow.remove();
            setTimeout(() => {
              row.remove();
              this.renderSalesList();
              if (window.App && typeof App.refreshAllDisplays === 'function') App.refreshAllDisplays();
            }, 280);
          } else {
            this.renderSalesList();
            if (window.App && typeof App.refreshAllDisplays === 'function') App.refreshAllDisplays();
          }
        } catch (err) {
          UI.showToast('Error deleting sale entry: ' + err.message, true);
        }
      }
    );
  },

  updateSalesPageMetrics(totalRevenue, totalMfgProfit, totalReplacementProfit, totalGoldGain) {
    const revEl = document.getElementById('sales-page-metric-revenue');
    const mfgProfEl = document.getElementById('sales-page-metric-mfg-profit');
    const repProfEl = document.getElementById('sales-page-metric-rep-profit');
    const goldGainEl = document.getElementById('sales-page-metric-gold-gain');

    if (revEl) revEl.textContent = '₹' + totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 });
    if (mfgProfEl) {
      const sign = totalMfgProfit >= 0 ? '+' : '';
      mfgProfEl.textContent = `${sign}₹${totalMfgProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      mfgProfEl.style.color = totalMfgProfit >= 0 ? '#22c55e' : '#ef4444';
    }
    if (repProfEl) {
      const sign = totalReplacementProfit >= 0 ? '+' : '';
      repProfEl.textContent = `${sign}₹${totalReplacementProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      repProfEl.style.color = totalReplacementProfit >= 0 ? 'var(--info-color, #38bdf8)' : '#ef4444';
    }
    if (goldGainEl) {
      const sign = totalGoldGain >= 0 ? '+' : '';
      goldGainEl.textContent = `${sign}₹${totalGoldGain.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      goldGainEl.style.color = totalGoldGain >= 0 ? 'var(--text-gold-dark)' : '#ef4444';
    }
  },

  updateMetricsElements(prefix, totalRevenue, totalMfgProfit, totalReplacementProfit, totalGoldGain, totalPieces, avgDays, avgMonths, avgMonthlyRoi) {
    const revEl = document.getElementById(`${prefix}-metric-revenue`);
    const profEl = document.getElementById(`${prefix}-metric-profit`);
    const repProfEl = document.getElementById(`${prefix}-metric-replacement-profit`);
    const goldGainEl = document.getElementById(`${prefix}-metric-gold-gain`);
    const cntEl = document.getElementById(`${prefix}-metric-count`);
    const timeEl = document.getElementById(`${prefix}-metric-time-elapsed`);
    const roiEl = document.getElementById(`${prefix}-metric-monthly-roi`);

    if (revEl) revEl.textContent = '₹' + totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 });
    if (profEl) {
      const sign = totalMfgProfit >= 0 ? '+' : '';
      profEl.textContent = `${sign}₹${totalMfgProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      profEl.style.color = totalMfgProfit >= 0 ? '#22c55e' : '#ef4444';
    }
    if (repProfEl) {
      const sign = totalReplacementProfit >= 0 ? '+' : '';
      repProfEl.textContent = `${sign}₹${totalReplacementProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      repProfEl.style.color = totalReplacementProfit >= 0 ? 'var(--info-color, #38bdf8)' : '#ef4444';
    }
    if (goldGainEl) {
      const sign = totalGoldGain >= 0 ? '+' : '';
      goldGainEl.textContent = `${sign}₹${totalGoldGain.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      goldGainEl.style.color = totalGoldGain >= 0 ? 'var(--text-gold-dark)' : '#ef4444';
    }
    if (cntEl) cntEl.textContent = totalPieces;
    if (timeEl) timeEl.textContent = `${avgDays} Days (${avgMonths} mos)`;
    if (roiEl) {
      const sign = Number(avgMonthlyRoi) >= 0 ? '+' : '';
      roiEl.textContent = `${sign}${avgMonthlyRoi}%/mo`;
      roiEl.style.color = Number(avgMonthlyRoi) >= 0 ? '#22c55e' : '#ef4444';
    }
  },

  /**
   * Renders intelligence highlights & price range velocity breakdown
   * target: 'sales' | 'analyzer'
   */
  renderPriceRangeIntelligence(records, target = 'sales') {
    const isAnalyzer = target === 'analyzer';
    const container = document.getElementById(isAnalyzer ? 'analyzer-sales-price-range-container' : 'jewelry-sales-price-range-container');
    const badgeEl = document.getElementById(isAnalyzer ? 'analyzer-sales-active-ranges-badge' : 'jewelry-sales-active-ranges-badge');
    const mostSoldEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-most-sold' : 'sales-insight-most-sold');
    const mostSoldSubEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-most-sold-sub' : 'sales-insight-most-sold-sub');
    const bestMonthlyEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-highest-monthly-roi' : 'sales-insight-highest-monthly-roi');
    const bestMonthlySubEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-highest-monthly-roi-sub' : 'sales-insight-highest-monthly-roi-sub');
    const mostProfitEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-most-profitable' : 'sales-insight-most-profitable');
    const mostProfitSubEl = document.getElementById(isAnalyzer ? 'analyzer-sales-insight-most-profitable-sub' : 'sales-insight-most-profitable-sub');

    if (!container) return;

    if (records.length === 0) {
      container.innerHTML = `<div style="color: var(--text-muted); font-style: italic; font-size: 12px; padding: 6px 0;">No sales transactions recorded yet.</div>`;
      if (badgeEl) badgeEl.textContent = '0 Sold Brackets';
      if (mostSoldEl) mostSoldEl.textContent = '—';
      if (bestMonthlyEl) bestMonthlyEl.textContent = '—';
      if (mostProfitEl) mostProfitEl.textContent = '—';
      return;
    }

    const priceBands = this.getPriceBands();
    const bandStats = priceBands.map(band => ({
      ...band,
      count: 0,
      totalRevenue: 0,
      totalProfit: 0,
      totalDays: 0,
      totalMonthlyRoi: 0,
      items: []
    }));

    records.forEach(sale => {
      const price = Number(sale.soldPrice) || 0;
      const targetBand = bandStats.find(b => price >= b.min && price <= b.max);
      if (targetBand) {
        targetBand.count += 1;
        targetBand.totalRevenue += price;
        targetBand.totalProfit += Number(sale.profit) || 0;
        targetBand.totalDays += Number(sale.daysElapsed) || 0;
        targetBand.totalMonthlyRoi += Number(sale.monthlyProfitPct) || 0;
        targetBand.items.push(sale);
      }
    });

    const activeBands = bandStats.filter(b => b.count > 0);
    if (badgeEl) badgeEl.textContent = `${activeBands.length} Sold ${activeBands.length === 1 ? 'Bracket' : 'Brackets'}`;

    if (activeBands.length === 0) {
      container.innerHTML = `<div style="color: var(--text-muted); font-style: italic; font-size: 12px; padding: 6px 0;">No sales recorded.</div>`;
      return;
    }

    // 1. Most Sold Price Range
    const mostSoldBand = [...activeBands].sort((a, b) => b.count - a.count)[0];
    if (mostSoldEl && mostSoldBand) {
      const pct = ((mostSoldBand.count / records.length) * 100).toFixed(1);
      mostSoldEl.textContent = mostSoldBand.label;
      if (mostSoldSubEl) mostSoldSubEl.textContent = `${mostSoldBand.count} pieces sold (${pct}% of all sales)`;
    }

    // 2. Highest Profit % / Month Range
    const bestMonthlyBand = [...activeBands].sort((a, b) => (b.totalMonthlyRoi / b.count) - (a.totalMonthlyRoi / a.count))[0];
    if (bestMonthlyEl && bestMonthlyBand) {
      const avgRoi = (bestMonthlyBand.totalMonthlyRoi / bestMonthlyBand.count).toFixed(2);
      const sign = Number(avgRoi) >= 0 ? '+' : '';
      bestMonthlyEl.textContent = `${sign}${avgRoi}% / mo`;
      if (bestMonthlySubEl) bestMonthlySubEl.textContent = `In range ${bestMonthlyBand.label}`;
    }

    // 3. Highest Total Profit Range
    const mostProfitBand = [...activeBands].sort((a, b) => b.totalProfit - a.totalProfit)[0];
    if (mostProfitEl && mostProfitBand) {
      const sign = mostProfitBand.totalProfit >= 0 ? '+' : '';
      mostProfitEl.textContent = `${sign}₹${mostProfitBand.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
      if (mostProfitSubEl) mostProfitSubEl.textContent = `In range ${mostProfitBand.label}`;
    }

    // Render Price Range Progress Cards
    const maxCount = Math.max(...activeBands.map(b => b.count), 1);

    container.innerHTML = activeBands.map(band => {
      const countPct = ((band.count / records.length) * 100).toFixed(1);
      const barFillWidth = Math.max(8, ((band.count / maxCount) * 100));
      const avgBandDays = Math.round(band.totalDays / band.count);
      const avgBandRoi = (band.totalMonthlyRoi / band.count).toFixed(2);
      const roiSign = Number(avgBandRoi) >= 0 ? '+' : '';
      const profitSign = band.totalProfit >= 0 ? '+' : '';

      return `
        <div style="background: var(--bg-card); border: 1px solid var(--border-light); padding: 10px 14px; border-radius: 6px; display: flex; flex-direction: column; gap: 6px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <strong style="color: var(--text-main); font-size: 13px;">${band.label}</strong>
              <span style="font-size: 11px; font-weight: 700; background: var(--bg-base); border: 1px solid var(--border-light); padding: 2px 8px; border-radius: 4px; color: var(--text-gold-dark);">
                ${band.count} sold (${countPct}%)
              </span>
              <span style="font-size: 11px; font-weight: 700; background: rgba(34, 197, 94, 0.12); border: 1px solid rgba(34, 197, 94, 0.25); padding: 2px 8px; border-radius: 4px; color: #22c55e;">
                ${roiSign}${avgBandRoi}%/mo avg
              </span>
              <span style="font-size: 11px; color: var(--text-muted);">
                Avg holding: <strong style="color: var(--info-color, #38bdf8);">${avgBandDays} days</strong>
              </span>
            </div>
            <div style="text-align: right; font-size: 12px; display: flex; gap: 12px; align-items: center;">
              <div>
                <span style="color: var(--text-muted); font-size: 10px; text-transform: uppercase;">Revenue: </span>
                <strong style="color: var(--text-gold-dark);">₹${band.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
              </div>
              <div>
                <span style="color: var(--text-muted); font-size: 10px; text-transform: uppercase;">Profit: </span>
                <strong style="color: ${band.totalProfit >= 0 ? '#22c55e' : '#ef4444'};">${profitSign}₹${band.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
              </div>
            </div>
          </div>
          <!-- Visual Status Bar -->
          <div style="width: 100%; height: 5px; background: var(--bg-base); border-radius: 3px; overflow: hidden;">
            <div style="width: ${barFillWidth}%; height: 100%; background: linear-gradient(90deg, #22c55e, #d4af37); border-radius: 3px; transition: width 0.3s ease;"></div>
          </div>
        </div>
      `;
    }).join('');
  },

  // ── Customer & Client Intelligence ──────────────────────────────────────────

  renderCustomerIntelligence(records) {
    const tbody = document.getElementById('analyzer-customer-tbody');
    const emptyEl = document.getElementById('analyzer-customer-empty-state');
    const badgeEl = document.getElementById('analyzer-customer-count-badge');
    const totalClientsEl = document.getElementById('analyzer-customer-metric-total');
    const topSpendEl = document.getElementById('analyzer-customer-metric-top-spend');
    const topSpendSubEl = document.getElementById('analyzer-customer-metric-top-spend-sub');
    const topProfitEl = document.getElementById('analyzer-customer-metric-top-profit');
    const topProfitSubEl = document.getElementById('analyzer-customer-metric-top-profit-sub');
    const avgLtvEl = document.getElementById('analyzer-customer-metric-avg-ltv');

    if (!tbody) return;
    tbody.innerHTML = '';

    const activeRecords = (records || []).filter(r => r && !r.deletedFromSalesLedger);

    if (activeRecords.length === 0) {
      if (emptyEl) emptyEl.classList.remove('hidden');
      if (tbody.closest('table')) tbody.closest('table').classList.add('hidden');
      if (badgeEl) badgeEl.textContent = '0 Active Clients';
      if (totalClientsEl) totalClientsEl.textContent = '0';
      if (topSpendEl) topSpendEl.textContent = '—';
      if (topSpendSubEl) topSpendSubEl.textContent = 'No sales data';
      if (topProfitEl) topProfitEl.textContent = '—';
      if (topProfitSubEl) topProfitSubEl.textContent = 'No sales data';
      if (avgLtvEl) avgLtvEl.textContent = '₹0.00';
      return;
    }

    if (emptyEl) emptyEl.classList.add('hidden');
    if (tbody.closest('table')) tbody.closest('table').classList.remove('hidden');

    // Aggregate by customer name
    const customerMap = new Map();
    let totalBusinessRevenue = 0;

    activeRecords.forEach(r => {
      const custName = (r.customerName || 'Direct / Anonymous').trim();
      const price = Number(r.soldPrice) || 0;
      const profit = Number(r.profit) || 0;
      const mfg = Number(r.mfgCost) || 0;
      const cat = r.category || 'Jewelry';
      const broker = (r.brokerName && r.brokerName !== '—') ? r.brokerName : null;
      const saleDate = r.saleDate ? r.saleDate.split('T')[0] : '';

      totalBusinessRevenue += price;

      if (!customerMap.has(custName)) {
        customerMap.set(custName, {
          name: custName,
          totalRevenue: 0,
          totalProfit: 0,
          totalMfgCost: 0,
          piecesCount: 0,
          categories: {},
          brokers: new Set(),
          lastDate: saleDate
        });
      }

      const entry = customerMap.get(custName);
      entry.totalRevenue += price;
      entry.totalProfit += profit;
      entry.totalMfgCost += mfg;
      entry.piecesCount += 1;
      entry.categories[cat] = (entry.categories[cat] || 0) + 1;
      if (broker) entry.brokers.add(broker);
      if (!entry.lastDate || (saleDate && saleDate > entry.lastDate)) {
        entry.lastDate = saleDate;
      }
    });

    const customers = Array.from(customerMap.values());
    // Sort by total spend descending
    customers.sort((a, b) => b.totalRevenue - a.totalRevenue);

    const uniqueCount = customers.length;
    if (badgeEl) badgeEl.textContent = `${uniqueCount} Active ${uniqueCount === 1 ? 'Client' : 'Clients'}`;
    if (totalClientsEl) totalClientsEl.textContent = uniqueCount;

    // Top Buyer by Spend
    const topBuyer = customers[0];
    if (topSpendEl && topBuyer) {
      topSpendEl.textContent = topBuyer.name;
      const pctOfTotal = totalBusinessRevenue > 0 ? ((topBuyer.totalRevenue / totalBusinessRevenue) * 100).toFixed(1) : 0;
      if (topSpendSubEl) topSpendSubEl.textContent = `₹${topBuyer.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${pctOfTotal}% of total revenue)`;
    }

    // Top Profit Contributor
    const mostProfitableBuyer = [...customers].sort((a, b) => b.totalProfit - a.totalProfit)[0];
    if (topProfitEl && mostProfitableBuyer) {
      topProfitEl.textContent = mostProfitableBuyer.name;
      const margin = mostProfitableBuyer.totalMfgCost > 0 ? ((mostProfitableBuyer.totalProfit / mostProfitableBuyer.totalMfgCost) * 100).toFixed(1) : 0;
      if (topProfitSubEl) topProfitSubEl.textContent = `+₹${mostProfitableBuyer.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${margin}% margin)`;
    }

    // Avg LTV
    if (avgLtvEl) {
      const avgLtv = uniqueCount > 0 ? totalBusinessRevenue / uniqueCount : 0;
      avgLtvEl.textContent = `₹${avgLtv.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }

    const fragment = document.createDocumentFragment();

    customers.forEach((c, idx) => {
      // Find top category
      let topCat = 'Jewelry';
      let maxCatCount = 0;
      Object.entries(c.categories).forEach(([cat, count]) => {
        if (count > maxCatCount) {
          maxCatCount = count;
          topCat = cat;
        }
      });

      const brokerList = Array.from(c.brokers).join(', ');
      const marginPct = c.totalMfgCost > 0 ? ((c.totalProfit / c.totalMfgCost) * 100).toFixed(1) : '0.0';
      const profitSign = c.totalProfit >= 0 ? '+' : '';
      const profitColor = c.totalProfit >= 0 ? '#22c55e' : '#ef4444';
      const dateFmt = c.lastDate ? new Date(c.lastDate + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
      const revPct = totalBusinessRevenue > 0 ? ((c.totalRevenue / totalBusinessRevenue) * 100).toFixed(1) : 0;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:11px;font-weight:700;color:var(--text-muted);width:20px;">#${idx + 1}</span>
            <div>
              <strong style="color:var(--text-main);font-size:13px;">${UI.escapeHtml(c.name)}</strong>
              ${brokerList ? `<div style="font-size:11px;color:var(--text-muted);">Broker: ${UI.escapeHtml(brokerList)}</div>` : ''}
            </div>
          </div>
        </td>
        <td style="text-align:center;font-weight:700;color:var(--text-main);">${c.piecesCount} ${c.piecesCount === 1 ? 'pc' : 'pcs'}</td>
        <td style="text-align:right;font-weight:800;color:var(--text-gold-dark);">
          ₹${c.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          <div style="font-size:10px;color:var(--text-muted);font-weight:normal;">${revPct}% of sales</div>
        </td>
        <td style="text-align:right;font-weight:700;color:${profitColor};">
          ${profitSign}₹${c.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          <div style="font-size:10px;font-weight:600;opacity:0.85;">(${profitSign}${marginPct}%)</div>
        </td>
        <td>
          <span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:11px;background:var(--bg-base);border:1px solid var(--border-light);color:var(--text-main);">
            ${UI.escapeHtml(topCat)}
          </span>
        </td>
        <td style="text-align:center;font-size:12px;color:var(--text-muted);">${dateFmt}</td>
      `;

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
  },

  // ── Broker Intelligence & Memo Conversion ROI ───────────────────────────────

  renderBrokerIntelligence(records) {
    const tbody = document.getElementById('analyzer-broker-tbody');
    const emptyEl = document.getElementById('analyzer-broker-empty-state');
    const badgeEl = document.getElementById('analyzer-broker-count-badge');
    if (!tbody) return;

    tbody.innerHTML = '';

    const memos = DBManager.database?.jewelryMemos || [];
    const brokerMap = new Map();

    // Map memo data
    memos.forEach(m => {
      const broker = (m.brokerName || '').trim();
      if (!broker || broker === '—') return;
      if (!brokerMap.has(broker)) {
        brokerMap.set(broker, {
          name: broker,
          memosIssued: 0,
          memoItemsCount: 0,
          soldItemsCount: 0,
          returnedItemsCount: 0,
          salesGenerated: 0,
          profitRealized: 0,
          turnaroundDays: []
        });
      }
      const b = brokerMap.get(broker);
      b.memosIssued++;
      (m.items || []).forEach(it => {
        b.memoItemsCount++;
        if (it.status === 'sold') b.soldItemsCount++;
        if (it.status === 'returned') b.returnedItemsCount++;
      });
    });

    // Map sales data (skip sales deleted from Sales ledger whose buyer/broker details were scrubbed)
    (records || []).filter(r => r && !r.deletedFromSalesLedger).forEach(r => {
      const broker = (r.brokerName || '').trim();
      if (!broker || broker === '—') return;
      if (!brokerMap.has(broker)) {
        brokerMap.set(broker, {
          name: broker,
          memosIssued: 0,
          memoItemsCount: 0,
          soldItemsCount: 0,
          returnedItemsCount: 0,
          salesGenerated: 0,
          profitRealized: 0,
          turnaroundDays: []
        });
      }
      const b = brokerMap.get(broker);
      b.salesGenerated += Number(r.soldPrice || 0);
      b.profitRealized += Number(r.profit || 0);
      if (r.daysElapsed) b.turnaroundDays.push(Number(r.daysElapsed));
    });

    const brokers = Array.from(brokerMap.values());
    brokers.sort((a, b) => b.salesGenerated - a.salesGenerated);

    if (badgeEl) badgeEl.textContent = `${brokers.length} Active ${brokers.length === 1 ? 'Broker' : 'Brokers'}`;

    if (brokers.length === 0) {
      if (emptyEl) emptyEl.classList.remove('hidden');
      if (tbody.closest('table')) tbody.closest('table').classList.add('hidden');
      return;
    }

    if (emptyEl) emptyEl.classList.add('hidden');
    if (tbody.closest('table')) tbody.closest('table').classList.remove('hidden');

    const fragment = document.createDocumentFragment();

    brokers.forEach((b, idx) => {
      const convRate = b.memoItemsCount > 0 ? ((b.soldItemsCount / b.memoItemsCount) * 100).toFixed(0) : (b.salesGenerated > 0 ? '100' : '0');
      const convNum = Number(convRate);

      let efficiencyBadge = '';
      if (convNum >= 60) {
        efficiencyBadge = '<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:700;color:#22c55e;background:rgba(34, 197, 94, 0.12);">HIGH VELOCITY 🚀</span>';
      } else if (convNum >= 30) {
        efficiencyBadge = '<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:700;color:#f59e0b;background:rgba(245, 158, 11, 0.12);">BALANCED ⚖️</span>';
      } else {
        efficiencyBadge = '<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:700;color:var(--text-muted);background:var(--bg-base);">PENDING ⏳</span>';
      }

      const profitSign = b.profitRealized >= 0 ? '+' : '';
      const profitColor = b.profitRealized >= 0 ? '#22c55e' : '#ef4444';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:11px;font-weight:700;color:var(--text-muted);width:20px;">#${idx + 1}</span>
            <strong style="color:var(--text-main);font-size:13px;">${UI.escapeHtml(b.name)}</strong>
          </div>
        </td>
        <td style="text-align:center;font-size:12px;color:var(--text-main);font-weight:600;">${b.memosIssued} Memos</td>
        <td style="text-align:center;font-size:12px;font-weight:700;color:${convNum >= 50 ? '#22c55e' : 'var(--text-main)'};">
          ${convRate}%
          <div style="font-size:10px;color:var(--text-muted);font-weight:normal;">(${b.soldItemsCount}/${b.memoItemsCount || (b.salesGenerated > 0 ? 1 : 0)} pcs sold)</div>
        </td>
        <td style="text-align:right;font-weight:700;color:var(--text-gold-dark);">₹${b.salesGenerated.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
        <td style="text-align:right;font-weight:700;color:${profitColor};">
          ${profitSign}₹${b.profitRealized.toLocaleString(undefined, { minimumFractionDigits: 2 })}
        </td>
        <td style="text-align:center;">${efficiencyBadge}</td>
      `;

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
  },

  // ── Excel Export ────────────────────────────────────────────────────────────

  async exportSalesExcel() {
    const records = this.getVisibleSalesRecords();
    if (records.length === 0) {
      UI.showToast('No sales records available to export.', true);
      return;
    }

    if (typeof XLSX === 'undefined') {
      UI.showToast('Excel exporter library not loaded.', true);
      return;
    }

    const data = records.map(r => {
      const mfgCost = Number(r.mfgCost || 0);
      const repCost = Number(r.replacementCost || mfgCost);
      const soldPrice = Number(r.soldPrice || 0);

      const mfgProfit = (r.mfgProfit !== undefined && r.mfgProfit !== null) ? Number(r.mfgProfit) : (soldPrice - mfgCost);
      const mfgMarginPct = (r.mfgMarginPct !== undefined && r.mfgMarginPct !== null) ? Number(r.mfgMarginPct) : (mfgCost > 0 ? (mfgProfit / mfgCost) * 100 : 0);

      const repProfit = (r.replacementProfit !== undefined && r.replacementProfit !== null) ? Number(r.replacementProfit) : (soldPrice - repCost);
      const repMarginPct = (r.replacementMarginPct !== undefined && r.replacementMarginPct !== null) ? Number(r.replacementMarginPct) : (repCost > 0 ? (repProfit / repCost) * 100 : 0);

      const goldGain = (r.goldCommodityGain !== undefined && r.goldCommodityGain !== null) ? Number(r.goldCommodityGain) : (mfgProfit - repProfit);

      return {
        'Sale Date': r.saleDate || '',
        'SKU': r.sku || '',
        'Piece Name': r.name || '',
        'Category': r.category || '',
        'Mfg Date': r.mfgDate || '',
        'Holding (Days)': Number(r.daysElapsed || 0),
        'Holding (Months)': Number(r.monthsElapsed || 0),
        'Sold To (Customer)': r.customerName || '',
        'Broker': r.brokerName || '',
        'Memo Ref': r.memoNumber || '',
        'Mfg Cost (₹)': mfgCost,
        'Replace Cost (₹)': repCost,
        'Sold Price (₹)': soldPrice,
        'Mfg Profit (₹)': mfgProfit,
        'Mfg Margin %': mfgMarginPct.toFixed(2) + '%',
        'Replace Profit (₹)': repProfit,
        'Replace Margin %': repMarginPct.toFixed(2) + '%',
        'Gold Inflation Gain (₹)': goldGain,
        'Profit % / Month': Number(r.monthlyProfitPct || 0).toFixed(2) + '%/mo',
        'Notes': r.notes || ''
      };
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Jewelry Sales & Velocity');

    // Auto-fit column widths based on content
    const headers = Object.keys(data[0] || {});
    const colWidths = headers.map(header => {
      const maxDataLen = data.reduce((max, row) => {
        const val = row[header] !== null && row[header] !== undefined ? String(row[header]) : '';
        return Math.max(max, val.length);
      }, 0);
      return { wch: Math.min(Math.max(header.length, maxDataLen) + 3, 60) };
    });
    ws['!cols'] = colWidths;

    const filename = `Jewelry_Sales_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
    if (window.electronAPI && window.electronAPI.saveFileDialog && window.electronAPI.saveXlsxFile) {
      const savePath = await window.electronAPI.saveFileDialog(filename);
      if (!savePath) return;
      const xlsxBase64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      await window.electronAPI.saveXlsxFile(xlsxBase64, savePath);
      UI.showToast('Sales & Velocity report exported to Excel successfully.');
    } else {
      XLSX.writeFile(wb, filename);
      UI.showToast('Sales & Velocity report exported to Excel successfully.');
    }
  },

  activePdfDocument: null,

  // ── Print Sales Report ──────────────────────────────────────────────────────

  printSalesReport() {
    const records = this.getVisibleSalesRecords();
    if (records.length === 0) {
      UI.showToast('No sales records to print.', true);
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('landscape');

    doc.setFont("georgia", "bold");
    doc.setFontSize(18);
    doc.text("JEWEL VAULT - JEWELRY SALES & DUAL PROFIT LEDGER", 14, 20);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Generated Date: ${new Date().toLocaleDateString('en-IN')}`, 14, 28);
    doc.text(`Total Records: ${records.length}`, 14, 34);

    const totalRev = records.reduce((s, r) => s + (Number(r.soldPrice) || 0), 0);
    const totalMfgProf = records.reduce((s, r) => s + (Number(r.mfgProfit !== undefined ? r.mfgProfit : r.profit) || 0), 0);
    const totalRepProf = records.reduce((s, r) => {
      const rep = (r.replacementProfit !== undefined && r.replacementProfit !== null)
        ? Number(r.replacementProfit)
        : (Number(r.soldPrice || 0) - Number(r.replacementCost || r.mfgCost || 0));
      return s + rep;
    }, 0);

    doc.text(`Total Revenue: Rs ${totalRev.toLocaleString()}`, 155, 28);
    doc.text(`Mfg Profit: Rs ${totalMfgProf.toLocaleString()}  |  Replace Profit: Rs ${totalRepProf.toLocaleString()}`, 155, 34);

    doc.setDrawColor(200);
    doc.line(14, 38, 282, 38);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Sale Date", 14, 44);
    doc.text("SKU", 36, 44);
    doc.text("Piece Name", 58, 44);
    doc.text("Category", 108, 44);
    doc.text("Holding", 132, 44);
    doc.text("Customer", 152, 44);
    doc.text("Mfg Cost", 192, 44, { align: 'right' });
    doc.text("Replace Cost", 216, 44, { align: 'right' });
    doc.text("Sold Price", 238, 44, { align: 'right' });
    doc.text("Mfg Profit", 260, 44, { align: 'right' });
    doc.text("Replace Profit", 282, 44, { align: 'right' });

    doc.line(14, 47, 282, 47);

    let y = 53;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);

    records.forEach(r => {
      if (y > 185) {
        doc.addPage();
        y = 20;
      }
      const mfgCost = Number(r.mfgCost || 0);
      const repCost = Number(r.replacementCost || mfgCost);
      const soldPrice = Number(r.soldPrice || 0);
      const mfgProfit = (r.mfgProfit !== undefined && r.mfgProfit !== null) ? Number(r.mfgProfit) : (soldPrice - mfgCost);
      const repProfit = (r.replacementProfit !== undefined && r.replacementProfit !== null) ? Number(r.replacementProfit) : (soldPrice - repCost);

      doc.text(r.saleDate || '—', 14, y);
      doc.setFont("helvetica", "bold");
      doc.text(r.sku || '', 36, y);
      doc.setFont("helvetica", "normal");
      doc.text((r.name || '').substring(0, 26), 58, y);
      doc.text((r.category || 'Jewelry').substring(0, 12), 108, y);
      doc.text(`${r.daysElapsed}d (${r.monthsElapsed}m)`, 132, y);
      doc.text((r.customerName || '—').substring(0, 18), 152, y);
      doc.text(`Rs ${mfgCost.toLocaleString()}`, 192, y, { align: 'right' });
      doc.text(`Rs ${repCost.toLocaleString()}`, 216, y, { align: 'right' });
      doc.text(`Rs ${soldPrice.toLocaleString()}`, 238, y, { align: 'right' });
      
      doc.setFont("helvetica", "bold");
      doc.text(`Rs ${mfgProfit.toLocaleString()}`, 260, y, { align: 'right' });
      doc.text(`Rs ${repProfit.toLocaleString()}`, 282, y, { align: 'right' });
      doc.setFont("helvetica", "normal");
      y += 6.5;
    });

    this.activePdfDocument = doc;
    if (window.UI) window.UI.activePdfDocument = doc;

    const iframe = document.getElementById('print-preview-iframe');
    if (iframe) {
      iframe.src = doc.output('datauristring');
    }
    UI.openModal('modal-print-preview');
  }
};

window.JewelrySalesController = JewelrySalesController;
