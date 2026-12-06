import assert from "node:assert/strict"
import test from "node:test"
import { createTestApp } from "tui"
import { createAgent } from "tui/agent"
import { createMenuApp, loadMenuEntries } from "./menu.ts"

test("loads menu entries from runtime/commands.tsv", () => {
  const entries = loadMenuEntries()
  assert.deepEqual(
    entries.map((e) => e.command),
    ["verify", "setup", "test", "clean", "help", "quit"],
  )
})

test("renders banner, navigates with keys, and supports shortcuts", () => {
  const entries = loadMenuEntries()
  let quitCalled = false
  const menu = createMenuApp({
    entries,
    ghUser: "ravn-ruby-path",
    inDocker: false,
    onSelect: () => {},
    onQuit: () => {
      quitCalled = true
    },
  })

  const app = createTestApp({ columns: 70, rows: 30, view: menu.view, keys: menu.keys })

  const initialScreen = app.screen().join("\n")
  assert.match(initialScreen, /Git \+ GitHub \+ GPG Configuration for Arch Linux/)
  assert.match(initialScreen, /Verify current configuration/)

  // Move down to "setup" and press Enter
  app.press("down")
  app.press("enter")
  assert.equal(menu.state.selected, "setup")
  assert.match(app.screen().join("\n"), /\.\/git-setup setup/)

  // Press shortcut 'q' to quit
  app.press("q")
  assert.equal(quitCalled, true)
})

test("agent can inspect and drive the menu via tui/agent", () => {
  const entries = loadMenuEntries()
  const menu = createMenuApp({
    entries,
    ghUser: "ravn-ruby-path",
    inDocker: false,
    onSelect: () => {},
    onQuit: () => {},
  })

  const app = createTestApp({ columns: 70, rows: 30, view: menu.view, keys: menu.keys })
  const agent = createAgent(app)

  const snap = agent.snapshot()
  const menuComponent = snap.components.find((c) => c.label === "Choose an action")
  assert.ok(menuComponent, "menu component should be visible to agent")

  const result = agent.act({
    steps: [{ ref: "main-menu", action: "select", args: ["verify"] }],
  })
  assert.equal(result.ok, true)
  assert.equal(menu.state.selected, "verify")
})
