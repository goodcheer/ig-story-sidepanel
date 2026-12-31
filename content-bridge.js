(() => {
  'use strict';

  let pendingFile = null;
  let disarmTimer = null;

  function isMobileActive() {
    return Boolean(document.documentElement?.dataset?.igStoryMobileActive);
  }

  function hasRotatePrompt() {
    const text = document.body?.innerText || '';
    return /기기를 회전|Rotate your device/i.test(text);
  }

  function notifyPanel(payload) {
    try {
      chrome.runtime.sendMessage(payload).catch(() => {});
    } catch (_) {
      // Side panel might be closed
    }
  }

  function disarmFile() {
    pendingFile = null;
    if (disarmTimer) {
      clearTimeout(disarmTimer);
      disarmTimer = null;
    }
    if (document.documentElement) {
      document.documentElement.dataset.igStoryFileArmed = '0';
    }
  }

  function dataUrlToFile(dataUrl, name, fallbackMime) {
    const commaIdx = dataUrl.indexOf(',');
    const meta = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const mimeMatch = meta.match(/data:([^;]+);/i);
    const mimeType = (mimeMatch && mimeMatch[1]) || fallbackMime || 'image/jpeg';

    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], name || 'story.jpg', {
      type: mimeType,
      lastModified: Date.now(),
    });
  }

  function attachFileToInput(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);

    const filesSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'files'
    )?.set;

    if (filesSetter) {
      filesSetter.call(input, dt.files);
    } else {
      input.files = dt.files;
    }

    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  function findExistingStoryFileInput() {
    const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
    if (inputs.length === 0) return null;

    const imageInputs = inputs.filter((el) => {
      const accept = (el.getAttribute('accept') || '').toLowerCase();
      return !accept || accept.includes('image');
    });

    if (window.location.pathname.includes('/create/story') && imageInputs.length > 0) {
      return imageInputs[0];
    }

    const storyFormInput = imageInputs.find((el) => {
      const form = el.closest('form');
      if (!form) return false;
      const text = (form.getAttribute('aria-label') || form.textContent || '').toLowerCase();
      return text.includes('story') || text.includes('스토리');
    });

    return storyFormInput || null;
  }

  function findStoryTriggerButton() {
    const directLink = document.querySelector('a[href*="/create/story"]');
    if (directLink) return directLink;

    const candidates = document.querySelectorAll(
      'button[aria-label], [role="button"][aria-label], a[aria-label]'
    );
    const patterns = [
      /add to (your )?story/i,
      /create.*story/i,
      /스토리\s*추가/,
      /스토리에\s*추가/,
      /새\s*스토리/,
    ];

    for (const el of candidates) {
      const label = el.getAttribute('aria-label') || '';
      if (patterns.some((re) => re.test(label))) {
        return el;
      }
    }

    return null;
  }

  // Listen for intercepted HTMLInputElement.click() from spoof-main.js (MAIN world).
  document.addEventListener('__ig_story_input_intercepted__', () => {
    const input = document.querySelector('input[data-ig-story-target="1"]');
    if (!input) return;

    input.removeAttribute('data-ig-story-target');
    const wasTempAttached = input.getAttribute('data-ig-story-temp-attached') === '1';
    input.removeAttribute('data-ig-story-temp-attached');

    const file = pendingFile;
    disarmFile();

    if (!file) return;

    try {
      attachFileToInput(input, file);
      notifyPanel({
        type: 'IG_INJECT_EVENT',
        status: 'attached',
        fileName: file.name,
      });
    } catch (err) {
      notifyPanel({
        type: 'IG_INJECT_EVENT',
        status: 'error',
        error: String(err),
      });
    } finally {
      if (wasTempAttached) {
        setTimeout(() => {
          if (input.parentNode) input.parentNode.removeChild(input);
        }, 1000);
      }
    }
  });

  // Watch for Instagram's rotate-device warning in case CSS @media (orientation: landscape)
  // triggers on a wide desktop window, so the Side Panel can offer 1-click portrait resizing.
  let lastRotateState = false;
  let observerTimer = null;
  if (document.body) {
    const observer = new MutationObserver(() => {
      if (!isMobileActive()) return;
      if (observerTimer) return;
      observerTimer = setTimeout(() => {
        observerTimer = null;
        const detected = hasRotatePrompt();
        if (detected !== lastRotateState) {
          lastRotateState = detected;
          notifyPanel({
            type: 'IG_ROTATE_STATE',
            rotatePromptDetected: detected,
          });
        }
      }, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Forward Story caption injection result from spoof-main.js back to Side Panel.
  document.addEventListener('__ig_story_caption_sent__', (event) => {
    const detail = event?.detail || {};
    notifyPanel({
      type: 'IG_CAPTION_RESULT',
      ok: Boolean(detail.ok),
      status: detail.status,
      caption: detail.caption || '',
      transport: detail.transport || '',
    });
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;

    if (msg.type === 'IG_PING') {
      sendResponse({
        ok: true,
        url: window.location.href,
        mobileActive: isMobileActive(),
        profile: document.documentElement?.dataset?.igStoryMobileActive || null,
        rotatePromptDetected: hasRotatePrompt(),
        pendingCaption: document.documentElement?.dataset?.igStoryCaption || '',
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      return false;
    }

    if (msg.type === 'IG_SET_CAPTION') {
      const text = typeof msg.caption === 'string' ? msg.caption.trim() : '';
      if (document.documentElement) {
        if (text) {
          document.documentElement.dataset.igStoryCaption = text;
        } else {
          delete document.documentElement.dataset.igStoryCaption;
        }
      }
      sendResponse({ ok: true, caption: text });
      return false;
    }

    if (msg.type === 'IG_DISARM_FILE') {
      disarmFile();
      sendResponse({ ok: true, status: 'disarmed' });
      return false;
    }

    if (msg.type === 'IG_INJECT_FILE') {
      try {
        const file = dataUrlToFile(msg.dataUrl, msg.name, msg.mimeType);

        // 1. Direct attach if a story file input already exists
        const existingInput = findExistingStoryFileInput();
        if (existingInput) {
          disarmFile();
          attachFileToInput(existingInput, file);
          sendResponse({ ok: true, status: 'attached', fileName: file.name });
          return false;
        }

        // 2. Arm one-shot interception on HTMLInputElement.prototype.click
        disarmFile();
        pendingFile = file;
        document.documentElement.dataset.igStoryFileArmed = '1';
        disarmTimer = setTimeout(() => {
          disarmFile();
          notifyPanel({ type: 'IG_INJECT_EVENT', status: 'expired' });
        }, 120_000);

        // 3. Try auto-clicking an unambiguous Story-add button
        const trigger = findStoryTriggerButton();
        if (trigger) {
          trigger.click();
          setTimeout(() => {
            if (pendingFile) {
              sendResponse({ ok: true, status: 'armed', fileName: file.name });
            } else {
              sendResponse({ ok: true, status: 'attached', fileName: file.name });
            }
          }, 450);
          return true;
        }

        sendResponse({ ok: true, status: 'armed', fileName: file.name });
        return false;
      } catch (err) {
        disarmFile();
        sendResponse({ ok: false, status: 'error', error: String(err) });
        return false;
      }
    }

    return false;
  });
})();
