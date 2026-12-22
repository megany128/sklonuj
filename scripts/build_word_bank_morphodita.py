#!/usr/bin/env python3
"""
Build word_bank.json using MorphoDiTa (Charles University, ÚFAL) for declension
forms and kaikki.org (Wiktionary) for English translations.

MorphoDiTa provides academically rigorous Czech morphological data from the
Prague Dependency Treebank project. Translations are sourced from Wiktionary
via kaikki.org and can be manually overridden in starter_nouns_meta.csv.

Usage:
    python3 scripts/build_word_bank_morphodita.py --merge --only "a,b,c"   # the normal way
    python3 scripts/build_word_bank_morphodita.py --merge                  # every lemma not in the bank yet
    python3 scripts/build_word_bank_morphodita.py --full-rebuild           # destructive, see below

Modes:
    --full-rebuild
            Rebuild every lemma in starter_lemmas.txt from MorphoDiTa and
            REPLACE word_bank.json with the result. This throws away every
            noun that is in the JSON but not in the lemma list, and every
            hand-audited category, difficulty and paradigm the meta CSV does
            not mirror (hundreds of nouns), so the script refuses to do it
            unless this flag is given. The ``irregular`` flag comes from
            form_overrides.json; older entries that only carry it in the JSON
            keep it from the previous word_bank.json.
    --merge Keep the existing word_bank.json untouched and append only the
            lemmas from starter_lemmas.txt that aren't in it yet. Use this
            when adding vocabulary — the JSON has hand-audited categories and
            difficulty that the meta CSV doesn't fully mirror.
    --only  (merge mode) Restrict processing to the listed lemmas — from
            starter_lemmas.txt or already in word_bank.json. Listed lemmas
            that already exist are rebuilt in place: forms, variants,
            translation and note are re-derived from MorphoDiTa + the meta
            CSV, but the hand-audited ``categories``, ``difficulty`` and
            ``paradigm`` already in word_bank.json are kept (the meta CSV only
            fills them in when the JSON has none; a differing CSV value is
            reported, not applied, unless ``--take-meta`` is given).
    --drop  (merge mode) remove the listed lemmas from word_bank.json.

Per-lemma metadata columns in starter_nouns_meta.csv:
    lemma, translation, paradigm, difficulty, categories, note
    ``note`` becomes ``declensionNote`` — a short learner-facing remark shown
    with the paradigm notes (e.g. diminutive fleeting-vowel warnings).

Output:
    - src/lib/data/word_bank.json       (final JSON for the app)

Exit status is non-zero when any requested lemma was skipped because
MorphoDiTa returned no usable noun forms (the rest are still written).

Grammatical animacy exists only for masculine nouns, so ``animate`` is always
false for feminine and neuter nouns, whatever MorphoDiTa or an override says.

Requirements:
    - Internet connection (MorphoDiTa REST API; kaikki.org only when a
      requested lemma has no translation in the meta CSV or the bank)
    - Python 3.8+
"""

import argparse
import csv
import gzip
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional

from paradigm_detect import detect_paradigm

SCRIPT_DIR = Path(__file__).parent
META_CSV_PATH = SCRIPT_DIR / "starter_nouns_meta.csv"
FORM_OVERRIDES_PATH = SCRIPT_DIR / "form_overrides.json"
LEMMAS_PATH = SCRIPT_DIR / "starter_lemmas.txt"
OUTPUT_JSON_PATH = SCRIPT_DIR.parent / "src" / "lib" / "data" / "word_bank.json"

# --- MorphoDiTa API ---
MORPHODITA_API = "https://lindat.mff.cuni.cz/services/morphodita/api"
MORPHODITA_BATCH_SIZE = 50  # lemmas per API call

# --- Kaikki.org (Wiktionary) ---
KAIKKI_GZ_URL = (
    "https://kaikki.org/dictionary/Czech/kaikki.org-dictionary-Czech.jsonl.gz"
)

# --- Czech morphological tag positions (Prague positional tagset) ---
# Position 0: POS (N = noun)
# Position 2: Gender (M = masc animate, I = masc inanimate, F = feminine, N = neuter)
# Position 3: Number (S = singular, P = plural)
# Position 4: Case (1-7)
# Position 14: Variant (- = standard, digits = colloquial/archaic)

GENDER_MAP = {"M": ("m", True), "I": ("m", False), "F": ("f", False), "N": ("n", False)}

def load_lemmas(path: Path) -> list[str]:
    """Load lemmas from starter_lemmas.txt, ignoring comments and blanks."""
    lemmas = []
    seen = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            word = line.strip()
            if not word or word.startswith("#"):
                continue
            lower = word.lower()
            if lower not in seen:
                lemmas.append(lower)
                seen.add(lower)
    return lemmas


def load_meta_csv(path: Path) -> dict[str, dict]:
    """Load manual metadata overrides (translations, difficulty, categories)."""
    if not path.exists():
        return {}
    meta = {}
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            meta[row["lemma"].lower()] = row
    return meta


