/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { AgentPermission, AgentPermissionMode } from '../types'

export const PERMISSION_MODES_STORAGE_KEY = 'playground_agent_permission_modes'

type ModeStore = Pick<Storage, 'getItem' | 'setItem'>

function readModes(store: ModeStore): Record<string, AgentPermissionMode> {
  try {
    const parsed: unknown = JSON.parse(
      store.getItem(PERMISSION_MODES_STORAGE_KEY) ?? '{}'
    )
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, AgentPermissionMode>)
      : {}
  } catch {
    return {}
  }
}

/** Sessions default to asking; only an explicit choice enables auto-approve. */
export function readPermissionMode(
  sessionId: string,
  store: ModeStore = localStorage
): AgentPermissionMode {
  return readModes(store)[sessionId] === 'auto' ? 'auto' : 'ask'
}

export function writePermissionMode(
  sessionId: string,
  mode: AgentPermissionMode,
  store: ModeStore = localStorage
): void {
  const modes = readModes(store)
  if (mode === 'auto') modes[sessionId] = 'auto'
  else delete modes[sessionId]
  store.setItem(PERMISSION_MODES_STORAGE_KEY, JSON.stringify(modes))
}

/** Requests the page should answer `once` without showing a card. */
export function selectAutoApprovals(
  mode: AgentPermissionMode,
  pending: AgentPermission[],
  alreadySent: ReadonlySet<string>
): AgentPermission[] {
  if (mode !== 'auto') return []
  return pending.filter((permission) => !alreadySent.has(permission.id))
}
