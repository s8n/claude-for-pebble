// Claude Messages API client. This uses XMLHttpRequest because fetch() is not
// available to PebbleKit JS on iOS.

// Thinking counts towards this too, so it is far more than a reply needs. The
// system prompt is what keeps replies short.
var MAX_TOKENS = 4096;

// Web search and MCP tools run on the server while the request is open
var REQUEST_TIMEOUT_MS = 45000;
var TOTAL_TIMEOUT_MS = 120000;

// How often to resume a turn that the API paused (stop_reason "pause_turn")
var MAX_RESUMES = 4;

var MCP_BETA = 'mcp-client-2025-11-20';

// Major version of a Claude model, or 0 if the name isn't recognized
function modelGeneration(model) {
  var match = /claude-(?:haiku|sonnet|opus|fable|mythos)-(\d{1,2})(?!\d)/.exec(model);
  return match ? parseInt(match[1], 10) : 0;
}

// Older models only support the first version of the web search tool
function webSearchType(model) {
  var isCurrent = modelGeneration(model) >= 5 || /claude-(?:sonnet|opus)-4-[6-9](?!\d)/.test(model);
  return isCurrent ? 'web_search_20260318' : 'web_search_20250305';
}

// Saved servers keep their tool limits in "tool_configuration". The API expects
// those in a separate toolset, one for each server.
function mcpToolset(server) {
  var toolset = { type: 'mcp_toolset', mcp_server_name: server.name };
  var allowed = (server.tool_configuration || {}).allowed_tools;

  if (Array.isArray(allowed) && allowed.length > 0) {
    toolset.default_config = { enabled: false };
    toolset.configs = {};
    allowed.forEach(function (tool) {
      toolset.configs[tool] = { enabled: true };
    });
  }
  return toolset;
}

function enabledServers(settings) {
  return settings.mcpServers.filter(function (server) {
    return server && server.name && server.url && (server.tool_configuration || {}).enabled !== false;
  });
}

function buildRequest(settings, messages) {
  var servers = enabledServers(settings);
  var tools = [];
  var headers = {
    'Content-Type': 'application/json',
    'x-api-key': settings.apiKey,
    'anthropic-version': '2023-06-01'
  };
  var body = {
    model: settings.model,
    max_tokens: MAX_TOKENS,
    system: settings.systemMessage,
    messages: messages
  };

  // Think briefly: a wrist is waiting. Models before Claude 5 may reject this.
  if (modelGeneration(settings.model) >= 5) {
    body.output_config = { effort: 'low' };
  }

  if (settings.webSearch) {
    tools.push({ type: webSearchType(settings.model), name: 'web_search', max_uses: 5 });
  }

  if (servers.length > 0) {
    headers['anthropic-beta'] = MCP_BETA;
    body.mcp_servers = servers.map(function (server) {
      var definition = { type: 'url', url: server.url, name: server.name };
      if (server.authorization_token) {
        // The API adds "Bearer" itself, but it often gets pasted along with the token
        definition.authorization_token = server.authorization_token.replace(/^\s*Bearer\s+/i, '');
      }
      return definition;
    });
    tools = tools.concat(servers.map(mcpToolset));
  }

  if (tools.length > 0) {
    body.tools = tools;
  }

  return { headers: headers, body: body };
}

function joinText(blocks) {
  return blocks.map(function (block) {
    return block.type === 'text' && block.text ? block.text : '';
  }).join('').trim();
}

// The answer is the text after the last tool call. What comes before is Claude
// saying what it is about to do, which isn't worth the space on a watch.
function extractText(content) {
  var start = 0;
  content.forEach(function (block, i) {
    if (block.type !== 'text' && !isThinking(block)) {
      start = i + 1;
    }
  });
  return joinText(content.slice(start)) || joinText(content);
}

function isThinking(block) {
  return block.type === 'thinking' || block.type === 'redacted_thinking';
}

// What to remember of an answer. Tool calls and their results have to stay, or
// Claude later believes it never made them. Thinking is left out: the API ties it
// to the exact conversation, which changes when old messages or settings do.
function contentToRemember(content, text) {
  var called = {};
  var answered = {};
  content.forEach(function (block) {
    if (block.tool_use_id) {
      answered[block.tool_use_id] = true;
    } else if (block.id) {
      called[block.id] = true;
    }
  });

  var hasTools = false;
  var kept = content.filter(function (block) {
    if (block.type === 'text') {
      // The API returns empty text at times, but doesn't accept it
      return !!(block.text && block.text.trim());
    }
    // A call that was cut off has no result, and can't be sent back without one
    var isPaired = block.tool_use_id ? called[block.tool_use_id] : answered[block.id];
    hasTools = hasTools || !!isPaired;
    return !isThinking(block) && !!isPaired;
  });
  return hasTools ? kept : text;
}

