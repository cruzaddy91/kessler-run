// The trained pilot's forward pass: a small MLP read from weights exported out of the ONNX file.
//
// Intent. The shipped model is three dense layers with tanh between them (64 by 64 hidden, 9
// logits), about 10,000 multiply-adds per decision. A forward pass that size is a few lines of
// TypeScript, so the browser needs no ONNX runtime, no WebAssembly, and no Content Security Policy
// change (ADR 0010). ai/scripts/export_web.py refuses any graph that is not this exact chain, so the
// code here cannot silently run a different architecture. Sums run in float64; the logits match
// ONNX Runtime's float32 within 1e-4, and the chosen actions match exactly on the contract fixture.

export type Layer = { in: number; out: number; activation: 'tanh' | 'none'; weight: string; bias: string }

export type WeightsFile = {
  schema: number
  model: string
  onnxSha256: string
  weightsSha256: string
  frameSkip: number
  inputSize: number
  heads: number[]
  layers: Layer[]
}

type Dense = { in: number; out: number; tanh: boolean; w: Float32Array; b: Float32Array }

/** Little-endian float32 from base64, independent of the platform's byte order. */
export function decodeF32(b64: string): Float32Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const view = new DataView(bytes.buffer)
  const out = new Float32Array(bytes.length / 4)
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}

export class Policy {
  readonly model: string
  readonly frameSkip: number
  readonly heads: readonly number[]
  private readonly layers: Dense[]
  private readonly bufs: Float64Array[]

  constructor(file: WeightsFile) {
    if (file.schema !== 1) throw new Error(`unknown weights schema ${file.schema}`)
    this.model = file.model
    this.frameSkip = file.frameSkip
    this.heads = file.heads
    let width = file.inputSize
    this.layers = file.layers.map((L) => {
      if (L.in !== width) throw new Error('layer sizes do not chain')
      const w = decodeF32(L.weight)
      const b = decodeF32(L.bias)
      if (w.length !== L.in * L.out || b.length !== L.out) throw new Error('weight sizes do not match the layer')
      width = L.out
      return { in: L.in, out: L.out, tanh: L.activation === 'tanh', w, b }
    })
    if (width !== file.heads.reduce((a, b) => a + b, 0)) throw new Error('output size does not match the heads')
    this.bufs = this.layers.map((L) => new Float64Array(L.out))
  }

  /** The raw logits for one observation. The returned array is reused by the next call. */
  logits(obs: ArrayLike<number>): Float64Array {
    let x: ArrayLike<number> = obs
    for (let l = 0; l < this.layers.length; l++) {
      const L = this.layers[l]!
      const y = this.bufs[l]!
      // ONNX Gemm with transB=1: y = x W^T + b, W stored as [out][in].
      for (let o = 0; o < L.out; o++) {
        let acc = L.b[o]!
        const row = o * L.in
        for (let i = 0; i < L.in; i++) acc += x[i]! * L.w[row + i]!
        y[o] = L.tanh ? Math.tanh(acc) : acc
      }
      x = y
    }
    return this.bufs[this.bufs.length - 1]!
  }

  /** The deterministic action: argmax of each head, first index on ties (numpy's rule). */
  act(obs: ArrayLike<number>): number[] {
    const z = this.logits(obs)
    const action: number[] = []
    let start = 0
    for (const size of this.heads) {
      let best = 0
      for (let k = 1; k < size; k++) if (z[start + k]! > z[start + best]!) best = k
      action.push(best)
      start += size
    }
    return action
  }
}
