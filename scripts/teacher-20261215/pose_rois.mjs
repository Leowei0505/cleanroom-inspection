import { readFileSync } from 'node:fs'
import { createInspectionRoiSetFromPose } from '../../src/services/ai/roiService.js'
const rows = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const output = rows.map(row => {
  try {
    const set = createInspectionRoiSetFromPose(row.landmarks, { width: row.width, height: row.height })
    return { ...row, rois: [...set.mainRois, ...Object.entries(set.subRois).filter(([, v]) => v.status === 'available').map(([id, v]) => ({ id, ...(v.roi || v.displayRoi) }))] }
  } catch (error) { return { ...row, rois: [], error: String(error) } }
})
process.stdout.write(JSON.stringify(output))
