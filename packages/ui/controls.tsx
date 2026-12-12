import { useLayoutEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { X, Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { brand } from './brand.ts'

export function Mark({ label = false }: { label?: boolean }) {
  return (
    <span className="mark">
      <img
        className="lightMark"
        width="36"
        height="36"
        src={brand.logo}
        alt={label ? '' : brand.name}
      />
      <img
        className="darkMark"
        width="36"
        height="36"
        src={brand.darkLogo}
        alt={label ? '' : brand.name}
      />
      {label && brand.name}
    </span>
  )
}
export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" title={label} aria-label={label} className={'icon ' + className} {...rest}>
      {children}
    </button>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null),
    heading = useId()
  useLayoutEffect(() => {
    const el = ref.current!
    const opener = document.activeElement
    el.showModal()
    const focus = el.querySelector<HTMLElement>('[data-focus]')
    if (focus) {
      focus.focus()
      if (focus instanceof HTMLInputElement) focus.select()
    }
    return () => {
      // Passive cleanup happens after removal, too late for WebView2 to restore focus.
      el.close()
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        !opener.matches(':disabled') &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          el.contains(document.activeElement))
      )
        opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const b = ref.current.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close()
        }
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        <IconButton label="Close" onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="dialogBody">{children}</div>
    </dialog>
  )
}
export function CopyValue({ value }: { value: string }) {
  const [status, set] = useState('')
  return (
    <div className="copy">
      <code>{value}</code>
      <IconButton
        label="Copy"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            set('Copied')
          } catch {
            set('Select the text to copy it.')
          }
        }}
      >
        {status === 'Copied' ? <Check /> : <Copy />}
      </IconButton>
      <small role="status">{status}</small>
    </div>
  )
}
export function Loading({ label = 'Opening workspace…' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <Mark />
      {label}
    </div>
  )
}
export function Danger({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null
}
