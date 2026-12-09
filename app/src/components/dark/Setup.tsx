import { Check, LoaderCircle } from 'lucide-react'
import { isDevnet } from '../../config'
import type { Dark } from '../../hooks/useDark'
import type { Shroud } from '../../hooks/useShroud'
import { DARK_ACCOUNT_RENT_SOL, DARK_OPEN_SOL_MIN } from '../../darkSession'
import { hasPosition, tokens } from './helpers'

type Step = { title: string; detail: string; done: boolean; loading?: boolean }

/**
 * The hidden path for a new trader, at the top of the hidden ticket: unlock the viewing key, open a hidden account, get
 * test dUSDC, deposit, trade. It needs no standard market account. Shown until a hidden account holds collateral (or a
 * position); a returning trader whose accounts are not decrypted yet sees only the unlock gate.
 */
export function HiddenSetup({ app, dark }: { app: Shroud; dark: Dark }) {
  const slots = dark.slots
  const connected = !!dark.owner
  if (connected && !slots) return null
  const own = (slots ?? []).filter((slot) => slot.state && !slot.foreignKey)
  const opened = own.length > 0
  // Without the viewing key an opened account's collateral is unknown: leave that trader to the unlock gate.
  if (opened && (!dark.secret || own.some((slot) => slot.unreadable || (!slot.view && slot.state?.initialized)))) return null
  const funded = own.some((slot) => slot.state!.uncredited.gtn(0) || (slot.view && (slot.view.collateral > 0n || hasPosition(slot.view))))
  if (funded) return null
  const wallet = dark.tokens ?? 0n
  const sol = app.onboarding.solState
  const solLoading = sol?.phase === 'loading'
  const steps: Step[] = [
    { title: 'Unlock your viewing key', detail: 'Sign a message: free, not a transaction.', done: !!dark.secret },
    {
      title: 'Open a hidden account', done: opened, loading: solLoading,
      detail: solLoading ? 'Requesting starter SOL for fees (limited per wallet and per day). No signature needed.'
        : `One encrypted position per account. Rent ≈ ${DARK_ACCOUNT_RENT_SOL} SOL; keep ≈ ${DARK_OPEN_SOL_MIN} SOL for it, the dUSDC account and a first order.`,
    },
    ...(isDevnet ? [{ title: 'Get test dUSDC', detail: 'Free test dollars from the devnet faucet.', done: wallet > 0n }] : []),
    { title: 'Deposit', detail: `Move ${isDevnet ? 'dUSDC' : 'USDC'} into the hidden account${wallet > 0n ? ` (wallet ${tokens(wallet)})` : ''}. The amount is public.`, done: false },
    { title: 'Trade hidden', detail: 'Market, side, size, stops and PnL stay encrypted.', done: false },
  ]
  // The first open step is current, once a wallet is connected.
  const active = connected ? steps.findIndex((step) => !step.done) : -1
  return (
    <div className="hidden-setup" role="group" aria-label="Hidden trading setup">
      <ol>
        {steps.map((step, index) => (
          <li key={step.title} data-done={step.done || undefined} aria-current={index === active ? 'step' : undefined}>
            {step.done ? <span className="hidden-setup-icon" role="img" aria-label="Complete"><Check size={11} aria-hidden="true" /></span>
              : step.loading && index === active ? <span className="hidden-setup-icon" role="img" aria-label="In progress"><LoaderCircle className="onboarding-spin" size={11} aria-hidden="true" /></span>
              // The list numbers the steps for assistive technology already.
              : <span className="hidden-setup-icon" aria-hidden="true">{index + 1}</span>}
            <span className="hidden-setup-title">{step.title}</span>
            {index === active && <span className="hidden-setup-detail">{step.detail}</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}
