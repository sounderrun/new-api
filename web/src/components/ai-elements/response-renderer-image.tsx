import { Check, Copy, Download } from 'lucide-react'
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
import { useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { sanitizeImageSrc, type ImageNode } from 'stream-markdown-parser'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import { ImagePreviewContext } from './response-image-context'

type ResponseImageProps = {
  node: ImageNode
}

export function ResponseImage(props: ResponseImageProps) {
  const { t } = useTranslation()
  const preview = useContext(ImagePreviewContext)
  const [hasError, setHasError] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [zoomWidth, setZoomWidth] = useState<number>()
  const [pendingAction, setPendingAction] = useState<
    'copy' | 'download' | null
  >(null)
  const [copied, setCopied] = useState(false)
  const pan = useRef<{
    pointerId: number
    x: number
    y: number
    left: number
    top: number
  } | null>(null)
  const suppressClick = useRef(false)
  const src = sanitizeImageSrc(props.node.src)

  if (!src || hasError) {
    return (
      <span className='border-border/70 text-muted-foreground my-4 inline-flex rounded-md border px-3 py-2 text-xs italic'>
        {props.node.alt || t('Image not available')}
      </span>
    )
  }

  const image = (
    <img
      alt={props.node.alt}
      className={cn(
        'border-border/70 block h-auto max-h-96 max-w-full rounded-lg border object-contain',
        !preview && 'my-4'
      )}
      loading='lazy'
      onError={() => setHasError(true)}
      src={src}
      title={props.node.title ?? undefined}
    />
  )

  if (!preview) return image

  async function handleImageAction(action: 'copy' | 'download') {
    setPendingAction(action)
    try {
      if (
        action === 'copy' &&
        (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
      ) {
        throw new Error(t('Copy failed'))
      }
      const imageBlob = fetch(src, { cache: 'no-store' }).then(
        async (response) => {
          if (!response.ok) throw new Error(t('Operation failed'))
          const blob = await response.blob()
          if (action === 'download' || blob.type === 'image/png') return blob
          const bitmap = await createImageBitmap(blob)
          try {
            const canvas = document.createElement('canvas')
            canvas.width = bitmap.width
            canvas.height = bitmap.height
            const context = canvas.getContext('2d')
            if (!context) throw new Error(t('Copy failed'))
            context.drawImage(bitmap, 0, 0)
            return await new Promise<Blob>((resolve, reject) => {
              canvas.toBlob(
                (png) =>
                  png ? resolve(png) : reject(new Error(t('Copy failed'))),
                'image/png'
              )
            })
          } finally {
            bitmap.close()
          }
        }
      )
      if (action === 'copy') {
        await Promise.all([
          imageBlob,
          navigator.clipboard.write([
            new ClipboardItem({ 'image/png': imageBlob }),
          ]),
        ])
        setCopied(true)
        toast.success(t('Copied to clipboard'))
      } else {
        const blob = await imageBlob
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        const extension = blob.type.split('/')[1]?.replace('jpeg', 'jpg')
        anchor.download = `image.${/^(png|jpg|gif|webp|avif)$/.test(extension) ? extension : 'png'}`
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (error) {
      handleServerError(error, t('Operation failed'))
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <span className='group/image relative my-4 inline-block max-w-full align-top'>
      <Dialog
        title={t('Image Preview')}
        description={t('View the generated image')}
        onOpenChange={(open) => {
          if (!open) {
            setZoomed(false)
            setZoomWidth(undefined)
            pan.current = null
            suppressClick.current = false
          }
        }}
        headerClassName='sr-only'
        contentHeight='100dvh'
        contentClassName='inset-0 h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none bg-black p-0 text-white ring-0 sm:max-w-none sm:p-0 [&>[data-slot=dialog-close]]:rounded-full [&>[data-slot=dialog-close]]:bg-black/60 [&>[data-slot=dialog-close]]:text-white [&>div]:mx-0'
        bodyClassName='h-full overflow-auto p-0'
        trigger={
          <Button
            aria-label={t('Image Preview')}
            variant='link'
            className='block h-auto max-w-full cursor-zoom-in border-0 p-0 hover:no-underline'
          >
            {image}
          </Button>
        }
      >
        <Button
          aria-label={t('Zoom')}
          aria-pressed={zoomed}
          variant='link'
          className={cn(
            'block rounded-none border-0 p-0 hover:no-underline active:not-aria-[haspopup]:translate-y-0',
            zoomed
              ? 'mx-auto h-auto w-max max-w-none cursor-zoom-out touch-none active:cursor-grabbing'
              : 'h-full w-full cursor-zoom-in'
          )}
          onPointerDown={(event) => {
            if (!zoomed || event.button !== 0 || pan.current) return
            const scroller = event.currentTarget.parentElement
            if (!scroller) return
            suppressClick.current = false
            pan.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              left: scroller.scrollLeft,
              top: scroller.scrollTop,
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            const start = pan.current
            if (!start || start.pointerId !== event.pointerId) return
            const dx = event.clientX - start.x
            const dy = event.clientY - start.y
            if (
              !suppressClick.current &&
              Math.abs(dx) <= 4 &&
              Math.abs(dy) <= 4
            ) {
              return
            }
            suppressClick.current = true
            const scroller = event.currentTarget.parentElement
            if (!scroller) return
            scroller.scrollLeft = start.left - dx
            scroller.scrollTop = start.top - dy
          }}
          onPointerUp={(event) => {
            if (pan.current?.pointerId !== event.pointerId) return
            pan.current = null
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
          }}
          onPointerCancel={(event) => {
            if (pan.current?.pointerId !== event.pointerId) return
            pan.current = null
            suppressClick.current = false
          }}
          onLostPointerCapture={(event) => {
            if (pan.current?.pointerId !== event.pointerId) return
            pan.current = null
          }}
          onClick={(event) => {
            const dragged = suppressClick.current
            suppressClick.current = false
            if (dragged && event.detail > 0) return
            const image = event.currentTarget.querySelector('img')
            if (!zoomed && image?.naturalWidth && image.naturalHeight) {
              const fittedWidth = Math.min(
                event.currentTarget.clientWidth,
                (event.currentTarget.clientHeight * image.naturalWidth) /
                  image.naturalHeight
              )
              setZoomWidth(Math.max(image.naturalWidth, fittedWidth * 2))
            } else {
              setZoomWidth(undefined)
            }
            setZoomed(!zoomed)
          }}
        >
          <img
            alt={props.node.alt}
            draggable={false}
            style={zoomed ? { width: zoomWidth } : undefined}
            className={
              zoomed
                ? 'block h-auto max-w-none'
                : 'h-full w-full object-contain'
            }
            onError={() => setHasError(true)}
            src={src}
          />
        </Button>
      </Dialog>
      <span
        role='group'
        aria-label={t('Image')}
        className='absolute top-2 right-2 flex gap-1.5 transition-opacity group-focus-within/image:pointer-events-auto group-focus-within/image:opacity-100 group-hover/image:pointer-events-auto group-hover/image:opacity-100 [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0'
      >
        {(['copy', 'download'] as const).map((action) => {
          let label = t('Download')
          let Icon = Download
          if (action === 'copy') {
            label = copied
              ? t('Copied')
              : t('Copy {{field}}', { field: t('Image') })
            Icon = copied ? Check : Copy
          }
          return (
            <Tooltip key={action}>
              <TooltipTrigger
                render={
                  <Button
                    type='button'
                    size='icon'
                    variant='ghost'
                    aria-label={label}
                    disabled={pendingAction !== null}
                    onClick={() => void handleImageAction(action)}
                    className='size-9 rounded-full bg-black/60 text-white shadow-sm backdrop-blur-md hover:bg-black/80 hover:text-white dark:hover:bg-black/80'
                  >
                    <Icon />
                  </Button>
                }
              />
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          )
        })}
      </span>
    </span>
  )
}
