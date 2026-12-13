const COLORS = [
    '#2196F3', // 蓝色
    '#009688', // 青色
    '#9C27B0', // 紫色
    '#F44336', // 红色
    '#673AB7', // 深紫色
    '#3F51B5', // 靛蓝
    '#4CAF50', // 绿色
    '#FF5722', // 深橙
    '#795548', // 棕色
    '#607D8B', // 蓝灰
  ];
  
  export function generateAvatarUrl(name: string): string {
    const initial = name[0].toUpperCase();
    
    const colorIndex = Array.from(name).reduce(
      (acc, char) => acc + char.charCodeAt(0), 0
    ) % COLORS.length;
    
    const backgroundColor = COLORS[colorIndex];
    
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
        <rect width="100" height="100" fill="${backgroundColor}"/>
        <text 
          x="50%" 
          y="50%" 
          fill="white" 
          font-family="system-ui, -apple-system, sans-serif" 
          font-size="45" 
          font-weight="500"
          text-anchor="middle"
          alignment-baseline="central"
          dominant-baseline="central"
          style="text-transform: uppercase"
        >
          ${initial}
        </text>
      </svg>
    `.trim();
  
    const encoder = new TextEncoder();
    const bytes = encoder.encode(svg);
    const base64 = Buffer.from(bytes).toString('base64');
    
    return `data:image/svg+xml;base64,${base64}`;
  }

export const AVATAR_MAX_CHARS = 400 * 1024

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024

export const AVATAR_SIZE = 256

export const AVATAR_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"]

export function isAvatarMimeType(type: string): boolean {
  return AVATAR_MIME_TYPES.includes(type)
}

export function avatarCropRect(width: number, height: number): { sx: number; sy: number; size: number } {
  const size = Math.max(1, Math.round(Math.min(width, height)))
  return { sx: Math.round((width - size) / 2), sy: Math.round((height - size) / 2), size }
}

const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$/

export function parseAvatarDataUrl(image: string): { ok: true; dataUrl: string } | { ok: false; error: string } {
  if (image.length > AVATAR_MAX_CHARS) return { ok: false, error: "图片过大，请换一张" }
  const match = DATA_URL_RE.exec(image)
  if (!match) {
    if (/^data:image\/(png|jpeg|webp);base64,/.test(image)) return { ok: false, error: "图片数据无效" }
    return { ok: false, error: "仅支持 PNG、JPEG 或 WebP 图片" }
  }
  const kind = match[1]!
  const payload = match[2] ?? ""
  if (payload.length === 0 || payload.length % 4 !== 0) return { ok: false, error: "图片数据无效" }
  const bytes = Buffer.from(payload, "base64")
  if (!magicMatches(kind, bytes)) return { ok: false, error: "图片数据无效" }
  return { ok: true, dataUrl: image }
}

function magicMatches(kind: string, bytes: Uint8Array): boolean {
  if (kind === "png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (kind === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (kind === "webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    )
  }
  return false
}
