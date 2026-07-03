# Content Override

A Chrome extension that **intercepts** network requests and serves the **response body** from a local server, keeping the original URL intact — no redirect, no CORS issues.

## How it works

Uses the `chrome.debugger` API (Chrome DevTools Protocol, `Fetch` domain) to:

1. Attach to any tab you activate it on.
2. Intercept requests matching your configured URL patterns.
3. Fetch the equivalent resource from your local server and return it as the response (`Fetch.fulfillRequest`).

The browser never sees a redirect — the URL stays the same, only the content changes. If the local server doesn't respond, the original request is passed through.

## Installation

1. Open `chrome://extensions/`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select this folder

## Usage

Click the extension icon to open the popup:

- **Enable / Disable** — toggles interception for the current tab (reloads the page)
- **Source URL** — URL prefix (glob mode) or full regex (regex mode) to match
- **Target URL** — replacement URL, supports `$1`, `$2`… capture groups
- **✓** — enable/disable individual rules
- **\*** / **.\*** — toggle between glob and regex mode per rule
- **Save** — persists rules and applies them immediately

### Glob mode (default)

No escaping needed. Use `*` as a wildcard — each `*` maps to `$1`, `$2`… in the target:

| Source URL | Target URL |
|------------|------------|
| `https://example.com/assets/*` | `http://localhost:3000/assets/$1` |

### Regex mode (`.*` button)

Full regex with capture groups. Useful for stripping AEM cache hashes:

| Source URL | Target URL |
|------------|------------|
| `https://example\.com(/assets/.*?)(?:\.lc-[0-9a-f]+-lc)?(\..*)` | `http://localhost:4502$1$2` |

## Note

While active, Chrome shows a yellow bar *"started debugging this browser"* on attached tabs. This is unavoidable — the `chrome.debugger` API is the only way in Manifest V3 to replace a network response body without a redirect.

Check the service worker console (`chrome://extensions/` → service worker) to see live override logs.
