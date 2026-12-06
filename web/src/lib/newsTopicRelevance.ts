/**
 * Konative /news desk relevance — block obvious CRE / retail / oil noise;
 * keep data-center, connectivity, power-for-DC, tribal broadband/energy, and funding/policy.
 */

export type NewsRelevanceInput = {
  title?: string;
  summary?: string;
};

const OFF_TOPIC_PATTERNS: RegExp[] = [
  /\bpickleball\b/i,
  /\btaco\b/i,
  /\brestaurant\s+lease/i,
  /\bretail\s+lease/i,
  /\boffice\s+survey\b/i,
  /\bpermian\b/i,
  /\bshale\s+oil\b/i,
  /\bcrude\s+oil\b/i,
  /\bapartment\s+lease/i,
  /\bshopping\s+center\b/i,
  /\bstrip\s+mall\b/i,
  /\bcommercial\s+observer\b/i,
  /\bmanhattan\s+office\b/i,
  /\bclass\s+[ab]\s+office\b/i,
];

const ON_TOPIC_PATTERNS: RegExp[] = [
  /\bdata\s*cent(er|re)\b/i,
  /\bhyperscale\b/i,
  /\bcolo(cation)?\b/i,
  /\bfiber\b/i,
  /\bbroadband\b/i,
  /\binterconnect/i,
  /\btransmission\b/i,
  /\butility\b/i,
  /\bpower\s+(plant|grid|purchase|capacity)\b/i,
  /\belectrification\b/i,
  /\btribal\b/i,
  /\bfirst\s+nations?\b/i,
  /\btbcp\b/i,
  /\bntia\b/i,
  /\bgrant\b/i,
  /\bfunding\b/i,
  /\bpermit(ting)?\b/i,
  /\bzoning\b/i,
  /\baeso\b/i,
  /\bieso\b/i,
  /\bwarehouse\b.*\b(ai|dc|data)\b/i,
  /\bai\s+infrastructure\b/i,
  /\bcell\s+tower\b/i,
  /\bmiddle\s*mile\b/i,
  /\blast\s*mile\b/i,
  /\bsubsea\s+cable\b/i,
];

export function isKonativeNewsOnTopic(input: NewsRelevanceInput): boolean {
  const blob = `${input.title ?? ""} ${input.summary ?? ""}`.trim();
  if (!blob) return false;

  if (OFF_TOPIC_PATTERNS.some((re) => re.test(blob))) {
    return false;
  }

  return ON_TOPIC_PATTERNS.some((re) => re.test(blob));
}