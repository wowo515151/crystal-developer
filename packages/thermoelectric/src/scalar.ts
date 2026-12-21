/** Bounded scalar arithmetic shared by matched inputs and conditional model predictions.
 * This module grants no measurement, model, or scientific authority.
 */
function checked(value: number, positiveInputs: boolean): number | null {
  return !Number.isFinite(value) || value < 0 || value > 1e150 || positiveInputs && value === 0 ? null : value;
}
export function scalarPowerFactor(seebeck: number, conductivity: number): number | null {
  const square = checked(seebeck * seebeck, seebeck !== 0);
  return square === null ? null : checked(square * conductivity, square !== 0 && conductivity !== 0);
}
export function scalarZT(powerFactor: number, temperatureK: number, totalKappa: number): number | null {
  if (!Number.isFinite(totalKappa) || totalKappa <= 0) return null;
  const numerator = checked(powerFactor * temperatureK, powerFactor !== 0);
  return numerator === null ? null : checked(numerator / totalKappa, numerator !== 0);
}
