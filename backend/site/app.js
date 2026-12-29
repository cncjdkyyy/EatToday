'use strict';
const $ = (id) => document.getElementById(id),
  val = (id) => $(id).value.trim(),
  num = (id) => Number(val(id)),
  tags = (id) =>
    val(id)
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean);
// 给所有密码输入框添加“显示/隐藏密码”的小眼睛按钮。
function installPasswordEyes() {
  document.querySelectorAll('input[type=password]').forEach((input) => {
    if (input.closest('.password-field')) return;
    const wrap = document.createElement('span');
    wrap.className = 'password-field';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-toggle';
    toggle.innerHTML =
      '<svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    toggle.title = '显示密码';
    toggle.setAttribute('aria-label', '显示密码');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.onclick = () => {
      const shown = input.type === 'text';
      input.type = shown ? 'password' : 'text';
      toggle.title = shown ? '显示密码' : '隐藏密码';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', String(!shown));
    };
    wrap.appendChild(toggle);
  });
}

let roomFormRoom,
  roomBusy = false,
  roomOnline = false,
  reviewRequestId = null,
  roomDisplay = 'lobby';
let choiceFilter = 'all';
let candidatePage = 0,
  candidateRoom = null,
  candidateVersion = null,
  candidateOrder = null;
let quickRoomPreview = null;
let user = JSON.parse(sessionStorage.getItem('user') || 'null'),
  catalog = [],
  stars = [],
  room,
  ws,
  editId,
  ocrId,
  timer,
  receipt,
  pendingDish,
  matchedDish,
  lastResults,
  editingCustom = false;
const wheel = { items: [], pick: null, rot: 0, busy: false, spun: false, avoid: [] };
const COLORS = ['#f6c67a', '#9fd3b4', '#f2a39b', '#a9c7ec', '#e6d08b', '#c9b3e0', '#8fc9c9', '#f3b7d3'];
const price = (x) => '￥' + (x / 100).toFixed(2);
const refPrice = (x) => '参考价 ' + price(x);
const estPrice = (x) => '预估 ' + price(x);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const newKey = () => Date.now() + '-' + Math.random().toString(36).slice(2);
function note(msg) {
  $('toast').hidden = false;
  $('toast').textContent = msg;
  clearTimeout(timer);
  timer = setTimeout(() => ($('toast').hidden = true), 3500);
}
function showError(msg) {
  const dlg =
    document.activeElement?.closest('dialog[open]') || [...document.querySelectorAll('dialog[open]')].pop();
  if (dlg) {
    let p = dlg.querySelector('.dlg-error');
    if (!p) {
      p = el(dlg, 'p', '', 'dlg-error');
      dlg.appendChild(p);
    }
    p.textContent = msg;
    clearTimeout(p._t);
    p._t = setTimeout(() => p.remove(), 4000);
  } else note(msg);
}
function run(fn) {
  return async (e) => {
    const btn = e?.currentTarget;
    const busy =
      btn?.tagName === 'BUTTON' ? setTimeout(() => btn.setAttribute('aria-busy', 'true'), 250) : null;
    if (btn && 'disabled' in btn) btn.disabled = true;
    try {
      await fn(e);
    } catch (err) {
      const msg =
        err.name === 'TimeoutError'
          ? '等待超时，请检查网络后重试。'
          : err.message === 'Failed to fetch'
            ? '暂时连不上服务器，请检查网络。'
            : err.message;
      showError(msg);
    } finally {
      clearTimeout(busy);
      btn?.removeAttribute?.('aria-busy');
      if (btn && 'disabled' in btn) btn.disabled = false;
      if (room) roomAvailability();
    }
  };
}
function click(id, fn) {
  $(id).onclick = run(fn);
}
function el(parent, tag, text, cls) {
  const x = document.createElement(tag);
  if (text != null) x.textContent = text;
  if (cls) x.className = cls;
  parent.append(x);
  return x;
}
function button(parent, label, fn, cls) {
  const b = el(parent, 'button', label, cls);
  b.onclick = run(fn);
  return b;
}
function reset(id) {
  $(id).replaceChildren();
  return $(id);
}
function closeDialogs() {
  document.querySelectorAll('dialog[open]').forEach((d) => {
    if (d.id !== 'auth') d.close();
  });
}
function requireLogin() {
  if (user) return true;
  $('authMsg').textContent = '请先登录或注册';
  $('auth').showModal();
  return false;
}
// 统一的后端请求封装：自动携带登录令牌、解析 JSON 并统一提示错误。
async function api(path, body, method, extra = {}) {
  const headers = { ...extra };
  if (user) headers.Authorization = 'Bearer ' + user.token;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch('/api/v1/' + path, {
    method: method || (body ? 'POST' : 'GET'),
    body,
    headers,
    signal: AbortSignal.timeout(path.startsWith('ocr/') ? 50000 : 20000),
  });
  const json = await res.json();
  if (res.status === 401 && !path.startsWith('auth/') && user) {
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('room');
    user = null;
    healthVersion++;
    closeDialogs();
    leaveRecommendations();
    page('personal');
    reset('trend');
    for (const id of [
      'records',
      'analysis',
      'summary',
      'stars',
      'room',
      'roomHistory',
      'roomRequests',
      'info',
      'today',
    ])
      reset(id);
    $('roomWorkspace').hidden = true;
    $('roomLobby').hidden = false;
    roomFormRoom = null;
    run(loadRoomList)();
    $('authMsg').textContent = '登录已过期，请重新登录';
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    room = null;
    stars = [];
    $('account').textContent = '登录 / 注册';
    todayCard();
    if (!$('auth').open) $('auth').showModal();
  }
  if (!res.ok) {
    const error = Error(json.message || '请求失败，请重试');
    error.status = res.status;
    throw error;
  }
  return json.data;
}
// 切换单页应用中的当前版块，并更新导航高亮与登录状态显示。
function page(id) {
  if (id !== 'personal') leaveRecommendations();
  document.body.dataset.page = id;
  updateGreeting();
  document.querySelectorAll('section').forEach((s) => (s.hidden = s.id !== id));
  document.querySelectorAll('nav button').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === id);
    b.setAttribute('aria-current', b.dataset.page === id ? 'page' : 'false');
  });
  window.scrollTo(0, 0);
  if (id === 'health' && user) run(health)();
  if (window.harmonyBridge && window.harmonyBridge.onPageChange)
    try {
      window.harmonyBridge.onPageChange(id);
    } catch (e) {}
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => page(b.dataset.page)));
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
window.openTab = page;
document.querySelector('.brand').onclick = (e) => {
  e.preventDefault();
  leaveRecommendations();
  page('personal');
};

// ---------- 登录 / 注册 ----------
click('account', () => (user ? page('me') : $('auth').showModal()));
click('close', () => $('auth').close());
// 打开或关闭登录/注册弹窗。
function registration(open) {
  $('authTitle').textContent = open ? '创建账号' : '欢迎入席';
  $('authIntro').textContent = open
    ? '密保问题和答案为必填，用于以后找回密码，请妥善记住答案。'
    : '登录后可保存口味、加入聚餐和记录饮食。';
  $('pass').autocomplete = open ? 'new-password' : 'current-password';
  $('registration').hidden = $('finishRegister').hidden = !open;
  $('register').hidden = open;
  $('login').textContent = open ? '返回登录' : '登录';
  $('authMsg').textContent = '';
  $('confirmPass').value = '';
}
click('register', () => registration(true));
$('auth').onclose = () => {
  registration(false);
  $('pass').value = '';
  $('nickname').value = '';
  $('question').value = '';
  $('answer').value = '';
};
// 登录或注册：成功后保存令牌，并加载个人偏好与推荐信息。
async function signIn(create) {
  const data = { username: val('name'), password: $('pass').value };
  if (!data.username || data.password.length < 6) throw Error('请填写用户名和至少 6 位密码');
  if (!/^[\p{L}\p{N}_.-]{1,48}$/u.test(data.username))
    throw Error('用户名限 1–48 位中文、字母、数字或 _ . -');
  if (create) {
    data.confirm = $('confirmPass').value;
    data.nickname = val('nickname');
    data.question = val('question');
    data.answer = $('answer').value.trim();
    if (data.confirm !== data.password) throw Error('两次密码不一致，请重新确认');
    if (!data.question || !data.answer) throw Error('请填写密保问题和答案（必填）');
  }
  try {
    user = await api(create ? 'auth/register' : 'auth/login', data);
  } catch (e) {
    $('authMsg').textContent = e.message;
    throw e;
  }
  sessionStorage.setItem('user', JSON.stringify(user));
  $('auth').close();
  await load();
}
click('login', () => ($('registration').hidden ? signIn(false) : registration(false)));
click('finishRegister', () => signIn(true));
click('forgot', () => {
  const name = val('name');
  $('auth').close();
  for (const id of ['recoverAnswer', 'newPass', 'newPass2']) $(id).value = '';
  $('recoverQuestion').textContent = '';
  $('recoverMsg').textContent = '';
  $('recoverName').value = name;
  $('recover').showModal();
});
click('backLogin', () => {
  const name = val('recoverName');
  const msg = $('recoverMsg').textContent;
  $('recover').close();
  if (name) $('name').value = name;
  $('authMsg').textContent = msg;
  $('auth').showModal();
});
click('security', () => {
  if (requireLogin()) $('securityDlg').showModal();
});
$('securityDlg').onclose = () => {
  for (const id of ['securityPassword', 'securityQuestion', 'securityAnswer']) $(id).value = '';
};
click('securitySave', async () => {
  const password = $('securityPassword').value,
    question = val('securityQuestion'),
    answer = val('securityAnswer');
  if (!password || !question || !answer) throw Error('请填写当前密码、密保问题和答案');
  await api('users/me/recovery', { password, question, answer }, 'PUT');
  $('securityDlg').close();
  note('密保设置已更新');
});
$('recoverName').oninput = () => {
  $('recoverQuestion').textContent = '';
  $('recoverAnswer').value = '';
};
click('loadQuestion', async () => {
  const username = val('recoverName');
  if (!username) throw Error('请先输入用户名');
  const res = await api('auth/recover/question', { username });
  if ($('recover').open && username === val('recoverName'))
    $('recoverQuestion').textContent = '密保问题：' + res.question;
});
click('resetPass', async () => {
  const username = val('recoverName'),
    answer = $('recoverAnswer').value.trim(),
    password = $('newPass').value,
    confirm = $('newPass2').value;
  if (!username || !answer) throw Error('请填写用户名和密保答案');
  if (password.length < 6) throw Error('新密码至少 6 位');
  if (password !== confirm) throw Error('两次输入的新密码不一致');
  await api('auth/recover/reset', { username, answer, password, confirm });
  const msg = '密码已重置，请使用新密码登录';
  $('recover').close();
  sessionStorage.removeItem('user');
  user = null;
  $('account').textContent = '登录 / 注册';
  $('name').value = username;
  $('pass').value = '';
  $('authMsg').textContent = msg;
  $('auth').showModal();
  note(msg);
});
$('recover').onclose = () => {
  for (const id of ['recoverAnswer', 'newPass', 'newPass2']) $(id).value = '';
  $('recoverQuestion').textContent = '';
};

// ---------- 偏好、忌口 ----------
function budgetFields(low, high, free) {
  const toggle = () => {
    $(low).disabled = $(high).disabled = $(free).checked;
  };
  $(free).onchange = toggle;
  return {
    fill(p) {
      $(low).value = p.minimum;
      $(high).value = p.budget;
      $(free).checked = p.no_budget;
      toggle();
    },
    read() {
      if ($(free).checked) return { no_budget: true };
      const minimum = num(low),
        budget = num(high);
      if (!$(low).checkValidity() || !$(high).checkValidity() || budget <= 0 || minimum > budget)
        throw Error('请填写有效价格区间，最高价须大于 0，金额最多两位小数');
      return { minimum, budget, no_budget: false };
    },
  };
}
const personalBudget = budgetFields('minimum', 'budget', 'free');
const wheelBudget = budgetFields('wheelMin', 'wheelMax', 'wheelFree');
const prefFields = ['taste', 'cuisine', 'goal'];
function prefValue(field) {
  return [...$(field + 'Options').querySelectorAll('.pref-option[aria-pressed="true"]')].map(
    (b) => b.dataset.value,
  );
}
function prefOptions(field) {
  const key = field === 'goal' ? 'category' : field,
    values = [];
  for (const d of catalog) {
    const value = d[key];
    if (value && !values.includes(value)) values.push(value);
  }
  if (field === 'goal') {
    const order = ['荤菜', '素菜', '主食', '汤羹', '凉菜', '甜品'];
    values.sort(
      (a, b) =>
        (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)),
    );
  }
  return values;
}
function renderPrefOptions(field, selected = prefValue(field)) {
  const box = $(field + 'Options');
  if (!box) return;
  const picked = new Set(selected || []),
    values = [...new Set([...prefOptions(field), ...picked])];
  box.replaceChildren();
  for (const value of values) {
    const b = el(box, 'button', value, 'pref-option');
    b.type = 'button';
    b.dataset.value = value;
    b.setAttribute('aria-pressed', String(picked.has(value)));
    b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  }
}
function prefBody() {
  return {
    taste: prefValue('taste'),
    cuisine: prefValue('cuisine'),
    goal: prefValue('goal'),
    target: num('target') || null,
    ...personalBudget.read(),
  };
}
function fillPref(p) {
  personalBudget.fill(p);
  for (const field of prefFields) renderPrefOptions(field, p[field] || []);
  $('target').value = p.target ?? '';
  $('avoid').value = (p.avoid || []).join(',');
}
// 以服务端保存的偏好作为本次选餐的初始筛选条件。
let mealFilters = null,
  recommendationVersion = 0;
function setMealFilters(p) {
  mealFilters = {
    taste: p.taste || [],
    cuisine: p.cuisine || [],
    goal: p.goal || [],
    avoid: p.avoid || [],
    target: p.target ?? null,
    minimum: p.minimum ?? 0,
    budget: p.budget,
    no_budget: !!p.no_budget,
  };
  const taste = mealFilters.taste.join('、');
  const amount = p.no_budget ? '' : p.minimum ? p.minimum + '–' + p.budget : String(p.budget);
  for (const [id, value, label] of [
    ['flavour', taste, taste],
    ['amount', amount, amount + ' 元'],
  ]) {
    const field = $(id);
    field.querySelector('[data-custom]')?.remove();
    if (![...field.options].some((o) => o.value === value)) {
      const option = new Option(label, value);
      option.dataset.custom = 'true';
      field.add(option);
    }
    field.value = value;
  }
  $('details').lastChild.textContent =
    ' 偏好与忌口' + (p.avoid?.length ? ' · ' + p.avoid.length + ' 项忌口' : '');
}
function leaveRecommendations() {
  recommendationVersion++;
  $('intro').hidden = false;
  $('board').hidden = true;
  reset('recList');
  reset('recNotice');
  mealFilters = null;
}
// 根据当前偏好、预算与忌口条件请求个人推荐菜品。
async function recommendMeal() {
  if (!requireLogin() || !mealFilters) return;
  const version = ++recommendationVersion;
  const root = reset('recList'),
    notice = reset('recNotice');
  notice.textContent = '正在挑选菜品…';
  try {
    const request = { ...mealFilters };
    if (request.no_budget) {
      delete request.minimum;
      delete request.budget;
    }
    const r = await api('recommendations', request);
    if (version !== recommendationVersion) return;
    notice.textContent = '';
    if (!r.items.length) el(notice, 'p', r.message || '没有符合条件的菜品，请调整偏好。');
    for (const text of r.advice || []) el(notice, 'p', text);
    for (const d of r.items) {
      const row = el(root, 'div', '', 'choice'),
        copy = el(row, 'div');
      el(copy, 'b', d.name);
      el(copy, 'small', [d.cuisine, d.taste, price(d.price)].filter(Boolean).join(' · '));
      el(copy, 'span', d.ingredients?.join('、') || '食材待核对', 'ingredients');
      button(row, '查看', () => showResults('菜品详情', [d]));
      if (!d.conflicts?.length) button(row, '就选它了', () => askPortion(d));
    }
    if (r.items.length) el(notice, 'small', '以下均为参考价', 'price-caption');
    if (r.items.length)
      button(notice, '查看全部推荐与营养', () => showResults('为你推荐', r.items, r.advice));
  } catch (e) {
    if (version !== recommendationVersion) return;
    notice.textContent = e.message + '，请重试。';
  }
}
// 保存个人偏好后立即刷新推荐结果并滚动到结果区。
async function showRecommendations(p) {
  setMealFilters(p);
  if ($('personal').hidden) page('personal');
  $('intro').hidden = true;
  $('board').hidden = false;
  window.scrollTo(0, 0);
  $('recHead').focus({ preventScroll: true });
  await recommendMeal();
}
click('suggest', async () => {
  if (!requireLogin()) return;
  const version = ++recommendationVersion,
    p = await api('users/me/preferences');
  if (version === recommendationVersion && !$('personal').hidden) await showRecommendations(p);
});
click('details', () => {
  fillPref(mealFilters);
  $('prefDlg').showModal();
});
click('backHome', () => {
  leaveRecommendations();
  $('suggest').focus();
});
click('findDish', recommendMeal);
for (const id of ['flavour', 'amount'])
  $(id).onchange = () => {
    if (id === 'flavour') mealFilters.taste = val(id) ? val(id).split('、') : [];
    else {
      const amount = val(id);
      if (!amount) mealFilters.no_budget = true;
      else {
        const bounds = amount.split('–').map(Number);
        Object.assign(mealFilters, {
          no_budget: false,
          minimum: bounds.length === 2 ? bounds[0] : 0,
          budget: bounds.at(-1),
        });
      }
    }
    recommendationVersion++;
    reset('recList');
    reset('recNotice').textContent = '条件已修改，点“按条件推荐”查看更新。';
  };
