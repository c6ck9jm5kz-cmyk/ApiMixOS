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
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '../../types'
import { trimHistory } from '../history'

function exchange(question: string, toolResult: string): ChatMessage[] {
  return [
    { role: 'user', content: question },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: `call-${question}`,
          type: 'function',
          function: { name: 'list_models', arguments: '{}' },
        },
      ],
    },
    { role: 'tool', tool_call_id: `call-${question}`, content: toolResult },
    { role: 'assistant', content: 'done' },
  ]
}

describe('trimHistory', () => {
  test('keeps a conversation that fits the budget', () => {
    const history = [...exchange('first', 'x'.repeat(10))]
    assert.deepEqual(trimHistory(history, 1000), history)
  })

  test('drops the oldest whole exchanges and starts on a user message', () => {
    const history = [
      ...exchange('first', 'x'.repeat(500)),
      ...exchange('second', 'y'.repeat(500)),
      ...exchange('third', 'z'.repeat(100)),
    ]

    const trimmed = trimHistory(history, 700)

    assert.deepEqual(trimmed, history.slice(4))
    assert.equal(trimmed[0].role, 'user')
  })

  test('keeps the latest exchange even when it alone is over budget', () => {
    const history = [
      ...exchange('first', 'x'.repeat(50)),
      ...exchange('second', 'y'.repeat(5000)),
    ]

    assert.deepEqual(trimHistory(history, 100), history.slice(4))
  })
})
