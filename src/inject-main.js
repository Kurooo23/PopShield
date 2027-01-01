(() => {
  'use strict';

  if (window.__popShieldMainInstalled) return;
  window.__popShieldMainInstalled = true;

  const AUTH_URL_RE = /^https:\/\/(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|github\.com\/login|auth0\.com|.*\.auth0\.com|checkout\.stripe\.com|www\.paypal\.com\/checkout|app\.sandbox\.paypal\.com|app\.midtrans\.com|checkout\.xendit\.co)/i;
  const AD_URL_RE = /(popads|popcash|propellerads|adsterra|exoclick|juicyads|onclickads|doubleclick\.net|googlesyndication|adnxs\.com|taboola|outbrain|mgid\.com|trafficjunky|hilltopads|monetag|enrtx\.com|enleensitcom|\/afu\.php|clickadu|[?&]type=pop(&|$)|[?&]pop_fires=)/i;
  const isMajorAppHost = /(^|\.)(youtube\.com|youtube-nocookie\.com|spotify\.com|reddit\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|linkedin\.com|google\.com|github\.com|microsoft\.com|apple\.com|discord\.com|notion\.so|figma\.com|slack\.com)$/i.test(window.location.hostname || '');

  const nativeOpen = window.open.bind(window);
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  const nativeFormSubmit = HTMLFormElement.prototype.submit;
  const nativeBlur = window.blur ? window.blur.bind(window) : () => {};

  let allowOnceUntil = 0;
  let lastPopupBlockedTime = 0;

  function getConfig() {
    const raw = document.documentElement?.dataset?.psConfig;
    if (!raw) {
      return {
        active: true,
        blockTabs: true,
        singleTabMode: false,
        allowAuthPopups: true
      };
    }
    try {
      return JSON.parse(raw);
    } catch {
      return {
        active: true,
        blockTabs: true,
        singleTabMode: false,
        allowAuthPopups: true
      };
    }
  }

  function emitEvent(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      // Ignore cross-realm dispatch issues
    }
  }

  function resolveUrl(rawUrl) {
    if (!rawUrl || rawUrl === 'about:blank') return 'about:blank';
    try {
      return new URL(String(rawUrl), window.location.href).href;
    } catch {
      return String(rawUrl);
    }
  }

  function isAuthUrl(url) {
    return AUTH_URL_RE.test(url);
  }

  function isSuspiciousAdUrl(url) {
    return AD_URL_RE.test(url);
  }

  function createDummyWindow(url) {
    const noop = () => {};
    const docStub = {
      open: noop,
      write: noop,
      writeln: noop,
      close: noop,
      createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }),
      head: { appendChild: noop },
      body: { appendChild: noop }
    };
    const locStub = {
      href: url || 'about:blank',
      assign: noop,
      replace: noop,
      reload: noop
    };
    return {
      closed: false,
      focus: noop,
      blur: noop,
      close() {
        this.closed = true;
      },
      postMessage: noop,
      addEventListener: noop,
      removeEventListener: noop,
      document: docStub,
      location: locStub,
      opener: window,
      name: ''
    };
  }

  function isTransparentShield(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id && el.id.startsWith('popshield-')) return false;
    const tag = el.tagName;
    if (tag === 'HTML' || tag === 'BODY' || tag === 'MAIN' || tag === 'VIDEO' || tag === 'CANVAS') {
      return false;
    }

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return false;
    }

    if (style.position !== 'fixed' && style.position !== 'absolute') return false;
    if (style.pointerEvents === 'none' || style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1;
    const coversLarge = rect.width >= vw * 0.55 && rect.height >= vh * 0.55;
    if (!coversLarge) return false;

    const zIndex = Number.parseInt(style.zIndex, 10);
    const opacity = Number.parseFloat(style.opacity);
    const isInvisible = opacity <= 0.08;
    const bg = style.backgroundColor;
    const isTransparentBg = bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';
    const hasVisibleMedia = Boolean(el.querySelector('video, canvas, img, input, textarea, select'));
    const textLen = (el.textContent || '').trim().length;

    if (isInvisible && (zIndex >= 10 || tag === 'A' || tag === 'DIV')) {
      return true;
    }

    if (isTransparentBg && !hasVisibleMedia && textLen === 0 && (Number.isFinite(zIndex) ? zIndex >= 50 : tag === 'A')) {
      return true;
    }

    return false;
  }

  function isVisibleRealAnchor(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const anchor = target.closest('a[href]');
    if (!anchor) return null;
    if (isTransparentShield(anchor)) return null;

    try {
      const style = window.getComputedStyle(anchor);
      if (style.opacity === '0' || style.visibility === 'hidden' || style.display === 'none') {
        return null;
      }
      const rect = anchor.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return null;
    } catch {
      return null;
    }

    return anchor;
  }

  // Track last direct trusted pointer/keyboard interaction on a real visible anchor or form control
  let lastTrustedAnchorTime = 0;
  let lastTrustedAnchorEl = null;
  let lastTrustedAnchorHref = '';
  let lastTrustedFormTime = 0;
  let lastTrustedFormAction = '';

  function markBlockedNow(kind, detail) {
    lastPopupBlockedTime = Date.now();
    emitEvent('popShield:blocked', { kind, detail });
  }

  function isCrossOrigin(url) {
    try {
      const target = new URL(url, window.location.href);
      return (target.protocol === 'http:' || target.protocol === 'https:') && target.origin !== window.location.origin;
    } catch {
      return false;
    }
  }

  function handleCapturePointer(event) {
    const cfg = getConfig();
    if (!cfg.active) return;

    const target = event.target;
    if (target && target.nodeType === 1 && target.id && target.id.startsWith('popshield-')) {
      return;
    }

    if (!isMajorAppHost && cfg.blockTabs && isTransparentShield(target)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      try {
        target.remove();
      } catch {
        target.style.setProperty('display', 'none', 'important');
        target.style.setProperty('pointer-events', 'none', 'important');
      }
      markBlockedNow('overlay', 'Lapisan klik transparan (clickjacking) dihapus');
      return;
    }

    if (!event.isTrusted) return;

    const anchor = isVisibleRealAnchor(target);
    if (anchor) {
      const resolved = resolveUrl(anchor.getAttribute('href'));
      if (cfg.blockTabs && isSuspiciousAdUrl(resolved)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        markBlockedNow('tab', resolved);
        return;
      }

      if (cfg.active && cfg.blockTabs && cfg.singleTabMode && anchor.target === '_blank') {
        if (!(cfg.allowAuthPopups && isAuthUrl(resolved))) {
          anchor.removeAttribute('target');
        }
      }

      lastTrustedAnchorTime = Date.now();
      lastTrustedAnchorEl = anchor;
      lastTrustedAnchorHref = resolved;
      emitEvent('popShield:intent', { href: resolved });
      return;
    }

    const submitControl = target?.closest?.('button[type="submit"], input[type="submit"], button:not([type])');
    const parentForm = submitControl?.closest?.('form');
    if (parentForm) {
      lastTrustedFormTime = Date.now();
      lastTrustedFormAction = resolveUrl(parentForm.getAttribute('action') || window.location.href);
    }
  }

  window.addEventListener('pointerdown', handleCapturePointer, true);
  window.addEventListener('mousedown', handleCapturePointer, true);
  window.addEventListener('touchstart', handleCapturePointer, true);
  window.addEventListener('click', handleCapturePointer, true);

  window.addEventListener('popShield:allowOnce', (event) => {
    const ms = Number(event?.detail?.durationMs) || 15000;
    allowOnceUntil = Date.now() + ms;
  });

  // Override window.open
  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      writable: true,
      value: function popShieldWindowOpen(url, target, features) {
        const cfg = getConfig();
        if (!cfg.active || !cfg.blockTabs) {
          return nativeOpen(url, target, features);
        }

        const resolved = resolveUrl(url);
        const now = Date.now();

        if (now < allowOnceUntil) {
          allowOnceUntil = 0;
          return nativeOpen(url, target, features);
        }

        if (cfg.allowAuthPopups && isAuthUrl(resolved)) {
          return nativeOpen(url, target, features);
        }

        // Block window.open regardless of target (_blank, _self, _top, _parent)
        // because ad scripts use window.open(adUrl, '_self') for same-tab pop-unders
        markBlockedNow('tab', resolved === 'about:blank' ? 'window.open(about:blank)' : resolved);

        return createDummyWindow(resolved);
      }
    });
  } catch {
    window.open = function popShieldWindowOpenFallback(url, target, features) {
      const cfg = getConfig();
      if (!cfg.active || !cfg.blockTabs) return nativeOpen(url, target, features);
      const resolved = resolveUrl(url);
      if (Date.now() < allowOnceUntil) {
        allowOnceUntil = 0;
        return nativeOpen(url, target, features);
      }
      if (cfg.allowAuthPopups && isAuthUrl(resolved)) {
        return nativeOpen(url, target, features);
      }
      markBlockedNow('tab', resolved);
      return createDummyWindow(resolved);
    };
  }

  // Guard programmatic anchor.click() popups & hidden cross-origin redirects
  HTMLAnchorElement.prototype.click = function popShieldAnchorClick() {
    const cfg = getConfig();
    if (cfg.active && cfg.blockTabs) {
      const href = this.getAttribute('href') || '';
      const resolved = resolveUrl(href);
      const isDownload = this.hasAttribute('download') || resolved.startsWith('blob:') || resolved.startsWith('data:');
      const isNoopUrl = !resolved || resolved === 'about:blank' || resolved.startsWith('javascript:');
      const isRecentSameAnchor = lastTrustedAnchorEl === this && (Date.now() - lastTrustedAnchorTime < 800);
      const crossOriginScripted = !isNoopUrl && isCrossOrigin(resolved) && !isRecentSameAnchor && !isDownload;

      if (!isNoopUrl && (isSuspiciousAdUrl(resolved) || crossOriginScripted) && !isRecentSameAnchor && !isDownload) {
        if (Date.now() < allowOnceUntil) {
          allowOnceUntil = 0;
          return nativeAnchorClick.call(this);
        }
        if (cfg.allowAuthPopups && isAuthUrl(resolved)) {
          return nativeAnchorClick.call(this);
        }
        markBlockedNow('tab', `Programmatic link: ${resolved}`);
        return;
      }

      if (cfg.singleTabMode && (this.target === '_blank' || this.target === '_new')) {
        if (!(cfg.allowAuthPopups && isAuthUrl(resolved))) {
          this.removeAttribute('target');
        }
      }
    }
    return nativeAnchorClick.call(this);
  };

  // Guard programmatic form.submit() ad redirects
  HTMLFormElement.prototype.submit = function popShieldFormSubmit() {
    const cfg = getConfig();
    if (cfg.active && cfg.blockTabs) {
      const actionUrl = resolveUrl(this.getAttribute('action') || window.location.href);
      const recentFormClick = (Date.now() - lastTrustedFormTime < 1500) && lastTrustedFormAction === actionUrl;
      if ((isCrossOrigin(actionUrl) || this.target === '_blank' || isSuspiciousAdUrl(actionUrl)) && !recentFormClick) {
        if (Date.now() < allowOnceUntil) {
          allowOnceUntil = 0;
          return nativeFormSubmit.call(this);
        }
        if (cfg.allowAuthPopups && isAuthUrl(actionUrl)) {
          return nativeFormSubmit.call(this);
        }
        markBlockedNow('tab', `Form redirect: ${actionUrl}`);
        return;
      }
    }
    return nativeFormSubmit.call(this);
  };

  // Intercept same-tab JS redirects (location.href = adUrl / location.replace) via Navigation API
  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    window.navigation.addEventListener('navigate', (event) => {
      const cfg = getConfig();
      if (!cfg.active || !cfg.blockTabs || !event.cancelable) return;

      const destUrl = event.destination?.url || '';
      if (!destUrl || destUrl === 'about:blank') return;
      if (Date.now() < allowOnceUntil) return;
      if (cfg.allowAuthPopups && isAuthUrl(destUrl)) return;

      const crossOrigin = isCrossOrigin(destUrl);
      const recentPopupBlocked = Date.now() - lastPopupBlockedTime < 2200;
      const matchesTrustedAnchor = (Date.now() - lastTrustedAnchorTime < 1500) && lastTrustedAnchorHref === destUrl;
      const matchesTrustedForm = (Date.now() - lastTrustedFormTime < 1500) && lastTrustedFormAction === destUrl;

      if (isSuspiciousAdUrl(destUrl) || (!isMajorAppHost && crossOrigin && !matchesTrustedAnchor && !matchesTrustedForm && (!event.userInitiated || recentPopupBlocked))) {
        event.preventDefault();
        markBlockedNow('tab', `Redirect paksa diblokir: ${destUrl}`);
      }
    });
  }

  // Prevent pop-under window.blur() tricks
  try {
    window.blur = function popShieldBlur() {
      const cfg = getConfig();
      if (cfg.active && cfg.blockTabs) {
        return;
      }
      return nativeBlur();
    };
  } catch {
    // Ignore read-only window.blur
  }
})();
