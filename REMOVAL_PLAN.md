# REMOVAL_PLAN.md — content.js Simplification

**Current version:** v2.17  
**Target version:** v2.18  
*(Note: you said v2.16 in your instructions, but content.js is already at v2.17. Assuming you meant the next version — v2.18. Please correct this if you wanted a different number.)*

Goal: remove all post-reorganization machinery. Instagram's Following feed (`/?variant=following`)
is already chronological and following-only. We stop fighting React and trust the feed.
Net reduction: ~2537 → ~1150–1350 lines.

---

## 1. HUMAN object — properties to remove (lines 65–102)

| Line | Property | Reason |
|------|----------|--------|
| 67 | `hide_videos: false` | Setting removed |
| 68 | `ai_overlay: true` | Setting removed |
| 69 | `label_sponsored: true` | Setting removed |
| 72 | `filter_to_following: true` | Setting removed |
| 73 | `strict_chronological: true` | Setting removed |
| 74 | `finite_feed: true` | Setting removed |
| 75 | `session_cap_min: 15` | Setting removed |
| 78 | `followingPostsSeen: 0` | Only used in handleArticles/markFeedExhausted (both removed) |
| 79 | `consecutiveEmptyLoads: 0` | Only used in handleArticles (removed) |
| 80 | `feedExhausted: false` | Feed exhaustion removed |
| 81 | `loadBlockActive: false` | Only used in fetch-blocking branch (removed) |
| 82 | `sessionEnded: false` | Session cap removed |
| 82 | `hoverTotalMs: 0` | Never set anywhere in v2.17 (hover tracking was never implemented) |
| 85 | `feedScrolledSinceResume: false` | Sort scroll guard — sort removed |
| 87 | `feedWindowStart: 0` | Feed window removed |
| 88 | `storiesDetourActive: false` | Set in ensureFollowingFeedRoute but never read in JS; CSS reads the data attribute directly |
| 90 | `seenAuthors: new Set()` | Author dedup removed |
| 94–100 | `interactionScores: new Map()` + block comment | Interaction ranking removed |
| 101 | `mutualAuthors: new Set()` | Mutuals detection removed |

**Keep:** `master_on`, `hide_pressure`, `disable_autoplay`, `consent_parity`, `isInstagram`,
`sessionStart`, `auditChain`, `trackingEvents`, `scrollMax`, `beaconCount`,
`storiesCache`, `storiesCacheTs`.

Also remove `human-v-dwell` line from `refreshTabValues()` (~line 2517) since `hoverTotalMs` is gone.

---

## 2. Top-level constants to remove (lines 111–128)

| Line(s) | Constant | Reason |
|---------|----------|--------|
| 104–109 | `FEED_PAGINATION_PATTERNS` array | Only used in removed fetch-blocking branch |
| 111 | `HUMAN_WEEK_MS` | Only used by HUMAN_FEED_CATCH_UP_WINDOW_MS (removed) |
| 112 | `HUMAN_FEED_CATCH_UP_WINDOW_MS` | Feed window removed |
| 113 | `HUMAN_SORT_SCROLL_GUARD_PX` | Sort removed |
| 116 | `HUMAN_FEED_RESUME_DEFAULT_MS` | Only used by resumeFeedEnhancements (removed) |
| 117 | `HUMAN_FEED_RESUME_HOME_MESSAGES_MS` | Same |
| 118 | `HUMAN_FEED_READY_POLL_MS` | waitForHomeFeedReady removed |
| 119 | `HUMAN_FEED_READY_TIMEOUT_MS` | waitForHomeFeedReady removed |
| 120 | `HUMAN_FEED_REVEAL_BATCH_SIZE` | Article batch processing removed |
| 121 | `HUMAN_FEED_SHALLOW_RESET_COUNT` | resetHomeFeedArticlesForFreshRender removed |
| 122 | `HUMAN_FEED_BACKGROUND_DELAY_MS` | processArticlesDeferred removed |
| 123 | `HUMAN_FEED_BACKGROUND_CHUNK_SIZE` | processArticlesDeferred removed |
| 124 | `HUMAN_FEED_RETURN_BACKGROUND_DELAY_MS` | resumeFeedEnhancements removed |
| 127 | `HUMAN_STORIES_LOADER_PARAM` | hasStoriesLoaderFlag() being removed (iframe loader gone since v2.15) |

