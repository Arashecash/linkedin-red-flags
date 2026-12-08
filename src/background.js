// Resolves lnkd.in short links (the content script can't fetch cross-origin)
// and opens the list when the toolbar button is clicked.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'resolve-link') {
    resolveLink(msg.url).then((url) => sendResponse({ url }), () => sendResponse({ url: null }));
    return true;
  }
  return false;
});

async function resolveLink(url) {
  if (!/^https:\/\/lnkd\.in\/[\w-]+/.test(url)) return null;
  const res = await fetch(url, { redirect: 'follow', credentials: 'omit' });
  if (!/lnkd\.in/.test(res.url)) return res.url;
  // LinkedIn shows an interstitial page that holds the real link.
  const html = await res.text();
  const m = html.match(/href="(https?:\/\/(?!lnkd\.in|[\w.]*linkedin\.com)[^"]+)"/);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}
