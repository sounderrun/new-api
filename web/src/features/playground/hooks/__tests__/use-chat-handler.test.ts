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
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../constants'
import { appendUserMessagePair } from '../../lib/message/conversation-message-utils'
import type { Message } from '../../types'
import { useChatHandler } from '../use-chat-handler'

afterEach(() => vi.restoreAllMocks())

test.each([
  ['gpt-image-2', false],
  ['gpt-image-2.5-flare', true],
  ['gpt-image-2.5-sunburst', true],
] as const)(
  '%s sends the latest prompt through Images API when stream=%s',
  async (model, stream) => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { data: [{ b64_json: 'aW1hZ2U=' }] },
    })
    let messages = appendUserMessagePair(
      [
        {
          key: 'old',
          from: 'user',
          versions: [{ id: 'old', content: 'Old prompt' }],
        },
      ],
      'Draw a blue circle'
    )
    const { result } = renderHook(() =>
      useChatHandler({
        config: { ...DEFAULT_CONFIG, model, stream },
        parameterEnabled: DEFAULT_PARAMETER_ENABLED,
        onMessageUpdate: (update) => {
          messages = update(messages)
        },
      })
    )
    await act(async () => result.current.sendChat(messages))
    expect(post).toHaveBeenCalledWith(
      '/pg/images/generations',
      {
        model,
        group: 'default',
        prompt: 'Draw a blue circle',
        response_format: 'b64_json',
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    await waitFor(() => expect(messages.at(-1)?.status).toBe('complete'))
    expect(messages.at(-1)?.versions[0].content).toBe(
      '![](data:image/png;base64,aW1hZ2U=)'
    )
    expect(result.current.isGenerating).toBe(false)
  }
)

test.each([true, false])(
  'TTS bypasses chat streaming when stream=%s and reads only the latest user text',
  async (stream) => {
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: new Blob(['audio'], { type: 'audio/mpeg' }) })
    let messages: Message[] = appendUserMessagePair(
      [
        {
          key: 'old',
          from: 'user',
          versions: [{ id: 'old', content: 'Do not read this' }],
        },
      ],
      'Ciao!'
    )
    const { result } = renderHook(() =>
      useChatHandler({
        config: {
          ...DEFAULT_CONFIG,
          model: 'gemini-2.5-flash-tts',
          stream,
          voice: 'Kore',
        },
        parameterEnabled: DEFAULT_PARAMETER_ENABLED,
        onMessageUpdate: (update) => {
          messages = update(messages)
        },
      })
    )
    act(() => result.current.sendChat(messages))
    await waitFor(() => expect(messages.at(-1)?.status).toBe('complete'))
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(
      '/pg/audio/speech',
      expect.objectContaining({ input: 'Ciao!', voice: 'Kore' }),
      expect.anything()
    )
    expect(messages.at(-1)?.versions[0].audio).toBe(
      'data:audio/mpeg;base64,YXVkaW8='
    )
    expect(result.current.isGenerating).toBe(false)
  }
)

test('stopping TTS aborts the request and ignores its late result', async () => {
  let finish!: (response: { data: Blob }) => void
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  let messages = appendUserMessagePair([], 'Hello')
  const { result } = renderHook(() =>
    useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'tts-1' },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: (update) => {
        messages = update(messages)
      },
    })
  )
  act(() => result.current.sendChat(messages))
  const signal = post.mock.calls[0][2]?.signal
  act(() => result.current.stopGeneration())
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    finish({ data: new Blob(['audio'], { type: 'audio/mpeg' }) })
  })
  expect(messages.at(-1)?.versions[0].audio).toBeUndefined()
  expect(result.current.isGenerating).toBe(false)
})

test('an image response without image data leaves an error instead of an empty success', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({ data: { data: [] } })
  let messages = appendUserMessagePair([], 'Draw a blue circle')
  const { result } = renderHook(() =>
    useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'gpt-image-2.5-sunburst' },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: (update) => {
        messages = update(messages)
      },
    })
  )
  await act(async () => result.current.sendChat(messages))
  await waitFor(() => expect(messages.at(-1)?.status).toBe('error'))
  expect(result.current.isGenerating).toBe(false)
})

test('stopping image generation aborts the request and ignores its late image', async () => {
  let finish!: (response: { data: { data: { b64_json: string }[] } }) => void
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  let messages = appendUserMessagePair([], 'Draw a blue circle')
  const { result } = renderHook(() =>
    useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'gpt-image-2.5-sunburst' },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: (update) => {
        messages = update(messages)
      },
    })
  )
  act(() => result.current.sendChat(messages))
  const signal = post.mock.calls[0][2]?.signal
  act(() => result.current.stopGeneration())
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    finish({ data: { data: [{ b64_json: 'aW1hZ2U=' }] } })
  })
  expect(messages.at(-1)?.versions[0].content).not.toContain('data:image/')
  expect(result.current.isGenerating).toBe(false)
})

test.each(['gpt-image-2', 'tts-1'])(
  '%s rejects attached files instead of silently discarding them',
  async (model) => {
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new Error('Unexpected request'))
    let messages = appendUserMessagePair([], 'Read this', [
      {
        type: 'file',
        filename: 'notes.txt',
        mediaType: 'text/plain',
        url: 'data:text/plain;base64,SGVsbG8=',
      },
    ])
    const { result } = renderHook(() =>
      useChatHandler({
        config: { ...DEFAULT_CONFIG, model },
        parameterEnabled: DEFAULT_PARAMETER_ENABLED,
        onMessageUpdate: (update) => {
          messages = update(messages)
        },
      })
    )
    await act(async () => result.current.sendChat(messages))
    await waitFor(() => expect(messages.at(-1)?.status).toBe('error'))
    expect(post).not.toHaveBeenCalled()
  }
)
