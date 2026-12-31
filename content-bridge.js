// ISOLATED-world bridge inside instagram.com:
//   - Persists pending caption in dataset + sessionStorage across navigations
//   - Discovers Story creation triggers (direct button or top '+' -> '스토리/Story' menu)
//   - Attaches dropped File via DataTransfer when spoof-main.js intercepts input.click()
//   - Forwards trusted MAIN-world postMessage events to the Side Panel

(() => {
  'use strict';

  const CAPTION_KEY = '__ig_story_pending_caption__';
  const CLICKABLE_SEL = 'a, button, [role="button"], [role="menuitem"], [tabindex="0"]';

  let pendingFile = null;
  let disarmTimer = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const notifyPanel = (payload) => {
    try {
      chrome.runtime.sendMessage(payload).catch(() => {});
    } catch (_) {}
  };

  // ---------- Caption Storage ----------
  function readCaption() {
    const ds = document.documentElement?.dataset?.igStoryCaption;
    if (typeof ds === 'string' && ds.trim()) return ds.trim();
    try {
      return (window.sessionStorage.getItem(CAPTION_KEY) || '').trim();
    } catch (_) {
      return '';
    }
  }

  function writeCaption(text) {
    const clean = typeof text === 'string' ? text.trim() : '';
    const ds = document.documentElement?.dataset;
    if (ds) {
      if (clean) ds.igStoryCaption = clean;
      else delete ds.igStoryCaption;
    }
    try {
      if (clean) window.sessionStorage.setItem(CAPTION_KEY, clean);
      else window.sessionStorage.removeItem(CAPTION_KEY);
    } catch (_) {}
    return clean;
  }

  // ---------- File Arming & Attachment ----------
  function disarmFile() {
    pendingFile = null;
    clearTimeout(disarmTimer);
    disarmTimer = null;
    const ds = document.documentElement?.dataset;
    if (ds) {
      ds.igStoryFileArmed = '0';
      ds.igStoryBlockFileDialog = '0';
    }
  }

  function armFile(file) {
    disarmFile();
    pendingFile = file;
    if (document.documentElement) document.documentElement.dataset.igStoryFileArmed = '1';
    disarmTimer = setTimeout(() => {
      disarmFile();
      notifyPanel({ type: 'IG_INJECT_EVENT', status: 'expired' });
    }, 120_000);
  }

  function dataUrlToFile(dataUrl, name, fallbackMime) {
    const idx = dataUrl.indexOf(',');
    const meta = idx >= 0 ? dataUrl.slice(0, idx) : '';
    const base64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
    const mime = meta.match(/data:([^;]+);/i)?.[1] || fallbackMime || 'image/jpeg';

    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name || 'story.jpg', { type: mime, lastModified: Date.now() });
  }

  function attachFile(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')?.set;
    if (setter) setter.call(input, dt.files);
    else input.files = dt.files;

    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  // ---------- Story Trigger Discovery ----------
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function clickableOf(el) {
    return el ? el.closest(CLICKABLE_SEL) || el : null;
  }

  function findByLabels(patterns, filterFn = null) {
    const out = [];
    const seen = new Set();
    const visit = (node, raw) => {
      const label = String(raw || '').trim();
      if (!label || !patterns.some((re) => re.test(label))) return;
      const target = clickableOf(node);
      if (!target || seen.has(target) || !isVisible(target)) return;
      if (filterFn && !filterFn(target, label)) return;
      seen.add(target);
      out.push(target);
    };

    document.querySelectorAll('[aria-label]').forEach((el) => visit(el, el.getAttribute('aria-label')));
    document.querySelectorAll('svg > title').forEach((t) => visit(t.parentElement, t.textContent));
    return out;
  }

  function findExistingStoryInput() {
    const imageInputs = Array.from(document.querySelectorAll('input[type="file"]')).filter((el) => {
      const accept = (el.getAttribute('accept') || '').toLowerCase();
      return !accept || accept.includes('image');
    });
    if (imageInputs.length === 0) return null;
    if (window.location.pathname.includes('/create/story')) return imageInputs[0];

    return (
      imageInputs.find((el) => {
        const form = el.closest('form');
        const txt = (form?.getAttribute('aria-label') || form?.textContent || '').toLowerCase();
        return txt.includes('story') || txt.includes('스토리');
      }) || null
    );
  }

  function findDirectStoryTrigger() {
    const link = document.querySelector('a[href*="/create/story"]');
    if (link && isVisible(link)) return link;
    return (
      findByLabels([
        /add to (your )?story/i,
        /create.*story/i,
        /new story/i,
        /스토리\s*추가/,
        /스토리에\s*추가/,
        /새\s*스토리/,
        /^카메라$/,
        /^camera$/i,
      ])[0] || null
    );
  }

  function findCreateButtons() {
    const matches = findByLabels([
      /^새로운\s*게시물$/,
      /^새\s*게시물$/,
      /^만들기$/,
      /^게시물\s*만들기$/,
      /^추가$/,
      /^new\s*post$/i,
      /^create$/i,
    ]);

    // Fallback: mobile top-header '+' button directly to the left of the Notifications heart (< 90px)
    const heart = findByLabels([/^알림$/, /^notifications$/i], (el) => el.getBoundingClientRect().top < 90)[0];
    if (heart) {
      const hr = heart.getBoundingClientRect();
      const nearby = Array.from(document.querySelectorAll('a, button, [role="button"], [tabindex="0"]'))
        .filter((el) => {
          if (!isVisible(el) || el === heart || !el.querySelector('svg')) return false;
          const r = el.getBoundingClientRect();
          return (
            r.top < 90 &&
            r.height <= 64 &&
            r.width <= 64 &&
            r.right <= hr.left + 8 &&
            hr.left - r.right < 80
          );
        })
        .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);

      for (const btn of nearby) {
        if (!matches.includes(btn)) matches.push(btn);
      }
    }

    return matches.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  }

  function findAppearedStoryItem(beforeSet) {
    const exact = [
      /^스토리$/,
      /^스토리\s*추가$/,
      /^새\s*스토리$/,
      /^내\s*스토리$/,
      /^story$/i,
      /^add to story$/i,
      /^new story$/i,
    ];
    const nodes = document.querySelectorAll(
      '[role="menuitem"], [role="button"], a, button, [role="dialog"] span, [role="menu"] span, div[tabindex="0"]'
    );

    for (const el of nodes) {
      if (!isVisible(el)) continue;
      const target = clickableOf(el);
      if (!target || !isVisible(target)) continue;

      const inOverlay = Boolean(target.closest('[role="menu"], [role="dialog"], [role="listbox"]'));
      const isNew = !beforeSet.has(target) && !beforeSet.has(el);
      if (!inOverlay && !isNew) continue;

      const text = (target.innerText || target.textContent || '').replace(/\s+/g, ' ').trim();
      const aria = (target.getAttribute('aria-label') || '').trim();
      if (
        exact.some((re) => re.test(text) || re.test(aria)) ||
        (isNew && text.includes('스토리') && text.length <= 12 && !/읽음|확인|보기/.test(text))
      ) {
        return target;
      }
    }
    return null;
  }

  async function tryCreateMenu(file) {
    for (const btn of findCreateButtons()) {
      const before = new Set(document.querySelectorAll('[role="menuitem"], [role="button"], a, button, span'));
      const ds = document.documentElement?.dataset;
      if (ds) {
        ds.igStoryFileArmed = '0';
        ds.igStoryBlockFileDialog = '1';
      }

      btn.click();

      let item = null;
      for (let i = 0; i < 14 && !item; i += 1) {
        await sleep(90);
        item = findAppearedStoryItem(before);
      }

      if (ds) ds.igStoryBlockFileDialog = '0';

      if (item) {
        armFile(file);
        item.click();
        await sleep(450);
        return pendingFile ? 'armed' : 'attached';
      }
    }
    return null;
  }

  // ---------- Cross-World Events & Runtime Bus ----------
  document.addEventListener('__ig_story_input_intercepted__', () => {
    const input = document.querySelector('input[data-ig-story-target="1"]');
    if (!input) return;

    input.removeAttribute('data-ig-story-target');
    const temp = input.getAttribute('data-ig-story-temp-attached') === '1';
    input.removeAttribute('data-ig-story-temp-attached');

    const file = pendingFile;
    disarmFile();
    if (!file) return;

    try {
      attachFile(input, file);
      notifyPanel({ type: 'IG_INJECT_EVENT', status: 'attached', fileName: file.name });
    } catch (err) {
      notifyPanel({ type: 'IG_INJECT_EVENT', status: 'error', error: String(err) });
    } finally {
      if (temp) {
        setTimeout(() => input.parentNode?.removeChild(input), 1000);
      }
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__igStorySidePanel !== true || data.type !== 'IG_COMMENT_RESULT') return;

    if (data.stage === 'done' && data.ok) writeCaption('');
    notifyPanel({
      type: 'IG_COMMENT_RESULT',
      stage: data.stage || '',
      ok: Boolean(data.ok),
      status: data.status,
      via: data.via || '',
      caption: data.caption || '',
      mediaPk: data.mediaPk || '',
      detail: data.detail || '',
    });
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;

    if (msg.type === 'IG_PING') {
      const profile = document.documentElement?.dataset?.igStoryMobileActive || null;
      sendResponse({
        ok: true,
        url: window.location.href,
        pathname: window.location.pathname,
        mobileActive: Boolean(profile),
        profile,
        pendingCaption: readCaption(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      return false;
    }

    if (msg.type === 'IG_SET_CAPTION') {
      sendResponse({ ok: true, caption: writeCaption(msg.caption) });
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

        const existing = findExistingStoryInput();
        if (existing) {
          disarmFile();
          attachFile(existing, file);
          return sendResponse({ ok: true, status: 'attached', fileName: file.name });
        }

        const direct = findDirectStoryTrigger();
        if (direct) {
          armFile(file);
          direct.click();
          await sleep(450);
          return sendResponse({ ok: true, status: pendingFile ? 'armed' : 'attached', fileName: file.name });
        }

        const viaMenu = await tryCreateMenu(file);
        if (viaMenu) {
          return sendResponse({ ok: true, status: viaMenu, fileName: file.name });
        }

        const path = window.location.pathname || '/';
        if (!msg.retried && path !== '/' && !path.startsWith('/create/story')) {
          return sendResponse({ ok: true, status: 'need_home', fileName: file.name });
        }
        if ((!msg.retried || msg.retried === 'home') && !path.startsWith('/create/story')) {
          return sendResponse({ ok: true, status: 'try_create_story_url', fileName: file.name });
        }

        armFile(file);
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
