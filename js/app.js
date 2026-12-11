/**
 * js/app.js (CHABIAO v3.2)
 * 真實商品搜尋 ＋ 零貼字深連結直達：
 *   - 首頁顯示合作通路商品與通路篩選
 *   - 三層智慧搜尋：
 *       1. 搜尋商品與同款跨通路比價
 *       2. 熱門關鍵字直達搜尋頁（data/deeplinks.json）
 *       3. 其他合作通路搜尋入口（data/offers.json）
 */

import {
  initAnalytics,
  trackSearchQuery,
  trackOutboundClick,
  trackSavingsGame,
} from './analytics.js';
import { renderSavingsGame } from './savings-game.js?v=2f4e440';

const STORE_FILTERS = [
  { label: '全部', offerId: null },
  { label: '蝦皮商城', offerId: 3205 },
  { label: 'KKday 旅遊', offerId: 1809 },
  { label: '樂天市場', offerId: 2170 },
  { label: 'Pinkoi', offerId: 3506 },
  { label: 'JOYTEL 網卡', offerId: 5884 },
];

const FUZZY_DICTIONARY = [
  { typoTarget: 'switch', display: 'Switch' },
  { typoTarget: 'ps5', display: 'PS5' },
  { typoTarget: 'dyson', display: 'Dyson' },
  { typoTarget: 'esim', display: 'eSIM' },
  { typoTarget: 'kkday', display: 'KKday' },
];

const COUPANG_FIXED_NOTE = '即時價格與優惠條件以酷澎商品頁為準';

const state = {
  catalog: [],
  offers: [],
  deeplinks: [],
  syncStatus: {},
  loadErrors: [],
  activeOfferId: null,
  query: '',
};

