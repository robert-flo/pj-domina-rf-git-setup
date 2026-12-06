import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  defaultTheme,
  drawBox,
  type Frame,
  inset,
  type Key,
  Listbox,
  runApp,
  split,
  text,
  wrap,
} from "tui"
import { agentServer } from "tui/agent"

export interface MenuEntry {
  key: string
  command: string
  icon: string
  label: string
  description: string
}

export interface MenuState {
  highlighted: string
  selected: string | null
  status: string
}

const BANNER_ART = [
  "██████╗  █████╗ ██╗   ██╗███╗   ██╗",
  "██╔══██╗██╔══██╗██║   ██║████╗  ██║",
  "██████╔╝███████║██║   ██║██╔██╗ ██║",
  "██╔══██╗██╔══██║╚██╗ ██╔╝██║╚██╗██║",
  "██║  ██║██║  ██║ ╚████╔╝ ██║ ╚████║",
  "╚═╝  ╚═╝╚═╝  ╚═╝  ╚═══╝  ╚═╝  ╚═══╝",
]

function resolveCommandsTsv(): string {
  const candidates = [
    resolve(process.cwd(), "runtime/commands.tsv"),
    resolve(process.cwd(), "../runtime/commands.tsv"),
    resolve(dirname(process.execPath), "../../runtime/commands.tsv"),
    resolve(dirname(fileURLToPath(import.meta.url)), "../runtime/commands.tsv"),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]
}

export function loadMenuEntries(tsvPath = resolveCommandsTsv()): MenuEntry[] {
  const entries: MenuEntry[] = []
  let index = 1

  for (const rawLine of readFileSync(tsvPath, "utf8").split("\n")) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue

    const [command, , label, description, icon, menuFlag] = line.split("\t")
    if (menuFlag !== "1") continue

    const key = command === "help" ? "h" : String(index++)
    entries.push({ key, command, icon, label, description })
  }

  entries.push({
    key: "q",
    command: "quit",
    icon: "",
    label: "Exit",
    description: "Leave git-setup without running any command.",
  })

  return entries
}

