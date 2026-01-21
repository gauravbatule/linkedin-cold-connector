// ============================================
// LinkedIn Cold Connector — Content Script
// Runs on LinkedIn pages for additional support
// ============================================

// This content script provides additional utility
// when the extension is active on LinkedIn

(function() {
  'use strict';

  // Listen for messages from background/popup
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'getPageInfo') {
      // Return information about the current LinkedIn page
      const info = getPageInfo();
      sendResponse(info);
    }

    if (message.action === 'clickConnect') {
      clickConnectButton().then(result => sendResponse(result));
      return true; // async
    }
  });

  function getPageInfo() {
    const nameEl = document.querySelector('h1.text-heading-xlarge') ||
                   document.querySelector('.pv-text-details__left-panel h1') ||
                   document.querySelector('[data-anonymize="person-name"]');

    const titleEl = document.querySelector('.text-body-medium.break-words') ||
                    document.querySelector('.pv-text-details__left-panel .text-body-medium');

    return {
      url: window.location.href,
      name: nameEl?.textContent?.trim() || 'Unknown',
      title: titleEl?.textContent?.trim() || '',
      isProfile: window.location.pathname.startsWith('/in/'),
      isLoggedIn: !window.location.pathname.includes('/login')
    };
  }

  async function clickConnectButton() {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));

    try {
      // Find connect button
      const buttons = document.querySelectorAll('button');
      for (const btn of buttons) {
        const text = btn.textContent.trim().toLowerCase();
        if (text === 'connect' && btn.offsetParent !== null) {
          btn.click();
          await wait(2000);

          // Handle modal — send without note
          const modalBtns = document.querySelectorAll('button');
          for (const mb of modalBtns) {
            const mt = mb.textContent.trim().toLowerCase();
            if (mt.includes('send without a note') || mt === 'send now' || mt === 'send') {
              mb.click();
              await wait(1000);
              return { status: 'connected' };
            }
          }
          return { status: 'connected' };
        }
      }
      return { status: 'failed', reason: 'Connect button not found' };
    } catch (err) {
      return { status: 'failed', reason: err.message };
    }
  }

})();
