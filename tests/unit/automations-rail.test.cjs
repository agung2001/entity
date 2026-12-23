/**
 * Automations uses the shell's second-tier rail for both list filters and the
 * calendar key, the same full-height column Chat, Entities and Artifacts use.
 */
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const ROOT = path.join(__dirname, '..', '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

test('automations list and calendar use the shell rail instead of page-local sticky rails', () => {
  const router = read('src', 'router.js')
  const railContext = read('src', 'components', 'RailContext.vue')
  const list = read('src', 'views', 'AutomationsView.vue')
  const calendarView = read('src', 'views', 'AutomationsCalendarView.vue')
  const calendar = read('src', 'components', 'automation', 'AutomationsCalendar.vue')
  const filterRail = read('src', 'components', 'automation', 'AutomationsFilterRail.vue')
  const calendarRail = read('src', 'components', 'automation', 'AutomationsCalendarRail.vue')
  const styles = read('src', 'styles', 'automations-views.css')

  assert.match(railContext, /import AutomationsFilterRail /)
  assert.match(railContext, /import AutomationsCalendarRail /)
  assert.match(railContext, /name === 'automations' \|\| name === 'automations-calendar'/)
  assert.match(railContext, /id: name,\s*\n\s*title: 'Automations'/)
  assert.match(railContext, /<AutomationsFilterRail \/>/)
  assert.match(railContext, /<AutomationsCalendarRail \/>/)
  assert.match(railContext, /v-else-if="section\.id === 'automations'"/)
  assert.match(railContext, /v-else-if="section\.id === 'automations-calendar'"/)

  assert.match(router, /name: 'automations',[\s\S]{0,180}meta: \{ crumb: 'automations', title: 'Automations · entity' \}/)
  assert.match(router, /name: 'automations-calendar',[\s\S]{0,180}meta: \{ crumb: 'automations', title: 'Calendar · entity' \}/)
  assert.match(router, /name: 'automation',[\s\S]{0,180}rail: false/)
  assert.doesNotMatch(router, /name: 'automations',[\s\S]{0,180}rail: false/)
  assert.doesNotMatch(router, /name: 'automations-calendar',[\s\S]{0,180}rail: false/)

  for (const [name, source] of [['list', list], ['calendar view', calendarView], ['calendar grid', calendar]]) {
    assert.doesNotMatch(source, /useAutomationsRail|railStyle|auto-rail-resize/, `${name}: no page-local rail shell`)
  }
  assert.doesNotMatch(list, /class="arail"|class="arail-shell"/)
  assert.match(list, /class="amain"/)
  assert.match(list, /useAutomationsFilters/)
  assert.doesNotMatch(list, /class="arail-body"/, 'filter markup lives in the rail component')

  assert.match(filterRail, /class="arail-body"/)
  assert.match(filterRail, /class="aviews"/)
  assert.match(filterRail, /type="checkbox"/)
  assert.match(filterRail, /facetGroups/)
  assert.match(calendarRail, /class="calrail-body"/)
  assert.match(calendarRail, /class="minimonth"/)
  assert.match(calendarRail, /class="calrow"/)
  assert.match(calendarRail, /class="calrail-rows"/)

  assert.doesNotMatch(styles, /--auto-rail-w|auto-rail-resize|\.arail-shell|\.calrail\s*\{/)
  assert.match(styles, /\.automations-index-grid\s*\{\s*display:\s*block;/)
  assert.match(styles, /\.calbody\s*\{[\s\S]{0,180}display:\s*flex;/)
  assert.match(styles, /\.calrail-body\s*\{/)
  assert.match(styles, /\.arail-body\s*\{[\s\S]{0,160}gap:\s*14px/)
})

test('list tabs stay Local then Workspace', () => {
  const list = read('src', 'views', 'AutomationsView.vue')
  const tabs = list.slice(list.indexOf('role="tablist"'), list.indexOf('</div>', list.indexOf('role="tablist"')))
  assert.ok(tabs.indexOf("setScopeTab('local')") >= 0, 'Local tab exists')
  assert.ok(tabs.indexOf("setScopeTab('workspace')") >= 0, 'Workspace tab exists')
  assert.ok(tabs.indexOf("setScopeTab('local')") < tabs.indexOf("setScopeTab('workspace')"), 'Local comes before Workspace')
})
