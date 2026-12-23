#include "text_size.h"

// The larger watches report one size up from what is selected in their settings
static GFont font_for_size(const char *small, const char *medium, const char *large) {
  switch (preferred_content_size()) {
    case PreferredContentSizeSmall:
      return fonts_get_system_font(small);
    case PreferredContentSizeLarge:
    case PreferredContentSizeExtraLarge:
      return fonts_get_system_font(large);
    default:
      return fonts_get_system_font(medium);
  }
}

GFont text_size_get_message_font(void) {
  return font_for_size(FONT_KEY_GOTHIC_18_BOLD, FONT_KEY_GOTHIC_24_BOLD, FONT_KEY_GOTHIC_28_BOLD);
}

GFont text_size_get_detail_font(void) {
  return font_for_size(FONT_KEY_GOTHIC_14_BOLD, FONT_KEY_GOTHIC_18_BOLD, FONT_KEY_GOTHIC_24_BOLD);
}

GFont text_size_get_footer_font(void) {
  return font_for_size(FONT_KEY_GOTHIC_14, FONT_KEY_GOTHIC_14, FONT_KEY_GOTHIC_18);
}
