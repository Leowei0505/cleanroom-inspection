import { getNgTestImage, getPassTestImage } from './imageSourceService.js'

const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']

function createInspectionResult({ imagePath, failedItem = null, failedReason = null }) {
  const items = Object.fromEntries(itemKeys.map((key) => [key, {
    passed: key !== failedItem,
    reason: key === failedItem ? failedReason : null,
  }]))
  const passed = Object.values(items).every((item) => item.passed)

  return {
    imagePath,
    passed,
    items,
    ngReason: failedReason,
    operatorNo: passed ? 0 : 1,
    inferenceTime: 0,
  }
}

export function simulatePassInspection() {
  return createInspectionResult({ imagePath: getPassTestImage() })
}

export function simulateNgInspection() {
  return createInspectionResult({
    imagePath: getNgTestImage(),
    failedItem: 'shoes',
    failedReason: '無塵鞋未通過',
  })
}

// Future AI integration should expose runInspection(image) and return this same shape.
export async function runInspection(image) {
  void image
  throw new Error('AI 辨識功能尚未啟用。')
}
