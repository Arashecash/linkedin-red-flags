/*
 * LinkedIn red flags: a 🚩 button on every feed post. Flagging saves the
 * post's author (person or company page) and the outside links it shares
 * (job boards, forms, lnkd.in short links resolved to their target). Any
 * later post from that author, or sharing one of those links, gets a red
 * banner and is dimmed. The list lives in chrome.storage.local and can be
 * edited on the options page.
 */
(function (root) {
  'use strict';
  if (!/(^|\.)linkedin\.com$/.test(location.hostname) || window.top !== window || root.__redFlags) return;
  const DEFAULTS = { enabled: true, dim: true };
  // Each copy of this script tags what it adds. When the extension is
  // reloaded or updated, the old copy keeps running in open tabs but can't
  // reach chrome.* any more ("Extension context invalidated"); it then
  // removes its own buttons and the new copy takes over.
  const INST = Math.random().toString(36).slice(2, 10);
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  let dead = false;

  const POST_SEL = [
    '[componentkey^="update-card"]',           // feed, 2026 layout
    '[data-urn^="urn:li:activity"]',            // older layout
    '[data-id^="urn:li:activity"]',
    'div.feed-shared-update-v2',
  ].join(',');
  const SOCIAL_RE = /\b(likes? this|liked|loves? this|commented|reposted|celebrates?|supports?|finds? this|follows|is interested|replied|insightful|funny|curious)\b|\b(beğendi|yorum yaptı|paylaştı)\b/i;
  // Hosts shared by everybody: match these by full URL only, never by host.
  const GENERIC_HOSTS = /(^|\.)(forms\.gle|docs\.google\.com|drive\.google\.com|bit\.ly|tinyurl\.com|t\.co|lnkd\.in|wa\.me|whatsapp\.com|t\.me|telegram\.me|calendly\.com|linktr\.ee|forms\.office\.com|typeform\.com|jotform\.com|google\.com|youtube\.com|youtu\.be|github\.com|medium\.com|instagram\.com|facebook\.com|x\.com|twitter\.com)$/i;

  let flags = {};          // key -> entry (see toggle())
  let version = 0;         // bumped on every reload of flags/settings
  let settings = {};
  let linkIndex = new Map(); // normalized url or host -> key of the entry that reported it
  const resolved = new Map(); // lnkd.in url -> target url (or null)

  // ------------------------------------------------------------ helpers
  function normUrl(u) {
    try {
      const x = new URL(u, location.href);
      for (const k of Array.from(x.searchParams.keys())) if (/^utm_|^trk|^ref|^source$|^lipi|^rcm$/i.test(k)) x.searchParams.delete(k);
      x.hash = '';
      return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + (x.search || '')).toLowerCase();
    } catch (e) { return ''; }
  }
  // Sites where every subdomain belongs to someone else: match the full host, never the parent.
  const SHARED_PARENTS = /(^|\.)(notion\.site|github\.io|gitlab\.io|vercel\.app|netlify\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|onrender\.com|glitch\.me|wixsite\.com|blogspot\.com|wordpress\.com|substack\.com|myshopify\.com|webflow\.io|framer\.app|framer\.website|carrd\.co|azurewebsites\.net|cloudfront\.net|myworkdayjobs\.com|bamboohr\.com|breezy\.hr|recruitee\.com|teamtailor\.com|zohorecruit\.com|freshteam\.com|icims\.com|jobs\.personio\.de|jobs\.personio\.com)$/i;
  // Job boards that put the company in the first path segment (jobs.lever.co/acme/…).
  const ATS_PATH = /^(jobs\.lever\.co|boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.ashbyhq\.com|apply\.workable\.com|jobs\.smartrecruiters\.com|careers\.smartrecruiters\.com|jobs\.jobvite\.com|wellfound\.com|angel\.co|ats\.rippling\.com)$/i;
  // Country endings made of two parts (co.uk, com.tr…): the site name is the label before them.
  const TWO_PART_TLD = /\.(co|com|net|org|ac|gov|edu)\.(uk|au|in|nz|za|br|tr|mx|jp|cn|sg|my|pk|ng|id|eg|sa|ir|ph|vn|kr|ar|co|hk|tw|il|ua|ke|gh|bd|lk|pe|ec|ve|uy|py|bo|th)$/i;
  function siteOf(host) {
    const parts = host.split('.');
    if (parts.length <= 2) return host;
    return parts.slice(TWO_PART_TLD.test(host) ? -3 : -2).join('.');
  }
  /**
   * What identifies the owner of a link: the whole site (career.x.com and
   * apply.x.com are both x.com), the full host on shared platforms, the
   * company path on job boards, or nothing for sites everybody uses.
   */
  function ownerOf(u) {
    const h = hostOf(u);
    if (!h || GENERIC_HOSTS.test(h)) return '';
    if (ATS_PATH.test(h)) {
      let seg = '';
      try { seg = (new URL(u).pathname.split('/').filter(Boolean)[0] || '').toLowerCase(); } catch (e) { /* ignore */ }
      if (h === 'wellfound.com' || h === 'angel.co') { try { seg = new URL(u).pathname.split('/').filter(Boolean).slice(0, 2).join('/').toLowerCase(); } catch (e) { /* ignore */ } }
      return seg ? `${h}/${seg}` : '';
    }
    if (SHARED_PARENTS.test(h)) return h;
    return siteOf(h);
  }
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };

  function actorKey(href) {
    let m = href.match(/linkedin\.com\/(in|company|school|showcase)\/([^/?#]+)/i) || href.match(/^\/(in|company|school|showcase)\/([^/?#]+)/i);
    if (!m) return null;
    const type = m[1].toLowerCase() === 'in' ? 'in' : 'company';
    return { key: `${type}:${decodeURIComponent(m[2]).toLowerCase()}`, type, id: decodeURIComponent(m[2]), url: `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}/` };
  }

  /** The post's author, skipping "X likes this / commented" headers. */
  function authorOf(post) {
    const menu = post.querySelector('button[aria-label^="Open control menu for post by"]');
    const menuName = menu ? menu.getAttribute('aria-label').replace(/^Open control menu for post by\s*/i, '').trim().toLowerCase() : '';
    let fallback = null;
    for (const a of post.querySelectorAll('a[href*="/in/"], a[href*="/company/"], a[href*="/school/"], a[href*="/showcase/"]')) {
      const k = actorKey(a.getAttribute('href') || '');
      if (!k) continue;
      const ctx = ((a.parentElement || a).innerText || '').replace(/\s+/g, ' ').trim();
      if (SOCIAL_RE.test(ctx) && !/•/.test(ctx)) continue; // "somayeh commented" header
      const label = ((a.innerText || '') + ' ' + (a.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
      const name = label.split('•')[0].replace(/View |’s profile|'s profile|\b(Verified|Profile|1st|2nd|3rd\+?|Premium)\b/g, '').replace(/\s+/g, ' ').trim();
      if (menuName && label.toLowerCase().includes(menuName)) return Object.assign(k, { name: name || menuName });
      if (!fallback) fallback = Object.assign(k, { name: name || k.id });
      else if (!fallback.name && name && fallback.key === k.key) fallback.name = name;
      if (!menuName) break;
    }
    if (fallback && menuName && fallback.name === fallback.id) fallback.name = menu.getAttribute('aria-label').replace(/^Open control menu for post by\s*/i, '').trim();
    return fallback;
  }

  const OWN_HOST = /(^|\.)(linkedin\.com|licdn\.com)$/i;
  /** LinkedIn sometimes wraps outside links: /redir/redirect?url=…, /safety/go?url=… */
  function unwrap(h) {
    try {
      const u = new URL(h);
      if (OWN_HOST.test(u.hostname) && /^\/(redir\/redirect|safety\/go)/.test(u.pathname)) {
        const inner = u.searchParams.get('url') || u.searchParams.get('u');
        if (inner && /^https?:/i.test(inner)) return inner;
      }
    } catch (e) { /* not a URL */ }
    return h;
  }
  /** Outside links in a post: real links, wrapped links, and URLs only written as text. */
  function outsideLinks(post) {
    const out = new Set();
    const add = (raw) => {
      let h = unwrap(String(raw).trim().replace(/[).,;:!?…"'»]+$/, ''));
      if (!/^https?:/i.test(h)) h = 'https://' + h;
      const host = hostOf(h);
      if (!host || !host.includes('.')) return;
      if (OWN_HOST.test(host) && !/\/jobs\/view\//.test(h)) return;
      if (/^lnkd\.in$/.test(host) && /^\/p\//.test(new URL(h).pathname)) return; // short link to a LinkedIn post, not a job site
      out.add(h.split('#')[0]);
    };
    for (const a of post.querySelectorAll('a[href]')) {
      if (a.closest('[data-red-flags-ui]')) continue;
      if (/^https?:/.test(a.href)) add(a.href);
    }
    const text = post.innerText || '';
    for (const m of text.matchAll(/\b(?:https?:\/\/|www\.|lnkd\.in\/)[^\s<>"']+/gi)) {
      if (/…|\.\.\./.test(m[0]) || text[m.index + m[0].length] === '…') continue; // shortened for display
      add(m[0]);
    }
    return Array.from(out).slice(0, 20);
  }

  async function resolveShort(url) {
    if (!/lnkd\.in\//.test(url)) return url;
    if (resolved.has(url)) return resolved.get(url);
    resolved.set(url, null);
    try {
      const r = await chrome.runtime.sendMessage({ type: 'resolve-link', url });
      resolved.set(url, (r && r.url) || null);
    } catch (e) { /* keep null */ }
    return resolved.get(url);
  }

  function indexLink(u, key) {
    const h = hostOf(u);
    if (!h || OWN_HOST.test(h) && !/\/jobs\/view\//.test(u)) return;
    const n = normUrl(u);
    if (n) linkIndex.set('u:' + n, key);
    const owner = !OWN_HOST.test(h) && ownerOf(u);
    if (owner) linkIndex.set('o:' + owner, key);
  }
  function rebuildIndex() {
    linkIndex = new Map();
    for (const [key, f] of Object.entries(flags)) for (const u of f.links || []) indexLink(u, key);
  }

  /**
   * Version 1.0.1 and older could save LinkedIn's own stylesheet host
   * (static.licdn.com) instead of the real site behind an lnkd.in link.
   * Drop those and look the short links up again.
   */
  let repairing = false;
  async function repairFlags() {
    if (repairing) return;
    const broken = Object.values(flags).filter((f) => (f.links || []).some((u) => OWN_HOST.test(hostOf(u)) && !/\/jobs\/view\//.test(u)));
    if (!broken.length) return;
    repairing = true;
    try {
      const fixed = {};
      for (const f of broken) {
        const keep = f.links.filter((u) => !(OWN_HOST.test(hostOf(u)) && !/\/jobs\/view\//.test(u)));
        for (const u of keep.filter((x) => /lnkd\.in\//.test(x))) {
          const t = await resolveShort(u);
          if (t && !keep.includes(t)) keep.push(t);
        }
        fixed[f.key] = keep;
      }
      const cur = (await chrome.storage.local.get('flags')).flags || {};
      for (const [k, links] of Object.entries(fixed)) if (cur[k]) cur[k].links = links;
      await chrome.storage.local.set({ flags: cur });
    } finally { repairing = false; }
  }

  async function load() {
    const s = await chrome.storage.local.get(['flags', 'settings']);
    flags = s.flags || {};
    settings = Object.assign({}, DEFAULTS, s.settings || {});
    rebuildIndex();
    version++;
    if (alive()) repairFlags().catch(() => {});
  }

  /** Why this post is flagged, or null. */
  async function reasonFor(post, author) {
    if (author && flags[author.key]) return { key: author.key, why: `${flags[author.key].type === 'company' ? 'Page' : 'Account'} you reported` };
    if (!linkIndex.size) return null;
    if (!/hiring|apply|job|position|vacanc|recruit|opening|role|salary|remote|developer|engineer|\$\s?\d/i.test(post.innerText || '')) return null;
    for (const raw of outsideLinks(post)) {
      const target = /lnkd\.in\//.test(raw) ? await resolveShort(raw) : raw;
      for (const u of [raw, target].filter(Boolean).filter((x) => !(OWN_HOST.test(hostOf(x)) && !/\/jobs\/view\//.test(x)))) {
        const owner = ownerOf(u);
        const k = linkIndex.get('u:' + normUrl(u)) || (owner && linkIndex.get('o:' + owner));
        if (k && flags[k]) return { key: k, why: `Shares a link from a post you reported (${owner || hostOf(u)})` };
      }
    }
    return null;
  }

  // ----------------------------------------------------------------- UI
  const CSS = `
    .rf-flag-btn{all:unset;box-sizing:border-box;position:absolute;width:28px;height:28px;border-radius:50%;
      display:flex;align-items:center;justify-content:center;cursor:pointer;background:#fbe9e7;color:#c0392b;
      opacity:.7;transition:opacity .15s,background .15s,transform .15s}
    .rf-flag-btn:hover{opacity:1;transform:scale(1.08)}
    .rf-flag-btn:focus-visible{outline:2px solid #0a66c2;outline-offset:2px}
    .rf-flag-btn[aria-pressed="true"]{background:#ae2e24;color:#fff;opacity:1}
    .rf-flag-btn svg{width:14px;height:14px;display:block}
    .rf-flag-btn.rf-busy{opacity:1;animation:rf-pulse .8s ease-in-out infinite}
    @keyframes rf-pulse{50%{transform:scale(.85)}}
    .rf-banner{font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:#ae2e24;color:#fff;padding:8px 12px;
      border-radius:8px 8px 0 0;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .rf-banner b{font-weight:700} .rf-banner span{opacity:.9;flex:1;min-width:140px}
    .rf-banner button{all:unset;cursor:pointer;font-weight:600;text-decoration:underline;font-size:12px}
    .rf-dim > :not(.rf-banner):not(.rf-flag-btn){opacity:.35;filter:grayscale(1)}
    .rf-dim:hover > :not(.rf-banner){opacity:1;filter:none}
  `;
  const FLAG_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 1.5a.75.75 0 0 1 .75.75V3h7.9a.6.6 0 0 1 .5.93L10.9 6l1.25 2.07a.6.6 0 0 1-.5.93h-7.9v5.25a.75.75 0 0 1-1.5 0v-12A.75.75 0 0 1 3 1.5z"/></svg>';
  function injectCss() {
    if (document.getElementById('rf-css')) return;
    const st = document.createElement('style');
    st.id = 'rf-css';
    st.textContent = CSS;
    document.documentElement.appendChild(st);
  }

  const SIZE = 28, GAP = 6;
  /**
   * Pin the button left of the ··· menu, centred on it. If something else
   * sits there (the "+ Follow" button on search results), move further left
   * until the spot is free. Top right of the post when there's no menu.
   */
  function placeButton(post, btn) {
    if (btn.parentElement !== post) post.appendChild(btn);
    if (getComputedStyle(post).position === 'static') post.style.position = 'relative';
    const menu = post.querySelector('button[aria-label^="Open control menu for post by"]');
    const pr = post.getBoundingClientRect();
    const mr = menu && menu.getBoundingClientRect();
    let top = 12, right = 52;
    if (mr && mr.width) {
      const y1 = mr.top + (mr.height - SIZE) / 2, y2 = y1 + SIZE;
      let x2 = mr.left - 4;
      const others = Array.from(post.querySelectorAll('button, a, [role="button"]'))
        .filter((el) => el !== menu && !btn.contains(el) && !el.closest('[data-red-flags-ui]'))
        .map((el) => el.getBoundingClientRect())
        // Small controls on the right half only: never the wide author link.
        .filter((r) => r.width && r.height && r.width < 220 && r.left > pr.left + pr.width / 2 && r.bottom > y1 && r.top < y2);
      for (let i = 0; i < 6; i++) {
        const hit = others.find((r) => r.left < x2 && r.right > x2 - SIZE);
        if (!hit) break;
        x2 = hit.left - GAP;
      }
      top = y1 - pr.top - post.clientTop;
      right = pr.right - x2 - (post.offsetWidth - post.clientWidth - post.clientLeft);
    }
    const t = `${Math.round(top)}px`, r = `${Math.round(right)}px`;
    if (btn.style.top !== t) btn.style.top = t;
    if (btn.style.right !== r) btn.style.right = r;
  }
  const sizeWatch = new ResizeObserver((entries) => {
    for (const e of entries) { const b = e.target.querySelector(':scope > .rf-flag-btn'); if (b) placeButton(e.target, b); }
  });

  function fmtDate(t) { return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); }


  async function decorate(post) {
    if (!settings.enabled) return;
    const existing = post.querySelector(':scope > .rf-flag-btn');
    // Re-check when the flags change or the post shows new links (e.g. after "…more").
    const sig = `${version}|${outsideLinks(post).join(' ')}`;
    if (post.dataset.rfVer === sig && post.dataset.rfInst === INST && existing) { placeButton(post, existing); return; }
    const author = authorOf(post);
    if (!author) return; // not rendered yet: try again on the next change
    post.dataset.rfVer = sig;
    post.dataset.rfInst = INST;
    post.dataset.rfAuthor = author.key;

    let btn = post.querySelector(':scope > .rf-flag-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rf-flag-btn';
      btn.innerHTML = FLAG_SVG;
      btn.setAttribute('data-red-flags-ui', INST);
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); safely(() => toggle(post)); });
      post.appendChild(btn);
      sizeWatch.observe(post);
    }
    const reason = await reasonFor(post, author);
    const own = !!flags[author.key];
    if (btn.getAttribute('aria-pressed') !== String(own)) btn.setAttribute('aria-pressed', String(own));
    const label = own ? `Unflag ${author.name}` : `Red-flag ${author.name}`;
    if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
    btn.title = own ? `Flagged. Click to remove ${author.name} from your red-flag list` : `Red-flag ${author.name}: their future posts and posts with the links in this one get marked`;

    let banner = post.querySelector(':scope > .rf-banner');
    if (reason) {
      const f = flags[reason.key];
      if (!banner) {
        banner = document.createElement('div');
        banner.className = 'rf-banner';
        banner.setAttribute('data-red-flags-ui', INST);
        post.insertBefore(banner, post.firstChild);
      }
      const sig = `${reason.key}|${reason.why}|${f.flaggedAt}`;
      if (banner.dataset.sig === sig) { post.classList.toggle('rf-dim', !!settings.dim); placeButton(post, btn); return; }
      banner.dataset.sig = sig;
      banner.textContent = '';
      const b = document.createElement('b');
      b.textContent = '🚩 Red flag';
      const s = document.createElement('span');
      s.textContent = `${reason.why}: ${f.name} · ${fmtDate(f.flaggedAt)}${f.note ? ' · ' + f.note : ''}`;
      banner.append(b, s);
      if (reason.key === author.key) {
        const un = document.createElement('button');
        un.textContent = 'Remove flag';
        un.onclick = (e) => { e.preventDefault(); e.stopPropagation(); safely(() => unflag(reason.key)); };
        banner.append(un);
      }
      post.classList.toggle('rf-dim', !!settings.dim);
    } else {
      if (banner) banner.remove();
      post.classList.remove('rf-dim');
    }
    placeButton(post, btn);
  }

  /** Open the post's "…more" so links in the hidden part of the text get saved too. */
  async function expandMore(post) {
    const more = Array.from(post.querySelectorAll('button, [role="button"]')).find((b) => {
      if (b.closest('[data-red-flags-ui]')) return false;
      const t = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
      const label = b.getAttribute('aria-label') || '';
      return /^(…|\.\.\.)?\s*(see |show )?more$/i.test(t) || /\b(see|show) more\b/i.test(label) || /see-more|show-more/.test(b.className || '');
    });
    if (!more) return;
    more.click();
    await new Promise((r) => setTimeout(r, 400));
  }

  async function toggle(post) {
    const author = authorOf(post);
    if (!author) return;
    if (flags[author.key]) return unflag(author.key);
    const btn = post.querySelector(':scope > .rf-flag-btn');
    if (btn) btn.classList.add('rf-busy');
    try {
      await expandMore(post);
      const links = [];
      for (const raw of outsideLinks(post)) {
        links.push(raw);
        if (/lnkd\.in\//.test(raw)) {
          const t = await resolveShort(raw);
          if (t && t !== raw && !(OWN_HOST.test(hostOf(t)) && !/\/jobs\/view\//.test(t))) links.push(t);
        }
      }
      const textEl = post.querySelector('[data-testid="expandable-text-box"], .update-components-text, .feed-shared-text') || post;
      const snippet = (textEl.innerText || '').replace(/\s+/g, ' ').replace(/^Feed post\s*/, '').slice(0, 140);
      const postLink = post.querySelector('a[href*="/feed/update/"], a[href*="/posts/"]');
      const entry = {
        key: author.key, type: author.type === 'in' ? 'person' : 'company', id: author.id, name: author.name, url: author.url,
        flaggedAt: Date.now(), links: Array.from(new Set(links)), snippet, postUrl: postLink ? postLink.href : '',
      };
      const cur = (await chrome.storage.local.get('flags')).flags || {};
      cur[author.key] = entry;
      await chrome.storage.local.set({ flags: cur });
    } finally { if (btn) btn.classList.remove('rf-busy'); }
  }

  async function unflag(key) {
    const cur = (await chrome.storage.local.get('flags')).flags || {};
    delete cur[key];
    await chrome.storage.local.set({ flags: cur });
  }

  // ------------------------------------------------- reload / update
  /** Remove UI added by copies of this script other than `keep` (or by all copies). */
  function removeUi(which) {
    const mine = (el) => el.getAttribute('data-red-flags-ui') === INST;
    document.querySelectorAll('[data-red-flags-ui]').forEach((el) => { if (which === 'all' || (which === 'mine') === mine(el)) el.remove(); });
    document.querySelectorAll('[data-rf-inst]').forEach((p) => {
      if (which === 'all' || (which === 'mine') === (p.dataset.rfInst === INST)) {
        p.classList.remove('rf-dim');
        delete p.dataset.rfVer; delete p.dataset.rfInst; delete p.dataset.rfAuthor;
      }
    });
  }
  function teardown() {
    if (dead) return;
    dead = true;
    if (observer) observer.disconnect();
    sizeWatch.disconnect();
    clearTimeout(timer);
    removeUi('mine');
  }
  function notice(text) {
    const n = document.createElement('div');
    n.setAttribute('data-red-flags-ui', 'notice');
    n.textContent = text;
    n.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1f2937;color:#fff;' +
      'font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;padding:10px 16px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25)';
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 6000);
  }
  /** Run a click handler; if the extension was reloaded meanwhile, explain instead of throwing. */
  async function safely(fn) {
    if (!alive()) { teardown(); notice('LinkedIn Red Flags was updated. Refresh this page to use it.'); return; }
    try { await fn(); } catch (e) {
      if (!alive() || /context invalidated/i.test(String(e && e.message))) { teardown(); notice('LinkedIn Red Flags was updated. Refresh this page to use it.'); }
      else throw e;
    }
  }

  // ---------------------------------------------------------- scanning
  let timer = null;
  function scanSoon() {
    clearTimeout(timer);
    timer = setTimeout(scan, 300);
  }
  function scan() {
    if (dead) return;
    if (!alive()) return teardown();
    if (!settings.enabled) {
      document.querySelectorAll('.rf-flag-btn, .rf-banner').forEach((e) => e.remove());
      document.querySelectorAll('.rf-dim').forEach((e) => e.classList.remove('rf-dim'));
      return;
    }
    injectCss();
    const posts = Array.from(document.querySelectorAll(POST_SEL)).filter((p) => !p.parentElement.closest(POST_SEL));
    for (const p of posts) decorate(p).catch(() => {});
  }

  chrome.storage.onChanged.addListener(async (ch) => {
    if (dead || (!ch.flags && !ch.settings)) return;
    try { await load(); } catch (e) { return teardown(); }
    scan();
  });

  let observer = null;
  removeUi('others'); // left behind by an older copy of the extension
  load().then(() => {
    scan();
    observer = new MutationObserver((muts) => {
      if (!alive()) return teardown();
      // Ignore changes we made ourselves (buttons, banners).
      const theirs = muts.some((m) => !(m.target.closest && m.target.closest('[data-red-flags-ui]')) &&
        Array.from(m.addedNodes).some((n) => !(n.nodeType === 1 && n.hasAttribute('data-red-flags-ui'))));
      if (theirs) scanSoon();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }).catch(teardown);

  root.__redFlags = { authorOf, outsideLinks, scan, normUrl, ownerOf };
})(globalThis);
