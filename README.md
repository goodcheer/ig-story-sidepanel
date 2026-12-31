# IG Story Side Panel

Upload Instagram Stories from a desktop browser using your existing authenticated session — no credentials collected, no iframe embedding, no rotation lock.

## Architecture

| File | World / Role | Responsibility |
|---|---|---|
| `manifest.json` | MV3 config | Permissions (`sidePanel`, `declarativeNetRequestWithHostAccess`, `storage`, `scripting`) and `instagram.com` content scripts. |
| `background.js` | Service Worker (ESM) | Scopes per-tab mobile UA + strips `sec-ch-ua*` via DNR; creates/reuses the `430×880` portrait companion `popup` window. |
| `spoof-main.js` | `MAIN` (`document_start`) | Activates only on flagged mobile tabs; spoofs portrait orientation, intercepts `input[type=file].click()` once, injects captions (including Comet `signed_body`), and posts follow-up Story comments via GraphQL / `i.instagram.com`. |
| `content-bridge.js` | `ISOLATED` (`document_idle`) | Persists captions across navigations (`dataset` + `sessionStorage`), locates Story triggers (`+ → 스토리`), attaches `File` via `DataTransfer`, and forwards trusted `window.postMessage` events. |
| `sidepanel.html` / `.css` / `.js` | Side Panel UI | Minimal Story composer (click, drag, or `⌘V`/`Ctrl+V` paste; optional live Canvas burn-in; `⌘Enter`/`Ctrl+Enter` attach). |

## Install & Update

```bash
git clone https://github.com/goodcheer/ig-story-sidepanel.git
# update
git pull
```

Load the folder in `chrome://extensions` or `whale://extensions` (**Developer mode → Load unpacked**).

## Tests

Zero-dependency property-based regression suite (`node:test`):

```bash
npm test            # run all property tests (~350 ms)
npm run test:bench  # sorted per-test timing breakdown
```
