<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AreaStage from '@/components/AreaStage.vue'
import BrandMark from '@/components/BrandMark.vue'
import {
  DEFAULT_ACCOUNT_EMAIL,
  DEFAULT_ADMIN,
  adoptWorkspaceOwner,
  credentials,
  initials,
  loadAccount,
  loadServerMode,
  registerAccount,
  setPassword,
  signIn,
  verifyCredentials,
} from '@/stores/hub'
import { claimActiveWorkspaceOwner, loadWorkspaceList, workspaces } from '@/stores/workspaces'

/**
 * One account per hub, tied to the first workspace creator. A hub with no
 * workspace yet can bootstrap with an email; the first sign-in registers that
 * email as the owner. The documented default password is 123456.
 */
const route = useRoute()
const router = useRouter()

const step = ref('credentials') // 'credentials' | 'change'
/* no default value: the handle field only carries a placeholder */
const handle = ref('')
const password = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const showPassword = ref(false)
const showNew = ref(false)
const error = ref('')
const busy = ref(false)
const done = ref(false)
const pendingUser = ref('')
const pendingEmail = ref('')
const pendingRole = ref('')
const bootstrap = ref(false)
const accountHint = ref('')
const identPlaceholder = ref('admin')
/* a machine that finished first run holds a local account: the profile on disk
   is the credential, and the form below is one click away for anyone who wants
   an email instead */
const resume = ref(false)
const resumeForm = ref(false)
/* where a remembered profile lands: the hub, not the picker */
const landing = ref(null)

const identEl = ref(null)
const pwEl = ref(null)
const newEl = ref(null)
const confirmEl = ref(null)

const year = new Date().getFullYear()

const credLabel = computed(() => (done.value ? 'Signed in' : busy.value ? 'Signing in…' : 'Sign in'))
const changeLabel = computed(() => (busy.value ? 'Saving…' : 'Update password'))

let timer = 0
onBeforeUnmount(() => clearTimeout(timer))

/* The hub is the only place this screen can lead to. Fetching its shell when
   the pointer reaches the submit button gives the click a head start without
   spending bandwidth on someone who never signs in. */
let warmed = false
function warmHub() {
  if (warmed) return
  warmed = true
  import('@/layouts/HubLayout.vue').catch(() => {})
  import('@/views/ManageWorkspacesView.vue').catch(() => {})
}

onMounted(async () => {
  /* The mode and the account file answer without a session; the workspace list
     does not on a shared server. The guard has already read the mode, so asking
     here costs nothing. */
  const [mode, status] = await Promise.all([loadServerMode(), loadAccount({ force: true })])
  if (!mode.server && !workspaces.loaded) await loadWorkspaceList().catch(() => {})

  if (status.exists) {
    /* Deliberately generic: the account email is not a login hint. */
    identPlaceholder.value = 'Email or handle'
    /* A shared server's accounts live in its volume, not on this machine, and
       each teammate signs in as themselves — so the "welcome back" shortcut is
       never offered there: it would sign the next person at this browser in
       without a password. */
    accountHint.value = mode.server
      ? 'This is a shared server. Sign in with the email and password its administrator gave you.'
      : `Credentials are stored on this machine in ${status.displayPath || status.path || 'auth.json'}.`
    /* One account, one workspace, no session: this is the second launch of a
       machine that already finished first run. */
    resume.value = !mode.server && workspaces.items.length > 0
    return
  }

  const owner = workspaces.items[0]?.owner
  if (owner?.email) {
    try {
      await adoptWorkspaceOwner(owner)
    } catch {
      /* the form below reports any real failure */
    }
    identPlaceholder.value = 'Email or handle'
    accountHint.value = `First creator of this workspace. Default password ${DEFAULT_ADMIN.password}.`
    return
  }

  if (!workspaces.items.length) {
    bootstrap.value = true
    identPlaceholder.value = 'you@example.com'
    accountHint.value = 'No account or workspace yet. Use your email as the password; this works once.'
    return
  }

  /* A workspace from an old build with no readable owner still needs an
     account; keep the documented default rather than a dead login screen. */
  try {
    await adoptWorkspaceOwner({ name: DEFAULT_ADMIN.username, email: DEFAULT_ACCOUNT_EMAIL })
  } catch {
    /* the form below reports any real failure */
  }
  identPlaceholder.value = 'Email or handle'
  accountHint.value = `This machine still uses the default account. Password ${DEFAULT_ADMIN.password}.`
})

