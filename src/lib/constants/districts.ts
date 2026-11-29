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
