import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import {
  defaultTheme,
  drawBox,
  type Frame,
  inset,
  type Key,
  Listbox,
  runApp,
  ScrollArea,
  split,
  text,
  truncate,
} from "tui"
import { agentServer } from "tui/agent"

export interface CommitSummary {
  hash: string
  subject: string
  ago: string
}

export interface RepoStatus {
  isRepo: boolean
  repo: string
  branch: string
  ahead: number
  behind: number
  path: string
  worktree: boolean
  staged: string[]
  modified: string[]
  untracked: string[]
  commits: CommitSummary[]
}

export interface QuickAction {
  key: string
  command: string
  label: string
  surfaces: string
}

const QUICK_ACTIONS: QuickAction[] = [
  { key: "1", command: "ac", label: "stage and commit", surfaces: "ac · git ac · make ac" },
  { key: "2", command: "p", label: "push changes", surfaces: "p  · git p  · make p" },
  { key: "3", command: "lg", label: "full history", surfaces: "lg · git lg · make lg" },
]

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trimEnd()
  } catch {
    return null
  }
}

function splitLines(output: string | null): string[] {
  if (!output) return []
  return output
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
}

function parseRepoName(remoteUrl: string): string {
  const match = remoteUrl.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)
  if (match) return match[1]
  return remoteUrl.replace(/\.git$/, "")
}

export function collectRepoStatus(cwd = process.cwd()): RepoStatus {
  const gitDirRaw = git(cwd, ["rev-parse", "--git-dir"])
  if (!gitDirRaw) {
    return {
      isRepo: false,
      repo: "",
      branch: "",
      ahead: 0,
      behind: 0,
      path: cwd,
      worktree: false,
      staged: [],
      modified: [],
      untracked: [],
      commits: [],
    }
  }

  const remoteName = process.env.GIT_REMOTE || "origin"
  const remoteUrl = git(cwd, ["remote", "get-url", remoteName]) ?? ""
  const repo = parseRepoName(remoteUrl)
  const branch = git(cwd, ["branch", "--show-current"]) ?? "(detached)"
  const ahead = Number.parseInt(git(cwd, ["rev-list", "--count", "@{u}..HEAD"]) ?? "0", 10) || 0
  const behind = Number.parseInt(git(cwd, ["rev-list", "--count", "HEAD..@{u}"]) ?? "0", 10) || 0

  const commonDirRaw = git(cwd, ["rev-parse", "--git-common-dir"]) ?? gitDirRaw
  let worktree = false
  try {
    worktree = realpathSync(resolve(cwd, gitDirRaw)) !== realpathSync(resolve(cwd, commonDirRaw))
  } catch {
    worktree = gitDirRaw !== commonDirRaw
  }

  const staged = splitLines(git(cwd, ["diff", "--cached", "--name-only"]))
  const modified = splitLines(git(cwd, ["diff", "--name-only"]))
  const untracked = splitLines(git(cwd, ["ls-files", "--others", "--exclude-standard"]))

  const logOut = git(cwd, [
    "--no-pager",
    "log",
    "--max-count=5",
    "--pretty=format:%h\t%s\t%ar",
  ])
  const commits: CommitSummary[] = []
  for (const line of splitLines(logOut)) {
    const parts = line.split("\t")
    if (parts.length >= 3) {
      commits.push({ hash: parts[0], subject: parts[1], ago: parts[2] })
    }
  }

  return {
    isRepo: true,
    repo,
    branch,
    ahead,
    behind,
    path: cwd,
    worktree,
    staged,
    modified,
    untracked,
    commits,
  }
}