function continueAsOwner() {
  if (busy.value || done.value) return
  const account = credentials()
  pendingUser.value = account.username
  pendingEmail.value = account.email || ''
  pendingRole.value = account.role || 'owner'
  /* the second launch opens the room it was in, not the workspace picker */
  let remembered = ''
  try {
    remembered = localStorage.getItem('entity.workspace') || ''
  } catch {
    remembered = ''
  }
  const target = workspaces.items.find((item) => item.id === remembered) || workspaces.items[0]
  landing.value = target ? { name: 'overview', params: { workspace: target.id } } : null
  finish()
}

function finish() {
  busy.value = true
  signIn(
    pendingUser.value,
    pendingEmail.value || credentials().email,
    pendingRole.value || credentials().role,
  )
  claimActiveWorkspaceOwner({
    name: pendingUser.value,
    email: pendingEmail.value || credentials().email,
  })
  done.value = true
  busy.value = false
  /* No ceremonial pause: the session is already on disk, and navigation is the
     only work left. */
  clearTimeout(timer)
  timer = setTimeout(() => {
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : ''
    if (landing.value) router.push(landing.value)
    else router.push(redirect && redirect !== '/' ? redirect : '/workspaces')
  }, 140)
}

async function submitCredentials() {
  if (busy.value || done.value) return
  error.value = ''
  if (!handle.value.trim()) {
    error.value = bootstrap.value ? 'Enter your email.' : 'Enter the email or handle for this hub.'
    identEl.value?.focus()
    return
  }
  if (!password.value) {
    error.value = 'Enter your password.'
    pwEl.value?.focus()
    return
  }

  busy.value = true
  if (bootstrap.value) {
    const mail = handle.value.trim()
    if (!/^[^\s@]+@[^\s@]+$/.test(mail)) {
      busy.value = false
      error.value = 'Enter a valid email address.'
      identEl.value?.focus()
      return
    }
    if (password.value !== mail && password.value !== DEFAULT_ADMIN.password) {
      busy.value = false
      error.value = `Use the email as the password, or ${DEFAULT_ADMIN.password}.`
      pwEl.value?.focus()
      return
    }
    try {
      const account = await registerAccount({ email: mail, password: password.value })
      pendingUser.value = account.username
      pendingEmail.value = account.email
      pendingRole.value = account.role
      finish()
    } catch (problem) {
      busy.value = false
      error.value = problem?.message || 'The account could not be created.'
    }
    return
  }

  let result
  try {
    result = await verifyCredentials(handle.value, password.value)
  } catch {
    busy.value = false
    error.value = 'This browser context cannot hash the password, so sign-in is unavailable.'
    return
  }

  if (!result.ok) {
    busy.value = false
    error.value = result.message
    pwEl.value?.focus()
    pwEl.value?.select?.()
    return
  }

  pendingUser.value = result.username
  pendingEmail.value = result.email || ''
  pendingRole.value = result.role || 'owner'
  if (result.mustChange) {
    busy.value = false
    password.value = ''
    step.value = 'change'
    await nextTick()
    newEl.value?.focus()
    return
  }
  finish()
}

async function submitChange() {
  if (busy.value) return
  error.value = ''
  if (newPassword.value.length < 6) {
    error.value = 'Use at least 6 characters.'
    newEl.value?.focus()
    return
  }
  if (confirmPassword.value !== newPassword.value) {
    error.value = 'The two passwords do not match.'
    confirmEl.value?.focus()
    return
  }

  busy.value = true
  try {
    await setPassword(newPassword.value)
  } catch {
    busy.value = false
    error.value = 'The new password could not be stored on this machine.'
    return
  }
  finish()
}

function backToSignIn() {
  step.value = 'credentials'
  password.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  showNew.value = false
  error.value = ''
  nextTick(() => pwEl.value?.focus())
}
</script>

