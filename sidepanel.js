const statusDot = document.getElementById('status-dot');
const tabStatusText = document.getElementById('tab-status-text');

const fileInput = document.getElementById('file-input');
const dropzone = document.getElementById('dropzone');
const dropzoneEmpty = document.getElementById('dropzone-empty');
const previewWrap = document.getElementById('preview-wrap');
const previewImg = document.getElementById('preview-img');
const previewName = document.getElementById('preview-name');
const previewDim = document.getElementById('preview-dim');
const btnClearPhoto = document.getElementById('btn-clear-photo');
const captionInput = document.getElementById('caption-input');
const captionCount = document.getElementById('caption-count');
const chkApiCaption = document.getElementById('chk-api-caption');
const chkBurnCaption = document.getElementById('chk-burn-caption');
const btnUpload = document.getElementById('btn-upload');
const btnCancelArmed = document.getElementById('btn-cancel-armed');
const uploadStatus = document.getElementById('upload-status');

const profAndroidBtn = document.getElementById('prof-android');
const profIosBtn = document.getElementById('prof-ios');
const btnOpenCompanion = document.getElementById('btn-open-companion');
const btnCloseCompanion = document.getElementById('btn-close-companion');
const btnResetDesktopTab = document.getElementById('btn-reset-desktop-tab');

let activeTabId = null;
let activeWindowId = null;
let activeTabMobile = false;
let companion = null; // { tabId, windowId, profile } | null
let currentProfile = 'android';
let selectedFile = null;
let selectedOriginalDataUrl = null;
let selectedImageEl = null;
let captionSyncTimer = null;

function setStatus(text, variant = '', showCancel = false) {
  uploadStatus.textContent = text;
  uploadStatus.className = 'status-msg' + (variant ? ` ${variant}` : '');
  btnCancelArmed.classList.toggle('hidden', !showCancel);
}

function getCaptionText() {
  return captionInput.value.trim();
}

function updateCharCount() {
  captionCount.textContent = `${captionInput.value.length} / 200`;
}

function renderProfileButtons(profile) {
  currentProfile = profile === 'ios' ? 'ios' : 'android';
  profAndroidBtn.classList.toggle('active', currentProfile === 'android');
  profIosBtn.classList.toggle('active', currentProfile === 'ios');
}

function renderUI() {
  if (companion) {
    statusDot.className = 'status-dot mobile';
    tabStatusText.textContent = `모바일 세로 창 연결됨 (430×880 · ${
      currentProfile === 'ios' ? 'iPhone' : 'Android'
    })`;
    btnOpenCompanion.textContent = '모바일 세로 창 앞으로 가져오기';
    btnOpenCompanion.classList.add('active-on');
    btnCloseCompanion.disabled = false;
  } else {
    statusDot.className = 'status-dot desktop';
    tabStatusText.textContent = '대기 중 · 사진 업로드 시 모바일 창 자동 실행';
    btnOpenCompanion.textContent = '모바일 세로 창 열기 (430×880)';
    btnOpenCompanion.classList.remove('active-on');
    btnCloseCompanion.disabled = true;
  }

  btnResetDesktopTab.classList.toggle('hidden', !activeTabMobile);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function syncCaptionToTab(tabId) {
  if (typeof tabId !== 'number') return false;
  const text = chkApiCaption.checked ? getCaptionText() : '';
  try {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'IG_SET_CAPTION',
      caption: text,
    });
    return Boolean(res?.ok);
  } catch (_) {
    return false;
  }
}

async function refreshStatus() {
  const tab = await getActiveTab();
  activeTabId = typeof tab?.id === 'number' ? tab.id : null;
  activeWindowId = typeof tab?.windowId === 'number' ? tab.windowId : null;

  const state = await chrome.runtime.sendMessage({
    type: 'GET_STATUS',
    tabId: activeTabId,
  });

  if (state?.ok) {
    companion = state.companion || null;
    activeTabMobile = Boolean(
      state.activeTabMobile && (!companion || companion.tabId !== activeTabId)
    );
    renderProfileButtons(companion?.profile || state.defaultProfile);

    if (companion && chkApiCaption.checked && getCaptionText()) {
      await syncCaptionToTab(companion.tabId);
    }
  } else {
    companion = null;
    activeTabMobile = false;
  }

  renderUI();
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

async function waitForBridgeReady(tabId, attempts = 16) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: 'IG_PING' });
      if (pong?.ok) return pong;
    } catch (_) {
      // Wait and retry while page initializes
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

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 디코딩할 수 없습니다.'));
    img.src = src;
  });
}

