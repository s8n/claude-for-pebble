// Claude Messages API client. This uses XMLHttpRequest because fetch() is not
// available to PebbleKit JS on iOS, except to stream on Android.

var createActivity = require('./activity').createActivity;
var createReader = require('./stream').createReader;
var fetchRequest = require('./fetch_request');
var permission = require('./permission');

// Thinking counts towards this too, so it is far more than a reply needs. The
// system prompt is what keeps replies short.
var MAX_TOKENS = 4096;

// Web search and MCP tools run on the server while the request is open
var REQUEST_TIMEOUT_MS = 45000;
var TOTAL_TIMEOUT_MS = 120000;

// How often to resume a turn that the API paused (stop_reason "pause_turn")
var MAX_RESUMES = 4;

// How often to try again when the API is busy, and the longest wait it may ask for
var MAX_RETRIES = 2;
var MAX_RETRY_DELAY_MS = 10000;

// This version returns the tools of each server, to be sent back with the
// conversation. Without that, the API asks every server again for each question.
var MCP_BETA = 'mcp-client-2026-09-15';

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

// Claude doesn't know the date by itself, nor how old its knowledge is
function systemPrompt(settings) {
  var prompt = settings.systemMessage + '\n\nToday is ' + new Date().toDateString() + '.';
  if (settings.webSearch) {
    prompt += ' Your training data ends well before that. Search for anything that may have changed since,' +
      ' such as news, prices, records and who holds an office, even when you feel sure.';
  }
  return prompt;
}

function isAnthropic(settings) {
  return /^https:\/\/api\.anthropic\.com\//.test(settings.baseUrl);
}

