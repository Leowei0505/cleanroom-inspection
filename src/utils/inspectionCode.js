export function formatInspectionDate(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}${month}${day}`
}

export function createInspectionCode(date, sequence) {
  const datePart = typeof date === 'string' ? date.replaceAll('-', '') : formatInspectionDate(date)
  return `CR-${datePart}-${String(sequence).padStart(3, '0')}`
}
