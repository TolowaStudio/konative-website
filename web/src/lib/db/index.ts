/**
 * Konative intelligence data access — D1 on Workers, Postgres on Cloud Run (DATABASE_URI).
 */
export {
  CloudflareBindingUnavailableError,
  DatabaseUnavailableError,
  getBindings,
  getD1,
  rethrowD1OperationFailure,
} from "./client";
export {
  queryTbcpAwards,
  queryTbcpAwardsList,
  queryTbcpAwardBySlug,
  queryTbcpSlugs,
  type TbcpAwardRow,
} from "./queries/tbcp";
export {
  queryActiveSponsorshipPlacement,
  querySponsorshipPlacements,
  incrementSponsorshipCounter,
  type SponsorshipPlacementRow,
  type SponsorshipAnalyticsFilters,
} from "./queries/sponsorship";
export {
  haversineKm,
  bboxForRadiusKm,
  queryInterconnectionQueueRadius,
  type InterconnectionQueueDbRow,
} from "./queries/queue";
export {
  queryDcFacilitiesMap,
  countDcFacilities,
  type DcFacilityMapRow,
} from "./queries/dc-facilities";
export {
  queryNetworkFacilitiesMap,
  countNetworkFacilities,
  type NetworkFacilityMapRow,
} from "./queries/network-facilities";
export {
  queryGenerationPipelineMap,
  countGenerationPipeline,
  type GenerationPipelineMapRow,
} from "./queries/generation-pipeline";
export {
  queryDcProjectsList,
  queryDcFacilityWithScores,
  queryDcFacilitiesByState,
  type DcProjectListRow,
  type DcFacilityDetailRow,
  type DcAvailabilityScoreRow,
} from "./queries/dc-projects";
export {
  queryNetworkFacilitiesByState,
  queryGenerationPipelineByState,
} from "./queries/market-intel";
export {
  queryInvestmentDeals,
  queryAllInvestmentDeals,
  mapDealForApi,
  type InvestmentDealRow,
} from "./queries/investment-deals";
export { queryFeedSources, type FeedSourceDashboardRow } from "./queries/feed-sources";
export { countIndexedWaterSites } from "./queries/data-sources";
export {
  queryRecentIntelArticles,
  queryIntelArticleCategoryCounts,
  type IntelArticleRow,
  type IntelCategoryCount,
} from "./queries/intel-articles";
export { toCount } from "./count";
