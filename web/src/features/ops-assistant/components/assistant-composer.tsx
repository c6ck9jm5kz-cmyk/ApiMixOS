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
import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type AssistantComposerProps = {
  busy: boolean
  onSend: (text: string) => void
  onStop: () => void
}

/** Message box: Enter sends, Shift+Enter adds a line. */
export function AssistantComposer(props: AssistantComposerProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')

  const submit = () => {
    if (props.busy || !draft.trim()) return
    props.onSend(draft)
    setDraft('')
  }

  return (
    <form
      className='flex items-end gap-2 border-t p-3'
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <Textarea
        value={draft}
        rows={1}
        className='max-h-32 min-h-9 resize-none'
        aria-label={t('Message the operations assistant')}
        placeholder={t('Tell me what to check or change')}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter also confirms an IME candidate (Chinese, Japanese input);
          // that keystroke must not send the message.
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing
          ) {
            return
          }
          event.preventDefault()
          submit()
        }}
      />
      {props.busy ? (
        <Button
          type='button'
          size='icon'
          variant='secondary'
          aria-label={t('Stop')}
          onClick={props.onStop}
        >
          <SquareIcon aria-hidden='true' />
        </Button>
      ) : (
        <Button
          type='submit'
          size='icon'
          aria-label={t('Send')}
          disabled={!draft.trim()}
        >
          <ArrowUpIcon aria-hidden='true' />
        </Button>
      )}
    </form>
  )
}
