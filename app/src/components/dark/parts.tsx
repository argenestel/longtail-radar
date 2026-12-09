import { useState, type ReactNode } from 'react'
import { Button, Callout, Dialog, Flex, Heading, SegmentedControl, Text } from '@radix-ui/themes'
import { EyeOff } from 'lucide-react'
import { explorerAddr } from '../../config'
import { short } from '../../format'
import { darkConfigured, PENDING_KIND } from '../../dark'
import { parseScaled, withdrawable } from '../../darkMath'
import { setTradeMode, useTradeMode } from '../../tradeMode'
import type { Dark, DarkSlot } from '../../hooks/useDark'
import { exact, hasPosition, priceOf, tokens, usd } from './helpers'
import { DecimalField } from '../Controls'
import './Dark.css'

/** What each trading mode means, in one line under the switch. */
const MODE_NOTE = {
  standard: 'Public position, with an optional encrypted stop.',
  hidden: 'Market, side, size, stops and PnL stay encrypted.',
} as const

/** Hidden (the default) or standard trading, at the top of the order ticket. Absent where the hidden venue is not deployed. */
export function ModeSwitch() {
  const mode = useTradeMode()
  if (!darkConfigured) return null
  return (
    <div className="mode-switch-wrap">
      <SegmentedControl.Root className="mode-switch" size="1" radius="small" aria-label="Trading mode" aria-describedby="mode-note" data-mode={mode} value={mode}
        onValueChange={(next) => setTradeMode(next === 'hidden' ? 'hidden' : 'standard')}>
        <SegmentedControl.Item value="hidden"><EyeOff size={13} aria-hidden="true" />Hidden</SegmentedControl.Item>
        <SegmentedControl.Item value="standard">Standard</SegmentedControl.Item>
      </SegmentedControl.Root>
      <Text as="p" size="1" className="mode-note" id="mode-note">{MODE_NOTE[mode]}</Text>
    </div>
  )
}

/** One gate in front of the hidden ticket: what is missing, why, and the single action that fixes it. */
export function Gate({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children: ReactNode }) {
  return (
    <div className="dark-gate">
      <Flex align="center" gap="2">{icon}<Heading as="h3" size="2">{title}</Heading></Flex>
      <Text as="p" size="1" className="muted">{body}</Text>
      {children}
    </div>
  )
}

export function Stat({ label, tone, children }: { label: string; tone?: 'long' | 'short'; children: ReactNode }) {
  return <div><dt>{label}</dt><dd data-tone={tone}>{children}</dd></div>
}

/** Deposit, withdraw and claim for one dark account. */
export function Funds({ dark, slot }: { dark: Dark; slot: DarkSlot }) {
  const [amount, setAmount] = useState('')
  if (!slot.state || slot.foreignKey) return null
  const micro = parseScaled(amount, 6)
  const view = slot.view
  const price = hasPosition(view) ? priceOf(dark, view.market) : null
  // Prices still loading are not a closed market.
  const loadingPrices = hasPosition(view) && !dark.prices
  const marketClosed = hasPosition(view) && !!dark.prices && !price?.open
  const free = view ? withdrawable(view, price?.open ? price.mark : null) : 0n
  const payout = BigInt(slot.state.payout.toString())
  const busy = !!dark.busy || slot.state.pending !== 0
  const wallet = dark.tokens ?? 0n
  const depositReason = !micro ? '' : micro > wallet ? 'More than your wallet holds.' : ''
  // A withdrawal while the position's market is closed would be rejected, and the rejection is public.
  const withdrawReason = payout > 0n ? 'Claim the approved withdrawal first.'
    : loadingPrices ? 'Loading prices…'
    : marketClosed ? 'Your position’s market is closed; withdraw when it reopens.'
    : micro && micro > free ? `More than the ${usd(free)} free to withdraw.` : ''
  return (
    <div className="dark-funds">
      {payout > 0n && (
        <Callout.Root color="jade" size="1"><Callout.Text>
          Withdrawal of {usd(payout)} approved.{' '}
          <Button size="1" variant="soft" disabled={!!dark.busy} onClick={() => dark.claim(slot.index)}>Claim to wallet</Button>{' '}
          (the keeper also pays it out within a minute)
        </Callout.Text></Callout.Root>
      )}
      <DecimalField id="dark-amount" label="Amount" value={amount} unit="dUSDC" onChange={setAmount} invalid={!!amount && !micro} describedBy="dark-funds-hint" />
      <div className="dark-actions">
        <Button variant="surface" color="gray" disabled={busy || !micro || !!depositReason} onClick={() => micro && dark.deposit(slot.index, micro)}>Deposit</Button>
        <Button variant="surface" color="gray" disabled={busy || !micro || !!withdrawReason} onClick={() => micro && dark.withdraw(slot.index, micro)}>Withdraw</Button>
        <Button size="1" type="button" variant="ghost" color="gray" disabled={!wallet} onClick={() => setAmount(exact(wallet))}>Wallet max</Button>
        <Button size="1" type="button" variant="ghost" color="gray" disabled={!free || marketClosed || loadingPrices} onClick={() => setAmount(exact(free))}>Free max</Button>
      </div>
      <Text id="dark-funds-hint" size="1" className={depositReason || withdrawReason ? 'dark-warn' : 'muted'}>
        {!!amount && !micro ? 'Amount: up to 6 decimals. ' : ''}{depositReason || withdrawReason ||
          `Wallet ${tokens(dark.tokens)} dUSDC · free to withdraw ${usd(free)}. Deposit and withdrawal amounts are public transfers; what you do with them is not.`}
      </Text>
    </div>
  )
}

