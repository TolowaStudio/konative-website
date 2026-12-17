/**
 * GET /api/v1/map-data
 *
 * Returns all map layers as parallel GeoJSON FeatureCollections:
 *   - projects    : Sanity dataCenterProject (OSM, Wikidata, news extraction)
 *   - facilities  : dc_facilities (IM3 Atlas)
 *   - network     : network_facilities (PeeringDB)
 *   - power       : generation_pipeline (EIA-860M, top 500 by MW)
 *
 * Layers with no data return empty FeatureCollections — the map still renders.
 */

import { NextResponse } from "next/server";
import { createClient as createSanity } from "@sanity/client";
import {
  CloudflareBindingUnavailableError,
  DatabaseUnavailableError,
  queryDcFacilitiesMap,
  queryNetworkFacilitiesMap,
  queryGenerationPipelineMap,
} from "@/lib/db";
import { PostgresDatabaseUnavailableError } from "@/lib/db/postgres-errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const sanity = createSanity({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
});

// ── helpers ──────────────────────────────────────────────────────────────────

function point(lng: number, lat: number) {
  return { type: "Point" as const, coordinates: [lng, lat] };
}

function fc(features: GeoJSON.Feature[]) {
  return { type: "FeatureCollection" as const, features };
}

/**
 * Errors that must reach the caller instead of becoming an empty layer: the
 * database is unreachable or not configured. Any other query failure is logged
 * and the layer degrades to empty so the map still renders.
 */
function isFatalDataError(error: unknown): boolean {
  return (
    error instanceof CloudflareBindingUnavailableError ||
    error instanceof DatabaseUnavailableError ||
    error instanceof PostgresDatabaseUnavailableError
  );
}

function handleLayerError(layer: string, error: unknown): { features: GeoJSON.Feature[]; total: number } {
  if (isFatalDataError(error)) throw error;
  console.error("map-data layer query failed", {
    layer,
    error: error instanceof Error ? error.message : String(error),
  });
  return { features: [], total: 0 };
}

// ── fetchers ─────────────────────────────────────────────────────────────────

async function fetchProjects() {
  try {
    const rows = await sanity.fetch(`*[_type == "dataCenterProject" && defined(location) && status in ["operational","construction","announced"]]{
      _id, name, operator, location, city, state, provinceCode, country,
      status, capacityMw, source, sourceUrl,
      announcedDate, expectedOnlineDate, extractionConfidence, verified
    }`);
    const features = rows.map((p: {
      _id: string; name: string; operator?: string;
      location: { lat: number; lng: number };
      city?: string; state?: string; provinceCode?: string; country: string;
      status: string; capacityMw?: number; source: string; sourceUrl?: string;
      announcedDate?: string; expectedOnlineDate?: string;
      extractionConfidence?: number; verified?: boolean;
    }) => ({
      type: "Feature" as const,
      geometry: point(p.location.lng, p.location.lat),
      properties: {
        layer: "projects",
        id: p._id, name: p.name, operator: p.operator,
        city: p.city, state: p.state, provinceCode: p.provinceCode ?? null,
        country: p.country,
        status: p.status, mw: p.capacityMw || 0,
        source: p.source, sourceUrl: p.sourceUrl,
        announcedDate: p.announcedDate ?? null,
        expectedOnlineDate: p.expectedOnlineDate ?? null,
        extractionConfidence: p.extractionConfidence ?? null,
        verified: p.verified ?? false,
      },
    }));
    return { features, total: features.length };
  } catch {
    return { features: [], total: 0 };
  }
}

