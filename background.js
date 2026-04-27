/**
 * .human Extension — Background Service Worker
 */

'use strict';

// Set default settings on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set({
    human_settings: {
      rule1_compulsion: true,
      rule3_disclosure: true,
      rule4_pressure: true,
      rule5_defaults: true,
      rule8_neutrality: true,
      rule9_completion: true,
    }
  });
  console.log('.human extension installed. Constitutional standard active.');
});

// Update badge with fix count when tab updates
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    chrome.action.setBadgeBackgroundColor({ color: '#1D9E75', tabId });
  }
});
