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
import type { ToolCall } from '../types'

/** The assistant's complete reply for one model call. */
export type ChatTurn = {
  content: string
  toolCalls: ToolCall[]
}

export type StreamDelta = {
  content?: string | null
  tool_calls?: {
    index?: number
    id?: string
    function?: { name?: string; arguments?: string }
  }[]
}

/**
 * Fold one streamed delta into the turn. Tool calls arrive in fragments keyed
 * by `index`; providers bridged from other protocols may omit the index, in
 * which case a fragment with an id starts a new call and one without an id
 * continues the latest call.
 */
export function applyStreamDelta(turn: ChatTurn, delta: StreamDelta): void {
  if (delta.content) {
    turn.content += delta.content
  }
  for (const fragment of delta.tool_calls ?? []) {
    const hasIndex = typeof fragment.index === 'number'
    let call: ToolCall | undefined
    if (hasIndex) {
      call = turn.toolCalls[fragment.index as number]
    } else if (!fragment.id) {
      call = turn.toolCalls.at(-1)
    }
    if (!call) {
      call = { id: '', type: 'function', function: { name: '', arguments: '' } }
      if (hasIndex) {
        turn.toolCalls[fragment.index as number] = call
      } else {
        turn.toolCalls.push(call)
      }
    }
    if (fragment.id) {
      call.id = fragment.id
    }
    if (fragment.function?.name && !call.function.name) {
      call.function.name = fragment.function.name
    }
    if (fragment.function?.arguments) {
      call.function.arguments += fragment.function.arguments
    }
  }
}

/**
 * Close a streamed turn: drop index gaps and give every call an id so tool
 * results can always be matched back to their call.
 */
export function finalizeTurn(turn: ChatTurn): ChatTurn {
  const toolCalls = turn.toolCalls
    .filter((call) => call?.function.name)
    .map((call, position) => ({
      ...call,
      id: call.id || `call_${position}`,
    }))
  return { content: turn.content, toolCalls }
}
