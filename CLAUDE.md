---
alwaysApply: true
---

## Project Overview

This is a Pebble smartwatch application written in C using the Pebble SDK.

## Supported Platforms

The app targets multiple Pebble watch models:
- basalt (Pebble Time)
- diorite (Pebble 2)
- flint (Pebble 2 Duo)
- emery (Pebble Time 2)
- gabbro (Pebble Round 2)

## Commands

```bash
# Build the app for all platforms
pebble build

# Test the phone-side JavaScript
npm test

# Clean build artifacts
pebble clean

# Install the app on specific emulator
pebble install --emulator basalt

# Screenshot the running emulator
pebble screenshot --no-open screenshot.png

# Answer the next dictations in the emulator (keep running in the background).
# Select starts dictation, and a second press confirms the transcription.
pebble transcribe --emulator basalt "How tall is the Eiffel Tower"
```

If you need more information on the `pebble` command or a sub-command, append `--help`.

## Project Structure

```
src/c/           - C source files for the watchapp
src/pkjs/        - PebbleKit JS files, which run on the phone (write ES5)
src/settings/    - Settings page, bundled into src/pkjs/settings_page.json at build time
config/          - Old hosted settings page, only for app versions up to 1.14.0
test/            - Tests for src/pkjs
tools/           - Build helpers
resources/       - Images and vector animations
```

## Architecture

1. **Windows**: `claude-for-pebble.c` shows the welcome window, or goes straight to the chat window on quick launch. The setup window covers them while there is no API key.
2. **Conversation**: The chat window dictates a question and sends it to the phone as `REQUEST_CHAT` with a `REQUEST_ID`, and `NEW_CHAT` for the first question. The phone keeps the history and answers with one `RESPONSE_TEXT` that echoes the `REQUEST_ID`. The watch ignores replies it no longer expects. The phone saves the history, and the watch the last question and reply (`last_chat.c`), so that a chat can be continued within 30 minutes. The history includes tool calls and their results but no thinking. After a failed question, the next one carries a note about it. With "Show activity" on, the response is streamed and `ACTIVITY` messages say what Claude is doing, one step per line. Lines start with a mark (`activity.js`) that the watch draws as an icon (`activity_list.c`).
3. **Claude API**: `src/pkjs/claude.js` calls the Messages API with XMLHttpRequest. `fetch()` doesn't exist in PebbleKit JS on iOS. On Android it is used to stream (`fetch_request.js`), as the Pebble app only passes complete responses to XMLHttpRequest. The Pebble app only lets apps reach the domains that the user allowed: declare new ones, and any other permission, in `usesPermissions` in `package.json`.
4. **Settings**: Stored in the phone's localStorage. An empty value means the default. Never log settings or conversations, as they contain API keys and private text.

## SDK Documentation

The full Pebble SDK documentation is available at https://developer.repebble.com.

Main Categories:
- Tutorials - Step-by-step learning (C watchface tutorial in 5 parts, advanced topics)
- Developer Guides - Comprehensive reference organized by topic

Key Sections:
- App Resources - Images, fonts, vector graphics, 256 resource limit
- User Interfaces - Layer hierarchy, TextLayer, MenuLayer, round vs rectangular displays
- Events & Services - Buttons, accelerometer, compass, health data, background workers
- Communication - Bluetooth AppMessage, PebbleKit JS/Android/iOS integration
- Graphics & Animations - Drawing APIs, property animations, vector graphics
- Debugging - App logs, GDB, common errors and solutions
- Best Practices - Multi-platform support, battery conservation, modular architecture
- Design & Interaction - Glance-first design, one-click actions, platform guidelines
- App Store Publishing - Submission requirements, assets, analytics

Key Entry Points:
- https://developer.repebble.com/tutorials/watchface-tutorial/part1 - C development start
- https://developer.repebble.com/guides/events-and-services/buttons - Button handling
- https://developer.repebble.com/guides/user-interfaces/layers - UI foundations

## Development Best Practices

- Whenever making changes, run `pebble screenshot` and view the screenshot to make sure it's what the user requested. If not, make more changes until it does what it's supposed to.

## AI Interaction Guidelines

- When given an image of a watchface to replicate, describe the target watchface in precise detail. Note every visual element present, as well as size, alignment, font weight, spacing, and location.

## AI Code Review Guidelines

- Once you think you've fulfilled the user's request, ask yourself if you see any issues with the current screenshot, and if there are any differences between the screenshot and the reference image or the user's description. If so, fix them.