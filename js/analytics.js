/**
 * js/analytics.js
 * GA4 事件埋點：search_query | outbound_click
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

export function trackSearchQuery({ query, routeCategory, matchedCount }) {
  sendEvent('search_query', {
    search_term: String(query || '').slice(0, 100),
    route_category: routeCategory,
    matched_count: Number(matchedCount || 0),
  });
}

export function trackOutboundClick({ platform, keyword, itemId = '' }) {
  sendEvent('outbound_click', {
    platform: String(platform || ''),
    keyword: String(keyword || '').slice(0, 100),
    item_id: String(itemId || ''),
  });
}

export function trackSavingsGame({ action, mode, correct }) {
  sendEvent('savings_game', {
    action: String(action || ''),
    challenge_mode: String(mode || ''),
    correct: typeof correct === 'boolean' ? correct : undefined,
  });
}