export function createStatusApp(options: {
  initialStatus: RepoStatus
  refresh: () => RepoStatus
  onAction: (action: QuickAction) => void
  onQuit: () => void
}) {
  let status = options.initialStatus
  const state = {
    highlighted: QUICK_ACTIONS[0].command,
    selectedAction: null as string | null,
    notice: "↑/↓ o 1-3 quick actions · r refresh · q/Esc salir",
  }

  const actionItems = QUICK_ACTIONS.map((a) => ({
    value: a.command,
    label: ` ${a.key}  ${a.label.padEnd(18)}  ${a.surfaces}`,
  }))

  const byKey = new Map(QUICK_ACTIONS.map((a) => [a.key, a]))
  const byCommand = new Map(QUICK_ACTIONS.map((a) => [a.command, a]))

  function triggerAction(action: QuickAction) {
    state.highlighted = action.command
    state.selectedAction = action.command
    state.notice = `Demo: ejecutaría "${action.command}" (${action.label})`
    options.onAction(action)
  }

  function buildChangeLines(s: RepoStatus): { text: string; kind: "clean" | "staged" | "modified" | "untracked" | "header" }[] {
    if (!s.isRepo) {
      return [{ text: "⚠  not a git repository", kind: "modified" }]
    }
    const total = s.staged.length + s.modified.length + s.untracked.length
    if (total === 0) {
      return [{ text: "✓ nothing to commit — working tree clean", kind: "clean" }]
    }
    const rows: { text: string; kind: "clean" | "staged" | "modified" | "untracked" | "header" }[] = []
    if (s.staged.length > 0) {
      rows.push({ text: `staged: ${s.staged.length} file(s)`, kind: "staged" })
      for (const f of s.staged) rows.push({ text: `  + ${f}`, kind: "staged" })
    }
    if (s.modified.length > 0) {
      rows.push({ text: `modified: ${s.modified.length} file(s)`, kind: "modified" })
      for (const f of s.modified) rows.push({ text: `  ~ ${f}`, kind: "modified" })
    }
    if (s.untracked.length > 0) {
      rows.push({ text: `untracked: ${s.untracked.length} file(s)`, kind: "untracked" })
      for (const f of s.untracked) rows.push({ text: `  ? ${f}`, kind: "untracked" })
    }
    return rows
  }

  function view(frame: Frame) {
    const cyan = frame.styles.style({ fg: 6, bold: true })
    const cyanBorder = frame.styles.style({ fg: 6 })
    const green = frame.styles.style({ fg: 2 })
    const greenBold = frame.styles.style({ fg: 2, bold: true })
    const yellow = frame.styles.style({ fg: 3 })
    const yellowBold = frame.styles.style({ fg: 3, bold: true })
    const red = frame.styles.style({ fg: 1, bold: true })
    const white = frame.styles.style({ fg: 15, bold: true })
    const muted = frame.styles.style(frame.theme.muted)

    const inner = inset(frame.rect, [1, 2])
    const maxW = Math.min(inner.columns, 84)
    const container = { ...inner, columns: maxW }

    const [overviewArea, changesArea, commitsArea, actionsArea, footerArea] = split(
      container,
      "rows",
      [6, -1, 7, 5, 1],
      1,
    )

    // 1. Overview card
    const overviewBox = drawBox(frame.cells, overviewArea, {
      border: "rounded",
      style: cyanBorder,
      title: "📊 git-status · repository overview",
      titleStyle: cyan,
    })

    if (!status.isRepo) {
      text(frame, overviewBox.x + 1, overviewBox.y + 1, "⚠  not a git repository", yellowBold, overviewBox)
    } else {
      const lx = overviewBox.x + 1
      const vx = overviewBox.x + 12
      const valClip = { ...overviewBox, x: vx, columns: Math.max(10, overviewBox.columns - 12) }

      text(frame, lx, overviewBox.y, "repo:", muted, overviewBox)
      text(frame, vx, overviewBox.y, truncate(status.repo || "(no remote)", valClip.columns), white, valClip)

      text(frame, lx, overviewBox.y + 1, "branch:", muted, overviewBox)
      let branchEnd = text(frame, vx, overviewBox.y + 1, status.branch, greenBold, valClip)
      if (status.ahead > 0 && status.behind > 0) {
        branchEnd = text(frame, branchEnd + 2, overviewBox.y + 1, `⇕ ↑${status.ahead} ↓${status.behind}`, yellowBold, valClip)
      } else if (status.ahead > 0) {
        branchEnd = text(frame, branchEnd + 2, overviewBox.y + 1, `↑ ${status.ahead} ahead`, yellowBold, valClip)
      } else if (status.behind > 0) {
        branchEnd = text(frame, branchEnd + 2, overviewBox.y + 1, `↓ ${status.behind} behind`, red, valClip)
      }
      void branchEnd

      text(frame, lx, overviewBox.y + 2, "path:", muted, overviewBox)
      text(frame, vx, overviewBox.y + 2, truncate(status.path, valClip.columns), frame.styles.style({ fg: 7 }), valClip)

      text(frame, lx, overviewBox.y + 3, "worktree:", muted, overviewBox)
      text(
        frame,
        vx,
        overviewBox.y + 3,
        status.worktree ? "yes" : "no",
        status.worktree ? cyan : muted,
        valClip,
      )
    }

    // 2. Working tree changes (scrollable)
    const totalChanges = status.staged.length + status.modified.length + status.untracked.length
    const changesTitle = status.isRepo
      ? totalChanges === 0
        ? "✓ Working tree clean"
        : `Working tree (${totalChanges} file${totalChanges === 1 ? "" : "s"})`
      : "Working tree"

    const changesBox = drawBox(frame.cells, changesArea, {
      border: "rounded",
      style: frame.styles.style(frame.theme.border),
      title: changesTitle,
      titleStyle: totalChanges === 0 && status.isRepo ? greenBold : yellowBold,
    })

    const changeRows = buildChangeLines(status)
    const changeRect = inset(changesBox, [0, 1])

    // 4. Quick Actions (drawn before ScrollArea so arrows navigate actions by default; Tab focuses Changes)
    const actionsBox = drawBox(frame.cells, actionsArea, {
      border: "rounded",
      style: frame.styles.style(frame.theme.border),
      title: "📋 Quick Actions",
      titleStyle: yellowBold,
    })
    const actionsInner = inset(actionsBox, [0, 1])
    Listbox.Root(
      frame,
      {
        id: "quick-actions",
        label: "Quick Actions",
        items: actionItems,
        highlighted: state.highlighted,
        onHighlight: (value) => {
          state.highlighted = value
        },
        onValueChange: (value) => {
          const act = byCommand.get(value)
          if (act) triggerAction(act)
        },
      },
      (root) => Listbox.Content(root, actionsInner),
    )

    ScrollArea.Root(
      frame,
      {
        id: "changes",
        label: "Working tree changes",
        lines: changeRows.map((r) => r.text),
      },
      (area) =>
        ScrollArea.Viewport(area, changeRect, (part) => {
          const vp = part.rect
          const offset = part.api.offset()
          for (let i = 0; i < vp.rows; i++) {
            const row = changeRows[offset + i]
            if (!row) break
            const style =
              row.kind === "clean" || row.kind === "staged"
                ? green
                : row.kind === "modified"
                  ? yellow
                  : muted
            text(frame, vp.x, vp.y + i, truncate(row.text, vp.columns), style, vp)
          }
        }),
    )

    // 3. Recent commits
    const commitsBox = drawBox(frame.cells, commitsArea, {
      border: "rounded",
      style: frame.styles.style(frame.theme.border),
      title: "Recent commits",
      titleStyle: muted,
    })
    const commitInner = inset(commitsBox, [0, 1])
    if (status.commits.length === 0) {
      text(frame, commitInner.x, commitInner.y, "No commits to display.", muted, commitInner)
    } else {
      const agoWidth = 14
      const hashWidth = 9
      const subjectWidth = Math.max(12, commitInner.columns - hashWidth - agoWidth - 2)
      status.commits.slice(0, commitInner.rows).forEach((c, i) => {
        const y = commitInner.y + i
        text(frame, commitInner.x, y, c.hash, green, commitInner)
        text(frame, commitInner.x + hashWidth, y, truncate(c.subject, subjectWidth), undefined, commitInner)
        text(
          frame,
          commitInner.x + hashWidth + subjectWidth + 2,
          y,
          truncate(c.ago, agoWidth),
          muted,
          commitInner,
        )
      })
    }

    // 5. Footer
    const footerStyle = state.selectedAction ? greenBold : muted
    text(frame, footerArea.x, footerArea.y, truncate(state.notice, footerArea.columns), footerStyle, footerArea)
  }

  function keys(key: Key) {
    if (key.name === "escape") {
      options.onQuit()
      return true
    }
    if (key.name !== "char") return false
    const lower = key.text.toLowerCase()

    if (lower === "q") {
      options.onQuit()
      return true
    }
    if (lower === "r") {
      status = options.refresh()
      state.selectedAction = null
      state.notice = "✓ refreshed repository status"
      return true
    }
    if (lower === "j" || lower === "k") {
      const idx = QUICK_ACTIONS.findIndex((a) => a.command === state.highlighted)
      const next = (idx + (lower === "j" ? 1 : -1) + QUICK_ACTIONS.length) % QUICK_ACTIONS.length
      state.highlighted = QUICK_ACTIONS[next].command
      return true
    }

    const quick = byKey.get(lower)
    if (quick) {
      triggerAction(quick)
      return true
    }
    return false
  }

  return { state, view, keys, getStatus: () => status }
}

if (process.env.GIT_S_TEST !== "1") {
  const cwd = process.cwd()
  let app: ReturnType<typeof runApp>

  const ui = createStatusApp({
    initialStatus: collectRepoStatus(cwd),
    refresh: () => collectRepoStatus(cwd),
    onAction: () => app.redraw(),
    onQuit: () => app.stop(),
  })

  app = runApp({
    view: ui.view,
    keys: ui.keys,
    mouse: true,
    theme: {
      ...defaultTheme,
      primary: { fg: 6, bold: true },
      highlight: { fg: 0, bg: 6, bold: true },
      success: { fg: 2, bold: true },
    },
    agent: agentServer({ name: "git-s", allow: () => true }),
  })

  const code = await app.done()
  process.exit(code)
}
