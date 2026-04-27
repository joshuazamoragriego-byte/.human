/**
 * .human Extension — Popup Script
 */

'use strict';

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function init() {
  const tab = await getActiveTab();

  // Show current site
  const url = new URL(tab.url);
  document.getElementById('site-url').textContent = url.hostname;

  // Get report from content script
  try {
    const report = await chrome.tabs.sendMessage(tab.id, { type: 'GET_REPORT' });
    updateStats(report);
    updateLog(report);
    loadSettings(report.settings);
  } catch (e) {
    document.getElementById('site-badge').textContent = 'Not active';
    document.getElementById('site-badge').className = 'site-badge badge-inactive';
    document.getElementById('status-text').textContent = 'Inactive';
  }

  // Toggle handlers
  ['rule1', 'rule3', 'rule4', 'rule5', 'rule8', 'rule9'].forEach(id => {
    document.getElementById(id).addEventListener('change', async () => {
      const settings = getToggleState();
      await chrome.tabs.sendMessage(tab.id, { type: 'UPDATE_SETTINGS', settings });
      chrome.storage.sync.set({ human_settings: settings });
    });
  });

  // Export
  document.getElementById('export-log').addEventListener('click', async () => {
    const report = await chrome.tabs.sendMessage(tab.id, { type: 'GET_REPORT' });
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `human-audit-${Date.now()}.json`;
    a.click();
  });

  // Clear log (visual only)
  document.getElementById('clear-log').addEventListener('click', () => {
    document.getElementById('log-items').innerHTML = '<div class="empty-log">Log cleared.</div>';
  });
}

function updateStats(report) {
  document.getElementById('fix-count').textContent = report.fixCount || 0;
  document.getElementById('violation-count').textContent = report.violationCount || 0;
}

function updateLog(report) {
  const container = document.getElementById('log-items');
  const items = [...(report.fixes || []).map(f => ({ ...f, type: 'fix' })),
                 ...(report.violations || []).map(v => ({ ...v, type: 'violation' }))];

  if (items.length === 0) {
    container.innerHTML = '<div class="empty-log">No activity yet on this page.</div>';
    return;
  }

  // Sort by timestamp, most recent first
  items.sort((a, b) => b.ts - a.ts);

  container.innerHTML = items.slice(0, 12).map(item => `
    <div class="log-item log-${item.type}">
      <span class="log-rule">${item.rule}</span>
      <span class="log-text">${item.action}${item.detail ? ': ' + item.detail.slice(0, 50) : ''}</span>
    </div>
  `).join('');
}

function loadSettings(settings) {
  if (!settings) return;
  const map = {
    rule1_compulsion: 'rule1',
    rule3_disclosure: 'rule3',
    rule4_pressure: 'rule4',
    rule5_defaults: 'rule5',
    rule8_neutrality: 'rule8',
    rule9_completion: 'rule9',
  };
  Object.entries(map).forEach(([settingKey, elemId]) => {
    const el = document.getElementById(elemId);
    if (el && settings[settingKey] !== undefined) {
      el.checked = settings[settingKey];
    }
  });
}

function getToggleState() {
  return {
    rule1_compulsion: document.getElementById('rule1').checked,
    rule3_disclosure: document.getElementById('rule3').checked,
    rule4_pressure: document.getElementById('rule4').checked,
    rule5_defaults: document.getElementById('rule5').checked,
    rule8_neutrality: document.getElementById('rule8').checked,
    rule9_completion: document.getElementById('rule9').checked,
  };
}

init();