<template>
  <main class="auth login">
    <AreaStage />

    <div class="stack">
      <div class="bouncer">
        <BrandMark class="brand-mark--lg" hop />
      </div>

      <section class="auth-card">
        <p class="kicker">entity</p>

        <template v-if="resume && step === 'credentials' && !resumeForm">
          <h1>Welcome back 👋</h1>
          <p class="sub">Signed in on this machine. Pick up where you left off.</p>
          <div class="resume-who">
            <span class="mk" aria-hidden="true">{{ initials(credentials().username) }}</span>
            <span class="who">
              <b>{{ credentials().username }}</b>
              <span>{{ credentials().email || 'local profile' }} · local profile</span>
            </span>
          </div>
          <button class="btn-primary" type="button" :disabled="busy || done" @click="continueAsOwner">
            Continue as owner
          </button>
          <p class="alt">
            <button type="button" @click="resumeForm = true">Use an email and password instead</button>
          </p>
        </template>

        <template v-else-if="step === 'credentials'">
          <h1>Sign in</h1>
          <p class="sub">
            Continue to your hub. The first workspace creator owns this account; your agents,
            skills and ENTITY.md stay where they are.
          </p>
          <p v-if="accountHint" class="auth-hint">{{ accountHint }}</p>

          <form novalidate @submit.prevent="submitCredentials" @focusin="warmHub">
            <div class="field">
              <label for="ident">Email or handle</label>
              <div class="control">
                <input
                  id="ident"
                  ref="identEl"
                  v-model="handle"
                  name="ident"
                  type="text"
                  autocomplete="username"
                  :placeholder="identPlaceholder"
                  spellcheck="false"
                  :disabled="busy || done"
                  :aria-invalid="error && !password ? 'true' : 'false'"
                  @input="error = ''"
                />
              </div>
            </div>

            <div class="field">
              <label for="pw">Password</label>
              <div class="control has-toggle">
                <input
                  id="pw"
                  ref="pwEl"
                  v-model="password"
                  name="pw"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="current-password"
                  placeholder="••••••••"
                  :disabled="busy || done"
                  :aria-invalid="error && password ? 'true' : 'false'"
                  @input="error = ''"
                />
                <button
                  class="toggle"
                  type="button"
                  :aria-pressed="showPassword ? 'true' : 'false'"
                  :aria-label="showPassword ? 'Hide password' : 'Show password'"
                  @click="showPassword = !showPassword; pwEl?.focus()"
                >
                  {{ showPassword ? 'Hide' : 'Show' }}
                </button>
              </div>
            </div>

            <div class="slot" :data-on="error ? '1' : '0'" aria-live="polite">
              <p class="msg">{{ error }}</p>
            </div>

            <button
              class="btn-primary"
              type="submit"
              :data-busy="busy ? '1' : '0'"
              :disabled="busy || done"
              @mouseenter="warmHub"
              @focus="warmHub"
            >
              <span class="spinner" aria-hidden="true"></span>
              <span class="label">{{ credLabel }}</span>
            </button>
          </form>
        </template>

        <template v-else>
          <h1>Set a new password</h1>
          <p class="sub">
            <b>{{ pendingUser }}</b> still uses the password this hub shipped with. Choose your
            own to continue.
          </p>

          <form novalidate @submit.prevent="submitChange" @focusin="warmHub">
            <div class="field">
              <label for="new-pw">New password</label>
              <div class="control has-toggle">
                <input
                  id="new-pw"
                  ref="newEl"
                  v-model="newPassword"
                  name="new-pw"
                  :type="showNew ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="At least 6 characters"
                  :disabled="busy"
                  @input="error = ''"
                />
                <button
                  class="toggle"
                  type="button"
                  :aria-pressed="showNew ? 'true' : 'false'"
                  :aria-label="showNew ? 'Hide passwords' : 'Show passwords'"
                  @click="showNew = !showNew; newEl?.focus()"
                >
                  {{ showNew ? 'Hide' : 'Show' }}
                </button>
              </div>
            </div>

            <div class="field">
              <label for="confirm-pw">Confirm new password</label>
              <div class="control">
                <input
                  id="confirm-pw"
                  ref="confirmEl"
                  v-model="confirmPassword"
                  name="confirm-pw"
                  :type="showNew ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="Repeat it"
                  :disabled="busy"
                  @input="error = ''"
                />
              </div>
            </div>

            <div class="slot" :data-on="error ? '1' : '0'" aria-live="polite">
              <p class="msg">{{ error }}</p>
            </div>

            <button
              class="btn-primary"
              type="submit"
              :data-busy="busy ? '1' : '0'"
              :disabled="busy"
              @mouseenter="warmHub"
              @focus="warmHub"
            >
              <span class="spinner" aria-hidden="true"></span>
              <span class="label">{{ changeLabel }}</span>
            </button>
          </form>

          <p class="alt">
            <button type="button" :disabled="busy" @click="backToSignIn">Back to sign in</button>
          </p>
        </template>
      </section>

      <p class="meta">
        <span class="copyright">© {{ year }} Agung Sundoro</span>
      </p>
    </div>
  </main>
</template>
