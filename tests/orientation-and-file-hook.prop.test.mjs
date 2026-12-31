import test from 'node:test';
import assert from 'node:assert/strict';
import { arbBool, arbElement, arbInt, arbRecord, forAll, forAllAsync } from './lib/pbt.mjs';
import { createBridgeHarness, createSpoofHarness } from './lib/harnesses.mjs';

// Bug 3 (v1.0.1 / v2.0.0): Orientation spoofing bypasses rotate-device check AND leaves normal desktop tabs untouched
test('Bug 3 (v1.0.1/v2.0.0): active mobile profile always reports portrait orientation across any viewport', () => {
  const arbViewport = arbRecord({
    width: arbInt(320, 3840),
    height: arbInt(400, 2160),
    profile: arbElement(['android', 'ios']),
    viaSession: arbBool(),
  });

  forAll(
    arbViewport,
    ({ width, height, profile, viaSession }) => {
      const h = createSpoofHarness({
        hash: viaSession ? '' : `#__ig_mobile_story__:${profile}`,
        storedProfile: viaSession ? profile : null,
        innerWidth: width,
        innerHeight: height,
        outerWidth: width,
        outerHeight: height + 60,
      });

      assert.equal(h.document.documentElement.dataset.igStoryMobileActive, profile);
      assert.equal(h.storage.get('__ig_story_mobile_profile__'), profile);
      assert.equal(h.window.location.hash, '', 'activation hash must be cleaned from URL');

      // Orientation & screen portrait invariants
      assert.equal(h.window.orientation, 0);
      assert.equal(h.window.screen.orientation.type, 'portrait-primary');
      assert.equal(h.window.screen.orientation.angle, 0);
      assert.ok(h.window.screen.width < h.window.screen.height);
      assert.ok(
        h.window.innerWidth < h.window.innerHeight,
        `spoofed innerWidth (${h.window.innerWidth}) must be < innerHeight (${h.window.innerHeight})`
      );
      assert.ok(
        h.window.outerWidth < h.window.outerHeight,
        `spoofed outerWidth (${h.window.outerWidth}) must be < outerHeight (${h.window.outerHeight})`
      );
      assert.ok(h.window.visualViewport.width < h.window.visualViewport.height);

      // matchMedia invariants
      assert.equal(h.window.matchMedia('(orientation: portrait)').matches, true);
      assert.equal(h.window.matchMedia('screen and (orientation: portrait)').matches, true);
      assert.equal(h.window.matchMedia('not (orientation: portrait)').matches, false);
      assert.equal(h.window.matchMedia('(orientation: landscape)').matches, false);
      assert.equal(h.window.matchMedia('(pointer: coarse)').matches, true);
      assert.equal(h.window.matchMedia('(hover: none)').matches, true);

      // Navigator mobile invariants
      assert.ok(h.window.navigator.maxTouchPoints >= 1);
      if (profile === 'ios') {
        assert.match(h.window.navigator.userAgent, /iPhone/);
        assert.equal(h.window.navigator.platform, 'iPhone');
      } else {
        assert.match(h.window.navigator.userAgent, /Android/);
        assert.equal(h.window.navigator.userAgentData.mobile, true);
      }
    },
    { runs: 50 }
  );
});

test('Bug 3b (v2.0.0): normal desktop tabs without mobile flag are completely untouched', () => {
  const arbDesktop = arbRecord({
    width: arbInt(800, 2560),
    height: arbInt(600, 1440),
  });

  forAll(
    arbDesktop,
    ({ width, height }) => {
      const h = createSpoofHarness({
        hash: '',
        storedProfile: null,
        innerWidth: width,
        innerHeight: height,
        outerWidth: width,
        outerHeight: height,
      });

      assert.equal(h.document.documentElement.dataset.igStoryMobileActive, undefined);
      assert.equal(h.window.innerWidth, width);
      assert.equal(h.window.navigator.platform, 'MacIntel');
      assert.equal(h.window.screen.orientation.type, 'landscape-primary');
    },
    { runs: 30 }
  );
});

