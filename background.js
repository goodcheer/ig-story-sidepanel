const RULE_ID_ANDROID = 101;
const RULE_ID_IOS = 102;
const ALL_RULE_IDS = [RULE_ID_ANDROID, RULE_ID_IOS];
const STORAGE_KEY_TABS = 'mobileTabProfiles';
const STORAGE_KEY_COMPANION = 'companionTarget';
const STORAGE_KEY_DEFAULT_PROFILE = 'defaultDeviceProfile';

const DEVICE_PROFILES = {
  android: {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  ios: {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  },
};

function buildMobileRequestHeaders(profileKey) {
  const profile = DEVICE_PROFILES[profileKey] || DEVICE_PROFILES.android;
  return [
    { header: 'user-agent', operation: 'set', value: profile.userAgent },
    { header: 'sec-ch-ua', operation: 'remove' },
    { header: 'sec-ch-ua-mobile', operation: 'remove' },
    { header: 'sec-ch-ua-platform', operation: 'remove' },
    { header: 'sec-ch-ua-platform-version', operation: 'remove' },
    { header: 'sec-ch-ua-model', operation: 'remove' },
    { header: 'sec-ch-ua-full-version', operation: 'remove' },
    { header: 'sec-ch-ua-full-version-list', operation: 'remove' },
  ];
}

async function getDefaultProfile() {
  const { [STORAGE_KEY_DEFAULT_PROFILE]: stored } = await chrome.storage.local.get(
    STORAGE_KEY_DEFAULT_PROFILE
  );
  return stored === 'ios' ? 'ios' : 'android';
}

async function getMobileTabsMap() {
  const { [STORAGE_KEY_TABS]: map } = await chrome.storage.session.get(STORAGE_KEY_TABS);
  return map && typeof map === 'object' ? { ...map } : {};
}

async function saveMobileTabsMap(map) {
  await chrome.storage.session.set({ [STORAGE_KEY_TABS]: map });
}

async function getCompanionTarget() {
  const { [STORAGE_KEY_COMPANION]: target } = await chrome.storage.session.get(
    STORAGE_KEY_COMPANION
  );
  if (!target || typeof target.tabId !== 'number') return null;

  try {
    const tab = await chrome.tabs.get(target.tabId);
    if (!tab) return null;
    return { tabId: tab.id, windowId: tab.windowId };
  } catch (_) {
    await chrome.storage.session.remove(STORAGE_KEY_COMPANION);
    return null;
  }
}

async function setCompanionTarget(target) {
  if (!target) {
    await chrome.storage.session.remove(STORAGE_KEY_COMPANION);
  } else {
    await chrome.storage.session.set({ [STORAGE_KEY_COMPANION]: target });
  }
}

async function syncSessionRules() {
  const map = await getMobileTabsMap();
  const androidTabIds = [];
  const iosTabIds = [];

  for (const [idStr, profile] of Object.entries(map)) {
    const id = Number(idStr);
    if (!Number.isInteger(id) || id < 0) continue;
    if (profile === 'ios') {
      iosTabIds.push(id);
    } else {
      androidTabIds.push(id);
    }
  }

  const addRules = [];
  const resourceTypes = [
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

  if (androidTabIds.length > 0) {
    addRules.push({
      id: RULE_ID_ANDROID,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: buildMobileRequestHeaders('android'),
      },
      condition: {
        requestDomains: ['instagram.com'],
        tabIds: androidTabIds,
        resourceTypes,
      },
    });
  }

  if (iosTabIds.length > 0) {
    addRules.push({
      id: RULE_ID_IOS,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: buildMobileRequestHeaders('ios'),
      },
      condition: {
        requestDomains: ['instagram.com'],
        tabIds: iosTabIds,
        resourceTypes,
      },
    });
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: ALL_RULE_IDS,
    addRules,
  });

  return map;
}

async function setPageSessionFlag(tabId, profileOrNull) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: (profile) => {
        try {
          if (profile) {
            window.sessionStorage.setItem('__ig_story_mobile_profile__', profile);
          } else {
            window.sessionStorage.removeItem('__ig_story_mobile_profile__');
          }
        } catch (_) {
          // Ignore storage restrictions
        }
      },
      args: [profileOrNull],
    });
  } catch (_) {
    // Tab may not yet be on instagram.com
  }
}

async function enableMobileForTab(tabId, profileKey, shouldReload = true) {
  const profile = profileKey === 'ios' ? 'ios' : 'android';
  const map = await getMobileTabsMap();
  map[String(tabId)] = profile;
  await saveMobileTabsMap(map);
  await syncSessionRules();
  await setPageSessionFlag(tabId, profile);

  if (shouldReload) {
    await chrome.tabs.reload(tabId, { bypassCache: true });
  }
  return profile;
}

