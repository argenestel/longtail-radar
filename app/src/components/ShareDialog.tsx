import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Flex, IconButton, Text } from '@radix-ui/themes'
import { Copy, Download, Share2, X } from 'lucide-react'
import { notifications } from '../notifications'
import { canvasBlob, drawShareCard, loadShareFonts, type ShareTrade } from '../shareCard'

const EVENT = 'shroud:share-trade'
const fileName = (trade: ShareTrade) => `shroud-${trade.market.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-pnl.png`

/** Opens the share dialog for a trade, from anywhere (toast actions, position rows). */
export function openShare(trade: ShareTrade) {
  window.dispatchEvent(new CustomEvent<ShareTrade>(EVENT, { detail: trade }))
}

/** Mounted once: renders the PnL card and offers copy, download and the system share sheet. */
export function ShareHost() {
  const [trade, setTrade] = useState<ShareTrade | null>(null)
  const [ready, setReady] = useState(false)
  // The PNG is made right after drawing, so Share and Download run inside the click (iOS needs the user gesture).
  const [image, setImage] = useState<File | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const open = (event: Event) => { setReady(false); setImage(null); setTrade((event as CustomEvent<ShareTrade>).detail) }
    window.addEventListener(EVENT, open)
    return () => window.removeEventListener(EVENT, open)
  }, [])
  useEffect(() => {
    if (!trade) return
    let active = true
    // Wait for the brand font, then a frame for the dialog's canvas, before drawing.
    void loadShareFonts().then(() => requestAnimationFrame(() => {
      if (!active || !canvas.current) return
      drawShareCard(canvas.current, trade)
      setReady(true)
      void canvasBlob(canvas.current).then((blob) => { if (active) setImage(new File([blob], fileName(trade), { type: 'image/png' })) }, () => undefined)
    }))
    return () => { active = false }
  }, [trade])

  const copyImage = async (current: ShareTrade) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasBlob(canvas.current!) })])
      notifications.show({ message: 'Image copied', color: 'long' })
    } catch {
      try { await navigator.clipboard.writeText(current.link); notifications.show({ message: 'This browser cannot copy images. Link copied instead.' }) }
      catch { notifications.show({ message: 'Could not copy. Download the image instead.', color: 'short' }) }
    }
  }
  const download = (current: ShareTrade, file: File) => {
    const url = URL.createObjectURL(file)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName(current)
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }
  const share = async (current: ShareTrade, file: File) => {
    const text = `${current.side} ${current.market} on Shroud`
    try {
      const withFile = { files: [file], text, url: current.link }
      await navigator.share(navigator.canShare?.(withFile) ? withFile : { text, url: current.link })
    } catch (error) {
      if ((error as Error).name !== 'AbortError') notifications.show({ message: 'Sharing is not available here. Copy or download the image.', color: 'short' })
    }
  }
  const canShare = typeof navigator.share === 'function'
  return (
    <Dialog.Root open={!!trade} onOpenChange={(open) => { if (!open) setTrade(null) }}>
      <Dialog.Content className="share-dialog" maxWidth="760px" aria-describedby={undefined} onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}>
        <Flex justify="between" align="center">
          <Dialog.Title size="4" mb="0">Share this trade</Dialog.Title>
          <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close"><X size={18} /></IconButton></Dialog.Close>
        </Flex>
        <div className="share-preview" data-ready={ready || undefined}>
          <canvas ref={canvas} role="img" aria-label={trade ? `${trade.side} ${trade.market}: ${trade.pnl < 0 ? '−' : '+'}$${Math.abs(trade.pnl).toFixed(2)}` : undefined} />
        </div>
        <Text as="p" size="1" mt="2" className="muted">{trade?.link.includes('#proofs') ? 'The card links to this stop’s zero-leak proof, with your referral code.' : 'The card links to your profile with your referral code.'}</Text>
        {trade && <Flex gap="2" mt="3" wrap="wrap" justify="end">
          <Button variant="soft" color="gray" disabled={!ready} onClick={() => void copyImage(trade)}><Copy size={14} />Copy image</Button>
          <Button variant="soft" color="gray" disabled={!image} onClick={() => { if (image) download(trade, image) }}><Download size={14} />Download</Button>
          {canShare && <Button disabled={!image} highContrast onClick={() => { if (image) void share(trade, image) }}><Share2 size={14} />Share</Button>}
        </Flex>}
      </Dialog.Content>
    </Dialog.Root>
  )
}
