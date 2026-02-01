import { NextRequest, NextResponse } from "next/server";
import { getMockVitals } from "@/lib/presage-mock";

/**
 * Returns vitals for a session.
 * Hackathon: uses mock Presage vitals (no web video API).
 * Set PRESAGE_API_KEY for future real integration.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = body.sessionId as string | undefined;
    const durationSeconds = (body.durationSeconds as number) ?? 60;

    if (!sessionId) {
      return NextResponse.json(
        { error: "Missing sessionId" },
        { status: 400 }
      );
    }

    const vitals = getMockVitals(durationSeconds, sessionId);
    return NextResponse.json(vitals);
  } catch (e) {
    console.error("Vitals error:", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Vitals failed" },
      { status: 500 }
    );
  }
}
