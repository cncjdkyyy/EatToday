if (process.env.EATTODAY_TEST_SCENARIO === 'personal-meals') {
  const { chromium } = require('playwright');
  const assert = require('node:assert/strict');
  const fs = require('fs');
  const out = process.env.EATTODAY_TEST_OUTPUT || '.local/test-output';
  fs.mkdirSync(out, { recursive: true });
  (async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const errors = [];
    const results = [];
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      page.setDefaultTimeout(12000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(process.env.EATTODAY_TEST_URL || 'http://127.0.0.1:18765');
      await page.waitForFunction(() => catalog.length === 312);
      await page.click('#account');
      await page.click('#register');
      await page.fill('#name', '体验测试' + Date.now());
      await page.fill('#pass', 'demoonly123');
      await page.fill('#confirmPass', 'different');
      await page.click('#finishRegister');
      assert.ok(await page.locator('#registerAccount').isVisible());
      await page.fill('#confirmPass', 'demoonly123');
      await page.click('#finishRegister');
      assert.ok(await page.locator('#registerRecovery').isVisible());
      assert.ok(!(await page.locator('#name').isVisible()));
      await page.screenshot({ path: out + '/registration-desktop.png' });
      await page.fill('#question', '我喜欢的城市');
      await page.fill('#answer', '上海');
      await page.click('#finishRegister');
      await page.waitForFunction(() => !!user);
      await page.waitForSelector('#auth', { state: 'hidden' });
      results.push('two-step registration with Chinese recovery and mismatch guard');
      await page.click('#combo');
      assert.equal(await page.inputValue('#people'), '1');
      assert.equal(await page.inputValue('#count'), '2');
      await page.click('#generate');
      await page.waitForSelector('#sets .personal-plan');
      assert.ok((await page.locator('#sets .personal-plan').count()) > 0);
      await page.locator('#sets .personal-plan').first().locator('summary').click();
      const card = page.locator('#sets .personal-plan').first();
      await card
        .locator('.personal-edit-row')
        .first()
        .getByRole('button', { name: '锁定', exact: true })
        .click();
      await card.getByRole('button', { name: '保留锁定菜，补齐' }).click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: out + '/meal-desktop.png' });
      await card.getByRole('button', { name: '就吃这份', exact: true }).click();
      await page.waitForSelector('#personalMealDlg[open]');
      assert.equal(await page.evaluate(async () => (await api('records')).length), 0);
      results.push('generate edit lock refill save without intake');
      const personalId = await page.evaluate(() => selectedPersonalMeal.id);
      await page.reload();
      await page.waitForFunction(() => catalog.length === 312);
      await page.click('nav [data-page=me]');
      await page.click('#myMeals');
      await page.getByRole('button', { name: '查看餐单', exact: true }).first().click();
      await page.waitForSelector('#personalMealDlg[open]');
      assert.equal(await page.evaluate(() => selectedPersonalMeal.id), personalId);
      await page.getByRole('button', { name: '吃完了，记饮食' }).click();
      const first = page.locator('#personalConsumeList .personal-consume-row').first();
      await first.locator('[type=checkbox]').check();
      await first.locator('[type=number]').fill('125');
      await page.click('#personalConsumeSave');
      await page.waitForSelector('#personalConsumeDlg', { state: 'hidden' });
      await page.waitForFunction(async () => (await api('records')).length === 1);
      results.push('meal persistence reload and partial actual intake');
      await page.click('#addRecord');
      await page.waitForSelector('#recordDlg[open]');
      await page.waitForSelector('#quickRecords button');
      await page.locator('#quickRecords button').first().click();
      await page.locator('.portion-presets').getByRole('button', { name: '100 克', exact: true }).click();
      assert.equal(await page.inputValue('#grams'), '100');
      await page.click('#recordAndNext');
      await page.waitForFunction(
        () => document.getElementById('recordDlg').open && document.getElementById('meal').value === '',
      );
      assert.equal(await page.evaluate(async () => (await api('records')).length), 2);
      await page.waitForTimeout(220);
      await page.screenshot({ path: out + '/daily-desktop.png' });
      results.push('recent foods presets and save-and-continue');
      await page.locator('#recordDlg [data-close]').click();
      await page
        .locator('#records article')
        .first()
        .getByRole('button', { name: '删除', exact: true })
        .click();
      await page.waitForSelector('#decision[open]');
      await page.locator('#decision button[value=cancel]').click();
      assert.equal(await page.evaluate(async () => (await api('records')).length), 2);
      results.push('record deletion confirmation');
      await page
        .locator('#records article')
        .first()
        .getByRole('button', { name: '删除', exact: true })
        .click();
      await page.click('#decisionOK');
      await page.waitForFunction(async () => (await api('records')).length === 1);
      results.push('record confirmed deletion without active room');
      await page.click('nav [data-page=me]');
      await page.click('#myMeals');
      await page.getByRole('button', { name: '查看餐单', exact: true }).first().click();
      await page.locator('#personalMealDetail summary').click();
      await page.getByRole('button', { name: '删除餐单', exact: true }).click();
      await page.click('#decisionOK');
      await page.waitForSelector('#personalMealDlg', { state: 'hidden' });
      assert.equal(await page.evaluate(async () => (await api('records')).length), 1);
      await page.evaluate(() => closeDialogs());
      await page.click('nav [data-page=health]');
      results.push('meal confirmed deletion preserves intake');

      await page.evaluate(async () =>
        api('records', {
          record_date: today(),
          dish_name: '测试包装牛奶',
          portion: 100,
          nutrition: { energy_kcal: 60, protein_g: 3, fat_g: 3, carbs_g: 5 },
        }),
      );
      await page.click('#addRecord');
      await page.locator('#quickRecords').getByRole('button', { name: '测试包装牛奶', exact: true }).click();
      await page.fill('#grams', '200');
      assert.ok((await page.textContent('#recordEstimate')).includes('120 kcal'));
      await page.click('#record');
      await page.waitForSelector('#recordDlg', { state: 'hidden' });
      assert.ok(
        await page.evaluate(async () =>
          (await api('records')).some(
            (r) =>
              r.dish_name === '测试包装牛奶' &&
              r.portion === 200 &&
              r.estimated_kcal === 120 &&
              r.custom_nutrition,
          ),
        ),
      );
      results.push('recent label nutrition preserved and scaled by actual grams');

      for (const width of [320, 390, 768, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => closeDialogs());
        await page.click('nav [data-page=personal]');
        await page.click('#combo');
        await page.click('#generate');
        await page.waitForSelector('#sets .personal-plan');
        const sizes = await page.evaluate(() => {
          const dlg = document.getElementById('comboDlg');
          return {
            doc: document.documentElement.scrollWidth,
            viewport: innerWidth,
            dialog: dlg.clientWidth,
            scroll: dlg.scrollWidth,
          };
        });
        assert.ok(sizes.doc <= width + 1, JSON.stringify(sizes));
        assert.ok(sizes.scroll <= sizes.dialog + 2, JSON.stringify(sizes));
        if (width === 390) await page.screenshot({ path: out + '/meal-mobile.png' });
        await page.locator('#comboDlg [data-close]').click();
        await page.click('nav [data-page=health]');
        await page.click('#addRecord');
        const recordSizes = await page
          .locator('#recordDlg')
          .evaluate((d) => ({ width: d.clientWidth, scroll: d.scrollWidth }));
        assert.ok(recordSizes.scroll <= recordSizes.width + 2, JSON.stringify(recordSizes));
        await page.locator('#recordDlg [data-close]').click();
        results.push('responsive ' + width);
      }
      assert.deepEqual(errors, []);
      fs.writeFileSync(out + '/browser-results.json', JSON.stringify({ passed: results, errors }, null, 2));
      console.log(JSON.stringify({ passed: results, errors }, null, 2));
    } catch (e) {
      for (const p of browser.contexts().flatMap((c) => c.pages())) {
        await p.screenshot({ path: out + '/failure.png' });
        console.log(
          await p.evaluate(() => ({
            dialogs: [...document.querySelectorAll('dialog[open]')].map((x) => ({
              id: x.id,
              rect: x.getBoundingClientRect().toJSON(),
            })),
            row: document.querySelector('.personal-consume-row')?.outerHTML,
            checkbox: [...document.querySelectorAll('#personalConsumeList input')].map((x) => ({
              html: x.outerHTML,
              rect: x.getBoundingClientRect().toJSON(),
              display: getComputedStyle(x).display,
              visibility: getComputedStyle(x).visibility,
            })),
          })),
        );
      }
      throw e;
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  const { chromium } = require('playwright');
  const assert = require('node:assert/strict');
  (async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
      const errors = [];
      async function create(i) {
        const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
        p.setDefaultTimeout(9000);
        p.on('pageerror', (err) => errors.push(err.message));
        await p.goto(process.env.EATTODAY_TEST_URL || 'http://127.0.0.1:18765/');
        await p.click('#account');
        await p.fill('#name', '同学' + i + Date.now().toString().slice(-6));
        await p.fill('#pass', 'demoonly');
        await p.click('#register');
        await p.fill('#confirmPass', await p.inputValue('#pass'));
        await p.click('#finishRegister');
        await p.fill('#question', '测试密保问题');
        await p.fill('#answer', '测试答案');
        await p.click('#finishRegister');
        await p.waitForSelector('#account:has-text("我的")');
        return p;
      }
      const guest = await browser.newPage({ viewport: { width: 360, height: 800 } });
      await guest.emulateMedia({ reducedMotion: 'reduce' });
      await guest.goto(process.env.EATTODAY_TEST_URL || 'http://127.0.0.1:18765/');
      assert.ok(await guest.locator('#browse').isVisible(), '游客无法浏览菜品');
      assert.ok(await guest.evaluate(() => document.body.scrollWidth <= innerWidth));
      await guest.waitForSelector('#quickMenu button');
      assert.equal(await guest.locator('#quickMenu button').count(), 6);
      // 轮播使用真实菜库，保留标价到菜品详情的入口。
      assert.equal(await guest.textContent('#caption'), '番茄鸡蛋面　¥13');
      await guest.click('#food');
      assert.equal(await guest.textContent('#caption'), '小笼包　¥8');
      await guest.click('#priceNote');
      await guest.waitForSelector('#resultList article:has-text("小笼包")');
      await guest.keyboard.press('Escape');
      await guest.emulateMedia({ reducedMotion: 'no-preference' });
      await guest.click('#food');
      assert.match(await guest.textContent('#caption'), /玛格丽特披萨/);
      await guest.waitForSelector('#caption:has-text("番茄鸡蛋面")', { timeout: 5500 });
      await guest.locator('#quickMenu button:has-text("汤羹")').click();
      assert.equal(await guest.inputValue('#category'), '汤羹');
      assert.equal(await guest.locator('#menuList article').count(), 8);
      await guest.click('#menuPages button:last-child');
      assert.equal(await guest.locator('#menuList article').count(), 2);
      assert.match(await guest.innerText('#matches'), /共 10 道菜/);
      await guest.click('#clearFilters');
      await guest.click('#menuDlg [data-close]');
      await guest.click('#browse');
      await guest.selectOption('#menuTaste', '清淡');
      await guest.fill('#query', '宫保');
      assert.equal(await guest.locator('#menuList article').count(), 0);
      await guest.selectOption('#menuTaste', '偏辣');
      await guest.fill('#ingredient', '花生');
      await guest.selectOption('#category', '荤菜');
      await guest.fill('#cap', '25');
      await guest.waitForSelector('#menuList article', { state: 'detached' });
      await guest.fill('#cap', '26');
      await guest.waitForSelector('#menuList article:has-text("宫保鸡丁")');
      assert.equal(await guest.locator('#menuList article').count(), 1);
      await guest.click('#menuList button.primary');
      await guest.waitForSelector('#auth[open]');
      await guest.close();
      const a = await create(1),
        b = await create(2);
      await a.waitForSelector('#today:has-text("还没有饮食记录")');
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/home.png' });
      await a.click('#combo');
      await a.click('#generate');
      await a.waitForSelector('#sets article:nth-of-type(2)');
      const plan = a.locator('#sets article').first();
      await plan.locator('summary').click();
      const old = await plan.locator('.personal-order-list').textContent();
      await plan.getByRole('button', { name: '换菜', exact: true }).first().click();
      await plan.getByRole('button', { name: '确认替换', exact: true }).click();
      await a.waitForFunction(
        (old) => document.querySelector('#sets .personal-order-list').textContent !== old,
        old,
      );
      const total = await plan.locator('.totals').textContent();
      assert.match(total, /参考 ￥/);
      assert.equal(await a.evaluate(async () => (await api('records')).length), 0);
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/combo.png' });
      assert.ok(
        await a
          .locator('#comboDlg [data-close]')
          .evaluate((b) => b.getBoundingClientRect().top >= b.closest('dialog').getBoundingClientRect().top),
        '查看方案时应能直接关闭弹窗',
      );
      await a.click('#comboDlg [data-close]');
      await a.waitForSelector('#suggest');
      await a.waitForSelector('#shuffle');
      await a.waitForSelector('#openRecord');
      // 为我推荐：页内推荐 -> 偏好弹窗 -> 营养详情 -> 填写份量 -> 记入当天
      await a.click('#suggest');
      await a.waitForSelector('#board');
      await a.click('#details');
      await a.waitForSelector('#prefDlg[open]');
      assert.deepEqual(
        await a.locator('#goalOptions .pref-option').evaluateAll((btns) => btns.map((b) => b.dataset.value)),
        [
          '荤菜',
          '素菜',
          '主食',
          '汤羹',
          '凉菜',
          '甜品',
          '早餐',
          '饭类',
          '面食',
          '西式',
          '日式',
          '轻食',
          '火锅',
          '烧烤',
          '小吃',
          '饮品',
          '水果',
          '烘焙',
        ],
      );
      await a.fill('#minimum', '8');
      await a.fill('#budget', '18');
      await a.click('#tasteOptions [data-value="偏辣"]');
      await a.click('#tasteOptions [data-value="清淡"]');
      assert.equal(await a.getAttribute('#tasteOptions [data-value="清淡"]', 'aria-pressed'), 'true');
      await a.click('#tasteOptions [data-value="清淡"]');
      assert.equal(await a.getAttribute('#tasteOptions [data-value="清淡"]', 'aria-pressed'), 'false');
      await a.click('#cuisineOptions [data-value="川菜"]');
      await a.click('#goalOptions [data-value="素菜"]');
      await a.click('#goalOptions [data-value="主食"]');
      assert.equal(await a.getAttribute('#goalOptions [data-value="主食"]', 'aria-pressed'), 'true');
      await a.fill('#avoid', '花生');
      await a.click('#save');
      await a.waitForSelector('#toast:has-text("偏好已保存")');
      await a.click('#goSuggest');
      await a.waitForSelector('#recList .choice');
      await a.click('#recNotice button');
      await a.waitForSelector('#resultDlg[open] #resultList article');
      const prices = await a.locator('#resultList .price').allTextContents();
      assert.equal(await a.locator('#resultAdvice .price-caption').innerText(), '以下均为参考价');
      assert.ok(
        prices.length &&
          prices.every(
            (x) => /^￥\d+\.\d{2}$/.test(x) && Number(x.slice(1)) >= 8 && Number(x.slice(1)) <= 18,
          ),
      );
      assert.match(await a.locator('#resultList article').first().textContent(), /kcal/);
      await a.locator('#resultList summary').first().click();
      assert.equal(
        await a.locator('#resultList article').first().locator('.nutrition-values strong').count(),
        3,
      );
      await a.locator('#resultList button:has-text("收藏")').first().click();
      await a.waitForSelector('#resultList button:has-text("取消收藏")');
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/personal.png' });
      await a.click('#resultList article:first-child button.primary');
      await a.waitForSelector('#portionDlg[open]');
      await a.fill('#portion', '150');
      await a.click('#confirmPortion');
      await a.waitForFunction(() => !document.getElementById('portionDlg').open);
      await a.waitForSelector('#today:has-text("已记录")');
      await a.click('nav [data-page=health]');
      await a.waitForSelector('#records article');
      await a.waitForSelector('#trend .trend-plot');
      await a.waitForSelector('#analysis .category-chart svg');
      await a.waitForSelector('#analysis .macro-table');
      await a.waitForSelector('#analysis .diet-advice .advice-list li');
      assert.ok((await a.locator('#analysis .diet-advice .advice-list').textContent()).trim().length > 0);
      await a.waitForSelector('#stars summary');
      assert.equal(
        await a
          .locator('#records .record-portion')
          .first()
          .evaluate((e) => getComputedStyle(e).color),
        await a
          .locator('#records .record-energy')
          .first()
          .evaluate((e) => getComputedStyle(e).color),
      );
      assert.equal(await a.locator('#stars details[open]').count(), 0);
      await a.locator('#stars summary').first().click();
      await a.waitForSelector('#stars article button:has-text("取消收藏")');
      await a.screenshot({
        path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/health.png',
        fullPage: true,
      });
      await a.click('#weekly');
      await a.waitForSelector('#recordsTitle:has-text("七日")');
      await a.click('#addRecord');
      await a.waitForSelector('#recordDlg[open]');
      await a.click('#recordDlg [data-close]');
      await a.locator('#stars button:has-text("搭配一餐")').first().click();
      await a.click('#generate');
      await a.waitForSelector('#sets article');
      await a.click('#comboDlg [data-close]');
      // 随机来一道：忌口弹窗 -> 转盘 -> 结果
      await a.click('nav [data-page=personal]');
      await a.click('#shuffle');
      await a.waitForSelector('#avoidDlg[open]');
      assert.equal(await a.inputValue('#wheelMax'), '18');
      await a.fill('#wheelMin', '21.99');
      await a.fill('#wheelMax', '22.01');
      await a.fill('#shuffleAvoid', '花生');
      await a.click('#goShuffle');
      await a.waitForSelector('#wheelDlg[open]');
      await a.waitForSelector('#wheel path');
      await a.click('#spin');
      await a.waitForSelector('#wheelResult article', { timeout: 12000 });
      assert.equal(await a.locator('#wheelResult .price').textContent(), '参考价 ￥22.00');
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/wheel.png' });
      await a.click('#wheelDlg .dlg-head [data-close]');
      await a.click('#suggest');
      await a.waitForSelector('#board');
      // 从快捷预算切回已保存的区间时，应恢复上下限。
      await a.selectOption('#amount', '25');
      await a.selectOption('#amount', '8–18');
      await a.click('#details');
      await a.waitForSelector('#prefDlg[open]');
      assert.equal(await a.inputValue('#minimum'), '8');
      assert.equal(await a.inputValue('#budget'), '18');
      assert.equal(await a.getAttribute('#tasteOptions [data-value="偏辣"]', 'aria-pressed'), 'true');
      assert.equal(await a.getAttribute('#tasteOptions [data-value="清淡"]', 'aria-pressed'), 'false');
      assert.equal(await a.getAttribute('#cuisineOptions [data-value="川菜"]', 'aria-pressed'), 'true');
      assert.equal(await a.getAttribute('#goalOptions [data-value="素菜"]', 'aria-pressed'), 'true');
      assert.equal(await a.getAttribute('#goalOptions [data-value="主食"]', 'aria-pressed'), 'true');
      await a.fill('#minimum', '0');
      await a.fill('#budget', '0.01');
      await a.click('#goSuggest');
      await a.waitForSelector('#recNotice p');
      assert.equal(await a.locator('#recList .choice').count(), 0);
      await a.click('#details');
      await a.check('#free');
      await a.click('#goSuggest');
      await a.waitForSelector('#recList .choice');
      await a.click('#recNotice button');
      await a.waitForSelector('#resultList .price:has-text("38.00")');
      await a.click('#resultDlg [data-close]');
      await a.click('#backHome');
      // 文字记录
      await a.click('#openRecord');
      await a.waitForSelector('#recordDlg[open]');
      await a.fill('#meal', '米饭');
      await a.fill('#grams', '200');
      await a.click('#record');
      await a.waitForFunction(() => !document.getElementById('recordDlg').open);
      await a.waitForSelector('#toast:has-text("已记录")');
      // 拍照记录里的文字核对
      await a.click('#openRecord');
      await a.click('.tab[data-tab=ocr]');
      await a.fill('#manual', '保留这行');
      await a.setInputFiles('#photo', {
        name: 'over.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(5000001),
      });
      await a.waitForSelector('#low:has-text("超过")');
      assert.equal(await a.inputValue('#manual'), '保留这行');
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/ocr.png' });
      await a.fill('#manual', '宫保鸡丁 26元\n麻辣豆腐 14元\n手写新菜 18元');
      await a.click('#check');
      await a.waitForSelector('#resultDlg[open] #resultList article');
      await a.waitForSelector('#resultList .warning:has-text("花生")');
      await a.waitForSelector('#resultList article:has-text("麻辣豆腐")');
      await a.waitForSelector('#resultAdvice .menu-line:has-text("手写新菜")');
      await a.click('#resultDlg .dlg-head [data-close]');
      // 营养成分表：识别文字 -> 核对数值 -> 按食用克重换算 -> 保存
      await a.selectOption('#kind', 'nutrition');
      await a.fill(
        '#manual',
        '营养成分表\n项目 每100克 NRV%\n能量 1800千焦 21%\n蛋白质 6.4克 11%\n脂肪 3.2克 5%\n碳水化合物 21.0克 7%',
      );
      await a.click('#check');
      await a.waitForSelector('#labelPanel:not([hidden])');
      assert.equal(await a.inputValue('#nutKcal'), '430.2');
      assert.equal(await a.inputValue('#nutProtein'), '6.4');
      await a.fill('#nutName', '测试酸奶');
      await a.fill('#nutGrams', '150');
      await a.waitForSelector('#nutPreview:has-text("645.3")');
      await a.click('#saveLabel');
      await a.waitForFunction(() => !document.getElementById('recordDlg').open);
      await a.waitForSelector('#toast:has-text("已记录：测试酸奶 150 克")');
      await a.click('nav [data-page=health]');
      await a.waitForSelector('#records article:has-text("测试酸奶")');
      await a.waitForSelector('#records article .record-energy:has-text("645 kcal")');
      // 多人选餐
      for (const p of [a, b]) await p.click('nav [data-page=group]');
      await a.waitForSelector('#guide');
      await a.click('#create');
      await a.waitForSelector('#sync:has-text("已同步")');
      await b.fill('#code', await a.inputValue('#code'));
      await b.click('#join');
      await b.waitForSelector('#sync:has-text("已同步")');
      await a.waitForSelector('#room article');
      await a.fill('#limit', '50');
      await a.click('#submit');
      await b.waitForSelector('#roomFacts:has-text("100.00")');
      await a.waitForSelector('#room [data-feedback=like]');
      await b.locator('#room [data-feedback=like]').first().click();
      await a.waitForFunction(() => Object.keys(room.feedback).length > 0);
      await a.getByRole('button', { name: '确定并生成方案', exact: true }).click();
      await a.click('#decisionOK');
      await b.waitForSelector('text=投给这套');
      await b.locator('text=投给这套').first().click();
      await a.waitForSelector('text=1 票');
      await a.screenshot({ path: (process.env.EATTODAY_TEST_OUTPUT || 'docs') + '/room.png' });
      await a.getByRole('button', { name: '结束投票', exact: true }).click();
      await a.getByRole('button', { name: '确认并保存', exact: true }).click();
      await b.waitForSelector('text=已保存清单');
      await b.locator('#roomHistory button:has-text("记入饮食")').first().click();
      await b.locator('#importList input[type=checkbox]').first().check();
      await b.locator('#importList input[type=number]').first().fill('120');
      await b.click('#importSave');
      await b.waitForSelector('#importDlg', { state: 'hidden' });
      await b.click('nav [data-page=health]');
      await b.waitForSelector('#records article:has-text("120 克")');
      assert.equal(await b.locator('#records article').count(), 1);
      await b.click('nav [data-page=group]');
      await b.click('#switchRoom');
      await b.waitForSelector('#myRooms .room-list-item');
      assert.equal(await b.isVisible('#guide'), false);
      assert.equal(await b.locator('#myRooms button:has-text("删除")').count(), 0);
      assert.equal(await b.locator('#meet #returnRoom').count(), 0);
      assert.equal(await b.locator('#myRooms #returnRoom').innerText(), '返回房间');
      await b.click('#returnRoom');
      await b.locator('#roomHistory button:has-text("记入饮食")').first().click();
      await b.locator('#importList input[type=checkbox]').first().check();
      await b.locator('#importList input[type=number]').first().fill('120');
      await b.click('#importSave');
      await b.waitForSelector('#importDlg', { state: 'hidden' });
      await b.click('nav [data-page=health]');
      await b.waitForSelector('#records article:has-text("120 克")');
      assert.equal(await b.locator('#records article').count(), 1);
      await b.click('#security');
      await b.fill('#securityPassword', 'demoonly');
      await b.fill('#securityQuestion', '测试问题');
      await b.fill('#securityAnswer', '测试答案');
      await b.click('#securitySave');
      await b.waitForSelector('#securityDlg', { state: 'hidden' });
      await b.evaluate(async () => {
        user.token = 'expired';
        await health();
      });
      await b.waitForSelector('#auth[open]');
      assert.equal(await b.locator('#records article').count(), 0);
      const username = await b.inputValue('#name');
      await b.click('#forgot');
      assert.equal(await b.getAttribute('#recoverAnswer', 'type'), 'password');
      await b.fill('#recoverName', username);
      await b.click('#loadQuestion');
      await b.waitForSelector('#recoverQuestion:has-text("测试问题")');
      await b.fill('#recoverName', 'another');
      assert.equal(await b.textContent('#recoverQuestion'), '');
      if (errors.length) throw Error(errors.join(','));
      console.log(
        'PASS Edge: guest search, combo swap, signup, budget, favorites, recommendations, portion, health charts, wheel, text/ocr record, join, dish feedback, vote, save',
      );
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
