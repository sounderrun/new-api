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
import type { AgentExtensions, AgentPromptInput } from '../types'

export type SlashEntry = {
  name: string
  kind: 'command' | 'skill'
  description?: string
}

const MAX_SUGGESTIONS = 8

/** Slash entries for a folder; a command wins over a skill with the same name. */
export function getSlashEntries(
  extensions?: Pick<AgentExtensions, 'commands' | 'skills'>
): SlashEntry[] {
  const entries: SlashEntry[] = []
  const names = new Set<string>()
  for (const command of extensions?.commands ?? []) {
    if (names.has(command.name)) continue
    names.add(command.name)
    entries.push({
      name: command.name,
      kind: 'command',
      description: command.description,
    })
  }
  for (const skill of extensions?.skills ?? []) {
    if (names.has(skill.id)) continue
    names.add(skill.id)
    entries.push({
      name: skill.id,
      kind: 'skill',
      description: skill.description,
    })
  }
  return entries
}

/** Suggestions while the input is a bare `/query` with no arguments yet. */
export function filterSlashEntries(
  text: string,
  entries: SlashEntry[]
): SlashEntry[] {
  const match = /^\/(\S*)$/.exec(text)
  if (!match) return []
  const query = match[1].toLowerCase()
  const rank = (entry: SlashEntry) =>
    entry.name.toLowerCase().startsWith(query) ? 0 : 1
  return entries
    .filter((entry) => entry.name.toLowerCase().includes(query))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS)
}

/** Turn `/name arguments` into a command run or a skill prompt; anything else is plain text. */
export function parseSlashInput(
  text: string,
  entries: SlashEntry[]
): AgentPromptInput {
  const trimmed = text.trim()
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed)
  const entry = match && entries.find((item) => item.name === match[1])
  if (!match || !entry) return { text: trimmed }
  const args = (match[2] ?? '').trim()
  if (entry.kind === 'command') return { command: entry.name, text: args }
  return { skill: entry.name, text: args || `Use the ${entry.name} skill.` }
}
