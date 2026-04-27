/**
 * .human Extension — Content Script v2.24
 *
 * Changes from v2.23 (v2.24):
 *   ALGORITHMIC POST HIDING — FIXES:
 *   1. Ad regex: the "•" next to "Ad" is a CSS pseudo-element, not
 *      text. Pattern changed from /•\s*Ad\b/ to /Ad\s*More options/
 *      since every ad article ends its header with "More options"
 *      right after "Ad".
 *   2. Observer scope: bodyObserver watched document.body with
 *      subtree:false, which never fires for articles mounted deep in
 *      the feed tree. Split off a dedicated humanArticleObserver
 *      scoped to <main> with subtree:true and a debounced
 *      "did any mutation add an article?" gate, so pagination
 *      articles get filtered as they mount.
 *   3. Safety net widened from 10 × 500ms (5s) to 20 × 500ms (10s)
 *      to cover slower hydration paths.
 *   4. Functions renamed to human*-prefix and assigned to
 *      window.__humanHide / __humanUnhide for isolated-world debug
 *      access, plus a `[.human filter] hid N` log line per sweep.
 *
 * Changes from v2.22 (v2.23):
 *   ALGORITHMIC POST HIDING — initial implementation (superseded above).
 *
 * Changes from v2.21 (v2.22):
 *   FEED SWAP PLUMBING — humanReinit() now posts a
 *   {source: 'human', type: 'reset-feed-swap'} message on the window so
 *   injected.js can clear its cached Following-query name and pagination
 *   cursor on account switch. Without this, the new account would reuse
 *   the previous account's Following cursor / cached query doc_id.
 *
 * Changes from v2.20 (v2.21):
 *   ACCOUNT SWITCH FIX — handle Instagram's in-page account switcher without
 *   a full reload. v2.20's init() ran once at document_start; clicking
 *   Switch in the sidebar swaps accounts via React router, replacing the
 *   nav subtree and mounting a fresh feed DOM, which left our MutationObserver
 *   attached to the stale body and our nav entry orphaned.
 *
 *   Fix: poll document.cookie for ds_user_id once per second; on change,
 *   disconnect the body observer, remove the orphaned #human-nav-entry, and
 *   re-run init(). init() is now split so one-time global setup (route
 *   watcher, search interception, tracking scroll listener, history
 *   monkey-patches, ds_user_id poller) runs exactly once per page load,
 *   while DOM injections and enforcement can safely re-run.
 *
 *   Also: injectStyles now guards on #human-styles to prevent duplicates.
 */

'use strict';

const origSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  if (key === 'human_stories_json') {
    console.log('[.human STORAGE WRITE]', {
      valueType: typeof value,
      isNullString: value === 'null',
      length: typeof value === 'string' ? value.length : 'N/A',
    });
    console.trace('[.human STORAGE WRITE] trace');
  }
  return origSetItem(key, value);
};

(function redirectToFollowing() {
  try {
    const enabled = localStorage.getItem('humanEnabled') !== 'false';
    if (!enabled) return;
    if (window.location.pathname !== '/') return;
    if (window.location.search.includes('variant=following')) return;

    const rawJSON = localStorage.getItem('human_stories_json');
    const hasStoriesJSON = rawJSON && rawJSON !== 'null' && rawJSON.length > 10;
    const alreadyCapturing = sessionStorage.getItem('human_capturing_template');
    if (!hasStoriesJSON && !alreadyCapturing) {
      sessionStorage.setItem('human_capturing_template', '1');
      console.log('[.human] capture mode — loading / to capture stories JSON');
      return;
    }

    sessionStorage.removeItem('human_capturing_template');
    window.location.replace('/?variant=following');
  } catch (e) {}
})();

(function setBodyClassEarly() {
  try {
    const enabled = localStorage.getItem('humanEnabled') !== 'false';
    const apply = () => {
      if (!document.body) return setTimeout(apply, 10);
      if (enabled) document.body.classList.add('human-active');
    };
    apply();
  } catch (e) {}
})();

let humanStoryTransitioning = false;

