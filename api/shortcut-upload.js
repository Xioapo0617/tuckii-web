import crypto from 'node:crypto'
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'

// 捷徑（iOS Shortcuts）無法帶 Firebase 登入狀態，改由後端直接收圖上傳 R2。
// 需讀取原始 body（multipart / 二進位），關閉 Vercel 內建 bodyParser。
export const config = {
  api: { bodyParser: false },
}

const EXT_MAP = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

const MAX_BYTES = 20 * 1024 * 1024

async function readRawBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BYTES) {
      throw new Error('Payload too large')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseMultipart(buffer, boundary) {
  const delimiter = Buffer.from(`--${boundary}`)
  const parts = []
  let idx = buffer.indexOf(delimiter)
  while (idx !== -1) {
    let cursor = idx + delimiter.length
    if (buffer[cursor] === 45 && buffer[cursor + 1] === 45) break // 結尾分隔線 --boundary--
    if (buffer[cursor] === 13 && buffer[cursor + 1] === 10) cursor += 2
    const headerEnd = buffer.indexOf('\r\n\r\n', cursor)
    if (headerEnd === -1) break
    const headers = buffer.subarray(cursor, headerEnd).toString('utf8')
    const bodyStart = headerEnd + 4
    const nextIdx = buffer.indexOf(delimiter, bodyStart)
    if (nextIdx === -1) break
    let bodyEnd = nextIdx
    if (buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) bodyEnd -= 2
    parts.push({ headers, data: buffer.subarray(bodyStart, bodyEnd) })
    idx = nextIdx
  }
  return parts
}

function dispositionParam(headers, key) {
  const m = headers.match(new RegExp(`${key}="([^"]*)"`))
  return m ? m[1] : ''
}

function partContentType(headers) {
  const m = headers.match(/content-type:\s*([^\r\n]+)/i)
  return m ? m[1].trim().toLowerCase() : ''
}

function sniffImageType(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png'
  if (buf.length >= 6 && buf.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'image/gif'
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp'
  return ''
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_BASE_URL } =
    process.env

  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME || !R2_PUBLIC_BASE_URL) {
    return res.status(500).json({ error: 'Missing R2 environment variables' })
  }

  try {
    const raw = await readRawBody(req)
    if (!raw.length) {
      return res.status(400).json({ error: 'Empty request body' })
    }

    let imageBuffer = null
    let declaredType = ''

    const contentTypeHeader = String(req.headers['content-type'] || '')
    if (contentTypeHeader.toLowerCase().startsWith('multipart/form-data')) {
      const boundaryMatch = contentTypeHeader.match(/boundary=(?:"([^"]+)"|([^;]+))/)
      const boundary = boundaryMatch ? (boundaryMatch[1] || boundaryMatch[2]).trim() : ''
      if (!boundary) {
        return res.status(400).json({ error: 'Missing multipart boundary' })
      }
      const parts = parseMultipart(raw, boundary)
      const filePart =
        parts.find((p) => dispositionParam(p.headers, 'name') === 'file') ||
        parts.find((p) => dispositionParam(p.headers, 'filename')) ||
        parts[0]
      if (!filePart || !filePart.data.length) {
        return res.status(400).json({ error: 'No file field found in multipart body' })
      }
      imageBuffer = filePart.data
      declaredType = partContentType(filePart.headers)
    } else {
      // 直接以圖片二進位作為 body（捷徑「取得 URL 內容」的 File 模式）
      imageBuffer = raw
      declaredType = contentTypeHeader.split(';')[0].trim().toLowerCase()
    }

    const sniffed = sniffImageType(imageBuffer)
    const contentType = sniffed || (EXT_MAP[declaredType] ? declaredType : '')
    if (!contentType) {
      return res.status(415).json({ error: 'Unsupported image type' })
    }
    const ext = EXT_MAP[contentType]

    const key = `shortcut/${Date.now()}-${crypto.randomUUID()}.${ext}`

    const s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    })

    await s3.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: key,
        Body: imageBuffer,
        ContentType: contentType,
        ContentLength: imageBuffer.length,
      })
    )

    const baseUrl = R2_PUBLIC_BASE_URL.replace(/\/+$/, '')
    const imageUrl = `${baseUrl}/${key}`

    return res.status(200).json({ imageUrl })
  } catch (err) {
    console.error('shortcut-upload error:', err)
    if (err?.message === 'Payload too large') {
      return res.status(413).json({ error: 'Image too large' })
    }
    return res.status(500).json({ error: 'Failed to upload image' })
  }
}
