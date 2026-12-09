import './Panels.css'
import { useState } from 'react'
import { Badge, ScrollArea, Tabs } from '@radix-ui/themes'
import type { Shroud } from '../hooks/useShroud'
import { Help } from './Controls'
import { StopBook } from './StopBook'
import { isDevnet } from '../config'
import { Trades } from './Trades'

type Pane = 'trades' | 'book'

/** Hyperliquid-style side column: the live trade feed and Shroud's stop book share one slot. */
export function MarketColumn({ app }: { app: Shroud }) {
  // Storage can be blocked (strict privacy settings): the choice then lasts for the visit.
  const [pane, setPaneState] = useState<Pane>(() => { try { return localStorage.getItem('shroud.column') === 'book' ? 'book' : 'trades' } catch { return 'trades' } })
  const setPane = (value: Pane) => { try { localStorage.setItem('shroud.column', value) } catch { /* not saved */ } setPaneState(value) }
  return (
    <Tabs.Root value={pane} onValueChange={(value) => setPane(value as Pane)} className="market-column">
      <div className="market-column-top">
        <Tabs.List color="gray" size="2" aria-label="Market activity">
          <Tabs.Trigger value="trades">Trades</Tabs.Trigger>
          <Tabs.Trigger value="book">Stop book {app.livePrivateStops > 0 && <Badge color="cyan" variant="soft" radius="full" ml="1">{app.livePrivateStops}</Badge>}</Tabs.Trigger>
        </Tabs.List>
        <Help label="About this column" text={isDevnet ? 'Trades include labelled devnet bots. The stop book shows public and encrypted private stops.' : 'The stop book shows public and encrypted private stops.'} />
      </div>
      <Tabs.Content value="trades" className="market-column-body"><Trades /></Tabs.Content>
      <Tabs.Content value="book" className="market-column-body">
        <ScrollArea type="auto" scrollbars="vertical"><StopBook app={app} /></ScrollArea>
      </Tabs.Content>
    </Tabs.Root>
  )
}
