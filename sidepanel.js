const INSTAGRAM_ORIGIN = 'https://www.instagram.com';
const INSTAGRAM_HOME_URL = 'https://www.instagram.com/';

const iframeEl = document.getElementById('ig-frame');
const loadingOverlay = document.getElementById('loading-overlay');
const statusDot = document.getElementById('status-dot');
const btnHome = document.getElementById('btn-home');
const btnReload = document.getElementById('btn-reload');
const btnProfile = document.getElementById('btn-profile');
const btnPopup = document.getElementById('btn-popup');
const dropzone = document.getElementById('dropzone');
const quickFileInput = document.getElementById('quick-file-input');
const btnPickFile = document.getElementById('btn-pick-file');
const btnCancelFile = document.getElementById('btn-cancel-file');
const uploadStatus = document.getElementById('upload-status');

let currentProfile = 'android';
let bridgeReady = false;
let loadWatchdog = null;

// Keep a live port to background.js so Side Panel DNR rules stay active only while open.
const panelPort = chrome.runtime.connect({ name: 'ig-sidepanel' });
panelPort.onDisconnect.addListener(() => {
  // Service worker restarted; rules will be re-ensured on next action/reload.
});

function setUploadStatus(text, variant = '', showCancel = false) {
  uploadStatus.textContent = text;
  uploadStatus.className = 'upload-hint' + (variant ? ` ${variant}` : '');
  btnCancelFile.classList.toggle('hidden', !showCancel);
}

function updateProfileButton(profile) {
  currentProfile = profile === 'ios' ? 'ios' : 'android';
  btnProfile.textContent = currentProfile === 'ios' ? 'iPhone' : 'Android';
}

function loadInstagram(url = INSTAGRAM_HOME_URL) {
  bridgeReady = false;
  if (loadWatchdog) {
    clearTimeout(loadWatchdog);
    loadWatchdog = null;
  }

  statusDot.classList.remove('ready');
  statusDot.title = '모바일 세로 모드 로딩 중';
  loadingOverlay.classList.remove('hidden');

  // window.name tells spoof-main.js synchronously at document_start to activate
  // mobile & portrait spoofing exclusively for this Side Panel iframe.
  iframeEl.name = `ig_story_mobile_frame:${currentProfile}`;
  if (iframeEl.src === url) {
    iframeEl.src = 'about:blank';
    requestAnimationFrame(() => {
      iframeEl.name = `ig_story_mobile_frame:${currentProfile}`;
      iframeEl.src = url;
    });
  } else {
    iframeEl.src = url;
  }

  // If the bridge does not respond (e.g. cached Service Worker or strict iframe block),
  // guide the user to reload or open the standalone portrait window.
  loadWatchdog = setTimeout(() => {
    if (!bridgeReady) {
      loadingOverlay.classList.add('hidden');
      setUploadStatus(
        '화면이 차단되면 ↻ 새로고침하거나 우측 상단 "새 창 ↗"을 눌러 주세요.',
        'active',
        false
      );
    }
  }, 5000);
}

async function ensureRulesAndLoad(url = INSTAGRAM_HOME_URL) {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'ENSURE_RULES' });
    if (!res?.ok) {
      setUploadStatus(`규칙 적용 오류: ${res?.error || '알 수 없는 오류'}`, 'error', false);
      loadingOverlay.classList.add('hidden');
      return;
    }
    updateProfileButton(res.profile);

    // Confirm session rules are visible before triggering the iframe navigation.
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    if (!rules.some((r) => r.id === 1)) {
      setUploadStatus('세션 규칙이 아직 반영되지 않았습니다. ↻ 새로고침을 눌러 주세요.', 'error', false);
    }
  } catch (err) {
    console.error('[IG Story Side Panel] ENSURE_RULES failed:', err);
    setUploadStatus(`초기화 오류: ${String(err)}`, 'error', false);
  }
  loadInstagram(url);
}

iframeEl.addEventListener('load', () => {
  loadingOverlay.classList.add('hidden');
  try {
    iframeEl.contentWindow?.postMessage({ type: 'IG_STORY_PING' }, INSTAGRAM_ORIGIN);
  } catch (_) {
    // Ignore cross-origin before Instagram settles
  }
});

