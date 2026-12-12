import { AssistError } from '../common.js';
import { isLunaModel } from '../luna/request.js';
/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** @param {unknown} value @returns {number | null} */
export const prob = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

/**
 * Validate model identity and index the OpenAI Decisions `answers` array by `name` (fail-closed).
 * @param {unknown} json
 * @param {string} errorMessage
 * @returns {Map<string, unknown>}
 */
export function indexAnswers(json, errorMessage) {
  if (!isObject(json) || !isLunaModel(json.model) || !Array.isArray(json.answers)) {
    throw new AssistError(errorMessage);
  }
  /** @type {Map<string, unknown>} */
  const map = new Map();
  for (const entry of json.answers) {
    if (!isObject(entry) || typeof entry.name !== 'string' || !entry.name || map.has(entry.name)) {
      throw new AssistError(errorMessage);
    }
    map.set(entry.name, entry);
  }
  return map;
}

/**
 * Extract validated predicate answer (`probability` in 0..1) from indexed answers.
 * @param {Map<string, unknown>} answers
 * @param {string} name
 * @param {string} errorMessage
 */
export function readPredicate(answers, name, errorMessage) {
  const a = answers.get(name);
  if (!isObject(a) || a.type !== 'predicate') {
    throw new AssistError(errorMessage);
  }
  const probability = prob(a.probability);
  if (probability === null) throw new AssistError(errorMessage);
  const value = probability >= 0.5;
  const confidence = Math.max(probability, 1 - probability);
  return { value, probability, confidence };
}

/**
 * Extract validated choice answer, probability, margin, confidence, and ranked probabilities.
 * @param {Map<string, unknown>} answers
 * @param {string} name
 * @param {Set<string>} allowed
 * @param {string} errorMessage
 */
export function readChoice(answers, name, allowed, errorMessage) {
  const a = answers.get(name);
  if (
    !isObject(a) ||
    a.type !== 'choice' ||
    typeof a.choice !== 'string' ||
    !allowed.has(a.choice)
  ) {
    throw new AssistError(errorMessage);
  }
  const confidence = prob(a.confidence);
  if (confidence === null) throw new AssistError(errorMessage);
  /** @type {{ value: string, probability: number }[]} */
  const ranked = [];
  let probability = null;
  let margin = null;
  if (a.probabilities !== undefined) {
    if (!Array.isArray(a.probabilities)) throw new AssistError(errorMessage);
    for (const item of a.probabilities) {
      if (!isObject(item) || typeof item.value !== 'string') throw new AssistError(errorMessage);
      const p = prob(item.probability);
      if (p === null) throw new AssistError(errorMessage);
      if (item.value === a.choice) probability = p;
      if (allowed.has(item.value)) ranked.push({ value: item.value, probability: p });
    }
    ranked.sort((x, y) => y.probability - x.probability);
    if (ranked.length >= 2) {
      margin = Math.max(0, Math.min(1, ranked[0].probability - ranked[1].probability));
    }
  }
  return { choice: a.choice, probability, margin, confidence, ranked };
}
