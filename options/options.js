(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const DEFAULTS = { enabled: true, dim: true };

  function el(tag, props, kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of kids || []) e.append(c);
    return e;
  }
  const status = (t) => { $('#status').textContent = t; };

  // ------------------------------------------------------------ settings
  async function renderSettings() {
    const s = Object.assign({}, DEFAULTS, (await chrome.storage.local.get('settings')).settings || {});
    document.querySelectorAll('[data-setting]').forEach((box) => {
      box.checked = !!s[box.dataset.setting];
      box.onchange = async () => {
        const cur = Object.assign({}, DEFAULTS, (await chrome.storage.local.get('settings')).settings || {});
        cur[box.dataset.setting] = box.checked;
        await chrome.storage.local.set({ settings: cur });
      };
    });
  }

  // --------------------------------------------------------------- list
  async function renderList() {
    const flags = (await chrome.storage.local.get('flags')).flags || {};
    const q = $('#filter').value.trim().toLowerCase();
    const list = Object.values(flags).sort((a, b) => b.flaggedAt - a.flaggedAt)
      .filter((f) => !q || JSON.stringify(f).toLowerCase().includes(q));
    $('#count').textContent = `${Object.keys(flags).length} reported`;
    const root = $('#list');
    root.textContent = '';
    if (!list.length) {
      root.append(el('p', { class: 'help', text: q ? 'No match.' : 'Nothing reported yet. Click the flag icon on a LinkedIn post.' }));
      return;
    }
    for (const f of list) {
      const hosts = Array.from(new Set((f.links || []).map((u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }).filter(Boolean)));
      root.append(el('div', { class: 'flag' }, [
        el('div', { class: 'who' }, [f.type === 'company' ? '🏢 ' : '👤 ', el('a', { href: f.url, target: '_blank', rel: 'noopener', text: f.name || f.id })]),
        el('button', { class: 'remove', text: 'Remove', title: 'Remove from the list', onclick: async () => {
          const cur = (await chrome.storage.local.get('flags')).flags || {};
          delete cur[f.key];
          await chrome.storage.local.set({ flags: cur });
        } }),
        el('div', { class: 'meta', text: `${f.type === 'company' ? 'Company page' : 'Person'} · reported ${new Date(f.flaggedAt).toLocaleDateString()}${hosts.length ? ' · links: ' + hosts.join(', ') : ''}` }),
        el('div', { class: 'snip', text: f.snippet ? `“${f.snippet}”` : '' }),
      ]));
    }
  }

  $('#filter').addEventListener('input', renderList);
  $('#clear').addEventListener('click', async () => {
    if (!confirm('Remove every reported account, page and link?')) return;
    await chrome.storage.local.set({ flags: {} });
    status('List cleared.');
  });

  // ------------------------------------------------------ export/import
  $('#export').addEventListener('click', async () => {
    const { flags = {}, settings = {} } = await chrome.storage.local.get(['flags', 'settings']);
    const blob = new Blob([JSON.stringify({ app: 'linkedin-red-flags', version: 1, flags, settings }, null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `linkedin-red-flags-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const incoming = data.flags || {};
      if (typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('no flags in this file');
      const cur = (await chrome.storage.local.get('flags')).flags || {};
      let added = 0;
      for (const [k, v] of Object.entries(incoming)) {
        if (!v || typeof v !== 'object' || !/^(in|company):/.test(k)) continue;
        if (!cur[k]) added++;
        cur[k] = Object.assign({}, v, { key: k });
      }
      await chrome.storage.local.set({ flags: cur });
      status(`Imported: ${added} new, ${Object.keys(incoming).length - added} already in the list.`);
    } catch (err) {
      status(`Couldn't import: ${err.message}`);
    }
  });

  chrome.storage.onChanged.addListener((ch) => {
    if (ch.flags) renderList();
    if (ch.settings) renderSettings();
  });
  renderSettings();
  renderList();
})();
