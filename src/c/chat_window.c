#include "chat_window.h"
#include "message_bubble.h"
#include "chat_footer.h"
#include "activity_list.h"
#include "claude_spark.h"
#include "last_chat.h"

#define MAX_MESSAGES 10
#define SCROLL_OFFSET 60
#define ROUND_FOOTER_MIN_Y 30
#define ROUND_MESSAGE_MIN_HEIGHT 80
#define RETRY_HINT "Select: try again\nHold: new question"

// Give up on a reply after this long. Must be longer than TOTAL_TIMEOUT_MS in
// src/pkjs/claude.js, so that the phone normally reports its own timeouts first.
#define REPLY_TIMEOUT_MS (135 * 1000)

// Message data structure
typedef struct {
  char text[CHAT_REPLY_BUFFER_SIZE];
  char activity[CHAT_ACTIVITY_BUFFER_SIZE];  // What Claude did about a user message
  bool is_user;
} Message;

// Global state for the chat window
static Window *s_window;
static StatusBarLayer *s_status_bar;
static ScrollLayer *s_scroll_layer;
static Layer *s_content_layer;
static Layer *s_action_button_layer;
static ChatFooter *s_footer;
static DictationSession *s_dictation_session;

// Message storage (designed for dynamic updates)
static Message s_messages[MAX_MESSAGES];
static int s_message_count = 0;

// Current UI state (bubble instances)
static MessageBubble *s_bubbles[MAX_MESSAGES * 2 + 1];
static int s_bubble_count = 0;

static int s_content_width = 0;
static int s_last_message_y = 0;

// Chat state
static bool s_waiting_for_response = false;
static bool s_is_new_chat = true;
static bool s_can_retry = false;  // The last message is an error, and asking again may help
static bool s_continue_last_chat = false;
static uint32_t s_request_id = 0;
static AppTimer *s_reply_timer;
static bool s_is_following = false;  // Keep what Claude is doing in view

// Forward declarations
static void rebuild_scroll_content(void);
static void dictation_session_callback(DictationSession *session, DictationSessionStatus status, char *transcription, void *context);
static void up_click_handler(ClickRecognizerRef recognizer, void *context);
static void down_click_handler(ClickRecognizerRef recognizer, void *context);
static void click_config_provider(void *context);
static int scroll_step(void);
static void start_dictation(void);
static void send_chat_request(const char *question);
static void finish_request(const char *text, bool can_retry);
static void show_last_chat(void);
static void scroll_to_last_message(bool animated);
static void shift_messages(void);
static void add_assistant_message(const char *text);
static void scroll_to_bottom(void);
static void action_button_update_proc(Layer *layer, GContext *ctx);

static void window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(window_layer);

  // Set click config provider on window
  window_set_click_config_provider(window, click_config_provider);

  // Create status bar
  s_status_bar = status_bar_layer_create();
  status_bar_layer_set_colors(s_status_bar, GColorWhite, GColorBlack);
  layer_add_child(window_layer, status_bar_layer_get_layer(s_status_bar));

  // Calculate content area
  s_content_width = bounds.size.w;
  int status_bar_height = STATUS_BAR_LAYER_HEIGHT;

  // Unless continued, a new conversation starts each time the window opens
  s_is_new_chat = true;
  s_can_retry = false;
  if (s_continue_last_chat) {
    s_continue_last_chat = false;
    show_last_chat();
  }

  // Create scroll layer (below status bar)
  s_scroll_layer = scroll_layer_create(GRect(0, status_bar_height, s_content_width, bounds.size.h - status_bar_height));
  scroll_layer_set_shadow_hidden(s_scroll_layer, true);
#if defined(PBL_ROUND)
  // Text follows the round edge, which only works when scrolling page by page
  scroll_layer_set_paging(s_scroll_layer, true);
#endif
  layer_add_child(window_layer, scroll_layer_get_layer(s_scroll_layer));

  // Create content layer (will be resized in rebuild)
  s_content_layer = layer_create(GRect(0, 0, s_content_width, 100));
  scroll_layer_add_child(s_scroll_layer, s_content_layer);

  // Create footer
  s_footer = chat_footer_create(s_content_width);

  // Create action button layer (spans entire window)
  s_action_button_layer = layer_create(bounds);
  layer_set_update_proc(s_action_button_layer, action_button_update_proc);
  layer_add_child(window_layer, s_action_button_layer);

  // Build the UI from message data
  rebuild_scroll_content();

  if (s_message_count > 0) {
    scroll_to_last_message(false);
  } else {
    // Start dictation session automatically when window loads
    start_dictation();
  }
}

