import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = process.env.FLEET_OUT || join(ROOT, '.browser-scratch');
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
async function expect(name, fn) {
  try {
    const value = await fn();
    check(name, true);
    return value;
  } catch (error) {
    check(name, false, error.message);
    return null;
  }
}

let server;
let browser;
const consoleErrors = [];
const externalRequests = [];

async function saveShot(page, name) {
  await mkdir(OUT, { recursive: true });
  const file = join(OUT, name);
  await page.screenshot({ path: file, fullPage: false });
  const stat = await import('node:fs/promises').then(fs => fs.stat(file));
  console.log(`screenshot ${name} ${stat.size} bytes`);
}

async function main() {
  server = serve();
  await new Promise(resolveServer => server.listen(0, '127.0.0.1', resolveServer));
  const origin = `http://127.0.0.1:${server.address().port}/`;
  console.log(`server ${origin}`);
  const launchOptions = { headless: true };
  if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, bypassCSP: true });
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith(origin) && !request.url().startsWith('blob:')) externalRequests.push(request.url());
  });
  await page.goto(origin, { waitUntil: 'networkidle' });

  await expect('page loads with correct title', async () => assert.equal(await page.title(), 'EmberReady'));
  await expect('default yard workbench is visible', async () => {
    assert.equal(await page.locator('#panel-yard').isVisible(), true);
    assert.match(await page.locator('#risk-summary').innerText(), /\/ 100/);
  });
  await expect('yard canvas is nonblank and varied', async () => {
    const signature = await page.locator('#yard-canvas').evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      for (let i = 0; i < data.length; i += Math.max(4, Math.floor(data.length / 4000) * 4)) colors.add(`${data[i]},${data[i+1]},${data[i+2]}`);
      return colors.size;
    });
    assert.ok(signature > 10, `only ${signature} colors`);
  });
  await expect('keyboard hazard editing updates modeled position', async () => {
    const before = await page.locator('#selected-hazard-summary').innerText();
    await page.locator('#hazard-x').fill('31.5');
    await page.locator('#hazard-x').dispatchEvent('change');
    const after = await page.locator('#selected-hazard-summary').innerText();
    assert.notEqual(after, before);
    assert.equal(Number(await page.locator('#hazard-x').inputValue()), 31.5);
  });
  await expect('nudge control moves selected hazard two feet', async () => {
    const x0 = Number(await page.locator('#hazard-x').inputValue());
    await page.locator('[data-nudge="2,0"]').click();
    const x1 = Number(await page.locator('#hazard-x').inputValue());
    assert.equal(x1, x0 + 2);
  });
  await expect('adding and removing a fuel object changes the inventory', async () => {
    const count0 = await page.locator('#zone-table tbody tr').count();
    assert.equal(count0, 3);
    await page.locator('#new-hazard-type').selectOption('woodpile');
    await page.locator('#add-hazard').click();
    assert.match(await page.locator('#selected-hazard-summary').innerText(), /Firewood pile/);
    await page.locator('#remove-hazard').click();
    assert.doesNotMatch(await page.locator('#selected-hazard-summary').innerText(), /Firewood pile: Zone/);
  });
  await expect('fire weather controls recompute the risk display', async () => {
    const before = await page.locator('#risk-summary').innerText();
    await page.locator('#wind-speed').evaluate(el => { el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    const after = await page.locator('#risk-summary').innerText();
    assert.notEqual(after, before);
    assert.match(await page.locator('#wind-speed-out').innerText(), /40 mph/);
  });
  await expect('yard mitigation checklist has ranked actionable items', async () => {
    const count = await page.locator('#yard-actions input[type="checkbox"]').count();
    assert.ok(count >= 4, `only ${count} actions`);
    assert.match(await page.locator('#yard-actions').innerText(), /Zone 0/);
  });

  await page.locator('#tab-evac').click();
  await expect('evacuation tab opens and computes a margin', async () => {
    assert.equal(await page.locator('#panel-evac').isVisible(), true);
    assert.match(await page.locator('#evac-summary').innerText(), /margin/);
  });
  await expect('floorplan canvas is nonblank and varied', async () => {
    const colors = await page.locator('#floorplan-canvas').evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      for (let i = 0; i < data.length; i += Math.max(4, Math.floor(data.length / 4000) * 4)) colors.add(`${data[i]},${data[i+1]},${data[i+2]}`);
      return colors.size;
    });
    assert.ok(colors > 8, `only ${colors} colors`);
  });
  await expect('fire origin control changes plume exposure display', async () => {
    const beforeSummary = await page.locator('#evac-summary').innerText();
    const beforeSafety = await page.locator('#room-safety').innerText();
    await page.locator('#fire-origin').selectOption('bedroomA');
    const afterSummary = await page.locator('#evac-summary').innerText();
    const afterSafety = await page.locator('#room-safety').innerText();
    assert.notEqual(afterSummary, beforeSummary);
    assert.notEqual(afterSafety, beforeSafety);
    assert.match(afterSummary, /Fire origin Bedroom A/);
    assert.match(afterSafety, /Bedroom A 0\/100/);
    await page.locator('#fire-origin').selectOption('kitchen');
  });
  await expect('smoke drift wind controls recompute corridor screening', async () => {
    const initialDirection = await page.locator('#smoke-wind-direction').inputValue();
    const beforeSummary = await page.locator('#evac-summary').innerText();
    const beforeSafety = await page.locator('#room-safety').innerText();
    await page.locator('#smoke-wind-direction').fill('270');
    await page.locator('#smoke-wind-direction').dispatchEvent('change');
    const afterSummary = await page.locator('#evac-summary').innerText();
    const afterSafety = await page.locator('#room-safety').innerText();
    assert.match(afterSummary, /toward 270 degrees/);
    assert.notEqual(afterSafety, beforeSafety);
    assert.notEqual(afterSummary, beforeSummary);
    await page.locator('#smoke-wind-speed').evaluate(el => { el.value = '27'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    assert.match(await page.locator('#smoke-wind-speed-out').innerText(), /27 mph/);
    assert.equal(await page.locator('#smoke-wind-speed').inputValue(), '27');
    await page.locator('#smoke-wind-direction').fill(initialDirection);
    await page.locator('#smoke-wind-direction').dispatchEvent('change');
    await page.locator('#smoke-wind-speed').evaluate(el => { el.value = '18'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  });
  await expect('visual alert devices improve the modeled hard of hearing case', async () => {
    const before = await page.locator('#evac-summary').innerText();
    await page.locator('#visual-alerts').check();
    const after = await page.locator('#evac-summary').innerText();
    assert.notEqual(after, before);
  });
  await expect('occupant table edits recompute assistance details', async () => {
    const firstHelper = page.locator('#occupant-table tbody tr').first().locator('select').nth(2);
    const options = await firstHelper.locator('option').count();
    assert.ok(options >= 1);
    await page.locator('#occupant-table input[type="text"]').first().fill('Edited adult');
    await page.locator('#occupant-table input[type="text"]').first().dispatchEvent('change');
    assert.match(await page.locator('#occupant-table').innerText(), /Edited adult/);
  });
  await expect('exit width edits recompute route constraints', async () => {
    const input = page.locator('#exit-table input[type="number"]').first();
    await input.fill('28');
    await input.dispatchEvent('change');
    assert.equal(Number(await input.inputValue()), 28);
  });

  await page.locator('#tab-impact').click();
  await expect('impact table renders quantitative before and after rows', async () => {
    const rows = await page.locator('#impact-table tbody tr').count();
    assert.ok(rows >= 7, `only ${rows} rows`);
    assert.match(await page.locator('#impact-table').innerText(), /Ignition risk index/);
    assert.match(await page.locator('#impact-interpretation').innerText(), /counterfactual planning estimates/i);
  });
  await expect('sensitivity charts render all four dimensions', async () => {
    const groups = await page.locator('.sensitivity-group').count();
    assert.equal(groups, 4);
  });
  await expect('household scaling input updates community comparison', async () => {
    await page.locator('#household-count').fill('100');
    await page.locator('#household-count').dispatchEvent('change');
    assert.match(await page.locator('#impact-table').innerText(), /100 households/);
  });

  await page.locator('#tab-checklist').click();
  await expect('print checklist renders household actions and blanks', async () => {
    const items = await page.locator('.print-item').count();
    assert.ok(items >= 15, `only ${items} checklist items`);
    assert.match(await page.locator('#print-sheet').innerText(), /Outdoor meeting place/);
    assert.match(await page.locator('#print-sheet').innerText(), /not to decide what to do during an active emergency/);
  });
  await expect('plain text copy control is present and actionable', async () => {
    assert.equal(await page.locator('#copy-summary').isEnabled(), true);
  });

  await page.locator('#tab-yard').click();
  await expect('keyboard arrow navigation moves to evacuation tab', async () => {
    await page.locator('#tab-yard').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#panel-evac').isVisible(), true);
    await page.locator('#tab-yard').click();
  });
  await expect('every input and button exposes an accessible name', async () => {
    const missing = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('input,select,button')) {
        if (el.hidden || el.closest('[hidden]')) continue;
        const name = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent.trim() || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent.trim());
        const wrapped = el.closest('label')?.textContent.trim();
        if (!name && !wrapped) bad.push(`${el.tagName}:${el.type}:${el.id || el.dataset.occField || el.className}`);
      }
      return bad;
    });
    assert.deepEqual(missing, []);
  });
  await expect('no external network requests occur', async () => assert.deepEqual(externalRequests, []));
  await expect('axe-core reports no WCAG A or AA violations', async () => {
    await page.addScriptTag({ content: axeSource });
    const audit = await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      return result.violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.length }));
    });
    assert.deepEqual(audit, []);
  });
  await expect('no browser console errors occur', async () => assert.deepEqual(consoleErrors, []));

  await saveShot(page, 'desktop-yard.png');
  await page.locator('#tab-evac').click();
  await saveShot(page, 'desktop-evacuation.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#tab-yard').click();
  await expect('mobile viewport has no horizontal page overflow', async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${overflow}px overflow`);
  });
  await expect('mobile yard controls remain visible and operable', async () => {
    assert.equal(await page.locator('#yard-preset').isVisible(), true);
    assert.equal(await page.locator('#add-hazard').isVisible(), true);
  });
  await saveShot(page, 'mobile-yard.png');

  const failed = results.filter(result => !result.ok);
  console.log(`browser checks: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) throw new Error(`${failed.length} browser checks failed`);
}

try {
  await main();
} finally {
  try { await browser?.close(); } catch {}
  try { server?.close(); } catch {}
}
