/**
 * Shared Ask rail UI (ENTITY-148).
 *
 * Connector Ask and Automation Ask render the same frame, speaker band, context
 * chips, chat-style message bubbles and composer foot. The automation answer
 * stays a reviewable patch: Apply updates the local prompt draft only.
 */
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const ROOT = path.join(__dirname, '..', '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

test('connector and automation Ask rails share the frame, speaker, facts, message and composer components', () => {
  const connector = read('src', 'connectors', 'ask', 'AskRail.vue')
  const automation = read('src', 'components', 'automation', 'AutomationAskRail.vue')
  const frame = read('src', 'components', 'ask', 'AskRailFrame.vue')
  const who = read('src', 'components', 'ask', 'AskWho.vue')
  const message = read('src', 'components', 'ask', 'AskMessage.vue')
  const note = read('src', 'components', 'ask', 'AskNote.vue')
  const facts = read('src', 'components', 'ask', 'AskFacts.vue')

  for (const [name, source] of [['connector', connector], ['automation', automation]]) {
    assert.match(source, /AskRailFrame/, `${name} uses the shared frame`)
    assert.match(source, /AskWho/, `${name} uses the shared speaker band`)
    assert.match(source, /AskFacts/, `${name} uses the shared facts chips`)
    assert.match(source, /AskMessage/, `${name} uses the shared message bubble`)
    assert.match(source, /AskNote/, `${name} uses the shared notice`)
    assert.match(source, /RailFoot/, `${name} uses the shared composer foot`)
  }

  assert.match(frame, /id="ask-rail"/, 'the frame owns the rail id')
  assert.match(frame, /class="ar-head"/, 'the frame owns the head')
  assert.match(frame, /class="ar-body"/, 'the frame owns the scrolling body')
  assert.match(frame, /class="ar-resize"/, 'the frame owns the resize edge')
  assert.match(frame, /class="ar-x"/, 'the frame owns the close control')
  assert.match(frame, /role="separator"/, 'resize is a focusable separator')
  assert.match(frame, /useDialogDismiss/, 'Escape closes through the one stack')
  assert.match(frame, /matchesShortcut\('ask-rail'/, 'the shortcut is read from the catalog')
  assert.match(frame, /pointercancel/, 'pointer cancellation cleans up')
  assert.match(frame, /scrollToEnd/, 'the frame follows the newest turn')

  assert.match(who, /PickMenu/, 'the speaker row supports the picker')
  assert.match(who, /EntityMark/, 'one speaker wears the entity mark')
  assert.match(message, /EntityMark/, 'answer bubbles wear the entity mark')
  assert.match(message, /MessageBody/, 'answers use the chat markdown reader')
  assert.match(note, /class="ar-note"/, 'notices use the shared rail notice')
  assert.match(facts, /class="ar-facts"/, 'facts use the shared chip strip')

  assert.doesNotMatch(connector, /class="ar-resize"|role="separator"/, 'the connector rail has no second resize edge')
  assert.doesNotMatch(connector, /useDialogDismiss|function onKey\(/, 'the connector rail has no second key/Esc wiring')
  assert.doesNotMatch(automation, /class="ar-resize"|role="separator"/, 'the automation rail has no second resize edge')
  assert.doesNotMatch(automation, /useDialogDismiss|function onKey\(|addEventListener\('keydown'/, 'the automation rail has no second key/Esc wiring')
  assert.doesNotMatch(automation, /amr-/, 'the old automation-only markup is gone')
})

test('the automation rail keeps patch review honest and uses the shared composer', () => {
  const automation = read('src', 'components', 'automation', 'AutomationAskRail.vue')
  const styles = read('src', 'styles', 'automations.css')
  const askStyles = read('src', 'styles', 'ask-connector-rail.css')

  assert.match(automation, /Reads this record, nothing else/, 'the automation hint stays')
  assert.match(automation, /chat\.enhance/, 'ask still proposes a prompt rewrite')
  assert.match(automation, /promptDiff/, 'the answer is still a reviewable diff')
  assert.match(automation, /Apply to prompt/, 'Apply is explicit')
  assert.match(automation, /emit\('update:promptDraft', answer\.proposed\)/, 'Apply only changes the local draft')
  assert.doesNotMatch(automation, /saveAutomation|updateAutomation|automations\.update/, 'Apply never saves the record')
  assert.match(automation, /:disabled="busy \|\| locked \|\| !answer\.diff\.changed \|\| answer\.applied"/, 'applied/locked patches cannot be applied')
  assert.match(automation, /:can-pick="false"|:can-pick="answerers/, 'automation shows the fixed entity fact, not a dead picker')
  assert.match(automation, /:disabled="composerDisabled"/, 'locked/empty prompts disable the composer with a reason')
  assert.match(automation, /:references="false"/, 'automation ask does not offer syntax its backend cannot resolve')
  assert.match(automation, /Write a prompt first/, 'empty prompt names the reason')

  assert.doesNotMatch(styles, /\.amr-|\.automation-rail/, 'automation-specific Ask CSS is retired')
  assert.match(askStyles, /\.ask-rail \.ar-body \.msg\[data-who='me'\]/, 'user bubbles use the chat grammar')
  assert.match(askStyles, /\.ask-rail \.ar-body \.msg \{[\s\S]{0,500}border-radius: var\(--r\)/, 'agent bubbles use the chat bubble shape')
  assert.match(askStyles, /\.ask-rail \.ask-msg-avatar/, 'agent bubbles wear the entity mark')
  assert.match(askStyles, /\.ask-patch-line\.is-add/, 'patch additions are styled')
  assert.match(askStyles, /\.ask-patch-line\.is-del/, 'patch deletions are styled')
  assert.match(askStyles, /\.ask-answer-actions/, 'patch actions share one row')
})