**Keep:** `HUMAN_ROUTE_MASK_DEFAULT_MS` (114), `HUMAN_ROUTE_MASK_HOME_MESSAGES_MS` (115),
`HUMAN_FOLLOWING_FEED_HREF` (125), `HUMAN_STORIES_CACHE_MS` (126), `HUMAN_STORIES_STORAGE_KEY` (128).

---

## 3. Top-level mutable variables to remove

| Line(s) | Variable | Reason |
|---------|----------|--------|
| 236 | `routeOverlayHoldToken` | Only used by begin/endRouteOverlayHold (both removed) |
| 353 | `storiesDetourTimeout` | Declared but never assigned or read anywhere in the file |
| 471–473 | `articleProcessToken`, `deferredArticleToken`, `deferredArticleTimer` | Article processing removed |
| 1265 | `storiesPreloadInFlight` | Declared but never used (not referenced anywhere) |
| 1513–1514 | `feedObserver`, `watchedFeedContainer` | feedObserver removed |
| 1734–1735 | `sortHasRun`, `sortScheduled` | Sort removed |
| 1863 | `scrollTrackingBound` | setupScrollTracking removed |
| 1980 | `feedResumeTimer` | resumeFeedEnhancements removed |

---

## 4. Functions to remove entirely

### Route / feed helpers that lose all callers
| Lines | Function | Reason |
|-------|----------|--------|
| 130–132 | `refreshFeedWindow()` | Feed window removed |
| 134–136 | `isWithinFeedWindow(ts)` | Feed window removed |
| 238–241 | `setFeedLoadingState(on)` | Only called from hold functions (removed); its CSS rule is also removed |
| 266–271 | `beginRouteOverlayHold()` | Only called from waitForHomeFeedReady / resumeFeedEnhancements (both removed) |
| 273–284 | `endRouteOverlayHold(token)` | Same |
| 286–296 | `cancelRouteOverlayHold()` | Only called from teardownEnforcement and pauseFeedEnhancements; both calls removed |
| 311–317 | `hasStoriesLoaderFlag()` | Detects `__human_stories_loader` URL param — iframe loader gone since v2.15; flag never set |
| 390–392 | `isMessagesRoute()` | Only used by getRouteTransitionProfile (removed) |
| 394–396 | `isNotificationsRoute()` | Same |
| 405–407 | `shouldManageHomeFeed()` | All callers are removed functions; bodyObserver block using it is simplified away |
| 415–437 | `getRouteTransitionProfile()` | Its `holdUntilReady`, `restartAtTop`, and `resumeMs` outputs are all used only in removed functions; `maskMs` can be replaced with the default constant directly |

### Article processing pipeline
| Lines | Function | Reason |
|-------|----------|--------|
| 439–445 | `disconnectFeedObserver()` | feedObserver removed |
| 447–454 | `clearFeedArticleState()` | Removes hidden posts + AI overlays; both features removed |
| 456–469 | `resetHomeFeedArticlesForFreshRender()` | Article state cleared removed |
| 475–482 | `cancelArticleProcessing()` | Article processing removed |
| 484–505 | `processArticlesIncrementally()` | Article processing removed |
| 507–536 | `processArticlesDeferred()` | Article processing removed |
| 1570–1602 | `attachFeedObserver()` | feedObserver removed |
| 1608–1728 | `handleArticles()` — entire §ARTICLE TRIAGE section | Post classification removed |

### Chronological sort
| Lines | Function | Reason |
|-------|----------|--------|
| 1737–1783 | `scheduleSort()` | Sort removed |
| 1785–1822 | `applySortOnce()` | Sort removed |
| 1824–1839 | `extractPostTimestamp()` | Only called by handleArticles / applySortOnce (both removed) |
| 1841–1861 | `extractAuthorHandle()` | Not called anywhere in v2.17 (dead code) |

