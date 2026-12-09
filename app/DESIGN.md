# Shroud app: design plan (v3, Mantine)

## Brief

A perps trading screen for Solana devnet. It should read instantly as a perps terminal, as simple as
Jupiter Perps and as dense as Hyperliquid, with one thing that makes Shroud unmistakable: **your
stop is invisible to everyone but you**. Audience: hackathon judges (World, Phoenix, Solflare) and
perps traders. They give it about 60 seconds, so the screen's primary job is:

1. Open a leveraged SOL position with an encrypted stop in one click.
2. See your stop on the chart while the rest of the market can't.
3. Watch it fire privately and close the position.

## Why v1 failed

- The chart was the biggest element and showed one point on an empty plane, so the page looked dead.
- One flat mid-blue everywhere. No surface hierarchy, nothing leads the eye.
- Everything was 13–14 px. The price didn't command.
- The ticket lacked the perps vocabulary: no leverage, no margin, no "loss if hit". It read as a form.
- Nothing in the layout showed Shroud's point. Every perps app has an order book; we had empty space.

## Tokens (v3)

v2's cyanotype navy with shadcn read as a SaaS dashboard, and the user rejected it. v3 is neutral graphite
at Hyperliquid density. Hue carries meaning only. Tokens live in `src/theme.ts` (`palette`, Mantine
`createTheme`, and a `cssVariablesResolver` that exposes them as CSS variables).

| Token | Hex | Use |
|---|---|---|
| `--ground` | `#0b0d10` | app background, chart canvas |
| `--panel` | `#111418` | ticket, stop book, bottom panel, header |
| `--raised` | `#181c22` | inputs, hovered rows, menus |
| `--rule` | `#1f242b` | 1px separators, grid |
| `--text` | `#e6e8eb` | primary text, price, primary non-trade button |
| `--muted` | `#8b939e` | labels, secondary numbers |
| `--long` | `#2ebd85` | long, gains |
| `--short` | `#f6465d` | short, losses, **publicly exposed stops** |
| `--liquidation` | `#f0b90b` | liquidation only |
| `--private` | `#9db8ff` | anything private: your private stop line, encrypted rows. Dashed, no glow |

Type: IBM Plex Sans throughout with tabular figures. The "Shroud" wordmark is Plex Sans 600 with -0.02em
tracking. Scale: 11.5 labels/axis, 12.5 body/table, 15 ticket emphasis, 20 market price. Monospace only for
ciphertext hex. Radius: controls 4px, menus 8px, badges full. Rows 28px, controls 32px.

## Layout

Desktop (≥ 1200 px), a four-zone terminal:

```
┌ Shroud │ ◎ SOL-PERP  $146.56   Mark  Spread 0.5%  OI 10 SOL  Max 10x ……… [Devnet] [Connect wallet] ┐
├──────────────────────────────────────────────┬───────────────┬──────────────────────┤
│ [Your view | Watcher's view]   Price sim ▾    │  STOP BOOK    │  Long | Short         │
│                                              │  ask  146.93  │  Size [ 10 ] SOL      │
│  CHART (lightweight-charts area series)      │  mark 146.56  │  Leverage ──●── 1.5x  │
│  price lines: entry, liq, ghost (dashed glow)│  bid  146.19  │  Margin / fill / liq  │
│  public stops (coral)                        │  ─────────────│  ┌ private stop ──────┐ │
│                                              │  public stops │  │ SL | TP  $142.52 │ │
│                                              │  $145.00 ███  │  │ −1 −2 −3 −5%     │ │
│                                              │  encrypted    │  │ Loss if hit −$44 │ │
│                                              │  ▒▒▒▒▒ x2     │  └──────────────────┘ │
├──────────────────────────────────────────────┴───────────────┤  [ Long 10 SOL + SL ] │
│ Positions (1) │ Orders & stops │ What watchers see │ Activity │                       │
│ table…                                                       │                       │
└──────────────────────────────────────────────────────────────┴───────────────────────┘
```

- Tablet (820–1199): the stop book folds into a tab next to Positions; chart plus ticket stay side by side.
- Mobile (< 820): market bar, chart (300 px), ticket, tabs. Sticky Long/Short submit at the bottom.
- Alignment: numbers right-aligned in tables and the ticket; labels left-aligned. Nothing is centred
  except empty states.

## The one bold thing: the stop book

