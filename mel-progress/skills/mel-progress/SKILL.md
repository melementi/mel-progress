---
name: mel-progress
description: Reference for the mel-progress bars: where they get their steps and the /progress commands. Also the terminal and desktop display profiles (hidden tool calls, short answers) and the settings window. Load only when the user asks about the bars, the settings window, or why something is hidden or short on one screen.
---

# mel-progress

The bars above the prompt are drawn from what the session already does; there is nothing for Claude to call or to send.

Where a bar's steps come from:
- The desktop app's task list (`update_plan`): the bar `session`. A list sent with items replaces the steps, an empty one clears the bar; `advance`, `done` and `start` move within them. All steps done finishes the bar.
- The terminal's task tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`): the bar `tasks`. A deleted task leaves the bar.
- A plan approved in plan mode (`ExitPlanMode`): the bar `plan`.
- Subagents and teammates: a strip under the bar they were started under, one row each, with the tool in use and a clock.

A move with no bar to move (a reload lost it) is ignored until the next full list.

User commands: `/progress` toggles the bars, `/progress-clear` removes them, `/mel-agents` lists the agents with their numbers and `/mel-agent n` opens that agent's pane (clicking its row does the same), `/progress-agents` folds or shows the agent strips (on the desktop and in the fullscreen terminal each bar with strips also has a fold button), `/progress-autoclose` turns on (or off again) a finished bar leaving on its own after `doneBarSeconds` (30 s by default); it is on by default; off, a finished bar stays until it is closed. The `twinkle` option in `/config` (on by default) animates the dots of the fill and the agent strips; off, they are drawn still. The footer shows the main conversation's speed, `⚡ N tok/s`. `/progress-settings`, or the ⚙ beside that figure (on the desktop and in the fullscreen terminal), opens a settings window: the effects (`twinkle`), auto-close and its seconds, the sounds and whether the footer shows its speed. The mod makes no network calls of its own and no model calls except Haiku's looks at a bar at work, the optional Next steps card (one call per card) and the desktop's You should know looks; it has no update check and updates with its folder. The settings window also has a Next steps row (Off / Terminal / Everywhere) and a Prompt buttons switch.

Since 3.0 a bar has several lines: its title and counts, the track with the time left in the pill (`~6m left`) and the coming steps named in their own stretches, the step at work with its own small bar, then one line per agent with a small bar, its time left and its percent. The percent is time worked over worked plus left, a rough estimate (off by about 17 points on average). Titles, "what is worked on now" and part of the estimate come from small Haiku requests outside the conversation, now and then while a bar is at work (switch: Haiku titles and time estimates in `/progress-settings`); nothing they say reaches Claude.

Model colours: bars and agent rows are coloured by the model at work (Opus purple, Sonnet green, Haiku orange, Fable red, others slate); amber `?` means waiting and red `✕` failed.

Context bar (desktop only): the footer under the message box shows one chip, the tokens in use against the auto-compact window (`276k / 600k`): dim under 70 %, `▲` from 70 %, `⚠` from 90 %. A click opens the Context pane with the session's tokens, auto-compact window and share, and each live agent's tokens and share. The settings window can hide it (on by default). It reads the engine's own session usage every second: no model calls and no token cost. The terminal, VS Code and mobile do not draw it.

Prompt tools (2.2): after an answer a card under the bars offers up to three next prompts (press a row or type `1`-`3` into an empty box to draft one; it is never sent). Each card is one model call that reads the conversation from the prompt cache; the setting Next steps (Off / Terminal / Everywhere, default Off) in `/progress-settings` controls it, and `minAnswerChars` and `suggestSkills` are in `/config`. Beside the box, a Send button and, when the session has `/voice`, a Voice button; the Prompt buttons switch turns them off. There is nothing for Claude to call.

Display profiles (2.3): the terminal and the app surfaces (desktop, VS Code, mobile) each have a profile, set in the Terminal and Desktop tabs of `/progress-settings [progress|terminal|desktop|claude]`, with presets Clean, Balanced and Full (the default). They control tool calls (Full / Compact / Hidden), answer length (Normal / Short / Brief, one short system prompt section), failed calls, working notes, task notices, plan bars, agent rows, the speed figure and, in the terminal, the status line, turn time, tips and the welcome banner. Only the drawing changes: `ctrl+o` shows every row, and questions, plan approvals, interrupted calls and artifacts are never hidden. The Claude Code tab holds its own display and notification settings. Backdrop (2.4, desktop): a still picture behind the window, one of 39 (Cozy Desk and the theme-examples scenes, all without motion) or Off, the default, chosen in the list `/progress-settings backdrop` opens. Sudo status (off unless `~/.claude/mel-progress.json` names a grant file and its timer, see the README): the footer shows `sudo off`, `sudo 24m` (the time left) or `sudo on, no timer`; it only looks, it never runs sudo.

You should know (2.9, desktop only): on a long turn (8 tool calls and a minute) one request over the conversation, outside it, looks for a thing the person may miss; a note then shows above the message box with Learn more (a side pane), Knew this and Dismiss. At most two looks a turn, on the session's model, read from the prompt cache. Switch: You should know in `/progress-settings` on the desktop, on by default. In the terminal Claude Code's built-in mod of that name does this.
