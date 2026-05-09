(() => {
  'use strict';

  let isDownloading = false;
  let shouldStop = false;
  let downloadedFiles = 0;
  let totalFiles = 0;
  let startTime = 0;

  // ── Message Handlers ────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'STATE_UPDATE') {
      // Forward state updates from content script to popup
      chrome.storage.local.set({ vaultState: msg.state });
      broadcastToPopup(msg);
    }

    if (msg.type === 'START_DOWNLOAD') {
      startDownload(msg.tabId, msg.selectedLists, msg.mediaTypes);
      sendResponse({ ok: true });
    }

    if (msg.type === 'STOP_DOWNLOAD') {
      shouldStop = true;
      isDownloading = false;
      sendResponse({ ok: true });
    }

    return false;
  });

  // ── Download Orchestration ──────────────────────────────────────────
  async function startDownload(tabId, selectedLists, mediaTypes) {
    if (isDownloading) return;

    isDownloading = true;
    shouldStop = false;
    downloadedFiles = 0;
    totalFiles = 0;
    startTime = Date.now();

    // Get the vault lists from storage
    const stored = await chrome.storage.local.get(['vaultState']);
    const state = stored.vaultState;

    if (!state || !state.lists) {
      broadcastState({ status: 'error', error: 'No vault data found. Please scan first.' });
      isDownloading = false;
      return;
    }

    const listsToDownload = state.lists.filter(l => selectedLists.includes(l.id));

    if (listsToDownload.length === 0) {
      broadcastState({ status: 'error', error: 'No lists selected.' });
      isDownloading = false;
      return;
    }

    try {
      // Fetch media for each selected list
      const allDownloads = []; // { url, type, filename, listName }

      for (const list of listsToDownload) {
        if (shouldStop) break;

        broadcastState({
          status: 'downloading',
          currentFile: `Fetching media list: ${list.name}...`,
          downloadedFiles: 0,
          totalFiles: 0,
        });

        const response = await chrome.tabs.sendMessage(tabId, {
          type: 'FETCH_LIST_MEDIA',
          listId: list.id,
          mediaTypes,
        });

        if (response && response.media) {
          for (const m of response.media) {
            allDownloads.push({
              ...m,
              listName: sanitizeFilename(list.name),
            });
          }
        } else if (response && response.error) {
          console.warn(`[VaultDL] Error fetching list "${list.name}":`, response.error);
        }
      }

      if (shouldStop) {
        broadcastState({ status: 'done', downloadedFiles, totalFiles: allDownloads.length });
        isDownloading = false;
        return;
      }

      // Deduplicate by URL
      const seen = new Set();
      const uniqueDownloads = allDownloads.filter(d => {
        if (seen.has(d.url)) return false;
        seen.add(d.url);
        return true;
      });

      totalFiles = uniqueDownloads.length;

      if (totalFiles === 0) {
        broadcastState({ status: 'error', error: 'No downloadable media found.' });
        isDownloading = false;
        return;
      }

      broadcastState({
        status: 'downloading',
        currentFile: 'Starting downloads...',
        downloadedFiles: 0,
        totalFiles,
      });

      // Download files sequentially to avoid overwhelming the browser
      for (let i = 0; i < uniqueDownloads.length; i++) {
        if (shouldStop) break;

        const item = uniqueDownloads[i];
        const folderPath = `OnlyFans_Vault/${item.listName}/${item.type}`;
        const fullPath = `${folderPath}/${item.filename}`;

        try {
          await downloadFile(item.url, fullPath);
          downloadedFiles++;
        } catch (err) {
          console.warn(`[VaultDL] Failed to download ${item.filename}:`, err.message);
          // Continue with next file
          downloadedFiles++;
        }

        // Update progress
        const elapsed = (Date.now() - startTime) / 1000;
        const speed = downloadedFiles > 0 ? (downloadedFiles / elapsed).toFixed(1) : '0';

        broadcastState({
          status: 'downloading',
          currentFile: item.filename,
          downloadedFiles,
          totalFiles,
          speed: `${speed} files/sec`,
        });

        // Small delay between downloads
        await sleep(200);
      }

      broadcastState({
        status: 'done',
        downloadedFiles,
        totalFiles,
      });

    } catch (err) {
      console.error('[VaultDL] Download error:', err);
      broadcastState({
        status: 'error',
        error: `Download failed: ${err.message}`,
      });
    }

    isDownloading = false;
  }

  // ── Download a Single File ──────────────────────────────────────────
  function downloadFile(url, filename) {
    return new Promise((resolve, reject) => {
      chrome.downloads.download(
        {
          url: url,
          filename: filename,
          conflictAction: 'uniquify',
          saveAs: false,
        },
        (downloadId) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }

          if (!downloadId) {
            reject(new Error('Download failed to start'));
            return;
          }

          // Monitor download completion
          const listener = (delta) => {
            if (delta.id !== downloadId) return;

            if (delta.state) {
              if (delta.state.current === 'complete') {
                chrome.downloads.onChanged.removeListener(listener);
                resolve();
              } else if (delta.state.current === 'interrupted') {
                chrome.downloads.onChanged.removeListener(listener);
                reject(new Error('Download interrupted'));
              }
            }

            if (delta.error) {
              chrome.downloads.onChanged.removeListener(listener);
              reject(new Error(delta.error.current));
            }
          };

          chrome.downloads.onChanged.addListener(listener);

          // Timeout after 5 minutes per file
          setTimeout(() => {
            chrome.downloads.onChanged.removeListener(listener);
            resolve(); // Don't fail, just move on
          }, 5 * 60 * 1000);
        }
      );
    });
  }

  // ── Utilities ───────────────────────────────────────────────────────
  function sanitizeFilename(name) {
    return name
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 100) || 'Unnamed';
  }

  function broadcastState(state) {
    chrome.storage.local.set({ vaultState: state });
    broadcastToPopup({ type: 'STATE_UPDATE', state });
  }

  function broadcastToPopup(msg) {
    chrome.runtime.sendMessage(msg).catch(() => {
      // Popup may be closed, that's fine
    });
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  console.log('[VaultDL] Background service worker loaded.');
})();
