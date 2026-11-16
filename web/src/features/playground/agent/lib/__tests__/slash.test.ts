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

import { filterSlashEntries, getSlashEntries, parseSlashInput } from '../slash'

const entries = getSlashEntries({
  commands: [
    { name: 'caveman:compress', description: 'Shrink a file' },
    { name: 'review' },
  ],
  skills: [
    { id: 'deslop', name: 'deslop', path: '/s/deslop/SKILL.md' },
    { id: 'review', name: 'Review', path: '/s/review/SKILL.md' },
  ],
})

describe('slash entries', () => {
  test('commands win over skills with the same name', () => {
    expect(entries.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      'command:caveman:compress',
      'command:review',
      'skill:deslop',
    ])
  })

  test('suggests only for a bare slash query, prefix matches first', () => {
    expect(filterSlashEntries('/', entries)).toHaveLength(3)
    expect(
      filterSlashEntries('/re', entries).map((entry) => entry.name)
    ).toEqual(['review', 'caveman:compress'])
    expect(
      filterSlashEntries('/DES', entries).map((entry) => entry.name)
    ).toEqual(['deslop'])
    expect(filterSlashEntries('/review now', entries)).toEqual([])
    expect(filterSlashEntries('hello', entries)).toEqual([])
  })

  test('parses commands, skills and plain text', () => {
    expect(parseSlashInput('/caveman:compress notes.md', entries)).toEqual({
      command: 'caveman:compress',
      text: 'notes.md',
    })
    expect(parseSlashInput('/review', entries)).toEqual({
      command: 'review',
      text: '',
    })
    expect(parseSlashInput('/deslop fix\nthis', entries)).toEqual({
      skill: 'deslop',
      text: 'fix\nthis',
    })
    expect(parseSlashInput('/deslop', entries)).toEqual({
      skill: 'deslop',
      text: 'Use the deslop skill.',
    })
    expect(parseSlashInput('/unknown thing', entries)).toEqual({
      text: '/unknown thing',
    })
    expect(parseSlashInput('  plain text ', entries)).toEqual({
      text: 'plain text',
    })
  })
})
