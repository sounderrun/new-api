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

export type PatchLineKind = 'meta' | 'hunk' | 'add' | 'remove' | 'context'

/** `line` is the 1-based position in the patch text. */
export type PatchLine = { kind: PatchLineKind; text: string; line: number }

/** Classify the lines of a unified diff for display. */
export function parsePatch(patch: string): PatchLine[] {
  const lines = patch.replaceAll('\r', '').split('\n')
  if (lines.at(-1) === '') lines.pop()
  let inHunk = false
  const classify = (text: string): PatchLineKind => {
    if (text.startsWith('@@')) {
      inHunk = true
      return 'hunk'
    }
    // Hunk bodies only hold +, -, space and "\ No newline" lines; a new file
    // header ends the hunk. Everything outside a hunk is header metadata.
    if (!inHunk || text.startsWith('\\')) return 'meta'
    if (text.startsWith('diff --git ') || text.startsWith('Index: ')) {
      inHunk = false
      return 'meta'
    }
    if (text.startsWith('+')) return 'add'
    if (text.startsWith('-')) return 'remove'
    return 'context'
  }
  return lines.map((text, index) => ({
    kind: classify(text),
    text,
    line: index + 1,
  }))
}
