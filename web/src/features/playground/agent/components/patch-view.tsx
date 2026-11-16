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
import { useMemo } from 'react'

import { cn } from '@/lib/utils'

import { parsePatch, type PatchLineKind } from '../lib/patch'

const LINE_CLASS: Record<PatchLineKind, string> = {
  meta: 'text-muted-foreground',
  hunk: 'bg-muted/60 text-muted-foreground',
  add: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  remove: 'bg-red-500/10 text-red-700 dark:text-red-300',
  context: 'text-foreground/80',
}

type PatchViewProps = {
  patch: string
  showMeta?: boolean
  className?: string
}

export function PatchView(props: PatchViewProps) {
  const lines = useMemo(() => {
    const parsed = parsePatch(props.patch)
    return props.showMeta ? parsed : parsed.filter((l) => l.kind !== 'meta')
  }, [props.patch, props.showMeta])

  return (
    <pre
      className={cn(
        'overflow-x-auto rounded-md border font-mono text-xs leading-5',
        props.className
      )}
    >
      {lines.map((line) => (
        <div
          key={line.line}
          className={cn('min-w-fit px-3 whitespace-pre', LINE_CLASS[line.kind])}
        >
          {line.text || ' '}
        </div>
      ))}
    </pre>
  )
}
