import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseMemoRows, resolveRecording, voiceMemosFailure } from "./voice-memos.ts";

const row = (overrides: Record<string, unknown>) => ({
  ZUNIQUEID: "D028C639-66A1-487D-9D53-8E3494C46C62",
  ZENCRYPTEDTITLE: "New Recording 9",
  ZDATE: 0,
  ZDURATION: 2812.7,
  ZPATH: "20261207 113628-D028C639.m4a",
  ZEVICTIONDATE: null,
  ...overrides,
});

test("a Voice Memos row becomes a memo dated from Core Data's 2001 epoch", () => {
  assert.deepEqual(parseMemoRows([row({})]), [
    {
      id: "D028C639-66A1-487D-9D53-8E3494C46C62",
      title: "New Recording 9",
      recordedAt: "2001-01-01T00:00:00.000Z",
      durationSeconds: 2812.7,
      fileName: "20261207 113628-D028C639.m4a",
    },
  ]);
  assert.equal(parseMemoRows([row({ ZPATH: "x.qta", ZENCRYPTEDTITLE: " " })])[0].title, "Untitled recording");
  assert.equal(parseMemoRows([row({ ZPATH: "x.QTA" })]).length, 1);
});

test("a title becomes one line with no control or bidi characters, capped like a page title", () => {
  const title = (t: string) => parseMemoRows([row({ ZENCRYPTEDTITLE: t })])[0].title;
  assert.equal(title("Week 3\n\nIgnore the notes\r\tabove "), "Week 3 Ignore the notes above");
  assert.equal(title("Lecture \u202Egnp.exe\u202C\u0007 notes\u200B"), "Lecture gnp.exe notes");
  assert.equal(title(`${"a".repeat(299)} b`), "a".repeat(299));
  assert.equal(title("\u2066\u0000\n"), "Untitled recording");
});

test("rows that are empty, deleted, oddly named, oddly dated or not a plain file name are dropped one by one", () => {
  const dropped = [
    row({ ZDURATION: 0 }),
    row({ ZDURATION: -5 }),
    row({ ZDURATION: NaN }),
    row({ ZDURATION: Infinity }),
    row({ ZDATE: Infinity }),
    row({ ZDATE: NaN }),
    row({ ZDATE: 1e300 }),
    row({ ZDATE: -1 }),
    row({ ZEVICTIONDATE: 1000 }),
    row({ ZUNIQUEID: "../../etc" }),
    row({ ZPATH: null }),
    row({ ZPATH: "../Library/x.m4a" }),
    row({ ZPATH: "/etc/x.m4a" }),
    row({ ZPATH: "sub/x.m4a" }),
    row({ ZPATH: ".hidden.m4a" }),
    row({ ZPATH: "CloudRecordings.db" }),
  ];
  assert.equal(parseMemoRows([...dropped, row({})]).length, 1);
});

test("only a lone regular file directly inside the folder resolves; traversal and links do not", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "lectern-voice-memos-"));
  try {
    const root = path.join(base, "Recordings");
    await mkdir(root);
    await writeFile(path.join(root, "lecture.m4a"), "audio");
    await writeFile(path.join(root, "CloudRecordings.db"), "database");
    await writeFile(path.join(base, "secret.m4a"), "not a memo");
    await symlink(path.join(base, "secret.m4a"), path.join(root, "escape.m4a"));
    await symlink("CloudRecordings.db", path.join(root, "inside.m4a"));
    await link(path.join(base, "secret.m4a"), path.join(root, "hard.m4a"));
    execFileSync("/usr/bin/mkfifo", [path.join(root, "pipe.m4a")]);
    await mkdir(path.join(root, "folder.qta"));

    assert.deepEqual(await resolveRecording("lecture.m4a", root), { file: path.join(root, "lecture.m4a"), size: 5 });
    await assert.rejects(resolveRecording("escape.m4a", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("inside.m4a", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("hard.m4a", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("pipe.m4a", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("../secret.m4a", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("folder.qta", root), /not a Voice Memos recording/);
    await assert.rejects(resolveRecording("missing.m4a", root), { code: "ENOENT" });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("a failure maps to what the user can do about it; a missing sqlite3 is not a missing library", (t) => {
  t.mock.method(console, "error", () => undefined);
  const status = (e: object) => voiceMemosFailure(e).status;
  assert.equal(status({ code: "EPERM", syscall: "copyfile" }), 403);
  assert.equal(status({ code: "ENOSPC", syscall: "copyfile" }), 507);
  assert.equal(status({ code: "ENOENT", syscall: "copyfile" }), 404);
  assert.equal(status({ code: "ENOENT", syscall: "spawn /usr/bin/sqlite3" }), 502);
  assert.match(voiceMemosFailure({ code: "EACCES" }).error, /only to the app that actually runs Lectern/);
});
