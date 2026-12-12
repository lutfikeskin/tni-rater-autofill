// @ts-check

// Vehicle picker tile for the intake's vehicle type (a regex on the tile's text). Types not listed
// (Tanker, Dump Truck, Other) are the agent's to pick until we have seen their tiles.
const VEHICLE_TILES = {
  Van: '^Cargo Van$',
  'Semi Truck': '^Truck Tractor$',
  'Box Truck': '^Box Truck$',
  'Pickup Truck': '^Pickup Truck$',
  Flatbed: '^Flatbed Truck$',
  // TNI: a reefer tile only when the business class says Reefer too. Its exact name isn't known yet.
  'Reefer Truck': 'reefer|refrigerat',
};
// Trailer picker tile for the intake's trailer type (Most Common Trailers, TNI 2026-10-07: Dry
// Freight, Flatbed, Refrigerated Dry Freight, Gooseneck, Other / Not Listed). Enclosed, Tanker,
// Lowboy, Step Deck and Other are the agent's to pick.
export const TRAILER_TILES = {
  Flatbed: '^Flatbed Trailer$',
  'Dry Van': '^Dry Freight Trailer$',
  Reefer: '^Refrigerated Dry Freight$',
};
export const trailerTile = (r, a) => TRAILER_TILES[r.trailers?.[a.trailers ?? 0]?.type] ?? null;
export const trailerTileNote = (r, a) => {
  const type = r.trailers?.[a.trailers ?? 0]?.type;
  if (!type) return 'The intake has no trailer type for this trailer: pick it yourself.';
  return TRAILER_TILES[type]
    ? `No tile on this page matches the intake's ${type} trailer: pick it yourself.`
    : `${type} isn't matched to a Progressive trailer tile yet: pick it yourself.`;
};

const isReefer = (r) => /^reefer$/i.test((r.operations.businessClass ?? '').trim());
export const vehicleTile = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  if (type === 'Reefer Truck' && !isReefer(r)) return null;
  return VEHICLE_TILES[type] ?? null;
};
// Shown when no tile was clicked for this vehicle, so the agent knows to pick it.
export const vehicleTileNote = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  if (!type) return 'The intake has no vehicle type for this vehicle: pick it yourself.';
  if (type === 'Reefer Truck' && !isReefer(r))
    return 'The intake says Reefer Truck but its business class is not Reefer: pick the vehicle yourself.';
  return VEHICLE_TILES[type]
    ? `No tile on this page matches the intake's ${type}: pick the vehicle yourself.`
    : `${type} isn't matched to a Progressive tile yet: pick the vehicle yourself.`;
};

export const vehicleTypeNote = (r, a) => {
  const type = r.vehicles[a.vehicles ?? 0]?.type;
  return type
    ? `Progressive's VIN lookup doesn't match the intake's ${type}, so it asks for the vehicle type. Check the intake's vehicle type (and the VIN) and pick it yourself.`
    : 'Progressive asks for the vehicle type after the VIN lookup: pick it yourself.';
};
