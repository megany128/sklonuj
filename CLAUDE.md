# CLAUDE.md

## Project

**Sklonuj** — Czech noun/adjective/pronoun declension drill app for CEFR A1–B2 learners. SvelteKit 5 + Svelte 5 runes, Tailwind v4, Supabase (auth + progress sync), deployed to Cloudflare Pages. Audio served from R2 (`audio.sklonuj.com`).

License: dual, by content type. Source code is PolyForm Noncommercial 1.0.0 (`LICENSE`); linguistic data and audio (`src/lib/data/**`, `static/audio/**`, the word lists in `scripts/`) are CC BY-NC-SA 4.0 (`LICENSE-DATA`), relicensed from MorfFlex CZ's CC BY-NC-SA 3.0 under its ShareAlike clause. The Wiktionary `translation` glosses stay CC BY-SA 3.0, and Lingofable material is under neither licence. See `DATA_SOURCES.md` before touching licensing.

## General rules

- Ask clarifying questions when the prompt or proposed approach is unsound.
- Fix errors and warnings you encounter, even pre-existing ones, unless you genuinely lack context.
- Never use `any` or `as` casts. Fix the types (or schema).
- Never leave `TODO`s. Implement features completely.
- Only commit or open PRs when explicitly asked. Never force-push, amend published commits, or use `--no-verify`.

## Task delegation

Default to delegating cohesive multi-file, mechanical, or long-running work to background subagents. Tell each subagent what to change, which files, the pattern, and to run typecheck + lint + format. Reserve the main conversation for decisions and review.

## Verification

```sh
pnpm check            # svelte-kit sync && svelte-check  (this repo's typecheck — NOT "typecheck")
pnpm check:scripts    # tsc over scripts/**/*.ts (scripts/tsconfig.json); svelte-check does not cover them
pnpm lint             # prettier --check + eslint
pnpm format           # prettier --write (use this, not `npx prettier`)
pnpm build            # may be needed after cross-package changes
pnpm test             # vitest --run
```

## Svelte 5 conventions (strict)

- Runes only: `$state`, `$props`, `$derived`, `$effect`. Never `export let`, `$:`, `on:click`.
- Event handlers: `onclick={...}`.
- Use `$app/state` (not the deprecated `$app/stores`) — enforced by ESLint.
- Use `resolve()` from `$app/paths` for every `href` and `goto` — enforced by `svelte/no-navigation-without-resolve`.
- Old syntax in this repo is a bug; fix it rather than mirror it.

## Czech / pedagogy essentials

- **7 cases**: nom, gen, dat, acc, voc, loc, ins. Internally stored as a 7-tuple (`CaseForms`) indexed in that order — see `CASE_INDEX` in `src/lib/types.ts`.
- **Numbers**: `sg` / `pl`. Some lemmas are `pluralOnly`.
- **14 noun paradigms**: hrad, pán, muž, stroj, soudce, předseda, žena, růže, píseň, kost, město, moře, kuře, stavení. Determined by gender + animacy + ending. `paradigms.json` maps each to `whyNotes` shown in feedback.
- **Animacy** (`animate: boolean`) only matters for masculine: m-anim acc = gen ("vidím muže"); m-inanim acc = nom ("vidím hrad").
- **Adjectives**: `paradigmType` is hard | soft; forms keyed by `m_anim | m_inanim | f | n` × `sg | pl`.
- **Pronouns**: each case has `prep` and `bare` (enclitic/standalone) forms. `PronounFormContext = 'prep' | 'bare' | 'either'`. Native review pending — some templates may use prepositional forms without prepositions.
- **Preposition voicing** (`v→ve`, `s→se`, `k→ke`, `z→ze`) is applied at runtime by `applyPrepositionVoicing` in `src/lib/engine/preposition-voicing.ts`. Pure module with no deps — any text pipeline (TTS pre-gen, admin audits) must apply it so the surface form matches what learners see.
- **Diacritics-aware grading**: missing diacritic (`zenu` vs `ženu`) is a near-miss, not a wrong answer.
- **Variant forms**: `variantForms` on word/adjective entries holds accepted alternates per case (e.g. dat sg `pánovi`/`pánu`). Grading accepts any listed variant; the primary form is what's shown as "the answer". Add new variants here, not by duplicating entries.
- **CEFR gating**: `curriculum.json` + `kzk_chapters.json` control which cases, difficulties, plural, adjectives, pronouns unlock at A1/A2/B1/B2 and per textbook chapter. **Update curriculum.json whenever you add a new content type or difficulty.**