export function detectGithubUser(): string {
  try {
    const login = execFileSync("gh", ["api", "user", "-q", ".login"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim()
    return login || "ravn-ruby-path"
  } catch {
    return "ravn-ruby-path"
  }
}

export function isRunningInDocker(): boolean {
  if (process.env.GIT_SETUP_DOCKER_TRIAL === "1") return true
  if (existsSync("/.dockerenv")) return true
  try {
    return /\/(docker|containerd)(\/|$)/.test(readFileSync("/proc/1/cgroup", "utf8"))
  } catch {
    return false
  }
}

export function createMenuApp(options: {
  entries: MenuEntry[]
  ghUser: string
  inDocker: boolean
  onSelect: (entry: MenuEntry) => void
  onQuit: () => void
}) {
  const { entries, ghUser, inDocker, onSelect, onQuit } = options
  const byCommand = new Map(entries.map((entry) => [entry.command, entry]))
  const byKey = new Map(entries.map((entry) => [entry.key, entry]))

  const state: MenuState = {
    highlighted: entries[0]?.command ?? "quit",
    selected: null,
    status: "↑/↓ o 1-4, h, q · Enter para ejecutar · Ctrl+C para salir",
  }

  const listItems = entries.map((entry) => ({
    value: entry.command,
    label: ` ${entry.key}  ${entry.icon}  ${entry.label}`,
  }))

  function activate(entry: MenuEntry) {
    state.highlighted = entry.command
    if (entry.command === "quit") {
      onQuit()
      return
    }
    state.selected = entry.command
    state.status = `Demo: ejecutaría "./git-setup ${entry.command}"`
    onSelect(entry)
  }

  function view(frame: Frame) {
    const cyan = frame.styles.style({ fg: 6 })
    const magenta = frame.styles.style({ fg: 5, bold: true })
    const yellow = frame.styles.style({ fg: 3 })
    const white = frame.styles.style({ fg: 15, bold: true })

    const inner = inset(frame.rect, [1, 2])
    const width = Math.min(inner.columns, 58)
    const bannerHeight = inDocker ? 12 : 11
    const menuHeight = entries.length + 2
    const [bannerArea, menuArea, infoArea, footerArea] = split(
      inner,
      "rows",
      [bannerHeight, menuHeight, 4, 1],
      1,
    )

    // 1. RAVN Banner
    const bannerBox = drawBox(frame.cells, { ...bannerArea, columns: width }, {
      border: "rounded",
      style: cyan,
    })
    BANNER_ART.forEach((line, i) => {
      text(frame, bannerBox.x + 2, bannerBox.y + i, line, cyan, bannerBox)
    })
    const metaY = bannerBox.y + BANNER_ART.length + 1
    text(frame, bannerBox.x + 2, metaY, "Git + GitHub + GPG Configuration for Arch Linux", white, bannerBox)
    text(frame, bannerBox.x + 2, metaY + 1, `by Roberto Flores @${ghUser}`, frame.theme.muted, bannerBox)
    if (inDocker) {
      text(frame, bannerBox.x + 2, metaY + 2, "󰡨 Running inside Docker", yellow, bannerBox)
    }

    // 2. Action Menu (Listbox)
    const menuBox = drawBox(
      frame.cells,
      { ...menuArea, columns: width },
      {
        border: "rounded",
        style: frame.styles.style(frame.theme.border),
        title: " Choose an action",
        titleStyle: magenta,
      },
    )
    const listRect = inset(menuBox, [0, 1])

    Listbox.Root(
      frame,
      {
        id: "main-menu",
        label: "Choose an action",
        items: listItems,
        highlighted: state.highlighted,
        onHighlight: (value) => {
          state.highlighted = value
        },
        onValueChange: (value) => {
          const entry = byCommand.get(value)
          if (entry) activate(entry)
        },
      },
      (root) => Listbox.Content(root, listRect),
    )

    // 3. Description of highlighted action
    const active = byCommand.get(state.highlighted)
    if (active && infoArea.rows >= 3) {
      const infoBox = drawBox(
        frame.cells,
        { ...infoArea, columns: width },
        {
          border: "rounded",
          style: frame.styles.style(frame.theme.muted),
          title: active.command,
        },
      )
      const lines = wrap(active.description, Math.max(10, infoBox.columns - 2))
      lines.slice(0, infoBox.rows).forEach((line, i) => {
        text(frame, infoBox.x + 1, infoBox.y + i, line, frame.theme.muted, infoBox)
      })
    }

    // 4. Footer / status bar
    const statusStyle = state.selected ? frame.theme.success : frame.theme.muted
    text(frame, footerArea.x, footerArea.y, state.status, statusStyle, footerArea)
  }

  function keys(key: Key) {
    if (key.name !== "char") return false
    const lower = key.text.toLowerCase()

    // Vim-style navigation
    if (lower === "j" || lower === "k") {
      const idx = entries.findIndex((e) => e.command === state.highlighted)
      const delta = lower === "j" ? 1 : -1
      const next = (idx + delta + entries.length) % entries.length
      state.highlighted = entries[next].command
      return true
    }

    // Direct shortcuts (1-4, h, q) matching the Bash version
    const match = byKey.get(lower)
    if (match) {
      activate(match)
      return true
    }
    return false
  }

  return { state, view, keys }
}

// Run when executed directly (`node menu.ts` or compiled binary), not when imported by tests.
if (process.env.GIT_SETUP_TEST !== "1") {
  const entries = loadMenuEntries()
  const ghUser = detectGithubUser()
  const inDocker = isRunningInDocker()

  let app: ReturnType<typeof runApp>
  const menu = createMenuApp({
    entries,
    ghUser,
    inDocker,
    onSelect: () => app.redraw(),
    onQuit: () => app.stop(),
  })

  app = runApp({
    view: menu.view,
    keys: menu.keys,
    mouse: true,
    theme: {
      ...defaultTheme,
      primary: { fg: 6, bold: true },
      highlight: { fg: 0, bg: 6, bold: true },
      success: { fg: 2, bold: true },
    },
    agent: agentServer({ name: "git-setup", allow: () => true }),
  })

  const code = await app.done()
  process.exit(code)
}
