import type { KeyboardEventHandler, ReactElement, ReactNode } from 'react'
import { IconButton, Popover, Select, Text, TextField, Tooltip } from '@radix-ui/themes'
import { Info } from 'lucide-react'

const coarse = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

/** Hint on hover and focus; on touch screens (no hover) the same content opens on tap. */
export function Tip({ content, children }: { content: ReactNode; children: ReactElement }) {
  if (!coarse()) return <Tooltip content={content}>{children}</Tooltip>
  return <Popover.Root>
    <Popover.Trigger>{children}</Popover.Trigger>
    {/* Radix sizes a popover at least as wide as its trigger; a full-width row trigger would push it off-screen. */}
    <Popover.Content size="1" minWidth="0" maxWidth="min(280px, calc(100vw - 24px))" className="tap-tip"><Text size="2">{content}</Text></Popover.Content>
  </Popover.Root>
}

export function Help({ text, label }: { text: string; label: string }) {
  return <Tip content={text}><IconButton type="button" size="1" variant="ghost" color="gray" aria-label={label} className="help-button"><Info size={13} aria-hidden="true" /></IconButton></Tip>
}

export function DecimalField({ id, value, unit, onChange, invalid, describedBy, label, unitControl, onFocus, onBlur, onKeyDown }: {
  id: string; value: string; unit: string; onChange: (value: string) => void; invalid?: boolean; describedBy?: string; label?: string; unitControl?: ReactNode
  onFocus?: () => void; onBlur?: () => void; onKeyDown?: KeyboardEventHandler<HTMLInputElement>
}) {
  return (
    <TextField.Root id={id} size="3" color="gray" variant="surface" className="decimal-field" type="text" inputMode="decimal"
      autoComplete="off" spellCheck={false} value={value} aria-invalid={invalid} aria-describedby={describedBy}
      onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}
      onChange={(event) => { const next = event.currentTarget.value; if (/^\d*\.?\d*$/.test(next)) onChange(next) }}>
      {label && <TextField.Slot side="left" className="label"><label htmlFor={id}>{label}</label></TextField.Slot>}
      <TextField.Slot side="right" className="field-unit" aria-hidden={unitControl ? undefined : true}>{unitControl ?? unit}</TextField.Slot>
    </TextField.Root>
  )
}

export function Choice({ id, value, onChange, options }: { id: string; value: string; onChange: (value: string) => void; options: [string, string][] }) {
  return (
    <Select.Root value={value} onValueChange={onChange} size="2">
      <Select.Trigger id={id} color="gray" variant="surface" />
      <Select.Content color="gray" variant="soft" position="popper">
        {options.map(([key, name]) => <Select.Item key={key} value={key}>{name}</Select.Item>)}
      </Select.Content>
    </Select.Root>
  )
}