// Bug 4 (v2.2.0): One-shot file dialog guard & HTMLInputElement.prototype.click interception
test('Bug 4 (v2.2.0): file input click guard blocks feed pickers and intercepts armed Story input once', () => {
  const arbInputCase = arbRecord({
    inputType: arbElement(['file', 'text', 'checkbox', 'button', 'submit', 'email']),
    connected: arbBool(),
    mode: arbElement(['block', 'arm', 'idle']),
  });

  const h = createSpoofHarness();

  forAll(
    arbInputCase,
    ({ inputType, connected, mode }) => {
      h.nativeClicks.length = 0;
      h.dispatchedEvents.length = 0;
      h.bodyChildren.length = 0;
      h.document.documentElement.dataset.igStoryBlockFileDialog = mode === 'block' ? '1' : '0';
      h.document.documentElement.dataset.igStoryFileArmed = mode === 'arm' ? '1' : '0';

      const input = h.createInput(inputType, connected);

      input.click();

      if (inputType !== 'file' || mode === 'idle') {
        assert.equal(h.nativeClicks.length, 1, 'non-file or idle clicks must pass through');
        assert.equal(h.dispatchedEvents.length, 0);
      } else if (mode === 'block') {
        assert.equal(h.nativeClicks.length, 0, 'blocked file dialog must not open natively');
        assert.equal(h.document.documentElement.dataset.igStoryBlockFileDialog, '0');
        // Second click must pass through (one-shot)
        input.click();
        assert.equal(h.nativeClicks.length, 1);
      } else if (mode === 'arm') {
        assert.equal(h.nativeClicks.length, 0, 'armed file click must be intercepted');
        assert.equal(h.document.documentElement.dataset.igStoryFileArmed, '0');
        assert.equal(input.getAttribute('data-ig-story-target'), '1');
        assert.equal(h.dispatchedEvents.length, 1);
        assert.equal(h.dispatchedEvents[0].type, '__ig_story_input_intercepted__');
        if (!connected) {
          assert.equal(h.bodyChildren.length, 1, 'detached input must be attached to body');
          assert.equal(input.getAttribute('data-ig-story-temp-attached'), '1');
        }
        // Second click after consumption must pass through natively
        input.click();
        assert.equal(h.nativeClicks.length, 1);
      }
    },
    { runs: 60 }
  );
});