## Drill engine (`src/lib/engine/`)

- `drill.ts` — noun drills. Three types: `form_production`, `case_identification`, `sentence_fill_in`, plus `multi_step` for adjective-noun agreement.
- `adjective-drill.ts` — adjective drills (hard/soft × gender × number).
- `pronoun-drill.ts` — pronoun drills; validates prep vs bare context against `pronoun_templates.json`.
- `preposition-voicing.ts` — pure voicing rules.
- `lemma-blocks.ts` — O(1) lookup over baked admin-curated block list.
- `progress.ts` — Svelte writable + localStorage; `caseScores`, `paradigmScores`, `lemmaScores`, `cellSchedule`, `longestStreak`, `level`, `lastSession`. `pickWeightedCase` delegates to `spacing.ts`.
- `spacing.ts` — pure spaced-weighting over cells (noun paradigm × case × number, adjective type × gender × case × number, pronoun × case × number): Leitner box per cell (+1 correct, −2 miss), weight ramps from 0.5 just after an attempt to 4 when due (10 min, 1, 3, 7, 14, 30 d), capped at 5.75; unseen = 3. Drives case, noun-paradigm, adjective and pronoun pickers; lemma weighting inside a cell still picks the exemplar. Production answers advance the paradigm cell; `case_identification` advances a per-case recognition cell (`c:<case>:<number>`) instead; a wrong ending drops two boxes, a skip or a diacritics near-miss one, and an assisted answer (correct after a hint, or any in-session re-ask) holds the box. `sanitizeCellSchedule` is per-entry — never all-or-nothing.
- `retry-queue.ts` — pure in-session re-ask queue: a missed question comes back after 3 more questions (max 2 re-asks); the page uses its answer counter as the clock and skips it in review-mistakes mode.
- `progress-merge.ts` — `mergeProgress` (max-wins) adopts guest data at sign-up only; a returning user goes through `reconcileReturningUser` (server level wins, more attempts per key, an empty server row means a reset and is kept); `progressEquals` lets the layout skip the write when nothing changed. `src/lib/components/local-user-state.ts` is the one place local data meets an account: it reconciles on load and clears local state on sign-out or account switch, and never merges data stamped with another user.
- `mistakes.ts`, `streak.ts`, `achievements.ts`, `guest-sessions.ts` — supporting state. The day streak is local (`recordPractice()`), travels in the batched `/api/sync` body (`getStreakForSync`) and is merged on load (later practice day wins). Every "today" is `practiceDate()` from `utils/practice-week.ts`.
- `focus.ts`, `decks.ts`, `deck-sources.ts`, `deck-progress.ts` — the Decks page: grammar topics (`FOCUS_DEFS`) practised one at a time via `/?deck=<slug>`. A deck's sentences are tagged noun templates (`topics`), the determiner decks' own (`determiners.ts`), or the pronoun sentences (`pronoun-deck.ts`: every pronoun template belongs to the Pronouns deck, asked as a fill-in so `formContext` decides ho vs něj). `deckSourceTemplates` is the one place that maps a deck to its sentences.
- `deck-lessons.ts` — each deck's intro: ordered steps (one preposition, case or counting rule), each with a card (`stepCard`, tables built from the banks). A step is defined by the sentences it `matches`; **every deck sentence must match exactly one step** (a spec checks it), so a new template either fits a step or needs a new one. `planLesson` holds questions to the steps met (2 right answers bring the next card); steps met are per device (`sklonuj_deck_intros`), and the intro can be skipped or replayed from the deck banner. A deck with answers but no intro state (older learners, another device) counts as finished. General case intro cards are not shown inside a deck.