// The conversation without tool calls, or null if it has none
function withoutTools(messages) {
  var changed = false;
  var plain = messages.map(function (message) {
    if (typeof message.content === 'string') {
      return message;
    }
    changed = true;
    return { role: message.role, content: extractText(message.content) };
  });
  return changed ? plain : null;
}

function describeError(status, responseText) {
  if (status === 401) {
    return 'Your API key was rejected. Please check it in settings.';
  }
  if (status === 429) {
    return 'Too many requests. Please wait a moment and try again.';
  }
  if (status === 529 || status === 503) {
    return 'Claude is busy right now. Please try again.';
  }

  var message = '';
  try {
    message = JSON.parse(responseText).error.message;
  } catch (e) {
    // Not an API error, e.g. an HTML page from a proxy
  }
  return 'Error ' + status + (message ? ': ' + message : '');
}

// Ask Claude for the next message. Calls back once, with either
// { ok: true, text, messages } where messages is the conversation to continue from,
// or { ok: false, text } where text describes the problem.
// Returns a function that cancels the request; the callback is then never called.
function ask(settings, conversation, callback) {
  var messages = conversation;
  var deadline = Date.now() + TOTAL_TIMEOUT_MS;
  var content = [];
  var container = null;
  var resumes = 0;
  var finished = false;
  var xhr = null;
  var timer = null;

  function finish(ok, text) {
    if (!finished) {
      finished = true;
      clearTimeout(timer);
      callback(ok ? {
        ok: true,
        text: text,
        messages: conversation.concat({ role: 'assistant', content: contentToRemember(content, text) })
      } : { ok: false, text: text });
    }
  }

  function handleResponse(response) {
    content = content.concat(response.content || []);
    if (response.container && response.container.id) {
      container = response.container.id;
    }

    if (response.stop_reason === 'refusal') {
      finish(false, "Claude can't help with that one.");
      return;
    }

    if (response.stop_reason === 'pause_turn' && resumes < MAX_RESUMES) {
      resumes++;
      messages = messages.concat({ role: 'assistant', content: response.content });
      send();
      return;
    }

    var text = extractText(content);
    if (!text) {
      finish(false, response.stop_reason === 'max_tokens'
        ? 'Claude ran out of room before answering. Try a simpler question.'
        : 'No response from Claude.');
      return;
    }
    finish(true, response.stop_reason === 'max_tokens' ? text + '…' : text);
  }

  function send() {
    var request = buildRequest(settings, messages);
    if (container) {
      request.body.container = container;
    }

    var remaining = deadline - Date.now();
    if (remaining <= 0) {
      finish(false, 'Claude took too long to answer.');
      return;
    }

    xhr = new XMLHttpRequest();
    xhr.open('POST', settings.baseUrl, true);
    Object.keys(request.headers).forEach(function (name) {
      xhr.setRequestHeader(name, request.headers[name]);
    });

    // XMLHttpRequest has no timeout property on iOS
    clearTimeout(timer);
    timer = setTimeout(function () {
      finish(false, 'Claude took too long to answer.');
      xhr.abort();
    }, request.body.tools ? remaining : Math.min(remaining, REQUEST_TIMEOUT_MS));

    xhr.onload = function () {
      if (finished) {
        return;
      }
      if (xhr.status !== 200) {
        console.log('API error ' + xhr.status);

        // Earlier tool calls can be refused once their server or tool is turned
        // off in settings. Nothing has run yet, so carry on without them.
        var plain = xhr.status === 400 && resumes === 0 && withoutTools(conversation);
        if (plain) {
          conversation = messages = plain;
          send();
          return;
        }
        finish(false, describeError(xhr.status, xhr.responseText));
        return;
      }

      var response;
      try {
        response = JSON.parse(xhr.responseText);
      } catch (e) {
        finish(false, "Claude's reply couldn't be read.");
        return;
      }
      handleResponse(response);
    };
    xhr.onerror = function () {
      finish(false, 'Network error. Please check your phone\'s connection.');
    };

    xhr.send(JSON.stringify(request.body));
  }

  send();

  return function cancel() {
    finished = true;
    clearTimeout(timer);
    xhr.abort();
  };
}

module.exports = {
  ask: ask,
  buildRequest: buildRequest,
  extractText: extractText
};
