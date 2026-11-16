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

// Shapes returned by the local agent bridge (/pg/agent), which forwards the
// OpenCode v2.1.4 runtime API.

export type AgentOutcome = 'succeeded' | 'failed' | 'interrupted'

export type AgentSession = {
  id: string
  title?: string
  model?: { id: string; providerID: string }
  metadata?: {
    playgroundHistoryParent?: string
    playgroundHistoryPending?: boolean
  }
  outcome?: AgentOutcome
  time: { created: number; updated: number; idle?: number }
  location: { directory: string }
}

export type AgentStructuredError = { type: string; message: string }

export type AgentToolContent =
  | { type: 'text'; text: string }
  | { type: 'file'; uri: string; mime: string; name?: string | null }

export type AgentToolState =
  | { status: 'streaming'; input: string }
  | {
      status: 'running'
      input: Record<string, unknown>
      metadata?: Record<string, unknown>
    }
  | {
      status: 'completed'
      input: Record<string, unknown>
      content: AgentToolContent[]
      metadata?: Record<string, unknown>
    }
  | {
      status: 'error'
      input: Record<string, unknown>
      error: AgentStructuredError
      content?: AgentToolContent[]
      metadata?: Record<string, unknown>
    }

export type AgentTextPart = { type: 'text'; text: string }
export type AgentReasoningPart = {
  type: 'reasoning'
  text: string
  time?: { created: number; completed?: number }
}
export type AgentToolPart = {
  type: 'tool'
  id: string
  name: string
  state: AgentToolState
}
/** `key` identifies a part within its message for rendering. */
export type AgentAssistantPart = (
  | AgentTextPart
  | AgentReasoningPart
  | AgentToolPart
) & { key?: string }

export type AgentUserMessage = {
  type: 'user'
  id: string
  time: { created: number }
  text: string
}

export type AgentAssistantMessage = {
  type: 'assistant'
  id: string
  time: { created: number; completed?: number }
  model?: { id: string }
  content: AgentAssistantPart[]
  finish?: string
  error?: AgentStructuredError
}

export type AgentShellMessage = {
  type: 'shell'
  id: string
  time: { created: number; completed?: number }
  command: string
  status: 'running' | 'exited' | 'timeout' | 'killed'
  output?: { output: string }
}

export type AgentIdleMessage = {
  type: 'idle'
  id: string
  time: { created: number }
  outcome: AgentOutcome
  error?: AgentStructuredError
}

export type AgentMessage =
  | AgentUserMessage
  | AgentAssistantMessage
  | AgentShellMessage
  | AgentIdleMessage

export type AgentPermission = {
  id: string
  sessionID: string
  action: string
  resources: string[]
  metadata?: Record<string, unknown>
  source?: { type: 'tool'; messageID: string; id: string }
  message?: string
}

export type AgentFileDiff = {
  file: string
  patch: string
  additions: number
  deletions: number
  status: 'added' | 'deleted' | 'modified'
}

export type AgentEvent = { type: string; data: Record<string, unknown> }

export type AgentPermissionMode = 'ask' | 'auto'

/** A prompt; `skill` attaches a skill, `command` runs a slash command with `text` as arguments. */
export type AgentPromptInput = {
  text: string
  skill?: string
  command?: string
}

export type AgentMessageAction = {
  action: 'edit' | 'delete' | 'regenerate'
  text?: string
  submit?: boolean
}

export type AgentMessageEdit = { messageId: string; text: string }

export type AgentSkill = {
  id: string
  name: string
  description?: string
  path: string
}

export type AgentMcpServer = {
  name: string
  status: { status: string; error?: string }
}

export type AgentCommand = { name: string; description?: string }

export type AgentPlugin = {
  name: string
  marketplace: string
  version: string
  path: string
  skills: number
  commands: string[]
  mcp: string[]
}

export type AgentExtensions = {
  skills: AgentSkill[]
  mcp: AgentMcpServer[]
  commands: AgentCommand[]
  plugins: AgentPlugin[]
}
