# TUI Migration Guide (`rewrite` branch)

Instructions and design contract for migrating `git-setup` and its workflow screens from Bash to TypeScript with [`tui`](https://tui-sdk.dev/) and [`scriptc`](https://www.npmjs.com/package/scriptc).

The reference implementations in [`menu.ts`](menu.ts) and [`s.ts`](s.ts) define the visual and architectural baseline. Preserve their look, layout proportions, palette, keyboard ergonomics, and component contracts across every migrated screen.

## Migration Strategy

Migrate incrementally in two phases without breaking CLI/CI behavior:

1. **Phase 1 — Interactive TUI shell over existing Bash modules:**
   - Launch the TUI when invoked interactively without subcommands (or for interactive workflow dashboards like `s`).
   - Keep direct CLI invocations (`git-setup verify`, `--help`, non-TTY pipes, `--plain`) printing plain stdout with exact exit codes so `tests/git-setup.sh` stays green.
   - Delegate command execution to `runtime/scripts/*` or `make/workflow/.git-workflow` first, streaming output into a `ScrollArea` or running confirmations in a `Dialog`.
2. **Phase 2 — Module-by-module TypeScript port:**
   - Port individual modules (`verify`, `config`, `clean`, `test`, `setup`) to TypeScript using Node standard APIs when interactive UX improves (e.g. structured status cards in `verify`, guided form inputs in `setup`).
   - Keep the 17 portable workflow companions under `make/workflow/` untouched unless explicitly migrating a specific screen.

## Visual Design Language

Every migrated screen must match the visual baseline established by `menu.ts` and `s.ts`:

### Layout & Framing

- **Outer margin:** `inset(frame.rect, [1, 2])` (1 row vertical, 2 columns horizontal).
- **Content width cap:** `58` columns for compact menus (`git-setup`), `84` columns for data dashboards (`s`, `verify`, logs).
- **Vertical rhythm:** stack cards via `split(container, "rows", [...], 1)` (1-row gap between cards) ending with a single-row footer bar.
- **Cards:** wrap every logical section in `drawBox(frame.cells, area, { border: "rounded", style, title, titleStyle })` and pad inner content with `inset(box, [0, 1])`. Pass titles without manual leading/trailing spaces (e.g. `"📊 git-status · repository overview"`), since `drawBox` adds its own padding.
- **Responsive fit:** keep total fixed heights compact enough to display cleanly on a 28–32 row terminal without clipping the footer; use `-1` share on `ScrollArea` cards so variable-length lists absorb extra height.

### Color Palette (Terminal-Adaptive ANSI 16)

Use ANSI palette indices (`0`–`15`) and `frame.theme` roles so screens automatically adapt to both dark and light terminal themes:

| Role | Style | Usage |
| --- | --- | --- |
| Brand / Primary | `{ fg: 6 }` / `{ fg: 6, bold: true }` | RAVN banner, top overview border & title, active worktree badge |
| Section Accent | `{ fg: 5, bold: true }` | Primary action menu title (` Choose an action`) |
| Success / Staged | `{ fg: 2 }` / `{ fg: 2, bold: true }` | Current branch, staged files (`+`), commit hashes, footer action confirmation |
| Warning / Attention | `{ fg: 3 }` / `{ fg: 3, bold: true }` | Modified files (`~`), ahead badge (`↑ N ahead`), Docker badge, Quick Actions title |
| Error / Destructive | `{ fg: 1, bold: true }` | Behind badge (`↓ N behind`), destructive confirmations, errors (`✗`) |
| Emphasis | `{ fg: 15, bold: true }` | Repository name, banner subtitle |
| Secondary / Muted | `frame.theme.muted` | Field labels (`repo:`, `branch:`, `path:`, `worktree:`), untracked (`?`), relative dates, descriptions, default footer hints |
| Active Focus | `{ fg: 0, bg: 6, bold: true }` | Highlighted item in `Listbox` (set on `runApp` theme `highlight`) |

### Typography, Icons & Truncation

- Align two-column metadata with a fixed value column (`vx = box.x + 12`).
- Clip single-line values and commit subjects with `truncate(value, maxWidth)` and wrap descriptions with `wrap(value, maxWidth)`.
- Reuse icons from `runtime/commands.tsv` and `runtime/lib/presentation.sh` as the single source of truth for Nerd Font glyphs.

### Interaction & Focus Rules

- **Focus order:** draw the primary interactive `Listbox` *before* secondary `ScrollArea` panels (explicit rects keep visual placement independent of draw order) so `↑`/`↓` operate actions immediately and `Tab` switches focus to scrollable views.
- **Unified controls on every screen:**
  - Arrows (`↑`/`↓`) and Vim keys (`j`/`k`) move selection.
  - Mouse clicks enabled (`mouse: true`).
  - Direct single-key shortcuts matching Bash muscle memory (`1`–`9`, `h` help, `r` refresh on live views, `q` / `Esc` / `Ctrl+C` quit).
- **Footer bar:** show available shortcuts in `frame.theme.muted`; switch to green bold feedback when an action runs or refreshes.

## Code & `scriptc` Native Compilation Rules

- **Zero runtime dependencies:** import only from `tui`, `tui/agent`, `tui/prompt`, and Node built-ins (`node:child_process`, `node:fs`, `node:path`). Every new screen must compile statically to a standalone ELF binary via `scriptc`.
- **Separate pure app factory from process entrypoint:** export `create*App(...)` returning `{ state, view, keys }` so tests drive the exact same UI via `createTestApp` without touching the terminal.
- **Use exact `Key` type:** type keyboard handlers with `key: Key` imported from `"tui"`; narrower inline structural types trigger `scriptc` `SC6001` divergence warnings.
- **`ScrollArea.Viewport` custom rendering:** read geometry and scroll position from the callback `part` (`part.rect` and `part.api.offset()`), not the outer rect.
- **Binary-safe entrypoint guard:** gate `runApp` with an environment variable (e.g. `process.env.GIT_SETUP_TEST !== "1"`) rather than comparing `process.argv[1]` to `import.meta.url`, which differs in compiled native executables.
- **Binary-safe asset lookup:** resolve runtime files (such as `runtime/commands.tsv`) across `process.cwd()`, `dirname(process.execPath)`, and `import.meta.url` so binaries run from any working directory.
- **Clean process shutdown:** always terminate after `runApp` with:
  ```ts
  const code = await app.done()
  process.exit(code)
  ```
  This guarantees immediate exit after terminal restore while `agentServer` sockets are active.
- **Agent-first contract (`tui/agent`):**
  - Register `agent: agentServer({ name, allow })` on every `runApp` with an explicit `allow` callback (`allow` is required by `AgentServerOptions`).
  - Give every interactive component a stable `id` and human-readable `label`.
  - Mark credentials, tokens, and passphrases with `agent: "secret"`.

## Completion Criteria

Before committing any migrated screen or module, every check below must pass:

1. **Headless & agent tests pass:** `npm test` verifies screen rendering, keyboard/shortcut flows, quit handling, and `createAgent(app)` (`snapshot()` + `act(...)`) for every screen.
2. **100% static `scriptc` coverage:** `npx scriptc coverage <entry>.ts` reports 100% static compilation and zero `differs from Node` warnings in project files.
3. **Native build & PTY exit verified:** `npm run build` produces the native executable in `bin/`, and launching it in a PTY renders cleanly and exits with code `0` on `q`/`Esc` and `130` on `Ctrl+C`.
4. **CLI compatibility preserved:** if shared root/runtime entry points were modified, existing Bash tests (`tests/git-setup.sh`) still pass.