Core types in `src/lib/types.ts`: `Case`, `Difficulty`, `Gender`, `Number_`, `DrillType`, `WordEntry`, `AdjectiveEntry`, `PronounEntry`, `SentenceTemplate`, `DrillQuestion`, `MultiStepQuestion`, `DrillResult`, `Progress`, `KzkChaptersConfig`.

## Data files (`src/lib/data/`)

Curated banks — **do not hand-edit**; regenerate via pipeline:

- `word_bank.json` (~3,200 nouns), `adjective_bank.json` (60), `pronoun_bank.json` (9).
- `sentence_templates.json`, `adjective_templates.json`, `pronoun_templates.json` — plain JSON, append-able. Each template: `requiredCase`, `number`, `lemmaCategory`, `difficulty`, `trigger`, `why`, optional `semanticTags` / `excludesCategories` / `requiredGender` / `requiredAnimate`.
- `paradigms.json` — paradigm → `whyNotes`.
- `curriculum.json`, `kzk_chapters.json` — level/chapter gating.
- `blocked_template_noun_pairs.json`, `blocked_adj_noun_pairs.json`, `lemma_blocks.json` — three layers of "don't pair these" filters. `lemma_blocks.json` is **baked from Supabase** via `pnpm audit:bake-blocks`; commit the regenerated file.
- `dictionary.json` (~18,300 nouns, 5.1 MB) — read-only lookup reference, not drilled.

**`lemmaCategory`** is the join key between templates and nouns/adjectives/pronouns (e.g. `objects`, `animals`, `places`). A word's `categories: string[]` must include the template's `lemmaCategory` to match.

## Adding words (pipeline, not manual edits)

```sh
python3 scripts/add-word.py <lemma> [<lemma>...]                      # appends to starter_lemmas.txt + starter_nouns_meta.csv
python3 scripts/build_word_bank_morphodita.py --merge --only "a,b"    # builds just those lemmas into word_bank.json (MorphoDiTa; kaikki.org only if a translation is missing)
pnpm exec prettier --write src/lib/data/word_bank.json                # the bank is committed Prettier-formatted; the builder's raw output is not
pnpm tts:generate                                                     # generates audio for new forms (resumable)
```

**Always `--merge --only`**: it builds just the listed lemmas and appends them; existing entries are left untouched except for `declensionNote`, which is synced (added, changed or removed) from the meta CSV `note` column. The JSON carries nouns and hand-audited categories/difficulty/paradigms that `starter_lemmas.txt` and `starter_nouns_meta.csv` don't mirror, so a run without `--merge` would drop hundreds of nouns and re-tag over a thousand: the builder refuses it unless given `--full-rebuild`, which should not be needed. `starter_lemmas.txt` also still contains stale junk lines, so a plain `--merge` (no `--only`) would add those too. The builder exits non-zero if a requested lemma got no MorphoDiTa forms (give it a full spec in `form_overrides.json`).

**Paradigm and animacy**: `scripts/paradigm_detect.py` is the one paradigm guesser, shared by `add-word.py` and the builder (gender + animacy + nom/gen sg; it agrees with every regular noun in the bank). It only fills in when neither the JSON nor the meta CSV names a paradigm, and `add-word.py` writes its guess to the CSV only when confirmed at the prompt. `animate` is forced to `false` for feminine and neuter nouns (the engine reads it as "can be addressed", see `canVocative`); a spec enforces this, and that every KzK `coreLemmas` entry is in the bank. An existing lemma listed in `--only` is rebuilt in place (forms, variants, translation, note) but keeps its JSON `categories`/`difficulty`/`paradigm` unless you pass `--take-meta`; `--drop "x,y"` removes entries. `--only` requires `--merge`.

