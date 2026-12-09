import { useShroudEngine } from './useShroudEngine'
import { useOrderTicket } from './useOrderTicket'
import { useOnboarding } from './useOnboarding'

export function useShroud() {
  const engine = useShroudEngine()
  const onboarding = useOnboarding(engine)
  const ticket = useOrderTicket(engine, onboarding.suggestTrade)
  return { ...engine, ...ticket, onboarding, airdropOwner: onboarding.airdropOwner }
}

export type Shroud = ReturnType<typeof useShroud>
