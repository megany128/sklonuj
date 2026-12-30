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

## iOS app (`mobile/`)

A small Capacitor app: one finite daily review (ten questions led by the endings that are due; "Keep going" on the summary deals another ten), a streak, a local reminder, offline. No account is needed; progress lives on the phone. The only network use without an account is anonymous usage events (see Analytics below), which the learner can turn off. Nouns only so far. No sign-up and no onboarding screens, by the owner's choice: it opens straight on the first question card at A1 while the day's review is still to do (`app/launch.ts`: once per launch, and again on coming back to Today after five minutes away), and on Today once it is done. A new learner's first two cards are a hello and a level choice on the same stack (`IntroCards.svelte`, dealt once, `settings.welcomed`); picking a level deals the first question, and the hello card links to Sync for someone who already has an account (`app/intro.ts` brings them back to the cards once signed in). On Today the headline is "Today's review" with the Start button directly under it (not in a footer); under the headline is only "10 questions · about 3 min": no due count on Today, by the owner's choice, since ten cards may not clear it (the count still leads the reminder text and the icon badge); a slim "Practising" row just above the button opens the practice sheet. Screens change with a view transition (`app/screen-motion.ts`, `onNavigate` in the layout): Settings, Achievements and Sync push in from the right and pop back, the review cross-fades; the navigation never waits on it for more than 200 ms, since a backgrounded web view gets no frame. Card look and motion are shared: `.card*` classes in `mobile/src/app.css`, transitions in `app/card-motion.ts`.