The column where every perps app puts its order book becomes a **stop book**: the stops resting on
this venue, as a hunter sees them.
- **Bid / mark / ask** at the top. These are real numbers: mark ± half-spread.
- **Public stops** (`--short`): each row shows its exact trigger price and size. Readable by anyone, this is
  what gets hunted.
- **Encrypted stops** (`--private`): one row per private stop. The price column shows a blurred bar or ciphertext,
  never a number. Your own row reads "yours" and reveals its price only in *Your view*.
- **Watcher's view** on the chart swaps your dashed ghost line for the fog band of what checks reveal,
  so the contrast is visual and immediate.

Everything else stays quiet and disciplined.

## Ticket (Jupiter-simple, Hyperliquid-precise)

- Long / Short as two large toggles; the active one takes its colour.
- Size in SOL, with a USD conversion beneath it. A **leverage slider** 1x–10x sets size from equity:
  size = equity × leverage / price. Max 10x comes from the venue's 10% initial margin.
- Rows: Entry (est.), Notional, Margin used, Liquidation price, Fees "none (mock venue)".
- private stop block, on by default: SL/TP toggle, trigger with −1/−2/−3/−5% presets, and **"Loss if hit"**
  or **"Profit if hit"** in dollars. One line of explanation: "Encrypted in your browser. Arcium nodes
  check it without seeing it."
- Submit: "Long 10 SOL with Ghost SL" in the side's colour. Disabled states say why
  ("Trigger must be below $146.93").

## Principles

1. Numbers are the interface: tabular, right-aligned, and coloured only when sign or meaning demands it.
2. Private is always pale-blue dashed; public exposure is always coral. Never mix the two.
3. No empty planes. An empty state is an instruction, and the chart always has history (persisted,
   seeded from chain where possible).
4. Motion only answers an action: toasts rise, a fired stop flashes once, the line snaps on arm. Nothing animates continuously.

## Review against the brief

- *Generic risk:* the four-zone terminal is genre convention. It is kept on purpose because the client
  asked for it, but the order book is replaced by the stop book, which no other perps app has.
- *Palette check:* not near-black plus acid green (Hyperliquid's teal / generic), and not cream plus terracotta.
  The cyanotype navy plus pale-blue ghost comes from the brand's explainer site.
- *Type check:* Plex instead of Inter or Geist. One display face, used once.
- *Removed:* the decorative coin glyph in the header, the "demo wallet" chip text inflation, and v1's
  step-number circles, which were not a real sequence once the order is one transaction.

## Component stack (use frameworks, don't hand-roll)

| Need | Use |
|---|---|
| Components | **Mantine** (`@mantine/core`, `@mantine/hooks`): SegmentedControl, NumberInput, Slider, Switch, Select, Menu, Tabs, Table, Badge, Tooltip, Button, Alert, ScrollArea, Skeleton. Themed once in `src/theme.ts`; layout through small CSS modules per region. |
| Notifications | `@mantine/notifications`, bottom-right. |
| Icons | `lucide-react`, stroke 1.5. |
| Wallet connect | `@solana/wallet-adapter-react-ui` modal (Wallet Standard autodiscovery). |
| Chart | `lightweight-charts` v5 stepped line, themed to the tokens. |

## Anti-slop checklist (from research; check before shipping)

Sources: the pixelslop pattern catalog and the Anti-AI-slop ban list (ux-skill wiki).

- No Inter or Roboto, no indigo or violet, no purple-blue gradients, no gradient text, no glassmorphism.
- No neon or cyan glow on a near-black ground. Dark is fine, but the palette is deliberate (cyanotype navy).
- Monospace only for real code: the ciphertext hex.
- Sentence case everywhere: "Connect wallet", not "Connect Wallet". No all-caps labels.
- One primary button per view (the submit). Everything else secondary or ghost.
- No identical card grids. No cards around single values. Panels are flush with rules.
- Radius by role: inputs and buttons 6px, menus and dialogs 10px, status pills full.
- Spacing varies with weight: dense tables (8px rows), roomier ticket (14px), header (10px).
- Secondary text must pass WCAG AA (4.5:1) on its surface. Check `--sub` on `--surface`.
- No decorative sparklines or charts without data. No fake numbers: every stat is real or absent.
- No continuously animating elements (pulsing dots, spinners) unless state is changing. Use skeletons shaped like the content while loading.
- Every interactive element has rest, hover, focus-visible, active and disabled states. Tooltips also work on focus.
- Motion: transform and opacity only, 120–200ms, cubic-bezier easing. No bounce, no transition-all.
- Modals only for wallet connect. Everything else stays inline.
