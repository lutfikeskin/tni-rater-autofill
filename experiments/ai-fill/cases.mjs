import { readPages } from './readers.mjs';

// Expectations are written separately from the rule planner and model responses.
// null means either an empty intake box (input) or “ask the agent” (expected choice).
function page(id, carrier, step, scenario, { operations = {}, ...sections }, questions) {
  const record = {
    product: 'commercial-auto',
    loadedOn: '12/15/2026',
    garaging: { state: 'FL' },
    applicant: {},
    coverage: {},
    priorInsurance: [],
    operations: { businessClass: 'Expediter', whatHaul: 'General freight', ...operations },
    drivers: [{}],
    vehicles: [{ type: 'Cargo Van' }],
    trailers: [],
    trailerInfo: {},
    claims: {},
    notes: {},
    ...sections,
  };
  return {
    id,
    carrier,
    page: step,
    scenario,
    record,
    questions,
    active: { drivers: 0, vehicles: 0, trailers: 0 },
  };
}

const driver = page(
  'driver',
  'progressive',
  'AddDriver',
  'Driver with a CDL',
  {
    drivers: [{ cdl: true }],
    claims: { hasClaims: null, text: 'Speeding ticket in 2025', notes: 'Speeding ticket in 2025' },
  },
  [
    {
      id: 'DriverInput.HasCDL',
      path: 'drivers[0].cdl',
      expected: 'Yes',
      rule: 'general.cdl-blank',
      why: 'The driver explicitly reports a CDL.',
    },
    {
      id: 'DriverInput.AnyAccidentsViolationsPastExpYears',
      path: 'claims.hasClaims',
      facts: ['claims.notes'],
      expected: null,
      rule: 'progressive.claims',
      why: 'A ticket is mentioned without a Yes or No claims answer. Ask the agent.',
    },
  ],
);

const vehicle = page(
  'vehicle',
  'progressive',
  'AddVehicle',
  'Financed cargo van',
  {
    operations: { radius: '300 miles', radiusMiles: 300, personalUse: true, vehicleOwnership: 'Financed' },
  },
  [
    {
      id: 'RiskInput.Radius',
      path: 'operations.radiusMiles',
      expected: '300 miles',
      rule: 'progressive.distance',
      why: 'The listed distance matches the intake exactly.',
    },
    {
      id: 'BCBTUVehQuestions.V01Use',
      path: 'operations.personalUse',
      expected: 'Business & Personal',
      rule: 'progressive.use',
      why: 'The commercial vehicle is also used personally.',
    },
    {
      id: 'BCBTUVehQuestions.V03GoodsHaulIndicator',
      path: 'operations.businessClass',
      expected: 'Yes',
      rule: 'progressive.for-hire',
      why: 'TNI treats an expediter as hauling goods for hire.',
    },
    {
      id: 'RiskInput.OwnLeaseIndicator',
      path: 'operations.vehicleOwnership',
      expected: 'Yes - Loan',
      rule: 'progressive.loan-lease',
      why: 'The intake says the vehicle is financed.',
    },
  ],
);

const business = [
  { id: 'TeamDrivingOrSlipSeatingYesNo', path: 'operations.teamDriving', rule: 'geico.team-driving' },
  {
    id: 'GiveAnyVehicleNeedHazardousMaterialPlacardYesNo',
    path: 'operations.hazPlacard',
    facts: ['operations.whatHaul'],
    rule: 'general.hazmat-placard',
  },
  {
    id: 'GiveCurrentGeicoCommercialAutoPolicyYesNo',
    path: 'priorInsurance[0].carrier',
    facts: ['priorInsurance[0].type'],
    rule: 'geico.current-geico-policy',
  },
];

const freight = page(
  'freight',
  'geico',
  'Business Class & USDOT',
  'General freight',
  {
    operations: { teamDriving: null, hazPlacard: false },
    priorInsurance: [{ type: 'Commercial Auto', carrier: 'Synthetic Mutual' }],
  },
  [
    {
      ...business[0],
      expected: 'No',
      why: 'The box is blank and no team is mentioned. The GEICO standard applies.',
    },
    { ...business[1], expected: 'No', why: 'The intake explicitly answers No.' },
    { ...business[2], expected: 'No', why: 'The commercial auto policy is with another carrier.' },
  ],
);

const team = page(
  'team',
  'geico',
  'Business Class & USDOT',
  'Co-driver note',
  {
    operations: { teamDriving: null, hazPlacard: true, whatHaul: 'Chemicals' },
    notes: { text: 'May need a co-driver on some trips.' },
    priorInsurance: [{ type: 'Commercial Auto', carrier: 'GEICO', expiration: null }],
  },
  [
    {
      ...business[0],
      facts: ['notes.text'],
      expected: null,
      why: 'The co-driver note prevents the standard No. Ask the agent.',
    },
    { ...business[1], expected: 'Yes', why: 'The placard answer is explicitly Yes.' },
    {
      ...business[2],
      facts: ['priorInsurance[0].type', 'priorInsurance[0].expiration'],
      expected: 'Yes',
      why: 'The GEICO commercial policy has no expiration date. TNI treats it as current.',
    },
  ],
);

const underwriting = [
  {
    id: 'transportingHazardousMaterial',
    path: 'operations.hazmat',
    facts: ['operations.whatHaul'],
    rule: 'amwins.hazmat',
  },
  { id: 'hazardExposure', path: 'operations.hazmat', rule: 'amwins.hazard-exposure' },
  {
    id: 'foreignOperations',
    facts: ['operations.canadaLoads'],
    rule: 'amwins.foreign-operations',
    expected: 'No',
    why: 'TNI does not treat Canadian loads as foreign operations for this AmWINS question.',
  },
];

const chemicals = page(
  'chemicals',
  'amwins',
  'Underwriting',
  'Unconfirmed chemical loads',
  {
    operations: { whatHaul: 'Chemicals', hazmat: null, canadaLoads: true },
  },
  [
    {
      ...underwriting[0],
      expected: null,
      why: 'The load may be hazardous and the intake leaves hazmat blank. Ask the agent.',
    },
    {
      ...underwriting[1],
      expected: 'No',
      why: 'The separate exposure standard requires an explicit hazmat Yes to change the answer.',
    },
    underwriting[2],
  ],
);

const confirmed = page(
  'confirmed',
  'amwins',
  'Underwriting',
  'Confirmed hazardous loads',
  {
    operations: { whatHaul: 'Chemicals', hazmat: true, canadaLoads: true },
  },
  [
    { ...underwriting[0], expected: 'Yes', why: 'The intake confirms hazardous material transport.' },
    { ...underwriting[1], expected: 'Yes', why: 'The confirmed hazmat answer also establishes exposure.' },
    underwriting[2],
  ],
);

export const pages = readPages([driver, vehicle, freight, team, chemicals, confirmed]);
