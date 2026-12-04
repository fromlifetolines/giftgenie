/**
 * js/card-calculator.js
 * 台灣信用卡一次付清 vs 特約分期防虧精算引擎
 * 完整呈現 cards.json 真實回饋文字與官方條款連結，絕不編造費率。
 */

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

function formatTwd(num) {
  return `NT$ ${Math.round(num).toLocaleString('zh-TW')}`;
}

export function mountCardCalculator(container, cards, options = {}) {
  if (!container) return;

  const {
    initialAmount = '',
    nested = false,
    instanceId = `calc-${Math.random().toString(36).slice(2, 8)}`,
  } = options;

  if (!Array.isArray(cards) || cards.length === 0) {
    container.innerHTML = `
      <p class="calc-rule" style="margin:0;">
        目前尚未同步有效信用卡規則資料。同步 Google Sheets 後將自動啟用一次付清與分期回饋差額精算。
      </p>
    `;
    return;
  }

  const numericInitial =
    typeof initialAmount === 'number' && Number.isFinite(initialAmount) && initialAmount > 0
      ? String(Math.round(initialAmount))
      : '';

  const amountInputId = `${instanceId}-amount`;
  const cardSelectId = `${instanceId}-card`;

  container.classList.toggle('calc-card--nested', nested);
  container.innerHTML = `
    <div class="calc-controls">
      <div class="field">
        <label class="field__label" for="${amountInputId}">欲刷卡消費金額（台幣）</label>
        <input
          id="${amountInputId}"
          type="number"
          inputmode="numeric"
          min="0"
          step="100"
          class="field__input tabular-nums"
          placeholder="例如 14380"
          value="${escapeHtml(numericInitial)}"
        />
      </div>
      <div class="field">
        <label class="field__label" for="${cardSelectId}">選擇真實核對信用卡</label>
        <select id="${cardSelectId}" class="field__select">
          ${cards
            .map(
              (c, idx) =>
                `<option value="${idx}">${escapeHtml(
                  `${c.bank} ${c.card_name}`
                )}</option>`
            )
            .join('')}
        </select>
      </div>
    </div>
    <div class="calc-results" data-calc-results></div>
    <div class="calc-delta" data-calc-delta></div>
    <div class="calc-rule" data-calc-rule></div>
  `;

  const amountInput = container.querySelector(`#${amountInputId}`);
  const cardSelect = container.querySelector(`#${cardSelectId}`);
  const resultsEl = container.querySelector('[data-calc-results]');
  const deltaEl = container.querySelector('[data-calc-delta]');
  const ruleEl = container.querySelector('[data-calc-rule]');

  function renderCalculation() {
    const card = cards[Number(cardSelect.value)] || cards[0];
    const rawVal = Number(amountInput.value);
    const amount = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;

    const lumpRate = Number(card.lump_sum_rate_num || 0);
    const instRate = Number(card.installment_rate_num || 0);
    const lumpReward = Math.round(amount * lumpRate);
    const instReward = Math.round(amount * instRate);
    const diff = lumpReward - instReward;

    resultsEl.innerHTML = `
      <div class="calc-metric">
        <span class="calc-metric__label">一次付清預估回饋</span>
        <span class="calc-metric__val tabular-nums">${
          amount > 0 ? formatTwd(lumpReward) : '請輸入金額'
        }</span>
        <span class="calc-metric__rate tabular-nums">${escapeHtml(
          card.lump_sum_rate_label || '0%'
        )}</span>
      </div>
      <div class="calc-metric">
        <span class="calc-metric__label">特約分期預估回饋</span>
        <span class="calc-metric__val tabular-nums">${
          amount > 0 ? formatTwd(instReward) : '請輸入金額'
        }</span>
        <span class="calc-metric__rate tabular-nums">${escapeHtml(
          card.installment_rate_label || '0%'
        )}</span>
      </div>
    `;

    if (amount <= 0) {
      deltaEl.className = 'calc-delta calc-delta--neutral';
      deltaEl.innerHTML = `<span>輸入結帳金額後，立即試算刷分期是否少領回饋</span>`;
    } else if (diff > 0) {
      deltaEl.className = 'calc-delta';
      deltaEl.innerHTML = `
        <span>刷分期將少領 <span class="tabular-nums">${formatTwd(diff)}</span> 回饋</span>
        <span class="tabular-nums">建議評估一次付清</span>
      `;
    } else if (diff < 0) {
      deltaEl.className = 'calc-delta calc-delta--neutral';
      deltaEl.innerHTML = `
        <span>此方案分期回饋高出 <span class="tabular-nums">${formatTwd(
          Math.abs(diff)
        )}</span>（仍須確認銀行分期登錄名額）</span>
      `;
    } else {
      deltaEl.className = 'calc-delta calc-delta--neutral';
      deltaEl.innerHTML = `
        <span>一次付清與分期預估回饋相同（差額 <span class="tabular-nums">NT$ 0</span>），結帳前仍請留意銀行分期排除通路</span>
      `;
    }

    const sourceUrl = safeHttpsUrl(card.source_url);
    const staleHtml = card.is_stale
      ? `<span class="stale-tag">查核日已逾 14 天，請以銀行最新公告為準</span>`
      : '';

    ruleEl.innerHTML = `
      ${card.rule_summary ? `<span>條款重點：${escapeHtml(card.rule_summary)}</span>` : ''}
      <span class="tabular-nums">
        核對日期：${escapeHtml(card.verified_at || '未標註')}${
      card.valid_until ? ` ・ 效期至 ${escapeHtml(card.valid_until)}` : ''
    }
      </span>
      ${staleHtml}
      ${
        sourceUrl
          ? `<a class="calc-rule__link" href="${escapeHtml(
              sourceUrl
            )}" target="_blank" rel="noopener noreferrer">查看 ${escapeHtml(
              card.bank
            )} 官方權益條款 ↗</a>`
          : ''
      }
    `;
  }

  amountInput.addEventListener('input', renderCalculation);
  cardSelect.addEventListener('change', renderCalculation);
  renderCalculation();
}
