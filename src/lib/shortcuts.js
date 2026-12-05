import { hasDesktopBridge } from '@/composables/localBridge'

/**
 * The one keyboard-shortcut catalog.
 *
 * Every shortcut the app advertises lives here: the guide in the top bar
 * renders this list, and the handlers match against it with `matchesShortcut`.
 * That is deliberate — a shortcut added to a component but not to this file is
 * invisible, and a combo written twice drifts the first time one side changes.
 *
 * `desktop` and `browser` are the two variants of the same action. The packaged
 * app can use the native-looking combos; a browser tab cannot, because Chrome
 * owns several Cmd/Ctrl+Shift combinations, so the browser variant uses
 * Option/Alt+Shift instead. Both are accepted at runtime.
 */
export const isMacPlatform =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')

export const isDesktopApp = () => hasDesktopBridge()

const MOD = isMacPlatform ? '⌘' : 'Ctrl'
const SHIFT = isMacPlatform ? '⇧' : 'Shift'
const ALT = isMacPlatform ? '⌥' : 'Alt'
/* Deliberately the physical Control key on every platform, because this combo is
   Control+` on a Mac too — the same key a terminal uses everywhere else. */
const CTRL = isMacPlatform ? '⌃' : 'Ctrl'

const DISPLAY = { mod: MOD, ctrl: CTRL, shift: SHIFT, alt: ALT, enter: '↵', esc: 'Esc', '?': '?' }

