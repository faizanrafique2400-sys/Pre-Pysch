import { NextRequest, NextResponse } from "next/server";

const GROQ_TRANSCRIPTIONS_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const OPENAI_TRANSCRIPTIONS_URL = "https://api.openai.com/v1/audio/transcriptions";
const GROQ_MODEL = "whisper-large-v3-turbo";
/** Minimum chunk size (bytes) to send to Whisper; tiny fragments often fail */
const MIN_CHUNK_BYTES = 500;

export const runtime = "nodejs";

async function transcribeBlob(buffer: Buffer, filename: string): Promise<{ text: string }> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const key = groqKey ?? openaiKey;
  if (!key) {
    return { text: "" };
  }

  const blob = new Blob([buffer], { type: "audio/webm" });
  const fd = new FormData();
  fd.append("file", blob, filename);
  fd.append("model", groqKey ? GROQ_MODEL : "whisper-1");
  fd.append("response_format", "json");
  fd.append("language", "en");

  const url = groqKey ? GROQ_TRANSCRIPTIONS_URL : OPENAI_TRANSCRIPTIONS_URL;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: fd,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(err || res.statusText);
  }

  const data = (await res.json()) as { text?: string };
  return { text: data.text ?? "" };
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as Blob | File | null;
    if (!file || typeof (file as Blob).size !== "number") {
      return NextResponse.json({ text: "" });
    }
    const size = (file as Blob).size;
    if (size === 0) {
      return NextResponse.json({ text: "" });
    }
    if (size < MIN_CHUNK_BYTES) {
      return NextResponse.json({ text: "" });
    }

    const arrayBuffer = await (file as Blob).arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { text } = await transcribeBlob(buffer, "chunk.webm");
    return NextResponse.json({ text });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Transcribe chunk error:", message);
    return NextResponse.json({ text: "" });
  }
}
