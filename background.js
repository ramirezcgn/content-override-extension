let MAPPINGS = [];
let URL_PATTERNS = [];

const log = (...args) => console.log("[content-override]", ...args);

// Converts a glob pattern (with *) to regex. Each * becomes a capture group.
function globToRegex(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  let i = 0;
  return (
    "^" +
    escaped.replace(/\*/g, () => {
      i++;
      return "(.*)";
    }) +
    "$"
  );
}

// Extracts a literal prefix from a regex to use as a glob in Fetch.enable.
function regexToUrlPattern(fromRegex) {
  const m = fromRegex.match(/^((?:[^\\()\[\]?+*{|]|\\.)*)/);
  const prefix = (m?.[1] ?? "").replace(/\\(.)/g, "$1");
  return (prefix || "") + "*";
}

async function loadMappings() {
  const { mappings = [] } = await chrome.storage.sync.get("mappings");
  MAPPINGS = mappings
    .filter((m) => m.enabled)
    .map((m) => ({
      ...m,
      _regex: new RegExp(m.isRegex ? m.from : globToRegex(m.from)),
    }));
  URL_PATTERNS = MAPPINGS.map((m) => ({
    urlPattern: m.isRegex ? regexToUrlPattern(m.from) : m.from,
  }));
  log(
    "Mappings loaded:",
    MAPPINGS.map((m) => m.from + " → " + m.to),
  );
}

// Returns the local equivalent URL by replacing capture groups $1, $2…
function toLocal(url) {
  for (const m of MAPPINGS) {
    const match = url.match(m._regex);
    if (match) {
      let result = m.to;
      for (let i = 1; i < match.length; i++) {
        result = result.replaceAll(`$${i}`, match[i] ?? "");
      }
      return result;
    }
  }
  return null;
}

// Guesses content-type by file extension when the local server doesn't send one.
function guessType(url) {
  if (url.endsWith(".css")) return "text/css";
  if (url.endsWith(".js")) return "application/javascript";
  return "application/octet-stream";
}

// Encodes an ArrayBuffer to base64 (required by Fetch.fulfillRequest).
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const attached = new Set();

// Persists attached tab state in storage to survive service worker restarts.
async function saveAttached() {
  await chrome.storage.session.set({ attachedTabs: [...attached] });
}

async function loadAttached() {
  const { attachedTabs = [] } =
    await chrome.storage.session.get("attachedTabs");
  attachedTabs.forEach((id) => attached.add(id));
  // Restore badge for all active tabs.
  for (const tabId of attached) {
    setBadge(tabId, true);
  }
}

function setBadge(tabId, on) {
  chrome.action.setBadgeText({ tabId, text: on ? "ON" : "" });
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#0a7d28" });
}

// Attaches the debugger to the tab and enables network interception.
async function attach(tabId) {
  if (attached.has(tabId)) {
    log("already attached to tab", tabId);
    return;
  }
  await loadMappings();
  if (URL_PATTERNS.length === 0) {
    log("no mappings configured — add rules in the extension popup");
    return;
  }
  attached.add(tabId);
  await saveAttached();
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    log("debugger attached to tab", tabId);
    await chrome.debugger.sendCommand({ tabId }, "Fetch.enable", {
      patterns: URL_PATTERNS,
    });
    log("Fetch.enable active with patterns:", URL_PATTERNS);
    setBadge(tabId, true);
  } catch (err) {
    attached.delete(tabId);
    log("ERROR attaching to tab", tabId, err.message);
  }
}

// Detaches the debugger from the tab.
async function detach(tabId) {
  if (!attached.has(tabId)) return;
  attached.delete(tabId);
  await saveAttached();
  setBadge(tabId, false);
  try {
    await chrome.debugger.detach({ tabId });
    log("debugger detached from tab", tabId);
  } catch (err) {
    log("ERROR detaching from tab", tabId, err.message);
  }
}

// Every intercepted request matching the pattern goes through here.
chrome.debugger.onEvent.addListener(async (source, method, params) => {
  if (method !== "Fetch.requestPaused") return;

  const target = { tabId: source.tabId };
  const { requestId, request } = params;
  const local = toLocal(request.url);

  log(
    "request intercepted:",
    request.url,
    local ? `→ local: ${local}` : "(no mapping, passing through)",
  );

  if (!local) {
    chrome.debugger.sendCommand(target, "Fetch.continueRequest", { requestId });
    return;
  }

  try {
    const res = await fetch(local);
    log("fetch local:", local, "→ status", res.status);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = toBase64(await res.arrayBuffer());
    const contentType = res.headers.get("content-type") || guessType(local);

    await chrome.debugger.sendCommand(target, "Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: "content-type", value: contentType }],
      body,
    });
    log("✅ served from local:", request.url, "(", contentType, ")");
  } catch (err) {
    // Local fetch failed, fall back to original request.
    log("⚠️ local fetch failed, using original:", local, err.message);
    chrome.debugger.sendCommand(target, "Fetch.continueRequest", { requestId });
  }
});

// Messages from the popup.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.action === "getState") {
      sendResponse({ attached: attached.has(msg.tabId) });
    } else if (msg.action === "attach") {
      await attach(msg.tabId);
      chrome.tabs.reload(msg.tabId);
      sendResponse({ attached: attached.has(msg.tabId) });
    } else if (msg.action === "detach") {
      await detach(msg.tabId);
      chrome.tabs.reload(msg.tabId);
      sendResponse({ attached: false });
    } else if (msg.action === "reloadMappings") {
      await loadMappings();
      sendResponse({ ok: true });
    }
  })();
  return true; // keep channel open for async response
});

// Cleanup.
chrome.tabs.onRemoved.addListener((tabId) => {
  attached.delete(tabId);
  saveAttached();
});
chrome.debugger.onDetach.addListener((source) => {
  log("external debugger detach on tab", source.tabId);
  attached.delete(source.tabId);
  saveAttached();
});

// Chrome clears the badge on navigation — restore it if the tab is still active.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "complete" && attached.has(tabId)) {
    setBadge(tabId, true);
  }
});

// Reload mappings when changed from the popup.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.mappings) {
    loadMappings();
    log("Mappings updated");
  }
});

// Restore state on service worker startup.
loadAttached();
loadMappings();
log("service worker started");