export const SHORTCUT_GROUPS = [
  {
    id: 'anywhere',
    label: 'Anywhere',
    items: [
      {
        id: 'guide',
        label: 'Keyboard shortcuts',
        desc: 'Open this guide from any screen.',
        desktop: ['?'],
        browser: ['?'],
      },
      {
        id: 'palette',
        label: 'Search and commands',
        desc: 'Jump to a page, workspace, conversation, entity, skill or machine.',
        desktop: ['mod', 'K'],
        browser: ['mod', 'K'],
      },
      {
        id: 'rail',
        label: 'Fold or unfold the rail',
        desc: 'Hide the second column when you need the width.',
        desktop: ['mod', 'B'],
        browser: ['mod', 'B'],
      },
      {
        id: 'new-thread',
        label: 'New conversation',
        desc: 'Open the new-thread dialog in the current workspace.',
        desktop: ['mod', 'N'],
        browser: ['alt', 'shift', 'N'],
      },
      {
        id: 'start-thread',
        label: 'Start the new thread',
        desc: 'In the New thread dialog: file it with the entity, machine, harness and model already picked.',
        desktop: ['mod', 'enter'],
        browser: ['mod', 'enter'],
      },
      {
        id: 'entity-chat',
        label: 'Chat with this entity',
        desc: 'On an entity page, open a conversation with that entity.',
        desktop: ['alt', 'shift', 'N'],
        browser: ['alt', 'shift', 'N'],
      },
      {
        id: 'inventory-search',
        label: 'Search the list',
        desc: 'Put the caret in the search field of this page’s list — the conversations rail, the skills roster, the tool list.',
        /* A modifier, not a bare `/`: a bare key fires wherever the caret is,
           and typing a URL into any field would land in the rail. */
        desktop: ['mod', '/'],
        browser: ['alt', '/'],
      },

      {
        id: 'theme',
        label: 'Switch light and dark',
        desc: 'Flip the theme without leaving the page.',
        desktop: ['mod', 'shift', 'L'],
        browser: ['alt', 'shift', 'L'],
      },
      {
        id: 'account-settings',
        label: 'Account settings',
        desc: 'Open the account settings page.',
        desktop: ['mod', ','],
        browser: ['alt', ','],
      },
      {
        id: 'escape',
        label: 'Close the top surface',
        desc: 'A menu, a dialog, a zoomed file or this guide.',
        desktop: ['esc'],
        browser: ['esc'],
      },
      {
        id: 'save',
        label: 'Save the open document',
        desc: 'Write the Markdown artifact you are editing back to disk.',
        desktop: ['mod', 'S'],
        browser: ['mod', 'S'],
      },
      {
        id: 'find',
        label: 'Find in the page',
        desc: 'Search everything on this screen — the Markdown artifact or the entity Instructions field included — and step through every match. Esc closes it.',
        desktop: ['mod', 'F'],
        browser: ['mod', 'F'],
      },
    ],
  },
  {
    id: 'chat',
    label: 'In a conversation',
    items: [
      {
        id: 'focus',
        label: 'Focus the composer',
        desc: 'Jump back into the message box from anywhere in the thread.',
        desktop: ['mod', 'shift', 'M'],
        browser: ['alt', 'shift', 'M'],
      },
      {
        id: 'thread-title',
        label: 'Rename the thread',
        desc: 'Put the caret in this conversation’s title; Enter keeps the name and Esc leaves it as it was.',
        /* `A` for the title, not `P`: in a browser tab `alt+shift+P` never
           reached the page. `annotate` carries the same pair on the artifact
           preview, which is a different route — the chat header and that
           preview are never mounted together, so one key cannot fire twice. */
        desktop: ['mod', 'shift', 'A'],
        browser: ['alt', 'shift', 'A'],
      },
      {
        id: 'voice',
        label: 'Voice mode',
        desc: 'Talk to the entity instead of typing; it listens, answers out loud and takes an interruption.',
        desktop: ['mod', 'shift', 'V'],
        browser: ['alt', 'shift', 'V'],
      },
      {
        id: 'send',
        label: 'Send the message',
        desc: 'Enter adds a line; this sends the turn.',
        desktop: ['mod', 'enter'],
        browser: ['mod', 'enter'],
      },
      {
        id: 'enhance-prompt',
        label: 'Enhance this prompt',
        desc: 'Rewrite the draft in the composer before it costs a turn. Nothing in the dialog sends it.',
        desktop: ['mod', 'shift', 'enter'],
        browser: ['alt', 'shift', 'enter'],
      },
      {
        id: 'run-delegation',
        /* One combo on both surfaces: the plan is the only thing on screen, and
           the chip has to read the same in the app and in a browser tab. */
        label: 'Run the delegation plan',
        desc: 'Start the held plan with the count and the words on screen. Refuses while a card is empty.',
        desktop: ['alt', 'shift', 'R'],
        browser: ['alt', 'shift', 'R'],
      },
      {
        id: 'terminal',
        label: 'Terminal',
        desc: 'Open a shell beside the conversation — on this machine, or on the thread’s host.',
        desktop: ['ctrl', '`'],
        browser: ['ctrl', '`'],
      },
      {
        id: 'timeline',
        label: 'Execution timeline',
        desc: 'See every step of the last turn on one clock.',
        /* `T` in a browser tab: the Option variant of `Shift+E` belongs to
           `thread-search`, and both variants are accepted at runtime, so two
           items may not share one. */
        desktop: ['mod', 'shift', 'E'],
        browser: ['alt', 'shift', 'T'],
      },
      {
        id: 'thread-search',
        label: 'Search this thread',
        desc: 'Put the caret in the thread search field and find a phrase in the transcript.',
        desktop: ['alt', 'shift', 'F'],
        browser: ['alt', 'shift', 'F'],
      },
      {
        id: 'metadata',
        label: 'Thread metadata',
        desc: 'Show the links and paths this conversation mentions.',
        /* `⌘/` and `⌥/` belong to `inventory-search` on this same page; both
           variants are accepted at runtime, so two items may not share one. */
        desktop: ['mod', 'shift', '/'],
        browser: ['alt', 'shift', '/'],
      },
      {
        id: 'pick-entity',
        label: 'Pick the entity',
        desc: 'In the New thread dialog: open the entity picker.',
        desktop: ['alt', 'shift', '1'],
        browser: ['alt', 'shift', '1'],
      },
      {
        id: 'pick-machine',
        label: 'Pick the machine',
        desc: 'In the New thread dialog: open the machine picker.',
        desktop: ['alt', 'shift', '2'],
        browser: ['alt', 'shift', '2'],
      },
      {
        id: 'pick-harness',
        label: 'Pick the harness',
        desc: 'In the New thread dialog: open the harness picker.',
        desktop: ['alt', 'shift', '3'],
        browser: ['alt', 'shift', '3'],
      },
      {
        id: 'pick-model',
        label: 'Pick the model',
        desc: 'In the New thread dialog: open the model suggestions, or close them.',
        desktop: ['alt', 'shift', '4'],
        browser: ['alt', 'shift', '4'],
      },
      {
        id: 'new-thread-tab',
        label: 'Switch Single and Team',
        desc: 'In the New thread dialog: flip between one entity and a team with a leader.',
        desktop: ['alt', 'shift', 'S'],
        browser: ['alt', 'shift', 'S'],
      },
      {
        id: 'pick-purpose',
        label: 'What the team does',
        desc: 'In the New thread dialog, on the Team tab: put the caret in the composer where / and @ work.',
        desktop: ['alt', 'shift', '5'],
        browser: ['alt', 'shift', '5'],
      },
      {
        id: 'add-member',
        label: 'Add a teammate',
        desc: 'In the New thread dialog, on the Team tab: add the next entity to the roster.',
        desktop: ['alt', 'shift', '6'],
        browser: ['alt', 'shift', '6'],
      },
      {
        id: 'prev-chat',
        label: 'Previous conversation',
        desc: 'Move to the previous conversation in the rail.',
        desktop: ['alt', 'shift', '['],
        browser: ['alt', 'shift', '['],
      },
      {
        id: 'next-chat',
        label: 'Next conversation',
        desc: 'Move to the next conversation in the rail.',
        desktop: ['alt', 'shift', ']'],
        browser: ['alt', 'shift', ']'],
      },
    ],
  },
  {
    id: 'goals',
    label: 'On the goals pages',
    items: [
      {
        id: 'goal-title',
        label: 'Focus the title',
        desc: 'On New goal: put the caret in the title field.',
        desktop: ['alt', 'shift', '1'],
        browser: ['alt', 'shift', '1'],
      },
      {
        id: 'goal-entity',
        label: 'Choose the planner',
        desc: 'On New goal: open the Planned by picker — whose harness and skills run the draft.',
        desktop: ['alt', 'shift', '2'],
        browser: ['alt', 'shift', '2'],
      },
      {
        id: 'goal-scope',
        label: 'Choose who works on it',
        desc: 'On New goal: focus the scope cards. Only these writes each pick into the sentence.',
        desktop: ['alt', 'shift', '3'],
        browser: ['alt', 'shift', '3'],
      },
      {
        id: 'goal-sentence',
        label: 'Focus the goal sentence',
        desc: 'On New goal: put the caret in the sentence composer, where / and @ work.',
        desktop: ['alt', 'shift', '4'],
        browser: ['alt', 'shift', '4'],
      },
      {
        id: 'goal-deadline',
        label: 'Pick the deadline',
        desc: 'On New goal: focus the date field. No date is ever pre-filled.',
        desktop: ['alt', 'shift', '5'],
        browser: ['alt', 'shift', '5'],
      },
      {
        id: 'goal-level',
        label: 'Choose how it reads',
        desc: 'On New goal: focus the three reading cards. Plain, Practitioner or Technical — it sets how the plan, the goal brief and every task brief are written.',
        desktop: ['alt', 'shift', '6'],
        browser: ['alt', 'shift', '6'],
      },
      {
        id: 'goal-privacy',
        label: 'Choose who can see it',
        desc: 'On New goal: focus the privacy cards; arrows move between them.',
        desktop: ['alt', 'shift', '7'],
        browser: ['alt', 'shift', '7'],
      },
      {
        id: 'goal-draft',
        label: 'Draft the tasks',
        desc: 'On New goal: draft from the sentence; on step 2 it creates the goal.',
        desktop: ['mod', 'enter'],
        browser: ['mod', 'enter'],
      },
      {
        id: 'task-new',
        label: 'Add a task',
        desc: 'Anywhere in Tasks: open the Add a task dialog.',
        desktop: ['mod', 'shift', 'T'],
        browser: ['alt', 'shift', 'T'],
      },
      {
        id: 'task-title',
        label: 'Put the caret in the task',
        desc: 'On Add a task: focus the composer.',
        desktop: ['alt', 'shift', '1'],
        browser: ['alt', 'shift', '1'],
      },
      {
        id: 'task-entity',
        label: 'Assign the task',
        desc: 'On Add a task: open the entity picker.',
        desktop: ['alt', 'shift', '2'],
        browser: ['alt', 'shift', '2'],
      },
      {
        id: 'goal-chat',
        label: 'Chat about the plan',
        desc: 'On a stored goal: open the plan’s own conversation — the drawer that reads the plan and proposes changes to it.',
        /* The same pair `annotate` uses for the browser: the desktop app can take
           Cmd+Shift+C, and a tab hands Option+Shift+C to the page. Letters match
           on `event.code`, so a macOS dead-key character does not break it. */
        desktop: ['mod', 'shift', 'C'],
        browser: ['alt', 'shift', 'C'],
      },
    ],
  },
  {
    id: 'automations',
    label: 'On the automations pages',
    items: [
      {
        id: 'new-automation',
        label: 'New automation',
        desc: 'On the automations list: open the dialog. Nothing is created until Create.',
        /* `⌘N` is the new-thread key everywhere else in the app. The automations
           page takes it in a capture-phase listener before the shell's generic
           handler runs, so one key cannot open two dialogs; the browser variant
           is the same pair `new-thread` uses there, taken the same way. */
        desktop: ['mod', 'N'],
        browser: ['alt', 'shift', 'N'],
      },
      {
        id: 'automation-name',
        label: 'Focus the name',
        desc: 'In the New automation dialog: put the caret in the name field.',
        /* One digit per section, exactly the goal page's digits — those surfaces
           are never mounted together, so the same key means "the first field of
           this form" in both. Digits match on `event.code`, so a macOS dead-key
           character cannot break them. */
        desktop: ['alt', 'shift', '1'],
        browser: ['alt', 'shift', '1'],
      },
      {
        id: 'automation-entity',
        label: 'Choose the entity',
        desc: 'In the New automation dialog: focus the Entity select (Enter opens it).',
        desktop: ['alt', 'shift', '2'],
        browser: ['alt', 'shift', '2'],
      },
      {
        id: 'automation-prompt',
        label: 'Focus the prompt',
        desc: 'In the New automation dialog: put the caret in the prompt composer, where / and @ work.',
        desktop: ['alt', 'shift', '3'],
        browser: ['alt', 'shift', '3'],
      },
      {
        id: 'automation-time',
        label: 'Focus the time',
        desc: 'In the New automation dialog, on the schedule branch: put the caret in the hour.',
        desktop: ['alt', 'shift', '4'],
        browser: ['alt', 'shift', '4'],
      },
      {
        id: 'automation-days',
        label: 'Focus the days',
        desc: 'In the New automation dialog, on the schedule branch: move to the day pills; arrows walk them.',
        desktop: ['alt', 'shift', '5'],
        browser: ['alt', 'shift', '5'],
      },
      {
        id: 'automation-output',
        label: 'Focus the output',
        desc: 'In the New automation dialog: move to the chosen output card.',
        desktop: ['alt', 'shift', '6'],
        browser: ['alt', 'shift', '6'],
      },
      {
        id: 'automation-create',
        label: 'Create the automation',
        desc: 'In the New automation dialog: write it, once every required field is filled. Nothing exists until this fires.',
        /* The dialog's own primary, on the app's "commit this box" pair — `send` in a
           thread, `start-thread` in the New thread dialog, `goal-draft` on New goal.
           One surface at a time, and this one is never mounted with those. */
        desktop: ['mod', 'enter'],
        browser: ['mod', 'enter'],
      },
    ],
  },
  {
    id: 'connector',
    label: 'On a connector page',
    items: [
      {
        id: 'ask-rail',
        label: 'Ask about this connector',
        desc: 'Open or close the rail that answers about this connector and about the read its dashboard tab is showing. It answers from the read already on screen and the connector’s own setup — no page is re-fetched to ask.',
        /* Unclaimed: no other item in this catalog uses J, with or without a
           modifier, and neither does the shell. */
        desktop: ['mod', 'J'],
        browser: ['mod', 'J'],
      },
    ],
  },
  {
    id: 'artifact',
    label: 'In an artifact preview',
    items: [
      {
        id: 'annotate',
        label: 'Annotate the preview',
        desc: 'Pick an element in a rendered page and write a note about it; the notes go to the open conversation.',
        /* Not an Option/Alt letter: on macOS that produces a dead-key character
           (Option+Shift+C is Ç) and the tab owns several Alt+Shift letters.
           `thread-title` keeps the same pair on the chat header: the two live on
           different routes and are never mounted together. */
        desktop: ['mod', 'shift', 'A'],
        browser: ['alt', 'shift', 'A'],
      },
    ],
  },
]

