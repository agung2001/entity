/**
 * Workspace automation assignment display and per-member filter (ENTITY-144).
 *
 * The list row and record hero used to say `2 assigned`, and the Workspace filter
 * only offered `Assigned to me / others / unassigned`. This pins the shared
 * identity helper and the surface contract that replaced those aggregates with
 * names and individual member filters.
 */
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../src/lib/assignees.js')

const AVERY = { name: 'Avery', email: 'AVERY@example.test' }
const BLAKE = { name: 'Blake', email: 'blake@example.test' }
const CASEY = { name: 'Casey' }

test('assignee names fall back to email, dedupe by email, and keep one identity rule', async () => {
  const mod = await load()
  const row = {
    assignees: [
      AVERY,
      { name: 'Avery duplicate', email: 'avery@example.test' },
      BLAKE,
      CASEY,
      { name: '', email: '' },
    ],
  }
  assert.deepEqual(mod.assigneeNames(row), ['Avery', 'Blake', 'Casey'])
  assert.deepEqual(mod.assigneeKeys(row), ['avery@example.test', 'blake@example.test', 'casey'])
  assert.equal(mod.assigneeKey({ name: 'Avery' }), 'avery')
  assert.equal(mod.assigneeLabel({ name: '', email: 'avery@example.test' }), 'avery@example.test')
  assert.equal(mod.isAssignedTo(row, { email: 'avery@example.test', name: 'Someone else' }), true)
  assert.equal(mod.isAssignedTo(row, { name: 'Casey' }), true)
  assert.equal(mod.isAssignedTo(row, { name: 'Nobody', email: 'nobody@example.test' }), false)
  assert.equal(mod.isAssignedTo({ assignees: [] }, AVERY), false)
})

test('the list and record show names, and the Workspace filter is per member with no assigned-others bucket', () => {
  const root = path.join(__dirname, '..', '..')
  const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')
  const list = read('src', 'views', 'AutomationsView.vue')
  const filters = read('src', 'composables', 'useAutomationsFilters.js')
  const view = read('src', 'views', 'AutomationView.vue')
  const row = read('src', 'components', 'automation', 'AutomationRow.vue')

  assert.match(list, /useAutomationsFilters/)
  assert.match(filters, /activeWorkspace/)
  assert.match(filters, /assignmentOptions/)
  assert.match(filters, /member:\$\{key\}/)
  assert.match(filters, /UNASSIGNED_FILTER/)
  assert.match(filters, /label: 'Unassigned'/)
  assert.match(filters, /keys: assignmentKeys/)
  assert.doesNotMatch(filters, /ASSIGNMENT_FACETS/)
  assert.doesNotMatch(filters, /Assigned to others/)
  assert.doesNotMatch(filters, /id: 'others'/)
  assert.doesNotMatch(filters, /workspace-others/)

  assert.match(row, /assigneeNames\(row\)\.join/)
  assert.match(row, /`Assigned to \$\{names\}`/)
  assert.doesNotMatch(row, /\$\{n\} assigned/)
  assert.doesNotMatch(row, /Assigned to you/)

  assert.match(view, /Assigned to \{\{ assigneeNames \}\}/)
  assert.doesNotMatch(view, /record\.assignees\.length \}\} assigned/)
})
