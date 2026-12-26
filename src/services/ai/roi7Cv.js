import cv from '@techstark/opencv-js'
export const initialized = new Promise(resolve => {
  if (cv.Mat) resolve({ cv })
  else cv.then(module => resolve({ cv: module }))
})
