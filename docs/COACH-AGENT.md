# The coach agent

Type what you did and the coach writes it down. "Worked on the acme job 11 to 3, wrote the onboarding docs" becomes a Sessions row in the day's draft. "Open engagements for this month" opens that dashboard. "How many hours did I spend on squats this year?" is answered from your records.

The same agent runs in two places:

- **Android 0.2.5:** in the floating coach's panel, on every screen except Practice.
- **Obsidian:** in a Coach side panel. Run the command **Coach: log by typing**.

The agent lives in `src/agent/`. It has no dependencies and no SDK. It speaks to a model provider over plain HTTPS and to the app through one small interface (`AgentHost`).

## Setting it up

The coach is off until you add an API key. Until then nothing is sent anywhere, and only the commands under "Without a model" work.

| App | Where |
|---|---|
| Android | Settings → Coach |
| Obsidian | Settings → Examined Human → Coach |

Choose a provider, keep or change the model, and add a key. DeepSeek is the default because it is the cheapest. The other presets are OpenAI, Anthropic (Claude), Mistral, Groq, Cerebras, Google Gemini, OpenRouter, and any OpenAI-compatible address.

Other settings:

| Setting | Default | What it does |
|---|---|---|
| Fast replies | on | Turns the model's reasoning off or low. |
| Strict tool schemas | off | DeepSeek only. The provider checks every tool call against its schema (beta). |
| Let the coach read my records | on | Lets the coach answer questions with read-only queries. The query results go to the provider. |
| Send my catalog names | on | Sends your engagement, exercise, account and food names so the coach matches your words. |
| Let the coach build Custom dashboards | on | Android only. |
| Extra request fields | empty | Advanced: a JSON object added to every request. |

## What you can ask for

Each line is one tool. A single message often uses several, for example a workout session plus its exercises. Pass your own words: the app, not the model, matches names, days and times against your catalog.

| Tool | What it does | You might say |
|---|---|---|
| `log_session` | Time on an engagement: start, end or duration, an optional session type and notes. | "acme job 11 to 3, wrote the onboarding docs" |
| `log_exercise` | Sets of one exercise: sets × reps × weight, holds, cardio minutes and distance, or varied sets. The sets join that day's workout session. | "squats 3x5 at 100kg" |
| `log_meal` | One food with its grams, added to breakfast, lunch, dinner or snacks. | "lunch was 200g rice and a chicken breast" |
| `log_transaction` | Money spent or received, for an engagement, from an account. | "paid 12.50 for team lunch, acme" |
| `log_health` | A medication taken with its dose, or a symptom felt, with the time. Doses are converted to the medication's own unit. | "took 400mg ibuprofen at 9" |
| `check_commitment` | Checks off a commitment with a manual condition. | "meditated at 7" |
| `set_day_metrics` | Mood, energy and stress (−2 to 2), weight, or a line for the day note. | "mood +1, weighed 72.4" |
| `get_day` | Reads everything logged on one day. | "what did I log yesterday?" |
| `remove_entry` | Removes one draft entry, always after you confirm on a card. | "delete the bike ride" |
| `undo_last` | Reverses the coach's last saved change. | "scratch that" |
| `query_data` | One read-only SELECT over validated history (if allowed). | "how many hours on the thesis this month?" |
| `show_dashboard` | Puts an analysis block on Custom dashboards and opens it (Android). | "chart my squat volume by week" |
| `open_screen` | Opens a screen, with a day, a period or one engagement where the screen takes it. | "show finance for last month" |
| `read_reference` | Gives the model reference text: the dashboard block format, the database tables, what can be logged, and the app's screens. | (used by the coach) |
| `remember_alias` | Saves your word for an engagement, exercise, account or food, after you confirm. | "acme job means Acme Consulting" |
| `create_item` | Creates an engagement, exercise or account, after you confirm. Foods need nutrition values, so they are added in Command Center. | "add a new engagement called Garden" |

### Screens

