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
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { PlaygroundMessageContent } from '../playground-message-content'

test('generated speech has native audio controls without a separate download block', () => {
  const audio = 'data:audio/mpeg;base64,YXVkaW8='
  render(
    <PlaygroundMessageContent
      actions={null}
      alignment='left'
      message={{
        key: 'speech',
        from: 'assistant',
        status: 'complete',
        versions: [{ id: 'audio', content: 'Generated audio', audio }],
      }}
      versionContent='Generated audio'
    />
  )
  expect(screen.getByLabelText('Generated audio')).toHaveAttribute('src', audio)
  expect(screen.getByLabelText('Generated audio')).toHaveAttribute('controls')
  expect(
    screen.queryByRole('link', { name: 'Download audio' })
  ).not.toBeInTheDocument()
})

test.each(['user', 'assistant'] as const)(
  '%s messages preserve their role-specific wrapping',
  (from) => {
    render(
      <PlaygroundMessageContent
        actions={null}
        alignment={from === 'user' ? 'right' : 'left'}
        message={{
          key: 'message',
          from,
          versions: [{ id: 'version', content: 'A long portrait prompt' }],
        }}
        versionContent='A long portrait prompt'
      />
    )
    const response = screen.getByText('A long portrait prompt').parentElement
    if (from === 'user') {
      expect(response).toHaveClass('text-wrap')
      expect(response).not.toHaveClass('text-pretty')
      expect(response?.parentElement).toHaveClass(
        'md:group-[.is-user]:max-w-[67ch]'
      )
    } else {
      expect(response).toHaveClass('text-pretty')
      expect(response).not.toHaveClass('text-wrap')
    }
  }
)

test('an attachment-only user message shows a photo preview and read-only document download', () => {
  const photo = 'data:image/png;base64,cGhvdG8='
  const document = 'data:application/pdf;base64,cGRm'
  render(
    <PlaygroundMessageContent
      actions={<button type='button'>Delete message</button>}
      alignment='right'
      message={{
        key: 'attached',
        from: 'user',
        versions: [
          {
            id: 'v',
            content: '',
            files: [
              {
                type: 'file',
                filename: 'photo.png',
                mediaType: 'image/png',
                url: photo,
              },
              {
                type: 'file',
                filename: 'report.pdf',
                mediaType: 'application/pdf',
                url: document,
              },
            ],
          },
        ],
      }}
      versionContent=''
    />
  )

  expect(screen.getByRole('img', { name: 'photo.png' })).toHaveAttribute(
    'src',
    photo
  )
  expect(screen.getByRole('link', { name: 'report.pdf' })).toHaveAttribute(
    'href',
    document
  )
  expect(screen.getByRole('link', { name: 'report.pdf' })).toHaveAttribute(
    'download',
    'report.pdf'
  )
  expect(
    screen.getByRole('button', { name: 'Delete message' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Remove attachment' })
  ).not.toBeInTheDocument()
})
