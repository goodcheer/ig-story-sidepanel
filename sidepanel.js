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
const captionInput = document.getElementById('caption-input');
const captionCount = document.getElementById('caption-count');
const chkApiCaption = document.getElementById('chk-api-caption');
const chkBurnCaption = document.getElementById('chk-burn-caption');
const btnUpload = document.getElementById('btn-upload');
const btnCancelArmed = document.getElementById('btn-cancel-armed');
const uploadStatus = document.getElementById('upload-status');

const profAndroidBtn = document.getElementById('prof-android');
const profIosBtn = document.getElementById('prof-ios');
const btnToggleMobile = document.getElementById('btn-toggle-mobile');
const btnOpenIg = document.getElementById('btn-open-ig');
const btnPortraitWindow = document.getElementById('btn-portrait-window');

let activeTabId = null;
let activeWindowId = null;
let canRestoreWindow = false;
let isInstagramTab = false;
let mobileEnabled = false;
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

function renderTabUI(pageInfo = null) {
  btnPortraitWindow.textContent = canRestoreWindow
    ? '창 크기 원래대로'
    : '모바일 너비 맞추기';

  if (!isInstagramTab) {
    statusDot.className = 'status-dot';
    tabStatusText.textContent = '현재 탭이 Instagram이 아닙니다';
    btnToggleMobile.textContent = '모바일 모드로 Instagram 열기';
    btnToggleMobile.classList.remove('active-on');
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

  rotateAlert.classList.toggle('hidden', !pageInfo?.rotatePromptDetected);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function syncCaptionToTab(tabId = activeTabId) {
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

async function refreshTabState() {
  const tab = await getActiveTab();
  activeTabId = typeof tab?.id === 'number' ? tab.id : null;
  activeWindowId = typeof tab?.windowId === 'number' ? tab.windowId : null;
  // host_permissions only exposes tab.url for https://*.instagram.com/*
  isInstagramTab = Boolean(tab?.url && /^https:\/\/([^/]+\.)?instagram\.com\//i.test(tab.url));

  const [state, winState] = await Promise.all([
    chrome.runtime.sendMessage({
      type: 'GET_TAB_STATE',
      tabId: activeTabId,
    }),
    chrome.runtime.sendMessage({
      type: 'GET_WINDOW_RESIZE_STATE',
      windowId: activeWindowId,
    }),
  ]);

  if (state?.ok) {
    mobileEnabled = Boolean(state.enabled);
    renderProfileButtons(state.profile);
  } else {
    mobileEnabled = false;
  }
  canRestoreWindow = Boolean(winState?.canRestore);

  let pageInfo = null;
  if (isInstagramTab && activeTabId !== null) {
    try {
      pageInfo = await chrome.tabs.sendMessage(activeTabId, { type: 'IG_PING' });
      if (pageInfo?.mobileActive) {
        mobileEnabled = true;
      }
      // Keep caption synchronized with the active Instagram tab
      if (chkApiCaption.checked && getCaptionText()) {
        await syncCaptionToTab(activeTabId);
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
  // Place comfortably in the lower safe zone above Instagram's Story bottom action bar
  const boxY = Math.max(
    Math.round(h * 0.1),
    Math.round(h * 0.84 - boxH)
  );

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
      // HEIC may not decode in Canvas; still allow direct file upload without burn-in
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

    await injectSelectedFileToInstagram();
  } catch (err) {
    setStatus(`파일을 읽지 못했습니다: ${String(err)}`, 'error', false);
  }
}

async function injectSelectedFileToInstagram() {
  if (!selectedFile || !selectedOriginalDataUrl) return;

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

  // Always sync API caption right before attaching the photo.
  await syncCaptionToTab(targetTabId);

  const shouldBurn = chkBurnCaption.checked && Boolean(getCaptionText()) && Boolean(selectedImageEl);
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
    resized: false,
  };

  setStatus(`"${uploadName}"을(를) 스토리 작성 화면으로 전달하는 중...`, 'info', false);

  try {
    let res = await chrome.tabs.sendMessage(targetTabId, payload);

    // If tab viewport is >= 768px wide, Instagram hides the mobile '+' header.
    // Resize the current normal window to mobile width while keeping the Side Panel open!
    if (res?.status === 'need_mobile_width') {
      setStatus(
        '사이드 패널을 유지한 채 모바일 너비로 조정해 + → 스토리 버튼을 여는 중...',
        'info',
        false
      );
      const resized = await chrome.runtime.sendMessage({
        type: 'RESIZE_FOR_MOBILE_SIDEPANEL',
        windowId: activeWindowId,
        sidePanelWidth: window.innerWidth,
      });
      if (resized?.ok) {
        canRestoreWindow = true;
        renderTabUI();
        // Wait for Instagram's responsive layout to render the mobile top '+' header
        await new Promise((r) => setTimeout(r, 650));
        await syncCaptionToTab(targetTabId);
        res = await chrome.tabs.sendMessage(targetTabId, { ...payload, resized: true });
      }
    }

    // If the user is on a subpage (e.g. viewing an existing story), auto-navigate to home (/)
    if (res?.status === 'need_home') {
      setStatus('인스타그램 홈으로 이동해 스토리 작성 화면을 여는 중...', 'info', false);
      await chrome.tabs.update(targetTabId, { url: 'https://www.instagram.com/' });
      await waitForTabComplete(targetTabId);
      await waitForBridgeReady(targetTabId);
      await syncCaptionToTab(targetTabId);
      res = await chrome.tabs.sendMessage(targetTabId, {
        ...payload,
        retried: 'home',
        resized: true,
      });
    }

    // If the '+' menu or story button is hidden, try /create/story/ directly
    if (res?.status === 'try_create_story_url') {
      setStatus('스토리 작성 페이지(/create/story/)로 자동 이동하는 중...', 'info', false);
      await chrome.tabs.update(targetTabId, {
        url: 'https://www.instagram.com/create/story/',
      });
      await waitForTabComplete(targetTabId);
      await waitForBridgeReady(targetTabId);
      await syncCaptionToTab(targetTabId);
      res = await chrome.tabs.sendMessage(targetTabId, {
        ...payload,
        retried: true,
        resized: true,
      });
    }

    const captionNote =
      chkApiCaption.checked && getCaptionText()
        ? ' (캡션 자동 전송 대기 중)'
        : '';

    if (res?.status === 'attached') {
      setStatus(
        `"${uploadName}" 첨부 완료!${captionNote} 인스타그램에서 '내 스토리에 추가'를 누르세요.`,
        'success',
        false
      );
    } else if (res?.status === 'armed') {
      setStatus(
        `"${uploadName}" 준비 완료${captionNote} → 왼쪽 상단 '+ → 스토리'를 누르면 자동 첨부됩니다.`,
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

// Caption event listeners
captionInput.addEventListener('input', () => {
  updateCharCount();
  updateLivePreview();

  if (captionSyncTimer) clearTimeout(captionSyncTimer);
  captionSyncTimer = setTimeout(async () => {
    captionSyncTimer = null;
    if (!isInstagramTab || activeTabId === null) return;
    const ok = await syncCaptionToTab(activeTabId);
    if (ok && chkApiCaption.checked && getCaptionText()) {
      setStatus(
        '스토리 캡션이 동기화되었습니다. 인스타그램에서 스토리를 올리면 함께 전송됩니다.',
        'info',
        false
      );
    }
  }, 250);
});

chkApiCaption.addEventListener('change', async () => {
  if (isInstagramTab && activeTabId !== null) {
    await syncCaptionToTab(activeTabId);
  }
});

chkBurnCaption.addEventListener('change', () => {
  updateLivePreview();
  if (selectedFile && chkBurnCaption.checked && getCaptionText()) {
    setStatus(
      '사진 하단 문구가 미리보기에 반영되었습니다. "현재 인스타 탭에 사진 첨부"를 눌러 적용하세요.',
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

  if (isInstagramTab && activeTabId !== null) {
    chrome.tabs.sendMessage(activeTabId, { type: 'IG_DISARM_FILE' }).catch(() => {});
  }
  setStatus(
    '사진과 캡션을 입력하면 모바일·회전 우회를 적용하고 스토리 업로드를 준비합니다.',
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

async function resizeForMobileKeepingSidePanel() {
  let realTabWidth = null;
  if (isInstagramTab && activeTabId !== null) {
    if (!mobileEnabled) {
      await chrome.runtime.sendMessage({
        type: 'ENABLE_MOBILE_TAB',
        tabId: activeTabId,
        profile: currentProfile,
        reload: false,
      });
    }
    try {
      const pong = await chrome.tabs.sendMessage(activeTabId, { type: 'IG_PING' });
      if (typeof pong?.viewport?.width === 'number') {
        realTabWidth = pong.viewport.width;
      }
    } catch (_) {
      // Fall back to default calculation
    }
  }
  const res = await chrome.runtime.sendMessage({
    type: 'RESIZE_FOR_MOBILE_SIDEPANEL',
    windowId: activeWindowId,
    sidePanelWidth: window.innerWidth,
    realTabWidth,
  });
  if (res?.ok) {
    canRestoreWindow = true;
    renderTabUI();
    setStatus(
      `모바일 너비(창 ${res.width}px)로 조정했습니다. 상단 + → 스토리 메뉴를 확인해 주세요.`,
      'success',
      false
    );
  }
}

async function toggleWindowMobileWidth() {
  if (canRestoreWindow) {
    const res = await chrome.runtime.sendMessage({
      type: 'RESTORE_WINDOW_BOUNDS',
      windowId: activeWindowId,
    });
    if (res?.ok) {
      canRestoreWindow = false;
      renderTabUI();
      setStatus('브라우저 창 크기를 원래대로 복구했습니다.', '', false);
    }
    return;
  }
  await resizeForMobileKeepingSidePanel();
}

btnPortraitWindow.addEventListener('click', toggleWindowMobileWidth);
btnFixRotate.addEventListener('click', resizeForMobileKeepingSidePanel);

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'IG_INJECT_EVENT') {
    if (msg.status === 'attached') {
      const captionNote =
        chkApiCaption.checked && getCaptionText()
          ? ' (캡션 자동 전송 대기 중)'
          : '';
      setStatus(
        `"${msg.fileName}" 첨부 완료!${captionNote} 인스타그램에서 '내 스토리에 추가'를 누르세요.`,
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
  } else if (msg.type === 'IG_CAPTION_RESULT') {
    if (msg.ok) {
      setStatus(
        `스토리 캡션("${msg.caption}")이 업로드 요청에 포함되어 전송되었습니다! (HTTP ${msg.status})`,
        'success',
        false
      );
      captionInput.value = '';
      updateCharCount();
    } else {
      setStatus(
        `스토리 캡션 전송 응답: HTTP ${msg.status}. 표시되지 않으면 "사진 하단에도 문구 직접 합성" 옵션을 사용해 보세요.`,
        'error',
        false
      );
    }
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

updateCharCount();
refreshTabState().catch(() => {});