def load_form_overrides(path: Path) -> dict[str, dict[str, object]]:
    """
    Load manual form overrides for irregular nouns.

    File format: JSON object mapping lemma -> override spec. Supported keys:

      - "sg" / "pl": full 7-element primary array (replaces MorphoDiTa output
        for that number; also clears MorphoDiTa-generated variant forms for
        that number).
      - "remove_variants_sg" / "remove_variants_pl": list of case indices
        (0=nom..6=ins) whose MorphoDiTa-generated variants should be dropped.
        Use this to prune wrong variant entries (e.g. spurious masc-animate
        plural endings on inanimate nouns) without overriding the primary
        array.
      - "gender" ("m" | "f" | "n") / "animate" (bool): override MorphoDiTa's
        analysis when it picked the wrong homonym (e.g. "sekáč" the shop, not
        the mower; "panorama" neuter, not feminine).
      - "capitalize" (bool): emit the lemma and all forms capitalized, for
        proper nouns such as holidays and nationality nouns (Vánoce,
        Američanka). Everything else keeps using the lowercase lemma as key.
      - "variants_sg" / "variants_pl": object mapping case index (as a string,
        "0"=nom.."6"=ins) to a list of extra accepted forms. Applied after
        "sg"/"pl" and the remove_* keys, so it is the way to demote a former
        primary to a variant (e.g. jelen: "pl": [... "jeleni" ...],
        "variants_pl": {"0": ["jelenové"]}). Forms equal to the primary are
        ignored.
      - "irregular" (bool): mark the entry ``irregular`` — it fits none of the
        14 noun paradigms (nouns that decline like adjectives: dovolená,
        známý, vstupné), so the app shows its ``declensionNote`` instead of
        the paradigm's rules. The ``paradigm`` column still needs the nearest
        value. Entries flagged by hand in word_bank.json keep the flag too.

    Either key can be omitted to use MorphoDiTa forms for that number.
    """
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _morphodita_api(endpoint: str, data: str) -> dict:
    """Call MorphoDiTa REST API and return parsed JSON response."""
    url = f"{MORPHODITA_API}/{endpoint}"
    post_data = urllib.parse.urlencode({"data": data, "output": "json"}).encode("utf-8")
    req = urllib.request.Request(url, data=post_data, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def resolve_lemma_ids(lemmas: list[str]) -> dict[str, str]:
    """
    Use MorphoDiTa's analyze endpoint to resolve plain lemmas to their
    dictionary lemma IDs (e.g. 'pes' -> 'pes_^(zvíře)', 'dítě' -> 'dítě-1').

    The generate endpoint requires these exact IDs to produce forms.
    """
    lemma_ids: dict[str, str] = {}

    for i in range(0, len(lemmas), MORPHODITA_BATCH_SIZE):
        batch = lemmas[i : i + MORPHODITA_BATCH_SIZE]
        data = " ".join(batch)

        print(
            f"  Resolving lemma IDs: batch {i // MORPHODITA_BATCH_SIZE + 1} "
            f"({len(batch)} lemmas)...",
            file=sys.stderr,
        )

        try:
            response = _morphodita_api("analyze", data)
        except urllib.error.URLError as e:
            print(f"  ERROR: MorphoDiTa analyze failed: {e}", file=sys.stderr)
            sys.exit(1)

        batch_set = set(batch)
        for token_result in response.get("result", []):
            for analysis in token_result:
                token = analysis.get("token", "").lower()
                if token not in batch_set:
                    continue
                if token in lemma_ids:
                    continue
                analyses = analysis.get("analyses", [])
                noun_analyses = [a for a in analyses if a.get("tag", "").startswith("NN")]
                if not noun_analyses:
                    continue
                # Prefer the lemma ID whose base form matches the input token
                # (e.g. for "růže", prefer lemma "růže" over "růž")
                best = None
                for a in noun_analyses:
                    lid = a["lemma"]
                    # Strip lemma ID suffixes like "-1" or "_^(note)"
                    base = lid.split("-")[0].split("_")[0].lower()
                    if base == token:
                        best = lid
                        break
                # Also check if the tag indicates nominative singular (case=1, number=S)
                # which means this analysis treats the token as the base form
                if best is None:
                    for a in noun_analyses:
                        tag = a["tag"]
                        if len(tag) >= 5 and tag[3] == "S" and tag[4] == "1":
                            best = a["lemma"]
                            break
                if best is None:
                    best = noun_analyses[0]["lemma"]
                lemma_ids[token] = best

        if i + MORPHODITA_BATCH_SIZE < len(lemmas):
            time.sleep(0.3)

    return lemma_ids


def fetch_morphodita_forms(lemmas: list[str]) -> dict[str, list[dict]]:
    """
    Two-step MorphoDiTa lookup:
    1. Analyze each lemma to get its full dictionary ID
    2. Generate all inflected forms using that ID

    Returns dict mapping plain lemma -> list of {form, tag} dicts.
    """
    # Step 1: Resolve lemma IDs
    print("  Step 1: Resolving lemma IDs via analyze...", file=sys.stderr)
    lemma_ids = resolve_lemma_ids(lemmas)
    print(f"  Resolved {len(lemma_ids)}/{len(lemmas)} lemma IDs", file=sys.stderr)

    unresolved = [l for l in lemmas if l not in lemma_ids]
    if unresolved:
        print(
            f"  Could not resolve: {', '.join(unresolved)}",
            file=sys.stderr,
        )

    # Step 2: Generate forms using resolved IDs
    print("  Step 2: Generating forms...", file=sys.stderr)
    all_forms: dict[str, list[dict]] = {}

    resolved_lemmas = [(l, lemma_ids[l]) for l in lemmas if l in lemma_ids]

    for i in range(0, len(resolved_lemmas), MORPHODITA_BATCH_SIZE):
        batch = resolved_lemmas[i : i + MORPHODITA_BATCH_SIZE]
        data = "\n".join(lid for _, lid in batch)

        print(
            f"  Generating batch {i // MORPHODITA_BATCH_SIZE + 1} "
            f"({len(batch)} lemmas)...",
            file=sys.stderr,
        )

        try:
            response = _morphodita_api("generate", data)
        except urllib.error.URLError as e:
            print(f"  ERROR: MorphoDiTa generate failed: {e}", file=sys.stderr)
            sys.exit(1)

        for (plain_lemma, _), lemma_result in zip(batch, response.get("result", [])):
            if lemma_result:
                all_forms[plain_lemma] = lemma_result

        if i + MORPHODITA_BATCH_SIZE < len(resolved_lemmas):
            time.sleep(0.3)

    return all_forms


def extract_noun_forms(
    forms: list[dict],
    lemma: str = "",
) -> Optional[tuple[str, bool, list[str], list[str], dict[int, list[str]], dict[int, list[str]]]]:
    """
    Extract the 7 singular and 7 plural case forms from MorphoDiTa output,
    plus any variant forms for each case-number slot.

    Returns (gender, animate, sg_forms[7], pl_forms[7], variant_sg, variant_pl)
    or None if not a noun.
    Only picks standard-variant forms (variant position = '-').
    Skips negated forms (tag position 10 = 'N') for lemmas that do not
    themselves start with 'ne', preventing MorphoDiTa's generated negations
    (e.g. 'nestůl', 'nesrdce') from being used as the primary forms.

    variant_sg/variant_pl map case_idx -> list of additional accepted forms
    (beyond the primary form stored in sg/pl).
    """
    lemma_starts_ne = lemma.lower().startswith("ne")

    sg: list[Optional[str]] = [None] * 7  # cases 1-7
    pl: list[Optional[str]] = [None] * 7
    # Track whether primary form is standard variant
    sg_is_standard: list[bool] = [False] * 7
    pl_is_standard: list[bool] = [False] * 7
    # Collect ALL forms per slot for variant extraction
    sg_all: list[list[str]] = [[] for _ in range(7)]
    pl_all: list[list[str]] = [[] for _ in range(7)]
    gender = None
    animate = None

    for entry in forms:
        tag = entry["tag"]

        # Skip non-noun tags (MorphoDiTa may return abbreviation tags etc.)
        if len(tag) < 5 or tag[0] != "N":
            continue

        # Skip non-standard variants (position 14)
        # '-' = standard, '1' = common variant (e.g. dat -u vs -ovi)
        # '2' and higher are archaic/colloquial and skipped
        if len(tag) > 14 and tag[14] not in ("-", "1"):
            continue

        # Skip negated forms for non-negated lemmas
        # Position 10 in Prague tagset: A = affirmative, N = negated
        if not lemma_starts_ne and len(tag) > 10 and tag[10] == "N":
            continue

        tag_gender = tag[2]  # M, I, F, N
        tag_number = tag[3]  # S, P
        tag_case = tag[4]  # 1-7

        if tag_case not in "1234567":
            continue

        case_idx = int(tag_case) - 1
        form_text = entry["form"]

        # Extract gender/animacy from the first noun tag we see
        if gender is None and tag_gender in GENDER_MAP:
            gender, animate = GENDER_MAP[tag_gender]

        # Determine if this is the standard variant (position 14 = '-')
        is_standard = len(tag) <= 14 or tag[14] == "-"

        if tag_number == "S":
            # Primary form: prefer standard variant ('-') over variant '1'
            if sg[case_idx] is None:
                sg[case_idx] = form_text
                sg_is_standard[case_idx] = is_standard
            elif is_standard and not sg_is_standard[case_idx]:
                # Replace non-standard primary with standard form
                sg[case_idx] = form_text
                sg_is_standard[case_idx] = True
            # Collect all unique forms for this slot
            if form_text not in sg_all[case_idx]:
                sg_all[case_idx].append(form_text)
        elif tag_number == "P":
            if pl[case_idx] is None:
                pl[case_idx] = form_text
                pl_is_standard[case_idx] = is_standard
            elif is_standard and not pl_is_standard[case_idx]:
                pl[case_idx] = form_text
                pl_is_standard[case_idx] = True
            if form_text not in pl_all[case_idx]:
                pl_all[case_idx].append(form_text)

    if gender is None:
        return None

    # Fill missing forms with empty string
    sg_final = [f if f is not None else "" for f in sg]
    pl_final = [f if f is not None else "" for f in pl]

    # Build variant maps: forms beyond the primary one
    variant_sg: dict[int, list[str]] = {}
    variant_pl: dict[int, list[str]] = {}

    for i in range(7):
        extras = [f for f in sg_all[i] if f != sg_final[i]]
        if extras:
            variant_sg[i] = extras
        extras = [f for f in pl_all[i] if f != pl_final[i]]
        if extras:
            variant_pl[i] = extras

    return gender, animate, sg_final, pl_final, variant_sg, variant_pl


def fetch_wiktionary_translations(lemmas: set[str]) -> dict[str, str]:
    """
    Download Czech Wiktionary data from kaikki.org and extract English translations.

    Only downloads entries matching our lemma set.
    """
    translations: dict[str, str] = {}

    print("  Downloading kaikki.org Czech dictionary...", file=sys.stderr)
    try:
        with urllib.request.urlopen(KAIKKI_GZ_URL, timeout=120) as resp:
            raw = resp.read()
    except urllib.error.URLError as e:
        print(f"  WARNING: Could not download Wiktionary data: {e}", file=sys.stderr)
        return translations

    print("  Decompressing and parsing...", file=sys.stderr)
    try:
        data = gzip.decompress(raw)
    except gzip.BadGzipFile:
        data = raw

    for line in data.decode("utf-8").strip().split("\n"):
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue

        word = entry.get("word", "").lower()
        if word not in lemmas:
            continue
        if entry.get("pos") != "noun":
            continue

        # Get first English gloss
        for sense in entry.get("senses", []):
            for gloss in sense.get("glosses", []):
                g = gloss.strip()
                if g:
                    if len(g) > 80:
                        g = g[:77] + "..."
                    translations[word] = g
                    break
            if word in translations:
                break

    return translations


SG_COLS = ["sg_nom", "sg_gen", "sg_dat", "sg_acc", "sg_voc", "sg_loc", "sg_ins"]
PL_COLS = ["pl_nom", "pl_gen", "pl_dat", "pl_acc", "pl_voc", "pl_loc", "pl_ins"]
CROSS_REF_PATTERN = re.compile(
    r"^(genitive|dative|plural|diminutive|augmentative|vocative|"
    r"instrumental|locative|accusative|prepositional)\s+of\b",
    re.IGNORECASE,
)


def _capitalize_entry(entry: dict) -> None:
    """Capitalize the lemma and every form of a proper noun in place
    (``"capitalize": true`` in form_overrides.json)."""

    def cap(form: str) -> str:
        return form[:1].upper() + form[1:]

    entry["lemma"] = cap(entry["lemma"])
    for number in ("sg", "pl"):
        entry["forms"][number] = [cap(f) for f in entry["forms"][number]]
    for by_case in entry.get("variantForms", {}).values():
        for idx, forms in by_case.items():
            by_case[idx] = [cap(f) for f in forms]


def _load_previous_json(path: Path) -> list[dict]:
    """Load the previous word_bank.json for diffing, or return empty list."""
    if not path.exists():
        return []
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return []


def _diff_word_banks(old_words: list[dict], new_words: list[dict]) -> None:
    """Print a concise summary of changes between old and new word bank."""
    old_by_lemma: dict[str, dict] = {w["lemma"]: w for w in old_words}
    new_by_lemma: dict[str, dict] = {w["lemma"]: w for w in new_words}

    old_lemmas = set(old_by_lemma)
    new_lemmas = set(new_by_lemma)

    added = sorted(new_lemmas - old_lemmas)
    removed = sorted(old_lemmas - new_lemmas)

    changed_forms: list[str] = []
    changed_translations: list[str] = []

    for lemma in sorted(old_lemmas & new_lemmas):
        old_w = old_by_lemma[lemma]
        new_w = new_by_lemma[lemma]

        if old_w.get("forms") != new_w.get("forms"):
            changed_forms.append(lemma)
        if old_w.get("translation") != new_w.get("translation"):
            changed_translations.append(lemma)

    if not added and not removed and not changed_forms and not changed_translations:
        print("\nDiff: no changes from previous word_bank.json", file=sys.stderr)
        return

    print(f"\n{'─' * 60}", file=sys.stderr)
    print("DIFF vs previous word_bank.json", file=sys.stderr)
    print(f"{'─' * 60}", file=sys.stderr)

    if added:
        print(f"  Added ({len(added)}): {', '.join(added)}", file=sys.stderr)
    if removed:
        print(f"  Removed ({len(removed)}): {', '.join(removed)}", file=sys.stderr)
    if changed_forms:
        print(
            f"  Changed forms ({len(changed_forms)}): {', '.join(changed_forms)}",
            file=sys.stderr,
        )
    if changed_translations:
        print(
            f"  Changed translations ({len(changed_translations)}): "
            f"{', '.join(changed_translations)}",
            file=sys.stderr,
        )

    print(f"{'─' * 60}", file=sys.stderr)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build word_bank.json from MorphoDiTa forms + Wiktionary glosses."
    )
    parser.add_argument(
        "--merge",
        action="store_true",
        help="keep existing word_bank.json entries; only add lemmas not in it yet",
    )
    parser.add_argument(
        "--full-rebuild",
        action="store_true",
        help="rebuild the whole bank from starter_lemmas.txt + the meta CSV, replacing "
        "word_bank.json (destructive: drops nouns and hand-audited metadata that "
        "only exist in the JSON)",
    )
    parser.add_argument(
        "--only",
        default="",
        help="comma-separated lemmas to (re)build; others are left as they are",
    )
    parser.add_argument(
        "--drop",
        default="",
        help="(merge mode) comma-separated lemmas to remove from word_bank.json",
    )
    parser.add_argument(
        "--take-meta",
        action="store_true",
        help="(merge mode) for rebuilt existing lemmas, take categories/difficulty/"
        "paradigm from the meta CSV instead of keeping the word_bank.json values",
    )
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.merge and args.full_rebuild:
        print("ERROR: --merge and --full-rebuild are opposites; pick one", file=sys.stderr)
        return 2
    if not args.merge and not args.full_rebuild:
        print(
            "ERROR: refusing to rebuild the whole word bank.\n"
            "\n"
            "Without --merge this script regenerates word_bank.json from\n"
            "starter_lemmas.txt and starter_nouns_meta.csv alone. The JSON holds nouns\n"
            "that are not in the lemma list and hand-audited categories, difficulty and\n"
            "paradigms that the meta CSV does not mirror, so a full rebuild would drop\n"
            "hundreds of nouns and change the categories of over a thousand.\n"
            "\n"
            "To add or rebuild specific nouns, run:\n"
            '    python3 scripts/build_word_bank_morphodita.py --merge --only "a,b"\n'
            "\n"
            "If you really mean to replace the whole bank, pass --full-rebuild.",
            file=sys.stderr,
        )
        return 2
    print("=== Building word bank (MorphoDiTa + Wiktionary) ===", file=sys.stderr)

    # 1. Load lemma list
    if not LEMMAS_PATH.exists():
        print(f"ERROR: {LEMMAS_PATH} not found", file=sys.stderr)
        return 1

    lemmas = load_lemmas(LEMMAS_PATH)
    print(f"Loaded {len(lemmas)} lemmas from {LEMMAS_PATH.name}", file=sys.stderr)

    previous_json_words = _load_previous_json(OUTPUT_JSON_PATH)
    # Keyed lowercase: the pipeline (lemma list, meta CSV, overrides, --only)
    # works on lowercase lemmas, while a ``capitalize`` override can make the
    # emitted lemma a capitalized proper noun (Vánoce, Američanka).
    previous_by_lemma = {w["lemma"].lower(): w for w in previous_json_words}

    only = {l.strip().lower() for l in args.only.split(",") if l.strip()}
    drop = {l.strip().lower() for l in args.drop.split(",") if l.strip()}
    if drop and not args.merge:
        print("ERROR: --drop only makes sense with --merge", file=sys.stderr)
        return 1
    if drop:
        missing_drop = sorted(drop - set(previous_by_lemma))
        if missing_drop:
            print(f"WARNING: --drop lemma(s) not in bank: {', '.join(missing_drop)}", file=sys.stderr)
        previous_json_words = [w for w in previous_json_words if w["lemma"].lower() not in drop]
        previous_by_lemma = {w["lemma"].lower(): w for w in previous_json_words}
        print(f"Dropping {len(drop - set(missing_drop))} entr(y/ies): {', '.join(sorted(drop))}", file=sys.stderr)
    if only and not args.merge:
        # Without --merge the output would contain *only* the listed lemmas.
        print("ERROR: --only requires --merge (a full rebuild can't be partial)", file=sys.stderr)
        return 1
    if only:
        unknown = sorted(only - set(lemmas) - set(previous_by_lemma))
        if unknown:
            print(
                f"ERROR: --only lemma(s) neither in {LEMMAS_PATH.name} nor in "
                f"{OUTPUT_JSON_PATH.name}: {', '.join(unknown)}",
                file=sys.stderr,
            )
            return 1
        # Bank entries that never made it into starter_lemmas.txt can still
        # be rebuilt in place.
        listed = set(lemmas)
        lemmas = [l for l in lemmas if l in only] + sorted(only - listed)
    if args.merge:
        if drop and not only:
            lemmas = []  # a pure --drop run never adds anything
        elif not only:
            lemmas = [l for l in lemmas if l not in previous_by_lemma]
        print(
            f"Merge mode: {len(lemmas)} lemma(s) to build, "
            f"{len(previous_json_words)} existing entries kept",
            file=sys.stderr,
        )
        if not lemmas and not drop:
            print("Nothing to do.", file=sys.stderr)
            return 0

    # 2. Load manual metadata and form overrides
    meta = load_meta_csv(META_CSV_PATH)
    if meta:
        print(
            f"Loaded {len(meta)} metadata overrides from {META_CSV_PATH.name}",
            file=sys.stderr,
        )

    form_overrides = load_form_overrides(FORM_OVERRIDES_PATH)
    if form_overrides:
        print(
            f"Loaded {len(form_overrides)} form overrides from {FORM_OVERRIDES_PATH.name}",
            file=sys.stderr,
        )

    # 2b. Warn about lemmas missing from meta CSV
    lemmas_without_meta = [l for l in lemmas if l not in meta]
    if lemmas_without_meta:
        print(
            f"\nWARNING: {len(lemmas_without_meta)} lemma(s) have no metadata override "
            f"— will use Wiktionary translation and auto-detected paradigm:",
            file=sys.stderr,
        )
        for l in lemmas_without_meta:
            print(
                f"  WARNING: lemma '{l}' has no metadata override "
                f"— will use Wiktionary translation and auto-detected paradigm",
                file=sys.stderr,
            )

    # 3. Fetch declension forms from MorphoDiTa
    print("\nFetching forms from MorphoDiTa (ÚFAL, Charles University)...", file=sys.stderr)
    morpho_forms = fetch_morphodita_forms(lemmas)
    print(f"  Got forms for {len(morpho_forms)} lemmas", file=sys.stderr)

    # 4. Fetch translations from Wiktionary (for lemmas without manual translations)
    # The download is ~20 MB, so skip it when the meta CSV or the existing
    # bank entry already supplies every requested lemma's translation.
    lemmas_needing_translation = {
        l
        for l in lemmas
        if not (meta.get(l) or {}).get("translation")
        and not (previous_by_lemma.get(l) or {}).get("translation")
    }
    if lemmas_needing_translation:
        print(
            f"\nFetching translations from Wiktionary for {len(lemmas_needing_translation)} lemmas...",
            file=sys.stderr,
        )
        wiktionary_translations = fetch_wiktionary_translations(lemmas_needing_translation)
        print(
            f"  Got translations for {len(wiktionary_translations)} lemmas",
            file=sys.stderr,
        )
    else:
        wiktionary_translations = {}

    # 5. Assemble word records
    print("\nAssembling word records...", file=sys.stderr)
    words = []
    missing_forms = []
    missing_translations = []

    for lemma in lemmas:
        # Get MorphoDiTa forms
        raw_forms = morpho_forms.get(lemma)
        result = extract_noun_forms(raw_forms, lemma=lemma) if raw_forms else None
        if result is None:
            manual = form_overrides.get(lemma, {})
            if "sg" in manual and "pl" in manual and "gender" in manual:
                # Fully hand-specified lemma (MorphoDiTa doesn't know it).
                result = (str(manual["gender"]), bool(manual.get("animate", False)), [], [], {}, {})
            else:
                missing_forms.append(lemma)
                reason = "No MorphoDiTa forms" if not raw_forms else "Could not extract noun forms"
                print(f"  WARNING: {reason} for '{lemma}'", file=sys.stderr)
                continue

        gender, animate, sg, pl, variant_sg, variant_pl = result

        # Apply form overrides for irregular nouns
        overrides = form_overrides.get(lemma, {})
        for number_key in ("sg", "pl"):
            forms_override = overrides.get(number_key)
            if forms_override is not None and len(forms_override) != 7:
                raise ValueError(
                    f"form_overrides.json: '{lemma}' {number_key} must have 7 forms, "
                    f"got {len(forms_override)}"
                )
        for idx_key in ("remove_variants_sg", "remove_variants_pl", "variants_sg", "variants_pl"):
            for idx in overrides.get(idx_key) or []:
                if not 0 <= int(idx) <= 6:
                    raise ValueError(
                        f"form_overrides.json: '{lemma}' {idx_key} index {idx} out of range 0-6"
                    )
        if "sg" in overrides:
            sg = overrides["sg"]
        if "pl" in overrides:
            pl = overrides["pl"]
        if "gender" in overrides:
            gender = str(overrides["gender"])
        if "animate" in overrides:
            animate = bool(overrides["animate"])
        # Grammatical animacy only exists for masculine nouns. A feminine or
        # neuter noun flagged animate would be offered for vocative questions
        # whatever it means (the app treats ``animate`` as "can be addressed").
        if gender != "m":
            if animate:
                print(
                    f"  NOTE: '{lemma}' is {gender}, so animate is forced to false",
                    file=sys.stderr,
                )
            animate = False

        # Prune specific variant-form entries that MorphoDiTa generates
        # incorrectly for this lemma (e.g. animate-style plural on an inanimate
        # noun). Indices reference the case order [nom, gen, dat, acc, voc,
        # loc, ins].
        for idx in overrides.get("remove_variants_sg", []) or []:
            variant_sg.pop(int(idx), None)
        for idx in overrides.get("remove_variants_pl", []) or []:
            variant_pl.pop(int(idx), None)

        # Extra hand-specified variants (added after the primary override, so
        # they survive the "override clears MorphoDiTa variants" rule below).
        extra_variant_sg = {
            int(k): list(v) for k, v in (overrides.get("variants_sg") or {}).items()
        }
        extra_variant_pl = {
            int(k): list(v) for k, v in (overrides.get("variants_pl") or {}).items()
        }

        # Get metadata (manual override > wiktionary > defaults)
        m = meta.get(lemma, {})
        previous_entry = previous_by_lemma.get(lemma, {})
        translation = (
            m.get("translation")
            or previous_entry.get("translation")
            or wiktionary_translations.get(lemma, "")
        )
        difficulty = m.get("difficulty", "")
        categories = m.get("categories", "")
        paradigm_override = m.get("paradigm", "")
        note = (m.get("note") or "").strip()
        if args.merge and previous_entry and not args.take_meta:
            # Rebuilding an existing entry: the JSON's categories/difficulty
            # are hand-audited and the meta CSV does not mirror them, so keep
            # them and only use the CSV to fill gaps (--take-meta reverses
            # that for deliberate metadata edits).
            prev_categories = ",".join(previous_entry.get("categories") or [])
            prev_difficulty = previous_entry.get("difficulty") or ""
            if prev_categories and categories and categories != prev_categories:
                print(
                    f"  NOTE: '{lemma}' keeps categories [{prev_categories}] from "
                    f"word_bank.json (meta CSV says [{categories}])",
                    file=sys.stderr,
                )
            if prev_difficulty and difficulty and difficulty != prev_difficulty:
                print(
                    f"  NOTE: '{lemma}' keeps difficulty {prev_difficulty} from "
                    f"word_bank.json (meta CSV says {difficulty})",
                    file=sys.stderr,
                )
            categories = prev_categories or categories
            difficulty = prev_difficulty or difficulty
            # Same for paradigm: the meta CSV predates several hand-audited
            # paradigm corrections (muž vs pán, píseň vs růže), so a rebuild
            # must not regress them.
            prev_paradigm = previous_entry.get("paradigm") or ""
            if prev_paradigm and paradigm_override and paradigm_override != prev_paradigm:
                print(
                    f"  NOTE: '{lemma}' keeps paradigm {prev_paradigm} from "
                    f"word_bank.json (meta CSV says {paradigm_override})",
                    file=sys.stderr,
                )
            paradigm_override = prev_paradigm or paradigm_override
        if args.merge and previous_entry:
            if previous_entry.get("translation") and translation != previous_entry["translation"]:
                print(
                    f"  NOTE: '{lemma}' translation changes: "
                    f"{previous_entry['translation']!r} -> {translation!r}",
                    file=sys.stderr,
                )

        if not translation:
            missing_translations.append(lemma)

        paradigm = paradigm_override or detect_paradigm(lemma, gender, animate, sg, pl)

        # Infer animacy from paradigm override for masculine nouns
        if gender == "m" and paradigm_override:
            if paradigm_override in ("pán", "muž", "předseda"):
                animate = True
            elif paradigm_override in ("hrad", "stroj"):
                animate = False

        # Merge variant forms: override clears MorphoDiTa variants for overridden numbers
        final_variant_sg = variant_sg if "sg" not in overrides else {}
        final_variant_pl = variant_pl if "pl" not in overrides else {}
        for idx, extra in extra_variant_sg.items():
            merged_v = [v for v in final_variant_sg.get(idx, []) + extra if v != sg[idx]]
            final_variant_sg[idx] = list(dict.fromkeys(merged_v))
        for idx, extra in extra_variant_pl.items():
            merged_v = [v for v in final_variant_pl.get(idx, []) + extra if v != pl[idx]]
            final_variant_pl[idx] = list(dict.fromkeys(merged_v))
        final_variant_sg = {k: v for k, v in final_variant_sg.items() if v}
        final_variant_pl = {k: v for k, v in final_variant_pl.items() if v}

        words.append(
            {
                "lemma": lemma,
                "translation": translation,
                "gender": gender,
                "animate": str(animate).lower(),
                "paradigm": paradigm,
                "difficulty": difficulty or "A2",
                "categories": categories or "misc",
                "_variant_sg": final_variant_sg,
                "_variant_pl": final_variant_pl,
                "_note": note,
                # Set by an ``irregular`` override, or by hand in the JSON
                # (older entries); either way it survives rebuilds.
                "_irregular": bool(overrides.get("irregular"))
                or bool(previous_entry.get("irregular")),
                **dict(zip(SG_COLS, sg)),
                **dict(zip(PL_COLS, pl)),
            }
        )

        # Validation checks
        if sg[0] and sg[0].lower() != lemma.lower():
            print(
                f"  WARNING: nominative singular '{sg[0]}' doesn't match "
                f"lemma '{lemma}' — possible wrong homonym",
                file=sys.stderr,
            )

        empty_sg = [SG_COLS[i] for i in range(7) if not sg[i]]
        if empty_sg and len(empty_sg) < 7:
            print(
                f"  WARNING: lemma '{lemma}' has empty singular form(s): "
                f"{', '.join(empty_sg)}",
                file=sys.stderr,
            )

        if translation and CROSS_REF_PATTERN.match(translation):
            print(
                f"  WARNING: lemma '{lemma}' translation looks like a "
                f"cross-reference: '{translation}'",
                file=sys.stderr,
            )

    # 6. Write JSON
    json_words = []
    for w in words:
        entry: dict = {
            "lemma": w["lemma"],
            "translation": w["translation"],
            "gender": w["gender"],
            "animate": w["animate"] == "true",
            "paradigm": w["paradigm"],
            "difficulty": w["difficulty"],
            "categories": [c.strip() for c in w["categories"].split(",")],
            "forms": {
                "sg": [w[c] for c in SG_COLS],
                "pl": [w[c] for c in PL_COLS],
            },
        }

        # Pluralia tantum: every singular form empty (via form_overrides.json).
        if all(not w[c] for c in SG_COLS):
            entry["pluralOnly"] = True
        if w["_irregular"]:
            entry["irregular"] = True

        # Include variant forms if any exist
        v_sg: dict[int, list[str]] = w.get("_variant_sg", {})
        v_pl: dict[int, list[str]] = w.get("_variant_pl", {})
        if v_sg or v_pl:
            variant_forms: dict[str, dict[str, list[str]]] = {}
            if v_sg:
                variant_forms["sg"] = {str(k): v for k, v in sorted(v_sg.items())}
            if v_pl:
                variant_forms["pl"] = {str(k): v for k, v in sorted(v_pl.items())}
            entry["variantForms"] = variant_forms

        if w["_note"]:
            entry["declensionNote"] = w["_note"]

        if form_overrides.get(w["lemma"], {}).get("capitalize"):
            _capitalize_entry(entry)

        json_words.append(entry)

    if args.merge:
        # Existing entries stay as they are (forms, categories, difficulty);
        # rebuilt/new ones replace or append. The one metadata field synced
        # onto untouched entries is ``declensionNote``, so notes can be added
        # to, changed on, or removed from established words without
        # re-deriving their forms. Entries without a meta CSV row are left
        # alone entirely.
        rebuilt = {e["lemma"].lower(): e for e in json_words}
        merged = []
        synced_notes = 0
        has_note_column = any("note" in row for row in meta.values())
        if meta and not has_note_column:
            print(
                f"  WARNING: {META_CSV_PATH.name} has no 'note' column — "
                "declensionNote left untouched on existing entries",
                file=sys.stderr,
            )
        for old in previous_json_words:
            key = old["lemma"].lower()
            if key in rebuilt:
                merged.append(rebuilt.pop(key))
                continue
            if has_note_column and key in meta:
                note = (meta[key].get("note") or "").strip()
                if (old.get("declensionNote") or "") != note:
                    old = {k: v for k, v in old.items() if k != "declensionNote"}
                    if note:
                        old["declensionNote"] = note
                    synced_notes += 1
            merged.append(old)
        merged.extend(e for e in json_words if e["lemma"].lower() in rebuilt)
        json_words = merged
        if synced_notes:
            print(f"  Synced declensionNote on {synced_notes} existing entries", file=sys.stderr)

    OUTPUT_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(json_words, f, ensure_ascii=False, indent="\t")
        f.write("\n")

    # 7. Diff with previous version
    _diff_word_banks(previous_json_words, json_words)

    # 8. Summary
    print(f"\n{'=' * 60}", file=sys.stderr)
    print("SUMMARY", file=sys.stderr)
    print(f"{'=' * 60}", file=sys.stderr)
    print(f"Total words:         {len(words)}", file=sys.stderr)
    print(f"Missing forms:       {len(missing_forms)}", file=sys.stderr)
    print(f"Missing translations: {len(missing_translations)}", file=sys.stderr)
    print(f"JSON output:         {OUTPUT_JSON_PATH}", file=sys.stderr)
    print(f"{'=' * 60}", file=sys.stderr)

    if missing_forms:
        print(
            f"\nERROR: {len(missing_forms)} lemma(s) skipped, no usable MorphoDiTa noun "
            f"forms: {', '.join(missing_forms)}\n"
            "  Check the spelling, or give a full sg + pl + gender spec in "
            "scripts/form_overrides.json.",
            file=sys.stderr,
        )
    if missing_translations:
        print(
            f"Lemmas with no translation: {', '.join(missing_translations)}",
            file=sys.stderr,
        )

    print(
        "\nNext: `pnpm exec prettier --write src/lib/data/word_bank.json` (the bank is "
        "committed Prettier-formatted, so skipping this shows the whole file as changed), "
        "then `pnpm tts:generate` for any new forms.",
        file=sys.stderr,
    )

    print(
        "\nDeclension data: MorphoDiTa, ÚFAL, Charles University",
        file=sys.stderr,
    )
    print(
        "  https://ufal.mff.cuni.cz/morphodita",
        file=sys.stderr,
    )
    print(
        "Translations: Wiktionary via kaikki.org",
        file=sys.stderr,
    )

    return 1 if missing_forms else 0


if __name__ == "__main__":
    sys.exit(main())