**Fixing a wrong declension**: edit `scripts/form_overrides.json` (keys: `sg`/`pl` full primary arrays, `remove_variants_sg`/`_pl` case indices, `variants_sg`/`_pl` extra accepted forms per case index — use these to demote a primary to a variant — plus `gender`/`animate`, `capitalize` for proper nouns, `irregular` for nouns outside the 14 paradigms, and a full `sg`+`pl`+`gender` spec for lemmas MorphoDiTa doesn't know), re-run the builder with `--merge --only <lemma>`. Never hand-patch `word_bank.json` — the next build overwrites it. Adjective bank has its own builder (`build_adjective_bank_morphodita.py`).

**Adding a category to existing nouns**: list the lemmas under the tag in `scripts/semantic_tag_patch.json` (`-tag` removes) and run `python3 scripts/apply_semantic_tags.py`. It appends to the JSON's hand-audited `categories` and mirrors the result into the meta CSV; `--take-meta` would replace them instead.

**Proper nouns** (Praha, Morava, Čech) are lowercase everywhere in the pipeline (lemma list, meta CSV, override keys, `--only`) and get their capital from `"capitalize": true` in `form_overrides.json`, with a full `sg`+`pl`+`gender` spec there because MorphoDiTa only knows them capitalized. Place names carry `place_name` (no adjective is ever paired with one, see `nounTakesAdjectives`), `region`, and either `v_place` or `na_place`, never both; `dwelling` only on "v" places ("Bydlím v \_\_\_"). A noun with no plural (place names, mateřská, vstupné) has seven empty `pl` strings, the mirror of `pluralOnly`: `hasValidForm` then keeps it out of plural templates and plural form questions. `mass` alone only skips plural sentence templates.

**Nouns that decline like adjectives** (dovolená, známý, vstupné, krejčí) are `irregular` with the nearest paradigm by gender (žena, pán or muž, město) and a `declensionNote` "Declines like an adjective (like mladá): …". The Why box then shows the note instead of the paradigm's rules, and multi-step drills skip them.

**KzK1 chapter vocabulary** comes from the Columbia instructor's Google Sheet (one column per paradigm, one row block per lesson; green = instructions-only, yellow = instructor addition, italic = irregular). Refresh it with:

```sh
python3 scripts/parse_kzk1_sheet.py <sheet.xlsx>   # xlsx export keeps the fills/italics; CSV loses them
python3 scripts/build_kzk1_chapters.py             # rewrites kzk1 coreLemmas from scripts/kzk1_sheet.json
python3 scripts/regrade_kzk1_difficulty.py         # caps every kzk1 lemma at A1 (lessons 1-12) / A2 (13-24) in bank + meta CSV
```

Lemmas missing from the bank are reported, not silently dropped. Sheet nouns the bank doesn't have yet (indeclinables, abbreviations, some proper nouns) fall out of `coreLemmas`. Sheet typos are corrected in `TYPO_FIXES` in the parser (original spelling kept as `sheetSpelling`); only unambiguous slips go there — `průplava` (lesson 23, filed under _žena_) and whether `připravka` (lesson 20) meant _příprava_ are open questions for the instructor and are left unmatched until answered. `scripts/kzk1_extra_lemmas.json` adds common textbook nouns per chapter that the sheet omits (kept from the pre-sheet chapter lists); the builder unions it in and refuses lemmas missing from the bank. The paradigm model words (`žena`, `hrad`, …) are column headers, not cells, so they are not in any lesson's `coreLemmas`.

## Audio / TTS

- Pre-generated MP3s in `static/audio/` keyed by `sha1(voice|text)[:16]`, indexed via `static/audio/index.json` (the contract — don't change the scheme without migrating files).
- The app downloads `static/audio/forms.json` (the voice plus the texts that have a recording, a sixth the size of `index.json`) and computes each path itself with `audioPathFor` in `src/lib/utils/audio-path.ts`, the mirror of `path_for` in `generate_tts.py`. `pnpm tts:generate` writes both files; a spec fails if they drift or if any path stops matching the scheme.
- Runtime fallback chain in `src/lib/audio.ts`: manifest MP3 → Web Speech API (Czech voice, with `voiceschanged` warmup for Chrome). 500 ms manifest timeout; sentences (>25 chars or with spaces) skip lookup and go straight to Web Speech.
- Regenerate with `pnpm tts:generate` after any bank change, then `bash scripts/upload_audio_to_r2.sh sklonuj-audio` (needs `wrangler login` as the gmail Cloudflare account). The script uploads only what changed since its last successful run, tracked in the gitignored `static/audio/.uploaded-index.json`: new paths, plus files modified after that snapshot (a re-recorded form keeps its path); `--since <ref>` (new paths only) or `--all` override that. `--only` and `--limit` runs of the generator merge into the manifests and never prune; a text is listed only once its MP3 exists. Voicing must be applied before hashing.

## Auth / sync

- Anonymous users: `localStorage` only. Logged-in: Supabase `user_progress` (batched sync; the endpoint merges scores per key, more attempts wins), reconciled with local on each load and written back only when something changed.
- A sync carries only the scores and cells that differ from what the account is known to hold (`engine/sync-delta.ts`: the row as loaded, then each sync the server accepted), and `/api/sync` stores it with one `sync_progress` call (migration 047: scores, level, streaks, schedule and deck totals merged under one row lock, unchanged columns not rewritten). On a database without the function it falls back to the older four requests, and its reply (`progressMerged`, `cellsRejected`) tells the page whether to keep resending: everything after an unlocked write, the cells after any were turned away. The login reconcile in the layout saves through the same function, never whole columns: a device sends each change once, so a wholesale write from another one would lose it. The function follows `sync-rules.ts`, `spacing.ts` and `deck-progress.ts`: change a merge rule in both places.
- Browser client: `src/lib/supabase.ts` (PKCE flow; password reset uses implicit flow because PKCE breaks on tab-switch).
- Server client: `src/lib/supabase-server.ts`; session attached to `event.locals` in `src/hooks.server.ts` (also sets CSP, HSTS, frame-deny).

## Content reports

Three-dot menu → `content_reports` table + Discord webhook. Files: `ReportMenu.svelte`, `src/routes/api/report/+server.ts`, migration 023. RLS on with **no client policies** — server-only inserts via `locals.supabase` (mirrors `contact_messages`). Don't add client-side RLS here.

## Lingofable cross-promotion

Lingofable is the maker's reading app. Five placements link to it: a story card that takes a question's place in the drill (`LingofableStoryCard.svelte`), a permanent strip under the drill (`LingofableStrip.svelte`), a card on the Resources page, the About page, and a line in the site footer.

- `engine/story-ad.ts` — pure rules for the drill card: after 12 answers in a session, straight after a correct one, at most once a day and three times in all per device, never during onboarding, an assignment, review-mistakes mode or a re-ask. Following the link or "Don't show this again" hides it for good. `?storyad` (optionally `=1`, `=2`) is a debugging switch that keeps the card on screen and records nothing.
- The strip is always under the drill on the practice page, because most visitors leave before the card's 12 answers; it is not shown during an assignment and stays in place but unseen while the card is up. The same record carries a `declined` flag: the strip's close button or the card's "Don't show this again" hides both for good, while following either link hides only the card. `src/lib/lingofable/theme.css` holds Lingofable's colours for both (`lf-theme`).
- `src/lib/lingofable/stories.ts` — three story openings per level with hand-written word meanings and `likelyNew` marks. The Czech text is checked by a spec against `scripts/lingofable/story-excerpts.json`, Lingofable's own export. This material is Lingofable's, not under the repo's licences (see `DATA_SOURCES.md`).
- `src/lib/lingofable/links.ts` — every link to Lingofable is built here: straight to `app.lingofable.com` (the marketing site does not count visits), fixed `utm_source`/`utm_medium`/`utm_campaign`, one `utm_content` per placement, and never `rel="noreferrer"`. A spec fails if a page writes such a link by hand.
- `src/lib/lingofable/leaf-read.webp` — Lingofable's reading-leaf mascot on the drill card, a shrunk copy of `apps/web/public/images/leaf/leaf-read.png` from `origin/main` of the Lingofable monorepo. Take mascot art from that branch with `git show`, never from a checkout or worktree on disk: old ones hold the previous mascot under the same file names.
- Copy rules from the owner: say it is by the maker of Skloňuj; never "free", "AI-generated", a price or the trial; on-site only, no email.

## Figma MCP integration

Every Figma-driven change:

1. `get_design_context` for the exact node(s). If truncated, `get_metadata` first, then re-fetch.
2. `get_screenshot` for visual reference.
3. Only after both, download assets and start.
4. Translate Figma React+Tailwind into this project's framework and tokens — treat output as design intent, not final code.
5. Validate against the screenshot 1:1.

Rules: reuse existing components, use project tokens, respect routing/state/data patterns, prefer tokens over pixel-perfect parity, use localhost asset URLs from the MCP payload directly (no new icon packages, no placeholders).

## Watch out for

- **Keep the big data files out of the first load**: `dictionary.json` (5.1 MB) is loaded on demand through `engine/dictionary.ts`, never imported statically; and nothing in the layout's import graph (`progress.ts`, `mistakes.ts`, …) may import `drill.ts`, `adjective-drill.ts` or `pronoun-drill.ts` statically, or the word bank lands on every page. Pure helpers those modules need live in `adjective-keys.ts`; the banks are reached with `import()`.

- **Enumeration drift**: drill engine template filters live in `engine/drill.ts`; any pre-gen pipeline (TTS, audit) must stay lock-step. Don't pre-generate sentence audio without solving this.
- **Voicing must be applied wherever you render or hash Czech text** — engine + TTS + audits.
- **Three layers of blocked pairs** can hide a "missing combo" bug. Check all three before concluding a template is broken.
- **Content quality**: wrong/missing `semanticTags`, `lemmaCategory`, or `excludesCategories` produce awkward sentence-noun pairings (e.g. "drink the chair"). When adding templates or words, double-check tags + categories and add blocks for any nonsense pairs surfaced.
- **Pronoun grammar is under native review** — possessives, demonstratives, and interrogatives are not yet implemented; some existing templates may misuse prep forms.
- **Spacing is cell-level, not per-word** — `spacing.ts` weights the existing random pickers by how due a paradigm × case × number cell is; there is no due queue and no per-lemma SM-2. Lifetime `caseScores`/`paradigmScores`/`lemmaScores` are for stats, dashboards and the lemma nudge, not scheduling. Every write of `cell_schedule` goes through `sync_progress` (the sync endpoint, migration 047) or the `merge_cell_schedule` RPC (login merge, first upload, and the endpoint's fallback; migration 039), which merge per cell (latest attempt wins) under a row lock so concurrent tabs/devices can't overwrite each other; never write the column wholesale except the profile reset. A client that omits the field leaves the column alone.
- **Weekly leaderboard still aggregates the whole week per page view** — the `global_leaderboard_window` RPC (migration 040) scores, ranks and windows in Postgres and returns at most seven rows, but it runs on every home page load, uncached; guest ids (`/api/leaderboard/guest`) are client-minted with no rate limit. `global-leaderboard.ts` falls back to `global_leaderboard_week` + ranking in JS (`rankAndWindowWeeklyTotals`) when the window function is missing; the two paths must give the same result, so change the scoring, tie-breaking or windowing in both. If page loads slow down or `guest_practice_sessions` balloons: cache, then WAF rate-limit.
- **Never put a public `Cache-Control` on a personalized route**: adapter-cloudflare's worker saves such responses and looks them up by URL alone, before hooks run, ignoring cookies and `Vary`. That once served the logged-out homepage to logged-in users. Shared HTML goes through `$lib/server/anon-page-cache.ts` instead.
- **CSP allows `unsafe-inline`** because of GTM; can't be removed without a GTM refactor.

## Things NOT to do

- Don't re-add old Svelte syntax (`export let`, `$:`, `on:click`).
- Don't hand-edit the curated JSON banks — use the pipeline.
- Don't commit `scripts/.venv-tts/`, `.env`, or any secret.
- Don't change `static/audio/index.json`'s filename scheme without migrating existing files.
- Don't add client-side RLS policies to `content_reports`.
- Don't pre-generate sentence audio without first solving enumeration drift with `engine/drill.ts`.
