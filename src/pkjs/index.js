var claude = require('./claude');
var settings = require('./settings');
var settingsPage = require('./settings_page.json');

// Longest reply the watch can hold: CHAT_REPLY_BUFFER_SIZE in src/c/chat_window.h,
// less the terminator
var MAX_REPLY_BYTES = 1023;

// Messages to remember, in question and answer pairs
var MAX_HISTORY = 20;

// Tool results can be long, so older pairs are also forgotten beyond this size
var MAX_HISTORY_CHARACTERS = 200000;

var SEND_ATTEMPTS = 3;

// The current conversation. Only answered questions are added, so it always
// starts with the user and alternates.
var history = [];
var cancelRequest = null;

function utf8Length(character) {
  var code = character.charCodeAt(0);
  if (character.length > 1) {
    return 4;
  }
  return code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
}

// Shorten text to fit the watch, without cutting a character in half
function truncate(text, maxBytes) {
  var characters = text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || [];
  var ellipsisBytes = 3;
  var bytes = 0;
  var fits = 0;

  for (var i = 0; i < characters.length; i++) {
    bytes += utf8Length(characters[i]);
    if (bytes > maxBytes) {
      return characters.slice(0, fits).join('').trim() + '…';
    }
    if (bytes <= maxBytes - ellipsisBytes) {
      fits = i + 1;
    }
  }
  return text;
}

function sendToWatch(message, attempts) {
  Pebble.sendAppMessage(message, null, function () {
    if (attempts > 1) {
      sendToWatch(message, attempts - 1);
    } else {
      console.log('Could not send a message to the watch');
    }
  });
}

function sendReply(requestId, text) {
  sendToWatch({
    'REQUEST_ID': requestId,
    'RESPONSE_TEXT': truncate(text, MAX_REPLY_BYTES)
  }, SEND_ATTEMPTS);
}

function sendReadyStatus() {
  sendToWatch({ 'READY_STATUS': settings.load().apiKey ? 1 : 0 }, SEND_ATTEMPTS);
}

function trimHistory(messages) {
  var trimmed = messages.slice(-MAX_HISTORY);
  while (trimmed.length > 2 && JSON.stringify(trimmed).length > MAX_HISTORY_CHARACTERS) {
    trimmed = trimmed.slice(2);
  }
  return trimmed;
}

function handleQuestion(question, requestId, isNewChat) {
  var current = settings.load();

  if (cancelRequest) {
    cancelRequest();
    cancelRequest = null;
  }
  if (isNewChat) {
    history = [];
  }
  if (!current.apiKey) {
    sendReply(requestId, 'No API key configured. Please add one in settings.');
    return;
  }

  var messages = history.concat({ role: 'user', content: question });
  cancelRequest = claude.ask(current, messages, function (result) {
    cancelRequest = null;
    if (result.ok) {
      history = trimHistory(result.messages);
    }
    sendReply(requestId, result.text);
  });
}

// The settings page is part of the app rather than hosted, so that the API key
// and MCP tokens never leave the phone.
function settingsUrl() {
  var data = JSON.stringify({ settings: settings.getSaved(), defaults: settings.DEFAULTS });
  // Settings must not be able to close the <script> element they are placed in
  data = data.replace(/</g, '\\u003c');

  var html = settingsPage.html.replace('__SETTINGS_DATA__', function () {
    return data;
  });
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

// Phones decode the response once before passing it on; the emulator may not
function parseSettings(response) {
  try {
    return JSON.parse(response);
  } catch (e) {
    try {
      return JSON.parse(decodeURIComponent(response));
    } catch (e2) {
      return null;
    }
  }
}

Pebble.addEventListener('ready', function () {
  settings.migrate();
  sendReadyStatus();
});

Pebble.addEventListener('appmessage', function (e) {
  if (e.payload.REQUEST_CHAT) {
    handleQuestion(e.payload.REQUEST_CHAT, e.payload.REQUEST_ID, !!e.payload.NEW_CHAT);
  }
});

Pebble.addEventListener('showConfiguration', function () {
  settings.migrate();
  Pebble.openURL(settingsUrl());
});

Pebble.addEventListener('webviewclosed', function (e) {
  var values = e && e.response ? parseSettings(e.response) : null;
  if (!values || typeof values !== 'object') {
    return;
  }
  settings.save(values);
  sendReadyStatus();
});
