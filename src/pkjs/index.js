var claude = require('./claude');
var conversation = require('./conversation');
var settings = require('./settings');
var settingsPage = require('./settings_page.json');

// Longest reply the watch can hold: CHAT_REPLY_BUFFER_SIZE in src/c/chat_window.h,
// less the terminator
var MAX_REPLY_BYTES = 1023;

// Longest description of what Claude is doing: CHAT_ACTIVITY_BUFFER_SIZE, likewise
var MAX_ACTIVITY_BYTES = 255;

var SEND_ATTEMPTS = 3;

var cancelRequest = null;

// Progress is sent one message at a time, skipping what is outdated by then
var isSendingActivity = false;
var nextActivity = null;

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

function sendReply(requestId, text, canRetry, activity) {
  var message = {
    'REQUEST_ID': requestId,
    'RESPONSE_TEXT': truncate(text, MAX_REPLY_BYTES)
  };
  if (activity && activity.length > 0) {
    message.ACTIVITY = joinActivity(activity);
  }
  if (canRetry) {
    message.CAN_RETRY = 1;
  }
  nextActivity = null;
  sendToWatch(message, SEND_ATTEMPTS);
}

// The last lines matter most, so drop the first ones if they don't all fit
function joinActivity(lines) {
  var text = lines.join('\n');
  while (lines.length > 1 && truncate(text, MAX_ACTIVITY_BYTES) !== text) {
    lines = lines.slice(1);
    text = lines.join('\n');
  }
  return truncate(text, MAX_ACTIVITY_BYTES);
}

function sendActivity(requestId, lines) {
  nextActivity = { 'REQUEST_ID': requestId, 'ACTIVITY': joinActivity(lines) };
  if (!isSendingActivity) {
    sendNextActivity();
  }
}

function sendNextActivity() {
  var message = nextActivity;
  nextActivity = null;
  isSendingActivity = !!message;
  if (message) {
    // Not worth trying again if it fails: there will be another, or the reply
    Pebble.sendAppMessage(message, sendNextActivity, sendNextActivity);
  }
}

function sendReadyStatus() {
  var current = settings.load();
  sendToWatch({
    'READY_STATUS': current.apiKey ? 1 : 0,
    'HIDE_DISCLAIMER': current.hideDisclaimer ? 1 : 0
  }, SEND_ATTEMPTS);
}

function handleQuestion(question, requestId, isNewChat) {
  var current = settings.load();

  if (cancelRequest) {
    cancelRequest();
    cancelRequest = null;
  }
  if (isNewChat) {
    conversation.clear();
  }
  if (!current.apiKey) {
    sendReply(requestId, 'No API key configured. Please add one in settings.');
    return;
  }

  cancelRequest = claude.ask(current, conversation.ask(question), function (lines) {
    sendActivity(requestId, lines);
  }, function (result) {
    cancelRequest = null;
    conversation.finish(result);
    sendReply(requestId, result.text, result.canRetry, current.showActivity ? result.activity : null);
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
  conversation.restore();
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
  if (!values.api_key) {
    // Also what "Erase all settings" does
    conversation.clear();
  }
  sendReadyStatus();
});
