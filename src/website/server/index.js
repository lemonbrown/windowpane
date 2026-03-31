import express from 'express'
import cors from 'cors'
import axios from 'axios'
import * as cheerio from 'cheerio'
import https from 'https'

const app = express()
const PORT = 3001

// Allow self-signed / corporate CA certs (common on Windows dev machines)
const httpsAgent = new https.Agent({ rejectUnauthorized: false })

app.use(cors())
app.use(express.json())

// Script src substrings — matching scripts are removed before the page is served
const BLOCKED_SCRIPT_SRCS = [
  // Ad networks
  'doubleclick.net', 'googlesyndication.com', 'googletagmanager.com',
  'googletagservices.com', 'google-analytics.com', 'amazon-adsystem.com',
  'adnxs.com', 'outbrain.com', 'taboola.com', 'pubmatic.com',
  'rubiconproject.com', 'openx.net', 'criteo.com', 'adsrvr.org',
  'advertising.com', 'moatads.com', 'scorecardresearch.com',
  'quantserve.com', 'chartbeat.com', 'hotjar.com', 'mixpanel.com',
  'cdn.ampproject.org', 'adservice.google.com',
  // Ad redirectors / popunders (seen in asurascans et al.)
  'satinayapii.top', 'cuid.js', 'loaptaijuw.com',
  // Anti-devtools library
  'theajack.github.io', 'disable-devtool',
  // Cloudflare challenge / bot-detection (triggers reload loops in iframe)
  '/cdn-cgi/',
  // LiteSpeed Cache — broad match catches all variants:
  //   /wp-content/litespeed/, /wp-content/litespeed-cache/, /litespeed/js/, etc.
  //   Also catches the guest.vary.php loader script.
  'litespeed', 'guest.vary',
]

// Inline script substrings — scripts containing any of these are removed
const BLOCKED_INLINE_PATTERNS = [
  // Frame-busting
  'top.location', 'parent.location',
  // LiteSpeed vary-cookie inline bootstrap
  'guest.vary.php', 'lscache_vary',
  // LiteSpeed lazy-load / image-optimisation reload triggers
  // The lazy-load preinit script logs "{reload:'yes'}" then calls location.reload()
  'litespeed_vary', 'litespeedOpts', 'litespeed_opt',
  'LiteSpeedCacheCDN', 'lscache_lazy', 'ls_lazy_load',
  '"reload":1', "'reload':1", '"reload":"yes"', "'reload':'yes'", 'reload_mode',
  'Start Lazy Load',
  // Explicit reload triggers tied to cache/cookie logic
  'location.reload()',
  // Ad redirector domains in inline scripts
  'satinayapii.top', 'loaptaijuw.com',
]

function sanitizeScripts($) {
  // Remove external scripts matching blocked src substrings
  $('script[src]').each((_, el) => {
    const src = $(el).attr('src') || ''
    if (BLOCKED_SCRIPT_SRCS.some(s => src.includes(s))) $(el).remove()
  })

  // Remove <link rel="preload|prefetch"> for blocked resources (prevents preloading)
  $('link[rel]').each((_, el) => {
    const rel  = $(el).attr('rel') || ''
    const href = $(el).attr('href') || ''
    if ((rel === 'preload' || rel === 'prefetch') && BLOCKED_SCRIPT_SRCS.some(s => href.includes(s))) {
      $(el).remove()
    }
  })

  // Remove inline scripts containing blocked patterns
  $('script:not([src])').each((_, el) => {
    const content = $(el).html() || ''
    if (BLOCKED_INLINE_PATTERNS.some(p => content.includes(p))) $(el).remove()
  })

  // Remove delayed execution scripts (LiteSpeed / WP Rocket / Cloudflare inline)
  $('script[type*="litespeed-javascript"]').remove()
  $('script[type*="rocketlazyloadscript"]').remove()
  $('script[data-cfasync="false"]').remove()

  // Remove <noscript> fallbacks for ad networks
  $('noscript').each((_, el) => {
    const html = $(el).html() || ''
    if (BLOCKED_SCRIPT_SRCS.some(s => html.includes(s))) $(el).remove()
  })

  // Remove <meta http-equiv="refresh"> — a browser-level reload directive that
  // bypasses all JavaScript overrides (LiteSpeed and ad-block-detection scripts
  // sometimes inject these to force a page refresh)
  $('meta').each((_, el) => {
    const equiv = ($(el).attr('http-equiv') || '').toLowerCase()
    if (equiv === 'refresh') $(el).remove()
  })

  // Remove ad iframes
  $('iframe').each((_, el) => {
    const src = $(el).attr('src') || ''
    if (BLOCKED_SCRIPT_SRCS.some(s => src.includes(s))) $(el).remove()
  })
}

