import { NextResponse } from "next/server";

/** Ghost Dispatch signup retired — Kit form 10232167 is the only newsletter path (KON-55). */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "This signup path is retired. Subscribe on /dispatch or /tribal/funding-calendar.",
    },
    { status: 410 },
  );
}