### Scroll / visibility tracking
| Lines | Function | Reason |
|-------|----------|--------|
| 1863–1875 | `setupScrollTracking()` | Only tracked `feedScrolledSinceResume` for sort scroll guard; sort removed |
| 1877–1900 | `setupTabVisibilityReapply()` | Re-hid posts after tab switch; posts not hidden anymore |

### Feed resume / pause cycle
| Lines | Function | Reason |
|-------|----------|--------|
| 1970–1978 | `pauseFeedEnhancements()` | Only paused article processing + disconnected feedObserver; both removed |
| 1982–2012 | `waitForHomeFeedReady()` | Article-processing gate |
| 2014–2068 | `resumeFeedEnhancements()` | Article processing on resume |

### AI overlay
| Lines | Function | Reason |
|-------|----------|--------|
| 2070–2130 | `applyAIOverlay()` — entire §3 AI OVERLAY section | AI overlay feature removed |

### Feed exhaustion + session cap
| Lines | Function | Reason |
|-------|----------|--------|
| 2165–2220 | `markFeedExhausted()` | Feed exhaustion removed |
| 2222–2257 | `hideArticlesAfterFeedEnd()` | Feed exhaustion removed |
| 2259–2266 | `setupSessionCap()` | Session cap removed |
| 2268–2303 | `markSessionEnded()` | Session cap removed |

### Deprecated stories iframe loader
| Lines | Function | Reason |
|-------|----------|--------|
| 1276–1302 | `startStoriesLoaderMode()` | Iframe-based loader; replaced by v2.15 detour; `hasStoriesLoaderFlag()` always false now |
| 1304–1312 | `preloadStoriesFromHome()` | No-op stub kept for "remaining callers" — those callers are being removed here |

---

## 5. Functions to simplify (keep but reduce)

### `init()` — lines 173–219
Remove:
- Lines 176–178: the `hasStoriesLoaderFlag()` + `startStoriesLoaderMode()` guard block
- Line 181: `refreshFeedWindow()` call
- Lines 207–209: `else { preloadStoriesFromHome(); }` branch (no-op anyway)
- Line 212: `setupSessionCap()` call
- Line 214: `setupScrollTracking()` call
- Line 216: `setupTabVisibilityReapply()` call

Keep: `setupTrackingDetection()` (line 213) — provides scroll depth + beacon metrics for §10 settings panel.

### `installFetchInterceptor()` — lines 542–573
Remove the pagination-blocking block (lines 559–569): the `if (HUMAN.loadBlockActive || HUMAN.sessionEnded)` guard and the fake response it returns.  
Keep: the beacon/tracking-event counter at lines 549–551, and the origFetch passthrough.  
Also remove the `FEED_PAGINATION_PATTERNS` check since blocking is gone.  
Result: ~8 lines total.

