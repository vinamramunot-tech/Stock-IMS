const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const styleCss = fs.readFileSync(path.resolve(__dirname, '../renderer/css/style.css'), 'utf8');
const customCss = fs.readFileSync(path.resolve(__dirname, '../renderer/css/custom.css'), 'utf8');
const indexHtml = fs.readFileSync(path.resolve(__dirname, '../renderer/index.html'), 'utf8');
const appJs = fs.readFileSync(path.resolve(__dirname, '../renderer/js/app.js'), 'utf8');

test('Multi-Device UI Integrity (Desktop, iPad/Tablet, iPhone Portrait/Landscape & Themes)', async (t) => {
  await t.test('1. Light & Dark theme variables prevent dark-on-dark headers, navbars, switches & active icons', () => {
    for (const token of ['--bg-header-glass', '--bg-nav-glass', '--bg-subtle-pill', '--border-medium', '--sheet-grabber', '--nav-active-icon']) {
      assert.ok(styleCss.includes(token), `style.css defines ${token}`);
    }

    assert.match(
      styleCss,
      /\.nav-item\.active\s+svg\s*\{[^}]*var\(--nav-active-icon/s,
      'Active sidebar icon uses --nav-active-icon for contrast in both Light and Dark mode'
    );
    assert.match(
      styleCss,
      /\.app-header\s*\{[^}]*background:\s*var\(--bg-header-glass/s,
      'Mobile frosted header uses theme-aware --bg-header-glass instead of hardcoded dark background'
    );
    assert.match(
      styleCss,
      /\.modal-card::before\s*\{[^}]*background:\s*var\(--sheet-grabber/s,
      'Bottom-sheet grabber handle uses theme-aware --sheet-grabber'
    );
    assert.match(
      customCss,
      /\.mobile-bottom-nav\s*\{[^}]*background-color:\s*var\(--bg-nav-glass/s,
      'Mobile bottom nav uses theme-aware --bg-nav-glass'
    );
  });

  await t.test('2. iPhone Landscape (844-932px wide) hides desktop header-right, shows mobile-action-bar & centers search icon', () => {
    assert.match(
      customCss,
      /@media[^{]*orientation:\s*landscape[\s\S]*?\.header-right\s*\{[^}]*display:\s*none\s*!important/s,
      'Phone landscape hides desktop .header-right even on wide iPhones (>768px)'
    );
    assert.match(
      customCss,
      /@media[^{]*orientation:\s*landscape[\s\S]*?\.mobile-action-bar\s*\{[^}]*display:\s*flex\s*!important/s,
      'Phone landscape shows compact .mobile-action-bar'
    );
    assert.match(
      customCss,
      /@media[^{]*orientation:\s*landscape[\s\S]*?\.search-icon\s*\{[^}]*top:\s*50%\s*!important;[^}]*transform:\s*translateY\(-50%\)\s*!important/s,
      'Landscape search icon stays vertically centered inside .search-box'
    );
  });

  await t.test('3. iPad & Tablet support: dedicated 769-1100px breakpoint and phone vs tablet detection', () => {
    assert.match(
      customCss,
      /@media\s+screen\s+and\s*\(min-width:\s*769px\)\s+and\s*\(max-width:\s*1100px\)[\s\S]*?\.workspace-sidebar\s*\{[^}]*width:\s*200px/s,
      'Tablet breakpoint compacts sidebar to 200px on 769-1100px screens'
    );
    assert.ok(
      appJs.includes('Math.min(window.innerWidth, window.innerHeight) <= 600') &&
      appJs.includes("classList.toggle('platform-tablet'"),
      'app.js distinguishes handheld phones from iPads so iPad landscape keeps desktop sidebar'
    );
  });

  await t.test('4. Modal tables support horizontal scrolling & popover/touch targets adapt to mobile', () => {
    const scrollMatches = indexHtml.match(/overflow-x:\s*auto;\s*-webkit-overflow-scrolling:\s*touch;/g) || [];
    assert.ok(scrollMatches.length >= 3, 'Modal item/batch-sale tables have horizontal scroll wrappers');

    assert.match(
      styleCss,
      /\.cloud-status-popover\s*\{[^}]*max-width:\s*calc\(100vw\s*-\s*24px\)/s,
      'Cloud status popover never overflows narrow viewports'
    );
    assert.match(
      styleCss,
      /\.catalog-grid-container\s+\.product-actions\s+\.btn\s*\{[^}]*min-height:\s*40px\s*!important/s,
      'Mobile catalog card buttons have comfortable touch target height (>= 40px)'
    );
  });

  await t.test('5. Luxury Light Mode palette, tabular numerals, sticky filters, ⌘K pill & mobile pull-to-refresh UX', () => {
    const startupJs = fs.readFileSync(path.resolve(__dirname, '../renderer/js/startup.js'), 'utf8');

    // Warm luxury light palette (no stark #000000 for danger/success/gold accents)
    assert.ok(styleCss.includes('--bg-base: #FAF8F5'), 'Warm alabaster canvas in Light Mode');
    assert.ok(styleCss.includes('--text-gold: #9A7420'), 'Brushed gold accent in Light Mode');
    assert.ok(styleCss.includes('--danger-red: #DC2626'), 'Semantic crimson danger in Light Mode');
    assert.ok(styleCss.includes('--success-green: #15803D'), 'Semantic emerald success in Light Mode');

    // Tabular numerals & clean non-floating filter bar (no awkward floating/peeking above bar)
    assert.match(customCss, /font-variant-numeric:\s*tabular-nums/, 'Financial numbers use tabular-nums alignment');
    assert.match(customCss, /\.workspace-main\s+\.filter-bar\s*\{[^}]*position:\s*relative/s, 'Filter bar stays docked cleanly without floating over scrolled cards');

    // Discoverable ⌘K pill hidden in Showroom Mode & live mobile sync dot
    assert.match(indexHtml, /id="btn-header-command-palette"[^>]*data-client-hide/, '⌘K Quick Jump button is present and hidden in Showroom Mode');
    assert.match(indexHtml, /id="mobile-sync-dot"/, 'Mobile sync button includes live status dot');
    assert.match(indexHtml, /id="ptr-indicator"/, 'Workspace includes pull-to-refresh indicator');
    assert.match(startupJs, /initPullToRefresh\s*\(\)/, 'Startup wires non-invasive touch pull-to-refresh');
    assert.match(appJs, /btn-header-command-palette/, 'App wires header Quick Jump button to Command Palette');
  });

  await t.test('7. Clean Boot State: no stacked Insights+Catalog flash, single vault read, and IDB timeout protection', () => {
    const tauriShimJs = fs.readFileSync(path.join(__dirname, '../renderer/js/tauri-shim.js'), 'utf8');
    const dbManagerJs = fs.readFileSync(path.join(__dirname, '../renderer/js/db-manager.js'), 'utf8');

    assert.ok(indexHtml.includes('<div id="tab-jewelry-analyzer" class="tab-content hidden">'), 'Insights tab starts hidden on initial load');
    assert.ok(indexHtml.includes('<div id="tab-catalog" class="tab-content active">'), 'Catalog tab is the sole active tab on initial load');
    assert.ok(indexHtml.includes('<div class="sidebar-app-group hidden" data-app-group="emerald">'), 'Emerald sidebar group starts hidden on initial load');
    assert.ok(indexHtml.includes('<div class="sidebar-app-group hidden" data-app-group="stone">'), 'Loose Stones sidebar group starts hidden on initial load');
    assert.ok(tauriShimJs.includes('req.onblocked'), 'IndexedDB open handles onblocked to prevent WKWebView startup hangs');
    assert.ok(dbManagerJs.includes('preloadedFileInfo = null'), 'DBManager.loadVault reuses preloaded fileInfo to avoid double vault reads on boot');
  });
});
