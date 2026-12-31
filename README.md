# IG Story Side Panel

Upload Instagram Stories from a desktop browser using your existing authenticated session — no credentials collected, no iframe embedding, no network interception, no rotation lock.

## Architecture

| File | World / Role | Responsibility |
|---|---|---|
| `manifest.json` | MV3 config | Permissions (`sidePanel`, `declarativeNetRequestWithHostAccess`, `storage`, `scripting`) and `instagram.com` content scripts. |
| `background.js` | Service Worker (ESM) | Scopes per-tab mobile UA + strips `sec-ch-ua*` via DNR; creates/reuses the `430×880` portrait companion `popup` window. |
| `spoof-main.js` | `MAIN` (`document_start`) | Activates only on flagged mobile tabs; spoofs portrait mobile environment (`navigator`, `screen`, `orientation`, `matchMedia`) and one-shot intercepts `input[type=file].click()`. |
| `content-bridge.js` | `ISOLATED` (`document_idle`) | Locates Story triggers (`+ → 스토리`) and attaches the selected `File` via `DataTransfer`. |
| `sidepanel.html` / `.css` / `.js` | Side Panel UI | Minimal Story photo uploader (click, drag, or `⌘V`/`Ctrl+V` paste; `⌘Enter`/`Ctrl+Enter` attach). |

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
npm test            # run all property tests
npm run test:bench  # sorted per-test timing breakdown
```
