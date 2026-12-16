<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import NavBar from '$lib/components/ui/NavBar.svelte';
	import posthog from '$lib/posthog';
	import { lingofableUrl } from '$lib/lingofable/links';

	let user = $derived(page.data.user);

	const guides = [
		{
			title: 'The 7 Czech Cases Explained',
			description:
				'A complete guide to all 7 grammatical cases — when to use each one, key prepositions, and example sentences.',
			route: '/resources/czech-cases' as const
		},
		{
			title: 'All Declension Paradigms',
			description:
				'Complete reference for all 14 Czech noun paradigms — from pán to stavení — with full tables, identification tips, and notes.',
			route: '/resources/paradigms' as const
		},
		{
			title: 'Pronoun Declension',
			description:
				'How personal, demonstrative, and possessive pronouns change across all 7 cases.',
			route: '/resources/pronouns' as const
		},
		{
			title: 'Adjective Declension',
			description:
				'Full tables for hard (mladý) and soft (jarní) adjectives in every case, gender, and number, plus agreement rules.',
			route: '/resources/adjectives' as const
		},
		{
			title: 'Practical Tips for Learning Czech Declension',
			description:
				'Which cases to learn first, how to memorize paradigms, common mistakes to avoid, and effective daily practice strategies.',
			route: '/resources/tips' as const
		}
	];
</script>

<svelte:head>
	<title>Czech Declension Resources — Learn Cases, Patterns & Grammar | Skloňuj</title>
	<meta
		name="description"
		content="Free guides to Czech declension: all 7 cases explained, noun paradigm tables, pronoun and adjective charts, and study tips. Everything you need to master Czech grammar."
	/>
	<meta
		name="keywords"
		content="Czech declension guide, Czech cases explained, Czech grammar resources, learn Czech noun cases, Czech declension tables, Czech adjective declension, skloňování, Czech language learning"
	/>
	<link rel="canonical" href="https://sklonuj.com/resources" />
	<link rel="alternate" hreflang="en" href="https://sklonuj.com/resources" />
	<link rel="alternate" hreflang="x-default" href="https://sklonuj.com/resources" />
	<meta
		property="og:title"
		content="Czech Declension Resources — Learn Cases, Patterns & Grammar | Skloňuj"
	/>
	<meta
		property="og:description"
		content="Free guides to Czech declension: all 7 cases explained, noun paradigm tables, pronoun and adjective charts, and study tips."
	/>
	<meta property="og:url" content="https://sklonuj.com/resources" />
	<meta property="og:type" content="website" />
	<meta property="og:image" content="https://sklonuj.com/og.png" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta
		name="twitter:title"
		content="Czech Declension Resources — Learn Cases, Patterns & Grammar | Skloňuj"
	/>
	<meta
		name="twitter:description"
		content="Free guides to Czech declension: all 7 cases explained, noun paradigm tables, pronoun and adjective charts, and study tips."
	/>
	<meta name="twitter:image" content="https://sklonuj.com/og.png" />
	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "CollectionPage",
			"name": "Czech Declension Resources",
			"description": "Free guides to Czech declension: all 7 cases explained, noun paradigm tables, pronoun and adjective charts, and study tips.",
			"url": "https://sklonuj.com/resources",
			"isPartOf": {
				"@type": "WebSite",
				"name": "Skloňuj",
				"url": "https://sklonuj.com"
			},
			"about": {
				"@type": "Thing",
				"name": "Czech language declension"
			}
		}
	</script>
	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "BreadcrumbList",
			"itemListElement": [
				{
					"@type": "ListItem",
					"position": 1,
					"name": "Home",
					"item": "https://sklonuj.com"
				},
				{
					"@type": "ListItem",
					"position": 2,
					"name": "Resources",
					"item": "https://sklonuj.com/resources"
				}
			]
		}
	</script>
	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "Course",
			"name": "Czech Declension Course",
			"description": "Free interactive course covering all 7 Czech grammatical cases, 14 noun paradigms, pronoun declension, and adjective-noun agreement.",
			"provider": {
				"@type": "Organization",
				"name": "Skloňuj",
				"sameAs": "https://sklonuj.com"
			},
			"url": "https://sklonuj.com/resources",
			"inLanguage": "en",
			"isAccessibleForFree": true,
			"offers": {
				"@type": "Offer",
				"price": "0",
				"priceCurrency": "USD",
				"category": "Free"
			},
			"hasCourseInstance": {
				"@type": "CourseInstance",
				"courseMode": "online",
				"courseWorkload": "PT10H"
			}
		}
	</script>
</svelte:head>

