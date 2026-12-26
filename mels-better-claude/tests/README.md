# mels-better-claude tests

## Offline (no session needed)

The real `hooks/register.tsx` (and the files of the mod it imports, such as `hooks/tasklist.ts`, `hooks/agents.ts`), compiled and driven through its hooks with a stub engine.

```bash
cd mels-better-claude/tests
node compile.cjs ../hooks/register.tsx register.mjs
node -r ./b64-polyfill.cjs regress.mjs          # expected behaviour, must print "all passed" (with TYPESCRIPT set, as below)
node -r ./b64-polyfill.cjs scenarios.mjs        # the 32 audit cases of the original plan_progress and 4 newer ones; a case of removed behaviour prints GONE with the reason
node -r ./b64-polyfill.cjs look.mjs             # writes look.html: the bars as the desktop and the terminal draw them, at several widths, for a browser (LIGHT=1: light)
```

Run the harness scripts with `node -r ./b64-polyfill.cjs` (Node before 25 lacks `Uint8Array.prototype.toBase64`, which the mod uses; the engine has it).

The mod has no tool that builds a bar from stages. The harness builds the several-stage bars most cases need with `legacy-bars.mjs` (a test fixture: the old `plan_progress` builder, never shipped) through `E.call`; the task-list paths go through `E.updatePlan` and `E.taskTool`, and `tasklist.test.ts` (plugin test) covers the pure mapping.

`compile.cjs` needs TypeScript 5 (7 has no such API): a `typescript` package beside it, or the path of one in the `TYPESCRIPT` environment variable. The scripts write `.mjs` files and `look.html` here, so run them in a copy of the folder.

Another build: compile it anywhere with `stub.mjs` next to it, then `node regress.mjs file:///abs/build.mjs` (`ONLY=case1,case2` runs only those cases) and `node scenarios.mjs file:///abs/build.mjs [SKILL.md] [case prefix]`, which writes `build.results.json` next to the build.

`claude plugin test mels-better-claude` runs `strip.test.ts` (no network on session start, no system prompt section, edits never denied), `tasklist.test.ts`, `agents.test.ts` (agent detail records: steps, tool log, live tokens, teammates, messages, killed agents) and `rows.test.ts` (agent rows: `tool · N steps · 42s · 18k`, narrow widths, team header, "+N more", on the terminal and the desktop) and `pane.test.tsx` (click a row, the agent side pane, `/mel-agents`, `/mel-agent <n>`) and `tuning.test.tsx` (models and efforts, the card's buttons, the side chat, the move from mel-progress, the picture add-on's switch and settings), among others, with the engine's own test kit; for `tsc`, load the mod once with `claude --plugin-dir mels-better-claude`: Claude Code then writes its API types into `mels-better-claude/.claude-plugin/types`, with a `tsconfig.json` to extend.

## Live demo (in a Claude Code session, after the mod has reloaded)

Ask Claude: "run the mels-better-claude live demo from tests/README.md". The steps are fixed, so every run looks the same.

1. Make a task list of three items, "Routes", "Services", "Summary" (the bar `session` in the desktop app, `tasks` in the terminal), the first one in progress.
2. In one message, three background agents, model haiku, read-only:
   - "Count route files": Glob `**/+page.svelte` and `**/+server.ts` (no node_modules), Read two, reply with both counts.
   - "List service modules": Grep `class ` under src, Read one match, reply with the count.
   - "Check package scripts": Read package.json, Glob `**/*.test.ts`, reply with both counts.
3. Add the items "Components", "Styles", "Icons" to the task list.
4. In one message, two background agents, model haiku, read-only:
   - "Count Svelte components": Glob `src/**/*.svelte`, Read one, reply with the count.
   - "Find icon imports": Grep icon imports and `<style` in .svelte files, reply with the library and the count.
5. As each agent reports, mark its item completed in the task list.

What to look at: strips under the bar with tool word and a live clock, the pill showing the time on hover, step and stage checkpoints with their times on hover, strips folding 5 s after the last agent, a finished bar in green dots, its wave streaming at half the running speed, with the time in its pill.
