const statusDot = document.getElementById('status-dot');
const tabStatusText = document.getElementById('tab-status-text');
const rotateAlert = document.getElementById('rotate-alert');
const btnFixRotate = document.getElementById('btn-fix-rotate');

const fileInput = document.getElementById('file-input');
const dropzone = document.getElementById('dropzone');
const dropzoneEmpty = document.getElementById('dropzone-empty');
const previewWrap = document.getElementById('preview-wrap');
const previewImg = document.getElementById('preview-img');
const previewName = document.getElementById('preview-name');
const previewDim = document.getElementById('preview-dim');
const btnClearPhoto = document.getElementById('btn-clear-photo');
const btnUpload = document.getElementById('btn-upload');
const btnCancelArmed = document.getElementById('btn-cancel-armed');
const uploadStatus = document.getElementById('upload-status');

const profAndroidBtn = document.getElementById('prof-android');
const profIosBtn = document.getElementById('prof-ios');
const btnToggleMobile = document.getElementById('btn-toggle-mobile');
const btnOpenIg = document.getElementById('btn-open-ig');
const btnPortraitWindow = document.getElementById('btn-portrait-window');

let activeTabId = null;
let isInstagramTab = false;
let mobileEnabled = false;
let currentProfile = 'android';
let selectedFile = null;
let selectedDataUrl = null;
let previewObjectUrl = null;

function setStatus(text, variant = '', showCancel = false) {
  uploadStatus.textContent = text;
  uploadStatus.className = 'status-msg' + (variant ? ` ${variant}` : '');
  btnCancelArmed.classList.toggle('hidden', !showCancel);
}

function renderProfileButtons(profile) {
  currentProfile = profile === 'ios' ? 'ios' : 'android';
  profAndroidBtn.classList.toggle('active', currentProfile === 'android');
  profIosBtn.classList.toggle('active', currentProfile === 'ios');
}

function renderTabUI(pageInfo = null) {
  if (!isInstagramTab) {
    statusDot.className = 'status-dot';
    tabStatusText.textContent = '현재 탭이 Instagram이 아닙니다';
    btnToggleMobile.textContent = '모바일 모드로 Instagram 열기';
    btnToggleMobile.classList.remove('active-on');
    btnPortraitWindow.textContent = '세로 창으로 Instagram 열기 ↗';
    rotateAlert.classList.add('hidden');
    return;
  }

  if (mobileEnabled) {
    statusDot.className = 'status-dot mobile';
    tabStatusText.textContent = `Instagram 모바일·세로 모드 ON (${
      currentProfile === 'ios' ? 'iPhone' : 'Android'
    })`;
    btnToggleMobile.textContent = '데스크톱 모드로 복귀 (OFF)';
    btnToggleMobile.classList.add('active-on');
  } else {
    statusDot.className = 'status-dot desktop';
    tabStatusText.textContent = 'Instagram 데스크톱 모드 (우회 꺼짐)';
    btnToggleMobile.textContent = '현재 탭 모바일·회전 우회 켜기 (ON)';
    btnToggleMobile.classList.remove('active-on');
  }

  btnPortraitWindow.textContent = '현재 탭 세로 창으로 전환 ↗';
  rotateAlert.classList.toggle('hidden', !pageInfo?.rotatePromptDetected);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function refreshTabState() {
  const tab = await getActiveTab();
  activeTabId = typeof tab?.id === 'number' ? tab.id : null;
  // host_permissions only exposes tab.url for https://*.instagram.com/*
  isInstagramTab = Boolean(tab?.url && /^https:\/\/([^/]+\.)?instagram\.com\//i.test(tab.url));

  const state = await chrome.runtime.sendMessage({
    type: 'GET_TAB_STATE',
    tabId: activeTabId,
  });

  if (state?.ok) {
    mobileEnabled = Boolean(state.enabled);
    renderProfileButtons(state.profile);
  } else {
    mobileEnabled = false;
  }

  let pageInfo = null;
  if (isInstagramTab && activeTabId !== null) {
    try {
      pageInfo = await chrome.tabs.sendMessage(activeTabId, { type: 'IG_PING' });
      if (pageInfo?.mobileActive) {
        mobileEnabled = true;
      }
    } catch (_) {
      // Content script may still be loading
    }
  }

  renderTabUI(pageInfo);
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === 'complete') {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function waitForBridgeReady(tabId, attempts = 12) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: 'IG_PING' });
      if (pong?.ok) return pong;
    } catch (_) {
      // Wait and retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

async function handleSelectedFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('이미지 파일(JPG, PNG, WebP, HEIC)만 선택할 수 있습니다.', 'error', false);
    return;
  }

  try {
    selectedFile = file;
    selectedDataUrl = await readFileAsDataUrl(file);

    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(file);
    previewImg.src = previewObjectUrl;
    previewName.textContent = file.name;
    previewDim.textContent = `${(file.size / 1024).toFixed(1)} KB`;

    previewImg.onload = () => {
      previewDim.textContent = `${previewImg.naturalWidth} × ${previewImg.naturalHeight}px · ${(
        file.size / 1024
      ).toFixed(1)} KB`;
    };

    dropzoneEmpty.classList.add('hidden');
    previewWrap.classList.remove('hidden');
    btnClearPhoto.classList.remove('hidden');
    btnUpload.disabled = false;

    await injectSelectedFileToInstagram();
  } catch (err) {
    setStatus(`파일을 읽지 못했습니다: ${String(err)}`, 'error', false);
  }
}

