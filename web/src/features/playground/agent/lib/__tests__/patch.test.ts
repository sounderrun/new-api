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
import { expect, test } from 'vitest'

import { parsePatch } from '../patch'

test('classifies a git patch from the runtime diff endpoint', () => {
  // Shape returned by GET /pg/agent/sessions/:id/diff, CRLF content included.
  const patch =
    'diff --git a/calc.py b/calc.py\nindex 9392917..8fb0285 100644\n--- a/calc.py\n+++ b/calc.py\n@@ -1,2 +1,2 @@\n def add(a,b):\r\n-    return a-b\r\n+    return a+b\n'

  expect(parsePatch(patch).map((line) => line.kind)).toEqual([
    'meta',
    'meta',
    'meta',
    'meta',
    'hunk',
    'context',
    'remove',
    'add',
  ])
  expect(parsePatch(patch)[6].text).toBe('-    return a-b')
})

test('hunk lines that look like headers keep their change kind', () => {
  const kinds = parsePatch(
    '@@ -1,2 +1,2 @@\n--- old dashes\n+++ new pluses\n'
  ).map((line) => line.kind)
  expect(kinds).toEqual(['hunk', 'remove', 'add'])
})

test('a new file header ends the previous hunk', () => {
  const lines = parsePatch(
    'Index: a.txt\n===\n--- a.txt\n+++ a.txt\n@@ -0,0 +1 @@\n+one\nIndex: b.txt\n--- b.txt\n+++ b.txt\n@@ -0,0 +1 @@\n+two'
  )
  expect(lines.map((line) => line.kind)).toEqual([
    'meta',
    'meta',
    'meta',
    'meta',
    'hunk',
    'add',
    'meta',
    'meta',
    'meta',
    'hunk',
    'add',
  ])
  expect(lines.map((line) => line.line)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
  ])
})

test('an empty patch has no lines', () => {
  expect(parsePatch('')).toEqual([])
})
