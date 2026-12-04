/**
 * js/detail-drawer.js
 * 單品詳情抽屜：先勸退（3 真實缺點）-> 再試算（刷卡防虧）-> 最後核對導購（含 PENDING_LINK 防呆）
 */

import { mountCardCalculator } from './card-calculator.js';
import { renderPromoMatrix } from './promo-matrix.js';
import { trackOutboundClick } from './analytics.js';

const COUPANG_FIXED_NOTE = '即時價格與優惠適用條件以酷澎商品頁為準';
const DISCLOSURE_TEXT =
  '廣告合作與利益揭露：本站含蝦皮分潤、酷澎分潤及 Affiliates.one 聯盟行銷連結，透過連結購買不會讓您多付任何費用，本站可能獲得分潤以維持免費查表工具運作。商品實際價格、庫存與刷卡分期規則以各賣場及銀行官方公告為準。';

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

function formatMsrp(msrpTwd) {
  if (typeof msrpTwd === 'number' && Number.isFinite(msrpTwd)) {
    return `NT$ ${msrpTwd.toLocaleString('zh-TW')}`;
  }
  return String(msrpTwd || '以商品頁為準');
}

function isCoupangPlatform(platform) {
  return /酷澎|coupang/i.test(String(platform || ''));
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

export function createDetailDrawer({
  drawerEl,
  backdropEl,
  contentEl,
  crumbEl,
  closeBtnEl,
  onBindMagnetic,
}) {
  let isOpen = false;
  let lastFocusedEl = null;

  function close() {
    if (!isOpen) return;
    isOpen = false;
    drawerEl.classList.remove('is-open');
    backdropEl.classList.remove('is-open');
    drawerEl.setAttribute('aria-hidden', 'true');
    backdropEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    if (window.location.hash.startsWith('#product=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
  }

  function open(product, { offers, cards, promos }) {
    lastFocusedEl = document.activeElement;
    isOpen = true;

    const productOffers = (offers || []).filter(
      (o) =>
        o.product_id === product.product_id &&
        o.status === 'LIVE' &&
        o.is_direct_link_verified === true &&
        safeHttpsUrl(o.affiliate_url)
    );

    const dealbreakers = Array.isArray(product.dealbreakers)
      ? product.dealbreakers
      : [];
    const sourceUrl = safeHttpsUrl(product.source_url);
    const hasTaxRefund =
      typeof product.tax_refund_twd === 'number' && product.tax_refund_twd > 0;

    crumbEl.textContent = `${product.category || '商品'} ・ ${
      product.brand || ''
    } ${product.model_code || ''}`.trim();

    const offersHtml =
      productOffers.length > 0
        ? `
          <div class="offer-list">
            ${productOffers
              .map((offer, idx) => {
                const isCoupang = isCoupangPlatform(offer.platform);
                const noteText =
                  isCoupang || offer.price_display_mode === 'LIVE_CHECK'
                    ? isCoupang
                      ? COUPANG_FIXED_NOTE
                      : offer.price_note || '即時價格與庫存以賣場商品頁為準'
                    : offer.price_note || '以賣場商品頁為準';
                const ctaLabel = `前往 ${offer.platform || '合作賣場'} 查看`;
                const isPrimary = idx === 0;
                return `
                  <div class="offer-row">
                    <div class="offer-row__info">
                      <span class="offer-row__platform">
                        ${escapeHtml(offer.merchant_label || offer.platform)}
                        ${
                          offer.warranty_type
                            ? ` ・ ${escapeHtml(offer.warranty_type)}`
                            : ''
                        }
                      </span>
                      <span class="offer-row__note">${escapeHtml(noteText)}</span>
                      ${
                        offer.is_stale
                          ? `<span class="stale-tag">查核日已逾 14 天，請以賣場即時資訊為準</span>`
                          : ''
                      }
                    </div>
                    <a
                      class="offer-cta roll-btn ${
                        isPrimary ? 'magnetic-cta' : 'offer-cta--secondary'
                      }"
                      href="${escapeHtml(offer.affiliate_url)}"
                      target="_blank"
                      rel="noopener noreferrer sponsored"
                      data-outbound-offer="${escapeHtml(offer.offer_id)}"
                      data-outbound-product="${escapeHtml(product.product_id)}"
                      data-outbound-platform="${escapeHtml(offer.platform || '')}"
                    >
                      <span class="roll-text">
                        <span class="roll-text__layer roll-text__layer--base">${escapeHtml(
                          ctaLabel
                        )}</span>
                        <span class="roll-text__layer roll-text__layer--clone" aria-hidden="true">${escapeHtml(
                          ctaLabel
                        )}</span>
                      </span>
                      ${renderPassArrow()}
                    </a>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : `
          <div class="pending-link-badge" role="note">
            合作通路直連核對中，可先使用下方刷卡分期試算
          </div>
        `;

    contentEl.innerHTML = `
      <!-- Block 1: Real 1:1 Photo & Official MSRP -->
      <section class="drawer-hero">
        <div class="drawer-hero__frame">
          <img
            class="drawer-hero__img"
            src="${escapeHtml(product.image)}"
            alt="${escapeHtml(`${product.brand} ${product.name}`.trim())}"
            width="600"
            height="600"
          />
        </div>
        <div class="drawer-hero__info">
          <span class="drawer-hero__brand">
            ${escapeHtml(product.brand)}${
      product.model_code ? ` ・ ${escapeHtml(product.model_code)}` : ''
    }
          </span>
          <h2 class="drawer-hero__title" id="drawer-product-title">${escapeHtml(
            product.name
          )}</h2>
          ${
            product.key_spec
              ? `<p class="drawer-hero__spec">${escapeHtml(product.key_spec)}</p>`
              : ''
          }
          <div class="drawer-hero__price tabular-nums">
            ${escapeHtml(formatMsrp(product.msrp_twd))}
          </div>
          ${
            product.msrp_note
              ? `<span class="product-card__price-note">${escapeHtml(
                  product.msrp_note
                )}</span>`
              : ''
          }
          ${
            hasTaxRefund
              ? `<div class="drawer-hero__tax tabular-nums">政府補助／退稅試算：最高減徵 NT$ ${product.tax_refund_twd.toLocaleString(
                  'zh-TW'
                )}${
                  product.tax_refund_rule
                    ? `（${escapeHtml(product.tax_refund_rule)}）`
                    : ''
                }</div>`
              : ''
          }
          <div class="drawer-hero__meta tabular-nums">
            <span>查核日期：${escapeHtml(product.verified_at || '未標註')}</span>
            ${
              sourceUrl
                ? `<a class="drawer-hero__source" href="${escapeHtml(
                    sourceUrl
                  )}" target="_blank" rel="noopener noreferrer">官方規格／售價來源 ↗</a>`
                : ''
            }
          </div>
          ${
            product.is_stale
              ? `<span class="stale-tag">查核日已逾 14 天，請以賣場即時資訊為準</span>`
              : ''
          }
        </div>
      </section>

      <!-- Block 2: Pratfall Effect (3 Real Dealbreakers & Not-For) -->
      <section class="drawer-block" aria-label="買前真實缺點">
        <h3 class="drawer-block__title">買前先看這 3 個真實缺點</h3>
        ${
          dealbreakers.length > 0
            ? `
              <ol class="dealbreaker-list">
                ${dealbreakers
                  .map(
                    (d, i) => `
                      <li class="dealbreaker-item">
                        <span class="dealbreaker-item__num tabular-nums">${
                          i + 1
                        }</span>
                        <span>${escapeHtml(d)}</span>
                      </li>
                    `
                  )
                  .join('')}
              </ol>
            `
            : `<p class="drawer-hero__spec">此型號缺點資料整理中。</p>`
        }
        ${
          product.not_for
            ? `<div class="not-for-box"><strong>誰不適合買：</strong>${escapeHtml(
                product.not_for
              )}</div>`
            : ''
        }
      </section>

      <!-- Block 3: Loss-Aversion Credit Card Calculator -->
      <section class="drawer-block" aria-label="刷卡分期防虧試算器">
        <h3 class="drawer-block__title">刷卡一次付清 vs 分期防虧試算器</h3>
        <div class="calc-card" id="drawer-card-calculator"></div>
      </section>

      <!-- Block 4: Verified Offers & Active Subsidies/Promos -->
      <section class="drawer-block" aria-label="驗證通路與補助優惠">
        <h3 class="drawer-block__title">核對通路與當期補助優惠</h3>
        ${offersHtml}
        <div id="drawer-promos-mount" class="offer-list"></div>
        <div class="disclosure-box">${DISCLOSURE_TEXT}</div>
      </section>
    `;

    mountCardCalculator(
      contentEl.querySelector('#drawer-card-calculator'),
      cards,
      {
        initialAmount:
          typeof product.msrp_twd === 'number' ? product.msrp_twd : '',
        nested: true,
        instanceId: `drawer-calc-${product.product_id}`,
      }
    );

    renderPromoMatrix(
      contentEl.querySelector('#drawer-promos-mount'),
      promos || [],
      { compact: true }
    );

    contentEl.querySelectorAll('[data-outbound-offer]').forEach((link) => {
      link.addEventListener('click', () => {
        trackOutboundClick({
          productId: link.getAttribute('data-outbound-product'),
          offerId: link.getAttribute('data-outbound-offer'),
          platform: link.getAttribute('data-outbound-platform'),
        });
      });
    });

    if (typeof onBindMagnetic === 'function') {
      onBindMagnetic(contentEl);
    }

    drawerEl.classList.add('is-open');
    backdropEl.classList.add('is-open');
    drawerEl.setAttribute('aria-hidden', 'false');
    backdropEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    contentEl.scrollTop = 0;

    history.replaceState(
      null,
      '',
      `#product=${encodeURIComponent(product.product_id)}`
    );
    closeBtnEl.focus();
  }

  closeBtnEl.addEventListener('click', close);
  backdropEl.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) close();
  });

  return { open, close };
}
