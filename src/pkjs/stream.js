// Puts a streamed response of the Messages API back together. The result has the
// same shape as a response without streaming.

// onBlock(phase, block, elapsed) is called with phase "start" and "stop" for each
// content block. "elapsed" is the time in ms since the previous block ended.
function createReader(onBlock) {
  var offset = 0;
  var blocks = [];
  var inputs = [];
  var completed = [];
  var response = { content: completed, stop_reason: null, container: null };
  var isComplete = false;
  var error = null;
  var lastBoundary = Date.now();

  var deltas = {
    text_delta: function (block, delta) {
      block.text = (block.text || '') + delta.text;
    },
    thinking_delta: function (block, delta) {
      block.thinking = (block.thinking || '') + delta.thinking;
    },
    signature_delta: function (block, delta) {
      block.signature = delta.signature;
    },
    citations_delta: function (block, delta) {
      block.citations = (block.citations || []).concat(delta.citation);
    },
    input_json_delta: function (block, delta, index) {
      inputs[index] = (inputs[index] || '') + delta.partial_json;
    }
  };

  var events = {
    message_start: function (event) {
      response.container = event.message.container || null;
      lastBoundary = Date.now();
    },
    content_block_start: function (event) {
      blocks[event.index] = event.content_block;
      onBlock('start', event.content_block, 0);
    },
    content_block_delta: function (event) {
      var apply = deltas[event.delta.type];
      if (apply) {
        apply(blocks[event.index], event.delta, event.index);
      }
    },
    content_block_stop: function (event) {
      var block = blocks[event.index];
      if (inputs[event.index]) {
        block.input = JSON.parse(inputs[event.index]);
      }
      completed.push(block);
      onBlock('stop', block, Date.now() - lastBoundary);
      lastBoundary = Date.now();
    },
    message_delta: function (event) {
      response.stop_reason = event.delta.stop_reason || response.stop_reason;
      response.container = event.delta.container || response.container;
    },
    message_stop: function () {
      isComplete = true;
    },
    error: function (event) {
      error = event.error || {};
    }
  };

  return {
    // Takes everything received so far, and handles the complete lines that are new
    read: function (text) {
      var end;
      while (!error && (end = text.indexOf('\n', offset)) !== -1) {
        var line = text.slice(offset, end).trim();
        offset = end + 1;
        if (line.indexOf('data:') === 0) {
          var event = JSON.parse(line.slice(5));
          if (events.hasOwnProperty(event.type)) {
            events[event.type](event);
          }
        }
      }
    },
    response: response,
    isComplete: function () { return isComplete; },
    error: function () { return error; }
  };
}

module.exports = { createReader: createReader };
