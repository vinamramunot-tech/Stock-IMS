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
});
