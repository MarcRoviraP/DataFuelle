export interface StationCostBreakdown {
  refuelCost: number;
  travelCost: number;
  estimatedCost: number;
}

export const calculateStationCosts = (
  pricePerLitre: number,
  distanceKm: number,
  litres: number,
  consumptionLPer100km: number,
  roundTrip: boolean
): StationCostBreakdown => {
  const tripMultiplier = roundTrip ? 2 : 1;
  const tripDistance = distanceKm * tripMultiplier;
  const travelLiters = tripDistance * (consumptionLPer100km / 100);
  const travelCost = Number((travelLiters * pricePerLitre).toFixed(2));
  const refuelCost = Number((litres * pricePerLitre).toFixed(2));
  const estimatedCost = Number((refuelCost + travelCost).toFixed(2));

  return {
    refuelCost,
    travelCost,
    estimatedCost,
  };
};

export const calculateSavingVsNearest = (
  nearestTotalCost: number,
  stationTotalCost: number
): number => {
  return Number((nearestTotalCost - stationTotalCost).toFixed(2));
};
