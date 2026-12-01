export const KASHMIR_DISTRICTS = [
  "Anantnag",
  "Bandipora",
  "Baramulla",
  "Budgam",
  "Ganderbal",
  "Kulgam",
  "Kupwara",
  "Pulwama",
  "Shopian",
  "Srinagar",
] as const;

export type KashmirDistrict = (typeof KASHMIR_DISTRICTS)[number];

export function normalizeLocationText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeKashmirDistrict(
  value: string
): KashmirDistrict | null {
  const needle = normalizeLocationText(value);
  return (
    KASHMIR_DISTRICTS.find((d) => normalizeLocationText(d) === needle) ?? null
  );
}
