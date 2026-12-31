import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arbArray,
  arbBool,
  arbElement,
  arbInt,
  arbMediaPk,
  arbRecord,
  arbString,
  arbUnicodeCaption,
  forAll,
  forAllAsync,
} from './lib/pbt.mjs';
import { createBridgeHarness, createSpoofHarness } from './lib/harnesses.mjs';

async function flushMicrotasks(turns = 12) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

async function waitUntil(pred, maxTurns = 80) {
  for (let i = 0; i < maxTurns; i += 1) {
    if (pred()) return true;
    await Promise.resolve();
  }
  return pred();
}

// Bug 7 (v2.5.0): Cross-world postMessage security + sessionStorage persistence across dataset wipe
test('Bug 7 (v2.5.0): caption persists in sessionStorage across dataset wipe and rejects untrusted postMessages', async () => {
  const arbCapCase = arbRecord({
    caption: arbUnicodeCaption({ min: 1, max: 50 }),
    leadingSpaces: arbElement(['', ' ', '  ']),
    trailingSpaces: arbElement(['', ' ', '\n']),
  });

  const bridge = createBridgeHarness({ fastTimers: true });

  await forAllAsync(
    arbCapCase,
    async ({ caption, leadingSpaces, trailingSpaces }) => {
      bridge.panelMessages.length = 0;
      const raw = leadingSpaces + caption + trailingSpaces;
      const expected = raw.trim();

      const res = await bridge.sendRuntimeMessage({ type: 'IG_SET_CAPTION', caption: raw });
      assert.equal(res.ok, true);
      assert.equal(res.caption, expected);
      assert.equal(bridge.document.documentElement.dataset.igStoryCaption, expected);
      assert.equal(bridge.storage.get('__ig_story_pending_caption__'), expected);

      // Simulate full-page navigation wiping dataset.igStoryCaption while sessionStorage survives
      delete bridge.document.documentElement.dataset.igStoryCaption;
      const ping = await bridge.sendRuntimeMessage({ type: 'IG_PING' });
      assert.equal(ping.pendingCaption, expected, 'IG_PING must recover caption from sessionStorage');

      // Foreign postMessage source or untagged message must be ignored by content-bridge
      bridge.dispatchWindowMessage(
        { __igStorySidePanel: true, type: 'IG_COMMENT_RESULT', stage: 'done', ok: true, caption: 'spoof' },
        { foreign: true }
      );
      bridge.dispatchWindowMessage({ type: 'IG_COMMENT_RESULT', stage: 'done', ok: true, caption: 'untagged' });
      assert.equal(bridge.panelMessages.length, 0, 'untrusted postMessages must be dropped');

      // Trusted postMessage from same window with tag must be forwarded and clear stored caption
      bridge.dispatchWindowMessage({
        __igStorySidePanel: true,
        type: 'IG_COMMENT_RESULT',
        stage: 'done',
        ok: true,
        status: 200,
        via: 'graphql:PolarisPostCommentInputRevampedMutation',
        caption: expected,
      });
      assert.equal(bridge.panelMessages.length, 1);
      assert.equal(bridge.panelMessages[0].caption, expected);
      assert.equal(bridge.storage.has('__ig_story_pending_caption__'), false);
    },
    { runs: 50 }
  );
});