function performStoryTransition(nextUser) {
  console.log('[.human] performStoryTransition called for', nextUser);
  let storyUrl = `/stories/${nextUser}/`;

  try {
    const storiesJson = localStorage.getItem('human_stories_json');
    if (storiesJson) {
      const data = JSON.parse(storiesJson);
      const tray = data?.xdt_api__v1__feed__reels_tray?.tray || [];
      const userTray = tray.find(t => t?.user?.username === nextUser);

      if (userTray) {
        const mediaId = userTray.latest_reel_media || userTray.user?.latest_reel_media;
        if (mediaId) {
          storyUrl = `/stories/${nextUser}/${mediaId}/`;
          console.log('[.human] chain advance with media ID →', nextUser, mediaId);
        } else {
          console.warn('[.human] userTray found but no latest_reel_media; userTray keys:', Object.keys(userTray));
        }
      } else {
        console.warn('[.human] userTray not found for', nextUser);
      }
    }
  } catch (e) {
    console.warn('[.human] could not resolve media ID, using fallback URL:', e.message);
  }

  console.log('[.human] navigating →', storyUrl);

  const a = document.createElement('a');
  a.href = storyUrl;
  a.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(a);

  const evt = new MouseEvent('click', {
    view: window,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  a.dispatchEvent(evt);

  setTimeout(() => a.remove(), 50);
}

function cleanupStaleTransitions() {
  document.body.classList.remove('human-story-sliding-in');
}

function throttle(fn, wait) {
  let pending = false;
  let lastRun = 0;
  return function (...args) {
    const now = Date.now();
    const remaining = wait - (now - lastRun);
    if (remaining <= 0) {
      lastRun = now;
      fn.apply(this, args);
    } else if (!pending) {
      pending = true;
      setTimeout(() => {
        pending = false;
        lastRun = Date.now();
        fn.apply(this, args);
      }, remaining);
    }
  };
}

function preloadNextStoryMedia() {
  try {
    const chainStr = sessionStorage.getItem('human_story_chain');
    const indexStr = sessionStorage.getItem('human_story_chain_index');
    if (!chainStr || !indexStr) return;

    const chain = JSON.parse(chainStr);
    const nextIdx = parseInt(indexStr, 10) + 1;
    if (nextIdx >= chain.length) return;

    const nextUser = chain[nextIdx];
    if (!nextUser) return;

    const storiesJson = localStorage.getItem('human_stories_json');
    if (!storiesJson) return;

    const data = JSON.parse(storiesJson);
    const tray = (data && data.xdt_api__v1__feed__reels_tray && data.xdt_api__v1__feed__reels_tray.tray) || [];
    const nextUserTray = tray.find(t => t && t.user && t.user.username === nextUser);
    if (!nextUserTray) return;

    const firstStory = nextUserTray.items && nextUserTray.items[0];
    if (!firstStory) return;

    let mediaUrl = null;
    let isVideo = false;
    if (firstStory.video_versions && firstStory.video_versions.length > 0) {
      mediaUrl = firstStory.video_versions[0].url;
      isVideo = true;
    } else if (firstStory.image_versions2 && firstStory.image_versions2.candidates && firstStory.image_versions2.candidates.length > 0) {
      mediaUrl = firstStory.image_versions2.candidates[0].url;
    }
    if (!mediaUrl) return;

    if (window._humanPrefetchedUrl === mediaUrl) return;
    window._humanPrefetchedUrl = mediaUrl;

    const oldPrefetch = document.getElementById('human-prefetch-media');
    if (oldPrefetch) oldPrefetch.remove();

    const el = document.createElement(isVideo ? 'video' : 'img');
    el.id = 'human-prefetch-media';
    el.src = mediaUrl;
    el.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
    if (isVideo) {
      el.preload = 'auto';
      el.muted = true;
    }
    document.body.appendChild(el);

    console.log('[.human prefetch] warmed', isVideo ? 'video' : 'image', 'for', nextUser);
  } catch (e) {}
}

let humanUrlLastPath = window.location.pathname + window.location.search;
let humanLastPrefetch = 0;

function humanMaybeRedirect() {
  if (humanStoryTransitioning) return;
  const enabled = localStorage.getItem('humanEnabled') !== 'false';
  if (!enabled) return;

  const currentPath = window.location.pathname + window.location.search;
  if (currentPath === humanUrlLastPath) return;

  const prevPath = humanUrlLastPath;
  humanUrlLastPath = currentPath;

  updateDMBodyClass();
  updateFollowingBodyClass();
  updateOwnProfileClass();
  cleanupStaleTransitions();

  hideAllMetrics();
  setTimeout(hideAllMetrics, 300);
  setTimeout(hideAllMetrics, 1000);
  setTimeout(hideAllMetrics, 2500);

  const leftStory = prevPath.startsWith('/stories/') && !currentPath.startsWith('/stories/');
  const leftStoryToHome = leftStory && window.location.pathname === '/';

  if (leftStory && !leftStoryToHome) {
    sessionStorage.removeItem('human_story_chain');
    sessionStorage.removeItem('human_story_chain_index');
    console.log('[.human] left stories to non-home destination, cleared chain');
  }

  if (leftStoryToHome) {
    try {
      const chainStr = sessionStorage.getItem('human_story_chain');
      const indexStr = sessionStorage.getItem('human_story_chain_index');
      if (chainStr && indexStr) {
        const chain = JSON.parse(chainStr);
        const idx = parseInt(indexStr, 10) + 1;
        if (idx < chain.length) {
          const nextUser = chain[idx];
          sessionStorage.setItem('human_story_chain_index', String(idx));
          console.log('[.human] chain dispatcher → performStoryTransition for', nextUser);
          performStoryTransition(nextUser);
          humanUrlLastPath = window.location.pathname + window.location.search;
          return;
        } else {
          sessionStorage.removeItem('human_story_chain');
          sessionStorage.removeItem('human_story_chain_index');
          console.log('[.human] chain complete, returning to Following');
          window.history.replaceState({}, '', '/?variant=following');
          window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
          humanUrlLastPath = '/?variant=following';
          return;
        }
      }
    } catch (e) {}
  }

  if (currentPath.startsWith('/stories/')) {
    try {
      const username = currentPath.split('/')[2];
      const chainStr = sessionStorage.getItem('human_story_chain');
      if (chainStr) {
        const chain = JSON.parse(chainStr);
        const idx = chain.indexOf(username);
        if (idx >= 0) {
          sessionStorage.setItem('human_story_chain_index', String(idx));
        }
      }
    } catch (e) {}
    preloadNextStoryMedia();
  }

  if (window.location.pathname === '/' && !window.location.search.includes('variant=following')) {
    console.log('[.human] soft-nav landed on /, redirecting to Following');
    window.history.replaceState({}, '', '/?variant=following');
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    humanUrlLastPath = '/?variant=following';
  }

  if (currentPath.includes('variant=following') && !prevPath.includes('variant=following')) {
    humanHideAlgorithmicPosts();
  }

  if (currentPath.includes('variant=following')) {
    mountRail();
    renderStoriesRail();
    setTimeout(() => { mountRail(); renderStoriesRail(); }, 300);
    setTimeout(() => { mountRail(); renderStoriesRail(); }, 1000);
    setTimeout(mountRail, 2500);
    setupRailGuard();
  }

  if (!currentPath.includes('variant=following')) {
    const rail = document.getElementById('human-stories-rail');
    if (rail) rail.remove();
  }
}

(function installUrlHooks() {
  const origPushState = history.pushState.bind(history);
  const origReplaceState = history.replaceState.bind(history);

  history.pushState = function (...args) {
    origPushState(...args);
    setTimeout(humanMaybeRedirect, 0);
  };

  history.replaceState = function (...args) {
    origReplaceState(...args);
    setTimeout(humanMaybeRedirect, 0);
  };

  window.addEventListener('popstate', () => setTimeout(humanMaybeRedirect, 0));
})();

setInterval(() => {
  humanMaybeRedirect();

  if (window.location.pathname.startsWith('/stories/')) {
    const now = Date.now();
    if (now - humanLastPrefetch > 3000) {
      preloadNextStoryMedia();
      humanLastPrefetch = now;
    }
  }
}, 400);

window.__humanStoriesJSON = null;

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (!event.data || event.data.source !== 'human') return;

  if (event.data.type === 'stories-json') {
    if (!event.data.data || !event.data.data.xdt_api__v1__feed__reels_tray) {
      console.log('[.human stories JSON] ignoring empty/null payload');
      return;
    }

    window.__humanStoriesJSON = event.data.data;

    try {
      const serialized = JSON.stringify(event.data.data);
      localStorage.setItem('human_stories_json', serialized);
      console.log('[.human stories JSON] persisted, size:', serialized.length);
      const existingRail = document.getElementById('human-stories-rail');
      if (existingRail) {
        existingRail.removeAttribute('data-human-rendered');
        existingRail.removeAttribute('data-human-sig');
      }
    } catch (e) {
      console.log('[.human stories JSON] persist error:', e.message);
    }

    if (window.location.search.includes('variant=following')) {
      try {
        renderStoriesRail();
        console.log('[.human stories JSON] triggered rail re-render with fresh data');
      } catch (e) {
        console.log('[.human stories JSON] re-render error:', e.message);
      }
    }

    const trayRender = event.data.data.xdt_api__v1__feed__reels_tray.tray;
    if (Array.isArray(trayRender) && trayRender[0]) {
      const item = trayRender[0];
      console.log('[.human RENDER] top-level keys:', Object.keys(item));
      const seenKeys = Object.keys(item).filter(k => /seen|view|read|expir|latest/i.test(k));
      const seenValues = {};
      seenKeys.forEach(k => { seenValues[k] = item[k]; });
      console.log('[.human RENDER] seen fields:', JSON.stringify(seenValues));
      if (Array.isArray(item.items) && item.items[0]) {
        console.log('[.human RENDER] items[0] keys:', Object.keys(item.items[0]));
        console.log('[.human RENDER] items[0] sample:', JSON.stringify(item.items[0]).slice(0, 2500));
      }
      const samples = trayRender.slice(0, 10).map(x => ({
        username: x.user && x.user.username,
        seen: x.seen,
        latest_reel_media: x.latest_reel_media,
        seen_timestamp: x.reel_media_seen_timestamp,
      }));
      console.log('[.human RENDER] first 10 users:', JSON.stringify(samples));
    }

    const tray = event.data.data && event.data.data.xdt_api__v1__feed__reels_tray
      && event.data.data.xdt_api__v1__feed__reels_tray.tray;
    if (Array.isArray(tray) && tray[0]) {
      console.log('[.human SHAPE] tray length:', tray.length);
      console.log('[.human SHAPE] item[0] top-level keys:', Object.keys(tray[0]));
      console.log('[.human SHAPE] item[0] user keys:', Object.keys(tray[0].user || {}));
      console.log('[.human SHAPE] item[0].user sample:', JSON.stringify(tray[0].user, null, 2).slice(0, 1500));
      if (Array.isArray(tray[0].items) && tray[0].items[0]) {
        console.log('[.human SHAPE] item[0].items[0] keys:', Object.keys(tray[0].items[0]));
        console.log('[.human SHAPE] item[0].items[0] sample:', JSON.stringify(tray[0].items[0], null, 2).slice(0, 2000));
      }
      const seenRelatedKeys = Object.keys(tray[0]).filter(k => /seen|view|read/i.test(k));
      console.log('[.human SHAPE] seen-related keys on tray item:', seenRelatedKeys);
    }

    if (sessionStorage.getItem('human_capturing_template')) {
      sessionStorage.removeItem('human_capturing_template');
      console.log('[.human] stories JSON captured, redirecting to Following');
      setTimeout(() => window.location.replace('/?variant=following'), 200);
    }
  }
});

