/**
 * js/promo-matrix.js
 * 政府補助／當期有效折扣碼渲染與一鍵複製（觸發 GA4 promo_copy）
 */

import { trackPromoCopy } from './analytics.js';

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

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok;
}

export function renderPromoMatrix(container, promos, options = {}) {
  if (!container) return;
  const { compact = false } = options;

  if (!Array.isArray(promos) || promos.length === 0) {
    container.innerHTML = `
      <div class="${compact ? 'promo-card promo-card--compact' : 'empty-state'}">
        <p class="empty-state__desc" style="margin:0;">目前無有效補助或當期折扣碼資料。</p>
      </div>
    `;
    return;
  }

  container.innerHTML = promos
    .map((promo) => {
      const sourceUrl = safeHttpsUrl(promo.source_url);
      const copyPayload = promo.code_or_action || promo.title;
      return `
        <article class="promo-card ${compact ? 'promo-card--compact' : ''}">
          <div class="promo-card__top">
            <span class="promo-card__org">${escapeHtml(
              promo.platform_or_org || '官方活動'
            )}</span>
            <span class="promo-card__valid tabular-nums">
              ${
                promo.valid_until
                  ? `效期至 ${escapeHtml(promo.valid_until)}`
                  : '依官方公告為準'
              }
            </span>
          </div>
          <h3 class="promo-card__title">${escapeHtml(promo.title)}</h3>
          ${
            promo.condition
              ? `<p class="promo-card__cond">${escapeHtml(promo.condition)}</p>`
              : ''
          }
          ${
            promo.is_stale
              ? `<span class="stale-tag">查核日已逾 14 天，請以官方即時公告為準</span>`
              : ''
          }
          <div class="promo-card__actions">
            <button
              type="button"
              class="promo-copy-btn"
              data-copy-text="${escapeHtml(copyPayload)}"
              data-promo-id="${escapeHtml(promo.promo_id)}"
              data-promo-org="${escapeHtml(promo.platform_or_org || '')}"
            >
              <span>複製：${escapeHtml(copyPayload)}</span>
            </button>
            ${
              sourceUrl
                ? `<a class="promo-source-link" href="${escapeHtml(
                    sourceUrl
                  )}" target="_blank" rel="noopener noreferrer">官方來源 ↗</a>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('.promo-copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy-text') || '';
      const promoId = btn.getAttribute('data-promo-id') || '';
      const platformOrOrg = btn.getAttribute('data-promo-org') || '';
      const originalHtml = btn.innerHTML;
      try {
        await copyText(text);
        trackPromoCopy({ promoId, platformOrOrg });
        btn.classList.add('is-copied');
        btn.textContent = '已複製到剪貼簿';
        setTimeout(() => {
          btn.classList.remove('is-copied');
          btn.innerHTML = originalHtml;
        }, 1800);
      } catch {
        btn.textContent = '複製失敗，請手動選取';
        setTimeout(() => {
          btn.innerHTML = originalHtml;
        }, 1800);
      }
    });
  });
}