/** Funds for one hidden account in a dialog; nothing for an account this browser cannot decrypt. */
export function FundsDialog({ dark, slot, trigger }: { dark: Dark; slot: DarkSlot; trigger: ReactNode }) {
  if (!slot.state || slot.foreignKey) return null
  return (
    <Dialog.Root>
      <Dialog.Trigger>{trigger}</Dialog.Trigger>
      <Dialog.Content maxWidth="420px" className="dark-dialog">
        <Dialog.Title>Hidden account #{slot.index + 1}</Dialog.Title>
        <Dialog.Description size="2" className="muted">Deposit or withdraw dUSDC for this account.</Dialog.Description>
        <Funds dark={dark} slot={slot} />
        <Flex justify="end" mt="3"><Dialog.Close><Button type="button" size="1" color="gray" variant="surface">Done</Button></Dialog.Close></Flex>
      </Dialog.Content>
    </Dialog.Root>
  )
}

const hex = (bytes: number[]) => bytes.slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')

/** The account exactly as anyone can read it on-chain. */
export function ChainView({ slot }: { slot: DarkSlot }) {
  const state = slot.state
  if (!state) return <Text size="1" className="muted">Open the account to see its public record.</Text>
  return (
    <div className="dark-chain">
      <dl className="dark-public">
        <div><dt>Account</dt><dd><a href={explorerAddr(slot.address.toBase58())} target="_blank" rel="noreferrer">{short(slot.address)}</a></dd></div>
        <div><dt>Owner</dt><dd>{short(state.owner)}</dd></div>
        <div><dt>Market</dt><dd className="dark-hidden">encrypted</dd></div>
        <div><dt>Side, size, entry</dt><dd className="dark-hidden">encrypted</dd></div>
        <div><dt>Stop, take-profit</dt><dd className="dark-hidden">encrypted</dd></div>
        <div><dt>Collateral, PnL</dt><dd className="dark-hidden">encrypted</dd></div>
        <div><dt>Deposits not yet credited</dt><dd>{exact(BigInt(state.uncredited.toString()))} dUSDC</dd></div>
        <div><dt>Approved withdrawal</dt><dd>{exact(BigInt(state.payout.toString()))} dUSDC</dd></div>
        <div><dt>Request in flight</dt><dd>{state.pending ? PENDING_KIND[state.pending] : 'none'}</dd></div>
        <div><dt>Computations</dt><dd>{state.updates.toString()}</dd></div>
      </dl>
      <Text size="1" className="dark-label">Stored state (first bytes of each ciphertext)</Text>
      <ol className="dark-cipher">{state.state.map((row, i) => <li key={i}>{hex(row)}…</li>)}</ol>
      <Text as="p" size="1" className="muted">
        Every computation receives all 8 market marks, so even which market an account trades is hidden. Keepers check
        every funded account the same way and cannot tell which ones hold positions. Public: deposit and withdrawal
        amounts, and when you send a request.
      </Text>
    </div>
  )
}
