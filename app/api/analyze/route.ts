import { NextRequest, NextResponse } from "next/server";
import ollama, { Ollama } from "ollama";
import type { PresageVitals, TherapistInsight } from "@/lib/types";
import { randomUUID } from "crypto";

const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.2";
const OLLAMA_HOST = process.env.OLLAMA_HOST ?? "http://localhost:11434";

const SYSTEM_PROMPT = `You are a therapy-session copilot. You receive:
1. A transcript of what the subject said during a session.
2. Physiological metrics from contactless sensing (heart rate, breathing rate, HRV) that reflect arousal/stress.

Your job is to output 1–5 short, actionable insights for the therapist. Focus on mental health and emotional cues:
- When the subject mentions sensitive topics (e.g. family, trauma, loss), note possible discomfort or significance.
- Correlate spikes or changes in heart rate / breathing with what was said (e.g. "Heart rate elevated when discussing X").
- Suggest follow-up questions or areas to explore.
- Keep each insight to one or two sentences. Be concise and clinically useful, not diagnostic.

Output ONLY a JSON array. Each item is either a string (one insight) or an object with "text" and "category".
Categories: "topic" (theme/subject), "discomfort" (stress/arousal cue), "suggestion" (follow-up or recommendation), "insight" (general).
Example: [{"text":"Subject showed elevated HR when mentioning father; consider exploring family dynamics.","category":"discomfort"},{"text":"Breathing rate increased during topic of work stress.","category":"suggestion"}]`;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const transcript = body.transcript as string | undefined;
    const vitals = body.vitals as PresageVitals | undefined;

    if (!transcript?.trim()) {
      return NextResponse.json(
        { error: "Missing transcript" },
        { status: 400 }
      );
    }

    const vitalsSummary = vitals
      ? `Heart rate: ${vitals.heartRateBpm} BPM. Breathing rate: ${vitals.breathingRateBpm} BPM. HRV: ${vitals.hrvMs ?? "N/A"} ms. Confidence: ${(vitals.confidence * 100).toFixed(0)}%.`
      : "No physiological data available.";

    const userContent = `Transcript:\n${transcript}\n\nPhysiology:\n${vitalsSummary}`;

    const client = OLLAMA_HOST && OLLAMA_HOST !== "http://localhost:11434"
      ? new Ollama({ host: OLLAMA_HOST })
      : ollama;
    const response = await client.chat({
      model: OLLAMA_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
    });

    const raw = response.message?.content?.trim() ?? "[]";
    const CATEGORIES = ["topic", "discomfort", "suggestion", "insight"] as const;

    function parseItem(x: unknown): { text: string; category: string } {
      if (typeof x === "string") {
        const s = x.trim();
        if (s.startsWith("{") && (s.includes('"text"') || s.includes("text"))) {
          try {
            const o = JSON.parse(s) as { text?: string; category?: string };
            if (o && typeof o.text === "string") {
              const cat = o.category && CATEGORIES.includes(o.category as (typeof CATEGORIES)[number])
                ? String(o.category)
                : "insight";
              return { text: o.text, category: cat };
            }
          } catch {
            /* fall through */
          }
        }
        return { text: s, category: "insight" };
      }
      if (x && typeof x === "object" && "text" in x && typeof (x as { text: unknown }).text === "string") {
        const obj = x as { text: string; category?: string };
        const cat = obj.category && CATEGORIES.includes(obj.category as (typeof CATEGORIES)[number])
          ? String(obj.category)
          : "insight";
        return { text: obj.text, category: cat };
      }
      return { text: String(x), category: "insight" };
    }

    let items: { text: string; category: string }[];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        items = [parseItem(raw)];
      } else {
        items = parsed.map(parseItem);
      }
    } catch {
      items = raw.split("\n").filter(Boolean).slice(0, 5).map((line) => parseItem(line));
    }

    const insights: TherapistInsight[] = items.map(({ text, category }) => ({
      id: randomUUID(),
      text,
      category,
      acknowledged: false,
      createdAt: new Date().toISOString(),
    }));

    return NextResponse.json({ insights });
  } catch (e) {
    console.error("Analyze error:", e);
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("ECONNREFUSED") || msg.includes("fetch"))
      return NextResponse.json(
        { error: "Ollama is not running. Start it with: ollama serve" },
        { status: 503 }
      );
    return NextResponse.json(
      { error: msg },
      { status: 500 }
    );
  }
}
