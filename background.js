// ============================================
// LinkedIn Cold Connector — Background Service Worker
// Owns the ENTIRE connection loop so it persists
// even when the popup is closed.
// Progress is stored in chrome.storage.local
// for the popup to read whenever it opens.
// ============================================

let batchState = {
  running: false,
  urls: [],
  delay: 8,
  currentIndex: 0,
  connected: 0,
  skipped: 0,
  failed: 0,
  total: 0,
  logs: [],
  statusText: 'Ready',
  statusType: ''
};

// Restore state from storage on startup
chrome.storage.local.get(['batchState'], (data) => {
  if (data.batchState) {
    batchState = data.batchState;
    // If it was running when the service worker died, resume
    if (batchState.running) {
      runBatchLoop();
    }
  }
});

function saveState() {
  // Keep only last 100 logs to avoid storage bloat
  if (batchState.logs.length > 100) {
    batchState.logs = batchState.logs.slice(-100);
  }
  chrome.storage.local.set({ batchState: { ...batchState } });
}

function addLog(message, type = '') {
  const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  batchState.logs.push({ time, message, type });
  saveState();
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'startBatch') {
    // Start a new batch
    batchState = {
      running: true,
      urls: message.urls,
      delay: message.delay || 8,
      currentIndex: 0,
      connected: 0,
      skipped: 0,
      failed: 0,
      total: message.urls.length,
      logs: [],
      statusText: `Processing ${message.urls.length} profiles...`,
      statusType: 'running',
      batchAction: message.batchAction || 'connect'
    };
    addLog(`Starting: ${message.urls.length} LinkedIn profiles to connect`, 'info');
    saveState();
    runBatchLoop();
    sendResponse({ status: 'started' });
    return true;
  }

  if (message.action === 'stopBatch') {
    batchState.running = false;
    batchState.statusText = 'Stopped by user';
    batchState.statusType = 'error';
    addLog('Stopped by user', 'warning');
    saveState();
    sendResponse({ status: 'stopped' });
    return true;
  }

  if (message.action === 'getStatus') {
    sendResponse({ ...batchState });
    return true;
  }

  if (message.action === 'clearStatus') {
    batchState = {
      running: false, urls: [], delay: 8, currentIndex: 0,
      connected: 0, skipped: 0, failed: 0, total: 0,
      logs: [], statusText: 'Ready', statusType: '',
      batchAction: 'connect'
    };
    saveState();
    sendResponse({ status: 'cleared' });
    return true;
  }

  if (message.action === 'startSearch') {
    // Start a LinkedIn search-based batch
    batchState = {
      running: true,
      urls: [], // Will be populated by scraping
      delay: message.delay || 8,
      currentIndex: 0,
      connected: 0,
      skipped: 0,
      failed: 0,
      total: 0,
      logs: [],
      statusText: 'Searching LinkedIn...',
      statusType: 'running',
      batchAction: message.searchAction || 'connect'
    };
    addLog(`Starting LinkedIn search: "${message.keyword}" ${message.company ? 'at ' + message.company : ''}`, 'info');
    saveState();
    runSearchAndProcess(message);
    sendResponse({ status: 'started' });
    return true;
  }
});

