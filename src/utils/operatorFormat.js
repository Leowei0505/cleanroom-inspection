export function formatOperatorNo(operatorNo) {
  if (operatorNo === null || operatorNo === undefined || operatorNo === '') return 'OP---'
  return `OP${String(Number(operatorNo)).padStart(3, '0')}`
}
