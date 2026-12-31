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
      /^(?:(?:not\s+)?(?:all|screen)\s+and\s+)?\(\s*orientation\s*:\s*portrait\s*\)$/.test(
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

  // 6. Inject pending Story caption into Instagram's Story configure request
  //    (Instagram mobile web sends caption="" because its web UI lacks the caption bar).
  const CAPTION_STORAGE_KEY = '__ig_story_pending_caption__';
  let lastRuploadAt = 0;
  let captionInjectedSinceRupload = false;
  let ruploadDiagTimer = null;
  let postRuploadLog = [];

  function postToBridge(payload) {
    try {
      window.postMessage({ __igStorySidePanel: true, ...payload }, '*');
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

  function isNoisyTelemetryPath(pathname) {
    return /logging|\/bz|falco|qpl|ajax\/route-definition|ajax\/navigation/i.test(pathname);
  }

  function isRuploadUrl(rawUrl) {
    return /rupload_ig(?:photo|video)/i.test(String(rawUrl || ''));
  }

  function extractSanitizedKeys(body) {
    try {
      if (!body) return { bodyType: 'empty', keys: [], friendlyName: '' };
      if (typeof body === 'string') {
        const t = body.trim();
        if (t.startsWith('{') && t.endsWith('}')) {
          const obj = JSON.parse(t);
          return { bodyType: 'json', keys: Object.keys(obj).slice(0, 20), friendlyName: '' };
        }
        const p = new URLSearchParams(body);
        const keys = Array.from(new Set(p.keys())).slice(0, 20);
        return {
          bodyType: 'form-string',
          keys,
          friendlyName: p.get('fb_api_req_friendly_name') || '',
        };
      }
      if (body instanceof URLSearchParams) {
        return {
          bodyType: 'URLSearchParams',
          keys: Array.from(new Set(body.keys())).slice(0, 20),
          friendlyName: body.get('fb_api_req_friendly_name') || '',
        };
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        const fn = body.get('fb_api_req_friendly_name');
        return {
          bodyType: 'FormData',
          keys: Array.from(new Set(body.keys())).slice(0, 20),
          friendlyName: typeof fn === 'string' ? fn : '',
        };
      }
      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        return { bodyType: `Blob(${body.type || 'unknown'})`, keys: [], friendlyName: '' };
      }
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        return { bodyType: 'Binary', keys: [], friendlyName: '' };
      }
      return { bodyType: Object.prototype.toString.call(body), keys: [], friendlyName: '' };
    } catch (_) {
      return { bodyType: 'unknown', keys: [], friendlyName: '' };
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
      if (typeof FormData !== 'undefined' && body instanceof FormData && body.get('configure_mode') === '1') {
        return true;
      }
    }
    if (/\/(?:api\/)?graphql/i.test(pathname)) {
      const info = extractSanitizedKeys(body);
      if (
        info.friendlyName &&
        /(?:Create|Publish|Configure|Upload).*Story|Story.*(?:Create|Publish|Configure|Upload)/i.test(
          info.friendlyName
        ) &&
        !/Seen|Delete|Like|Reply|Viewer/i.test(info.friendlyName)
      ) {
        return true;
      }
    }
    return false;
  }

  function recordPostForDiag(via, method, rawUrl, body) {
    if (String(method || 'GET').toUpperCase() !== 'POST') return;
    if (!getPendingCaption()) return;

    const pathname = parsePathname(rawUrl);
    if (isRuploadUrl(rawUrl)) {
      lastRuploadAt = Date.now();
      captionInjectedSinceRupload = false;
      postRuploadLog = [{ via, path: pathname, bodyType: 'media-upload', keys: [], friendlyName: '' }];
      if (ruploadDiagTimer) clearTimeout(ruploadDiagTimer);
      ruploadDiagTimer = setTimeout(() => {
        ruploadDiagTimer = null;
        if (!captionInjectedSinceRupload && getPendingCaption()) {
          postToBridge({
            type: 'IG_CAPTION_DIAG',
            ruploadSeen: true,
            captionArmed: Boolean(getPendingCaption()),
            recentPosts: postRuploadLog.slice(0, 6),
          });
        }
      }, 6500);
      return;
    }

    if (lastRuploadAt > 0 && Date.now() - lastRuploadAt < 15000 && !isNoisyTelemetryPath(pathname)) {
      const meta = extractSanitizedKeys(body);
      postRuploadLog.push({
        via,
        path: pathname,
        bodyType: meta.bodyType,
        keys: meta.keys,
        friendlyName: meta.friendlyName,
      });
    }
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

  function updateGraphqlVariablesString(rawVars, caption) {
    if (typeof rawVars !== 'string') return { value: rawVars, updated: false };
    try {
      const parsed = JSON.parse(rawVars);
      if (!parsed || typeof parsed !== 'object') return { value: rawVars, updated: false };
      let updated = false;
      if ('caption' in parsed) {
        parsed.caption = caption;
        updated = true;
      } else if (parsed.input && typeof parsed.input === 'object') {
        parsed.input.caption = caption;
        updated = true;
      } else if (parsed.data && typeof parsed.data === 'object') {
        parsed.data.caption = caption;
        updated = true;
      }
      if (updated) {
        return { value: JSON.stringify(parsed), updated: true };
      }
    } catch (_) {
      // Ignore
    }
    return { value: rawVars, updated: false };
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
    if (params.has('variables')) {
      const vRes = updateGraphqlVariablesString(params.get('variables'), caption);
      if (vRes.updated) {
        params.set('variables', vRes.value);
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
        if (body.has('variables')) {
          const curVars = body.get('variables');
          if (typeof curVars === 'string') {
            const vRes = updateGraphqlVariablesString(curVars, caption);
            if (vRes.updated) body.set('variables', vRes.value);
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

  function inspectConfigureResponseText(rawText) {
    try {
      const cleaned = String(rawText || '').replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
      if (!cleaned.startsWith('{')) return { hasMedia: false, serverCaptionPresent: null };
      const json = JSON.parse(cleaned);
      const media = json?.media || json?.payload?.media || null;
      const capObj = media?.caption;
      const capText =
        typeof capObj === 'string'
          ? capObj
          : capObj && typeof capObj.text === 'string'
          ? capObj.text
          : null;
      return {
        hasMedia: Boolean(media?.pk || media?.id),
        serverCaptionPresent: capText === null ? null : Boolean(capText.trim()),
      };
    } catch (_) {
      return { hasMedia: false, serverCaptionPresent: null };
    }
  }

  function emitCaptionSent(detail) {
    captionInjectedSinceRupload = true;
    if (ruploadDiagTimer) {
      clearTimeout(ruploadDiagTimer);
      ruploadDiagTimer = null;
    }
    if (detail.ok) {
      clearPendingCaption();
    }
    postToBridge({
      type: 'IG_CAPTION_RESULT',
      ...detail,
    });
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
    const caption = getPendingCaption();

    if (caption) {
      recordPostForDiag('fetch', method, url, init ? init.body : null);
    }

    if (caption && String(method).toUpperCase() === 'POST') {
      try {
        let shouldIntercept = isStoryConfigureRequest(url, init ? init.body : null);
        let requestTextBody = null;

        if (!shouldIntercept && input instanceof Request && (!init || init.body === undefined)) {
          if (/configure_to_story|\/api\/v1\/media\/configure|graphql/i.test(parsePathname(url))) {
            requestTextBody = await input.clone().text();
            shouldIntercept = isStoryConfigureRequest(url, requestTextBody);
          }
        }

        if (shouldIntercept) {
          let res = { body: null, modified: false, format: 'none', hadSignedBody: false };
          let response;

          if (input instanceof Request && (!init || init.body === undefined)) {
            const textBody = requestTextBody !== null ? requestTextBody : await input.clone().text();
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

          if (res.modified) {
            let responseMeta = { hasMedia: false, serverCaptionPresent: null };
            try {
              const respText = await response.clone().text();
              responseMeta = inspectConfigureResponseText(respText);
            } catch (_) {
              // Ignore body read error
            }
            emitCaptionSent({
              ok: response.ok,
              status: response.status,
              caption,
              transport: 'fetch',
              format: res.format,
              hadSignedBody: res.hadSignedBody,
              path: parsePathname(url),
              hasMedia: responseMeta.hasMedia,
              serverCaptionPresent: responseMeta.serverCaptionPresent,
            });
          }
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
  const origXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedXhrOpen(method, url, ...rest) {
    this.__igStoryMethod = String(method || 'GET').toUpperCase();
    this.__igStoryUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function patchedXhrSend(body) {
    const caption = getPendingCaption();
    const url = this.__igStoryUrl || '';
    const method = this.__igStoryMethod || 'GET';

    if (caption) {
      recordPostForDiag('xhr', method, url, body);
    }

    if (caption && method === 'POST' && isStoryConfigureRequest(url, body)) {
      const attachResultListener = (meta) => {
        this.addEventListener(
          'loadend',
          () => {
            const responseMeta = inspectConfigureResponseText(
              this.responseType === '' || this.responseType === 'text' ? this.responseText : ''
            );
            emitCaptionSent({
              ok: this.status >= 200 && this.status < 300,
              status: this.status,
              caption,
              transport: 'xhr',
              format: meta.format,
              hadSignedBody: meta.hadSignedBody,
              path: parsePathname(url),
              hasMedia: responseMeta.hasMedia,
              serverCaptionPresent: responseMeta.serverCaptionPresent,
            });
          },
          { once: true }
        );
      };

      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        injectCaptionIntoBodyAsync(body, caption)
          .then((res) => {
            if (res.modified) {
              attachResultListener(res);
              origXhrSend.call(this, res.body);
            } else {
              origXhrSend.call(this, body);
            }
          })
          .catch(() => {
            origXhrSend.call(this, body);
          });
        return;
      }

      const res = injectCaptionIntoBodySync(body, caption);
      if (res.modified) {
        attachResultListener(res);
        return origXhrSend.call(this, res.body);
      }
    }

    return origXhrSend.call(this, body);
  };
})();
