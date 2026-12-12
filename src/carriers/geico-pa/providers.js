// @ts-check
import { derivedAnswer, standardAnswer, needsFact } from '../../products/personal-auto/answers.js';

// GEICO PA's exact 90 provider names on Current Insurance (GiveCurrentAutoInsuranceProvider / GivePreviousAutoInsuranceProvider).
const GEICO_PROVIDERS = [
  'TENNESSEE FARMERS',
  '1st In Co HI/Tokio Marine',
  'AAA/CSAA Auto Club',
  'Acuity',
  'Agency Insurance Company',
  'Alfa',
  'Allied Group',
  'Allstate/Encompass',
  'Allstate/Esuran/Encompass',
  'American Access',
  'American Family',
  'American Independent',
  'American Natl/Farm Family',
  'Amica',
  'Arbella',
  'Auto-Owners',
  'Bear River',
  'Bristol West',
  'Co-operative Insurance',
  'Concord',
  'Country Financial',
  'CURE',
  'DB Insurance US Group',
  'De Smet Insurance Group',
  'Direct General',
  'ELEPHANT',
  'EMC Insurance',
  'Erie',
  'Esurance',
  'Fairfax Financial (USA) Group',
  'Farm Bureau',
  'Farm Bureau/Tenn Farmers',
  'Farmers & Mechanics Group',
  'Farmers Mutual of NE',
  'Farmers/21st Century',
  'First Acceptance',
  'Fortegra P&C Group',
  'GEICO',
  'GoAuto Insurance Company',
  'Grange Mutual',
  'Grinnell',
  'Hanover',
  'Hartford',
  'High Point',
  'Home State',
  'Horace Mann',
  'IMT Insurance',
  'Infinity',
  'Island Insurance',
  'Kemper/Unitrin',
  'Key Insurance Company',
  'Liberty Mutual/Safeco',
  'Loya',
  'MAPFRE/Commerce',
  'Mercury',
  'MetLife Auto & Home Group',
  'MS&AD US Insurance Group',
  'National General/GMAC',
  'Nationwide',
  'NJ Manufacturers',
  'Nodak',
  'North Star Companies',
  'NY Central Mutual',
  'Old American Capital Group',
  'PEMCO',
  'Plymouth Rock',
  'Producers National Group',
  'Progressive',
  'Providence Mutual Fire',
  'QBE',
  'Quincy Mutual Group',
  'Safe Auto',
  'Safety',
  'Safeway',
  'Sentry/Peak/Viking',
  'Shelter',
  'Southern Farm Bureau',
  'State Auto',
  'State Farm - Other',
  'State Farm Mutual',
  'Traders Insurance Company',
  'Travelers',
  'United Auto Ins Co',
  'USAA',
  'Vermont Mutual',
  'West Bend',
  'Western National',
  'Westfield',
  'Windhaven',
];

const normProvider = (/** @type {string} */ s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const EXACT_PROVIDER = new Map(GEICO_PROVIDERS.map((p) => [normProvider(p), p]));

/** @type {[RegExp, string][]} */
const PROVIDER_ALIASES = [
  [/\bprogressive\b/i, 'Progressive'],
  [/\bgeico\b/i, 'GEICO'],
  [/\bstate\s*farm\b/i, 'State Farm Mutual'],
  [/\besurance\b/i, 'Esurance'],
  [/\b(allstate|encompass)\b/i, 'Allstate/Encompass'],
  [/\b(liberty\s*mutual|safeco)\b/i, 'Liberty Mutual/Safeco'],
  [/\b(tennessee\s*farmers|tn\s*farmers|farm\s*bureau.*tenn)/i, 'TENNESSEE FARMERS'],
  [/\b(farmers|21st\s*century)\b/i, 'Farmers/21st Century'],
  [/\b(national\s*general|nat\s*gen|gmac|integon)\b/i, 'National General/GMAC'],
  [/\bsouthern\s*farm\s*bureau\b/i, 'Southern Farm Bureau'],
  [/\bfarm\s*bureau\b/i, 'Farm Bureau'],
  [/\busaa\b/i, 'USAA'],
  [/\btravelers\b/i, 'Travelers'],
  [/\bnationwide\b/i, 'Nationwide'],
  [/\ballied\b/i, 'Allied Group'],
  [/\b(aaa|csaa|auto\s*club)\b/i, 'AAA/CSAA Auto Club'],
  [/\bamerican\s*family\b|\bamfam\b/i, 'American Family'],
  [/\bauto[\s-]*owners\b/i, 'Auto-Owners'],
  [/\berie\b/i, 'Erie'],
  [/\bamica\b/i, 'Amica'],
  [/\bhartford\b/i, 'Hartford'],
  [/\bhanover\b/i, 'Hanover'],
  [/\bmercury\b/i, 'Mercury'],
  [/\binfinity\b/i, 'Infinity'],
  [/\b(kemper|unitrin)\b/i, 'Kemper/Unitrin'],
  [/\bbristol\s*west\b/i, 'Bristol West'],
  [/\bdirect\s*(?:general|auto)\b/i, 'Direct General'],
  [/\bsafe\s*auto\b/i, 'Safe Auto'],
  [/\bcountry\s*financial\b/i, 'Country Financial'],
  [/\bshelter\b/i, 'Shelter'],
  [/\bhorace\s*mann\b/i, 'Horace Mann'],
  [/\bacuity\b/i, 'Acuity'],
  [/\bgrange\b/i, 'Grange Mutual'],
  [/\bwestfield\b/i, 'Westfield'],
  [/\belephant\b/i, 'ELEPHANT'],
  [/\b(?:fred\s+)?loya\b/i, 'Loya'],
  [/\bmetlife\b/i, 'MetLife Auto & Home Group'],
  [/\b(sentry|dairyland|peak|viking)\b/i, 'Sentry/Peak/Viking'],
  [/\b(mapfre|commerce\s+ins)\b/i, 'MAPFRE/Commerce'],
  [/\balfa\b/i, 'Alfa'],
  [/\bstate\s*auto\b/i, 'State Auto'],
  [/\bsafeway\b/i, 'Safeway'],
  [/\bplymouth\s*rock\b/i, 'Plymouth Rock'],
  [/\bnj\s*manufacturers\b|\bnjm\b/i, 'NJ Manufacturers'],
  [/\bfirst\s*acceptance\b/i, 'First Acceptance'],
  [/\bgo\s*auto\b/i, 'GoAuto Insurance Company'],
  [/\bamerican\s*access\b/i, 'American Access'],
  [/\bamerican\s*independent\b/i, 'American Independent'],
  [/\barbella\b/i, 'Arbella'],
  [/\bpemco\b/i, 'PEMCO'],
  [/\bwindhaven\b/i, 'Windhaven'],
];

/**
 * Map an intake carrier name to GEICO PA's 90-item provider list, falling back to "Not Listed"
 * (TNI standard, D8) when the intake names a carrier not on GEICO's list.
 * @param {string | null | undefined} carrier
 * @returns {{ value: string | null, source: 'derived' | 'standard' | 'fact', note: string | null }}
 */
export function geicoProviderChoice(carrier) {
  const s = String(carrier ?? '').trim();
  if (!s) return needsFact('Current or prior auto insurance carrier is blank on the intake.');
  if (/^not\s+listed$/i.test(s)) return derivedAnswer('Not Listed');
  const exact = EXACT_PROVIDER.get(normProvider(s));
  if (exact) return derivedAnswer(exact);
  for (const [re, name] of PROVIDER_ALIASES) {
    if (re.test(s)) return derivedAnswer(name);
  }
  return standardAnswer('Not Listed');
}
