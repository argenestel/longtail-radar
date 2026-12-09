import { Moon, Sun } from 'lucide-react'
import { toggleTheme, useTheme } from '../themeMode'

/** Switches between the light and dark themes; the choice is remembered on this device. */
export function ThemeToggle({ className = 'theme-toggle' }: { className?: string }) {
  const theme = useTheme()
  const next = theme === 'light' ? 'dark' : 'light'
  return (
    <button type="button" className={className} onClick={toggleTheme} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
    </button>
  )
}
