const STORAGE_KEY = 'chabiao-savings-game-v1';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validProduct(item) {
  return Boolean(
    item &&
      String(item.title || '').trim() &&
      Number(item.price_twd) > 0 &&
      /^https:\/\//i.test(String(item.tracking_url || '').trim())
  );
}

function todayInTaipei() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
}

function daySeed(day) {
  return Array.from(day).reduce((sum, char) => sum + char.charCodeAt(0), 0);
}

function isActivePromotion(item, now) {
  if (!item.is_promotion || !validProduct(item)) return false;
  const startValue = String(item.promo_start_at || '').trim();
  const endValue = String(item.promo_end_at || '').trim();
  const start = startValue ? Date.parse(startValue) : Number.NaN;
  const end = endValue ? Date.parse(endValue) : Number.NaN;
  if (startValue && !Number.isFinite(start)) return false;
  if (endValue && !Number.isFinite(end)) return false;
  return (!Number.isFinite(start) || start <= now) && (!Number.isFinite(end) || end >= now);
}

function normalizedTitle(title) {
  return String(title || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function buildSameProductChallenges(catalog) {
  const bySku = new Map();
  for (const item of catalog) {
    const sku = String(item.sku || '').trim();
    if (!sku || !validProduct(item)) continue;
    if (!bySku.has(sku)) bySku.set(sku, new Map());
    const byStore = bySku.get(sku);
    const offerId = String(item.offer_id || item.store_name || '');
    const previous = byStore.get(offerId);
    if (!previous || Number(item.price_twd) < Number(previous.price_twd)) {
      byStore.set(offerId, item);
    }
  }

  return Array.from(bySku.entries())
    .map(([sku, byStore]) => {
      const items = Array.from(byStore.values()).sort(
        (a, b) => Number(a.price_twd) - Number(b.price_twd)
      );
      if (items.length < 2 || Number(items[1].price_twd) <= Number(items[0].price_twd)) {
        return null;
      }
      return {
        id: `sku:${sku}`,
        mode: 'same_product',
        title: items[0].title,
        image: String(items[0].image_url || ''),
        items,
        answerId: String(items[0].offer_id || items[0].store_name),
        spread: Number(items[1].price_twd) - Number(items[0].price_twd),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.spread - a.spread || a.title.localeCompare(b.title, 'zh-Hant'));
}

function buildPromotionChallenges(catalog, now) {
  const byCategory = new Map();
  for (const item of catalog) {
    if (!isActivePromotion(item, now)) continue;
    const category = String(item.categories?.[0] || '').trim();
    if (!category) continue;
    if (!byCategory.has(category)) byCategory.set(category, new Map());
    const listingKey = `${item.offer_id}:${normalizedTitle(item.title)}`;
    const existing = byCategory.get(category).get(listingKey);
    if (!existing || Number(item.price_twd) < Number(existing.price_twd)) {
      byCategory.get(category).set(listingKey, item);
    }
  }

  return Array.from(byCategory.entries())
    .map(([category, itemMap]) => {
      const items = Array.from(itemMap.values()).sort(
        (a, b) => Number(a.price_twd) - Number(b.price_twd)
      );
      const distinctStores = new Set(items.map((item) => String(item.offer_id || item.store_name)));
      if (items.length < 3 || distinctStores.size < 2) return null;
      return { id: `promo:${category}`, mode: 'promotion_listings', category, items };
    })
    .filter(Boolean)
    .sort((a, b) => a.category.localeCompare(b.category, 'zh-Hant'));
}

function chooseChallenge(catalog, day) {
  const sameProduct = buildSameProductChallenges(catalog);
  if (sameProduct.length > 0) {
    return sameProduct[daySeed(day) % sameProduct.length];
  }

  const promotions = buildPromotionChallenges(catalog, Date.now());
  if (promotions.length === 0) return null;
  const challenge = promotions[daySeed(day) % promotions.length];
  const count = challenge.items.length;
  const middle = Math.floor((count - 1) / 2);
  const last = count - 1;
  const indexes = Array.from(new Set([0, middle, last]));
  challenge.items = indexes.map((index) => challenge.items[index]);
  challenge.answerId = String(challenge.items[0].id);
  return challenge;
}

function readGameState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveGameState(value) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // The game remains playable when browser storage is unavailable.
  }
}

function money(value) {
  return `NT$ ${Number(value).toLocaleString('zh-TW')}`;
}

function attachTrackedLinks(root, challenge, onOutbound) {
  root.querySelectorAll('[data-game-outbound]').forEach((link) => {
    link.addEventListener('click', () => {
      onOutbound?.({
        platform: link.dataset.platform || '',
        keyword: '省錢尋寶',
        itemId: link.dataset.itemId || '',
      });
    });
  });
}

function renderResult(challenge, answer, syncTime, onOutbound) {
  const winner = challenge.items.find(
    (item) => String(challenge.mode === 'same_product' ? item.offer_id || item.store_name : item.id) === challenge.answerId
  );
  const chosen = answer.chosen_id;
  const correct = chosen === challenge.answerId;
  const modeTitle = challenge.mode === 'same_product' ? '同款比價' : '促銷品標價';
  const winnerLabel = challenge.mode === 'same_product'
    ? winner?.store_name || '合作通路'
    : `${winner?.title || '商品'}（${winner?.store_name || '合作通路'}）`;
  const priceRows = challenge.items
    .map((item) => {
      const itemKey = challenge.mode === 'same_product' ? item.offer_id || item.store_name : item.id;
      const isLowest = String(itemKey) === challenge.answerId;
      return `
        <div class="savings-game__result-row ${isLowest ? 'is-lowest' : ''}">
          <div class="savings-game__result-copy">
            <span class="savings-game__store">${escapeHtml(item.store_name || '合作通路')}${isLowest ? '・最低標價' : ''}</span>
            ${challenge.mode === 'promotion_listings' ? `<span class="savings-game__product-title">${escapeHtml(item.title)}</span>` : ''}
          </div>
          <strong class="savings-game__price">${money(item.price_twd)}</strong>
          <a href="${escapeHtml(item.tracking_url)}" target="_blank" rel="noopener noreferrer sponsored" data-game-outbound data-platform="${escapeHtml(item.store_name)}" data-item-id="${escapeHtml(item.id)}">查看賣場</a>
        </div>
      `;
    })
    .join('');
  const spread = challenge.mode === 'same_product'
    ? `<p class="savings-game__spread">目前兩家最低標價差 <strong>${money(challenge.spread)}</strong></p>`
    : `<p class="savings-game__spread">這三件是不同商品，只比較本題的商品標價，不代表同款或規格相同。</p>`;

  return `
    <div class="savings-game__feedback ${correct ? 'is-correct' : 'is-missed'}" role="status">
      <strong>${correct ? `答對了，${escapeHtml(winnerLabel)}目前標價最低！` : '答案揭曉：最低標價在 ' + escapeHtml(winnerLabel)}</strong>
      <span>本題：${modeTitle}・資料更新於 ${escapeHtml(syncTime)}</span>
    </div>
    ${spread}
    <div class="savings-game__results">${priceRows}</div>
    <p class="savings-game__fineprint">價格不含未取得的運費與賣場折價券；實際售價、庫存及優惠以賣場為準。本站可能從合作連結取得分潤。</p>
  `;
}

function renderChallenge(mount, challenge, gameState, day, syncTime, onEvent, onOutbound) {
  const existingAnswer = gameState.answers?.[day];
  const answer = existingAnswer?.challenge_id === challenge.id ? existingAnswer : null;
  const choices = [...challenge.items].sort((a, b) =>
    String(a.store_name || a.id).localeCompare(String(b.store_name || b.id), 'zh-Hant')
  );
  const target = challenge.mode === 'same_product'
    ? choices.map((item) => `
        <button class="savings-game__choice" type="button" data-choice="${escapeHtml(item.offer_id || item.store_name)}" ${answer ? 'disabled' : ''}>
          <span>${escapeHtml(item.store_name)}</span>
          <small>選這家目前標價較低</small>
        </button>
      `).join('')
    : choices.map((item) => `
        <button class="savings-game__choice savings-game__choice--product" type="button" data-choice="${escapeHtml(item.id)}" ${answer ? 'disabled' : ''}>
          ${/^https:\/\//i.test(item.image_url || '') ? `<img class="savings-game__choice-thumb" src="${escapeHtml(item.image_url)}" alt="" loading="lazy" />` : '<span class="savings-game__choice-thumb savings-game__choice-thumb--empty" aria-hidden="true">省</span>'}
          <span class="savings-game__choice-title">${escapeHtml(item.title)}</span>
          <small class="savings-game__choice-store">${escapeHtml(item.store_name)}・猜最低標價</small>
        </button>
      `).join('');
  const question = challenge.mode === 'same_product'
    ? '這款同一商品，哪個通路目前標價最低？'
    : `以下「${escapeHtml(challenge.category)}」促銷標記商品，哪件標價最低？`;
  const image = /^https:\/\//i.test(challenge.image || '')
    ? `<img src="${escapeHtml(challenge.image)}" alt="${escapeHtml(challenge.title)}" loading="lazy" />`
    : '<span class="savings-game__image-fallback" aria-hidden="true">省</span>';
  const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const streakIsCurrent = gameState.last_correct_day === day || gameState.last_correct_day === yesterday;
  const currentStreak = streakIsCurrent ? Number(gameState.streak || 0) : 0;
  const score = Number(gameState.score || 0);

  mount.innerHTML = `
    <div class="savings-game__board">
      <div class="savings-game__stats"><span>累積答對 <strong>${score}</strong> 題</span><span>連續答對 <strong>${currentStreak}</strong> 天</span></div>
      <div class="savings-game__challenge">
        ${challenge.mode === 'same_product' ? `<div class="savings-game__image">${image}</div>` : ''}
        <div class="savings-game__question">
          <span class="savings-game__tag">${challenge.mode === 'same_product' ? '同款實價比一比' : '通路促銷標記'}</span>
          <h3>${question}</h3>
          ${challenge.mode === 'same_product' ? `<p>${escapeHtml(challenge.title)}</p>` : '<p>比的是本題商品標價；不同商品的規格與價值可能不同。</p>'}
          <span class="savings-game__updated">資料更新於 ${escapeHtml(syncTime)}</span>
        </div>
      </div>
      <div class="savings-game__choices">${target}</div>
      <div class="savings-game__answer">${answer ? renderResult(challenge, answer, syncTime, onOutbound) : ''}</div>
    </div>
  `;

  mount.querySelectorAll('[data-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const chosenId = String(button.dataset.choice || '');
      const correct = chosenId === challenge.answerId;
      const next = { ...gameState, answers: { ...(gameState.answers || {}) } };
      const alreadyCounted = next.answers[day]?.challenge_id === challenge.id;
      if (!alreadyCounted) {
        if (correct) {
          next.score = Number(next.score || 0) + 1;
          next.streak = next.last_correct_day === new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
            ? Number(next.streak || 0) + 1
            : 1;
          next.last_correct_day = day;
        } else {
          next.streak = 0;
        }
        next.answers[day] = {
          challenge_id: challenge.id,
          chosen_id: chosenId,
          correct,
          challenge_snapshot: challenge,
          sync_time: syncTime,
        };
        saveGameState(next);
      }
      onEvent?.({ action: 'answer', mode: challenge.mode, correct });
      renderChallenge(mount, challenge, next, day, syncTime, onEvent, onOutbound);
    });
  });

  attachTrackedLinks(mount, challenge, onOutbound);
}

