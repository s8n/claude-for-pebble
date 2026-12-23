#pragma once
#include <pebble.h>

/**
 * Last Chat - Saves the last question and its reply
 *
 * They are shown again when the user continues the conversation. The phone keeps
 * the conversation itself.
 */

typedef struct {
  bool can_retry;    // The reply is an error, and asking again may help
  bool is_new_chat;  // The phone hasn't received any question of this conversation
} LastChatState;

/**
 * Save a question along with its reply, replacing the previous ones.
 */
void last_chat_save(const char *question, const char *reply, LastChatState state);

/**
 * Update only the state of what was saved.
 */
void last_chat_save_state(LastChatState state);

/**
 * Load what was saved.
 * @return false if there is nothing
 */
bool last_chat_load(char *question, size_t question_size, char *reply, size_t reply_size, LastChatState *state);

/**
 * Whether there is a conversation from not long ago.
 */
bool last_chat_is_recent(void);
