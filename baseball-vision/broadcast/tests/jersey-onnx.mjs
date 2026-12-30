// Encode the synthetic shirt digit model as a small convolutional graph.
// The runtime uses the same local WASM instance as the pose detector.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { onnx } = require('../node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js')
const [source, target] = process.argv.slice(2)
const params = JSON.parse(readFileSync(source, 'utf8'))
const tensor = (name, dims) => ({
  name,
  type: {
    tensorType: {
      elemType: 1,
      shape: { dim: dims.map((d) => (d ? { dimValue: d } : { dimParam: 'batch' })) }
    }
  }
})
const graph = {
  name: 'uniform',
  node: [],
  initializer: [],
  input: [tensor('image', [0, 1, 56, 72])],
  output: [tensor('logits', [0, 15, 9, 13])]
}
let previous = 'image',
  nc = 1
for (const [i, [scale, values]] of params.entries()) {
  const k = [4, 3, 5, 1][i],
    s = [2, 2, 1, 1][i],
    count = values.length / (1 + k * k * nc)
  if (!Number.isInteger(count) || count <= 0) throw Error('invalid shape')
  const out = 'c' + i,
    filter = 'w' + i,
    bias = 'b' + i
  const all = new Float32Array(values.length)
  let pos = 0
  for (let o = 0; o < count; o++)
    for (let y = 0; y < k; y++)
      for (let x = 0; x < k; x++)
        for (let input = 0; input < nc; input++) {
          all[((o * nc + input) * k + y) * k + x] = values[pos++] * scale
        }
  for (let j = pos; j < values.length; j++) all[j] = values[j] * scale
  const raw = new Uint8Array(all.buffer)
  graph.initializer.push(
    { name: filter, dims: [count, nc, k, k], dataType: 1, rawData: raw.subarray(0, pos * 4) },
    { name: bias, dims: [count], dataType: 1, rawData: raw.subarray(pos * 4) }
  )
  const output = i === params.length - 1 ? 'logits' : 'pre' + i
  graph.node.push({
    opType: 'Conv',
    input: [previous, filter, bias],
    output: [output],
    attribute: [
      { name: 'strides', type: 7, ints: [s, s] },
      { name: 'kernel_shape', type: 7, ints: [k, k] }
    ]
  })
  if (i < params.length - 1) graph.node.push({ opType: 'Relu', input: [output], output: [out] })
  nc = count
  previous = out
}
const model = { irVersion: 8, opsetImport: [{ version: 13 }], producerName: 'bbvision', graph }
const error = onnx.ModelProto.verify(model)
if (error) throw Error(error)
const bytes = onnx.ModelProto.encode(model).finish()
writeFileSync(target, bytes)