const BY_ID = new Map(
  SHORTCUT_GROUPS.flatMap((group) => group.items.map((item) => [item.id, item])),
)

function comboFor(item, desktop) {
  return (desktop ? item.desktop : item.browser) || item.desktop || item.browser || []
}

/** The display tokens for one shortcut, e.g. `['⌘','⇧','L']`. */
export function shortcutKeys(id, { desktop = isDesktopApp() } = {}) {
  const item = BY_ID.get(id)
  if (!item) return []
  return comboFor(item, desktop).map((token) => DISPLAY[token] || token.toUpperCase())
}

/** The display string for one shortcut, e.g. `⌘⇧L` or `Ctrl+Shift+L`. */
export function shortcutLabel(id, options) {
  const keys = shortcutKeys(id, options)
  if (!keys.length) return ''
  return isMacPlatform ? keys.join('') : keys.join('+')
}

/** Every group, resolved for the surface it will be shown on. */
export function shortcutGroups({ desktop = isDesktopApp() } = {}) {
  return SHORTCUT_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    items: group.items.map((item) => ({
      id: item.id,
      label: item.label,
      desc: item.desc,
      keys: shortcutKeys(item.id, { desktop }),
    })),
  }))
}

/**
 * Does this key event match the shortcut? Either variant counts, so a browser
 * that can also use the native combo keeps working. When the native combo is
 * something the browser already owns (Ctrl/Cmd+Shift+V is paste-as-plain), the
 * handler also requires `isDesktopApp() || event.altKey` — see `voice` in
 * ChatView.
 */
