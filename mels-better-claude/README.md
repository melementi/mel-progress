# mels-better-claude

A Claude Code mod that shows what Claude is doing and how long it will take. Plan bars and one live row per subagent or teammate sit above the prompt.

![The plan bar with time left and share done, the step at work, five agent rows in their model colours, and a Heads up note above the message box](https://raw.githubusercontent.com/melementi/mels-better-claude/main/docs/bars-agents-heads-up.png)

![A finished bar with the Next steps card: three suggested prompts, one marked Recommended](https://raw.githubusercontent.com/melementi/mels-better-claude/main/docs/next-steps.png)

<sub>Illustrations of the desktop app with example data: the bars and cards come from the mod's own drawing code, the message box and footer are drawn to match the app. The Next steps card is off by default.</sub>

## Features

**Progress**

- [Plan bars](#what-it-shows) from the session's task list, the terminal's task tools and approved plans.
- Time left and share done, the step at work, and estimates that learn from your past work.
- A row per subagent and teammate, in its model's colour, with a [side pane](#what-it-shows) for each.
- Amber when Claude waits for you, red for a failed batch, a chime for a question and for a finish.

**Help while you work**

- [You should know](#you-should-know-desktop): a short note about a decision or risk you might miss (desktop).
- [Next steps](#next-steps): prompts to send next, with Send, Side chat, Add to box, Give to an agent, Copy, Remove and Other ideas (off by default).
- [Side chat](#side-chat): ask about the conversation without adding to it.
- [Send and Voice buttons](#prompt-buttons) beside the message box.

**Footer**

- Speed in tokens per second.
- [Tokens in use](#context-bar-desktop) with a Context pane, and [time left in the prompt cache](#prompt-cache-desktop) (desktop).
- [Sudo status](#sudo-status), for computers that grant sudo for a time.

**Looks**

- [Display profiles](#display-profiles): quieter terminal or app, with shorter answers.
- [39 backdrops](#backdrop-desktop) for the desktop app, some animated and interactive.
- [Answers as pictures](#answers-as-pictures-terminal) in capable terminals (optional add-on).

**Control**

- A [settings window](#settings) with a switch for nearly everything.
- A [model and an effort](#models-and-effort) for each request the mod makes.
- [Commands](#commands) for the bars, the agents, the side chat and the settings.

## Install

```
/plugin install mels-better-claude --marketplace melementi/mels-better-claude
```

This one-line form needs Claude Code 2.1.275 or later. Then type `/progress-settings` to choose what you see. A new install hides nothing and changes no colours.

- To see task bars in the terminal, set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in your shell.
- To make the terminal quieter, pick Clean or Balanced on the Terminal tab.
- To put a picture behind the desktop app, pick a Backdrop on the Desktop tab.
- To spend fewer tokens, turn switches off (see [What it sends and keeps](#what-it-sends-and-keeps)).
- Drawing answers as pictures is an [optional add-on](#answers-as-pictures-terminal), not installed by default.

The mod makes no network calls of its own (the **Pictures** switch, when you turn it on, has Claude Code download the add-on from GitHub). It has no edit gate and no reminders on tool results.

### Updates

Claude Code does not update plugins from other people's marketplaces by itself until you allow it. Do that once in `/plugin` (Marketplaces, `mel-mods`, Enable auto-update), or by hand in `~/.claude/settings.json`:

```json
"extraKnownMarketplaces": {
  "mel-mods": { "source": { "source": "github", "repo": "melementi/mels-better-claude" }, "autoUpdate": true }
}
```

The desktop app can start its sessions with updates off (`DISABLE_AUTOUPDATER=1`), which stops plugin updates too. If you use the mod there, add this to the `env` block of the same file:

```json
"env": { "FORCE_AUTOUPDATE_PLUGINS": "1" }
```

Neither plugin has a version number: every commit on the main branch counts as a new version. From then on Claude Code looks for one within ten minutes of your first message in a session, and uses it from the next start or `/reload-plugins`. To update by hand: `claude plugin marketplace update mel-mods`, then `claude plugin update mels-better-claude@mel-mods`. Auto-update means you run what this repository publishes, so turn it on only if you trust it.

## Settings

Type `/progress-settings`, or click the ⚙ in the footer (desktop and fullscreen terminal). A change applies at once and is remembered (the pictures add-on's waits until Claude is idle). The window's original labels come in 35 languages and follow your language setting; newer rows and the other tabs are in English. `/progress-settings <tab>` opens a tab directly: `progress`, `models`, `terminal`, `desktop`, `claude` or `backdrop`.

![The settings window on the Progress tab: tabs for Progress, Models, Terminal, Desktop and Claude Code, and a switch for each feature](https://raw.githubusercontent.com/melementi/mels-better-claude/main/docs/settings.png)

<sub>Rendered from the mod's own drawing code. The window scrolls further than shown.</sub>

### Progress tab

The same on every screen, except where a row says desktop.

| Setting | Default | What it does |
|---|---|---|
| Effects | On | Twinkling dots in the bars and agent rows |
| Speed | On | Tokens per second in the footer |
| Context bar (desktop) | On | Tokens in use in the footer |
| Prompt cache (desktop) | On | Time left in the prompt cache, in the footer |
| Haiku titles and time estimates | On | The small requests that title the work and judge the time left |
| You should know (desktop) | On | The notes on long tasks |
| Prompt buttons | On | Send and Voice beside the message box |
| Voice button | On | Shown when the session has `/voice` |
| Model colours | On | Bars and rows wear the colour of their model |
| Step at work | On | The line under a bar for the current step |
| Agents bar | On | A bar for agents that work outside a task list |
| Agent rows | 5 | The most under one bar: 3, 5 or 8 |
| Auto-close | On | A finished bar leaves on its own |
| Stays for | 30 s | 10, 30 or 60 seconds |
| Sounds | On | Both chimes |
| Chime on a question | On | When Claude waits for you |
| Chime on the finish | On | When a bar is done |
| Amber on a question | On | A bar turns amber when an answer ends on a question |
| Learn from past work | On | Keeps job and agent times on this computer |
| What was learnt | | Shows how much is kept; **Forget** clears it |
| Next steps | Off | Off, Terminal or Everywhere |
| How many | 3 | 1 to 5 suggestions |
| Buttons on the card | On | The buttons beside each suggestion |
| First one in the box | On | The first suggestion stands dim in the message box |
| Side chat | On | `/side` and the Side chat buttons |
| Shortest answer | 80 | Characters an answer needs to get next steps: 40, 80 or 200 |
| Suggest commands | On | A next step may be a slash command |

### Models tab

A model (Session, Haiku, Sonnet, Opus, Fable) and an effort (Auto to Max) for each request. See [Models and effort](#models-and-effort).

![The Models tab: a model and an effort for the bar titles, Next steps, You should know, the side chat and agents from Next steps](https://raw.githubusercontent.com/melementi/mels-better-claude/main/docs/settings-models.png)

<sub>Rendered from the mod's own drawing code, with Next steps turned on.</sub>

| Request | Default | Also here |
|---|---|---|
| Bar titles and time estimates | Haiku, Low | How often (Calm, Normal, Often), A look for each step (off), A look for each agent (on) |
| Next steps | Session, Auto | |
| You should know | Session, Auto | |
| Side chat | Session, Auto | |
| Agents from Next steps | Session (model only) | |

### Terminal and Desktop tabs

One [display profile](#display-profiles) each. A preset (Clean, Balanced, Full) sets every choice at once: tool calls (Full, Compact, Hidden), answer length (Normal, Short, Brief), failed calls, working notes, task notices, plan bars, agent rows and the speed figure. Changing one of them can make the profile Custom. Brief, one to three sentences, is in no preset. Sudo status appears once it is configured.

- **Terminal** adds Status line, Turn time, Tips and offers, Welcome banner, and the [pictures add-on](#answers-as-pictures-terminal) with its theme, text size, width, height, editor, row grid, picture select and Details (why pictures do or do not show).
- **Desktop** adds [Backdrop](#backdrop-desktop) and Animated and interactive. This tab also covers VS Code and mobile.

### Claude Code tab

Claude Code's own display and notification settings, written as `/config` writes them: theme, output style, time format, reduced motion, prompt suggestions, recap, progress bar, PR status, auto-scroll, copy on select, auto-compact and notifications. A row shows only if your version has it and it is not locked. Permission, model and update settings are not offered.

## What it shows

- **Bars from the session's own task list.** The desktop app's `update_plan` fills the bar `session`; in the terminal `TodoWrite`, `TaskCreate` and `TaskUpdate` fill the bar `tasks`. A list sent with items replaces the steps, `advance`, `done` and `start` move within them, a list with no items clears the bar (as an empty `TodoWrite` does), and all steps done finishes the bar. In the terminal, Claude Code offers the task tools on newer models (Opus 5.6, Sonnet 5.6 and Haiku 5.5 among them) only with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`; without it only the `Agents` and `plan` bars show there. A move with no bar to move (a reload lost it) is ignored until the next full list. A subagent's own list never takes the main bar, and a refused call mirrors nothing. A bar from the app's task list finishes when Claude wraps up the turn (`wrap_up` checks off the whole list).
- **Model colours.** A bar and an agent row wear the colour of the model that works on them: Opus purple, Sonnet green, Haiku orange, Fable red, any other slate (`hooks/models.ts`). The session's bars follow the session's model, and a finished bar keeps the one it was worked on with; the `Agents` bar takes its agents' colour when they all run on one model, else the session's. Waiting and failed keep amber and red, and every state also has a mark (`?`, `✕`, `✓`) and a word, so a red Fable row and a failed one do not look alike. The agent pane and the Context pane name the model in the same colour.
- **Lines of one bar.** The title and its counts (`2 of 7 steps · 3 agents at work`, on the desktop); the track over the whole width, where the pill at the head of the fill holds the time left and the share done (`~13m 41%`, `~1h 23m 8%`; whole minutes, and the time moves only once the estimate clearly did) and a mark stands where each step ends, as far along as it is expected to be (point at one for its name, on the desktop); the line of the step at work (`▸ Drawing the lanes … ~2m … 46% … step 3 of 7`, or `waiting for you`); then one line per agent with a small bar of its own, its time left riding on it and its share beside it. The small bars stand under each other. A window under 440 px (70 columns in the terminal) leaves the small bars out, one under 40 columns the step's line too.
- **Progress by time.** A task bar's percent is time worked against time left, not a count of steps; the `plan` bar goes by its count. Treat it as rough.
- **A look at every bar.** Small Haiku requests title the work and judge the time left, at about $0.0005 each. They never reach Claude.
- **Plans from plan mode.** A plan approved through `ExitPlanMode` becomes the bar `plan`, with its stages and sub-steps.
- **Waiting on you.** A bar turns amber (`needs_input`) while `AskUserQuestion` or `ExitPlanMode` waits for you (whichever bar is at work), or when a turn ends on a question; your answer takes it back to work.
- **Agent rows.** Every subagent and teammate gets one row under the bar it was started under (the mod's own `Agents` bar when no task is open): number, Haiku's title (the call's own name until there is one), its small bar, the tool in use, steps, time and tokens, e.g. `Explore … ~2m … 37% … Grep · 12 steps · 42s · 18k`. On a narrow width the row drops tokens first, then the tool. Teammates of a team sit under one team row and rest grey between their turns. Rows over the band's room collapse into `+N more agents · M done`. A finished row folds 5 s after its batch ends; a failed one stays red with `✕` and the word `failed` or `stopped`. An agent that ended without a `turn.complete` (killed, a reload) is settled from `$.agent.list()` every 5 s, so no row stays "running". A workflow agent the list never shows (a remote one) is taken as over only after 30 minutes of silence: no event reaches the mod when a workflow finishes, so its rows wait for that cap (any call, response or turn end of the agent restarts the 30 minutes, and a row whose loop is heard is a normal subagent row). A teammate resting between turns counts as alive: its bar does not auto-close.
- **Agent pane.** Click a row (desktop, VS Code, mobile) or its number (the fullscreen terminal) to open that agent's side pane: task, model and effort, steps, time, tokens, the latest 12 calls of its timeline (older ones are counted), the messages sent to it and the replies that came back, and the start of its answer, which comes first once the agent is done. The pane follows the agent while it works and keeps the last data after the row folds away.
- **Footer.** The main conversation's speed, `⚡ N tok/s`, as all tokens over all the time of the last minute of responses.
- **Sounds.** Two play: a chime when a bar turns amber because it waits for your answer, including when a turn ends on a question (`decision.wav`), and one when a bar finishes (`done.wav`). Nothing plays on an error. The `error` state is reached only by the `Agents` bar, red while a finished batch holds a failed agent, and is silent: an agent's failure is Claude's to handle. Sounds can be turned off in the settings window.

<details>
<summary>How the time left is estimated, and how far off it is</summary>

A task bar's percent is the time worked over the time worked plus the time left, not a count of steps. What is left is a weighted mean of three guides (`hooks/progress.ts`): the usual time of such work, Haiku's latest judgement, and the time already spent. The usual time of a step comes from its words, corrected by the pace of the steps already done and by how long jobs with like words took on this computer; that of an agent from how long 1327 past agents ran and from this computer's own agents, the more so the more alike they are (`hooks/history.ts`), so the estimates get better with use. The job's look says how long each open step still takes. The `Agents` bar is as far as its agents together and ends with the longest of them, and a step ends no sooner than the agents at work under it. The clock stands while the bar waits for you and between turns, and no share goes back while its list stays the same. Treat it as rough: replayed at random moments of past sessions, the share was off by 16 to 20 points on average for lists and 20 to 23 for agents, and the time left by a factor of 2 to 2.5. The `plan` bar goes by its count.

</details>

<details>
<summary>When the looks run and what they cost</summary>

While a bar is at work, the list and each agent at work (up to 40) has a small `$.model.complete` request of its own that says how long it still needs. The list's also gives the job a short title and names what is being worked on now, an agent's gives the agent a title (`hooks/scout.ts`). They are not part of the conversation: no message, no context, no prompt cache touched, nothing waits for them, and nothing they say reaches Claude. What they are told is listed under "What it sends and keeps". An item is looked at 3 s after it appears, the list again when a step changes (15 s apart at least), and all that are at work every 45 s to 3 min; less often when more than eight are, and a third as often while no tool call is heard. A look that fails is asked for later and later, and four failures in a row rest all of them for 5 min. Six requests at a time and 200 per item at most; none in headless runs, on a bar at rest, while the bars are hidden, or with the switch off. The default is Haiku at low effort, at about $0.0005 each. **A look for each step** adds a second opinion on every open step at about twice the requests; it is off, as it changed nothing when replayed over 26 past lists (time left off by a factor of 2.4 with and without). A title once given stays; a teammate keeps its own name before it.

</details>

## Commands

| Command | What it does |
|---|---|
| `/progress` | Hides or shows the bars. |
| `/progress-clear` | Removes every bar. |
| `/progress-agents` | Folds or shows the agent rows (on the desktop and in the fullscreen terminal each bar with rows also has a fold button). |
| `/progress-autoclose` | Turns on, or off again, a finished bar leaving on its own after `doneBarSeconds`. On by default. Off, a finished bar stays until it is closed. |
| `/progress-settings [tab]` | Opens the [settings window](#settings). |
| `/side [question]` | Opens the side chat, and asks the question when there is one. |
| `/mel-agents` | Lists the agents with the numbers their rows carry. |
| `/mel-agent n` | Opens the pane of agent number `n`: the keyboard path where a click cannot reach a row (terminal outside fullscreen). |

## Options

Set in the plugin's options (`/config`):

- `doneBarSeconds` (default 30): how long a finished bar stays while auto-close is on.
- `twinkle` (default on): animates the dots of the fill and the agent rows; off, they are drawn still (clocks, glides and status dots still move).
- `minAnswerChars` (default 80): the shortest answer that gets a next-steps card.
- `suggestSkills` (default on): send the session's slash command names with the next-steps request.

Everything else is in the settings window and is remembered across sessions.

## What it sends and keeps

The mod has no server and no telemetry. It adds one short section to the system prompt, and only on a screen whose Answer length is not Normal (see Display profiles). Its model calls are the looks at a bar at work (titles and time estimates; one small request per list and per agent now and then), the optional Next steps card (one per eligible turn end, off by default), the side chat (one per question you ask in it) and, in the desktop app, You should know (at most two per long turn). Each has a switch, and a model and effort of its own in the Models tab.

Its requests go through Claude Code to the same provider as your session, and count toward your usage:

| Request | What is in it | Switch in `/progress-settings` |
|---|---|---|
| The looks (on) | Step titles and times; titles and times of up to three past jobs or six past agents with like words, from any project; for each agent the first 700 characters of its prompt and the first 240 of its latest message; for the latest 8 calls the description, file name, search text or host | Titles and time estimates; A look for each agent leaves out the agents' prompts and messages |
| You should know (on, desktop) | The conversation itself, from the prompt cache, on the session's model; at most two per long turn | You should know |
| Next steps (off) | The same, after an answer | Next steps |
| Side chat (only when you ask) | The same, with your question and the last six of that side chat | Side chat |
| An agent from the card (only when you press) | The latest of the conversation as text, and the suggestion | Buttons on the card |

With a model other than Session picked for one of these, it gets the latest messages of the conversation as text (up to 24 000 characters, what looks like a secret taken out) instead of the whole.

Those prompts, messages, descriptions and search texts are free text and may quote anything, a command or a path among it. What looks like a password, token or key is taken out first, but that is a net with holes: if your agents' prompts must not reach another request, turn the looks off. A Bash command or a call's result is never sent.

On your computer it keeps, in Claude Code's plugin store: your settings, each session's bars, and the last 30 notes of You should know with the last 30 marked Knew this, and for the time estimates the titles and durations of the last 300 finished jobs and 300 finished agents. The notes and the durations are for all projects together, so one from one project can be part of a look in another. It reads the desktop app's `config.json` for its language and nothing else, and on Windows the registry's language setting.

## Display profiles

The terminal and the app surfaces (desktop, VS Code, mobile) each have their own profile, set in the **Terminal** and **Desktop** tabs of the settings window. Clean also hides calls that failed or were refused, so use it only where you trust what runs without asking. Everything here changes the drawing alone: the stored conversation, permission dialogs and what the model reads stay as they are, and in the terminal `ctrl+o` always shows every row.

| Setting | Clean | Balanced | Full (default) |
|---|---|---|---|
| Tool calls | Hidden | Compact (the call, no result) | Full |
| Answer length | Short (about 80 words) | Short | Normal |
| Failed calls, Working notes, Task notices | off | on | on |
| Plan bars | on | on | on |
| Agent rows, with each agent's own task progress | on | on | on |
| Speed figure | off | on | on |
| Status line (terminal) | on | on | on |
| Turn time (terminal) | off | on | on |
| Tips and offers, Welcome banner (terminal) | off | off | on |

- **Never hidden:** questions Claude asks, plan approvals, interrupted calls, published artifacts, sent files and charts.
- **Working notes** are messages Claude writes between tool calls. They show while the turn runs and fold once it has its answer; a turn that ends without one keeps them.
- **Answer length** is an instruction, not a cut: failures, risks and open questions are still stated, and asking for detail lifts it. It follows the surface that leads the session, so a phone attached to a terminal session keeps the terminal's. Changing it makes the next request read its prompt cache anew.
- Choices are kept per computer. The defaults are in `hooks/view.ts`, so two computers with the same version start the same.

## You should know (desktop)

Claude Code's own mod of this name (`cc-plugin-you-should-know@builtin`) shows its notes in the terminal; in the desktop app we never saw it run (December 2026). This is our version for the app, written from what the built-in one does, no code copied.

- **What it does.** While Claude works on a long task, a second look at the conversation asks for the one thing you would want to be told and may miss: a decision Claude made by itself, a result that may be wrong, something left behind, or how something works. Mostly nothing clears that bar and nothing shows. A note is one or two sentences above the message box, tagged `Heads up` or `You should know`.
- **Buttons.** **Ask in side chat** asks about it there. **Learn more** opens a side pane with a short explanation (one more request), whose **Ask in chat** drafts a question into the message box and sends nothing. **Knew this** hides the note and keeps the subject from coming back. **Dismiss** only hides it. Your next message hides it too.
- **When it looks.** On the main thread only, after 8 tool calls and one minute of a turn; once more at the turn's end if that found nothing and 12 more calls followed; never twice within 3 minutes. The app's own task-list calls do not count.
- **Where.** Only with the desktop app on the session and no terminal attached (a terminal has the built-in notes). Should Claude Code's own notes start to show in the app, turn this one off.
- **Cost.** Each look is one fork of the conversation, without tools, on the session's model. It reads the conversation from the prompt cache, so it costs about what one more step of the turn does, and it counts toward your usage. The look does not enter the conversation.
- **Kept.** The last 30 notes shown and the last 30 marked Knew this, as text in the plugin's store on this computer, so they are not repeated.
- **Setting.** The **You should know** switch in `/progress-settings` on the desktop; on by default.

## Next steps

After an answer, a small card under the bars offers prompts you could send next (three, or one to five as you set it), with one marked Recommended and listed first. Press a row (or type its digit `1`-`3` into an empty message box) to put that prompt in the box; nothing is sent until you press Send. `0` or the dismiss button closes the card, and the next turn of yours hides it. The digits are taken only in an empty box, so when Claude ends with "1 or 2?" a bare `2` presses row 2 instead of typing 2; type it with a word, or dismiss the card with `0` first. The first suggestion also appears as the dim suggestion in the box.

Each row has more behind it:

| Button | What it does |
|---|---|
| Send | Sends the suggestion as your message; a draft in the box stays. A slash command goes to the box instead, for you to run. One longer than its row is shown whole first, and a second press sends it |
| Side chat | Asks about it in the side chat, apart from the conversation |
| ⋯ Add to box | Puts it after the draft you have |
| ⋯ Give to an agent | Starts a background agent on it, with the latest of the conversation as context. Its report is in its own pane |
| ⋯ Copy, Remove | Copies it; takes that row away |
| ↻ Other ideas | Asks again, for ones you have not seen (one more request) |

**Buttons on the card** in the settings leaves only the rows and dismiss.

Based on next-steps-pretty by Thariq Shihipar (MIT; rebuilt from its README, no code copied).

**When it runs.** At the end of a main-thread turn, when all of these hold: the setting allows the surface you have open, no subagent or teammate is running or waiting, the turn did not end on `AskUserQuestion` or on a wrap-up that asks something (the desktop app then shows a next-step box of its own), and the answer is at least `minAnswerChars` long. Otherwise it is skipped with no call. It runs only after a turn you started (typed at the box, from the Remote Control bridge or a Slack ping, or sent with the Send button); a `/loop` or scheduled firing, a cron wake-up inside a live session, a background-task notification and a peer or channel message never start one. It is also skipped in headless runs (`claude -p`), where no surface is attached, and while an agent is pending, running or waiting. A command suggestion (`/name`) is dropped unless the session has that command, and the model may answer `NONE`, which shows no card.

**Cost, honestly.** Each card is one model call (a fork of your conversation, no tools) that reads the whole conversation back from the prompt cache. It is cheap per call but not free, and it grows with the conversation. Besides it only Haiku's looks and You should know call a model. While the card is up its first row replaces the engine's own dim suggestion, which the engine has already generated as a model call of its own; that call is the engine's and this mod cannot turn it off. To stop the card, set Next steps to Off.

**Setting.** In `/progress-settings` (every surface): Next steps is Off, Terminal or Everywhere. The default is Off (since 2.5.0; it was Terminal), so no card and no model call; the desktop app has its own next-step box. Terminal means a card is only asked for while a terminal is attached to the session. Everywhere asks for any surface. Options in `/config`: `minAnswerChars` (default 80) and `suggestSkills` (default on; sends the session's slash command names, capped at 6 000 characters, so a suggestion can be a command; off, none are sent).

Suggestions are model text and are cleaned of escape sequences and hidden or control characters before they are drawn or put in the box.

## Side chat

`/side <question>`, or Side chat on a suggestion or a note, opens a pane where you ask about the conversation without adding to it. The answer is written out as it comes; no tool runs, and Claude never sees any of it unless you press **Put in the message box** and send that. It is this mod's own pane: a mod cannot open the desktop app's built-in side chat. It is empty again after `/clear`, or in the next session.

## Prompt buttons

Beside the message box (terminal and desktop), two buttons:

- **Send** (↑): sends what is in the box as your own message and clears it. It is not Enter: `@file` mentions and pasted images are not expanded, and a draft whose first word is a `/command` the session has is run as that command (`/compact`, `/clear`) rather than sent as text; a command-like `/name` the session lacks is not sent and the box is left as it is; other text that merely starts with a slash (`/etc/hosts is wrong`) is submitted as text, though the engine's own check may refuse it, which shows the usual toast and puts the draft back. Nothing happens on an empty box. Pressed while a turn runs, the engine handles it as it does a message submitted then. If the send fails or is refused (a Stop, a blocking hook, a limit), a toast says so and your draft is put back in the box; if you typed something new meanwhile, the old draft goes after it on a new line.
- **Voice** (🎙): shown only when the session has the `voice` command. A press runs `/voice` as if you had typed it; if the session refuses, a toast says why. There is no lit "listening" state: the engine gives mods no dictation signal, and a guessed toggle would drift out of step.

The **Prompt buttons** switch in `/progress-settings` (every surface) turns both off; on by default. They need no model call.

## Models and effort

The **Models** tab of `/progress-settings` picks a model (Session, Haiku, Sonnet, Opus, Fable) and an effort (Auto to Max) for each thing the mod asks: the looks, Next steps, You should know, the side chat, and the agents started from the card (a model alone). **Session** with **Auto** reads the conversation from the prompt cache, so it is often the cheapest for what needs all of it; on some models another effort makes the first request write that cache anew. **How often** sets the pace of the looks.

## Context bar (desktop)

On the desktop app the footer row under the message box, beside the model picker, also shows one chip with the tokens in use against what full means: `276k / 600k`. Full is the auto-compact window (the app's "Auto-compact at"), or the model's window where none is known. It is dim under 70 %, has a `▲` from 70 % and a `⚠` from 90 %. The app draws this row as text and chips only (a picture is dropped, a blank Button shows as an empty grey chip), so there is no drawn bar and no colour.

- Click the chip to open the **Context** pane: the session's tokens against its auto-compact window (`424k / 600k (71%)`) and one line for each live agent or teammate (running, waiting or idle) with its tokens and its share of its own window.
- The settings window on the desktop (`/progress-settings`, or the ⚙) has a **Context bar** row to hide it; it is on by default. The terminal's settings window has no such row. Hidden, the footer is what it was in 2.0.0.
- If the window size is unknown only the tokens in use show; an agent with no window shows its tokens alone.
- Data comes from the engine's own `$.session.usage()` and the `session.measure` event, read again every second while Claude works and every 30 s between turns. The auto-compact window comes from its `summary` breakdown (local estimates, about 40 ms), read only while a desktop draws the chip: after a turn, when the model's window changes, and every 15 s (once a minute between turns). No model calls, no token cost.
- Desktop only: the terminal, VS Code and mobile get nothing new.

## Prompt cache (desktop)

Beside it stands how long the conversation stays in the prompt cache, in the words and colours of a terminal status line: `● 47m` in green, yellow in the last 10 minutes, red in the last 2 (seconds in the last minute), and a dim `○ cold` once it has expired, when your next message pays for the whole conversation again. A cache that lives 5 minutes goes from green to red at 2. It counts down between turns and starts again with each request (`hooks/cache-figure.ts`).

- The **Prompt cache** switch in the Progress tab of `/progress-settings` on the desktop hides it; it is on by default.
- It comes with the same read as the context figure: no model call, no token cost. It has no count of misses, as the engine tells a mod none.

## Backdrop (desktop)

A picture behind the desktop app's window, in every session where the mod is installed, local or over SSH. There are 39: Cozy Desk (our own pixel art), and all 38 scenes of Anthropic's theme-examples plugin (25 pictures, 13 of them in a dark and a light version). The default is Off. Open the list with `/progress-settings backdrop`, or the Backdrop row of the Desktop tab; **Use** shows a picture at once, **Off** gives the app its own look back.

They stand still until you turn on **Animated and interactive** (Desktop tab, or on top of the Backdrop list; off by default). Then nine of the pictures, 18 entries with their dark and light versions, move and answer the pointer: Duck Pond, Falling Sand, Field Lines, Garden Beetles, Koi Pond, Ripple Tank, Sea Sparkle, Semicolony and Star Chart. The other 20 scenes move, and Cozy Desk has no motion. The list says which does what. Motion uses the graphics card while the window shows, and Reduce Motion keeps every picture still. None plays a sound. The app's text follows the picture, so a light one turns the app light. Other open sessions take a new choice when they next start. A phone attached to the session may show it too. One theme stands per session, so another mod that sets one can replace it.

Cozy Desk is drawn by `art/cozy-desk.py`: change it there and run it again. The other scenes are files of theme-examples 0.6.0 (Apache 2.0, `hooks/scenes/LICENSE`), copied unchanged, the shaders of the interactive ones in `hooks/scenes/live`; `hooks/backdrops.ts` removes the animation while motion is off.

## Answers as pictures (terminal)

[mels-intelligent-ui](https://github.com/melementi/mels-intelligent-ui) is an optional add-on: our own fork of [Intelligent UI](https://github.com/razorback16/cc-intelligent-ui) by razorback16 (MIT), in its own repository. The mod does not need it, and it is not installed by default. The **Pictures** switch in the Terminal tab of `/progress-settings` downloads and installs it; then type `/reload-plugins`. By hand:

```
claude plugin install mels-intelligent-ui@mel-mods
```

It updates from the main branch of its repository, like the mod itself: with auto-update on, every commit there is a new version. It makes no network request of its own.

It draws Claude's answers as typeset pictures in kitty, Ghostty and iTerm2, and needs [Typst](https://typst.app). In Windows terminals and the desktop app answers show as the usual text, and it does nothing there. Once it is on, the same tab has its on/off switch and settings (theme, sizes, editor, row grid, picture select). Each press runs its `/iui` command, so a change waits until Claude is idle. If the original cc-intelligent-ui is installed, turn it off first: both have the `/iui` command, and the tab says so.

What differs in the fork: links open on a second click after naming their site, a drawing stays inside its own box, copies are cleaned of control characters, plans with text a picture would leave out are shown as text, and it does less work.

## Sudo status

For a computer that gives out passwordless sudo for a time, as a file in `/etc/sudoers.d` that a systemd timer removes. Off, and nothing is looked at or run, unless `~/.claude/mels-better-claude.json` says where to look:

```json
{ "sudo": { "grant": "/etc/sudoers.d/example-grant", "timer": "example-grant.timer" } }
```

(`~/.claude/mel-progress.json`, its old name, is still read.) The footer then says `sudo off` (dim), `sudo 1h 24m` (amber, the time left; seconds in the last minute) or `sudo on, no timer` (red: a grant that will not end by itself); on both screens it stands first in the footer row, left of the context figure. It looks every 5 s at the file's presence and reads the timer with `systemctl list-timers`; it never runs sudo and cannot grant, extend or revoke. The Sudo status switch in the Terminal and Desktop tabs hides it.

## Terminal notes

- The row number is left out of a terminal row below 32 columns, where the row's own words come first; `/mel-agents` still lists the numbers.
- The terminal tint (light or dark track) is read from Omarchy, macOS or GNOME only while a terminal bar is on screen, at most every 5 s, and a machine that has none of them is never asked again.

## Tests

See `tests/README.md` (`tests/view.test.tsx` covers the display profiles and the tabs): `claude plugin test mels-better-claude` and the offline harness (`node -r ./b64-polyfill.cjs regress.mjs`, prints `all passed`).

## Coming from mel-progress

To move an installed mel-progress over, run these once; its settings, notes and learnt times come along:

```
claude plugin marketplace update mel-mods
claude plugin install mels-better-claude@mel-mods
```

The first moves the entry in your settings to the new name; the second installs the new name.

## Credits and license

Forked from plan-progress by Kirill Serditov (zycck/claude-mods), MIT. Based on plan-progress 1.0.0 (upstream commit aa1c260). See `LICENSE`.