function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = text.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of Array.from(para)) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        lines.push(current.trimEnd());
        current = ch.trimStart();
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderCompositedDataUrl() {
  if (!selectedOriginalDataUrl) return null;
  const caption = getCaptionText();
  if (!chkBurnCaption.checked || !caption || !selectedImageEl) {
    return selectedOriginalDataUrl;
  }

  const w = selectedImageEl.naturalWidth;
  const h = selectedImageEl.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return selectedOriginalDataUrl;

  ctx.drawImage(selectedImageEl, 0, 0, w, h);

  const fontSize = Math.max(20, Math.round(Math.min(w, h) * 0.042));
  const lineHeight = Math.round(fontSize * 1.38);
  const padX = Math.round(fontSize * 0.85);
  const padY = Math.round(fontSize * 0.55);
  const maxTextWidth = Math.round(w * 0.82);

  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapTextLines(ctx, caption, maxTextWidth);
  const widestLine = Math.min(
    maxTextWidth,
    Math.max(...lines.map((line) => ctx.measureText(line).width), fontSize * 2)
  );

  const boxW = Math.min(w - Math.round(w * 0.08), Math.round(widestLine + padX * 2));
  const boxH = lines.length * lineHeight + padY * 2;
  const boxX = Math.round((w - boxW) / 2);
  const boxY = Math.max(Math.round(h * 0.1), Math.round(h * 0.84 - boxH));

  ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.round(fontSize * 0.48));
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = Math.round(fontSize * 0.15);
  const centerX = Math.round(w / 2);
  lines.forEach((line, idx) => {
    const y = boxY + padY + lineHeight * idx + lineHeight / 2;
    ctx.fillText(line, centerX, y);
  });

  return canvas.toDataURL('image/jpeg', 0.93);
}

function updateLivePreview() {
  if (!selectedFile || !selectedOriginalDataUrl) return;
  const dataUrl = renderCompositedDataUrl();
  if (dataUrl) {
    previewImg.src = dataUrl;
  }
}

async function handleSelectedFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('이미지 파일(JPG, PNG, WebP, HEIC)만 선택할 수 있습니다.', 'error', false);
    return;
  }

  try {
    selectedFile = file;
    selectedOriginalDataUrl = await readFileAsDataUrl(file);
    selectedImageEl = null;

    try {
      selectedImageEl = await loadImageElement(selectedOriginalDataUrl);
    } catch (_) {
      selectedImageEl = null;
    }

    previewName.textContent = file.name;
    if (selectedImageEl) {
      previewDim.textContent = `${selectedImageEl.naturalWidth} × ${
        selectedImageEl.naturalHeight
      }px · ${(file.size / 1024).toFixed(1)} KB`;
    } else {
      previewDim.textContent = `${(file.size / 1024).toFixed(1)} KB`;
    }

    updateLivePreview();
    dropzoneEmpty.classList.add('hidden');
    previewWrap.classList.remove('hidden');
    btnClearPhoto.classList.remove('hidden');
    btnUpload.disabled = false;

    await uploadSelectedFileToCompanion();
  } catch (err) {
    setStatus(`파일을 읽지 못했습니다: ${String(err)}`, 'error', false);
  }
}

