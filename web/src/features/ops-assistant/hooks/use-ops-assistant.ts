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
import { nanoid } from 'nanoid'
import { useCallback, useEffect, useRef, useState } from 'react'

import { applyChange } from '../api'
import { streamChatTurnAcrossGroups } from '../lib/chat-stream'
import { trimHistory } from '../lib/history'
import { buildSystemPrompt } from '../lib/system-prompt'
import { describePlanForModel, runTool, TOOL_DEFINITIONS } from '../lib/tools'
import type { ChangeTimelineItem, ChatMessage, TimelineItem } from '../types'

// One instruction may chain several lookups before the final answer; the cap
// stops a confused model from looping forever on the administrator's balance.
const MAX_STEPS_PER_INSTRUCTION = 10
const MAX_HISTORY_CHARS = 120_000

export const OPS_ASSISTANT_ERRORS = {
  NO_MODEL: 'Pick a model for the assistant first.',
  TOO_MANY_STEPS:
    'The assistant took too many steps and was stopped. Try a narrower request.',
} as const

type UseOpsAssistantOptions = {
  model: string
  /** Groups that offer the model, in the order they should be tried. */
  groups: string[]
  /** Called after anything that may change the launcher badge counts. */
  onOverviewStale: () => void
}

/**
 * Conversation state and the agent loop: stream a model turn, run the tools it
 * asks for, feed the results back, and repeat until it answers in text.
 * Changes are only staged as cards here; nothing is written until
 * `confirmChange` is called from a click.
 */
