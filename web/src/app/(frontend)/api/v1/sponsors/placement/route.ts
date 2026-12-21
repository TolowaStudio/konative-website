import { NextRequest, NextResponse } from "next/server";
import { queryActiveSponsorshipPlacement } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const variant = request.nextUrl.searchParams.get("variant");
  if (!variant || !["banner", "card"].includes(variant)) {
    return NextResponse.json({ error: "Invalid variant" }, { status: 400 });
  }

  const d1Row = await queryActiveSponsorshipPlacement(variant);
  return NextResponse.json({ placement: d1Row ?? null });
}