const HUMAN = {
  settings: {
    hide_pressure: true,      // §4
    disable_autoplay: true,   // §5
    consent_parity: true,     // §6
  },
  isInstagram: false,
  sessionStart: Date.now(),
  auditChain: [],
  trackingEvents: 0,
  scrollMax: 0,
  beaconCount: 0,
};

// ═════════════════════════════════════════════════════════════
// §10 AUDIT
// ═════════════════════════════════════════════════════════════

async function hashString(str) {
  try {
    const buf = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  } catch (e) { return 'nohash'; }
}

async function auditLog(kind, rule, action, detail) {
  const prev = HUMAN.auditChain.length ? HUMAN.auditChain[HUMAN.auditChain.length - 1].hash : 'genesis';
  const entry = { kind, rule, action, detail: detail || '', ts: Date.now(), host: location.hostname, prev };
  entry.hash = await hashString(JSON.stringify(entry));
  HUMAN.auditChain.push(entry);
  if (HUMAN.auditChain.length % 10 === 0) {
    try { chrome.storage.local.set({ human_audit: HUMAN.auditChain.slice(-200) }); } catch (e) {}
  }
}

const logFix = (rule, action, detail) => auditLog('fix', rule, action, detail);

// ═════════════════════════════════════════════════════════════
// BOOTSTRAP
// ═════════════════════════════════════════════════════════════

try {
  chrome.storage.local.get(['humanEnabled'], (result) => {
    const enabled = result.humanEnabled !== false;
    try { localStorage.setItem('humanEnabled', enabled ? 'true' : 'false'); } catch (e) {}
    chrome.storage.sync.get('human_settings', (data) => {
      if (data && data.human_settings) HUMAN.settings = { ...HUMAN.settings, ...data.human_settings };
      init(enabled);
    });
  });
} catch (e) { init(true); }

let _humanOneTimeSetupDone = false;
let _humanEnabled = true;

function init(enabled) {
  _humanEnabled = enabled;
  HUMAN.isInstagram = location.hostname.includes('instagram.com');
  if (!HUMAN.isInstagram) return;

  const start = () => {
    if (!document.body) { requestAnimationFrame(start); return; }
    setBodyClass(enabled);
    updateDMBodyClass();
    updateFollowingBodyClass();
    updateOwnProfileClass();
    injectStyles();
    injectToggle(enabled);

    if (!enabled) return;

    document.documentElement.classList.add('human-on');
    buildSettingsTab();
    buildSearchOverlay();
    setupEnforcement();

    humanHideAlgorithmicPosts();
    hideFollowingHeader();
    setTimeout(hideFollowingHeader, 500);
    setTimeout(hideFollowingHeader, 1500);
    setTimeout(hideAllMetrics, 500);
    setTimeout(hideAllMetrics, 2000);
    mountRail();
    renderStoriesRail();
    setTimeout(() => { mountRail(); renderStoriesRail(); }, 500);
    setTimeout(() => { mountRail(); renderStoriesRail(); }, 2000);
    humanStartHideSafetyNet();
    humanWaitForMainAndObserve();

    if (!_humanOneTimeSetupDone) {
      _humanOneTimeSetupDone = true;
      setupTrackingDetection();
      setupSearchInterception();
      setupRouteWatcher();
      setupAccountSwitchDetection();
      interceptHomeNavigation();
      setupRailGuard();
      setupRailSafetyNet();
    }
  };
  start();
}

function humanReinit(reason) {
  console.log('[.human] reinit:', reason);
  if (bodyObserver) { bodyObserver.disconnect(); bodyObserver = null; }
  if (humanArticleObserver) { humanArticleObserver.disconnect(); humanArticleObserver = null; }
  if (humanHideInterval) { clearInterval(humanHideInterval); humanHideInterval = null; }
  if (humanMainPollHandle) { clearTimeout(humanMainPollHandle); humanMainPollHandle = null; }
  init(_humanEnabled);
}

function setupAccountSwitchDetection() {
  const readUserId = () => (document.cookie.match(/ds_user_id=(\d+)/) || [])[1];
  let lastUserId = readUserId();
  setInterval(() => {
    const currentUserId = readUserId();
    if (currentUserId && currentUserId !== lastUserId) {
      console.log('[.human] account switch detected:', lastUserId, '→', currentUserId);
      lastUserId = currentUserId;
      humanReinit('account switch');
    }
  }, 1000);
}

// ═════════════════════════════════════════════════════════════
// STYLES
// ═════════════════════════════════════════════════════════════

