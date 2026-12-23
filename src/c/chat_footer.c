#include "chat_footer.h"
#include "claude_spark.h"
#include "text_size.h"

#define SPARK_SIZE 25
#define PADDING 10

// Persistent storage key. The others are in last_chat.c.
#define KEY_DISCLAIMER_HIDDEN 50

struct ChatFooter {
  Layer *layer;
  ClaudeSparkLayer *spark;
  TextLayer *text_layer;
  int height;
  bool is_disclaimer_hidden;
};

ChatFooter* chat_footer_create(int width) {
  ChatFooter *footer = malloc(sizeof(ChatFooter));
  if (!footer) {
    return NULL;
  }

  bool is_hidden = persist_read_bool(KEY_DISCLAIMER_HIDDEN);
  footer->is_disclaimer_hidden = is_hidden;

  // Calculate text dimensions
  int text_x = PADDING + SPARK_SIZE + PADDING;
  int text_width = width - text_x - PADDING;

  GFont font = text_size_get_footer_font();
  GSize text_size = graphics_text_layout_get_content_size(
    CHAT_FOOTER_DISCLAIMER_TEXT,
    font,
    GRect(0, 0, text_width, 100),
    GTextOverflowModeWordWrap,
    GTextAlignmentLeft
  );

#if defined(PBL_ROUND)
  // Center the icon and text as a group
  int spark_x = (width - (is_hidden ? SPARK_SIZE : SPARK_SIZE + PADDING + text_size.w)) / 2;
  text_x = spark_x + SPARK_SIZE + PADDING;
  text_width = text_size.w;
#else
  // By itself, it is where activity_list.c draws the first one
  int spark_x = is_hidden ? 2 : PADDING;
#endif

  // Calculate footer height dynamically (no top padding)
  int content_height = text_size.h > SPARK_SIZE && !is_hidden ? text_size.h : SPARK_SIZE;
  footer->height = content_height + PADDING;

  // Create container layer
  footer->layer = layer_create(GRect(0, 0, width, footer->height));

  // Create small Claude spark on the left (vertically centered in content area)
  int spark_y = (content_height - SPARK_SIZE) / 2;
  footer->spark = claude_spark_layer_create(
    GRect(spark_x, spark_y, SPARK_SIZE, SPARK_SIZE),
    CLAUDE_SPARK_SMALL
  );
  claude_spark_set_frame(footer->spark, 3);  // Static on frame 4
  layer_add_child(footer->layer, claude_spark_get_layer(footer->spark));

  // Create disclaimer text on the right (vertically centered in content area)
  int text_y = (content_height - text_size.h) / 2;
  footer->text_layer = text_layer_create(GRect(text_x, text_y, text_width, text_size.h));
  text_layer_set_text(footer->text_layer, CHAT_FOOTER_DISCLAIMER_TEXT);
  text_layer_set_font(footer->text_layer, font);
  text_layer_set_text_alignment(footer->text_layer, GTextAlignmentLeft);
  text_layer_set_text_color(footer->text_layer, GColorDarkGray);
  text_layer_set_background_color(footer->text_layer, GColorClear);
  layer_set_hidden(text_layer_get_layer(footer->text_layer), is_hidden);
  layer_add_child(footer->layer, text_layer_get_layer(footer->text_layer));
  layer_set_hidden(footer->layer, is_hidden);

  return footer;
}

void chat_footer_set_disclaimer_hidden(bool hidden) {
  if (persist_read_bool(KEY_DISCLAIMER_HIDDEN) != hidden) {
    persist_write_bool(KEY_DISCLAIMER_HIDDEN, hidden);
  }
}

void chat_footer_destroy(ChatFooter *footer) {
  if (!footer) {
    return;
  }

  if (footer->text_layer) {
    text_layer_destroy(footer->text_layer);
  }

  if (footer->spark) {
    claude_spark_layer_destroy(footer->spark);
  }

  if (footer->layer) {
    layer_destroy(footer->layer);
  }

  free(footer);
}

Layer* chat_footer_get_layer(ChatFooter *footer) {
  return footer ? footer->layer : NULL;
}

void chat_footer_start_animation(ChatFooter *footer) {
  if (footer && footer->spark) {
    claude_spark_start_animation(footer->spark);
    layer_set_hidden(footer->layer, false);
  }
}

void chat_footer_stop_animation(ChatFooter *footer) {
  if (footer && footer->spark) {
    claude_spark_stop_animation(footer->spark);
    claude_spark_set_frame(footer->spark, 3);  // Back to frame 4
    layer_set_hidden(footer->layer, footer->is_disclaimer_hidden);
  }
}

int chat_footer_get_height(ChatFooter *footer) {
  if (!footer) {
    return 0;
  }
  return layer_get_hidden(footer->layer) ? PADDING : footer->height;
}
