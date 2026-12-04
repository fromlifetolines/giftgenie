/**
 * js/analytics.js
 * GA4 4 大消費者行為事件埋點：
 *   search_query | wishlist_submit | promo_copy | outbound_click
 */

let gaInitialized = false;

export function initAnalytics(measurementId) {
  const id = String(measurementId || '').trim();
  if (!/^G-[A-Z0-9]+$/i.test(id) || gaInitialized) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ||
    function gtag() {
      window.dataLayer.push(arguments);
    };

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);

  window.gtag('js', new Date());
  window.gtag('config', id, { anonymize_ip: true });
  gaInitialized = true;
}

function sendEvent(eventName, params = {}) {
  if (typeof window.gtag === 'function') {
    window.gtag('event', eventName, params);
  }
}

export function trackSearchQuery({ query, matchType, resultCount }) {
  sendEvent('search_query', {
    search_term: String(query || '').slice(0, 100),
    match_type: matchType,
    result_count: Number(resultCount || 0),
  });
}

export function trackWishlistSubmit({ model, budget, mode }) {
  sendEvent('wishlist_submit', {
    requested_model: String(model || '').slice(0, 100),
    budget_twd: String(budget || '').slice(0, 40),
    submit_mode: mode,
  });
}

export function trackPromoCopy({ promoId, platformOrOrg }) {
  sendEvent('promo_copy', {
    promo_id: String(promoId || ''),
    platform_or_org: String(platformOrOrg || ''),
  });
}

export function trackOutboundClick({ productId, offerId, platform }) {
  sendEvent('outbound_click', {
    product_id: String(productId || ''),
    offer_id: String(offerId || ''),
    platform: String(platform || ''),
  });
}