// Bug 8 (v2.5.0): Caption injection across arbitrary captions, all encodings, Comet signed_body, & content-length removal
test('Bug 8 (v2.5.0): caption injects cleanly into form/JSON/Blob/Uint8Array/FormData/Request and updates Comet signed_body', async () => {
  const arbPayload = arbRecord({
    caption: arbUnicodeCaption({ min: 1, max: 45 }),
    encoding: arbElement(['form', 'json', 'urlsearchparams', 'formdata', 'blob', 'uint8array', 'request']),
    withSignedBody: arbBool(),
    uploadId: arbMediaPk(),
  });

  // Reuse one VM context across all encoding/caption combinations while clearing dataset/storage each run
  // (exercises sessionStorage recovery on every iteration without re-creating 60 V8 contexts).
  const h = createSpoofHarness({ fastTimers: true });

  await forAllAsync(
    arbPayload,
    async ({ caption, encoding, withSignedBody, uploadId }) => {
      const expected = caption.trim();
      h.fetchCalls.length = 0;
      delete h.document.documentElement.dataset.igStoryCaption;
      h.storage.set('__ig_story_pending_caption__', caption);

      const baseObj = { source_type: 'library', configure_mode: '1', upload_id: uploadId, caption: '' };
      const signedBodyVal = 'SIGNATURE.' + JSON.stringify(baseObj);
      const url = 'https://www.instagram.com/api/v1/media/configure_to_story/';

      let init = {
        method: 'POST',
        headers: { 'content-length': '9999', 'x-ig-app-id': '936619743392459' },
      };

      if (encoding === 'form') {
        const p = new URLSearchParams(baseObj);
        if (withSignedBody) p.set('signed_body', signedBodyVal);
        init.body = p.toString();
        await h.window.fetch(url, init);
      } else if (encoding === 'json') {
        const obj = withSignedBody ? { ...baseObj, signed_body: signedBodyVal } : baseObj;
        init.body = JSON.stringify(obj);
        await h.window.fetch(url, init);
      } else if (encoding === 'urlsearchparams') {
        const p = new URLSearchParams(baseObj);
        if (withSignedBody) p.set('signed_body', signedBodyVal);
        init.body = p;
        await h.window.fetch(url, init);
      } else if (encoding === 'formdata') {
        const fd = new FormData();
        for (const [k, v] of Object.entries(baseObj)) fd.set(k, v);
        if (withSignedBody) fd.set('signed_body', signedBodyVal);
        init.body = fd;
        await h.window.fetch(url, init);
      } else if (encoding === 'blob') {
        const p = new URLSearchParams(baseObj);
        if (withSignedBody) p.set('signed_body', signedBodyVal);
        init.body = new Blob([p.toString()], { type: 'application/x-www-form-urlencoded' });
        await h.window.fetch(url, init);
      } else if (encoding === 'uint8array') {
        const p = new URLSearchParams(baseObj);
        if (withSignedBody) p.set('signed_body', signedBodyVal);
        init.body = new TextEncoder().encode(p.toString());
        await h.window.fetch(url, init);
      } else if (encoding === 'request') {
        const p = new URLSearchParams(baseObj);
        if (withSignedBody) p.set('signed_body', signedBodyVal);
        const req = new Request(url, {
          method: 'POST',
          headers: { 'content-length': '9999' },
          body: p.toString(),
        });
        await h.window.fetch(req);
      }

      const call = h.fetchCalls.find((c) => c.url.includes('configure_to_story'));
      assert.ok(call, 'configure_to_story must be sent');
      assert.equal(call.headers.has('content-length'), false, 'stale content-length must be stripped');

      // Verify body contents preserve upload_id and inject exact caption (+ signed_body)
      if (encoding === 'json') {
        const parsed = JSON.parse(call.body);
        assert.equal(parsed.caption, expected);
        assert.equal(parsed.upload_id, uploadId);
        if (withSignedBody) {
          assert.ok(parsed.signed_body.startsWith('SIGNATURE.'));
          const inner = JSON.parse(parsed.signed_body.slice('SIGNATURE.'.length));
          assert.equal(inner.caption, expected);
          assert.equal(inner.upload_id, uploadId);
        }
      } else if (encoding === 'formdata') {
        assert.equal(call.body.get('caption'), expected);
        assert.equal(call.body.get('upload_id'), uploadId);
        if (withSignedBody) {
          const sb = call.body.get('signed_body');
          assert.ok(sb.startsWith('SIGNATURE.'));
          assert.equal(JSON.parse(sb.slice('SIGNATURE.'.length)).caption, expected);
        }
      } else {
        let str;
        if (typeof call.body === 'string') str = call.body;
        else if (call.body instanceof URLSearchParams) str = call.body.toString();
        else if (call.body instanceof Blob) str = await call.body.text();
        else str = new TextDecoder().decode(call.body);

        const params = new URLSearchParams(str);
        assert.equal(params.get('caption'), expected);
        assert.equal(params.get('upload_id'), uploadId);
        if (withSignedBody) {
          const sb = params.get('signed_body');
          assert.ok(sb.startsWith('SIGNATURE.'));
          const inner = JSON.parse(sb.slice('SIGNATURE.'.length));
          assert.equal(inner.caption, expected);
          assert.equal(inner.upload_id, uploadId);
        }
      }
    },
    { runs: 60 }
  );
});