export function renderSavingsGame({ mount, catalog, syncTime, syncTimestamp, syncStatus, onEvent, onOutbound, onSearch }) {
  if (!mount) return;
  const day = todayInTaipei();
  const syncAge = Date.now() - Date.parse(syncTimestamp || '');
  const dataIsFresh = syncStatus === 'ok' && Number.isFinite(syncAge) && syncAge >= 0 && syncAge <= 36 * 60 * 60 * 1000;
  const gameState = readGameState();
  const savedAnswer = gameState.answers?.[day];
  const challenge = dataIsFresh
    ? savedAnswer?.challenge_snapshot || chooseChallenge(Array.isArray(catalog) ? catalog : [], day)
    : null;

  if (!challenge) {
    mount.innerHTML = `
      <div class="savings-game__empty">
        <div>
          <span class="savings-game__tag">資料門檻</span>
          <h3>今天還沒有可驗證的比價題目</h3>
          <p>商品資料須在 36 小時內更新，而且有同款多通路價格，或至少三件通路標記促銷、價格有效的商品，才會自動出題。若資料有活動起訖日也會一併核對；資料過期或不足時不會編造折扣。</p>
        </div>
        <button type="button" class="savings-game__search-button">搜尋商品</button>
      </div>
    `;
    mount.querySelector('.savings-game__search-button')?.addEventListener('click', onSearch);
    return;
  }

  onEvent?.({ action: 'view', mode: challenge.mode });
  renderChallenge(mount, challenge, gameState, day, savedAnswer?.sync_time || syncTime, onEvent, onOutbound);
}
