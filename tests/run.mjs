// End-to-end test: loads the unpacked extension in Chrome for Testing and
// serves tests/fixtures/feed.html as https://www.linkedin.com/feed/ through
// request interception, so the real content script runs on it.
//
//   npm i
//   CHROME=/path/to/chrome-for-testing node tests/run.mjs
//
// Branded Google Chrome ignores --load-extension since v137, so use Chrome
// for Testing or Chromium.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const extPath = path.resolve(here, '..');
const FEED = fs.readFileSync(path.join(here, 'fixtures/feed.html'), 'utf8');
const FEED_URL = 'https://www.linkedin.com/feed/';

let checks = 0, failures = 0;
const check = (name, ok, got) => { checks++; if (!ok) failures++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '  got ' + JSON.stringify(got)}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
  pipe: true,
  enableExtensions: [extPath],
  args: ['--no-sandbox'],
});
const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('src/background.js'));
const sw = await swTarget.worker();
const extId = new URL(swTarget.url()).host;
const getFlags = () => sw.evaluate(async () => (await chrome.storage.local.get('flags')).flags || {});
// Answer lnkd.in lookups locally so tests don't depend on the network.
const SHORT = { 'https://lnkd.in/diwKrvzF': 'https://apply.tonixcareers.com/apply/777', 'https://lnkd.in/zzTest01': 'https://career.tonixcareers.com/jobs' };
await sw.evaluate((map) => { self.resolveLink = async (u) => map[u] || null; }, SHORT);

// ------------------------------------------------------------ feed page
{
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url() === FEED_URL) return req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: FEED });
    if (/linkedin\.com|lnkd\.in/.test(req.url())) return req.respond({ status: 404, body: '' });
    return req.continue();
  });
  await page.goto(FEED_URL, { waitUntil: 'load' });
  await wait(800);
  const state = () => page.evaluate(() => ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => {
    const p = document.getElementById(id);
    if (!p) return null;
    const b = p.querySelector('.rf-flag-btn');
    const m = p.querySelector('button[aria-label^="Open control menu"]');
    let aligned = false;
    if (b && m) {
      const br = b.getBoundingClientRect(), mr = m.getBoundingClientRect();
      const f = p.querySelector('.follow');
      const fr = f && f.getBoundingClientRect();
      const clear = !fr || br.right <= fr.left || br.left >= fr.right;
      aligned = Math.abs((br.top + br.height / 2) - (mr.top + mr.height / 2)) <= 1.5 && br.right <= mr.left && clear &&
        (fr ? fr.left - br.right <= 8 : mr.left - br.right <= 8);
    }
    return { id, btn: b ? (b.getAttribute('aria-pressed') === 'true' ? 'on' : 'off') : '', round: !!b && getComputedStyle(b).borderRadius === '50%' && !b.textContent.trim(),
      banner: !!p.querySelector('.rf-banner'), dim: p.classList.contains('rf-dim'), aligned };
  }));
  let st = await state();
  check('a round flag icon on every post, centred with the ··· menu, never on top of Follow', st.slice(0, 4).every((x) => x.btn === 'off' && x.round && x.aligned && !x.banner), st);

  await page.click('#p1 .rf-flag-btn');
  await wait(900);
  const flags = await getFlags();
  const f = flags['in:hr-deepa-123'];
  check('flags the author, not the person who commented', f && !flags['in:somayeh-abdolvand'] && f.name === 'HR Deepa mashru' && f.type === 'person', flags);
  check('saves the links in the post', f && f.links.some((u) => u.includes('apply.tonixcareers.com/apply/123')) && f.links.some((u) => u.includes('lnkd.in/diwKrvzF')), f && f.links);

  st = await state();
  check("same author's other post gets the banner and is dimmed", st[1].banner && st[1].dim, st[1]);
  check('company page sharing the same job site gets the banner', st[2].banner, st[2]);
  const more = await page.evaluate(() => ['p6', 'p7'].map((id) => !!document.querySelector(`#${id} .rf-banner`)));
  check('also matches links LinkedIn wraps in /redir/redirect and URLs written as plain text', more[0] && more[1], more);
  const dom = await page.evaluate(() => ['p8', 'p9', 'p10'].map((id) => !!document.querySelector(`#${id} .rf-banner`)));
  check('another subdomain of a reported site matches (career.x.com after apply.x.com)', dom[0], dom);
  check('other companies on the same job board or Notion stay clean', !dom[1], dom);
  check('same company on a job board matches (jobs.lever.co/tonix)', dom[2], dom);
  const p14 = await page.evaluate(() => !!document.querySelector('#p14 .rf-banner'));
  check('a different lnkd.in link to the same site matches', p14, p14);
  await page.click('#p11 .rf-flag-btn');
  await wait(1200);
  const hidden = (await getFlags())['in:hidden-link'];
  check('flagging opens "…more" and saves the link hidden there', hidden && hidden.links.some((u) => u.includes('apply.scamsite.com')), hidden && hidden.links);
  const p12 = await page.evaluate(() => !!document.querySelector('#p12 .rf-banner'));
  check('…and other posts on the page are marked right away, no refresh', p12, p12);
  const before13 = await page.evaluate(() => !!document.querySelector('#p13 .rf-banner'));
  await page.click('#p13 .see-more');
  await wait(900);
  const after13 = await page.evaluate(() => !!document.querySelector('#p13 .rf-banner'));
  check('a post is checked again when you open its "…more"', !before13 && after13, { before13, after13 });
  check('unrelated post (Google Forms link) stays clean', !st[3].banner && st[3].btn === 'off', st[3]);
  check('flagged post shows the filled icon', st[0].btn === 'on', st[0]);
  check('icon stays beside the ··· menu under a banner', st[1].aligned && st[2].aligned, [st[1], st[2]]);

  const underBar = await page.evaluate(async () => {
    const b = document.querySelector('#p4 .rf-flag-btn');
    const tabs = document.getElementById('tabs');
    window.scrollTo(0, 0);
    const r0 = b.getBoundingClientRect();
    window.scrollBy(0, r0.top + r0.height / 2 - 30); // flag centre now behind the 60px bar
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    window.scrollTo(0, 0);
    return { onTop: tabs.contains(hit), hit: hit && (hit.id || hit.className || hit.tagName) };
  });
  check('flag scrolls under a sticky tab bar, not over it', underBar.onTop, underBar);

  await page.evaluate(() => window.addMore());
  await wait(900);
  st = await state();
  check('posts loaded while scrolling are marked too', st[4] && st[4].banner, st[4]);

  await sw.evaluate(async () => chrome.storage.local.set({ settings: { enabled: true, dim: false } }));
  await wait(600);
  st = await state();
  check('turning dimming off keeps the banner, drops the grey-out', st[1].banner && !st[1].dim, st[1]);

  await sw.evaluate(async () => chrome.storage.local.set({ settings: { enabled: false, dim: true } }));
  await wait(600);
  st = await state();
  check('turning it off removes buttons and banners', st.every((x) => x && !x.btn && !x.banner), st);
  await sw.evaluate(async () => chrome.storage.local.set({ settings: { enabled: true, dim: true } }));
  await wait(900);

  await page.evaluate(() => document.querySelector('#p2 .rf-banner button').click());
  await wait(900);
  st = await state();
  check('"Remove flag" clears every banner', st.every((x) => x && !x.banner), st);
  await page.close();
}

