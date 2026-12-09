export type Point = { t: number; price: number; ref?: true }
export type Level = { price: number; label: string; kind: 'entry' | 'liq' | 'private' | 'exposed' | 'preview'; draggable?: boolean }
export type Tab = 'positions' | 'hidden' | 'stop' | 'public' | 'history' | 'book' | 'trades'
