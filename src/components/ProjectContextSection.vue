<script setup>
import { computed, ref } from 'vue'
import { toast } from '@/stores/hub'
import { fleet } from '@/stores/fleet'
import { addProjectFile, linkProjectFolder, unlinkProjectContext } from '@/stores/projects'
import { formatBytes, shortDate } from '@/lib/projects'

/**
 * Project context: uploaded copies (read where they are stored) and linked
 * folders (read where they live, on the machine that holds them). Five files
 * and two folders must fit without a scroller or a truncated name.
 */
const props = defineProps({
  slug: { type: String, required: true },
  context: { type: Object, default: () => ({ files: [], folders: [] }) },
})

const fileInput = ref(null)
const uploading = ref(false)
const busy = ref('')
const linking = ref(false)
const linkForm = ref({ path: '', machine: 'local', label: '' })
const error = ref('')

const files = computed(() => props.context?.files || [])
const folders = computed(() => props.context?.folders || [])
const machines = computed(() => {
  const list = (fleet.hosts || []).map((host) => host.alias || host.id).filter(Boolean)
  return ['local', ...new Set(list)]
})

function reachability(folder) {
  if (folder.machine !== 'local') {
    const state = fleet.probes?.[folder.machine]?.state
    if (state === 'ok') return { ok: true, text: `reachable on ${folder.machine}` }
    if (state === 'error') return { ok: false, text: `unreachable on ${folder.machine} · threads there wait` }
    return { ok: null, text: `on ${folder.machine} · checked when a thread runs` }
  }
  if (folder.reachable === true) return { ok: true, text: 'reachable on this machine' }
  if (folder.reachable === false) return { ok: false, text: 'missing · threads there wait' }
  return { ok: null, text: 'reachability checked when a thread runs' }
}

function pickFiles() {
  if (uploading.value) return
  fileInput.value?.click()
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('That file could not be read.'))
    reader.readAsDataURL(file)
  })
}

async function onFiles(event) {
  const chosen = [...(event.target.files || [])]
  event.target.value = ''
  if (!chosen.length) return
  uploading.value = true
  error.value = ''
  try {
    for (const file of chosen) {
      const dataUrl = await readDataUrl(file)
      await addProjectFile(props.slug, file.name, dataUrl)
    }
    toast(`${chosen.length} ${chosen.length === 1 ? 'file' : 'files'} added to context`)
  } catch (problem) {
    error.value = problem?.message || 'The file could not be added.'
  } finally {
    uploading.value = false
  }
}

async function removeFile(file) {
  if (busy.value) return
  busy.value = file.id
  error.value = ''
  try {
    await unlinkProjectContext(props.slug, 'file', file.id)
  } catch (problem) {
    error.value = problem?.message || 'The file could not be removed.'
  } finally {
    busy.value = ''
  }
}

async function removeFolder(folder) {
  if (busy.value) return
  busy.value = folder.id
  error.value = ''
  try {
    await unlinkProjectContext(props.slug, 'folder', folder.id)
  } catch (problem) {
    error.value = problem?.message || 'The folder could not be unlinked.'
  } finally {
    busy.value = ''
  }
}

function startLink() {
  linking.value = !linking.value
  error.value = ''
  if (linking.value) {
    linkForm.value = { path: '', machine: machines.value[0] || 'local', label: '' }
  }
}

