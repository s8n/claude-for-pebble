#pragma once
#include <pebble.h>

/**
 * Chat Window - Displays conversation with Claude
 *
 * Shows a scrollable list of message bubbles with a footer.
 * The phone holds the conversation history; the watch only keeps the messages
 * it displays, sends one question at a time and waits for one reply.
 */

// Largest question and reply, in bytes including the terminator.
// CHAT_REPLY_BUFFER_SIZE must match MAX_REPLY_BYTES in src/pkjs/index.js.
#define CHAT_QUESTION_BUFFER_SIZE 512
#define CHAT_REPLY_BUFFER_SIZE 1024

// Likewise for what Claude is doing, which must match MAX_ACTIVITY_BYTES
#define CHAT_ACTIVITY_BUFFER_SIZE 256

/**
 * Create the chat window.
 * @return Pointer to the created window
 */
Window* chat_window_create(void);

/**
 * Choose what the window shows when it is pushed: a new conversation, starting
 * with dictation, or the end of the last one. Applies once.
 */
void chat_window_continue_last_chat(void);

/**
 * Destroy the chat window and free its resources.
 * @param window The window to destroy
 */
void chat_window_destroy(Window *window);

/**
 * Control the footer Claude spark animation.
 * @param animating true to animate (thinking), false to stop
 */
void chat_window_set_footer_animating(bool animating);

/**
 * Handle incoming AppMessage from JavaScript.
 * @param iterator Dictionary iterator with message data
 */
void chat_window_handle_inbox(DictionaryIterator *iterator);

/**
 * Handle a question that was delivered to the phone.
 */
void chat_window_handle_sent(void);

/**
 * Handle a question that could not be delivered to the phone.
 */
void chat_window_handle_send_failed(void);