// Returns the height it takes up
static int add_bubble(const char *text, MessageStyle style, int y) {
  MessageBubble *bubble = message_bubble_create(text, style, s_content_width);
  if (!bubble) {
    return 0;
  }
  s_bubbles[s_bubble_count++] = bubble;

  // Position bubble. It is measured once attached, as its height can depend on
  // where it sits on the screen.
  layer_add_child(s_content_layer, message_bubble_get_layer(bubble));
  message_bubble_layout(bubble, y);
  return message_bubble_get_height(bubble);
}

static void rebuild_scroll_content(void) {
  // Save current scroll position to restore after rebuild
  GPoint saved_offset = scroll_layer_get_content_offset(s_scroll_layer);

  // Text flow on round displays is computed from the unscrolled position
  scroll_layer_set_content_offset(s_scroll_layer, GPointZero, false);

  // Destroy old bubbles
  for (int i = 0; i < s_bubble_count; i++) {
    if (s_bubbles[i]) {
      layer_remove_from_parent(message_bubble_get_layer(s_bubbles[i]));
      message_bubble_destroy(s_bubbles[i]);
      s_bubbles[i] = NULL;
    }
  }
  s_bubble_count = 0;

  // Remove footer from content layer
  layer_remove_from_parent(chat_footer_get_layer(s_footer));

  // Create new bubbles from message data
  int y_offset = 0;

  for (int i = 0; i < s_message_count; i++) {
    const Message *message = &s_messages[i];
#if defined(PBL_ROUND)
    // Start on the next page if hardly anything would be visible on this one
    int page_space = scroll_step() - y_offset % scroll_step();
    if (page_space < ROUND_MESSAGE_MIN_HEIGHT) {
      y_offset += page_space;
    }
#endif
    s_last_message_y = y_offset;
    y_offset += add_bubble(message->text, message->is_user ? MessageStyleUser : MessageStyleClaude, y_offset);
    if (message->activity[0]) {
      y_offset += add_bubble(message->activity, MessageStyleActivity, y_offset);
    }
  }
  if (s_can_retry) {
    y_offset += add_bubble(RETRY_HINT, MessageStyleDetail, y_offset);
  }

  // The footer shows that Claude is working, unless a step above does
  bool is_step_running = s_message_count > 0 && activity_list_is_running(s_messages[s_message_count - 1].activity);
  if (s_waiting_for_response && !is_step_running) {
    chat_footer_start_animation(s_footer);
  } else {
    chat_footer_stop_animation(s_footer);
  }

  // Add footer at the end
  // Add top padding only if last message is from user
  bool last_is_user = (s_message_count > 0) && s_messages[s_message_count - 1].is_user;
  if (last_is_user) {
    y_offset += 10;  // Add padding before footer
  }

  int footer_height = chat_footer_get_height(s_footer);
#if defined(PBL_ROUND)
  // Don't split the footer across pages, and keep it clear of the narrow top edge
  int page_height = scroll_step();
  if (y_offset % page_height + footer_height > page_height) {
    y_offset += page_height - y_offset % page_height;
  }
  if (y_offset % page_height < ROUND_FOOTER_MIN_Y) {
    y_offset += ROUND_FOOTER_MIN_Y - y_offset % page_height;
  }
#endif
  Layer *footer_layer = chat_footer_get_layer(s_footer);
  GRect footer_frame = layer_get_frame(footer_layer);
  footer_frame.origin.x = 0;
  footer_frame.origin.y = y_offset;
  layer_set_frame(footer_layer, footer_frame);
  layer_add_child(s_content_layer, footer_layer);

  y_offset += footer_height;

  // Update content layer size
  GRect content_frame = layer_get_frame(s_content_layer);
  content_frame.size.h = y_offset;
  layer_set_frame(s_content_layer, content_frame);

  // Update scroll layer content size
  scroll_layer_set_content_size(s_scroll_layer, GSize(s_content_width, y_offset));

  // Restore previous scroll position (prevents jumping during rebuilds)
  scroll_layer_set_content_offset(s_scroll_layer, saved_offset, false);
}