click('save', async () => {
  const saved = await api('users/me/preferences', { ...prefBody(), avoid: tags('avoid') }, 'PUT');
  fillPref(saved);
  if (!$('board').hidden) {
    recommendationVersion++;
    setMealFilters(saved);
    reset('recList');
    reset('recNotice').textContent = '偏好已保存，请重新推荐。';
  }
  note('偏好已保存');
});
click('goSuggest', async () => {
  const p = { ...prefBody(), avoid: tags('avoid') };
  if (p.no_budget) {
    p.minimum = num('minimum');
    p.budget = num('budget') || mealFilters?.budget || 30;
  }
  $('prefDlg').close();
  await showRecommendations(p);
});
click('scan', () => {
  if (requireLogin()) {
    openRecordDlg();
    showTab('ocr');
  }
});
click('together', () => page('group'));
click('all', () => {
  $('clearFilters').click();
  $('browse').click();
});

const seenNutritionSources = new Set();
// 生成菜品卡片：展示价格、营养估算、推荐理由以及收藏/加菜等操作。
function dishCard(root, d, opts = {}) {
  const a = el(root, 'article', '', 'dish-entry');
  const heading = el(a, 'div', '', 'row');
  el(heading, 'b', d.name);
  el(heading, 'strong', opts.recommended ? price(d.price) : refPrice(d.price), 'price');
  const kcal = d.nutrition?.energy_kcal;
  el(
    a,
    'small',
    [d.category, d.cuisine, d.taste, kcal == null ? '热量待核对' : '约 ' + kcal + ' kcal / 100 克']
      .filter(Boolean)
      .join(' · '),
  );
  el(a, 'p', d.ingredients && d.ingredients.length ? d.ingredients.join('、') : '食材不完整，请线下核对');
  if (kcal != null) {
    const info = el(a, 'details', '', 'dish-nutrition');
    el(info, 'summary', '每 100 克营养估算');
    const grid = el(info, 'div', '', 'nutrition-values');
    for (const [key, label] of [
      ['protein_g', '蛋白质'],
      ['fat_g', '脂肪'],
      ['carbs_g', '碳水'],
    ]) {
      const v = d.nutrition[key],
        box = el(grid, 'div');
      el(box, 'small', label);
      el(box, 'strong', Number.isFinite(v) ? v.toFixed(1) + ' g' : '暂无');
    }
    const source = d.nutrition.source;
    if (!source) el(info, 'small', '来源待核对', 'source');
    else
      info.addEventListener('toggle', () => {
        if (!info.open || seenNutritionSources.has(source)) return;
        seenNutritionSources.add(source);
        el(info, 'small', '估算依据 · ' + source, 'source');
      });
  }
  // 推荐卡已有口味、菜系、分类和营养标签，食材缺失时上方单独提示。
  if (d.reason && !(opts.recommended && d.tags?.length)) el(a, 'p', d.reason, 'reason');
  if (d.conflicts?.length) {
    el(a, 'p', '与忌口冲突 · ' + d.conflicts.join('、'), 'warning');
    return a;
  }
  if (d.tags && d.tags.length) {
    const t = el(a, 'div', '', 'tags');
    d.tags.forEach((x) => el(t, 'span', x, 'tag'));
  }
  addDishActions(a, d, opts);
  return a;
}
function addDishActions(a, d, opts) {
  const bar = el(a, 'div', '', 'dish-actions');
  button(
    bar,
    '就选它了',
    () => {
      if (requireLogin()) askPortion(d);
    },
    'primary',
  );
  if (opts.favorite) button(bar, '搭配一餐', () => openCombo(d.id));
  const saved = stars.some((x) => x.id === d.id);
  button(bar, saved ? '取消收藏' : '收藏', async () => {
    if (!requireLogin()) return;
    stars = await api('favorites?dish_id=' + d.id, {}, saved ? 'DELETE' : 'POST');
    note(saved ? '已取消收藏' : '已收藏');
    const count = $('favoriteCount');
    if (count) count.textContent = stars.length;
    if ($('health').hidden === false) renderFavorites();
    if (opts.redraw) opts.redraw();
  });
  if (room && room.phase === '反馈中') button(bar, '聚餐加菜', () => act('add-requests', { dish_id: d.id }));
}
click('adjust', () => {
  $('resultDlg').close();
  if (mealFilters) fillPref(mealFilters);
  $('prefDlg').showModal();
});
function showResults(title, items, advice = [], entries = []) {
  $('adjust').hidden = title !== '为你推荐';
  lastResults = { title, items: items || [], advice: advice || [], entries };
  renderResults();
  $('resultDlg').showModal();
  $('resultDlg').scrollTop = 0;
}
function renderResults() {
  if (!lastResults) return;
  $('resultTitle').textContent = lastResults.title;
  const adv = reset('resultAdvice');
  lastResults.advice.forEach((t) => el(adv, 'p', t));
  for (const item of lastResults.entries) {
    const line = el(adv, 'div', '', 'menu-line');
    el(line, 'span', item.name + (item.price ? ' · 菜单参考价 ￥' + item.price : ' · 价格待核对'));
    if (!item.matched) {
      el(line, 'small', '未匹配菜品库 · 食材待核对');
      button(line, '手动补录', () => {
        $('resultDlg').close();
        showTab('text');
        $('meal').value = item.name;
        $('meal').dispatchEvent(new Event('input'));
        $('grams').focus();
      });
    }
  }
  if (lastResults.title === '为你推荐' && lastResults.items.length)
    el(adv, 'small', '以下均为参考价', 'price-caption');
  const root = reset('resultList');
  if (!lastResults.items.length && !lastResults.entries.length && lastResults.title !== '配料核对')
    el(
      root,
      'p',
      lastResults.title === '为你推荐'
        ? '没有符合条件的菜品，请调整口味或忌口。'
        : '没有匹配到菜品，可在文字记录里直接填写菜名。',
    );
  lastResults.items.forEach((d) =>
    dishCard(root, d, { redraw: renderResults, recommended: lastResults.title === '为你推荐' }),
  );
}

// 菜单来自公开接口，游客筛选时不写入任何个人偏好。
// 菜品类别的小线条图标保存在本地，断网时菜单也能正常显示。
const categoryIcons = {
  荤菜: 'M12 19C3 7 19 1 29 7C39 13 29 31 20 26L16 23L9 31Q9 36 5 34Q1 33 4 29Q1 23 7 25Z M17 11Q24 6 27 13',
  素菜: 'M7 29Q1 10 34 4Q35 36 12 31M5 36L26 13M14 26L14 18M19 21L26 21',
  汤羹: 'M3 19H37Q35 33 20 33Q5 33 3 19Z M13 36H27M11 14Q15 11 11 8M20 14Q24 10 20 4M29 14Q33 11 29 8',
  主食: 'M4 19H36Q35 33 20 33Q5 33 4 19Z M7 19Q5 12 12 12Q12 5 20 7Q27 4 29 12Q35 13 33 19M14 15L16 13M22 12L24 14M14 36H26',
  凉菜: 'M3 24H37Q34 32 20 32Q6 32 3 24Z M8 21Q2 8 17 15Q18 3 25 13Q36 9 32 21M16 21L13 17M22 21L26 17',
  甜品: 'M4 20L27 10L36 20V32H4ZM4 20H36M4 26H36M20 12A4 4 0 1 1 25 10M21 5L25 2',
};
function quickMenu() {
  const root = reset('quickMenu');
  $('dishCount').textContent = '共 ' + catalog.length + ' 道';
  for (const [category, path] of Object.entries(categoryIcons)) {
    const count = catalog.filter((d) => d.category === category).length;
    if (!count) continue;
    const tile = button(
      root,
      '',
      () => {
        for (const input of $('filters').querySelectorAll('input,select')) input.value = '';
        $('category').value = category;
        $('browse').click();
      },
      'category-link',
    );
    tile.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="' + path + '"/></svg>';
    el(tile, 'strong', category);
    el(tile, 'small', count + ' 道');
  }
}
let menuPage = 0;
// 按关键词、类别、价格等筛选条件渲染公开菜单并支持分页。
function renderMenu(keepPage = false) {
  if (keepPage !== true) menuPage = 0;
  const pager = reset('menuPages');
  const root = reset('menuList'),
    category = val('category'),
    query = val('query'),
    ingredients = tags('ingredient');
  const low = num('floor'),
    high = val('cap') ? num('cap') : Infinity;
  for (const id of ['floor', 'cap']) $(id).setAttribute('aria-invalid', String(low < 0 || high < low));
  if (low < 0 || high < low) {
    $('matches').textContent = '请检查最低价和最高价';
    return;
  }
  const rows = catalog.filter(
    (d) =>
      d.name.includes(query) &&
      (!val('menuTaste') || d.taste === val('menuTaste')) &&
      (!category || d.category === category) &&
      d.price / 100 >= low &&
      d.price / 100 <= high &&
      ingredients.every((word) => d.ingredients.some((item) => item.includes(word))),
  );
  $('matches').textContent = rows.length
    ? '共 ' + rows.length + ' 道菜 · 价格单位为元'
    : '没找到菜品，试试减少筛选条件';
  const pages = Math.ceil(rows.length / 8);
  menuPage = Math.max(0, Math.min(menuPage, pages - 1));
  rows
    .slice(menuPage * 8, menuPage * 8 + 8)
    .forEach((d) => dishCard(root, d, { redraw: () => renderMenu(true) }));
  if (pages > 1) {
    const move = (step) => {
      menuPage += step;
      renderMenu(true);
      root.querySelector('button')?.focus({ preventScroll: true });
      root.scrollIntoView({ block: 'start' });
    };
    button(pager, '‹ 上一页', () => move(-1)).disabled = menuPage === 0;
    el(pager, 'span', menuPage + 1 + ' / ' + pages);
    button(pager, '下一页 ›', () => move(1)).disabled = menuPage === pages - 1;
  }
}
click('browse', () => {
  renderMenu();
  $('menuDlg').showModal();
  $('menuDlg').scrollTop = 0;
});
$('filters').oninput = renderMenu;
click('clearFilters', () => {
  for (const field of $('filters').querySelectorAll('input,select')) field.value = '';
  renderMenu();
});

// 个人组合选餐复用下方的餐单编辑器。
function openCombo(id) {
  openPersonalCombo(id);
}
click('combo', () => openCombo());

// ---------- 选择份量并记入当天 ----------
function askPortion(d) {
  pendingDish = d;
  $('portionDish').textContent = d.name + ' · ' + [d.category, d.taste].filter(Boolean).join(' · ');
  $('portion').value = '';
  $('portionDlg').showModal();
  setTimeout(() => $('portion').focus(), 50);
}
click('confirmPortion', async () => {
  const d = pendingDish;
  if (!d) return;
  const portion = num('portion');
  if (!(portion > 0 && portion <= 10000)) {
    showError('请填写 1–10000 之间的份量（克）');
    return;
  }
  await api(
    'records',
    { record_date: today(), dish_id: d.id, dish_name: d.name, category: d.category || '未分类', portion },
    'POST',
    { 'Idempotency-Key': newKey() },
  );
  pendingDish = null;
  closeDialogs();
  leaveRecommendations();
  note('已记录：' + d.name + ' ' + portion + ' 克');
  if (user) await health();
});

// ---------- 随机来一道（忌口弹窗 + 转盘） ----------
click('shuffle', async () => {
  if (!requireLogin()) return;
  const p = await api('users/me/preferences');
  wheelBudget.fill(p);
  $('shuffleAvoid').value = p.avoid.join(',');
  $('avoidDlg').showModal();
});
click('saveAvoid', async () => {
  const p = await api('users/me/preferences', { avoid: tags('shuffleAvoid') }, 'PUT');
  $('shuffleAvoid').value = p.avoid.join('、');
  note('忌口已保存');
});
click('goShuffle', async () => {
  wheel.filters = { avoid: tags('shuffleAvoid'), ...wheelBudget.read(), slices: 8 };
  const r = await api('recommendations/random', wheel.filters);
  $('avoidDlg').close();
  wheel.items = [];
  wheel.pick = null;
  wheel.rot = 0;
  wheel.busy = false;
  wheel.spun = false;
  $('wheelTitle').textContent = '今天随机吃…';
  $('wheel').style.transform = 'rotate(0deg)';
  $('spin').textContent = '加载中…';
  $('spin').disabled = true;
  reset('wheelResult');
  reset('wheelAdvice');
  reset('wheel');
  $('wheelDlg').showModal();
  wheel.items = r.candidates;
  wheel.pick = r.pick;
  drawWheel(wheel.items);
  renderWheelAdvice(r.advice);
  $('spin').textContent = '转一下';
  $('spin').disabled = false;
});
function polar(ang, rad) {
  const a = ((ang - 90) * Math.PI) / 180;
  return [100 + rad * Math.cos(a), 100 + rad * Math.sin(a)];
}
// 在 canvas 上绘制“随机来一道”的转盘并更新候选菜品。
function drawWheel(items) {
  const svg = $('wheel');
  const n = items.length || 1;
  const seg = 360 / n;
  let html = '';
  for (let i = 0; i < items.length; i++) {
    const a0 = i * seg,
      a1 = (i + 1) * seg,
      [x0, y0] = polar(a0, 95),
      [x1, y1] = polar(a1, 95),
      large = seg > 180 ? 1 : 0;
    html +=
      '<path d="M100 100 L' +
      x0.toFixed(1) +
      ' ' +
      y0.toFixed(1) +
      ' A95 95 0 ' +
      large +
      ' 1 ' +
      x1.toFixed(1) +
      ' ' +
      y1.toFixed(1) +
      ' Z" fill="' +
      COLORS[i % COLORS.length] +
      '" stroke="#fff" stroke-width="1.5"/>';
    const [tx, ty] = polar((a0 + a1) / 2, 60),
      mid = (a0 + a1) / 2,
      raw = items[i].name;
    const name = raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
      fs = Math.min(9, Math.max(5, (seg * 0.92) / raw.length));
    html +=
      '<text x="' +
      tx.toFixed(1) +
      '" y="' +
      ty.toFixed(1) +
      '" text-anchor="middle" dominant-baseline="middle" font-size="' +
      fs +
      '" font-weight="600" fill="#243b32" transform="rotate(' +
      mid.toFixed(1) +
      ' ' +
      tx.toFixed(1) +
      ' ' +
      ty.toFixed(1) +
      ')">' +
      name +
      '</text>';
  }
  if (n > 1)
    html +=
      '<circle cx="100" cy="100" r="12" fill="#fffaf0" stroke="#25654a" stroke-width="2"/><circle cx="100" cy="100" r="5" fill="#25654a"/>';
  if (n === 1) html = '<circle cx="100" cy="100" r="95" fill="' + COLORS[0] + '"/>';
  svg.innerHTML = html;
  if (n === 1) {
    const text = document.createElementNS(svg.namespaceURI, 'text');
    text.setAttribute('x', 100);
    text.setAttribute('y', 103);
    text.setAttribute('text-anchor', 'middle');
    text.textContent = items[0].name;
    svg.append(text);
  }
  svg.style.transition = 'none';
  svg.style.transform = 'rotate(0deg)';
  void svg.getBoundingClientRect();
  svg.style.transition = '';
}
function renderWheelAdvice(list) {
  const adv = reset('wheelAdvice');
  (list || []).forEach((t) => el(adv, 'p', t));
}
let spinVersion = 0;
$('wheelDlg').onclose = () => {
  spinVersion++;
  wheel.busy = false;
  clearTimeout(wheel.timer);
};
function showWheelResult(d) {
  $('wheelTitle').textContent = '今天吃' + d.name;
  const root = reset('wheelResult');
  dishCard(root, d, { redraw: () => showWheelResult(wheel.pick) });
}
click('spin', async () => {
  if (wheel.busy || !wheel.items.length || !wheel.pick) return;
  wheel.busy = true;
  $('spin').disabled = true;
  try {
    const version = ++spinVersion;
    if (wheel.spun) {
      $('spin').textContent = '加载中…';
      const r = await api('recommendations/random', wheel.filters);
      if (version !== spinVersion) return;
      wheel.items = r.candidates;
      wheel.pick = r.pick;
      wheel.rot = 0;
      $('wheel').style.transform = 'rotate(0deg)';
      drawWheel(wheel.items);
      renderWheelAdvice(r.advice);
    }
    reset('wheelResult');
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    if (version !== spinVersion) return;
    $('spin').textContent = '选菜中…';
    $('wheelTitle').textContent = '今天随机吃…';
    const n = wheel.items.length,
      seg = 360 / n;
    let idx = wheel.items.findIndex((d) => d.id === wheel.pick.id);
    if (idx < 0) idx = 0;
    const target = 360 - (idx * seg + seg / 2),
      cur = ((wheel.rot % 360) + 360) % 360,
      delta = (((target - cur) % 360) + 360) % 360;
    wheel.rot += 4 * 360 + delta;
    $('wheel').style.transform = 'rotate(' + wheel.rot + 'deg)';
    wheel.timer = setTimeout(
      () => {
        if (version !== spinVersion) return;
        wheel.busy = false;
        wheel.spun = true;
        $('spin').disabled = false;
        $('spin').textContent = '再转一次';
        showWheelResult(wheel.pick);
      },
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 80 : 3700,
    );
  } catch (e) {
    wheel.busy = false;
    $('spin').disabled = false;
    $('spin').textContent = wheel.spun ? '再转一次' : '转一下';
    throw e;
  }
});

