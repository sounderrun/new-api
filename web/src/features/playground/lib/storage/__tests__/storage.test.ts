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
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { STORAGE_KEYS } from '../../../constants'
import type { Message } from '../../../types'
import { appendUserMessagePair } from '../../message/conversation-message-utils'
import { formatMessageForAPI } from '../../message/message-utils'
import {
  clearPlaygroundData,
  loadConfig,
  loadMessages,
  loadParameterEnabled,
  saveConfig,
  saveMessages,
  saveParameterEnabled,
} from '../storage'

const messages: Message[] = [
  {
    key: 'a-chat',
    from: 'user',
    versions: [{ id: 'a-version', content: 'Account A private chat' }],
  },
]

test('speech survives reload without truncation by the text budget', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const audio = `data:audio/mpeg;base64,${'A'.repeat(80_000)}`
  const speech: Message = {
    key: 'speech',
    from: 'assistant',
    versions: [{ id: 'v', content: 'Generated audio', audio }],
    status: 'complete',
  }
  saveMessages([...messages, speech])
  expect(loadMessages()).toEqual([...messages, speech])
})

test('oversized speech keeps the transcript and playable in-memory result without wiping history on reload', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const audio = `data:audio/mpeg;base64,${'A'.repeat(1_100_000)}`
  const speech: Message = {
    key: 'speech',
    from: 'assistant',
    versions: [{ id: 'v', content: 'Generated audio', audio }],
    status: 'complete',
  }
  saveMessages([...messages, speech])
  expect(loadMessages()).toEqual([
    ...messages,
    { ...speech, versions: [{ id: 'v', content: 'Generated audio' }] },
  ])
  expect(speech.versions[0].audio).toBe(audio)
})

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

afterEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

test('switching accounts isolates config, messages and parameter toggles and preserves returning account data', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  saveConfig({ model: 'account-a-model' })
  saveMessages(messages)
  saveParameterEnabled({ temperature: true })

  useAuthStore.getState().auth.reset()
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })
  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  saveConfig({ model: 'account-b-model' })
  saveMessages([])
  saveParameterEnabled({ temperature: false })

  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  expect(loadConfig()).toEqual({ model: 'account-a-model' })
  expect(loadMessages()).toEqual(messages)
  expect(loadParameterEnabled()).toEqual({ temperature: true })

  clearPlaygroundData()
  expect(loadMessages()).toBeNull()
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })
  expect(loadConfig()).toEqual({ model: 'account-b-model' })
  expect(loadMessages()).toEqual([])
  expect(loadParameterEnabled()).toEqual({ temperature: false })
})

test('legacy global data is removed instead of assigned to the first signed-in account', () => {
  localStorage.setItem(
    STORAGE_KEYS.CONFIG,
    JSON.stringify({ model: 'legacy-model' })
  )
  localStorage.setItem(STORAGE_KEYS.MESSAGES, JSON.stringify(messages))
  localStorage.setItem(
    STORAGE_KEYS.PARAMETER_ENABLED,
    JSON.stringify({ temperature: true })
  )
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })

  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  for (const key of Object.values(STORAGE_KEYS)) {
    expect(localStorage.getItem(key)).toBeNull()
  }
})

test('storage calls without a signed-in user do not persist shared data', () => {
  saveConfig({ model: 'signed-out-model' })
  saveMessages(messages)
  saveParameterEnabled({ temperature: true })
  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  expect(localStorage.length).toBe(0)
})

test('attached photos and documents survive reload without text-budget truncation', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const files = [
    {
      type: 'file' as const,
      filename: 'photo.png',
      mediaType: 'image/png',
      url: `data:image/png;base64,${'A'.repeat(80_000)}`,
    },
    {
      type: 'file' as const,
      filename: 'notes.txt',
      mediaType: 'text/plain',
      url: 'data:text/plain;base64,bm90ZXM=',
    },
  ]
  const [message] = appendUserMessagePair([], '', files)

  saveMessages([message])
  const reloaded = loadMessages()

  expect(reloaded).toEqual([message])
  if (!reloaded) throw new Error('Expected stored attachment')
  expect(formatMessageForAPI(reloaded[0])).toEqual(formatMessageForAPI(message))
})

test('attachment budget eviction removes complete older turns while preserving newer file data', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const [older] = appendUserMessagePair([], 'Older attached turn', [
    {
      type: 'file',
      filename: 'older.pdf',
      mediaType: 'application/pdf',
      url: `data:application/pdf;base64,${'A'.repeat(600_000)}`,
    },
  ])
  const [newer] = appendUserMessagePair([], 'Newer attached turn', [
    {
      type: 'file',
      filename: 'newer.pdf',
      mediaType: 'application/pdf',
      url: `data:application/pdf;base64,${'B'.repeat(600_000)}`,
    },
  ])
  const reply: Message = {
    key: 'reply',
    from: 'assistant',
    versions: [{ id: 'reply-v', content: 'Older reply' }],
  }

  saveMessages([older, reply, newer])

  expect(loadMessages()).toEqual([newer])
  expect(older.versions[0].files?.[0].url).toBe(
    `data:application/pdf;base64,${'A'.repeat(600_000)}`
  )
})

test('an oversized attached turn is not saved as misleading text or an orphan reply', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const url = `data:application/pdf;base64,${'A'.repeat(1_100_000)}`
  const [oversized] = appendUserMessagePair([], 'Summarize this document', [
    { type: 'file', filename: 'large.pdf', mediaType: 'application/pdf', url },
  ])
  const reply: Message = {
    key: 'reply',
    from: 'assistant',
    versions: [{ id: 'reply-v', content: 'Its summary' }],
  }

  saveMessages([...messages, oversized, reply])

  expect(loadMessages()).toEqual([])
  expect(oversized.versions[0].files?.[0].url).toBe(url)
})
