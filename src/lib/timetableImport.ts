export interface PreparedImage {
  dataUrl: string
  width: number
  height: number
  bytes: number
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片打不开，换 JPG / PNG / WebP 再试'))
    }
    image.src = url
  })
}

function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return dataUrl.length
  return Math.ceil((dataUrl.length - comma - 1) * 0.75)
}

/**
 * 课表截图优先转 PNG（文字边缘不糊），PNG 超限才退回 JPEG；
 * 长边 1600、接口单张图 base64 上限 1.5MB，超了再逐级降尺寸。
 */
export async function prepareTimetableImage(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  if (file.size > 15 * 1024 * 1024) throw new Error('图片太大，请压到 15MB 以内')
  const image = await loadImage(file)
  const attempts = [
    { side: 1600, quality: 0.9 },
    { side: 1400, quality: 0.86 },
    { side: 1200, quality: 0.8 },
    { side: 1000, quality: 0.72 },
  ]
  let last: PreparedImage | null = null
  for (const attempt of attempts) {
    const scale = Math.min(1, attempt.side / Math.max(image.naturalWidth, image.naturalHeight))
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持图片处理')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    const png = canvas.toDataURL('image/png')
    if (png.length <= 1_400_000) {
      return { dataUrl: png, width, height, bytes: dataUrlBytes(png) }
    }
    const jpeg = canvas.toDataURL('image/jpeg', attempt.quality)
    last = { dataUrl: jpeg, width, height, bytes: dataUrlBytes(jpeg) }
    if (jpeg.length <= 1_400_000) return last
  }
  throw new Error(`图片压缩后仍有 ${formatFileSize(last?.bytes || 0)}，超过模型限制，请截小一点再试`)
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export async function readTextTimetableFile(file: File): Promise<string> {
  const text = await file.text()
  if (!text.trim()) throw new Error('文件里没有文字')
  return text
}
