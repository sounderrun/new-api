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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  PromptInput,
  PromptInputTextarea,
  usePromptInputAttachments,
  type PromptInputProps,
} from '../prompt-input'

function AttachmentList() {
  const attachments = usePromptInputAttachments()
  return attachments.files.map((file) => (
    <button
      key={file.id}
      onClick={() => attachments.remove(file.id)}
      type='button'
    >
      {file.filename}
    </button>
  ))
}

function Composer(props: Omit<PromptInputProps, 'children'>) {
  return (
    <PromptInput aria-label='Composer' {...props}>
      <PromptInputTextarea aria-label='Message' />
      <AttachmentList />
      <button type='submit'>Send</button>
    </PromptInput>
  )
}

const photo = () => new File(['pixels'], 'photo.png', { type: 'image/png' })
const pdf = () =>
  new File(['document'], 'notes.pdf', { type: 'application/pdf' })

beforeEach(() => {
  const blobs = new Map<string, Blob>()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (!(blob instanceof Blob)) throw new Error('Expected a file blob')
    const url = `blob:attachment-${blobs.size}`
    blobs.set(url, blob)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      blob: async () => blobs.get(url),
    }))
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('mixed accept lists allow image wildcards, exact MIME types and case insensitive extensions', () => {
  render(
    <Composer accept='image/*, application/pdf, .TXT' onSubmit={vi.fn()} />
  )
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo(), pdf(), new File(['hello'], 'NOTES.txt')] },
  })
  for (const name of ['photo.png', 'notes.pdf', 'NOTES.txt']) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  }
})

test('unsupported files in a mixed selection are reported without losing accepted files', () => {
  const onError = vi.fn()
  render(
    <Composer accept='application/pdf' onError={onError} onSubmit={vi.fn()} />
  )
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [pdf(), photo()] },
  })
  expect(screen.getByRole('button', { name: 'notes.pdf' })).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'photo.png' })
  ).not.toBeInTheDocument()
  expect(onError).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'accept' })
  )
})

test('oversized files and excess attachments are reported while valid queued files remain', () => {
  const onError = vi.fn()
  render(
    <Composer
      maxFiles={1}
      maxFileSize={10}
      onError={onError}
      onSubmit={vi.fn()}
    />
  )
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: {
      files: [photo(), new File(['a'.repeat(11)], 'large.pdf'), pdf()],
    },
  })
  expect(screen.getByRole('button', { name: 'photo.png' })).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'large.pdf' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'notes.pdf' })
  ).not.toBeInTheDocument()
  expect(onError).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'max_file_size' })
  )
  expect(onError).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'max_files' })
  )
})

test('retained previews stay usable when attachments change and remaining URLs release on unmount', () => {
  const view = render(<Composer onSubmit={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [pdf()] },
  })
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'notes.pdf' }))
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
    'blob:attachment-1'
  )
  view.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:attachment-0')
})

test('removing an uploaded file allows selecting the same file again', async () => {
  const user = userEvent.setup()
  render(<Composer onSubmit={vi.fn()} />)
  const input = screen.getByLabelText('Upload files')
  const file = photo()
  await user.upload(input, file)
  fireEvent.click(screen.getByRole('button', { name: 'photo.png' }))
  await user.upload(input, file)
  expect(screen.getByRole('button', { name: 'photo.png' })).toBeInTheDocument()
})

test('dropping a file on the composer adds it once with global drop enabled', () => {
  render(<Composer globalDrop onSubmit={vi.fn()} />)
  fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), {
    dataTransfer: { types: ['Files'], files: [photo()] },
  })
  expect(screen.getAllByRole('button', { name: 'photo.png' })).toHaveLength(1)
})

test('dropping a file on the composer works without global drop', () => {
  render(<Composer onSubmit={vi.fn()} />)
  fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), {
    dataTransfer: { types: ['Files'], files: [photo()] },
  })
  expect(screen.getByRole('button', { name: 'photo.png' })).toBeInTheDocument()
})

