(() => {
  'use strict';

  const api = globalThis.browser ?? globalThis.chrome;

  const DEFAULT_SETTINGS = {
    enabled: true,
    blockTabs: true,
    blockOverlays: true,
    blockNetwork: true,
    blockMediaAds: true,
    singleTabMode: false,
    allowAuthPopups: true,
    theme: 'auto',
    whitelist: [],
    customSelectors: {},
    stats: {
      totalBlocked: 0,
      tabBlocked: 0,
      overlayBlocked: 0
    },
    recentLogs: []
  };

  const NETWORK_RULESET_ID = 'network_block';
  const SUBRESOURCE_TYPES = [
    'sub_frame',
    'stylesheet',
    'script',
    'image',
    'font',
    'object',
    'xmlhttprequest',
    'ping',
    'csp_report',
    'media',
    'websocket',
    'other'
  ];
  const WHITELIST_RULE_ID_BASE = 1;
  const ALLOW_ONCE_RULE_ID_BASE = 100000;
  let dnrSyncQueue = Promise.resolve();

  const AUTH_URL_RE = /^https:\/\/(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|github\.com\/login|auth0\.com|.*\.auth0\.com|checkout\.stripe\.com|www\.paypal\.com\/checkout|app\.sandbox\.paypal\.com|app\.midtrans\.com|checkout\.xendit\.co)/i;
  const AD_URL_RE = /(popads|popcash|propellerads|adsterra|exoclick|juicyads|onclickads|doubleclick\.net|googlesyndication|adnxs\.com|taboola|outbrain|mgid\.com|trafficjunky|hilltopads|monetag|\/afu\.php|clickadu)/i;

  const intentByTabId = new Map();
  const allowOnceByTabId = new Map();
  const handledNewTabIds = new Map();
  const tabBlockCounts = new Map();

  let writeQueue = Promise.resolve();

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        const res = api.storage.local.get(keys, (items) => resolve(items || {}));
        if (res && typeof res.then === 'function') {
          res.then((items) => resolve(items || {})).catch(() => resolve({}));
        }
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(data) {
    return new Promise((resolve) => {
      try {
        const res = api.storage.local.set(data, () => resolve());
        if (res && typeof res.then === 'function') {
          res.then(() => resolve()).catch(() => resolve());
        }
      } catch {
        resolve();
      }
    });
  }

  function enqueueStorageUpdate(updater) {
    writeQueue = writeQueue.then(async () => {
      const current = await storageGet(DEFAULT_SETTINGS);
      const merged = {
        ...DEFAULT_SETTINGS,
        ...current,
        stats: { ...DEFAULT_SETTINGS.stats, ...(current.stats || {}) },
        recentLogs: Array.isArray(current.recentLogs) ? current.recentLogs : [],
        whitelist: Array.isArray(current.whitelist) ? current.whitelist : [],
        customSelectors: current.customSelectors && typeof current.customSelectors === 'object' ? current.customSelectors : {}
      };
      const next = updater(merged);
      if (next) {
        await storageSet(next);
      }
    }).catch(() => {});
    return writeQueue;
  }

  function getHostname(rawUrl) {
    if (!rawUrl) return '';
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function isWhitelistedHost(host, list) {
    if (!host || !Array.isArray(list)) return false;
    return list.some((entry) => {
      const clean = String(entry || '').trim().toLowerCase();
      if (!clean) return false;
      return host === clean || host.endsWith(`.${clean}`);
    });
  }

  function updateBadge(tabId) {
    if (!api.action?.setBadgeText || typeof tabId !== 'number' || tabId < 0) return;
    const count = tabBlockCounts.get(tabId) || 0;
    const text = count > 99 ? '99+' : (count > 0 ? String(count) : '');
    try {
      const p1 = api.action.setBadgeText({ tabId, text });
      if (p1 && typeof p1.catch === 'function') p1.catch(() => {});
      if (count > 0 && api.action.setBadgeBackgroundColor) {
        const p2 = api.action.setBadgeBackgroundColor({ tabId, color: '#B91C1C' });
        if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
      }
    } catch {
      // Ignore badge failures on mobile variants
    }
  }

  function recordBlock(tabId, hostname, kind, detail) {
    if (typeof tabId === 'number' && tabId >= 0) {
      tabBlockCounts.set(tabId, (tabBlockCounts.get(tabId) || 0) + 1);
      updateBadge(tabId);
    }

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: Date.now(),
      host: hostname || 'halaman',
      kind: kind === 'overlay' ? 'overlay' : 'tab',
      detail: String(detail || 'Pop-up diblokir').slice(0, 180)
    };

    enqueueStorageUpdate((state) => {
      state.stats.totalBlocked += 1;
      if (entry.kind === 'overlay') {
        state.stats.overlayBlocked += 1;
      } else {
        state.stats.tabBlocked += 1;
      }
      state.recentLogs = [entry, ...state.recentLogs].slice(0, 30);
      return {
        stats: state.stats,
        recentLogs: state.recentLogs
      };
    });
  }

  function getTabSafe(tabId) {
    return new Promise((resolve) => {
      try {
        const res = api.tabs.get(tabId, (tab) => resolve(tab || null));
        if (res && typeof res.then === 'function') {
          res.then((tab) => resolve(tab || null)).catch(() => resolve(null));
        }
      } catch {
        resolve(null);
      }
    });
  }

  function removeTabSafe(tabId) {
    try {
      const res = api.tabs.remove(tabId);
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      // Ignore already-closed tab
    }
  }

  function focusTabSafe(tabId) {
    try {
      const res = api.tabs.update(tabId, { active: true });
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      // Ignore focus error
    }
  }

  function cleanupOldMaps() {
    const now = Date.now();
    for (const [k, ts] of handledNewTabIds.entries()) {
      if (now - ts > 10000) handledNewTabIds.delete(k);
    }
    for (const [k, info] of intentByTabId.entries()) {
      if (now - info.ts > 4000) intentByTabId.delete(k);
    }
    for (const [k, until] of allowOnceByTabId.entries()) {
      if (now > until) allowOnceByTabId.delete(k);
    }
  }

  function dnrCall(fn, arg) {
    return new Promise((resolve) => {
      try {
        const res = arg === undefined ? fn((v) => resolve(v)) : fn(arg, (v) => resolve(v));
        if (res && typeof res.then === 'function') {
          res.then((v) => resolve(v)).catch(() => resolve(undefined));
        }
      } catch {
        resolve(undefined);
      }
    });
  }

  function syncNetworkRules(providedSettings) {
    dnrSyncQueue = dnrSyncQueue.then(async () => {
      const dnr = api.declarativeNetRequest;
      if (!dnr) return;
      const settings = providedSettings || await storageGet(DEFAULT_SETTINGS);
      const shouldEnable = Boolean(settings.enabled) && settings.blockNetwork !== false;

      if (dnr.updateEnabledRulesets) {
        await dnrCall(dnr.updateEnabledRulesets.bind(dnr), shouldEnable
          ? { enableRulesetIds: [NETWORK_RULESET_ID], disableRulesetIds: [] }
          : { enableRulesetIds: [], disableRulesetIds: [NETWORK_RULESET_ID] });
      }

      if (dnr.getDynamicRules && dnr.updateDynamicRules) {
        const existing = await dnrCall(dnr.getDynamicRules.bind(dnr)) || [];
        const removeRuleIds = existing
          .map((r) => r.id)
          .filter((id) => typeof id === 'number' && id >= WHITELIST_RULE_ID_BASE && id < ALLOW_ONCE_RULE_ID_BASE);
        const whitelist = Array.isArray(settings.whitelist) ? settings.whitelist : [];
        const cleanHosts = [...new Set(
          whitelist
            .map((entry) => String(entry || '').trim().toLowerCase().replace(/^\.+|\.+$/g, ''))
            .filter((h) => /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(h))
        )].slice(0, 500);

        const addRules = cleanHosts.map((host, idx) => ({
          id: WHITELIST_RULE_ID_BASE + idx,
          priority: 1000,
          action: { type: 'allow' },
          condition: {
            initiatorDomains: [host],
            resourceTypes: SUBRESOURCE_TYPES
          }
        }));

        if (removeRuleIds.length > 0 || addRules.length > 0) {
          await dnrCall(dnr.updateDynamicRules.bind(dnr), { removeRuleIds, addRules });
        }
      }
    }).catch(() => {});
    return dnrSyncQueue;
  }

  async function setAllowOnceNetworkRule(tabId, enable) {
    const dnr = api.declarativeNetRequest;
    if (!dnr?.updateSessionRules || typeof tabId !== 'number' || tabId < 0) return;
    const ruleId = ALLOW_ONCE_RULE_ID_BASE + tabId;
    if (enable) {
      await dnrCall(dnr.updateSessionRules.bind(dnr), {
        removeRuleIds: [ruleId],
        addRules: [{
          id: ruleId,
          priority: 2000,
          action: { type: 'allow' },
          condition: {
            tabIds: [tabId],
            resourceTypes: SUBRESOURCE_TYPES
          }
        }]
      });
    } else {
      await dnrCall(dnr.updateSessionRules.bind(dnr), { removeRuleIds: [ruleId] });
    }
  }

  async function evaluateNewTabPopup({ newTabId, openerTabId, targetUrl, isPopupWindow }) {
    if (typeof newTabId !== 'number' || typeof openerTabId !== 'number') return;
    if (newTabId === openerTabId) return;

    cleanupOldMaps();
    if (handledNewTabIds.has(newTabId)) return;
    handledNewTabIds.set(newTabId, Date.now());

    const settings = await storageGet(DEFAULT_SETTINGS);
    if (!settings.enabled || !settings.blockTabs) return;

    const openerTab = await getTabSafe(openerTabId);
    const openerHost = getHostname(openerTab?.url);
    if (!openerHost) return;
    if (isWhitelistedHost(openerHost, settings.whitelist)) return;

    const allowUntil = allowOnceByTabId.get(openerTabId) || 0;
    if (Date.now() < allowUntil) {
      allowOnceByTabId.delete(openerTabId);
      return;
    }

    const urlStr = String(targetUrl || '');
    if (urlStr.startsWith('chrome://') || urlStr.startsWith('about:addons') || urlStr.startsWith('edge://') || urlStr.startsWith('moz-extension://')) {
      return;
    }

    if (settings.allowAuthPopups && AUTH_URL_RE.test(urlStr)) {
      return;
    }

    const intent = intentByTabId.get(openerTabId);
    const hasRecentLinkIntent = Boolean(intent && (Date.now() - intent.ts < 1800));
    const isAd = AD_URL_RE.test(urlStr);
    const isBlankOrEmpty = !urlStr || urlStr === 'about:blank';

    let shouldBlock = false;
    let redirectOpenerToUrl = null;

    if (settings.singleTabMode) {
      shouldBlock = true;
      if (hasRecentLinkIntent && !isAd && !isBlankOrEmpty && !isPopupWindow && /^https?:\/\//i.test(urlStr)) {
        redirectOpenerToUrl = urlStr;
      }
    } else if (isPopupWindow || isAd || isBlankOrEmpty || !hasRecentLinkIntent) {
      shouldBlock = true;
    }

    if (!shouldBlock) return;

    removeTabSafe(newTabId);
    if (redirectOpenerToUrl) {
      try {
        const res = api.tabs.update(openerTabId, { active: true, url: redirectOpenerToUrl });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        focusTabSafe(openerTabId);
      }
    } else {
      focusTabSafe(openerTabId);
    }

    recordBlock(openerTabId, openerHost, 'tab', urlStr || 'Tab pop-up tanpa izin');
  }

  if (api.runtime?.onInstalled) {
    api.runtime.onInstalled.addListener(() => {
      enqueueStorageUpdate((state) => state).then(() => syncNetworkRules());
    });
  }

  if (api.runtime?.onStartup) {
    api.runtime.onStartup.addListener(() => {
      syncNetworkRules();
    });
  }

  if (api.storage?.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.enabled || changes.blockNetwork || changes.whitelist) {
        syncNetworkRules();
      }
    });
  }

  syncNetworkRules();

  // Fallback MAIN-world injection when page CSP blocks <script src="extension://...">
  const MEDIA_HOST_RE = /(^|\.)(youtube\.com|youtube-nocookie\.com|spotify\.com)$/i;
  if (api.webNavigation?.onCommitted && api.scripting?.executeScript) {
    api.webNavigation.onCommitted.addListener((details) => {
      if (!details || !details.url || !/^https?:/i.test(details.url)) return;
      const host = getHostname(details.url);
      const files = MEDIA_HOST_RE.test(host)
        ? ['src/inject-main.js', 'src/media-shield.js']
        : ['src/inject-main.js'];
      try {
        const res = api.scripting.executeScript({
          target: { tabId: details.tabId, frameIds: [details.frameId] },
          files,
          world: 'MAIN',
          injectImmediately: true
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore browsers without world: MAIN support in scripting.executeScript
      }
    });
  }

  if (api.webNavigation?.onCreatedNavigationTarget) {
    api.webNavigation.onCreatedNavigationTarget.addListener((details) => {
      if (!details) return;
      evaluateNewTabPopup({
        newTabId: details.tabId,
        openerTabId: details.sourceTabId,
        targetUrl: details.url,
        isPopupWindow: false
      });
    });
  }

  if (api.tabs?.onCreated) {
    api.tabs.onCreated.addListener(async (tab) => {
      if (!tab || typeof tab.id !== 'number' || typeof tab.openerTabId !== 'number') return;
      let isPopupWindow = false;
      if (api.windows?.get && typeof tab.windowId === 'number') {
        try {
          const win = await new Promise((resolve) => {
            const res = api.windows.get(tab.windowId, (w) => resolve(w || null));
            if (res && typeof res.then === 'function') {
              res.then((w) => resolve(w || null)).catch(() => resolve(null));
            }
          });
          if (win && win.type === 'popup') {
            isPopupWindow = true;
          }
        } catch {
          // Ignore window check failure
        }
      }
      evaluateNewTabPopup({
        newTabId: tab.id,
        openerTabId: tab.openerTabId,
        targetUrl: tab.pendingUrl || tab.url || '',
        isPopupWindow
      });
    });
  }

  if (api.tabs?.onRemoved) {
    api.tabs.onRemoved.addListener((tabId) => {
      tabBlockCounts.delete(tabId);
      intentByTabId.delete(tabId);
      allowOnceByTabId.delete(tabId);
      setAllowOnceNetworkRule(tabId, false);
    });
  }

  if (api.tabs?.onUpdated) {
    api.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status === 'loading') {
        tabBlockCounts.set(tabId, 0);
        updateBadge(tabId);
      }
    });
  }

  if (api.runtime?.onMessage) {
    api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false;

      if (msg.type === 'USER_LINK_INTENT') {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
          intentByTabId.set(tabId, { href: msg.href || '', ts: Date.now() });
        }
        return false;
      }

      if (msg.type === 'RECORD_BLOCK') {
        const tabId = sender?.tab?.id;
        recordBlock(tabId, msg.hostname, msg.kind, msg.detail);
        return false;
      }

      if (msg.type === 'SAVE_CUSTOM_SELECTOR') {
        const host = String(msg.hostname || '').toLowerCase();
        const selector = String(msg.selector || '').trim();
        if (!host || !selector) return false;
        enqueueStorageUpdate((state) => {
          const existing = Array.isArray(state.customSelectors[host]) ? state.customSelectors[host] : [];
          if (!existing.includes(selector)) {
            state.customSelectors[host] = [...existing, selector].slice(-25);
          }
          return { customSelectors: state.customSelectors };
        });
        return false;
      }

      if (msg.type === 'ALLOW_ONCE_TAB') {
        const tabId = msg.tabId;
        if (typeof tabId === 'number') {
          allowOnceByTabId.set(tabId, Date.now() + 15000);
          setAllowOnceNetworkRule(tabId, true);
          setTimeout(() => setAllowOnceNetworkRule(tabId, false), 15000);
          try {
            const res = api.tabs.sendMessage(tabId, { type: 'ALLOW_ONCE' });
            if (res && typeof res.catch === 'function') res.catch(() => {});
          } catch {
            // Ignore
          }
        }
        sendResponse?.({ ok: true });
        return false;
      }

      if (msg.type === 'GET_TAB_BLOCK_COUNT') {
        const count = typeof msg.tabId === 'number' ? (tabBlockCounts.get(msg.tabId) || 0) : 0;
        sendResponse?.({ count });
        return false;
      }

      if (msg.type === 'CLEAR_LOGS') {
        enqueueStorageUpdate(() => ({
          recentLogs: []
        })).then(() => sendResponse?.({ ok: true }));
        return true;
      }

      return false;
    });
  }
})();