function injectStyles() {
  if (document.getElementById('human-styles')) return;
  const style = document.createElement('style');
  style.id = 'human-styles';
  style.textContent = `
    /* §2 Feature expansion hiding */
    html.human-on a[href="/reels/"],
    html.human-on a[href^="/reels/"]:not([href*="/p/"]):not([href*="/stories/"]),
    html.human-on a[href="/explore/"],
    html.human-on a[href*="/shopping/"],
    html.human-on a[href*="/marketplace/"],
    html.human-on a[href*="meta.ai"],
    html.human-on [aria-label*="Meta AI" i],
    html.human-on [aria-label*="Shopping" i],
    html.human-on [aria-label*="Marketplace" i],
    html.human-on [aria-label*="Reels" i][role="link"] {
      display: none !important;
    }

    /* Master toggle */
    #human-toggle {
      position: fixed; top: 16px; right: 20px; z-index: 2147483647;
      display: inline-flex; align-items: center; gap: 10px;
      background: rgba(255,255,255,0.92);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 0.5px solid rgba(0,0,0,0.15);
      border-radius: 999px;
      padding: 5px 10px 5px 12px;
      font-family: -apple-system, 'Segoe UI', system-ui, sans-serif;
      font-size: 12px; font-weight: 600; color: #1a1a1a;
      cursor: pointer; user-select: none;
      box-shadow: 0 2px 12px rgba(0,0,0,0.08);
    }
    #human-toggle .human-tog-label { min-width: 54px; text-align: right; }
    #human-toggle .human-tog-switch {
      width: 34px; height: 20px; background: #E4E4E4;
      border-radius: 999px; position: relative;
      transition: background 0.2s; flex-shrink: 0;
    }
    #human-toggle[data-on="1"] .human-tog-switch { background: #E5383B; }
    #human-toggle .human-tog-switch::after {
      content: ''; position: absolute;
      top: 2px; left: 2px;
      width: 16px; height: 16px; background: #fff;
      border-radius: 50%; box-shadow: 0 1px 3px rgba(0,0,0,0.25);
      transition: left 0.2s;
    }
    #human-toggle[data-on="1"] .human-tog-switch::after { left: 16px; }

    /* §6 consent parity */
    html.human-on .human-consent-equalized button,
    html.human-on .human-consent-equalized [role="button"] {
      font-weight: 400 !important;
      background: transparent !important;
      color: inherit !important;
      border: 0.5px solid currentColor !important;
    }

    /* Nav entry */
    /* Settings overlay */
    #human-tab-overlay {
      position: fixed; inset: 0; z-index: 2147483645;
      background: #000; overflow-y: auto;
      font-family: -apple-system, system-ui, sans-serif;
      color: #fff; display: none;
    }
    #human-tab-overlay[data-open="1"] { display: block; }
    @media (prefers-color-scheme: light) { #human-tab-overlay { background: #fff; color: #262626; } }
    .human-tab-inner { max-width: 720px; margin: 0 auto; padding: 50px 40px 80px; }
    .human-tab-close {
      position: absolute; top: 20px; right: 20px;
      background: transparent; border: none; color: inherit; cursor: pointer;
      width: 36px; height: 36px;
      display: flex; align-items: center; justify-content: center; border-radius: 50%;
    }
    .human-tab-close:hover { background: rgba(255,255,255,0.08); }
    .human-tab-h1 { font-size: 22px; font-weight: 700; margin-bottom: 6px; }
    .human-tab-lede { font-size: 13px; color: #a8a8a8; margin-bottom: 32px; line-height: 1.5; max-width: 480px; }
    .human-tab-section-label { font-size: 13px; font-weight: 600; color: #a8a8a8; letter-spacing: 0.04em; text-transform: uppercase; margin-bottom: 14px; margin-top: 8px; }
    .human-tab-card { border: 0.5px solid #262626; border-radius: 4px; margin-bottom: 28px; }
    @media (prefers-color-scheme: light) { .human-tab-card { border-color: #dbdbdb; } }
    .human-tab-row { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; border-bottom: 0.5px solid #262626; }
    @media (prefers-color-scheme: light) { .human-tab-row { border-bottom-color: #dbdbdb; } }
    .human-tab-row:last-child { border-bottom: none; }
    .human-tab-row-label { font-size: 14px; color: inherit; margin-bottom: 2px; }
    .human-tab-row-sub { font-size: 12px; color: #737373; }
    .human-tab-value { font-size: 14px; color: inherit; font-variant-numeric: tabular-nums; }
    .human-tab-toggle { width: 44px; height: 24px; background: #363636; border-radius: 12px; position: relative; cursor: pointer; flex-shrink: 0; }
    .human-tab-toggle[data-on="1"] { background: #1D9E75; }
    .human-tab-toggle::after { content: ''; position: absolute; width: 20px; height: 20px; background: #fff; border-radius: 50%; top: 2px; left: 2px; transition: left 0.2s; }
    .human-tab-toggle[data-on="1"]::after { left: 22px; }

    /* Search overlay */
    #human-search-overlay {
      position: fixed; inset: 0; z-index: 2147483644;
      background: rgba(0,0,0,0.85);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: none;
      align-items: flex-start;
      justify-content: center;
      padding-top: 120px;
      font-family: -apple-system, system-ui, sans-serif;
    }
    #human-search-overlay[data-open="1"] { display: flex; }
    #human-search-overlay .search-card {
      width: 100%; max-width: 460px;
      background: #1c1c1c;
      border: 0.5px solid #363636;
      border-radius: 12px;
      padding: 20px;
    }
    @media (prefers-color-scheme: light) {
      #human-search-overlay .search-card { background: #fff; border-color: #dbdbdb; }
    }
    #human-search-overlay .search-title {
      font-size: 13px; color: #737373;
      margin-bottom: 10px;
      letter-spacing: 0.04em;
    }
    #human-search-overlay .search-wrap {
      display: flex; align-items: center; gap: 10px;
      padding: 12px 14px;
      background: rgba(255,255,255,0.04);
      border: 0.5px solid #363636;
      border-radius: 8px;
    }
    @media (prefers-color-scheme: light) {
      #human-search-overlay .search-wrap { background: #fafafa; border-color: #dbdbdb; }
    }
    #human-search-overlay .search-wrap svg { color: #737373; flex-shrink: 0; }
    #human-search-overlay input {
      flex: 1; background: transparent; border: none; outline: none;
      color: #fff; font-size: 14px; font-family: inherit;
    }
    @media (prefers-color-scheme: light) {
      #human-search-overlay input { color: #262626; }
    }
    #human-search-overlay input::placeholder { color: #737373; }
    #human-search-overlay .search-hint {
      font-size: 11px; color: #737373;
      margin-top: 10px; padding: 0 4px;
      line-height: 1.5;
    }

    html:not(.human-on) #human-search-overlay {
      display: none !important;
    }

    /* Native stories rail — CSS-only restyle, stable selectors only */
    html.human-on [role="presentation"]:has([aria-label^="Story by"]) ul li span:not([aria-hidden="true"]) {
      max-width: 66px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `;
  document.head.appendChild(style);
}

// ═════════════════════════════════════════════════════════════
// MASTER TOGGLE
// ═════════════════════════════════════════════════════════════

function injectToggle(enabled) {
  if (document.getElementById('human-toggle')) return;
  const pill = document.createElement('button');
  pill.id = 'human-toggle';
  pill.dataset.on = enabled ? '1' : '0';
  pill.innerHTML = `
    <span class="human-tog-label">${enabled ? '.human' : 'Instagram'}</span>
    <span class="human-tog-switch"></span>
  `;
  pill.addEventListener('click', () => {
    chrome.storage.local.get(['humanEnabled'], (result) => {
      const currentlyEnabled = result.humanEnabled !== false;
      const newValue = !currentlyEnabled;
      try { localStorage.setItem('humanEnabled', newValue ? 'true' : 'false'); } catch (e) {}
      chrome.storage.local.set({ humanEnabled: newValue }, () => {
        if (newValue) {
          window.location.reload();
        } else {
          window.location.href = '/';
        }
      });
    });
  });
  document.body.appendChild(pill);
}

// ═════════════════════════════════════════════════════════════
// ENFORCEMENT
// ═════════════════════════════════════════════════════════════

let bodyObserver = null;

function setupEnforcement() {
  if (bodyObserver) return;

  disableVideoAutoplay();
  stripPressure();
  enforceConsentParity();

  bodyObserver = new MutationObserver(() => {
    disableVideoAutoplay();
    stripPressure();
    enforceConsentParity();
  });
  bodyObserver.observe(document.body, { childList: true, subtree: false });
}

// ═════════════════════════════════════════════════════════════
// ALGORITHMIC POST HIDING
// ═════════════════════════════════════════════════════════════

const filteredPostIds = new Set();
const knownPostIds = new Set();
const MAX_TRACKED = 500;

function trackPost(set, id) {
  if (set.size > MAX_TRACKED) {
    const iterator = set.values();
    for (let i = 0; i < 100; i++) {
      const val = iterator.next().value;
      if (val) set.delete(val);
    }
  }
  set.add(id);
}

function getPostId(article) {
  const postLink = article.querySelector('a[href*="/p/"], a[href*="/reel/"]');
  if (postLink) {
    const match = postLink.getAttribute('href').match(/\/(p|reel)\/([^/]+)/);
    if (match) return match[2];
  }

  const header = article.querySelector('header');
  const authorLink = header && header.querySelector('a[href^="/"]');
  const timeEl = header && header.querySelector('time');
  const timestamp = timeEl && timeEl.getAttribute('datetime');
  if (authorLink && timestamp) {
    return `${authorLink.getAttribute('href')}::${timestamp}`;
  }

  return null;
}

const HIDE_STYLES = 'display: none !important; visibility: hidden !important; max-height: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; opacity: 0 !important;';

function markFiltered(article) {
  article.classList.add('human-filtered-post');
  article.style.cssText = HIDE_STYLES;
}

function checkAndFilterArticle(article) {
  const header = article.querySelector('header');
  const headerText = (header && header.textContent) || '';

  if (/suggested for you/i.test(headerText)) {
    markFiltered(article);
    return true;
  }

  if (/\bAd\s*(•|·)?\s*More options/i.test(headerText)) {
    markFiltered(article);
    return true;
  }

  return false;
}