// Bug 9 (v2.6.0): media.pk extraction across all Comet/plain/nested/reels_media shapes + no double-commenting
test('Bug 9 (v2.6.0): media.pk extraction works across all response envelopes, respects 180s freshness, and never double-comments', async () => {
  const arbResponseShape = arbRecord({
    pk: arbMediaPk(),
    uid: arbInt(100000, 9999999),
    shape: arbElement([
      'plain_media_pk',
      'comet_payload_id_with_uid',
      'comet_medias_dict',
      'nested_body_string',
      'reels_media_fallback_fresh',
      'reels_media_fallback_stale',
    ]),
    caption: arbUnicodeCaption({ min: 1, max: 30 }),
  });

  await forAllAsync(
    arbResponseShape,
    async ({ pk, uid, shape, caption }) => {
      let responseText = '{"status":"ok"}';
      if (shape === 'plain_media_pk') {
        responseText = JSON.stringify({ media: { pk } });
      } else if (shape === 'comet_payload_id_with_uid') {
        responseText = `for (;;);${JSON.stringify({ __ar: 1, payload: { media: { id: `${pk}_${uid}` } } })}`;
      } else if (shape === 'comet_medias_dict') {
        responseText = `for (;;);${JSON.stringify({ __ar: 1, payload: { medias: [{ media_dict: { pk } }] } })}`;
      } else if (shape === 'nested_body_string') {
        responseText = JSON.stringify({ body: JSON.stringify({ media: { id: `${pk}_${uid}` } }) });
      } else {
        responseText = `for (;;);${JSON.stringify({ __ar: 1, payload: { status: 'ok' } })}`;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const commentPosts = [];

      const h = createSpoofHarness({
        dataset: { igStoryCaption: caption },
        requireMap: {
          PolarisPostCommentInputRevampedMutation_instagramRelayOperation: '12345678901234567',
          DTSGInitialData: { token: 'secret_dtsg_val' },
          LSD: { token: 'secret_lsd_val' },
        },
        fastTimers: true,
        xhrHandler: () => ({ status: 200, responseText }),
        fetchImpl: async (call) => {
          if (call.url.includes('/feed/reels_media/')) {
            const ageSec = shape === 'reels_media_fallback_stale' ? 600 : 3;
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  reels_media: [
                    {
                      items: [
                        { pk: '111111111111111', taken_at: nowSec - 900 },
                        { pk, taken_at: nowSec - ageSec },
                      ],
                    },
                  ],
                }),
            };
          }
          if (call.url.includes('/api/graphql')) {
            const params = new URLSearchParams(call.body);
            const vars = JSON.parse(params.get('variables'));
            commentPosts.push(vars.data);
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({ data: { xig_comment_create: { comment: { pk: '999888777666' } } } }),
            };
          }
          return { ok: false, status: 404, text: async () => '{}' };
        },
      });

      const xhr = new h.XMLHttpRequest();
      xhr.open('POST', 'https://www.instagram.com/api/v1/media/configure_to_story/');
      xhr.send('upload_id=1&caption=');

      await waitUntil(() => h.postedMessages.some((m) => m.stage === 'done' || m.stage === 'failed'));

      if (shape === 'reels_media_fallback_stale') {
        assert.equal(commentPosts.length, 0, 'stale story (>180s) must never be commented on');
        assert.ok(h.postedMessages.some((m) => m.stage === 'failed'));
      } else {
        assert.equal(commentPosts.length, 1, 'must post exactly one comment');
        assert.equal(commentPosts[0].media_id, pk, 'must strip _uid and use numeric mediaPk');
        assert.equal(commentPosts[0].comment_text, caption.trim());

        // Triggering configure_to_story again with the SAME mediaPk must NOT double-comment
        h.document.documentElement.dataset.igStoryCaption = caption;
        const xhr2 = new h.XMLHttpRequest();
        xhr2.open('POST', 'https://www.instagram.com/api/v1/media/configure_to_story/');
        xhr2.send('upload_id=1&caption=');
        await flushMicrotasks(24);
        assert.equal(commentPosts.length, 1, 'must never double-comment the same mediaPk');
      }
    },
    { runs: 60 }
  );
});

