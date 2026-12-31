import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');

const sourceCache = new Map();
const scriptCache = new Map();

export function readRepoFile(relPath) {
  if (!sourceCache.has(relPath)) {
    sourceCache.set(relPath, fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
  }
  return sourceCache.get(relPath);
}

function getCompiledScript(relPath) {
  if (!scriptCache.has(relPath)) {
    scriptCache.set(relPath, new vm.Script(readRepoFile(relPath), { filename: relPath }));
  }
  return scriptCache.get(relPath);
}

// ---------- Background Service Worker Harness ----------
export function createBackgroundHarness({ initialLocal = {}, initialSession = {}, anchorWindow = null } = {}) {
  const localStore = { ...initialLocal };
  const sessionStore = { ...initialSession };
  const dnrHistory = [];
  const createdWindows = [];
  const updatedWindows = [];
  const updatedTabs = [];
  const reloadedTabs = [];
  const executedScripts = [];
  const tabsById = new Map();
  let nextWinId = 500;
  let nextTabId = 100;

  let onMessageListener = null;
  let onRemovedListener = null;

  const chrome = {
    storage: {
      local: {
        async get(key) {
          return { [key]: localStore[key] };
        },
        async set(obj) {
          Object.assign(localStore, obj);
        },
        async remove(key) {
          delete localStore[key];
        },
      },
      session: {
        async get(key) {
          return { [key]: sessionStore[key] };
        },
        async set(obj) {
          Object.assign(sessionStore, obj);
        },
        async remove(key) {
          delete sessionStore[key];
        },
      },
    },
    declarativeNetRequest: {
      async updateSessionRules(payload) {
        dnrHistory.push(structuredClone(payload));
      },
    },
    scripting: {
      async executeScript(details) {
        executedScripts.push(details);
      },
    },
    sidePanel: {
      async setPanelBehavior() {},
    },
    windows: {
      async get(id) {
        return anchorWindow && anchorWindow.id === id ? anchorWindow : anchorWindow;
      },
      async getLastFocused() {
        return anchorWindow;
      },
      async create(opts) {
        const winId = nextWinId++;
        const tabId = nextTabId++;
        const tab = { id: tabId, windowId: winId, url: opts.url };
        tabsById.set(tabId, tab);
        createdWindows.push({ ...opts, id: winId, tabId });
        return { id: winId, tabs: [tab] };
      },
      async update(id, opts) {
        updatedWindows.push({ id, ...opts });
      },
      async remove(id) {
        for (const [tid, tab] of tabsById.entries()) {
          if (tab.windowId === id) tabsById.delete(tid);
        }
      },
    },
    tabs: {
      async get(tabId) {
        const tab = tabsById.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        return tab;
      },
      async update(tabId, opts) {
        const tab = tabsById.get(tabId) || { id: tabId, windowId: 1 };
        Object.assign(tab, opts);
        tabsById.set(tabId, tab);
        updatedTabs.push({ tabId, ...opts });
        return tab;
      },
      async reload(tabId, opts) {
        reloadedTabs.push({ tabId, ...opts });
      },
      onRemoved: {
        addListener(fn) {
          onRemovedListener = fn;
        },
      },
    },
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: {
        addListener(fn) {
          onMessageListener = fn;
        },
      },
    },
  };

  getCompiledScript('background.js').runInNewContext({
    chrome,
    console,
    Number,
    Object,
    String,
    Boolean,
    Math,
  });

  function sendMessage(msg, sender = {}) {
    return new Promise((resolve) => {
      const asyncFlag = onMessageListener(msg, sender, resolve);
      if (!asyncFlag) resolve(undefined);
    });
  }

  return {
    sendMessage,
    triggerTabRemoved: (tabId) => onRemovedListener?.(tabId),
    registerTab: (tab) => tabsById.set(tab.id, tab),
    dnrHistory,
    createdWindows,
    updatedWindows,
    updatedTabs,
    reloadedTabs,
    executedScripts,
    localStore,
    sessionStore,
  };
}