// ---------- 记录今天吃了什么（文字 / 拍照） ----------
function showTab(t) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  $('tab-text').hidden = t !== 'text';
  $('tab-ocr').hidden = t !== 'ocr';
}
document.querySelectorAll('.tab').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
click('openRecord', async () => {
  if (!requireLogin()) return;
  openRecordDlg();
});
// 打开饮食记录弹窗，支持文字输入、拍照 OCR 识别营养成分表与份量换算。
function openRecordDlg(rec) {
  editId = rec ? rec.id : null;
  ocrId = null;
  matchedDish = null;
  editingCustom = !!(rec && rec.custom_nutrition);
  $('editTitle').textContent = rec ? '修改记录' : '记录今天吃了什么';
  $('meal').value = rec ? rec.dish_name : '';
  $('rcategory').value = rec ? rec.category : '';
  $('grams').value = rec ? rec.portion : '';
  $('rdate').value = rec
    ? rec.record_date
    : document.body.dataset.page === 'health' && val('day')
      ? val('day')
      : today();
  $('cancelEdit').hidden = !rec;
  $('matchHint').textContent = '';
  $('preview').hidden = true;
  $('manual').value = '';
  $('low').textContent = '';
  resetLabelPanel();
  if (rec) {
    const d = catalog.find((x) => x.id === rec.dish_id);
    if (d) {
      matchedDish = d;
      $('matchHint').textContent = '已匹配菜品库：' + d.category;
    } else if (editingCustom)
      $('matchHint').textContent = '营养成分表记录：修改文字时保留原包装数值，按新份量重新换算。';
  }
  showTab('text');
  $('recordDlg').showModal();
  if (typeof loadQuickRecords === 'function') run(loadQuickRecords)();
}
$('meal').oninput = () => {
  matchedDish = catalog.find((x) => x.name === val('meal')) || null;
  if (matchedDish) {
    $('rcategory').value = matchedDish.category;
    $('matchHint').textContent = '已匹配菜品库：' + matchedDish.category;
  } else
    $('matchHint').textContent = editingCustom
      ? '未匹配菜品库：保留原营养成分表数值，按新份量换算。'
      : '未匹配到菜品库：按自由文本记录，不估算营养。';
};
click('cancelEdit', () => openRecordDlg());
click('record', async () => {
  const name = val('meal'),
    portion = num('grams');
  if (!name) {
    showError('请填写菜名');
    return;
  }
  if (!(portion > 0 && portion <= 10000)) {
    showError('请填写 1–10000 之间的份量（克）');
    return;
  }
  const d = matchedDish || catalog.find((x) => x.name === name) || null;
  const body = {
    dish_name: name,
    dish_id: d ? d.id : null,
    category: val('rcategory') || (d ? d.category : '未分类'),
    portion,
    record_date: val('rdate') || today(),
  };
  if (!d && typeof recentNutrition !== 'undefined' && recentNutrition?.name === name)
    body.nutrition = recentNutrition.nutrition;
  if (editId || receipt?.body !== JSON.stringify(body))
    receipt = { body: JSON.stringify(body), key: newKey() };
  await api('records' + (editId ? '/' + editId : ''), body, editId ? 'PUT' : 'POST', {
    'Idempotency-Key': receipt.key,
  });
  receipt = null;
  editId = null;
  $('recordDlg').close();
  closeDialogs();
  note('已记录：' + name + ' ' + portion + ' 克');
  await health();
  if (window.recordAnother) {
    window.recordAnother = false;
    openRecordDlg();
  }
});
let scanId = 0;
function resetLabelPanel() {
  $('labelPanel').hidden = true;
  $('check').hidden = false;
  for (const id of ['nutName', 'nutServing', 'nutGrams', 'nutKcal', 'nutProtein', 'nutFat', 'nutCarbs'])
    $(id).value = '';
  $('nutDate').value = today();
  $('nutBasis').value = '100g';
  reset('labelAdvice');
  $('nutEnergyNote').hidden = true;
  $('nutEnergyNote').textContent = '';
  $('nutPreview').textContent = '填写包装数值和食用量后，这里会显示本次摄入估算。';
  $('nutBasisHint').textContent = '';
  $('nutServingLabel').hidden = true;
}
function syncKind() {
  const k = val('kind');
  $('check').textContent = k === 'nutrition' ? '识别营养数据' : '核对并匹配菜品';
  $('ocrHint').textContent =
    k === 'nutrition'
      ? '上传营养成分表照片，核对文字后会提取能量、蛋白质、脂肪和碳水，再按实际食用克重换算记录。'
      : k === 'dish'
        ? '可直接手填。输入单菜包装上的菜名和价格，系统会匹配菜品库并提示忌口。'
        : '可直接手填。菜单每行一道菜和价格，系统会匹配菜品库并提示忌口。';
  $('manual').placeholder =
    k === 'nutrition'
      ? '也可直接输入：能量 1800千焦 蛋白质 6克 脂肪 3克 碳水化合物 20克'
      : '也可以直接输入菜名、价格或配料';
}
function clearPhoto() {
  scanId++;
  ocrId = null;
  $('low').removeAttribute('aria-busy');
  if ($('preview').src.startsWith('blob:')) URL.revokeObjectURL($('preview').src);
  $('preview').hidden = true;
  $('photo').value = '';
  $('low').textContent = '';
  resetLabelPanel();
}
$('kind').onchange = () => {
  clearPhoto();
  syncKind();
};
syncKind();
$('recordDlg').onclose = clearPhoto;
$('manual').oninput = () => {
  if (!$('labelPanel').hidden) {
    resetLabelPanel();
    $('low').textContent = '文字已修改，请重新点击“识别营养数据”。';
  }
};
$('photo').onchange = run(async () => {
  const f = $('photo').files[0];
  if (!f) return;
  if (f.size > 5000000) {
    clearPhoto();
    $('low').textContent = '图片超过 5 MB，请压缩后重试或手动输入。';
    return;
  }
  const id = ++scanId;
  resetLabelPanel();
  if ($('preview').src.startsWith('blob:')) URL.revokeObjectURL($('preview').src);
  $('preview').src = URL.createObjectURL(f);
  $('preview').hidden = false;
  ocrId = null;
  const body = new FormData();
  body.append('file', f);
  $('low').textContent = '正在读取图片…首次识别需加载本机模型，请稍候';
  const before = $('manual').value;
  const replace = !before.trim();
  $('low').setAttribute('aria-busy', 'true');
  try {
    const r = await api('ocr/' + val('kind'), body);
    if (id !== scanId) return;
    ocrId = r.id;
    if (replace && $('manual').value === before && r.lines.length)
      $('manual').value = r.lines.map((x) => x.text).join('\n');
    $('low').textContent = r.lines.length ? '请对照原图修改文字。' : r.message;
    if (!replace && r.lines.length) {
      $('low').textContent = '已保留原文。';
      button(
        $('low'),
        '用本次识别结果替换',
        () => {
          if (id !== scanId) return;
          $('manual').value = r.lines.map((x) => x.text).join('\n');
          $('low').querySelector('button')?.remove();
        },
        'ghost',
      );
    }
    for (const line of r.lines.filter((x) => x.review)) el($('low'), 'mark', '请核对 · ' + line.text);
  } catch (e) {
    if (id === scanId)
      $('low').textContent =
        e.name === 'TimeoutError'
          ? '识别等待超时，请稍后重试或手动输入文字核对。'
          : '读取失败，' +
            (val('kind') === 'nutrition'
              ? '请手动输入营养成分表中的文字，或更换图片。'
              : '请手动输入菜名和价格，或更换图片。');
  } finally {
    if (id === scanId) $('low').removeAttribute('aria-busy');
  }
});
click('check', async () => {
  if (!val('manual')) throw Error('请先填写或核对图片中的文字');
  scanId++;
  $('low').removeAttribute('aria-busy');
  const kind = val('kind');
  const r = await api('ocr/results/confirm', { id: ocrId, kind, text: val('manual') });
  if (kind === 'nutrition') {
    openLabelPanel(r);
    return;
  }
  const advice = [];
  if (r.conflicts.length) advice.push('命中忌口 · ' + r.conflicts.join('、'));
  if (r.hits.length) advice.push('原文与食材 · ' + r.hits.map((h) => h.raw + ' → ' + h.canonical).join('，'));
  if (r.kind === 'ingredients') advice.push('已核对原文 · ' + r.text);
  advice.push(r.warning);
  showResults(
    r.kind === 'ingredients' ? '配料核对' : '菜单核对 · 卡片显示库内价格',
    r.items,
    advice,
    r.entries,
  );
});