// ============================================
// Main batch loop — runs in the background
// ============================================
async function runBatchLoop() {
  const { urls, delay } = batchState;

  for (let i = batchState.currentIndex; i < urls.length; i++) {
    // Re-check running state (may have been stopped)
    if (!batchState.running) {
      addLog('Batch stopped', 'warning');
      break;
    }

    batchState.currentIndex = i;
    const url = urls[i];
    batchState.statusText = `Connecting ${i + 1}/${urls.length}...`;
    batchState.statusType = 'running';
    addLog(`Processing: ${url}`, 'info');
    saveState();

    try {
      const result = await processProfile(url);
      const verb = batchState.batchAction === 'follow' ? 'Followed' : 'Connected';
      const verbPast = batchState.batchAction === 'follow' ? 'following' : 'connected';

      if (result.status === 'connected') {
        batchState.connected++;
        addLog(`✓ ${verb}: ${url}`, 'success');
      } else if (result.status === 'already_connected') {
        batchState.skipped++;
        addLog(`⊘ Already ${verbPast}: ${url}`, 'warning');
      } else if (result.status === 'skipped') {
        batchState.skipped++;
        addLog(`⊘ Skipped: ${result.reason || url}`, 'warning');
      } else {
        batchState.failed++;
        addLog(`✗ Failed: ${result.reason || url}`, 'error');
      }
    } catch (err) {
      batchState.failed++;
      addLog(`✗ Error: ${err.message}`, 'error');
    }

    saveState();

    // Delay between requests (with random jitter)
    if (i < urls.length - 1 && batchState.running) {
      const jitter = Math.random() * 3;
      const waitTime = (delay + jitter) * 1000;
      addLog(`Waiting ${(waitTime / 1000).toFixed(1)}s...`, '');
      saveState();
      await sleep(waitTime);
    }
  }

  // Done
  if (batchState.running) {
    const action = batchState.batchAction === 'follow' ? 'followed' : 'connected';
    batchState.statusText = `Done! ${batchState.connected} ${action}, ${batchState.skipped} skipped, ${batchState.failed} failed`;
    batchState.statusType = 'active';
    addLog(`Completed: ${batchState.connected} ${action}, ${batchState.skipped} skipped, ${batchState.failed} failed`, 'success');
  }
  batchState.running = false;
  batchState.currentIndex = batchState.total;
  saveState();
}