function processArticle(article) {
  if (article.classList.contains('human-filtered-post')) return;
  if (article.hasAttribute('data-human-pass')) return;

  const postId = getPostId(article);

  if (postId && filteredPostIds.has(postId)) {
    markFiltered(article);
    return;
  }

  if (postId && knownPostIds.has(postId)) {
    article.setAttribute('data-human-pass', '1');
    return;
  }

  if (postId) trackPost(knownPostIds, postId);

  const shouldFilter = checkAndFilterArticle(article);
  if (shouldFilter && postId) {
    trackPost(filteredPostIds, postId);
  } else if (!shouldFilter) {
    article.setAttribute('data-human-pass', '1');
  }
}

function humanHideAlgorithmicPosts() {
  const articles = document.querySelectorAll('main article');
  for (const article of articles) processArticle(article);
}

try {
  window.__humanHide = humanHideAlgorithmicPosts;
} catch (e) {}

function hideFollowingHeader() {
  if (!window.location.search.includes('variant=following')) return;

  const main = document.querySelector('main');
  if (!main) return;

  const headers = [...main.querySelectorAll('h1, h2, span, div')];
  for (const el of headers) {
    const text = el.textContent && el.textContent.trim();
    if (text === 'Following' && el.children.length === 0) {
      let container = el;
      for (let i = 0; i < 4; i++) {
        if (container.parentElement) container = container.parentElement;
        if (container.querySelector('a[href="/"]') || container.querySelector('svg[aria-label*="Back"]')) {
          container.style.display = 'none';
          console.log('[.human] hid Following header');
          return;
        }
      }
    }
  }

  const backLinks = main.querySelectorAll('a[href="/"]');
  backLinks.forEach(link => {
    const rect = link.getBoundingClientRect();
    if (rect.top < 200 && link.querySelector('svg')) {
      let container = link;
      for (let i = 0; i < 3; i++) {
        if (container.parentElement) container = container.parentElement;
      }
      container.style.display = 'none';
    }
  });
}


function interceptHomeNavigation() {
  document.addEventListener('click', (e) => {
    const enabled = localStorage.getItem('humanEnabled') !== 'false';
    if (!enabled) return;

    const link = e.target.closest('a[href="/"], a[href="/?"]');
    if (!link) return;

    const href = link.getAttribute('href');
    if (href && href !== '/' && href !== '/?' && !href.startsWith('/?')) {
      return;
    }

    const ariaLabel = link.getAttribute('aria-label');
    const isHomeLink = link.querySelector('svg[aria-label*="Home"]') ||
                       link.querySelector('svg[aria-label*="Instagram"]') ||
                       (ariaLabel && ariaLabel.toLowerCase().includes('home'));

    if (isHomeLink || href === '/') {
      e.preventDefault();
      e.stopPropagation();
      window.location.href = '/?variant=following';
      console.log('[.human] intercepted home click, redirecting to Following');
    }
  }, true);
}

function updateDMBodyClass() {
  const isDM = window.location.pathname.startsWith('/direct/');
  if (!document.body) return;
  if (isDM) document.body.classList.add('human-in-dms');
  else document.body.classList.remove('human-in-dms');
}

function updateFollowingBodyClass() {
  const isFollowing = window.location.pathname === '/' &&
                      window.location.search.includes('variant=following');
  if (!document.body) return;
  if (isFollowing) document.body.classList.add('human-on-following');
  else document.body.classList.remove('human-on-following');
}

function nukeProfileStats() {
  if (isViewingOwnProfile()) return;

  const allElements = document.querySelectorAll('body *');
  const statElements = [];
  for (const el of allElements) {
    if (el.children.length > 3) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;
    if (/^[\d,.]+[KMB]?\s*(posts?|followers?|following)$/i.test(text)) {
      statElements.push(el);
    }
  }

  statElements.forEach(el => {
    let row = el;
    for (let i = 0; i < 8; i++) {
      if (!row.parentElement) break;
      const parent = row.parentElement;
      const parentText = parent.textContent || '';
      const statMatches = (parentText.match(/posts?|followers?|following/gi) || []).length;

      if (statMatches >= 2 && statMatches <= 6) {
        parent.style.cssText = 'display: none !important;';
        parent.setAttribute('data-human-stats-hidden', '1');

        const prevSibling = parent.previousElementSibling;
        const nextSibling = parent.nextElementSibling;
        if (prevSibling) {
          prevSibling.style.setProperty('margin-bottom', '0', 'important');
          prevSibling.setAttribute('data-human-tightened-sibling', '1');
        }
        if (nextSibling) {
          nextSibling.style.setProperty('margin-top', '0', 'important');
          nextSibling.setAttribute('data-human-tightened-sibling', '1');
        }

        let ancestor = parent.parentElement;
        for (let j = 0; j < 5 && ancestor; j++) {
          const cs = getComputedStyle(ancestor);

          if ((cs.display === 'flex' || cs.display === 'grid') && parseFloat(cs.gap) > 0) {
            ancestor.style.setProperty('gap', '2px', 'important');
            ancestor.style.setProperty('row-gap', '2px', 'important');
          }

          if (parseFloat(cs.marginTop) > 4) {
            ancestor.style.setProperty('margin-top', '2px', 'important');
          }
          if (parseFloat(cs.marginBottom) > 4) {
            ancestor.style.setProperty('margin-bottom', '2px', 'important');
          }

          ancestor.setAttribute('data-human-tightened', '1');
          ancestor = ancestor.parentElement;
        }
        return;
      }
      row = parent;
    }

    el.style.display = 'none';
    el.setAttribute('data-human-stat-hidden', '1');
  });
}

function restoreProfileStatsIfOwn() {
  if (!isViewingOwnProfile()) return;

  document.querySelectorAll('[data-human-stats-hidden], [data-human-stat-hidden]').forEach(el => {
    el.style.cssText = '';
    el.removeAttribute('data-human-stats-hidden');
    el.removeAttribute('data-human-stat-hidden');
  });

  document.querySelectorAll('[data-human-tightened]').forEach(el => {
    el.style.removeProperty('gap');
    el.style.removeProperty('row-gap');
    el.style.removeProperty('margin-top');
    el.style.removeProperty('margin-bottom');
    el.removeAttribute('data-human-tightened');
  });

  document.querySelectorAll('[data-human-tightened-sibling]').forEach(el => {
    el.style.removeProperty('margin-top');
    el.style.removeProperty('margin-bottom');
    el.removeAttribute('data-human-tightened-sibling');
  });
}

