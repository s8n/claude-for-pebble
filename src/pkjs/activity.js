// Describes what Claude is doing, for the watch: one line for each finished step,
// then what is happening now. Each line starts with a mark, which the watch shows
// as an icon: see src/c/activity_list.c.
var MARKS = { running: '~', done: '+', failed: '!' };

var TOOL_NAMES = {
  web_search: 'Web search',
  code_execution: 'Code',
  bash_code_execution: 'Code',
  text_editor_code_execution: 'Code'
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

  // Spaces let long names wrap
  function describeCall(call) {
    return MARKS[call.state] + (TOOL_NAMES[call.name] || call.name.replace(/_/g, ' '));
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
            call.state = isError(block) ? 'failed' : 'done';
          }
        });
        return true;
      }
      if (/_tool_use$/.test(block.type)) {
        calls.push({ id: block.id, name: block.name, state: 'running' });
        return true;
      }
      return false;
    },

    // With isFinal, nothing is described as still going on
    describe: function (isFinal) {
      var lines = [];
      var counts = {};
      if (hasThought) {
        // Unknown if the response arrived all at once
        var seconds = Math.round(thinkingMs / 1000);
        lines.push(MARKS.done + (seconds > 0 ? 'Thought for ' + seconds + 's' : 'Thought'));
      }
      calls.forEach(function (call) {
        if (call.state === 'running') {
          return;
        }
        var line = describeCall(call);
        counts[line] = (counts[line] || 0) + 1;
        if (counts[line] === 1) {
          lines.push(line);
        }
      });
      lines = lines.map(function (line) {
        return counts[line] > 1 ? line + ' x' + counts[line] : line;
      });

      var running = calls.filter(function (call) { return call.state === 'running'; });
      if (isFinal) {
        running.forEach(function (call) { lines.push(MARKS.failed + describeCall(call).slice(1) + ': no result'); });
      } else if (isThinking) {
        lines.push(MARKS.running + 'Thinking…');
      } else {
        running.forEach(function (call) { lines.push(describeCall(call)); });
      }
      return lines;
    }
  };
}

module.exports = { createActivity: createActivity };
