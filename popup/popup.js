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

  let state = { ...DEFAULT_SETTINGS };
  let activeTab = null;
  let activeHost = '';
  let isInspectableTab = false;
  let tabBlockedCount = 0;

  const els = {
    loading: document.getElementById('loading-state'),
    error: document.getElementById('error-state'),
    errorMsg: document.getElementById('error-message'),
    retryBtn: document.getElementById('retry-btn'),
    body: document.getElementById('app-body'),

    themeToggle: document.getElementById('theme-toggle'),
    themeLabel: document.getElementById('theme-label'),
    masterToggle: document.getElementById('master-toggle'),
    masterDot: document.getElementById('master-dot'),
    masterText: document.getElementById('master-text'),

    currentHost: document.getElementById('current-host'),
    tabBlockedCount: document.getElementById('tab-blocked-count'),
    siteStatusNote: document.getElementById('site-status-note'),
    whitelistSiteBtn: document.getElementById('whitelist-site-btn'),
    allowOnceBtn: document.getElementById('allow-once-btn'),

    tabControls: document.getElementById('tab-controls'),
    tabRules: document.getElementById('tab-rules'),
    panelControls: document.getElementById('panel-controls'),
    panelRules: document.getElementById('panel-rules'),

    optBlockTabs: document.getElementById('opt-block-tabs'),
    optBlockOverlays: document.getElementById('opt-block-overlays'),
    optBlockNetwork: document.getElementById('opt-block-network'),
    optBlockMediaAds: document.getElementById('opt-block-media-ads'),
    optSingleTab: document.getElementById('opt-single-tab'),
    optAllowAuth: document.getElementById('opt-allow-auth'),

    cleanupNowBtn: document.getElementById('cleanup-now-btn'),
    startZapperBtn: document.getElementById('start-zapper-btn'),
    actionFeedback: document.getElementById('action-feedback'),

    statTotal: document.getElementById('stat-total'),
    statTabs: document.getElementById('stat-tabs'),
    statOverlays: document.getElementById('stat-overlays'),

    whitelistForm: document.getElementById('whitelist-form'),
    whitelistInput: document.getElementById('whitelist-input'),
    whitelistError: document.getElementById('whitelist-error'),
    whitelistList: document.getElementById('whitelist-list'),
    whitelistEmpty: document.getElementById('whitelist-empty'),

    selectorList: document.getElementById('selector-list'),
    selectorEmpty: document.getElementById('selector-empty'),

    clearLogsBtn: document.getElementById('clear-logs-btn'),
    logList: document.getElementById('log-list'),
    logEmpty: document.getElementById('log-empty')
  };

  function storageGet(keys) {
    return new Promise((resolve, reject) => {
      if (!api?.storage?.local) {
        reject(new Error('API penyimpanan extension tidak tersedia.'));
        return;
      }
      try {
        const res = api.storage.local.get(keys, (items) => {
          if (api.runtime?.lastError) {
            reject(new Error(api.runtime.lastError.message));
            return;
          }
          resolve(items || {});
        });
        if (res && typeof res.then === 'function') {
          res.then((items) => resolve(items || {})).catch(reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function storageSet(data) {
    return new Promise((resolve, reject) => {
      if (!api?.storage?.local) {
        reject(new Error('API penyimpanan extension tidak tersedia.'));
        return;
      }
      try {
        const res = api.storage.local.set(data, () => {
          if (api.runtime?.lastError) {
            reject(new Error(api.runtime.lastError.message));
            return;
          }
          resolve();
        });
        if (res && typeof res.then === 'function') {
          res.then(resolve).catch(reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function queryActiveTab() {
    return new Promise((resolve) => {
      if (!api?.tabs?.query) {
        resolve(null);
        return;
      }
      try {
        const res = api.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          resolve(Array.isArray(tabs) && tabs[0] ? tabs[0] : null);
        });
        if (res && typeof res.then === 'function') {
          res.then((tabs) => resolve(Array.isArray(tabs) && tabs[0] ? tabs[0] : null)).catch(() => resolve(null));
        }
      } catch {
        resolve(null);
      }
    });
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      if (!api?.runtime?.sendMessage) {
        resolve(null);
        return;
      }
      try {
        const res = api.runtime.sendMessage(message, (reply) => {
          if (api.runtime?.lastError) {
            resolve(null);
            return;
          }
          resolve(reply || null);
        });
        if (res && typeof res.then === 'function') {
          res.then((reply) => resolve(reply || null)).catch(() => resolve(null));
        }
      } catch {
        resolve(null);
      }
    });
  }

  function sendTabMessage(tabId, message) {
    return new Promise((resolve) => {
      if (!api?.tabs?.sendMessage || typeof tabId !== 'number') {
        resolve(false);
        return;
      }
      try {
        const res = api.tabs.sendMessage(tabId, message, () => {
          if (api.runtime?.lastError) {
            resolve(false);
            return;
          }
          resolve(true);
        });
        if (res && typeof res.then === 'function') {
          res.then(() => resolve(true)).catch(() => resolve(false));
        }
      } catch {
        resolve(false);
      }
    });
  }

  function parseHost(rawUrl) {
    if (!rawUrl) return { host: '', inspectable: false };
    try {
      const u = new URL(rawUrl);
      const isWeb = u.protocol === 'http:' || u.protocol === 'https:';
      return { host: isWeb ? u.hostname.toLowerCase() : '', inspectable: isWeb };
    } catch {
      return { host: '', inspectable: false };
    }
  }

  function normalizeDomainInput(raw) {
    const trimmed = String(raw || '').trim().toLowerCase();
    if (!trimmed) return '';
    const withoutProto = trimmed.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(withoutProto)) {
      return '';
    }
    return withoutProto;
  }

  function isWhitelisted(host) {
    if (!host || !Array.isArray(state.whitelist)) return false;
    return state.whitelist.some((entry) => {
      const clean = String(entry || '').trim().toLowerCase();
      return clean && (host === clean || host.endsWith(`.${clean}`));
    });
  }

  function resolveThemeMode() {
    if (state.theme === 'dark' || state.theme === 'light') return state.theme;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme() {
    const mode = resolveThemeMode();
    document.documentElement.setAttribute('data-theme', mode);
    const isDark = mode === 'dark';
    els.themeToggle.setAttribute('aria-pressed', String(isDark));
    els.themeLabel.textContent = isDark ? 'Terang' : 'Gelap';
  }

  function showActionFeedback(text) {
    els.actionFeedback.textContent = text;
    els.actionFeedback.hidden = false;
    window.setTimeout(() => {
      els.actionFeedback.hidden = true;
    }, 3000);
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return '';
    }
  }

  function render() {
    applyTheme();

    const enabled = Boolean(state.enabled);
    els.masterToggle.setAttribute('aria-pressed', String(enabled));
    els.masterDot.classList.toggle('is-on', enabled);
    els.masterText.textContent = enabled ? 'Aktif' : 'Dijeda';

    const hostPaused = isWhitelisted(activeHost);
    els.tabBlockedCount.textContent = String(tabBlockedCount);

    if (!isInspectableTab) {
      els.currentHost.textContent = 'Halaman Internal Browser';
      els.siteStatusNote.textContent = 'Halaman internal browser tidak dapat dipindai extension.';
      els.whitelistSiteBtn.disabled = true;
      els.whitelistSiteBtn.textContent = 'Tidak Berlaku';
      els.allowOnceBtn.disabled = true;
      els.cleanupNowBtn.disabled = true;
      els.startZapperBtn.disabled = true;
    } else {
      els.currentHost.textContent = activeHost;
      els.whitelistSiteBtn.disabled = false;
      els.allowOnceBtn.disabled = !enabled || hostPaused;
      els.cleanupNowBtn.disabled = !enabled || hostPaused;
      els.startZapperBtn.disabled = !enabled || hostPaused;

      if (!enabled) {
        els.siteStatusNote.textContent = 'Pemblokiran sedang dijeda untuk semua situs.';
      } else if (hostPaused) {
        els.siteStatusNote.textContent = 'Situs ini ada di daftar pengecualian. Pop-up tidak diblokir.';
      } else {
        els.siteStatusNote.textContent = 'Perlindungan pop-up aktif di situs ini.';
      }

      els.whitelistSiteBtn.textContent = hostPaused ? 'Aktifkan di Situs Ini' : 'Jeda di Situs Ini';
    }

    els.optBlockTabs.checked = Boolean(state.blockTabs);
    els.optBlockOverlays.checked = Boolean(state.blockOverlays);
    els.optBlockNetwork.checked = state.blockNetwork !== false;
    els.optBlockMediaAds.checked = state.blockMediaAds !== false;
    els.optSingleTab.checked = Boolean(state.singleTabMode);
    els.optAllowAuth.checked = Boolean(state.allowAuthPopups);

    els.optBlockTabs.disabled = !enabled;
    els.optBlockOverlays.disabled = !enabled;
    els.optBlockNetwork.disabled = !enabled;
    els.optBlockMediaAds.disabled = !enabled;
    els.optSingleTab.disabled = !enabled;
    els.optAllowAuth.disabled = !enabled;

    const stats = state.stats || DEFAULT_SETTINGS.stats;
    els.statTotal.textContent = String(stats.totalBlocked || 0);
    els.statTabs.textContent = String(stats.tabBlocked || 0);
    els.statOverlays.textContent = String(stats.overlayBlocked || 0);

    renderWhitelist();
    renderSelectors();
    renderLogs();
  }

  function renderWhitelist() {
    els.whitelistList.textContent = '';
    const list = Array.isArray(state.whitelist) ? state.whitelist : [];
    els.whitelistEmpty.hidden = list.length > 0;

    for (const domain of list) {
      const li = document.createElement('li');
      li.className = 'item-row';

      const span = document.createElement('span');
      span.className = 'item-label';
      span.textContent = domain;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-remove';
      btn.textContent = 'Hapus';
      btn.setAttribute('aria-label', `Hapus ${domain} dari pengecualian`);
      btn.addEventListener('click', async () => {
        const next = list.filter((d) => d !== domain);
        state.whitelist = next;
        await storageSet({ whitelist: next });
        render();
      });

      li.appendChild(span);
      li.appendChild(btn);
      els.whitelistList.appendChild(li);
    }
  }

  function renderSelectors() {
    els.selectorList.textContent = '';
    const selectors = (activeHost && Array.isArray(state.customSelectors?.[activeHost]))
      ? state.customSelectors[activeHost]
      : [];

    els.selectorEmpty.hidden = selectors.length > 0;
    if (!activeHost) {
      els.selectorEmpty.textContent = 'Buka situs web untuk melihat atau menambah aturan elemen manual.';
    } else {
      els.selectorEmpty.textContent = 'Belum ada elemen yang dihapus manual di situs ini.';
    }

    for (const sel of selectors) {
      const li = document.createElement('li');
      li.className = 'item-row';

      const span = document.createElement('span');
      span.className = 'item-label';
      span.textContent = sel;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-remove';
      btn.textContent = 'Hapus';
      btn.setAttribute('aria-label', `Hapus aturan ${sel}`);
      btn.addEventListener('click', async () => {
        const updatedMap = { ...(state.customSelectors || {}) };
        updatedMap[activeHost] = selectors.filter((s) => s !== sel);
        if (updatedMap[activeHost].length === 0) {
          delete updatedMap[activeHost];
        }
        state.customSelectors = updatedMap;
        await storageSet({ customSelectors: updatedMap });
        render();
      });

      li.appendChild(span);
      li.appendChild(btn);
      els.selectorList.appendChild(li);
    }
  }

  function renderLogs() {
    els.logList.textContent = '';
    const logs = Array.isArray(state.recentLogs) ? state.recentLogs : [];
    els.logEmpty.hidden = logs.length > 0;
    els.clearLogsBtn.disabled = logs.length === 0;

    for (const item of logs.slice(0, 15)) {
      const li = document.createElement('li');
      li.className = 'log-row';

      const meta = document.createElement('div');
      meta.className = 'log-meta';

      const kindSpan = document.createElement('span');
      kindSpan.className = 'log-kind';
      kindSpan.textContent = item.kind === 'overlay' ? 'Overlay' : 'Tab Pop-up';

      const hostTimeSpan = document.createElement('span');
      hostTimeSpan.textContent = `${item.host || 'halaman'} • ${formatTime(item.time)}`;

      const detail = document.createElement('div');
      detail.className = 'log-detail';
      detail.textContent = item.detail || 'Pop-up diblokir';

      meta.appendChild(kindSpan);
      meta.appendChild(hostTimeSpan);
      li.appendChild(meta);
      li.appendChild(detail);
      els.logList.appendChild(li);
    }
  }

  function switchTab(targetTab) {
    const isControls = targetTab === 'controls';
    els.tabControls.classList.toggle('is-selected', isControls);
    els.tabRules.classList.toggle('is-selected', !isControls);

    els.tabControls.setAttribute('aria-selected', String(isControls));
    els.tabRules.setAttribute('aria-selected', String(!isControls));

    els.tabControls.tabIndex = isControls ? 0 : -1;
    els.tabRules.tabIndex = isControls ? -1 : 0;

    els.panelControls.hidden = !isControls;
    els.panelRules.hidden = isControls;
  }

  async function init() {
    els.loading.hidden = false;
    els.error.hidden = true;
    els.body.hidden = true;

    try {
      const [stored, tab] = await Promise.all([
        storageGet(DEFAULT_SETTINGS),
        queryActiveTab()
      ]);

      state = {
        ...DEFAULT_SETTINGS,
        ...stored,
        stats: { ...DEFAULT_SETTINGS.stats, ...(stored.stats || {}) },
        whitelist: Array.isArray(stored.whitelist) ? stored.whitelist : [],
        customSelectors: stored.customSelectors && typeof stored.customSelectors === 'object' ? stored.customSelectors : {},
        recentLogs: Array.isArray(stored.recentLogs) ? stored.recentLogs : []
      };

      activeTab = tab;
      const parsed = parseHost(tab?.url);
      activeHost = parsed.host;
      isInspectableTab = parsed.inspectable;

      if (tab && typeof tab.id === 'number') {
        const reply = await sendRuntimeMessage({ type: 'GET_TAB_BLOCK_COUNT', tabId: tab.id });
        tabBlockedCount = typeof reply?.count === 'number' ? reply.count : 0;
      }

      els.loading.hidden = true;
      els.body.hidden = false;
      render();
    } catch (err) {
      els.loading.hidden = true;
      els.errorMsg.textContent = err?.message || 'Gagal memuat pengaturan extension.';
      els.error.hidden = false;
    }
  }

  // Event bindings
  els.retryBtn.addEventListener('click', init);

  els.themeToggle.addEventListener('click', async () => {
    const current = resolveThemeMode();
    const next = current === 'dark' ? 'light' : 'dark';
    state.theme = next;
    await storageSet({ theme: next });
    applyTheme();
  });

  els.masterToggle.addEventListener('click', async () => {
    state.enabled = !state.enabled;
    await storageSet({ enabled: state.enabled });
    render();
  });

  els.whitelistSiteBtn.addEventListener('click', async () => {
    if (!activeHost) return;
    const list = Array.isArray(state.whitelist) ? [...state.whitelist] : [];
    if (isWhitelisted(activeHost)) {
      state.whitelist = list.filter((d) => d !== activeHost && !activeHost.endsWith(`.${d}`));
    } else {
      state.whitelist = [...new Set([...list, activeHost])];
    }
    await storageSet({ whitelist: state.whitelist });
    render();
  });

  els.allowOnceBtn.addEventListener('click', async () => {
    if (!activeTab || typeof activeTab.id !== 'number') return;
    await sendRuntimeMessage({ type: 'ALLOW_ONCE_TAB', tabId: activeTab.id });
    showActionFeedback('Pop-up diizinkan selama 15 detik di tab ini.');
  });

  els.tabControls.addEventListener('click', () => switchTab('controls'));
  els.tabRules.addEventListener('click', () => switchTab('rules'));

  for (const tabBtn of [els.tabControls, els.tabRules]) {
    tabBtn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = e.currentTarget === els.tabControls ? 'rules' : 'controls';
        switchTab(next);
        (next === 'controls' ? els.tabControls : els.tabRules).focus();
      }
    });
  }

  async function bindSwitch(el, key) {
    el.addEventListener('change', async () => {
      state[key] = el.checked;
      await storageSet({ [key]: el.checked });
      render();
    });
  }

  bindSwitch(els.optBlockTabs, 'blockTabs');
  bindSwitch(els.optBlockOverlays, 'blockOverlays');
  bindSwitch(els.optBlockNetwork, 'blockNetwork');
  bindSwitch(els.optBlockMediaAds, 'blockMediaAds');
  bindSwitch(els.optSingleTab, 'singleTabMode');
  bindSwitch(els.optAllowAuth, 'allowAuthPopups');

  els.cleanupNowBtn.addEventListener('click', async () => {
    if (!activeTab || typeof activeTab.id !== 'number') return;
    const ok = await sendTabMessage(activeTab.id, { type: 'RUN_CLEANUP_NOW' });
    showActionFeedback(ok ? 'Pembersihan overlay dan scroll dijalankan.' : 'Muat ulang halaman agar skrip aktif.');
  });

  els.startZapperBtn.addEventListener('click', async () => {
    if (!activeTab || typeof activeTab.id !== 'number') return;
    const ok = await sendTabMessage(activeTab.id, { type: 'START_ZAPPER' });
    if (ok) {
      window.close();
    } else {
      showActionFeedback('Muat ulang halaman terlebih dahulu untuk memakai mode pilih manual.');
    }
  });

  els.whitelistForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.whitelistError.hidden = true;
    const domain = normalizeDomainInput(els.whitelistInput.value);
    if (!domain) {
      els.whitelistError.textContent = 'Masukkan nama domain yang valid, misalnya contoh.com.';
      els.whitelistError.hidden = false;
      els.whitelistInput.focus();
      return;
    }
    const list = Array.isArray(state.whitelist) ? [...state.whitelist] : [];
    if (!list.includes(domain)) {
      list.push(domain);
      state.whitelist = list;
      await storageSet({ whitelist: list });
    }
    els.whitelistInput.value = '';
    render();
  });

  els.clearLogsBtn.addEventListener('click', async () => {
    await sendRuntimeMessage({ type: 'CLEAR_LOGS' });
    state.recentLogs = [];
    renderLogs();
  });

  if (api?.storage?.onChanged) {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [k, v] of Object.entries(changes)) {
        state[k] = v.newValue;
      }
      render();
    });
  }

  init();
})();
