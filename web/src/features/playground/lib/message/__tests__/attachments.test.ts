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
import type { FileUIPart } from 'ai'
import { expect, test } from 'vitest'

import { buildChatCompletionPayload } from '../../streaming/payload-builder'
import {
  appendUserMessagePair,
  applyMessageEdit,
  createRegeneratedMessages,
} from '../conversation-message-utils'
import { formatMessageForAPI } from '../message-utils'

const files: FileUIPart[] = [
  {
    type: 'file',
    filename: 'photo.png',
    mediaType: 'image/png',
    url: 'data:image/png;base64,cGhvdG8=',
  },
  {
    type: 'file',
    filename: 'report.pdf',
    mediaType: 'application/pdf',
    url: 'data:application/pdf;base64,cGRm',
  },
  {
    type: 'file',
    filename: 'notes.txt',
    mediaType: 'text/plain',
    url: 'data:text/plain;base64,bm90ZXM=',
  },
]

test('sending text with photos and documents produces native chat content parts', () => {
  const [message] = appendUserMessagePair([], 'Explain these', files)

  expect(message.versions[0].files).toEqual(files)
  expect(formatMessageForAPI(message)).toEqual({
    role: 'user',
    content: [
      { type: 'text', text: 'Explain these' },
      { type: 'image_url', image_url: { url: files[0].url } },
      {
        type: 'file',
        file: { filename: 'report.pdf', file_data: files[1].url },
      },
      {
        type: 'file',
        file: { filename: 'notes.txt', file_data: files[2].url },
      },
    ],
  })
})

test('sending attachments without text keeps the user input and excludes the empty assistant placeholder', () => {
  const messages = appendUserMessagePair([], '', [files[0]])
  const payload = buildChatCompletionPayload(
    messages,
    {
      model: 'vision',
      group: 'default',
      stream: true,
      temperature: 1,
      top_p: 1,
      max_tokens: 100,
      frequency_penalty: 0,
      presence_penalty: 0,
      seed: null,
    },
    {
      temperature: false,
      top_p: false,
      max_tokens: false,
      frequency_penalty: false,
      presence_penalty: false,
      seed: false,
    }
  )

  expect(payload.messages).toEqual([
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: files[0].url } }],
    },
  ])
})

test('editing and regenerating an attached message preserve its original file data', () => {
  const messages = appendUserMessagePair([], 'Original text', files)
  const edited = applyMessageEdit(
    messages,
    messages[0].key,
    'Updated text',
    true
  )
  expect(edited).not.toBeNull()
  if (!edited) throw new Error('Expected editable message')
  const regenerated = createRegeneratedMessages(
    edited.messages,
    messages[0].key
  )

  expect(regenerated?.[0].versions[0]).toMatchObject({
    content: 'Updated text',
    files,
  })
  if (!regenerated) throw new Error('Expected regenerated message')
  expect(formatMessageForAPI(regenerated[0]).content).toEqual([
    { type: 'text', text: 'Updated text' },
    { type: 'image_url', image_url: { url: files[0].url } },
    { type: 'file', file: { filename: 'report.pdf', file_data: files[1].url } },
    { type: 'file', file: { filename: 'notes.txt', file_data: files[2].url } },
  ])
})

test('sending text without attachments preserves the plain string API contract', () => {
  const [message] = appendUserMessagePair([], 'Hello', [])

  expect(message.versions[0]).not.toHaveProperty('files')
  expect(formatMessageForAPI(message)).toEqual({
    role: 'user',
    content: 'Hello',
  })
})
