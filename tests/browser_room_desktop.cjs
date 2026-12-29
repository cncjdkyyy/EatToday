if (process.env.EATTODAY_TEST_SCENARIO === 'room-choices') {
  const { chromium } = require('playwright');
  const assert = require('node:assert/strict');
  const fs = require('fs');
  const out = process.env.EATTODAY_TEST_OUTPUT || '.local/test-output';
  fs.mkdirSync(out, { recursive: true });
  (async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const errors = [],
      checks = [];
    let a, b;
    try {
      async function userPage(label, width) {
        const p = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
        p.setDefaultTimeout(12000);
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(process.env.EATTODAY_TEST_URL || 'http://127.0.0.1:18765');
        await p.waitForFunction(() => catalog.length === 312);
        await p.evaluate(async (label) => {
          user = await api('auth/register', {
            username: label + Date.now(),
            password: 'testonly123',
            question: '城市',
            answer: '上海',
          });
          sessionStorage.setItem('user', JSON.stringify(user));
          await load();
          page('group');
        }, label);
        return p;
      }
      async function synced(p) {
        await p.waitForFunction(() => roomOnline && !roomBusy && ws?.readyState === 1);
      }
      async function version(p, v) {
        await p.waitForFunction((v) => room.snapshot_version >= v, v);
        await synced(p);
      }
      a = await userPage('房主试用', 1440);
      b = await userPage('成员试用', 390);
      assert.equal(await a.inputValue('#mode'), 'free');
      await a.fill('#roomName', '多人选餐体验');
      await a.click('#create');
      await synced(a);
      const code = await a.evaluate(() => room.invite_code);
      await b.fill('#code', code);
      await b.click('#join');
      await synced(b);
      await a.waitForFunction(() => Object.keys(room.members).length === 2);
      await synced(a);
      assert.equal(await a.evaluate(() => room.candidates.length), 312);
      assert.equal(await b.evaluate(() => room.candidates.length), 312);
      checks.push('new-room-free-mode-all-312-candidates');
      await a.fill('#ravoid', '花生');
      await a.click('#submit');
      await synced(a);
      await version(b, await a.evaluate(() => room.snapshot_version));
      await b.fill('#ravoid', '虾');
      await b.click('#submit');
      await synced(b);
      await version(a, await b.evaluate(() => room.snapshot_version));
      assert.ok((await a.textContent('#plansMeta')).includes('菜库 312 道'));
      assert.ok(
        await a.evaluate(() =>
          room.candidates.every((d) => !d.ingredients.includes('虾') && !d.ingredients.includes('花生')),
        ),
      );
      await a.fill('#candidateSearch', '披萨');
      await a.waitForSelector('#room .dish-card');
      assert.ok((await a.textContent('#room')).includes('披萨'));
      await a.fill('#candidateSearch', '');
      const before = await a
        .locator('#room .dish-card')
        .evaluateAll((cards) => cards.map((c) => c.dataset.dishId).join(','));
      await a.click('#mixCandidates');
      const after = await a
        .locator('#room .dish-card')
        .evaluateAll((cards) => cards.map((c) => c.dataset.dishId).join(','));
      assert.notEqual(after, before);
      checks.push('bans-catalogue-search-and-candidate-shuffle');
      assert.equal(await b.locator('[data-quick-decision]').count(), 0);
      await a.locator('[data-quick-decision]').click();
      await a.waitForSelector('#quickRoomDlg[open]');
      assert.equal(await a.evaluate(() => room.history.length), 0);
      await a.locator('#quickRoomDlg [data-close]').click();
      assert.equal(await a.evaluate(() => room.history.length), 0);
      checks.push('quick-preview-cancel-does-not-save');
      await a.evaluate(async () => act('ready', { ready: true }, 'PUT'));
      await version(b, await a.evaluate(() => room.snapshot_version));
      await b.evaluate(async () => act('ready', { ready: true }, 'PUT'));
      await version(a, await b.evaluate(() => room.snapshot_version));
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.waitForFunction(() => room.phase === '投票中');
      await b.waitForFunction(() => room.phase === '投票中');
      await synced(a);
      await synced(b);
      assert.equal(await b.locator('[data-ballot-refresh]').count(), 0);
      assert.ok(await a.locator('[data-ballot-refresh]').isVisible());
      assert.ok(!(await a.locator('#regenerateRoom').isVisible()));
      await b.locator('[data-vote-plan]').first().click();
      await b.waitForFunction(() => Object.keys(room.votes).length === 1);
      await version(a, await b.evaluate(() => room.snapshot_version));
      const old = await a.evaluate(() => ({
        round: room.round_id,
        sets: room.plans.map((p) =>
          p.items
            .map((d) => d.id)
            .sort((a, b) => a - b)
            .join(','),
        ),
      }));
      await a.locator('[data-ballot-refresh]').click();
      await a.waitForSelector('#decision[open]');
      assert.ok((await a.textContent('#decisionText')).includes('1 张投票'));
      await a.click('#decision button[value=cancel]');
      assert.equal(await a.evaluate(() => Object.keys(room.votes).length), 1);
      await a.locator('[data-ballot-refresh]').click();
      await a.click('#decisionOK');
      await a.waitForFunction((v) => room.round_id > v, old.round);
      await b.waitForFunction((v) => room.round_id > v, old.round);
      assert.equal(await b.evaluate(() => Object.keys(room.votes).length), 0);
      assert.ok(
        await a.evaluate(
          (old) =>
            room.plans.every(
              (p) =>
                !old.includes(
                  p.items
                    .map((d) => d.id)
                    .sort((a, b) => a - b)
                    .join(','),
                ),
            ),
          old.sets,
        ),
      );
      checks.push('owner-ballot-refresh-replaces-shared-plans-and-clears-votes');
      for (const width of [1440, 768, 390, 320]) {
        await a.setViewportSize({ width, height: 1000 });
        await a.locator('[data-ballot-refresh]').scrollIntoViewIfNeeded();
        assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await a.screenshot({ path: out + '/room-voting-' + width + '.png' });
        checks.push('voting-layout-' + width);
      }
      await a.locator('[data-vote-plan]').first().click();
      await a.waitForFunction(() => Object.keys(room.votes).length === 1);
      await a.getByRole('button', { name: '结束投票', exact: true }).click();
      await a.waitForFunction(() => room.phase === '已确认');
      await a.getByRole('button', { name: '确认并保存', exact: true }).click();
      await a.waitForFunction(() => room.phase === '已保存');
      await b.waitForFunction(() => room.phase === '已保存');
      checks.push('normal-voting-save-still-works');
      await a.getByRole('button', { name: '开启下一轮', exact: true }).click();
      await a.waitForFunction(() => room.phase === '反馈中');
      await synced(a);
      await a.locator('[data-quick-decision]').click();
      await a.waitForSelector('#quickRoomDlg[open]');
      const oldQuick = await a.locator('#quickRoomPlan').innerText();
      await a.click('#quickRoomSwap');
      await a.waitForFunction((t) => document.getElementById('quickRoomPlan').innerText !== t, oldQuick);
      await a.screenshot({ path: out + '/room-quick-mobile.png' });
      await a.click('#quickRoomSave');
      await a.waitForFunction(() => room.phase === '已保存' && room.history.length === 2);
      await b.waitForFunction(() => room.phase === '已保存' && room.history.length === 2);
      assert.ok((await b.textContent('#roomHistory')).includes('快速决定'));
      assert.equal(await a.evaluate(async () => (await api('records')).length), 0);
      checks.push('quick-swap-and-confirm-synced-history-without-intake');
      assert.deepEqual(errors, []);
      fs.writeFileSync(out + '/room-browser-results.json', JSON.stringify({ checks, errors }, null, 2));
      console.log(JSON.stringify({ checks, errors }, null, 2));
    } catch (e) {
      if (a) await a.screenshot({ path: out + '/room-failure.png', fullPage: true });
      console.error(e);
      throw e;
    } finally {
      await browser.close();
    }
  })().catch(() => process.exit(1));
} else {
  const { chromium } = require('playwright');
  const assert = require('node:assert/strict'),
    fs = require('node:fs'),
    path = require('node:path');
  const BASE = process.env.EATTODAY_TEST_URL || 'http://127.0.0.1:18866',
    OUT = process.env.EATTODAY_TEST_OUTPUT || 'D:/EatToday-test-output';
  fs.mkdirSync(OUT, { recursive: true });
  (async () => {
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge',
      headless: true,
    });
    const result = { checks: [], layouts: [], errors: [] };
    try {
      async function state(p) {
        return p.evaluate(() => ({
          id: room.id,
          phase: room.phase,
          snapshot_version: room.snapshot_version,
          plan_version: room.plan_version,
          round_id: room.round_id,
          plans: room.plans,
          votes: room.votes,
          feedback: room.feedback,
          requests: room.requests,
          history: room.history,
          members: room.members,
          limit: room.limit,
        }));
      }
      async function clickDone(p, id) {
        await p.click('#' + id);
        await p.waitForFunction((id) => !document.getElementById(id).disabled, id);
      }
      async function synced(p) {
        await p.waitForFunction(() => roomOnline && !roomBusy);
        await p.evaluate(async () => await refresh());
      }
      async function screenshot(p, name, fullPage = false) {
        await p.waitForSelector('#toast', { state: 'hidden' });
        await p.screenshot({ path: path.join(OUT, name + '.png'), fullPage });
      }
      async function layout(p, label) {
        await p.evaluate(() => window.scrollTo(0, 0));
        const m = await p.evaluate(() => ({
          viewport: innerWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
          nav: document.querySelector('nav').getBoundingClientRect().toJSON(),
          main: document.querySelector('main').getBoundingClientRect().toJSON(),
          room: document.getElementById('room').getBoundingClientRect().toJSON(),
          cards: [...document.querySelectorAll('#room .plan-card')].map((c) =>
            c.getBoundingClientRect().toJSON(),
          ),
        }));
        assert.ok(m.document <= m.viewport + 1, label + ' horizontal overflow ' + JSON.stringify(m));
        result.layouts.push({ label, ...m });
      }
      async function createUser(n, width = 1440, height = 1000) {
        const p = await browser.newPage({ viewport: { width, height } });
        p.setDefaultTimeout(12000);
        p.on('pageerror', (e) => result.errors.push(e.message));
        await p.goto(BASE);
        await p.click('#account');
        await p.fill(
          '#name',
          (n === 'owner' ? '聚餐发起人' : '一起吃饭的朋友') + '_' + Date.now().toString().slice(-4),
        );
        await p.fill('#pass', 'ui_test_only_2026');
        await p.click('#register');
        await p.fill('#confirmPass', await p.inputValue('#pass'));
        await p.click('#finishRegister');
        await p.fill('#question', '测试密保问题');
        await p.fill('#answer', '测试答案');
        await p.click('#finishRegister');
        await p.waitForSelector('#account:has-text("我的")');
        await p.evaluate(async () => await health());
        return p;
      }
      const a = await createUser('owner'),
        b = await createUser('member', 390, 844);
      await layout(b, 'mobile personal');
      await b.click('nav [data-page=health]');
      await b.waitForSelector('#trend .trend-plot');
      await layout(b, 'mobile health');
      await b.click('nav [data-page=personal]');
      await layout(a, 'desktop personal');
      await screenshot(a, 'desktop-personal');
      await a.click('#suggest');
      await a.waitForSelector('#board');
      await a.click('#details');
      await a.click('#tasteOptions [data-value="清淡"]');
      await a.click('#goSuggest');
      await a.waitForSelector('#recList .choice');
      await a.click('#recNotice button');
      await a.waitForSelector('#resultList article');
      await layout(a, 'desktop recommendation dialog');
      await a
        .locator('#resultList article')
        .first()
        .getByRole('button', { name: '就选它了', exact: true })
        .click();
      await a.fill('#portion', '150');
      await clickDone(a, 'confirmPortion');
      await a.waitForSelector('#portionDlg', { state: 'hidden' });
      result.checks.push('新版个人推荐及份量记录保持可用');
      await a.click('#shuffle');
      await a.click('#goShuffle');
      await a.waitForFunction(() => document.querySelectorAll('#wheel path').length === 8);
      await a.click('#spin');
      await a.waitForSelector('#wheelResult article');
      await a.evaluate(() => closeDialogs());
      result.checks.push('转盘与候选结果保持可用');
      await a.click('nav [data-page=health]');
      await a.waitForSelector('#trend .trend-plot');
      await layout(a, 'desktop health');
      await screenshot(a, 'desktop-health');
      await a.click('nav [data-page=group]');
      await b.click('nav [data-page=group]');
      await layout(b, 'mobile lobby');
      await layout(a, 'desktop lobby');
      await screenshot(a, 'desktop-lobby');
      await a.fill('#roomName', '周末聚餐 · 一起选一桌');
      await clickDone(a, 'create');
      await synced(a);
      assert.equal((await state(a)).phase, '已创建');
      await a.click('#openRoomSettings');
      await a.fill('#editCost', '1');
      await clickDone(a, 'change');
      await a.getByRole('button', { name: '预填最低预算' }).click();
      const minimum = Number(await a.inputValue('#editCost'));
      assert.ok(minimum > 1);
      assert.equal(await a.evaluate(() => room.budget), 100);
      await clickDone(a, 'change');
      await a.waitForFunction(() => room.candidates.length > 0);
      await a.click('#openRoomSettings');
      await a.fill('#editCost', '200');
      await clickDone(a, 'change');
      result.checks.push('最低预算预填需确认，确认后可生成候选');
      await a.fill('#rtaste', '清淡');
      await a.fill('#ravoid', '花生');
      await a.fill('#limit', '60');
      await clickDone(a, 'submit');
      await synced(a);
      assert.equal((await state(a)).phase, '反馈中');
      const code = await a.evaluate(() => room.invite_code);
      await b.fill('#code', code);
      await clickDone(b, 'join');
      await synced(b);
      await a.waitForFunction(() => Object.keys(room.members).length === 2);
      assert.equal(await b.locator('#openRoomSettings').isVisible(), false);
      assert.equal(await b.locator('#change').isVisible(), false);
      result.checks.push('非房主不显示房间设置入口');
      // 即使请求绕过隐藏的界面控件，也以服务端校验结果为准。
      const forbidden = await b.evaluate(async () => {
        const r = await fetch('/api/v1/rooms/' + room.id, {
          method: 'PATCH',
          headers: { Authorization: 'Bearer ' + user.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ budget: 500 }),
        });
        return r.status;
      });
      assert.equal(forbidden, 403);
      result.checks.push('服务端拒绝成员越权设置（403）');
      await b.fill('#rtaste', '偏辣');
      await b.fill('#ravoid', '虾');
      await b.fill('#limit', '50');
      await clickDone(b, 'submit');
      await a.waitForFunction(() => Object.values(room.members).filter((m) => m.submitted).length === 2);
      await synced(a);
      assert.equal((await state(a)).limit, 10000);
      result.checks.push('双方条件广播与最低人均预算合并');
      // 房主设置会真正更新后端数据，与创建房间表单相互独立。
      await a.click('#openRoomSettings');
      await a.fill('#editCost', '180');
      await a.fill('#editCount', '3');
      await a.fill('#editSize', '4');
      await clickDone(a, 'change');
      await a.waitForSelector('#roomSettingsDlg', { state: 'hidden' });
      await b.waitForFunction(() => room.count === 3 && room.budget === 18000 && room.max_members === 4);
      result.checks.push('房间设置与另一个客户端快照一致');
      // 无关的投票或反馈事件不应覆盖尚未提交的条件草稿。
      await b.fill('#rtaste', '正在编辑的草稿');
      await a.locator('#room [data-feedback=like]').first().click();
      await a.waitForFunction(() => !roomBusy);
      await b.waitForFunction(() => Object.keys(room.feedback).length > 0);
      assert.equal(await b.inputValue('#rtaste'), '正在编辑的草稿');
      result.checks.push('无关广播保留未提交草稿');
      await b.reload();
      await b.click('nav [data-page=group]');
      await synced(b);
      assert.equal(await b.inputValue('#rtaste'), '偏辣');
      assert.equal(await b.inputValue('#ravoid'), '虾');
      assert.equal(await b.inputValue('#limit'), '50');
      result.checks.push('整页刷新回填本人服务端条件');
      // 审批一道无法加入方案的菜时应当失败，审核记录与方案版本保持不变。
      const impossible = await a.evaluate(
        () =>
          catalog.find(
            (d) =>
              d.price > room.limit ||
              !d.ingredients.length ||
              d.ingredients.includes('花生') ||
              d.ingredients.includes('虾'),
          ).id,
      );
      await b.selectOption('#reqDish', String(impossible));
      await clickDone(b, 'reqAdd');
      await a.waitForFunction(() => room.requests.length === 1);
      await synced(a);
      const startVote = a.getByRole('button', { name: '确定并生成方案', exact: true });
      assert.ok(await startVote.isDisabled(), '有待处理申请时不能启动投票');
      result.checks.push('加菜申请处理完成前禁止投票');
      const beforeFailure = await state(a);
      await a.locator('#roomRequests button').first().click();
      await a.fill('#reviewReason', '测试失败审批回滚');
      await a.click('#approveRequest');
      await a.waitForSelector('#requestReviewDlg .dlg-error');
      assert.equal((await state(a)).plan_version, beforeFailure.plan_version);
      assert.equal((await state(a)).requests[0].status, '待处理');
      await a.click('#rejectRequest');
      await a.waitForSelector('#requestReviewDlg', { state: 'hidden' });
      await b.waitForFunction(() => room.requests[0].status === '已拒绝');
      result.checks.push('失败批准不推进状态，拒绝原因可回读');
      const possible = await b.evaluate(() => room.candidates[0].id);
      await b.selectOption('#reqDish', String(possible));
      await clickDone(b, 'reqAdd');
      await clickDone(b, 'reqAdd');
      await a.waitForFunction(() => room.requests.length === 2);
      await synced(a);
      assert.equal((await state(a)).requests.length, 2);
      await a.locator('#roomRequests [data-request-id="2"] button').click();
      await a.fill('#reviewReason', '大家都可以接受这道菜');
      await clickDone(a, 'approveRequest');
      await a.waitForSelector('#requestReviewDlg', { state: 'hidden' });
      await b.waitForFunction(() => room.requests.some((r) => r.id === 2 && r.status === '已批准'));
      result.checks.push('同成员同菜不重复，批准后保留说明并重算');
      assert.equal(Object.keys((await state(a)).feedback).length, 1);
      await a.click('[data-filter=like]');
      assert.equal(await a.locator('#room .dish-card').count(), 1);
      await a.click('[data-filter=all]');
      const oppose = b.locator('#room [data-feedback=oppose]').first();
      await oppose.click();
      await a.waitForSelector('#roomNext:has-text("必选菜被反对")');
      assert.ok(await startVote.isDisabled());
      await b.click('[data-filter=oppose]');
      assert.equal(await b.locator('#room .dish-card').count(), 1);
      await oppose.click();
      await a.waitForFunction(() => !Object.values(room.feedback).includes('oppose'));
      await b.click('[data-filter=all]');
      await b.getByRole('button', { name: '我选好了', exact: true }).click();
      await a.waitForFunction(() => Object.values(room.members).some((m) => m.ready));
      await b.getByRole('button', { name: '继续选择', exact: true }).click();
      await a.waitForFunction(() => Object.values(room.members).every((m) => !m.ready));
      result.checks.push('批准保留反馈、必选冲突、个人筛选、取消反对、完成状态双向同步');
      const backend = await a.evaluate(async () => await api('rooms/' + room.id + '/snapshot'));
      assert.equal(backend.phase, '反馈中');
      assert.ok(backend.candidates.length > 48);
      const total = backend.candidates.length,
        pages = Math.ceil(total / 6);
      assert.equal(await a.locator('#room .dish-card').count(), 6);
      assert.equal(await a.locator('#room .dish-card [data-feedback=like]').count(), 6);
      assert.equal(await a.locator('#candidatePage').textContent(), '1 / ' + pages);
      assert.equal(await a.locator('#previousCandidates').isDisabled(), true);
      const firstIds = await a
        .locator('#room .dish-card')
        .evaluateAll((els) => els.map((e) => Number(e.dataset.dishId)));
      await a.getByRole('button', { name: '下一页', exact: true }).click();
      await a.waitForFunction((prev) => {
        const ids = [...document.querySelectorAll('#room .dish-card')].map((e) => Number(e.dataset.dishId));
        return ids.length === 6 && ids[0] !== prev[0];
      }, firstIds);
      const nextIds = await a
        .locator('#room .dish-card')
        .evaluateAll((els) => els.map((e) => Number(e.dataset.dishId)));
      const allIds = backend.candidates.map((d) => d.id);
      assert.ok(firstIds.every((id) => allIds.includes(id)) && nextIds.every((id) => allIds.includes(id)));
      assert.ok(nextIds.some((id) => !firstIds.includes(id)));
      assert.equal(await a.locator('#candidatePage').textContent(), '2 / ' + pages);
      await a.getByRole('button', { name: '上一页', exact: true }).click();
      await a.waitForFunction((prev) => {
        const ids = [...document.querySelectorAll('#room .dish-card')].map((e) => Number(e.dataset.dishId));
        return ids.length === 6 && ids[0] === prev;
      }, firstIds[0]);
      assert.equal(await a.locator('#candidatePage').textContent(), '1 / ' + pages);
      result.checks.push('完整候选池按每页 6 道分页切换，不再限制 48 道');
      const category = backend.candidates[0].category;
      const categoryTotal = backend.candidates.filter((d) => d.category === category).length;
      await a.selectOption('#candidateCategory', category);
      assert.ok((await a.locator('#room .plan-meta').allTextContents()).every((t) => t.includes(category)));
      assert.equal(await a.locator('#room .dish-card').count(), Math.min(6, categoryTotal));
      assert.equal(
        await a.locator('#candidatePage').textContent(),
        '1 / ' + Math.max(1, Math.ceil(categoryTotal / 6)),
      );
      await a.selectOption('#candidateCategory', '');
      result.checks.push('按类别筛选候选菜');
      result.checks.push('反馈阶段仅展示菜品候选，分页与筛选均来自服务端完整候选池');
      for (const [w, h, label] of [
        [1440, 1000, 'desktop'],
        [1920, 1080, 'wide'],
        [1024, 768, 'tablet-landscape'],
        [768, 1024, 'tablet-portrait'],
        [390, 844, 'mobile'],
        [320, 740, 'small-mobile'],
      ]) {
        await a.setViewportSize({ width: w, height: h });
        await layout(a, label + ' room');
        await screenshot(a, label + '-room', w === 1440);
      }
      await a.setViewportSize({ width: 1440, height: 1000 });
      await b.setViewportSize({ width: 390, height: 844 });
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.click('#decisionOK');
      await b.waitForFunction(() => room.phase === '投票中');
      assert.equal((await state(a)).phase, '投票中');
      assert.ok((await b.locator('[data-vote-plan]').count()) >= 2);
      await b.locator('[data-vote-plan="1"]').click();
      await b.waitForFunction(() => !roomBusy && room.votes[String(user.id)] === 1);
      await a.waitForFunction(() => Object.values(room.votes).includes(1));
      assert.equal(await b.locator('[data-vote-plan="1"]').textContent(), '已投这套');
      assert.equal(await b.locator('[data-vote-plan="1"]').isDisabled(), true);
      await b.locator('[data-vote-plan="2"]').click();
      await b.waitForFunction(() => !roomBusy && room.votes[String(user.id)] === 2);
      await a.waitForFunction(() => Object.values(room.votes).includes(2));
      assert.equal(await b.locator('[data-vote-plan="2"]').textContent(), '已投这套');
      assert.equal(Object.values((await state(a)).votes).filter((x) => x === 2).length, 1);
      result.checks.push('投票与改票：仅保留最新选择，双方一致');
      await a.locator('[data-vote-plan="2"]').click();
      await a.waitForFunction(() => !roomBusy && Object.keys(room.votes).length === 2);
      await screenshot(a, 'desktop-voting', true);
      await screenshot(b, 'mobile-voting');
      await a.getByRole('button', { name: '结束投票', exact: true }).click();
      await b.waitForFunction(() => room.phase === '已确认');
      assert.equal(await b.getByRole('button', { name: '确认并保存', exact: true }).count(), 0);
      await a.getByRole('button', { name: '确认并保存', exact: true }).click();
      await b.waitForFunction(() => room.phase === '已保存');
      assert.equal(await b.locator('#submit').isDisabled(), true);
      await a.waitForSelector('#historySection', { state: 'visible' });
      result.checks.push('最高票确认与保存仅房主可操作，清单双方持久化');
      await screenshot(a, 'desktop-saved', true);
      await screenshot(b, 'mobile-saved', true);
      const savedVersion = (await state(b)).plan_version;
      await a.getByRole('button', { name: '开启下一轮', exact: true }).click();
      await b.waitForFunction((version) => room.plan_version > version, savedVersion);
      assert.equal((await state(b)).history.length, 1);
      result.checks.push('开启下一轮保留历史');
      // 空票与平票都要遵循后端阶段流转，包括仅最高票方案可由房主确认。
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.click('#decisionOK');
      await b.waitForFunction(() => room.phase === '投票中');
      await a.getByRole('button', { name: '结束投票', exact: true }).click();
      await b.waitForFunction(() => room.phase === '反馈中');
      assert.equal((await state(b)).history.length, 1);
      result.checks.push('空票结束回到反馈阶段，历史不丢失');
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.click('#decisionOK');
      await b.waitForFunction(() => room.phase === '投票中');
      await a.locator('[data-vote-plan="1"]').click();
      await a.waitForFunction(() => !roomBusy);
      await b.waitForFunction(() => Object.keys(room.votes).length === 1);
      await b.locator('[data-vote-plan="2"]').click();
      await b.waitForFunction(() => !roomBusy);
      await a.waitForFunction(() => Object.keys(room.votes).length === 2);
      await a.getByRole('button', { name: '结束投票', exact: true }).click();
      await b.waitForFunction(() => room.phase === '已确认');
      assert.equal(await a.getByRole('button', { name: '确认并保存', exact: true }).count(), 2);
      assert.equal(await b.getByRole('button', { name: '确认并保存', exact: true }).count(), 0);
      await a
        .locator('#room [data-plan-id="2"]')
        .getByRole('button', { name: '确认并保存', exact: true })
        .click();
      await b.waitForFunction(() => room.phase === '已保存');
      assert.equal((await state(b)).history.length, 2);
      result.checks.push('平票仅最高票方案允许房主保存');
      await a.getByRole('button', { name: '开启下一轮', exact: true }).click();
      await b.waitForFunction(() => room.phase === '反馈中');
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.click('#decisionOK');
      await b.waitForFunction(() => room.phase === '投票中');
      const { plan_version: oldPlanVersion, round_id: oldRound } = await state(b);
      await a.click('[data-ballot-refresh]');
      await a.click('#decision button[value=cancel]');
      assert.equal((await state(a)).phase, '投票中');
      assert.equal((await state(a)).plan_version, oldPlanVersion);
      await a.click('[data-ballot-refresh]');
      await a.click('#decisionOK');
      await b.waitForFunction((v) => room.phase === '投票中' && room.plan_version > v, oldPlanVersion);
      assert.ok((await state(b)).round_id > oldRound);
      const stale = await b.evaluate(
        async (data) => {
          const r = await fetch('/api/v1/rooms/' + room.id + '/votes/me', {
            method: 'PUT',
            headers: { Authorization: 'Bearer ' + user.token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ plan_version: data.version, round_id: data.round, plan_id: 1 }),
          });
          return r.status;
        },
        { version: oldPlanVersion, round: oldRound },
      );
      assert.equal(stale, 409);
      assert.equal(Object.keys((await state(b)).votes).length, 0);
      result.checks.push('换一批方案使旧轮次失效，服务端409拒绝旧票');

      // 模拟真实断网：操作按钮应禁用，网络恢复后通过服务端快照重新同步。
      await b.context().setOffline(true);
      await b.evaluate(() => ws.close());
      await b.waitForFunction(() => !roomOnline);
      assert.equal(await b.locator('#submit').isDisabled(), true);
      assert.equal(await b.locator('#reqAdd').isDisabled(), true);
      await b.context().setOffline(false);
      await b.waitForFunction(() => roomOnline, {}, { timeout: 15000 });
      await synced(b);
      result.checks.push('离线阻止写操作，重连重新读取服务端快照');
      await a.click('#switchRoom');
      assert.equal(await a.locator('#roomLobby').isVisible(), true);
      await a.click('#returnRoom');
      assert.equal(await a.locator('#roomWorkspace').isVisible(), true);
      result.checks.push('大厅与当前房间切换不伪装退出成员');
      assert.equal(result.errors.length, 0, result.errors.join('\n'));
      result.passed = true;
      console.log('PASS', JSON.stringify(result, null, 2));
    } catch (e) {
      result.passed = false;
      result.failure = e.stack;
      console.error(e);
      throw e;
    } finally {
      fs.writeFileSync(path.join(OUT, 'desktop-room-results.json'), JSON.stringify(result, null, 2));
      await browser.close();
    }
  })().catch(() => {
    process.exitCode = 1;
  });
}