// The script that gets injected into proxied pages
// Runs first inside <head> — before any site scripts — so our overrides win
const INJECTED_SCRIPT = `
<script>
(function() {
  // ── Capture real parent ref BEFORE any site script can override it ──
  const _wp_parent = window.parent;

  // ── Neutralize browser APIs abused by ads / pop-unders ──
  window.alert   = () => {};
  window.confirm = () => true;
  window.prompt  = () => '';
  window.open    = () => null;
  window.print   = () => {};

  // ── Restore right-click and defeat anti-devtools tricks ──
  // Many scanlation sites add contextmenu/selectstart/keydown listeners to
  // block right-click, text selection, and F12/devtools hotkeys.
  // We override addEventListener to silently drop those, and also nuke any
  // devtools-detection loops (repeated resize/firebug checks).
  const _addEL = EventTarget.prototype.addEventListener;
  const BLOCKED_EVENTS = new Set(['contextmenu', 'selectstart', 'copy', 'cut']);
  const BLOCKED_KEYS   = new Set(['F12', 'I', 'J', 'C', 'U']); // ctrl/shift combos
  EventTarget.prototype.addEventListener = function(type, listener, options) {
    if (BLOCKED_EVENTS.has(type)) return; // drop silently
    if (type === 'keydown' || type === 'keyup' || type === 'keypress') {
      // Wrap: let normal keys through, block only devtools-prevention combos
      const wrapped = function(e) {
        if ((e.ctrlKey || e.metaKey) && BLOCKED_KEYS.has(e.key.toUpperCase())) return;
        if (e.key === 'F12') return;
        listener.call(this, e);
      };
      return _addEL.call(this, type, wrapped, options);
    }
    return _addEL.call(this, type, listener, options);
  };
  // Also neutralise inline on* handlers set via property assignment
  // (document.oncontextmenu = function(){return false})
  for (const prop of ['oncontextmenu', 'onselectstart', 'oncopy', 'oncut']) {
    try {
      Object.defineProperty(document, prop, { set() {}, get() { return null; }, configurable: true });
    } catch(_) {}
  }
  // ── Strip 'debugger' from all dynamic code paths ──────────────────────────
  // disable-devtool on asurascans is bundled into the site's own JS and eval()'d
  // at runtime (DevTools shows it as VM#### origin).  By rewriting the code
  // before V8 ever compiles it we remove the freeze-DevTools trap at the root.
  //
  // Patterns neutralised:
  //   eval('...debugger...')                        → eval override
  //   new Function('...debugger...')                → Function proxy
  //   setInterval('debugger', 50)                   → setInterval string form
  //   setInterval(function(){debugger}, 50)         → setInterval fn.toString check
  //   timing: performance.now() around debugger     → performance.now clamp
  const _stripDbg = s => String(s).replace(/\bdebugger\b/g, '/* _ */');

  // eval override
  const _eval = window.eval;
  window.eval = function(code) {
    return _eval.call(window, typeof code === 'string' ? _stripDbg(code) : code);
  };
  try { Object.defineProperty(window.eval, 'toString', { value: () => 'function eval() { [native code] }' }); } catch(_) {}

  // Function constructor override (new Function('debugger') pattern)
  const _FC = Function;
  window.Function = new Proxy(_FC, {
    apply(T, ctx, args) {
      if (args.length) args = [...args.slice(0,-1), _stripDbg(args[args.length-1])];
      return T.apply(ctx, args);
    },
    construct(T, args) {
      if (args.length) args = [...args.slice(0,-1), _stripDbg(args[args.length-1])];
      return new T(...args);
    },
  });
  // Keep instanceof checks working
  Function.prototype = _FC.prototype;

  // setInterval / setTimeout — handle both string and function forms
  const _setInterval = window.setInterval;
  window.setInterval = function(fn, delay, ...rest) {
    if (typeof fn === 'string') fn = _stripDbg(fn);
    else if (typeof fn === 'function') {
      const src = fn.toString();
      if (src.includes('debugger') || src.includes('devtools') || src.includes('firebug')) return 0;
    }
    return _setInterval.call(this, fn, delay, ...rest);
  };
  const _setTimeout = window.setTimeout;
  window.setTimeout = function(fn, delay, ...rest) {
    if (typeof fn === 'string') fn = _stripDbg(fn);
    return _setTimeout.call(this, fn, delay, ...rest);
  };

  // Clamp performance.now() so timing-based detection sees ≤50 ms elapsed
  // even when a debugger pause actually took seconds.
  try {
    const _perfNow = performance.now.bind(performance);
    let _lastReal = _perfNow(), _lastFake = _lastReal;
    performance.now = function() {
      const real = _perfNow();
      _lastFake += Math.min(real - _lastReal, 50);
      _lastReal = real;
      return _lastFake;
    };
  } catch(_) {}
  // Same for Date.now() as a timing fallback
  try {
    const _dateNow = Date.now.bind(Date);
    let _dnLastReal = _dateNow(), _dnLastFake = _dnLastReal;
    Date.now = function() {
      const real = _dateNow();
      _dnLastFake += Math.min(real - _dnLastReal, 50);
      _dnLastReal = real;
      return _dnLastFake;
    };
  } catch(_) {}

  // ── Neutralize LiteSpeed Cache globals ─────────────────────────────────────
  // LiteSpeed's lazy-load and vary-cookie JS reads these globals at init time.
  // Pre-defining them as disabled/inert prevents the JS from doing anything
  // even if it somehow wasn't stripped by the server-side sanitizer.
  try {
    // Tell LiteSpeed the vary cookie is already set (no reload needed)
    window.litespeedOpts  = { ls_lazyload: 0, reload: 0 };
    window.lsLazyLoadInited = true;
    window.LSCWP_CFG = {};
    // Stub the lazy-load initializer so calling it is a no-op
    window.lsLazyLoadInit = function() {};
    window.LiteSpeedCacheCDN = { purge() {} };
    // Freeze so LiteSpeed's own JS can't overwrite our stubs
    for (const name of ['litespeedOpts', 'lsLazyLoadInited', 'LSCWP_CFG', 'lsLazyLoadInit']) {
      try {
        Object.defineProperty(window, name, {
          value: window[name], writable: false, configurable: false,
        });
      } catch(_) {}
    }
  } catch(_) {}

  // ── Neutralize disable-devtool globals & detection probes ──────────────────
  // Pre-freeze all known global names the library exports
  const _noopDDT = function() { return { stop() {}, cancel() {} }; };
  for (const name of ['DisableDevtool', 'disableDevtool', 'disableDevTools']) {
    try { Object.defineProperty(window, name, { value: _noopDDT, writable: false, configurable: false }); } catch(_) {}
  }

  // Size probe: devtools gap between outerWidth/Height and inner*.
  try {
    Object.defineProperty(window, 'outerWidth',  { get: () => window.innerWidth,  configurable: true });
    Object.defineProperty(window, 'outerHeight', { get: () => window.innerHeight, configurable: true });
  } catch(_) {}

  // console.clear override — library calls this when it detects devtools open
  // console.profiles / _commandLineAPI probe
  try {
    const _con = window.console;
    const _conProxy = new Proxy(_con, {
      get(t, p) {
        if (p === 'clear') return () => {};            // suppress console clears
        if (p === 'profiles' || p === '_commandLineAPI') return undefined;
        const v = t[p];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    Object.defineProperty(window, 'console', { get() { return _conProxy; }, configurable: true });
  } catch(_) {}

  // ── Block all cross-origin navigation (every vector) ────────────────────────
  // The library navigates via: window.location.href, document.location,
  // <a>.click(), form submission, and meta-refresh injection.
  // We intercept at the event level (capture phase, before browser acts on it)
  // so none of these vectors can escape to a cross-origin URL.

  // Helper: is the given URL cross-origin from the current page?
  const _isCrossOrigin = (href) => {
    try { return new URL(String(href), window.location.href).origin !== window.location.origin; }
    catch(_) { return false; }
  };

  // Block cross-origin form submissions triggered by JS (form.submit(), requestSubmit())
  // e.isTrusted is false for programmatic calls, true for real user interactions —
  // we only want to stop the library, not the user browsing the site.
  window.addEventListener('submit', function(e) {
    if (e.isTrusted) return;
    if (_isCrossOrigin(e.target?.action)) e.preventDefault();
  }, true);
  // Also intercept form.submit() which does NOT fire a submit event
  try {
    const _formSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function() {
      if (!_isCrossOrigin(this.action)) _formSubmit.call(this);
    };
  } catch(_) {}

  // Block programmatic cross-origin link clicks (a.click() from library code)
  // isTrusted=false means the click was synthesised by JavaScript, not the user.
  window.addEventListener('click', function(e) {
    if (e.isTrusted) return;
    let el = e.target;
    while (el && el.tagName !== 'A') el = el.parentElement;
    if (el && _isCrossOrigin(el.href)) e.preventDefault();
  }, true);

  // Note: we intentionally do NOT use the Chrome Navigation API here.
  // In the proxy context the iframe origin is localhost:5173, so every link
  // to the real site (e.g. asurascans.io) looks cross-origin and would be
  // blocked.  The isTrusted click + form submit listeners above are sufficient
  // to stop library-initiated navigation without affecting real user clicks.

  // MutationObserver: remove <meta http-equiv="refresh"> and cross-origin
  // <script src> tags injected dynamically after page load
  try {
    const _WP_BLOCKED_DOMAINS = ['theajack.github.io', 'disable-devtool', 'loaptaijuw.com'];
    new MutationObserver(function(mutations) {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!node.tagName) continue;
          const tag = node.tagName.toUpperCase();
          if (tag === 'META') {
            const eq = (node.getAttribute('http-equiv') || '').toLowerCase();
            if (eq === 'refresh') { node.remove(); continue; }
          }
          if (tag === 'SCRIPT') {
            const src = node.src || '';
            if (_WP_BLOCKED_DOMAINS.some(d => src.includes(d))) { node.remove(); continue; }
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch(_) {}

  // ── Defeat frame-busting detection (sites check top !== self) ──
  // Without this, some sites hide their content when they detect an iframe.
  // top.location assignment is already blocked by the sandbox attribute.
  try {
    Object.defineProperty(window, 'top', { get: () => window, configurable: false });
  } catch (_) {}

  // ── Block all in-page navigation (reload, href assignment, replace, assign) ──
  // LiteSpeed sets a cookie then calls location.reload() — this is the primary
  // cause of the flicker loop on sites like asurascans.io.
  // Ad redirect scripts do location.href = 'https://adsite.com/...' to take
  // the iframe offsite.  We silently drop all of these.
  try {
    const _locProto = Location.prototype;
    // reload / replace / assign — no-op, sealed so site scripts can't re-enable them
    for (const method of ['reload', 'replace', 'assign']) {
      try { Object.defineProperty(_locProto, method, { value: () => {}, writable: false, configurable: false }); } catch(_) {}
    }
    // history.go(0) is a common ad-block-detection reload fallback
    try {
      const _histGo = history.go.bind(history);
      history.go = function(n) { if (n !== 0) _histGo(n); };
    } catch(_) {}
    // history.pushState/replaceState to current URL is another reload vector
    try {
      const _push = history.pushState.bind(history);
      const _replace = history.replaceState.bind(history);
      history.pushState = function(s, t, url) {
        if (url == null || url === '' || url === window.location.href || url === window.location.pathname + window.location.search) return;
        _push(s, t, url);
      };
      history.replaceState = function(s, t, url) {
        if (url == null || url === '' || url === window.location.href || url === window.location.pathname + window.location.search) return;
        _replace(s, t, url);
      };
    } catch(_) {}
    // href setter is the main redirect vector
    const _origHref = Object.getOwnPropertyDescriptor(_locProto, 'href');
    if (_origHref && _origHref.set) {
      Object.defineProperty(_locProto, 'href', {
        get: _origHref.get,
        set(v) {
          try {
            const target = new URL(String(v), window.location.href);
            // Block cross-origin navigation (ad redirectors)
            if (target.origin !== window.location.origin) return;
            // Block self-reload (location.href = location.href pattern used by
            // ad-block detection scripts to force a page refresh)
            if (target.href === window.location.href) return;
            _origHref.set.call(this, v);
          } catch(_) {}
        },
        configurable: true,
      });
    }
  } catch (_) {}

  // ── Block fetch/XHR to specific disruptive endpoints ──
  // These don't need to reach the network at all; faking a 200 keeps the
  // calling script happy so it doesn't hang or retry forever.
  const WP_BLOCKED = [
    'guest.vary.php',          // LiteSpeed vary-cookie fetch → reload trigger
    '/cdn-cgi/',               // Cloudflare RUM / challenge scripts
    'satinayapii.top',         // ad redirector seen on many scanlation sites
    'loaptaijuw.com',          // ad popunder — triggers reload loop when blocked
    'theajack.github.io',      // disable-devtool beacon/check endpoint
    'disable-devtool',         // disable-devtool CDN variants
    'admin-ajax.php',          // WordPress ajax endpoint often causing CORS/flicker loops
  ];
  const _origFetch = window.fetch;
  window.fetch = function(input, init) {
    const url = typeof input === 'string' ? input
              : (input && input.url) ? input.url : String(input);
    if (WP_BLOCKED.some(p => url.includes(p))) {
      return Promise.resolve(new Response('', { status: 200 }));
    }
    return _origFetch.call(this, input, init);
  };
  const _xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    this._wpBlocked = WP_BLOCKED.some(p => String(url).includes(p));
    // Always call the real open — if blocked we'll swallow send() instead.
    // Skipping open() was causing InvalidStateError when site code called
    // setRequestHeader() before send() on the same XHR instance.
    _xhrOpen.apply(this, arguments);
  };
  const _xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function() {
    if (this._wpBlocked) {
      // Fake a successful 200 response without actually aborting.
      // If we abort(), status stays 0 and LiteSpeed's code treats that as an
      // error, enters its retry loop, and causes the crash/flicker loop.
      // Instead we override the read-only status/readyState/responseText
      // descriptors so the XHR looks like a completed 200 to calling code.
      const self = this;
      setTimeout(function() {
        try {
          Object.defineProperty(self, 'readyState',    { get: () => 4, configurable: true });
          Object.defineProperty(self, 'status',        { get: () => 200, configurable: true });
          Object.defineProperty(self, 'responseText',  { get: () => '{}', configurable: true });
          Object.defineProperty(self, 'response',      { get: () => '{}', configurable: true });
          self.dispatchEvent(new Event('load'));
          self.dispatchEvent(new Event('loadend'));
        } catch(_) {}
      }, 0);
      return;
    }
    return _xhrSend.apply(this, arguments);
  };

  let pickMode = true;
  let hoveredEl = null;

  const style = document.createElement('style');
  style.textContent = \`
    * { cursor: crosshair !important; }
    .wp-hover { outline: 2px solid #3b82f6 !important; outline-offset: 1px !important; background-color: rgba(59, 130, 246, 0.08) !important; }
    .wp-selected { outline: 2px solid #10b981 !important; outline-offset: 1px !important; background-color: rgba(16, 185, 129, 0.1) !important; }
    .wp-highlight { outline: 2px dashed #f59e0b !important; outline-offset: 1px !important; background-color: rgba(245, 158, 11, 0.08) !important; }
  \`;
  document.head.appendChild(style);

  function isStableClass(cls) {
    return cls.length > 1 && !cls.match(/^(css-|sc-|chakra-|wp-|_|js-|[a-z]{1,2}\\d)/i) && !/[a-f0-9]{6,}/.test(cls);
  }

  function trySelect(sel) {
    try { return document.querySelectorAll(sel).length; } catch(e) { return 0; }
  }

  function esc(s) {
    try { return CSS.escape(s); } catch(e) { return s; }
  }

  function generateCandidates(el) {
    const candidates = [];
    const seen = new Set();

    function add(sel, score) {
      if (seen.has(sel)) return;
      seen.add(sel);
      const count = trySelect(sel);
      if (count > 0) candidates.push({ selector: sel, count, score });
    }

    if (el.id) {
      add('#' + esc(el.id), 100);
    }

    const classes = Array.from(el.classList).filter(isStableClass);

    for (const cls of classes.slice(0, 4)) {
      add('.' + esc(cls), 80);
    }

    if (classes.length >= 2) {
      add('.' + esc(classes[0]) + '.' + esc(classes[1]), 85);
    }

    if (classes.length > 0) {
      add(el.tagName.toLowerCase() + '.' + esc(classes[0]), 75);
    }

    if (el.parentElement) {
      const parent = el.parentElement;
      const pc = Array.from(parent.classList).filter(isStableClass);
      if (pc.length > 0) {
        if (classes.length > 0) {
          add('.' + esc(pc[0]) + ' .' + esc(classes[0]), 70);
        }
        add('.' + esc(pc[0]) + ' > ' + el.tagName.toLowerCase(), 65);
      }
      if (parent.id) {
        add('#' + esc(parent.id) + ' ' + el.tagName.toLowerCase(), 72);
      }
    }

    // Score by uniqueness
    return candidates
      .map(c => ({ ...c, score: c.count === 1 ? c.score + 15 : c.score - Math.min(c.count * 1.5, 20) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 7);
  }

  function getInfo(el) {
    const attrs = {};
    for (const a of el.attributes) attrs[a.name] = a.value;
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      classes: Array.from(el.classList),
      attrs,
      text: (el.innerText || '').trim().slice(0, 150),
      candidates: generateCandidates(el),
    };
  }

  document.addEventListener('mouseover', function(e) {
    if (!pickMode) return;
    if (hoveredEl) hoveredEl.classList.remove('wp-hover');
    hoveredEl = e.target;
    if (hoveredEl && hoveredEl !== document.body && hoveredEl !== document.documentElement) {
      hoveredEl.classList.add('wp-hover');
    }
  }, { passive: true, capture: true });

  document.addEventListener('mouseout', function(e) {
    if (!pickMode) return;
    if (hoveredEl) { hoveredEl.classList.remove('wp-hover'); hoveredEl = null; }
  }, { passive: true, capture: true });

  // Handle user browsing clicks when pickMode is off
  document.addEventListener('click', function(e) {
    if (pickMode) return;
    if (!e.isTrusted) return;

    let target = e.target;
    while (target && target.tagName !== 'A' && target.tagName !== 'a') target = target.parentElement;
    
    if (target && target.hasAttribute && target.hasAttribute('href')) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      let resolvedUrl = target.href;
      try {
        const rawHref = target.getAttribute('href');
        if (rawHref) {
           resolvedUrl = new URL(rawHref, window.__WP_URL || window.location.href).href;
        }
      } catch(_) {}

      _wp_parent.postMessage({ type: 'navigate', url: resolvedUrl }, '*');
    }
  }, true);

  // Handle element selection clicks when pickMode is on
  document.addEventListener('click', function(e) {
    if (!pickMode) return;
    e.preventDefault();
    e.stopImmediatePropagation();

    let target = e.target;
    if (e.shiftKey && target.parentElement) target = target.parentElement;

    document.querySelectorAll('.wp-selected').forEach(el => el.classList.remove('wp-selected'));
    target.classList.add('wp-selected');

    _wp_parent.postMessage({
      type: 'element-clicked',
      element: getInfo(target),
      ctrlKey: e.ctrlKey || e.metaKey,
    }, '*');
  }, true);

  window.addEventListener('message', function(e) {
    const msg = e.data;
    if (!msg?.type) return;

    if (msg.type === 'set-mode') {
      pickMode = msg.mode === 'pick';
      document.body.style.cursor = pickMode ? 'crosshair' : '';
      // Re-inject cursor style
      style.textContent = pickMode
        ? \`* { cursor: crosshair !important; } .wp-hover { outline: 2px solid #3b82f6 !important; outline-offset: 1px !important; background-color: rgba(59, 130, 246, 0.08) !important; } .wp-selected { outline: 2px solid #10b981 !important; outline-offset: 1px !important; background-color: rgba(16, 185, 129, 0.1) !important; } .wp-highlight { outline: 2px dashed #f59e0b !important; outline-offset: 1px !important; background-color: rgba(245, 158, 11, 0.08) !important; }\`
        : \`.wp-hover { outline: 2px solid #3b82f6 !important; } .wp-selected { outline: 2px solid #10b981 !important; } .wp-highlight { outline: 2px dashed #f59e0b !important; }\`;
    }

    if (msg.type === 'highlight-selector') {
      document.querySelectorAll('.wp-highlight').forEach(el => el.classList.remove('wp-highlight'));
      if (msg.selector) {
        try {
          const els = document.querySelectorAll(msg.selector);
          els.forEach(el => el.classList.add('wp-highlight'));
          _wp_parent.postMessage({ type: 'selector-result', selector: msg.selector, count: els.length, fieldId: msg.fieldId || '' }, '*');
        } catch(err) {
          _wp_parent.postMessage({ type: 'selector-error', selector: msg.selector, error: err.message }, '*');
        }
      }
    }

    if (msg.type === 'test-selector') {
      try {
        const els = document.querySelectorAll(msg.selector);
        const results = Array.from(els).slice(0, 20).map(el => ({
          text: (el.innerText || '').trim().slice(0, 100),
          html: el.outerHTML.slice(0, 300),
          attrs: Object.fromEntries(Array.from(el.attributes).map(a => [a.name, a.value])),
        }));
        _wp_parent.postMessage({ type: 'test-selector-result', selector: msg.selector, fieldId: msg.fieldId || '', count: els.length, results }, '*');
      } catch(err) {
        _wp_parent.postMessage({ type: 'test-selector-error', selector: msg.selector, fieldId: msg.fieldId || '', error: err.message }, '*');
      }
    }

    if (msg.type === 'inspect-selector') {
      try {
        function buildTree(el, depth) {
          if (!el || depth > 5) return null;
          const attrs = {};
          for (const a of el.attributes) {
            // Skip style and event handlers — they're noise
            if (a.name !== 'style' && !a.name.startsWith('on')) {
              attrs[a.name] = a.value.slice(0, 150);
            }
          }
          // Direct text only (not descendant text), so the label stays readable
          const directText = Array.from(el.childNodes)
            .filter(n => n.nodeType === 3)
            .map(n => (n.textContent || '').trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 80);
          return {
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            classes: Array.from(el.classList),
            attrs,
            text: directText,
            children: Array.from(el.children)
              .slice(0, 14)
              .map(c => buildTree(c, depth + 1))
              .filter(Boolean),
          };
        }
        // Return first 2 matched items so the user can see if structure is consistent
        const items = Array.from(document.querySelectorAll(msg.selector)).slice(0, 2);
        _wp_parent.postMessage({
          type: 'selector-inspection',
          selector: msg.selector,
          items: items.map(item => buildTree(item, 0)),
        }, '*');
      } catch(e) {}
    }
  });

  _wp_parent.postMessage({ type: 'page-ready' }, '*');
})();
</script>
`

