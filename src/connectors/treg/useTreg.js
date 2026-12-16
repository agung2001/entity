import { reactive } from 'vue'
import { call } from '@/composables/localBridge'
import { hub } from '@/stores/hub'

/**
 * Treg's one piece of workspace state: the team slug a personal token needs,
 * sent as `X-Treg-Org`. The token itself lives in the main process's `0600`
 * token store and never reaches this file.
 */
export const treg = reactive({
  org: '',
  loaded: false,
  saving: false,
  error: '',
})

export async function readTreg() {
  try {
    const fields = await call('connector.fields', { workspace: hub.workspace, id: 'treg' })
    treg.org = String(fields?.org || '')
    treg.error = ''
  } catch {
    treg.org = ''
  } finally {
    treg.loaded = true
  }
}

export async function saveTregOrg(value) {
  if (treg.saving) return false
  treg.saving = true
  treg.error = ''
  try {
    await call('connector.setFields', {
      workspace: hub.workspace,
      id: 'treg',
      fields: { org: String(value ?? '').trim() },
    })
    await readTreg()
    return true
  } catch (problem) {
    treg.error = String(problem?.message || problem)
    return false
  } finally {
    treg.saving = false
  }
}