test('failed attachment conversion preserves text and files and permits retry', async () => {
  const onSubmit = vi.fn()
  const onError = vi.fn()
  vi.mocked(fetch).mockRejectedValueOnce(new Error('Read failed'))
  render(<Composer onSubmit={onSubmit} onError={onError} />)
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Keep this draft' },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'file_read' })
    )
  )
  expect(screen.getByLabelText('Message')).toHaveValue('Keep this draft')
  expect(screen.getByRole('button', { name: 'photo.png' })).toBeInTheDocument()
  expect(onSubmit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    text: 'Keep this draft',
    files: [
      {
        filename: 'photo.png',
        mediaType: 'image/png',
        url: expect.stringMatching(/^data:image\/png;base64,/),
      },
    ],
  })
})

test('repeated submits during conversion send once and preserve attachments and text added meanwhile', async () => {
  let resolveFetch!: (response: Response) => void
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveFetch = resolve
      })
  )
  const onSubmit = vi.fn()
  render(<Composer onSubmit={onSubmit} />)
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'First draft' },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Next draft' },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [pdf()] },
  })
  await act(async () =>
    resolveFetch({ ok: true, blob: async () => photo() } as unknown as Response)
  )
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
  expect(onSubmit.mock.calls[0][0].files).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'notes.pdf' })).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'photo.png' })
  ).not.toBeInTheDocument()
  expect(screen.getByLabelText('Message')).toHaveValue('Next draft')
})

test('failed submit callbacks retain the draft and attachments', async () => {
  const onSubmit = vi.fn().mockRejectedValue(new Error('Request failed'))
  render(<Composer onSubmit={onSubmit} />)
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Retry this' },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [pdf()] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
  expect(screen.getByLabelText('Message')).toHaveValue('Retry this')
  expect(screen.getByRole('button', { name: 'notes.pdf' })).toBeInTheDocument()
})

test('disabled submissions do not send or clear the draft', async () => {
  const onSubmit = vi.fn()
  render(<Composer aria-disabled onSubmit={onSubmit} />)
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Keep this' },
  })
  fireEvent.submit(screen.getByRole('form', { name: 'Composer' }))
  await act(async () => {})
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Message')).toHaveValue('Keep this')
})

test('strict rendering creates and releases exactly one URL per queued attachment', () => {
  const view = render(
    <StrictMode>
      <Composer onSubmit={vi.fn()} />
    </StrictMode>
  )
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [pdf()] },
  })
  view.unmount()
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
})

test('becoming disabled during attachment conversion prevents sending and preserves the draft', async () => {
  let resolveFetch!: (response: Response) => void
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveFetch = resolve
      })
  )
  const onSubmit = vi.fn()
  const view = render(<Composer onSubmit={onSubmit} />)
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: 'Keep this draft' },
  })
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  view.rerender(<Composer disabled onSubmit={onSubmit} />)
  await act(async () =>
    resolveFetch({ ok: true, blob: async () => photo() } as unknown as Response)
  )
  await waitFor(() =>
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute(
      'aria-busy',
      'false'
    )
  )
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Upload files')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'photo.png' })).toBeInTheDocument()
  expect(screen.getByLabelText('Message')).toHaveValue('Keep this draft')
})

test('unmounting during attachment conversion prevents sending and releases queued URLs', async () => {
  let rejectFetch!: (error: Error) => void
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectFetch = reject
      })
  )
  const onSubmit = vi.fn()
  const onError = vi.fn()
  const view = render(<Composer onSubmit={onSubmit} onError={onError} />)
  fireEvent.change(screen.getByLabelText('Upload files'), {
    target: { files: [photo()] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  view.unmount()
  await act(async () => rejectFetch(new Error('Unmounted')))
  expect(onSubmit).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
    'blob:attachment-0'
  )
})