const r1 = (x) => Math.round(x * 10) / 10;
function inputNumber(id) {
  const s = val(id);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function labelValues() {
  return {
    kcal: inputNumber('nutKcal'),
    protein: inputNumber('nutProtein'),
    fat: inputNumber('nutFat'),
    carbs: inputNumber('nutCarbs'),
  };
}
// 根据营养成分表数值与食用份量，实时预览本次摄入的热量和三大营养素。
function updateNutPreview() {
  const box = $('nutPreview');
  box.replaceChildren();
  const v = labelValues(),
    grams = inputNumber('nutGrams'),
    basis = val('nutBasis'),
    serving = basis === 'serving' ? inputNumber('nutServing') : 100;
  if (Object.values(v).some((x) => x === null || x < 0)) {
    el(box, 'span', '请补全能量、蛋白质、脂肪和碳水四项数值（可填 0）。');
    return;
  }
  if (basis === 'serving' && (serving === null || serving <= 0)) {
    el(box, 'span', '请填写每份重量后查看估算。');
    return;
  }
  if (grams === null || grams <= 0) {
    el(box, 'span', '填写本次食用量后，这里会显示本次摄入估算。');
    return;
  }
  const factor = basis === 'serving' ? grams / serving : grams / 100;
  el(box, 'strong', '本次摄入估算');
  el(
    box,
    'span',
    '约 ' +
      r1(v.kcal * factor) +
      ' kcal · 蛋白质 ' +
      r1(v.protein * factor) +
      ' g · 脂肪 ' +
      r1(v.fat * factor) +
      ' g · 碳水 ' +
      r1(v.carbs * factor) +
      ' g',
  );
  if (basis === 'serving') {
    const per = 100 / serving;
    el(
      box,
      'small',
      '折算为每 100 克：约 ' +
        r1(v.kcal * per) +
        ' kcal · 蛋白质 ' +
        r1(v.protein * per) +
        ' g · 脂肪 ' +
        r1(v.fat * per) +
        ' g · 碳水 ' +
        r1(v.carbs * per) +
        ' g。',
    );
  }
}
function syncNutBasis() {
  const serving = val('nutBasis') === 'serving';
  $('nutServingLabel').hidden = !serving;
  $('nutBasisHint').textContent = serving
    ? '按包装上每份的数值填写，并补充一份的实际克重；系统会折算为每 100 克后再计算。'
    : '按包装上每 100 克的数值填写；饮料可按每 100 毫升近似。';
  updateNutPreview();
}
// 将 OCR 识别出的营养成分表文字回填到核对面板，并解析每 100g/每份数据。
function openLabelPanel(r) {
  const p = r.nutrition || {},
    v = p.values || {};
  $('labelPanel').hidden = false;
  $('check').hidden = true;
  $('nutName').value = '';
  $('nutGrams').value = '';
  $('nutServing').value = '';
  $('nutBasis').value = p.basis === 'serving' ? 'serving' : '100g';
  $('nutServing').value = p.serving_g ?? '';
  $('nutKcal').value = v.energy_kcal ?? '';
  $('nutProtein').value = v.protein_g ?? '';
  $('nutFat').value = v.fat_g ?? '';
  $('nutCarbs').value = v.carbs_g ?? '';
  $('nutDate').value = val('rdate') || today();
  $('nutEnergyNote').hidden = !p.energy_from_kj;
  $('nutEnergyNote').textContent = p.energy_from_kj
    ? '包装能量已由千焦换算为千卡（1 kcal = 4.184 kJ），请对照原图核对。'
    : '';
  const advice = reset('labelAdvice');
  if (r.conflicts?.length || r.hits?.length) {
    const hit = r.conflicts?.length
      ? r.conflicts.join('、')
      : (r.hits || []).map((h) => h.raw + ' → ' + h.canonical).join('，');
    el(advice, 'p', '原文出现忌口相关内容：' + hit + '，请确认是否适合食用。');
  }
  const found = (p.found || []).length;
  if (!found) el(advice, 'p', '没有识别到营养数值，请按包装手动填写下面四项。');
  else if (found < 4) el(advice, 'p', '已识别 ' + found + '/4 项，请对照包装补全其余数值。');
  else el(advice, 'p', '已识别 4 项营养数值，请对照包装核对后填写食用量。');
  if (p.basis === 'serving')
    el(
      advice,
      'p',
      p.serving_g ? '识别为“每份”数据，已填入每份克重，请核对。' : '识别为“每份”数据，请填写每份是多少克。',
    );
  else if (p.basis_inferred) el(advice, 'p', '未看到标注基准，默认按每 100 克填写，请核对包装。');
  syncNutBasis();
  $('labelPanel').scrollIntoView({ block: 'start' });
}
for (const id of ['nutServing', 'nutGrams', 'nutKcal', 'nutProtein', 'nutFat', 'nutCarbs'])
  $(id).addEventListener('input', updateNutPreview);
$('nutBasis').addEventListener('change', syncNutBasis);
click('editLabelText', () => {
  resetLabelPanel();
  $('low').textContent = '请修改文字后重新识别。';
  $('manual').focus();
});
click('saveLabel', async () => {
  const name = val('nutName');
  if (!name) throw Error('请填写食品名称');
  const basis = val('nutBasis'),
    grams = inputNumber('nutGrams'),
    serving = basis === 'serving' ? inputNumber('nutServing') : 100;
  if (grams === null || grams <= 0 || grams > 10000) throw Error('请填写 0–10000 克之间的本次食用量');
  if (serving === null || serving <= 0 || serving > 10000) throw Error('请填写每份的克重（0–10000 克）');
  const v = labelValues();
  const limits = [
    ['nutKcal', '能量', 1000],
    ['nutProtein', '蛋白质', 100],
    ['nutFat', '脂肪', 100],
    ['nutCarbs', '碳水化合物', 100],
  ];
  for (const [id, label, max] of limits) {
    const x = inputNumber(id);
    if (x === null) throw Error('请填写' + label + '数值');
    if (x < 0 || x > max) throw Error(label + '请填写在 0–' + max + ' 之间');
  }
  const factor = basis === 'serving' ? 100 / serving : 1;
  const per100 = {
    energy_kcal: r1(v.kcal * factor),
    protein_g: r1(v.protein * factor),
    fat_g: r1(v.fat * factor),
    carbs_g: r1(v.carbs * factor),
  };
  if (per100.energy_kcal > 1000 || per100.protein_g > 100 || per100.fat_g > 100 || per100.carbs_g > 100)
    throw Error('折算后的每 100 克数值异常，请核对每份克重或营养数值');
  const body = {
    dish_id: null,
    dish_name: name,
    category: '包装食品',
    portion: grams,
    record_date: val('nutDate') || today(),
    nutrition: per100,
  };
  if (editId || receipt?.body !== JSON.stringify(body))
    receipt = { body: JSON.stringify(body), key: newKey() };
  const path = 'records' + (editId ? '/' + editId : '');
  await api(path, body, editId ? 'PUT' : 'POST', editId ? {} : { 'Idempotency-Key': receipt.key });
  receipt = null;
  editId = null;
  editingCustom = false;
  $('recordDlg').close();
  closeDialogs();
  note('已记录：' + name + ' ' + grams + ' 克');
  await health();
});

const CAT_NAMES = ['荤菜', '素菜', '主食', '汤羹', '凉菜', '甜品'];
const catColor = (name) => {
  const i = CAT_NAMES.indexOf(name);
  return COLORS[(i < 0 ? CAT_NAMES.length : i) % COLORS.length];
};
// 绘制近 7 日热量摄入趋势折线图。
function chartTrend(a) {
  const t = a.trend || [],
    ref = a.reference.energy_kcal,
    energies = t.map((x) => x.energy_kcal || 0);
  const max = Math.max(ref * 1.15, ...energies.map((v) => v * 1.25), 1);
  const refPct = Math.max(0, Math.min(100, (ref / max) * 100));
  const bars = t
    .map((d) => {
      if (d.energy_kcal != null && !d.partial) {
        const h = Math.max(2, (d.energy_kcal / max) * 100);
        return (
          '<div class="trend-day"><div class="trend-bar" style="height:' +
          h.toFixed(1) +
          '%"><span>' +
          Math.round(d.energy_kcal) +
          '</span></div></div>'
        );
      }
      return '<div class="trend-day"><span class="trend-empty">—</span></div>';
    })
    .join('');
  const labels = t.map((d) => '<small>' + d.date.slice(5) + '</small>').join('');
  const refName = a.reference.custom ? '自定义参考' : a.reference.personalized ? '个人估算参考' : '默认参考';
  return (
    '<div class="chart trend-chart"><h3>近七日估算热量（kcal）</h3><small>虚线：' +
    refName +
    ' ' +
    ref +
    ' kcal</small><div class="trend-plot" role="img" aria-label="近七日估算热量柱状图"><div class="trend-area"><span class="trend-ref" style="bottom:' +
    refPct.toFixed(1) +
    '%"></span><div class="trend-days" style="--days:' +
    Math.max(t.length, 1) +
    '">' +
    bars +
    '</div></div><div class="trend-labels" style="--days:' +
    Math.max(t.length, 1) +
    '">' +
    labels +
    '</div></div></div>'
  );
}
// 绘制蛋白质、脂肪、碳水三大营养素的供能占比图。
function chartMacros(a) {
  const rows = [
    ['蛋白质', a.totals.protein_g, a.ratios.protein],
    ['脂肪', a.totals.fat_g, a.ratios.fat],
    ['碳水', a.totals.carbs_g, a.ratios.carb],
  ];
  const body = rows
    .map(
      ([name, grams, ratio]) =>
        '<tr><th scope="row">' +
        name +
        '</th><td>' +
        grams.toFixed(1) +
        ' g</td><td>' +
        (ratio == null ? '—' : (ratio * 100).toFixed(1) + '%') +
        '</td></tr>',
    )
    .join('');
  return (
    '<div class="chart"><h3>营养素</h3><table class="macro-table"><thead><tr><th scope="col">营养素</th><th scope="col">已摄入</th><th scope="col">供能比</th></tr></thead><tbody>' +
    body +
    '</tbody></table></div>'
  );
}

// 绘制当日饮食的菜品类别分布环形图。
function chartCategories(a) {
  const entries = Object.entries(a.categories || {}).sort((x, y) => y[1] - x[1]),
    total = entries.reduce((s, x) => s + x[1], 0);
  let s = '';
  if (total) {
    const C = 2 * Math.PI * 36;
    let off = 0;
    s += '<circle cx="52" cy="56" r="36" fill="none" stroke="#e8ede8" stroke-width="20"/>';
    entries.forEach(([name, n], i) => {
      const len = (C * n) / total,
        col = catColor(name);
      s +=
        '<circle cx="52" cy="56" r="36" fill="none" stroke="' +
        col +
        '" stroke-width="20" stroke-dasharray="' +
        len.toFixed(1) +
        ' ' +
        (C - len).toFixed(1) +
        '" stroke-dashoffset="' +
        (-off).toFixed(1) +
        '" transform="rotate(-90 52 56)"/>';
      off += len;
    });
    s +=
      '<text x="52" y="53" text-anchor="middle" font-size="14" font-weight="700" fill="#2c5245">' +
      total +
      '</text>';
    s += '<text x="52" y="67" text-anchor="middle" font-size="8" fill="#567365">条记录</text>';
  } else return '<div class="chart"><h3>类别分布</h3><p>当天暂无记录</p></div>';
  const legend = entries
    .map(([name, n]) => {
      const label = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return '<li><i style="background:' + catColor(name) + '"></i>' + label + ' · ' + n + ' 条</li>';
    })
    .join('');
  return (
    '<div class="chart"><h3>类别分布</h3><div class="category-chart"><svg viewBox="0 0 104 112">' +
    s +
    '</svg><ul>' +
    legend +
    '</ul></div></div>'
  );
}
// 渲染营养分析区域：三大营养素、类别分布、BMI 说明与个性化饮食建议。
function renderAnalysis(a, sources = [], period = '当日') {
  const root = reset('analysis');
  if (document.activeElement !== $('healthTarget'))
    $('healthTarget').value = a.reference.custom ? a.reference.energy_kcal : '';
  $('healthGoal').value = a.reference.goal || 'maintain';
  $('healthMode').value = a.reference.custom ? 'custom' : 'auto';
  $('customTargetRow').hidden = !a.reference.custom;
  const estimate = a.reference.estimate;
  $('personalEnergyPreview').textContent = estimate.available
    ? '基础代谢约 ' +
      estimate.basal_kcal +
      ' kcal；维持估算约 ' +
      estimate.maintenance_kcal +
      ' kcal；当前参考 ' +
      a.reference.energy_kcal +
      ' kcal。'
    : (estimate.reason ? estimate.reason + ' ' : '') + '当前参考 ' + a.reference.energy_kcal + ' kcal。';
  const trend = reset('trend');
  trend.innerHTML = chartTrend(a);
  trend
    .querySelector('.trend-plot')
    ?.setAttribute(
      'aria-label',
      a.trend
        .map(
          (d) =>
            d.date +
            ' ' +
            (d.partial || d.energy_kcal == null ? '数据不足' : Math.round(d.energy_kcal) + ' kcal'),
        )
        .join('，'),
    );
  const charts = el(root, 'div', '', 'charts'),
    hasMacros = a.complete_count === a.count && a.count;
  charts.innerHTML = (hasMacros ? chartMacros(a) : '') + chartCategories(a);
  if (a.count && !hasMacros)
    el(
      root,
      'p',
      '营养数据完整 ' + a.complete_count + '/' + a.count + ' 条，暂不分析供能比。',
      'nutrition-coverage',
    );
  const shortNotes = new Map([
    [
      '已记录餐次的蛋白质供能比低于成人参考区间，下一餐可以搭配一些优质蛋白食物。',
      '下一餐补些鱼、蛋、奶或豆制品。',
    ],
    ['已记录餐次的脂肪供能比高于参考区间，下一餐可以选清淡少油的菜。', '下一餐少油、清淡些。'],
    ['已记录餐次的碳水供能比较高，下一餐可以多配蔬菜和蛋白质。', '下一餐多配蔬菜和蛋白质。'],
    ['已记录餐次里还没有素菜，下一餐可以加一份蔬菜。', '下一餐加一份蔬菜。'],
    ['已记录的营养比例在参考区间内，继续按平常节奏记录即可。', '继续保持，记得记录其他餐次。'],
    ['今天还没有饮食记录，去“个人选餐”记一笔，就能看到营养分析啦。', '记一笔饮食，再看分析。'],
  ]);
  const notes = (a.suggestions || []).filter((x) => !x.startsWith('以上只反映已记录份量'));
  const adviceBox = el(root, 'div', '', 'diet-advice');
  adviceBox.setAttribute('aria-label', '饮食建议');
  el(adviceBox, 'h3', '下一餐建议');
  const advice = el(adviceBox, 'ul', '', 'advice-list');
  if (!a.count) el(advice, 'li', '记一笔饮食，再看分析。');
  else if (!hasMacros) el(advice, 'li', '先补齐营养信息，再看搭配建议。');
  else if (notes.length) notes.slice(0, 2).forEach((x) => el(advice, 'li', shortNotes.get(x) || x));
  else el(advice, 'li', '继续记录，再看趋势。');
  el(root, 'small', '仅统计已记录饮食，不代表全天摄入。', 'source nutrition-scope');
  const details = el(root, 'details', '', 'nutrition-references');
  el(details, 'summary', '详细数据与参考');
  if (a.count && !hasMacros) {
    el(details, 'p', a.coverage_note);
    for (const text of notes) el(details, 'p', text);
  } else if (notes.length > 2) {
    el(details, 'h3', '其他建议');
    for (const text of notes.slice(2)) el(details, 'p', shortNotes.get(text) || text);
  }
  el(details, 'p', '每日能量参考：' + a.reference.energy_kcal + ' kcal（' + a.reference.energy_label + '）');
  const table = el(details, 'table', '', 'macro-table reference-table');
  const caption = el(table, 'caption', '成人营养素参考');
  const head = el(table, 'thead'),
    hr = el(head, 'tr');
  for (const title of ['营养素', '供能比', '每日参考']) {
    const th = el(hr, 'th', title);
    th.scope = 'col';
  }
  const body = el(table, 'tbody');
  for (const [name, ratio, grams] of [
    ['蛋白质', a.reference.protein_ratio, a.reference.protein_g_range],
    ['脂肪', a.reference.fat_ratio, a.reference.fat_g_range],
    ['碳水', a.reference.carb_ratio, a.reference.carbs_g_range],
  ]) {
    const row = el(body, 'tr');
    el(row, 'th', name).scope = 'row';
    el(row, 'td', Math.round(ratio[0] * 100) + '%～' + Math.round(ratio[1] * 100) + '%');
    el(row, 'td', grams[0] + '～' + grams[1] + ' g');
  }
  el(details, 'p', a.reference.scope);
  el(details, 'p', a.reference.limitations);
  if (sources.length) el(details, 'p', period + '记录的营养估算依据：' + sources.join('、'));
  for (const source of a.reference.sources) {
    const line = el(details, 'p'),
      link = el(line, 'a', source.title);
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
}

function greet() {
  const h = new Date().getHours();
  return h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
}
function updateGreeting() {
  const name = user?.nickname || user?.username;
  const label = greet() + (name ? '，' + name : '');
  $('welcome').textContent = label;
  $('profileGreeting').textContent = name ? label : '欢迎来坐坐';
}
let todayVersion = 0;
async function todayCard() {
  updateGreeting();
  const version = ++todayVersion;
  const draw = () => {
    const box = reset('today'),
      link = button(box, '', () => {
        if (!requireLogin()) return;
        $('day').value = today();
        rangeDays = 1;
        page('health');
      });
    const copy = el(link, 'div'),
      title = el(copy, 'h2', '今日饮食');
    if (user) el(title, 'span', '分析 ›');
    return copy;
  };
  if (!user) {
    el(draw(), 'small', '登录查看饮食记录');
    return;
  }
  try {
    const [s, a] = await Promise.all([
      api('records/summary?day=' + today() + '&days=1'),
      api('records/analysis?day=' + today()),
    ]);
    if (version !== todayVersion || !user) return;
    const copy = draw(),
      k = s.estimated_kcal,
      ref = a.reference.energy_kcal;
    const desc = s.count
      ? '已记录 ' + s.count + ' 笔 · ' + (k == null ? '暂无热量数据' : '约 ' + Math.round(k) + ' kcal')
      : '还没有饮食记录';
    el(copy, 'div', desc, 'numbers');
    if (k != null && ref > 0) {
      const track = el(copy, 'div', '', 'meter');
      track.setAttribute('aria-hidden', 'true');
      el(track, 'div').style.width = Math.min(100, (100 * k) / ref) + '%';
    }
    const more = el($('today'), 'details', '', 'todayMore');
    el(
      more,
      'summary',
      new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' · 今日速览',
    );
    el(more, 'small', a.reference.energy_label + ' ' + ref + ' kcal');
    const fav = el(more, 'small', '收藏 ');
    el(fav, 'span', String(stars.length)).id = 'favoriteCount';
    fav.append(' 道');
    if (s.count && a.suggestions?.length) el(more, 'small', a.suggestions[0]);
  } catch (e) {
    if (version === todayVersion) button(reset('today'), '今日饮食加载失败，重试', todayCard);
  }
}
function renderFavorites() {
  const box = $('stars');
  const query = box.querySelector('input')?.value || '';
  let expanded = box.querySelector('details[open]')?.dataset.category;
  box.replaceChildren();
  if (!stars.length) {
    el(box, 'p', '收藏喜欢的菜，下次可直接用来搭配一餐。');
    return;
  }
  const tools = el(box, 'div', '', 'favorite-tools');
  const count = el(tools, 'small');
  count.setAttribute('aria-live', 'polite');
  const search = el(tools, 'input');
  search.type = 'search';
  search.placeholder = '搜索收藏的菜名';
  search.value = query;
  search.setAttribute('aria-label', search.placeholder);
  const list = el(box, 'div');
  function row(parent, d) {
    const item = el(parent, 'article', '', 'favorite-row');
    const copy = el(item, 'div', '', 'favorite-copy');
    const title = button(copy, d.name, () => showResults('菜品详情', [d]), 'favorite-name');
    title.setAttribute('aria-label', '查看' + d.name + '详情');
    const kcal = d.nutrition?.energy_kcal;
    el(
      copy,
      'small',
      [d.cuisine, d.taste, kcal == null ? '热量待核对' : '约 ' + kcal + ' kcal / 100 克']
        .filter(Boolean)
        .join(' · '),
    );
    if (!d.ingredients?.length) el(copy, 'small', '食材不完整，请线下核对');
    el(item, 'span', price(d.price), 'favorite-price');
    addDishActions(item, d, { favorite: true });
  }
  function draw() {
    if (list.querySelector('details')) expanded = list.querySelector('details[open]')?.dataset.category;
    list.replaceChildren();
    const term = search.value.trim().toLowerCase();
    const matches = stars.filter((d) => d.name.toLowerCase().includes(term));
    count.textContent =
      (term ? '找到 ' + matches.length + ' / ' : '共 ') + stars.length + ' 道 · 价格仅供参考';
    if (term) {
      if (!matches.length) el(list, 'p', '没有找到这道菜，换个关键词试试。');
      for (const d of matches) row(list, d);
      return;
    }
    const groups = new Map(Object.keys(categoryIcons).map((name) => [name, []]));
    for (const d of stars) {
      const key = d.category || '其他';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    for (const [name, dishes] of groups) {
      if (!dishes.length) continue;
      const group = el(list, 'details', '', 'favorite-group');
      group.name = 'favorite-category';
      group.dataset.category = name;
      const head = el(group, 'summary', name);
      el(head, 'span', dishes.length + ' 道');
      group.open = name === expanded;
      for (const d of dishes) row(group, d);
    }
  }
  search.oninput = draw;
  draw();
}

let healthVersion = 0,
  rangeDays = 1;
click('addRecord', () => {
  if (!requireLogin()) return;
  openRecordDlg();
  $('rdate').value = val('day') || today();
});
// 加载健康管理页：身体资料、热量目标、营养分析与 7 日趋势。
async function health(days = rangeDays) {
  if (!user) return;
  rangeDays = days;
  const day = val('day') || today(),
    seq = ++healthVersion;
  const query = '?day=' + day + '&days=' + days;
  const [summary, analysis, records, favorites] = await Promise.allSettled([
    api('records/summary' + query),
    api('records/analysis?day=' + day),
    api('records' + query),
    api('favorites'),
  ]);
  if (seq !== healthVersion || !user) return;
  const week = days === 7,
    period = week ? '近七日' : '当日';
  $('weekly').setAttribute('aria-pressed', String(week));
  $('daily').setAttribute('aria-pressed', String(!week));
  $('weekly').classList.toggle('primary', week);
  $('daily').classList.toggle('primary', !week);
  $('recordsTitle').textContent = period + '记录';
  $('analysisTitle').textContent = day + ' · 当日分析';
  const s = summary.value,
    header = reset('summary');
  if (s) {
    el(header, 'b', period + ' · 已记录 ' + s.count + ' 条');
    el(
      header,
      'p',
      Object.entries(s.categories)
        .map((x) => x.join(' × '))
        .join('　'),
    );
    if (s.estimated_kcal != null) {
      const energy = el(header, 'strong');
      el(energy, 'em', String(Math.round(s.estimated_kcal)));
      energy.append(' kcal');
      el(header, 'span', '估算热量' + (s.target ? ' · 参考 ' + s.target + ' kcal' : ''), 'refLabel');
      if (!week && s.target > 0) {
        const meter = el(header, 'progress', '', 'budget-meter');
        meter.max = s.target;
        meter.value = s.estimated_kcal;
        meter.setAttribute('aria-label', '当日热量估算与参考目标');
      }
    } else if (s.count) el(header, 'small', '部分记录缺少营养数据，仅展示类别与份量。');
  } else button(header, '汇总读取失败，重试', () => health(days));
  const sources = [
    ...new Set([...(s?.sources || []), ...(records.value || []).map((r) => r.source)].filter(Boolean)),
  ];
  if (analysis.value) renderAnalysis(analysis.value, sources, period);
  else {
    reset('trend');
    button(reset('analysis'), '分析读取失败，重试', () => health(days));
  }
  const root = reset('records');
  if (!records.value) button(root, '记录读取失败，重试', () => health(days));
  else if (!records.value.length) el(root, 'p', period + '还没有饮食记录。');
  const rows = records.value || [],
    dailyTotals = new Map();
  for (const r of rows) {
    const total = dailyTotals.get(r.record_date) ?? 0;
    // 当天存在未估算的记录时，不把缺失值当作零。
    dailyTotals.set(r.record_date, Number.isFinite(r.estimated_kcal) ? total + r.estimated_kcal : NaN);
  }
  let lastDate;
  for (const r of rows) {
    if (week && r.record_date !== lastDate) {
      lastDate = r.record_date;
      el(root, 'h3', lastDate, 'record-day');
    }
    const art = el(root, 'article');
    el(art, 'b', r.dish_name);
    const meta = el(art, 'div', '', 'record-meta');
    el(meta, 'small', r.category, 'record-category');
    const portion = el(meta, 'span', '', 'record-portion');
    el(portion, 'small', '食用量');
    portion.append(r.portion + ' 克');
    const energy = el(meta, 'span', '', 'record-energy');
    el(energy, 'small', '估算热量');
    energy.append(Number.isFinite(r.estimated_kcal) ? Math.round(r.estimated_kcal) + ' kcal' : '暂无估算');
    const share = el(art, 'div', '', 'record-share'),
      total = dailyTotals.get(r.record_date);
    if (total > 0) {
      const fraction = r.estimated_kcal / total;
      el(share, 'small', '占当日已记录热量 ' + Math.round(fraction * 100) + '%');
      const bar = el(share, 'progress');
      bar.max = 1;
      bar.value = fraction;
      bar.setAttribute('aria-hidden', 'true');
    } else el(share, 'small', Number.isNaN(total) ? '当日数据不全，暂无占比' : '暂无热量占比');
    button(art, '修改', () => openRecordDlg(r));
    button(art, '删除', async () => {
      if (
        !(await confirmPersonal(
          '删除这条饮食记录？',
          r.dish_name + ' · ' + r.portion + ' 克，删除后汇总会重新计算。',
        ))
      )
        return;
      await api('records/' + r.id, null, 'DELETE');
      await health(days);
    });
  }
  if (favorites.value) {
    stars = favorites.value;
    renderFavorites();
  } else button(reset('stars'), '收藏读取失败，重试', () => health(days));
  await todayCard();
}
click('daily', () => health(1));
click('weekly', () => health(7));
$('day').onchange = run(() => health());

// ---------- 多人选餐：所有状态来自服务端快照 ----------
// 渲染多人房间条件设置表单；edit 为 true 时用于房主修改已有房间。
function roomSettings(edit = false) {
  const budget = num(edit ? 'editCost' : 'cost'),
    max_members = num(edit ? 'editSize' : 'size'),
    count = num(edit ? 'editCount' : 'num');
  if (
    !Number.isFinite(budget) ||
    budget <= 0 ||
    budget >= 100000000 ||
    Math.abs(budget * 100 - Math.round(budget * 100)) > 1e-6
  )
    throw Error('整桌预算须为正数，最多两位小数');
  if (!Number.isInteger(max_members) || max_members < 1 || max_members > 8)
    throw Error('人数须为 1–8 的整数');
  if (!Number.isInteger(count) || count < 1 || count > 8) throw Error('菜品数须为 1–8 的整数');
  if (edit && room && max_members < Object.keys(room.members).length) throw Error('人数不能少于已加入人数');
  return { budget, max_members, count, balanced: val(edit ? 'editMode' : 'mode') === 'balanced' };
}
click('create', async () => {
  if (!requireLogin()) return;
  const name = val('roomName');
  if (!name) throw Error('请填写聚餐名称');
  enter(await api('rooms', { ...roomSettings(), name }));
});
click('join', async () => {
  if (!requireLogin()) return;
  const invite_code = val('code').toUpperCase();
  if (!invite_code) throw Error('请填写房间邀请码');
  enter(await api('rooms/join', { invite_code }));
});
click('switchRoom', () => {
  roomDisplay = 'lobby';
  $('roomLobby').hidden = false;
  $('roomWorkspace').hidden = true;
  return loadRoomList();
});
function returnToRoom() {
  if (!room) return;
  roomDisplay = 'workspace';
  $('roomLobby').hidden = true;
  $('roomWorkspace').hidden = false;
  render(room);
  return refresh();
}
click('copyInvite', async () => {
  if (!room) return;
  try {
    if (window.harmonyBridge && window.harmonyBridge.copyText)
      window.harmonyBridge.copyText(room.invite_code);
    else await navigator.clipboard.writeText(room.invite_code);
    note('邀请码 ' + room.invite_code + ' 已复制');
  } catch (e) {
    note('房间邀请码：' + room.invite_code);
  }
});
click('refreshRoom', refresh);
async function confirmRoom(title, text) {
  const dlg = $('decision'),
    before = room;
  $('decisionTitle').textContent = title;
  $('decisionText').textContent = text;
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise((resolve) => dlg.addEventListener('close', resolve, { once: true }));
  if (dlg.returnValue !== 'ok') return false;
  if (room?.id !== before.id || room.snapshot_version !== before.snapshot_version)
    throw Error('房间已更新，请核对最新状态后重试');
  return true;
}
click('regenerateRoom', async () => {
  if (
    await confirmRoom(
      '重新生成候选菜品？',
      '将清除本轮 ' +
        Object.keys(room.votes).length +
        ' 张投票，重置准备状态并使待审批申请失效。仍符合条件的反馈和必选菜会保留。',
    )
  )
    await act('plans/generate');
});
click('previousCandidates', () => {
  candidatePage = Math.max(0, candidatePage - 1);
  render(room);
});
click('shufflePlans', () => {
  candidatePage++;
  render(room);
});
$('candidateCategory').onchange = () => {
  candidatePage = 0;
  render(room);
};
$('candidateSearch').oninput = () => {
  candidatePage = 0;
  render(room);
};
click('mixCandidates', () => {
  candidateOrder = (room.candidates || []).map((d) => d.id);
  for (let i = candidateOrder.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidateOrder[i], candidateOrder[j]] = [candidateOrder[j], candidateOrder[i]];
  }
  candidatePage = 0;
  render(room);
});
click('jumpConditions', () => {
  $('conditionFields').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('rtaste').focus({ preventScroll: true });
});
click('openRoomSettings', () => {
  if (!room || room.owner_id !== user?.id) return;
  $('editMode').value = room.balanced === false ? 'free' : 'balanced';
  $('editCost').value = room.budget / 100;
  $('editSize').value = room.max_members;
  $('editCount').value = room.count;
  $('roomSettingsDlg').showModal();
});
click('change', async () => {
  await act('', roomSettings(true), 'PATCH');
  $('roomSettingsDlg').close();
});
click('submit', async () => {
  const value = val('limit'),
    cap = value ? num('limit') : null;
  if (
    cap !== null &&
    (!Number.isFinite(cap) || cap <= 0 || Math.abs(cap * 100 - Math.round(cap * 100)) > 1e-6)
  )
    throw Error('人均上限须为正数，最多两位小数');
  if (
    ['投票中', '已确认'].includes(room.phase) &&
    !(await confirmRoom('更新条件并重算？', '旧方案与投票将失效，仍适用的反馈会保留。'))
  )
    return;
  await act('conditions', { taste: tags('rtaste'), avoid: tags('ravoid'), per_person_budget: cap }, 'PUT');
  note('本次条件已保存，候选菜品已同步重算');
});
click('reqAdd', async () => {
  const dish_id = +val('reqDish');
  if (!dish_id) throw Error('请选择申请菜品');
  if (room.required.includes(dish_id)) throw Error('这道菜已经是必选菜');
  const exists = room?.requests.some(
    (x) => x.member === String(user.id) && x.dish_id === dish_id && x.status === '待处理',
  );
  await act('add-requests', { dish_id });
  note(exists ? '这道菜已经申请过，等待房主处理即可' : '加菜申请已提交');
});
function openRequestReview(id) {
  const req = room?.requests.find((x) => x.id === id);
  if (!req || req.status !== '待处理' || room.owner_id !== user?.id) return;
  reviewRequestId = id;
  const dish = catalog.find((d) => d.id === req.dish_id);
  $('reviewDish').textContent =
    (room.members[req.member]?.name || '成员') + ' 申请添加 ' + (dish?.name || '菜品');
  $('reviewReason').value = '';
  $('requestReviewDlg').showModal();
}
async function reviewRequest(type) {
  if (reviewRequestId == null) return;
  await act('add-requests/' + reviewRequestId, { type, reason: val('reviewReason') }, 'PUT');
  $('requestReviewDlg').close();
  reviewRequestId = null;
  note(type === 'approve' ? '申请已批准，候选菜品已重新生成' : '已保留拒绝记录及说明');
}
click('approveRequest', () => reviewRequest('approve'));
click('rejectRequest', () => reviewRequest('reject'));
function roomAction(parent, label, op, data = {}, method = 'POST', cls = 'primary') {
  const b = button(parent, label, () => act(op, data, method), cls);
  b.dataset.roomAction = 'true';
  return b;
}
function roomAvailability() {
  const unavailable = roomBusy || !roomOnline;
  for (const btn of document.querySelectorAll('[data-room-action]'))
    btn.disabled = unavailable || btn.dataset.unavailable === 'true';
  if (!room) return;
  const saved = room.phase === '已保存',
    feedback = room.phase === '反馈中';
  $('conditionFields').disabled = unavailable || saved;
  $('reqDish').disabled = unavailable || !feedback;
  $('reqAdd').disabled = unavailable || !feedback;
  $('change').disabled = unavailable || saved || room.owner_id !== user?.id;
  $('approveRequest').disabled = $('rejectRequest').disabled =
    unavailable || !feedback || room.owner_id !== user?.id;
  $('openRoomSettings').disabled = unavailable;
  $('refreshRoom').disabled = roomBusy;
  for (const id of ['previousCandidates', 'shufflePlans', 'mixCandidates'])
    $(id).disabled = unavailable || $(id).dataset.edge === 'true';
}
function setRoomOnline(online) {
  roomOnline = online;
  $('sync').dataset.connected = String(online);
  $('sync').textContent = online ? '已同步' : '离线 · 正在重连';
  roomAvailability();
}
// 统一执行房间操作：提交后根据服务端返回的快照刷新整个房间界面。
async function act(op, data = {}, method = 'POST') {
  if (!room) throw Error('请先加入房间');
  if (!roomOnline || ws?.readyState !== 1) throw Error('房间离线，请等待重连');
  if (roomBusy) throw Error('上一步正在同步，请稍候');
  const current = room;
  roomBusy = true;
  roomAvailability();
  try {
    const state = await api(
      'rooms/' + current.id + (op ? '/' + op : ''),
      {
        snapshot_version: current.snapshot_version,
        plan_version: current.plan_version,
        round_id: current.round_id,
        ...data,
      },
      method,
    );
    if (room?.id === current.id) render(state);
    return state;
  } catch (error) {
    try {
      if (room?.id === current.id) await refresh();
    } catch (refreshError) {
      setRoomOnline(false);
    }
    throw error;
  } finally {
    roomBusy = false;
    roomAvailability();
  }
}
async function refresh() {
  if (!room) return;
  const id = room.id,
    r = await api('rooms/' + id + '/snapshot');
  if (room?.id === id) {
    render(r);
    if (ws?.readyState === 1) setRoomOnline(true);
  }
}
// 保存当前房间编号并渲染房间快照。
function enter(r) {
  roomDisplay = 'workspace';
  $('roomLobby').hidden = true;
  $('roomWorkspace').hidden = false;
  roomFormRoom = room?.id === r.id ? roomFormRoom : null;
  room = r;
  sessionStorage.setItem('room', r.id);
  $('code').value = r.invite_code;
  setRoomOnline(false);
  render(r);
  connect();
}
// 建立多人房间的 WebSocket 连接；收到通知后拉取最新快照，断线自动重连。
function connect() {
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  if (!room || !user) return;
  roomOnline = false;
  $('sync').textContent = '同步中';
  $('sync').dataset.connected = 'false';
  roomAvailability();
  const id = room.id,
    socket = (ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/v1/ws/rooms/' + id));
  socket.onopen = () => socket.send(user.token);
  socket.onmessage = () => {
    if (ws === socket && room?.id === id) run(refresh)();
  };
  socket.onclose = (e) => {
    if (ws !== socket) return;
    setRoomOnline(false);
    if (e.code === 1008) {
      run(refresh)();
      return;
    }
    setTimeout(() => {
      if (ws === socket && room?.id === id) connect();
    }, 1500);
  };
}
function phaseIndex(phase) {
  return phase === '已保存' ? 3 : phase === '投票中' || phase === '已确认' ? 2 : phase === '反馈中' ? 1 : 0;
}
function roomMembers(r) {
  const root = reset('info'),
    members = Object.entries(r.members),
    submitted = members.filter(([, m]) => m.submitted).length;
  const progress = el(root, 'div', '', 'member-progress');
  el(progress, 'span', '成员条件');
  el(progress, 'span', submitted + ' / ' + members.length + ' 人已提交');
  const track = el(root, 'div', '', 'progress-track'),
    fill = el(track, 'div', '', 'progress-fill');
  fill.style.width = (submitted / members.length) * 100 + '%';
  for (const [id, m] of members) {
    const row = el(root, 'div', '', 'member-row');
    el(row, 'span', Array.from(m.name)[0] || '友', 'member-avatar');
    const copy = el(row, 'div', '', 'member-copy');
    el(
      copy,
      'strong',
      m.name + (id === String(user.id) ? '（我）' : '') + (+id === r.owner_id ? ' · 房主' : ''),
    );
    el(
      copy,
      'small',
      (m.online ? '在线' : '离线') +
        ' · ' +
        (r.phase === '反馈中' && m.ready ? '已选好' : m.submitted ? '条件已提交' : '尚未提交条件'),
    );
    if (r.votes[id] != null) el(row, 'span', '已投票', 'badge');
  }
}
function addBallotRefresh(parent) {
  const btn = button(
    parent,
    '换一批方案',
    async () => {
      if (
        !(await confirmRoom(
          '换一批方案并重新投票？',
          '将清空本轮 ' +
            Object.keys(room.votes).length +
            ' 张投票；忌口、预算、喜欢和反对会保留。没有新方案时保留原投票。',
        ))
      )
        return;
      await act('plans/refresh', { key: newKey() });
      note('已换成新方案，请大家重新投票');
    },
    'ghost',
  );
  btn.dataset.roomAction = 'true';
  btn.dataset.ballotRefresh = 'true';
}
function addQuickDecision(parent, blocked) {
  const btn = button(parent, '快速决定', () => prepareQuickRoom(), 'ghost');
  btn.dataset.roomAction = 'true';
  btn.dataset.unavailable = String(blocked);
  btn.dataset.quickDecision = 'true';
}
async function prepareQuickRoom() {
  const state = await act('quick-plan', { key: newKey() });
  const preview = state.quick_preview;
  if (!preview) throw Error('快捷搭配已变化，请重试');
  quickRoomPreview = {
    roomId: state.id,
    key: preview.key,
    snapshot: state.snapshot_version,
    version: state.plan_version,
  };
  const root = reset('quickRoomPlan');
  el(root, 'p', state.count + ' 道 · 参考合计 ' + price(preview.plan.total));
  const list = el(root, 'ul', '', 'personal-order-list');
  for (const d of preview.plan.items) el(list, 'li', d.name + ' · ' + price(d.price));
  const unsubmitted = Object.values(state.members).filter((m) => !m.submitted).length;
  $('quickRoomWarning').textContent =
    (unsubmitted
      ? '还有 ' + unsubmitted + ' 人未提交本次条件，已使用长期忌口。'
      : '已按大家当前的忌口、预算和反馈搭配。') + '房主确认后直接保存，不再投票。';
  if (preview.plan.review.length) el(root, 'small', '下单前核对配料：' + preview.plan.review.join('、'));
  $('quickRoomDlg').showModal();
}
click('roomFreeMode', () => {
  $('openRoomSettings').click();
  $('editMode').value = 'free';
});
click('quickRoomSwap', prepareQuickRoom);
click('quickRoomSave', async () => {
  const preview = quickRoomPreview;
  if (!preview || room?.id !== preview.roomId) throw Error('房间已切换，请重新生成');
  if (room.snapshot_version !== preview.snapshot || room.plan_version !== preview.version)
    throw Error('房间已变化，请关闭后重新生成快捷搭配');
  await act('quick-confirm', { key: preview.key });
  $('quickRoomDlg').close();
  quickRoomPreview = null;
  note('快捷餐单已保存');
  $('historySection').scrollIntoView({ block: 'start' });
});

// 渲染多人房间的下一步操作区：按当前阶段展示条件、反馈、投票或已保存结果。
function renderRoomNext(r) {
  const root = reset('roomNext'),
    copy = el(root, 'div'),
    owner = r.owner_id === user.id;
  const pending = r.requests.filter((x) => x.status === '待处理').length,
    submitted = Object.values(r.members).filter((m) => m.submitted).length;
  let title, detail;
  if (r.phase === '已保存') {
    title = '这一桌，已经决定好了';
    detail = '最终清单已保存，可在下方查看。房主可以发起下一轮，并保留历史清单。';
    if (owner) roomAction(root, '开启下一轮', 'plans/generate');
  } else if (r.phase === '投票中') {
    title = r.votes[String(user.id)] ? '你已投给方案 ' + r.votes[String(user.id)] : '请为候选方案投出这一票';
    detail =
      Object.keys(r.votes).length +
      ' / ' +
      Object.keys(r.members).length +
      ' 人已投票，每人一票，结束前可修改选择。' +
      (owner ? '结束投票后，选择最高票方案保存。' : '等待房主结束本轮投票。');
    if (owner) {
      const actions = el(root, 'div', '', 'choice-line');
      roomAction(actions, '结束投票', 'vote-rounds/' + r.round_id + '/close');
      addBallotRefresh(actions);
    }
  } else if (r.phase === '已确认') {
    title = r.winners.length > 1 ? '出现平票，由房主确认最终一套' : '最高票方案已经产生';
    detail = owner ? '请确认最高票方案，或换一批重新投票。' : '等待房主确认并保存最高票方案。';
    if (owner) addBallotRefresh(root);
  } else if (r.phase === '反馈中') {
    const members = Object.values(r.members),
      ready = members.filter((m) => m.ready).length;
    const conflicts = (r.candidates || []).filter(
      (d) =>
        r.required.includes(d.id) &&
        Object.entries(r.feedback).some(([k, v]) => k.endsWith(':' + d.id) && v === 'oppose'),
    );
    const actions = el(root, 'div', '', 'choice-line');
    title = pending ? '还有 ' + pending + ' 条加菜申请待处理' : ready + ' / ' + members.length + ' 人已选好';
    detail =
      (r.balanced === false ? '自由搭配' : '均衡搭配') +
      ' · ' +
      submitted +
      ' 人已提交条件。再次点击喜欢或反对可取消。';
    if (pending) detail = owner ? '请先处理加菜申请，再生成方案。' : '等待房主审批，期间可以继续选择菜品。';
    else if (members.every((m) => m.ready))
      detail = owner ? '全员已选好，可以生成方案并开始投票。' : '已选好，等待房主发起投票。';
    else if (!owner)
      detail += r.members[user.id].ready ? ' 已完成，修改反馈后请重新确认。' : ' 选完后点“我选好了”。';
    if (owner && pending)
      button(actions, '查看申请', () => $('requestSection').scrollIntoView({ block: 'center' }), 'ghost');
    if (conflicts.length)
      detail =
        '必选菜被反对：' +
        conflicts.map((d) => d.name).join('、') +
        '。房主可在申请记录撤销必选，成员可取消自己的反对。';
    const mine = !!r.members[user.id].ready;
    roomAction(actions, mine ? '继续选择' : '我选好了', 'ready', { ready: !mine }, 'PUT', 'ghost');
    if (owner) {
      const start = button(
        actions,
        '确定并生成方案',
        async () => {
          if (
            ready < members.length &&
            !(await confirmRoom(
              '提前开始投票？',
              '还有 ' + (members.length - ready) + ' 人未选好。开始投票后，本轮将停止收集菜品反馈。',
            ))
          )
            return;
          await act('vote-rounds');
        },
        'primary',
      );
      start.dataset.roomAction = 'true';
      start.dataset.unavailable = String(!!pending || !!conflicts.length);
      addQuickDecision(actions, !!pending || !!conflicts.length);
    }
  } else {
    title = r.message ? '暂时没有满足条件的菜品' : '先说说，你想怎么吃';
    detail = r.message || '提交自己的口味、忌口和人均上限，系统会按大家的条件生成菜品候选。';
    if (owner && r.suggested_budget) {
      button(
        root,
        '预填最低预算',
        () => {
          $('openRoomSettings').click();
          $('editCost').value = (r.suggested_budget / 100).toFixed(2);
          $('editCost').focus();
        },
        'primary',
      );
    } else if (owner && r.message) {
      button(root, '调整搭配', () => $('openRoomSettings').click(), 'primary');
    } else if (owner) {
      roomAction(root, '生成候选', 'plans/generate');
      addQuickDecision(root, false);
    } else detail += r.message ? ' 可调整自己的条件，或请房主修改设置。' : ' 等待房主生成候选。';
  }
  el(copy, 'h3', title);
  el(copy, 'p', detail);
}
// 渲染单道候选菜：显示菜品信息、喜欢/反对反馈以及房主审批入口。
function renderCandidate(parent, d, r) {
  const feedback = r.feedback || {},
    my = feedback[user.id + ':' + d.id];
  const card = el(parent, 'article', '', 'plan-card dish-card' + (my ? ' selected-plan' : ''));
  card.dataset.dishId = d.id;
  const header = el(card, 'div', '', 'plan-header'),
    row = el(header, 'div', '', 'plan-title-row');
  el(row, 'h3', d.name);
  if (r.required.includes(d.id)) el(row, 'span', '必选', 'badge');
  if (my) el(row, 'span', my === 'like' ? '我喜欢' : '我反对', 'badge' + (my === 'oppose' ? ' warm' : ''));
  el(header, 'span', price(d.price), 'dish-price');
  const meta = el(header, 'div', '', 'plan-meta');
  el(meta, 'span', d.category);
  el(meta, 'span', d.taste);
  if (d.cuisine) el(meta, 'span', d.cuisine);
  el(
    card,
    'p',
    d.ingredients && d.ingredients.length ? '食材：' + d.ingredients.join('、') : '食材信息待核对',
    'dish-detail',
  );
  if (d.reason) el(card, 'p', d.reason, 'dish-detail');
  const counts = { like: 0, oppose: 0 };
  for (const [key, value] of Object.entries(feedback)) {
    const dish = Number(key.slice(key.lastIndexOf(':') + 1));
    if (dish === d.id && counts[value] != null) counts[value]++;
  }
  const footer = el(card, 'div', '', 'plan-footer');
  const bar = el(footer, 'div', '', 'feedback-row');
  for (const type of ['like', 'oppose']) {
    const selected = my === type;
    const b = roomAction(
      bar,
      (type === 'like' ? '喜欢 ' : '反对 ') + counts[type],
      'feedback',
      { dish_id: d.id, type: selected ? 'clear' : type },
      'PUT',
      selected ? 'chosen' : '',
    );
    b.dataset.feedback = type;
    b.dataset.dishId = d.id;
    b.setAttribute('aria-pressed', String(selected));
  }
  if (counts.like + counts.oppose)
    el(footer, 'span', '已有 ' + (counts.like + counts.oppose) + ' 条反馈', 'hint');
}
// 渲染投票方案卡片：展示菜品清单、合计价格、投票与房主确认按钮。
function renderPlan(parent, p, r) {
  const mine = r.votes[String(user.id)] === p.id,
    winner = r.winners.includes(p.id),
    owner = r.owner_id === user.id;
  const card = el(
    parent,
    'article',
    '',
    'plan-card' + (mine ? ' selected-plan' : '') + (winner ? ' winner-plan' : ''),
  );
  card.dataset.planId = p.id;
  const header = el(card, 'div', '', 'plan-header'),
    row = el(header, 'div', '', 'plan-title-row');
  el(row, 'h3', '方案 ' + p.id);
  if (winner) el(row, 'span', '最高票', 'badge warm');
  else if (mine) el(row, 'span', '我的选择', 'badge');
  const cost = el(header, 'span', estPrice(p.total), 'plan-cost');
  el(cost, 'small', '整桌合计');
  const meta = el(header, 'div', '', 'plan-meta');
  el(meta, 'span', p.items.length + ' 道菜');
  el(meta, 'span', p.categories.join(' · '));
  el(meta, 'span', '预估余额 ' + price(p.balance));
  const list = el(card, 'ul', '', 'plan-items');
  for (const d of p.items) {
    const li = el(list, 'li', '', 'plan-item'),
      line = el(li, 'div', '', 'dish-line');
    el(line, 'strong', d.name);
    el(line, 'span', price(d.price));
    el(li, 'p', [d.category, d.taste].filter(Boolean).join(' · '), 'dish-detail');
  }
  const footer = el(card, 'div', '', 'plan-footer'),
    count = Object.values(r.votes).filter((v) => v === p.id).length;
  if (r.phase === '投票中' || r.phase === '已确认' || r.phase === '已保存') {
    const v = el(footer, 'div', '', 'vote-meta');
    el(v, 'span', count + ' 票');
    el(v, 'span', mine ? '你投了这一套' : '每人一票');
    const bar = el(footer, 'div', '', 'vote-bar'),
      fill = el(bar, 'span');
    fill.style.width = (count / Object.keys(r.members).length) * 100 + '%';
  }
  if (r.phase === '投票中') {
    const b = roomAction(
      footer,
      mine ? '已投这套' : r.votes[String(user.id)] != null ? '改投这套' : '投给这套',
      'votes/me',
      { plan_id: p.id },
      'PUT',
      mine ? 'ghost' : 'primary',
    );
    b.dataset.votePlan = p.id;
    b.dataset.unavailable = String(mine);
    b.setAttribute('aria-pressed', String(mine));
  }
  if (owner && winner && r.phase === '已确认') roomAction(footer, '确认并保存', 'confirm', { plan_id: p.id });
  if (p.review.length) el(footer, 'p', '食材信息待线下核对：' + p.review.join('、'), 'plan-warning');
}
function renderRequests(r) {
  const requests = r.requests,
    root = reset('roomRequests');
  $('requestSection').hidden = !requests.length;
  $('requestCount').textContent =
    requests.filter((x) => x.status === '待处理').length + ' 条待处理 · 共 ' + requests.length + ' 条';
  for (const req of [...requests].reverse()) {
    const card = el(root, 'article', '', 'request-card'),
      copy = el(card, 'div');
    card.dataset.requestId = req.id;
    el(copy, 'h3', (catalog.find((d) => d.id === req.dish_id)?.name || '菜品') + ' · ' + req.status);
    el(copy, 'p', (r.members[req.member]?.name || '成员') + ' 申请' + (req.reason ? ' · ' + req.reason : ''));
    if (r.owner_id === user.id && req.status === '待处理' && r.phase === '反馈中') {
      const b = button(card, '处理申请', () => openRequestReview(req.id), 'ghost');
      b.dataset.roomAction = 'true';
    } else if (
      r.owner_id === user.id &&
      req.status === '已批准' &&
      r.phase === '反馈中' &&
      r.required.includes(req.dish_id)
    ) {
      const revoke = button(
        card,
        '撤销必选',
        async () => {
          if (await confirmRoom('撤销必选？', '该菜仍可参与普通推荐，其他成员的有效反馈会保留。'))
            await act('add-requests/' + req.id, { type: 'revoke' }, 'PUT');
        },
        'ghost',
      );
      revoke.dataset.roomAction = 'true';
    } else el(card, 'span', req.status, 'badge' + (req.status === '待处理' ? ' warm' : ' neutral'));
  }
}
function importMeal(roomId, plan) {
  const root = reset('importList');
  $('importDay').value = today();
  for (const [entry, dish] of plan.items.entries()) {
    const row = el(root, 'label', '', 'row');
    const tick = el(row, 'input');
    tick.type = 'checkbox';
    tick.value = dish.id;
    tick.dataset.entry = entry;
    tick.dataset.name = dish.name;
    tick.dataset.category = dish.category;
    el(row, 'span', dish.name);
    const grams = el(row, 'input');
    grams.type = 'number';
    grams.placeholder = '克';
    grams.disabled = true;
    grams.setAttribute('aria-label', dish.name + '份量');
    tick.onchange = () => {
      grams.disabled = !tick.checked;
      if (tick.checked) grams.focus();
    };
  }
  root.dataset.batch = 'room-' + (room?.archive_key || roomId) + '-' + plan.round_id;
  $('importDlg').showModal();
}
click('importSave', async () => {
  const root = $('importList'),
    day = val('importDay');
  const selected = [...root.querySelectorAll('input:checked')].map((x) => ({
    ...(Number(x.value) > 0
      ? { dish_id: Number(x.value) }
      : { dish_name: x.dataset.name, category: x.dataset.category }),
    record_date: day,
    portion: Number(x.parentNode.querySelector('[type=number]').value),
    entry: x.dataset.entry,
  }));
  if (!selected.length || !day) throw Error('请选择实际吃过的菜品和日期');
  if (selected.some((r) => !(r.portion > 0 && r.portion <= 10000)))
    throw Error('请为每道已选菜填写有效份量（克）');
  let existing = 0;
  for (const meal of selected) {
    const { entry, ...payload } = meal;
    const saved = await api('records', payload, 'POST', {
      'Idempotency-Key': root.dataset.batch + '-' + entry,
    });
    if (saved.record_date !== day || saved.portion !== meal.portion) existing++;
  }
  $('importDlg').close();
  $('day').value = day;
  note(existing ? '已导入过的菜品保留原记录，请在健康管理中修改。' : '已记入饮食，可在健康管理中查看');
  await health(1);
});
function renderHistory(r) {
  const root = reset('roomHistory');
  $('historySection').hidden = !r.history.length;
  for (const p of [...r.history].reverse()) {
    const card = el(root, 'article', '', 'history-card');
    el(
      card,
      'h3',
      '第 ' + p.round_id + ' 轮 · ' + (p.quick ? '快速决定' : '方案 ' + p.id) + '　' + estPrice(p.total),
    );
    el(card, 'p', p.items.length + ' 道菜 · ' + p.categories.join(' · '));
    const list = el(card, 'div', '', 'history-items');
    for (const d of p.items) {
      const line = el(list, 'div', '', 'dish-line');
      el(line, 'span', d.name + (p.table ? ' · ' + d.quantity + ' ' + (d.unit || '份') : ''));
      el(line, 'span', p.table ? '小计 ' + price(d.price) : price(d.price));
    }
    button(card, '记入饮食', () => importMeal(r.id, p), 'primary');
    if (p.review.length) el(card, 'p', '食材待核对：' + p.review.join('、'), 'plan-warning');
  }
}
// 根据服务端房间快照渲染整个多人选餐界面。
function render(r) {
  if (!room || r.id !== room.id || r.snapshot_version < room.snapshot_version) return;
  const previous = room,
    force = roomFormRoom !== r.id;
  room = r;
  const mine = r.members[String(user.id)],
    old = previous?.members[String(user.id)];
  if (!mine) return;
  for (const [id, value, before] of [
    ['rtaste', (mine.taste || []).join(','), (old?.taste || []).join(',')],
    [
      'ravoid',
      (mine.extra_avoid ?? mine.avoid ?? []).join(','),
      (old?.extra_avoid ?? old?.avoid ?? []).join(','),
    ],
    ['limit', mine.cap == null ? '' : mine.cap / 100, old?.cap == null ? '' : old.cap / 100],
  ])
    if (force || value !== before) $(id).value = value;
  roomFormRoom = r.id;
  const owner = r.owner_id === user.id,
    saved = r.phase === '已保存';
  $('roomRole').textContent = owner ? '我是房主' : '我是成员';
  $('activeRoomName').textContent = r.name;
  $('roomSubtitle').textContent = '邀请码 ' + r.invite_code + ' · ' + r.phase;
  $('openRoomSettings').hidden = !owner || saved;
  $('regenerateRoom').hidden =
    !owner ||
    saved ||
    ['投票中', '已确认'].includes(r.phase) ||
    !((r.candidates || []).length || r.plans.length);
  $('myConditionState').textContent = mine.submitted ? '已提交' : '待填写';
  $('myConditionState').className = 'badge' + (mine.submitted ? '' : ' warm');
  $('conditionHelp').textContent = saved
    ? '本轮已保存。'
    : r.phase === '投票中' || r.phase === '已确认'
      ? '修改条件会重新生成候选菜品。'
      : '';
  const personal = (mine.avoid || []).filter((x) => !(mine.extra_avoid || []).includes(x));
  if (personal.length) $('conditionHelp').textContent += '已避开 ' + personal.join('、') + '。';
  $('submit').textContent = mine.submitted ? '更新条件并重算' : '提交并重算';
  const facts = reset('roomFacts');
  for (const [name, value, compact] of [
    ['整桌预算', price(r.budget)],
    ['实际上限', price(r.limit)],
    ['当前人数', Object.keys(r.members).length + ' / ' + r.max_members],
    ['每套菜品', r.count + ' 道'],
  ]) {
    const cell = el(facts, 'div');
    el(cell, 'dt', name);
    el(cell, 'dd', value, compact ? 'compact' : '');
  }
  roomMembers(r);
  const steps = reset('roomSteps'),
    index = phaseIndex(r.phase);
  const submitted = Object.values(r.members).filter((m) => m.submitted).length,
    total = Object.keys(r.members).length;
  ['提交条件', '菜品反馈', '方案投票', '保存清单'].forEach((label, i) => {
    const complete = i < index && (i !== 0 || submitted === total),
      li = el(steps, 'li', '', complete ? 'complete' : i === index ? 'current' : '');
    if (i === index) li.setAttribute('aria-current', 'step');
    el(li, 'span', complete ? '✓' : String(i + 1), 'step-number');
    el(li, 'span', i === 0 && submitted < total ? label + ' ' + submitted + '/' + total : label);
  });
  renderRoomNext(r);
  const feedbackMode = r.phase === '反馈中';
  const indexLinks = reset('planIndex');
  if (!feedbackMode && r.plans.length > 1) {
    for (const plan of r.plans) {
      const count = Object.values(r.votes).filter((id) => id === plan.id).length;
      const item = button(indexLinks, '方案 ' + plan.id, () => {
        const node = [...$('room').children].find((x) => x.dataset.planId === String(plan.id));
        if (node) {
          node.tabIndex = -1;
          node.focus({ preventScroll: true });
          node.scrollIntoView({ block: 'start' });
        }
      });
      el(item, 'span', price(plan.total) + ' · ' + count + ' 票');
      item.setAttribute('aria-pressed', String(r.votes[user.id] === plan.id));
    }
  }
  $('candidateTools').hidden = !feedbackMode;
  $('roomFreeMode').hidden = !owner || !feedbackMode || r.balanced === false;
  $('plansHeading').textContent = feedbackMode
    ? '菜品候选'
    : saved
      ? '本轮已完成'
      : r.phase === '已确认'
        ? '请选择最高票方案'
        : '本轮候选方案';
  $('plansMeta').textContent = r.plans.length + ' 套可行方案';
  const plans = reset('room');
  plans.classList.toggle('feedback', feedbackMode);
  if (feedbackMode) {
    const all = r.candidates || [],
      select = $('candidateCategory');
    if (candidateRoom !== r.id || candidateVersion !== r.plan_version) {
      candidateRoom = r.id;
      candidateVersion = r.plan_version;
      candidatePage = 0;
      choiceFilter = 'all';
      candidateOrder = null;
      $('candidateSearch').value = '';
      select.replaceChildren(new Option('全部类别', ''));
      for (const c of new Set(all.map((d) => d.category))) select.add(new Option(c, c));
    }
    const mine = (d) => r.feedback[user.id + ':' + d.id],
      filters = reset('choiceFilters');
    for (const [key, label] of [
      ['all', '全部'],
      ['like', '我喜欢'],
      ['oppose', '我反对'],
    ]) {
      const count = all.filter((d) => key === 'all' || mine(d) === key).length;
      const b = button(
        filters,
        label + ' ' + count,
        () => {
          choiceFilter = key;
          candidatePage = 0;
          render(room);
        },
        'ghost',
      );
      b.setAttribute('aria-pressed', String(choiceFilter === key));
      b.dataset.filter = key;
    }
    const query = val('candidateSearch').toLowerCase();
    const list = all.filter(
      (d) =>
        (!select.value || d.category === select.value) &&
        (choiceFilter === 'all' || mine(d) === choiceFilter) &&
        (!query || [d.name, d.cuisine, ...(d.ingredients || [])].join(' ').toLowerCase().includes(query)),
    );
    if (candidateOrder) {
      const order = new Map(candidateOrder.map((id, i) => [id, i]));
      list.sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    const pages = Math.max(1, Math.ceil(list.length / 6));
    candidatePage = Math.min(candidatePage, pages - 1);
    const visibleCandidates = list.slice(candidatePage * 6, candidatePage * 6 + 6);
    $('plansMeta').textContent =
      '菜库 ' +
      catalog.length +
      ' 道 · 符合条件 ' +
      all.length +
      ' 道' +
      (list.length !== all.length ? ' · 筛选 ' + list.length + ' 道' : '');
    $('candidatePage').textContent = candidatePage + 1 + ' / ' + pages;
    $('previousCandidates').dataset.edge = String(candidatePage === 0);
    $('shufflePlans').dataset.edge = String(candidatePage === pages - 1);
    if (!visibleCandidates.length) el(plans, 'p', '当前筛选下暂无菜品，可切换到全部类别和全部反馈。', 'hint');
    else for (const d of visibleCandidates) renderCandidate(plans, d, r);
  } else if (!r.plans.length) {
    const empty = el(plans, 'div', '', 'empty-room');
    el(empty, 'h3', '等大家说说想吃什么');
    el(empty, 'p', r.message || '提交本次条件，或由房主生成第一轮候选。');
  } else for (const p of r.plans) renderPlan(plans, p, r);
  if (plans.querySelector('article')) $('plansMeta').textContent += ' · 价格仅供参考';
  renderRequests(r);
  renderHistory(r);
  roomAvailability();
}

// 菜名与价格取自菜库。点插画切换，点标价查看当前菜品。
const mealGallery = (() => {
  const art = [
    ['番茄鸡蛋面', 'tomato-noodles', '再忙，也给自己留一碗面的时间。'],
    ['小笼包', 'xiaolongbao', '小笼包刚出笼，慢一点，别烫着。'],
    ['玛格丽特披萨', 'margherita', '披萨趁热吃，边边也酥脆。'],
  ];
  const food = $('food'),
    pause = $('pause'),
    label = $('priceNote');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let slides = [],
    index = 0,
    timeout,
    paused = motion.matches,
    start = null,
    dragged = false;
  function schedule() {
    clearTimeout(timeout);
    pause.textContent = paused ? '继续轮播' : '暂停轮播';
    if (
      slides.length > 1 &&
      !paused &&
      !document.hidden &&
      start === null &&
      !$('personal').hidden &&
      !$('intro').hidden &&
      !document.querySelector('dialog[open]') &&
      !label.matches(':focus,:hover')
    ) {
      timeout = setTimeout(() => show(index + 1), 3000);
    }
  }
  function show(next) {
    if (!slides.length) return;
    index = (next + slides.length) % slides.length;
    const { dish, line } = slides[index];
    slides.forEach(({ image }, n) => image.classList.toggle('on', n === index));
    $('caption').textContent = dish.name + '　¥' + dish.price / 100;
    label.setAttribute('aria-label', '查看' + dish.name + '详情，' + refPrice(dish.price));
    food.setAttribute('aria-label', dish.name + (slides.length > 1 ? '，点击换下一道' : ''));
    $('intro').querySelector('p').textContent = line;
    schedule();
  }
  function loadSlides() {
    clearTimeout(timeout);
    slides = [];
    for (const [name, file, line] of art) {
      const dish = catalog.find((d) => d.name === name);
      if (!dish) continue;
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.src = '/ui/' + file + '.png';
      slides.push({ dish, image, line });
    }
    food.replaceChildren(...slides.map((s) => s.image));
    $('gallery').hidden = !slides.length;
    pause.hidden = food.disabled = slides.length < 2;
    label.disabled = !slides.length;
    show(0);
  }
  label.onclick = () => {
    const d = slides[index].dish;
    showResults(d.name, [d]);
  };
  pause.onclick = () => {
    paused = !paused;
    schedule();
  };
  food.onclick = (e) => {
    if (!dragged || !e.detail) show(index + 1);
    dragged = false;
  };
  food.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    start = e.clientX;
    dragged = false;
    food.setPointerCapture(e.pointerId);
    clearTimeout(timeout);
  };
  food.onpointerup = (e) => {
    if (!e.isPrimary || start === null) return;
    const dx = e.clientX - start;
    start = null;
    if (Math.abs(dx) > 42) {
      dragged = true;
      show(index - Math.sign(dx));
    } else schedule();
  };
  food.onpointercancel = () => {
    start = null;
    schedule();
  };
  food.onkeydown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      show(index + (e.key === 'ArrowRight' ? 1 : -1));
    }
  };
  motion.addEventListener('change', (e) => {
    paused = e.matches;
    schedule();
  });
  document.addEventListener('visibilitychange', schedule);
  for (const event of ['focus', 'blur', 'pointerenter', 'pointerleave'])
    label.addEventListener(event, schedule);
  const observer = new MutationObserver(schedule);
  for (const node of [$('personal'), $('intro'), ...document.querySelectorAll('dialog')])
    observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'open'] });
  return loadSlides;
})();