static void shift_messages(void) {
  if (s_message_count == 0) {
    return;
  }

  // Shift all messages one position forward (removing the first/oldest message)
  for (int i = 0; i < s_message_count - 1; i++) {
    s_messages[i] = s_messages[i + 1];
  }

  // Decrement count to free up the last slot
  s_message_count--;
}

static void add_user_message(const char *text) {
  if (s_message_count >= MAX_MESSAGES) {
    // Message array is full, shift to make room
    shift_messages();
  }

  // Add the new message
  snprintf(s_messages[s_message_count].text, sizeof(s_messages[s_message_count].text), "%s", text);
  s_messages[s_message_count].activity[0] = '\0';
  s_messages[s_message_count].is_user = true;
  s_message_count++;

  // Rebuild the UI to show the new message
  rebuild_scroll_content();
}

static void add_assistant_message(const char *text) {
  if (s_message_count >= MAX_MESSAGES) {
    // Message array is full, shift to make room
    shift_messages();
  }

  // Add the new message
  snprintf(s_messages[s_message_count].text, sizeof(s_messages[s_message_count].text), "%s", text);
  s_messages[s_message_count].activity[0] = '\0';
  s_messages[s_message_count].is_user = false;
  s_message_count++;

  // Rebuild UI
  rebuild_scroll_content();
}

// Show what Claude is doing below the question, which is the last message while waiting
static void set_activity(const char *text) {
  if (s_message_count > 0) {
    Message *question = &s_messages[s_message_count - 1];
    snprintf(question->activity, sizeof(question->activity), "%s", text);
  }
}

static void scroll_to_last_message(bool animated) {
#if defined(PBL_ROUND)
  // To the page it starts on
  int offset = s_last_message_y - s_last_message_y % scroll_step();
#else
  int max_offset = layer_get_bounds(s_content_layer).size.h
    - layer_get_bounds(scroll_layer_get_layer(s_scroll_layer)).size.h;
  int offset = s_last_message_y < max_offset ? s_last_message_y : max_offset;
#endif
  scroll_layer_set_content_offset(s_scroll_layer, GPoint(0, offset > 0 ? -offset : 0), animated);
}

static void scroll_to_bottom(void) {
  GRect content_bounds = layer_get_bounds(s_content_layer);
  GRect scroll_bounds = layer_get_bounds(scroll_layer_get_layer(s_scroll_layer));

  int max_offset = content_bounds.size.h - scroll_bounds.size.h;
  if (max_offset < 0) {
    max_offset = 0;
  }

  scroll_layer_set_content_offset(s_scroll_layer, GPoint(0, -max_offset), true);
}

static void reply_timeout_handler(void *context) {
  s_reply_timer = NULL;
  finish_request("No reply from your phone.", true);
}

static void send_chat_request(const char *question) {
  // The phone echoes this ID, so a reply to an abandoned question can be told apart
  if (s_request_id == 0) {
    s_request_id = (uint32_t)time(NULL);
  }
  s_request_id++;

  s_waiting_for_response = true;

  // Show that in the footer, which may not have been visible
  rebuild_scroll_content();
  if (s_is_following) {
    scroll_to_bottom();
  }

  // In case the app is closed while waiting
  last_chat_save(question, "Closed before Claude answered.", (LastChatState) {
    .can_retry = true,
    .is_new_chat = s_is_new_chat,
  });
  s_reply_timer = app_timer_register(REPLY_TIMEOUT_MS, reply_timeout_handler, NULL);

  DictionaryIterator *iter;
  AppMessageResult result = app_message_outbox_begin(&iter);

  if (result == APP_MSG_OK) {
    dict_write_cstring(iter, MESSAGE_KEY_REQUEST_CHAT, question);
    dict_write_uint32(iter, MESSAGE_KEY_REQUEST_ID, s_request_id);
    dict_write_uint8(iter, MESSAGE_KEY_NEW_CHAT, s_is_new_chat ? 1 : 0);
    result = app_message_outbox_send();
  }

  if (result != APP_MSG_OK) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Failed to send question: %d", (int)result);
    chat_window_handle_send_failed();
  }
}