async function fetchStalledProjects() {
  try {
    const rows = await sanity.fetch(`*[_type == "dataCenterProject" && country == "CA" && defined(location) && status in ["stalled","blocked","paused","canceled"]]{
      _id, name, operator, location, city, state, provinceCode, country,
      status, capacityMw, source, sourceUrl, blockReason, blockReasonDetail,
      expectedOnlineDate, extractionConfidence, verified
    }`);
    const features = rows.map((p: {
      _id: string; name: string; operator?: string;
      location: { lat: number; lng: number };
      city?: string; state?: string; provinceCode?: string; country: string;
      status: string; capacityMw?: number; source: string; sourceUrl?: string;
      blockReason?: string; blockReasonDetail?: string;
      expectedOnlineDate?: string; extractionConfidence?: number; verified?: boolean;
    }) => ({
      type: "Feature" as const,
      geometry: point(p.location.lng, p.location.lat),
      properties: {
        layer: "projects_stalled",
        id: p._id, name: p.name, operator: p.operator,
        city: p.city, state: p.state, provinceCode: p.provinceCode ?? null,
        country: p.country,
        status: p.status, mw: p.capacityMw || 0,
        source: p.source, sourceUrl: p.sourceUrl,
        blockReason: p.blockReason ?? null,
        blockReasonDetail: p.blockReasonDetail ?? null,
        expectedOnlineDate: p.expectedOnlineDate ?? null,
        extractionConfidence: p.extractionConfidence ?? null,
        verified: p.verified ?? false,
      },
    }));
    return { features, total: features.length };
  } catch {
    return { features: [], total: 0 };
  }
}

async function fetchFacilities() {
  try {
    const d1Rows = await queryDcFacilitiesMap(2000);
    const features = (d1Rows ?? []).map((r) => ({
      type: "Feature" as const,
      geometry: point(r.lng, r.lat),
      properties: {
        layer: "facilities",
        id: r.id,
        name: r.name,
        operator: r.operator,
        city: r.city,
        state: r.state,
        country: r.country,
        status: r.status,
        mw: r.capacity_mw || 0,
        facilityType: r.facility_type,
        source: r.source,
        sourceUrl: r.source_url,
      },
    }));
    return { features, total: features.length };
  } catch (error) {
    return handleLayerError("facilities", error);
  }
}

async function fetchNetwork() {
  try {
    const d1Rows = await queryNetworkFacilitiesMap();
    const features = (d1Rows ?? []).map((r) => ({
      type: "Feature" as const,
      geometry: point(r.lng, r.lat),
      properties: {
        layer: "network",
        id: r.pdb_id,
        name: r.name,
        org_name: r.org_name,
        city: r.city,
        state: r.state,
        country: r.country,
        net_count: r.net_count,
        ix_count: r.ix_count,
        carrier_count: r.carrier_count,
        status: r.status,
        source: "peeringdb",
      },
    }));
    return { features, total: features.length };
  } catch (error) {
    return handleLayerError("network", error);
  }
}

async function fetchPower() {
  try {
    const minYear = new Date().getFullYear();
    const d1Rows = await queryGenerationPipelineMap(minYear, 500);
    const features = (d1Rows ?? []).map((r) => ({
      type: "Feature" as const,
      geometry: point(r.lng, r.lat),
      properties: {
        layer: "power",
        id: r.plant_id,
        name: r.plant_name,
        utilityName: r.utility_name,
        state: r.state,
        county: r.county,
        technology: r.technology,
        mw: r.capacity_mw,
        plannedYear: r.planned_year,
        statusCode: r.status_code,
        ba: r.balancing_authority,
        source: "eia_860m",
      },
    }));
    return { features, total: features.length };
  } catch (error) {
    return handleLayerError("power", error);
  }
}

// ── handler ───────────────────────────────────────────────────────────────────

export async function GET() {
  const [projects, stalled, facilities, network, power] = await Promise.all([
    fetchProjects(),
    fetchStalledProjects(),
    fetchFacilities(),
    fetchNetwork(),
    fetchPower(),
  ]);

  return NextResponse.json({
    layers: {
      projects: fc(projects.features),
      projects_stalled: fc(stalled.features),
      facilities: fc(facilities.features),
      network: fc(network.features),
      power: fc(power.features),
    },
    counts: {
      projects: projects.total,
      projects_stalled: stalled.total,
      facilities: facilities.total,
      network: network.total,
      power: power.total,
      total: projects.total + stalled.total + facilities.total + network.total + power.total,
    },
  });
}
