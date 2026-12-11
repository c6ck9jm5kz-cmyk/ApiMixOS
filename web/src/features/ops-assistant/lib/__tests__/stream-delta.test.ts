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

import { applyStreamDelta, finalizeTurn, type ChatTurn } from '../stream-delta'

function emptyTurn(): ChatTurn {
  return { content: '', toolCalls: [] }
}

describe('applyStreamDelta', () => {
  test('assembles interleaved tool calls keyed by index', () => {
    const turn = emptyTurn()
    applyStreamDelta(turn, { content: '查一下' })
    applyStreamDelta(turn, {
      tool_calls: [
        { index: 0, id: 'a', function: { name: 'list_models', arguments: '' } },
      ],
    })
    applyStreamDelta(turn, {
      tool_calls: [
        { index: 1, id: 'b', function: { name: 'get_incidents' } },
        { index: 0, function: { arguments: '{"keyword":' } },
      ],
    })
    applyStreamDelta(turn, {
      tool_calls: [
        { index: 0, function: { arguments: '"veo"}' } },
        { index: 1, function: { arguments: '{}' } },
      ],
    })

    assert.deepEqual(finalizeTurn(turn), {
      content: '查一下',
      toolCalls: [
        {
          id: 'a',
          type: 'function',
          function: { name: 'list_models', arguments: '{"keyword":"veo"}' },
        },
        {
          id: 'b',
          type: 'function',
          function: { name: 'get_incidents', arguments: '{}' },
        },
      ],
    })
  })

  test('without an index, an id starts a call and a bare fragment continues it', () => {
    const turn = emptyTurn()
    applyStreamDelta(turn, {
      tool_calls: [{ id: 'a', function: { name: 'list_channels' } }],
    })
    applyStreamDelta(turn, { tool_calls: [{ function: { arguments: '{' } }] })
    applyStreamDelta(turn, { tool_calls: [{ function: { arguments: '}' } }] })
    applyStreamDelta(turn, {
      tool_calls: [
        {
          id: 'b',
          function: { name: 'test_channel', arguments: '{"channel_id":3}' },
        },
      ],
    })

    assert.deepEqual(
      finalizeTurn(turn).toolCalls.map((call) => [
        call.id,
        call.function.name,
        call.function.arguments,
      ]),
      [
        ['a', 'list_channels', '{}'],
        ['b', 'test_channel', '{"channel_id":3}'],
      ]
    )
  })
})

describe('finalizeTurn', () => {
  test('drops index gaps and fills in missing ids', () => {
    const turn = emptyTurn()
    applyStreamDelta(turn, {
      tool_calls: [
        {
          index: 2,
          function: { name: 'get_upstream_updates', arguments: '{}' },
        },
      ],
    })

    assert.deepEqual(finalizeTurn(turn).toolCalls, [
      {
        id: 'call_0',
        type: 'function',
        function: { name: 'get_upstream_updates', arguments: '{}' },
      },
    ])
  })
})