// ---------- 启动 ----------
// 应用启动入口：加载菜品菜单、恢复登录状态，并进入首页。
async function load() {
  catalog = await api('dishes');
  reset('catalog');
  for (const d of catalog) el($('catalog'), 'option').value = d.name;
  for (const field of prefFields) renderPrefOptions(field);
  $('menuTaste').length = 1;
  for (const taste of new Set(catalog.map((d) => d.taste))) $('menuTaste').add(new Option(taste, taste));
  $('category').length = 1;
  for (const category of new Set(catalog.map((d) => d.category)))
    $('category').add(new Option(category, category));
  if ($('menuDlg').open) renderMenu();
  quickMenu();
  mealGallery();
  const sel = reset('reqDish');
  catalog.forEach((d) => sel.add(new Option(d.name, d.id)));
  if (user) {
    el(reset('today'), 'small', '正在读取今日记录…');
    $('account').textContent = (user.nickname || user.username) + ' · 我的';
    if (!$('day').value) $('day').value = today();
    await health();
  } else {
    $('day').value = today();
    await todayCard();
  }
  if (user && sessionStorage.room) {
    try {
      enter(await api('rooms/' + sessionStorage.room + '/snapshot'));
    } catch (e) {
      sessionStorage.removeItem('room');
    }
  }
}

