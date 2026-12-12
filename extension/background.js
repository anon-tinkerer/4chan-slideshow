// Service worker. Starts the slideshow on a toolbar click, and does the few things a page script can't:
// downloads and opening the settings page. Until the button is clicked the extension does nothing on a page.

// The list of sites where the button does nothing, and the video hosts, live in site-patterns.js.
try {
  importScripts('media/site-patterns.js');
} catch (err) {
  console.warn('[Slideshow] Could not read site-patterns.js:', err);
}

// An earlier version saved slideshow positions here; they're kept in the page now. Removed on install or update.
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove('positions'));

// Injected in this order on every click. When adding a file to the slideshow, add it here.
const CONTENT_FILES = [
  'shared/settings.js',
  'media/skip-rules.js',
  'media/site-patterns.js',
  'media/extract.js',
  'paging/next-page.js',
  'paging/loader.js',
  'viewer/styles.js',
  'viewer/controls.js',
  'viewer/viewer.js',
  'viewer/start.js',
];

chrome.action.onClicked.addListener((tab) => {
  if (isTurnedOff(tab.url)) {
    flashBadge(tab.id, 'OFF', '#5f6368', 'The slideshow is turned off on this site');
    return;
  }
  // Called right away (no await before it) so the click can still count as a user gesture on the page,
  // which lets the slideshow go fullscreen and play sound immediately.
  chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES }).then(
    (results) => {
      // start.js hands back what happened: 'opened', 'closed', or 'empty' when the page has nothing to show.
      if (results?.[0]?.result === 'empty') flashBadge(tab.id, '0', '#5f6368', 'No images or videos on this page');
    },
    (err) => {
      // Browser pages, the web store and similar can't run extensions.
      console.warn('[Slideshow] Cannot run on this page:', err.message);
      flashBadge(tab.id, '!', '#b3261e', "The slideshow can't run on this page");
    },
  );
});

function isTurnedOff(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  const sites = globalThis.ContentSlideshow?.SITE_RULES?.turnedOffSites || [];
  return sites.some((pattern) => pattern.test(host));
}

// A short note on the toolbar button, gone after a few seconds.
const badgeTimers = new Map();
function flashBadge(tabId, text, color, title) {
  clearTimeout(badgeTimers.get(tabId));
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setTitle({ tabId, title }).catch(() => {});
  badgeTimers.set(
    tabId,
    setTimeout(() => {
      badgeTimers.delete(tabId);
      chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      chrome.action.setTitle({ tabId, title: 'Start slideshow' }).catch(() => {});
    }, 4000),
  );
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === 'download') {
    download(message.url, message.filename).then(
      () => reply({ ok: true }),
      (err) => reply({ ok: false, error: err.message }),
    );
    return true; // reply comes later
  }
  if (message?.type === 'hosted-video') {
    hostedVideoFile(message.host, message.id).then(
      (file) => reply({ ok: true, ...file }),
      (err) => reply({ ok: false, error: err.message }),
    );
    return true;
  }
  if (message?.type === 'open-settings') {
    chrome.runtime.openOptionsPage();
    reply({ ok: true });
  }
  return false;
});

// The file of a video on a video host (site-patterns.js → videoHosts). Pages can't ask the hosts themselves:
// only the extension may read them (host_permissions in manifest.json).
async function hostedVideoFile(hostName, id) {
  const host = globalThis.ContentSlideshow?.SITE_RULES?.videoHosts?.find((h) => h.name === hostName);
  // Ids go into addresses: letters, digits and a few safe signs only.
  if (!host || typeof id !== 'string' || !/^[A-Za-z0-9._~/-]{1,200}$/.test(id) || id.includes('..')) {
    throw new Error('Unknown video');
  }
  const json = async (url) => JSON.parse(await fetchText(url));
  const file = await host.findFile(id, { text: fetchText, json });
  if (!file?.url) throw new Error(`${hostName} has no video file for this link`);
  return file;
}

// One try: a video that fails is skipped (the message says why).
async function fetchText(url) {
  const host = new URL(url).host;
  let res;
  try {
    res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  } catch {
    throw new Error(`${host} didn't answer`);
  }
  if (!res.ok) throw new Error(`${host} answered HTTP ${res.status}`);
  return res.text();
}

async function download(url, name) {
  const filename = safeFileName(name, url);
  if (filename) {
    try {
      return await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
    } catch {
      // Name refused by the browser: fall back to the name from the address.
    }
  }
  return chrome.downloads.download({ url, conflictAction: 'uniquify' });
}

// The original file name (4chan keeps it next to the file), made safe for the file system.
function safeFileName(name, url) {
  if (!name) return null;
  let clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 180);
  if (!clean) return null;
  const urlExt = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)?.[1];
  if (urlExt && !new RegExp(`\\.${urlExt}$`, 'i').test(clean)) clean += `.${urlExt}`;
  return clean;
}