const els = {
  syncStatusText: document.getElementById('sync-status-text'),
  footerSyncTime: document.getElementById('footer-sync-time'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  storeChips: document.getElementById('store-chips'),
  savingsGameSection: document.getElementById('savings-game'),
  quickSearchSection: document.getElementById('quick-search-section'),
  quickSearchGroups: document.getElementById('quick-search-groups'),
  searchResultsSection: document.getElementById('search-results-section'),
  searchResultsMeta: document.getElementById('search-results-meta'),
  fuzzyBanner: document.getElementById('fuzzy-banner'),
  fuzzyBannerText: document.getElementById('fuzzy-banner-text'),
  skuCompareMount: document.getElementById('sku-compare-mount'),
  searchCatalogGrid: document.getElementById('search-catalog-grid'),
  deeplinkTier: document.getElementById('deeplink-tier'),
  deeplinkGrid: document.getElementById('deeplink-grid'),
  fallbackTier: document.getElementById('fallback-tier'),
  fallbackGrid: document.getElementById('fallback-grid'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpsUrl(url) {
  const s = String(url || '').trim();
  return /^https:\/\//i.test(s) ? s : '';
}

function formatSyncTime(iso) {
  if (!iso) return '尚未同步';
  try {
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 16);
  }
}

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

function resolveFuzzyQuery(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (q.length < 3) return null;
  for (const part of q.split(/\s+/)) {
    if (part.length < 3) continue;
    for (const entry of FUZZY_DICTIONARY) {
      if (part === entry.typoTarget) return null;
      const dist = damerauLevenshtein(part, entry.typoTarget);
      if (dist > 0 && dist <= 2) {
        return entry;
      }
    }
  }
  return null;
}

function renderPassArrow() {
  return `
    <span class="pass-arrow" aria-hidden="true">
      <svg class="pass-arrow__svg pass-arrow__svg--primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
      </svg>
      <svg class="pass-arrow__svg pass-arrow__svg--incoming" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
      </svg>
    </span>
  `;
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

function renderProductCard(item, syncLabel) {
  const imgUrl = safeHttpsUrl(item.image_url);
  const trackUrl = safeHttpsUrl(item.tracking_url);
  const isCoupang = Number(item.offer_id) === 6434;
  const hasPrice = !isCoupang && typeof item.price_twd === 'number' && item.price_twd > 0;
  const priceText = isCoupang
    ? COUPANG_FIXED_NOTE
    : hasPrice
      ? `NT$ ${item.price_twd.toLocaleString('zh-TW')}`
      : '以賣場即時頁面為準';

  return `
    <article class="product-card ${imgUrl ? '' : 'product-card--text-only'}">
      ${
        imgUrl
          ? `
            <div class="product-card__media">
              <div class="product-card__img-wrap">
                <img
                  class="product-card__img"
                  src="${escapeHtml(imgUrl)}"
                  alt="${escapeHtml(item.title)}"
                  width="600"
                  height="600"
                  loading="lazy"
                />
              </div>
            </div>
          `
          : ''
      }
      <div class="product-card__body">
        <div class="product-card__top">
          <span class="product-card__store">${escapeHtml(item.store_name || '合作通路')}</span>
          ${item.is_promotion ? `<span class="product-card__promo">促銷中</span>` : ''}
        </div>
        <h3 class="product-card__name">${escapeHtml(item.title)}</h3>
        <div class="product-card__price tabular-nums">${escapeHtml(priceText)}</div>
          <p class="product-card__note tabular-nums">更新於 ${escapeHtml(syncLabel)}，售價以賣場頁面為準</p>
        ${
          trackUrl
            ? `
              <a
                class="cta-pill roll-btn magnetic-cta"
                href="${escapeHtml(trackUrl)}"
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-outbound-platform="${escapeHtml(item.store_name)}"
                data-outbound-id="${escapeHtml(item.id)}"
              >
                <span class="roll-text">
                  <span class="roll-text__layer roll-text__layer--base">前往賣場查看</span>
                  <span class="roll-text__layer roll-text__layer--clone" aria-hidden="true">前往賣場查看</span>
                </span>
                ${renderPassArrow()}
              </a>
            `
            : ''
        }
      </div>
    </article>
  `;
}

function attachOutboundListeners(container) {
  container.querySelectorAll('[data-outbound-platform]').forEach((el) => {
    el.addEventListener('click', () => {
      trackOutboundClick({
        platform: el.getAttribute('data-outbound-platform') || '',
        keyword: state.query || '',
        itemId: el.getAttribute('data-outbound-id') || '',
      });
    });
  });
}

function renderStoreChips() {
  els.storeChips.innerHTML = STORE_FILTERS.map(
    (s) => `
      <button
        type="button"
        role="tab"
        aria-selected="${state.activeOfferId === s.offerId ? 'true' : 'false'}"
        class="chip ${state.activeOfferId === s.offerId ? 'is-active' : ''}"
        data-offer-id="${s.offerId === null ? '' : String(s.offerId)}"
      >
        ${escapeHtml(s.label)}
      </button>
    `
  ).join('');

  els.storeChips.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.getAttribute('data-offer-id');
      state.activeOfferId = raw ? Number(raw) : null;
      renderStoreChips();
      renderView();
    });
  });
}

