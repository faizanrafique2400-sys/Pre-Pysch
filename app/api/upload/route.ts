import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";

// Use system temp dir so uploads are writable (e.g. on Vercel, process.cwd() may be read-only)
const UPLOAD_DIR = path.join(os.tmpdir(), "prepsych-uploads");

function getErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file || typeof file.size !== "number") {
      return NextResponse.json(
        { error: "No file or empty file" },
        { status: 400 }
      );
    }
    if (file.size === 0) {
      return NextResponse.json(
        { error: "File is empty" },
        { status: 400 }
      );
    }

    await mkdir(UPLOAD_DIR, { recursive: true });
    const ext = path.extname(file.name) || ".webm";
    const sessionId = randomUUID();
    const filename = `${sessionId}${ext}`;
    const filepath = path.join(UPLOAD_DIR, filename);

    let buffer: Buffer;
    if (typeof (file as Blob).arrayBuffer === "function") {
      const bytes = await (file as Blob).arrayBuffer();
      buffer = Buffer.from(bytes);
    } else {
      return NextResponse.json(
        { error: "Unsupported file type from request" },
        { status: 400 }
      );
    }
    await writeFile(filepath, buffer);

    return NextResponse.json({
      sessionId,
      filename,
      size: file.size,
      mimeType: file.type,
    });
  } catch (e) {
    const message = getErrorMessage(e);
    console.error("Upload error:", message, e);
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
