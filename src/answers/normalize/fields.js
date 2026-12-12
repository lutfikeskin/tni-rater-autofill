// @ts-check

export const ROWS = [1, 2, 3, 4];
// The marital-status dropdowns have odd hierarchical names; positions on the page put them on
// driver rows 1-4 in this order.
export const MARITAL_FIELDS = [
  'marital_stat_1.0',
  'marital_stat_1.1',
  'marital_stat_1.2.0',
  'marital_stat_1.2.1',
];

// The text of a number box that isn't one number or year (toYears, toYear), kept as written for the
// agent only when it has a digit ("6 months", "since 2019"). Text with none ("No", "No authority",
// "N/A") gives no number: the box reads as blank, as toInt read it.
export const withDigit = (t) => (t && /\d/.test(t) ? t : null);

export const KNOWN_FIELDS = new Set([
  'date_of_application',
  'email',
  'dot_number',
  'mc_number',
  'mc_dot_60days',
  'phone_number',
  'company_name',
  'year_established',
  'owner_name_1',
  'owner_name_2',
  'owner_drives',
  'years_experience',
  'garaging_address',
  'fed_state_filings',
  'filings_which',
  'haul_hazmat',
  'hazardous_placard',
  'moving_state',
  'biz_class',
  'what_haul',
  'avg_radius',
  'use_eld',
  'eld_brand',
  'vehicle_personal_use',
  'fein',
  'need_sr22',
  'license_plate',
  'veh_ownership',
  'trl_ownership',
  'trl_hitch_type',
  'trl_interchange',
  'interchange_limit',
  'trl_interchange_limit',
  'equip_trailer',
  'equip_vehicle',
  'ins_type_1',
  'ins_carrier_1',
  'ins_limit_1',
  'ins_exp_1',
  'auto_liability',
  'auto_liab_limit',
  'cargo_cov',
  'cargo_limit_ded',
  'gen_liability',
  'gen_liab_limit',
  'reefer_breakdown',
  'claims_details',
  ...MARITAL_FIELDS,
  // Each form version has fields the others lack; every version is read. Before 2026-10-02: the
  // license plate. Before 2026-10-19: the other-insurance-products box (cross_*) and a second
  // interchange limit beside the hitch. From 2026-10-02: team driving / slip seating. From
  // 2026-10-19: the Additional Notes box and the Canada question.
  'cross_personal_auto',
  'cross_life',
  'cross_homeowners',
  'cross_renters',
  'cross_other',
  'cross_other_text',
  'team_driving_or_slip_seating',
  'additional_notes',
  'loads_to_canada',
  ...ROWS.flatMap((n) => [
    `drv_first_${n}`,
    `drv_last_${n}`,
    `drv_dob_${n}`,
    `drv_lic_${n}`,
    `drv_state_${n}`,
    `drv_cdl_${n}`,
    `drv_cdl_yr_${n}`,
    `veh_type_${n}`,
    `veh_year_${n}`,
    `veh_make_${n}`,
    `veh_model_${n}`,
    `veh_vin_${n}`,
    `veh_value_${n}`,
    `trl_type_${n}`,
    `trl_year_${n}`,
    `trl_make_${n}`,
    `trl_model_${n}`,
    `trl_vin_${n}`,
    `trl_value_${n}`,
  ]),
]);

export const UNKNOWN_INTAKE_ERROR =
  "This PDF doesn't look like the TNI Commercial Quote Application (its form fields don't match).";

/**
 * Whether a PDF's raw AcroForm field map carries enough of the TNI Commercial Quote Application fields.
 * @param {Record<string, string | boolean>} raw
 * @returns {boolean}
 */
export function isCommercialAutoIntake(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const present = Object.keys(raw).filter((k) => KNOWN_FIELDS.has(k));
  return present.length >= KNOWN_FIELDS.size * 0.6;
}
