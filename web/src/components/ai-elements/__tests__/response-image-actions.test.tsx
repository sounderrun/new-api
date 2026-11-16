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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { Response } from '../response'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const src = 'http://127.0.0.1:8100/files/test.png'
const markdown = `![Generated image](${src})\n\n[Download Image](${src})`
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

test('replaces only a paired image download link with accessible sibling actions', () => {
  render(
    <Response>
      {`${markdown}\n\n[Download Image](https://example.com/other.png)`}
    </Response>
  )
  expect(screen.getByRole('link', { name: 'Download Image' })).toHaveAttribute(
    'href',
    'https://example.com/other.png'
  )
  const copy = screen.getByRole('button', { name: 'Copy Image' })
  expect(copy.closest('button')).toBe(copy)
  expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Image Preview' })
  ).not.toContainElement(copy)
  expect(screen.getByRole('group', { name: 'Image' })).toHaveClass(
    'group-focus-within/image:opacity-100'
  )
})

test('copies image pixels as PNG without opening the preview', async () => {
  const png = new Blob(['pixels'], { type: 'image/png' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, blob: async () => png })
  )
  let contents: Record<string, Promise<Blob>> = {}
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(data: Record<string, Promise<Blob>>) {
        contents = data
      }
    }
  )
  const write = vi.fn(async () => {
    expect(await contents['image/png']).toBe(png)
  })
  vi.stubGlobal('navigator', { clipboard: { write } })
  render(<Response>{markdown}</Response>)
  fireEvent.click(screen.getByRole('button', { name: 'Copy Image' }))
  await screen.findByRole('button', { name: 'Copied' })
  expect(write).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith(src, { cache: 'no-store' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('downloads the original image blob without navigating', async () => {
  const original = new Blob(['original'], { type: 'image/webp' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, blob: async () => original })
  )
  const create = vi.fn(() => 'blob:image')
  vi.spyOn(URL, 'createObjectURL').mockImplementation(create)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('image.webp')
      expect(this.href).toBe('blob:image')
    })
  render(<Response>{markdown}</Response>)
  fireEvent.click(screen.getByRole('button', { name: 'Download' }))
  await waitFor(() => expect(click).toHaveBeenCalledOnce())
  expect(create).toHaveBeenCalledWith(original)
})

test('reports a failed image fetch and permits retry', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
  render(<Response>{markdown}</Response>)
  fireEvent.click(screen.getByRole('button', { name: 'Download' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
})

test('converts a non-PNG clipboard image at its original dimensions', async () => {
  const png = new Blob(['png'], { type: 'image/png' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['webp'], { type: 'image/webp' }),
    })
  )
  const bitmap = { width: 2048, height: 1024, close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback
  ) {
    expect([this.width, this.height]).toEqual([2048, 1024])
    callback(png)
  })
  let contents: Record<string, Promise<Blob>> = {}
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(data: Record<string, Promise<Blob>>) {
        contents = data
      }
    }
  )
  vi.stubGlobal('navigator', {
    clipboard: {
      write: async () => {
        expect(await contents['image/png']).toBe(png)
      },
    },
  })
  render(<Response>{markdown}</Response>)
  fireEvent.click(screen.getByRole('button', { name: 'Copy Image' }))
  await screen.findByRole('button', { name: 'Copied' })
  expect(bitmap.close).toHaveBeenCalledOnce()
})

test('reports clipboard permission failure without showing copied success', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['png'], { type: 'image/png' }),
    })
  )
  vi.stubGlobal('ClipboardItem', class {})
  vi.stubGlobal('navigator', {
    clipboard: {
      write: vi.fn().mockRejectedValue(new Error('Permission denied')),
    },
  })
  render(<Response>{markdown}</Response>)
  fireEvent.click(screen.getByRole('button', { name: 'Copy Image' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(
    screen.queryByRole('button', { name: 'Copied' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy Image' })).toBeEnabled()
})