// ---------- Spoof-Main (MAIN world) Harness ----------
export function createSpoofHarness({
  hash = '#__ig_mobile_story__:android',
  pathname = '/',
  storedProfile = null,
  storedCaption = null,
  dataset = {},
  innerWidth = 1440,
  innerHeight = 900,
  outerWidth = 1440,
  outerHeight = 960,
  cookie = 'csrftoken=secret_csrf_token_xyz; ds_user_id=123456789',
  fetchImpl = null,
  xhrHandler = null,
  requireMap = null,
  inlineScripts = [],
  externalScripts = [],
  postLinks = [],
  performanceEntries = [],
  fastTimers = false,
} = {}) {
  const storage = new Map();
  if (storedProfile) storage.set('__ig_story_mobile_profile__', storedProfile);
  if (storedCaption) storage.set('__ig_story_pending_caption__', storedCaption);

  const postedMessages = [];
  const dispatchedEvents = [];
  const messageListeners = [];
  const nativeClicks = [];
  const fetchCalls = [];
  const xhrCalls = [];
  const bodyChildren = [];

  const navProto = {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36',
    appVersion: '5.0 (Macintosh)',
    platform: 'MacIntel',
    vendor: 'Google Inc.',
    maxTouchPoints: 0,
    userAgentData: { mobile: false, platform: 'macOS' },
  };
  const screenProto = {
    width: 1920,
    height: 1080,
    availWidth: 1920,
    availHeight: 1040,
    orientation: { type: 'landscape-primary', angle: 90 },
  };

  const mockNavigator = Object.create(navProto);
  const mockScreen = Object.create(screenProto);

  const docEl = { dataset: { ...dataset } };
  const docBody = {
    appendChild(node) {
      node.isConnected = true;
      node.parentNode = docBody;
      bodyChildren.push(node);
      return node;
    },
    removeChild(node) {
      node.isConnected = false;
      node.parentNode = null;
    },
  };

  function MockHTMLInputElement() {}
  MockHTMLInputElement.prototype.click = function nativeInputClick() {
    nativeClicks.push(this);
  };

  class MockXHR {
    open(method, url) {
      this._method = method;
      this._url = url;
      this._headers = {};
      this._listeners = {};
    }
    setRequestHeader(name, value) {
      this._headers[name.toLowerCase()] = value;
    }
    addEventListener(type, cb) {
      this._listeners[type] = this._listeners[type] || [];
      this._listeners[type].push(cb);
    }
    send(body) {
      const record = { method: this._method, url: this._url, headers: { ...this._headers }, body };
      xhrCalls.push(record);
      const reply = xhrHandler
        ? xhrHandler(record)
        : { status: 200, responseText: JSON.stringify({ status: 'ok' }) };
      this.status = reply.status ?? 200;
      this.responseType = reply.responseType ?? '';
      this.responseText = reply.responseText ?? '';
      for (const cb of this._listeners.loadend || []) cb();
    }
  }

  const realVisualViewport = { width: innerWidth, height: innerHeight, scale: 1 };
  const mockWindow = {
    location: {
      origin: 'https://www.instagram.com',
      href: `https://www.instagram.com${pathname}${hash}`,
      pathname,
      search: '',
      hash,
    },
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    history: {
      replaceState(_s, _t, nextUrl) {
        const idx = String(nextUrl).indexOf('#');
        mockWindow.location.hash = idx >= 0 ? String(nextUrl).slice(idx) : '';
      },
    },
    navigator: mockNavigator,
    screen: mockScreen,
    visualViewport: realVisualViewport,
    matchMedia(query) {
      const q = String(query).toLowerCase();
      let matches = false;
      if (q.includes('orientation: landscape')) matches = innerWidth >= innerHeight;
      if (q.includes('orientation: portrait')) matches = innerWidth < innerHeight;
      return { media: query, matches, addEventListener() {}, removeEventListener() {} };
    },
    postMessage(msg) {
      postedMessages.push(msg);
    },
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn);
    },
    async fetch(input, init) {
      const url = input instanceof Request ? input.url : String(input || '');
      const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
      let body = init && init.body !== undefined ? init.body : null;
      if (body === null && input instanceof Request && method !== 'GET') {
        body = await input.clone().text();
      }
      const headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      const call = { url, method, body, headers, init };
      fetchCalls.push(call);
      if (fetchImpl) return fetchImpl(call, input, init);
      return {
        ok: true,
        status: 200,
        clone() {
          return { text: async () => '{"status":"ok"}' };
        },
        text: async () => '{"status":"ok"}',
      };
    },
  };

  Object.defineProperty(mockWindow, 'innerWidth', { get: () => innerWidth, configurable: true });
  Object.defineProperty(mockWindow, 'innerHeight', { get: () => innerHeight, configurable: true });
  Object.defineProperty(mockWindow, 'outerWidth', { get: () => outerWidth, configurable: true });
  Object.defineProperty(mockWindow, 'outerHeight', { get: () => outerHeight, configurable: true });

  if (requireMap) {
    mockWindow.require = (name) => {
      if (name in requireMap) return requireMap[name];
      throw new Error(`Module not found: ${name}`);
    };
  }

  let cookieReads = 0;
  const mockDocument = {
    documentElement: docEl,
    body: docBody,
    get cookie() {
      cookieReads += 1;
      return cookie;
    },
    addEventListener() {},
    dispatchEvent(evt) {
      dispatchedEvents.push(evt);
    },
    querySelectorAll(sel) {
      if (sel === 'script[src]') {
        return externalScripts.map((src) => ({ getAttribute: () => src }));
      }
      if (sel === 'script:not([src])') {
        return inlineScripts.map((textContent) => ({ textContent }));
      }
      return [];
    },
    querySelector(sel) {
      if (sel.includes('a[href^="/p/"]') && postLinks.length > 0) {
        return { getAttribute: () => postLinks[0] };
      }
      return null;
    },
  };

  const origFetch = mockWindow.fetch;
  const origXhrOpen = MockXHR.prototype.open;
  const origXhrSend = MockXHR.prototype.send;

  const pendingTimers = [];
  const customSetTimeout = fastTimers
    ? (fn, _ms) => {
        const id = pendingTimers.length + 1;
        pendingTimers.push(id);
        Promise.resolve().then(() => fn());
        return id;
      }
    : setTimeout;

  const ctx = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    HTMLInputElement: MockHTMLInputElement,
    XMLHttpRequest: MockXHR,
    performance: { getEntriesByType: () => performanceEntries },
    EventTarget,
    URLSearchParams,
    URL,
    Headers,
    Request,
    FormData,
    Blob,
    TextDecoder,
    TextEncoder,
    CustomEvent: class CustomEvent {
      constructor(type, opts) {
        this.type = type;
        this.detail = opts?.detail ?? null;
      }
    },
    setTimeout: customSetTimeout,
    clearTimeout: fastTimers ? () => {} : clearTimeout,
  });

  getCompiledScript('spoof-main.js').runInContext(ctx);

  function createInput(type = 'file', connected = true) {
    const attrs = {};
    const el = Object.create(MockHTMLInputElement.prototype);
    el.type = type;
    el.isConnected = connected;
    el.style = {};
    el.setAttribute = (k, v) => {
      attrs[k] = String(v);
    };
    el.getAttribute = (k) => (k in attrs ? attrs[k] : null);
    el.removeAttribute = (k) => {
      delete attrs[k];
    };
    el._attrs = attrs;
    return el;
  }

  return {
    window: mockWindow,
    document: mockDocument,
    XMLHttpRequest: MockXHR,
    origFetch,
    origXhrOpen,
    origXhrSend,
    get cookieReads() {
      return cookieReads;
    },
    storage,
    postedMessages,
    dispatchedEvents,
    nativeClicks,
    fetchCalls,
    xhrCalls,
    bodyChildren,
    createInput,
    dispatchWindowMessage: (data, sourceWin = mockWindow) => {
      for (const fn of messageListeners) fn({ source: sourceWin, data });
    },
  };
}