### `buildRouteOverlay()` — lines 222–233
Update the loader label text from `.human is organizing your feed` to `.human` (we're no longer reorganizing anything).

### `teardownEnforcement()` — lines 1477–1506
Remove:
- Lines 1480–1483: `feedResumeTimer` clear block (var removed)
- Line 1484: `cancelRouteOverlayHold()` call (function removed)
- Line 1485: `cancelArticleProcessing()` call (function removed)
- Line 1486: `disconnectFeedObserver()` call (function removed)
- Lines 1487–1490: `article.human-hidden-post` cleanup forEach
- Line 1491: `clearFeedArticleState()` call (function removed)
- Lines 1492–1494: `human-feed-end` / `human-session-end` element removal
- Lines 1495–1503: all HUMAN flag resets: `feedExhausted`, `loadBlockActive`, `sessionEnded`, `followingPostsSeen`, `consecutiveEmptyLoads`, `feedScrolledSinceResume`, `seenAuthors.clear()`, `mutualAuthors.clear()`, `interactionScores.clear()`
- Lines 1504–1505: `sortHasRun = false; sortScheduled = false`

Keep: `bodyObserver` disconnect, `followingHeaderObserver` disconnect.

### `setupEnforcement()` — lines 1516–1568
Remove:
- Line 1517 guard: `|| feedObserver` part → `if (bodyObserver)`
- Lines 1526–1534: entire `existing` articles block (processArticlesIncrementally, attachFeedObserver)
- Inside the bodyObserver callback:
  - Lines 1546–1562: the `!shouldManageHomeFeed()` guard block (with cancelArticleProcessing + disconnectFeedObserver) AND the `watchedFeedContainer` block (with processArticlesIncrementally + attachFeedObserver)

Result: bodyObserver body becomes: `rewriteHomeLinksToFollowing()` → if following mode: `ensureStoriesRailPlacement()` + `hideFollowingHeader()` → `disableVideoAutoplay()` → `stripPressure()` → `enforceConsentParity()` → `ensureNavEntry()`.

### `setupRouteWatcher()` — lines 1907–1968
Simplify `onRouteChange`:
- Remove `pauseFeedEnhancements()` call (lines 1926–1928 block)
- Remove `resumeFeedEnhancements(profile)` call; keep `loadStoriesRailFromHome()` directly
- Remove the `else { disconnectFeedObserver(); }` branch
- Remove the `profile.holdUntilReady` overlay branch; replace entire overlay logic with:
  ```js
  if (shouldFlashRouteOverlay(oldPath, location.pathname)) {
    flashRouteOverlay(HUMAN_ROUTE_MASK_DEFAULT_MS);
  }
  ```
- Remove `const profile = getRouteTransitionProfile(...)` line (function removed)

Click handler: keep (it rewrites home links) but simplify to just call `flashRouteOverlay(HUMAN_ROUTE_MASK_DEFAULT_MS)` instead of the profile-based logic.

### `applyMasterState()` — lines 1457–1475
Remove the `else { preloadStoriesFromHome(); }` branch at line 1472–1474.

### `buildSettingsTab()` — lines 2397–2503
Remove these 6 toggle rows from the "Constitutional controls" card:
- Photo-only mode (`hide_videos`)
- Filter to following (`filter_to_following`)
- Strict chronological (`strict_chronological`)
- Finite feed (`finite_feed`)
- Label sponsored posts (`label_sponsored`)
- AI content overlay (`ai_overlay`)

Keep: Hide pressure UI (`hide_pressure`), Disable video autoplay (`disable_autoplay`), Equalize consent dialogs (`consent_parity`).  
Update version footer: `v2.17` → `v2.18`.

### `refreshTabValues()` — lines 2513–2520
Remove the `human-v-dwell` line (`hoverTotalMs` property removed).

---

## 6. CSS blocks to remove (inside `injectStyles()`)

| Lines | Selector(s) | Reason |
|-------|-------------|--------|
| 601–611 | `html.human-on article.human-hidden-post { ... }` | No posts are hidden anymore |
| 644–655 | `article[data-human-sponsored="1"]::before` | Sponsored labeling removed |
| 657–717 | `.human-ai-overlay`, `.human-ai-title`, `.human-ai-body`, `.human-ai-btn`, `.human-ai-video`, `.human-ai-video-main`, `.human-ai-video-actions`, `.human-ai-video-divider`, `.human-ai-video-link` | AI overlay removed |
| 827–835 | `#human-feed-end` block and child rules | Feed exhaustion marker removed |
| 837–842 | `html:not(.human-on) #human-feed-end, #human-session-end` visibility rules | Both elements gone |
| 844–856 | Hard cut-off: `#human-feed-end ~ article` collapse rules | Feed exhaustion removed |
| 858–877 | Spinner/loader CSS after feed-end marker: `#human-feed-end ~ * svg`, `[class*="spinner"]`, `.human-post-marker-loader` | Feed exhaustion removed |
| 879–881 | `html.human-on[data-human-feed-loading="1"] main article { visibility: hidden }` | `setFeedLoadingState` removed |
| 1086–1089 | `html.human-on main h1, html.human-on main h2 { }` | Empty no-op rule block |

**Keep:** nav-hiding selectors (Reels/Explore/Shopping/Marketplace/Meta AI), master toggle CSS,
consent parity CSS, nav entry CSS, settings overlay CSS, search overlay CSS, route overlay CSS,
all stories rail CSS, detour CSS (`[data-human-stories-detour="1"]`), following-header hide CSS.

---

## 7. Dataset attribute writes removed (no explicit cleanup needed — all inside removed functions)

| Attribute | Set by | Status |
|-----------|--------|--------|
| `data-human-triaged` | handleArticles, bodyObserver block, waitForHomeFeedReady | Removed with those functions |
| `data-human-filtered` | handleArticles | Removed |
| `data-human-sponsored` | handleArticles | Removed |
| `data-human-duplicate` | resetHomeFeedArticlesForFreshRender | Removed |
| `data-human-ts` | handleArticles, resetHomeFeedArticlesForFreshRender | Removed |
| `data-human-mutual` | handleArticles (pattern referenced) | Removed |
| `data-human-author` | (via extractAuthorHandle, never wired to dataset) | Removed |
| `data-human-feed-loading` | setFeedLoadingState (removed) | Removed |
| `data-human-stories-detour` | ensureFollowingFeedRoute | **KEEP** — read by CSS |

---

## 8. New function to add

### `disableVideoAutoplay()`
The `disable_autoplay` setting is kept but was previously enforced inside `handleArticles`.
Add a lightweight sweep called from the bodyObserver and from `setupEnforcement`:

```javascript
function disableVideoAutoplay() {
  if (!HUMAN.settings.disable_autoplay) return;
  document.querySelectorAll('video[autoplay]').forEach((v) => {
    try { v.autoplay = false; v.removeAttribute('autoplay'); } catch (e) {}
  });
}
```

---

## 9. Callsite cleanup summary

| Removed function | Callers to update |
|-----------------|-------------------|
| `refreshFeedWindow` | init() line 181 → remove call |
| `hasStoriesLoaderFlag` | init() lines 176–178 → remove guard block |
| `startStoriesLoaderMode` | init() lines 176–178 → same block |
| `isMessagesRoute` / `isNotificationsRoute` | getRouteTransitionProfile (removed) |
| `shouldManageHomeFeed` | bodyObserver block in setupEnforcement → simplify away |
| `getRouteTransitionProfile` | setupRouteWatcher → remove; use constant directly |
| `processArticlesIncrementally` | setupEnforcement, waitForHomeFeedReady (removed) |
| `processArticlesDeferred` | attachFeedObserver (removed), bodyObserver (removed block) |
| `cancelArticleProcessing` | teardownEnforcement → remove call; pauseFeedEnhancements (removed) |
| `disconnectFeedObserver` | teardownEnforcement → remove call; pauseFeedEnhancements (removed); setupRouteWatcher else-branch |
| `scheduleSort` | handleArticles (removed) — no live callers remain |
| `beginRouteOverlayHold` | resumeFeedEnhancements (removed) |
| `endRouteOverlayHold` | resumeFeedEnhancements, waitForHomeFeedReady (both removed) |
| `cancelRouteOverlayHold` | teardownEnforcement → remove call; pauseFeedEnhancements (removed) |
| `setFeedLoadingState` | cancelRouteOverlayHold (removed); beginRouteOverlayHold (removed) |
| `pauseFeedEnhancements` | setupRouteWatcher onRouteChange → remove call |
| `resumeFeedEnhancements` | setupRouteWatcher onRouteChange → remove call; keep loadStoriesRailFromHome() directly |
| `waitForHomeFeedReady` | resumeFeedEnhancements (removed) |
| `preloadStoriesFromHome` | init() else branch → remove; applyMasterState() else branch → remove |
| `clearFeedArticleState` | teardownEnforcement → remove call |
| `hideArticlesAfterFeedEnd` | markFeedExhausted (removed), setupTabVisibilityReapply (removed) |
| `markFeedExhausted` | handleArticles (removed) — no live callers remain |
| `setupSessionCap` | init() line 212 → remove call |
| `setupScrollTracking` | init() line 214 → remove call |
| `setupTabVisibilityReapply` | init() line 216 → remove call |
| `applyAIOverlay` | handleArticles (removed) — no live callers remain |

---

## 10. Stories + toggle flow trace (sanity check — nothing below is removed)

After all removals, the critical paths must still work:

**Path A: First visit to instagram.com/**
1. `init()` runs → `restoreStoriesCache()` (empty) → `ensureFollowingFeedRoute()`
2. `hasFreshStoriesCache()` false → detour mode
3. `document.documentElement.dataset.humanStoriesDetour = '1'` (CSS hides algorithmic posts)
4. `scheduleStoriesDetourRedirect()` polls for `a[href*="/stories/"]`
5. Finds items → `applyStoriesPayload(items, {renderIfFollowing:false})` → `persistStoriesCache()`
6. `location.replace('/?variant=following')` ✓

**Path B: Landing on /?variant=following (with cached stories)**
1. `init()` → `restoreStoriesCache()` → cache populated ✓
2. `ensureFollowingFeedRoute()` → `isFollowingFeedMode()` true → returns false (no redirect)
3. `installFetchInterceptor()` — beacon counting only
4. `start()`:
   - `buildStoriesRail()` creates `#human-stories-rail`
   - `isFollowingFeedMode()` true → `loadStoriesRailFromHome()` ✓
   - `ensureStoriesRailPlacement()` places rail in `<main>`
   - `renderStoriesRail(HUMAN.storiesCache)` → state="ready" ✓
   - storyPoll polls current page DOM for fresh story links
   - `watchMainForFollowingHeader()` starts MutationObserver ✓
   - placementPoll re-places rail + calls `hideFollowingHeader()` every 150ms ✓
   - `setupEnforcement()` → bodyObserver: links / placement / header / pressure / consent / nav ✓

**Path C: SPA navigation home → DMs → home**
1. `onRouteChange` fires in setupRouteWatcher
2. `ensureFollowingFeedRoute()` re-checks; if on following feed, no redirect
3. `flashRouteOverlay(HUMAN_ROUTE_MASK_DEFAULT_MS)` masks React flash
4. On return to following feed: `loadStoriesRailFromHome()` called again ✓

---

## 11. Expected line count

| Section | Lines kept (est.) |
|---------|-------------------|
| Header comment + HUMAN object | ~25 |
| Constants | ~8 |
| Audit log | ~25 |
| Bootstrap + init | ~30 |
| Route overlay (build + show/flash/cancel) | ~60 |
| Route helpers (normalizePath, getFeedVariant, isHomeFeedRoute, isFollowingFeedMode, isHighLevelViewPath, shouldFlashRouteOverlay, rewriteHomeLinksToFollowing, ensureFollowingFeedRoute, scheduleStoriesDetourRedirect) | ~75 |
| Fetch interceptor (beacon only) | ~12 |
| Styles (CSS — stripped of hidden-post, AI, feed-end, sponsored) | ~230 |
| Toggle + buildStoriesRail + master state | ~55 |
| Stories rail (ensureStoriesRailPlacement, renderStoriesRail, extract, persist, restore, hasFresh, applyPayload, loadStoriesRailFromHome, watchMainForFollowingHeader) | ~220 |
| hideFollowingHeader | ~40 |
| setMaster / applyMasterState / teardownEnforcement | ~30 |
| setupEnforcement + bodyObserver (simplified) | ~35 |
| disableVideoAutoplay (new) | ~6 |
| stripPressure + enforceConsentParity | ~30 |
| setupRouteWatcher (simplified) | ~40 |
| Search overlay | ~60 |
| Nav entry + settings panel | ~120 |
| setupTrackingDetection | ~20 |
| **Total** | **~1121** |

Actual with whitespace/comments: **~1200–1350 lines** ✓

---

## Ready?

Reply "approved" and I'll make all changes in one pass, targeting v2.18.
