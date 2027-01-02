import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

test('야구 분석 워커에는 화면용 동작 자료를 포함하지 않는다', async () => {
  const { metafile } = await build({
    entryPoints: [fileURLToPath(new URL('../engine/worker.mjs', import.meta.url))],
    bundle: true,
    write: false,
    metafile: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    external: ['asset:*', 'onnxruntime-web/*']
  })
  const [worker] = Object.values(metafile.outputs)
  for (const [path, input] of Object.entries(worker.inputs)) {
    if (/\/web\/sport-/.test('/' + path)) assert.equal(input.bytesInOutput, 0, path)
  }
})