app.get('/api/proxy', async (req, res) => {
  const targetUrl = req.query.url
  if (!targetUrl) return res.status(400).json({ error: 'Missing url parameter' })

  try {
    const response = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Accept-Encoding': 'gzip, deflate, br',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
      },
      maxRedirects: 5,
      timeout: 15000,
      responseType: 'text',
      httpsAgent,
    })

    // Parse with cheerio so we can surgically remove hostile scripts
    const $ = cheerio.load(response.data)

    // 1. Remove ad/tracker scripts and frame-busting inline scripts
    sanitizeScripts($)

    // 1b. Undo LiteSpeed lazy-loading transforms so images render immediately
    //     without the flicker caused by mass data-src→src swaps at scroll time.
    //
    //     LiteSpeed replaces src with a 1px placeholder and stores the real URL
    //     in data-src / data-bg.  We reverse that here so the browser loads the
    //     real images on first paint, and the LiteSpeed lazy-load JS has nothing
    //     left to do (so its {reload:'yes'} code path never fires).
    normalizeLazyImages($)
    // Remove lazy loading classes that trigger delayed hydration scripts
    $('.lazyload, .lazy').removeClass('lazyload lazy')
    // Remove loading="lazy" so the browser doesn't defer images at all
    $('img[loading="lazy"]').removeAttr('loading')
    // Note: BLOCKED_SCRIPT_SRCS now includes 'litespeed' (broad), so all
    // LiteSpeed script tags are already removed by sanitizeScripts() above.

    // 2. Inject <base> tag so relative URLs resolve correctly
    const headEl = $('head')
    if (headEl.length) {
      headEl.prepend(`<base href="${targetUrl}">`)
    } else {
      $('html').prepend(`<head><base href="${targetUrl}"></head>`)
    }

    // 3. Inject our interaction script as the very first thing in <head>
    //    Using prepend again pushes it before the <base>, so we use append-to-start trick:
    const wpUrlScript = `<script>window.__WP_URL = ${JSON.stringify(targetUrl)};</script>`
    $('head').children('base').after(wpUrlScript + INJECTED_SCRIPT)

    const html = $.html()

    // Strip headers that prevent iframe embedding
    res.removeHeader('X-Frame-Options')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.send(html)
  } catch (err) {
    console.error('Proxy error:', err.message)
    res.status(500).send(`
      <html><body style="background:#0d0d0f;color:#e2e2e6;font-family:monospace;padding:2rem">
        <h3 style="color:#f87171">Failed to load page</h3>
        <p>${err.message}</p>
        <p style="color:#6b7280">The site may be blocking requests, or there may be a network issue.</p>
        <script>window.parent.postMessage({ type: 'iframe-error', message: '${err.message.replace(/'/g, "\\'")}' }, '*')</script>
      </body></html>
    `)
  }
})

