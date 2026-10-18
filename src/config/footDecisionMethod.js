export const FOOT_DECISION_METHOD_KEY = 'cleanroom.foot-decision-method.v1'
export const FOOT_DECISION_METHOD_COSINE = 'cosine'
export const FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT = 'logistic_experiment'
export const FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT = 'logistic_v2_experiment'

export function getFootDecisionMethod(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(FOOT_DECISION_METHOD_KEY)
    return [FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT].includes(value)
      ? value
      : FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT
  } catch {
    return FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT
  }
}

export function saveFootDecisionMethod(value, storage = globalThis.localStorage) {
  if (![FOOT_DECISION_METHOD_COSINE, FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT].includes(value)) {
    throw new Error('未知的無塵鞋判定方法。')
  }
  storage?.setItem(FOOT_DECISION_METHOD_KEY, value)
  return value
}
