/** Local source and presentation time rules shared by PNG and MP4 exports. */
import { execFileSync } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'

export async function movieInput(path, info) {
  const local = resolve(path)
  const source = await stat(local)
  if (!source.isFile() || (info.bytes != null && source.size !== info.bytes))
    throw Error('기록과 연결된 동영상 크기가 다릅니다.')
  const input = [
    '-protocol_whitelist',
    'file,pipe',
    '-format_whitelist',
    'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg',
    '-i',
    local
  ]
  const meta = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'V:0',
        '-show_entries',
        'stream=duration:format=duration',
        '-of',
        'json',
        ...input
      ],
      { timeout: 20000, encoding: 'utf8' }
    )
  )
  const duration = Number(meta.streams?.[0]?.duration) || Number(meta.format?.duration)
  if (!Number.isFinite(duration) || Math.abs(duration - info.duration) > 1.5)
    throw Error('영상 길이가 기록과 다릅니다.')
  return input
}

export function selectVideo(input, info, t, fps) {
  const lead = Math.min(1, t)
  return [
    '-nostdin',
    '-v',
    'error',
    '-threads',
    '2',
    '-ss',
    String(t - lead),
    ...input,
    '-an',
    '-dn',
    '-sn',
    '-map',
    '0:V:0',
    '-vf',
    `settb=AVTB,setpts=PTS-${lead}/TB,fps=${fps}:start_time=0:round=up,scale=${info.sampleWidth}:${info.sampleHeight}:flags=bicubic`
  ]
}