// ── Shared helpers ──────────────────────────────────────────────────────────

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
}

async function fetchPage(url) {
  const res = await axios.get(url, {
    headers: FETCH_HEADERS,
    maxRedirects: 5,
    timeout: 20000,
    responseType: 'text',
    httpsAgent,
  })
  return res.data
}

// Swap lazy-load attributes to their canonical counterparts so extraction
// works regardless of whether images are eagerly or lazily loaded.
function normalizeLazyImages($) {
  $('img[data-src]').each((_, el) => {
    const real = $(el).attr('data-src')
    if (real) { $(el).attr('src', real); $(el).removeAttr('data-src') }
  })
  $('img[data-litespeed-src]').each((_, el) => {
    const real = $(el).attr('data-litespeed-src')
    if (real) { $(el).attr('src', real); $(el).removeAttr('data-litespeed-src') }
  })
  $('img[data-lazy-src]').each((_, el) => {
    const real = $(el).attr('data-lazy-src')
    if (real) { $(el).attr('src', real); $(el).removeAttr('data-lazy-src') }
  })
  $('img[data-srcset], source[data-srcset]').each((_, el) => {
    const real = $(el).attr('data-srcset')
    if (real) { $(el).attr('srcset', real); $(el).removeAttr('data-srcset') }
  })
  $('source[data-src]').each((_, el) => {
    const real = $(el).attr('data-src')
    if (real) { $(el).attr('srcset', real); $(el).removeAttr('data-src') }
  })
}

