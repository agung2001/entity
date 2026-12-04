/**
 * Which fences are diagrams.
 *
 * The complaint this answers: a turn writes a Mermaid diagram into a Markdown
 * artifact and the page shows the fence as code. The language tag answers almost
 * every case; the opening line answers the rest, because a model does not always
 * tag the fence. Both rules have to stay narrow — a `js` block that opens with
 * `graph TD` is a string in a test, not a diagram — so the boundary is pinned
 * here rather than discovered in a document.
 */
const assert = require('node:assert/strict')
const test = require('node:test')

const load = () => import('../../src/lib/mermaid.js')

test('a tagged fence is a diagram', async () => {
  const { isMermaid } = await load()
  assert.equal(isMermaid('mermaid', 'graph TD\n  A --> B'), true)
  assert.equal(isMermaid('mmd', 'flowchart LR'), true)
  /* `language` comes off a class name, and a class name has no case rules */
  assert.equal(isMermaid(' Mermaid ', ''), true)
})

test('another language is never a diagram, whatever it opens with', async () => {
  const { isMermaid } = await load()
  assert.equal(isMermaid('js', 'graph TD\n  A --> B'), false)
  assert.equal(isMermaid('python', 'sequenceDiagram'), false)
  assert.equal(isMermaid('text', 'flowchart LR'), false)
})

test('an untagged fence is a diagram when it declares one', async () => {
  const { isMermaid } = await load()
  assert.equal(isMermaid('', 'graph TD\n  A --> B'), true)
  assert.equal(isMermaid(null, 'flowchart-elk LR\n  A --> B'), true)
  assert.equal(isMermaid(undefined, 'sequenceDiagram\n  A->>B: hello'), true)
  assert.equal(isMermaid('', 'erDiagram\n  A ||--o{ B : has'), true)
  assert.equal(isMermaid('', 'stateDiagram-v2\n  [*] --> Idle'), true)
  /* A leading Mermaid comment is not the declaration */
  assert.equal(isMermaid('', '%% the flow\nsequenceDiagram\n  A->>B: hi'), true)
})

test('an untagged fence that only looks like one stays code', async () => {
  const { isMermaid } = await load()
  /* `graph` without a direction is a variable, not a diagram */
  assert.equal(isMermaid('', 'graph = buildGraph()'), false)
  assert.equal(isMermaid('', 'graph LR = load()'), false)
  assert.equal(isMermaid('', 'const graph = 1'), false)
  /* the declaration has to open the line, not appear in it */
  assert.equal(isMermaid('', 'prints graph TD'), false)
  /* ordinary code and prose */
  assert.equal(isMermaid('', 'select * from users'), false)
  assert.equal(isMermaid('', '<div class="row"></div>'), false)
  assert.equal(isMermaid('', ''), false)
  assert.equal(isMermaid('', '\n\n  \n'), false)
})