// ---------- 个人餐单、精简注册流程与日常饮食记录 ----------
// 个人餐单是待点清单快照，只有调用 consume 接口才会转换成实际饮食记录。
let mealCandidates = [],
  selectedPersonalMeal = null;
// 打开个人组合餐单弹窗：按预算与人数组合菜品并保存为待吃餐单。
function openPersonalCombo(id) {
  if (!requireLogin()) return;
  $('pin').length = 1;
  for (const d of stars) $('pin').add(new Option(d.name + ' · ' + price(d.price), d.id));
  $('pin').value = id ? String(id) : '';
  reset('sets');
  $('comboDlg').showModal();
  $('comboDlg').scrollTop = 0;
}
function comboSpec() {
  const spec = {
    people: num('people'),
    count: num('count'),
    budget: num('total'),
    avoid: tags('comboAvoid'),
    required: val('pin') ? [num('pin')] : [],
  };
  if (![spec.people, spec.count].every((n) => Number.isInteger(n) && n >= 1 && n <= 8))
    throw Error('人数和菜品数须为 1–8 的整数');
  if (!(spec.budget > 0) || !$('total').checkValidity()) throw Error('请填写有效预算，最多两位小数');
  return spec;
}
$('comboFields').oninput = () => reset('sets');
click('generate', async () => {
  const spec = comboSpec(),
    root = reset('sets');
  el(root, 'p', '正在搭配…');
  try {
    const r = await api('meal-plans', spec);
    root.replaceChildren();
    mealCandidates = r.candidates;
    if (r.message) el(root, 'p', r.message);
    for (const p of r.plans.slice(0, 3)) {
      const card = el(root, 'article', '', 'personal-plan');
      drawPersonalPlan(card, {
        spec,
        entries: p.items.map((d) => ({
          dish_id: d.id,
          name: d.name,
          price: d.price,
          quantity: 1,
          locked: spec.required.includes(d.id),
        })),
        key: newKey(),
        number: p.id,
      });
    }
  } catch (e) {
    root.replaceChildren();
    el(root, 'p', '搭配失败，可调整条件后重试。');
    throw e;
  }
});
// 渲染个人组合餐单的方案卡片与菜品替换、加入餐单操作。
function drawPersonalPlan(card, state) {
  card.replaceChildren();
  const { spec, entries } = state,
    total = entries.reduce((n, e) => n + e.price * e.quantity, 0);
  el(card, 'h3', '方案 ' + state.number);
  el(card, 'p', spec.people + ' 人 · ' + entries.length + ' 道 · 参考 ' + price(total), 'totals');
  el(card, 'small', '预算 ' + price(spec.budget * 100) + ' · 余额 ' + price(spec.budget * 100 - total));
  const list = el(card, 'ul', '', 'personal-order-list');
  for (const e of entries)
    el(
      list,
      'li',
      e.name + ' × ' + e.quantity + ' · ' + price(e.price * e.quantity) + (e.locked ? ' · 已锁定' : ''),
    );
  button(
    card,
    '就吃这份',
    async () => {
      const saved = await api('personal-meals', {
        ...spec,
        entries: entries.map((e) => ({ dish_id: e.dish_id, quantity: e.quantity, locked: e.locked })),
        request_id: state.key,
      });
      $('comboDlg').close();
      await openPersonalMeal(saved.id);
      note('已保存到我的餐单，尚未计入饮食');
    },
    'primary wide',
  );
  button(
    card,
    '换一套',
    async () => {
      const r = await api('personal-meals/refill', {
        ...spec,
        entries: state.entries.map((e) => ({ dish_id: e.dish_id, quantity: e.quantity, locked: e.locked })),
      });
      state.entries = r.entries;
      state.key = newKey();
      drawPersonalPlan(card, state);
    },
    'ghost wide',
  );
  const tools = el(card, 'details');
  el(tools, 'summary', '调整菜品、数量与锁定');
  const rows = el(tools, 'div');
  const apply = () => {
    state.key = newKey();
    drawPersonalPlan(card, state);
    card.querySelector('details').open = true;
  };
  for (const e of entries) {
    const row = el(rows, 'div', '', 'personal-edit-row');
    el(row, 'b', e.name);
    const label = el(row, 'label', '数量');
    const qty = el(label, 'input');
    qty.type = 'number';
    qty.min = 1;
    qty.max = 20;
    qty.value = e.quantity;
    qty.setAttribute('aria-label', e.name + '数量');
    qty.onchange = run(() => {
      const v = Number(qty.value);
      if (!Number.isInteger(v) || v < 1 || v > 20) {
        qty.value = e.quantity;
        throw Error('数量须为 1–20 的整数');
      }
      if (total + (v - e.quantity) * e.price > spec.budget * 100) {
        qty.value = e.quantity;
        throw Error('超出预算，请先调高预算或换菜');
      }
      e.quantity = v;
      apply();
    });
    const lock = button(
      row,
      e.locked ? '解锁' : '锁定',
      () => {
        e.locked = !e.locked;
        apply();
      },
      'ghost',
    );
    lock.setAttribute('aria-pressed', String(e.locked));
    if (!e.locked) {
      button(
        row,
        '换菜',
        () => {
          const picker = el(row, 'div', '', 'personal-picker');
          const opts = mealCandidates.filter(
            (d) =>
              !entries.some((x) => x.dish_id === d.id) &&
              total - e.price * e.quantity + d.price * e.quantity <= spec.budget * 100,
          );
          if (!opts.length) {
            picker.textContent = '当前预算下没有其他可换菜品';
            return;
          }
          const select = el(picker, 'select');
          select.setAttribute('aria-label', '替换' + e.name);
          for (const d of opts) select.add(new Option(d.name + ' · ' + price(d.price), d.id));
          button(
            picker,
            '确认替换',
            () => {
              const d = opts.find((d) => d.id === Number(select.value));
              Object.assign(e, { dish_id: d.id, name: d.name, price: d.price });
              apply();
            },
            'ghost',
          );
        },
        'ghost',
      );
      if (entries.length > 1)
        button(
          row,
          '移除',
          () => {
            state.entries = entries.filter((x) => x !== e);
            apply();
          },
          'ghost',
        );
    }
  }
  button(
    tools,
    '保留锁定菜，补齐',
    async () => {
      const r = await api('personal-meals/refill', {
        ...spec,
        entries: state.entries.map((e) => ({ dish_id: e.dish_id, quantity: e.quantity, locked: e.locked })),
      });
      state.entries = r.entries;
      state.key = newKey();
      drawPersonalPlan(card, state);
    },
    'ghost wide',
  );
}
// 加载并展示“我的餐单”列表。
async function openMyMeals() {
  if (!requireLogin()) return;
  const dlg = $('myMealsDlg');
  dlg.showModal();
  const root = reset('myMealsList');
  el(root, 'p', '正在读取…');
  try {
    const rows = await api('personal-meals');
    root.replaceChildren();
    if (!rows.length) el(root, 'p', '还没有餐单，搭配一餐后点“就吃这份”即可保存。');
    for (const r of rows) {
      const card = el(root, 'article', '', 'personal-plan');
      el(card, 'b', r.entries.map((e) => e.name).join('、'));
      el(card, 'p', new Date(r.created_at * 1000).toLocaleDateString('zh-CN') + ' · ' + price(r.total));
      button(card, '查看餐单', () => openPersonalMeal(r.id), 'primary');
    }
  } catch (e) {
    root.replaceChildren();
    button(root, '读取失败，重试', openMyMeals);
    throw e;
  }
}
click('myMeals', openMyMeals);
// 打开单份个人餐单的详情与编辑弹窗。
async function openPersonalMeal(id) {
  const r = await api('personal-meals/' + id);
  selectedPersonalMeal = r;
  const dlg = $('personalMealDlg'),
    root = reset('personalMealDetail');
  el(root, 'p', r.people + ' 人 · 参考合计 ' + price(r.total));
  const text =
    r.entries
      .map((e) => e.name + ' × ' + e.quantity + ' ' + e.unit + '（' + price(e.price * e.quantity) + '）')
      .join('\n') +
    '\n参考合计 ' +
    price(r.total) +
    '，实际以商家为准。';
  const list = el(root, 'textarea');
  list.readOnly = true;
  list.rows = Math.min(10, r.entries.length + 2);
  list.value = text;
  list.setAttribute('aria-label', '点单清单');
  button(
    root,
    '复制点单清单',
    async () => {
      try {
        await navigator.clipboard.writeText(text);
        note('已复制');
      } catch (e) {
        list.focus();
        list.select();
        note('请长按或按 Ctrl+C 复制清单');
      }
    },
    'ghost',
  );
  const pending = r.entries.filter((e) => !r.consumed[String(e.dish_id)]);
  if (pending.length) button(root, '吃完了，记饮食', () => openPersonalConsume(r), 'primary wide');
  else el(root, 'p', '本餐已全部记入饮食，可在健康管理修改克重或删除记录。');
  if (pending.length && Object.keys(r.consumed).length)
    el(root, 'small', '已有 ' + Object.keys(r.consumed).length + ' 道记入饮食，不会重复计入。');
  const more = el(root, 'details');
  el(more, 'summary', '更多操作');
  button(
    more,
    '删除餐单',
    async () => {
      if (!(await confirmPersonal('删除这份餐单？', '已记入的饮食记录会保留。'))) return;
      await api('personal-meals/' + id, null, 'DELETE');
      dlg.close();
      if ($('myMealsDlg').open) await openMyMeals();
      note('餐单已删除');
    },
    'ghost',
  );
  dlg.showModal();
}
// 打开“记入实际饮食”弹窗，将待吃餐单按实际食用数量转换为饮食记录。
function openPersonalConsume(r) {
  selectedPersonalMeal = r;
  $('personalConsumeDate').value = today();
  const root = reset('personalConsumeList');
  for (const e of r.entries) {
    const row = el(root, 'div', '', 'personal-consume-row');
    row.dataset.dishId = e.dish_id;
    const label = el(row, 'label');
    const box = el(label, 'input');
    box.type = 'checkbox';
    el(label, 'span', e.name);
    const grams = el(row, 'input');
    grams.type = 'number';
    grams.min = 1;
    grams.max = 10000;
    grams.placeholder = '实际吃了多少克';
    grams.setAttribute('aria-label', e.name + '食用克数');
    grams.disabled = true;
    const imported = r.consumed[String(e.dish_id)];
    if (imported) {
      box.disabled = true;
      grams.placeholder = '已记入 ' + imported.grams + ' 克';
    } else
      box.onchange = () => {
        grams.disabled = !box.checked;
        if (box.checked) grams.focus();
      };
  }
  $('personalConsumeDlg').showModal();
}
click('personalConsumeSave', async () => {
  const entries = [...$('personalConsumeList').children]
    .filter((r) => r.querySelector('[type=checkbox]').checked)
    .map((r) => ({
      dish_id: Number(r.dataset.dishId),
      grams: Number(r.querySelector('[type=number]').value),
    }));
  if (!entries.length) throw Error('请勾选实际吃过的菜');
  if (entries.some((e) => !Number.isFinite(e.grams) || e.grams <= 0 || e.grams > 10000))
    throw Error('请填写每道菜实际食用的克数（1–10000）');
  if (!val('personalConsumeDate')) throw Error('请选择食用日期');
  await api('personal-meals/' + selectedPersonalMeal.id + '/consume', {
    record_date: val('personalConsumeDate'),
    entries,
  });
  closeDialogs();
  page('health');
  note('已记入实际饮食，重复点击不会再次计入');
});

