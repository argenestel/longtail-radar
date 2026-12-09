import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { Theme } from '@radix-ui/themes'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'
import { errText } from './format'
import { notifications } from './notifications'
// Radix Themes without the colour scales we never use (styles.css ships all 30). Add a scale here before using a new
// color prop: gray (accent), sand (grays), cyan (private), amber (warnings), jade / tomato (order buttons).
import '@radix-ui/themes/tokens/base.css'
import '@radix-ui/themes/tokens/colors/gray.css'
import '@radix-ui/themes/tokens/colors/sand.css'
import '@radix-ui/themes/tokens/colors/cyan.css'
import '@radix-ui/themes/tokens/colors/amber.css'
import '@radix-ui/themes/tokens/colors/jade.css'
import '@radix-ui/themes/tokens/colors/tomato.css'
import '@radix-ui/themes/components.css'
import '@radix-ui/themes/utilities.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App'
import { RPC_URL } from './config'
import { CONNECTION_CONFIG } from './rpc'
import { useMobileLayout } from './hooks/useMobileLayout'
import { useTheme } from './themeMode'

// Wallets are discovered through the Wallet Standard.
export default function TerminalRoot() {
  const mobile = useMobileLayout()
  const theme = useTheme()
  return (
    <Theme appearance={theme} grayColor="sand" accentColor="gray" radius="small" scaling="100%">
      <ConnectionProvider endpoint={RPC_URL} config={CONNECTION_CONFIG}>
        <WalletProvider wallets={[]} autoConnect onError={(error) => notifications.show({ title: 'Wallet', message: errText(error), color: 'short', autoClose: 6000 })}>
          <WalletModalProvider>
            <App />
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
      {createPortal(
        <Theme asChild hasBackground={false}>
          <div className="toast-portal">{/* Desktop toasts sit top right, below the header, so they never cover the order ticket's submit button. */}
          <Toaster theme={theme} position={mobile ? 'top-center' : 'top-right'} offset={mobile ? undefined : { top: 112, right: 16 }} /></div>
        </Theme>, document.body,
      )}
    </Theme>
  )
}
