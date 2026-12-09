import type { ReactNode } from 'react'
import { Button, Flex, Text } from '@radix-ui/themes'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { explorerTx } from './config'

type Notice = { id?: string | number; title?: string; message: ReactNode; autoClose?: number | false; allowClose?: boolean; color?: 'long' | 'short' }

function show({ id, title, message, autoClose, allowClose, color }: Notice) {
  return toast.custom((key) => (
    <Flex className="transaction-toast" data-tone={color} align="start" justify="between" gap="3">
      <Flex minWidth="0" direction="column" gap="1">
        {title && <Text weight="bold">{title}</Text>}
        <Text>{message}</Text>
      </Flex>
      {allowClose !== false && <Button size="1" variant="ghost" color="gray" aria-label="Dismiss notification" onClick={() => toast.dismiss(key)}><X size={16} /></Button>}
    </Flex>
  ), { id, duration: autoClose === false ? Infinity : autoClose, dismissible: allowClose !== false })
}

export function transactionLink(signature: string) {
  return <a className="transaction-toast-link" href={explorerTx(signature)} target="_blank" rel="noreferrer">View on Explorer</a>
}

export const notifications = { show, update: show, isActive: (id: string | number) => toast.getToasts().some((item) => item.id === id) }
