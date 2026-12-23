(function () {
  'use strict';

  var data = JSON.parse(document.getElementById('settings-data').textContent);
  var saved = data.settings;
  var defaults = data.defaults;

  // pebble-tool passes return_to when the page is opened from the emulator
  var returnTo = new URLSearchParams(location.search).get('return_to') || 'pebblejs://close#';

  var $ = function (id) { return document.getElementById(id); };
  var modelSelect = $('model');
  var customModel = $('custom-model');
  var instructions = $('system-message');
  var baseUrl = $('base-url');
  var serverList = $('servers');
  var importJson = $('import-json');

  // --- Helpers ---

  function parseUrl(value) {
    try {
      return new URL(value);
    } catch (e) {
      return null;
    }
  }

  function setError(input, message) {
    var error = input.closest('.field').querySelector('.error');
    error.textContent = message || '';
    error.hidden = !message;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
    } else {
      input.removeAttribute('aria-invalid');
    }
    return !message;
  }

  // confirm() isn't dependable in the phone app's web view, so ask on the button
  function onConfirmedClick(button, question, action) {
    var label = button.textContent;
    var timer = null;
    button.addEventListener('click', function () {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        button.textContent = label;
        action();
        return;
      }
      button.textContent = question;
      timer = setTimeout(function () {
        timer = null;
        button.textContent = label;
      }, 4000);
    });
  }

  function setUpReveal(button) {
    var input = button.parentNode.querySelector('input');
    var label = button.getAttribute('aria-label');
    button.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? 'Hide' : 'Show';
      button.setAttribute('aria-label', show ? label.replace('Show', 'Hide') : label);
    });
  }

  // --- MCP servers ---

  function serverElements() {
    return Array.prototype.slice.call(serverList.children);
  }

  // The API accepts only these characters in a server name
  function toServerName(text) {
    return text.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  }

  // "https://mcp.example.com/sse" -> "example"
  function suggestName(url) {
    var parts = url.hostname.split('.').filter(function (part) {
      return ['www', 'mcp', 'api'].indexOf(part) === -1;
    });
    return toServerName(parts.length > 1 ? parts[parts.length - 2] : parts[0] || '');
  }

  function setExpanded(element, expanded) {
    element.querySelector('.server-body').hidden = !expanded;
    element.querySelector('.server-toggle').setAttribute('aria-expanded', String(expanded));
  }

  function updateHeader(element) {
    var name = element.querySelector('.server-name').value.trim();
    var url = parseUrl(element.querySelector('.server-url').value.trim());
    var tools = readTools(element).length;
    var details = [url ? url.hostname : 'No URL yet'];
    if (tools) {
      details.push(tools + (tools === 1 ? ' tool' : ' tools'));
    }
    element.querySelector('.server-title').textContent = name || 'New server';
    element.querySelector('.server-host').textContent = details.join(', ');
    element.querySelector('.server-enabled').setAttribute('aria-label', 'Use ' + (name || 'this server'));
  }

  function readTools(element) {
    return element.querySelector('.server-tools').value.split(/[\s,]+/).filter(function (tool, i, all) {
      return tool && all.indexOf(tool) === i;
    });
  }

  function addServer(server, expanded) {
    var element = $('server-template').content.firstElementChild.cloneNode(true);
    var url = element.querySelector('.server-url');
    var name = element.querySelector('.server-name');
    var limits = server.tool_configuration || {};

    url.value = server.url || '';
    name.value = server.name || '';
    element.querySelector('.server-token').value = server.authorization_token || '';
    element.querySelector('.server-tools').value = (limits.allowed_tools || []).join(', ');
    element.querySelector('.server-enabled').checked = limits.enabled !== false;

    if (server.unusableHeaders && server.unusableHeaders.length) {
      var warning = element.querySelector('.server-warning');
      warning.textContent = 'This server may not work. Only a Bearer token can be sent, so this was not imported: ' +
        server.unusableHeaders.join(', ') + '.';
      warning.hidden = false;
    }

    // Labels in a repeated template can't have fixed ids
    Array.prototype.forEach.call(element.querySelectorAll('.field'), function (field) {
      var id = 'server-field-' + addServer.nextId++;
      field.querySelector('label').htmlFor = id;
      field.querySelector('input').id = id;
    });

    url.addEventListener('change', function () {
      var parsed = parseUrl(url.value.trim());
      if (parsed && !name.value.trim()) {
        name.value = suggestName(parsed);
        setError(name, '');
      }
    });
    element.addEventListener('input', function (event) {
      if (event.target === url || event.target === name) {
        setError(event.target, '');
      }
    });
    ['input', 'change'].forEach(function (type) {
      element.addEventListener(type, function () { updateHeader(element); });
    });
    element.querySelector('.server-toggle').addEventListener('click', function () {
      setExpanded(element, element.querySelector('.server-body').hidden);
    });
    setUpReveal(element.querySelector('.reveal'));
    onConfirmedClick(element.querySelector('.server-remove'), 'Tap again to remove', function () {
      element.remove();
      $('add-server').focus();
    });

    serverList.appendChild(element);
    updateHeader(element);
    setExpanded(element, expanded);
    return element;
  }
  addServer.nextId = 1;

  // The saved format is the API's original server definition, limits included
  function readServer(element) {
    var server = {
      type: 'url',
      url: element.querySelector('.server-url').value.trim(),
      name: element.querySelector('.server-name').value.trim()
    };
    var token = element.querySelector('.server-token').value.trim();
    var tools = readTools(element);
    var enabled = element.querySelector('.server-enabled').checked;

    if (token) {
      server.authorization_token = token;
    }
    if (tools.length || !enabled) {
      server.tool_configuration = { enabled: enabled };
      if (tools.length) {
        server.tool_configuration.allowed_tools = tools;
      }
    }
    return server;
  }

  function isBlank(element) {
    return ['.server-url', '.server-name', '.server-token', '.server-tools'].every(function (selector) {
      return !element.querySelector(selector).value.trim();
    });
  }

  function validateServer(element, usedNames) {
    var url = element.querySelector('.server-url');
    var name = element.querySelector('.server-name');
    var server = readServer(element);
    var parsed = parseUrl(server.url);

    var validUrl = setError(url,
      !server.url ? 'Enter the server\'s URL.' :
      !parsed || parsed.protocol !== 'https:' ? 'Enter a URL that starts with https://' : '');
    var validName = setError(name,
      !server.name ? 'Enter a name.' :
      !/^[A-Za-z0-9_-]+$/.test(server.name) ? 'Use only letters, digits, hyphens and underscores.' :
      usedNames.indexOf(server.name) !== -1 ? 'Another server already has this name.' : '');

    usedNames.push(server.name);
    if (!validUrl || !validName) {
      setExpanded(element, true);
    }
    return validUrl && validName;
  }

  // Accepts the API's list of servers, or the "mcpServers" object other apps use
  function parseImport(text) {
    var json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('This is not valid JSON.');
    }

    var servers;
    if (Array.isArray(json)) {
      servers = json;
    } else if (json && typeof json === 'object') {
      var byName = json.mcpServers || json;
      servers = byName.url ? [byName] : Object.keys(byName).map(function (name) {
        return Object.assign({}, byName[name], { name: name });
      });
    }
    if (!servers || !servers.length) {
      throw new Error('No servers found.');
    }

    return servers.map(function (server) {
      var url = server && typeof server.url === 'string' ? server.url : '';
      if (!url) {
        throw new Error('"' + ((server && server.name) || 'A server') + '" has no URL. Only remote servers work here.');
      }
      var headers = server.headers || {};
      var bearer = null;
      var unusableHeaders = Object.keys(headers).filter(function (name) {
        var match = name.toLowerCase() === 'authorization' && /^\s*Bearer\s+(.+)$/i.exec(headers[name]);
        bearer = match || bearer;
        return !match;
      });
      var parsed = parseUrl(url);
      return {
        url: url,
        name: toServerName(String(server.name || '')) || (parsed ? suggestName(parsed) : ''),
        authorization_token: server.authorization_token || (bearer ? bearer[1] : ''),
        tool_configuration: server.tool_configuration,
        unusableHeaders: unusableHeaders
      };
    });
  }

  // --- Form ---

  function updateModelField() {
    $('custom-model-field').hidden = modelSelect.value !== 'custom';
  }

  function fill() {
    var listed = Array.prototype.some.call(modelSelect.options, function (option) {
      return option.value === saved.model;
    });

    $('api-key').value = saved.api_key;
    if (saved.model === defaults.model) {
      modelSelect.value = '';
    } else {
      modelSelect.value = listed ? saved.model : 'custom';
      customModel.value = listed ? '' : saved.model;
    }
    customModel.placeholder = defaults.model;
    instructions.value = saved.system_message || defaults.system_message;
    $('web-search').checked = saved.web_search_enabled === 'true';
    $('show-activity').checked = saved.show_activity === 'true';
    $('hide-disclaimer').checked = saved.hide_disclaimer === 'true';
    baseUrl.value = saved.base_url;
    baseUrl.placeholder = defaults.base_url;
    updateModelField();

    var servers = [];
    try {
      servers = JSON.parse(saved.mcp_servers || '[]');
    } catch (e) {
      // Let the user repair it rather than dropping it
      importJson.value = saved.mcp_servers;
      $('import').open = true;
      setError(importJson, 'Your saved servers are not valid JSON.');
    }
    (Array.isArray(servers) ? servers : []).forEach(function (server) {
      addServer(server || {}, false);
    });
  }

  function validate() {
    var customUrl = baseUrl.value.trim();
    var parsed = parseUrl(customUrl);
    var usedNames = [];

    var valid = setError(customModel,
      modelSelect.value === 'custom' && !customModel.value.trim() ? 'Enter a model ID.' : '');
    serverElements().forEach(function (element) {
      if (isBlank(element)) {
        element.remove();
      } else {
        valid = validateServer(element, usedNames) && valid;
      }
    });
    if (!setError(baseUrl, customUrl && !(parsed && /^https?:$/.test(parsed.protocol)) ? 'Enter a full URL.' : '')) {
      $('advanced').open = true;
      valid = false;
    }
    return valid;
  }

  // Defaults are saved as '', so that they can change with app updates
  function orDefault(value, fallback) {
    return value === fallback ? '' : value;
  }

  function close(values) {
    location.href = returnTo + encodeURIComponent(JSON.stringify(values));
  }

  function save() {
    var servers = serverElements().map(readServer);
    close({
      api_key: $('api-key').value.trim(),
      base_url: orDefault(baseUrl.value.trim(), defaults.base_url),
      model: orDefault(modelSelect.value === 'custom' ? customModel.value.trim() : modelSelect.value, defaults.model),
      system_message: orDefault(instructions.value.trim(), defaults.system_message),
      web_search_enabled: String($('web-search').checked),
      show_activity: String($('show-activity').checked),
      hide_disclaimer: String($('hide-disclaimer').checked),
      mcp_servers: servers.length ? JSON.stringify(servers) : ''
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('form .reveal'), setUpReveal);
  modelSelect.addEventListener('change', updateModelField);
  [customModel, baseUrl, importJson].forEach(function (input) {
    input.addEventListener('input', function () { setError(input, ''); });
  });

  $('restore-instructions').addEventListener('click', function () {
    instructions.value = defaults.system_message;
  });

  $('add-server').addEventListener('click', function () {
    addServer({}, true).querySelector('.server-url').focus();
  });

  $('import-button').addEventListener('click', function () {
    var servers;
    try {
      servers = parseImport(importJson.value);
    } catch (e) {
      setError(importJson, e.message);
      return;
    }
    var names = serverElements().map(function (element) { return readServer(element).name; });
    servers.forEach(function (server) {
      addServer(server, names.indexOf(server.name) !== -1 || server.unusableHeaders.length > 0);
    });
    importJson.value = '';
    $('import').open = false;
  });

  onConfirmedClick($('reset'), 'Tap again to erase everything', function () {
    close({
      api_key: '', base_url: '', model: '', system_message: '', web_search_enabled: '', show_activity: '',
      hide_disclaimer: '', mcp_servers: ''
    });
  });

  $('form').addEventListener('submit', function (event) {
    event.preventDefault();
    var formError = $('form-error');
    formError.hidden = validate();
    if (formError.hidden) {
      save();
      return;
    }
    formError.textContent = 'Please fix the highlighted fields.';
    document.querySelector('[aria-invalid="true"]').focus();
  });

  fill();
})();