async function uploadSelectedFileToCompanion() {
  if (!selectedFile || !selectedOriginalDataUrl) return;

  await refreshStatus();

  setStatus('모바일 세로 창(430×880)을 준비하는 중...', 'info', false);

  const ensured = await chrome.runtime.sendMessage({
    type: 'ENSURE_COMPANION_WINDOW',
    profile: currentProfile,
    anchorWindowId: activeWindowId,
    focus: true,
  });

  if (!ensured?.ok || typeof ensured.tabId !== 'number') {
    setStatus(`모바일 창 실행 실패: ${ensured?.error || ''}`, 'error', false);
    return;
  }

  companion = {
    tabId: ensured.tabId,
    windowId: ensured.windowId,
    profile: ensured.profile,
  };
  renderUI();

  if (ensured.created) {
    await waitForTabComplete(companion.tabId);
  }

  const pong = await waitForBridgeReady(companion.tabId);
  if (!pong) {
    setStatus(
      '모바일 인스타그램 창이 로드 중입니다. 화면이 뜬 뒤 아래 "모바일 창에 사진 첨부"를 한 번 더 눌러 주세요.',
      'error',
      false
    );
    return;
  }

  await syncCaptionToTab(companion.tabId);

  const shouldBurn =
    chkBurnCaption.checked && Boolean(getCaptionText()) && Boolean(selectedImageEl);
  const uploadDataUrl = shouldBurn ? renderCompositedDataUrl() : selectedOriginalDataUrl;
  const uploadMime = shouldBurn ? 'image/jpeg' : selectedFile.type || 'image/jpeg';
  const uploadName = shouldBurn
    ? selectedFile.name.replace(/\.[^.]+$/, '') + '_caption.jpg'
    : selectedFile.name;

  const payload = {
    type: 'IG_INJECT_FILE',
    name: uploadName,
    mimeType: uploadMime,
    dataUrl: uploadDataUrl,
    retried: false,
    resized: true, // Companion window is already 430x880 portrait (< 768px)
  };

  setStatus(`"${uploadName}"을(를) 모바일 창 스토리 화면으로 전달하는 중...`, 'info', false);

  try {
    let res = await chrome.tabs.sendMessage(companion.tabId, payload);

    if (res?.status === 'need_home') {
      setStatus('모바일 창을 인스타 홈으로 이동해 + → 스토리 메뉴를 여는 중...', 'info', false);
      await chrome.tabs.update(companion.tabId, { url: 'https://www.instagram.com/' });
      await waitForTabComplete(companion.tabId);
      await waitForBridgeReady(companion.tabId);
      await syncCaptionToTab(companion.tabId);
      res = await chrome.tabs.sendMessage(companion.tabId, { ...payload, retried: 'home' });
    }

    if (res?.status === 'try_create_story_url') {
      setStatus('모바일 창을 /create/story/로 이동하는 중...', 'info', false);
      await chrome.tabs.update(companion.tabId, {
        url: 'https://www.instagram.com/create/story/',
      });
      await waitForTabComplete(companion.tabId);
      await waitForBridgeReady(companion.tabId);
      await syncCaptionToTab(companion.tabId);
      res = await chrome.tabs.sendMessage(companion.tabId, { ...payload, retried: true });
    }

    await chrome.runtime.sendMessage({ type: 'FOCUS_COMPANION_WINDOW' }).catch(() => {});

    const captionNote =
      chkApiCaption.checked && getCaptionText() ? ' (캡션 자동 전송 대기 중)' : '';

    if (res?.status === 'attached') {
      setStatus(
        `"${uploadName}" 첨부 완료!${captionNote} 모바일 창에서 '내 스토리에 추가'를 누르세요.`,
        'success',
        false
      );
    } else if (res?.status === 'armed') {
      setStatus(
        `"${uploadName}" 준비 완료${captionNote} → 모바일 창 상단 '+ → 스토리'를 누르면 자동 첨부됩니다.`,
        'info',
        true
      );
    } else {
      setStatus(`첨부 실패: ${res?.error || '알 수 없는 오류'}`, 'error', false);
    }
  } catch (err) {
    setStatus(`모바일 창 연결 오류: ${String(err)}`, 'error', false);
  }
}

// Caption event listeners
captionInput.addEventListener('input', () => {
  updateCharCount();
  updateLivePreview();

  if (captionSyncTimer) clearTimeout(captionSyncTimer);
  captionSyncTimer = setTimeout(async () => {
    captionSyncTimer = null;
    if (!companion) return;
    const ok = await syncCaptionToTab(companion.tabId);
    if (ok && chkApiCaption.checked && getCaptionText()) {
      setStatus(
        '스토리 캡션이 모바일 창과 동기화되었습니다. 스토리를 올리면 함께 전송됩니다.',
        'info',
        false
      );
    }
  }, 250);
});

chkApiCaption.addEventListener('change', async () => {
  if (companion) {
    await syncCaptionToTab(companion.tabId);
  }
});

chkBurnCaption.addEventListener('change', () => {
  updateLivePreview();
  if (selectedFile && chkBurnCaption.checked && getCaptionText()) {
    setStatus(
      '사진 하단 문구가 미리보기에 반영되었습니다. "모바일 창에 사진 첨부"를 눌러 적용하세요.',
      'info',
      false
    );
  }
});

// Photo dropzone & upload listeners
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
  selectedOriginalDataUrl = null;
  selectedImageEl = null;
  previewImg.removeAttribute('src');
  dropzoneEmpty.classList.remove('hidden');
  previewWrap.classList.add('hidden');
  btnClearPhoto.classList.add('hidden');
  btnUpload.disabled = true;

  if (companion) {
    chrome.tabs.sendMessage(companion.tabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setStatus(
    '사진을 선택하면 전용 모바일 세로 창(430×880)이 열리고 스토리 작성 화면에 자동 첨부됩니다.',
    '',
    false
  );
});

btnUpload.addEventListener('click', () => {
  uploadSelectedFileToCompanion();
});

