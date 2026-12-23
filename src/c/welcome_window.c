#include "welcome_window.h"
#include "claude_spark.h"

// Forward declaration for transition function (defined in claude-for-pebble.c)
extern void show_chat_window_from_welcome(void);

// Global state for the welcome window
static Window *s_window;
static StatusBarLayer *s_status_bar;
static ClaudeSparkLayer *s_spark;
static TextLayer *s_text_layer;
static ActionBarLayer *s_action_bar;
static GBitmap *s_action_icon_select;

// Forward declarations
static void window_load(Window *window);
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

  // Calculate available width (accounting for action bar)
  int content_width = bounds.size.w - ACTION_BAR_WIDTH;
  int status_bar_height = STATUS_BAR_LAYER_HEIGHT;

  // Calculate positioning for centered content (below status bar)
  int spark_size = 60;
  int text_height = 50;  // Approximate height for 2 lines of GOTHIC_24_BOLD
  int gap = 10;  // Gap between spark and text
  int total_content_height = spark_size + gap + text_height;

  // Center vertically in available space below status bar
  int available_height = bounds.size.h - status_bar_height;
  int start_y = status_bar_height + (available_height - total_content_height) / 2;

  // Create and position spark
  s_spark = claude_spark_layer_create(
    GRect((content_width - spark_size) / 2, start_y, spark_size, spark_size),
    CLAUDE_SPARK_LARGE
  );
  layer_add_child(window_layer, claude_spark_get_layer(s_spark));
  claude_spark_set_frame(s_spark, 4);

  // Create and position text below spark
  int text_margin = 10;
  int text_y = start_y + spark_size + gap;
  s_text_layer = text_layer_create(
    GRect(text_margin, text_y, content_width - text_margin * 2, text_height)
  );
  text_layer_set_text(s_text_layer, "How can\nI help you?");
  text_layer_set_font(s_text_layer, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text_alignment(s_text_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_text_layer, GColorClear);
  text_layer_set_text_color(s_text_layer, GColorBlack);
  layer_add_child(window_layer, text_layer_get_layer(s_text_layer));
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  // Transition to chat window
  show_chat_window_from_welcome();
}

static void click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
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
}

Window *welcome_window_create(void) {
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers) {
    .load = window_load,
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
