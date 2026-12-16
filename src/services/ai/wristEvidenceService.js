const WIDTH = 72
const HEIGHT = 96

export function isSkinColor(red8, green8, blue8) {
  const red = red8 / 255, green = green8 / 255, blue = blue8 / 255
  const cb = 128 - 43.53 * red - 84.42 * green + 127.95 * blue
  const cr = 128 + 127.5 * red - 106.77 * green - 20.73 * blue
  return cr >= 133 && cr <= 180 && cb >= 77 && cb <= 135 && (red8 + green8 + blue8) / 3 > 35
}

// Align the wrist and forearm before measuring the cuff area.
export function measureWristEvidence(source, wrist, elbow) {
  const width = source?.naturalWidth || source?.videoWidth || source?.width
  const height = source?.naturalHeight || source?.videoHeight || source?.height
  if (!(width > 0 && height > 0) || ![wrist, elbow].every(p =>
    Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.visibility >= .5
    && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return null
  const wx = wrist.x * width, wy = wrist.y * height
  const dx = elbow.x * width - wx, dy = elbow.y * height - wy
  const length = Math.hypot(dx, dy)
  if (length < 12) return null
  const ux = dx / length, uy = dy / length
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const sx = WIDTH / (.32 * length), sy = HEIGHT / (.82 * length)
  const a = -uy * sx, c = ux * sx, b = ux * sy, d = uy * sy
  ctx.setTransform(a, b, c, d, WIDTH / 2 - a * wx - c * wy, HEIGHT * .22 / .82 - b * wx - d * wy)
  ctx.drawImage(source, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, WIDTH, HEIGHT).data
  return analyzeWristPixels(pixels, WIDTH, HEIGHT)
}

export function analyzeWristPixels(pixels, width, height) {
  if (width < 24 || height < 32 || pixels?.length !== width * height * 4) return null
  let skin = 0, count = 0, adjacentSkinRows = 0, longestSkinRows = 0
  // Exclude the outer edges, where the background is more likely to appear.
  const top = Math.round(height * .20), bottom = Math.round(height * .69)
  for (let y = top; y < bottom; y++) {
    let rowSkin = 0, rowCount = 0
    for (let x = Math.round(width * .24); x < width * .76; x++) {
      const i = (y * width + x) * 4
      if (pixels[i + 3] < 200) continue
      rowCount++
      if (isSkinColor(pixels[i], pixels[i + 1], pixels[i + 2])) rowSkin++
    }
    skin += rowSkin
    count += rowCount
    adjacentSkinRows = rowCount >= width * .35 && rowSkin / rowCount >= .38 ? adjacentSkinRows + 1 : 0
    longestSkinRows = Math.max(longestSkinRows, adjacentSkinRows)
  }
  if (count < width * (bottom - top) * .35) return null
  return {
    skinRatio: skin / count,
    coherentSkin: longestSkinRows >= Math.max(3, Math.round(height * .045)) && skin / count >= .18,
    longestSkinRows,
    accessoryCandidate: findRectangularAccessory(pixels, width, height),
  }
}

// A closed, contrasting rectangle can indicate a watch face. This is a review
// hint only, since seams and background objects can produce similar edges.
function findRectangularAccessory(pixels, width, height) {
  const gray = (x, y) => {
    const i = (y * width + x) * 4
    return .299 * pixels[i] + .587 * pixels[i + 1] + .114 * pixels[i + 2]
  }
  let best = 0
  for (let w = Math.round(width * .24); w <= width * .57; w += Math.max(2, Math.round(width * .08))) {
    for (let h = Math.round(height * .10); h <= height * .25; h += Math.max(2, Math.round(height * .05))) {
      for (let x = Math.round(width * .20); x + w < width * .83; x += 2) {
        for (let y = Math.max(2, Math.round(height * .20)); y + h < height * .68; y += 2) {
          let top = 0, bottom = 0, left = 0, right = 0
          for (let i = 2; i < w - 1; i++) {
            top += Math.abs(gray(x + i, y + 1) - gray(x + i, y - 2))
            bottom += Math.abs(gray(x + i, y + h - 1) - gray(x + i, y + h + 2))
          }
          for (let i = 2; i < h - 1; i++) {
            left += Math.abs(gray(x + 1, y + i) - gray(x - 2, y + i))
            right += Math.abs(gray(x + w - 1, y + i) - gray(x + w + 2, y + i))
          }
          const edges = [top / (w - 3), bottom / (w - 3), left / (h - 3), right / (h - 3)]
          if (edges.every(Number.isFinite)) best = Math.max(best, Math.min(...edges))
        }
      }
    }
  }
  return best >= 32
}
