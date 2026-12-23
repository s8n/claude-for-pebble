// Settings, stored in localStorage. An empty value means "use the default", so
// that people who never changed a setting get new defaults with app updates.

var KEYS = ['api_key', 'base_url', 'model', 'system_message', 'web_search_enabled', 'show_activity', 'hide_disclaimer',
  'mcp_servers'];

var DEFAULTS = {
  base_url: 'https://api.anthropic.com/v1/messages',
  model: 'claude-haiku-5-5',
  system_message: "You're running on a Pebble smartwatch. Please respond in plain text without any formatting, keeping your responses within 1-3 sentences."
};

var VERSION = '2';

// Before version 2, the settings page saved the defaults as if they had been
// chosen. Clear those, or everyone who ever pressed Save stays on the old model.
var VERSION_1_DEFAULTS = {
  base_url: DEFAULTS.base_url,
  model: 'claude-haiku-4-5',
  system_message: DEFAULTS.system_message
};

function migrate() {
  if (localStorage.getItem('settings_version') === VERSION) {
    return;
  }

  Object.keys(VERSION_1_DEFAULTS).forEach(function (key) {
    if (localStorage.getItem(key) === VERSION_1_DEFAULTS[key]) {
      localStorage.removeItem(key);
    }
  });
  localStorage.setItem('settings_version', VERSION);
}

// The saved values as strings, '' where nothing is saved
function getSaved() {
  var saved = {};
  KEYS.forEach(function (key) {
    saved[key] = localStorage.getItem(key) || '';
  });
  return saved;
}

function parseServers(json) {
  if (!json.trim()) {
    return [];
  }
  try {
    var servers = JSON.parse(json);
    return Array.isArray(servers) ? servers : [];
  } catch (e) {
    console.log('Ignoring invalid MCP server settings');
    return [];
  }
}

// The values to use for a request
function load() {
  var saved = getSaved();
  return {
    apiKey: saved.api_key.trim(),
    baseUrl: saved.base_url || DEFAULTS.base_url,
    model: saved.model || DEFAULTS.model,
    systemMessage: saved.system_message || DEFAULTS.system_message,
    webSearch: saved.web_search_enabled === 'true',
    showActivity: saved.show_activity === 'true',
    hideDisclaimer: saved.hide_disclaimer === 'true',
    mcpServers: parseServers(saved.mcp_servers)
  };
}

function save(values) {
  KEYS.forEach(function (key) {
    var value = typeof values[key] === 'string' ? values[key].trim() : '';
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  });
}

module.exports = {
  DEFAULTS: DEFAULTS,
  migrate: migrate,
  getSaved: getSaved,
  load: load,
  save: save
};
