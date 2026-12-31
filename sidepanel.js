// Side Panel controller: selects/pastes a photo and attaches it to the 430x880 mobile window.

const $ = (id) => document.getElementById(id);

const ui = {
  statusDot: $('status-dot'),
  dockDot: $('dock-dot'),
  dockLabel: $('dock-label'),
  fileInput: $('file-input'),
  dropzone: $('dropzone'),
  dropzoneEmpty: $('dropzone-empty'),
  previewWrap: $('preview-wrap'),
  previewImg: $('preview-img'),
  btnClearPhoto: $('btn-clear-photo'),
  btnUpload: $('btn-upload'),
  btnCancelArmed: $('btn-cancel-armed'),
  uploadStatus: $('upload-status'),
  profAndroid: $('prof-android'),
  profIos: $('prof-ios'),
  btnOpenCompanion: $('btn-open-companion'),
  btnCloseCompanion: $('btn-close-companion'),
  btnResetDesktopTab: $('btn-reset-desktop-tab'),
};

const state = {
  activeTabId: null,
  activeWindowId: null,
  activeTabMobile: false,
  companion: null, // { tabId, windowId, profile } | null
  profile: 'android',
  file: null,
  dataUrl: null,
};

function setToast(text = '', variant = '', showCancel = false) {
  ui.uploadStatus.textContent = text;
  ui.uploadStatus.className = 'toast' + (variant ? ` ${variant}` : '') + (text ? '' : ' hidden');
  ui.btnCancelArmed.classList.toggle('hidden', !showCancel);
}

function renderProfile(profile) {
  state.profile = profile === 'ios' ? 'ios' : 'android';
  ui.profAndroid.classList.toggle('active', state.profile === 'android');
  ui.profIos.classList.toggle('active', state.profile === 'ios');
}

function renderChrome() {
  const connected = Boolean(state.companion);
  ui.statusDot.classList.toggle('live', connected);
  ui.dockDot.classList.toggle('live', connected);
  ui.dockLabel.textContent = connected ? '모바일 창 보기' : '모바일 창';
  ui.btnCloseCompanion.classList.toggle('hidden', !connected);
  ui.btnResetDesktopTab.classList.toggle('hidden', !state.activeTabMobile);
}

async function refreshStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.activeTabId = typeof tab?.id === 'number' ? tab.id : null;
  state.activeWindowId = typeof tab?.windowId === 'number' ? tab.windowId : null;

  const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS', tabId: state.activeTabId });
  if (res?.ok) {
    state.companion = res.companion || null;
    state.activeTabMobile = Boolean(
      res.activeTabMobile && (!state.companion || state.companion.tabId !== state.activeTabId)
    );
    renderProfile(state.companion?.profile || res.defaultProfile);
  } else {
    state.companion = null;
    state.activeTabMobile = false;
  }
  renderChrome();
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
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function waitForBridge(tabId, attempts = 16) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: 'IG_PING' });
      if (pong?.ok) return pong;
    } catch (_) {}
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

async function selectFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setToast('이미지 파일만 지원합니다.', 'error');
    return;
  }

  try {
    state.file = file;
    state.dataUrl = await readFileAsDataUrl(file);
    ui.previewImg.src = state.dataUrl;
    ui.dropzone.classList.add('has-photo');
    ui.dropzoneEmpty.classList.add('hidden');
    ui.previewWrap.classList.remove('hidden');
    ui.btnUpload.disabled = false;

    await attachToCompanion();
  } catch (err) {
    setToast(`파일 오류: ${String(err)}`, 'error');
  }
}

