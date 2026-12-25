import type { ChatImage } from '../types/xiaoqi'

export function compressImage(file: File): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type || '')) {
      reject(new Error('请选图片文件'))
      return
    }

    const objectUrl = URL.createObjectURL(file)
    const image = new Image()

    image.onload = () => {
      try {
        const max = 1400
        let width = image.naturalWidth || 1
        let height = image.naturalHeight || 1
        const scale = Math.min(1, max / Math.max(width, height))
        width = Math.max(1, Math.round(width * scale))
        height = Math.max(1, Math.round(height * scale))

        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('浏览器不支持图片压缩')
        context.fillStyle = '#fff'
        context.fillRect(0, 0, width, height)
        context.drawImage(image, 0, 0, width, height)

        let quality = 0.86
        let data = canvas.toDataURL('image/jpeg', quality)
        while (data.length > 1_450_000 && quality > 0.5) {
          quality -= 0.08
          data = canvas.toDataURL('image/jpeg', quality)
        }

        if (data.length > 1_450_000) {
          canvas.width = Math.max(1, Math.round(width * 0.72))
          canvas.height = Math.max(1, Math.round(height * 0.72))
          const smallerContext = canvas.getContext('2d')
          if (!smallerContext) throw new Error('浏览器不支持图片压缩')
          smallerContext.fillStyle = '#fff'
          smallerContext.fillRect(0, 0, canvas.width, canvas.height)
          smallerContext.drawImage(image, 0, 0, canvas.width, canvas.height)
          data = canvas.toDataURL('image/jpeg', 0.62)
        }
        if (data.length > 1_450_000) throw new Error('图片压不到 1.5MB，换一张小点的')

        const thumbWidth = Math.max(1, Math.round(width > height ? 360 : (width / height) * 360))
        const thumbHeight = Math.max(1, Math.round(height > width ? 360 : (height / width) * 360))
        const thumbCanvas = document.createElement('canvas')
        thumbCanvas.width = thumbWidth
        thumbCanvas.height = thumbHeight
        const thumbContext = thumbCanvas.getContext('2d')
        if (!thumbContext) throw new Error('浏览器不支持图片压缩')
        thumbContext.fillStyle = '#fff'
        thumbContext.fillRect(0, 0, thumbWidth, thumbHeight)
        thumbContext.drawImage(image, 0, 0, thumbWidth, thumbHeight)

        resolve({
          data,
          thumb: thumbCanvas.toDataURL('image/jpeg', 0.72),
          name: file.name || '图片',
          size: file.size || 0,
        })
      } catch (error) {
        reject(error)
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('这张图读不出来'))
    }
    image.src = objectUrl
  })
}