| Screen | Android | Obsidian |
|---|---|---|
| Daily Assessment | day | day |
| Calendar | day | day |
| Engagements | period, engagement | period, engagement |
| Commitments, Medical | period | opens without a period |
| Nutrition, Exercise, Finance | period | period |
| All dashboards | yes | the dashboard navigator |
| Command Center (catalog) | yes | yes |
| Settings | yes | the plugin's tab |
| Custom dashboards, Imports, Practice | yes | not in Obsidian |

An app declares its screens (`AgentHost.screens`). The coach is offered only those, and a day or period that a screen cannot show is dropped before it opens. Its reply never claims more than happened.

### Without a model

These work with no key and no connection, because the app recognizes them itself:

- "open finance", "show engagements for this month", "go to daily for yesterday", "calendar", "custom dashboards"
- "undo", "scratch that"

Only a message made entirely of such words is answered this way. Anything longer goes to the model.

## How saving stays safe

- **Drafts only.** The coach adds rows to the day's working draft through the same writer as Add Snippet, with the same checksum guard. It never validates a day: Validate Day is always your own action.
- **Sure means saved, at once.** A name that matches exactly, or matches one entry clearly, is saved immediately. The reply lists what was saved, with an **Undo** button.
- **A guess waits for you.** A close but uncertain name shows a one-tap card. Picking an option saves without asking the model again. The card can also remember your word for next time.
- **Deletions and catalog changes always ask.** Removing an entry, creating an engagement, exercise or account, and saving an alias each need a tap on a card.
- **No invented values.** If a session has no start time, or a payment has no purpose, the coach asks one short question instead of guessing.
- **No repeats.** The same row cannot be saved twice in one reply, or added again when the draft already has it.
- **No future days.** Future dates are refused, as in Daily Assessment.
- **Undo is real.** Undo removes exactly the rows the coach added and restores the metrics it changed.

## Why it is fast

The plugin's desktop MCP draft bridge edits a day as a whole Markdown text. Doing that from a model is slow and fragile: it has to read the whole draft, rewrite it, and send it all back. The coach does not use the bridge.

- **Typed tools that take your words.** The model fills a few short fields ("acme job", "11", "3"). Matching names, reading times and formatting rows all happen in code, which is exact and instant.
- **Usually one model call.** All the writes from one model step are saved together, one save per day. When every write succeeded, the reply is written by the app, not by a second model call.
- **No model at all for navigation and undo.** See "Without a model".
- **Cache-friendly prompts.** The system prompt (rules, examples, your catalog names) stays byte-identical for a conversation, so providers can cache it. The time, date and current screen go with each message.
- **Reasoning off by default.** Fast replies turn off DeepSeek's thinking, or set reasoning to none or low on other providers.

The agent's tool server (`src/agent/mcp.ts`) speaks MCP (the stateless 2026-07-28 revision, and the 2025-11-25 handshake), but in-process: there is no socket, no server and no extra hop.

## Built for cheap models

The coach assumes a small, inexpensive model and checks its work in code:

- tool arguments in "almost JSON" are repaired (`loose-json.ts`);
- misspelled tool and field names are corrected, and other spellings of a field are accepted (`tool-text.ts`, `schema.ts`);
- tool calls written as text, in DeepSeek, Hermes/Qwen, Mistral or Llama markup or as bare JSON, are recovered;
- each invalid call gets back a precise reason, such as which field is wrong and what it must be;
- a busy server or a dropped connection is retried twice, and an empty or garbled reply is retried once;
- a reply stops after six model steps, or after three steps in a row with only invalid calls;
- an identical call is refused within a reply.

## Privacy and keys

What goes to the provider: your message, the date and time, the name of the screen you are on, the tool results (for example "saved" or "no engagement named X"), and, if those settings are on, your catalog names and the results of read-only queries. Nothing else from your database is sent.

| | Android | Obsidian |
|---|---|---|
| Where the key is kept | The Android Keystore (AES-GCM, a key that cannot be exported), sealed to the provider's address | Obsidian's keychain (Obsidian 1.11.4 and later), or else this device's Obsidian storage |
| Who sends requests | Native code. The app's pages never see the key, and stay offline (`blockNetworkLoads`, `connect-src 'self'`) | `requestUrl` |
| Never | in the database, the vault, `data.json` or Obsidian Sync | the same |

