/**
 * The JSON-stream invocation used for automation runs, matching the chat
 * transcript flags so `chat-transcript.cjs` can turn stdout into steps
 * (thinking, tool calls, outputs, answer) instead of one opaque blob.
 *
 * Kept beside the parser and copied with the remote runtime bundle; the target
 * runs the same shape as the desktop.
 */
function streamInvocation(harness, instructions, prompt, model = '') {
  const preface = `${String(instructions || '').trim()}\n\n---\n\n${String(prompt || '')}`
  const chosen = String(model || '').trim()
  switch (harness) {
    case 'claude': {
      const argv = ['-p', '--append-system-prompt', String(instructions || ''), '--output-format', 'stream-json', '--verbose']
      if (chosen) argv.push('--model', chosen)
      return { cmd: 'claude', argv, stdin: String(prompt || ''), system: true }
    }
    case 'pi': {
      const argv = ['-p', '--append-system-prompt', String(instructions || ''), '--mode', 'json']
      if (chosen) argv.push('--model', chosen)
      return { cmd: 'pi', argv, stdin: String(prompt || ''), system: true }
    }
    case 'opencode': {
      const argv = ['run', '--format', 'json', '--thinking']
      if (chosen) argv.push('-m', chosen)
      argv.push(preface)
      return { cmd: 'opencode', argv, stdin: '', system: false }
    }
    case 'codex': {
      const argv = ['exec', '-', '--skip-git-repo-check', '--json']
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'codex', argv, stdin: preface, system: false }
    }
    case 'gemini': {
      const argv = ['-p', preface, '--output-format', 'stream-json']
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'gemini', argv, stdin: '', system: false }
    }
    case 'ollama': {
      const argv = ['run', chosen || 'llama3.2', preface]
      return { cmd: 'ollama', argv, stdin: '', system: false }
    }
    default:
      throw new Error(`The harness "${harness}" has no known invocation.`)
  }
}

module.exports = { streamInvocation }
