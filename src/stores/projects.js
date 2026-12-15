/**
 * Projects — folders under `<workspace>/projects/` that recurring work lives in.
 * A project carries an emoji identity, one brief, the context and memory every
 * thread under it reads, and the current artifact its runs keep up to date.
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
})

export function resetProjects() {
  projects.loading = false
  projects.loaded = false
  projects.error = ''
  projects.workspace = ''
  projects.items = []
}

function merge(project) {
  if (!project?.name) return project
  const at = projects.items.findIndex((item) => item.name === project.name)
  if (at >= 0) projects.items.splice(at, 1, project)
  else projects.items.unshift(project)
  return project
}

export async function loadProjects(workspaceId = hub.workspace) {
  if (!workspaceId) {
    resetProjects()
    projects.loaded = true
    return []
  }
  if (projects.workspace !== workspaceId) {
    projects.items = []
    projects.loaded = false
  }
  projects.loading = true
  projects.error = ''
  try {
    const list = await call('project.list', { workspace: workspaceId })
    projects.workspace = workspaceId
    projects.items = list
    projects.loaded = true
    return list
  } catch (error) {
    projects.error = error?.message || 'Could not read the project folder.'
    projects.items = []
    projects.loaded = false
    return []
  } finally {
    projects.loading = false
  }
}

export async function readProject(name, workspace = hub.workspace) {
  const project = await call('project.read', { workspace, name })
  if (project) merge(project)
  return project
}

export async function createProject(input) {
  const project = await call('project.create', { workspace: hub.workspace, ...input })
  merge(project)
  return project
}

export async function saveProject(name, patch) {
  const project = await call('project.write', { workspace: hub.workspace, name, ...patch })
  merge(project)
  return project
}

export async function setProjectStatus(name, status) {
  const project = await call('project.status', { workspace: hub.workspace, name, status })
  merge(project)
  return project
}

export async function removeProject(name) {
  const result = await call('project.remove', { workspace: hub.workspace, name })
  projects.items = projects.items.filter((item) => item.name !== name)
  return result
}

export async function addProjectMemory(name, fact, source = 'you') {
  const memory = await call('project.memoryAdd', { workspace: hub.workspace, name, fact, source })
  const item = projects.items.find((entry) => entry.name === name)
  if (item) item.memory = memory
  return memory
}

export async function forgetProjectMemory(name, fact) {
  const result = await call('project.memoryForget', { workspace: hub.workspace, name, fact })
  const item = projects.items.find((entry) => entry.name === name)
  if (item) item.memory = { facts: result.facts, lines: result.lines, omitted: result.omitted, path: result.path }
  return result
}
