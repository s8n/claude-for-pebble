#pragma once
#include <pebble.h>

/**
 * Message Bubble Component
 *
 * Displays a single message in the chat with appropriate styling.
 * User messages have grey background, Claude messages have white/clear background.
 * Hints are shown in small print.
 */

typedef enum {
  MessageStyleUser,
  MessageStyleClaude,
  MessageStyleDetail,
  MessageStyleActivity,  // See activity_list.h
} MessageStyle;

typedef struct MessageBubble MessageBubble;

/**
 * Create a new message bubble.
 * @param text The message text to display
 * @param style How to show the message
 * @param max_width Maximum width for the bubble (for text wrapping)
 * @return Pointer to the created message bubble
 */
MessageBubble* message_bubble_create(const char *text, MessageStyle style, int max_width);

/**
 * Destroy a message bubble and free its resources.
 * @param bubble The bubble to destroy
 */
void message_bubble_destroy(MessageBubble *bubble);

/**
 * Position the bubble and size it to fit its text.
 * Call this after adding the bubble's layer to a window: on round displays, the
 * text is wrapped to follow the edge of the screen.
 * @param bubble The bubble to lay out
 * @param y Vertical position in the parent layer
 */
void message_bubble_layout(MessageBubble *bubble, int y);

/**
 * Get the underlying Layer for adding to view hierarchy.
 * @param bubble The message bubble
 * @return The Layer object
 */
Layer* message_bubble_get_layer(MessageBubble *bubble);

/**
 * Get the height of the message bubble (for layout calculations).
 * @param bubble The message bubble
 * @return Height in pixels
 */
int message_bubble_get_height(MessageBubble *bubble);
