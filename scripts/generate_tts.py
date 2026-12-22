#!/usr/bin/env python3
"""Pre-generate Czech TTS audio via Microsoft Edge TTS (edge-tts).

Reads the word, adjective, and pronoun banks, collects every unique form,
and synthesizes one MP3 per unique string under ``static/audio/cs/<shard>/``.
Emits ``static/audio/index.json`` mapping text -> relative path so the
frontend can look up pre-generated audio by exact text equality.

Sentences are intentionally NOT pre-generated: the combinatorial explosion
would be huge, and the frontend falls back to the Web Speech API for them.

Filename scheme: ``sha1(voice|text)[:16]``. Editing a string produces a new
file; the old one becomes an orphan until ``--prune``.

Usage:
    pnpm tts:generate [-- FLAGS]         # or: python3 scripts/generate_tts.py

Flags:
    --voice <name>        edge-tts voice (default: cs-CZ-VlastaNeural;
                          alternate: cs-CZ-AntoninNeural)
    --only "a,b,c"        regenerate only the listed strings and merge into
                          the existing manifest. Implies --force.
    --prune               after a full run, delete MP3s no longer referenced
                          by the manifest. Refused with --only or --limit: a
                          partial run does not know the full set of files.
    --limit N             smoke-test: process only the first N items. Like
                          --only it merges into the existing manifest, so it
                          never truncates index.json / forms.json.
    --dry-run             count items and chars without generating.
    --force               rebuild all files, ignoring existing ones.
    --out-dir <dir>       write MP3s and manifests somewhere other than
                          static/audio (for trying the script out).

A text is listed in the manifest only when its MP3 exists and is non-empty,
so a failed synthesis is never advertised to the app; the run exits non-zero
and a re-run picks the failures up.

The script is resumable: files that already exist are skipped. Re-runs
after small edits take seconds, not minutes. Run this after editing any of
``word_bank.json``, ``adjective_bank.json``, ``determiner_bank.json``,
``pronoun_bank.json``.

Bootstrap: if ``scripts/.venv-tts/`` does not exist, the script creates it
automatically (preferring ``uv`` when available) and re-execs inside that
venv. That keeps ``pnpm tts:generate`` a one-step command.

Troubleshooting 403 errors: Microsoft periodically rotates the ``Sec-MS-GEC``
DRM token, which breaks older ``edge-tts`` releases. Bump ``edge-tts`` in
``scripts/requirements-tts.txt`` to the latest version, delete
``scripts/.venv-tts/``, and re-run.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Iterable, Optional


REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "src" / "lib" / "data"
OUT_DIR = REPO_ROOT / "static" / "audio"
VENV_DIR = REPO_ROOT / "scripts" / ".venv-tts"
REQ_FILE = REPO_ROOT / "scripts" / "requirements-tts.txt"

DEFAULT_VOICE = "cs-CZ-VlastaNeural"
HASH_LEN = 16
CONCURRENCY = 8
MAX_RETRIES = 3


def bootstrap_venv() -> None:
    """Ensure this script runs inside the tts venv.

    We do this in the CLI entry path rather than at import time so ``--help``
    etc. still work without a venv. If we're already running in the venv,
    no-op. If the venv exists but we're on a different interpreter (common
    when invoked via ``pnpm tts:generate`` which uses system python3),
    re-exec into the venv python. If the venv doesn't exist yet, create it
    first, then re-exec.
    """
    python_bin = VENV_DIR / "bin" / "python3"
    # Compare sys.prefix (not sys.executable) because the venv's python3 is
    # typically a symlink chain pointing back at the system interpreter —
    # resolve() would claim we're already in the venv when we're not. A real
    # venv sets sys.prefix to the venv dir regardless of the underlying binary.
    try:
        in_venv = Path(sys.prefix).resolve() == VENV_DIR.resolve()
    except (OSError, RuntimeError):
        in_venv = False
    if in_venv:
        return

    if not python_bin.exists():
        print(f"[bootstrap] creating venv at {VENV_DIR}", flush=True)
        uv = shutil.which("uv")
        if uv:
            subprocess.check_call([uv, "venv", str(VENV_DIR)])
            subprocess.check_call(
                [uv, "pip", "install", "--python", str(python_bin), "-r", str(REQ_FILE)]
            )
        else:
            subprocess.check_call([sys.executable, "-m", "venv", str(VENV_DIR)])
            subprocess.check_call(
                [str(python_bin), "-m", "pip", "install", "--upgrade", "pip"]
            )
            subprocess.check_call(
                [str(python_bin), "-m", "pip", "install", "-r", str(REQ_FILE)]
            )
        print("[bootstrap] venv ready; re-executing script", flush=True)
    else:
        print("[bootstrap] re-executing in venv", flush=True)

    os.execv(str(python_bin), [str(python_bin), str(Path(__file__).resolve()), *sys.argv[1:]])


def load_json(path: Path) -> object:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def _collect_strings(value: object, sink: set[str]) -> None:
    """Walk arbitrary JSON and collect every non-empty string."""
    if isinstance(value, str):
        s = value.strip()
        if s:
            sink.add(s)
    elif isinstance(value, list):
        for item in value:
            _collect_strings(item, sink)
    elif isinstance(value, dict):
        for v in value.values():
            _collect_strings(v, sink)


def collect_texts() -> list[str]:
    """Collect every unique noun/adjective/pronoun form to synthesize."""
    texts: set[str] = set()

    word_bank = load_json(DATA_DIR / "word_bank.json")
    if isinstance(word_bank, list):
        for entry in word_bank:
            if not isinstance(entry, dict):
                continue
            lemma = entry.get("lemma")
            if isinstance(lemma, str) and lemma.strip():
                texts.add(lemma.strip())
            _collect_strings(entry.get("forms"), texts)
            _collect_strings(entry.get("variantForms"), texts)

    # Determiners (můj, ten) are stored in the adjective shape.
    adj_bank: list[object] = []
    for name in ("adjective_bank.json", "determiner_bank.json"):
        bank = load_json(DATA_DIR / name)
        if isinstance(bank, list):
            adj_bank.extend(bank)
    if adj_bank:
        for entry in adj_bank:
            if not isinstance(entry, dict):
                continue
            lemma = entry.get("lemma")
            if isinstance(lemma, str) and lemma.strip():
                texts.add(lemma.strip())
            _collect_strings(entry.get("forms"), texts)
            _collect_strings(entry.get("variantForms"), texts)

    pron_bank = load_json(DATA_DIR / "pronoun_bank.json")
    if isinstance(pron_bank, list):
        for entry in pron_bank:
            if not isinstance(entry, dict):
                continue
            lemma = entry.get("lemma")
            if isinstance(lemma, str) and lemma.strip():
                texts.add(lemma.strip())
            _collect_strings(entry.get("forms"), texts)
            _collect_strings(entry.get("variantForms"), texts)

    # Skip tokens like "mě/mne" (slash-separated alternatives) verbatim — the
    # TTS would read the slash. Split them into alternatives instead so each
    # variant gets its own file. The ``prep`` pronoun fields sometimes hold
    # "mne/mě"; keep both sides available.
    expanded: set[str] = set()
    for t in texts:
        if "/" in t:
            for piece in t.split("/"):
                p = piece.strip()
                if p:
                    expanded.add(p)
        else:
            expanded.add(t)

    return sorted(expanded)


def path_for(voice: str, text: str) -> tuple[str, Path]:
    """Return (relative path under static/audio, absolute path)."""
    h = hashlib.sha1(f"{voice}|{text}".encode("utf-8")).hexdigest()[:HASH_LEN]
    shard = h[:2]
    rel = f"cs/{shard}/{h}.mp3"
    abs_path = OUT_DIR / rel
    return rel, abs_path


def _synthesis_text(text: str) -> str:
    """Append a trailing period so edge-tts holds long final vowels (e.g. -ý).

    Without punctuation the voice clips the last syllable. The manifest key
    stays the original text so client-side lookup is unchanged and filenames
    (which hash the key) don't shift. Skip if the text already ends in
    sentence-terminal punctuation.
    """
    stripped = text.rstrip()
    if stripped.endswith((".", "?", "!")):
        return text
    return f"{text}."


def has_audio(abs_path: Path) -> bool:
    """True when the MP3 exists and is not empty."""
    try:
        return abs_path.stat().st_size > 0
    except OSError:
        return False


async def synth_one(text: str, voice: str, abs_path: Path) -> None:
    import edge_tts  # lazily imported so --help works pre-bootstrap

    abs_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = abs_path.with_suffix(abs_path.suffix + ".part")
    communicate = edge_tts.Communicate(text=_synthesis_text(text), voice=voice)
    await communicate.save(str(tmp))
    if tmp.stat().st_size == 0:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"empty audio for {text!r}")
    tmp.replace(abs_path)


async def synth_with_retry(text: str, voice: str, abs_path: Path) -> None:
    delay = 1.0
    last_err: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            await synth_one(text, voice, abs_path)
            return
        except Exception as e:  # noqa: BLE001 — we want to retry any transient error
            last_err = e
            if attempt == MAX_RETRIES:
                break
            await asyncio.sleep(delay)
            delay *= 2
    assert last_err is not None
    raise last_err


async def run(
    texts: list[str], voice: str, force: bool
) -> tuple[dict[str, str], int, int, list[tuple[str, str]]]:
    """Return (manifest_entries, generated, skipped, failures)."""
    sem = asyncio.Semaphore(CONCURRENCY)
    entries: dict[str, str] = {}
    generated = 0
    skipped = 0
    failures: list[tuple[str, str]] = []
    done = 0
    total = len(texts)

    async def worker(text: str) -> None:
        nonlocal generated, skipped, done
        rel, abs_path = path_for(voice, text)
        if not force and has_audio(abs_path):
            skipped += 1
        else:
            async with sem:
                try:
                    await synth_with_retry(text, voice, abs_path)
                    generated += 1
                except Exception as e:  # noqa: BLE001
                    failures.append((text, repr(e)))
                    # Print each failure live so we can diagnose mid-run
                    # without waiting for the full batch to finish.
                    print(f"FAIL {text!r}: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
        # Only advertise a text whose recording is really on disk. After a
        # failed forced re-synthesis the previous file is still there
        # (synth_one writes to .part first), so its entry stays valid.
        if has_audio(abs_path):
            entries[text] = rel
        done += 1
        if done % 100 == 0 or done == total:
            print(f"[{done}/{total}] generated={generated} skipped={skipped} failed={len(failures)}", flush=True)

    await asyncio.gather(*(worker(t) for t in texts))
    return entries, generated, skipped, failures


def manifest_voice() -> Optional[str]:
    """The voice the existing manifest was generated with, if there is one."""
    manifest_path = OUT_DIR / "index.json"
    if not manifest_path.exists():
        return None
    try:
        existing = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    voice = existing.get("voice") if isinstance(existing, dict) else None
    return voice if isinstance(voice, str) else None


def write_manifest(entries: dict[str, str], voice: str) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT_DIR / "index.json"
    payload = {
        "voice": voice,
        "entries": {k: entries[k] for k in sorted(entries.keys())},
    }
    with manifest_path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
    write_forms(payload)


def write_forms(manifest: dict[str, object]) -> None:
    """Write forms.json: the voice and the sorted texts that have a recording.

    This is what the app downloads. A path is ``path_for(voice, text)``, so the
    client computes it and only needs to know which texts exist; index.json
    stays the full record for this script and the R2 upload.
    """
    entries = manifest.get("entries")
    texts = sorted(entries.keys()) if isinstance(entries, dict) else []
    with (OUT_DIR / "forms.json").open("w", encoding="utf-8") as f:
        json.dump({"voice": manifest.get("voice"), "forms": texts}, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")


def parse_args(argv: Iterable[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Pre-generate Czech TTS audio via edge-tts")
    p.add_argument("--voice", default=DEFAULT_VOICE, help=f"Edge TTS voice name (default: {DEFAULT_VOICE})")
    p.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Only generate the first N items; merges into the existing manifest like --only",
    )
    p.add_argument(
        "--out-dir",
        default=None,
        help="Output directory for MP3s and manifests (default: static/audio)",
    )
    p.add_argument("--dry-run", action="store_true", help="Count items and total chars without generating")
    p.add_argument("--force", action="store_true", help="Regenerate even if MP3 already exists")
    p.add_argument(
        "--only",
        default=None,
        help="Comma-separated list of exact strings to (re)generate. Skips the full collection.",
    )
    p.add_argument(
        "--prune",
        action="store_true",
        help="After a full run, delete MP3 files under static/audio/cs/ that aren't in the "
        "manifest. Not allowed with --only or --limit.",
    )
    return p.parse_args(list(argv))


def prune_orphans(keep_rel_paths: set[str]) -> int:
    """Delete MP3s under OUT_DIR/cs/ that aren't referenced by the manifest."""
    cs_dir = OUT_DIR / "cs"
    if not cs_dir.exists():
        return 0
    keep_abs = {OUT_DIR / rel for rel in keep_rel_paths}
    removed = 0
    for mp3 in cs_dir.rglob("*.mp3"):
        if mp3 not in keep_abs:
            mp3.unlink()
            removed += 1
    return removed


