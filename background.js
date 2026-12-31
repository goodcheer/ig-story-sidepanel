const RULE_ID_FRAME_HEADERS = 1;
const RULE_ID_SIDEPANEL_UA = 2;
const RULE_ID_POPUP_UA = 3;
const ALL_RULE_IDS = [RULE_ID_FRAME_HEADERS, RULE_ID_SIDEPANEL_UA, RULE_ID_POPUP_UA];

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
  // Set mobile User-Agent and strip Client Hints so Instagram relies on the mobile UA
  // without risking header-validation failures in declarativeNetRequest.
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

const FRAME_REMOVE_HEADERS = [
  { header: 'x-frame-options', operation: 'remove' },
  { header: 'frame-options', operation: 'remove' },
  { header: 'content-security-policy', operation: 'remove' },
  { header: 'content-security-policy-report-only', operation: 'remove' },
  { header: 'cross-origin-embedder-policy', operation: 'remove' },
  { header: 'cross-origin-opener-policy', operation: 'remove' },
  { header: 'cross-origin-resource-policy', operation: 'remove' },
];

const activeSidePanelPorts = new Set();

async function getStoredProfile() {
  const { deviceProfile } = await chrome.storage.local.get('deviceProfile');
  return deviceProfile === 'ios' ? 'ios' : 'android';
}

async function getPopupTabIds() {
  const { popupTabIds } = await chrome.storage.session.get('popupTabIds');
  return Array.isArray(popupTabIds) ? popupTabIds : [];
}

async function setPopupTabIds(ids) {
  await chrome.storage.session.set({ popupTabIds: ids });
}

async function getDesktopInstagramTabIds(popupTabIds) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://*.instagram.com/*' });
    return tabs
      .map((t) => t.id)
      .filter((id) => typeof id === 'number' && !popupTabIds.includes(id));
  } catch (_) {
    return [];
  }
}

async function syncSessionRules(forceSidePanelActive = false) {
  const profileKey = await getStoredProfile();
  const popupTabIds = await getPopupTabIds();
  const sidePanelActive = forceSidePanelActive || activeSidePanelPorts.size > 0;

  const addRules = [];

  if (sidePanelActive) {
    // 1. Strip framing/CSP headers ONLY for sub_frame requests while Side Panel is open.
    //    Avoids relying on tabIds: [-1], which can miss Side Panel iframe requests in Chrome.
    //    Normal desktop Instagram tabs are main_frame and are unaffected.
    addRules.push({
      id: RULE_ID_FRAME_HEADERS,
      priority: 2,
      action: {
        type: 'modifyHeaders',
        responseHeaders: FRAME_REMOVE_HEADERS,
      },
      condition: {
        requestDomains: ['instagram.com'],
        resourceTypes: ['sub_frame'],
      },
    });

    // 2. Apply mobile UA to the Side Panel iframe and its subresources,
    //    excluding normal desktop Instagram tabs so they stay in desktop mode.
    const desktopTabIds = await getDesktopInstagramTabIds(popupTabIds);
    const sidePanelUaCondition = {
      requestDomains: ['instagram.com'],
      resourceTypes: [
        'sub_frame',
        'xmlhttprequest',
        'script',
        'stylesheet',
        'image',
        'font',
        'media',
        'other',
      ],
    };
    if (desktopTabIds.length > 0) {
      sidePanelUaCondition.excludedTabIds = desktopTabIds;
    }

    addRules.push({
      id: RULE_ID_SIDEPANEL_UA,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: buildMobileRequestHeaders(profileKey),
      },
      condition: sidePanelUaCondition,
    });
  }

  if (popupTabIds.length > 0) {
    // 3. Dedicated portrait pop-out windows: full mobile UA including main_frame.
    addRules.push({
      id: RULE_ID_POPUP_UA,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: buildMobileRequestHeaders(profileKey),
      },
      condition: {
        requestDomains: ['instagram.com'],
        tabIds: popupTabIds,
        resourceTypes: [
          'main_frame',
          'sub_frame',
          'xmlhttprequest',
          'script',
          'stylesheet',
          'image',
          'font',
          'media',
          'other',
        ],
      },
    });
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: ALL_RULE_IDS,
    addRules,
  });

  return { profile: profileKey, activeRuleCount: addRules.length };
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

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ig-sidepanel') return;
  activeSidePanelPorts.add(port);
  syncSessionRules(true).catch((err) =>
    console.error('[IG Story Side Panel] sync on connect failed:', err)
  );

  port.onDisconnect.addListener(() => {
    activeSidePanelPorts.delete(port);
    syncSessionRules().catch((err) =>
      console.error('[IG Story Side Panel] sync on disconnect failed:', err)
    );
  });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const popupTabIds = await getPopupTabIds();
  if (popupTabIds.includes(tabId)) {
    const nextIds = popupTabIds.filter((id) => id !== tabId);
    await setPopupTabIds(nextIds);
    await syncSessionRules();
    return;
  }
  if (activeSidePanelPorts.size > 0) {
    await syncSessionRules();
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (activeSidePanelPorts.size === 0) return;
  if (changeInfo.url && changeInfo.url.includes('instagram.com')) {
    syncSessionRules().catch(() => {});
  } else if (changeInfo.status === 'loading' && tab?.url?.includes('instagram.com')) {
    syncSessionRules().catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'ENSURE_RULES') {
    syncSessionRules(true)
      .then(({ profile, activeRuleCount }) =>
        sendResponse({ ok: true, profile, activeRuleCount })
      )
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'SET_PROFILE') {
    const nextProfile = message.profile === 'ios' ? 'ios' : 'android';
    chrome.storage.local
      .set({ deviceProfile: nextProfile })
      .then(() => syncSessionRules(true))
      .then(({ profile, activeRuleCount }) =>
        sendResponse({ ok: true, profile, activeRuleCount })
      )
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'OPEN_POPUP_WINDOW') {
    (async () => {
      const profile = await getStoredProfile();
      const win = await chrome.windows.create({
        url: 'about:blank',
        type: 'popup',
        width: 420,
        height: 880,
        focused: true,
      });
      const tabId = win?.tabs?.[0]?.id;
      if (typeof tabId === 'number') {
        const popupTabIds = await getPopupTabIds();
        if (!popupTabIds.includes(tabId)) {
          await setPopupTabIds([...popupTabIds, tabId]);
        }
        await syncSessionRules();
        const targetPath = message.path === 'story' ? '/create/story/' : '/';
        await chrome.tabs.update(tabId, {
          url: `https://www.instagram.com${targetPath}#__ig_mobile_story__:${profile}`,
        });
      }
      sendResponse({ ok: true, tabId });
    })().catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