function renderQuickSearches() {
  const groups = [
    { label: '購物', offerIds: [3205, 2170], limit: 8 },
    { label: '旅遊與網卡', offerIds: [1809, 5884], limit: 8 },
    { label: '禮物與設計', offerIds: [3506], limit: 4 },
  ];

  els.quickSearchGroups.innerHTML = groups
    .map((group) => {
      const keywords = Array.from(
        new Set(
          state.deeplinks
            .filter((link) => group.offerIds.includes(Number(link.offer_id)))
            .map((link) => String(link.keyword || '').trim())
            .filter(Boolean)
        )
      ).slice(0, group.limit);

      if (keywords.length === 0) return '';
      return `
        <div class="quick-search__group">
          <h3 class="quick-search__label">${escapeHtml(group.label)}</h3>
          <div class="quick-search__chips">
            ${keywords
              .map(
                (keyword) =>
                  `<button type="button" class="quick-search__chip" data-quick-query="${escapeHtml(keyword)}">${escapeHtml(keyword)}</button>`
              )
              .join('')}
          </div>
        </div>
      `;
    })
    .join('');

  els.quickSearchGroups.querySelectorAll('[data-quick-query]').forEach((button) => {
    button.addEventListener('click', () => {
      const keyword = button.getAttribute('data-quick-query') || '';
      state.query = keyword;
      els.searchInput.value = keyword;
      renderView({ recordAnalytics: true });
      els.searchResultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function renderCrossStoreSkuGroups(matchedProducts) {
  const groups = new Map();
  for (const p of matchedProducts) {
    if (!p.sku || !p.has_cross_store_match) continue;
    if (!groups.has(p.sku)) groups.set(p.sku, []);
    groups.get(p.sku).push(p);
  }

  const validGroups = Array.from(groups.entries()).filter(([, list]) => {
    const storeIds = new Set(list.map((i) => i.offer_id));
    return storeIds.size >= 2;
  });

  if (validGroups.length === 0) {
    els.skuCompareMount.innerHTML = '';
    return;
  }

  els.skuCompareMount.innerHTML = validGroups
    .slice(0, 3)
    .map(([sku, list]) => {
      const sorted = [...list].sort(
        (a, b) => (a.price_twd ?? Infinity) - (b.price_twd ?? Infinity)
      );
      return `
        <div class="sku-group">
          <div class="sku-group__head">
            <h3 class="tier-block__title" style="margin:0;">同款跨通路比價：${escapeHtml(
              sorted[0].title
            )}</h3>
            <span class="sku-group__badge tabular-nums">SKU: ${escapeHtml(sku)}</span>
          </div>
          <div class="sku-group__rows">
            ${sorted
              .map((item) => {
                const trackUrl = safeHttpsUrl(item.tracking_url);
                const priceText =
                  typeof item.price_twd === 'number' && item.price_twd > 0
                    ? `NT$ ${item.price_twd.toLocaleString('zh-TW')}`
                    : '以賣場為準';
                return `
                  <div class="sku-row">
                    <div class="sku-row__info">
                      <span class="sku-row__store">${escapeHtml(item.store_name)}</span>
                      <span class="sku-row__price tabular-nums">${escapeHtml(priceText)}</span>
                    </div>
                    ${
                      trackUrl
                        ? `<a class="cta-pill cta-pill--dark" href="${escapeHtml(
                            trackUrl
                          )}" target="_blank" rel="noopener noreferrer sponsored" data-outbound-platform="${escapeHtml(
                            item.store_name
                          )}" data-outbound-id="${escapeHtml(item.id)}">前往比價 →</a>`
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    })
    .join('');

  attachOutboundListeners(els.skuCompareMount);
}

function renderThreeTierSearch(syncLabel, { recordAnalytics = false } = {}) {
  const rawQuery = String(state.query || '').trim();
  const fuzzy = resolveFuzzyQuery(rawQuery);
  const effectiveQuery = fuzzy ? fuzzy.typoTarget : rawQuery;

  if (fuzzy) {
    els.fuzzyBanner.hidden = false;
    els.fuzzyBannerText.textContent = `已自動比對相近關鍵字：${fuzzy.display}`;
  } else {
    els.fuzzyBanner.hidden = true;
  }

  const qLower = effectiveQuery.toLowerCase();
  const parts = qLower.split(/\s+/).filter(Boolean);

  // Tier 1: Catalog real products
  const matchedProducts = state.catalog.filter((item) => {
    if (state.activeOfferId !== null && Number(item.offer_id) !== state.activeOfferId) {
      return false;
    }
    const hay = [
      item.title,
      item.brand,
      item.store_name,
      item.sku,
      ...(Array.isArray(item.categories) ? item.categories : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return parts.every((p) => hay.includes(p));
  });

  renderCrossStoreSkuGroups(matchedProducts);

  if (matchedProducts.length > 0) {
    els.searchCatalogGrid.hidden = false;
    els.searchCatalogGrid.innerHTML = matchedProducts
      .slice(0, 30)
      .map((item) => renderProductCard(item, syncLabel))
      .join('');
    attachOutboundListeners(els.searchCatalogGrid);
    bindMagneticMotion(els.searchCatalogGrid);
  } else {
    els.searchCatalogGrid.hidden = true;
    els.searchCatalogGrid.innerHTML = '';
  }

  // Tier 2: Hot keyword zero-paste deep-links (data/deeplinks.json)
  const matchedDeeplinks = state.deeplinks.filter((dl) => {
    const kw = String(dl.keyword || '').toLowerCase();
    return kw.includes(qLower) || qLower.includes(kw);
  });

  if (matchedDeeplinks.length > 0) {
    els.deeplinkTier.hidden = false;
    els.deeplinkGrid.innerHTML = matchedDeeplinks
      .map((dl) => {
        const url = safeHttpsUrl(dl.deeplink_url);
        if (!url) return '';
        return `
          <article class="route-card">
            <span class="route-card__tag">${escapeHtml(dl.store_name)}</span>
            <h4 class="route-card__title">直達 ${escapeHtml(dl.store_name)} 搜尋「${escapeHtml(
              dl.keyword
            )}」</h4>
            <p class="route-card__desc">直接開啟 ${escapeHtml(dl.store_name)} 的搜尋結果。</p>
            <a
              class="cta-pill roll-btn magnetic-cta"
              href="${escapeHtml(url)}"
              target="_blank"
              rel="noopener noreferrer sponsored"
              data-outbound-platform="${escapeHtml(dl.store_name)}"
            >
              <span class="roll-text">
                <span class="roll-text__layer roll-text__layer--base">一鍵直達搜尋頁</span>
                <span class="roll-text__layer roll-text__layer--clone" aria-hidden="true">一鍵直達搜尋頁</span>
              </span>
              ${renderPassArrow()}
            </a>
          </article>
        `;
      })
      .join('');
    attachOutboundListeners(els.deeplinkGrid);
    bindMagneticMotion(els.deeplinkGrid);
  } else {
    els.deeplinkTier.hidden = true;
    els.deeplinkGrid.innerHTML = '';
  }

  // Tier 3: Honest fallback when neither Tier 1 nor Tier 2 matched
  if (matchedProducts.length === 0 && matchedDeeplinks.length === 0) {
    const availableOffers = state.offers.filter((o) => safeHttpsUrl(o.tracking_url));
    els.fallbackTier.hidden = false;
    if (availableOffers.length > 0) {
      els.fallbackGrid.innerHTML = availableOffers
        .slice(0, 9)
        .map((offer) => {
          const isCoupang = offer.is_coupang || Number(offer.id) === 6434;
          return `
            <article class="route-card">
              <span class="route-card__tag">${escapeHtml(offer.category || '合作通路')}</span>
              <h4 class="route-card__title">前往 ${escapeHtml(offer.name)} 通路首頁</h4>
              <p class="route-card__desc">${
                isCoupang
                  ? COUPANG_FIXED_NOTE
                  : '目前沒有這個字詞的商品資料或已驗證搜尋頁；此連結會開啟通路首頁。'
              }</p>
              <a
                class="cta-pill cta-pill--dark"
                href="${escapeHtml(offer.tracking_url)}"
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-outbound-platform="${escapeHtml(offer.name)}"
                data-outbound-id="${escapeHtml(offer.id)}"
              >
                前往通路首頁 →
              </a>
            </article>
          `;
        })
        .join('');
      attachOutboundListeners(els.fallbackGrid);
    } else {
      els.fallbackGrid.innerHTML = `
        <div class="empty-state">
          <h4 class="empty-state__title">目前找不到相符商品</h4>
          <p class="empty-state__desc">合作通路資料暫時無法載入，請稍後再試。</p>
        </div>
      `;
    }
  } else {
    els.fallbackTier.hidden = true;
    els.fallbackGrid.innerHTML = '';
  }

  els.searchResultsMeta.textContent = matchedProducts.length > 0
    ? `找到 ${matchedProducts.length} 項站內商品・${matchedDeeplinks.length} 個賣場搜尋入口`
    : matchedDeeplinks.length > 0
      ? `站內目前沒有「${effectiveQuery}」商品・可直接搜尋 ${matchedDeeplinks.length} 個合作通路`
      : `目前沒有「${effectiveQuery}」商品資料或已驗證的搜尋入口`;

  if (recordAnalytics && rawQuery) {
    trackSearchQuery({
      query: rawQuery,
      routeCategory: matchedProducts.length > 0 ? 'catalog' : matchedDeeplinks.length > 0 ? 'deeplink' : 'fallback',
      matchedCount: matchedProducts.length + matchedDeeplinks.length,
    });
  }
}

function renderView(options = {}) {
  const syncLabel = formatSyncTime(state.syncStatus.last_run_at);
  const hasQuery = String(state.query || '').trim().length > 0;
  els.searchClear.hidden = !hasQuery;

  if (hasQuery) {
    els.quickSearchSection.hidden = true;
    els.savingsGameSection.hidden = true;
    els.searchResultsSection.hidden = false;
    renderThreeTierSearch(syncLabel, options);
  } else {
    els.quickSearchSection.hidden = false;
    els.savingsGameSection.hidden = false;
    els.searchResultsSection.hidden = true;
  }
}

async function fetchJsonStrict(relPath, fallback) {
  try {
    const res = await fetch(relPath, { cache: 'no-cache' });
    if (!res.ok) {
      state.loadErrors.push(`${relPath} HTTP ${res.status}`);
      console.error(`[CHABIAO] ${relPath} 載入失敗：HTTP ${res.status}`);
      return fallback;
    }
    return await res.json();
  } catch (err) {
    state.loadErrors.push(`${relPath} 解析失敗 (${err?.message || '網路錯誤'})`);
    console.error(`[CHABIAO] ${relPath} 載入或解析失敗`, err);
    return fallback;
  }
}

async function bootstrap() {
  bindMagneticMotion(document);

  const [catalog, offers, deeplinks, syncStatus] = await Promise.all([
    fetchJsonStrict('./data/catalog.json', []),
    fetchJsonStrict('./data/offers.json', []),
    fetchJsonStrict('./data/deeplinks.json', []),
    fetchJsonStrict('./data/sync-status.json', {}),
  ]);

  state.catalog = Array.isArray(catalog) ? catalog : [];
  state.offers = Array.isArray(offers) ? offers : [];
  state.deeplinks = Array.isArray(deeplinks) ? deeplinks : [];
  state.syncStatus = syncStatus && typeof syncStatus === 'object' ? syncStatus : {};

  if (state.syncStatus.ga4_measurement_id) {
    initAnalytics(state.syncStatus.ga4_measurement_id);
  }

  const timeStr = formatSyncTime(state.syncStatus.last_run_at);
  if (state.loadErrors.length > 0) {
    els.syncStatusText.textContent = '商品資料暫時無法載入';
  } else if (state.syncStatus.last_run_at) {
    els.syncStatusText.textContent = `商品更新時間：${timeStr}`;
  } else {
    els.syncStatusText.textContent = '商品更新時間：尚無資料';
  }
  els.footerSyncTime.textContent = state.syncStatus.last_run_at
    ? `最後同步：${timeStr}`
    : '';

  renderStoreChips();
  renderSavingsGame({
    mount: document.getElementById('savings-game-content'),
    catalog: state.catalog,
    syncTime: timeStr,
    syncTimestamp: state.syncStatus.last_run_at,
    syncStatus: state.syncStatus.status,
    onEvent: trackSavingsGame,
    onOutbound: trackOutboundClick,
    onSearch: () => {
      state.query = '';
      els.searchInput.value = '';
      renderView();
      els.searchInput.focus();
    },
  });
  renderQuickSearches();
  renderView();

  let timer = null;
  els.searchInput.addEventListener('input', () => {
    state.query = els.searchInput.value;
    clearTimeout(timer);
    timer = setTimeout(() => renderView({ recordAnalytics: false }), 120);
  });

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.query = els.searchInput.value;
    renderView({ recordAnalytics: true });
  });

  els.searchClear.addEventListener('click', () => {
    state.query = '';
    els.searchInput.value = '';
    renderView({ recordAnalytics: false });
    els.searchInput.focus();
  });
}

bootstrap();
