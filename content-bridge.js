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
      document.documentElement.dataset.igStoryBlockFileDialog = '0';
    }
  }

  function armPendingFile(file) {
    disarmFile();
    pendingFile = file;
    if (document.documentElement) {
      document.documentElement.dataset.igStoryFileArmed = '1';
    }
    disarmTimer = setTimeout(() => {
      disarmFile();
      notifyPanel({ type: 'IG_INJECT_EVENT', status: 'expired' });
    }, 120_000);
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

  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findClickableAncestor(el) {
    if (!el) return null;
    const clickable = el.closest(
      'a, button, [role="button"], [role="menuitem"], [tabindex="0"]'
    );
    return clickable || el;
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

  // Searches both element [aria-label] and inner <svg aria-label> / <svg><title>
  function findClickableByLabels(patterns, filterFn = null) {
    const matched = [];
    const seen = new Set();

    const addIfMatch = (node, labelText) => {
      const label = String(labelText || '').trim();
      if (!label) return;
      if (!patterns.some((re) => re.test(label))) return;
      const target = findClickableAncestor(node);
      if (!target || seen.has(target) || !isVisibleElement(target)) return;
      if (filterFn && !filterFn(target, label)) return;
      seen.add(target);
      matched.push(target);
    };

    document.querySelectorAll('[aria-label]').forEach((el) => {
      addIfMatch(el, el.getAttribute('aria-label'));
    });

    document.querySelectorAll('svg > title').forEach((titleEl) => {
      addIfMatch(titleEl.parentElement, titleEl.textContent);
    });

    return matched;
  }

  function findDirectStoryTrigger() {
    const directLink = document.querySelector('a[href*="/create/story"]');
    if (directLink && isVisibleElement(directLink)) return directLink;

    const storyPatterns = [
      /add to (your )?story/i,
      /create.*story/i,
      /new story/i,
      /스토리\s*추가/,
      /스토리에\s*추가/,
      /새\s*스토리/,
      /^카메라$/,
      /^camera$/i,
    ];

    const matches = findClickableByLabels(storyPatterns);
    return matches[0] || null;
  }

  function findCreateMenuButtons() {
    const createPatterns = [
      /^새로운\s*게시물$/,
      /^새\s*게시물$/,
      /^만들기$/,
      /^게시물\s*만들기$/,
      /^new\s*post$/i,
      /^create$/i,
    ];

    // Prefer buttons located in top header or bottom navigation bars
    const matches = findClickableByLabels(createPatterns);
    matches.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.top - rb.top;
    });
    return matches;
  }

  function findNewlyAppearedStoryMenuItem(existingNodes) {
    const storyItemPatterns = [
      /^스토리$/,
      /^스토리\s*추가$/,
      /^새\s*스토리$/,
      /^내\s*스토리$/,
      /^story$/i,
      /^add to story$/i,
      /^new story$/i,
    ];

    const candidates = document.querySelectorAll(
      '[role="menuitem"], [role="button"], a, button, [role="dialog"] span, [role="menu"] span'
    );

    for (const el of candidates) {
      if (!isVisibleElement(el)) continue;
      const clickable = findClickableAncestor(el);
      if (!clickable || !isVisibleElement(clickable)) continue;

      const inOverlay = Boolean(
        clickable.closest('[role="menu"], [role="dialog"], [role="listbox"]')
      );
      const isNew = !existingNodes.has(clickable) && !existingNodes.has(el);
      if (!inOverlay && !isNew) continue;

      const text = (clickable.innerText || clickable.textContent || '').trim();
      const aria = (clickable.getAttribute('aria-label') || '').trim();
      if (
        storyItemPatterns.some((re) => re.test(text)) ||
        storyItemPatterns.some((re) => re.test(aria))
      ) {
        return clickable;
      }
    }

    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function tryOpenCreateMenuAndPickStory(file) {
    const createButtons = findCreateMenuButtons();
    if (createButtons.length === 0) return null;

    for (const btn of createButtons) {
      const snapshot = new Set(
        document.querySelectorAll(
          '[role="menuitem"], [role="button"], a, button, span'
        )
      );

      // Guard against buttons that directly open a Feed Post file picker instead of a menu.
      if (document.documentElement) {
        document.documentElement.dataset.igStoryFileArmed = '0';
        document.documentElement.dataset.igStoryBlockFileDialog = '1';
      }

      btn.click();

      let storyItem = null;
      for (let i = 0; i < 14; i += 1) {
        await sleep(90);
        storyItem = findNewlyAppearedStoryMenuItem(snapshot);
        if (storyItem) break;
      }

      if (document.documentElement) {
        document.documentElement.dataset.igStoryBlockFileDialog = '0';
      }

      if (storyItem) {
        armPendingFile(file);
        storyItem.click();
        await sleep(450);
        return pendingFile ? 'armed' : 'attached';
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
        pathname: window.location.pathname,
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
      (async () => {
        const file = dataUrlToFile(msg.dataUrl, msg.name, msg.mimeType);

        // 1. Direct attach if a Story file input is already present (e.g. /create/story/)
        const existingInput = findExistingStoryFileInput();
        if (existingInput) {
          disarmFile();
          attachFileToInput(existingInput, file);
          sendResponse({ ok: true, status: 'attached', fileName: file.name });
          return;
        }

        // 2. Direct Story-add trigger button (when 0 stories are active or Camera icon exists)
        const directTrigger = findDirectStoryTrigger();
        if (directTrigger) {
          armPendingFile(file);
          directTrigger.click();
          await sleep(450);
          sendResponse({
            ok: true,
            status: pendingFile ? 'armed' : 'attached',
            fileName: file.name,
          });
          return;
        }

        // 3. When 1+ Story is already uploaded, open the '+' Create menu and pick '스토리/Story'
        const menuResult = await tryOpenCreateMenuAndPickStory(file);
        if (menuResult) {
          sendResponse({ ok: true, status: menuResult, fileName: file.name });
          return;
        }

        // 4. Not found on current view: ask Side Panel to navigate to / or /create/story/
        const path = window.location.pathname || '/';
        if (!msg.retried && path !== '/' && !path.startsWith('/create/story')) {
          sendResponse({
            ok: true,
            status: 'need_home',
            fileName: file.name,
          });
          return;
        }
        if (
          (!msg.retried || msg.retried === 'home') &&
          !path.startsWith('/create/story')
        ) {
          sendResponse({
            ok: true,
            status: 'try_create_story_url',
            fileName: file.name,
          });
          return;
        }

        // 5. Fallback: keep file armed so user's next Story tap auto-attaches it
        armPendingFile(file);
        sendResponse({ ok: true, status: 'armed', fileName: file.name });
      })().catch((err) => {
        disarmFile();
        sendResponse({ ok: false, status: 'error', error: String(err) });
      });
      return true;
    }

    return false;
  });
})();
