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
import i18next from 'i18next'

import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'

import { normalizeMessages } from './lib/timeline'
import type {
  AgentExtensions,
  AgentFileDiff,
  AgentMessage,
  AgentMessageAction,
  AgentPermission,
  AgentPromptInput,
  AgentSession,
} from './types'

export const AGENT_API_BASE = '/pg/agent'

const options = { skipErrorHandler: true } as Record<string, unknown>
const sessionPath = (sessionId: string) =>
  `${AGENT_API_BASE}/sessions/${encodeURIComponent(sessionId)}`

export async function getAgentModels(): Promise<string[]> {
  const res = await api.get(`${AGENT_API_BASE}/models`, options)
  return res.data?.data ?? []
}

export async function getAgentSessions(): Promise<AgentSession[]> {
  const res = await api.get(`${AGENT_API_BASE}/sessions`, options)
  const sessions: AgentSession[] = res.data?.data ?? []
  return [...sessions].sort((a, b) => b.time.updated - a.time.updated)
}

export async function createAgentSession(input: {
  directory: string
  model: string
  title: string
}): Promise<AgentSession> {
  const res = await api.post(`${AGENT_API_BASE}/sessions`, input, options)
  return res.data.data
}

const MAX_HISTORY_PAGES = 50

/** Load the full history; the bridge returns at most 200 messages per page. */
export async function getAgentMessages(
  sessionId: string
): Promise<AgentMessage[]> {
  const messages: unknown[] = []
  let cursor: string | null | undefined
  for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
    const res = await api.get(`${sessionPath(sessionId)}/messages`, {
      ...options,
      params: cursor ? { cursor } : undefined,
    })
    const data: unknown[] = res.data?.data ?? []
    messages.push(...data)
    cursor = res.data?.cursor?.next
    if (!cursor || data.length === 0) break
  }
  return normalizeMessages(messages)
}

export async function sendAgentPrompt(
  sessionId: string,
  input: AgentPromptInput
): Promise<{ id?: string } | undefined> {
  const res = await api.post(
    `${sessionPath(sessionId)}/messages`,
    input,
    options
  )
  return res.data?.data
}

export async function switchAgentModel(
  sessionId: string,
  model: string
): Promise<void> {
  await api.post(`${sessionPath(sessionId)}/model`, { model }, options)
}

export async function changeAgentMessage(
  sessionId: string,
  messageId: string,
  input: AgentMessageAction
): Promise<AgentSession> {
  const res = await api.post(
    `${sessionPath(sessionId)}/messages/${encodeURIComponent(messageId)}`,
    input,
    options
  )
  return res.data.data
}

export async function undoAgentMessageChange(
  sessionId: string
): Promise<AgentSession> {
  const res = await api.post(`${sessionPath(sessionId)}/undo`, {}, options)
  return res.data.data
}

export async function resumeAgentResponse(
  sessionId: string
): Promise<AgentSession> {
  const res = await api.post(`${sessionPath(sessionId)}/resume`, {}, options)
  return res.data.data
}

export async function renameAgentSession(
  sessionId: string,
  title: string
): Promise<void> {
  await api.patch(sessionPath(sessionId), { title }, options)
}

export async function deleteAgentSession(sessionId: string): Promise<void> {
  await api.delete(sessionPath(sessionId), options)
}

export async function getAgentExtensions(
  directory: string
): Promise<AgentExtensions> {
  const res = await api.get(`${AGENT_API_BASE}/extensions`, {
    ...options,
    params: { directory },
  })
  const data = res.data?.data ?? {}
  return {
    skills: data.skills ?? [],
    mcp: data.mcp ?? [],
    commands: data.commands ?? [],
    plugins: data.plugins ?? [],
  }
}

export async function stopAgentSession(sessionId: string): Promise<void> {
  await api.post(`${sessionPath(sessionId)}/stop`, {}, options)
}

export async function getAgentPermissions(
  sessionId: string
): Promise<AgentPermission[]> {
  const res = await api.get(`${sessionPath(sessionId)}/permissions`, options)
  return res.data?.data ?? []
}

export async function replyAgentPermission(
  sessionId: string,
  requestId: string,
  decision: 'once' | 'reject'
): Promise<void> {
  await api.post(
    `${sessionPath(sessionId)}/permissions/${encodeURIComponent(requestId)}`,
    { decision },
    options
  )
}

export async function getAgentDiff(
  sessionId: string
): Promise<AgentFileDiff[]> {
  const res = await api.get(`${sessionPath(sessionId)}/diff`, options)
  return res.data?.data ?? []
}

export function getAgentEventsUrl(sessionId: string): string {
  return `${sessionPath(sessionId)}/events`
}

const AGENT_ERROR_MESSAGES: Record<string, string> = {
  AGENT_NO_PENDING_HISTORY: 'There is no response waiting to start',
  AGENT_HISTORY_SWITCH_FAILED: 'The conversation change could not be completed',
  AGENT_MESSAGE_NOT_EDITABLE: 'This message has no editable text',
  AGENT_MESSAGE_BUSY: 'Wait for this message to finish before changing it',
  AGENT_HISTORY_ACTIVATION_FAILED:
    'The response could not start. Retry the pending response.',
  AGENT_MESSAGE_NOT_FOUND: 'This message no longer exists',
  AGENT_SESSION_BUSY: 'Stop the agent before changing messages',
  AGENT_INBOX_PENDING: 'Wait for pending messages before changing history',
  AGENT_SESSION_ARCHIVED: 'This conversation has changed. Reload the session',
  AGENT_NO_HISTORY: 'There is no message change to undo',
  AGENT_INVALID_FOLDER: 'Enter the absolute path of an existing folder',
  AGENT_MODEL_NOT_ALLOWED: 'This model is not available for Agent mode',
  AGENT_INVALID_TITLE: 'Enter a session name',
  AGENT_RUNTIME_UNAVAILABLE: 'The agent runtime is not available',
  AGENT_SESSION_NOT_FOUND: 'This agent session no longer exists',
  AGENT_LOCAL_ONLY: 'Agent mode only works from this computer',
  AGENT_ORIGIN_REQUIRED: 'Agent mode only works from this computer',
  AGENT_ORIGIN_FORBIDDEN: 'Agent mode only works from this computer',
  AGENT_DASHBOARD_SESSION_REQUIRED:
    'Agent mode requires the root account dashboard login',
  AGENT_SESSION_REVOKED: 'Your login session ended. Reload the page',
}

/** Translation key for a bridge error code, if the error carries one. */
export function getAgentErrorKey(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response
    ?.data?.code
  return typeof code === 'string' ? AGENT_ERROR_MESSAGES[code] : undefined
}

/** Toast a bridge failure, preferring the specific bridge error code. */
export function showAgentError(error: unknown, fallbackKey: string): void {
  const key = getAgentErrorKey(error)
  if (key) handleServerError(error, undefined, { title: i18next.t(key) })
  else handleServerError(error, i18next.t(fallbackKey))
}
