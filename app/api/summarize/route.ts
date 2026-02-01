import { NextRequest, NextResponse } from "next/server";
import ollama, { Ollama } from "ollama";

const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.2";
const OLLAMA_HOST = process.env.OLLAMA_HOST ?? "http://localhost:11434";

const SYSTEM_PROMPT = `You are a therapy-session summarizer. Given a session transcript and a list of copilot insights, output a brief summary (2–4 sentences) for the therapist: key themes, notable emotional cues, and 1–2 suggested follow-ups. Be concise and clinically useful. Output plain text only, no JSON.`;

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const transcript = body.transcript as string | undefined;
    const insights = (body.insights as string[]) ?? [];

    if (!transcript?.trim()) {
      return NextResponse.json(
        { error: "Missing transcript" },
        { status: 400 }
      );
    }

    const insightsText = insights.length ? insights.join("\n") : "No insights.";
    const userContent = `Transcript:\n${transcript}\n\nCopilot insights:\n${insightsText}`;

    const client =
      OLLAMA_HOST && OLLAMA_HOST !== "http://localhost:11434"
        ? new Ollama({ host: OLLAMA_HOST })
        : ollama;
    const response = await client.chat({
      model: OLLAMA_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
    });

    const summary = response.message?.content?.trim() ?? "";
    return NextResponse.json({ summary });
  } catch (e) {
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