function hideAllMetrics() {
  const isOwnProfile = isViewingOwnProfile();

  if (isOwnProfile) {
    restoreProfileStatsIfOwn();
    document.querySelectorAll('.human-hidden-stats-row, .human-hidden-stat').forEach(el => {
      el.classList.remove('human-hidden-stats-row', 'human-hidden-stat');
    });
    return;
  }

  nukeProfileStats();

  const articles = document.querySelectorAll('main article');
  articles.forEach(article => {
    const actionButtons = article.querySelectorAll('button, [role="button"]');
    actionButtons.forEach(btn => {
      const svg = btn.querySelector('svg');
      if (!svg) return;
      const label = (svg.getAttribute('aria-label') || '').toLowerCase();
      if (!/like|unlike|comment|share|reshare|save|repost/i.test(label)) return;

      let parent = btn.parentElement;
      for (let level = 0; level < 3 && parent; level++) {
        [...parent.querySelectorAll('span, a')].forEach(el => {
          if (btn.contains(el)) return;
          const text = (el.textContent || '').trim();
          if (/^[\d,.]+[KMB]?$/.test(text) && text.length > 0 && text.length < 12) {
            el.classList.add('human-hidden-count');
          }
        });
        parent = parent.parentElement;
      }
    });

    const likeSvg = article.querySelector('svg[aria-label="Like"], svg[aria-label="Unlike"]');
    if (likeSvg) {
      let row = likeSvg.closest('section, div');
      for (let i = 0; i < 4 && row; i++) {
        const btnCount = row.querySelectorAll('button').length;
        if (btnCount >= 3) {
          row.classList.add('human-action-row');
          break;
        }
        row = row.parentElement;
      }
    }

    [...article.querySelectorAll('span, div, section')].forEach(el => {
      const directText = [...el.childNodes]
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent)
        .join('');
      const text = (directText || el.textContent || '').trim();
      if (/^(Liked by\s|[\d,.]+\s*likes?$|[\d,.]+\s*and\s+\d+\s+others)/i.test(text)) {
        el.classList.add('human-hidden-count-block');
      }
    });

    [...article.querySelectorAll('span, a')].forEach(el => {
      const text = (el.textContent || '').trim();
      if (/^View\s+all\s+[\d,.]+\s+comments?$/i.test(text) && el.children.length === 0) {
        if (!el.dataset.humanOriginal) el.dataset.humanOriginal = el.textContent;
        el.textContent = 'View comments';
      }
    });
  });

  document.querySelectorAll('svg[aria-label*="Verified" i]').forEach(svg => {
    svg.style.display = 'none';
  });

  const allSpans = document.querySelectorAll('main span');
  allSpans.forEach(span => {
    const text = (span.textContent || '').trim();
    if (/^[\d,.]+[KMB]?\s*(views?|plays?)$/i.test(text)) {
      span.classList.add('human-hidden-count-block');
    }
  });
}

let metricsTimer = null;
function scheduleMetricsHide() {
  if (metricsTimer) return;
  metricsTimer = requestAnimationFrame(() => {
    metricsTimer = null;
    hideAllMetrics();
  });
}

setInterval(() => {
  if (document.body && document.body.classList.contains('human-active')) {
    hideAllMetrics();
  }
}, 1000);

function getCurrentUsername() {
  const navProfileLinks = document.querySelectorAll('nav a[href^="/"]');
  for (const link of navProfileLinks) {
    const href = link.getAttribute('href');
    if (!href || href === '/' || href.includes('/explore') || href.includes('/direct')) continue;
    const match = href.match(/^\/([^\/]+)\/?$/);
    if (match && link.querySelector('img')) {
      return match[1];
    }
  }
  return null;
}

function isViewingOwnProfile() {
  const username = getCurrentUsername();
  if (username) {
    const path = window.location.pathname;
    if (path === `/${username}/` || path === `/${username}`) return true;
  }

  const editProfileBtn = [...document.querySelectorAll('a, button')].some(el =>
    /edit profile/i.test((el.textContent || '').trim())
  );
  if (editProfileBtn) return true;

  return false;
}

function updateOwnProfileClass() {
  if (!document.body) return;
  if (isViewingOwnProfile()) {
    document.body.classList.add('human-own-profile');
  } else {
    document.body.classList.remove('human-own-profile');
  }
}

function setupRailGuard() {
  if (window.__humanRailGuard) {
    window.__humanRailGuard.disconnect();
  }

  const guard = new MutationObserver(() => {
    if (!window.location.search.includes('variant=following')) return;

    if (!document.getElementById('human-stories-rail')) {
      const rawJSON = localStorage.getItem('human_stories_json');
      if (rawJSON && rawJSON !== 'null' && rawJSON.length > 100) {
        console.log('[.human] rail missing, re-injecting');
        mountRail();
        renderStoriesRail();
      }
    }
  });

  guard.observe(document.body, { childList: true, subtree: true });
  window.__humanRailGuard = guard;
}

let lastStoriesRefresh = Date.now();

function setupRailSafetyNet() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;

    const timeSinceRefresh = Date.now() - lastStoriesRefresh;
    const isFollowing = window.location.search.includes('variant=following');

    if (timeSinceRefresh > 5 * 60 * 1000 && isFollowing) {
      window.location.reload();
      return;
    }

    if (isFollowing) {
      mountRail();
      renderStoriesRail();
    }
  });
}

function setBodyClass(enabled) {
  const apply = () => {
    if (!document.body) return setTimeout(apply, 50);
    if (enabled) document.body.classList.add('human-active');
    else document.body.classList.remove('human-active');
  };
  apply();
}

function findPostColumnWrapper() {
  const article = document.querySelector('main article');
  if (!article) return null;

  const articleRect = article.getBoundingClientRect();
  const articleLeft = articleRect.left;
  const articleWidth = articleRect.width;

  let el = article.parentElement;
  let lastMatchingAncestor = el;

  while (el && el.tagName !== 'MAIN') {
    const r = el.getBoundingClientRect();
    if (Math.abs(r.left - articleLeft) < 1 && Math.abs(r.width - articleWidth) < 1) {
      lastMatchingAncestor = el;
      el = el.parentElement;
    } else {
      break;
    }
  }

  return lastMatchingAncestor;
}

function mountRail() {
  if (!window.location.search.includes('variant=following')) return false;

  const targetWrapper = findPostColumnWrapper();
  if (!targetWrapper) {
    console.warn('[.human] post column wrapper not found, retrying...');
    return false;
  }

  let rail = document.getElementById('human-stories-rail');
  if (!rail) {
    rail = document.createElement('div');
    rail.id = 'human-stories-rail';
  }

  if (rail.parentElement !== targetWrapper || targetWrapper.firstElementChild !== rail) {
    targetWrapper.prepend(rail);
    console.log('[.human] rail mounted in post column wrapper');
  }

  rail.style.removeProperty('margin-left');
  rail.style.removeProperty('margin-right');
  rail.style.removeProperty('width');
  rail.style.removeProperty('max-width');

  return true;
}

