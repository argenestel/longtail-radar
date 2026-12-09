import { useState } from 'react'
import { Button, Flex, Heading, Popover, Text } from '@radix-ui/themes'
import { isDevnet, MICRO, solFeeReason } from '../config'
import { dollars } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { market } from '../markets'
import { withdrawableCents } from '../orderMath'
import { FAUCET_AMOUNT } from '../venue'
import { DecimalField } from './Controls'

export function Collateral({ app }: { app: Shroud }) {
  const [amount, setAmount] = useState('')
  const [open, setOpen] = useState(false)
  const walletBalance = app.here?.walletTokens ?? null
  const ticker = isDevnet ? 'dUSDC' : 'USDC'
  const disabled = !app.market || !!app.busy || !!solFeeReason(app.balance)
  const reload = isDevnet && app.balance !== null && app.equity < 100
  const valid = Number(amount) > 0 && /^\d*\.?\d{0,6}$/.test(amount) && Number.isSafeInteger(Math.round(Number(amount) * MICRO))
  const cents = app.me ? withdrawableCents(app.me, app.mark) : app.mark ? 0 : null
  const withdrawable = cents === null ? null : cents / 100
  return <Popover.Root open={open} onOpenChange={(next) => {
    setOpen(next)
    if (next) setAmount('')
  }}>
    <Popover.Trigger><Button size="1" color={reload ? 'cyan' : 'gray'} variant="soft" aria-label="Manage collateral">{reload ? 'Reload dUSDC' : 'Manage'}</Button></Popover.Trigger>
    <Popover.Content aria-label="Manage collateral" className="trade-popover" align="end" collisionPadding={10} onOpenAutoFocus={(e) => e.preventDefault()}>
      <Heading size="3">Manage collateral</Heading>
      <Text size="1" className="muted">Collateral is isolated to {market().label}.</Text>
      <Text size="1" className="muted">Wallet: {walletBalance === null ? '—' : dollars(walletBalance / MICRO)} · Withdrawable: {withdrawable === null ? '—' : dollars(withdrawable)}</Text>
      <DecimalField id="collateral-amount" label="Amount" value={amount} unit={ticker} onChange={setAmount}
        unitControl={<Button size="1" type="button" color="gray" variant="ghost" aria-label="Max withdrawable" disabled={!withdrawable} onClick={() => { if (withdrawable !== null) setAmount(withdrawable.toFixed(2)) }}>Max</Button>} />
      <Flex gap="2" wrap="wrap">
        <Button size="1" color="gray" variant="surface" disabled={disabled || !valid || walletBalance === null || Math.round(Number(amount) * MICRO) > walletBalance} onClick={async () => {
          if ((await app.deposit(Number(amount)))?.signature) setOpen(false)
        }}>Deposit</Button>
        <Button size="1" color="gray" variant="surface" disabled={disabled || !valid || (!!app.pos && app.markStale) || withdrawable === null || Number(amount) > withdrawable} onClick={async () => {
          if ((await app.withdraw(Number(amount)))?.signature) setOpen(false)
        }}>Withdraw</Button>
      </Flex>
      {isDevnet && <>
        <Button size="1" color="cyan" variant="soft" disabled={disabled} onClick={async () => {
          const result = await app.claim()
          if (result && result.signature) setOpen(false)
        }}>Claim {FAUCET_AMOUNT.toLocaleString()} dUSDC</Button>
        <Text size="1" className="muted">Test faucet · one claim per market every 12 hours.</Text>
      </>}
    </Popover.Content>
  </Popover.Root>
}
