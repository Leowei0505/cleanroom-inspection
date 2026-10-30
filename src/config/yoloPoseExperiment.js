export const YOLO_POSE_EXPERIMENT_KEY = 'cleanroom.experiment.teacher-yolo-pose.enabled'
export const YOLO_POSE_EXPERIMENT_MODE = 'teacher_yolo_pose_experiment'

export const PPE_SPATIAL_EXPERIMENT_CONFIG = Object.freeze({
  minimumPoseQuality: 0.5,
  minimumDetectionContainment: 0.5,
  minimumPersonContainment: 0.5,
  maximumNormalizedCenterDistance: 0.75,
  assignmentMargin: 0.1,
  fusedRoiPaddingRatio: 0.15,
})

export function isYoloPoseExperimentEnabled(storage = globalThis.localStorage) {
  try { return storage?.getItem(YOLO_POSE_EXPERIMENT_KEY) === 'true' } catch { return false }
}

export function saveYoloPoseExperimentEnabled(enabled, storage = globalThis.localStorage) {
  storage?.setItem(YOLO_POSE_EXPERIMENT_KEY, String(Boolean(enabled)))
  return Boolean(enabled)
}
