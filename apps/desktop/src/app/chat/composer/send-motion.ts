/**
 * One-shot composer send motion: a transient fixed overlay copy of the editor
 * collapses upward and fades out when the draft is submitted. WAAPI only — no
 * React state, no CSS transition, no permanent style on the live editor. The
 * overlay is removed on finish/cancel and guarded by a timeout so a paused
 * document timeline can never leave ghost DOM behind.
 */
export function playComposerSendMotion(editor: HTMLElement | null): void {
  let wrapper: HTMLDivElement | null = null

  try {
    if (!editor || typeof window === 'undefined') {
      return
    }

    if (typeof editor.animate !== 'function') {
      return
    }

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    if (!editor.isConnected) {
      return
    }

    if (!(editor.textContent ?? '').trim()) {
      return
    }

    const rect = editor.getBoundingClientRect()

    if (rect.width <= 0 || rect.height <= 0) {
      return
    }

    const computed = window.getComputedStyle(editor)
    const host = document.createElement('div')

    wrapper = host
    const clone = editor.cloneNode(true) as HTMLElement

    host.setAttribute('aria-hidden', 'true')
    Object.assign(host.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      zIndex: '9999',
      overflow: 'hidden',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      transformOrigin: 'center top'
    })

    const inherited: Array<[string, string]> = [
      ['font-family', computed.fontFamily],
      ['font-size', computed.fontSize],
      ['font-weight', computed.fontWeight],
      ['font-style', computed.fontStyle],
      ['line-height', computed.lineHeight],
      ['letter-spacing', computed.letterSpacing],
      ['color', computed.color],
      ['padding', computed.padding],
      ['padding-top', computed.paddingTop],
      ['padding-right', computed.paddingRight],
      ['padding-bottom', computed.paddingBottom],
      ['padding-left', computed.paddingLeft],
      ['text-align', computed.textAlign],
      ['direction', computed.direction]
    ]

    for (const [property, value] of inherited) {
      if (value) {
        host.style.setProperty(property, value)
      }
    }

    clone.removeAttribute('id')
    clone.removeAttribute('data-slot')
    clone.setAttribute('aria-hidden', 'true')
    clone.setAttribute('contenteditable', 'false')
    clone.contentEditable = 'false'
    clone.tabIndex = -1
    Object.assign(clone.style, {
      margin: '0',
      padding: '0',
      pointerEvents: 'none'
    })
    clone.scrollTop = editor.scrollTop
    clone.scrollLeft = editor.scrollLeft

    host.appendChild(clone)
    document.body.appendChild(host)

    let removed = false
    let timer: number | undefined

    const cleanup = () => {
      if (removed) {
        return
      }

      removed = true

      if (timer !== undefined) {
        window.clearTimeout(timer)
      }

      host.remove()
    }

    const animation = host.animate(
      [
        { height: `${rect.height}px`, opacity: 1, transform: 'translateY(0)' },
        { height: '0px', opacity: 0, transform: 'translateY(-0.375rem)' }
      ],
      {
        duration: 190,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        fill: 'forwards'
      }
    )

    animation.addEventListener?.('finish', cleanup)
    animation.addEventListener?.('cancel', cleanup)

    // A paused timeline (hidden window, alt-tab) never fires finish; finish it
    // or tear the overlay down directly so no ghost can linger.
    timer = window.setTimeout(() => {
      if (removed) {
        return
      }

      try {
        animation.finish?.()
      } catch {
        // Fall through to removal below.
      }

      cleanup()
    }, 450)
  } catch {
    // Motion is decorative: never break the submit path, and never leave
    // a half-built overlay behind if something threw after appending it.
    wrapper?.remove()
  }
}