export function useOpsAssistant(options: UseOpsAssistantOptions) {
  const [timeline, setTimeline] = useState<TimelineItem[]>([])
  const [busy, setBusy] = useState(false)
  const historyRef = useRef<ChatMessage[]>([])
  // Outcomes of confirmation cards, prepended to the next instruction so the
  // model knows what was really executed.
  const pendingNotesRef = useRef<string[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  // Cards whose apply request is in flight, so a double click cannot run the
  // same change twice.
  const applyingRef = useRef(new Set<string>())
  const model = options.model
  const groups = options.groups
  // The group that last served this model; tried first on later turns so a
  // conversation does not re-probe failing groups on every step.
  const servingGroupRef = useRef<{ model: string; group?: string } | null>(null)
  const onOverviewStale = options.onOverviewStale

  useEffect(() => () => abortRef.current?.abort(), [])

  const append = useCallback((item: TimelineItem) => {
    setTimeline((items) => [...items, item])
  }, [])

  const patch = useCallback((id: string, changes: Partial<TimelineItem>) => {
    setTimeline((items) =>
      items.map((item) =>
        item.id === id ? ({ ...item, ...changes } as TimelineItem) : item
      )
    )
  }, [])

  const send = useCallback(
    async (text: string) => {
      const instruction = text.trim()
      if (!instruction || busyRef.current) return
      append({ kind: 'user', id: nanoid(), text: instruction })
      if (!model) {
        append({
          kind: 'error',
          id: nanoid(),
          text: OPS_ASSISTANT_ERRORS.NO_MODEL,
          localized: true,
        })
        return
      }

      const controller = new AbortController()
      abortRef.current = controller
      busyRef.current = true
      setBusy(true)

      const historyBefore = historyRef.current
      const notes = pendingNotesRef.current
      pendingNotesRef.current = []
      const notePrefix = notes.map((note) => `[系统记录] ${note}`).join('\n')
      const history: ChatMessage[] = [
        ...historyBefore,
        {
          role: 'user',
          content: notePrefix ? `${notePrefix}\n\n${instruction}` : instruction,
        },
      ]

      let assistantId = ''
      try {
        for (let step = 0; step < MAX_STEPS_PER_INSTRUCTION; step++) {
          assistantId = nanoid()
          const streamingId = assistantId
          let streamed = ''
          append({
            kind: 'assistant',
            id: streamingId,
            text: '',
            streaming: true,
          })
          const serving = servingGroupRef.current
          const knownGroup =
            serving?.model === model ? serving.group : undefined
          const { turn, group } = await streamChatTurnAcrossGroups(
            {
              model,
              messages: [
                { role: 'system', content: buildSystemPrompt() },
                ...trimHistory(history, MAX_HISTORY_CHARS),
              ],
              tools: TOOL_DEFINITIONS,
            },
            knownGroup
              ? [knownGroup, ...groups.filter((name) => name !== knownGroup)]
              : groups,
            (chunk) => {
              streamed += chunk
              patch(streamingId, { text: streamed })
            },
            controller.signal
          )
          servingGroupRef.current = { model, group }

          if (turn.content) {
            patch(streamingId, { text: turn.content, streaming: false })
          } else {
            setTimeline((items) =>
              items.filter((item) => item.id !== streamingId)
            )
          }
          history.push(
            turn.toolCalls.length > 0
              ? {
                  role: 'assistant',
                  content: turn.content,
                  tool_calls: turn.toolCalls,
                }
              : { role: 'assistant', content: turn.content }
          )
          if (turn.toolCalls.length === 0) {
            historyRef.current = history
            return
          }

          for (const call of turn.toolCalls) {
            const toolItemId = nanoid()
            append({
              kind: 'tool',
              id: toolItemId,
              name: call.function.name,
              status: 'running',
            })
            const outcome = await runTool(call)
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError')
            }
            patch(toolItemId, { status: outcome.ok ? 'done' : 'error' })
            if (outcome.change) {
              append({
                kind: 'change',
                id: nanoid(),
                request: outcome.change.request,
                plan: outcome.change.plan,
                status: 'pending',
              })
            }
            if (outcome.overviewStale) {
              onOverviewStale()
            }
            history.push({
              role: 'tool',
              tool_call_id: call.id,
              content: outcome.content,
            })
          }
        }
        historyRef.current = history
        append({
          kind: 'error',
          id: nanoid(),
          text: OPS_ASSISTANT_ERRORS.TOO_MANY_STEPS,
          localized: true,
        })
      } catch (error: unknown) {
        // The exchange is incomplete (possibly a tool call without its
        // result), which would make the next request invalid, so the model's
        // history falls back to before this instruction. Unsent card outcomes
        // are kept for the next one.
        historyRef.current = historyBefore
        pendingNotesRef.current = [...notes, ...pendingNotesRef.current]
        const aborted = controller.signal.aborted
        setTimeline((items) =>
          items
            .filter(
              (item) =>
                !(
                  item.kind === 'assistant' &&
                  item.id === assistantId &&
                  !item.text
                )
            )
            .map((item) => {
              if (item.kind === 'assistant' && item.streaming) {
                return { ...item, streaming: false }
              }
              if (item.kind === 'tool' && item.status === 'running') {
                return { ...item, status: 'error' as const }
              }
              return item
            })
        )
        if (!aborted) {
          append({
            kind: 'error',
            id: nanoid(),
            text: error instanceof Error ? error.message : String(error),
          })
        }
      } finally {
        busyRef.current = false
        setBusy(false)
        abortRef.current = null
      }
    },
    [append, patch, model, groups, onOverviewStale]
  )

  const stop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const reset = useCallback(() => {
    abortRef.current?.abort()
    historyRef.current = []
    pendingNotesRef.current = []
    setTimeline([])
  }, [])

  const confirmChange = useCallback(
    async (card: ChangeTimelineItem) => {
      if (card.status !== 'pending' && card.status !== 'failed') return
      if (applyingRef.current.has(card.id)) return
      applyingRef.current.add(card.id)

      patch(card.id, { status: 'applying', error: undefined })
      try {
        const appliedPlan = await applyChange(card.request)
        patch(card.id, { status: 'applied', plan: appliedPlan })
        pendingNotesRef.current.push(
          `管理员已确认并执行改动：${describePlanForModel(appliedPlan)}`
        )
        onOverviewStale()
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        patch(card.id, { status: 'failed', error: message })
        pendingNotesRef.current.push(
          `改动执行失败（未生效）：${describePlanForModel(card.plan)}，原因：${message}`
        )
      } finally {
        applyingRef.current.delete(card.id)
      }
    },
    [patch, onOverviewStale]
  )

  const cancelChange = useCallback(
    (card: ChangeTimelineItem) => {
      if (card.status !== 'pending' && card.status !== 'failed') return
      if (applyingRef.current.has(card.id)) return
      patch(card.id, { status: 'cancelled', error: undefined })
      pendingNotesRef.current.push(
        `管理员取消了改动（未执行）：${describePlanForModel(card.plan)}`
      )
    },
    [patch]
  )

  return { timeline, busy, send, stop, reset, confirmChange, cancelChange }
}
