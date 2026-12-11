"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Mic } from "lucide-react";
import { transcribePage } from "@/components/recording/upload";
import { useTasks } from "@/components/tasks/TaskProvider";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatElapsed, shortDate } from "@/lib/format";
import { postTask } from "@/lib/tasks";
import type { VoiceMemo } from "@/lib/voice-memos";

type Memo = Omit<VoiceMemo, "fileName"> & { pageId: string | null };

const UNREACHABLE = "Could not reach Lectern. Check it is still running, then try again.";

/**
 * Imports recordings that iCloud synced from Voice Memos. The server copies each
 * one in as a new lecture, then it is transcribed exactly like an upload.
 */
export function VoiceMemoImportButton({ folderId }: { folderId: string }) {
  const router = useRouter();
  const { run, task, clear } = useTasks();
  const taskKey = `folder:${folderId}:voice-memo-import`;
  const current = task(taskKey);
  const running = current?.status === "running";

  const [open, setOpen] = useState(false);
  const [memos, setMemos] = useState<Memo[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Closing and reopening starts a second read; only the latest may fill the list.
  const requestIdRef = useRef(0);

  async function openPicker() {
    const requestId = ++requestIdRef.current;
    setOpen(true);
    setMemos(null);
    setSelected(new Set());
    setError(null);
    try {
      const res = await fetch("/api/voice-memos");
      const body = await res.json().catch(() => ({}));
      if (requestId !== requestIdRef.current) return;
      if (res.ok) setMemos(body.memos);
      else setError(body.error ?? "Could not read Voice Memos.");
    } catch {
      if (requestId === requestIdRef.current) setError(UNREACHABLE);
    }
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function startImport() {
    const picked = memos?.filter((m) => selected.has(m.id)) ?? [];
    setOpen(false);
    clear([taskKey]);
    const imported: { id: string; title: string }[] = [];
    await run(
      { key: taskKey, label: `Importing ${picked.length} from Voice Memos…`, href: `/folders/${folderId}` },
      async ({ step }) => {
        const failed: string[] = [];
        for (const memo of picked) {
          step(memo.title);
          try {
            const { page } = (await postTask(
              "/api/voice-memos",
              "That recording could not be imported.",
              { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ memoId: memo.id, folderId }) },
              UNREACHABLE
            )) as { page: { id: string; title: string } };
            imported.push(page);
          } catch (e) {
            failed.push(`${memo.title}: ${e instanceof Error ? e.message : "could not be imported"}`);
          }
        }
        if (failed.length > 0) throw new Error(failed.join(" "));
      }
    );
    router.refresh();
    // One at a time: each is a long transcription, and every lecture's own
    // banner shows its progress and offers the retry if one fails.
    for (const page of imported) {
      await run(
        { key: `page:${page.id}:transcribe`, label: `Transcribing ${page.title}…`, href: `/pages/${page.id}` },
        async () => {
          // While it waited its turn, the lecture may have been started from its
          // own page; transcribing again would reset its cleaned transcript and chapters.
          const current = (await fetch(`/api/pages/${page.id}`)
            .then((res) => res.json())
            .catch(() => ({}))) as { page?: { status: string } };
          if (!current.page) throw new Error("Could not check this lecture before transcribing it.");
          if (current.page.status !== "DRAFT") return;
          const transcribed = await transcribePage(page.id);
          if (!transcribed.ok) throw new Error(transcribed.error);
        }
      );
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <Button variant="secondary" disabled={running} onClick={() => void openPicker()}>
        {running ? (
          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
        ) : (
          <Mic className="h-4 w-4" strokeWidth={2} />
        )}
        {running ? "Importing…" : "Voice Memos"}
      </Button>
      {current?.status === "error" && (
        <p role="alert" className="max-w-sm text-right text-[13px] text-red-600">
          {current.error}
        </p>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Import from Voice Memos">
        <div className="flex flex-col gap-3">
          {error && (
            <p role="alert" className="text-[13px] text-red-600">
              {error}
            </p>
          )}
          {!error && !memos && (
            <p role="status" aria-live="polite" className="flex items-center gap-2 text-[13px] text-muted-2">
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              Reading Voice Memos…
            </p>
          )}
          {memos?.length === 0 && <p className="text-[13px] text-muted-2">No recordings in Voice Memos yet.</p>}
          {memos && memos.length > 0 && (
            <>
              <ul className="flex max-h-[55vh] flex-col gap-1 overflow-y-auto pr-1">
                {memos.map((m) => (
                  <li key={m.id}>
                    <label className={`flex items-baseline gap-2 text-[14px] ${m.pageId ? "text-muted-2" : ""}`}>
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        disabled={m.pageId !== null}
                        onChange={() => toggle(m.id)}
                      />
                      <span className="min-w-0 flex-1 truncate">{m.title}</span>
                      <span className="shrink-0 text-[12px] text-muted-2">
                        {shortDate(m.recordedAt)} · {formatElapsed(Math.round(m.durationSeconds))}
                        {m.pageId && (
                          <>
                            {" · "}
                            <Link href={`/pages/${m.pageId}`} className="underline">
                              Imported
                            </Link>
                          </>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-[12.5px] text-muted-2">
                Each recording is copied into this course as a new lecture and transcribed. Voice Memos is left untouched.
              </p>
              <Button className="self-end" disabled={selected.size === 0} onClick={() => void startImport()}>
                Import {selected.size} {selected.size === 1 ? "recording" : "recordings"}
              </Button>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
