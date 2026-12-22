/**
 * Automations list + Calendar sidebar resize and tab order (ENTITY-145).
 *
 * Both pages share one `--auto-rail-w` width (persisted in one localStorage key),
 * paint the same separator contract as the app rail, and the scope tabs read
 * Local then Workspace.
 */
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const ROOT = path.join(__dirname, '..', '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

test('the shared sidebar width has the app rail bounds and one storage key', async () => {
  const mod = await import('../../src/composables/useAutomationsRail.js')
  assert.equal(mod.AUTO_RAIL_DEFAULT, 236)
  assert.equal(mod.AUTO_RAIL_MIN, 190)
  assert.equal(mod.AUTO_RAIL_MAX, 360)
  assert.equal(mod.AUTO_RAIL_STORAGE_KEY, 'entity.automations.rail.width')
})

test('list and calendar share one resizable rail and list tabs are Local then Workspace', () => {
  const list = read('src', 'views', 'AutomationsView.vue')
  const calendar = read('src', 'views', 'AutomationsCalendarView.vue')
  const grid = read('src', 'components', 'automation', 'AutomationsCalendar.vue')
  const styles = read('src', 'styles', 'automations-views.css')

  for (const [name, source] of [['list', list], ['calendar', grid]]) {
    assert.match(source, /role="separator"/, `${name}: separator is a role`)
    assert.match(source, /aria-orientation="vertical"/, `${name}: vertical orientation`)
    assert.match(source, /@pointerdown="startResize"/, `${name}: pointer drag`)
    assert.match(source, /@keydown="nudgeResize"/, `${name}: keyboard resize`)
    assert.match(source, /@dblclick="resetWidth"/, `${name}: double-click reset`)
    assert.match(source, /:aria-valuemin="AUTO_RAIL_MIN"/, `${name}: min bound`)
    assert.match(source, /:aria-valuemax="AUTO_RAIL_MAX"/, `${name}: max bound`)
    assert.match(source, /:aria-valuenow="railWidth"/, `${name}: current width announced`)
  }
  assert.match(list, /useAutomationsRail/, 'list uses the shared width')
  assert.match(calendar, /useAutomationsRail/, 'calendar view owns the page root width token')
  assert.match(grid, /useAutomationsRail/, 'calendar grid reuses the same width state')
  assert.match(list, /:style="railStyle"/, 'list root carries --auto-rail-w')
  assert.match(calendar, /:style="railStyle"/, 'calendar root carries --auto-rail-w for the skeleton too')
  assert.match(list, /class="arail-shell"/)
  assert.match(grid, /class="calbody"/)
  assert.match(grid, /class="auto-rail-resize"/)

  /* Local is the first tab, Workspace the second. */
  const tabs = list.slice(list.indexOf('role="tablist"'), list.indexOf('</div>', list.indexOf('role="tablist"')))
  assert.ok(tabs.indexOf('setScopeTab(\'local\')') >= 0, 'Local tab exists')
  assert.ok(tabs.indexOf('setScopeTab(\'workspace\')') >= 0, 'Workspace tab exists')
  assert.ok(tabs.indexOf('setScopeTab(\'local\')') < tabs.indexOf('setScopeTab(\'workspace\')'), 'Local comes before Workspace')

  assert.match(styles, /--auto-rail-w:\s*236px/, 'page root declares the default width')
  assert.match(styles, /grid-template-columns:\s*var\(--auto-rail-w,\s*236px\) minmax\(0, 1fr\)/, 'both grids read the shared width')
  assert.match(styles, /\.auto-rail-resize\s*\{[\s\S]{0,260}cursor:\s*col-resize/, 'the separator is draggable')
  assert.match(styles, /\.arail,\s*\.calrail|\.calrail\s*\{[\s\S]{0,240}padding:\s*12px/, 'rails share the 12px inset')
  assert.match(styles, /\.arail\s*\{[\s\S]{0,360}padding:\s*12px/, 'list rail uses the same 12px inset')
  assert.match(styles, /@media \(max-width: 1180px\)[\s\S]{0,300}\.calbody > \.auto-rail-resize\s*\{[\s\S]{0,40}display:\s*none/, 'calendar handle hides when the rail folds')
  assert.match(styles, /@media \(max-width: 1023px\)[\s\S]{0,420}\.arail-shell \.auto-rail-resize\s*\{[\s\S]{0,40}display:\s*none/, 'list handle hides when the rail folds')
})