async function injectSelectedFileToInstagram() {
  if (!selectedFile || !selectedDataUrl) return;

  await refreshTabState();

  let targetTabId = activeTabId;

  // 1. If not currently on instagram.com, open a mobile Instagram tab automatically.
  if (!isInstagramTab || targetTabId === null) {
    setStatus('모바일 모드로 Instagram 탭을 여는 중...', 'info', false);
    const opened = await chrome.runtime.sendMessage({
      type: 'OPEN_MOBILE_INSTAGRAM_TAB',
      profile: currentProfile,
    });
    if (!opened?.ok || typeof opened.tabId !== 'number') {
      setStatus(`Instagram 탭 열기 실패: ${opened?.error || ''}`, 'error', false);
      return;
    }
    targetTabId = opened.tabId;
    await waitForTabComplete(targetTabId);
  } else if (!mobileEnabled) {
    // 2. If on desktop Instagram, enable mobile & orientation spoofing first and reload.
    setStatus('모바일·화면 회전 우회 모드를 켜고 새로고침하는 중...', 'info', false);
    const enabled = await chrome.runtime.sendMessage({
      type: 'ENABLE_MOBILE_TAB',
      tabId: targetTabId,
      profile: currentProfile,
      reload: true,
    });
    if (!enabled?.ok) {
      setStatus(`모바일 모드 전환 실패: ${enabled?.error || ''}`, 'error', false);
      return;
    }
    await waitForTabComplete(targetTabId);
  }

  const pong = await waitForBridgeReady(targetTabId);
  await refreshTabState();

  if (!pong) {
    setStatus(
      '인스타그램 페이지 준비가 늦어지고 있습니다. 페이지 로드 후 다시 "사진 첨부"를 눌러 주세요.',
      'error',
      false
    );
    return;
  }

  setStatus(`"${selectedFile.name}"을(를) 인스타그램에 전달하는 중...`, 'info', false);

  try {
    const res = await chrome.tabs.sendMessage(targetTabId, {
      type: 'IG_INJECT_FILE',
      name: selectedFile.name,
      mimeType: selectedFile.type || 'image/jpeg',
      dataUrl: selectedDataUrl,
    });

    if (res?.status === 'attached') {
      setStatus(
        `"${selectedFile.name}" 첨부 완료! 왼쪽 인스타그램 화면에서 스토리를 공유하세요.`,
        'success',
        false
      );
    } else if (res?.status === 'armed') {
      setStatus(
        `"${selectedFile.name}" 준비 완료 → 인스타그램에서 '내 스토리(+)'를 누르면 파일 선택창 없이 바로 첨부됩니다.`,
        'info',
        true
      );
    } else {
      setStatus(`첨부 실패: ${res?.error || '알 수 없는 오류'}`, 'error', false);
    }
  } catch (err) {
    setStatus(`인스타그램 탭 연결 오류: ${String(err)}`, 'error', false);
  }
}

// Event listeners
dropzone.addEventListener('click', () => {
  fileInput.value = '';
  fileInput.click();
});

dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.value = '';
    fileInput.click();
  }
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) handleSelectedFile(file);
});

['dragenter', 'dragover'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove('dragover');
  });
});

dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleSelectedFile(file);
});

