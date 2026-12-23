#include "message_bubble.h"
#include "activity_list.h"
#include "claude_spark.h"
#include "text_size.h"

#define MESSAGE_PADDING 10
#define MAX_TEXT_HEIGHT 4000
#define ROUND_TEXT_INSET 8

// Without color, grey is a pattern of dots that makes small text hard to read
#define USER_BACKGROUND PBL_IF_COLOR_ELSE(GColorLightGray, GColorBlack)
#define USER_TEXT PBL_IF_COLOR_ELSE(GColorBlack, GColorWhite)

struct MessageBubble {
  Layer *layer;
  TextLayer *text_layer;  // NULL for MessageStyleActivity
  const char *text;
  AppTimer *timer;  // Animates running steps
  MessageStyle style;
  int max_width;
};

static void background_update_proc(Layer *layer, GContext *ctx) {
  MessageBubble *bubble = *(MessageBubble**)layer_get_data(layer);
  if (!bubble) {
    return;
  }

  // Only draw background for user messages (rectangle spanning full width)
  if (bubble->style == MessageStyleUser) {
    GRect bounds = layer_get_bounds(layer);
    graphics_context_set_fill_color(ctx, USER_BACKGROUND);
    graphics_fill_rect(ctx, bounds, 0, GCornerNone);  // No rounded corners
  }
  // Claude messages have no background (white on white)

  if (bubble->style == MessageStyleActivity) {
    activity_list_draw(ctx, bubble->text, bubble->max_width, layer_get_frame(layer).origin.y);
  }
}

static void next_frame_handler(void *context) {
  MessageBubble *bubble = context;
  bubble->timer = app_timer_register(CLAUDE_SPARK_FRAME_MS, next_frame_handler, bubble);
  layer_mark_dirty(bubble->layer);
}

MessageBubble* message_bubble_create(const char *text, MessageStyle style, int max_width) {
  MessageBubble *bubble = malloc(sizeof(MessageBubble));
  if (!bubble) {
    return NULL;
  }

  bubble->style = style;
  bubble->text = text;
  bubble->text_layer = NULL;
  bubble->timer = NULL;
  bubble->max_width = max_width;

  // Create container layer with background (full width)
  bubble->layer = layer_create_with_data(GRect(0, 0, max_width, 0), sizeof(MessageBubble*));
  layer_set_update_proc(bubble->layer, background_update_proc);
  *(MessageBubble**)layer_get_data(bubble->layer) = bubble;

  if (style == MessageStyleActivity) {
    if (activity_list_is_running(text)) {
      bubble->timer = app_timer_register(CLAUDE_SPARK_FRAME_MS, next_frame_handler, bubble);
    }
    return bubble;
  }

  // Create text layer (sized in message_bubble_layout)
  bubble->text_layer = text_layer_create(GRectZero);
  text_layer_set_text(bubble->text_layer, text);
  text_layer_set_font(bubble->text_layer,
    style == MessageStyleDetail ? text_size_get_detail_font() : text_size_get_message_font());
  text_layer_set_text_alignment(bubble->text_layer, PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft));
  text_layer_set_background_color(bubble->text_layer, GColorClear);
  text_layer_set_text_color(bubble->text_layer,
    style == MessageStyleDetail ? GColorDarkGray : style == MessageStyleUser ? USER_TEXT : GColorBlack);
  layer_add_child(bubble->layer, text_layer_get_layer(bubble->text_layer));

  return bubble;
}

void message_bubble_layout(MessageBubble *bubble, int y) {
  if (!bubble) {
    return;
  }

  if (bubble->style == MessageStyleActivity) {
    int height = activity_list_draw(NULL, bubble->text, bubble->max_width, y);
    layer_set_frame(bubble->layer, GRect(0, y, bubble->max_width, height));
    return;
  }

  Layer *text_layer = text_layer_get_layer(bubble->text_layer);
  int text_width = bubble->max_width - (MESSAGE_PADDING * 2);

  // Measure with room to spare
  layer_set_frame(bubble->layer, GRect(0, y, bubble->max_width, MAX_TEXT_HEIGHT));
  layer_set_frame(text_layer, GRect(MESSAGE_PADDING, MESSAGE_PADDING / 2, text_width, MAX_TEXT_HEIGHT));
#if defined(PBL_ROUND)
  text_layer_enable_screen_text_flow_and_paging(bubble->text_layer, ROUND_TEXT_INSET);
#endif
  GSize text_size = text_layer_get_content_size(bubble->text_layer);

  // Bubble spans full width, height based on text + padding. The text is centered
  // vertically, with extra height for descenders.
  int bubble_height = text_size.h + (MESSAGE_PADDING * 2);
  layer_set_frame(bubble->layer, GRect(0, y, bubble->max_width, bubble_height));
  layer_set_frame(text_layer, GRect(MESSAGE_PADDING, MESSAGE_PADDING / 2, text_width, bubble_height - MESSAGE_PADDING));
}

void message_bubble_destroy(MessageBubble *bubble) {
  if (!bubble) {
    return;
  }

  if (bubble->timer) {
    app_timer_cancel(bubble->timer);
  }

  if (bubble->text_layer) {
    text_layer_destroy(bubble->text_layer);
  }

  if (bubble->layer) {
    layer_destroy(bubble->layer);
  }

  free(bubble);
}

Layer* message_bubble_get_layer(MessageBubble *bubble) {
  return bubble ? bubble->layer : NULL;
}

int message_bubble_get_height(MessageBubble *bubble) {
  if (!bubble || !bubble->layer) {
    return 0;
  }

  return layer_get_frame(bubble->layer).size.h;
}
