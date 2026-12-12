// @ts-check
// One form's answers, field locations and ordered warnings.
import { clean } from '../../shared/parse.js';
import { OLD_FIELDS } from './form.js';
/** @import { IntakeWarning, IntakeResult } from '../../../types.js' */
const OLD_NAME = Object.fromEntries(Object.entries(OLD_FIELDS).map(([old, now]) => [now, old]));

/**
 * @param {Record<string, string | boolean>} fields
 * @param {boolean} first
 * @param {Date} today
 */
export function formReader(fields, first, today) {
  /** @type {IntakeWarning[]} */
  const warnings = [];
  const check = (code, path, msg) => warnings.push({ code, path, level: 'check', msg });
  const info = (code, path, msg) => warnings.push({ code, path, level: 'info', msg });
  const txt = (k) => clean(fields[k]);
  const box = (k) => (typeof fields[k] === 'boolean' ? fields[k] : null);
  // The PDF's own name of a field (the first version's names differ), for where the panel shows it.
  const pdfName = (k) => (first ? (OLD_NAME[k] ?? k) : k);
  const year = today.getFullYear();
  /** @type {IntakeResult['rows']} */
  const rows = { drivers: [], vehicles: [], trailers: [] };
  /** @type {Record<string, string[]>} */
  const readFrom = {};
  return { first, txt, box, pdfName, year, check, info, warnings, rows, readFrom };
}
