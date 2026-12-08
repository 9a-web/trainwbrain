/**
 * Post-fix verification harness for the coach-workflow fixes.
 * Run AFTER the frontend build and backend restart.
 *
 * Usage:
 *   QA_TOKEN=<coach bearer> AID=<athlete tg id> node qa/verify_fixes.js
 *
 * Checks (each prints PASS/FAIL with the measured evidence):
 *   V1 date hijack     – coach diary must stay on today even if the client has an
 *                        active PLAIN plan session (no `mode` field).
 *   V2 collapse        – after adding an exercise via the bottom sticky button the
 *                        new card must be OPEN (data-open="true") and not inert.
 *   V3 false red error – adding an exercise must NOT raise «укажите подходы и повторы».
 *   V4 muscle labels   – no raw english slug (legs/quads/core/…) rendered as a group label.
 *   V5 plan prefill    – opening the diary on a day the plan fills must prefill exercises.
 */
const { chromium } = require('/tmp/qa/node_modules/playwright-core');

const TOKEN = process.env.QA_TOKEN;
const AID = process.env.AID;
const BASE = 'https://trainwbrain.ru';

const results = [];
function record(id, name, pass, detail) {
  results.push({ id, name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${name}\n        ${detail}`);
}

async function collapseState(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('.ex-collapse')).map((el) => ({
    open: el.getAttribute('data-open'),
    h: Math.round(el.getBoundingClientRect().height),
    inert: el.querySelector('.ex-collapse-inner')?.hasAttribute('inert'),
  })));
}

async function diaryBody(page) {
  return page.evaluate(() => document.body.innerText);
}

(async () => {
  if (!TOKEN || !AID) { console.error('need QA_TOKEN and AID'); process.exit(2); }
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  await ctx.addInitScript(([t]) => { try { localStorage.setItem('twb_token', t); } catch (e) {} }, [TOKEN]);
  const page = await ctx.newPage();

  await page.goto(`${BASE}/coach/diary?athlete=${AID}`, { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(1500);
  const t1 = await page.locator('.selected-date-title').first().innerText().catch(() => '(n/a)');
  await page.waitForTimeout(6000);
  const t2 = await page.locator('.selected-date-title').first().innerText().catch(() => '(n/a)');
  record('V1', 'дневник не прыгает на другую дату', t1.trim() === t2.trim(),
    `через 1.5с="${t1.trim()}", через 7.5с="${t2.trim()}"`);

  const body0 = await diaryBody(page);
  const prefillBanner = /Заполнено из плана/i.test(body0);
  const exCards0 = await page.locator('[data-testid^="cd-ex-head-"]').count();
  record('V5', 'день из плана предзаполняется',
    prefillBanner || exCards0 > 0,
    `баннер="Заполнено из плана"=${prefillBanner}, карточек с упражнением=${exCards0}`);

  const rawSlug = /\b(legs|quads|core|glutes|chest|back|shoulders|biceps|triceps|calves|hamstrings|forearms)\b/i;
  const slugHit = (body0.match(rawSlug) || [])[0];
  record('V4', 'нет сырых английских групп мышц', !slugHit,
    slugHit ? `найден сырой слаг: "${slugHit}"` : 'сырых слагов не найдено');

  // --- V2/V3: add an exercise via the empty card, fill it, then add one via the
  // bottom sticky button (the path that used to collapse every card).
  const emptyCard = page.locator('[data-testid^="cd-add-exercise-"]').first();
  if (await emptyCard.count()) {
    await emptyCard.click();
    await page.waitForTimeout(1000);
    const item = page.locator('[data-testid^="ep-item-"]').first();
    if (await item.count()) {
      await item.click();
      await page.waitForTimeout(800);
      const vo = page.locator('[data-testid="ep-var-original"]');
      if (await vo.count()) { await vo.click(); await page.waitForTimeout(1200); }
      await page.waitForTimeout(1200);

      // V3: right after picking, there must be no red "укажите подходы и повторы"
      const afterPick = await diaryBody(page);
      const redErr = /укажите подходы и повторы/i.test(afterPick);
      record('V3', 'нет ложной красной ошибки при добавлении', !redErr,
        redErr ? 'баннер «укажите подходы и повторы» присутствует' : 'красного баннера нет');

      // fill the first card so the bottom button appears
      const w0 = page.locator('[data-testid="cd-set-weight-0-0"]');
      if (await w0.count()) {
        await w0.fill('60');
        await page.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
        await page.locator('[data-testid="cd-set-reps-0-0"]').fill('10');
        await page.waitForTimeout(2200);
      }

      const bottom = page.locator('[data-testid="cd-add-exercise"]');
      if (await bottom.count()) {
        await bottom.click();
        await page.waitForTimeout(1000);
        const item2 = page.locator('[data-testid^="ep-item-"]').nth(1);
        if (await item2.count()) {
          await item2.click();
          await page.waitForTimeout(800);
          const vo2 = page.locator('[data-testid="ep-var-original"]');
          if (await vo2.count()) { await vo2.click(); await page.waitForTimeout(1200); }
          await page.waitForTimeout(1500);
          const st = await collapseState(page);
          const last = st[st.length - 1];
          record('V2', 'добавленная карточка открыта', !!last && last.open === 'true' && !last.inert,
            `состояние карточек: ${JSON.stringify(st)}`);
          const after2 = await diaryBody(page);
          record('V3b', 'нет красной ошибки после второго добавления',
            !/укажите подходы и повторы/i.test(after2),
            /укажите подходы и повторы/i.test(after2) ? 'баннер присутствует' : 'баннера нет');
        }
      }
    }
  }
  await page.screenshot({ path: '/opt/trainwbrain/qa/shots/verify-fixes.png', fullPage: true });
  await browser.close();

  const failed = results.filter((r) => !r.pass);
  console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
  if (failed.length) { console.log('FAILED: ' + failed.map((f) => f.id).join(', ')); process.exit(1); }
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
