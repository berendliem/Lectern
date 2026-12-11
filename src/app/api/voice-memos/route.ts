import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError, withValidation } from "@/lib/api-utils";
import { copyAudioFile, deleteAudioFile } from "@/lib/audio-storage";
import { shortDate } from "@/lib/format";
import { isSameOriginFetch } from "@/lib/local-request";
import { importVoiceMemoSchema } from "@/lib/validation";
import {
  listVoiceMemos,
  memoAudioStem,
  resolveRecording,
  voiceMemosFailure,
  type VoiceMemo,
} from "@/lib/voice-memos";

/** Uploads' ceiling: proxyClientMaxBodySize ("512mb") in next.config.ts. Keep the two in step. */
const MAX_RECORDING_BYTES = 512 * 2 ** 20;

async function readMemos(): Promise<{ memos: VoiceMemo[] } | { error: NextResponse }> {
  try {
    return { memos: await listVoiceMemos() };
  } catch (e) {
    const failure = voiceMemosFailure(e);
    return { error: jsonError(failure.error, failure.status) };
  }
}

/** Every recording, newest first, each with the lecture it was imported as, if any. */
export async function GET(req: NextRequest) {
  // Each call clones the database and runs sqlite3, so unlike other GETs a
  // page on another localhost port (same-site) may not set one off.
  if (!isSameOriginFetch(req.headers.get("sec-fetch-site"))) {
    return jsonError("Cross-site requests are not allowed", 403);
  }
  const read = await readMemos();
  if ("error" in read) return read.error;

  const imported = await db.page.findMany({
    where: { audioFilePath: { contains: memoAudioStem("") } },
    select: { id: true, audioFilePath: true },
  });
  return NextResponse.json({
    memos: read.memos.map(({ id, title, recordedAt, durationSeconds }) => ({
      id,
      title,
      recordedAt,
      durationSeconds,
      pageId: imported.find((p) => p.audioFilePath?.includes(memoAudioStem(id)))?.id ?? null,
    })),
  });
}

/**
 * Copies one recording into Lectern as a new lecture in the course, exactly as
 * an upload would leave it; the client then transcribes it like any upload.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const result = await withValidation(importVoiceMemoSchema, body);
  if ("error" in result) return result.error;
  const { memoId, folderId } = result.data;

  const folder = await db.folder.findUnique({ where: { id: folderId }, select: { id: true } });
  if (!folder) return jsonError("Course not found", 404);

  const read = await readMemos();
  if ("error" in read) return read.error;
  // The browser only names a memo; which file that is comes from the database again, here.
  const memo = read.memos.find((m) => m.id === memoId);
  if (!memo) return jsonError("That recording is no longer in Voice Memos.", 404);

  const existing = await db.page.findFirst({
    where: { audioFilePath: { contains: memoAudioStem(memo.id) } },
    select: { title: true },
  });
  if (existing) return jsonError(`Already imported as “${existing.title}”.`, 409);

  const notDownloaded = () =>
    jsonError("This recording isn't on this Mac yet. Play it once in Voice Memos so iCloud downloads it.", 409);
  let source: { file: string; size: number };
  try {
    source = await resolveRecording(memo.fileName);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return notDownloaded();
    if (!code) return jsonError("That recording's file is not inside the Voice Memos folder.", 422);
    const failure = voiceMemosFailure(e);
    return jsonError(failure.error, failure.status);
  }
  // A half-synced recording can exist as an empty file.
  if (source.size === 0) return notDownloaded();
  if (source.size > MAX_RECORDING_BYTES) {
    return jsonError(
      `This recording is over ${MAX_RECORDING_BYTES / 2 ** 20} MB, the most Lectern takes in one file. Trim it in Voice Memos, then import it again.`,
      413
    );
  }

  let audioFilePath: string;
  try {
    audioFilePath = await copyAudioFile(source.file, memoAudioStem(memo.id), path.extname(memo.fileName).slice(1));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // Deleted or evicted since it was resolved above: not a missing Voice Memos library.
    if (code === "ENOENT") return jsonError("That recording is no longer in Voice Memos.", 404);
    if (code !== "EEXIST") {
      const failure = voiceMemosFailure(e);
      return jsonError(failure.error, failure.status);
    }
    // ponytail: a crash between this copy and the page below leaves the file with no lecture; the message names the fix.
    return jsonError(
      `This recording is already being imported. Refresh the course in a moment; if it still has no lecture for it, an earlier import was cut short: delete storage/audio/${memoAudioStem(memo.id)}.* and import again.`,
      409
    );
  }

  try {
    const page = await db.page.create({
      data: {
        title: `${memo.title} (${shortDate(memo.recordedAt)})`,
        folderId,
        audioFilePath,
        audioDuration: memo.durationSeconds,
      },
    });
    return NextResponse.json({ page }, { status: 201 });
  } catch (e) {
    await deleteAudioFile(audioFilePath);
    throw e;
  }
}