function renderStoriesRail() {
  if (!window.location.search.includes('variant=following')) return;

  const existing = document.getElementById('human-stories-rail');
  if (existing && existing.dataset.humanRendered === '1') {
    return;
  }

  const rawJSON = localStorage.getItem('human_stories_json');
  if (!rawJSON || rawJSON === 'null' || rawJSON.length < 100) return;

  let data;
  try { data = JSON.parse(rawJSON); } catch (e) { return; }
  const tray = data && data.xdt_api__v1__feed__reels_tray && data.xdt_api__v1__feed__reels_tray.tray;
  if (!Array.isArray(tray) || tray.length === 0) return;

  let container = document.getElementById('human-stories-rail');
  if (!container) {
    if (!mountRail()) return;
    container = document.getElementById('human-stories-rail');
    if (!container) return;
  }

  const currentSig = tray.map(t => `${t.user && t.user.pk}:${t.latest_reel_media}:${t.seen}`).join(',');
  if (container.dataset.humanSig === currentSig) return;
  container.dataset.humanSig = currentSig;

  const sorted = [...tray].sort((a, b) => {
    const aUnseen = (a.latest_reel_media || 0) > (a.seen || 0);
    const bUnseen = (b.latest_reel_media || 0) > (b.seen || 0);
    if (aUnseen !== bUnseen) return aUnseen ? -1 : 1;
    return (a.ranked_position || 0) - (b.ranked_position || 0);
  });

  const scroll = document.createElement('div');
  scroll.className = 'human-rail-scroll';

  const chainUsernames = sorted.map(item => item.user && item.user.username).filter(Boolean);

  sorted.forEach((item, index) => {
    const user = item.user;
    if (!user || !user.username) return;

    const isUnseen = (item.latest_reel_media || 0) > (item.seen || 0);

    const itemEl = document.createElement('div');
    itemEl.className = 'human-rail-item';
    itemEl.setAttribute('role', 'button');
    itemEl.setAttribute('tabindex', '0');
    itemEl.dataset.username = user.username;

    const openStory = () => {
      const chainFromHere = chainUsernames.slice(index);
      const firstUser = chainFromHere[0];

      try {
        sessionStorage.setItem('human_story_chain', JSON.stringify(chainFromHere));
        sessionStorage.setItem('human_story_chain_index', '0');
      } catch (e) {}

      performStoryTransition(firstUser);
    };

    itemEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openStory();
    });

    itemEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openStory();
      }
    });

    const ring = document.createElement('div');
    ring.className = isUnseen ? 'human-rail-ring' : 'human-rail-ring seen';

    const inner = document.createElement('div');
    inner.className = 'human-rail-ring-inner';

    const avatar = document.createElement('img');
    avatar.className = 'human-rail-avatar';
    avatar.src = user.profile_pic_url || '';
    avatar.alt = user.username;
    avatar.loading = 'lazy';
    avatar.onerror = () => { avatar.style.background = '#262626'; avatar.src = ''; };

    inner.appendChild(avatar);
    ring.appendChild(inner);

    if (user.live_broadcast_id) {
      const liveBadge = document.createElement('div');
      liveBadge.className = 'human-rail-live';
      liveBadge.textContent = 'LIVE';
      ring.appendChild(liveBadge);
    }

    const name = document.createElement('div');
    name.className = 'human-rail-username';
    const displayName = user.username.length > 10
      ? user.username.slice(0, 10) + '…'
      : user.username;
    name.textContent = displayName;
    name.title = user.username;

    itemEl.appendChild(ring);
    itemEl.appendChild(name);
    scroll.appendChild(itemEl);
  });

  const leftBtn = document.createElement('button');
  leftBtn.className = 'human-rail-arrow left';
  leftBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.4 7.4L14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg>';
  leftBtn.setAttribute('aria-label', 'Scroll stories left');
  leftBtn.addEventListener('click', () => scroll.scrollBy({ left: -400, behavior: 'smooth' }));

  const rightBtn = document.createElement('button');
  rightBtn.className = 'human-rail-arrow right';
  rightBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8.6 7.4L10 6l6 6-6 6-1.4-1.4L13.2 12z"/></svg>';
  rightBtn.setAttribute('aria-label', 'Scroll stories right');
  rightBtn.addEventListener('click', () => scroll.scrollBy({ left: 400, behavior: 'smooth' }));

  const updateArrows = () => {
    leftBtn.disabled = scroll.scrollLeft <= 0;
    rightBtn.disabled = scroll.scrollLeft + scroll.clientWidth >= scroll.scrollWidth - 1;
  };
  scroll.addEventListener('scroll', updateArrows);

  container.innerHTML = '';
  container.style.minHeight = '';
  container.appendChild(scroll);
  container.appendChild(leftBtn);
  container.appendChild(rightBtn);
  requestAnimationFrame(updateArrows);

  container.dataset.humanRendered = '1';
  lastStoriesRefresh = Date.now();
  console.log('[.human rail] rendered', sorted.length, 'items');
}

let humanArticleObserver = null;
let humanHideInterval = null;
let humanMainPollHandle = null;

const throttledRenderRail = throttle(renderStoriesRail, 250);
const throttledHideFollowingHeader = throttle(hideFollowingHeader, 500);

function humanStartArticleObserver() {
  if (humanArticleObserver) { humanArticleObserver.disconnect(); humanArticleObserver = null; }
  const feedContainer = document.querySelector('main section') || document.querySelector('main') || document.body;
  humanArticleObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        const articles = node.tagName === 'ARTICLE'
          ? [node]
          : [...node.querySelectorAll('article')];
        for (const article of articles) {
          processArticle(article);
        }
      }
    }

    scheduleMetricsHide();

    const deferredUiUpdates = () => {
      throttledHideFollowingHeader();
      mountRail();
      throttledRenderRail();
    };

    if ('requestIdleCallback' in window) {
      requestIdleCallback(deferredUiUpdates, { timeout: 500 });
    } else {
      setTimeout(deferredUiUpdates, 0);
    }
  });
  humanArticleObserver.observe(feedContainer, { childList: true, subtree: true, characterData: true });
}

function humanWaitForMainAndObserve() {
  if (humanMainPollHandle) { clearTimeout(humanMainPollHandle); humanMainPollHandle = null; }
  const main = document.querySelector('main');
  if (main) {
    humanStartArticleObserver();
  } else {
    humanMainPollHandle = setTimeout(humanWaitForMainAndObserve, 200);
  }
}

function humanStartHideSafetyNet() {
  if (humanHideInterval) clearInterval(humanHideInterval);
  let remaining = 20; // 20 × 500ms = 10 seconds
  humanHideInterval = setInterval(() => {
    humanHideAlgorithmicPosts();
    remaining--;
    if (remaining <= 0) {
      clearInterval(humanHideInterval);
      humanHideInterval = null;
    }
  }, 500);
}

// ═════════════════════════════════════════════════════════════
// §4 §5 §6 ONE-TIME SWEEPS
// ═════════════════════════════════════════════════════════════

function disableVideoAutoplay() {
  if (!HUMAN.settings.disable_autoplay) return;
  document.querySelectorAll('video[autoplay]').forEach((v) => {
    try { v.autoplay = false; v.removeAttribute('autoplay'); } catch (e) {}
  });
}

function stripPressure() {
  if (!HUMAN.settings.hide_pressure) return;
  document.querySelectorAll('[aria-label="Active now" i]:not([data-human-stripped]), [aria-label*="active" i][aria-label*="ago" i]:not([data-human-stripped])').forEach((el) => {
    el.style.display = 'none'; el.dataset.humanStripped = '1';
  });
  document.querySelectorAll('[aria-label*="Seen by" i]:not([data-human-stripped])').forEach((el) => {
    el.style.display = 'none'; el.dataset.humanStripped = '1';
  });
  document.querySelectorAll('a[href="/direct/inbox/"] span:not([data-human-stripped]), a[href="/"] span:not([data-human-stripped])').forEach((span) => {
    const txt = (span.textContent || '').trim();
    if (/^\d+$/.test(txt) && parseInt(txt) > 0) { span.style.display = 'none'; span.dataset.humanStripped = '1'; }
  });
}

function enforceConsentParity() {
  if (!HUMAN.settings.consent_parity) return;
  document.querySelectorAll('[role="dialog"]:not([data-human-checked])').forEach((dialog) => {
    const txt = (dialog.textContent || '').toLowerCase();
    if (/cookie|consent|allow|tracking|personaliz/.test(txt)) {
      dialog.dataset.humanChecked = '1';
      dialog.classList.add('human-consent-equalized');
    }
  });
}

// ═════════════════════════════════════════════════════════════
// ROUTE WATCHER
// ═════════════════════════════════════════════════════════════

function setupRouteWatcher() {
  let lastPath = location.pathname;

  const onRouteChange = () => {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    renderStoriesRail();
  };

  const origPush = history.pushState;
  const origReplace = history.replaceState;
  history.pushState = function () {
    const result = origPush.apply(this, arguments);
    window.dispatchEvent(new Event('human-routechange'));
    return result;
  };
  history.replaceState = function () {
    const result = origReplace.apply(this, arguments);
    window.dispatchEvent(new Event('human-routechange'));
    return result;
  };
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('human-routechange', onRouteChange);
}

// ═════════════════════════════════════════════════════════════
// SEARCH — hijack Instagram's native search icon
// ═════════════════════════════════════════════════════════════

