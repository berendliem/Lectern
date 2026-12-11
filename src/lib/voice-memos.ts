import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// Where iCloud syncs Voice Memos on this Mac. Lectern only ever reads here:
// the database is queried from a private copy and recordings are copied out.
export const RECORDINGS_DIR = path.join(
  homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.VoiceMemos.shared",
  "Recordings"
);
const DB_PATH = path.join(RECORDINGS_DIR, "CloudRecordings.db");

// sqlite3 -json prints an infinite REAL as a bare Inf, which is not JSON and
// would sink the whole list, so those rows stop here; parseMemoRows checks the rest.
const QUERY =
  "SELECT ZUNIQUEID, ZENCRYPTEDTITLE, ZDATE, ZDURATION, ZPATH, ZEVICTIONDATE FROM ZCLOUDRECORDING" +
  " WHERE abs(ZDATE) < 1e300 AND abs(ZDURATION) < 1e300 AND ZEVICTIONDATE IS NULL ORDER BY ZDATE DESC";

/** Core Data counts seconds from 2001-01-01, not 1970. */
const CORE_DATA_EPOCH = 978307200;
/** A century of Core Data seconds. A later date is a corrupt row; a far later one makes toISOString throw. */
const LAST_CORE_DATA_DATE = 100 * 365.25 * 24 * 3600;
/** createPageSchema's cap: the title becomes a lecture title. */
const MAX_TITLE = 300;
const UUID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
/** A bare audio file name: no directory part, not hidden, nothing to traverse with. */
const RECORDING_NAME = /^[^./\0][^/\0]*\.(m4a|qta)$/i;

export type VoiceMemo = {
  id: string;
  title: string;
  recordedAt: string;
  durationSeconds: number;
  fileName: string;
};

/**
 * The title goes into lecture titles and AI prompts: one line, no control or
 * bidi characters that could hide or reorder text, and no longer than a page title.
 */
function cleanTitle(title: string): string {
  return title
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, MAX_TITLE)
    .trimEnd();
}

/**
 * Rows that can't be imported are dropped one at a time: no file name yet, in
 * Recently Deleted, a path that isn't a plain file name, or a date or length
 * that isn't a sane number.
 */
export function parseMemoRows(rows: Record<string, unknown>[]): VoiceMemo[] {
  return rows.flatMap((row) => {
    const { ZUNIQUEID: id, ZENCRYPTEDTITLE: title, ZDATE: date, ZDURATION: duration, ZPATH: fileName } = row;
    if (typeof id !== "string" || !UUID.test(id)) return [];
    if (typeof fileName !== "string" || !RECORDING_NAME.test(fileName)) return [];
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) return [];
    if (typeof date !== "number" || !Number.isFinite(date) || date < 0 || date > LAST_CORE_DATA_DATE) return [];
    if (row.ZEVICTIONDATE != null) return [];
    return [
      {
        id,
        title: (typeof title === "string" && cleanTitle(title)) || "Untitled recording",
        recordedAt: new Date((date + CORE_DATA_EPOCH) * 1000).toISOString(),
        durationSeconds: duration,
        fileName,
      },
    ];
  });
}

export async function listVoiceMemos(): Promise<VoiceMemo[]> {
  // Even a read-only SQLite reader keeps lock state in the live -shm file, so
  // the query runs on a private clone and SQLite never opens the folder's files.
  // ponytail: the two copies are not one snapshot; a write landing between them
  // can fail this read, and reopening the dialog reads again.
  // Real path: sqlite3 -nofollow refuses a symlink anywhere in it, and macOS's /var is one.
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), "lectern-voice-memos-"));
  try {
    const copy = path.join(dir, "CloudRecordings.db");
    // Copy errors keep their errno (EPERM for a privacy block), which SQLite's
    // "unable to open database file" would hide.
    await copyFile(`${DB_PATH}-wal`, `${copy}-wal`, constants.COPYFILE_FICLONE).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    await copyFile(DB_PATH, copy, constants.COPYFILE_FICLONE);
    // -init /dev/null: a ~/.sqliterc would run first, its .shell lines in
    // Lectern's process tree and its .timer-style lines into the JSON.
    const { stdout } = await promisify(execFile)(
      "/usr/bin/sqlite3",
      ["-init", "/dev/null", "-batch", "-bail", "-safe", "-nofollow", "-readonly", "-json", copy, QUERY],
      { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 }
    );
    return parseMemoRows(stdout.trim() ? JSON.parse(stdout) : []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The recording's path and size, or a throw if the name is not a lone regular file directly inside `root`. */
export async function resolveRecording(fileName: string, root = RECORDINGS_DIR): Promise<{ file: string; size: number }> {
  if (!RECORDING_NAME.test(fileName)) throw new Error("not a Voice Memos recording");
  const file = path.join(root, fileName);
  // lstat refuses a symlink even to a file in this folder, like the database;
  // a second hard link could be any file on the volume.
  // ponytail: checked by path, then copied by path; an fd-based copy closes the gap if the folder is ever hostile.
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1) throw new Error("not a Voice Memos recording");
  return { file, size: info.size };
}

/** The stored audio's file stem: names the memo, so a lecture's audio path says which memo it came from. */
export function memoAudioStem(memoId: string): string {
  return `voice-memo-${memoId}`;
}

export function voiceMemosFailure(e: unknown): { status: number; error: string } {
  console.error("[voice-memos] reading or copying failed:", e);
  const code = (e as NodeJS.ErrnoException | null)?.code;
  if (code === "EPERM" || code === "EACCES") {
    return {
      status: 403,
      error:
        "macOS is keeping Voice Memos private from Lectern. Open System Settings → Privacy & Security → Full Disk Access, turn it on for the app Lectern runs in (Terminal, iTerm, or your editor), then quit and restart Lectern. That lets every program started from that app read private data such as Mail and Messages, so grant it only to the app that actually runs Lectern.",
    };
  }
  if (code === "ENOSPC") {
    return { status: 507, error: "This Mac's disk is full. Free some space, then import again." };
  }
  // A missing /usr/bin/sqlite3 is ENOENT too, but says nothing about Voice Memos.
  if (code === "ENOENT" && !(e as NodeJS.ErrnoException).syscall?.startsWith("spawn")) {
    return {
      status: 404,
      error: "No Voice Memos on this Mac. Turn on Voice Memos in iCloud settings and open the Voice Memos app once.",
    };
  }
  return { status: 502, error: "Could not read Voice Memos. Lectern's terminal output has the details." };
}
