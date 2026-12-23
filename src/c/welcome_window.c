#include "welcome_window.h"
#include "claude_spark.h"
#include "last_chat.h"

#define SPARK_SIZE 60
#define TEXT_HEIGHT 50  // Approximate height for 2 lines of GOTHIC_24_BOLD
#define TEXT_MARGIN 10
#define GAP 10  // Gap between spark and text
#define CONTINUE_HEIGHT 22

// Forward declaration for transition function (defined in claude-for-pebble.c)
extern void show_chat_window_from_welcome(bool continue_last_chat);

// Global state for the welcome window
static Window *s_window;
static StatusBarLayer *s_status_bar;
static ClaudeSparkLayer *s_spark;
static TextLayer *s_text_layer;
static TextLayer *s_continue_layer;
static ActionBarLayer *s_action_bar;
static GBitmap *s_action_icon_select;
static GBitmap *s_action_icon_continue;

// Forward declarations
static void window_load(Window *window);
static void window_appear(Window *window);
static void window_unload(Window *window);
static void select_click_handler(ClickRecognizerRef recognizer, void *context);
static void click_config_provider(void *context);

static void window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(window_layer);

  // Create status bar (accounting for action bar width)
  s_status_bar = status_bar_layer_create();
  status_bar_layer_set_colors(s_status_bar, GColorWhite, GColorBlack);
  Layer *status_layer = status_bar_layer_get_layer(s_status_bar);
  layer_set_frame(status_layer, GRect(0, 0, bounds.size.w - ACTION_BAR_WIDTH, STATUS_BAR_LAYER_HEIGHT));
  layer_add_child(window_layer, status_layer);

  // Create action bar
  s_action_bar = action_bar_layer_create();
  action_bar_layer_add_to_window(s_action_bar, window);
  action_bar_layer_set_click_config_provider(s_action_bar, click_config_provider);

  // Load and set center icon
  s_action_icon_select = gbitmap_create_with_resource(RESOURCE_ID_ACTION_ICON_DICTATION);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_SELECT, s_action_icon_select);
  s_action_icon_continue = gbitmap_create_with_resource(RESOURCE_ID_ACTION_ICON_CONTINUE);

  // The layers below are positioned in window_appear
  s_spark = claude_spark_layer_create(GRect(0, 0, SPARK_SIZE, SPARK_SIZE), CLAUDE_SPARK_LARGE);
  layer_add_child(window_layer, claude_spark_get_layer(s_spark));
  claude_spark_set_frame(s_spark, 4);

  s_text_layer = text_layer_create(GRectZero);
  text_layer_set_text(s_text_layer, "How can\nI help you?");
  text_layer_set_font(s_text_layer, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text_alignment(s_text_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_text_layer, GColorClear);
  text_layer_set_text_color(s_text_layer, GColorBlack);
  layer_add_child(window_layer, text_layer_get_layer(s_text_layer));

  // Label for the down button
  s_continue_layer = text_layer_create(GRectZero);
  text_layer_set_text(s_continue_layer, "Last chat");
  text_layer_set_font(s_continue_layer, fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_text_alignment(s_continue_layer, GTextAlignmentRight);
  text_layer_set_background_color(s_continue_layer, GColorClear);
  text_layer_set_text_color(s_continue_layer, GColorDarkGray);
  layer_add_child(window_layer, text_layer_get_layer(s_continue_layer));
}

// Also called when returning from a conversation, which can then be continued
static void window_appear(Window *window) {
  GRect bounds = layer_get_bounds(window_get_root_layer(window));
  int content_width = bounds.size.w - ACTION_BAR_WIDTH;
  bool can_continue = last_chat_is_recent();

  if (can_continue) {
    action_bar_layer_set_icon(s_action_bar, BUTTON_ID_DOWN, s_action_icon_continue);
  } else {
    action_bar_layer_clear_icon(s_action_bar, BUTTON_ID_DOWN);
  }

  // Next to its button, or below that on small displays, which have no space there
  int button_y = bounds.size.h / 2 + PBL_IF_ROUND_ELSE(41, 59);
  int continue_y = button_y - CONTINUE_HEIGHT / 2 - 2;
  if (bounds.size.h < 200) {
    continue_y = bounds.size.h - CONTINUE_HEIGHT - 2;
  }
  Layer *continue_layer = text_layer_get_layer(s_continue_layer);
  layer_set_frame(continue_layer, GRect(0, continue_y, content_width - 4, CONTINUE_HEIGHT));
  layer_set_hidden(continue_layer, !can_continue);

  // Center the spark and text in the space that is left
  int bottom = can_continue ? continue_y : bounds.size.h;
  int content_height = SPARK_SIZE + GAP + TEXT_HEIGHT;
  int start_y = STATUS_BAR_LAYER_HEIGHT + (bottom - STATUS_BAR_LAYER_HEIGHT - content_height) / 2;
  layer_set_frame(claude_spark_get_layer(s_spark),
    GRect((content_width - SPARK_SIZE) / 2, start_y, SPARK_SIZE, SPARK_SIZE));
  layer_set_frame(text_layer_get_layer(s_text_layer),
    GRect(TEXT_MARGIN, start_y + SPARK_SIZE + GAP, content_width - TEXT_MARGIN * 2, TEXT_HEIGHT));
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  // Transition to chat window
  show_chat_window_from_welcome(false);
}

static void down_click_handler(ClickRecognizerRef recognizer, void *context) {
  if (last_chat_is_recent()) {
    show_chat_window_from_welcome(true);
  }
}

static void click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_click_handler);
}

static void window_unload(Window *window) {
  // Destroy status bar
  if (s_status_bar) {
    status_bar_layer_destroy(s_status_bar);
    s_status_bar = NULL;
  }

  // Destroy action bar and icon
  if (s_action_icon_select) {
    gbitmap_destroy(s_action_icon_select);
    s_action_icon_select = NULL;
  }
  if (s_action_icon_continue) {
    gbitmap_destroy(s_action_icon_continue);
    s_action_icon_continue = NULL;
  }
  if (s_action_bar) {
    action_bar_layer_destroy(s_action_bar);
    s_action_bar = NULL;
  }

  // Destroy spark
  if (s_spark) {
    claude_spark_layer_destroy(s_spark);
    s_spark = NULL;
  }

  // Destroy text layer
  if (s_text_layer) {
    text_layer_destroy(s_text_layer);
    s_text_layer = NULL;
  }
  if (s_continue_layer) {
    text_layer_destroy(s_continue_layer);
    s_continue_layer = NULL;
  }
}

Window *welcome_window_create(void) {
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers) {
    .load = window_load,
    .appear = window_appear,
    .unload = window_unload
  });
  window_set_background_color(s_window, GColorWhite);
  return s_window;
}

void welcome_window_destroy(Window *window) {
  if (s_window) {
    window_destroy(s_window);
    s_window = NULL;
  }
}
