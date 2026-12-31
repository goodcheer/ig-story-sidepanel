(() => {
  'use strict';

  const HASH_PREFIX = '#__ig_mobile_story__:';
  const STORAGE_KEY = '__ig_story_mobile_profile__';

  function detectActiveProfile() {
    if (window.location.hash.startsWith(HASH_PREFIX)) {
      const profile =
        window.location.hash.slice(HASH_PREFIX.length) === 'ios' ? 'ios' : 'android';
      try {
        window.sessionStorage.setItem(STORAGE_KEY, profile);
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search
        );
      } catch (_) {
        // Ignore storage/history restrictions
      }
      return profile;
    }

    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (saved === 'android' || saved === 'ios') {
        return saved;
      }
    } catch (_) {
      // Ignore storage restrictions
    }

    return null;
  }

  const profileKey = detectActiveProfile();
  if (!profileKey) {
    // Normal desktop Instagram tab: do not alter anything.
    return;
  }

  // Mark active state for content-bridge.js
  if (document.documentElement) {
    document.documentElement.dataset.igStoryMobileActive = profileKey;
  } else {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        if (document.documentElement) {
          document.documentElement.dataset.igStoryMobileActive = profileKey;
        }
      },
      { once: true }
    );
  }

  const PROFILES = {
    android: {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      platform: 'Linux armv8l',
      vendor: 'Google Inc.',
      width: 412,
      height: 915,
      userAgentData: {
        mobile: true,
        platform: 'Android',
        brands: [
          { brand: 'Chromium', version: '131' },
          { brand: 'Not_A Brand', version: '24' },
          { brand: 'Google Chrome', version: '131' },
        ],
        getHighEntropyValues: async (hints) => {
          const base = {
            architecture: '',
            bitness: '',
            brands: [
              { brand: 'Chromium', version: '131' },
              { brand: 'Not_A Brand', version: '24' },
              { brand: 'Google Chrome', version: '131' },
            ],
            fullVersionList: [
              { brand: 'Chromium', version: '131.0.6778.200' },
              { brand: 'Not_A Brand', version: '24.0.0.0' },
              { brand: 'Google Chrome', version: '131.0.6778.200' },
            ],
            mobile: true,
            model: 'Pixel 8',
            platform: 'Android',
            platformVersion: '14.0.0',
            uaFullVersion: '131.0.6778.200',
          };
          if (!Array.isArray(hints)) return base;
          const out = { mobile: true, platform: 'Android', brands: base.brands };
          for (const key of hints) {
            if (key in base) out[key] = base[key];
          }
          return out;
        },
        toJSON() {
          return {
            brands: this.brands,
            mobile: true,
            platform: 'Android',
          };
        },
      },
    },
    ios: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      vendor: 'Apple Computer, Inc.',
      width: 393,
      height: 852,
      userAgentData: undefined,
    },
  };

  const profile = PROFILES[profileKey];

  function defineGetter(target, prop, getter) {
    try {
      Object.defineProperty(target, prop, {
        get: getter,
        configurable: true,
      });
    } catch (_) {
      // Ignore non-configurable properties
    }
  }

  // 1. Spoof Navigator properties so JS mobile/touch checks match HTTP UA headers.
  const navProto = Object.getPrototypeOf(window.navigator);
  defineGetter(navProto, 'userAgent', () => profile.userAgent);
  defineGetter(navProto, 'appVersion', () => profile.userAgent.replace(/^Mozilla\//, ''));
  defineGetter(navProto, 'platform', () => profile.platform);
  defineGetter(navProto, 'vendor', () => profile.vendor);
  defineGetter(navProto, 'maxTouchPoints', () => 5);
  defineGetter(navProto, 'userAgentData', () => profile.userAgentData);

  if (!('ontouchstart' in window)) {
    try {
      Object.defineProperty(window, 'ontouchstart', {
        value: null,
        writable: true,
        configurable: true,
      });
    } catch (_) {
      // Ignore
    }
  }

  // 2. Spoof Screen & Orientation to always report Portrait.
  const screenProto = Object.getPrototypeOf(window.screen);
  defineGetter(screenProto, 'width', () => profile.width);
  defineGetter(screenProto, 'height', () => profile.height);
  defineGetter(screenProto, 'availWidth', () => profile.width);
  defineGetter(screenProto, 'availHeight', () => profile.height);

  defineGetter(window, 'orientation', () => 0);

  const orientationTarget = new EventTarget();
  const fakeOrientation = {
    get type() {
      return 'portrait-primary';
    },
    get angle() {
      return 0;
    },
    onchange: null,
    lock() {
      return Promise.resolve();
    },
    unlock() {},
    addEventListener(type, listener, options) {
      return orientationTarget.addEventListener(type, listener, options);
    },
    removeEventListener(type, listener, options) {
      return orientationTarget.removeEventListener(type, listener, options);
    },
    dispatchEvent(event) {
      if (event && event.type === 'change' && typeof this.onchange === 'function') {
        this.onchange(event);
      }
      return orientationTarget.dispatchEvent(event);
    },
  };

  defineGetter(screenProto, 'orientation', () => fakeOrientation);
  defineGetter(window.screen, 'orientation', () => fakeOrientation);

  // 3. Spoof viewport dimensions on wide desktop tabs so JS checks like
  //    (window.innerWidth > window.innerHeight) always evaluate as Portrait.
  const origInnerWidthDesc = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origInnerHeightDesc = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const origOuterWidthDesc = Object.getOwnPropertyDescriptor(window, 'outerWidth');
  const origOuterHeightDesc = Object.getOwnPropertyDescriptor(window, 'outerHeight');

  function getRealInnerWidth() {
    return origInnerWidthDesc?.get ? origInnerWidthDesc.get.call(window) : profile.width;
  }
  function getRealInnerHeight() {
    return origInnerHeightDesc?.get ? origInnerHeightDesc.get.call(window) : profile.height;
  }
  function getPortraitWidth() {
    const rw = getRealInnerWidth();
    const rh = getRealInnerHeight();
    if (rw < rh) return rw;
    return Math.max(320, Math.min(profile.width, Math.floor(rh * 0.54)));
  }

  if (origInnerWidthDesc?.configurable) {
    defineGetter(window, 'innerWidth', () => getPortraitWidth());
  }
  if (origOuterWidthDesc?.configurable) {
    defineGetter(window, 'outerWidth', () => {
      const ow = origOuterWidthDesc.get ? origOuterWidthDesc.get.call(window) : profile.width;
      const oh = origOuterHeightDesc?.get ? origOuterHeightDesc.get.call(window) : profile.height;
      return ow < oh ? ow : getPortraitWidth();
    });
  }

  if (window.visualViewport) {
    const realVV = window.visualViewport;
    const vvProxy = new Proxy(realVV, {
      get(target, prop) {
        if (prop === 'width') {
          const w = target.width;
          const h = target.height;
          return w < h ? w : Math.max(320, Math.min(profile.width, Math.floor(h * 0.54)));
        }
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    defineGetter(window, 'visualViewport', () => vvProxy);
  }

  // 4. Spoof matchMedia for orientation & mobile pointer/hover queries.
  const origMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = function patchedMatchMedia(query) {
    const mql = origMatchMedia(query);
    if (typeof query !== 'string') return mql;

    const normalized = query.toLowerCase().replace(/\s+/g, ' ').trim();
    const isNegated = /^not\b/.test(normalized);
    let forcedMatches = null;

    if (
      /^(?:not\s+)?(?:(?:all|screen)\s+and\s+)?\(\s*orientation\s*:\s*portrait\s*\)$/.test(
        normalized
      )
    ) {
      forcedMatches = !isNegated;
    } else if (/\(\s*orientation\s*:\s*landscape\s*\)/.test(normalized) && !isNegated) {
      forcedMatches = false;
    } else if (
      /^(?:(?:all|screen)\s+and\s+)?\(\s*(?:any-)?pointer\s*:\s*coarse\s*\)$/.test(normalized)
    ) {
      forcedMatches = true;
    } else if (
      /^(?:(?:all|screen)\s+and\s+)?\(\s*(?:any-)?hover\s*:\s*none\s*\)$/.test(normalized)
    ) {
      forcedMatches = true;
    }

    if (forcedMatches === null) {
      return mql;
    }

    return new Proxy(mql, {
      get(target, prop) {
        if (prop === 'matches') return forcedMatches;
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };

  // 5. One-shot hook on HTMLInputElement.prototype.click so that when a photo is
  //    selected/dropped in the Side Panel, clicking Instagram's Story button attaches
  //    the file directly without opening a second OS file dialog.
  const origInputClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedInputClick(...args) {
    try {
      const ds = document.documentElement?.dataset;
      if (ds?.igStoryBlockFileDialog === '1' && this.type === 'file') {
        ds.igStoryBlockFileDialog = '0';
        return;
      }
      if (ds?.igStoryFileArmed === '1' && this.type === 'file') {
        ds.igStoryFileArmed = '0';
        this.setAttribute('data-ig-story-target', '1');
        if (!this.isConnected && document.body) {
          this.style.display = 'none';
          this.setAttribute('data-ig-story-temp-attached', '1');
          document.body.appendChild(this);
        }
        document.dispatchEvent(new CustomEvent('__ig_story_input_intercepted__'));
        return;
      }
    } catch (_) {
      // Fall back to native click
    }
    return origInputClick.apply(this, args);
  };

  // 6. Post-upload Story comment automation (+ caption injection on configure_to_story).
  //    Uses the page's existing authenticated Instagram session strictly same-origin;
  //    never stores or transmits credentials outside instagram.com.
  const CAPTION_STORAGE_KEY = '__ig_story_pending_caption__';
  const capturedIgHeaders = {
    'x-ig-app-id': '936619743392459',
    'x-asbd-id': '129477',
    'x-instagram-ajax': '',
    'x-ig-www-claim': '',
    'x-fb-lsd': '',
  };
  const capturedCometParams = {};
  const COMET_CONTEXT_KEYS = [
    'av',
    '__d',
    '__user',
    '__a',
    '__hs',
    '__rev',
    '__s',
    '__hsi',
    '__comet_req',
    'fb_dtsg',
    'jazoest',
    'lsd',
    '__spin_r',
    '__spin_b',
    '__spin_t',
  ];
  let lastCommentedMediaPk = null;

  function postToBridge(payload) {
    try {
      window.postMessage({ __igStorySidePanel: true, ...payload }, '*');
    } catch (_) {
      // Ignore
    }
  }

  function getCookieValue(name) {
    try {
      const parts = document.cookie ? document.cookie.split('; ') : [];
      for (const part of parts) {
        const eq = part.indexOf('=');
        if (eq > 0 && part.slice(0, eq) === name) {
          return decodeURIComponent(part.slice(eq + 1));
        }
      }
    } catch (_) {
      // Ignore
    }
    return '';
  }

  function captureHeader(name, value) {
    if (!name || !value) return;
    const lower = String(name).toLowerCase();
    if (lower in capturedIgHeaders) {
      capturedIgHeaders[lower] = String(value);
    }
  }

  function captureHeadersFromInit(headers) {
    if (!headers) return;
    try {
      if (headers instanceof Headers) {
        headers.forEach((v, k) => captureHeader(k, v));
      } else if (Array.isArray(headers)) {
        for (const [k, v] of headers) captureHeader(k, v);
      } else if (typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) captureHeader(k, v);
      }
    } catch (_) {
      // Ignore
    }
  }

  function captureCometContextFromBody(body) {
    try {
      let params = null;
      if (typeof body === 'string' && !body.trim().startsWith('{')) {
        params = new URLSearchParams(body);
      } else if (body instanceof URLSearchParams) {
        params = body;
      } else if (typeof FormData !== 'undefined' && body instanceof FormData) {
        for (const key of COMET_CONTEXT_KEYS) {
          const val = body.get(key);
          if (typeof val === 'string' && val) capturedCometParams[key] = val;
        }
        return;
      }
      if (!params) return;
      for (const key of COMET_CONTEXT_KEYS) {
        const val = params.get(key);
        if (val) capturedCometParams[key] = val;
      }
    } catch (_) {
      // Ignore
    }
  }

  function getPendingCaption() {
    const dsText = document.documentElement?.dataset?.igStoryCaption;
    if (typeof dsText === 'string' && dsText.trim()) {
      return dsText.trim();
    }
    try {
      const stored = window.sessionStorage.getItem(CAPTION_STORAGE_KEY);
      if (stored && stored.trim()) {
        if (document.documentElement) {
          document.documentElement.dataset.igStoryCaption = stored.trim();
        }
        return stored.trim();
      }
    } catch (_) {
      // Ignore storage restrictions
    }
    return '';
  }

  function clearPendingCaption() {
    try {
      if (document.documentElement) {
        delete document.documentElement.dataset.igStoryCaption;
      }
      window.sessionStorage.removeItem(CAPTION_STORAGE_KEY);
    } catch (_) {
      // Ignore
    }
  }

  function parsePathname(rawUrl) {
    try {
      return new URL(String(rawUrl || ''), window.location.href).pathname;
    } catch (_) {
      return String(rawUrl || '');
    }
  }

  function isStoryConfigureRequest(rawUrl, body) {
    const pathname = parsePathname(rawUrl);
    if (/configure_to_story/i.test(pathname)) {
      return true;
    }
    if (/\/api\/v1\/media\/configure\/?$/i.test(pathname)) {
      if (window.location.pathname.includes('/create/story')) return true;
      if (typeof body === 'string' && /configure_mode=1|"configure_mode"\s*:\s*"?1"?/i.test(body)) {
        return true;
      }
      if (body instanceof URLSearchParams && body.get('configure_mode') === '1') {
        return true;
      }
      if (
        typeof FormData !== 'undefined' &&
        body instanceof FormData &&
        body.get('configure_mode') === '1'
      ) {
        return true;
      }
    }
    return false;
  }

  function updateSignedBodyString(sb, caption) {
    if (typeof sb !== 'string') return { value: sb, updated: false };
    const dotIdx = sb.indexOf('.');
    if (dotIdx < 0) return { value: sb, updated: false };
    const prefix = sb.slice(0, dotIdx + 1);
    const jsonPart = sb.slice(dotIdx + 1);
    try {
      const parsed = JSON.parse(jsonPart);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsed.caption = caption;
        return { value: prefix + JSON.stringify(parsed), updated: true };
      }
    } catch (_) {
      // Not JSON signed_body
    }
    return { value: sb, updated: false };
  }

  function injectCaptionIntoString(str, caption) {
    const trimmed = str.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const parsed = JSON.parse(trimmed);
      let hadSignedBody = false;
      if (typeof parsed.signed_body === 'string') {
        const sbRes = updateSignedBodyString(parsed.signed_body, caption);
        if (sbRes.updated) {
          parsed.signed_body = sbRes.value;
          hadSignedBody = true;
        }
      }
      parsed.caption = caption;
      return { body: JSON.stringify(parsed), modified: true, format: 'json', hadSignedBody };
    }

    const params = new URLSearchParams(str);
    let hadSignedBody = false;
    if (params.has('signed_body')) {
      const sbRes = updateSignedBodyString(params.get('signed_body'), caption);
      if (sbRes.updated) {
        params.set('signed_body', sbRes.value);
        hadSignedBody = true;
      }
    }
    params.set('caption', caption);
    return { body: params.toString(), modified: true, format: 'form-string', hadSignedBody };
  }

  function injectCaptionIntoBodySync(body, caption) {
    if (!caption) return { body, modified: false, format: 'none', hadSignedBody: false };
    try {
      if (typeof body === 'string') {
        return injectCaptionIntoString(body, caption);
      }

      if (body instanceof URLSearchParams) {
        const res = injectCaptionIntoString(body.toString(), caption);
        return {
          body: new URLSearchParams(res.body),
          modified: res.modified,
          format: 'URLSearchParams',
          hadSignedBody: res.hadSignedBody,
        };
      }

      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        let hadSignedBody = false;
        if (body.has('signed_body')) {
          const cur = body.get('signed_body');
          if (typeof cur === 'string') {
            const sbRes = updateSignedBodyString(cur, caption);
            if (sbRes.updated) {
              body.set('signed_body', sbRes.value);
              hadSignedBody = true;
            }
          }
        }
        body.set('caption', caption);
        return { body, modified: true, format: 'FormData', hadSignedBody };
      }

      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        const bytes =
          body instanceof ArrayBuffer
            ? new Uint8Array(body)
            : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        const decoded = new TextDecoder().decode(bytes);
        const res = injectCaptionIntoString(decoded, caption);
        const encoded = new TextEncoder().encode(res.body);
        return {
          body: body instanceof ArrayBuffer ? encoded.buffer : encoded,
          modified: res.modified,
          format: 'binary',
          hadSignedBody: res.hadSignedBody,
        };
      }
    } catch (_) {
      // Leave body untouched on unexpected format
    }
    return { body, modified: false, format: 'unsupported', hadSignedBody: false };
  }

  async function injectCaptionIntoBodyAsync(body, caption) {
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      try {
        const text = await body.text();
        const res = injectCaptionIntoString(text, caption);
        return {
          body: new Blob([res.body], {
            type: body.type || 'application/x-www-form-urlencoded;charset=UTF-8',
          }),
          modified: res.modified,
          format: 'Blob',
          hadSignedBody: res.hadSignedBody,
        };
      } catch (_) {
        return { body, modified: false, format: 'Blob-error', hadSignedBody: false };
      }
    }
    return injectCaptionIntoBodySync(body, caption);
  }

  function normalizeMediaPk(raw) {
    if (raw === null || raw === undefined) return null;
    const str = String(raw).trim();
    if (!str) return null;
    const head = str.split('_')[0];
    return /^\d{10,}$/.test(head) ? head : null;
  }

  function extractMediaPkFromJson(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 6) return null;

    if (typeof obj.body === 'string' && obj.body.trim().startsWith('{')) {
      try {
        const inner = JSON.parse(obj.body);
        const found = extractMediaPkFromJson(inner, depth + 1);
        if (found) return found;
      } catch (_) {}
    }

    const directCandidates = [
      obj.media?.pk,
      obj.media?.id,
      obj.media_dict?.pk,
      obj.media_dict?.id,
      obj.media_id,
      obj.pk,
      obj.id,
    ];
    for (const c of directCandidates) {
      const pk = normalizeMediaPk(c);
      if (pk) return pk;
    }

    if (obj.payload && typeof obj.payload === 'object') {
      const pk = extractMediaPkFromJson(obj.payload, depth + 1);
      if (pk) return pk;
    }

    if (Array.isArray(obj.medias)) {
      for (const item of obj.medias) {
        const pk = extractMediaPkFromJson(item, depth + 1);
        if (pk) return pk;
      }
    }

    if (Array.isArray(obj.posts)) {
      for (const item of obj.posts) {
        const pk = extractMediaPkFromJson(item, depth + 1);
        if (pk) return pk;
      }
    }

    return null;
  }

  function parseJsonSafe(rawText) {
    try {
      const cleaned = String(rawText || '').replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
      if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) return null;
      return JSON.parse(cleaned);
    } catch (_) {
      return null;
    }
  }

  function buildIgWebHeaders(includeFormContentType = true) {
    const headers = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-IG-App-ID': capturedIgHeaders['x-ig-app-id'] || '936619743392459',
      'X-ASBD-ID': capturedIgHeaders['x-asbd-id'] || '129477',
    };
    if (includeFormContentType) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    }
    const csrf = getCookieValue('csrftoken');
    if (csrf) headers['X-CSRFToken'] = csrf;
    if (capturedIgHeaders['x-instagram-ajax']) {
      headers['X-Instagram-AJAX'] = capturedIgHeaders['x-instagram-ajax'];
    }
    if (capturedIgHeaders['x-ig-www-claim']) {
      headers['X-IG-WWW-Claim'] = capturedIgHeaders['x-ig-www-claim'];
    }
    return headers;
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchLatestOwnStoryPk(origFetchFn) {
    const userId = getCookieValue('ds_user_id');
    if (!userId || !/^\d+$/.test(userId)) return null;

    const urls = [
      `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(userId)}`,
      `https://www.instagram.com/api/v1/feed/user/${encodeURIComponent(userId)}/story/`,
    ];
    const nowSec = Math.floor(Date.now() / 1000);

    for (const url of urls) {
      try {
        const resp = await origFetchFn(url, {
          method: 'GET',
          credentials: 'include',
          headers: buildIgWebHeaders(false),
        });
        if (!resp.ok) continue;
        const data = parseJsonSafe(await resp.text());
        if (!data) continue;

        const items =
          data?.reels_media?.[0]?.items ||
          data?.reels?.[userId]?.items ||
          data?.reel?.items ||
          [];
        if (!Array.isArray(items) || items.length === 0) continue;

        // Pick the most recent Story item taken within the last 180 seconds.
        const sorted = [...items].sort((a, b) => Number(b?.taken_at || 0) - Number(a?.taken_at || 0));
        const newest = sorted[0];
        const takenAt = Number(newest?.taken_at || 0);
        if (takenAt > 0 && nowSec - takenAt > 180) continue;
        const pk = normalizeMediaPk(newest?.pk || newest?.id);
        if (pk) return pk;
      } catch (_) {
        // Try next endpoint
      }
    }
    return null;
  }

  const DOCID_CACHE_KEY = '__ig_story_comment_docids_v1__';
  const COMMENT_MUTATION_NAMES = [
    'PolarisPostCommentInputRevampedMutation',
    'PolarisPostCommentInputMutation',
  ];
  const OP_DOCID_RE =
    /__d\("([A-Za-z0-9_]+)_instagramRelayOperation",\[\],\(function\([a-z,]+\)\{[a-z]\.exports="(\d{10,})"/g;

  function readCachedDocIds() {
    try {
      const raw = window.sessionStorage.getItem(DOCID_CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveCachedDocIds(map) {
    try {
      window.sessionStorage.setItem(DOCID_CACHE_KEY, JSON.stringify(map));
    } catch (_) {
      // Ignore
    }
  }

  function extractDocIdsFromSource(source, outMap) {
    if (typeof source !== 'string' || !source.includes('_instagramRelayOperation')) return;
    OP_DOCID_RE.lastIndex = 0;
    let m;
    while ((m = OP_DOCID_RE.exec(source)) !== null) {
      const name = m[1];
      if (/Comment|Story/i.test(name)) {
        outMap[name] = m[2];
      }
    }
  }

  function extractScriptUrlsFromHtml(html) {
    const urls = [];
    const seen = new Set();
    const re = /<script[^>]+src="([^"]+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const raw = m[1].replace(/&amp;/g, '&');
      try {
        const u = new URL(raw, window.location.origin);
        if (/(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/.test(u.hostname) && !seen.has(u.href)) {
          seen.add(u.href);
          urls.push(u.href);
        }
      } catch (_) {}
    }
    return urls;
  }

  function extractTokensFromPage() {
    let fbDtsg = capturedCometParams.fb_dtsg || '';
    let lsd = capturedCometParams.lsd || capturedIgHeaders['x-fb-lsd'] || '';

    if (typeof window.require === 'function') {
      if (!fbDtsg) {
        try {
          fbDtsg = window.require('DTSGInitialData')?.token || '';
        } catch (_) {}
      }
      if (!lsd) {
        try {
          lsd = window.require('LSD')?.token || '';
        } catch (_) {}
      }
    }

    if (!fbDtsg || !lsd) {
      try {
        const scripts = document.querySelectorAll('script:not([src])');
        for (const s of scripts) {
          const txt = s.textContent || '';
          if (!fbDtsg && txt.includes('DTSGInitialData')) {
            const m = txt.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/);
            if (m) fbDtsg = m[1];
          }
          if (!lsd && txt.includes('"LSD"')) {
            const m = txt.match(/"LSD",\[\],\{"token":"([^"]+)"/);
            if (m) lsd = m[1];
          }
          if (fbDtsg && lsd) break;
        }
      } catch (_) {}
    }

    return { fbDtsg, lsd };
  }

  function pickCommentMutation(docMap) {
    // Prefer any dedicated Story comment creation mutation if Instagram introduces one.
    for (const [name, id] of Object.entries(docMap)) {
      if (
        /Story.*Comment.*Mutation|Comment.*Story.*Mutation/i.test(name) &&
        !/Delete|Like|Unlike|Hide|Seen/i.test(name)
      ) {
        return { name, docId: id };
      }
    }
    for (const name of COMMENT_MUTATION_NAMES) {
      if (docMap[name]) {
        return { name, docId: docMap[name] };
      }
    }
    for (const [name, id] of Object.entries(docMap)) {
      if (/CommentInput.*Mutation/i.test(name) && !/Delete|Like/i.test(name)) {
        return { name, docId: id };
      }
    }
    return null;
  }

  async function scanBundleUrls(origFetchFn, urls, docMap) {
    const unique = urls.slice(0, 45);
    const batchSize = 8;
    for (let i = 0; i < unique.length; i += batchSize) {
      const batch = unique.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (url) => {
          try {
            const res = await origFetchFn(url, { credentials: 'omit' });
            if (res.ok) {
              extractDocIdsFromSource(await res.text(), docMap);
            }
          } catch (_) {
            // Ignore individual bundle fetch failure
          }
        })
      );
      if (pickCommentMutation(docMap)) return;
    }
  }

  async function discoverCommentMutation(origFetchFn) {
    const docMap = readCachedDocIds();

    // 1. Check live window.require first (instant)
    if (typeof window.require === 'function') {
      for (const name of COMMENT_MUTATION_NAMES) {
        try {
          const val = window.require(`${name}_instagramRelayOperation`);
          const id =
            typeof val === 'string'
              ? val
              : val && typeof val.default === 'string'
              ? val.default
              : '';
          if (/^\d{10,}$/.test(id)) docMap[name] = id;
        } catch (_) {}
      }
    }
    const directHit = pickCommentMutation(docMap);
    if (directHit) {
      saveCachedDocIds(docMap);
      return { hit: directHit, docMap };
    }

    // 2. Scan JS bundles already loaded in this tab (browser HTTP cache hit, no cookies)
    const loadedUrls = new Set();
    try {
      document.querySelectorAll('script[src]').forEach((el) => {
        const src = el.getAttribute('src');
        if (!src) return;
        try {
          const u = new URL(src, window.location.origin);
          if (/(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/.test(u.hostname)) {
            loadedUrls.add(u.href);
          }
        } catch (_) {}
      });
      if (typeof performance !== 'undefined' && performance.getEntriesByType) {
        for (const entry of performance.getEntriesByType('resource')) {
          if (entry.initiatorType !== 'script' || !entry.name) continue;
          try {
            const u = new URL(entry.name);
            if (/(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/.test(u.hostname) && /\.js/i.test(u.pathname)) {
              loadedUrls.add(u.href);
            }
          } catch (_) {}
        }
      }
    } catch (_) {}

    await scanBundleUrls(origFetchFn, Array.from(loadedUrls), docMap);
    let hit = pickCommentMutation(docMap);
    if (hit) {
      saveCachedDocIds(docMap);
      return { hit, docMap };
    }

    // 3. If comment bundle is lazy-loaded only on post pages, fetch one visible /p/... or /reel/... HTML
    //    (read-only) to discover its script URLs and extract the comment mutation doc_id.
    try {
      const postLink = document.querySelector('a[href^="/p/"], a[href^="/reel/"]');
      const href = postLink ? postLink.getAttribute('href') : '';
      if (href) {
        const pageUrl = new URL(href, window.location.origin).href;
        const pageResp = await origFetchFn(pageUrl, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'text/html,application/xhtml+xml' },
        });
        if (pageResp.ok) {
          const html = await pageResp.text();
          extractDocIdsFromSource(html, docMap);
          if (!pickCommentMutation(docMap)) {
            const extraUrls = extractScriptUrlsFromHtml(html).filter((u) => !loadedUrls.has(u));
            await scanBundleUrls(origFetchFn, extraUrls, docMap);
          }
        }
      }
    } catch (_) {
      // Ignore fallback scan error
    }

    hit = pickCommentMutation(docMap);
    if (Object.keys(docMap).length > 0) {
      saveCachedDocIds(docMap);
    }
    return { hit, docMap };
  }

  function extractShortError(json, status) {
    const err0 = Array.isArray(json?.errors) ? json.errors[0] : null;
    const msg =
      json?.message ||
      json?.error_title ||
      json?.feedback_title ||
      err0?.description ||
      err0?.summary ||
      err0?.message ||
      json?.errorSummary ||
      '';
    const clean = typeof msg === 'string' ? msg.trim().slice(0, 90) : '';
    return clean ? `HTTP ${status} (${clean})` : `HTTP ${status}`;
  }

  async function postStoryComment(origFetchFn, mediaPk, commentText) {
    const attempts = [];

    // 1. Primary: GraphQL PolarisPostCommentInputRevampedMutation on POST /api/graphql
    try {
      const { hit, docMap } = await discoverCommentMutation(origFetchFn);
      const tokens = extractTokensFromPage();

      if (hit && (tokens.fbDtsg || tokens.lsd)) {
        const form = new URLSearchParams();
        for (const [k, v] of Object.entries(capturedCometParams)) {
          if (v) form.set(k, v);
        }
        const userId = getCookieValue('ds_user_id');
        if (userId && !form.has('av')) form.set('av', userId);
        if (!form.has('__user')) form.set('__user', '0');
        if (!form.has('__a')) form.set('__a', '1');
        if (tokens.fbDtsg) form.set('fb_dtsg', tokens.fbDtsg);
        if (tokens.lsd) form.set('lsd', tokens.lsd);
        form.set('fb_api_caller_class', 'RelayModern');
        form.set('fb_api_req_friendly_name', hit.name);
        form.set('server_timestamps', 'true');
        form.set('doc_id', hit.docId);
        form.set(
          'variables',
          JSON.stringify({
            data: { comment_text: commentText, media_id: String(mediaPk) },
            root_connections: [],
          })
        );

        const headers = buildIgWebHeaders(true);
        headers['X-FB-Friendly-Name'] = hit.name;
        if (tokens.lsd) headers['X-FB-LSD'] = tokens.lsd;

        const resp = await origFetchFn('https://www.instagram.com/api/graphql', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: form.toString(),
        });
        const json = parseJsonSafe(await resp.text());
        const node = json?.data?.xig_comment_create?.comment || json?.data?.xig_comment_create;
        const commentId = node?.pk || node?.id || null;
        if (resp.ok && commentId) {
          return {
            ok: true,
            via: `graphql:${hit.name}`,
            status: resp.status,
            commentId: String(commentId),
          };
        }
        attempts.push(`graphql:${extractShortError(json, resp.status)}`);
      } else {
        const missing = [];
        if (!hit) missing.push(`doc_id없음(발견:${Object.keys(docMap).length})`);
        if (!tokens.fbDtsg && !tokens.lsd) missing.push('dtsg없음');
        attempts.push(`graphql:skip(${missing.join(',')})`);
      }
    } catch (_) {
      attempts.push('graphql:err');
    }

    // 2. Fallback: mobile API host https://i.instagram.com/api/v1/media/{pk}/comment/
    try {
      const resp = await origFetchFn(
        `https://i.instagram.com/api/v1/media/${encodeURIComponent(mediaPk)}/comment/`,
        {
          method: 'POST',
          credentials: 'include',
          headers: buildIgWebHeaders(true),
          body: new URLSearchParams({ comment_text: commentText }).toString(),
        }
      );
      const json = parseJsonSafe(await resp.text());
      const commentId = json?.comment?.pk || json?.comment?.id || json?.id || json?.pk || null;
      if (resp.ok && (commentId || json?.status === 'ok')) {
        return { ok: true, via: 'i.media/comment', status: resp.status, commentId: String(commentId || '') };
      }
      attempts.push(`i.media/comment:${extractShortError(json, resp.status)}`);
    } catch (_) {
      attempts.push('i.media/comment:err');
    }

    return {
      ok: false,
      via: 'all_failed',
      detail: attempts.join(' / '),
    };
  }

  async function handleStoryPublished(origFetchFn, detail) {
    const { ok, status, caption, rawResponseText } = detail;
    if (!ok || !caption) {
      postToBridge({
        type: 'IG_COMMENT_RESULT',
        stage: 'failed',
        ok: false,
        status,
        caption,
        detail: `스토리 발행 응답 오류 (HTTP ${status})`,
      });
      return;
    }

    postToBridge({
      type: 'IG_COMMENT_RESULT',
      stage: 'posting',
      ok: true,
      status,
      caption,
    });

    const parsed = parseJsonSafe(rawResponseText);
    let mediaPk = extractMediaPkFromJson(parsed);

    // Wait briefly so Instagram finishes indexing the newly published Story.
    await sleepMs(1000);

    if (!mediaPk) {
      mediaPk = await fetchLatestOwnStoryPk(origFetchFn);
    }

    if (!mediaPk) {
      // Retry lookup once more in case Comet async processing took a moment.
      await sleepMs(1500);
      mediaPk = await fetchLatestOwnStoryPk(origFetchFn);
    }

    if (!mediaPk) {
      postToBridge({
        type: 'IG_COMMENT_RESULT',
        stage: 'failed',
        ok: false,
        status,
        caption,
        detail: '업로드된 스토리의 media ID를 찾지 못했습니다.',
      });
      return;
    }

    if (lastCommentedMediaPk === mediaPk) {
      return;
    }
    lastCommentedMediaPk = mediaPk;

    const result = await postStoryComment(origFetchFn, mediaPk, caption);
    if (result.ok) {
      clearPendingCaption();
      postToBridge({
        type: 'IG_COMMENT_RESULT',
        stage: 'done',
        ok: true,
        status: result.status,
        via: result.via,
        caption,
        mediaPk,
      });
    } else {
      lastCommentedMediaPk = null;
      postToBridge({
        type: 'IG_COMMENT_RESULT',
        stage: 'failed',
        ok: false,
        status,
        via: result.via,
        caption,
        mediaPk,
        detail: result.detail || '댓글 등록 요청이 거부되었습니다.',
      });
    }
  }

  function cloneHeadersWithoutLength(headers) {
    if (!headers) return headers;
    try {
      const next = new Headers(headers);
      next.delete('content-length');
      return next;
    } catch (_) {
      return headers;
    }
  }

  function cloneRequestWithBody(req, newBody) {
    const headers = cloneHeadersWithoutLength(req.headers);
    const init = {
      method: req.method,
      headers,
      body: newBody,
      mode: req.mode === 'navigate' ? 'same-origin' : req.mode,
      credentials: req.credentials,
      cache: req.cache,
      redirect: req.redirect,
      referrer: req.referrer,
      referrerPolicy: req.referrerPolicy,
      integrity: req.integrity,
      keepalive: req.keepalive,
    };
    if (req.signal) {
      init.signal = req.signal;
    }
    return new Request(req.url, init);
  }

  // Wrap window.fetch
  const origFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input, init) {
    const url = input instanceof Request ? input.url : String(input || '');
    const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    if (init && init.headers) captureHeadersFromInit(init.headers);
    if (input instanceof Request) captureHeadersFromInit(input.headers);
    if (init && init.body) captureCometContextFromBody(init.body);

    const caption = getPendingCaption();

    if (caption && String(method).toUpperCase() === 'POST') {
      try {
        let shouldIntercept = isStoryConfigureRequest(url, init ? init.body : null);
        let requestTextBody = null;

        if (!shouldIntercept && input instanceof Request && (!init || init.body === undefined)) {
          if (/configure_to_story|\/api\/v1\/media\/configure/i.test(parsePathname(url))) {
            requestTextBody = await input.clone().text();
            captureCometContextFromBody(requestTextBody);
            shouldIntercept = isStoryConfigureRequest(url, requestTextBody);
          }
        }

        if (shouldIntercept) {
          let res = { body: null, modified: false, format: 'none', hadSignedBody: false };
          let response;

          if (input instanceof Request && (!init || init.body === undefined)) {
            const textBody = requestTextBody !== null ? requestTextBody : await input.clone().text();
            captureCometContextFromBody(textBody);
            res = injectCaptionIntoBodySync(textBody, caption);
            const nextReq = res.modified ? cloneRequestWithBody(input, res.body) : input;
            response = await origFetch(nextReq);
          } else if (init && init.body !== undefined) {
            res = await injectCaptionIntoBodyAsync(init.body, caption);
            const nextInit = res.modified
              ? {
                  ...init,
                  headers: cloneHeadersWithoutLength(init.headers),
                  body: res.body,
                }
              : init;
            response = await origFetch(input, nextInit);
          } else {
            response = await origFetch(input, init);
          }

          let rawResponseText = '';
          try {
            rawResponseText = await response.clone().text();
          } catch (_) {
            // Ignore body read error
          }

          handleStoryPublished(origFetch, {
            ok: response.ok,
            status: response.status,
            caption,
            rawResponseText,
          });
          return response;
        }
      } catch (_) {
        // Fall back to untouched fetch
      }
    }

    return origFetch(input, init);
  };

  // Wrap XMLHttpRequest
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedXhrOpen(method, url, ...rest) {
    this.__igStoryMethod = String(method || 'GET').toUpperCase();
    this.__igStoryUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.setRequestHeader = function patchedXhrSetHeader(name, value) {
    captureHeader(name, value);
    return origXhrSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function patchedXhrSend(body) {
    const url = this.__igStoryUrl || '';
    const method = this.__igStoryMethod || 'GET';
    if (method === 'POST' && body) {
      captureCometContextFromBody(body);
    }

    const caption = getPendingCaption();

    if (caption && method === 'POST' && isStoryConfigureRequest(url, body)) {
      const attachPublishListener = () => {
        this.addEventListener(
          'loadend',
          () => {
            const rawResponseText =
              this.responseType === '' || this.responseType === 'text' ? this.responseText : '';
            handleStoryPublished(origFetch, {
              ok: this.status >= 200 && this.status < 300,
              status: this.status,
              caption,
              rawResponseText,
            });
          },
          { once: true }
        );
      };

      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        injectCaptionIntoBodyAsync(body, caption)
          .then((res) => {
            attachPublishListener();
            origXhrSend.call(this, res.modified ? res.body : body);
          })
          .catch(() => {
            attachPublishListener();
            origXhrSend.call(this, body);
          });
        return;
      }

      const res = injectCaptionIntoBodySync(body, caption);
      attachPublishListener();
      return origXhrSend.call(this, res.modified ? res.body : body);
    }

    return origXhrSend.call(this, body);
  };

  // Allow Side Panel to retry commenting on the last uploaded Story without re-uploading.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__igStorySidePanelCmd !== true) return;
    if (data.type === 'IG_RETRY_COMMENT' && data.mediaPk && data.caption) {
      postStoryComment(origFetch, String(data.mediaPk), String(data.caption)).then((result) => {
        if (result.ok) {
          clearPendingCaption();
          postToBridge({
            type: 'IG_COMMENT_RESULT',
            stage: 'done',
            ok: true,
            status: result.status,
            via: result.via,
            caption: data.caption,
            mediaPk: data.mediaPk,
          });
        } else {
          postToBridge({
            type: 'IG_COMMENT_RESULT',
            stage: 'failed',
            ok: false,
            via: result.via,
            caption: data.caption,
            mediaPk: data.mediaPk,
            detail: result.detail || '댓글 재시도 실패',
          });
        }
      });
    }
  });
})();
