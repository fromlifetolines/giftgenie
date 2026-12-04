/**
 * js/wishlist.js
 * 查無商品挽留層：24H 免費查底價與分期避雷許願卡（Zero Dead-End UI）
 * 若 WISHLIST_WEBHOOK_URL 未設定，自動切換為一鍵複製許願訊息模板。
 */

import { trackWishlistSubmit } from './analytics.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export function mountWishlistCard(container, options = {}) {
  if (!container) return;

  const {
    initialQuery = '',
    webhookUrl = '',
    heading = '目前尚無此型號的實測避坑檔',
    description = '留下商品型號、預算與聯絡方式，我們在 24 小時內免費幫你整理 3 個真實缺點、核對官方補助與刷卡分期避雷。',
    instanceId = `wish-${Math.random().toString(36).slice(2, 8)}`,
  } = options;

  const modelId = `${instanceId}-model`;
  const budgetId = `${instanceId}-budget`;
  const contactId = `${instanceId}-contact`;

  container.innerHTML = `
    <div>
      <h3 class="wishlist-card__title">${escapeHtml(heading)}</h3>
      <p class="wishlist-card__desc">${escapeHtml(description)}</p>
    </div>
    <form class="wishlist-form" data-wishlist-form novalidate>
      <div class="field">
        <label class="field__label" for="${modelId}">想查的商品型號 *</label>
        <input
          id="${modelId}"
          name="model"
          type="text"
          class="field__input"
          required
          placeholder="例如 Dyson V12s、日立除濕機 RD-200HG"
          value="${escapeHtml(initialQuery)}"
        />
      </div>
      <div class="field">
        <label class="field__label" for="${budgetId}">預計預算（台幣）</label>
        <input
          id="${budgetId}"
          name="budget"
          type="text"
          class="field__input tabular-nums"
          placeholder="例如 15,000 以內"
        />
      </div>
      <div class="field">
        <label class="field__label" for="${contactId}">聯絡方式（Email / Threads / LINE）*</label>
        <input
          id="${contactId}"
          name="contact"
          type="text"
          class="field__input"
          required
          placeholder="收到避坑報告的通知方式"
        />
      </div>
      <div class="wishlist-form__actions">
        <button type="submit" class="btn-primary magnetic-cta">
          ${webhookUrl ? '送出 24H 免費查價許願' : '產生許願訊息並一鍵複製'}
        </button>
      </div>
    </form>
    <div class="wishlist-feedback" data-wishlist-feedback hidden aria-live="polite"></div>
  `;

  const form = container.querySelector('[data-wishlist-form]');
  const feedback = container.querySelector('[data-wishlist-feedback]');

  function buildTemplateText({ model, budget, contact }) {
    return [
      '【CHABIAO 買前查表 24H 免費查底價許願】',
      `・想查商品型號：${model}`,
      `・預算範圍：${budget || '未填寫'}`,
      `・聯絡方式：${contact}`,
      '・需求：請幫查 3 個真實缺點、有效補助與刷卡分期避雷',
    ].join('\n');
  }

  function showTemplateFallback(payload, introText) {
    const templateText = buildTemplateText(payload);
    feedback.hidden = false;
    feedback.innerHTML = `
      <div>${escapeHtml(introText)}</div>
      <pre class="wishlist-feedback__template">${escapeHtml(templateText)}</pre>
      <div>
        <button type="button" class="btn-secondary" data-copy-wishlist>
          一鍵複製許願訊息模板
        </button>
      </div>
    `;
    const copyBtn = feedback.querySelector('[data-copy-wishlist]');
    copyBtn.addEventListener('click', async () => {
      try {
        await copyText(templateText);
        copyBtn.textContent = '已複製！請直接貼上私訊傳送';
      } catch {
        copyBtn.textContent = '請長按上方文字手動複製';
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const model = String(form.elements.model.value || '').trim();
    const budget = String(form.elements.budget.value || '').trim();
    const contact = String(form.elements.contact.value || '').trim();

    if (!model || !contact) {
      feedback.hidden = false;
      feedback.innerHTML = `<span>請至少填寫「商品型號」與「聯絡方式」，我們才能回覆查核結果。</span>`;
      return;
    }

    const payload = {
      model,
      budget,
      contact,
      submitted_at: new Date().toISOString(),
    };

    if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
      try {
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        trackWishlistSubmit({ model, budget, mode: 'webhook' });
        feedback.hidden = false;
        feedback.innerHTML = `<span>已收到「${escapeHtml(
          model
        )}」的查表許願！我們將在 24 小時內完成整理並通知您。</span>`;
        form.reset();
        return;
      } catch {
        trackWishlistSubmit({ model, budget, mode: 'template_fallback' });
        showTemplateFallback(
          payload,
          '線上表單暫時無法連線，已自動改為許願訊息模板，請一鍵複製並傳送給我們：'
        );
        return;
      }
    }

    trackWishlistSubmit({ model, budget, mode: 'template_copy' });
    showTemplateFallback(
      payload,
      '已為你產生專屬許願訊息模板，點擊下方按鈕即可一鍵複製送出：'
    );
  });
}