// ------------------------------------------- lnkd.in interstitial page
{
  // Shape of LinkedIn's "This link will take you to a page that's not on LinkedIn" page (Dec 2026).
  const html = `<!DOCTYPE html><html><head><link rel="canonical" href="https://www.linkedin.com">
    <link rel="stylesheet" href="https://static.licdn.com/aero-v1/sc/h/al2o9zrvru7aqj8e1x2rzsrca">
    <link rel="preload" href="https://static.licdn.com/aero-v1/sc/h/4rra8xgha6238pae029fa3yqe"></head><body>
    <svg xmlns="http://www.w3.org/2000/svg"></svg>
    <a class="artdeco-button artdeco-button--tertiary" data-tracking-control-name="external_url_click" data-tracking-will-navigate="" href="https://apply.jobnewspost.com/">https://apply.jobnewspost.com/</a>
    <a data-tracking-control-name="learn_more_click" href="https://www.linkedin.com/help/linkedin/answer/a1341680?trk=in_page_learn_more_click">Learn more</a></body></html>`;
  const got = await sw.evaluate((h) => targetFromInterstitial(h), html);
  check('lnkd.in page resolves to the real site, not LinkedIn\'s stylesheet host', got === 'https://apply.jobnewspost.com/', got);
  const got2 = await sw.evaluate((h) => targetFromInterstitial(h), html.replace(/data-tracking-control-name="external_url_click" /, ''));
  check('…also without the tracking attribute', got2 === 'https://apply.jobnewspost.com/', got2);
}

// ---------------------- repair flags saved by 1.0.1 with the wrong host
{
  await sw.evaluate(async () => chrome.storage.local.set({ flags: { 'in:old': { key: 'in:old', type: 'person', id: 'old', name: 'Old Entry', url: 'https://www.linkedin.com/in/old/', flaggedAt: 1,
    links: ['https://lnkd.in/depwQmfW', 'https://static.licdn.com/aero-v1/sc/h/al2o9zrvru7aqj8e1x2rzsrca', 'https://apply.tonixcareers.com/apply/123'] } } }));
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url() === FEED_URL) return req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: FEED });
    if (/linkedin\.com|lnkd\.in/.test(req.url())) return req.respond({ status: 404, body: '' });
    return req.continue();
  });
  await page.goto(FEED_URL, { waitUntil: 'load' });
  await wait(1500);
  const links = (await getFlags())['in:old'].links;
  check('old entries lose the wrong static.licdn.com link, keep the rest', !links.some((u) => u.includes('licdn')) && links.length === 2, links);
  const p3 = await page.evaluate(() => !!document.querySelector('#p3 .rf-banner'));
  check('…and still match posts sharing their job site', p3, p3);
  await page.close();
}