// 注册拆成两步：密保问题必须填写，且支持中文输入。
let registrationStep = 0,
  recentNutrition = null;
const baseRegistration = registration;
registration = function (open) {
  baseRegistration(open);
  registrationStep = open ? 1 : 0;
  paintRegistration();
};
// 根据注册步骤刷新表单显示：第一步填写账号信息，第二步设置密保问题。
function paintRegistration() {
  const create = registrationStep > 0,
    security = registrationStep === 2;
  $('registerStep').hidden = !create;
  $('registerStep').textContent =
    '第 ' + registrationStep + ' / 2 步 · ' + (security ? '设置找回方式' : '设置登录信息');
  $('registerAccount').hidden = security;
  $('registerRecovery').hidden = !security;
  for (const id of ['name', 'pass']) {
    const input = $(id);
    (input.closest('.password-field') || input).hidden = security;
  }
  $('finishRegister').textContent = security ? '创建账号并登录' : '下一步：设置密保';
  $('login').textContent = security ? '上一步' : create ? '返回登录' : '登录';
  $('forgot').hidden = create;
  $('authIntro').textContent = security
    ? '密保必填，答案支持中文，请选择自己能记住、别人不易猜到的答案。'
    : create
      ? '先设置账号和密码，再设置密保。身体资料可以之后在“我的”填写。'
      : '登录后可保存口味、加入聚餐和记录饮食。';
}
click('register', () => registration(true));
click('login', () => {
  if (registrationStep === 2) {
    registrationStep = 1;
    paintRegistration();
  } else if (registrationStep) registration(false);
  else return signIn(false);
});
click('finishRegister', async () => {
  $('authMsg').textContent = '';
  if (registrationStep === 1) {
    const name = val('name'),
      pass = $('pass').value;
    if (!/^[\p{L}\p{N}_.-]{1,48}$/u.test(name)) {
      $('name').focus();
      throw Error('用户名限 1–48 位中文、字母、数字或 _ . -');
    }
    if (pass.length < 6 || pass.length > 128) {
      $('pass').focus();
      throw Error('密码须为 6–128 位');
    }
    if (pass !== $('confirmPass').value) {
      $('confirmPass').focus();
      throw Error('两次密码不一致');
    }
    registrationStep = 2;
    paintRegistration();
    $('question').focus();
    return;
  }
  if (!val('question') || !val('answer')) throw Error('密保问题和答案为必填，支持中文');
  try {
    await signIn(true);
    note('注册成功，已自动登录。身体资料可稍后填写。');
  } catch (e) {
    if (e.status === 409) {
      registrationStep = 1;
      paintRegistration();
      $('name').focus();
    }
    throw e;
  }
});
$('auth').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
    e.preventDefault();
    $(registrationStep ? 'finishRegister' : 'login').click();
  }
});

