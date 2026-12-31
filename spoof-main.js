(() => {
  'use strict';

  const FRAME_PREFIX = 'ig_story_mobile_frame:';
  const HASH_PREFIX = '#__ig_mobile_story__:';
  const STORAGE_KEY = '__ig_story_mobile_profile__';

  function hasExtensionAncestor() {
    try {
      const origins = window.location.ancestorOrigins;
      if (!origins || origins.length === 0) return false;
      for (let i = 0; i < origins.length; i += 1) {
        if (String(origins[i]).startsWith('chrome-extension://')) {
          return true;
        }
      }
    } catch (_) {
      // Ignore cross-origin errors
    }
    return false;
  }

  function detectActiveProfile() {
    // 1. Inside our extension Side Panel iframe
    if (
      window.self !== window.top &&
      typeof window.name === 'string' &&
      window.name.startsWith(FRAME_PREFIX) &&
      hasExtensionAncestor()
    ) {
      return window.name.slice(FRAME_PREFIX.length) === 'ios' ? 'ios' : 'android';
    }

    // 2. Inside our dedicated portrait pop-out window
    if (window.self === window.top) {
      if (window.location.hash.startsWith(HASH_PREFIX)) {
        const profile = window.location.hash.slice(HASH_PREFIX.length) === 'ios' ? 'ios' : 'android';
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
    }

    return null;
  }

  const profileKey = detectActiveProfile();
  if (!profileKey) {
    // Normal desktop Instagram tab: do not alter anything.
    return;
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

  // 1. Spoof Navigator properties so JS UA/touch checks match mobile headers.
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

  // 2. Spoof Screen dimensions & ScreenOrientation to always report Portrait.
  //    This bypasses Instagram's "Rotate your device to add to your story." gate.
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

  // 3. Spoof matchMedia for orientation & mobile pointer/hover queries.
  const origMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = function patchedMatchMedia(query) {
    const mql = origMatchMedia(query);
    if (typeof query !== 'string') return mql;

    const normalized = query.toLowerCase().replace(/\s+/g, ' ').trim();
    const isNegated = /^not\b/.test(normalized);
    let forcedMatches = null;

    if (/^(?:(?:not\s+)?(?:all|screen)\s+and\s+)?\(\s*orientation\s*:\s*portrait\s*\)$/.test(normalized)) {
      forcedMatches = !isNegated;
    } else if (/\(\s*orientation\s*:\s*landscape\s*\)/.test(normalized) && !isNegated) {
      forcedMatches = false;
    } else if (/^(?:(?:all|screen)\s+and\s+)?\(\s*(?:any-)?pointer\s*:\s*coarse\s*\)$/.test(normalized)) {
      forcedMatches = true;
    } else if (/^(?:(?:all|screen)\s+and\s+)?\(\s*(?:any-)?hover\s*:\s*none\s*\)$/.test(normalized)) {
      forcedMatches = true;
    }

    if (forcedMatches === null) {
      return mql;
    }

    return new Proxy(mql, {
      get(target, prop, receiver) {
        if (prop === 'matches') return forcedMatches;
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };

  // 4. One-shot hook on HTMLInputElement.prototype.click so that when the user drops
  //    or selects a photo in the Side Panel bar, clicking Instagram's Story button
  //    attaches the file directly without popping up a second OS file dialog.
  const origInputClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedInputClick(...args) {
    try {
      const armed = document.documentElement?.dataset?.igStoryFileArmed === '1';
      if (armed && this.type === 'file') {
        document.documentElement.dataset.igStoryFileArmed = '0';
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
      // Fall back to default click behavior
    }
    return origInputClick.apply(this, args);
  };
})();
