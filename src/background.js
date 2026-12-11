// Resolves lnkd.in short links (the content script can't fetch cross-origin)
// and opens the list when the toolbar button is clicked.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// After an install, update or reload, open LinkedIn tabs still run the old
// copy of the content script, which can't reach the extension any more.
// Start the new copy there so nobody has to refresh.
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: 'https://*.linkedin.com/*' });
  for (const t of tabs) {
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['src/content.js'] }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'resolve-link') {
    resolveLink(msg.url).then((url) => sendResponse({ url }), () => sendResponse({ url: null }));
    return true;
  }
  return false;
});

const OWN_HOSTS = /(^|\.)(linkedin\.com|licdn\.com|lnkd\.in|w3\.org)$/i;
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };

/** Pick the real destination out of LinkedIn's "You're leaving LinkedIn" page. */
function targetFromInterstitial(html) {
  const unescape = (u) => u.replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#x3D;/gi, '=');
  // The "continue" link is tagged external_url_click.
  const tagged = html.match(/<a\b[^>]*data-tracking-control-name="external_url_click"[^>]*>/i);
  if (tagged) {
    const m = tagged[0].match(/href="(https?:\/\/[^"]+)"/i);
    if (m && !OWN_HOSTS.test(hostOf(unescape(m[1])))) return unescape(m[1]);
  }
  // Otherwise the first link that isn't LinkedIn's own (skip stylesheets on static.licdn.com).
  for (const m of html.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"/gi)) {
    const u = unescape(m[1]);
    if (!OWN_HOSTS.test(hostOf(u))) return u;
  }
  return null;
}

async function resolveLink(url) {
  if (!/^https:\/\/lnkd\.in\/[\w-]+/.test(url)) return null;
  for (const credentials of ['omit', 'include']) {
    try {
      const res = await fetch(url, { redirect: 'follow', credentials });
      if (!OWN_HOSTS.test(hostOf(res.url))) return res.url; // redirected straight to the site
      if (/(^|\.)linkedin\.com$/.test(hostOf(res.url)) && !/\/(authwall|login|checkpoint)/.test(res.url)) return res.url; // a LinkedIn page (post, job)
      const target = targetFromInterstitial(await res.text());
      if (target) return target;
    } catch (e) { /* try again with cookies */ }
  }
  return null;
}
