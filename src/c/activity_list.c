#include "activity_list.h"
#include "claude_spark.h"
#include "text_size.h"

#define PADDING 10
#define RIGHT_PADDING 4
#define EDGE_PADDING 20  // On round displays
#define ICON_GAP 8
#define SPARK_OFFSET 3
#define ROW_GAP 4
#define MAX_LINE_SIZE 128
#define MAX_ROW_HEIGHT 200
#define MAX_ROUND_LINES 2

#define MARK_RUNNING '~'
#define MARK_FAILED '!'

#define COLOR PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack)

static void draw_icon(GContext *ctx, char mark, GRect box) {
  int left = box.origin.x;
  int top = box.origin.y;
  int right = left + box.size.w - 1;
  int bottom = top + box.size.h - 1;

  graphics_context_set_stroke_color(ctx, COLOR);
  graphics_context_set_stroke_width(ctx, 3);
  if (mark == MARK_RUNNING) {
    // Larger than the other icons, so use the space on the left too
    GPoint center = grect_center_point(&box);
    claude_spark_draw_animated(ctx, GPoint(center.x - SPARK_OFFSET, center.y));
  } else if (mark == MARK_FAILED) {
    graphics_draw_line(ctx, GPoint(left + 1, top + 1), GPoint(right - 1, bottom - 1));
    graphics_draw_line(ctx, GPoint(left + 1, bottom - 1), GPoint(right - 1, top + 1));
  } else {
    GPoint corner = GPoint(left + box.size.w * 2 / 5, bottom - 2);
    graphics_draw_line(ctx, GPoint(left, top + box.size.h * 3 / 5), corner);
    graphics_draw_line(ctx, corner, GPoint(right, top + 2));
  }
}

#if defined(PBL_ROUND)
static int square_root(int value) {
  int root = 0;
  while ((root + 1) * (root + 1) <= value) {
    root++;
  }
  return root;
}

// Width of the display between two vertical positions
static int width_between(int top, int bottom) {
  int radius = PBL_DISPLAY_WIDTH / 2;
  int distance_top = radius - top;
  int distance_bottom = bottom - radius;
  int distance = distance_top > distance_bottom ? distance_top : distance_bottom;
  return distance >= radius ? 0 : 2 * square_root(radius * radius - distance * distance);
}
#endif

int activity_list_draw(GContext *ctx, const char *text, int width, int y) {
  GFont font = text_size_get_message_font();
  int line_height = graphics_text_layout_get_content_size("A", font, GRect(0, 0, width, MAX_ROW_HEIGHT),
    GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft).h;
  int icon_size = line_height / 2 + 1;
  int height = PADDING / 2;

  while (*text) {
    // Take the mark and text off this line
    char line[MAX_LINE_SIZE];
    const char *end = strchr(text, '\n');
    size_t length = end ? (size_t)(end - text) : strlen(text);
    char mark = *text;
    snprintf(line, sizeof(line), "%.*s", length > 0 ? (int)length - 1 : 0, text + 1);
    text += end ? length + 1 : length;

#if defined(PBL_ROUND)
    // Keep each step on a single page and within the edge
    int page_height = PBL_DISPLAY_HEIGHT - STATUS_BAR_LAYER_HEIGHT;
    int text_width;
    GSize size;
    for (int lines = 1; lines <= MAX_ROUND_LINES; lines++) {
      int row_height = lines * line_height + PADDING / 2;
      int row_width;
      while (true) {
        int page_y = (y + height) % page_height;
        int top = STATUS_BAR_LAYER_HEIGHT + page_y;
        row_width = page_y + row_height > page_height ? 0 : width_between(top, top + row_height) - EDGE_PADDING;
        if (row_width >= width * 2 / 3) {
          break;
        }
        height++;
      }
      text_width = row_width - icon_size - ICON_GAP;
      size = graphics_text_layout_get_content_size(line, font, GRect(0, 0, text_width, MAX_ROW_HEIGHT),
        GTextOverflowModeWordWrap, GTextAlignmentLeft);
      if (size.h <= lines * line_height) {
        break;
      }
      size.h = lines * line_height;
    }
    int x = (width - (icon_size + ICON_GAP + size.w)) / 2;
#else
    int x = PADDING;
    int text_width = width - PADDING - icon_size - ICON_GAP - RIGHT_PADDING;
    GSize size = graphics_text_layout_get_content_size(line, font, GRect(0, 0, text_width, MAX_ROW_HEIGHT),
      GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
#endif

    if (ctx) {
      // Text sits low in its line
      int icon_y = height + (line_height * 6 / 5 - icon_size) / 2 + 1;
      draw_icon(ctx, mark, GRect(x, icon_y, icon_size, icon_size));
      graphics_context_set_text_color(ctx, COLOR);
      // With extra height for descenders
      graphics_draw_text(ctx, line, font, GRect(x + icon_size + ICON_GAP, height, text_width, size.h + PADDING / 2),
        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    }
    height += size.h + ROW_GAP;
  }
  return height + PADDING;
}

bool activity_list_is_running(const char *text) {
  for (const char *line = text; line; line = strchr(line, '\n')) {
    line += *line == '\n';
    if (*line == MARK_RUNNING) {
      return true;
    }
  }
  return false;
}

void activity_list_stop(char *text) {
  for (char *line = text; line; line = strchr(line, '\n')) {
    line += *line == '\n';
    if (*line == MARK_RUNNING) {
      *line = MARK_FAILED;
    }
  }
}