export function matchesShortcut(id, event) {
  const item = BY_ID.get(id)
  if (!item) return false
  return comboMatches(event, item.desktop) || comboMatches(event, item.browser)
}

function comboMatches(event, combo) {
  if (!event || !combo || !combo.length) return false
  const wants = (token) => combo.includes(token)
  const letter = combo.find((token) => /^[a-z0-9]$/i.test(token))
  const symbol = combo.find((token) => token.length === 1 && !/[a-z0-9]/i.test(token))
  const special = combo.find((token) => ['enter', 'esc', '?'].includes(token))

  /* `?` is Shift+/ on most layouts, so the shift flag is part of the key
     itself here rather than a modifier to compare. Some environments report
     the physical Slash key instead of the produced character. */
  if (special === '?') {
    return event.key === '?' || (event.code === 'Slash' && event.shiftKey)
  }

  /* `ctrl` and `mod` are different keys on a Mac: a combo that names `ctrl`
     wants Control and not Command, one that names `mod` accepts either. */
  if (wants('ctrl')) {
    if (!event.ctrlKey || event.metaKey) return false
  } else if (Boolean(event.metaKey || event.ctrlKey) !== wants('mod')) return false
  if (event.shiftKey !== wants('shift')) return false
  if (event.altKey !== wants('alt')) return false

  if (special === 'enter') return event.key === 'Enter'
  if (special === 'esc') return event.key === 'Escape'
  /* A digit never survives a modifier: ⌥⇧1 is "!" (and ⌥1 is "¡") on macOS, so
     the character is useless here and the physical key is the truth. */
  if (letter && /^[0-9]$/.test(letter)) {
    return (
      event.key === letter ||
      event.code === `Digit${letter}` ||
      event.code === `Numpad${letter}`
    )
  }
  if (symbol) {
    const codes = {
      '[': 'BracketLeft',
      ']': 'BracketRight',
      '/': 'Slash',
      ',': 'Comma',
      '.': 'Period',
      '-': 'Minus',
      '=': 'Equal',
      ';': 'Semicolon',
      "'": 'Quote',
      '`': 'Backquote',
    }
    return (
      event.key === symbol ||
      event.code === codes[symbol] ||
      (symbol === '/' && event.code === 'NumpadDivide')
    )
  }
  if (!letter) return false

  const key = String(event.key || '').toLowerCase()
  if (key === letter.toLowerCase()) return true
  /* non-Latin layouts still have a physical key */
  return String(event.code || '') === `Key${letter.toUpperCase()}`
}
