import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'

export const output = new URL('../out/broadcast/', import.meta.url)
const model = new URL('models/movenet-multipose.onnx', output)
const binary = new URL('./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url)
const ball = new URL('./engine/ball.onnx', import.meta.url)
const jersey = new URL('./engine/jersey.onnx', import.meta.url)
const roles = new URL('./engine/roles.bin', import.meta.url)
const url =
  'https://huggingface.co/Xenova/movenet-multipose-lightning/resolve/8506174df310cf154b97352afa98d1ea4b1e4b47/onnx/model.onnx'
const checksum = '60f724a56f0119d22d2afcf530019db307c77d4ea598eb5bd53bb65afe93930d'

// RTMO-s from OpenMMLab (Apache-2.0), published as a zip around one ONNX file.
export const playersModel = new URL('models/rtmo-s.onnx', output)
const playersUrl =
  'https://download.openmmlab.com/mmpose/v1/projects/rtmo/onnx_sdk/rtmo-s_8xb32-600e_body7-640x640-dac2bf74_20231211.zip'
const playersChecksum = 'd0703d40d19f3921da51ae725402d5fdae4d2478c7442072d3101bd396f370d8'
// The browser runs RTMO on the GPU, so its worker needs the WebGPU runtime.
const gpuBinary = new URL(
  './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
  import.meta.url
)

export function unzipOnnx(zip) {
  let at = zip.length - 22
  while (at >= 0 && zip.readUInt32LE(at) !== 0x06054b50) at--
  if (at < 0) throw new Error('모델 압축 파일이 아닙니다.')
  let entry = zip.readUInt32LE(at + 16)
  for (let i = zip.readUInt16LE(at + 10); i > 0; i--) {
    const [name, extra, comment] = [28, 30, 32].map((k) => zip.readUInt16LE(entry + k))
    if (zip.toString('utf8', entry + 46, entry + 46 + name).endsWith('.onnx')) {
      const local = zip.readUInt32LE(entry + 42)
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(from, from + zip.readUInt32LE(entry + 20))
      return zip.readUInt16LE(entry + 10) ? inflateRawSync(data) : Buffer.from(data)
    }
    entry += 46 + name + extra + comment
  }
  throw new Error('압축 파일에 모델이 없습니다.')
}
export async function playerWeights(download = false) {
  let data
  try {
    data = await readFile(playersModel)
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    if (!download) throw new Error('선수 모델이 없습니다. 먼저 npm run build:vision을 실행하세요.')
    const res = await fetch(playersUrl, { signal: AbortSignal.timeout(300000) })
    if (!res.ok) throw new Error('RTMO 다운로드 실패 · ' + res.status)
    data = unzipOnnx(Buffer.from(await res.arrayBuffer()))
  }
  if (createHash('sha256').update(data).digest('hex') !== playersChecksum)
    throw new Error('RTMO 모델 파일이 일치하지 않습니다.')
  if (download) await writeFile(playersModel, data)
  return data
}

export const ballWeights = () => readFile(ball)
export const roleWeights = () => readFile(roles)

async function weights(download) {
  let data,
    downloaded = false
  try {
    data = await readFile(model)
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    if (!download) throw new Error('동작 모델이 없습니다. 먼저 npm run build:vision을 실행하세요.')
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
    if (!res.ok) throw new Error('MoveNet 다운로드 실패 · ' + res.status)
    data = Buffer.from(await res.arrayBuffer())
    downloaded = true
  }
  if (createHash('sha256').update(data).digest('hex') !== checksum)
    throw new Error('MoveNet 모델 파일이 일치하지 않습니다.')
  if (downloaded) await writeFile(model, data)
  return data
}
export async function localAssets() {
  return Promise.all([weights(false), readFile(binary), readFile(jersey)])
}

export async function prepareVision() {
  await mkdir(new URL('models/', output), { recursive: true })
  const files = {
    'asset:weights': await weights(true),
    'asset:ball': await readFile(ball),
    'asset:roles': await readFile(roles),
    'asset:players': await playerWeights(true),
    'asset:wasm': await readFile(gpuBinary),
    'asset:jersey': await readFile(jersey)
  }
  const worker = await build({
    entryPoints: [fileURLToPath(new URL('./engine/worker.mjs', import.meta.url))],
    bundle: true,
    write: false,
    // The same self-contained bundle runs as an HTTP module and as a
    // classic Blob worker in standalone files. Use the worker's own URL
    // for ONNX runtime references so the payload needs no module syntax.
    format: 'iife',
    define: { 'import.meta.url': 'globalThis.location.href' },
    platform: 'browser',
    target: 'es2022',
    minify: true,
    plugins: [
      {
        name: 'local-vision-files',
        setup({ onResolve, onLoad, resolve }) {
          // One runtime for all models: its CPU backend still runs MoveNet.
          onResolve({ filter: /^onnxruntime-web\/wasm$/ }, (args) =>
            resolve('onnxruntime-web/webgpu', { kind: args.kind, resolveDir: args.resolveDir })
          )
          onResolve({ filter: /^asset:/ }, (args) => ({ path: args.path, namespace: 'inline' }))
          onLoad({ filter: /.*/, namespace: 'inline' }, (args) => ({
            contents: files[args.path],
            loader: 'binary'
          }))
        }
      }
    ]
  })
  const license = await Promise.all(
    ['ONNX-Runtime', 'Apache-2.0'].map((name) =>
      readFile(new URL('./licenses/' + name + '.txt', import.meta.url), 'utf8')
    )
  )
  const js =
    '/*! ONNX Runtime Web\n' +
    license[0] +
    '\nMoveNet MultiPose Lightning · Google / Xenova\nRTMO-s · OpenMMLab\n' +
    license[1] +
    '\n*/\n' +
    worker.outputFiles[0].text
  if (/<\/script/i.test(js)) throw new Error('분석 모듈을 HTML에 넣을 수 없습니다.')
  await writeFile(new URL('vision-worker.mjs', output), js)
  return js
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const worker = await prepareVision()
  console.log('동작 분석 모듈 준비 완료 · ' + (worker.length / 1048576).toFixed(1) + ' MB')
}
