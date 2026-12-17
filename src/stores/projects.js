/**
 * Projects: the workspace's folders of work (ENTITY-114).
 *
 * Every read and write goes through the main process call table. The store keeps
 * the index rows, the one open project's detail and nothing else — thread counts
 * are joined from the already-loaded chat summaries, so opening the index pays
 * for one small list read, not a transcript or artifact walk.
 */
import { reactive } from 'vue'
import { call } from '@/composables/localBridge'
import { hub } from '@/stores/hub'

export const projects = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  items: [],
  detail: null,
  detailSlug: '',
  detailLoading: false,
  detailError: '',
  busy: '',
  /* the one New project surface, hosted in RailContext so the index rail and
     the index page share one dialog instance instead of two hidden copies */
  ui: { createOpen: false },
})

function workspaceId(id) {
  return id || hub.workspace
}

export async function loadProjects(workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  if (!workspace) {
    projects.items = []
    projects.loaded = true
    return []
  }
  projects.loading = true
  projects.error = ''
  try {
    const list = await call('project.list', { workspace })
    projects.workspace = workspace
    projects.items = Array.isArray(list) ? list : []
    projects.loaded = true
    return projects.items
  } catch (error) {
    projects.error = error?.message || 'Could not read the project folder.'
    projects.items = []
    projects.loaded = false
    return []
  } finally {
    projects.loading = false
  }
}

export function resetProjects() {
  projects.loading = false
  projects.loaded = false
  projects.error = ''
  projects.workspace = ''
  projects.items = []
  projects.detail = null
  projects.detailSlug = ''
  projects.detailLoading = false
  projects.detailError = ''
  projects.busy = ''
  projects.ui.createOpen = false
}

export async function readProject(slug, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const wanted = String(slug || '')
  if (!workspace || !wanted) return null
  projects.detailSlug = wanted
  projects.detailLoading = true
  projects.detailError = ''
  try {
    const data = await call('project.read', { workspace, slug: wanted })
    projects.detail = data
    return data
  } catch (error) {
    projects.detail = null
    projects.detailError = error?.message || 'Could not read this project.'
    return null
  } finally {
    projects.detailLoading = false
  }
}

export async function createProject(payload) {
  const workspace = workspaceId(payload?.workspace)
  projects.busy = 'create'
  try {
    const data = await call('project.create', { ...payload, workspace })
    await loadProjects(workspace)
    projects.detail = data
    projects.detailSlug = data?.project?.slug || ''
    return data
  } finally {
    projects.busy = ''
  }
}

export async function updateProject(slug, patch, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  projects.busy = 'update'
  try {
    const data = await call('project.update', { workspace, slug, patch })
    projects.detail = data
    await loadProjects(workspace)
    return data
  } finally {
    projects.busy = ''
  }
}

export async function saveProjectInstructions(slug, instructions, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  projects.busy = 'instructions'
  try {
    const data = await call('project.setInstructions', { workspace, slug, instructions })
    projects.detail = data
    await loadProjects(workspace)
    return data
  } finally {
    projects.busy = ''
  }
}

export async function removeProject(slug, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  projects.busy = 'remove'
  try {
    const answer = await call('project.remove', { workspace, slug })
    if (projects.detailSlug === slug) {
      projects.detail = null
      projects.detailSlug = ''
    }
    await loadProjects(workspace)
    return answer
  } finally {
    projects.busy = ''
  }
}

export async function pinProjectArtifact(slug, id, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const data = await call('project.pinArtifact', { workspace, slug, id })
  projects.detail = data
  await loadProjects(workspace)
  return data
}

export async function addProjectFile(slug, name, dataUrl, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const data = await call('project.context.addFile', { workspace, slug, name, dataUrl })
  if (projects.detail?.project?.slug === slug) projects.detail = { ...projects.detail, context: data }
  await loadProjects(workspace)
  return data
}

export async function linkProjectFolder(slug, path, machine, label, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const data = await call('project.context.linkFolder', { workspace, slug, path, machine, label })
  if (projects.detail?.project?.slug === slug) projects.detail = { ...projects.detail, context: data }
  await loadProjects(workspace)
  return data
}

export async function unlinkProjectContext(slug, kind, id, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const data = await call('project.context.unlink', { workspace, slug, kind, id })
  if (projects.detail?.project?.slug === slug) projects.detail = { ...projects.detail, context: data }
  await loadProjects(workspace)
  return data
}

export async function addProjectMemory(slug, fact, source, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const data = await call('project.memory.add', { workspace, slug, fact, source })
  if (projects.detail?.project?.slug === slug) projects.detail = { ...projects.detail, memory: data }
  return data
}

export async function forgetProjectMemory(slug, fact, workspaceIdValue = hub.workspace) {
  const workspace = workspaceId(workspaceIdValue)
  const answer = await call('project.memory.forget', { workspace, slug, fact })
  if (projects.detail?.project?.slug === slug) {
    const index = await call('project.read', { workspace, slug })
    projects.detail = index
  }
  return answer
}

/** The project's thread rows from the already-loaded summaries. */
export function projectThreads(slug) {
  const wanted = String(slug || '')
  return (hub.chat.summaries || []).filter((row) => row.project === wanted && !row.spawnedFrom)
}
