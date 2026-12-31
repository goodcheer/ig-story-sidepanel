// MAIN-world script (run_at: document_start) for active mobile-story tabs only:
//   1. Spoofs navigator, screen, orientation, viewport, and matchMedia as portrait mobile
//   2. One-shot intercepts HTMLInputElement.prototype.click for Story file attachment
//   3. Injects pending caption into configure_to_story (+ Comet signed_body) and posts
//      a follow-up Story comment via GraphQL (live doc_id discovery) or i.instagram.com

(() => {
  'use strict';

  const HASH_PREFIX = '#__ig_mobile_story__:';
  const PROFILE_KEY = '__ig_story_mobile_profile__';
  const CAPTION_KEY = '__ig_story_pending_caption__';
  const DOCID_KEY = '__ig_story_comment_docids_v1__';

  function detectProfile() {
    if (window.location.hash.startsWith(HASH_PREFIX)) {
      const profile = window.location.hash.slice(HASH_PREFIX.length) === 'ios' ? 'ios' : 'android';
      try {
        window.sessionStorage.setItem(PROFILE_KEY, profile);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch (_) {}
      return profile;
    }
    try {
      const saved = window.sessionStorage.getItem(PROFILE_KEY);
      if (saved === 'android' || saved === 'ios') return saved;
    } catch (_) {}
    return null;
  }

  const profileKey = detectProfile();
  if (!profileKey) return; // Leave normal desktop Instagram tabs completely untouched.

  const markActive = () => {
    if (document.documentElement) document.documentElement.dataset.igStoryMobileActive = profileKey;
  };
  if (document.documentElement) markActive();
  else document.addEventListener('DOMContentLoaded', markActive, { once: true });

  // ---------- 1. Mobile & Portrait Orientation Spoofing ----------
  const CHROME_BRANDS = [
    { brand: 'Chromium', version: '131' },
    { brand: 'Not_A Brand', version: '24' },
    { brand: 'Google Chrome', version: '131' },
  ];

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
        brands: CHROME_BRANDS,
        getHighEntropyValues: async (hints) => {
          const base = {
            architecture: '',
            bitness: '',
            brands: CHROME_BRANDS,
            fullVersionList: CHROME_BRANDS.map((b) => ({
              brand: b.brand,
              version: b.version === '24' ? '24.0.0.0' : '131.0.6778.200',
            })),
            mobile: true,
            model: 'Pixel 8',
            platform: 'Android',
            platformVersion: '14.0.0',
            uaFullVersion: '131.0.6778.200',
          };
          if (!Array.isArray(hints)) return base;
          const out = { mobile: true, platform: 'Android', brands: CHROME_BRANDS };
          for (const k of hints) if (k in base) out[k] = base[k];
          return out;
        },
        toJSON: () => ({ brands: CHROME_BRANDS, mobile: true, platform: 'Android' }),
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

  const defineGetter = (target, prop, getter) => {
    try {
      Object.defineProperty(target, prop, { get: getter, configurable: true });
    } catch (_) {}
  };

  const navProto = Object.getPrototypeOf(window.navigator);
  defineGetter(navProto, 'userAgent', () => profile.userAgent);
  defineGetter(navProto, 'appVersion', () => profile.userAgent.replace(/^Mozilla\//, ''));
  defineGetter(navProto, 'platform', () => profile.platform);
  defineGetter(navProto, 'vendor', () => profile.vendor);
  defineGetter(navProto, 'maxTouchPoints', () => 5);
  defineGetter(navProto, 'userAgentData', () => profile.userAgentData);

  if (!('ontouchstart' in window)) {
    try {
      Object.defineProperty(window, 'ontouchstart', { value: null, writable: true, configurable: true });
    } catch (_) {}
  }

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
    lock: () => Promise.resolve(),
    unlock: () => {},
    addEventListener: (...a) => orientationTarget.addEventListener(...a),
    removeEventListener: (...a) => orientationTarget.removeEventListener(...a),
    dispatchEvent(event) {
      if (event?.type === 'change' && typeof this.onchange === 'function') this.onchange(event);
      return orientationTarget.dispatchEvent(event);
    },
  };
  defineGetter(screenProto, 'orientation', () => fakeOrientation);
  defineGetter(window.screen, 'orientation', () => fakeOrientation);

  const iwDesc = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const ihDesc = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const owDesc = Object.getOwnPropertyDescriptor(window, 'outerWidth');
  const ohDesc = Object.getOwnPropertyDescriptor(window, 'outerHeight');

  const portraitOf = (w, h) => (w < h ? w : Math.max(320, Math.min(profile.width, Math.floor(h * 0.54))));
  const portraitInnerWidth = () =>
    portraitOf(
      iwDesc?.get ? iwDesc.get.call(window) : profile.width,
      ihDesc?.get ? ihDesc.get.call(window) : profile.height
    );

  if (iwDesc?.configurable) defineGetter(window, 'innerWidth', portraitInnerWidth);
  if (owDesc?.configurable) {
    defineGetter(window, 'outerWidth', () => {
      const ow = owDesc.get ? owDesc.get.call(window) : profile.width;
      const oh = ohDesc?.get ? ohDesc.get.call(window) : profile.height;
      return ow < oh ? ow : portraitInnerWidth();
    });
  }

  if (window.visualViewport) {
    const vv = window.visualViewport;
    defineGetter(
      window,
      'visualViewport',
      () =>
        new Proxy(vv, {
          get(target, prop) {
            if (prop === 'width') return portraitOf(target.width, target.height);
            const val = Reflect.get(target, prop, target);
            return typeof val === 'function' ? val.bind(target) : val;
          },
        })
    );
  }

  const origMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = function patchedMatchMedia(query) {
    const mql = origMatchMedia(query);
    if (typeof query !== 'string') return mql;

    const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
    const negated = /^not\b/.test(q);
    let forced = null;

    if (/^(?:not\s+)?(?:(?:all|screen)\s+and\s+)?\(\s*orientation\s*:\s*portrait\s*\)$/.test(q)) {
      forced = !negated;
    } else if (/\(\s*orientation\s*:\s*landscape\s*\)/.test(q) && !negated) {
      forced = false;
    } else if (/^(?:(?:all|screen)\s+and\s+)?\(\s*(?:any-)?(?:pointer\s*:\s*coarse|hover\s*:\s*none)\s*\)$/.test(q)) {
      forced = true;
    }

    if (forced === null) return mql;
    return new Proxy(mql, {
      get(target, prop) {
        if (prop === 'matches') return forced;
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };

  // ---------- 2. One-Shot Story File Input Interception ----------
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
    } catch (_) {}
    return origInputClick.apply(this, args);
  };

  // ---------- 3. Story Caption Injection & Post-Upload Comment ----------
  const igHeaders = {
    'x-ig-app-id': '936619743392459',
    'x-asbd-id': '129477',
    'x-instagram-ajax': '',
    'x-ig-www-claim': '',
    'x-fb-lsd': '',
  };
  const cometParams = {};
  const COMET_KEYS = [
    'av', '__d', '__user', '__a', '__hs', '__rev', '__s', '__hsi',
    '__comet_req', 'fb_dtsg', 'jazoest', 'lsd', '__spin_r', '__spin_b', '__spin_t',
  ];
  const COMMENT_MUTATIONS = [
    'PolarisPostCommentInputRevampedMutation',
    'PolarisPostCommentInputMutation',
  ];
  const OP_DOCID_RE =
    /__d\("([A-Za-z0-9_]+)_instagramRelayOperation",\[\],\(function\([a-z,]+\)\{[a-z]\.exports="(\d{10,})"/g;

  let lastCommentedPk = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const postToBridge = (payload) => {
    try {
      window.postMessage({ __igStorySidePanel: true, ...payload }, '*');
    } catch (_) {}
  };

  function getCookie(name) {
    try {
      for (const part of (document.cookie || '').split('; ')) {
        const eq = part.indexOf('=');
        if (eq > 0 && part.slice(0, eq) === name) return decodeURIComponent(part.slice(eq + 1));
      }
    } catch (_) {}
    return '';
  }

  function captureHeader(k, v) {
    if (!k || !v) return;
    const low = String(k).toLowerCase();
    if (low in igHeaders) igHeaders[low] = String(v);
  }

  function captureHeaders(headers) {
    if (!headers) return;
    try {
      if (headers instanceof Headers) headers.forEach((v, k) => captureHeader(k, v));
      else if (Array.isArray(headers)) headers.forEach(([k, v]) => captureHeader(k, v));
      else if (typeof headers === 'object') Object.entries(headers).forEach(([k, v]) => captureHeader(k, v));
    } catch (_) {}
  }

  function captureComet(body) {
    try {
      const reader =
        typeof body === 'string' && !body.trim().startsWith('{')
          ? new URLSearchParams(body)
          : body instanceof URLSearchParams || (typeof FormData !== 'undefined' && body instanceof FormData)
          ? body
          : null;
      if (!reader) return;
      for (const k of COMET_KEYS) {
        const v = reader.get(k);
        if (typeof v === 'string' && v) cometParams[k] = v;
      }
    } catch (_) {}
  }

  function getPendingCaption() {
    const ds = document.documentElement?.dataset?.igStoryCaption;
    if (typeof ds === 'string' && ds.trim()) return ds.trim();
    try {
      const saved = window.sessionStorage.getItem(CAPTION_KEY);
      if (saved && saved.trim()) {
        if (document.documentElement) document.documentElement.dataset.igStoryCaption = saved.trim();
        return saved.trim();
      }
    } catch (_) {}
    return '';
  }

  function clearPendingCaption() {
    try {
      if (document.documentElement) delete document.documentElement.dataset.igStoryCaption;
      window.sessionStorage.removeItem(CAPTION_KEY);
    } catch (_) {}
  }

  function pathnameOf(rawUrl) {
    try {
      return new URL(String(rawUrl || ''), window.location.href).pathname;
    } catch (_) {
      return String(rawUrl || '');
    }
  }

  function isStoryConfigure(rawUrl, body) {
    const p = pathnameOf(rawUrl);
    if (/configure_to_story/i.test(p)) return true;
    if (!/\/api\/v1\/media\/configure\/?$/i.test(p)) return false;
    if (window.location.pathname.includes('/create/story')) return true;
    if (typeof body === 'string') return /configure_mode=1|"configure_mode"\s*:\s*"?1"?/i.test(body);
    if (body instanceof URLSearchParams) return body.get('configure_mode') === '1';
    if (typeof FormData !== 'undefined' && body instanceof FormData) return body.get('configure_mode') === '1';
    return false;
  }

  function updateSignedBody(sb, caption) {
    if (typeof sb !== 'string') return sb;
    const dot = sb.indexOf('.');
    if (dot < 0) return sb;
    try {
      const obj = JSON.parse(sb.slice(dot + 1));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        obj.caption = caption;
        return sb.slice(0, dot + 1) + JSON.stringify(obj);
      }
    } catch (_) {}
    return sb;
  }

  function injectCaptionString(str, caption) {
    const trimmed = str.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const obj = JSON.parse(trimmed);
      if (typeof obj.signed_body === 'string') obj.signed_body = updateSignedBody(obj.signed_body, caption);
      obj.caption = caption;
      return JSON.stringify(obj);
    }
    const params = new URLSearchParams(str);
    if (params.has('signed_body')) params.set('signed_body', updateSignedBody(params.get('signed_body'), caption));
    params.set('caption', caption);
    return params.toString();
  }

  function injectBodySync(body, caption) {
    if (!caption) return { body, modified: false };
    try {
      if (typeof body === 'string') return { body: injectCaptionString(body, caption), modified: true };
      if (body instanceof URLSearchParams) {
        return { body: new URLSearchParams(injectCaptionString(body.toString(), caption)), modified: true };
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        const sb = body.get('signed_body');
        if (typeof sb === 'string') body.set('signed_body', updateSignedBody(sb, caption));
        body.set('caption', caption);
        return { body, modified: true };
      }
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        const bytes =
          body instanceof ArrayBuffer
            ? new Uint8Array(body)
            : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        const encoded = new TextEncoder().encode(injectCaptionString(new TextDecoder().decode(bytes), caption));
        return { body: body instanceof ArrayBuffer ? encoded.buffer : encoded, modified: true };
      }
    } catch (_) {}
    return { body, modified: false };
  }

  async function injectBodyAsync(body, caption) {
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      try {
        const next = injectCaptionString(await body.text(), caption);
        return {
          body: new Blob([next], { type: body.type || 'application/x-www-form-urlencoded;charset=UTF-8' }),
          modified: true,
        };
      } catch (_) {
        return { body, modified: false };
      }
    }
    return injectBodySync(body, caption);
  }

  function parseJson(raw) {
    try {
      const clean = String(raw || '').replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
      return clean.startsWith('{') || clean.startsWith('[') ? JSON.parse(clean) : null;
    } catch (_) {
      return null;
    }
  }

  function normalizePk(raw) {
    if (raw === null || raw === undefined) return null;
    const head = String(raw).trim().split('_')[0];
    return /^\d{10,}$/.test(head) ? head : null;
  }

  function extractMediaPk(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 6) return null;
    if (typeof obj.body === 'string' && obj.body.trim().startsWith('{')) {
      const inner = extractMediaPk(parseJson(obj.body), depth + 1);
      if (inner) return inner;
    }
    for (const c of [
      obj.media?.pk, obj.media?.id, obj.media_dict?.pk, obj.media_dict?.id,
      obj.media_id, obj.pk, obj.id,
    ]) {
      const pk = normalizePk(c);
      if (pk) return pk;
    }
    if (obj.payload) {
      const pk = extractMediaPk(obj.payload, depth + 1);
      if (pk) return pk;
    }
    for (const list of [obj.medias, obj.posts]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const pk = extractMediaPk(item, depth + 1);
        if (pk) return pk;
      }
    }
    return null;
  }

  function buildIgHeaders(withForm = true) {
    const h = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-IG-App-ID': igHeaders['x-ig-app-id'] || '936619743392459',
      'X-ASBD-ID': igHeaders['x-asbd-id'] || '129477',
    };
    if (withForm) h['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    const csrf = getCookie('csrftoken');
    if (csrf) h['X-CSRFToken'] = csrf;
    if (igHeaders['x-instagram-ajax']) h['X-Instagram-AJAX'] = igHeaders['x-instagram-ajax'];
    if (igHeaders['x-ig-www-claim']) h['X-IG-WWW-Claim'] = igHeaders['x-ig-www-claim'];
    return h;
  }

  async function fetchLatestOwnStoryPk(origFetchFn) {
    const uid = getCookie('ds_user_id');
    if (!/^\d+$/.test(uid)) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const urls = [
      `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${uid}`,
      `https://www.instagram.com/api/v1/feed/user/${uid}/story/`,
    ];

    for (const url of urls) {
      try {
        const resp = await origFetchFn(url, { method: 'GET', credentials: 'include', headers: buildIgHeaders(false) });
        if (!resp.ok) continue;
        const data = parseJson(await resp.text());
        const items = data?.reels_media?.[0]?.items || data?.reels?.[uid]?.items || data?.reel?.items || [];
        if (!Array.isArray(items) || !items.length) continue;

        const newest = [...items].sort((a, b) => Number(b?.taken_at || 0) - Number(a?.taken_at || 0))[0];
        const takenAt = Number(newest?.taken_at || 0);
        if (takenAt > 0 && nowSec - takenAt > 180) continue;
        const pk = normalizePk(newest?.pk || newest?.id);
        if (pk) return pk;
      } catch (_) {}
    }
    return null;
  }

  function extractDocIds(src, out) {
    if (typeof src !== 'string' || !src.includes('_instagramRelayOperation')) return;
    OP_DOCID_RE.lastIndex = 0;
    let m;
    while ((m = OP_DOCID_RE.exec(src)) !== null) {
      if (/Comment|Story/i.test(m[1])) out[m[1]] = m[2];
    }
  }

  function pickCommentMutation(map) {
    for (const [name, docId] of Object.entries(map)) {
      if (/Story.*Comment.*Mutation|Comment.*Story.*Mutation/i.test(name) && !/Delete|Like|Unlike|Hide|Seen/i.test(name)) {
        return { name, docId };
      }
    }
    for (const name of COMMENT_MUTATIONS) if (map[name]) return { name, docId: map[name] };
    for (const [name, docId] of Object.entries(map)) {
      if (/CommentInput.*Mutation/i.test(name) && !/Delete|Like/i.test(name)) return { name, docId };
    }
    return null;
  }

  function extractTokens() {
    let fbDtsg = cometParams.fb_dtsg || '';
    let lsd = cometParams.lsd || igHeaders['x-fb-lsd'] || '';
    if (typeof window.require === 'function') {
      try { if (!fbDtsg) fbDtsg = window.require('DTSGInitialData')?.token || ''; } catch (_) {}
      try { if (!lsd) lsd = window.require('LSD')?.token || ''; } catch (_) {}
    }
    if (!fbDtsg || !lsd) {
      for (const s of document.querySelectorAll('script:not([src])')) {
        const t = s.textContent || '';
        if (!fbDtsg) fbDtsg = t.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/)?.[1] || '';
        if (!lsd) lsd = t.match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1] || '';
        if (fbDtsg && lsd) break;
      }
    }
    return { fbDtsg, lsd };
  }

  async function scanBundles(origFetchFn, urls, docMap) {
    const list = urls.slice(0, 45);
    for (let i = 0; i < list.length; i += 8) {
      await Promise.all(
        list.slice(i, i + 8).map(async (u) => {
          try {
            const r = await origFetchFn(u, { credentials: 'omit' });
            if (r.ok) extractDocIds(await r.text(), docMap);
          } catch (_) {}
        })
      );
      if (pickCommentMutation(docMap)) return;
    }
  }

  async function discoverCommentMutation(origFetchFn) {
    let docMap = {};
    try { docMap = JSON.parse(window.sessionStorage.getItem(DOCID_KEY) || '{}') || {}; } catch (_) {}

    if (typeof window.require === 'function') {
      for (const name of COMMENT_MUTATIONS) {
        try {
          const val = window.require(`${name}_instagramRelayOperation`);
          const id = typeof val === 'string' ? val : val?.default || '';
          if (/^\d{10,}$/.test(id)) docMap[name] = id;
        } catch (_) {}
      }
    }

    const saveCache = () => {
      try { if (Object.keys(docMap).length) window.sessionStorage.setItem(DOCID_KEY, JSON.stringify(docMap)); } catch (_) {}
    };

    let hit = pickCommentMutation(docMap);
    if (hit) { saveCache(); return { hit, docMap }; }

    const cdnHost = /(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/;
    const loaded = new Set();
    const addUrl = (raw) => {
      try {
        const u = new URL(raw, window.location.origin);
        if (cdnHost.test(u.hostname)) loaded.add(u.href);
      } catch (_) {}
    };
    document.querySelectorAll('script[src]').forEach((el) => addUrl(el.getAttribute('src') || ''));
    for (const e of performance?.getEntriesByType?.('resource') || []) {
      if (e.initiatorType === 'script' && /\.js/i.test(e.name)) addUrl(e.name);
    }

    await scanBundles(origFetchFn, Array.from(loaded), docMap);
    hit = pickCommentMutation(docMap);
    if (hit) { saveCache(); return { hit, docMap }; }

    try {
      const href = document.querySelector('a[href^="/p/"], a[href^="/reel/"]')?.getAttribute('href');
      if (href) {
        const resp = await origFetchFn(new URL(href, window.location.origin).href, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'text/html,application/xhtml+xml' },
        });
        if (resp.ok) {
          const html = await resp.text();
          extractDocIds(html, docMap);
          if (!pickCommentMutation(docMap)) {
            const extra = [];
            for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
              try {
                const u = new URL(m[1].replace(/&amp;/g, '&'), window.location.origin);
                if (cdnHost.test(u.hostname) && !loaded.has(u.href)) extra.push(u.href);
              } catch (_) {}
            }
            await scanBundles(origFetchFn, extra, docMap);
          }
        }
      }
    } catch (_) {}

    saveCache();
    return { hit: pickCommentMutation(docMap), docMap };
  }

  function shortError(json, status) {
    const err0 = Array.isArray(json?.errors) ? json.errors[0] : null;
    const msg =
      json?.message || json?.error_title || json?.feedback_title ||
      err0?.description || err0?.summary || err0?.message || json?.errorSummary || '';
    const clean = typeof msg === 'string' ? msg.trim().slice(0, 90) : '';
    return clean ? `HTTP ${status} (${clean})` : `HTTP ${status}`;
  }

  async function postStoryComment(origFetchFn, mediaPk, text) {
    const attempts = [];

    // 1. Primary: GraphQL PolarisPostCommentInputRevampedMutation
    try {
      const { hit, docMap } = await discoverCommentMutation(origFetchFn);
      const { fbDtsg, lsd } = extractTokens();
      if (hit && (fbDtsg || lsd)) {
        const form = new URLSearchParams(cometParams);
        const uid = getCookie('ds_user_id');
        if (uid && !form.has('av')) form.set('av', uid);
        if (!form.has('__user')) form.set('__user', '0');
        if (!form.has('__a')) form.set('__a', '1');
        if (fbDtsg) form.set('fb_dtsg', fbDtsg);
        if (lsd) form.set('lsd', lsd);
        form.set('fb_api_caller_class', 'RelayModern');
        form.set('fb_api_req_friendly_name', hit.name);
        form.set('server_timestamps', 'true');
        form.set('doc_id', hit.docId);
        form.set('variables', JSON.stringify({ data: { comment_text: text, media_id: String(mediaPk) }, root_connections: [] }));

        const headers = buildIgHeaders(true);
        headers['X-FB-Friendly-Name'] = hit.name;
        if (lsd) headers['X-FB-LSD'] = lsd;

        const resp = await origFetchFn('https://www.instagram.com/api/graphql', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: form.toString(),
        });
        const json = parseJson(await resp.text());
        const node = json?.data?.xig_comment_create?.comment || json?.data?.xig_comment_create;
        if (resp.ok && (node?.pk || node?.id)) {
          return { ok: true, via: `graphql:${hit.name}`, status: resp.status };
        }
        attempts.push(`graphql:${shortError(json, resp.status)}`);
      } else {
        attempts.push(`graphql:skip(${!hit ? `doc_id없음:${Object.keys(docMap).length}` : 'dtsg없음'})`);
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
          headers: buildIgHeaders(true),
          body: new URLSearchParams({ comment_text: text }).toString(),
        }
      );
      const json = parseJson(await resp.text());
      if (resp.ok && (json?.comment?.pk || json?.comment?.id || json?.id || json?.pk || json?.status === 'ok')) {
        return { ok: true, via: 'i.media/comment', status: resp.status };
      }
      attempts.push(`i.media/comment:${shortError(json, resp.status)}`);
    } catch (_) {
      attempts.push('i.media/comment:err');
    }

    return { ok: false, via: 'all_failed', detail: attempts.join(' / ') };
  }

  async function onStoryPublished(origFetchFn, { ok, status, caption, rawResponseText }) {
    if (!ok || !caption) {
      return postToBridge({ type: 'IG_COMMENT_RESULT', stage: 'failed', ok: false, status, caption, detail: `HTTP ${status}` });
    }

    postToBridge({ type: 'IG_COMMENT_RESULT', stage: 'posting', ok: true, status, caption });

    let mediaPk = extractMediaPk(parseJson(rawResponseText));
    await sleep(1000);
    if (!mediaPk) mediaPk = await fetchLatestOwnStoryPk(origFetchFn);
    if (!mediaPk) {
      await sleep(1500);
      mediaPk = await fetchLatestOwnStoryPk(origFetchFn);
    }

    if (!mediaPk) {
      return postToBridge({
        type: 'IG_COMMENT_RESULT',
        stage: 'failed',
        ok: false,
        status,
        caption,
        detail: 'media ID 미확인',
      });
    }
    if (lastCommentedPk === mediaPk) return;
    lastCommentedPk = mediaPk;

    const result = await postStoryComment(origFetchFn, mediaPk, caption);
    if (result.ok) {
      clearPendingCaption();
      postToBridge({ type: 'IG_COMMENT_RESULT', stage: 'done', ok: true, status: result.status, via: result.via, caption, mediaPk });
    } else {
      lastCommentedPk = null;
      postToBridge({ type: 'IG_COMMENT_RESULT', stage: 'failed', ok: false, status, via: result.via, caption, mediaPk, detail: result.detail });
    }
  }

  function stripContentLength(headers) {
    if (!headers) return headers;
    try {
      const next = new Headers(headers);
      next.delete('content-length');
      return next;
    } catch (_) {
      return headers;
    }
  }

  function cloneRequest(req, body) {
    const init = {
      method: req.method,
      headers: stripContentLength(req.headers),
      body,
      mode: req.mode === 'navigate' ? 'same-origin' : req.mode,
      credentials: req.credentials,
      cache: req.cache,
      redirect: req.redirect,
      referrer: req.referrer,
      referrerPolicy: req.referrerPolicy,
      integrity: req.integrity,
      keepalive: req.keepalive,
    };
    if (req.signal) init.signal = req.signal;
    return new Request(req.url, init);
  }

  // Wrap window.fetch
  const origFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input, init) {
    const url = input instanceof Request ? input.url : String(input || '');
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    captureHeaders(init?.headers);
    if (input instanceof Request) captureHeaders(input.headers);
    if (init?.body) captureComet(init.body);

    const caption = getPendingCaption();
    if (caption && method === 'POST') {
      try {
        let match = isStoryConfigure(url, init?.body);
        let reqText = null;
        if (!match && input instanceof Request && init?.body === undefined && /configure_to_story|\/api\/v1\/media\/configure/i.test(pathnameOf(url))) {
          reqText = await input.clone().text();
          captureComet(reqText);
          match = isStoryConfigure(url, reqText);
        }

        if (match) {
          let response;
          if (input instanceof Request && init?.body === undefined) {
            const text = reqText ?? (await input.clone().text());
            captureComet(text);
            const res = injectBodySync(text, caption);
            response = await origFetch(res.modified ? cloneRequest(input, res.body) : input);
          } else if (init?.body !== undefined) {
            const res = await injectBodyAsync(init.body, caption);
            response = await origFetch(
              input,
              res.modified ? { ...init, headers: stripContentLength(init.headers), body: res.body } : init
            );
          } else {
            response = await origFetch(input, init);
          }

          const rawResponseText = await response.clone().text().catch(() => '');
          onStoryPublished(origFetch, { ok: response.ok, status: response.status, caption, rawResponseText });
          return response;
        }
      } catch (_) {}
    }

    return origFetch(input, init);
  };

  // Wrap XMLHttpRequest
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedXhrOpen(method, url, ...rest) {
    this.__igMethod = String(method || 'GET').toUpperCase();
    this.__igUrl = String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.setRequestHeader = function patchedXhrHeader(k, v) {
    captureHeader(k, v);
    return origXhrHeader.call(this, k, v);
  };

  XMLHttpRequest.prototype.send = function patchedXhrSend(body) {
    if (this.__igMethod === 'POST' && body) captureComet(body);
    const caption = getPendingCaption();

    if (caption && this.__igMethod === 'POST' && isStoryConfigure(this.__igUrl, body)) {
      const watch = () =>
        this.addEventListener(
          'loadend',
          () =>
            onStoryPublished(origFetch, {
              ok: this.status >= 200 && this.status < 300,
              status: this.status,
              caption,
              rawResponseText: this.responseType === '' || this.responseType === 'text' ? this.responseText : '',
            }),
          { once: true }
        );

      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        injectBodyAsync(body, caption)
          .then((res) => { watch(); origXhrSend.call(this, res.modified ? res.body : body); })
          .catch(() => { watch(); origXhrSend.call(this, body); });
        return;
      }

      const res = injectBodySync(body, caption);
      watch();
      return origXhrSend.call(this, res.modified ? res.body : body);
    }

    return origXhrSend.call(this, body);
  };
})();
