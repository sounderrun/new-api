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
import { describe, expect, test } from 'vitest'

import type { AgentPermission } from '../../types'
import {
  PERMISSION_MODES_STORAGE_KEY,
  readPermissionMode,
  selectAutoApprovals,
  writePermissionMode,
} from '../permission-mode'

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

const request = (id: string): AgentPermission => ({
  id,
  sessionID: 'ses_one',
  action: 'shell',
  resources: ['ls'],
})

describe('permission mode storage', () => {
  test('sessions ask by default and remember auto-approve per session', () => {
    const store = memoryStore()
    expect(readPermissionMode('ses_one', store)).toBe('ask')

    writePermissionMode('ses_one', 'auto', store)
    expect(readPermissionMode('ses_one', store)).toBe('auto')
    expect(readPermissionMode('ses_two', store)).toBe('ask')

    writePermissionMode('ses_one', 'ask', store)
    expect(readPermissionMode('ses_one', store)).toBe('ask')
  })

  test('corrupt or unexpected stored values fall back to asking', () => {
    expect(
      readPermissionMode(
        'ses_one',
        memoryStore({ [PERMISSION_MODES_STORAGE_KEY]: 'not json' })
      )
    ).toBe('ask')
    expect(
      readPermissionMode(
        'ses_one',
        memoryStore({
          [PERMISSION_MODES_STORAGE_KEY]: JSON.stringify({ ses_one: 'always' }),
        })
      )
    ).toBe('ask')
  })
})

describe('selectAutoApprovals', () => {
  const pending = [request('per_1'), request('per_2')]

  test('ask mode never answers for the user', () => {
    expect(selectAutoApprovals('ask', pending, new Set())).toEqual([])
  })

  test('auto mode answers each request once', () => {
    expect(selectAutoApprovals('auto', pending, new Set())).toEqual(pending)
    expect(
      selectAutoApprovals('auto', pending, new Set(['per_1'])).map((p) => p.id)
    ).toEqual(['per_2'])
  })
})
