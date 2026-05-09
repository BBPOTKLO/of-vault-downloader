(() => {
  'use strict';

  // ── Helpers ──────────────────────────────────────────────────────────
  const API_BASE = 'https://onlyfans.com/api2/v2';

  function getHeaders() {
    // OnlyFans uses dynamic headers. We extract them from the page context.
    // The app stores auth info in localStorage / cookies.
    const cookies = document.cookie;
    const authId = getCookie('auth_id');
    const sess = getCookie('sess');
    
    // We also need the x-bc header and sign headers which OF generates client-side.
    // We'll intercept these from actual XHR requests made by the page.
    return {
      'accept': 'application/json, text/plain, */*',
      'user-id': authId,
      'x-bc': window.__of_bc || '',
      'cookie': cookies,
    };
  }

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
    return match ? match[2] : '';
  }

  // ── Intercept XHR to capture auth headers ───────────────────────────
  // OnlyFans generates a dynamic `sign` and `time` header on each request.
  // We intercept outgoing requests to capture these headers for our own API calls.
  let capturedHeaders = {};

  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  // Inject a script into the page context to intercept fetch/XHR headers
  function injectInterceptor() {
    const script = document.createElement('script');
    script.textContent = `
      (function() {
        const _origFetch = window.fetch;
        window.__vaultDL_headers = {};

        window.fetch = function(url, opts) {
          if (typeof url === 'string' && url.includes('/api2/')) {
            if (opts && opts.headers) {
              const h = opts.headers;
              // Store relevant headers
              ['sign', 'time', 'x-bc', 'app-token', 'user-id'].forEach(key => {
                if (h[key]) window.__vaultDL_headers[key] = h[key];
                // Also check Headers object
              });
              // Handle Headers instance
              if (h instanceof Headers) {
                ['sign', 'time', 'x-bc', 'app-token', 'user-id'].forEach(key => {
                  const val = h.get(key);
                  if (val) window.__vaultDL_headers[key] = val;
                });
              }
            }
          }
          return _origFetch.apply(this, arguments);
        };

        // Also intercept XHR
        const _origOpen = XMLHttpRequest.prototype.open;
        const _origSend = XMLHttpRequest.prototype.send;
        const _origSetReq = XMLHttpRequest.prototype.setRequestHeader;

        XMLHttpRequest.prototype.open = function(method, url) {
          this.__vaultDL_url = url;
          this.__vaultDL_hdrs = {};
          return _origOpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
          if (this.__vaultDL_url && this.__vaultDL_url.includes('/api2/')) {
            this.__vaultDL_hdrs[name.toLowerCase()] = value;
          }
          return _origSetReq.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function() {
          if (this.__vaultDL_url && this.__vaultDL_url.includes('/api2/')) {
            Object.assign(window.__vaultDL_headers, this.__vaultDL_hdrs);
          }
          return _origSend.apply(this, arguments);
        };

        // Expose header getter
        window.__vaultDL_getHeaders = function() {
          return JSON.parse(JSON.stringify(window.__vaultDL_headers));
        };
      })();
    `;
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  }

  injectInterceptor();

  // Read captured headers from page context
  function readCapturedHeaders() {
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.textContent = `
        document.dispatchEvent(new CustomEvent('__vaultDL_headers_response', {
          detail: JSON.stringify(window.__vaultDL_headers || {})
        }));
      `;
      const handler = (e) => {
        document.removeEventListener('__vaultDL_headers_response', handler);
        try {
          resolve(JSON.parse(e.detail));
        } catch {
          resolve({});
        }
      };
      document.addEventListener('__vaultDL_headers_response', handler);
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    });
  }

  // Make an authenticated API call
  async function apiCall(endpoint) {
    const hdrs = await readCapturedHeaders();
    const authId = getCookie('auth_id');

    const headers = {
      'accept': 'application/json, text/plain, */*',
      'user-id': authId || hdrs['user-id'] || '',
      'x-bc': hdrs['x-bc'] || '',
      'app-token': hdrs['app-token'] || '',
    };

    // Add sign and time if available
    if (hdrs['sign']) headers['sign'] = hdrs['sign'];
    if (hdrs['time']) headers['time'] = hdrs['time'];

    const resp = await fetch(API_BASE + endpoint, {
      method: 'GET',
      headers,
      credentials: 'include',
    });

    if (!resp.ok) {
      throw new Error(`API error ${resp.status}: ${resp.statusText}`);
    }

    return resp.json();
  }

  // ── Vault Scanning ──────────────────────────────────────────────────
  async function scanVault() {
    try {
      updateState({ status: 'scanning' });

      // Wait a moment for headers to be captured from normal page activity
      await new Promise(r => setTimeout(r, 1000));

      // Step 1: Get vault lists
      const listsData = await apiCall('/vault/lists?limit=100&offset=0&format=infinite');
      const lists = [];

      if (listsData && listsData.list) {
        for (const item of listsData.list) {
          lists.push({
            id: String(item.id),
            name: item.name || 'Unnamed List',
            mediaCount: item.mediasCount || item.medias_count || 0,
          });
        }
      }

      // If no lists found, try the "all" vault endpoint
      if (lists.length === 0) {
        // Try to get all vault media directly
        const allMedia = await apiCall('/vault/media?limit=10&offset=0&format=infinite');
        if (allMedia && (allMedia.list || allMedia.length > 0)) {
          const mediaArray = allMedia.list || allMedia;
          lists.push({
            id: 'all',
            name: 'All Vault Content',
            mediaCount: allMedia.hasMore ? 999 : mediaArray.length,
          });
        }
      }

      const state = { status: 'scanned', lists };
      updateState(state);
      chrome.runtime.sendMessage({ type: 'STATE_UPDATE', state });

    } catch (err) {
      console.error('[VaultDL] Scan error:', err);
      const state = { status: 'error', error: `Scan failed: ${err.message}. Make sure you're logged in and have visited your vault page first.` };
      updateState(state);
      chrome.runtime.sendMessage({ type: 'STATE_UPDATE', state });
    }
  }

  // ── Vault Media Fetching ────────────────────────────────────────────
  async function fetchListMedia(listId, mediaTypes) {
    const allMedia = [];
    let offset = 0;
    const limit = 50;
    let hasMore = true;

    while (hasMore) {
      let endpoint;
      if (listId === 'all') {
        endpoint = `/vault/media?limit=${limit}&offset=${offset}&format=infinite`;
      } else {
        endpoint = `/vault/lists/${listId}/media?limit=${limit}&offset=${offset}&format=infinite`;
      }

      const data = await apiCall(endpoint);
      const items = data.list || data || [];

      if (items.length === 0) break;

      for (const item of items) {
        const media = extractMedia(item, mediaTypes);
        allMedia.push(...media);
      }

      hasMore = data.hasMore || items.length >= limit;
      offset += limit;

      // Small delay to avoid rate limiting
      await new Promise(r => setTimeout(r, 300));
    }

    return allMedia;
  }

  function extractMedia(item, mediaTypes) {
    const results = [];

    // Handle direct media items
    if (item.src || item.full || item.source || item.url) {
      const url = item.src || item.full || item.source?.source || item.url;
      const type = getMediaType(item.type || item.media_type || '', url);

      if (shouldInclude(type, mediaTypes)) {
        results.push({
          url,
          type,
          filename: buildFilename(item, type),
          id: item.id,
        });
      }
    }

    // Handle nested media arrays (posts with multiple media)
    if (item.media) {
      const mediaArr = Array.isArray(item.media) ? item.media : [item.media];
      for (const m of mediaArr) {
        const url = m.src || m.full || m.source?.source || m.url || m.files?.source?.url;
        if (!url) continue;

        const type = getMediaType(m.type || '', url);
        if (shouldInclude(type, mediaTypes)) {
          results.push({
            url,
            type,
            filename: buildFilename(m, type),
            id: m.id,
          });
        }
      }
    }

    // Handle "files" structure
    if (item.files) {
      if (item.files.source && item.files.source.url) {
        const url = item.files.source.url;
        const type = getMediaType(item.type || '', url);
        if (shouldInclude(type, mediaTypes)) {
          results.push({
            url,
            type,
            filename: buildFilename(item, type),
            id: item.id,
          });
        }
      }
      if (item.files.preview && item.files.preview.url && !item.files.source) {
        const url = item.files.preview.url;
        const type = getMediaType(item.type || '', url);
        if (shouldInclude(type, mediaTypes)) {
          results.push({
            url,
            type,
            filename: buildFilename(item, type),
            id: item.id,
          });
        }
      }
    }

    return results;
  }

  function getMediaType(type, url) {
    type = (type || '').toLowerCase();
    if (type === 'photo' || type === 'image') return 'photos';
    if (type === 'video' || type === 'gif') return 'videos';
    if (type === 'audio') return 'audio';

    // Guess from URL extension
    if (url) {
      const ext = url.split('?')[0].split('.').pop().toLowerCase();
      if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return 'photos';
      if (['mp4', 'mov', 'avi', 'webm', 'mkv', 'm4v'].includes(ext)) return 'videos';
      if (['mp3', 'wav', 'ogg', 'aac', 'm4a', 'flac'].includes(ext)) return 'audio';
    }

    return 'photos'; // default
  }

  function shouldInclude(type, mediaTypes) {
    if (!mediaTypes) return true;
    return mediaTypes[type] !== false;
  }

  function buildFilename(item, type) {
    const id = item.id || Date.now();
    const url = item.src || item.full || item.source?.source || item.url || item.files?.source?.url || '';
    let ext = '';

    if (url) {
      const urlPath = url.split('?')[0];
      const parts = urlPath.split('.');
      if (parts.length > 1) {
        ext = '.' + parts.pop().toLowerCase();
      }
    }

    // Fallback extensions
    if (!ext) {
      if (type === 'photos') ext = '.jpg';
      else if (type === 'videos') ext = '.mp4';
      else if (type === 'audio') ext = '.mp3';
    }

    const date = item.createdAt || item.created_at || item.postedAt || '';
    const dateStr = date ? new Date(date).toISOString().split('T')[0] : '';
    const prefix = dateStr ? `${dateStr}_` : '';

    return `${prefix}${id}${ext}`;
  }

  // ── State Management ────────────────────────────────────────────────
  function updateState(state) {
    chrome.storage.local.set({ vaultState: state });
  }

  // ── Message Handlers ────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SCAN_VAULT') {
      scanVault();
      sendResponse({ ok: true });
    }

    if (msg.type === 'FETCH_LIST_MEDIA') {
      fetchListMedia(msg.listId, msg.mediaTypes).then(media => {
        sendResponse({ media });
      }).catch(err => {
        sendResponse({ error: err.message });
      });
      return true; // async response
    }

    if (msg.type === 'GET_HEADERS') {
      readCapturedHeaders().then(hdrs => {
        sendResponse({
          headers: hdrs,
          authId: getCookie('auth_id'),
        });
      });
      return true;
    }
  });

  console.log('[VaultDL] Content script loaded on OnlyFans.');
})();
