// ============================================
// LinkedIn Cold Connector — Popup Script
// Two modes: Google Sheet & LinkedIn Search
// Sends work to background service worker
// ============================================

(() => {
  'use strict';

  // ---- DOM References ----
  const sheetUrlInput    = document.getElementById('sheetUrl');
  const fetchColumnsBtn  = document.getElementById('fetchColumnsBtn');
  const columnSection    = document.getElementById('columnSection');
  const columnSelect     = document.getElementById('columnSelect');
  const delayRange       = document.getElementById('delayRange');
  const delayValue       = document.getElementById('delayValue');
  const startRowInput    = document.getElementById('startRow');
  const endRowInput      = document.getElementById('endRow');
  const startBtn         = document.getElementById('startBtn');
  const stopBtn          = document.getElementById('stopBtn');
  const progressSection  = document.getElementById('progressSection');
  const progressBar      = document.getElementById('progressBar');
  const progressCount    = document.getElementById('progressCount');
  const statConnected    = document.getElementById('statConnected');
  const statSkipped      = document.getElementById('statSkipped');
  const statFailed       = document.getElementById('statFailed');
  const logSection       = document.getElementById('logSection');
  const logContainer     = document.getElementById('logContainer');
  const statusDot        = document.getElementById('statusDot');
  const statusText       = document.getElementById('statusText');
  const downloadBtn      = document.getElementById('downloadBtn');

  // Search mode DOM
  const searchKeyword    = document.getElementById('searchKeyword');
  const searchCompany    = document.getElementById('searchCompany');
  const searchLocation   = document.getElementById('searchLocation');
  const searchPages      = document.getElementById('searchPages');
  const searchAction     = document.getElementById('searchAction');
  const searchPreview    = document.getElementById('searchPreview');
  const searchPreviewText = document.getElementById('searchPreviewText');

  // Tabs
  const tabSheet         = document.getElementById('tabSheet');
  const tabSearch        = document.getElementById('tabSearch');
  const contentSheet     = document.getElementById('contentSheet');
  const contentSearch    = document.getElementById('contentSearch');

  let sheetData = [];
  let currentMode = 'sheet'; // 'sheet' or 'search'
  let pollInterval = null;
  let lastLogCount = 0;

  // ========================================
  // TAB SWITCHING
  // ========================================
  tabSheet.addEventListener('click', () => switchTab('sheet'));
  tabSearch.addEventListener('click', () => switchTab('search'));

  function switchTab(mode) {
    currentMode = mode;
    tabSheet.classList.toggle('active', mode === 'sheet');
    tabSearch.classList.toggle('active', mode === 'search');
    contentSheet.classList.toggle('active', mode === 'sheet');
    contentSearch.classList.toggle('active', mode === 'search');
    updateStartButton();
  }

  function updateStartButton() {
    if (currentMode === 'sheet') {
      startBtn.disabled = !columnSelect.value;
      startBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polygon points="5 3 19 12 5 21 5 3"/>
        </svg>
        Start Connecting
      `;
    } else {
      const keyword = searchKeyword.value.trim();
      startBtn.disabled = !keyword;
      const action = searchAction.value === 'follow' ? 'Following' : 'Connecting';
      startBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polygon points="5 3 19 12 5 21 5 3"/>
        </svg>
        Start ${action}
      `;
    }
  }

  // ========================================
  // SEARCH MODE — Preview & Validation
  // ========================================
  function updateSearchPreview() {
    const keyword = searchKeyword.value.trim();
    const company = searchCompany.value.trim();
    const location = searchLocation.value.trim();
    const pages = parseInt(searchPages.value) || 3;
    const action = searchAction.value;

    if (!keyword && !company) {
      searchPreview.style.display = 'none';
      startBtn.disabled = true;
      return;
    }

    let desc = `Will ${action} people`;
    const parts = [];
    if (keyword) parts.push(`matching "${keyword}"`);
    if (company) parts.push(`at "${company}"`);
    if (location) parts.push(`in "${location}"`);
    desc += ' ' + parts.join(', ');
    desc += ` — ~${pages * 10} profiles (${pages} pages)`;

    searchPreview.style.display = 'flex';
    searchPreviewText.textContent = desc;
    startBtn.disabled = false;
    updateStartButton();
  }

  searchKeyword.addEventListener('input', updateSearchPreview);
  searchCompany.addEventListener('input', updateSearchPreview);
  searchLocation.addEventListener('input', updateSearchPreview);
  searchPages.addEventListener('input', updateSearchPreview);
  searchAction.addEventListener('change', updateSearchPreview);

  // ========================================
  // GOOGLE SHEET — Fetch & Parse (Paginated)
  // ========================================
  function parseSheetId(url) {
    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  function parseGid(url) {
    const match = url.match(/gid=(\d+)/);
    return match ? match[1] : null;
  }

  async function fetchSheetData(sheetId, gid) {
    const CHUNK_SIZE = 500;
    let offset = 0;
    let allDataRows = [];
    let headers = [];

    setStatus('Fetching spreadsheet (paginating)...', 'running');

    while (true) {
      const query = encodeURIComponent(`SELECT * LIMIT ${CHUNK_SIZE} OFFSET ${offset}`);
      const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&gid=${gid}&tq=${query}&headers=0`;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch sheet (HTTP ${response.status}). Make sure the sheet is publicly accessible.`);
      }
      const text = await response.text();
      const { headerRow, dataRows } = parseGvizResponse(text);

      if (offset === 0) headers = headerRow;
      if (dataRows.length === 0) break;

      allDataRows = allDataRows.concat(dataRows);
      log(`Fetched ${allDataRows.length} rows so far...`, 'info');
      setStatus(`Fetching rows: ${allDataRows.length}...`, 'running');

      if (dataRows.length < CHUNK_SIZE) break;
      offset += CHUNK_SIZE;
      await new Promise(r => setTimeout(r, 300));
    }

    return [headers, ...allDataRows];
  }

  function parseGvizResponse(responseText) {
    const jsonMatch = responseText.match(/google\.visualization\.Query\.setResponse\(([\s\S]+)\);?\s*$/);
    if (!jsonMatch) throw new Error('Could not parse spreadsheet response.');

    let data;
    try { data = JSON.parse(jsonMatch[1]); } catch (e) { throw new Error('Failed to parse JSON.'); }

    if (data.status === 'error') {
      throw new Error(data.errors?.[0]?.detailed_message || 'Unknown error');
    }

    const table = data.table;
    if (!table) throw new Error('Sheet appears empty.');

    const headerRow = table.cols.map(col => col.label || '');
    const dataRows = [];
    if (table.rows) {
      for (const row of table.rows) {
        const rowData = row.c.map(cell => {
          if (!cell) return '';
          return (cell.f || cell.v || '').toString();
        });
        dataRows.push(rowData);
      }
    }
    return { headerRow, dataRows };
  }

  function findHeaderRow(data) {
    for (let i = 0; i < Math.min(data.length, 15); i++) {
      const nonEmpty = data[i].filter(cell => cell && cell.length > 0);
      if (nonEmpty.length >= 3) return i;
    }
    return 0;
  }

  // ---- Logging ----
  function log(message, type = '') {
    logSection.style.display = 'flex';
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    entry.textContent = `[${time}] ${message}`;
    logContainer.appendChild(entry);
    logContainer.scrollTop = logContainer.scrollHeight;
  }

  function setStatus(text, type = '') {
    statusText.textContent = text;
    statusDot.className = 'status-dot ' + type;
  }

  // ========================================
  // SHEET MODE — Fetch Columns
  // ========================================
  fetchColumnsBtn.addEventListener('click', async () => {
    const url = sheetUrlInput.value.trim();
    if (!url) { setStatus('Please enter a Sheet URL', 'error'); return; }

    const sheetId = parseSheetId(url);
    if (!sheetId) { setStatus('Invalid Google Sheet URL', 'error'); return; }

    const gid = parseGid(url) || '0';
    fetchColumnsBtn.disabled = true;
    fetchColumnsBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="spin">
        <path d="M21 12a9 9 0 11-6.219-8.56"/>
      </svg>
      Fetching...
    `;

    try {
      sheetData = await fetchSheetData(sheetId, gid);
      if (sheetData.length === 0) throw new Error('Sheet appears to be empty.');

      const headerIndex = findHeaderRow(sheetData);
      const headers = sheetData[headerIndex];

      columnSelect.innerHTML = '<option value="">-- Choose a column --</option>';
      headers.forEach((header, idx) => {
        if (header && header.trim()) {
          const option = document.createElement('option');
          option.value = idx;
          option.textContent = header.trim();
          if (header.trim().toLowerCase().includes('linkedin')) option.selected = true;
          columnSelect.appendChild(option);
        }
      });

      columnSection.style.display = 'flex';
      const dataRows = sheetData.length - headerIndex - 1;
      endRowInput.value = Math.min(dataRows, 50);

      setStatus(`Found ${headers.filter(h => h).length} columns, ${dataRows} data rows`, 'active');
      log(`Sheet loaded: ${dataRows} rows, ${headers.filter(h => h).length} columns`, 'success');
      downloadBtn.disabled = false;
      if (columnSelect.value) startBtn.disabled = false;

    } catch (err) {
      setStatus('Error: ' + err.message, 'error');
      log('Error: ' + err.message, 'error');
    } finally {
      fetchColumnsBtn.disabled = false;
      fetchColumnsBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="1 4 1 10 7 10"/>
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
        </svg>
        Fetch Columns
      `;
    }
  });

  columnSelect.addEventListener('change', () => { updateStartButton(); });
  delayRange.addEventListener('input', () => { delayValue.textContent = delayRange.value + 's'; });

  // ========================================
  // START BUTTON — handles both modes
  // ========================================
  startBtn.addEventListener('click', async () => {
    const delay = parseInt(delayRange.value) || 8;

    if (currentMode === 'sheet') {
      // ---- Sheet mode ----
      const colIdx = parseInt(columnSelect.value);
      if (isNaN(colIdx)) { setStatus('Please select a column', 'error'); return; }

      const headerIndex = findHeaderRow(sheetData);
      const startRow = parseInt(startRowInput.value) || 1;
      const endRow = parseInt(endRowInput.value) || 50;

      const urls = [];
      for (let i = headerIndex + startRow; i <= Math.min(headerIndex + endRow, sheetData.length - 1); i++) {
        const cell = sheetData[i]?.[colIdx];
        if (cell && cell.trim()) {
          let url = cell.trim();
          if (!url.startsWith('http')) url = 'https://' + url;
          if (url.includes('linkedin.com')) urls.push(url);
        }
      }

      if (urls.length === 0) {
        setStatus('No LinkedIn URLs found in selected range', 'error');
        return;
      }

      chrome.runtime.sendMessage({
        action: 'startBatch',
        urls: urls,
        delay: delay,
        batchAction: 'connect'
      }, (response) => {
        if (response?.status === 'started') {
          log(`Sent ${urls.length} profiles to background`, 'info');
          switchToRunningUI();
          startPolling();
        }
      });

    } else {
      // ---- Search mode ----
      const keyword = searchKeyword.value.trim();
      const company = searchCompany.value.trim();
      const location = searchLocation.value.trim();
      const pages = parseInt(searchPages.value) || 3;
      const action = searchAction.value; // 'connect' or 'follow'

      if (!keyword && !company) {
        setStatus('Enter a keyword or company', 'error');
        return;
      }

      chrome.runtime.sendMessage({
        action: 'startSearch',
        keyword: keyword,
        company: company,
        location: location,
        pages: pages,
        delay: delay,
        searchAction: action
      }, (response) => {
        if (response?.status === 'started') {
          log(`Started LinkedIn search: "${keyword}" ${company ? 'at ' + company : ''} — ${pages} pages`, 'info');
          switchToRunningUI();
          startPolling();
        }
      });
    }
  });

  // ========================================
  // STOP
  // ========================================
  stopBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'stopBatch' }, () => {
      stopPolling();
      switchToIdleUI();
      setStatus('Stopped', 'error');
    });
  });

  // ========================================
  // POLLING — check background for progress
  // ========================================
  function startPolling() {
    lastLogCount = 0;
    logContainer.innerHTML = '';
    pollInterval = setInterval(pollStatus, 1500);
    pollStatus();
  }

  function stopPolling() {
    if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
  }

  function pollStatus() {
    chrome.runtime.sendMessage({ action: 'getStatus' }, (state) => {
      if (!state) return;

      const total = state.total || 1;
      const current = Math.min((state.currentIndex || 0) + 1, total);
      const progress = (current / total) * 100;

      progressSection.style.display = 'block';
      progressBar.style.width = Math.min(progress, 100) + '%';
      progressCount.textContent = `${current} / ${total}`;
      statConnected.textContent = state.connected || 0;
      statSkipped.textContent = state.skipped || 0;
      statFailed.textContent = state.failed || 0;
      setStatus(state.statusText || 'Working...', state.statusType || 'running');

      if (state.logs && state.logs.length > lastLogCount) {
        logSection.style.display = 'flex';
        const newLogs = state.logs.slice(lastLogCount);
        for (const entry of newLogs) {
          const el = document.createElement('div');
          el.className = `log-entry ${entry.type}`;
          el.textContent = `[${entry.time}] ${entry.message}`;
          logContainer.appendChild(el);
        }
        logContainer.scrollTop = logContainer.scrollHeight;
        lastLogCount = state.logs.length;
      }

      if (!state.running) {
        stopPolling();
        switchToIdleUI();
      }
    });
  }

  function switchToRunningUI() {
    startBtn.style.display = 'none';
    stopBtn.style.display = 'flex';
    progressSection.style.display = 'block';
  }

  function switchToIdleUI() {
    startBtn.style.display = 'flex';
    stopBtn.style.display = 'none';
  }

  // ========================================
  // On popup open — resume if running
  // ========================================
  chrome.runtime.sendMessage({ action: 'getStatus' }, (state) => {
    if (state && state.running) {
      switchToRunningUI();
      startPolling();
    } else if (state && state.total > 0 && !state.running) {
      progressSection.style.display = 'block';
      progressBar.style.width = '100%';
      progressCount.textContent = `${state.total} / ${state.total}`;
      statConnected.textContent = state.connected || 0;
      statSkipped.textContent = state.skipped || 0;
      statFailed.textContent = state.failed || 0;
      setStatus(state.statusText || 'Done', state.statusType || 'active');

      if (state.logs && state.logs.length > 0) {
        logSection.style.display = 'flex';
        for (const entry of state.logs) {
          const el = document.createElement('div');
          el.className = `log-entry ${entry.type}`;
          el.textContent = `[${entry.time}] ${entry.message}`;
          logContainer.appendChild(el);
        }
        logContainer.scrollTop = logContainer.scrollHeight;
      }
    }
  });

  // ---- Settings persistence ----
  chrome.storage.local.get(['sheetUrl', 'delay'], (data) => {
    if (data.sheetUrl) sheetUrlInput.value = data.sheetUrl;
    if (data.delay) { delayRange.value = data.delay; delayValue.textContent = data.delay + 's'; }
  });

  sheetUrlInput.addEventListener('change', () => { chrome.storage.local.set({ sheetUrl: sheetUrlInput.value }); });
  delayRange.addEventListener('change', () => { chrome.storage.local.set({ delay: delayRange.value }); });

  // ---- Download CSV ----
  downloadBtn.addEventListener('click', () => {
    if (sheetData.length === 0) return;
    const csvContent = sheetData.map(row =>
      row.map(cell => {
        const val = (cell || '').toString();
        if (val.includes(',') || val.includes('"') || val.includes('\n')) return '"' + val.replace(/"/g, '""') + '"';
        return val;
      }).join(',')
    ).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'linkedin_sheet_data.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    log(`Downloaded ${sheetData.length} rows as CSV`, 'success');
  });

  // Spin animation
  const style = document.createElement('style');
  style.textContent = `@keyframes spin { to { transform: rotate(360deg); } } .spin { animation: spin 1s linear infinite; }`;
  document.head.appendChild(style);

})();
