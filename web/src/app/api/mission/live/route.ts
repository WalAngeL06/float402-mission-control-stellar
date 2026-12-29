import { NextResponse } from "next/server.js";
import { fetchAndVerifyLiveMission } from "./live-mission.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = await fetchAndVerifyLiveMission();
  return NextResponse.json(payload, { status: 200 });
}