- `mobile/` is a second, client-only SvelteKit app (`adapter-static`) with its own routes (`/`, `/session`, `/settings`). `mobile/src/lib` is a **symlink** to the website's `src/lib`, so `$lib` is the same engine and data in both. App-only code is in `mobile/src/app` (`$mobile`). The Capacitor config is at the repo root; the Xcode project is `mobile/ios`.
- `pnpm mobile:dev` (browser preview on port 5183), `pnpm mobile:check`, `pnpm mobile:ios` (build + `cap sync`), then build `mobile/ios/App/App.xcodeproj`, scheme `App`. Root `pnpm lint` covers `mobile/`; its specs (`mobile/src/app/*.spec.ts`) run in the root vitest `server` project.
- `app/session.ts` plans a review from `cellSchedule` (due cells first, at most 70%, then the website's weighted pickers) and caps re-asks at `MAX_REASKS`. `app/reminders.ts` schedules five local notifications (days 0, 1, 2, 4, 7 after the first) and re-plans on every launch, so they stop by themselves after a week away. `app/persist.ts` mirrors every `sklonuj*` localStorage key into native preferences, because iOS may clear a web view's storage; `hooks.client.ts` restores it before the engine's stores load.
- The app has its own question screen (`app/components/ReviewQuestion.svelte`), not the website's `DrillCard`: the answer field and button sit in a dock on top of the keyboard (no accent-key row: the phone's keyboard has the Czech letters), which stays up from one typed question to the next, and feedback takes the prompt's place above. What it shows is worked out in `app/question-view.ts`. The question is a card on a small stack: moving on throws it off to the right after a correct answer and to the left after a miss, while the next rises from the stack (Svelte transitions on a `{#key question}` block; the leaving card keeps its content because its effects are paused). A change to the engine or to `$lib/utils` must keep working in both apps.
- Every screen is a fixed frame (`.app-screen`) with a scrolling middle (`.app-scroll`) and a pinned bottom (`.app-footer`); the document itself never scrolls. Capacitor's keyboard resize is `none`: the layout copies the keyboard's height into `--keyboard-height` and the frame pads itself. Tapping a reminder opens `/session` directly.
- `mobile/src/app.css` overrides a few shared colour tokens so text is at least 4.5:1 in both themes; case dots (`.case-dot`) keep the website's white numerals, by the owner's choice. Borders stay soft (`card-stroke`): the owner does not want high-contrast outlines.
- Optional sync (`app/sync.ts`, Settings › Sync, route `/account`) talks to Supabase directly with `supabase-js`: the website's `/api/sync` needs cookies and a same-origin request, so the app cannot use it. Ways in: email and password (sign in or create an account; a new account is confirmed through the emailed link, which opens the website), Google through the system browser sheet with PKCE, coming back on the `com.sklonuj.app://auth` link (`appUrlOpen` in the layout), and Sign in with Apple natively (`@capacitor-community/apple-sign-in`, id token to `signInWithIdToken` with a hashed nonce). Apple requires Sign in with Apple wherever Google is offered, and account deletion wherever accounts can be created: `Delete account` calls the `delete_own_account` RPC (migration 046). Outside the repo this needs the redirect `com.sklonuj.app://auth` and the Apple provider with client id `com.sklonuj.app` in the Supabase dashboard, and the Sign in with Apple capability on the App ID. A sync merges, never overwrites: `mergeProgress`, `mergeStreaks` (`app/sync-merge.ts`), then one `sync_progress` call carrying only what the row lacks (migration 047; on a database without it, a column write and the `merge_cell_schedule` RPC), badges both ways, and the day's answer counts as source `ios` through `record_practice_sessions` (migration 045). The build reads `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` from the gitignored `mobile/.env`; without them the Sync row is hidden.
- Rewards: the website's achievements run in the app through `app/achievements.ts` (adjective ones hidden unless already earned), streak milestones are in `app/milestones.ts`, both shown on `/achievements` and on the review summary. Badge artwork is paper-collage WebP files in `app/badges/<id>.webp` (generated with OpenAI's image model from the palette of the case colours; `streak_<days>` for milestones), loaded by `BadgeArt.svelte`. The app icon badge (`app/icon-badge.ts`, `@capawesome/capacitor-badge` pinned to 8) shows the endings due, only with reminders on, and clears after the day's review; each scheduled reminder carries the count for when it fires.
- Speech uses the phone's Czech voice, never the R2 recordings. Capacitor is pinned to 8: 9 needs Node 24.
- The app icon is the website's Ň mark (`static/favicon.svg`) in cream on near-black, one 1024 px PNG in `mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset`.
- Lingofable in the app: `StoryCard.svelte` on a review's summary (rules in `app/story-card.ts`: from the second review, never beside a celebration or the reminder question, and the website's own record, so once a day, three times, gone once opened or hidden) a row in Settings › About, and a quiet row last on Today (gone once the record says `declined`; "Don't show this again" on the card calls `declineLingofable`). The case descriptions the app shows are its own copy, `app/case_descriptions.json`. No web font and no analytics: the app loads nothing unasked. Placements `ios-summary`, `ios-settings` and `ios-today`.
- What to practise is chosen in one sheet opened from Today (`PracticeSheet.svelte`), not in Settings, by the owner's choice: a By level / Textbook switch; word types (adjectives, pronouns) get a section there when the app drills them. Textbook chapters: the sheet stores a `ChapterSelection` in `settings.chapter` and turns on `settings.followBook` (the lesson is remembered while back on levels; read it through `activeChapter`); `chapterRules` in `app/session.ts` then replaces the level's rules (the chapter's cases, plural only once the book opens it, the words of this and every earlier chapter whatever their level; sentences at A1 for KzK1 lessons 1-12, A2 for the rest, B1 for KzK2). Everything that asks "what may be asked" goes through `activeRules`. A spec builds a full review in every chapter.
- Review mistakes: every miss goes on the website's own list (`engine/mistakes.ts`, key `sklonuj_mistakes`) through `app/mistakes.ts`; "Review mistakes" on Today starts one round of the latest ten, and a right answer there takes the word off the list. The list is not synced from the app.
- Analytics: `app/analytics.ts` sends a short list of named events (`AppEvent`) to the website's PostHog project under a random per-install id, straight to PostHog. Native builds only, lazy-loaded, no autocapture, page views or recording, never a word, answer, email or account id; off with Settings › Privacy. Needs `PUBLIC_POSTHOG_KEY` in `mobile/.env`; the App Store privacy label must declare it.
- Not built yet: purchases (blocked on the signed UFAL agreement), adjectives and pronouns.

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
- **`practice_sessions` is a derived per-day total** — the sum of that day's `practice_session_sources` rows (one per client: `web`, `ios`), so practice on the website and in the app adds up. Both tables are written only by the `record_practice_sessions` RPC (migration 045): a client's running total is merged into its own source row by per-field MAX (a repeated upload changes nothing), then the total is rewritten as the sum, held at 5000 a day. Never upsert `practice_sessions` directly (the one exception is `/api/sync`'s fallback for a database without the function); readers need no change. `GET /api/sync` seeds the web client from its own `web` share (`webSeedSession`), never the total, or it would re-upload the phone's answers as its own.
- **Never put a public `Cache-Control` on a personalized route**: adapter-cloudflare's worker saves such responses and looks them up by URL alone, before hooks run, ignoring cookies and `Vary`. That once served the logged-out homepage to logged-in users. Shared HTML goes through `$lib/server/anon-page-cache.ts` instead.
- **CSP allows `unsafe-inline`** because of GTM; can't be removed without a GTM refactor.

## Things NOT to do

- Don't re-add old Svelte syntax (`export let`, `$:`, `on:click`).
- Don't hand-edit the curated JSON banks — use the pipeline.
- Don't commit `scripts/.venv-tts/`, `.env`, or any secret.
- Don't change `static/audio/index.json`'s filename scheme without migrating existing files.
- Don't add client-side RLS policies to `content_reports`.
- Don't pre-generate sentence audio without first solving enumeration drift with `engine/drill.ts`.