// Stop waiting and show the reply, or what went wrong
static void finish_request(const char *text, bool can_retry) {
  if (!s_waiting_for_response) {
    return;
  }

  s_waiting_for_response = false;
  if (s_reply_timer) {
    app_timer_cancel(s_reply_timer);
    s_reply_timer = NULL;
  }

  // While waiting, the question is the last message
  activity_list_stop(s_messages[s_message_count - 1].activity);
  last_chat_save(s_messages[s_message_count - 1].text, text, (LastChatState) {
    .can_retry = can_retry,
    .is_new_chat = s_is_new_chat,
  });

  s_can_retry = can_retry;
  add_assistant_message(text);
  if (s_is_following) {
    scroll_to_last_message(true);
  }

  if (!quiet_time_is_active()) {
    vibes_short_pulse();
  }
}

// Ask the last question again, in place of the error it got
static void retry(void) {
  if (s_waiting_for_response || s_dictation_session) {
    return;
  }

  s_can_retry = false;
  s_is_following = true;
  s_message_count--;
  Message *question = &s_messages[s_message_count - 1];
  question->activity[0] = '\0';
  rebuild_scroll_content();
  scroll_to_bottom();
  send_chat_request(question->text);
}

// Fill in the last question and its reply, if they were saved
static void show_last_chat(void) {
  LastChatState state;
  Message *question = &s_messages[0];
  Message *reply = &s_messages[1];
  if (!last_chat_load(question->text, CHAT_QUESTION_BUFFER_SIZE, reply->text, sizeof(reply->text), &state)) {
    return;
  }

  question->is_user = true;
  question->activity[0] = '\0';
  reply->is_user = false;
  reply->activity[0] = '\0';
  s_message_count = 2;
  s_can_retry = state.can_retry;
  s_is_new_chat = state.is_new_chat;
}

static void start_dictation(void) {
  if (s_waiting_for_response || s_dictation_session) {
    return;
  }

  s_dictation_session = dictation_session_create(CHAT_QUESTION_BUFFER_SIZE, dictation_session_callback, NULL);
  if (s_dictation_session) {
    dictation_session_start(s_dictation_session);
  }
}

static void dictation_session_callback(DictationSession *session, DictationSessionStatus status, char *transcription, void *context) {
  if (status == DictationSessionStatusSuccess && transcription) {
    // Add the transcription as a user message
    s_can_retry = false;
    add_user_message(transcription);
    s_is_following = true;
    scroll_to_bottom();

    // Send the question to the phone
    send_chat_request(transcription);
  } else {
    // Dictation was canceled or failed
    // If there are no messages, return to welcome screen
    if (s_message_count == 0) {
      window_stack_pop(true);
    }
  }

  // Clean up the dictation session
  dictation_session_destroy(s_dictation_session);
  s_dictation_session = NULL;
}

static int scroll_step(void) {
  // Round displays scroll by whole pages, to keep text clear of the edge
  return PBL_IF_ROUND_ELSE(layer_get_bounds(scroll_layer_get_layer(s_scroll_layer)).size.h, SCROLL_OFFSET);
}

static void up_click_handler(ClickRecognizerRef recognizer, void *context) {
  // Scroll up
  s_is_following = false;
  GPoint offset = scroll_layer_get_content_offset(s_scroll_layer);
  offset.y += scroll_step();
  scroll_layer_set_content_offset(s_scroll_layer, offset, true);
}

static void down_click_handler(ClickRecognizerRef recognizer, void *context) {
  // Scroll down
  GPoint offset = scroll_layer_get_content_offset(s_scroll_layer);
  offset.y -= scroll_step();
  scroll_layer_set_content_offset(s_scroll_layer, offset, true);
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  // Both do nothing while waiting for a reply
  if (s_can_retry) {
    retry();
  } else {
    start_dictation();
  }
}

static void select_long_click_handler(ClickRecognizerRef recognizer, void *context) {
  start_dictation();
}

