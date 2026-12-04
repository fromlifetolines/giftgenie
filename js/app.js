/**
 * js/app.js
 * CHABIAO (買前查表) 主控模組：
 *   - 相對路徑載入 ./data/*.json
 *   - 分類篩選與兩層搜尋（含 Damerau-Levenshtein 距離 <= 2 拼錯容錯）
 *   - 輕量指標磁吸（<= 4px）與無障礙動態降級
 */

import { initAnalytics, trackSearchQuery } from './analytics.js';
import { mountCardCalculator } from './card-calculator.js';
import { renderPromoMatrix } from './promo-matrix.js';
import { mountWishlistCard } from './wishlist.js';
import { createDetailDrawer } from './detail-drawer.js';

const state = {
  products: [],
  offers: [],
  cards: [],
  promos: [],
  meta: {},
  activeCategory: '全部',
  searchQuery: '',
};

const els = {
  syncStatusText: document.getElementById('sync-status-text'),
  footerSyncTime: document.getElementById('footer-sync-time'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  categoryChips: document.getElementById('category-chips'),
  catalogCount: document.getElementById('catalog-count'),
  fuzzyBanner: document.getElementById('fuzzy-banner'),
  fuzzyBannerText: document.getElementById('fuzzy-banner-text'),
  fuzzyResetBtn: document.getElementById('fuzzy-reset-btn'),
  productGrid: document.getElementById('product-grid'),
  searchWishlistMount: document.getElementById('search-wishlist-mount'),
  standaloneCalculator: document.getElementById('standalone-calculator'),
  promoGrid: document.getElementById('promo-grid'),
  footerWishlistMount: document.getElementById('footer-wishlist-mount'),
  drawerEl: document.getElementById('detail-drawer'),
  backdropEl: document.getElementById('drawer-backdrop'),
  drawerContent: document.getElementById('drawer-content'),
  drawerCrumb: document.getElementById('drawer-crumb'),
  drawerClose: document.getElementById('drawer-close'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMsrp(msrpTwd) {
  if (typeof msrpTwd === 'number' && Number.isFinite(msrpTwd)) {
    return `NT$ ${msrpTwd.toLocaleString('zh-TW')}`;
  }
  return String(msrpTwd || '以商品頁為準');
}

/**
 * Damerau-Levenshtein distance (counts adjacent transposition such as
 * "siwtch" -> "switch" as distance 1, and handles edits <= 2 cleanly).
 */
function damerauLevenshtein(a, b) {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) d[i][0] = i;
  for (let j = 0; j <= n; j += 1) d[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        s[i - 1] === t[j - 2] &&
        s[i - 2] === t[j - 1]
      ) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

function normalizeQuery(q) {
  return String(q || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function getProductSearchTokens(product) {
  const fields = [
    product.name,
    product.brand,
    product.model_code,
    product.category,
    ...(Array.isArray(product.aliases) ? product.aliases : []),
  ]
    .filter(Boolean)
    .map((s) => String(s).toLowerCase());

  const tokens = new Set();
  for (const field of fields) {
    tokens.add(field);
    for (const part of field.split(/[\s\-_/（）()、,，]+/)) {
      if (part.length >= 2) tokens.add(part);
    }
  }
  return { fields, tokens: Array.from(tokens) };
}

/**
 * Two-Tier Search:
 *   Tier 1: Direct substring match across name, brand, model_code, category, aliases
 *   Tier 2: Damerau-Levenshtein <= 2 fuzzy typo fallback (e.g. "siwtch" -> "Switch 2")
 */
function runTwoTierSearch(products, rawQuery) {
  const q = normalizeQuery(rawQuery);
  if (!q) {
    return { items: products, matchType: 'all', suggestedLabel: '' };
  }

  const queryParts = q.split(' ').filter(Boolean);

  // Tier 1: Direct match
  const exactMatches = products.filter((product) => {
    const haystack = [
      product.name,
      product.brand,
      product.model_code,
      product.category,
      ...(Array.isArray(product.aliases) ? product.aliases : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return queryParts.every((part) => haystack.includes(part));
  });

  if (exactMatches.length > 0) {
    return { items: exactMatches, matchType: 'exact', suggestedLabel: '' };
  }

  // Tier 2: Fuzzy typo match (edit distance <= 2)
  if (q.length < 3) {
    return { items: [], matchType: 'none', suggestedLabel: '' };
  }

  const scored = [];
  for (const product of products) {
    const { tokens } = getProductSearchTokens(product);
    let bestDist = Infinity;

    for (const qPart of queryParts) {
      if (qPart.length < 3) continue;
      for (const token of tokens) {
        if (Math.abs(token.length - qPart.length) > 2) continue;
        const dist = damerauLevenshtein(qPart, token);
        if (dist <= 2 && dist < bestDist) {
          bestDist = dist;
        }
      }
    }

    if (bestDist <= 2) {
      scored.push({ product, dist: bestDist });
    }
  }

  scored.sort((a, b) => a.dist - b.dist);
  if (scored.length > 0) {
    return {
      items: scored.map((s) => s.product),
      matchType: 'fuzzy',
      suggestedLabel: scored[0].product.name,
    };
  }

  return { items: [], matchType: 'none', suggestedLabel: '' };
}

function bindMagneticMotion(root = document) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const maxOffset = 4;

  root.querySelectorAll('.magnetic-cta').forEach((el) => {
    if (el.dataset.magneticBound === '1') return;
    el.dataset.magneticBound = '1';

    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const rect = el.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width - 0.5;
      const relY = (e.clientY - rect.top) / rect.height - 0.5;
      const mx = Math.max(-maxOffset, Math.min(maxOffset, relX * maxOffset * 2));
      const my = Math.max(-maxOffset, Math.min(maxOffset, relY * maxOffset * 2));
      el.style.setProperty('--mx', `${mx.toFixed(2)}px`);
      el.style.setProperty('--my', `${my.toFixed(2)}px`);
    });

    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--mx', '0px');
      el.style.setProperty('--my', '0px');
    });
  });
}

const drawer = createDetailDrawer({
  drawerEl: els.drawerEl,
  backdropEl: els.backdropEl,
  contentEl: els.drawerContent,
  crumbEl: els.drawerCrumb,
  closeBtnEl: els.drawerClose,
  onBindMagnetic: bindMagneticMotion,
});

function renderCategoryChips() {
  const categories = ['全部'];
  for (const p of state.products) {
    if (p.category && !categories.includes(p.category)) {
      categories.push(p.category);
    }
  }

  els.categoryChips.innerHTML = categories
    .map(
      (cat) => `
        <button
          type="button"
          role="tab"
          aria-selected="${state.activeCategory === cat ? 'true' : 'false'}"
          class="chip ${state.activeCategory === cat ? 'is-active' : ''}"
          data-category="${escapeHtml(cat)}"
        >
          ${escapeHtml(cat)}
        </button>
      `
    )
    .join('');

  els.categoryChips.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeCategory = chip.getAttribute('data-category') || '全部';
      renderCategoryChips();
      renderCatalog({ recordSearch: false });
    });
  });
}

