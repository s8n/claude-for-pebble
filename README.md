# Claude for Pebble

Chat with Claude AI directly from your Pebble smartwatch. This app is unaffiliated with Anthropic and was made by independent developers as an open-source initiative.

## Features

- **Voice Input.** Use Pebble's built-in voice dictation to send messages to Claude
- **Conversation History.** Maintains context throughout your conversation with scrollable message history
- **Continue Later.** Pick up your last chat for 30 minutes after closing the app
- **Easy Retry.** Ask again with one press when something goes wrong
- **Animated Claude Spark.** Features the iconic Claude spark animation while waiting for responses
- **Web Search.** Optionally let Claude look up current information
- **MCP Servers.** Connect remote MCP servers to give Claude more tools
- **Activity.** Optionally see when Claude is thinking and which tools it calls
- **Configurable.** Choose the model, instructions and API endpoint. Your API key is stored on your phone and sent only to the API

## Supported Watches

Pebble Time and Time Steel (`basalt`), Pebble 2 (`diorite`), Pebble 2 Duo (`flint`), Pebble Time 2 (`emery`) and Pebble Round 2 (`gabbro`).

## Development

```bash
pebble build                      # build for all watches
pebble install --emulator emery   # run in an emulator
npm test                          # test the phone-side JavaScript
```

The settings page is in `src/settings` and is bundled into the app by `pebble build`. The older page in `config` is only there for app versions up to 1.14.0, which load it from the web.

## Screenshots

### Basalt
<p>
<img src="screenshots/basalt-1.png" width="168" alt="Basalt - Chat Interface" />
<img src="screenshots/basalt-2.png" width="168" alt="Basalt - Conversation" />
<img src="screenshots/basalt-3.png" width="168" alt="Basalt - Loading" />
</p>

### Diorite
<p>
<img src="screenshots/diorite-1.png" width="168" alt="Diorite - Chat Interface" />
<img src="screenshots/diorite-2.png" width="168" alt="Diorite - Conversation" />
<img src="screenshots/diorite-3.png" width="168" alt="Diorite - Loading" />
</p>

### Emery
<p>
<img src="screenshots/emery-1.png" width="168" alt="Emery - Chat Interface" />
<img src="screenshots/emery-2.png" width="168" alt="Emery - Conversation" />
<img src="screenshots/emery-3.png" width="168" alt="Emery - Loading" />
</p>
