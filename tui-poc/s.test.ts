process.env.GIT_S_TEST = "1"

import assert from "node:assert/strict"
import test from "node:test"
import { createTestApp } from "tui"
import { createAgent } from "tui/agent"
import { collectRepoStatus, createStatusApp, type RepoStatus } from "./s.ts"

const sampleStatus: RepoStatus = {
  isRepo: true,
  repo: "robert-flo/pj-domina-rf-git-setup",
  branch: "feat/tui-menu-poc",
  ahead: 1,
  behind: 0,
  path: "/z-home-repos/repos/pj-domina-rf-git-setup/feat/tui-menu-poc/tui-poc",
  worktree: true,
  staged: [],
  modified: [],
  untracked: [".gitignore", "menu.test.ts", "menu.ts", "package-lock.json", "package.json"],
  commits: [
    { hash: "7021e24", subject: "test: fix the run_dispatch signature comment", ago: "6 weeks ago" },
    { hash: "2787e40", subject: "ci: dispatch-package.yml, disparo del empaquetado", ago: "6 weeks ago" },
    { hash: "e640f68", subject: "feat: Add ds workflow command", ago: "6 weeks ago" },
    { hash: "9c509bd", subject: "docs: Update repository links", ago: "7 weeks ago" },
    { hash: "b1a96c0", subject: "fix(config): use gh credential helper for HTTPS", ago: "7 weeks ago" },
  ],
}

test("collectRepoStatus reads real git metadata from current worktree", () => {
  const real = collectRepoStatus(process.cwd())
  assert.equal(real.isRepo, true)
  assert.ok(real.branch.length > 0)
  assert.equal(real.worktree, true)
  assert.ok(real.commits.length > 0)
})

test("renders overview, working tree, commits, and interactive quick actions", () => {
  let quit = false
  const ui = createStatusApp({
    initialStatus: sampleStatus,
    refresh: () => sampleStatus,
    onAction: () => {},
    onQuit: () => {
      quit = true
    },
  })

  const app = createTestApp({ columns: 88, rows: 32, view: ui.view, keys: ui.keys })
  const screen = app.screen().join("\n")

  assert.match(screen, /robert-flo\/pj-domina-rf-git-setup/)
  assert.match(screen, /feat\/tui-menu-poc/)
  assert.match(screen, /↑ 1 ahead/)
  assert.match(screen, /untracked: 5 file\(s\)/)
  assert.match(screen, /7021e24/)
  assert.match(screen, /stage and commit/)

  // Trigger Quick Action #2 ("p" -> push changes) via shortcut
  app.press("2")
  assert.equal(ui.state.selectedAction, "p")
  assert.match(app.screen().join("\n"), /Demo: ejecutaría "p"/)

  // Quit with 'q'
  app.press("q")
  assert.equal(quit, true)
})

test("agent can inspect and trigger quick actions via tui/agent", () => {
  const ui = createStatusApp({
    initialStatus: sampleStatus,
    refresh: () => sampleStatus,
    onAction: () => {},
    onQuit: () => {},
  })

  const app = createTestApp({ columns: 88, rows: 32, view: ui.view, keys: ui.keys })
  const agent = createAgent(app)

  const snap = agent.snapshot()
  const quick = snap.components.find((c) => c.ref === "quick-actions")
  assert.ok(quick, "quick-actions listbox should be exposed to agents")

  const res = agent.act({
    steps: [{ ref: "quick-actions", action: "select", args: ["lg"] }],
  })
  assert.equal(res.ok, true)
  assert.equal(ui.state.selectedAction, "lg")
})
