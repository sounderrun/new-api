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
'use client'

import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import {
  getMarkdown,
  parseMarkdownToStructure,
  type MarkdownToken,
} from 'stream-markdown-parser'

import { cn } from '@/lib/utils'

import { getMarkdownContent, parseResponseContent } from './response-content'
import {
  beginRun,
  commitRun,
  createFadeState,
  FADE_HYDRATION_THRESHOLD,
  stageRun,
  type FadeRun,
  type FadeState,
} from './response-fade'
import { renderChildren, renderFootnotes } from './response-renderer'
import type { ResponseProps } from './response-types'

const DEFAULT_PARSER_ID = 'new-api-response'
const MAX_PARSED_MARKDOWN_CHARS = 20_000
const INLINE_IMAGE_DATA_PATTERN =
  /(data:image\/(?:png|jpeg|gif|webp);base64,)[A-Za-z0-9+/]+={0,2}(?=[\s)>]|$)/gi
type MarkdownInstance = ReturnType<typeof getMarkdown>

const markdownByParserId = new Map<string, MarkdownInstance>()

function getTokenTextLength(tokens: MarkdownToken[]): number {
  return tokens.reduce(
    (length, token) =>
      length +
      (token.children
        ? getTokenTextLength(token.children)
        : (token.content?.length ?? 0)),
    0
  )
}

function limitMarkdownTextTokens(tokens: MarkdownToken[]): MarkdownToken[] {
  return getTokenTextLength(tokens) <= MAX_PARSED_MARKDOWN_CHARS ? tokens : []
}

function getCachedMarkdown(parserId: string): MarkdownInstance {
  const cached = markdownByParserId.get(parserId)
  if (cached != null) {
    return cached
  }
  const markdown = getMarkdown(parserId)
  markdownByParserId.set(parserId, markdown)
  return markdown
}

export const Response = memo((props: ResponseProps) => {
  const content = getMarkdownContent(props.children)
  const isFinal = props.final ?? true
  const shouldAnimate = !isFinal
  const parserId = props.parserId ?? DEFAULT_PARSER_ID
  const markdown = getCachedMarkdown(parserId)
  const fadeStateRef = useRef<FadeState | null>(null)
  if (fadeStateRef.current == null) {
    fadeStateRef.current = createFadeState()
  }

  const nodes = useMemo(() => {
    const oversized = content.length > MAX_PARSED_MARKDOWN_CHARS
    if (
      oversized &&
      content.replace(INLINE_IMAGE_DATA_PATTERN, '$1').length >
        MAX_PARSED_MARKDOWN_CHARS
    ) {
      return []
    }

    return parseMarkdownToStructure(content, markdown, {
      final: isFinal,
      validateLink: markdown.options.validateLink,
      preTransformTokens: oversized ? limitMarkdownTextTokens : undefined,
    })
  }, [content, isFinal, markdown])
  const parsedContent = useMemo(() => parseResponseContent(nodes), [nodes])

  let fadeRun: FadeRun | undefined
  let renderedContent
  let footnotes

  if (parsedContent.bodyNodes.length > 0) {
    if (shouldAnimate) {
      const fadeState = fadeStateRef.current
      const suppress =
        fadeState.firstRun && content.length > FADE_HYDRATION_THRESHOLD
      fadeRun = beginRun(fadeState, suppress)
      renderedContent = renderChildren(parsedContent.bodyNodes, fadeRun)
      footnotes = renderFootnotes(parsedContent.footnotes, fadeRun)
      stageRun(fadeRun)
    } else {
      renderedContent = renderChildren(parsedContent.bodyNodes)
      footnotes = renderFootnotes(parsedContent.footnotes)
    }
  } else {
    renderedContent = content
    footnotes = renderFootnotes(parsedContent.footnotes)
  }

  useLayoutEffect(() => {
    if (!shouldAnimate) {
      return
    }
    const fadeState = fadeStateRef.current
    if (fadeState == null) {
      return
    }
    commitRun(fadeState)
  })

  return (
    <div
      className={cn(
        'size-full min-w-0 text-pretty [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        props.className
      )}
    >
      {renderedContent}
      {footnotes}
    </div>
  )
})

Response.displayName = 'Response'
