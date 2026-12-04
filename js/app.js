/**
 * js/app.js
 * CHABIAO v3.1 — 極簡高轉換跨平台比價導購引擎
 *   1. Hero 大搜尋框 + 6 大一鍵快搜膠囊
 *   2. 兩層即時比價結果（旅遊類 vs 實體／日用類自動分流 + 拼錯容錯）
 *   3. 每日自動更新真實優惠牆（data/feed.json 為空時優雅隱藏）
 */

import {
  initAnalytics,
  trackSearchQuery,
  trackOutboundClick,
} from './analytics.js';

const QUICK_CHIPS = [
  { label: 'PS5 / Switch', query: 'Switch 2' },
  { label: '除濕機家電', query: '除濕機家電' },
  { label: '日用補貨', query: '日用補貨' },
  { label: '日本旅遊票券', query: '日本旅遊票券' },
  { label: '海外 eSIM 網卡', query: '海外 eSIM 網卡' },
  { label: '飯店訂房', query: '飯店訂房' },
];

const TRAVEL_KEYWORDS = [
  'kkday',
  'klook',
  '日本',
  '東京',
  '大阪',
  '京都',
  '沖繩',
  '北海道',
  '韓國',
  '首爾',
  '釜山',
  '迪士尼',
  '環球',
  'esim',
  '網卡',
  '機票',
  '飯店',
  '住宿',
  '訂房',
  '旅遊',
  '票券',
  '周遊卡',
];

const FUZZY_DICTIONARY = [
  { typoTarget: 'switch', display: 'Nintendo Switch 2' },
  { typoTarget: 'ps5', display: 'PlayStation 5 (PS5)' },
  { typoTarget: 'dyson', display: 'Dyson 吸塵器／家電' },
  { typoTarget: 'esim', display: '海外 eSIM 網卡' },
  { typoTarget: 'kkday', display: 'KKday 旅遊票券' },
  { typoTarget: 'klook', display: 'Klook 旅遊票券' },
  { typoTarget: 'coupang', display: '酷澎火箭速配' },
];

const COUPANG_FIXED_COPY = '即時價格與 24H 火箭速配優惠以酷澎商品頁為準';

const basePrefix = document.body?.dataset?.basePrefix || '.';

const state = {
  routes: {},
  feed: [],
  topics: [],
  meta: {},
  query: document.body?.dataset?.initialQuery || '',
};

