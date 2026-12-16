import { clockify } from '@/connectors/clockify/useClockify'
import { treg } from '@/connectors/treg/useTreg'

/**
 * The extra workspace scope a token connector's `verify()` reads beside the key.
 *
 * Clockify proves a key inside one workspace (`workspaceId`); Treg sends the
 * team slug for a personal token (`org`). Every other connector answers `{}`.
 */
export function tokenScope(connectorId) {
  if (connectorId === 'clockify' && clockify.workspaceId) return { workspaceId: clockify.workspaceId }
  if (connectorId === 'treg' && treg.org) return { org: treg.org }
  return {}
}
