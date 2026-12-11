// Keyboard and touch input, reduced to the simulation's input bits.
//
// Intent. The simulation sees one small bitmask per tick. Keys and touch pads each keep a set of what
// is held, and any change sends the combined mask to the worker. Presses also send a one-tick pulse,
// so a tap shorter than a tick (16.7 ms) still turns, fires, or raises the shield once.

import { INPUT } from '../sim/index.ts'

const KEY_BITS: Record<string, number> = {
  ArrowLeft: INPUT.LEFT,
  KeyA: INPUT.LEFT,
  ArrowRight: INPUT.RIGHT,
  KeyD: INPUT.RIGHT,
  ArrowUp: INPUT.THRUST,
  KeyW: INPUT.THRUST,
  Space: INPUT.FIRE,
  ArrowDown: INPUT.SHIELD,
  KeyS: INPUT.SHIELD,
  ShiftLeft: INPUT.SHIELD,
  ShiftRight: INPUT.SHIELD,
}

function isTextField(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)
}

export type InputHandlers = {
  /** Called whenever the held mask changes. */
  bits(held: number): void
  pulse(bits: number): void
  /** Enter, or Space outside of play, starts or restarts. */
  confirm(): void
  pause(): void
  mute(): void
  /** True while a game is running and not paused; game keys are ignored otherwise. */
  active(): boolean
}

export class Input {
  private readonly keys = new Map<string, number>()
  /** Pointer id to bit, one entry per finger on a pad. */
  private readonly pointers = new Map<number, number>()
  private lastSent = -1
  private readonly h: InputHandlers

  constructor(handlers: InputHandlers, pads: HTMLElement) {
    this.h = handlers
    window.addEventListener('keydown', (e) => this.onKeyDown(e))
    window.addEventListener('keyup', (e) => this.onKeyUp(e))
    // Losing focus would otherwise leave keys stuck down.
    window.addEventListener('blur', () => this.releaseAll())
    for (const pad of pads.querySelectorAll<HTMLElement>('[data-bit]')) this.bindPad(pad)
  }

  get held(): number {
    let b = 0
    for (const v of this.keys.values()) b |= v
    for (const v of this.pointers.values()) b |= v
    return b
  }

  releaseAll(): void {
    this.keys.clear()
    this.pointers.clear()
    for (const el of document.querySelectorAll('.pad-btn.is-down')) el.classList.remove('is-down')
    this.sync()
  }

  private sync(): void {
    const b = this.held
    if (b !== this.lastSent) {
      this.lastSent = b
      this.h.bits(b)
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    // Typing a name on the game-over screen must not pause, mute, or restart the game.
    if (isTextField(e.target)) return
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (!e.repeat) this.h.pause()
      e.preventDefault()
      return
    }
    if (e.code === 'KeyM') {
      if (!e.repeat) this.h.mute()
      return
    }
    if (e.code === 'Enter' || (e.code === 'Space' && !this.h.active())) {
      // Let a focused button handle its own activation; otherwise treat it as start.
      const onButton = document.activeElement instanceof HTMLButtonElement
      if (!e.repeat && !onButton) {
        e.preventDefault()
        this.h.confirm()
      }
      return
    }
    const bit = KEY_BITS[e.code]
    if (bit === undefined) return
    e.preventDefault() // arrows and space must not scroll the page
    if (!this.h.active()) return
    if (!e.repeat) {
      this.keys.set(e.code, bit)
      this.h.pulse(bit)
      this.sync()
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (this.keys.delete(e.code)) this.sync()
  }

  private bindPad(el: HTMLElement): void {
    const bit = Number(el.dataset.bit)
    const release = (e: PointerEvent): void => {
      if (!this.pointers.delete(e.pointerId)) return
      if (![...this.pointers.values()].includes(bit)) el.classList.remove('is-down')
      this.sync()
    }
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (!this.h.active()) return
      // Capture keeps the release on this pad even if the finger slides off it. It throws if the
      // pointer is already gone (a very fast tap), which is harmless here.
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        // Nothing to capture; pointerup still clears the pad.
      }
      this.pointers.set(e.pointerId, bit)
      el.classList.add('is-down')
      this.h.pulse(bit)
      this.sync()
    })
    el.addEventListener('pointerup', release)
    el.addEventListener('pointercancel', release)
    el.addEventListener('lostpointercapture', release)
    // Long presses must not open the context menu or select text.
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }
}
