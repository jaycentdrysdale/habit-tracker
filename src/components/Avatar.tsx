import { useEffect, useState } from 'react'
import { photoUrl } from '../lib/photo'

interface Props {
  name: string
  /** 'me' or the person's chat code */
  who: string
  photoVersion: string | null | undefined
  className?: string
  /** Decorative by default (the name is always shown or announced next to it). */
  alt?: string
}

/** A round profile picture, or the first letter of the name when there's no photo (or it can't load). */
export function Avatar({ name, who, photoVersion, className = '', alt }: Props) {
  const src = photoUrl(who, photoVersion)
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])

  if (src && !failed)
    return (
      <span className={`avatar avatar--photo ${className}`} aria-hidden={alt ? undefined : true}>
        <img src={src} alt={alt ?? ''} decoding="async" loading="lazy" draggable={false} onError={() => setFailed(true)} />
      </span>
    )
  return (
    <span className={`avatar ${className}`} aria-hidden={alt ? undefined : true} role={alt ? 'img' : undefined} aria-label={alt}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}