const els = {
  syncStatusText: document.getElementById('sync-status-text'),
  footerSyncTime: document.getElementById('footer-sync-time'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  quickChips: document.getElementById('quick-chips'),
  compareMeta: document.getElementById('compare-meta'),
  fuzzyBanner: document.getElementById('fuzzy-banner'),
  fuzzyBannerText: document.getElementById('fuzzy-banner-text'),
  matchedFeedGrid: document.getElementById('matched-feed-grid'),
  routeGrid: document.getElementById('route-grid'),
  copyToast: document.getElementById('copy-toast'),
  autoFeedSection: document.getElementById('auto-feed-section'),
  autoFeedMeta: document.getElementById('feed-meta'),
  autoFeedGrid: document.getElementById('auto-feed-grid'),
  seoTopicLinks: document.getElementById('seo-topic-links'),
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

function resolveFuzzySuggestion(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (q.length < 3) return null;

  for (const part of q.split(/\s+/)) {
    if (part.length < 3) continue;
    for (const entry of FUZZY_DICTIONARY) {
      if (part === entry.typoTarget) return null; // exact token, no typo banner
      const dist = damerauLevenshtein(part, entry.typoTarget);
      if (dist > 0 && dist <= 2) {
        return entry;
      }
    }
  }
  return null;
}

function isTravelQuery(rawQuery) {
  const q = String(rawQuery || '').toLowerCase();
  return TRAVEL_KEYWORDS.some((kw) => q.includes(kw));
}

function buildDeepLink(baseUrl, keyword) {
  const cleanBase = safeHttpsUrl(baseUrl);
  if (!cleanBase) return '';
  if (!keyword) return cleanBase;
  const sep = cleanBase.includes('?') ? '&' : '?';
  return `${cleanBase}${sep}q=${encodeURIComponent(keyword)}`;
}

async function copyKeywordQuietly(keyword) {
  if (!keyword) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(keyword);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function showCopyToast(message) {
  if (!els.copyToast) return;
  els.copyToast.textContent = message;
  els.copyToast.hidden = false;
  clearTimeout(showCopyToast._timer);
  showCopyToast._timer = setTimeout(() => {
    els.copyToast.hidden = true;
  }, 2400);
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

function buildRouteCards(keyword, travelMode) {
  const kwLabel = keyword ? `「${keyword}」` : '熱門商品';

  if (travelMode) {
    const isEsim = /esim|網卡/i.test(keyword);
    const isHotel = /飯店|住宿|訂房/i.test(keyword);
    return [
      {
        platform: 'KKday',
        tag: '旅遊票券 / 體驗',
        title: `前往 KKday 查${kwLabel}`,
        desc: '日本環球影城、東京迪士尼、機場快線與在地行程即時票價與庫存。',
        url: buildDeepLink(state.routes.affiliates_one_kkday_base, keyword),
        primary: true,
      },
      {
        platform: 'Klook',
        tag: '旅遊票券 / 交通',
        title: `前往 Klook 查${kwLabel}`,
        desc: '跨平台對比 Klook 同檔期門票、交通周遊券與限時優惠方案。',
        url: buildDeepLink(state.routes.affiliates_one_klook_base, keyword),
        primary: false,
      },
      {
        platform: isEsim ? '海外 eSIM 網卡' : isHotel ? '訂房比價' : '訂房 / 網卡',
        tag: 'Affiliates.One 合作通路',
        title: isEsim
          ? `查看${kwLabel}原生線路方案`
          : `查看${kwLabel}合作訂房／網卡`,
        desc: '經 Affiliates.One 合法追蹤入口直達，自動複製關鍵字方便快速搜尋。',
        url: buildDeepLink(
          isEsim
            ? state.routes.affiliates_one_esim_base
            : state.routes.affiliates_one_hotel_base ||
                state.routes.affiliates_one_esim_base,
          keyword
        ),
        primary: false,
      },
    ];
  }

  return [
    {
      platform: '蝦皮購物',
      tag: '電商現貨比價',
      title: `前往蝦皮比價${kwLabel}`,
      desc: '點擊後將自動複製搜尋關鍵字並開啟蝦皮官方推廣入口，快速比對賣家評價與現貨。',
      url: safeHttpsUrl(state.routes.shopee_affiliate_url),
      primary: true,
    },
    {
      platform: '酷澎火箭速配',
      tag: '跨境／24H 速配',
      title: `前往酷澎查${kwLabel}`,
      desc: COUPANG_FIXED_COPY,
      url: safeHttpsUrl(state.routes.coupang_affiliate_url),
      primary: false,
    },
    {
      platform: 'Affiliates.One 合作電商',
      tag: '品牌官方／旅遊延伸',
      title: `查看合作電商${kwLabel}`,
      desc: '透過 Affiliates.One 合法合作入口直達，點擊同步複製關鍵字方便比價。',
      url: buildDeepLink(
        state.routes.affiliates_one_kkday_base ||
          state.routes.affiliates_one_hotel_base,
        keyword
      ),
      primary: false,
    },
  ];
}

function renderFeedCard(item) {
  const safeImg = safeHttpsUrl(item.image_url);
  const safeUrl = safeHttpsUrl(item.affiliate_url);
  const isCoupang = /酷澎|coupang/i.test(String(item.platform || ''));
  const note = isCoupang ? COUPANG_FIXED_COPY : item.price_note || '以賣場即時頁面為準';

  return `
    <article class="product-card">
      <div class="product-card__media">
        <div class="product-card__img-wrap">
          <img
            class="product-card__img"
            src="${escapeHtml(safeImg)}"
            alt="${escapeHtml(item.title)}"
            width="600"
            height="600"
            loading="lazy"
          />
        </div>
      </div>
      <div class="product-card__body">
        <span class="product-card__kicker">${escapeHtml(
          item.platform || item.brand || '合作電商'
        )}</span>
        <h3 class="product-card__name">${escapeHtml(item.title)}</h3>
        <p class="product-card__note">${escapeHtml(note)}</p>
        ${
          safeUrl
            ? `
              <a
                class="route-card__cta roll-btn magnetic-cta"
                href="${escapeHtml(safeUrl)}"
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-feed-click="${escapeHtml(item.id)}"
                data-platform="${escapeHtml(item.platform || '')}"
                data-title="${escapeHtml(item.title)}"
              >
                <span class="roll-text">
                  <span class="roll-text__layer roll-text__layer--base">前往賣場查看</span>
                  <span class="roll-text__layer roll-text__layer--clone" aria-hidden="true">前往賣場查看</span>
                </span>
                ${renderPassArrow()}
              </a>
            `
            : `<span class="route-card__pending">通路直連待開通</span>`
        }
      </div>
    </article>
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

function renderQuickChips() {
  els.quickChips.innerHTML = QUICK_CHIPS.map(
    (c) => `
      <button
        type="button"
        class="chip ${state.query === c.query ? 'is-active' : ''}"
        data-quick-query="${escapeHtml(c.query)}"
      >
        ${escapeHtml(c.label)}
      </button>
    `
  ).join('');

  els.quickChips.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-quick-query') || '';
      state.query = q;
      els.searchInput.value = q;
      renderQuickChips();
      renderComparison({ recordAnalytics: true });
    });
  });
}

function renderComparison({ recordAnalytics = false } = {}) {
  const rawQuery = String(state.query || '').trim();
  els.searchClear.hidden = rawQuery.length === 0;

  const fuzzy = resolveFuzzySuggestion(rawQuery);
  const effectiveQuery = fuzzy ? fuzzy.typoTarget : rawQuery;

  if (fuzzy) {
    els.fuzzyBanner.hidden = false;
    els.fuzzyBannerText.textContent = `已自動比對相近關鍵字：${fuzzy.display}`;
  } else {
    els.fuzzyBanner.hidden = true;
  }

  const travelMode = isTravelQuery(effectiveQuery);
  els.compareMeta.textContent = rawQuery
    ? `${travelMode ? '旅遊／網卡通路分流' : '實體商品／日用通路分流'}・關鍵字：${rawQuery}`
    : '請輸入任意商品或點選上方快搜膠囊';

  // A. Auto-feed matches from data/feed.json
  const matchedFeed =
    effectiveQuery && state.feed.length > 0
      ? state.feed.filter((item) => {
          const hay = [
            item.title,
            item.brand,
            item.category,
            item.platform,
            ...(Array.isArray(item.keywords) ? item.keywords : []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return effectiveQuery
            .toLowerCase()
            .split(/\s+/)
            .every((p) => hay.includes(p));
        })
      : [];

  if (matchedFeed.length > 0) {
    els.matchedFeedGrid.hidden = false;
    els.matchedFeedGrid.innerHTML = matchedFeed.map(renderFeedCard).join('');
  } else {
    els.matchedFeedGrid.hidden = true;
    els.matchedFeedGrid.innerHTML = '';
  }

  // B. Multi-platform direct comparison cards (Zero Dead-End)
  const routeCards = buildRouteCards(rawQuery || effectiveQuery, travelMode);
  els.routeGrid.innerHTML = routeCards
    .map((card) => {
      const hasUrl = Boolean(card.url);
      return `
        <article class="route-card">
          <div class="route-card__top">
            <span class="route-card__tag">${escapeHtml(card.tag)}</span>
            <span class="route-card__status">${
              hasUrl ? '官方推廣直達' : '待開通'
            }</span>
          </div>
          <h3 class="route-card__title">${escapeHtml(card.title)}</h3>
          <p class="route-card__desc">${escapeHtml(card.desc)}</p>
          ${
            hasUrl
              ? `
                <a
                  class="route-card__cta roll-btn ${
                    card.primary ? 'magnetic-cta' : 'route-card__cta--secondary'
                  }"
                  href="${escapeHtml(card.url)}"
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  data-route-platform="${escapeHtml(card.platform)}"
                  data-route-keyword="${escapeHtml(rawQuery || card.platform)}"
                >
                  <span class="roll-text">
                    <span class="roll-text__layer roll-text__layer--base">一鍵直達比價</span>
                    <span class="roll-text__layer roll-text__layer--clone" aria-hidden="true">一鍵直達比價</span>
                  </span>
                  ${renderPassArrow()}
                </a>
              `
              : `<span class="route-card__pending" aria-disabled="true">待開通（請於設定檔填入連結）</span>`
          }
        </article>
      `;
    })
    .join('');

  els.routeGrid.querySelectorAll('[data-route-platform]').forEach((link) => {
    link.addEventListener('click', async () => {
      const platform = link.getAttribute('data-route-platform') || '';
      const kw = link.getAttribute('data-route-keyword') || '';
      if (kw) {
        const copied = await copyKeywordQuietly(kw);
        if (copied) {
          showCopyToast(`已同步複製「${kw}」，前往 ${platform} 貼上即可快速比價`);
        }
      }
      trackOutboundClick({ platform, keyword: kw });
    });
  });

  bindMagneticMotion(els.routeGrid);
  bindMagneticMotion(els.matchedFeedGrid);

  if (recordAnalytics && rawQuery) {
    trackSearchQuery({
      query: rawQuery,
      routeCategory: travelMode ? 'travel' : 'physical',
      matchedCount: matchedFeed.length,
    });
  }
}

function renderAutoFeedWall() {
  if (!Array.isArray(state.feed) || state.feed.length === 0) {
    els.autoFeedSection.hidden = true;
    return;
  }
  els.autoFeedSection.hidden = false;
  els.autoFeedMeta.textContent = `共 ${state.feed.length} 筆自動同步真實優惠`;
  els.autoFeedGrid.innerHTML = state.feed.map(renderFeedCard).join('');
  els.autoFeedGrid.querySelectorAll('[data-feed-click]').forEach((link) => {
    link.addEventListener('click', () => {
      trackOutboundClick({
        platform: link.getAttribute('data-platform') || '',
        keyword: link.getAttribute('data-title') || '',
        itemId: link.getAttribute('data-feed-click') || '',
      });
    });
  });
  bindMagneticMotion(els.autoFeedGrid);
}

function renderTopicLinks() {
  if (!els.seoTopicLinks || !Array.isArray(state.topics) || state.topics.length === 0) {
    return;
  }
  els.seoTopicLinks.innerHTML = state.topics
    .map(
      (t) =>
        `<a class="topic-link-pill" href="${escapeHtml(
          `${basePrefix}/topics/${encodeURIComponent(t.slug)}.html`
        )}">${escapeHtml(t.keyword)}</a>`
    )
    .join('');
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
  bindMagneticMotion(document);

  const [routes, feed, meta, topics] = await Promise.all([
    fetchJsonSafe(`${basePrefix}/config/affiliate-routes.json`, {}),
    fetchJsonSafe(`${basePrefix}/data/feed.json`, []),
    fetchJsonSafe(`${basePrefix}/data/meta.json`, {}),
    fetchJsonSafe(`${basePrefix}/config/seo-topics.json`, []),
  ]);

  state.routes = routes && typeof routes === 'object' ? routes : {};
  state.feed = Array.isArray(feed) ? feed : [];
  state.meta = meta && typeof meta === 'object' ? meta : {};
  state.topics = Array.isArray(topics) ? topics : [];

  if (state.meta.ga4_measurement_id) {
    initAnalytics(state.meta.ga4_measurement_id);
  }

  if (state.meta.synced_date_taipei && els.syncStatusText) {
    els.syncStatusText.textContent = `自動同步日期：${state.meta.synced_date_taipei}`;
  }
  if (state.meta.synced_date_taipei && els.footerSyncTime) {
    els.footerSyncTime.textContent = `最後同步：${state.meta.synced_date_taipei}`;
  }

  if (state.query) {
    els.searchInput.value = state.query;
  }

  renderQuickChips();
  renderComparison();
  renderAutoFeedWall();
  renderTopicLinks();

  let timer = null;
  els.searchInput.addEventListener('input', () => {
    state.query = els.searchInput.value;
    clearTimeout(timer);
    timer = setTimeout(() => {
      renderQuickChips();
      renderComparison({ recordAnalytics: false });
    }, 100);
  });

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.query = els.searchInput.value;
    renderQuickChips();
    renderComparison({ recordAnalytics: true });
  });

  els.searchClear.addEventListener('click', () => {
    state.query = '';
    els.searchInput.value = '';
    renderQuickChips();
    renderComparison({ recordAnalytics: false });
    els.searchInput.focus();
  });
}

bootstrap();