// Bug 10 (v2.6.0 / v2.7.0): Live GraphQL doc_id bundle discovery, fallback to i.instagram.com, & zero credential leaks
test('Bug 10 (v2.6.0/v2.7.0): bundle doc_id discovery skips Delete/Like mutations, falls back cleanly, and leaks zero secrets', async () => {
  const arbBundleCase = arbRecord({
    pk: arbMediaPk(),
    docId: arbMediaPk(),
    deleteDocId: arbMediaPk(),
    storyCommentDocId: arbMediaPk(),
    hasStoryCommentMutation: arbBool(),
    graphqlSucceeds: arbBool(),
    caption: arbUnicodeCaption({ min: 1, max: 35 }),
  });

  await forAllAsync(
    arbBundleCase,
    async ({
      pk,
      docId,
      deleteDocId,
      storyCommentDocId,
      hasStoryCommentMutation,
      graphqlSucceeds,
      caption,
    }) => {
      const secretCsrf = 'SECRET_CSRF_DO_NOT_LEAK';
      const secretDtsg = 'SECRET_DTSG_DO_NOT_LEAK';
      const secretLsd = 'SECRET_LSD_DO_NOT_LEAK';

      let bundleJs =
        `__d("PolarisCommentActionsDeleteMutation_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="${deleteDocId}"}),null);` +
        `__d("PolarisCommentActionsLikeMutation_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="${deleteDocId}"}),null);` +
        `__d("PolarisPostCommentInputRevampedMutation_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="${docId}"}),null);`;
      if (hasStoryCommentMutation) {
        bundleJs += `__d("PolarisStoryCommentCreateMutation_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="${storyCommentDocId}"}),null);`;
      }

      const calledGraphql = [];
      const calledMobileRest = [];

      const h = createSpoofHarness({
        dataset: { igStoryCaption: caption },
        cookie: `csrftoken=${secretCsrf}; ds_user_id=987654321`,
        externalScripts: ['https://static.cdninstagram.com/rsrc.php/v3/comment-bundle.js'],
        inlineScripts: [`["DTSGInitialData",[],{"token":"${secretDtsg}"}],["LSD",[],{"token":"${secretLsd}"}]`],
        fastTimers: true,
        xhrHandler: () => ({ status: 200, responseText: JSON.stringify({ media: { pk } }) }),
        fetchImpl: async (call) => {
          if (call.url.includes('comment-bundle.js')) {
            return { ok: true, status: 200, text: async () => bundleJs };
          }
          if (call.url.includes('/api/graphql')) {
            const p = new URLSearchParams(call.body);
            calledGraphql.push({ docId: p.get('doc_id'), name: p.get('fb_api_req_friendly_name') });
            if (graphqlSucceeds) {
              return {
                ok: true,
                status: 200,
                text: async () =>
                  JSON.stringify({ data: { xig_comment_create: { comment: { pk: '77777777777' } } } }),
              };
            }
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ errors: [{ message: 'Comments disabled' }] }),
            };
          }
          if (call.url.includes('i.instagram.com/api/v1/media/')) {
            calledMobileRest.push({ url: call.url, csrf: call.headers.get('x-csrftoken') });
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ status: 'ok', comment: { pk: '88888888888' } }),
            };
          }
          return { ok: false, status: 404, text: async () => '{}' };
        },
      });

      const xhr = new h.XMLHttpRequest();
      xhr.open('POST', 'https://www.instagram.com/api/v1/media/configure_to_story/');
      xhr.send('upload_id=1&caption=');
      await flushMicrotasks(20);

      assert.equal(calledGraphql.length, 1, 'GraphQL must be attempted first');
      assert.notEqual(calledGraphql[0].docId, deleteDocId, 'must never pick Delete/Like mutation');
      if (hasStoryCommentMutation) {
        assert.equal(calledGraphql[0].docId, storyCommentDocId, 'must prefer Story comment mutation');
      } else {
        assert.equal(calledGraphql[0].docId, docId);
      }

      if (graphqlSucceeds) {
        assert.equal(calledMobileRest.length, 0, 'must NOT call fallback when GraphQL succeeds (no double-comment)');
      } else {
        assert.equal(calledMobileRest.length, 1, 'must fall back to i.instagram.com when GraphQL fails');
        assert.equal(calledMobileRest[0].csrf, secretCsrf);
      }

      // Security invariant: zero secrets leaked in any bridge message
      const serialized = JSON.stringify(h.postedMessages);
      assert.equal(serialized.includes(secretCsrf), false, 'csrftoken leaked to bridge!');
      assert.equal(serialized.includes(secretDtsg), false, 'fb_dtsg leaked to bridge!');
      assert.equal(serialized.includes(secretLsd), false, 'lsd leaked to bridge!');
    },
    { runs: 35 }
  );
});

// Bug 11 (v2.6.0): No noisy false-alarm IG_CAPTION_DIAG timer on rupload_igphoto
test('Bug 11 (v2.6.0): rupload_igphoto never fires a premature IG_CAPTION_DIAG error message', async () => {
  await forAllAsync(
    arbRecord({
      uploadId: arbMediaPk(),
      caption: arbUnicodeCaption({ min: 1, max: 20 }),
    }),
    async ({ uploadId, caption }) => {
      const h = createSpoofHarness({
        dataset: { igStoryCaption: caption },
        fastTimers: true,
      });

      await h.window.fetch(`https://i.instagram.com/rupload_igphoto/fb_uploader_${uploadId}`, {
        method: 'POST',
        body: new Uint8Array([1, 2, 3]),
      });
      await flushMicrotasks(10);

      assert.equal(
        h.postedMessages.some((m) => m.type === 'IG_CAPTION_DIAG'),
        false,
        'must not emit noisy IG_CAPTION_DIAG on photo upload'
      );
      assert.equal(h.document.documentElement.dataset.igStoryCaption, caption);
    },
    { runs: 30 }
  );
});
