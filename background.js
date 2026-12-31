// Service worker: scopes mobile UA + strips sec-ch-ua* per tab via declarativeNetRequest,
// and manages the single 430x880 portrait companion popup window controlled by the Side Panel.
//
// Message contract:
//   GET_STATUS | ENSURE_COMPANION_WINDOW | FOCUS_COMPANION_WINDOW | CLOSE_COMPANION_WINDOW
//   SET_DEFAULT_PROFILE | ENABLE_MOBILE_TAB | DISABLE_MOBILE_TAB

const RULE_IDS = { android: 101, ios: 102 };
const ALL_RULE_IDS = [RULE_IDS.android, RULE_IDS.ios];
const KEYS = { tabs: 'mobileTabProfiles', companion: 'companionTarget', profile: 'defaultDeviceProfile' };

const USER_AGENTS = {
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  ios:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
};

const CH_HEADERS_TO_REMOVE = [
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-ch-ua-platform-version',
  'sec-ch-ua-model',
  'sec-ch-ua-full-version',
  'sec-ch-ua-full-version-list',
];

const RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'xmlhttprequest',
  'script',
  'stylesheet',
  'image',
  'font',
  'media',
  'other',
];

const normalizeProfile = (p) => (p === 'ios' ? 'ios' : 'android');

function buildMobileHeaders(profile) {
  return [
    { header: 'user-agent', operation: 'set', value: USER_AGENTS[normalizeProfile(profile)] },
    ...CH_HEADERS_TO_REMOVE.map((header) => ({ header, operation: 'remove' })),
  ];
}

async function getDefaultProfile() {
  const { [KEYS.profile]: stored } = await chrome.storage.local.get(KEYS.profile);
  return normalizeProfile(stored);
}

async function getMobileTabs() {
  const { [KEYS.tabs]: map } = await chrome.storage.session.get(KEYS.tabs);
  return map && typeof map === 'object' ? { ...map } : {};
}

async function saveMobileTabs(map) {
  await chrome.storage.session.set({ [KEYS.tabs]: map });
}

async function getCompanion() {
  const { [KEYS.companion]: target } = await chrome.storage.session.get(KEYS.companion);
  if (!target || typeof target.tabId !== 'number') return null;
  try {
    const tab = await chrome.tabs.get(target.tabId);
    return tab ? { tabId: tab.id, windowId: tab.windowId } : null;
  } catch (_) {
    await chrome.storage.session.remove(KEYS.companion);
    return null;
  }
}

async function setCompanion(target) {
  if (target) await chrome.storage.session.set({ [KEYS.companion]: target });
  else await chrome.storage.session.remove(KEYS.companion);
}

async function syncSessionRules() {
  const map = await getMobileTabs();
  const grouped = { android: [], ios: [] };

  for (const [idStr, prof] of Object.entries(map)) {
    const id = Number(idStr);
    if (Number.isInteger(id) && id >= 0) grouped[normalizeProfile(prof)].push(id);
  }

  const addRules = Object.entries(grouped)
    .filter(([, ids]) => ids.length > 0)
    .map(([prof, tabIds]) => ({
      id: RULE_IDS[prof],
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: buildMobileHeaders(prof) },
      condition: { requestDomains: ['instagram.com'], tabIds, resourceTypes: RESOURCE_TYPES },
    }));

  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ALL_RULE_IDS, addRules });
  return map;
}

async function setPageSessionFlag(tabId, profileOrNull) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: (profile) => {
        try {
          if (profile) window.sessionStorage.setItem('__ig_story_mobile_profile__', profile);
          else window.sessionStorage.removeItem('__ig_story_mobile_profile__');
        } catch (_) {}
      },
      args: [profileOrNull],
    });
  } catch (_) {}
}

async function setMobileTab(tabId, profileOrNull, reload = true) {
  const map = await getMobileTabs();
  const profile = profileOrNull ? normalizeProfile(profileOrNull) : null;
  if (profile) map[String(tabId)] = profile;
  else delete map[String(tabId)];

  await saveMobileTabs(map);
  await syncSessionRules();
  await setPageSessionFlag(tabId, profile);
  if (reload) await chrome.tabs.reload(tabId, { bypassCache: true });
  return profile;
}