function buildRequest(settings, messages, system) {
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
    system: system,
    messages: messages
  };

  // Think briefly: a wrist is waiting. Models before Claude 5 may reject this.
  if (modelGeneration(settings.model) >= 5) {
    body.output_config = { effort: 'low' };
  }

  // Every question sends the whole conversation, so let the API reuse the part it
  // has seen. Other services behind a custom URL may not accept this.
  if (isAnthropic(settings)) {
    body.cache_control = { type: 'ephemeral' };
  }

  if (settings.webSearch) {
    var search = { type: webSearchType(settings.model), name: 'web_search', max_uses: 5 };
    if (search.type === 'web_search_20260318' && !settings.showActivity) {
      // Leave out searches whose results Claude has already filtered
      search.response_inclusion = 'excluded';
    }
    tools.push(search);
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
  if (settings.showActivity) {
    body.stream = true;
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

// The parts of an answer to send back with later questions. Tool calls and their
// results have to stay, or Claude later believes it never made them. Thinking is
// left out: the API ties it to the exact conversation, which changes when old
// messages or settings do.
function contentToRemember(content) {
  var called = {};
  var answered = {};
  content.forEach(function (block) {
    if (block.tool_use_id) {
      answered[block.tool_use_id] = true;
    } else if (block.id) {
      called[block.id] = true;
    }
  });

  return content.filter(function (block) {
    if (block.type === 'text') {
      // The API returns empty text at times, but doesn't accept it
      return !!(block.text && block.text.trim());
    }
    if (block.type === 'mcp_tool_listing') {
      // Saves asking the server for its tools again
      return true;
    }
    // A call that was cut off has no result, and can't be sent back without one
    return !isThinking(block) && !!(block.tool_use_id ? called[block.tool_use_id] : answered[block.id]);
  });
}

function hasToolResult(content) {
  return content.some(function (block) {
    return !!block.tool_use_id;
  });
}

// The conversation without tool calls, or null if it has none
function withoutTools(messages) {
  var changed = false;
  var plain = messages.map(function (message) {
    if (typeof message.content === 'string') {
      return message;
    }
    changed = true;
    return { role: message.role, content: extractText(message.content) || '(No answer)' };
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

// How long to wait before trying again, or -1 to give up. Trying again must not
// repeat what a tool did, so with MCP servers only a rate limit qualifies: that
// is refused up front, while an overload can also happen halfway.
function retryDelay(xhr, attempt, hasServers) {
  var isBusy = xhr.status === 429 || (!hasServers && (xhr.status === 503 || xhr.status === 529));
  if (!isBusy || attempt >= MAX_RETRIES) {
    return -1;
  }

  // Not readable on every phone
  var header = function (name) {
    try {
      return xhr.getResponseHeader(name);
    } catch (e) {
      return null;
    }
  };
  var delay = parseFloat(header('retry-after')) * 1000 || 1000 * (attempt + 1);
  return header('x-should-retry') === 'false' || delay > MAX_RETRY_DELAY_MS ? -1 : delay;
}

// Ask Claude for the next message. Calls back once, with:
//   ok        whether there is an answer
//   text      the answer, or a description of the problem
//   messages  the conversation to continue from, or null if this question should
//             be forgotten. Without an answer it can end with the question.
//   canRetry  without an answer: whether asking the same again may help
//   mayHaveActed  without an answer: whether tools may have changed something
//   activity  lines describing what Claude did, if settings.showActivity is on
// Until then, onActivity is called with such lines whenever they change.
// Returns a function that cancels the request; the callback is then never called.
function ask(settings, conversation, onActivity, callback) {
  var messages = conversation;
  // Kept for the whole turn, as the API may refuse to resume a turn if it changes
  var system = systemPrompt(settings);
  var hasTools = settings.webSearch || enabledServers(settings).length > 0;
  var deadline = Date.now() + TOTAL_TIMEOUT_MS;
  var content = [];
  var container = null;
  var resumes = 0;
  var retries = 0;
  var finished = false;
  var xhr = null;
  var timer = null;
  var reader = null;
  // Other services may not accept requests from a browser, which this counts as
  var useFetch = settings.showActivity && isAnthropic(settings) && fetchRequest.isSupported();
  var activity = createActivity();

  function finish(result) {
    if (!finished) {
      finished = true;
      clearTimeout(timer);
      result.activity = activity.describe(true);
      callback(result);
    }
  }

  function succeed(text) {
    var kept = contentToRemember(content);
    var isPlain = kept.every(function (block) {
      return block.type === 'text';
    });
    finish({
      ok: true,
      text: text,
      messages: conversation.concat({ role: 'assistant', content: isPlain ? text : kept })
    });
  }

  // isUnsure: the request may have been carried out without us hearing about it
  function fail(text, isUnsure, isPermanent) {
    // A stream that broke off still tells which tools ran
    var kept = contentToRemember(content.concat(reader ? reader.response.content : []));
    var hasActed = hasToolResult(kept);
    finish({
      ok: false,
      text: text,
      messages: hasActed ? conversation.concat({ role: 'assistant', content: kept }) : conversation,
      canRetry: !isPermanent,
      mayHaveActed: hasActed || (isUnsure && hasTools)
    });
  }

  // The API won't accept this question, so sending it again would only break the
  // questions that follow. What tools did before that is still worth knowing.
  function reject(text) {
    var hasActed = hasToolResult(content);
    finish({ ok: false, text: text, messages: hasActed ? conversation : null, canRetry: false, mayHaveActed: hasActed });
  }

  function handleResponse(response) {
    reader = null;
    content = content.concat(response.content || []);
    if (response.container && response.container.id) {
      container = response.container.id;
    }

    if (response.stop_reason === 'refusal') {
      reject("Claude can't help with that one.");
      return;
    }

    if (response.stop_reason === 'pause_turn') {
      if (resumes >= MAX_RESUMES) {
        fail('That took too many steps to finish.');
        return;
      }
      resumes++;
      messages = messages.concat({ role: 'assistant', content: response.content });
      send();
      return;
    }

    var isCutOff = response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded';
    var text = extractText(content);
    if (!text) {
      fail(isCutOff
        ? 'Claude ran out of room before answering. Try a simpler question.'
        : 'No response from Claude.');
      return;
    }
    succeed(isCutOff ? text + '…' : text);
  }

  function readStream() {
    if (finished || !reader || xhr.status !== 200) {
      return;
    }
    try {
      reader.read(xhr.responseText || '');
    } catch (e) {
      fail("Claude's reply couldn't be read.", true);
    }
  }

  function handleStreamEnd() {
    readStream();
    if (finished) {
      return;
    }
    var error = reader.error();
    if (error) {
      fail(error.type === 'overloaded_error' ? describeError(529) : 'Error: ' + (error.message || 'unknown'), true);
    } else if (!reader.isComplete()) {
      fail('The connection to Claude was lost.', true);
    } else {
      handleResponse(reader.response);
    }
  }

  // For failures that can also mean that the Pebble app blocked the request. It was
  // never sent in that case, so no tool has run.
  function unlessBlocked(callback) {
    permission.findProblem(settings.baseUrl, function (problem) {
      if (problem) {
        fail(problem);
      } else if (!finished) {
        callback();
      }
    });
  }

  function handleError() {
    console.log('API error ' + xhr.status);

    // Organizations can refuse requests from browsers
    if (useFetch && xhr.status === 401 && /CORS/.test(xhr.responseText)) {
      useFetch = false;
      send();
      return;
    }

    // Earlier tool calls can be refused once their server or tool is turned
    // off in settings. Nothing has run yet, so carry on without them.
    var plain = xhr.status === 400 && resumes === 0 && withoutTools(conversation);
    if (plain) {
      conversation = messages = plain;
      send();
      return;
    }

    var delay = retryDelay(xhr, retries, enabledServers(settings).length > 0);
    if (delay >= 0 && Date.now() + delay < deadline) {
      retries++;
      clearTimeout(timer);
      timer = setTimeout(send, delay);
      return;
    }

    var problem = describeError(xhr.status, xhr.responseText);
    if (xhr.status === 400 || xhr.status === 413) {
      reject(problem);
    } else {
      // The others are about settings, such as a wrong API key
      fail(problem, xhr.status >= 500, xhr.status < 500 && xhr.status !== 429);
    }
  }

  function send() {
    var request = buildRequest(settings, messages, system);
    if (container) {
      request.body.container = container;
    }

    var remaining = deadline - Date.now();
    if (remaining <= 0) {
      fail('Claude took too long to answer.');
      return;
    }

    xhr = useFetch ? new fetchRequest.FetchRequest() : new XMLHttpRequest();
    xhr.open('POST', settings.baseUrl, true);
    Object.keys(request.headers).forEach(function (name) {
      xhr.setRequestHeader(name, request.headers[name]);
    });

    if (useFetch) {
      xhr.setRequestHeader('anthropic-dangerous-direct-browser-access', 'true');
    }

    // XMLHttpRequest has no timeout property on iOS
    clearTimeout(timer);
    timer = setTimeout(function () {
      fail('Claude took too long to answer.', true);
      xhr.abort();
    }, hasTools ? remaining : Math.min(remaining, REQUEST_TIMEOUT_MS));

    reader = null;
    if (request.body.stream) {
      reader = createReader(function (phase, block, elapsed) {
        if (activity.onBlock(phase, block, elapsed)) {
          onActivity(activity.describe(false));
        }
      });
      // With XMLHttpRequest, the response usually only arrives once complete
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 3) {
          readStream();
        }
      };
    }

    xhr.onload = function () {
      if (finished) {
        return;
      }
      if (xhr.status === 403) {
        unlessBlocked(handleError);
        return;
      }
      if (xhr.status !== 200) {
        handleError();
        return;
      }
      // Services behind a custom URL may not stream
      if (reader && !/^\s*\{/.test(xhr.responseText)) {
        handleStreamEnd();
        return;
      }

      var response;
      try {
        response = JSON.parse(xhr.responseText);
      } catch (e) {
        fail("Claude's reply couldn't be read.", true);
        return;
      }
      handleResponse(response);
    };
    xhr.onerror = function () {
      unlessBlocked(function () {
        fail('Network error. Please check your phone\'s connection.', true);
      });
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
