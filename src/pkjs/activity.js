// Describes what Claude is doing, for the watch: one line for each finished step,
// then what is happening now.

var KNOWN_TOOLS = {
  web_search: ['Searching the web…', 'Searched the web', 'Web search failed'],
  code_execution: ['Running code…', 'Ran code', 'Code failed'],
  bash_code_execution: ['Running code…', 'Ran code', 'Code failed'],
  text_editor_code_execution: ['Running code…', 'Ran code', 'Code failed']
};

function isError(result) {
  var content = result.content;
  return !!result.is_error || !!(content && /_error$/.test(content.type || ''));
}

function createActivity() {
  var isThinking = false;
  var hasThought = false;
  var thinkingMs = 0;
  var calls = [];

  function describeCall(call) {
    var labels = KNOWN_TOOLS[call.name] ||
      ['Calling ' + call.name + '…', 'Called ' + call.name, call.name + ' failed'];
    return labels[call.state];
  }

  return {
    // Returns whether the description may have changed
    onBlock: function (phase, block, elapsed) {
      if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        isThinking = phase === 'start';
        if (phase === 'stop') {
          hasThought = true;
          thinkingMs += elapsed;
        }
        return true;
      }
      if (phase !== 'start') {
        return false;
      }
      if (block.tool_use_id) {
        calls.forEach(function (call) {
          if (call.id === block.tool_use_id) {
            call.state = isError(block) ? 2 : 1;
          }
        });
        return true;
      }
      if (/_tool_use$/.test(block.type)) {
        calls.push({ id: block.id, name: block.name, state: 0 });
        return true;
      }
      return false;
    },

    // With isFinal, nothing is described as still going on
    describe: function (isFinal) {
      var lines = [];
      var counts = {};
      if (hasThought) {
        // Unknown on iOS, where a response arrives all at once
        var seconds = Math.round(thinkingMs / 1000);
        lines.push(seconds > 0 ? 'Thought for ' + seconds + 's' : 'Thought');
      }
      calls.forEach(function (call) {
        if (call.state === 0) {
          return;
        }
        var line = describeCall(call);
        counts[line] = (counts[line] || 0) + 1;
        if (counts[line] === 1) {
          lines.push(line);
        }
      });
      lines = lines.map(function (line) {
        return counts[line] > 1 ? line + ' ×' + counts[line] : line;
      });

      var running = calls.filter(function (call) { return call.state === 0; });
      if (isFinal) {
        running.forEach(function (call) { lines.push('No result from ' + call.name); });
      } else if (isThinking) {
        lines.push('Thinking…');
      } else {
        running.forEach(function (call) { lines.push(describeCall(call)); });
      }
      return lines;
    }
  };
}

module.exports = { createActivity: createActivity };
