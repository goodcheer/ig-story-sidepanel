// MAIN-world script (run_at: document_start) for active mobile-story tabs only:
//   1. Spoofs navigator, screen, orientation, viewport, and matchMedia as portrait mobile
//   2. One-shot intercepts HTMLInputElement.prototype.click for Story file attachment

(() => {
  'use strict';

  const HASH_PREFIX = '#__ig_mobile_story__:';
  const PROFILE_KEY = '__ig_story_mobile_profile__';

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
})();