btnCancelArmed.addEventListener('click', async () => {
  if (companion) {
    chrome.tabs.sendMessage(companion.tabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setStatus('자동 첨부 대기를 취소했습니다.', '', false);
});

async function switchProfile(nextProfile) {
  renderProfileButtons(nextProfile);
  const res = await chrome.runtime.sendMessage({
    type: 'SET_DEFAULT_PROFILE',
    profile: nextProfile,
  });
  if (res?.ok && res.reloadedCompanion) {
    setStatus(
      `모바일 창을 ${nextProfile === 'ios' ? 'iPhone' : 'Android'} 모드로 전환했습니다.`,
      'success',
      false
    );
  }
  await refreshStatus();
}

profAndroidBtn.addEventListener('click', () => switchProfile('android'));
profIosBtn.addEventListener('click', () => switchProfile('ios'));

btnOpenCompanion.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({
    type: 'ENSURE_COMPANION_WINDOW',
    profile: currentProfile,
    anchorWindowId: activeWindowId,
    focus: true,
  });
  if (res?.ok) {
    companion = { tabId: res.tabId, windowId: res.windowId, profile: res.profile };
    renderUI();
    setStatus(
      res.created
        ? '전용 모바일 세로 창(430×880)을 열었습니다. 사이드 패널에서 사진을 올리면 자동 첨부됩니다.'
        : '열려 있는 모바일 세로 창을 앞으로 가져왔습니다.',
      'success',
      false
    );
    if (chkApiCaption.checked && getCaptionText()) {
      if (res.created) await waitForTabComplete(companion.tabId);
      const pong = await waitForBridgeReady(companion.tabId, 10);
      if (pong) await syncCaptionToTab(companion.tabId);
    }
  }
});

btnCloseCompanion.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLOSE_COMPANION_WINDOW' });
  companion = null;
  renderUI();
  setStatus('모바일 세로 창을 닫았습니다.', '', false);
});

btnResetDesktopTab.addEventListener('click', async () => {
  if (activeTabId === null) return;
  await chrome.runtime.sendMessage({
    type: 'DISABLE_MOBILE_TAB',
    tabId: activeTabId,
    reload: true,
  });
  activeTabMobile = false;
  renderUI();
  setStatus('메인 창의 인스타그램 탭을 데스크톱 모드로 복구했습니다.', '', false);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'IG_INJECT_EVENT') {
    if (msg.status === 'attached') {
      const captionNote =
        chkApiCaption.checked && getCaptionText() ? ' (캡션 자동 전송 대기 중)' : '';
      setStatus(
        `"${msg.fileName}" 첨부 완료!${captionNote} 모바일 창에서 '내 스토리에 추가'를 누르세요.`,
        'success',
        false
      );
    } else if (msg.status === 'expired') {
      setStatus('자동 첨부 대기 시간이 만료되었습니다. 다시 첨부 버튼을 눌러 주세요.', '', false);
    } else if (msg.status === 'error') {
      setStatus(`첨부 오류: ${msg.error || ''}`, 'error', false);
    }
  } else if (msg.type === 'IG_CAPTION_RESULT') {
    if (msg.ok) {
      const extra = [];
      if (msg.transport) extra.push(msg.transport);
      if (msg.hadSignedBody) extra.push('signed_body');
      if (msg.serverCaptionPresent === true) extra.push('서버 반영 확인');
      else if (msg.serverCaptionPresent === false) extra.push('서버 응답 캡션 미포함');
      const detailText = extra.length ? ` · ${extra.join(', ')}` : '';
      setStatus(
        `스토리 캡션("${msg.caption}") 전송 완료! (HTTP ${msg.status}${detailText})`,
        'success',
        false
      );
      captionInput.value = '';
      updateCharCount();
    } else {
      setStatus(
        `스토리 캡션 전송 응답: HTTP ${msg.status} (${msg.path || ''}). 표시되지 않으면 "사진 하단에도 문구 직접 합성" 옵션을 사용해 보세요.`,
        'error',
        false
      );
    }
  } else if (msg.type === 'IG_CAPTION_DIAG') {
    const posts = Array.isArray(msg.recentPosts) ? msg.recentPosts : [];
    const summary = posts
      .map((p) => `${p.via}:${p.path}${p.friendlyName ? `(${p.friendlyName})` : ''}`)
      .join(' → ');
    setStatus(
      `사진 업로드는 감지됐으나 캡션 엔드포인트 미매칭 (${summary || '후속 POST 없음'}). 이 메시지를 알려주시면 바로 맞춰드릴게요.`,
      'error',
      false
    );
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (companion && companion.tabId === tabId) {
    companion = null;
    renderUI();
  }
});

chrome.tabs.onActivated.addListener(() => {
  refreshStatus().catch(() => {});
});

updateCharCount();
refreshStatus().catch(() => {});
