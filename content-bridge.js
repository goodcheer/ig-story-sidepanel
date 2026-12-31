(() => {
  'use strict';

  const FRAME_PREFIX = 'ig_story_mobile_frame:';
  if (window.self === window.top || !String(window.name || '').startsWith(FRAME_PREFIX)) {
    return;
  }

  const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

  let pendingFile = null;
  let disarmTimer = null;

  function postToPanel(payload) {
    try {
      window.parent.postMessage(payload, EXTENSION_ORIGIN);
    } catch (_) {
      // Ignore if parent frame is gone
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

    // Prefer inputs accepting images inside a story creation route or form.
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
      postToPanel({
        type: 'IG_STORY_INJECT_RESULT',
        status: 'attached',
        fileName: file.name,
      });
    } catch (err) {
      postToPanel({
        type: 'IG_STORY_INJECT_RESULT',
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

  window.addEventListener('message', (event) => {
    if (event.origin !== EXTENSION_ORIGIN) return;
    const msg = event.data;
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'IG_STORY_PING') {
      postToPanel({
        type: 'IG_STORY_PONG',
        url: window.location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        orientation: window.screen?.orientation?.type || 'unknown',
      });
      return;
    }

    if (msg.type === 'IG_STORY_DISARM_FILE') {
      disarmFile();
      postToPanel({ type: 'IG_STORY_INJECT_RESULT', status: 'disarmed' });
      return;
    }

    if (msg.type === 'IG_STORY_INJECT_FILE') {
      try {
        const file = new File([msg.buffer], msg.name || 'story.jpg', {
          type: msg.mimeType || 'image/jpeg',
          lastModified: Date.now(),
        });

        // 1. If a story file input is already present in the DOM, attach directly.
        const existingInput = findExistingStoryFileInput();
        if (existingInput) {
          disarmFile();
          attachFileToInput(existingInput, file);
          postToPanel({
            type: 'IG_STORY_INJECT_RESULT',
            status: 'attached',
            fileName: file.name,
          });
          return;
        }

        // 2. Otherwise arm one-shot interception on HTMLInputElement.prototype.click.
        disarmFile();
        pendingFile = file;
        document.documentElement.dataset.igStoryFileArmed = '1';
        disarmTimer = setTimeout(() => {
          disarmFile();
          postToPanel({ type: 'IG_STORY_INJECT_RESULT', status: 'expired' });
        }, 60_000);

        // 3. Try triggering an unambiguous Story-add button automatically.
        const trigger = findStoryTriggerButton();
        if (trigger) {
          trigger.click();
          // Give the page a brief moment to invoke input.click(); if still armed,
          // notify the user to tap the story button manually.
          setTimeout(() => {
            if (pendingFile) {
              postToPanel({
                type: 'IG_STORY_INJECT_RESULT',
                status: 'armed',
                fileName: file.name,
              });
            }
          }, 400);
        } else {
          postToPanel({
            type: 'IG_STORY_INJECT_RESULT',
            status: 'armed',
            fileName: file.name,
          });
        }
      } catch (err) {
        disarmFile();
        postToPanel({
          type: 'IG_STORY_INJECT_RESULT',
          status: 'error',
          error: String(err),
        });
      }
    }
  });

  // Notify parent panel once bridge is ready.
  postToPanel({
    type: 'IG_STORY_PONG',
    url: window.location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    orientation: window.screen?.orientation?.type || 'unknown',
  });
})();
