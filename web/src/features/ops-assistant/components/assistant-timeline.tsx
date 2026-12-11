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
import { CheckIcon, CircleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Response } from '@/components/ai-elements/response'
import { Spinner } from '@/components/ui/spinner'

import { TOOL_LABEL_KEYS } from '../constants'
import type { ChangeTimelineItem, TimelineItem } from '../types'
import { ChangeCard } from './change-card'

type AssistantTimelineProps = {
  items: TimelineItem[]
  onConfirmChange: (card: ChangeTimelineItem) => void
  onCancelChange: (card: ChangeTimelineItem) => void
}

// The markdown renderer reads "$0.25 ... $0.3" as inline math. The assistant
// talks about dollar prices all the time, so a "$" in front of a digit is
// escaped to keep it literal.
function escapePriceDollars(text: string): string {
  return text.replaceAll(/(?<!\\)\$(?=\d)/g, '\\$')
}

type ToolStepProps = {
  name: string
  status: 'running' | 'done' | 'error'
}

function ToolStep(props: ToolStepProps) {
  const { t } = useTranslation()
  return (
    <div className='text-muted-foreground flex items-center gap-1.5 text-xs'>
      {props.status === 'running' && <Spinner className='size-3.5' />}
      {props.status === 'done' && (
        <CheckIcon className='size-3.5' aria-hidden='true' />
      )}
      {props.status === 'error' && (
        <CircleAlertIcon
          className='text-destructive size-3.5'
          aria-hidden='true'
        />
      )}
      <span>{t(TOOL_LABEL_KEYS[props.name] ?? props.name)}</span>
    </div>
  )
}

type TimelineEntryProps = {
  item: TimelineItem
  onConfirmChange: (card: ChangeTimelineItem) => void
  onCancelChange: (card: ChangeTimelineItem) => void
}

function TimelineEntry(props: TimelineEntryProps) {
  const { t } = useTranslation()
  const item = props.item
  switch (item.kind) {
    case 'user':
      return (
        <div className='bg-primary text-primary-foreground max-w-[85%] self-end rounded-lg px-3 py-1.5 text-sm break-words whitespace-pre-wrap'>
          {item.text}
        </div>
      )
    case 'assistant':
      if (!item.text) {
        return <Spinner className='text-muted-foreground size-4' />
      }
      return (
        <div className='text-sm'>
          <Response final={!item.streaming}>
            {escapePriceDollars(item.text)}
          </Response>
        </div>
      )
    case 'tool':
      return <ToolStep name={item.name} status={item.status} />
    case 'change':
      return (
        <ChangeCard
          card={item}
          onConfirm={props.onConfirmChange}
          onCancel={props.onCancelChange}
        />
      )
    case 'error':
      return (
        <p className='text-destructive bg-destructive/10 rounded-lg px-3 py-2 text-sm break-words'>
          {item.localized ? t(item.text) : item.text}
        </p>
      )
    default:
      return null
  }
}

/** The scrolling conversation: messages, tool steps and change cards. */
export function AssistantTimeline(props: AssistantTimelineProps) {
  return (
    <Conversation>
      <ConversationContent className='flex flex-col gap-3 p-3'>
        {props.items.map((item) => (
          <TimelineEntry
            key={item.id}
            item={item}
            onConfirmChange={props.onConfirmChange}
            onCancelChange={props.onCancelChange}
          />
        ))}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  )
}