async function ensureCompanionWindow(profileKey, anchorWindowId = null, focus = true) {
  const profile =
    profileKey === 'ios' || profileKey === 'android' ? profileKey : await getDefaultProfile();
  await chrome.storage.local.set({ [KEYS.profile]: profile });

  const existing = await getCompanion();
  if (existing) {
    const map = await getMobileTabs();
    if (map[String(existing.tabId)] !== profile) {
      await setMobileTab(existing.tabId, profile, true);
    }
    if (focus) await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return { tabId: existing.tabId, windowId: existing.windowId, profile, created: false };
  }

  let left = 40;
  let top = 60;
  try {
    const anchor =
      typeof anchorWindowId === 'number'
        ? await chrome.windows.get(anchorWindowId)
        : await chrome.windows.getLastFocused();
    if (anchor) {
      left = Math.max(16, (anchor.left ?? 40) + 24);
      top = Math.max(40, (anchor.top ?? 60) + 40);
    }
  } catch (_) {}

  const win = await chrome.windows.create({
    url: 'about:blank',
    type: 'popup',
    width: 430,
    height: 880,
    left,
    top,
    focused: Boolean(focus),
  });

  const tabId = win?.tabs?.[0]?.id;
  if (typeof tabId !== 'number') throw new Error('모바일 창을 생성하지 못했습니다.');

  await setMobileTab(tabId, profile, false);
  await setCompanion({ tabId, windowId: win.id });
  await chrome.tabs.update(tabId, {
    url: `https://www.instagram.com/#__ig_mobile_story__:${profile}`,
  });

  return { tabId, windowId: win.id, profile, created: true };
}

async function init() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  await syncSessionRules();
}

chrome.runtime.onInstalled.addListener(init);
chrome.runtime.onStartup.addListener(init);

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const companion = await getCompanion();
  if (companion?.tabId === tabId) await setCompanion(null);
  const map = await getMobileTabs();
  if (!(String(tabId) in map)) return;
  delete map[String(tabId)];
  await saveMobileTabs(map);
  await syncSessionRules();
});

const handlers = {
  async GET_STATUS({ tabId }) {
    const [map, defaultProfile, companion] = await Promise.all([
      getMobileTabs(),
      getDefaultProfile(),
      getCompanion(),
    ]);
    const activeProfile = typeof tabId === 'number' ? map[String(tabId)] || null : null;
    return {
      ok: true,
      defaultProfile,
      activeTabMobile: Boolean(activeProfile),
      activeProfile: activeProfile || defaultProfile,
      companion: companion
        ? { ...companion, profile: map[String(companion.tabId)] || defaultProfile }
        : null,
    };
  },

  async ENSURE_COMPANION_WINDOW({ profile, anchorWindowId, focus }) {
    return { ok: true, ...(await ensureCompanionWindow(profile, anchorWindowId, focus !== false)) };
  },

  async FOCUS_COMPANION_WINDOW() {
    const companion = await getCompanion();
    if (!companion) return { ok: false, error: '열려 있는 모바일 창이 없습니다.' };
    await chrome.windows.update(companion.windowId, { focused: true });
    return { ok: true, focused: true };
  },

  async CLOSE_COMPANION_WINDOW() {
    const companion = await getCompanion();
    if (companion) {
      await chrome.windows.remove(companion.windowId);
      await setCompanion(null);
    }
    return { ok: true };
  },

  async SET_DEFAULT_PROFILE({ profile }) {
    const next = normalizeProfile(profile);
    await chrome.storage.local.set({ [KEYS.profile]: next });
    const companion = await getCompanion();
    if (companion) await setMobileTab(companion.tabId, next, true);
    return { ok: true, profile: next, reloadedCompanion: Boolean(companion) };
  },

  async ENABLE_MOBILE_TAB({ tabId, profile, reload = true }) {
    const chosen =
      profile === 'ios' || profile === 'android' ? profile : await getDefaultProfile();
    await chrome.storage.local.set({ [KEYS.profile]: chosen });
    return { ok: true, enabled: true, profile: await setMobileTab(tabId, chosen, reload) };
  },

  async DISABLE_MOBILE_TAB({ tabId, reload = true }) {
    await setMobileTab(tabId, null, reload);
    return { ok: true, enabled: false };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender?.tab) return false; // Only accept control commands from extension pages (Side Panel).
  const fn = msg && typeof msg.type === 'string' ? handlers[msg.type] : null;
  if (!fn) return false;
  fn(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});
