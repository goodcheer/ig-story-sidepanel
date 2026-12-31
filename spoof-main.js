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

  // 6. Inject pending Story caption into Instagram's configure_to_story request
  //    (Instagram mobile web sends caption="" because its web UI lacks the caption bar).
  function isStoryConfigureUrl(rawUrl) {
    try {
      const url = typeof rawUrl === 'string' ? rawUrl : String(rawUrl || '');
      return /configure_to_story/i.test(url);
    } catch (_) {
      return false;
    }
  }

  function getPendingCaption() {
    const text = document.documentElement?.dataset?.igStoryCaption || '';
    return text.trim();
  }

  function injectCaptionIntoBody(body, caption) {
    if (!caption) return { body, modified: false };
    try {
      if (typeof body === 'string') {
        const trimmed = body.trim();
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          const parsed = JSON.parse(trimmed);
          parsed.caption = caption;
          return { body: JSON.stringify(parsed), modified: true };
        }
        const params = new URLSearchParams(body);
        params.set('caption', caption);
        return { body: params.toString(), modified: true };
      }

      if (body instanceof URLSearchParams) {
        const next = new URLSearchParams(body.toString());
        next.set('caption', caption);
        return { body: next, modified: true };
      }

      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        body.set('caption', caption);
        return { body, modified: true };
      }
    } catch (_) {
      // Leave body untouched on unexpected format
    }
    return { body, modified: false };
  }

  function emitCaptionSent(detail) {
    try {
      if (detail.ok && document.documentElement) {
        delete document.documentElement.dataset.igStoryCaption;
      }
      document.dispatchEvent(
        new CustomEvent('__ig_story_caption_sent__', { detail })
      );
    } catch (_) {
      // Ignore
    }
  }

  // Wrap window.fetch
  const origFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input, init) {
    const url = input instanceof Request ? input.url : String(input || '');
    const caption = getPendingCaption();

    if (caption && isStoryConfigureUrl(url)) {
      try {
        let modified = false;
        let response;

        if (input instanceof Request && (!init || init.body === undefined)) {
          const textBody = await input.clone().text();
          const res = injectCaptionIntoBody(textBody, caption);
          modified = res.modified;
          const nextReq = modified ? new Request(input, { body: res.body }) : input;
          response = await origFetch(nextReq);
        } else if (init && init.body !== undefined) {
          const res = injectCaptionIntoBody(init.body, caption);
          modified = res.modified;
          const nextInit = modified ? { ...init, body: res.body } : init;
          response = await origFetch(input, nextInit);
        } else {
          response = await origFetch(input, init);
        }

        if (modified) {
          emitCaptionSent({
            ok: response.ok,
            status: response.status,
            caption,
            transport: 'fetch',
          });
        }
        return response;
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
    this.__igStoryUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function patchedXhrSend(body) {
    const caption = getPendingCaption();
    if (caption && isStoryConfigureUrl(this.__igStoryUrl)) {
      const res = injectCaptionIntoBody(body, caption);
      if (res.modified) {
        this.addEventListener(
          'loadend',
          () => {
            emitCaptionSent({
              ok: this.status >= 200 && this.status < 300,
              status: this.status,
              caption,
              transport: 'xhr',
            });
          },
          { once: true }
        );
        return origXhrSend.call(this, res.body);
      }
    }
    return origXhrSend.call(this, body);
  };
})();