function clearPhoto() {
  state.file = null;
  state.dataUrl = null;
  ui.previewImg.removeAttribute('src');
  ui.dropzone.classList.remove('has-photo');
  ui.dropzoneEmpty.classList.remove('hidden');
  ui.previewWrap.classList.add('hidden');
  ui.btnUpload.disabled = true;

  if (state.companion) {
    chrome.tabs.sendMessage(state.companion.tabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setToast();
}

async function attachToCompanion() {
  if (!state.file || !state.dataUrl) return;
  await refreshStatus();
  setToast('모바일 창 준비 중…', 'info');

  const ensured = await chrome.runtime.sendMessage({
    type: 'ENSURE_COMPANION_WINDOW',
    profile: state.profile,
    anchorWindowId: state.activeWindowId,
    focus: true,
  });
  if (!ensured?.ok || typeof ensured.tabId !== 'number') {
    setToast(`창 실행 실패: ${ensured?.error || ''}`, 'error');
    return;
  }

  state.companion = { tabId: ensured.tabId, windowId: ensured.windowId, profile: ensured.profile };
  renderChrome();

  if (ensured.created) await waitForTabComplete(state.companion.tabId);
  if (!(await waitForBridge(state.companion.tabId))) {
    setToast('페이지 로드 후 다시 첨부해 주세요.', 'error');
    return;
  }

  const payload = {
    type: 'IG_INJECT_FILE',
    name: state.file.name,
    mimeType: state.file.type || 'image/jpeg',
    dataUrl: state.dataUrl,
    retried: false,
  };

  setToast('스토리 화면에 첨부 중…', 'info');

  try {
    let res = await chrome.tabs.sendMessage(state.companion.tabId, payload);

    if (res?.status === 'need_home') {
      await chrome.tabs.update(state.companion.tabId, { url: 'https://www.instagram.com/' });
      await waitForTabComplete(state.companion.tabId);
      await waitForBridge(state.companion.tabId);
      res = await chrome.tabs.sendMessage(state.companion.tabId, { ...payload, retried: 'home' });
    }

    if (res?.status === 'try_create_story_url') {
      await chrome.tabs.update(state.companion.tabId, { url: 'https://www.instagram.com/create/story/' });
      await waitForTabComplete(state.companion.tabId);
      await waitForBridge(state.companion.tabId);
      res = await chrome.tabs.sendMessage(state.companion.tabId, { ...payload, retried: true });
    }

    await chrome.runtime.sendMessage({ type: 'FOCUS_COMPANION_WINDOW' }).catch(() => {});

    if (res?.status === 'attached') {
      setToast("첨부 완료 · 모바일 창에서 '내 스토리에 추가'를 누르세요.", 'success');
    } else if (res?.status === 'armed') {
      setToast("준비 완료 · 모바일 창 상단 '+ → 스토리'를 누르세요.", 'info', true);
    } else {
      setToast(`첨부 실패: ${res?.error || '알 수 없는 오류'}`, 'error');
    }
  } catch (err) {
    setToast(`연결 오류: ${String(err)}`, 'error');
  }
}

ui.dropzone.addEventListener('click', (e) => {
  if (e.target.closest('#btn-clear-photo')) return;
  ui.fileInput.value = '';
  ui.fileInput.click();
});

ui.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    ui.fileInput.value = '';
    ui.fileInput.click();
  }
});

ui.fileInput.addEventListener('change', () => {
  const file = ui.fileInput.files?.[0];
  if (file) selectFile(file);
});

['dragenter', 'dragover'].forEach((evt) => {
  ui.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    ui.dropzone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  ui.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    ui.dropzone.classList.remove('dragover');
  });
});

ui.dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) selectFile(file);
});

document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        selectFile(file);
        return;
      }
    }
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !ui.btnUpload.disabled) {
    e.preventDefault();
    attachToCompanion();
  } else if (e.key === 'Escape' && !ui.btnCancelArmed.classList.contains('hidden')) {
    ui.btnCancelArmed.click();
  }
});

ui.btnClearPhoto.addEventListener('click', (e) => {
  e.stopPropagation();
  clearPhoto();
});

ui.btnUpload.addEventListener('click', () => attachToCompanion());

ui.btnCancelArmed.addEventListener('click', () => {
  if (state.companion) {
    chrome.tabs.sendMessage(state.companion.tabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setToast();
});

async function switchProfile(next) {
  renderProfile(next);
  await chrome.runtime.sendMessage({ type: 'SET_DEFAULT_PROFILE', profile: next });
  await refreshStatus();
}

ui.profAndroid.addEventListener('click', () => switchProfile('android'));
ui.profIos.addEventListener('click', () => switchProfile('ios'));

ui.btnOpenCompanion.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({
    type: 'ENSURE_COMPANION_WINDOW',
    profile: state.profile,
    anchorWindowId: state.activeWindowId,
    focus: true,
  });
  if (!res?.ok) return;
  state.companion = { tabId: res.tabId, windowId: res.windowId, profile: res.profile };
  renderChrome();
});

ui.btnCloseCompanion.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLOSE_COMPANION_WINDOW' });
  state.companion = null;
  renderChrome();
  setToast();
});

ui.btnResetDesktopTab.addEventListener('click', async () => {
  if (state.activeTabId === null) return;
  await chrome.runtime.sendMessage({ type: 'DISABLE_MOBILE_TAB', tabId: state.activeTabId, reload: true });
  state.activeTabMobile = false;
  renderChrome();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'IG_INJECT_EVENT') return;
  if (msg.status === 'attached') {
    setToast("첨부 완료 · 모바일 창에서 '내 스토리에 추가'를 누르세요.", 'success');
  } else if (msg.status === 'expired') {
    setToast('대기 시간 만료', '');
  } else if (msg.status === 'error') {
    setToast(`첨부 오류: ${msg.error || ''}`, 'error');
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.companion && state.companion.tabId === tabId) {
    state.companion = null;
    renderChrome();
  }
});

chrome.tabs.onActivated.addListener(() => {
  refreshStatus().catch(() => {});
});

refreshStatus().catch(() => {});