// 日常记录：展示最近吃过的食物、常用克数预设以及继续录入入口。
const quick = el($('tab-text'), 'div', '', 'quick-records');
quick.id = 'quickRecords';
$('tab-text').prepend(quick);
const portions = el($('tab-text'), 'div', '', 'portion-presets');
el(portions, 'small', '份量参考（按实际调整）：');
for (const grams of [50, 100, 150, 200])
  button(
    portions,
    grams + ' 克',
    () => {
      $('grams').value = grams;
      updateRecordEstimate();
    },
    'ghost',
  );
el(portions, 'small', '100 克约为二两；菜品重量不同，请尽量称量。');
$('record').parentElement.before(portions);
const another = button(
  $('record').parentElement,
  '保存并再记一笔',
  async () => {
    window.recordAnother = true;
    try {
      await $('record').onclick();
    } finally {
      window.recordAnother = false;
    }
  },
  'ghost',
);
another.id = 'recordAndNext';
const originalOpenRecord = openRecordDlg;
openRecordDlg = function (rec) {
  recentNutrition = null;
  originalOpenRecord(rec);
  another.hidden = !!rec;
  updateRecordEstimate();
};
// 加载最近吃过的食物，作为饮食记录弹窗中的快捷选项。
async function loadQuickRecords() {
  const root = reset('quickRecords');
  if (editId) return;
  const owner = user?.id;
  try {
    const records = await api('records');
    if (!user || user.id !== owner || editId) return;
    const seen = new Set(),
      recent = records
        .filter((r) => {
          const k = r.dish_id || r.dish_name;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, 6);
    if (!recent.length) return;
    el(root, 'small', '最近吃过（点菜名带入，可修改份量）：');
    for (const r of recent)
      button(
        root,
        r.dish_name,
        () => {
          $('meal').value = r.dish_name;
          $('rcategory').value = r.category;
          $('grams').value = r.portion;
          matchedDish = catalog.find((d) => d.id === r.dish_id) || null;
          editingCustom = false;
          recentNutrition = r.custom_nutrition ? { name: r.dish_name, nutrition: r.custom_nutrition } : null;
          $('meal').oninput();
          updateRecordEstimate();
          $('grams').focus();
        },
        'ghost',
      );
  } catch (e) {
    el(root, 'small', '最近记录暂时无法读取，可直接填写。');
  }
}

// 复用最近的包装食品记录时，保留其营养成分表数据。
const baseMealInput = $('meal').oninput;
$('meal').oninput = () => {
  if (recentNutrition?.name !== val('meal')) recentNutrition = null;
  baseMealInput();
  if (recentNutrition)
    $('matchHint').textContent = '沿用这项食品上次核对的每 100 克营养值，请确认包装配方没有变化。';
  updateRecordEstimate();
};
const estimate = el($('tab-text'), 'p', '', 'hint');
estimate.id = 'recordEstimate';
$('record').parentElement.before(estimate);
function updateRecordEstimate() {
  if (!$('recordEstimate')) return;
  const d = matchedDish || catalog.find((d) => d.name === val('meal')),
    basis = d?.nutrition || recentNutrition?.nutrition,
    grams = num('grams');
  $('recordEstimate').textContent =
    grams > 0 && basis?.energy_kcal != null
      ? '这笔约 ' + Math.round((basis.energy_kcal * grams) / 100) + ' kcal'
      : '';
}
$('grams').addEventListener('input', updateRecordEstimate);
for (const [id, label] of [
  ['meal', '菜名'],
  ['rcategory', '菜品类别'],
  ['grams', '实际食用克数'],
])
  $(id).setAttribute('aria-label', label);
$('auth').addEventListener('close', () => {
  for (const wrap of $('auth').querySelectorAll('.password-field')) {
    wrap.querySelector('input').type = 'password';
    const b = wrap.querySelector('button');
    b.title = '显示密码';
    b.setAttribute('aria-label', '显示密码');
    b.setAttribute('aria-pressed', 'false');
  }
});

// 显示个人操作确认弹窗，返回用户是否点击确认。
async function confirmPersonal(title, text) {
  const dlg = $('decision');
  $('decisionTitle').textContent = title;
  $('decisionText').textContent = text;
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise((resolve) => dlg.addEventListener('close', resolve, { once: true }));
  return dlg.returnValue === 'ok';
}
