// Deterministic draws shared by the simulator and browser tests only.
// Choose the midpoint of each draw's interval so floor(roll * limit) is exact.
export function nineSeatRolls() {
  const pick = (limit: number, ...indices: number[]) =>
    indices.map((i) => (i + 0.5) / limit);
  return [
    // Shuffle: seer 1, hunter 3, wolves 4/5/8, witch 7.
    ...[6, 0, 4, 0, 1, 2, 0, 1].map((i, k) => (i + 0.5) / (9 - k)),
    0,
    0,
    ...pick(8, 4, 4, 4, 4, 0, 5, 5, 5), // Day one: exile 6.
    ...pick(7, 1),
    ...pick(6, 1), // Poison 2, hunter shoots 4.
    0,
    0,
    ...pick(4, 0, 1, 1, 1), // Day two: exile 5.
  ];
}