// Bug 5 (v2.2.0 / v2.3.0): 2nd+ Story upload finds top '+' left of heart icon -> newly appeared '스토리/Story' menu item
test('Bug 5 (v2.2.0/v2.3.0): 2nd+ story flow clicks top + -> Story menu item and never existing story viewer', async () => {
  const arbHeaderLayout = arbRecord({
    heartLabel: arbElement(['알림', 'Notifications']),
    useSvgTitle: arbBool(),
    storyMenuText: arbElement(['스토리', 'Story', '새 스토리']),
    heartLeft: arbInt(320, 390),
    topY: arbInt(8, 52),
  });

  // Minimal 1x1 JPEG-like base64 payload
  const sampleDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

  await forAllAsync(
    arbHeaderLayout,
    async ({ heartLabel, useSvgTitle, storyMenuText, heartLeft, topY }) => {
      let clickedPlus = false;
      let clickedStoryItem = false;
      let clickedExistingStory = false;

      const elements = [
        // Existing story tray button ("<masked>님의 스토리, 읽음") — MUST NOT be clicked!
        {
          tag: 'button',
          attrs: { 'aria-label': 'someone님의 스토리, 읽음' },
          text: '내 스토리',
          rect: { top: 110, left: 16, right: 86, bottom: 180, width: 70, height: 70 },
        },
        // Top-header '+' icon to the left of Notifications heart (no aria-label — fallback geometry!)
        {
          tag: 'div',
          attrs: { role: 'button', tabindex: '0', 'data-test-plus': '1' },
          rect: {
            top: topY,
            left: heartLeft - 48,
            right: heartLeft - 12,
            bottom: topY + 36,
            width: 36,
            height: 36,
          },
          children: [{ tag: 'svg', rect: { top: topY, left: heartLeft - 48, right: heartLeft - 12, bottom: topY + 36, width: 24, height: 24 } }],
        },
        // Top-header Notifications heart icon (either [aria-label] or <svg><title>)
        {
          tag: 'a',
          attrs: useSvgTitle ? { href: '/notifications/' } : { href: '/notifications/', 'aria-label': heartLabel },
          rect: { top: topY, left: heartLeft, right: heartLeft + 36, bottom: topY + 36, width: 36, height: 36 },
          children: useSvgTitle
            ? [
                {
                  tag: 'svg',
                  rect: { top: topY, left: heartLeft, right: heartLeft + 36, bottom: topY + 36, width: 24, height: 24 },
                  children: [{ tag: 'title', text: heartLabel }],
                },
              ]
            : [],
        },
      ];

      let h;
      h = createBridgeHarness({
        pathname: '/',
        elements,
        fastTimers: true,
        onClickNode(node, rootList) {
          if (node.getAttribute('aria-label')?.includes('읽음')) {
            clickedExistingStory = true;
            return;
          }
          if (node.getAttribute('data-test-plus') === '1') {
            clickedPlus = true;
            // Verify accidental Feed file dialog guard is ON when '+' is clicked
            assert.equal(h.document.documentElement.dataset.igStoryBlockFileDialog, '1');
            // Dynamically appear the Create dropdown menu with '게시물' and '스토리'
            const menu = new h.FakeEl({
              tag: 'div',
              attrs: { role: 'menu' },
              rect: { top: 60, left: 260, right: 410, bottom: 160, width: 150, height: 100 },
              children: [
                new h.FakeEl({
                  tag: 'div',
                  attrs: { role: 'menuitem', tabindex: '0' },
                  text: '게시물',
                  rect: { top: 65, left: 265, right: 405, bottom: 105, width: 140, height: 40 },
                }),
                new h.FakeEl({
                  tag: 'div',
                  attrs: { role: 'menuitem', tabindex: '0', 'data-test-story-item': '1' },
                  text: storyMenuText,
                  rect: { top: 110, left: 265, right: 405, bottom: 150, width: 140, height: 40 },
                }),
              ],
            });
            rootList.push(menu);
            return;
          }
          if (node.getAttribute('data-test-story-item') === '1') {
            clickedStoryItem = true;
            // Simulate spoof-main.js intercepting the hidden file input click
            assert.equal(h.document.documentElement.dataset.igStoryFileArmed, '1');
            const targetInput = new h.FakeEl({
              tag: 'input',
              type: 'file',
              attrs: { 'data-ig-story-target': '1' },
            });
            rootList.push(targetInput);
            h.dispatchInputIntercepted();
          }
        },
      });

      const res = await h.sendRuntimeMessage({
        type: 'IG_INJECT_FILE',
        name: 'photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: sampleDataUrl,
        retried: false,
        resized: true,
      });

      assert.equal(clickedExistingStory, false, 'must never click existing story viewer');
      assert.equal(clickedPlus, true, 'must find and click top + button');
      assert.equal(clickedStoryItem, true, 'must click newly appeared Story menu item');
      assert.equal(res.ok, true);
      assert.equal(res.status, 'attached');
      assert.ok(h.panelMessages.some((m) => m.type === 'IG_INJECT_EVENT' && m.status === 'attached'));
    },
    { runs: 50 }
  );
});

// Zero-network-hook invariant: extension never patches fetch/XHR or accesses document.cookie
test('Security invariant: spoof-main.js leaves fetch/XHR untouched and never reads cookies', () => {
  forAll(
    arbElement(['android', 'ios']),
    (profile) => {
      const h = createSpoofHarness({ hash: `#__ig_mobile_story__:${profile}` });
      assert.equal(h.window.fetch, h.origFetch, 'window.fetch must not be monkey-patched');
      assert.equal(h.XMLHttpRequest.prototype.open, h.origXhrOpen, 'XHR.open must not be patched');
      assert.equal(h.XMLHttpRequest.prototype.send, h.origXhrSend, 'XHR.send must not be patched');
      assert.equal(h.cookieReads, 0, 'document.cookie must never be accessed');
    },
    { runs: 20 }
  );
});
