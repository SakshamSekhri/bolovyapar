const decimal = (milli: number) => (milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });

export function displayUnit(unitName: string): string {
  const unit = unitName.normalize('NFKC').trim().toLocaleLowerCase('en-IN');
  if (/^(?:kg|kgs|kilo|kilos|kilogram|kilograms|किलो|किल्लो|किलोग्राम|केजी)$/u.test(unit)) return 'kg';
  if (/^(?:g|gm|gram|grams|ग्राम)$/u.test(unit)) return 'g';
  if (/^(?:l|lt|ltr|ltrs|liter|liters|litre|litres|लीटर|लिटर|लितर|लेटर)$/u.test(unit)) return 'L';
  if (/^(?:ml|milliliter|milliliters|millilitre|millilitres|मिलीलीटर|मिली लीटर)$/u.test(unit)) return 'ml';
  return unitName.trim();
}

export function displayQuantity(quantityMilli: number, unitName: string): string {
  const unit = displayUnit(unitName);
  if (unit === 'kg' && quantityMilli > 0 && quantityMilli < 1000) return `${quantityMilli}g`;
  if (unit === 'L' && quantityMilli > 0 && quantityMilli < 1000) return `${quantityMilli}ml`;
  return `${decimal(quantityMilli)}${unit === 'kg' || unit === 'L' || unit === 'g' || unit === 'ml' ? '' : ' '}${unit}`.trim();
}
