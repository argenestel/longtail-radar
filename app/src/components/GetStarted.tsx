import { useRef, useState } from 'react'
import { Button, Dialog, Heading, Text } from '@radix-ui/themes'
import { ArrowRight, Check, ExternalLink, LoaderCircle } from 'lucide-react'
import { DEVNET_FAUCET } from '../hooks/useOnboarding'
import type { Shroud } from '../hooks/useShroud'
import { useMobileLayout } from '../hooks/useMobileLayout'
import { ModeSwitch } from './dark/parts'

export function GetStarted({ app }: { app: Shroud }) {
  const mobile = useMobileLayout()
  const dismissalKey = `shroud:onboarding-dismissed:${app.owner?.toBase58()}`
  const titleRef = useRef<HTMLHeadingElement>(null)
  // Ticket keys this component by wallet. Keep the user's choice on market changes in this tab.
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(dismissalKey) === '1' } catch { return false }
  })
  const changeOpen = (open: boolean) => {
    setDismissed(!open)
    try {
      if (open) sessionStorage.removeItem(dismissalKey)
      else sessionStorage.setItem(dismissalKey, '1')
    } catch { /* storage can be blocked */ }
  }
  return (
    <aside className="ticket get-started-ticket" aria-labelledby="ticket-heading">
      <Heading as="h2" size="3" id="ticket-heading" className="ticket-heading">Get started</Heading>
      {!mobile ? (
        <div className="onboarding-content">
          <ModeSwitch />
          <Text size="2" className="muted">Set up your first trade with test funds. No real money needed.</Text>
          <Steps app={app} />
        </div>
      ) : (
        <Dialog.Root open={!dismissed} onOpenChange={changeOpen}>
          <div className="onboarding-content">
            <ModeSwitch />
            <Dialog.Trigger><Button color="cyan" variant="soft">Continue setup <ArrowRight size={15} /></Button></Dialog.Trigger>
          </div>
          <Dialog.Content className="onboarding-sheet"
            onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus({ preventScroll: true }) }}
            onInteractOutside={(event) => {
              if (event.target instanceof Element && event.target.closest('[data-sonner-toaster]')) event.preventDefault()
            }}>
            <div className="onboarding-sheet-header">
              <Dialog.Title ref={titleRef} tabIndex={-1}>Get started</Dialog.Title>
              <Dialog.Close><Button variant="ghost" color="gray" size="1">Later</Button></Dialog.Close>
            </div>
            <Dialog.Description size="2" className="muted">Set up your first trade with test funds. No real money needed.</Dialog.Description>
            <Steps app={app} />
          </Dialog.Content>
        </Dialog.Root>
      )}
    </aside>
  )
}

function Steps({ app }: { app: Shroud }) {
  const { registered, progress, solReady, solState, solMessage, getStarter, startSetup } = app.onboarding
  const pending = progress && ['preparing', 'both', 'register', 'deposit'].includes(progress.phase)
  const failed = progress?.phase === 'error'
  const active = !solReady ? 1 : registered ? 3 : 2
  const step = (index: number, title: string, description: string, done: boolean, loading: boolean) => (
    <li data-done={done || undefined} aria-current={active === index ? 'step' : undefined}>
      <span className="onboarding-step-icon" aria-label={done ? 'Complete' : undefined}>
        {done ? <Check size={14} /> : loading ? <LoaderCircle className="onboarding-spin" size={14} /> : index}
      </span>
      <span><strong>{title}</strong><span className="muted">{description}</span></span>
    </li>
  )
  return (
    <div className="onboarding-steps">
      <ol aria-label="Setup progress" aria-live="polite">
        {step(1, 'Starter SOL', solReady ? 'Ready for fees and account rent.' : solState?.phase === 'error' ? 'Wallet still needs SOL.' : 'Requesting devnet SOL. No signature needed.', solReady, solState?.phase === 'loading')}
        {step(2, 'Create trading account', registered ? 'Trading account ready.' : progress?.phase === 'register' || progress?.phase === 'both' ? 'Approve in your wallet to continue.' : 'Create your account on this market.', registered, progress?.phase === 'register' || progress?.phase === 'both')}
        {step(3, 'Claim and deposit test dUSDC', progress?.phase === 'deposit' || progress?.phase === 'both' ? 'Waiting for deposit confirmation.' : 'Add up to 10,000 dUSDC in test collateral.', false, progress?.phase === 'deposit' || progress?.phase === 'both')}
      </ol>
      {!solReady && solState?.phase === 'error' && (
        <div className="onboarding-retry">
          <Text role="status" size="2">{solMessage} {solState.reason !== 'grant_pending' && 'You can add SOL from the devnet faucet instead.'}</Text>
          <div className="onboarding-actions">
            {solState.reason !== 'grant_pending' && <Button size="1" color="gray" variant="soft" asChild><a href={DEVNET_FAUCET} target="_blank" rel="noreferrer">Open faucet <ExternalLink size={13} /></a></Button>}
            <Button size="1" color="gray" variant="outline" onClick={getStarter}>{solState.reason === 'grant_pending' ? 'Check again' : 'Retry starter SOL'}</Button>
            <Button size="1" color="gray" variant="ghost" onClick={() => void app.copyAddress()}>Copy wallet</Button>
          </div>
        </div>
      )}
      {solReady && (
        <>
          {failed && <Text size="2" role="alert" className="onboarding-error">{progress.step === 3 ? 'Collateral deposit' : 'Account setup'}: {progress.error}</Text>}
          <Button color="cyan" type="button" onClick={() => void startSetup()} disabled={!!app.busy || !!pending}>
            {pending ? 'Setup in progress…' : failed ? 'Retry setup' : registered ? 'Add test collateral' : 'Set up trading'}
            {!pending && <ArrowRight size={15} />}
          </Button>
          {!pending && !failed && !registered && <Text className="muted" size="1">Account creation and deposit fit in one approval when possible.</Text>}
        </>
      )}
    </div>
  )
}