btnClearPhoto.addEventListener('click', async () => {
  selectedFile = null;
  selectedDataUrl = null;
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
  }
  previewImg.removeAttribute('src');
  dropzoneEmpty.classList.remove('hidden');
  previewWrap.classList.add('hidden');
  btnClearPhoto.classList.add('hidden');
  btnUpload.disabled = true;

  if (isInstagramTab && activeTabId !== null) {
    chrome.tabs.sendMessage(activeTabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setStatus(
    '사진을 선택하면 모바일 모드와 화면 회전 우회를 자동으로 적용하고 스토리 첨부를 준비합니다.',
    '',
    false
  );
});

btnUpload.addEventListener('click', () => {
  injectSelectedFileToInstagram();
});

btnCancelArmed.addEventListener('click', async () => {
  if (isInstagramTab && activeTabId !== null) {
    chrome.tabs.sendMessage(activeTabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setStatus('자동 첨부 대기를 취소했습니다.', '', false);
});

async function switchProfile(nextProfile) {
  renderProfileButtons(nextProfile);
  if (isInstagramTab && mobileEnabled && activeTabId !== null) {
    setStatus(
      `${nextProfile === 'ios' ? 'iPhone' : 'Android'} 모드로 전환하고 새로고침하는 중...`,
      'info',
      false
    );
    await chrome.runtime.sendMessage({
      type: 'ENABLE_MOBILE_TAB',
      tabId: activeTabId,
      profile: nextProfile,
      reload: true,
    });
    await waitForTabComplete(activeTabId);
    await refreshTabState();
    setStatus(`${nextProfile === 'ios' ? 'iPhone' : 'Android'} 모드가 적용되었습니다.`, 'success', false);
  }
}

profAndroidBtn.addEventListener('click', () => switchProfile('android'));
profIosBtn.addEventListener('click', () => switchProfile('ios'));

btnToggleMobile.addEventListener('click', async () => {
  if (!isInstagramTab || activeTabId === null) {
    await chrome.runtime.sendMessage({
      type: 'OPEN_MOBILE_INSTAGRAM_TAB',
      profile: currentProfile,
    });
    setTimeout(refreshTabState, 600);
    return;
  }

  if (mobileEnabled) {
    await chrome.runtime.sendMessage({
      type: 'DISABLE_MOBILE_TAB',
      tabId: activeTabId,
      reload: true,
    });
    setStatus('데스크톱 모드로 복귀했습니다.', '', false);
  } else {
    await chrome.runtime.sendMessage({
      type: 'ENABLE_MOBILE_TAB',
      tabId: activeTabId,
      profile: currentProfile,
      reload: true,
    });
    setStatus('모바일·화면 회전 우회 모드를 적용했습니다.', 'success', false);
  }
  setTimeout(refreshTabState, 800);
});

btnOpenIg.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({
    type: 'OPEN_MOBILE_INSTAGRAM_TAB',
    profile: currentProfile,
  });
  setTimeout(refreshTabState, 600);
});

async function moveOrOpenPortraitWindow() {
  if (isInstagramTab && activeTabId !== null) {
    if (!mobileEnabled) {
      await chrome.runtime.sendMessage({
        type: 'ENABLE_MOBILE_TAB',
        tabId: activeTabId,
        profile: currentProfile,
        reload: false,
      });
    }
    await chrome.runtime.sendMessage({
      type: 'CONVERT_TAB_TO_PORTRAIT_WINDOW',
      tabId: activeTabId,
    });
  } else {
    await chrome.runtime.sendMessage({
      type: 'OPEN_PORTRAIT_POPUP',
      profile: currentProfile,
    });
  }
}

btnPortraitWindow.addEventListener('click', moveOrOpenPortraitWindow);
btnFixRotate.addEventListener('click', moveOrOpenPortraitWindow);

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'IG_INJECT_EVENT') {
    if (msg.status === 'attached') {
      setStatus(
        `"${msg.fileName}" 첨부 완료! 인스타그램 화면에서 스토리를 편집·공유하세요.`,
        'success',
        false
      );
    } else if (msg.status === 'expired') {
      setStatus('자동 첨부 대기 시간이 만료되었습니다. 다시 첨부 버튼을 눌러 주세요.', '', false);
    } else if (msg.status === 'error') {
      setStatus(`첨부 오류: ${msg.error || ''}`, 'error', false);
    }
  } else if (msg.type === 'IG_ROTATE_STATE') {
    rotateAlert.classList.toggle('hidden', !msg.rotatePromptDetected);
  }
});

chrome.tabs.onActivated.addListener(() => {
  refreshTabState().catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && (changeInfo.status === 'complete' || changeInfo.url)) {
    refreshTabState().catch(() => {});
  }
});

refreshTabState().catch(() => {});
