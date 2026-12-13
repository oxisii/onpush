import { AVATAR_MAX_BYTES, AVATAR_SIZE, avatarCropRect, isAvatarMimeType } from "./avatar"

const QUALITY = 0.86

async function loadBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file)
  } catch {
    return await new Promise<ImageBitmap>((resolve, reject) => {
      const url = URL.createObjectURL(file)
      const img = new Image()
      img.onload = () => {
        URL.revokeObjectURL(url)
        createImageBitmap(img).then(resolve, () => reject(new Error("图片读取失败")))
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        reject(new Error("图片读取失败"))
      }
      img.src = url
    })
  }
}

export async function prepareAvatarImage(file: File): Promise<string> {
  if (!isAvatarMimeType(file.type)) throw new Error("仅支持 PNG、JPEG 或 WebP 图片")
  if (file.size > AVATAR_MAX_BYTES) throw new Error("图片过大，请控制在 2MB 以内")
  const bitmap = await loadBitmap(file)
  try {
    const rect = avatarCropRect(bitmap.width, bitmap.height)
    const canvas = document.createElement("canvas")
    canvas.width = AVATAR_SIZE
    canvas.height = AVATAR_SIZE
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("图片处理失败")
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE)
    ctx.drawImage(bitmap, rect.sx, rect.sy, rect.size, rect.size, 0, 0, AVATAR_SIZE, AVATAR_SIZE)
    return canvas.toDataURL("image/jpeg", QUALITY)
  } finally {
    bitmap.close()
  }
}
