const RULE_ID_ANDROID = 101;
const RULE_ID_IOS = 102;
const ALL_RULE_IDS = [RULE_ID_ANDROID, RULE_ID_IOS];
const STORAGE_KEY_TABS = 'mobileTabProfiles';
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
  const map = await getMobileTabsMap();
  if (!(String(tabId) in map)) return;
  delete map[String(tabId)];
  await saveMobileTabsMap(map);
  await syncSessionRules();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'GET_TAB_STATE') {
    (async () => {
      const tabId = message.tabId;
      const map = await getMobileTabsMap();
      const defaultProfile = await getDefaultProfile();
      const activeProfile = typeof tabId === 'number' ? map[String(tabId)] || null : null;
      sendResponse({
        ok: true,
        enabled: Boolean(activeProfile),
        profile: activeProfile || defaultProfile,
      });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'ENABLE_MOBILE_TAB') {
    (async () => {
      const { tabId, profile, reload = true } = message;
      const chosen = profile === 'ios' || profile === 'android' ? profile : await getDefaultProfile();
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

  if (message.type === 'OPEN_MOBILE_INSTAGRAM_TAB') {
    (async () => {
      const profile =
        message.profile === 'ios' || message.profile === 'android'
          ? message.profile
          : await getDefaultProfile();
      await chrome.storage.local.set({ [STORAGE_KEY_DEFAULT_PROFILE]: profile });

      const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
      if (typeof tab.id === 'number') {
        await enableMobileForTab(tab.id, profile, false);
        await chrome.tabs.update(tab.id, {
          url: `https://www.instagram.com/#__ig_mobile_story__:${profile}`,
        });
      }
      sendResponse({ ok: true, tabId: tab.id, profile });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'OPEN_PORTRAIT_POPUP') {
    (async () => {
      const profile =
        message.profile === 'ios' || message.profile === 'android'
          ? message.profile
          : await getDefaultProfile();
      await chrome.storage.local.set({ [STORAGE_KEY_DEFAULT_PROFILE]: profile });

      const panelWidth = Number(message.sidePanelWidth) || 400;
      const targetWidth = Math.max(780, Math.min(1080, panelWidth + 460));

      const win = await chrome.windows.create({
        url: 'about:blank',
        type: 'normal',
        width: targetWidth,
        height: 880,
        focused: true,
      });
      const tabId = win?.tabs?.[0]?.id;
      if (typeof tabId === 'number') {
        await enableMobileForTab(tabId, profile, false);
        await chrome.tabs.update(tabId, {
          url: `https://www.instagram.com/#__ig_mobile_story__:${profile}`,
        });
      }
      sendResponse({ ok: true, tabId, windowId: win?.id, profile });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'RESIZE_FOR_MOBILE_SIDEPANEL') {
    (async () => {
      const { windowId, sidePanelWidth, realTabWidth } = message;
      const win =
        typeof windowId === 'number'
          ? await chrome.windows.get(windowId)
          : await chrome.windows.getLastFocused();

      if (!win || typeof win.id !== 'number') {
        sendResponse({ ok: false, error: '현재 브라우저 창을 찾을 수 없습니다.' });
        return;
      }

      const { savedWindowBounds = {} } = await chrome.storage.session.get('savedWindowBounds');
      const key = String(win.id);
      if (!savedWindowBounds[key]) {
        savedWindowBounds[key] = {
          state: win.state,
          left: win.left,
          top: win.top,
          width: win.width,
          height: win.height,
        };
        await chrome.storage.session.set({ savedWindowBounds });
      }

      // Compute actual horizontal overhead between outer window and page viewport:
      // - Docked Side Panel (Chrome): overhead ~= sidePanelWidth (~380-420px)
      // - Floating/Overlay Side Panel (Naver Whale, etc.): overhead ~= 0-20px
      let chromeOverhead = 0;
      if (
        typeof realTabWidth === 'number' &&
        realTabWidth > 100 &&
        typeof win.width === 'number' &&
        win.width >= realTabWidth
      ) {
        chromeOverhead = win.width - realTabWidth;
      } else {
        chromeOverhead = Number(sidePanelWidth) || 0;
      }

      // Target a real Instagram tab viewport of ~580px (< 768px triggers mobile top '+' header,
      // and < 860px keeps portrait orientation) while keeping the Side Panel open.
      const desiredTabWidth = 580;
      const targetWidth = Math.max(540, Math.min(1150, Math.round(chromeOverhead + desiredTabWidth)));
      const targetHeight = Math.max(820, Math.min(win.height || 880, 960));

      if (win.state === 'maximized' || win.state === 'fullscreen') {
        await chrome.windows.update(win.id, { state: 'normal' });
      }
      await chrome.windows.update(win.id, {
        width: targetWidth,
        height: targetHeight,
      });

      sendResponse({
        ok: true,
        windowId: win.id,
        width: targetWidth,
        height: targetHeight,
        chromeOverhead,
        canRestore: true,
      });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'RESTORE_WINDOW_BOUNDS') {
    (async () => {
      const { windowId } = message;
      const win =
        typeof windowId === 'number'
          ? await chrome.windows.get(windowId)
          : await chrome.windows.getLastFocused();

      if (!win || typeof win.id !== 'number') {
        sendResponse({ ok: false, error: '복구할 창을 찾을 수 없습니다.' });
        return;
      }

      const { savedWindowBounds = {} } = await chrome.storage.session.get('savedWindowBounds');
      const key = String(win.id);
      const saved = savedWindowBounds[key];
      if (!saved) {
        sendResponse({ ok: true, restored: false });
        return;
      }

      if (saved.state === 'maximized' || saved.state === 'fullscreen') {
        await chrome.windows.update(win.id, { state: saved.state });
      } else {
        await chrome.windows.update(win.id, {
          state: 'normal',
          left: saved.left,
          top: saved.top,
          width: saved.width,
          height: saved.height,
        });
      }

      delete savedWindowBounds[key];
      await chrome.storage.session.set({ savedWindowBounds });
      sendResponse({ ok: true, restored: true });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'GET_WINDOW_RESIZE_STATE') {
    (async () => {
      const { windowId } = message;
      const { savedWindowBounds = {} } = await chrome.storage.session.get('savedWindowBounds');
      sendResponse({
        ok: true,
        canRestore: typeof windowId === 'number' && Boolean(savedWindowBounds[String(windowId)]),
      });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
