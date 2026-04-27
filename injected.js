'use strict';

if (!window.__humanPatched) {
  window.__humanPatched = true;

  const STORIES_QUERY = 'PolarisStoriesV3TrayContainerQuery';
  const FEED_QUERIES = [
    'PolarisFeedRootPaginationCachedQuery_subscribe',
    'PolarisFeedTimelineRootV2Query',
  ];
  const GRAPHQL_PATH_RE = /\/(api\/)?graphql\/?(query)?\/?$/;

  const _origOpen = XMLHttpRequest.prototype.open;
  const _origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    try { this._humanMeta = { url: String(url || '') }; } catch (e) {}
    return _origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const meta = this._humanMeta || { url: '' };

    if (GRAPHQL_PATH_RE.test(meta.url) && typeof body === 'string') {
      let params;
      try { params = new URLSearchParams(body); } catch (e) {}
      const friendlyName = params && params.get('fb_api_req_friendly_name');

      if (friendlyName === STORIES_QUERY) {
        this.addEventListener('load', function () {
          try {
            const txt = this.responseText;
            if (!txt || !txt.startsWith('{')) return;
            const json = JSON.parse(txt);
            if (!json || !json.data || !json.data.xdt_api__v1__feed__reels_tray) return;
            console.log('[.human stories JSON] captured, tray length:',
              json.data.xdt_api__v1__feed__reels_tray.tray && json.data.xdt_api__v1__feed__reels_tray.tray.length);
            window.postMessage({
              source: 'human',
              type: 'stories-json',
              data: json.data,
            }, '*');
          } catch (e) {
            console.log('[.human stories JSON] parse error:', e.message);
          }
        });
      }

      if (FEED_QUERIES.indexOf(friendlyName) !== -1) {
        const self = this;
        this.addEventListener('load', function () {
          try {
            const txt = self.responseText;
            if (!txt || !txt.startsWith('{')) return;
            const json = JSON.parse(txt);

            const filtered = filterFeedData(json);
            const filteredText = JSON.stringify(filtered);

            Object.defineProperty(self, 'responseText', {
              get: () => filteredText,
              configurable: true,
            });
            Object.defineProperty(self, 'response', {
              get: () => filteredText,
              configurable: true,
            });

            console.log('[.human feed] filtered response,', txt.length, '→', filteredText.length);
          } catch (e) {
            console.log('[.human feed] filter error:', e.message);
          }
        });
      }
    }

    return _origSend.apply(this, arguments);
  };

  function filterFeedData(json) {
    const clone = JSON.parse(JSON.stringify(json));
    walkAndFilter(clone);
    return clone;
  }

  function walkAndFilter(obj) {
    if (!obj || typeof obj !== 'object') return;

    if (Array.isArray(obj.feed_items)) {
      obj.feed_items = obj.feed_items.filter(item => {
        const typename = (item && item.__typename) || '';
        if (/Ad|Suggest|Explore|Reel(?!s)/i.test(typename)) {
          console.log('[.human feed] WOULD remove', typename);
          return true;
        }
        return true;
      });
    }

    if (Array.isArray(obj)) {
      obj.forEach(walkAndFilter);
    } else {
      Object.values(obj).forEach(walkAndFilter);
    }
  }

  console.log('[.human] XHR interception ready (stories + feed)');
}