// ---------- Content-Bridge (ISOLATED world) Harness ----------
export function createBridgeHarness({
  pathname = '/',
  mobileActive = 'android',
  elements = [],
  onClickNode = null,
  fastTimers = false,
} = {}) {
  const storage = new Map();
  const panelMessages = [];
  const docListeners = {};
  const winListeners = {};
  let onRuntimeMsg = null;

  const docEl = {
    dataset: mobileActive ? { igStoryMobileActive: mobileActive } : {},
  };

  class FakeEl {
    constructor({
      tag = 'div',
      attrs = {},
      text = '',
      rect = { top: 0, left: 0, right: 40, bottom: 40, width: 40, height: 40 },
      parent = null,
      children = [],
      type = '',
    } = {}) {
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
      this.textContent = text;
      this.innerText = text;
      this._rect = rect;
      this.parentElement = parent;
      this.parentNode = parent;
      this.children = children;
      this.isConnected = true;
      this.type = type;
      this.files = null;
      this.dispatchedEvents = [];
      for (const c of children) {
        c.parentElement = this;
        c.parentNode = this;
      }
    }
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    getBoundingClientRect() {
      return this._rect;
    }
    closest(selector) {
      let cur = this;
      const parts = selector.split(',').map((s) => s.trim());
      while (cur) {
        for (const p of parts) {
          if (matchesSimple(cur, p)) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(selector) {
      for (const c of this.children) {
        if (matchesSimple(c, selector)) return c;
        const deep = c.querySelector(selector);
        if (deep) return deep;
      }
      return null;
    }
    click() {
      onClickNode?.(this, allElements);
    }
    dispatchEvent(evt) {
      this.dispatchedEvents.push(evt);
    }
  }

  function matchesSimple(el, sel) {
    if (!el) return false;
    if (sel === 'svg') return el.tagName === 'SVG';
    if (sel === 'a') return el.tagName === 'A';
    if (sel === 'button') return el.tagName === 'BUTTON';
    if (sel === 'span') return el.tagName === 'SPAN';
    if (sel === 'form') return el.tagName === 'FORM';
    if (sel === '[role="button"]') return el.attrs.role === 'button';
    if (sel === '[role="menuitem"]') return el.attrs.role === 'menuitem';
    if (sel === '[role="menu"]') return el.attrs.role === 'menu';
    if (sel === '[role="dialog"]') return el.attrs.role === 'dialog';
    if (sel === '[role="listbox"]') return el.attrs.role === 'listbox';
    if (sel === '[tabindex="0"]') return el.attrs.tabindex === '0';
    if (sel === 'div[tabindex="0"]') return el.tagName === 'DIV' && el.attrs.tabindex === '0';
    if (sel === '[aria-label]') return 'aria-label' in el.attrs;
    if (sel === 'input[type="file"]') return el.tagName === 'INPUT' && el.type === 'file';
    if (sel === 'a[href*="/create/story"]') {
      return el.tagName === 'A' && String(el.attrs.href || '').includes('/create/story');
    }
    if (sel === 'input[data-ig-story-target="1"]') {
      return el.tagName === 'INPUT' && el.attrs['data-ig-story-target'] === '1';
    }
    if (sel === 'svg > title') return el.tagName === 'TITLE' && el.parentElement?.tagName === 'SVG';
    if (sel === '[role="dialog"] span' || sel === '[role="menu"] span') {
      return el.tagName === 'SPAN' && Boolean(el.closest('[role="dialog"], [role="menu"]'));
    }
    return false;
  }

  const allElements = elements.map((spec) => buildEl(spec));
  function buildEl(spec) {
    if (spec instanceof FakeEl) return spec;
    const kids = (spec.children || []).map(buildEl);
    return new FakeEl({ ...spec, children: kids });
  }

  function flatten(list) {
    const out = [];
    const walk = (n) => {
      out.push(n);
      for (const c of n.children || []) walk(c);
    };
    for (const root of list) walk(root);
    return out;
  }

  function queryAll(selector) {
    const parts = selector.split(',').map((s) => s.trim());
    const all = flatten(allElements);
    return all.filter((el) => parts.some((p) => matchesSimple(el, p)));
  }

  const mockWindow = {
    innerWidth: 430,
    innerHeight: 880,
    location: { href: `https://www.instagram.com${pathname}`, pathname },
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    addEventListener(type, fn) {
      winListeners[type] = winListeners[type] || [];
      winListeners[type].push(fn);
    },
    postMessage(msg) {
      for (const fn of winListeners.message || []) fn({ source: mockWindow, data: msg });
    },
  };

  const mockDocument = {
    documentElement: docEl,
    body: null, // skip MutationObserver in unit harness
    querySelectorAll: queryAll,
    querySelector: (sel) => queryAll(sel)[0] || null,
    addEventListener(type, fn) {
      docListeners[type] = docListeners[type] || [];
      docListeners[type].push(fn);
    },
  };

  class FakeDataTransfer {
    constructor() {
      this._files = [];
      this.items = { add: (f) => this._files.push(f) };
    }
    get files() {
      return this._files;
    }
  }
  function FakeHTMLInputElement() {}

  const chrome = {
    runtime: {
      sendMessage: async (msg) => {
        panelMessages.push(msg);
      },
      onMessage: {
        addListener(fn) {
          onRuntimeMsg = fn;
        },
      },
    },
  };

  const ctx = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    chrome,
    DataTransfer: FakeDataTransfer,
    HTMLInputElement: FakeHTMLInputElement,
    File,
    Event,
    atob,
    Uint8Array,
    Set,
    Array,
    Promise,
    setTimeout: fastTimers
      ? (fn) => {
          Promise.resolve().then(fn);
          return 1;
        }
      : setTimeout,
    clearTimeout: fastTimers ? () => {} : clearTimeout,
  });
  getCompiledScript('content-bridge.js').runInContext(ctx);

  function sendRuntimeMessage(msg) {
    return new Promise((resolve) => {
      const isAsync = onRuntimeMsg(msg, {}, resolve);
      if (!isAsync) resolve(undefined);
    });
  }

  return {
    FakeEl,
    allElements,
    window: mockWindow,
    document: mockDocument,
    storage,
    panelMessages,
    sendRuntimeMessage,
    dispatchWindowMessage: (data, sourceWin = mockWindow) => {
      for (const fn of winListeners.message || []) fn({ source: sourceWin, data });
    },
    dispatchInputIntercepted: () => {
      for (const fn of docListeners.__ig_story_input_intercepted__ || []) fn();
    },
  };
}
