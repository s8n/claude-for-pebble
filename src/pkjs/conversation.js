// The current conversation. It is also saved, so that it can be continued after
// the app was closed. Messages always start with the user and alternate, and end
// with a question only if that got no answer.

var STORAGE_KEY = 'conversation';

// How long to keep a conversation. Must be longer than the watch offers to
// continue it: MAX_AGE_SECONDS in src/c/last_chat.c.
var MAX_AGE_MS = 60 * 60 * 1000;

// Messages to remember, in question and answer pairs
var MAX_HISTORY = 20;

// Tool results can be long, so older pairs are also forgotten beyond this size
var MAX_HISTORY_CHARACTERS = 200000;

var WARNING = ' Tools may already have made changes for it, so check before repeating any.';
var INTERRUPTED = '[App note: the question above got no answer, as it was interrupted.' + WARNING + ']';

// "note" explains to Claude why the last question got no answer
var EMPTY = { messages: [], note: '' };
var current = EMPTY;
var previous = EMPTY;

// Forget the oldest questions, each along with its answer
function trim(messages) {
  while (messages.length > 2 &&
         (messages.length > MAX_HISTORY || JSON.stringify(messages).length > MAX_HISTORY_CHARACTERS)) {
    messages = messages.slice(2);
  }
  return messages;
}

function clear() {
  current = previous = EMPTY;
  localStorage.removeItem(STORAGE_KEY);
}

function update(messages, note) {
  current = { messages: trim(messages), note: note };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ time: Date.now(), messages: current.messages, note: note }));
  } catch (e) {
    // No space left. An outdated conversation would be worse than none.
    localStorage.removeItem(STORAGE_KEY);
  }
}

// Load what was saved when the app was last open
function restore() {
  try {
    var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Date.now() - saved.time < MAX_AGE_MS) {
      current = { messages: saved.messages, note: saved.note };
      return;
    }
  } catch (e) {
    console.log('Ignoring an unreadable conversation');
  }
  clear();
}

// Add a question. Returns the messages to send.
function ask(question) {
  var messages = current.messages;
  if (current.note) {
    question = current.note + '\n\n' + question;
  }

  // Without an answer in between, both questions go in one message
  var last = messages[messages.length - 1];
  if (last && last.role === 'user') {
    question = last.content + '\n\n' + question;
    messages = messages.slice(0, -1);
  }
  messages = messages.concat({ role: 'user', content: question });

  // Until there is an answer, assume there won't be: the app can close any time
  previous = current;
  update(messages, INTERRUPTED);
  return messages;
}

// Takes the result of claude.ask()
function finish(result) {
  if (result.ok) {
    update(result.messages, '');
  } else if (result.messages) {
    update(result.messages, '[App note: the question above got no answer. The user saw "' + result.text + '"' +
      (result.mayHaveActed ? WARNING : '') + ']');
  } else {
    update(previous.messages, previous.note);
  }
}

module.exports = { restore: restore, clear: clear, ask: ask, finish: finish };
