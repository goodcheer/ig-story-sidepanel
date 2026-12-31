import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arbArray,
  arbElement,
  arbInt,
  arbRecord,
  forAll,
  forAllAsync,
} from './lib/pbt.mjs';
import { createBackgroundHarness, readRepoFile } from './lib/harnesses.mjs';

// Bug 1 (v1.0.1): ERR_BLOCKED_BY_RESPONSE from tabIds:[-1] & sec-ch-ua* 'set' headers
test('Bug 1 (v1.0.1): DNR session rules never use tabIds:-1 and always remove sec-ch-ua* headers', async () => {
  const arbTabEntries = arbArray(
    arbRecord({
      tabId: arbInt(-5, 500),
      profile: arbElement(['android', 'ios', 'unknown']),
    }),
    { min: 1, max: 10 }
  );

  await forAllAsync(
    arbTabEntries,
    async (entries) => {
      const h = createBackgroundHarness();
      for (const { tabId, profile } of entries) {
        if (tabId >= 0) {
          h.registerTab({ id: tabId, windowId: 1, url: 'https://www.instagram.com/' });
        }
        await h.sendMessage({ type: 'ENABLE_MOBILE_TAB', tabId, profile, reload: false });
      }

      const lastCall = h.dnrHistory[h.dnrHistory.length - 1];
      assert.ok(lastCall, 'updateSessionRules must be called');
      assert.deepEqual(lastCall.removeRuleIds, [101, 102]);

      for (const rule of lastCall.addRules) {
        assert.ok(Array.isArray(rule.condition.tabIds) && rule.condition.tabIds.length > 0);
        for (const id of rule.condition.tabIds) {
          assert.ok(Number.isInteger(id) && id >= 0, `tabId must be >= 0, got ${id}`);
        }
        assert.deepEqual(rule.condition.requestDomains, ['instagram.com']);

        const headers = rule.action.requestHeaders;
        const ua = headers.find((x) => x.header === 'user-agent');
        assert.ok(ua && ua.operation === 'set' && /Mobile/i.test(ua.value));

        const chHeaders = headers.filter((x) => x.header.startsWith('sec-ch-ua'));
        assert.ok(chHeaders.length >= 5, 'must strip client-hint headers');
        for (const ch of chHeaders) {
          assert.equal(ch.operation, 'remove', `${ch.header} must use remove, never set`);
        }
      }
    },
    { runs: 35 }
  );
});

// Bug 2 (v2.0.0): Instagram blocks iframe embedding ("페이지를 사용할 수 없습니다")
test('Bug 2 (v2.0.0): extension never embeds instagram.com in an iframe or strips frame headers', () => {
  const html = readRepoFile('sidepanel.html');
  const panelJs = readRepoFile('sidepanel.js');
  const bgJs = readRepoFile('background.js');
  const manifest = JSON.parse(readRepoFile('manifest.json'));

  assert.equal(/<iframe\b/i.test(html), false, 'sidepanel.html must not contain <iframe>');
  assert.equal(
    /createElement\(\s*['"]iframe['"]\s*\)/i.test(panelJs),
    false,
    'sidepanel.js must not create an iframe'
  );
  assert.equal(
    /x-frame-options|frame-ancestors/i.test(bgJs),
    false,
    'background.js must not strip X-Frame-Options/CSP for iframe embedding'
  );
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('declarativeNetRequestWithHostAccess'));
});

// Bug 6 (v2.3.1 / v2.4.0): Naver Whale floating Side Panel & min-width -> 430x880 companion popup
test('Bug 6 (v2.3.1/v2.4.0): companion window is always 430x880 portrait popup and reused without duplicates', async () => {
  const arbScenario = arbRecord({
    anchorLeft: arbInt(-1920, 3840),
    anchorTop: arbInt(-1080, 2160),
    profile1: arbElement(['android', 'ios', 'garbage']),
    profile2: arbElement(['android', 'ios']),
  });

  await forAllAsync(
    arbScenario,
    async ({ anchorLeft, anchorTop, profile1, profile2 }) => {
      const h = createBackgroundHarness({
        anchorWindow: { id: 77, left: anchorLeft, top: anchorTop, width: 1200, height: 900 },
      });

      const first = await h.sendMessage({
        type: 'ENSURE_COMPANION_WINDOW',
        profile: profile1,
        anchorWindowId: 77,
        focus: true,
      });

      assert.equal(first.ok, true);
      assert.equal(first.created, true);
      assert.equal(h.createdWindows.length, 1);

      const created = h.createdWindows[0];
      assert.equal(created.type, 'popup');
      assert.equal(created.width, 430, 'width must stay < 768px for mobile header');
      assert.equal(created.height, 880);
      assert.ok(created.width < created.height, 'companion window must be physically portrait');
      assert.ok(created.left >= 16, `left should clamp >= 16, got ${created.left}`);
      assert.ok(created.top >= 40, `top should clamp >= 40, got ${created.top}`);

      const expectedProfile1 = profile1 === 'ios' ? 'ios' : 'android';
      assert.equal(first.profile, expectedProfile1);
      assert.equal(
        h.updatedTabs[0]?.url,
        `https://www.instagram.com/#__ig_mobile_story__:${expectedProfile1}`
      );
      assert.ok(h.dnrHistory.length >= 1, 'DNR mobile UA rule must be applied before/on navigation');

      // Second call must reuse the existing companion window, never spawn a duplicate.
      const second = await h.sendMessage({
        type: 'ENSURE_COMPANION_WINDOW',
        profile: profile2,
        anchorWindowId: 77,
        focus: true,
      });

      assert.equal(second.ok, true);
      assert.equal(second.created, false);
      assert.equal(second.windowId, first.windowId);
      assert.equal(second.tabId, first.tabId);
      assert.equal(h.createdWindows.length, 1, 'must never spawn a second companion window');

      if (profile2 !== expectedProfile1) {
        assert.equal(h.reloadedTabs.length, 1, 'switching profile must reload companion tab');
      } else {
        assert.equal(h.reloadedTabs.length, 0, 'same profile must not needlessly reload');
      }
    },
    { runs: 40 }
  );
});

// Defense-in-depth: background control handlers reject messages from content scripts (sender.tab present)
test('Security invariant: background.js ignores all control commands sent from a content-script tab', async () => {
  const arbCommand = arbRecord({
    type: arbElement([
      'GET_STATUS',
      'ENSURE_COMPANION_WINDOW',
      'FOCUS_COMPANION_WINDOW',
      'CLOSE_COMPANION_WINDOW',
      'SET_DEFAULT_PROFILE',
      'ENABLE_MOBILE_TAB',
      'DISABLE_MOBILE_TAB',
    ]),
    tabId: arbInt(1, 999),
    profile: arbElement(['android', 'ios']),
  });

  await forAllAsync(
    arbCommand,
    async ({ type, tabId, profile }) => {
      const h = createBackgroundHarness();
      const res = await h.sendMessage(
        { type, tabId, profile },
        { tab: { id: tabId, url: 'https://www.instagram.com/' } }
      );
      assert.equal(res, undefined, `content-script sender must be rejected for ${type}`);
      assert.equal(h.createdWindows.length, 0);
      assert.equal(h.dnrHistory.length, 0);
    },
    { runs: 40 }
  );
});
