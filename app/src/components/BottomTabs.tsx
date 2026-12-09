import type { ReactNode } from 'react'
import './Panels.css'
import { Badge, ScrollArea, Tabs, Text } from '@radix-ui/themes'
import { EyeOff, LockKeyhole } from 'lucide-react'
import { TradeHistory } from './TradeHistory'
import type { Shroud } from '../hooks/useShroud'
import type { Dark } from '../hooks/useDark'
import { HiddenPositions } from './dark/HiddenPositions'
import { hiddenCount } from './dark/helpers'
import type { Tab } from '../types'
import { Positions } from './Positions'
import { PrivateStopDetails } from './PrivateStopDetails'
import { PublicRecords } from './PublicRecords'
import { StopBook } from './StopBook'
import { Trades } from './Trades'

export function BottomTabs({ app, dark, compact }: { app: Shroud; dark: Dark; compact: boolean }) {
  const hidden = hiddenCount(dark)
  // Counted like Positions (0 included) once known; a connected wallet's hidden positions are unknown until unlocked.
  const hiddenKnown = !dark.owner || (!!dark.secret && !!dark.slots)
  const selected = !compact && (app.tab === 'book' || app.tab === 'trades') ? 'positions' : app.tab
  const wallet = app.owner?.toBase58()
  const panels: Partial<Record<Tab, ReactNode>> = {
    ...(dark.configured && { hidden: <HiddenPositions dark={dark} /> }),
    positions: <Positions app={app} />,
    stop: <PrivateStopDetails app={app} />,
    public: <PublicRecords app={app} />,
    history: <TradeHistory key={wallet} wallet={wallet} />,
    ...(compact && { book: <StopBook app={app} /> }),
  }
  return (
    <section className="bottom-panel" id="account-tabs" aria-label="Account and market activity">
      <Tabs.Root value={selected} onValueChange={(value) => app.setTab(value as Tab)} className="bottom-tabs">
        <ScrollArea className="tab-strip" scrollbars="horizontal" type="scroll">
          <Tabs.List size="1" color="gray" aria-label="Account and market views">
            {dark.configured && <Tabs.Trigger value="hidden" className="tab-hidden"><EyeOff size={12} aria-hidden="true" />Hidden {hiddenKnown
              ? <Text className="tab-count">{hidden}</Text>
              : <Text className="tab-count" role="img" aria-label="locked"><LockKeyhole size={10} aria-hidden="true" /></Text>}</Tabs.Trigger>}
            <Tabs.Trigger value="positions">Positions <Text className="tab-count">{app.positions.length}</Text></Tabs.Trigger>
            {compact && <Tabs.Trigger value="trades">Trades</Tabs.Trigger>}
            <Tabs.Trigger value="stop">Private stop {app.live && <span role="img" aria-label="Live" className="live-dot" />}</Tabs.Trigger>
            <Tabs.Trigger value="public">Public record</Tabs.Trigger>
            <Tabs.Trigger value="history">Trade history</Tabs.Trigger>
            {compact && <Tabs.Trigger value="book">Stop book {app.livePrivateStops > 0 && <Badge color="cyan" variant="soft" ml="1">{app.livePrivateStops}</Badge>}</Tabs.Trigger>}
          </Tabs.List>
        </ScrollArea>
        {Object.entries(panels).map(([id, content]) => <Tabs.Content key={id} value={id} className="tab-content" data-tab={id}><ScrollArea type="auto" scrollbars="vertical">{content}</ScrollArea></Tabs.Content>)}
        {compact && <Tabs.Content value="trades" className="tab-content"><Trades /></Tabs.Content>}
      </Tabs.Root>
    </section>
  )
}