window.addEventListener('message', (event) => {
  if (event.origin !== INSTAGRAM_ORIGIN) return;
  const msg = event.data;
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'IG_STORY_PONG') {
    bridgeReady = true;
    if (loadWatchdog) {
      clearTimeout(loadWatchdog);
      loadWatchdog = null;
    }
    statusDot.classList.add('ready');
    statusDot.title = `모바일 세로 모드 활성 (${msg.orientation}, ${msg.viewport?.width}×${msg.viewport?.height})`;
    loadingOverlay.classList.add('hidden');
    return;
  }

  if (msg.type === 'IG_STORY_INJECT_RESULT') {
    if (msg.status === 'attached') {
      setUploadStatus(`"${msg.fileName}" 첨부 완료! 아래에서 스토리를 편집·공유하세요.`, 'success', false);
    } else if (msg.status === 'armed') {
      setUploadStatus(
        `"${msg.fileName}" 준비됨 → 아래에서 '내 스토리(+)'를 누르면 자동 첨부됩니다`,
        'active',
        true
      );
    } else if (msg.status === 'disarmed') {
      setUploadStatus('사진을 놓거나 아래 인스타에서 바로 스토리를 올리세요', '', false);
    } else if (msg.status === 'expired') {
      setUploadStatus('대기 시간이 만료되었습니다. 사진을 다시 선택해 주세요.', '', false);
    } else if (msg.status === 'error') {
      setUploadStatus(`첨부 중 오류: ${msg.error || '알 수 없는 오류'}`, 'error', false);
    }
  }
});

async function sendFileToInstagram(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setUploadStatus('이미지 파일(JPG/PNG/WebP/HEIC)만 업로드할 수 있습니다.', 'error', false);
    return;
  }

  if (!iframeEl.contentWindow) {
    setUploadStatus('인스타그램 페이지가 아직 로드되지 않았습니다.', 'error', false);
    return;
  }

  try {
    setUploadStatus(`"${file.name}" 전달 중...`, 'active', false);
    const buffer = await file.arrayBuffer();
    iframeEl.contentWindow.postMessage(
      {
        type: 'IG_STORY_INJECT_FILE',
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        buffer,
      },
      INSTAGRAM_ORIGIN,
      [buffer]
    );

    if (!bridgeReady) {
      setUploadStatus(
        '로그인 상태인지 확인한 뒤, 페이지 로드 완료 후 다시 시도해 주세요.',
        'active',
        false
      );
    }
  } catch (err) {
    setUploadStatus(`파일 전달 실패: ${String(err)}`, 'error', false);
  }
}

btnHome.addEventListener('click', () => {
  ensureRulesAndLoad(INSTAGRAM_HOME_URL);
});

btnReload.addEventListener('click', () => {
  ensureRulesAndLoad(INSTAGRAM_HOME_URL);
});

btnProfile.addEventListener('click', async () => {
  const nextProfile = currentProfile === 'android' ? 'ios' : 'android';
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'SET_PROFILE',
      profile: nextProfile,
    });
    if (res?.ok) {
      updateProfileButton(res.profile);
      setUploadStatus(
        `${nextProfile === 'ios' ? 'iPhone' : 'Android'} 모드로 전환했습니다.`,
        '',
        false
      );
      loadInstagram(INSTAGRAM_HOME_URL);
    }
  } catch (err) {
    setUploadStatus(`프로필 전환 실패: ${String(err)}`, 'error', false);
  }
});

btnPopup.addEventListener('click', async () => {
  try {
    await chrome.runtime.sendMessage({ type: 'OPEN_POPUP_WINDOW', path: 'home' });
  } catch (err) {
    setUploadStatus(`세로 창 열기 실패: ${String(err)}`, 'error', false);
  }
});

btnPickFile.addEventListener('click', () => {
  quickFileInput.value = '';
  quickFileInput.click();
});

quickFileInput.addEventListener('change', () => {
  const file = quickFileInput.files?.[0];
  if (file) sendFileToInstagram(file);
});

btnCancelFile.addEventListener('click', () => {
  try {
    iframeEl.contentWindow?.postMessage({ type: 'IG_STORY_DISARM_FILE' }, INSTAGRAM_ORIGIN);
  } catch (_) {
    // Ignore
  }
  setUploadStatus('사진을 놓거나 아래 인스타에서 바로 스토리를 올리세요', '', false);
});

['dragenter', 'dragover'].forEach((evtName) => {
  dropzone.addEventListener(evtName, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((evtName) => {
  dropzone.addEventListener(evtName, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove('dragover');
  });
});

dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) sendFileToInstagram(file);
});

ensureRulesAndLoad(INSTAGRAM_HOME_URL);
