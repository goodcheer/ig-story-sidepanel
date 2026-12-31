// Side Panel controller: selects/pastes a photo, renders optional Canvas caption burn-in,
// syncs pending text, and attaches files to the 430x880 companion mobile Instagram window.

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
  captionInput: $('caption-input'),
  captionCount: $('caption-count'),
  chkApiCaption: $('chk-api-caption'),
  chkBurnCaption: $('chk-burn-caption'),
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
  originalDataUrl: null,
  imageEl: null,
  captionTimer: null,
};

// ---------- UI State ----------
function setToast(text = '', variant = '', showCancel = false) {
  ui.uploadStatus.textContent = text;
  ui.uploadStatus.className = 'toast' + (variant ? ` ${variant}` : '') + (text ? '' : ' hidden');
  ui.btnCancelArmed.classList.toggle('hidden', !showCancel);
}

function getCaption() {
  return ui.captionInput.value.trim();
}

function renderCounter() {
  const len = ui.captionInput.value.length;
  ui.captionCount.textContent = `${len}/200`;
  ui.captionCount.classList.toggle('hidden', len === 0);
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

// ---------- Companion Tab Sync ----------
async function syncCaption(tabId) {
  if (typeof tabId !== 'number') return false;
  const caption = ui.chkApiCaption.checked ? getCaption() : '';
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'IG_SET_CAPTION', caption });
    return Boolean(res?.ok);
  } catch (_) {
    return false;
  }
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
    if (state.companion && ui.chkApiCaption.checked && getCaption()) {
      await syncCaption(state.companion.tabId);
    }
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
    } catch (_) {
      // Page still initializing
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

// ---------- Canvas Caption Burn-in ----------
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지 디코딩 실패'));
    img.src = src;
  });
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const ch of Array.from(para)) {
      if (ctx.measureText(cur + ch).width > maxWidth && cur.length > 0) {
        lines.push(cur.trimEnd());
        cur = ch.trimStart();
      } else {
        cur += ch;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function renderPhotoDataUrl() {
  if (!state.originalDataUrl) return null;
  const text = getCaption();
  if (!ui.chkBurnCaption.checked || !text || !state.imageEl) {
    return state.originalDataUrl;
  }

  const w = state.imageEl.naturalWidth;
  const h = state.imageEl.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return state.originalDataUrl;

  ctx.drawImage(state.imageEl, 0, 0, w, h);

  const fontSize = Math.max(20, Math.round(Math.min(w, h) * 0.042));
  const lineHeight = Math.round(fontSize * 1.38);
  const padX = Math.round(fontSize * 0.85);
  const padY = Math.round(fontSize * 0.55);
  const maxWidth = Math.round(w * 0.82);

  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapLines(ctx, text, maxWidth);
  const widest = Math.min(
    maxWidth,
    Math.max(...lines.map((l) => ctx.measureText(l).width), fontSize * 2)
  );
  const boxW = Math.min(w - Math.round(w * 0.08), Math.round(widest + padX * 2));
  const boxH = lines.length * lineHeight + padY * 2;
  const boxX = Math.round((w - boxW) / 2);
  const boxY = Math.max(Math.round(h * 0.1), Math.round(h * 0.84 - boxH));

  ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.round(fontSize * 0.48));
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = Math.round(fontSize * 0.15);
  const cx = Math.round(w / 2);
  lines.forEach((line, i) => {
    ctx.fillText(line, cx, boxY + padY + lineHeight * i + lineHeight / 2);
  });

  return canvas.toDataURL('image/jpeg', 0.93);
}

function updatePreview() {
  if (!state.file || !state.originalDataUrl) return;
  const url = renderPhotoDataUrl();
  if (url) ui.previewImg.src = url;
}

// ---------- Upload Flow ----------
async function selectFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setToast('이미지 파일만 지원합니다.', 'error');
    return;
  }

  try {
    state.file = file;
    state.originalDataUrl = await readFileAsDataUrl(file);
    state.imageEl = await loadImage(state.originalDataUrl).catch(() => null);

    updatePreview();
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
  state.originalDataUrl = null;
  state.imageEl = null;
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
  if (!state.file || !state.originalDataUrl) return;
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

  await syncCaption(state.companion.tabId);

  const burn = ui.chkBurnCaption.checked && Boolean(getCaption()) && Boolean(state.imageEl);
  const name = burn
    ? state.file.name.replace(/\.[^.]+$/, '') + '_caption.jpg'
    : state.file.name;
  const payload = {
    type: 'IG_INJECT_FILE',
    name,
    mimeType: burn ? 'image/jpeg' : state.file.type || 'image/jpeg',
    dataUrl: burn ? renderPhotoDataUrl() : state.originalDataUrl,
    retried: false,
  };

  setToast('스토리 화면에 첨부 중…', 'info');

  try {
    let res = await chrome.tabs.sendMessage(state.companion.tabId, payload);

    if (res?.status === 'need_home') {
      await chrome.tabs.update(state.companion.tabId, { url: 'https://www.instagram.com/' });
      await waitForTabComplete(state.companion.tabId);
      await waitForBridge(state.companion.tabId);
      await syncCaption(state.companion.tabId);
      res = await chrome.tabs.sendMessage(state.companion.tabId, { ...payload, retried: 'home' });
    }

    if (res?.status === 'try_create_story_url') {
      await chrome.tabs.update(state.companion.tabId, { url: 'https://www.instagram.com/create/story/' });
      await waitForTabComplete(state.companion.tabId);
      await waitForBridge(state.companion.tabId);
      await syncCaption(state.companion.tabId);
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

// ---------- Event Wiring ----------
ui.captionInput.addEventListener('input', () => {
  renderCounter();
  updatePreview();
  clearTimeout(state.captionTimer);
  state.captionTimer = setTimeout(() => {
    if (state.companion) syncCaption(state.companion.tabId);
  }, 250);
});

ui.chkApiCaption.addEventListener('change', () => {
  if (state.companion) syncCaption(state.companion.tabId);
});

ui.chkBurnCaption.addEventListener('change', () => {
  updatePreview();
});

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

// Paste image directly from clipboard (Cmd+V / Ctrl+V)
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
  if (ui.chkApiCaption.checked && getCaption()) {
    if (res.created) await waitForTabComplete(state.companion.tabId);
    if (await waitForBridge(state.companion.tabId, 10)) await syncCaption(state.companion.tabId);
  }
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
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'IG_INJECT_EVENT') {
    if (msg.status === 'attached') {
      setToast("첨부 완료 · 모바일 창에서 '내 스토리에 추가'를 누르세요.", 'success');
    } else if (msg.status === 'expired') {
      setToast('대기 시간 만료', '');
    } else if (msg.status === 'error') {
      setToast(`첨부 오류: ${msg.error || ''}`, 'error');
    }
  } else if (msg.type === 'IG_COMMENT_RESULT') {
    if (msg.stage === 'posting') {
      setToast('댓글 등록 중…', 'info');
    } else if (msg.stage === 'done' && msg.ok) {
      setToast(`댓글 등록 완료 (${msg.via || `HTTP ${msg.status}`})`, 'success');
      ui.captionInput.value = '';
      renderCounter();
    } else {
      setToast(`댓글 등록 실패${msg.detail ? ` · ${msg.detail}` : ''}`, 'error');
    }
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

renderCounter();
refreshStatus().catch(() => {});
