import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function startTestServer() {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Popup Trap Test Page</title>
  <style>
    body { height: 2200px; margin: 0; font-family: sans-serif; overflow: hidden; }
    #clickjack-shield { position: fixed; inset: 0; z-index: 999999; opacity: 0; }
    #annoying-modal { position: fixed; top: 20%; left: 20%; width: 320px; height: 200px; z-index: 100000; background: #fff; border: 2px solid #000; }
    #dark-backdrop { position: fixed; inset: 0; z-index: 99999; background: rgba(0,0,0,0.6); }
  </style>
</head>
<body class="modal-open">
  <main>
    <h1>Halaman Uji</h1>
    <a id="real-link" href="#section-2">Link Aman</a>
    <button id="open-btn" type="button">Buka Iklan</button>
  </main>
  <div id="clickjack-shield"></div>
  <div id="dark-backdrop"></div>
  <div id="annoying-modal" class="popup-modal" role="dialog" aria-modal="true">
    <p>Berlangganan Newsletter Sekarang!</p>
  </div>
  <ins id="cosmetic-ad-slot" class="adsbygoogle" style="display:block;width:300px;height:250px;">Iklan</ins>
  <script>
    window.__openResult = null;
    document.getElementById('open-btn').addEventListener('click', () => {
      window.__openResult = window.open('https://popads.example/ad', '_blank');
    });
  </script>
</body>
</html>`;

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        } else if (msg.method) {
          this.events.push(msg);
        }
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function waitForJson(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  const { server, url: testUrl } = await startTestServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-chrome-'));
  const debugPort = 9333 + Math.floor(Math.random() * 400);

  const chrome = spawn(BROWSER_PATH, [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    testUrl
  ], { stdio: 'ignore' });

  const results = [];
  const consoleErrors = [];

  try {
    const targets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
    // Find PopShield service worker specifically (/src/background.js)
    let extId = '';
    for (let i = 0; i < 20; i++) {
      const allTargets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
      const sw = allTargets.find((t) => t.url && t.url.startsWith('chrome-extension://') && t.url.endsWith('/src/background.js'));
      if (sw) {
        extId = new URL(sw.url).hostname;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!extId) throw new Error('Extension did not load in headless Chrome');
    results.push(`Extension loaded with ID: ${extId}`);

    const freshTargets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
    const pageTarget = freshTargets.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
    if (!pageTarget) throw new Error('Test page target not found');

    const pageCdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await pageCdp.connect();
    await pageCdp.send('Runtime.enable');
    await pageCdp.send('Page.enable');
    await pageCdp.send('Page.reload', { ignoreCache: true });

    // Wait briefly for content script + overlay cleaner to run
    await new Promise((r) => setTimeout(r, 1000));

    const testPageCheck = await pageCdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const psCfg = document.documentElement.dataset.psConfig || null;
        const modalGone = !document.getElementById('annoying-modal');
        const backdropGone = !document.getElementById('dark-backdrop');
        const shieldGone = !document.getElementById('clickjack-shield');
        const adEl = document.getElementById('cosmetic-ad-slot');
        const cosmeticAdHidden = Boolean(adEl && getComputedStyle(adEl).display === 'none');
        const bodyOverflow = getComputedStyle(document.body).overflow;
        const winStub = window.open('https://popads.example/ad', '_blank');
        const windowOpenBlocked = Boolean(winStub && typeof winStub.close === 'function' && winStub.location.href.includes('popads.example'));
        const detachedAnchor = document.createElement('a');
        detachedAnchor.href = 'https://popads.example/click';
        detachedAnchor.target = '_blank';
        detachedAnchor.click();
        return { psCfg, mainLoaded: Boolean(window.__popShieldMainInstalled), modalGone, backdropGone, shieldGone, cosmeticAdHidden, bodyOverflow, windowOpenBlocked };
      })()`
    });

    const pageVal = testPageCheck.result.value;
    results.push(`Test page blocker check: ${JSON.stringify(pageVal)}`);
    if (!pageVal.modalGone || !pageVal.backdropGone || !pageVal.shieldGone || !pageVal.cosmeticAdHidden || pageVal.bodyOverflow === 'hidden' || !pageVal.windowOpenBlocked) {
      throw new Error(`Blocker check failed: ${JSON.stringify(pageVal)}`);
    }
    pageCdp.close();

    // Open extension popup page in a new tab to test UI thoroughly across viewports & themes
    const popupUrl = `chrome-extension://${extId}/popup/popup.html`;
    const created = await waitForJson(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(popupUrl)}`).catch(async () => {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${popupUrl}`, { method: 'PUT' });
      return res.json();
    });

    const popupCdp = new CdpClient(created.webSocketDebuggerUrl);
    await popupCdp.connect();
    await popupCdp.send('Runtime.enable');
    await popupCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 320,
      height: 640,
      deviceScaleFactor: 1,
      mobile: true
    });

    await new Promise((r) => setTimeout(r, 500));

    // Check console errors recorded via Runtime.exceptionThrown
    popupCdp.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(m.params?.exceptionDetails?.text || 'Runtime exception');
      }
    });

    // Click-through every control in popup UI
    const uiCheck = await popupCdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const log = [];

        // 1. Check narrow mobile width overflow (320px)
        const overflow320 = document.documentElement.scrollWidth > window.innerWidth;
        log.push('320px overflow=' + overflow320);

        // 2. Toggle theme Light -> Dark -> Light
        const themeBtn = document.getElementById('theme-toggle');
        const initialTheme = document.documentElement.getAttribute('data-theme');
        themeBtn.click();
        await wait(120);
        const toggledTheme = document.documentElement.getAttribute('data-theme');
        log.push('theme ' + initialTheme + '->' + toggledTheme);

        // 3. Toggle master switch
        const masterBtn = document.getElementById('master-toggle');
        masterBtn.click();
        await wait(120);
        const afterPause = masterBtn.getAttribute('aria-pressed');
        masterBtn.click();
        await wait(120);
        const afterResume = masterBtn.getAttribute('aria-pressed');
        log.push('master ' + afterPause + '->' + afterResume);

        // 4. Toggle protection checkboxes
        const blockNetwork = document.getElementById('opt-block-network');
        const initialNet = blockNetwork.checked;
        blockNetwork.click();
        await wait(100);
        const toggledNet = blockNetwork.checked;
        blockNetwork.click();
        await wait(100);
        const blockMediaAds = document.getElementById('opt-block-media-ads');
        const initialMedia = blockMediaAds.checked;
        blockMediaAds.click();
        await wait(100);
        const toggledMedia = blockMediaAds.checked;
        blockMediaAds.click();
        await wait(100);
        const singleTab = document.getElementById('opt-single-tab');
        singleTab.click();
        await wait(100);
        const singleTabChecked = singleTab.checked;
        singleTab.click();
        await wait(100);
        log.push('blockNetwork=' + initialNet + '->' + toggledNet + ', blockMediaAds=' + initialMedia + '->' + toggledMedia + ', singleTab toggled=' + singleTabChecked);

        // 5. Switch to Rules & History tab
        const rulesTab = document.getElementById('tab-rules');
        rulesTab.click();
        await wait(120);
        const rulesVisible = !document.getElementById('panel-rules').hidden;
        log.push('rulesTab visible=' + rulesVisible);

        // 6. Test empty whitelist validation
        const form = document.getElementById('whitelist-form');
        const input = document.getElementById('whitelist-input');
        input.value = 'invalid';
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        await wait(80);
        const errorShown = !document.getElementById('whitelist-error').hidden;
        log.push('validation errorShown=' + errorShown);

        // 7. Add valid domain and remove it
        input.value = 'contoh.co.id';
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        await wait(150);
        const addedRow = document.querySelectorAll('#whitelist-list .item-row').length;
        const removeBtn = document.querySelector('#whitelist-list .btn-remove');
        if (removeBtn) removeBtn.click();
        await wait(150);
        const afterRemove = document.querySelectorAll('#whitelist-list .item-row').length;
        log.push('whitelist add/remove=' + addedRow + '->' + afterRemove);

        // 8. Check stats & logs populated from real test page blocks
        const totalBlocked = Number(document.getElementById('stat-total').textContent);
        const logRows = document.querySelectorAll('#log-list .log-row').length;
        log.push('realStats total=' + totalBlocked + ', logs=' + logRows);

        // 9. Clear logs
        const clearBtn = document.getElementById('clear-logs-btn');
        if (!clearBtn.disabled) clearBtn.click();
        await wait(150);
        const logsAfterClear = document.querySelectorAll('#log-list .log-row').length;
        log.push('logsAfterClear=' + logsAfterClear);

        // 10. Switch back to Controls tab
        document.getElementById('tab-controls').click();
        await wait(100);

        return {
          overflow320,
          toggledThemeChanged: initialTheme !== toggledTheme,
          masterOk: afterPause === 'false' && afterResume === 'true',
          singleTabChecked,
          rulesVisible,
          errorShown,
          whitelistOk: addedRow === 1 && afterRemove === 0,
          totalBlocked,
          logsAfterClear,
          log
        };
      })()`
    });

    const uiVal = uiCheck.result.value;
    results.push(`Popup UI check (320px + Dark/Light + Controls): ${JSON.stringify(uiVal)}`);

    // Also test 420px & 376px overflow in dark mode
    await popupCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 376,
      height: 640,
      deviceScaleFactor: 1,
      mobile: false
    });
    await new Promise((r) => setTimeout(r, 150));
    const overflow376 = (await popupCdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: 'document.documentElement.scrollWidth > window.innerWidth'
    })).result.value;
    results.push(`376px overflow=${overflow376}`);

    if (
      uiVal.overflow320 ||
      overflow376 ||
      !uiVal.toggledThemeChanged ||
      !uiVal.masterOk ||
      !uiVal.singleTabChecked ||
      !uiVal.rulesVisible ||
      !uiVal.errorShown ||
      !uiVal.whitelistOk ||
      uiVal.totalBlocked < 1 ||
      consoleErrors.length > 0
    ) {
      throw new Error(`UI verification failed: ${JSON.stringify({ uiVal, overflow376, consoleErrors })}`);
    }

    popupCdp.close();
    console.log('ALL E2E CHECKS PASSED');
    for (const r of results) console.log(' -', r);
  } finally {
    chrome.kill();
    server.close();
    await new Promise((r) => setTimeout(r, 400));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Windows file lock cleanup tolerance
    }
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