function buildSearchOverlay() {
  if (document.getElementById('human-search-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'human-search-overlay';
  overlay.innerHTML = `
    <div class="search-card">
      <div class="search-title">Find people, topics, or places on Instagram</div>
      <div class="search-wrap">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <input type="text" id="human-search-input" placeholder="Search" autocomplete="off" />
      </div>
      <div class="search-hint">Press Enter to see Instagram's results. Press Esc to close.</div>
    </div>
  `;
  document.body.appendChild(overlay);

  const input = document.getElementById('human-search-input');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = input.value.trim();
      if (q) {
        logFix('8', 'User initiated search', q);
        window.location.href = `/explore/search/keyword/?q=${encodeURIComponent(q)}`;
      }
    } else if (e.key === 'Escape') {
      closeSearchOverlay();
    }
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSearchOverlay();
  });
}

function openSearchOverlay() {
  const overlay = document.getElementById('human-search-overlay');
  if (!overlay) return;
  overlay.dataset.open = '1';
  const input = document.getElementById('human-search-input');
  if (input) { input.value = ''; setTimeout(() => input.focus(), 50); }
}

function closeSearchOverlay() {
  const overlay = document.getElementById('human-search-overlay');
  if (overlay) overlay.dataset.open = '0';
}

function setupSearchInterception() {
  document.addEventListener('click', (e) => {
    const searchLink = e.target.closest('a[href="/explore/search/"], a[href="/explore/search"], [aria-label*="Search" i]');
    if (!searchLink) return;
    if (searchLink.getAttribute('href') === '/') return;
    e.preventDefault();
    e.stopPropagation();
    openSearchOverlay();
  }, true);
}

// ═════════════════════════════════════════════════════════════
// NAV ENTRY + SETTINGS TAB
// ═════════════════════════════════════════════════════════════


function buildSettingsTab() {
  if (document.getElementById('human-tab-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'human-tab-overlay';
  overlay.innerHTML = `
    <button class="human-tab-close" id="human-tab-close">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    </button>
    <div class="human-tab-inner">
      <div class="human-tab-h1">.human</div>
      <div class="human-tab-lede">You are in control of this app. Here you can see what's being logged, change what you see, and exit whenever you want.</div>

      <div class="human-tab-section-label">Data sovereignty (§10)</div>
      <div class="human-tab-card">
        <div class="human-tab-row"><span class="human-tab-row-label">Tracking events this session</span><span class="human-tab-value" id="human-v-events">0</span></div>
        <div class="human-tab-row"><span class="human-tab-row-label">Scroll depth logged</span><span class="human-tab-value" id="human-v-scroll">0%</span></div>
        <div class="human-tab-row"><span class="human-tab-row-label">Network beacons sent</span><span class="human-tab-value" id="human-v-beacons">0</span></div>
        <div class="human-tab-row"><span class="human-tab-row-label">Session length</span><span class="human-tab-value" id="human-v-session">0m</span></div>
      </div>

      <div class="human-tab-section-label">Constitutional controls</div>
      <div class="human-tab-card">
        <div class="human-tab-row">
          <div><div class="human-tab-row-label">Hide pressure UI (§4)</div><div class="human-tab-row-sub">Active now, seen-by, notification badges</div></div>
          <div class="human-tab-toggle" data-setting="hide_pressure"></div>
        </div>
        <div class="human-tab-row">
          <div><div class="human-tab-row-label">Disable video autoplay (§5)</div><div class="human-tab-row-sub">Require click to start any video</div></div>
          <div class="human-tab-toggle" data-setting="disable_autoplay"></div>
        </div>
        <div class="human-tab-row">
          <div><div class="human-tab-row-label">Equalize consent dialogs (§6)</div><div class="human-tab-row-sub">Make decline as prominent as accept</div></div>
          <div class="human-tab-toggle" data-setting="consent_parity"></div>
        </div>
      </div>

      <div class="human-tab-section-label">Account (§7)</div>
      <div class="human-tab-card">
        <div class="human-tab-row" id="human-delete-account" style="cursor: pointer;">
          <span class="human-tab-row-label" style="color: #ED4956;">Delete account permanently</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#737373" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
        <div class="human-tab-row" id="human-export-audit" style="cursor: pointer;">
          <span class="human-tab-row-label">Export audit log</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#737373" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
      </div>

      <div style="font-size: 11px; color: #737373; margin-top: 40px; line-height: 1.5;">
        .human v2.24 · Article II as amended by A-1<br>
        Held by the .human Foundation · standard cannot be bought or commercialized
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  document.getElementById('human-tab-close').addEventListener('click', closeHumanTab);

  overlay.querySelectorAll('.human-tab-toggle').forEach((toggle) => {
    const key = toggle.dataset.setting;
    toggle.dataset.on = HUMAN.settings[key] ? '1' : '0';
    toggle.addEventListener('click', () => {
      const newVal = toggle.dataset.on === '1' ? '0' : '1';
      toggle.dataset.on = newVal;
      HUMAN.settings[key] = newVal === '1';
      try { chrome.storage.sync.set({ human_settings: HUMAN.settings }); } catch (e) {}
      logFix('ALL', `Toggled ${key}`, newVal === '1' ? 'on' : 'off');
    });
  });

  document.getElementById('human-delete-account').addEventListener('click', () => {
    window.open('https://www.instagram.com/accounts/remove/request/permanent/', '_blank');
  });
  document.getElementById('human-export-audit').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(HUMAN.auditChain, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `human-audit-${Date.now()}.json`; a.click();
  });
}

function openHumanTab() {
  const o = document.getElementById('human-tab-overlay');
  if (o) { o.dataset.open = '1'; refreshTabValues(); }
}
function closeHumanTab() {
  const o = document.getElementById('human-tab-overlay');
  if (o) o.dataset.open = '0';
}
function refreshTabValues() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('human-v-events', HUMAN.trackingEvents);
  set('human-v-scroll', Math.round(HUMAN.scrollMax * 100) + '%');
  set('human-v-beacons', HUMAN.beaconCount);
  set('human-v-session', Math.round((Date.now() - HUMAN.sessionStart) / 60000) + 'm');
}

// ═════════════════════════════════════════════════════════════
// SCROLL-TRIGGERED FILTER RE-CHECK (for recycled DOM nodes)
// ═════════════════════════════════════════════════════════════

let scrollCheckPending = false;
window.addEventListener('scroll', () => {
  if (scrollCheckPending) return;
  scrollCheckPending = true;

  requestAnimationFrame(() => {
    scrollCheckPending = false;

    const articles = document.querySelectorAll('main article:not(.human-filtered-post):not([data-human-pass])');
    articles.forEach(article => {
      const postId = getPostId(article);

      if (postId && filteredPostIds.has(postId)) {
        markFiltered(article);
        return;
      }

      if (postId && knownPostIds.has(postId)) {
        article.setAttribute('data-human-pass', '1');
        return;
      }

      if (postId) trackPost(knownPostIds, postId);
      const filtered = checkAndFilterArticle(article);
      if (filtered && postId) trackPost(filteredPostIds, postId);
      else if (!filtered) article.setAttribute('data-human-pass', '1');
    });
  });
}, { passive: true });

// ═════════════════════════════════════════════════════════════
// §10 TRACKING DETECTION
// ═════════════════════════════════════════════════════════════

function setupTrackingDetection() {
  let scrollTimer = null;
  window.addEventListener('scroll', () => {
    if (scrollTimer) return;
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      const depth = (window.scrollY + window.innerHeight) / document.documentElement.scrollHeight;
      if (depth > HUMAN.scrollMax) HUMAN.scrollMax = depth;
      HUMAN.trackingEvents++;
    }, 700);
  }, { passive: true });
}
