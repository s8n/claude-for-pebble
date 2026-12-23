#pragma once
#include <pebble.h>

/**
 * Text Size - Fonts that follow the watch's text size setting
 */

/** For questions and answers. */
GFont text_size_get_message_font(void);

/** For small print within the conversation. */
GFont text_size_get_detail_font(void);

/** For the disclaimer. */
GFont text_size_get_footer_font(void);
