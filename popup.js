document.addEventListener('DOMContentLoaded', async () => {
  const notOnOF = document.getElementById('not-on-of');
  const statusSection = document.getElementById('status-section');
  const listsSection = document.getElementById('lists-section');
  const filterSection = document.getElementById('filter-section');
  const progressSection = document.getElementById('progress-section');
  const btnScan = document.getElementById('btn-scan');
  const btnDownload = document.getElementById('btn-download');
  const btnStop = document.getElementById('btn-stop');
  const btnSelectAll = document.getElementById('btn-select-all');
  const statusBadge = document.getElementById('status-badge');
  const statusText = document.getElementById('status-text');
  const listsContainer = document.getElementById('lists-container');
  const progressText = document.getElementById('progress-text');
  const progressPercent = document.getElementById('progress-percent');
  const progressFill = document.getElementById('progress-fill');
  const downloadSpeed = document.getElementById('download-speed');

  let allSelected = true;
  let currentState = null;

  // Check if we're on OnlyFans
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isOnOF = tab && tab.url && tab.url.includes('onlyfans.com');

  if (!isOnOF) {
    notOnOF.style.display = 'flex';
    return;
  }

  // Show UI sections
  statusSection.style.display = 'block';
  btnScan.style.display = 'flex';

  // Load saved state from storage
  const stored = await chrome.storage.local.get(['vaultState']);
  if (stored.vaultState) {
    currentState = stored.vaultState;
    restoreState(currentState);
  }

  // Listen for state updates from background
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STATE_UPDATE') {
      currentState = msg.state;
      restoreState(currentState);
    }
  });

  function restoreState(state) {
    if (!state) return;

    if (state.status === 'scanning') {
      setScanning();
    } else if (state.status === 'scanned' && state.lists) {
      setScanned(state.lists);
    } else if (state.status === 'downloading') {
      setDownloading(state);
    } else if (state.status === 'done') {
      setDone(state);
    } else if (state.status === 'error') {
      setError(state.error);
    }
  }

  function setScanning() {
    statusBadge.className = 'badge badge-scanning';
    statusBadge.textContent = 'Scanning';
    statusText.innerHTML = '<span class="scanning-spinner"></span> Scanning your vault...';
    btnScan.style.display = 'none';
    btnDownload.style.display = 'none';
    btnStop.style.display = 'flex';
    listsSection.style.display = 'none';
    filterSection.style.display = 'none';
    progressSection.style.display = 'none';
  }

  function setScanned(lists) {
    statusBadge.className = 'badge badge-done';
    statusBadge.textContent = 'Ready';
    const totalItems = lists.reduce((sum, l) => sum + l.mediaCount, 0);
    statusText.textContent = `Found ${lists.length} list(s) with ${totalItems} media files.`;

    btnScan.style.display = 'none';
    btnStop.style.display = 'none';
    btnDownload.style.display = 'flex';

    // Populate lists
    listsSection.style.display = 'block';
    filterSection.style.display = 'block';
    listsContainer.innerHTML = '';

    if (lists.length === 0) {
      listsContainer.innerHTML = '<div class="empty-state">No vault lists found.</div>';
      btnDownload.style.display = 'none';
      return;
    }

    lists.forEach((list, idx) => {
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `
        <input type="checkbox" id="list-${idx}" data-list-id="${list.id}" checked>
        <div class="list-item-info">
          <div class="list-item-name">${escapeHtml(list.name)}</div>
          <div class="list-item-count">${list.mediaCount} items</div>
        </div>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.tagName !== 'INPUT') {
          const cb = item.querySelector('input');
          cb.checked = !cb.checked;
        }
      });
      listsContainer.appendChild(item);
    });
  }

  function setDownloading(state) {
    statusBadge.className = 'badge badge-downloading';
    statusBadge.textContent = 'Downloading';
    statusText.textContent = `Downloading: ${state.currentFile || '...'}`;

    btnScan.style.display = 'none';
    btnDownload.style.display = 'none';
    btnStop.style.display = 'flex';
    progressSection.style.display = 'block';

    const pct = state.totalFiles > 0 ? Math.round((state.downloadedFiles / state.totalFiles) * 100) : 0;
    progressText.textContent = `${state.downloadedFiles} / ${state.totalFiles} files`;
    progressPercent.textContent = `${pct}%`;
    progressFill.style.width = `${pct}%`;

    if (state.speed) {
      downloadSpeed.textContent = state.speed;
    }
  }

  function setDone(state) {
    statusBadge.className = 'badge badge-done';
    statusBadge.textContent = 'Complete';
    statusText.textContent = `Downloaded ${state.downloadedFiles || 0} files successfully.`;

    btnScan.style.display = 'flex';
    btnScan.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 4v6h6"/><path d="M23 20v-6h-6"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15"/></svg>
      Scan Again
    `;
    btnDownload.style.display = 'none';
    btnStop.style.display = 'none';

    progressSection.style.display = 'block';
    progressFill.style.width = '100%';
    progressPercent.textContent = '100%';
    progressText.textContent = `${state.downloadedFiles || 0} / ${state.totalFiles || 0} files`;
  }

  function setError(error) {
    statusBadge.className = 'badge badge-error';
    statusBadge.textContent = 'Error';
    statusText.textContent = error || 'An unknown error occurred.';

    btnScan.style.display = 'flex';
    btnDownload.style.display = 'none';
    btnStop.style.display = 'none';
  }

  // Scan button
  btnScan.addEventListener('click', () => {
    setScanning();
    chrome.tabs.sendMessage(tab.id, { type: 'SCAN_VAULT' });
  });

  // Download button
  btnDownload.addEventListener('click', () => {
    const selectedLists = [];
    listsContainer.querySelectorAll('input[type="checkbox"]:checked').forEach(cb => {
      selectedLists.push(cb.dataset.listId);
    });

    const mediaTypes = {
      photos: document.getElementById('filter-photos').checked,
      videos: document.getElementById('filter-videos').checked,
      audio: document.getElementById('filter-audio').checked,
    };

    if (selectedLists.length === 0) {
      statusText.textContent = 'Please select at least one list.';
      return;
    }

    chrome.runtime.sendMessage({
      type: 'START_DOWNLOAD',
      tabId: tab.id,
      selectedLists,
      mediaTypes,
    });
  });

  // Stop button
  btnStop.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_DOWNLOAD' });
    statusBadge.className = 'badge badge-idle';
    statusBadge.textContent = 'Stopped';
    statusText.textContent = 'Download stopped by user.';
    btnStop.style.display = 'none';
    btnScan.style.display = 'flex';
  });

  // Select all toggle
  btnSelectAll.addEventListener('click', () => {
    allSelected = !allSelected;
    listsContainer.querySelectorAll('input[type="checkbox"]').forEach(cb => {
      cb.checked = allSelected;
    });
    btnSelectAll.textContent = allSelected ? 'Deselect All' : 'Select All';
  });

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
});
