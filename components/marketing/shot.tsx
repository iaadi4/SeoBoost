import { Lock } from 'lucide-react'
import Image, { type StaticImageData } from 'next/image'
import { cn } from '@/lib/utils'

/**
 * A screenshot of the product. Every file under public/shots is captured
 * from the live sample report by scripts/capture-marketing-shots.mjs, at
 * twice the size it is captured at, so `width` here is in CSS pixels of the
 * original screen and keeps the text at a readable scale.
 */
export function Shot({
  src,
  alt,
  width,
  className,
  wrapClassName,
  fluid = false,
  priority = false,
}: {
  src: StaticImageData
  alt: string
  /** Width to draw it at, in px. Defaults to the size it was captured at. */
  width?: number
  className?: string
  /** Wraps the picture in a block with these classes, e.g. side padding. */
  wrapClassName?: string
  /** Shrink to fit a narrower column instead of running off its edge. */
  fluid?: boolean
  priority?: boolean
}) {
  const natural = src.width / 2
  const shown = width ?? natural
  const image = (
    <Image
      src={src}
      alt={alt}
      width={shown}
      height={Math.round((src.height / src.width) * shown)}
      sizes={`${shown}px`}
      quality={90}
      placeholder="blur"
      priority={priority}
      draggable={false}
      style={fluid ? { width: '100%', maxWidth: shown } : { width: shown }}
      className={cn(
        'block h-auto select-none',
        !fluid && 'max-w-none',
        className
      )}
    />
  )
  return wrapClassName ? <div className={wrapClassName}>{image}</div> : image
}

/** A plain browser window around a full-screen shot. */
export function BrowserFrame({
  address,
  children,
  className,
}: {
  /** Where the page in the picture actually lives. */
  address: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-[14px] bg-background text-left',
        className
      )}
    >
      <div className="flex items-center gap-3 border-b border-border bg-card px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </span>
        <span className="mx-auto flex h-7 w-full max-w-sm items-center justify-center gap-1.5 truncate rounded-md bg-muted px-3 font-mono text-[11.5px] text-muted-foreground">
          <Lock className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{address}</span>
        </span>
        <span className="hidden w-[52px] sm:block" aria-hidden />
      </div>
      {children}
    </div>
  )
}