<div class="flex min-h-screen flex-col">
	<NavBar {user} onSignIn={() => goto(resolve('/auth'))} />

	<main class="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
		<div class="mb-8 text-center">
			<h1 class="text-2xl font-semibold text-emphasis">Czech Declension Resources</h1>
			<p class="mt-2 text-sm leading-relaxed text-darker-subtitle">
				Everything you need to understand and master Czech noun declension — from individual case
				breakdowns to full paradigm tables and study strategies.
			</p>
		</div>

		<!-- Guides -->
		<section class="mb-10">
			<div class="space-y-3">
				{#each guides as guide (guide.title)}
					<a
						href={resolve(guide.route)}
						class="group block rounded-2xl border border-card-stroke bg-card-bg p-5 transition-all hover:border-emphasis/40 hover:shadow-sm"
					>
						<div class="flex items-start justify-between gap-4">
							<div>
								<h3 class="mb-1 text-sm font-semibold text-text-default">{guide.title}</h3>
								<p class="text-xs leading-relaxed text-text-subtitle">
									{guide.description}
								</p>
							</div>
							<ArrowRight
								class="mt-0.5 size-4 shrink-0 text-text-subtitle transition-transform group-hover:translate-x-0.5 group-hover:text-emphasis"
								aria-hidden="true"
							/>
						</div>
					</a>
				{/each}
			</div>
		</section>

		<!-- Lingofable: the maker's reading app. The card says nothing about price or
		     the trial, and never "free" (there is no free tier). The link's rules are in
		     $lib/lingofable/links. -->
		<section class="mb-10">
			<h2 class="mb-3 text-sm font-semibold text-emphasis">Read what you drill</h2>
			<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableUrl -->
			<a
				href={lingofableUrl('/czech-stories', 'resources-card')}
				target="_blank"
				rel="noopener"
				onclick={() => posthog.capture('lingofable_ad_clicked', { placement: 'resources-card' })}
				class="group block rounded-2xl border border-card-stroke bg-card-bg p-5 transition-all hover:border-emphasis/40 hover:shadow-sm"
				data-testid="lingofable-card"
			>
				<div class="flex items-start justify-between gap-4">
					<div>
						<p
							class="mb-2 w-fit rounded-full bg-shaded-background px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-darker-subtitle"
						>
							By the maker of Skloňuj
						</p>
						<h3 class="mb-1 text-sm font-semibold text-text-default">
							Lingofable — Czech stories at your level
						</h3>
						<p class="text-xs leading-relaxed text-text-subtitle">
							My other app, for reading. It has about 990 short Czech stories with audio, from below
							A1 up to C1. Drills teach you the endings; reading a lot is how you stop having to
							think about them. Available on iOS and web.
						</p>
					</div>
					<ArrowRight
						class="mt-0.5 size-4 shrink-0 text-text-subtitle transition-transform group-hover:translate-x-0.5 group-hover:text-emphasis"
						aria-hidden="true"
					/>
				</div>
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</section>

		<!-- External resources -->
		<section class="mb-10">
			<h2 class="mb-3 text-sm font-semibold text-emphasis">External resources</h2>
			<a
				href="https://www.alllanguageresources.com/czech-courses/"
				target="_blank"
				rel="noopener"
				class="group block rounded-2xl border border-card-stroke bg-card-bg p-5 transition-all hover:border-emphasis/40 hover:shadow-sm"
			>
				<div class="flex items-start justify-between gap-4">
					<div>
						<h3 class="mb-1 text-sm font-semibold text-text-default">
							All Language Resources — Czech
						</h3>
						<p class="text-xs leading-relaxed text-text-subtitle">
							Independent reviews of Czech learning apps, courses, and tools.
						</p>
					</div>
					<ArrowRight
						class="mt-0.5 size-4 shrink-0 text-text-subtitle transition-transform group-hover:translate-x-0.5 group-hover:text-emphasis"
						aria-hidden="true"
					/>
				</div>
			</a>
		</section>

		<!-- CTA -->
		<div class="rounded-2xl border border-card-stroke bg-card-bg p-6 text-center">
			<h2 class="mb-2 text-sm font-semibold text-text-default">Ready to practice?</h2>
			<p class="mb-4 text-xs text-text-subtitle">
				Put your knowledge to the test with interactive declension drills.
			</p>
			<a
				href={resolve('/')}
				class="inline-block rounded-xl bg-emphasis px-5 py-2.5 text-sm font-semibold text-text-inverted transition-opacity hover:opacity-90"
			>
				Start practicing
			</a>
		</div>
	</main>
</div>