// TODO: Switch to the official action button API once it appears in the SDK
// This is a temporary implementation based on the Pebble firmware source
static void action_button_update_proc(Layer *layer, GContext *ctx) {
  const GRect bounds = layer_get_bounds(layer);

  // Button radius (13 for rectangular displays, 12 for round)
  const int radius = PBL_IF_ROUND_ELSE(12, 13);

  // Create button rect and align it to the right side
  GRect button_rect = GRect(0, 0, radius * 2, radius * 2);
  grect_align(&button_rect, &bounds, GAlignRight, false);

  // Offset the button halfway off-screen
  button_rect.origin.x += radius;

  // Further offset on a per-content-size basis
  // Note: Using default medium content size offsets
  button_rect.origin.x += PBL_IF_ROUND_ELSE(1, 8);

  // Draw filled circle
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_radial(ctx, button_rect, GOvalScaleModeFitCircle, radius, 0, TRIG_MAX_ANGLE);
}

static void click_config_provider(void *context) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 100, up_click_handler);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 100, down_click_handler);
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, select_long_click_handler, NULL);
}

static void window_unload(Window *window) {
  // Abandon any question still in flight: its reply no longer has a window to go to
  s_waiting_for_response = false;
  if (s_reply_timer) {
    app_timer_cancel(s_reply_timer);
    s_reply_timer = NULL;
  }

  // Clean up dictation session if still active
  if (s_dictation_session) {
    dictation_session_destroy(s_dictation_session);
    s_dictation_session = NULL;
  }

  // Destroy all bubbles
  for (int i = 0; i < s_bubble_count; i++) {
    if (s_bubbles[i]) {
      message_bubble_destroy(s_bubbles[i]);
      s_bubbles[i] = NULL;
    }
  }
  s_bubble_count = 0;

  // Reset message history
  s_message_count = 0;

  // Destroy footer
  if (s_footer) {
    chat_footer_destroy(s_footer);
    s_footer = NULL;
  }

  // Destroy UI components
  if (s_content_layer) {
    layer_destroy(s_content_layer);
    s_content_layer = NULL;
  }

  if (s_scroll_layer) {
    scroll_layer_destroy(s_scroll_layer);
    s_scroll_layer = NULL;
  }

  if (s_action_button_layer) {
    layer_destroy(s_action_button_layer);
    s_action_button_layer = NULL;
  }

  if (s_status_bar) {
    status_bar_layer_destroy(s_status_bar);
    s_status_bar = NULL;
  }
}

void chat_window_handle_inbox(DictionaryIterator *iterator) {
  Tuple *text_tuple = dict_find(iterator, MESSAGE_KEY_RESPONSE_TEXT);
  Tuple *activity_tuple = dict_find(iterator, MESSAGE_KEY_ACTIVITY);
  Tuple *id_tuple = dict_find(iterator, MESSAGE_KEY_REQUEST_ID);

  if ((!text_tuple && !activity_tuple) || !id_tuple) {
    return;
  }

  // The window may have been closed, or a new conversation started, since the question
  if (!s_waiting_for_response || id_tuple->value->uint32 != s_request_id) {
    APP_LOG(APP_LOG_LEVEL_DEBUG, "Ignoring a reply that is no longer expected");
    return;
  }

  // The phone knows this conversation, even if its confirmation got lost
  s_is_new_chat = false;

  if (activity_tuple) {
    set_activity(activity_tuple->value->cstring);
  }
  if (text_tuple) {
    finish_request(text_tuple->value->cstring, dict_find(iterator, MESSAGE_KEY_CAN_RETRY) != NULL);
  } else {
    rebuild_scroll_content();
    if (s_is_following) {
      scroll_to_bottom();
    }
  }
}

void chat_window_handle_sent(void) {
  // Only now does the phone know about the new conversation. Until then, the next
  // question has to announce it again, or it would join the previous one.
  if (s_waiting_for_response) {
    s_is_new_chat = false;
    last_chat_save_state((LastChatState) { .can_retry = true, .is_new_chat = false });
  }
}

void chat_window_handle_send_failed(void) {
  finish_request("Couldn't reach your phone.", true);
}

Window* chat_window_create(void) {
  s_window = window_create();
  window_set_background_color(s_window, GColorWhite);
  window_set_window_handlers(s_window, (WindowHandlers) {
    .load = window_load,
    .unload = window_unload,
  });

  return s_window;
}

void chat_window_continue_last_chat(void) {
  s_continue_last_chat = true;
}

void chat_window_destroy(Window *window) {
  if (window) {
    window_destroy(window);
  }
}