function applyParseFunction(value, parse) {
  if (!parse || value == null) return value
  const str = String(value)
  switch (parse.fn) {
    case 'extractNumber': {
      const m = str.match(/\d+(?:\.\d+)?/)
      return m ? parseFloat(m[0]) : 0
    }
    case 'regex': {
      if (!parse.pattern) return str
      const m = str.match(new RegExp(parse.pattern))
      const g = parse.group ?? 1
      return (m && m[g] != null) ? m[g] : str
    }
    case 'parseDate': {
      const d = new Date(str)
      return isNaN(d.getTime()) ? 0 : d.getTime()
    }
    default: return str
  }
}

function getSortKey(item, byField, subFields) {
  const raw = byField ? (item[byField] ?? null) : (item.value ?? null)
  if (raw == null) return ''
  const parseFunc = byField ? subFields?.[byField]?.parse : null
  return parseFunc ? applyParseFunction(String(raw), parseFunc) : raw
}

function applyTransforms(items, transforms, subFields, fieldName, state) {
  if (!transforms || transforms.length === 0) return items
  let result = items
  for (const t of transforms) {
    switch (t.type) {
      case 'limit':
        result = result.slice(0, t.n ?? result.length)
        break
      case 'limitFromEnd':
        result = result.slice(-(t.n ?? result.length))
        break
      case 'sort': {
        const desc = t.direction === 'desc'
        result = [...result].sort((a, b) => {
          const ka = getSortKey(a, t.by, subFields)
          const kb = getSortKey(b, t.by, subFields)
          if (ka < kb) return desc ? 1 : -1
          if (ka > kb) return desc ? -1 : 1
          return 0
        })
        break
      }
      case 'novelOnly': {
        if (!state || !t.trackBy) break
        const stateKey = `${fieldName}.seen`
        if (!state[stateKey]) state[stateKey] = new Set()
        const seen = state[stateKey]
        result = result.filter(item => {
          const key = String(item[t.trackBy] ?? '')
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        break
      }
    }
  }
  return result
}

// ── JS-hydration fallback registry ─────────────────────────────────────────
// When a CSS selector finds nothing in the static HTML, these patterns allow
// the extractor to silently mine embedded <script> JSON blobs instead.

const JS_HYDRATION_PATTERNS = [
  // Madara theme / ts-reader: ts_reader.run({ sources: [{ images: [...] }] })
  {
    scriptRegex:    /ts_reader\.run\s*\(/,
    scriptJsonFn:   'ts_reader.run',
    scriptJsonPath: 'sources.0.images',
    extractHint:    'attr',
    attributeHint:  'src',
  },
]

function _extractBalancedBraces(text, start) {
  let depth = 0, inString = false, escape = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (escape)             { escape = false; continue }
    if (c === '\\' && inString) { escape = true;  continue }
    if (c === '"')          { inString = !inString; continue }
    if (inString)           continue
    if (c === '{')          depth++
    else if (c === '}') { depth--; if (depth === 0) return text.substring(start, i + 1) }
  }
  return null
}

function _extractScriptJsonArray(scriptContent, fnName, jsonPath) {
  const escaped = fnName ? fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\(' : '\\('
  const startMatch = scriptContent.match(new RegExp(escaped))
  if (!startMatch) return []
  const jsonStart = scriptContent.indexOf('{', startMatch.index + startMatch[0].length - 1)
  if (jsonStart < 0) return []
  const jsonStr = _extractBalancedBraces(scriptContent, jsonStart)
  if (!jsonStr) return []
  let parsed
  try { parsed = JSON.parse(jsonStr) } catch { return [] }
  let cur = parsed
  for (const seg of (jsonPath || '').split('.')) {
    if (cur == null) return []
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[parseInt(seg, 10)]
    else if (typeof cur === 'object')             cur = cur[seg]
    else return []
  }
  if (Array.isArray(cur))      return cur.filter(s => typeof s === 'string')
  if (typeof cur === 'string') return [cur]
  return []
}

function _tryJsHydrationFallback($, extract, attribute) {
  for (const p of JS_HYDRATION_PATTERNS) {
    if (p.extractHint   && extract   !== p.extractHint)   continue
    if (p.attributeHint && attribute !== p.attributeHint) continue
    let result = []
    $('script:not([src])').each((_, el) => {
      if (result.length) return
      const content = $(el).html() || ''
      if (p.scriptRegex.test(content)) {
        result = _extractScriptJsonArray(content, p.scriptJsonFn, p.scriptJsonPath)
      }
    })
    if (result.length) return result
  }
  return null
}

function extractFromCheerio($, blueprint, state = {}) {
  const result = {}
  for (const [fieldName, def] of Object.entries(blueprint || {})) {
    if (def.type === 'list') {
      const items = []
      const nodes = $(def.selector)

      if (nodes.length === 0 && def.selector && (!def.fields || Object.keys(def.fields).length === 0)) {
        // Selector found nothing — try JS-hydration fallback
        const fallback = _tryJsHydrationFallback($, def.extract, def.attribute)
        if (fallback) items.push(...fallback)
      } else {
        nodes.each((_, el) => {
          if (!def.fields || Object.keys(def.fields).length === 0) {
            // Flat list format
            if (def.extract === 'attr') items.push($(el).attr(def.attribute) || null)
            else if (def.extract === 'html') items.push($(el).html()?.trim() || null)
            else items.push($(el).text()?.trim() || null)
          } else {
            // Object format (with sub-fields)
            const item = {}
            for (const [subName, subDef] of Object.entries(def.fields)) {
              const subEl = subDef.selector ? $(el).find(subDef.selector) : $(el)
              if (subDef.extract === 'attr') item[subName] = subEl.attr(subDef.attribute) || null
              else if (subDef.extract === 'html') item[subName] = subEl.html()?.trim() || null
              else item[subName] = subEl.text()?.trim() || null
            }
            items.push(item)
          }
        })
      }
      result[fieldName] = applyTransforms(items, def.transforms, def.fields, fieldName, state)
    } else {
      const el = $(def.selector).first()
      if (el.length === 0) {
        // Selector found nothing — try JS-hydration fallback
        const fallback = _tryJsHydrationFallback($, def.extract, def.attribute)
        if (fallback && fallback.length > 0) {
          result[fieldName] = fallback.length === 1 ? fallback[0] : fallback
        } else {
          result[fieldName] = null
        }
      } else {
        if (def.extract === 'attr') result[fieldName] = el.attr(def.attribute) || null
        else if (def.extract === 'html') result[fieldName] = el.html()?.trim() || null
        else result[fieldName] = el.text()?.trim() || null
      }
    }
  }
  return result
}


// ── /api/extract — single-page extraction ───────────────────────────────────

app.post('/api/extract', async (req, res) => {
  const { url, blueprint } = req.body
  if (!url || !blueprint) return res.status(400).json({ error: 'Missing url or blueprint' })
  try {
    const html = await fetchPage(url)
    const $ = cheerio.load(html)
    normalizeLazyImages($)
    res.json(extractFromCheerio($, blueprint))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── /api/run-pipeline — full pipeline execution with SSE progress ────────────
//
// Streams Server-Sent Events as each step runs so the UI can show live progress.
// Event types:
//   step-start        { stepId, label, url? }
//   step-done         { stepId, result }
//   step-error        { stepId, error }
//   follow-start      { stepId, label, total }
//   follow-item-start { stepId, index, url }
//   follow-item-done  { stepId, index, url, result, completed, total }
//   follow-item-error { stepId, index, url, error, completed, total }
//   follow-done       { stepId, completed, errors }
//   done              { stepResults }
//   error             { message }

app.post('/api/run-pipeline', async (req, res) => {
  const { pipeline, options = {} } = req.body
  const { concurrency = 3, limit = 0 } = options

  if (!pipeline?.steps?.length) {
    return res.status(400).json({ error: 'Missing pipeline steps' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no') // disable nginx buffering if present
  res.flushHeaders()

  const send = (event, data) => {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) } catch (_) {}
  }

  let aborted = false
  res.on('close', () => { aborted = true })

  const stepResults = {}

  try {
    stepResults["DEBUG"] = pipeline.steps.length;
    for (const step of pipeline.steps) {
      stepResults["TYPE_" + step.id] = step.type;
      console.log("STEP TYPE: ", step.type);
      if (aborted) break

      if (step.type === 'page') {
        send('step-start', { stepId: step.id, label: step.label, url: step.url })
        try {
          const html = await fetchPage(step.url)
          const $ = cheerio.load(html)
          normalizeLazyImages($)
          const result = extractFromCheerio($, step.fields || {})
          stepResults[step.id] = result
          send('step-done', { stepId: step.id, result })
        } catch (err) {
          send('step-error', { stepId: step.id, error: err.message })
          stepResults[step.id] = { _error: err.message }
        }

      } else if (step.type === 'follow') {
        console.log("FOLLOW STEP START", { step, sourceDataParams: step.from });
        const from = step.from || {}
        const sourceData = stepResults[from.step] ?? {}
        // If the source step was itself a follow step its result is an array of
        // per-page objects — flatten the named list across all of those objects.
        const listItems = Array.isArray(sourceData)
          ? sourceData.flatMap(item => Array.isArray(item?.[from.list]) ? item[from.list] : [])
          : (Array.isArray(sourceData[from.list]) ? sourceData[from.list] : [])
        const urlField = from.urlField // Empty string for flat lists
        const urls = urlField ? listItems.map(item => item[urlField]) : listItems
        const validUrls = urls.filter(u => u && typeof u === 'string')
        const targets = limit > 0 ? validUrls.slice(0, limit) : validUrls

        send('follow-start', { stepId: step.id, label: step.label, total: targets.length })

        if (targets.length === 0) {
          send('follow-done', { stepId: step.id, completed: 0, errors: 0 })
          stepResults[step.id] = []
          continue
        }

        const itemResults = new Array(targets.length).fill(null)
        let completed = 0
        let errors = 0
        const queue = targets.map((url, index) => ({ url, index }))

        const worker = async () => {
          while (queue.length > 0 && !aborted) {
            const task = queue.shift()
            if (!task) break
            const { url, index } = task
            send('follow-item-start', { stepId: step.id, index, url })
            try {
              const html = await fetchPage(url)
              const $ = cheerio.load(html)
              normalizeLazyImages($)
              const result = extractFromCheerio($, step.fields || {})
              itemResults[index] = { url, ...result }
              completed++
              send('follow-item-done', { stepId: step.id, index, url, result, completed, total: targets.length })
            } catch (err) {
              itemResults[index] = { url, _error: err.message }
              completed++
              errors++
              send('follow-item-error', { stepId: step.id, index, url, error: err.message, completed, total: targets.length })
            }
          }
        }

        await Promise.all(
          Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
        )

        stepResults[step.id] = itemResults.filter(Boolean)
        send('follow-done', { stepId: step.id, completed, errors })
      }
    }

    send('done', { stepResults })
  } catch (err) {
    send('error', { message: err.message })
  } finally {
    res.end()
  }
})

app.listen(PORT, () => {
  console.log(`Proxy server running on http://localhost:${PORT}`)
})