In both apps a key is attached only to HTTPS requests to the exact address it was saved for, and only to the provider's chat path (`/chat/completions` or `/messages`). On Android, redirects are not followed. Android asks for the key in its own dialog. In Obsidian, the key field never shows a saved key, only its last four characters.

The Android app has the `INTERNET` permission only for the coach. Nothing goes online until a key is added.

## Quick capture (Android)

- **Quick log widget:** one tap opens the coach's message box.
- **App shortcut:** long-press the app icon, then **Log with coach**.
- **Share:** share text from another app to **Tell the coach**. The text is placed in the message box, unsent, so you can check it first.

For voice, use your keyboard's dictation in the message box.

## Custom dashboards (Android)

Dashboards → Custom dashboards takes any `eh-analysis` code: one block, or a note with several. It is drawn with the same renderer as the Obsidian plugin. The code is kept only while the app is open. Edit it at any time, ask the coach to change it, or keep it with **Save as note…**:

- **Save next to the database** puts the note in the database's folder. It never overwrites a file.
- **Choose a location…** saves anywhere.

The coach can write the block itself: it reads the block format from `read_reference`, calls `show_dashboard`, and fixes the block if the renderer reports an error.

## Not yet

- Voice input inside the app.
- Streaming replies in Obsidian (`requestUrl` returns whole responses; Android streams).
- Custom dashboards in Obsidian. There, analysis blocks belong in notes.
- The coach's tools over the desktop MCP bridge, for outside agents.
- Editing an existing row in place. The coach removes the row (with a card) and adds a new one.

## For developers

| File | Role |
|---|---|
| `src/agent/host.ts` | The `AgentHost` contract, sections, screens and ranges |
| `src/agent/tools.ts` | The tools, name matching and cards |
| `src/agent/loop.ts` | The agent: steps, grouped saves, retries, undo, local commands |
| `src/agent/providers.ts` | Provider presets, request bodies, and SSE or whole-body parsing |
| `src/agent/prompt.ts`, `reference.ts` | The system prompt and the reference topics |
| `src/agent/database.ts` | Catalog and day reads (`readAgentCatalog`, `readAgentDay`) |
| `src/agent/settings.ts` | Shared preferences, the key address rule and key checks |
| `android/web/agent-host.ts`, `coach-chat.ts`, `coach-settings.ts` | The Android host, chat and settings card |
| `android/kotlin/.../CoachAgent.kt` | Keystore keys, the key dialog and HTTPS requests |
| `src/coach/` | The Obsidian host, transport, key store, panel and settings section |

**To add a tool:** write it in `tools.ts` with a flat schema and the person's words as inputs, resolve them in code, and return either a staged row (it is saved by the loop), a card, or text for the model. Add it to `ALL_TOOLS`, and if it needs an optional host capability, to `toolsFor`. Then add a scripted test in `agent-loop.test.mjs`. That test runs the real loop against a database and validates every row it writes.

**To add a screen:** add it to `Screen` and `SCREEN_TITLES` in `host.ts`, give it a hint in `tools.ts`, and map it in each host that has it (`screens` in the Obsidian host).

**Live check:** `npm run coach:eval` sends 15 fixed messages to DeepSeek, each on a fresh seeded database (`test-support/agent-fixture.mjs`, shared with the loop tests). It scores what was actually saved, opened or answered, and reports accuracy, model calls, time and tokens, with strict schemas off and on. Options: `--strict off|on|both`, `--model NAME`, `--only id,id`, `--key-file PATH`. The key is read from `~/.examined-human/deepseek.key`, sent only to the provider's chat address, and never printed. To create the file with the key hidden as you paste it:

```powershell
$k = Read-Host "DeepSeek API key" -AsSecureString; New-Item -ItemType Directory -Force "$HOME\.examined-human" | Out-Null; [Net.NetworkCredential]::new('', $k).Password | Set-Content -NoNewline -Encoding ascii "$HOME\.examined-human\deepseek.key"
```
