export async function rasterizeLogo(file: File) {
  if (!file.size || file.size >= 1024 * 1024) throw new Error('Choose a logo smaller than 1 MB.')
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  const png =
    file.type === 'image/png' &&
    header.byteLength === 24 &&
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a
  const jpeg =
    file.type === 'image/jpeg' &&
    header.byteLength >= 3 &&
    header.getUint16(0) === 0xffd8 &&
    header.getUint8(2) === 0xff
  if (!png && !jpeg) throw new Error('Choose a PNG or JPEG image.')
  if (png && header.getUint32(16) * header.getUint32(20) > 16_777_216)
    throw new Error('Choose a smaller image, up to 16 megapixels.')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Unable to resize this logo.')
    let scale = Math.min(1, 256 / bitmap.width, 112 / bitmap.height)
    for (let i = 0; i < 5; i++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/png')
      if (image.startsWith('data:image/png;base64,') && image.length <= 65536) return image
      scale *= 0.8
    }
    throw new Error('Choose a simpler logo that fits within 64 KiB.')
  } finally {
    bitmap.close()
  }
}