// ============================================
// LinkedIn Search → Scrape → Process pipeline
// ============================================
async function runSearchAndProcess(params) {
  const { keyword, company, location, pages, delay, searchAction } = params;

  // Build LinkedIn search URL
  let searchTerms = [];
  if (keyword) searchTerms.push(keyword);
  if (company) searchTerms.push(company);
  const searchQuery = searchTerms.join(' ');

  addLog(`Searching LinkedIn for: "${searchQuery}"`, 'info');

  let allProfileUrls = [];

  // Scrape each search results page
  for (let page = 1; page <= pages; page++) {
    if (!batchState.running) break;

    batchState.statusText = `Scraping search page ${page}/${pages}...`;
    saveState();

    const pageOffset = (page - 1) * 10;
    let searchUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(searchQuery)}&origin=GLOBAL_SEARCH_HEADER&page=${page}`;

    // Add location to URL if specified
    if (location) {
      searchUrl += `&geoUrn=&geo=${encodeURIComponent(location)}`;
    }

    addLog(`Scraping page ${page}: ${searchUrl}`, 'info');

    try {
      const profileUrls = await scrapeSearchPage(searchUrl);
      addLog(`Page ${page}: found ${profileUrls.length} profiles`, 'success');
      allProfileUrls = allProfileUrls.concat(profileUrls);
    } catch (err) {
      addLog(`Page ${page} error: ${err.message}`, 'error');
    }

    // Delay between pages
    if (page < pages && batchState.running) {
      await sleep(3000);
    }
  }

  // Deduplicate
  allProfileUrls = [...new Set(allProfileUrls)];

  if (allProfileUrls.length === 0) {
    batchState.statusText = 'No profiles found in search results';
    batchState.statusType = 'error';
    batchState.running = false;
    addLog('No profiles found. Try different keywords.', 'error');
    saveState();
    return;
  }

  addLog(`Total unique profiles found: ${allProfileUrls.length}`, 'success');

  // Now set up the batch and run it
  batchState.urls = allProfileUrls;
  batchState.total = allProfileUrls.length;
  batchState.currentIndex = 0;
  batchState.statusText = `Processing ${allProfileUrls.length} profiles...`;
  saveState();

  await runBatchLoop();
}

// Scrape a LinkedIn search results page for profile URLs
async function scrapeSearchPage(searchUrl) {
  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: searchUrl, active: false });
    await waitForTabLoad(tab.id, 20000);
    await sleep(4000);

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractProfileLinks,
      args: []
    });

    try { await chrome.tabs.remove(tab.id); } catch (e) {}

    return results?.[0]?.result || [];
  } catch (err) {
    if (tab?.id) { try { await chrome.tabs.remove(tab.id); } catch (e) {} }
    throw err;
  }
}

// This function runs INSIDE the LinkedIn search results page
function extractProfileLinks() {
  const links = new Set();

  // Strategy 1: Look for profile links in search results
  const allLinks = document.querySelectorAll('a[href*="/in/"]');
  for (const link of allLinks) {
    let href = link.href;
    // Clean up the URL — only keep the profile path
    const match = href.match(/(https?:\/\/[^/]*linkedin\.com\/in\/[^/?#]+)/);
    if (match) {
      const profileUrl = match[1];
      // Skip your own profile and generic links
      if (!profileUrl.includes('/in/me') && !profileUrl.includes('/in/miniProfile')) {
        links.add(profileUrl);
      }
    }
  }

  // Strategy 2: Also check for entity results with profile data
  const entityLinks = document.querySelectorAll('[data-chameleon-result-urn] a[href*="/in/"], .entity-result a[href*="/in/"]');
  for (const link of entityLinks) {
    const match = link.href.match(/(https?:\/\/[^/]*linkedin\.com\/in\/[^/?#]+)/);
    if (match) links.add(match[1]);
  }

  return Array.from(links);
}

// ============================================
// Process a single profile (connect OR follow)
// ============================================
async function processProfile(profileUrl) {
  const action = batchState.batchAction || 'connect';
  if (action === 'follow') {
    return await followProfile(profileUrl);
  } else {
    return await connectToProfile(profileUrl);
  }
}

// ============================================
// Follow a LinkedIn profile
// ============================================
async function followProfile(profileUrl) {
  let tab = null;
  try {
    let url = profileUrl.trim();
    if (!url.startsWith('http')) url = 'https://' + url;
    url = url.replace(/^http:\/\//, 'https://');
    url = url.replace(/\/+$/, '');

    tab = await chrome.tabs.create({ url: url, active: false });
    await waitForTabLoad(tab.id, 20000);
    await sleep(5000);

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: performFollow,
      args: []
    });

    try { await chrome.tabs.remove(tab.id); } catch (e) {}
    return results?.[0]?.result || { status: 'failed', reason: 'No result' };
  } catch (err) {
    if (tab?.id) { try { await chrome.tabs.remove(tab.id); } catch (e) {} }
    return { status: 'failed', reason: err.message };
  }
}

// This function runs INSIDE the LinkedIn tab to click Follow
function performFollow() {
  return new Promise(async (resolve) => {
    try {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const currentUrl = window.location.href;

      if (currentUrl.includes('/login') || currentUrl.includes('/authwall')) {
        return resolve({ status: 'failed', reason: 'Login required' });
      }

      await wait(2000);

      function getCleanText(el) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll('svg, .visually-hidden, [class*="sr-only"]').forEach(e => e.remove());
        return clone.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
      }

      function isVisible(el) {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      }

      const allClickables = Array.from(document.querySelectorAll('button, a, [role="button"]'));

      // Look for Follow button
      for (const btn of allClickables) {
        if (!isVisible(btn)) continue;
        const text = getCleanText(btn);
        const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();

        if (text === 'follow' || ariaLabel.includes('follow') && !ariaLabel.includes('following') && !ariaLabel.includes('unfollow')) {
          btn.click();
          await wait(1500);
          return resolve({ status: 'connected' }); // 'connected' maps to success
        }
      }

      // Check if already following
      const isFollowing = allClickables.some(btn => {
        const text = getCleanText(btn);
        return text === 'following' || text === 'unfollow';
      });

      if (isFollowing) {
        return resolve({ status: 'already_connected', reason: 'Already following' });
      }

      return resolve({ status: 'failed', reason: 'Follow button not found' });
    } catch (err) {
      resolve({ status: 'failed', reason: err.message });
    }
  });
}

// ============================================
// Connect to a single LinkedIn profile
// ============================================
async function connectToProfile(profileUrl) {
  let tab = null;

  try {
    let url = profileUrl.trim();
    if (!url.startsWith('http')) url = 'https://' + url;
    url = url.replace(/^http:\/\//, 'https://');
    url = url.replace(/\/+$/, '');

    // Create a new tab with the LinkedIn profile
    tab = await chrome.tabs.create({ url: url, active: false });

    // Wait for the tab to fully load
    await waitForTabLoad(tab.id, 20000);

    // LinkedIn is a heavy SPA — give it extra time to hydrate
    await sleep(5000);

    // Inject and execute the connect script
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: performConnect,
      args: []
    });

    const result = results?.[0]?.result;

    try { await chrome.tabs.remove(tab.id); } catch (e) {}

    return result || { status: 'failed', reason: 'No result from content script' };

  } catch (err) {
    if (tab?.id) {
      try { await chrome.tabs.remove(tab.id); } catch (e) {}
    }
    return { status: 'failed', reason: err.message };
  }
}

// Wait for a tab to complete loading
function waitForTabLoad(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeout);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================
// This function runs INSIDE the LinkedIn tab
// It finds and clicks the Connect button
// ============================================
function performConnect() {
  return new Promise(async (resolve) => {
    try {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));

      // --- Pre-checks ---
      const currentUrl = window.location.href;
      if (!currentUrl.includes('linkedin.com')) {
        return resolve({ status: 'failed', reason: 'Not a LinkedIn page' });
      }
      if (currentUrl.includes('/login') || currentUrl.includes('/authwall') || currentUrl.includes('/checkpoint')) {
        return resolve({ status: 'failed', reason: 'LinkedIn login required — please log in first' });
      }

      // Wait for page to fully render (LinkedIn SPA is slow)
      await wait(3000);

      // Helper: get clean text from element (ignoring SVGs, icons, sr-only text)
      function getCleanText(el) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll('svg, .visually-hidden, .a11y-text, [class*="sr-only"]').forEach(e => e.remove());
        return clone.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
      }

      // Helper: check if element is visible
      function isVisible(el) {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      }

      // ========================================
      // STRATEGY 1: Direct "Connect" button or link
      // NOTE: LinkedIn renders "Connect" as <a> tag on many profiles!
      // ========================================
      let connectBtn = null;
      const allClickables = Array.from(document.querySelectorAll('button, a, [role="button"]'));

      for (const btn of allClickables) {
        if (!isVisible(btn)) continue;
        const text = getCleanText(btn);
        const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();

        if (
          text === 'connect' ||
          (ariaLabel.includes('invite') && ariaLabel.includes('connect')) ||
          ariaLabel === 'connect'
        ) {
          if (!text.includes('disconnect') && !ariaLabel.includes('disconnect')) {
            connectBtn = btn;
            break;
          }
        }
      }

      // ========================================
      // STRATEGY 2: "More" / "More actions" dropdown
      // ========================================
      if (!connectBtn) {
        const moreButtons = allClickables.filter(btn => {
          if (!isVisible(btn)) return false;
          const text = getCleanText(btn);
          const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();
          return (
            text === 'more' ||
            text === 'more actions' ||
            ariaLabel === 'more' ||
            ariaLabel.includes('more actions') ||
            ariaLabel.includes('more options') ||
            btn.classList.contains('artdeco-dropdown__trigger') ||
            (ariaLabel.includes('more') && btn.closest('.pvs-profile-actions, .pv-top-card, [class*="profile"]'))
          );
        });

        for (const moreBtn of moreButtons) {
          moreBtn.click();
          await wait(2000);

          const menuItems = document.querySelectorAll(
            '[role="menuitem"], ' +
            '.artdeco-dropdown__content-inner li, ' +
            '.artdeco-dropdown__item, ' +
            'div[data-control-name="connect"], ' +
            '.artdeco-dropdown__content button, ' +
            '.artdeco-dropdown__content a, ' +
            '.artdeco-dropdown__content div[role="button"]'
          );

          for (const item of menuItems) {
            const text = getCleanText(item);
            const ariaLabel = (item.getAttribute('aria-label') || '').toLowerCase();
            if (
              (text.includes('connect') && !text.includes('disconnect')) ||
              (ariaLabel.includes('connect') && !ariaLabel.includes('disconnect'))
            ) {
              item.click();
              await wait(2000);
              connectBtn = 'clicked_from_dropdown';
              break;
            }
          }
          if (connectBtn) break;

          const allSpans = document.querySelectorAll('.artdeco-dropdown__content span, .artdeco-dropdown__content div');
          for (const span of allSpans) {
            const text = span.textContent.trim().toLowerCase();
            if (text === 'connect') {
              const clickable = span.closest('[role="menuitem"], li, button, a, [role="button"]');
              if (clickable) {
                clickable.click();
                await wait(2000);
                connectBtn = 'clicked_from_dropdown';
                break;
              }
            }
          }
          if (connectBtn) break;

          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await wait(500);
        }
      }

      // ========================================
      // STRATEGY 3: "Follow" → "More" → "Connect"
      // ========================================
      if (!connectBtn) {
        const followBtn = allClickables.find(btn => {
          if (!isVisible(btn)) return false;
          const text = getCleanText(btn);
          return text === 'follow' || text === 'following';
        });

        if (followBtn) {
          const profileActions = followBtn.closest('.pvs-profile-actions, .pv-top-card-v2-ctas, section, div[class*="actions"]');
          if (profileActions) {
            const overflowBtns = profileActions.querySelectorAll('button, a, [role="button"]');
            for (const btn of overflowBtns) {
              const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();
              const text = getCleanText(btn);
              if (ariaLabel.includes('more') || ariaLabel === 'more' || text === 'more' || text === '') {
                btn.click();
                await wait(2000);

                const items = document.querySelectorAll('[role="menuitem"], .artdeco-dropdown__content-inner li');
                for (const item of items) {
                  const itemText = getCleanText(item);
                  if (itemText.includes('connect') && !itemText.includes('disconnect')) {
                    item.click();
                    await wait(2000);
                    connectBtn = 'clicked_from_overflow';
                    break;
                  }
                }
                if (connectBtn) break;

                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                await wait(500);
              }
            }
          }
        }
      }

      // ========================================
      // No Connect button found — check why
      // ========================================
      if (!connectBtn) {
        const hasMessage = allClickables.some(btn => getCleanText(btn).includes('message'));
        const hasPending = allClickables.some(btn => getCleanText(btn).includes('pending'));

        if (hasPending) {
          return resolve({ status: 'already_connected', reason: 'Connection already pending' });
        }
        if (hasMessage) {
          return resolve({ status: 'already_connected', reason: 'Already connected (Message button found)' });
        }

        const pageText = document.body.innerText.toLowerCase();
        if (pageText.includes('degree connection') || pageText.includes('1st')) {
          return resolve({ status: 'already_connected', reason: '1st degree connection' });
        }

        const visibleBtnTexts = allClickables
          .filter(btn => isVisible(btn))
          .map(btn => getCleanText(btn))
          .filter(t => t.length > 0 && t.length < 50)
          .slice(0, 15);

        return resolve({
          status: 'failed',
          reason: `Connect button not found. Visible buttons: [${visibleBtnTexts.join(', ')}]`
        });
      }

      // ========================================
      // Click the Connect button if not already clicked
      // ========================================
      if (connectBtn !== 'clicked_from_dropdown' && connectBtn !== 'clicked_from_overflow') {
        connectBtn.click();
        await wait(2500);
      }

      // ========================================
      // Handle the connection modal — SEND WITHOUT A NOTE
      // ========================================
      await wait(1000);

      for (let attempt = 0; attempt < 3; attempt++) {
        const modalButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
        let sendWithoutNoteBtn = null;
        let sendBtn = null;
        let gotItBtn = null;

        for (const btn of modalButtons) {
          const text = btn.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
          const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();

          if (text.includes('send without a note') || ariaLabel.includes('send without a note')) {
            sendWithoutNoteBtn = btn;
            break;
          }
          if (text === 'send now' || text === 'send' || ariaLabel === 'send now' || ariaLabel === 'send invitation') {
            sendBtn = btn;
          }
          if (text === 'got it' || text === 'ok' || text === 'dismiss') {
            gotItBtn = btn;
          }
        }

        if (sendWithoutNoteBtn) {
          sendWithoutNoteBtn.click();
          await wait(1500);
          return resolve({ status: 'connected' });
        }
        if (sendBtn) {
          sendBtn.click();
          await wait(1500);
          return resolve({ status: 'connected' });
        }
        if (gotItBtn) {
          gotItBtn.click();
          return resolve({ status: 'failed', reason: 'Weekly invitation limit reached' });
        }

        const emailInput = document.querySelector('input[name="email"], input[type="email"], input[placeholder*="email"], #email');
        if (emailInput) {
          return resolve({ status: 'skipped', reason: 'Email address required to connect' });
        }

        await wait(1500);
      }

      return resolve({ status: 'connected' });

    } catch (err) {
      resolve({ status: 'failed', reason: 'Script error: ' + err.message });
    }
  });
}
