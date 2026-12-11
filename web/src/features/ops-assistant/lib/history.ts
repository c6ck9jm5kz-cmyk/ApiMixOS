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
import type { ChatMessage } from '../types'

function messageSize(message: ChatMessage): number {
  const toolCalls =
    message.role === 'assistant' ? (message.tool_calls ?? []) : []
  return (
    message.content.length +
    toolCalls.reduce((size, call) => size + call.function.arguments.length, 0)
  )
}

/**
 * Keep the conversation within a size budget by dropping the oldest whole
 * exchanges. A cut always lands on a user message so an assistant tool call is
 * never separated from its tool results, and the latest exchange is kept even
 * if it alone exceeds the budget.
 */
export function trimHistory(
  messages: ChatMessage[],
  maxChars: number
): ChatMessage[] {
  let total = messages.reduce((size, message) => size + messageSize(message), 0)
  let start = 0
  while (total > maxChars) {
    const nextUser = messages.findIndex(
      (message, index) => index > start && message.role === 'user'
    )
    if (nextUser < 0) break
    for (let index = start; index < nextUser; index++) {
      total -= messageSize(messages[index])
    }
    start = nextUser
  }
  return messages.slice(start)
}
