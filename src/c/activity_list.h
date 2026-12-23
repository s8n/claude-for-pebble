#pragma once
#include <pebble.h>

/**
 * Activity List - What Claude did to get to an answer
 *
 * The text has one step on each line. Its first character is the state of the
 * step, which is shown as an icon: see MARKS in src/pkjs/activity.js.
 */

/**
 * Draw the list, or only measure it.
 * @param ctx The graphics context, or NULL to measure
 * @param text The steps
 * @param width Width to draw in
 * @param y Position of the list in the scrolled content. On round displays, this
 *          decides how much space there is.
 * @return Height in pixels
 */
int activity_list_draw(GContext *ctx, const char *text, int width, int y);

/**
 * Whether a step is still going on, which is shown as an animated spark.
 */
bool activity_list_is_running(const char *text);

/**
 * Mark the steps that are still going on as failed.
 */
void activity_list_stop(char *text);
