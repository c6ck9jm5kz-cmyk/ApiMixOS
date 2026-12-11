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
import { SquarePenIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import type { useOpsAssistant } from '../hooks/use-ops-assistant'
import type { OpsAssistantOverview } from '../types'
import { AssistantComposer } from './assistant-composer'
import { AssistantTimeline } from './assistant-timeline'
import { AssistantWelcome } from './assistant-welcome'

type AssistantPanelProps = {
  assistant: ReturnType<typeof useOpsAssistant>
  overview?: OpsAssistantOverview
  model: string
  availableModels: string[]
  onModelChange: (model: string) => void
  onClose: () => void
}

/** The open assistant: header with model picker, conversation, composer. */
export function AssistantPanel(props: AssistantPanelProps) {
  const { t } = useTranslation()
  const assistant = props.assistant
  // A saved model that is no longer offered still has to appear as the
  // current selection.
  const modelOptions =
    props.model && !props.availableModels.includes(props.model)
      ? [props.model, ...props.availableModels]
      : props.availableModels

  return (
    <section
      aria-label={t('Operations assistant')}
      className='bg-background flex h-[min(40rem,calc(100svh-6.5rem))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border shadow-xl'
    >
      <header className='flex items-center gap-2 border-b px-3 py-2'>
        <h2 className='min-w-0 flex-1 truncate text-sm font-medium'>
          {t('Operations assistant')}
        </h2>
        <NativeSelect
          size='sm'
          className='max-w-40'
          aria-label={t('Model that powers the assistant')}
          value={props.model}
          onChange={(event) => props.onModelChange(event.target.value)}
        >
          {!props.model && (
            <NativeSelectOption value=''>
              {t('Pick a model')}
            </NativeSelectOption>
          )}
          {modelOptions.map((option) => (
            <NativeSelectOption key={option} value={option}>
              {option}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('New conversation')}
          title={t('New conversation')}
          disabled={assistant.timeline.length === 0}
          onClick={assistant.reset}
        >
          <SquarePenIcon aria-hidden='true' />
        </Button>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('Close')}
          title={t('Close')}
          onClick={props.onClose}
        >
          <XIcon aria-hidden='true' />
        </Button>
      </header>

      {assistant.timeline.length === 0 ? (
        <AssistantWelcome overview={props.overview} onPick={assistant.send} />
      ) : (
        <AssistantTimeline
          items={assistant.timeline}
          onConfirmChange={assistant.confirmChange}
          onCancelChange={assistant.cancelChange}
        />
      )}

      <AssistantComposer
        busy={assistant.busy}
        onSend={assistant.send}
        onStop={assistant.stop}
      />
    </section>
  )
}