def main(argv: list[str]) -> int:
    global OUT_DIR
    args = parse_args(argv)
    if args.out_dir:
        OUT_DIR = Path(args.out_dir).resolve()

    # A partial run sees only some of the texts: it must merge into the
    # existing manifest instead of replacing it, and must never prune.
    partial = args.only is not None or args.limit is not None
    if partial and args.prune:
        print(
            "error: --prune needs a full run; it cannot be combined with --only or --limit "
            "(every recording outside the partial set would be deleted).",
            file=sys.stderr,
        )
        return 2
    if args.limit is not None and args.limit < 0:
        print("error: --limit must be 0 or more", file=sys.stderr)
        return 2

    if args.only is not None:
        texts = sorted({s.strip() for s in args.only.split(",") if s.strip()})
        # --only implies --force: the user asked for these specific items.
        args.force = True
    else:
        texts = collect_texts()
        if args.limit is not None:
            texts = texts[: args.limit]

    total_chars = sum(len(t) for t in texts)
    print(f"collected {len(texts)} unique strings ({total_chars} chars) for voice {args.voice}", flush=True)

    if args.dry_run:
        return 0

    # Paths are sha1(voice|text) and the app computes them from the manifest's
    # one voice, so a partial run can't add a second voice to it.
    if partial:
        prior_voice = manifest_voice()
        if prior_voice is not None and prior_voice != args.voice:
            print(
                f"error: the manifest was generated with voice {prior_voice}; --only / --limit cannot "
                f"add {args.voice} to it. Regenerate everything with the new voice instead.",
                file=sys.stderr,
            )
            return 2

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    entries, generated, skipped, failures = asyncio.run(run(texts, args.voice, args.force))

    # With --only / --limit we're patching a subset — merge into the existing
    # manifest rather than overwriting it with just the patched entries.
    if partial:
        manifest_path = OUT_DIR / "index.json"
        if manifest_path.exists():
            try:
                existing = json.loads(manifest_path.read_text(encoding="utf-8"))
                prior_entries = existing.get("entries") if isinstance(existing, dict) else None
                if isinstance(prior_entries, dict):
                    merged = {**prior_entries, **entries}
                    entries = merged
            except (json.JSONDecodeError, OSError):
                pass

    write_manifest(entries, args.voice)

    pruned = 0
    if args.prune:
        if failures:
            # A failed text is missing from the manifest; pruning now could
            # only lose recordings, never tidy anything a re-run wouldn't.
            print("skipping --prune: some syntheses failed; re-run first", file=sys.stderr)
        else:
            pruned = prune_orphans(set(entries.values()))

    print(
        f"done: generated={generated} skipped={skipped} failed={len(failures)} "
        f"pruned={pruned} manifest={OUT_DIR / 'index.json'}",
        flush=True,
    )
    if failures:
        print("failures:", file=sys.stderr)
        for text, err in failures[:50]:
            print(f"  {text!r}: {err}", file=sys.stderr)
        if len(failures) > 50:
            print(f"  ... and {len(failures) - 50} more", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    # Only bootstrap/re-exec when running the actual generation; skip during
    # --help/--dry-run so those stay instant in clean checkouts.
    if "--help" not in sys.argv and "-h" not in sys.argv:
        bootstrap_venv()
    raise SystemExit(main(sys.argv[1:]))