// ---------------------------------------------------------- options page
{
  await sw.evaluate(async () => {
    const mk = (key, type, name, t) => ({ key, type, id: key.split(':')[1], name, url: 'https://www.linkedin.com/' + (type === 'company' ? 'company/' : 'in/') + key.split(':')[1] + '/', flaggedAt: t, links: ['https://fake-jobs.example.com/a'], snippet: 'Hiring $20/hour' });
    await chrome.storage.local.set({ flags: { 'in:a': mk('in:a', 'person', 'Fake Recruiter', 2), 'company:b': mk('company:b', 'company', 'Fake Corp', 1) } });
  });
  const page = await browser.newPage();
  page.on('dialog', (d) => d.accept());
  await page.goto(`chrome-extension://${extId}/options/options.html`, { waitUntil: 'load' });
  await wait(500);
  const rows = () => page.$$eval('#list .flag', (els) => els.map((e) => e.querySelector('.who').textContent));
  let r = await rows();
  check('list shows both entries, newest first', r.length === 2 && r[0].includes('Fake Recruiter') && r[1].includes('🏢'), r);
  await page.type('#filter', 'corp');
  await wait(200);
  r = await rows();
  check('search narrows the list', r.length === 1 && r[0].includes('Fake Corp'), r);
  await page.$eval('#filter', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
  await wait(200);
  await page.click('#list .flag .remove');
  await wait(400);
  let left = Object.keys(await getFlags());
  check('Remove deletes just that entry', left.length === 1 && left[0] === 'company:b', left);

  const tmp = path.join(here, '.import-test.json');
  fs.writeFileSync(tmp, JSON.stringify({ flags: { 'in:x': { type: 'person', id: 'x', name: 'Imported Person', url: 'https://www.linkedin.com/in/x/', flaggedAt: 3, links: [] }, 'bad:y': {} } }));
  const input = await page.$('#import');
  await input.uploadFile(tmp);
  await wait(600);
  fs.unlinkSync(tmp);
  left = Object.keys(await getFlags()).sort();
  check('Import merges a backup file and skips junk', left.join() === 'company:b,in:x', left);

  await page.click('#clear');
  await wait(400);
  left = Object.keys(await getFlags());
  r = await rows();
  check('Clear all empties the list', left.length === 0 && r.length === 0, { left, r });

  await page.click('[data-setting="dim"]');
  await wait(300);
  const s = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  check('options toggles save settings', s && s.dim === false && s.enabled === true, s);
  await page.close();
}

// ------------------------------------------- extension reload/update
{
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (/invalidated/i.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url() === FEED_URL) return req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: FEED });
    if (/linkedin\.com|lnkd\.in/.test(req.url())) return req.respond({ status: 404, body: '' });
    return req.continue();
  });
  await page.goto(FEED_URL, { waitUntil: 'load' });
  await wait(800);
  const before = await page.$$eval('.rf-flag-btn', (b) => b.map((x) => x.getAttribute('data-red-flags-ui')));
  // Loading the same unpacked folder again is what "reload" does in chrome://extensions.
  const gone = new Promise((r) => browser.once('targetdestroyed', r));
  await browser.installExtension(extPath);
  await Promise.race([gone, wait(3000)]);
  const sw2Target = await browser.waitForTarget((t) => t !== swTarget && t.type() === 'service_worker' && t.url().endsWith('src/background.js'), { timeout: 10000 });
  const sw2 = await sw2Target.worker();
  await wait(1500);
  const after = await page.$$eval('.rf-flag-btn', (b) => b.map((x) => x.getAttribute('data-red-flags-ui')));
  const fresh = after.length === before.length && after.every((x) => x && !before.includes(x)) && new Set(after).size === 1;
  check('after an update, open tabs get fresh icons without a refresh (no duplicates)', fresh, { before, after });
  await page.click('#p4 .rf-flag-btn');
  await wait(900);
  const f2 = await sw2.evaluate(async () => Object.keys((await chrome.storage.local.get('flags')).flags || {}));
  check('flagging works right after the update', f2.includes('in:real-dev'), f2);
  check('no "Extension context invalidated" errors', errors.length === 0, errors);
  await page.close();
}

await browser.close();
console.log(`\n${failures ? `${failures} of ${checks} checks failed` : `All ${checks} checks passed`}`);
process.exit(failures ? 1 : 0);
