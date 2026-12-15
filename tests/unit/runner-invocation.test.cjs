/**
 * How an MCP runtime is folded into a harness argv. This is a one-line contract
 * with a real failure mode behind it: handing `withMcp` the whole spec instead
 * of its argv broke every chat turn, and no unit test noticed until an
 * end-to-end run.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

process.env.ENTITY_HOME = '/tmp/entity-invocation-test'

const { chatInvocation, invocation, externaliseBrief } = require('../../electron/runner-local.cjs')

const claudeMcp = {
  servers: ['youtrack'],
  argv: ['--mcp-config', '/tmp/mcp.json', '--strict-mcp-config'],
  env: {},
  notes: [],
}

test('claude appends the MCP flags after its own', () => {
  const spec = chatInvocation('claude', 'sys', 'prompt', 'sonnet', claudeMcp)
  assert.deepEqual(spec.argv.slice(-3), claudeMcp.argv)
  assert.equal(spec.argv[0], '-p')
  assert.equal(spec.argv.indexOf('--model') >= 0, true)
})

test('codex keeps its -c overrides before the positional prompt', () => {
  const spec = chatInvocation('codex', 'sys', 'prompt', '', { argv: ['-c', 'k=v'] })
  assert.deepEqual(spec.argv.slice(0, 3), ['exec', '-c', 'k=v'])
  assert.equal(spec.argv[3], '-')
})

test('no MCP runtime leaves the argv exactly as it was', () => {
  const spec = chatInvocation('claude', 'sys', 'prompt', '')
  assert.deepEqual(spec.argv, ['-p', '--append-system-prompt', 'sys', '--output-format', 'stream-json', '--verbose'])
  /* and the entity-run shape, which shares the helper */
  const run = invocation('pi', 'sys', 'prompt', '')
  assert.deepEqual(run.argv, ['-p', '--append-system-prompt', 'sys'])
})

test('an empty runtime is not a reason to return the spec instead of argv', () => {
  const empty = { servers: [], argv: [], env: {}, notes: [] }
  const spec = chatInvocation('claude', 'sys', 'prompt', '', empty)
  assert.equal(Array.isArray(spec.argv), true)
  assert.equal(spec.argv.includes('--mcp-config'), false)
})


test('a long pi brief is handed over as a file on Windows, not inline argv', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-brief-'))
  try {
    const brief = ('You are a coder.\\n').repeat(2000)
    const spec = chatInvocation('pi', brief, 'hello', '')
    spec.cmd = 'pi'
    const file = externaliseBrief(spec, { harness: 'pi', dir, platform: 'win32' })
    assert.ok(file, 'the brief was written to a file')
    assert.equal(spec.argv[spec.argv.indexOf('--append-system-prompt') + 1], file)
    assert.equal(fs.readFileSync(file, 'utf8'), brief)
    assert.ok(
      spec.argv.reduce((sum, arg) => sum + String(arg).length + 1, spec.cmd.length) < 1000,
      'the command line is short again',
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a short pi brief, another harness, or POSIX stays inline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-brief-'))
  try {
    const short = chatInvocation('pi', 'You are a designer.', 'hello', '')
    short.cmd = 'pi'
    assert.equal(externaliseBrief(short, { harness: 'pi', dir, platform: 'win32' }), '')
    assert.equal(short.argv[short.argv.indexOf('--append-system-prompt') + 1], 'You are a designer.')

    const long = 'x'.repeat(30_000)
    const posix = chatInvocation('pi', long, 'hello', '')
    posix.cmd = 'pi'
    assert.equal(externaliseBrief(posix, { harness: 'pi', dir, platform: 'linux' }), '')
    assert.equal(posix.argv[posix.argv.indexOf('--append-system-prompt') + 1], long)

    const claude = chatInvocation('claude', long, 'hello', '')
    claude.cmd = 'claude'
    assert.equal(externaliseBrief(claude, { harness: 'claude', dir, platform: 'win32' }), '')
    assert.equal(claude.argv[claude.argv.indexOf('--append-system-prompt') + 1], long)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
