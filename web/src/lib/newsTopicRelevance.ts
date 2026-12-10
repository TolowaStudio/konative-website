/**
 * Konative /news desk relevance — block obvious CRE / retail / oil noise;
 * keep data-center, connectivity, power-for-DC, tribal broadband/energy, and funding/policy tied to infra.
 */

export type NewsRelevanceInput = {
  title?: string;
  summary?: string;
};

const STRONG_OFF_TOPIC_PATTERNS: RegExp[] = [
  /\bpickleball\b/i,
  /\btaco\b/i,
  /\brestaurant\s+lease/i,
  /\bretail\s+lease/i,
  /\boffice\s+survey\b/i,
  /\bapartment\s+(tower|building|lease)\b/i,
  /\bshopping\s+center\b/i,
  /\bstrip\s+mall\b/i,
  /\bmanhattan\s+office\b/i,
  /\bclass\s+[ab]\s+office\b/i,
  /\boffice\s+tower\b/i,
  /\bfintech\b/i,
  /\bbronx\s+apartment\b/i,
  /\bbrooklyn\s+rezoning\b/i,
];

const STRONG_ON_TOPIC_PATTERNS: RegExp[] = [
  /\bdata\s*cent(er|re)\b/i,
  /\bhyperscale\b/i,
  /\bcolo(cation)?\b/i,
  /\bfiber\b/i,
  /\bbroadband\b/i,
  /\binterconnect/i,
  /\btribal\b/i,
  /\bfirst\s+nations?\b/i,
  /\btbcp\b/i,
  /\bntia\b/i,
  /\baeso\b/i,
  /\bieso\b/i,
  /\bwarehouse\b.*\b(ai|dc|data)\b/i,
  /\bai\s+infrastructure\b/i,
  /\bcell\s+tower\b/i,
  /\bmiddle\s*mile\b/i,
  /\blast\s*mile\b/i,
  /\bsubsea\s+cable\b/i,
];

/** Infrastructure / connectivity context required for policy or grid keywords. */
const INFRA_CONTEXT =
  /\b(data\s*cent(er|re)|hyperscale|colo|fiber|broadband|interconnect|tribal|tbcp|ntia|middle\s*mile|last\s*mile|subsea|ai\s+infrastructure)\b/i;

const OIL_NOISE = /\b(permian|shale\s+oil|crude\s+oil)\b/i;
const DATA_CENTER_CONTEXT = /\bdata\s*cent(er|re)\b/i;

export function isKonativeNewsOnTopic(input: NewsRelevanceInput): boolean {
  const blob = `${input.title ?? ""} ${input.summary ?? ""}`.trim();
  if (!blob) return false;

  if (OIL_NOISE.test(blob) && !DATA_CENTER_CONTEXT.test(blob)) {
    return false;
  }

  if (STRONG_OFF_TOPIC_PATTERNS.some((re) => re.test(blob))) {
    return false;
  }

  if (STRONG_ON_TOPIC_PATTERNS.some((re) => re.test(blob))) {
    return true;
  }

  if (/\bpower\s+(plant|grid|purchase|capacity)\b/i.test(blob)) {
    return true;
  }

  if (/\b(electrification|transmission|utility)\b/i.test(blob) && INFRA_CONTEXT.test(blob)) {
    return true;
  }

  if (/\b(grant|funding|permit|zoning)\b/i.test(blob) && INFRA_CONTEXT.test(blob)) {
    return true;
  }

  return false;
}