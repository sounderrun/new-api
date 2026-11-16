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
import { useQuery } from '@tanstack/react-query'

import { getAgentExtensions } from '../api'
import type { AgentExtensions } from '../types'

const LOADING_POLL_MS = 3000

/**
 * The runtime loads a folder's skills and MCP servers lazily: the first list is
 * empty (built-in skills always exist once loaded) and servers start "pending".
 */
export function isExtensionsLoading(data?: AgentExtensions): boolean {
  if (!data) return true
  return (
    data.skills.length === 0 ||
    data.mcp.some((server) => server.status.status === 'pending')
  )
}

export function useAgentExtensions(directory: string) {
  return useQuery({
    queryKey: ['playground-agent', 'extensions', directory],
    queryFn: () => getAgentExtensions(directory),
    refetchInterval: (query) =>
      query.state.status === 'success' && isExtensionsLoading(query.state.data)
        ? LOADING_POLL_MS
        : false,
  })
}