async function disableMobileForTab(tabId, shouldReload = true) {
  const map = await getMobileTabsMap();
  delete map[String(tabId)];
  await saveMobileTabsMap(map);
  await syncSessionRules();
  await setPageSessionFlag(tabId, null);

  if (shouldReload) {
    await chrome.tabs.reload(tabId, { bypassCache: true });
  }
}

async function ensureCompanionWindow(profileKey, anchorWindowId = null, focus = true) {
  const profile =
    profileKey === 'ios' || profileKey === 'android' ? profileKey : await getDefaultProfile();
  await chrome.storage.local.set({ [STORAGE_KEY_DEFAULT_PROFILE]: profile });

  const existing = await getCompanionTarget();
  if (existing) {
    const map = await getMobileTabsMap();
    const prevProfile = map[String(existing.tabId)];
    if (prevProfile !== profile) {
      await enableMobileForTab(existing.tabId, profile, true);
    }
    if (focus) {
      try {
        await chrome.windows.update(existing.windowId, { focused: true });
      } catch (_) {}
    }
    return {
      tabId: existing.tabId,
      windowId: existing.windowId,
      profile,
      created: false,
    };
  }

  // Position the 430x880 companion mobile window neatly on the left side of the main window
  // so the Side Panel in the main browser window remains visible and never overlays Instagram.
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
  if (typeof tabId !== 'number') {
    throw new Error('모바일 전용 창을 생성하지 못했습니다.');
  }

  await enableMobileForTab(tabId, profile, false);
  await setCompanionTarget({ tabId, windowId: win.id });
  await chrome.tabs.update(tabId, {
    url: `https://www.instagram.com/#__ig_mobile_story__:${profile}`,
  });

  return { tabId, windowId: win.id, profile, created: true };
}

async function initSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('[IG Story Side Panel] setPanelBehavior failed:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await initSidePanelBehavior();
  await syncSessionRules();
});

chrome.runtime.onStartup.addListener(async () => {
  await initSidePanelBehavior();
  await syncSessionRules();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const companion = await getCompanionTarget();
  if (companion && companion.tabId === tabId) {
    await setCompanionTarget(null);
  }

  const map = await getMobileTabsMap();
  if (!(String(tabId) in map)) return;
  delete map[String(tabId)];
  await saveMobileTabsMap(map);
  await syncSessionRules();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'GET_STATUS') {
    (async () => {
      const { tabId } = message;
      const map = await getMobileTabsMap();
      const defaultProfile = await getDefaultProfile();
      const companion = await getCompanionTarget();
      const activeProfile = typeof tabId === 'number' ? map[String(tabId)] || null : null;
      const companionProfile = companion ? map[String(companion.tabId)] || defaultProfile : null;

      sendResponse({
        ok: true,
        defaultProfile,
        activeTabMobile: Boolean(activeProfile),
        activeProfile: activeProfile || defaultProfile,
        companion: companion
          ? {
              tabId: companion.tabId,
              windowId: companion.windowId,
              profile: companionProfile,
            }
          : null,
      });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'ENSURE_COMPANION_WINDOW') {
    ensureCompanionWindow(message.profile, message.anchorWindowId, message.focus !== false)
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'FOCUS_COMPANION_WINDOW') {
    (async () => {
      const companion = await getCompanionTarget();
      if (companion) {
        await chrome.windows.update(companion.windowId, { focused: true });
        sendResponse({ ok: true, focused: true });
      } else {
        sendResponse({ ok: false, error: '열려 있는 모바일 창이 없습니다.' });
      }
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'CLOSE_COMPANION_WINDOW') {
    (async () => {
      const companion = await getCompanionTarget();
      if (companion) {
        await chrome.windows.remove(companion.windowId);
        await setCompanionTarget(null);
      }
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'SET_DEFAULT_PROFILE') {
    (async () => {
      const profile = message.profile === 'ios' ? 'ios' : 'android';
      await chrome.storage.local.set({ [STORAGE_KEY_DEFAULT_PROFILE]: profile });
      const companion = await getCompanionTarget();
      if (companion) {
        await enableMobileForTab(companion.tabId, profile, true);
      }
      sendResponse({ ok: true, profile, reloadedCompanion: Boolean(companion) });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'ENABLE_MOBILE_TAB') {
    (async () => {
      const { tabId, profile, reload = true } = message;
      const chosen =
        profile === 'ios' || profile === 'android' ? profile : await getDefaultProfile();
      await chrome.storage.local.set({ [STORAGE_KEY_DEFAULT_PROFILE]: chosen });
      const active = await enableMobileForTab(tabId, chosen, reload);
      sendResponse({ ok: true, enabled: true, profile: active });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'DISABLE_MOBILE_TAB') {
    (async () => {
      const { tabId, reload = true } = message;
      await disableMobileForTab(tabId, reload);
      sendResponse({ ok: true, enabled: false });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
