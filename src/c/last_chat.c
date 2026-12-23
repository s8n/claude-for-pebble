#include "last_chat.h"

// Must be shorter than the phone keeps it: MAX_AGE_MS in src/pkjs/conversation.js
#define MAX_AGE_SECONDS (30 * 60)

#define KEY_TIME 1
#define KEY_STATE 2
// Text is split over keys that follow these, as a value can't exceed 256 bytes
#define KEY_QUESTION 100
#define KEY_REPLY 200

static void write_text(uint32_t key, const char *text) {
  size_t remaining = strlen(text) + 1;
  while (remaining > 0) {
    size_t size = remaining > PERSIST_DATA_MAX_LENGTH ? PERSIST_DATA_MAX_LENGTH : remaining;
    persist_write_data(key++, text, size);
    text += size;
    remaining -= size;
  }
}

static void read_text(uint32_t key, char *buffer, size_t buffer_size) {
  size_t length = 0;
  while (length < buffer_size) {
    size_t remaining = buffer_size - length;
    int size = persist_read_data(key++, buffer + length,
      remaining > PERSIST_DATA_MAX_LENGTH ? PERSIST_DATA_MAX_LENGTH : remaining);
    if (size <= 0) {
      break;
    }
    length += size;
    if (buffer[length - 1] == '\0') {
      return;
    }
  }
  buffer[length < buffer_size ? length : buffer_size - 1] = '\0';
}

void last_chat_save(const char *question, const char *reply, LastChatState state) {
  // Without a time it doesn't count, in case the app is closed halfway
  persist_delete(KEY_TIME);
  write_text(KEY_QUESTION, question);
  write_text(KEY_REPLY, reply);
  last_chat_save_state(state);
  persist_write_int(KEY_TIME, time(NULL));
}

void last_chat_save_state(LastChatState state) {
  persist_write_data(KEY_STATE, &state, sizeof(state));
}

bool last_chat_load(char *question, size_t question_size, char *reply, size_t reply_size, LastChatState *state) {
  if (!persist_exists(KEY_TIME) || persist_read_data(KEY_STATE, state, sizeof(*state)) != sizeof(*state)) {
    return false;
  }
  read_text(KEY_QUESTION, question, question_size);
  read_text(KEY_REPLY, reply, reply_size);
  return question[0] != '\0';
}

bool last_chat_is_recent(void) {
  return persist_exists(KEY_TIME) && time(NULL) - persist_read_int(KEY_TIME) < MAX_AGE_SECONDS;
}
