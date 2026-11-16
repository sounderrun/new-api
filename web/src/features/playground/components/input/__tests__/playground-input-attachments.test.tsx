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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../../constants'
import { PlaygroundInput } from '../playground-input'

beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:attachment'),
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  })
})
afterEach(() => vi.unstubAllGlobals())

function setup(disabled = false) {
  const onSubmit = vi.fn()
  render(
    <PlaygroundInput
      config={{ ...DEFAULT_CONFIG, model: 'vision-model' }}
      onSubmit={onSubmit}
      disabled={disabled}
      models={[{ label: 'Vision', value: 'vision-model' }]}
      modelValue='vision-model'
      onModelChange={vi.fn()}
      groups={[{ label: 'default', value: 'default', ratio: 1 }]}
      groupValue='default'
      onGroupChange={vi.fn()}
      onConfigChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )
  return onSubmit
}

test('attachment button opens a unified picker and sends a removable photo without requiring text', async () => {
  const user = userEvent.setup()
  const file = new File(['photo'], 'photo.png', { type: 'image/png' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, blob: async () => file })
  )
  const onSubmit = setup()
  await user.click(screen.getByRole('button', { name: 'Attach' }))
  const picker = screen.getByLabelText('Upload files') as HTMLInputElement
  expect(picker.accept).toContain('image/png')
  expect(picker.accept).toContain('application/pdf')
  await user.upload(picker, file)
  expect(screen.getByText('photo.png')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Remove attachment' })
  ).toBeEnabled()
  await user.click(screen.getAllByRole('button', { name: /^Send/ })[0])
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith('', [
      expect.objectContaining({
        filename: 'photo.png',
        mediaType: 'image/png',
        url: 'data:image/png;base64,cGhvdG8=',
      }),
    ])
  )
  await waitFor(() =>
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument()
  )
})

test('unified picker accepts PDF and text, and removing a file disables attachment-only send', async () => {
  const user = userEvent.setup()
  setup()
  await user.click(screen.getByRole('button', { name: 'Attach' }))
  const picker = screen.getByLabelText('Upload files') as HTMLInputElement
  expect(picker.accept).toContain('application/pdf')
  await user.upload(
    picker,
    new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' })
  )
  expect(screen.getByText('notes.pdf')).toBeVisible()
  expect(screen.getAllByRole('button', { name: /^Send/ }).at(-1)).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Remove attachment' }))
  expect(screen.queryByText('notes.pdf')).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^Send/ }).at(-1)).toBeDisabled()
})

test('disabled composer cannot submit through Enter or open attachments', () => {
  const onSubmit = setup(true)
  expect(screen.getByRole('button', { name: 'Attach' })).toBeDisabled()
  const form = screen.getByPlaceholderText('Ask anything').closest('form')
  if (!form) throw new Error('Composer form is missing')
  fireEvent.submit(form)
  expect(onSubmit).not.toHaveBeenCalled()
})

test.each([
  ['report.pdf', 'application/pdf'],
  ['photo.png', 'image/png'],
  ['notes.md', 'text/plain'],
])(
  'a supported %s without browser MIME keeps its usable media type',
  async (filename, mediaType) => {
    const user = userEvent.setup()
    const file = new File(['file'], filename)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, blob: async () => file })
    )
    const onSubmit = setup()
    fireEvent.change(screen.getByLabelText('Upload files'), {
      target: { files: [file] },
    })
    expect(screen.getByText(filename)).toBeVisible()
    await user.click(screen.getAllByRole('button', { name: /^Send/ })[0])
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith('', [
        expect.objectContaining({
          filename,
          mediaType,
          url: `data:${mediaType};base64,ZmlsZQ==`,
        }),
      ])
    )
  }
)

test('typing a new draft while attachments are read preserves that draft after send', async () => {
  const user = userEvent.setup()
  const file = new File(['photo'], 'photo.png', { type: 'image/png' })
  let finish!: (response: { ok: boolean; blob: () => Promise<File> }) => void
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
  )
  const onSubmit = setup()
  const textbox = screen.getByPlaceholderText('Ask anything')
  await user.type(textbox, 'Describe this')
  await user.upload(screen.getByLabelText('Upload files'), file)
  await user.click(screen.getAllByRole('button', { name: /^Send/ })[0])
  await user.clear(textbox)
  await user.type(textbox, 'My next question')
  finish({ ok: true, blob: async () => file })
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
  expect(textbox).toHaveValue('My next question')
})
