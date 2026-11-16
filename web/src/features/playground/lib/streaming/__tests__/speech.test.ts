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
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { sendSpeech } from '../../../api'
import { isSpeechModel } from '../speech'

afterEach(() => vi.restoreAllMocks())

test.each([
  'tts-1',
  'tts-1-hd',
  'gpt-4o-mini-tts',
  'gemini-2.5-flash-tts',
  'gemini-2.5-pro-preview-tts',
  'canopylabs/orpheus-v1-english',
])('%s uses speech generation', (model) => {
  expect(isSpeechModel(model)).toBe(true)
})

test.each(['gpt-4o', 'gemini-2.5-flash', 'gpt-audio', 'whisper-1'])(
  '%s keeps chat routing',
  (model) => {
    expect(isSpeechModel(model)).toBe(false)
  }
)

test('speech sends only the text, model, group and voice and returns playable audio', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: new Blob(['audio'], { type: 'audio/mpeg' }) })
  const signal = new AbortController().signal
  const audio = await sendSpeech(
    {
      model: 'gemini-2.5-flash-tts',
      group: 'default',
      input: 'Ciao!',
      voice: 'Kore',
    },
    signal
  )
  expect(post).toHaveBeenCalledWith(
    '/pg/audio/speech',
    {
      model: 'gemini-2.5-flash-tts',
      group: 'default',
      input: 'Ciao!',
      voice: 'Kore',
      response_format: 'mp3',
    },
    expect.objectContaining({ signal, responseType: 'blob' })
  )
  expect(audio).toBe('data:audio/mpeg;base64,YXVkaW8=')
})

test('speech rejects empty or non-audio responses', async () => {
  const post = vi.spyOn(api, 'post')
  for (const data of [
    new Blob([], { type: 'audio/mpeg' }),
    new Blob(['{}'], { type: 'application/json' }),
  ]) {
    post.mockResolvedValue({ data })
    await expect(
      sendSpeech({ model: 'tts-1', input: 'Hello', voice: 'alloy' })
    ).rejects.toThrow()
  }
})

test('speech preserves a JSON upstream error returned as a blob', async () => {
  const data = new Blob(['{"error":{"message":"Unsupported voice"}}'], {
    type: 'application/json',
  })
  data.text = async () => '{"error":{"message":"Unsupported voice"}}'
  vi.spyOn(api, 'post').mockRejectedValue({ response: { data } })
  await expect(
    sendSpeech({ model: 'tts-1', input: 'Hello', voice: 'unknown' })
  ).rejects.toThrow('Unsupported voice')
})