async function submitLink() {
  if (busy.value === 'link') return
  const path = linkForm.value.path.trim()
  if (!path) {
    error.value = 'Choose a folder path.'
    return
  }
  busy.value = 'link'
  error.value = ''
  try {
    await linkProjectFolder(
      props.slug,
      path,
      linkForm.value.machine || 'local',
      linkForm.value.label.trim(),
    )
    linking.value = false
    linkForm.value = { path: '', machine: machines.value[0] || 'local', label: '' }
  } catch (problem) {
    error.value = problem?.message || 'The folder could not be linked.'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section id="context" class="entp-sec proj-context-sec">
    <div class="entp-sec-head">
      <h2>Context</h2>
      <span class="n">
        {{ files.length }} {{ files.length === 1 ? 'file' : 'files' }} ·
        {{ folders.length }} {{ folders.length === 1 ? 'folder' : 'folders' }}
      </span>
      <div class="entp-sec-actions">
        <button class="btn btn-sm" type="button" :disabled="uploading" @click="pickFiles">
          {{ uploading ? 'Uploading…' : 'Upload files' }}
        </button>
        <button class="btn btn-sm" type="button" :disabled="busy === 'link'" @click="startLink">
          {{ linking ? 'Cancel' : 'Link folder' }}
        </button>
      </div>
    </div>
    <p class="proj-sec-note">
      Uploaded files are copies stored in the project folder. Linked folders are read where they
      live on the machine that holds them, at the start of every thread there.
    </p>

    <input ref="fileInput" class="proj-file-input" type="file" multiple @change="onFiles" />

    <form v-if="linking" class="proj-link-form" @submit.prevent="submitLink">
      <label class="fld">
        <span class="lbl">Folder path</span>
        <input
          v-model="linkForm.path"
          class="acct-input mono"
          type="text"
          placeholder="~/work/supplier-rates"
          :disabled="busy === 'link'"
        />
      </label>
      <label class="fld">
        <span class="lbl">On machine</span>
        <select v-model="linkForm.machine" class="acct-input" :disabled="busy === 'link'">
          <option v-for="machine in machines" :key="machine" :value="machine">{{ machine }}</option>
        </select>
      </label>
      <label class="fld">
        <span class="lbl">Label <span class="proj-opt">optional</span></span>
        <input v-model="linkForm.label" class="acct-input" type="text" placeholder="Supplier rates" :disabled="busy === 'link'" />
      </label>
      <button class="btn btn-primary btn-sm" type="submit" :disabled="busy === 'link'">
        {{ busy === 'link' ? 'Linking…' : 'Link folder' }}
      </button>
    </form>

    <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>

    <div v-if="files.length" class="proj-context-files">
      <div v-for="file in files" :key="file.id" class="proj-context-file">
        <span class="proj-context-ic" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
            <path d="M3 2.4h6l4 4v7.2H3z" />
            <path d="M9 2.4v4h4" />
          </svg>
        </span>
        <span class="proj-context-main">
          <b :title="file.name">{{ file.name }}</b>
          <span>{{ formatBytes(file.bytes) }} · uploaded copy · {{ shortDate(file.addedAt) }}</span>
        </span>
        <button
          class="mem-forget"
          type="button"
          :disabled="busy === file.id"
          :aria-label="`Remove ${file.name}`"
          @click="removeFile(file)"
        >remove</button>
      </div>
    </div>

    <div v-if="folders.length" class="proj-context-folders">
      <p class="proj-sub-h">Linked folders</p>
      <div v-for="folder in folders" :key="folder.id" class="proj-context-folder">
        <span class="proj-context-ic" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
            <path d="M1.8 4.2h4.1l1.5 1.6h6.8v6.4a1.4 1.4 0 01-1.4 1.4H3.2a1.4 1.4 0 01-1.4-1.4z" />
          </svg>
        </span>
        <span class="proj-context-main">
          <b>{{ folder.label }}</b>
          <span class="mono">{{ folder.path }}</span>
          <span class="proj-reach" :data-ok="reachability(folder).ok === true ? '1' : reachability(folder).ok === false ? '0' : ''">
            {{ folder.machine }} · {{ reachability(folder).text }}
          </span>
        </span>
        <button
          class="mem-forget"
          type="button"
          :disabled="busy === folder.id"
          :aria-label="`Unlink ${folder.label}`"
          @click="removeFolder(folder)"
        >unlink</button>
      </div>
    </div>

    <div v-if="!files.length && !folders.length" class="entp-thr-empty">
      <b>No context yet.</b>
      <p>Upload a file that does not change often, or link a folder read where it lives.</p>
    </div>
  </section>
</template>