function renderCatalog({ recordSearch = false } = {}) {
  const query = state.searchQuery.trim();
  els.searchClear.hidden = query.length === 0;

  if (state.products.length === 0) {
    els.catalogCount.textContent = '0 筆已核對商品';
    els.fuzzyBanner.hidden = true;
    els.productGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h3 class="empty-state__title">查表資料庫尚未同步</h3>
        <p class="empty-state__desc">
          本站堅持零虛假資料原則。請先於本機設定 Google Sheets 環境變數並執行資料同步，同步後將即時顯示真實核對商品。
        </p>
      </div>
    `;
    els.searchWishlistMount.hidden = true;
    return;
  }

  // Category filter applies when browsing without search, or narrows search if non-All
  const basePool =
    state.activeCategory === '全部'
      ? state.products
      : state.products.filter((p) => p.category === state.activeCategory);

  let result = runTwoTierSearch(basePool, query);

  // If searching within a specific category yielded nothing, retry across all categories
  if (query && result.items.length === 0 && state.activeCategory !== '全部') {
    result = runTwoTierSearch(state.products, query);
  }

  if (recordSearch && query) {
    trackSearchQuery({
      query,
      matchType: result.matchType,
      resultCount: result.items.length,
    });
  }

  if (result.matchType === 'fuzzy' && result.suggestedLabel) {
    els.fuzzyBanner.hidden = false;
    els.fuzzyBannerText.textContent = `已自動比對相近型號：${result.suggestedLabel}`;
  } else {
    els.fuzzyBanner.hidden = true;
  }

  els.catalogCount.textContent = `共 ${result.items.length} 筆核對檔案`;

  if (result.items.length === 0) {
    els.productGrid.innerHTML = '';
    els.searchWishlistMount.hidden = false;
    mountWishlistCard(els.searchWishlistMount, {
      initialQuery: query,
      webhookUrl: state.meta.wishlist_webhook_url || '',
      heading: '目前尚無此型號的實測避坑檔',
      description: `查無「${query}」的現有檔案。留下型號與預算，24 小時免費幫你查底價與刷卡分期避雷。`,
      instanceId: 'search-wishlist',
    });
    bindMagneticMotion(els.searchWishlistMount);
    return;
  }

  els.searchWishlistMount.hidden = true;
  els.productGrid.innerHTML = result.items
    .map((product) => {
      const firstPitfall =
        Array.isArray(product.dealbreakers) && product.dealbreakers.length > 0
          ? product.dealbreakers[0]
          : '';
      const hasTax =
        typeof product.tax_refund_twd === 'number' &&
        product.tax_refund_twd > 0;
      const verifiedOfferCount = state.offers.filter(
        (o) => o.product_id === product.product_id
      ).length;

      return `
        <button
          type="button"
          class="product-card"
          data-product-id="${escapeHtml(product.product_id)}"
          aria-label="查看 ${escapeHtml(product.name)} 避坑詳情與刷卡試算"
        >
          <div class="product-card__media">
            <div class="product-card__img-wrap">
              <img
                class="product-card__img"
                src="${escapeHtml(product.image)}"
                alt="${escapeHtml(`${product.brand} ${product.name}`.trim())}"
                width="600"
                height="600"
                loading="lazy"
              />
              ${
                hasTax
                  ? `<span class="product-card__badge-top tabular-nums">可退稅 NT$ ${product.tax_refund_twd.toLocaleString(
                      'zh-TW'
                    )}</span>`
                  : ''
              }
            </div>
          </div>
          <div class="product-card__body">
            <div class="product-card__kicker">
              <span>${escapeHtml(
                `${product.brand}${
                  product.category ? ` ・ ${product.category}` : ''
                }`
              )}</span>
              <span class="tabular-nums">${escapeHtml(
                product.model_code || ''
              )}</span>
            </div>
            <h3 class="product-card__name">${escapeHtml(product.name)}</h3>
            <div class="product-card__price-row">
              <span class="product-card__price tabular-nums">${escapeHtml(
                formatMsrp(product.msrp_twd)
              )}</span>
              <span class="product-card__price-note">${
                verifiedOfferCount > 0
                  ? `${verifiedOfferCount} 個核對通路`
                  : '通路直連核對中'
              }</span>
            </div>
            ${
              firstPitfall
                ? `<div class="product-card__pitfall"><span class="product-card__pitfall-tag">缺點 1</span>${escapeHtml(
                    firstPitfall
                  )}</div>`
                : ''
            }
            <div class="product-card__footer tabular-nums">
              <span>查核 ${escapeHtml(product.verified_at || '未標註')}</span>
              ${
                product.is_stale
                  ? `<span class="stale-tag">逾 14 天</span>`
                  : `<span>查看 3 缺點與試算 →</span>`
              }
            </div>
          </div>
        </button>
      `;
    })
    .join('');

  els.productGrid.querySelectorAll('.product-card').forEach((cardBtn) => {
    cardBtn.addEventListener('click', () => {
      const id = cardBtn.getAttribute('data-product-id');
      const product = state.products.find((p) => p.product_id === id);
      if (product) {
        drawer.open(product, {
          offers: state.offers,
          cards: state.cards,
          promos: state.promos,
        });
      }
    });
  });
}

function setupNavigation() {
  const navButtons = document.querySelectorAll('[data-nav-target]');
  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-nav-target');
      const targetEl = document.getElementById(targetId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      navButtons.forEach((b) => {
        b.classList.toggle(
          'is-active',
          b.getAttribute('data-nav-target') === targetId
        );
      });
    });
  });
}

async function fetchJsonSafe(relPath, fallback) {
  try {
    const res = await fetch(relPath, { cache: 'no-cache' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

async function bootstrap() {
  setupNavigation();
  bindMagneticMotion(document);

  const [products, offers, cards, promos, meta] = await Promise.all([
    fetchJsonSafe('./data/products.json', []),
    fetchJsonSafe('./data/offers.json', []),
    fetchJsonSafe('./data/cards.json', []),
    fetchJsonSafe('./data/promos.json', []),
    fetchJsonSafe('./data/meta.json', {}),
  ]);

  state.products = Array.isArray(products) ? products : [];
  state.offers = Array.isArray(offers) ? offers : [];
  state.cards = Array.isArray(cards) ? cards : [];
  state.promos = Array.isArray(promos) ? promos : [];
  state.meta = meta && typeof meta === 'object' ? meta : {};

  if (state.meta.ga4_measurement_id) {
    initAnalytics(state.meta.ga4_measurement_id);
  }

  if (state.meta.synced_date_taipei) {
    els.syncStatusText.textContent = `資料核對至 ${state.meta.synced_date_taipei}`;
    els.footerSyncTime.textContent = `最後同步：${state.meta.synced_date_taipei}`;
  } else {
    els.syncStatusText.textContent = '等待首次資料同步';
    els.footerSyncTime.textContent = '尚未執行 Google Sheets 同步';
  }

  renderCategoryChips();
  renderCatalog();

  mountCardCalculator(els.standaloneCalculator, state.cards, {
    instanceId: 'standalone-calc',
  });

  renderPromoMatrix(els.promoGrid, state.promos);

  mountWishlistCard(els.footerWishlistMount, {
    webhookUrl: state.meta.wishlist_webhook_url || '',
    heading: '24 小時免費查底價與分期避雷',
    description:
      '想買的家電、遊戲機或 3C 還沒收錄？留下型號與預算，我們替你先翻完災情與信用卡分期條款。',
    instanceId: 'footer-wishlist',
  });
  bindMagneticMotion(els.footerWishlistMount);

  // Search handlers
  let searchDebounce = null;
  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      renderCatalog({ recordSearch: false });
    }, 120);
  });

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.searchQuery = els.searchInput.value;
    renderCatalog({ recordSearch: true });
  });

  els.searchClear.addEventListener('click', () => {
    els.searchInput.value = '';
    state.searchQuery = '';
    renderCatalog({ recordSearch: false });
    els.searchInput.focus();
  });

  els.fuzzyResetBtn.addEventListener('click', () => {
    els.searchInput.value = '';
    state.searchQuery = '';
    state.activeCategory = '全部';
    renderCategoryChips();
    renderCatalog({ recordSearch: false });
  });

  // Deep link support: #product={product_id}
  if (window.location.hash.startsWith('#product=')) {
    const pid = decodeURIComponent(window.location.hash.slice('#product='.length));
    const found = state.products.find((p) => p.product_id === pid);
    if (found) {
      drawer.open(found, {
        offers: state.offers,
        cards: state.cards,
        promos: state.promos,
      });
    }
  }
}

bootstrap();
