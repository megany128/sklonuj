<script lang="ts">
	import { onMount } from 'svelte';
	import { goto, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Mail from '@lucide/svelte/icons/mail';
	import MailCheck from '@lucide/svelte/icons/mail-check';
	import Sheet from '$mobile/components/Sheet.svelte';
	import { cameFromIntro } from '$mobile/intro';
	import { hapticResult, hapticTap, isNative } from '$mobile/native';
	import { syncReminders } from '$mobile/reminders';
	import {
		account,
		completeOAuth,
		deleteAccount,
		signIn,
		signInWithApple,
		signInWithGoogle,
		signOut,
		signUp,
		syncNow,
		syncStatus
	} from '$mobile/sync';

	const WEBSITE_ACCOUNT_URL = 'https://sklonuj.com/auth';
	const MIN_PASSWORD = 6;

	/** First a choice of three ways in; email then gets a screen to itself. */
	let step = $state<'choose' | 'email'>('choose');
	let mode = $state<'signin' | 'signup'>('signin');
	let email = $state('');
	let password = $state('');
	/** Which button is waiting on the network, so only that one shows it. */
	let busy = $state<'email' | 'apple' | 'google' | 'delete' | null>(null);
	let problem = $state<string | null>(null);
	let confirmSentTo = $state<string | null>(null);
	let confirmingDelete = $state(false);
	let deleteProblem = $state<string | null>(null);

	let signedIn = $derived($account.email !== null);
	/** Opened from the welcome card: Back and a finished sign-in return to the cards. */
	const fromIntro = cameFromIntro();
	let syncing = $derived($syncStatus.state === 'syncing');

	function ago(at: number | null): string {
		if (at === null) return 'Not synced yet';
		const minutes = Math.floor((Date.now() - at) / 60_000);
		if (minutes < 1) return 'Synced just now';
		if (minutes < 60) return `Synced ${minutes} min ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `Synced ${hours} h ago`;
		return `Synced ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
	}

	function settle(failure: string | null): void {
		busy = null;
		if (failure === null) {
			if ($account.email !== null) {
				hapticResult(true);
				void syncReminders();
				if (fromIntro) void goto(resolve('/session'), { replaceState: true });
			}
		} else {
			problem = failure;
			hapticResult(false);
		}
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy !== null) return;
		problem = null;
		const address = email.trim();
		if (mode === 'signup' && password.length < MIN_PASSWORD) {
			problem = `Use at least ${MIN_PASSWORD} characters for the password.`;
			return;
		}
		busy = 'email';
		if (mode === 'signin') {
			settle(await signIn(address, password));
		} else {
			const outcome = await signUp(address, password);
			if (outcome.state === 'confirm-email') {
				busy = null;
				confirmSentTo = address;
				mode = 'signin';
				hapticResult(true);
			} else {
				settle(outcome.state === 'failed' ? outcome.message : null);
			}
		}
		password = '';
	}

	async function withApple(): Promise<void> {
		if (busy !== null) return;
		hapticTap();
		problem = null;
		busy = 'apple';
		settle(await signInWithApple());
	}

	async function withGoogle(): Promise<void> {
		if (busy !== null) return;
		hapticTap();
		problem = null;
		busy = 'google';
		const failure = await signInWithGoogle();
		// Success here only means Google's page opened; the app hears back later.
		busy = null;
		if (failure !== null) settle(failure);
	}

	async function refresh(): Promise<void> {
		hapticTap();
		if (await syncNow()) void syncReminders();
	}

	async function confirmDelete(): Promise<void> {
		if (busy !== null) return;
		busy = 'delete';
		deleteProblem = await deleteAccount();
		busy = null;
		if (deleteProblem === null) {
			confirmingDelete = false;
			hapticResult(true);
		} else {
			hapticResult(false);
		}
	}

	// In a desktop browser Google comes back to this page with a code in the
	// address; in the app it comes back as a link the layout handles.
	onMount(() => {
		if (isNative || !window.location.search.includes('code=')) return;
		busy = 'google';
		const returned = window.location.href;
		replaceState(resolve('/account'), {});
		void completeOAuth(returned).then(settle);
	});
</script>

<main class="app-screen screen-enter">
	<header class="flex items-center gap-1">
		<a
			href={resolve(fromIntro ? '/session' : '/settings')}
			onclick={(event) => {
				// From the email form, Back returns to the three choices first.
				if (signedIn || step === 'choose') return;
				event.preventDefault();
				step = 'choose';
				problem = null;
			}}
			aria-label="Back"
			class="pressable -ml-2.5 flex size-11 items-center justify-center rounded-full text-darker-subtitle active:bg-icon-hover"
		>
			<ChevronLeft class="size-7" aria-hidden="true" />
		</a>
		<h1 class="text-2xl font-bold text-emphasis">
			{signedIn || step === 'choose' ? 'Sync' : mode === 'signup' ? 'Create account' : 'Sign in'}
		</h1>
	</header>

	<div class="app-scroll flex flex-col gap-5 pt-4">
		{#if signedIn}
			<section class="rounded-[24px] border border-card-stroke bg-card-bg p-4">
				<p class="text-sm font-semibold text-darker-subtitle">Signed in as</p>
				<p class="mt-0.5 truncate text-lg font-bold text-emphasis">{$account.email}</p>
				<p class="mt-2 text-sm text-darker-subtitle" aria-live="polite">
					{#if syncing}
						Syncing…
					{:else if $syncStatus.state === 'error'}
						<span class="text-negative-stroke">{$syncStatus.message}</span>
					{:else}
						{ago($account.lastSyncedAt)}
					{/if}
				</p>
				<button
					type="button"
					onclick={() => void refresh()}
					disabled={syncing}
					class="pressable mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emphasis text-base font-semibold text-text-inverted disabled:opacity-60"
				>
					<RefreshCw class="size-4 {syncing ? 'animate-spin' : ''}" aria-hidden="true" />
					Sync now
				</button>
			</section>
			<p class="px-1 text-sm text-darker-subtitle">
				Progress, streak and achievements are merged with your account when you open the app and
				after each review.
			</p>
			<div class="mt-2 flex flex-col">
				<button
					type="button"
					onclick={() => void signOut()}
					class="pressable w-full rounded-[48px] py-3 text-base font-semibold text-emphasis"
				>
					Sign out
				</button>
				<button
					type="button"
					onclick={() => {
						deleteProblem = null;
						confirmingDelete = true;
					}}
					class="pressable w-full rounded-[48px] py-3 text-base font-semibold text-negative-stroke"
				>
					Delete account
				</button>
			</div>
		{:else}
			{#if step === 'choose'}
				<p class="px-1 text-base text-darker-subtitle">
					Optional. An account keeps this phone and sklonuj.com in step. What you have done here is
					added to it, never replaced.
				</p>
			{/if}

			{#if confirmSentTo !== null}
				<div
					class="feedback-enter flex items-start gap-3 rounded-[24px] border border-positive-stroke bg-positive-background p-4"
					role="status"
				>
					<MailCheck class="mt-0.5 size-5 shrink-0 text-positive-stroke" aria-hidden="true" />
					<p class="text-base text-emphasis">
						Open the link we sent to <span class="font-semibold">{confirmSentTo}</span>, then sign
						in here.
					</p>
				</div>
			{/if}

			{#if step === 'choose'}
				<!-- One filled button: the first way in. The rest are quiet outlines. -->
				<div class="flex flex-col gap-2.5">
					{#if isNative}
						<button
							type="button"
							onclick={() => void withApple()}
							disabled={busy !== null}
							class="pressable flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted disabled:opacity-60"
						>
							<svg viewBox="0 0 24 24" class="size-5 fill-current" aria-hidden="true">
								<path
									d="M17.05 12.54c-.03-2.67 2.18-3.95 2.28-4.01-1.24-1.82-3.18-2.07-3.87-2.1-1.65-.17-3.21.97-4.05.97-.83 0-2.12-.94-3.49-.92-1.8.03-3.45 1.04-4.37 2.65-1.86 3.23-.48 8.01 1.34 10.63.89 1.28 1.95 2.72 3.34 2.67 1.34-.05 1.85-.87 3.47-.87 1.62 0 2.08.87 3.5.84 1.44-.03 2.36-1.31 3.24-2.6 1.02-1.49 1.44-2.93 1.47-3.01-.03-.01-2.82-1.08-2.86-4.25ZM14.38 4.7c.74-.9 1.24-2.14 1.1-3.38-1.06.04-2.35.71-3.11 1.6-.68.79-1.28 2.06-1.12 3.27 1.19.09 2.4-.6 3.13-1.49Z"
								/>
							</svg>
							{busy === 'apple' ? 'Signing in…' : 'Continue with Apple'}
						</button>
					{/if}
					<button
						type="button"
						onclick={() => void withGoogle()}
						disabled={busy !== null}
						class="pressable flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl border border-card-stroke bg-card-bg text-lg font-semibold text-emphasis disabled:opacity-60"
					>
						<svg viewBox="0 0 24 24" class="size-5" aria-hidden="true">
							<path
								fill="#4285F4"
								d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
							/>
							<path
								fill="#34A853"
								d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
							/>
							<path
								fill="#FBBC05"
								d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
							/>
							<path
								fill="#EA4335"
								d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"
							/>
						</svg>
						{busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
					</button>
					<button
						type="button"
						onclick={() => {
							hapticTap();
							problem = null;
							step = 'email';
						}}
						disabled={busy !== null}
						class="pressable flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl border border-card-stroke bg-card-bg text-lg font-semibold text-emphasis disabled:opacity-60"
					>
						<Mail class="size-5" aria-hidden="true" />
						Continue with email
					</button>
				</div>
				{#if problem !== null}
					<p class="px-1 text-sm font-semibold text-negative-stroke" role="alert">{problem}</p>
				{/if}
			{:else}
				<form onsubmit={(e) => void submit(e)} class="feedback-enter flex flex-col gap-3">
					<label class="block">
						<span class="px-1 text-sm font-semibold text-darker-subtitle">Email</span>
						<input
							type="email"
							bind:value={email}
							required
							autocomplete="username"
							autocapitalize="none"
							autocorrect="off"
							spellcheck="false"
							enterkeyhint="next"
							class="mt-1 h-14 w-full rounded-2xl border border-card-stroke bg-card-bg px-4 text-lg text-emphasis outline-none focus:border-emphasis"
						/>
					</label>
					<label class="block">
						<span class="px-1 text-sm font-semibold text-darker-subtitle">
							{mode === 'signup' ? 'Choose a password' : 'Password'}
						</span>
						<input
							type="password"
							bind:value={password}
							required
							minlength={mode === 'signup' ? MIN_PASSWORD : undefined}
							autocomplete={mode === 'signup' ? 'new-password' : 'current-password'}
							enterkeyhint="go"
							class="mt-1 h-14 w-full rounded-2xl border border-card-stroke bg-card-bg px-4 text-lg text-emphasis outline-none focus:border-emphasis"
						/>
					</label>
					{#if problem !== null}
						<p class="px-1 text-sm font-semibold text-negative-stroke" role="alert">{problem}</p>
					{/if}
					<button
						type="submit"
						disabled={busy !== null}
						class="pressable mt-1 h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted disabled:opacity-60"
					>
						{#if mode === 'signin'}
							{busy === 'email' ? 'Signing in…' : 'Sign in'}
						{:else}
							{busy === 'email' ? 'Creating…' : 'Create account'}
						{/if}
					</button>
				</form>
				<div class="flex flex-col items-center gap-1 pb-2 text-base">
					<button
						type="button"
						onclick={() => {
							mode = mode === 'signin' ? 'signup' : 'signin';
							problem = null;
						}}
						class="py-2 font-semibold text-emphasis"
					>
						{mode === 'signin' ? 'New here? Create an account' : 'Have an account? Sign in'}
					</button>
					{#if mode === 'signin'}
						<a
							href={WEBSITE_ACCOUNT_URL}
							target="_blank"
							rel="noopener"
							class="py-2 text-sm text-darker-subtitle underline underline-offset-2"
						>
							Forgot your password?
						</a>
					{/if}
				</div>
			{/if}
		{/if}
	</div>
</main>

{#if confirmingDelete}
	<Sheet title="Delete your account?" onClose={() => (confirmingDelete = false)}>
		<p class="mt-2 text-base text-darker-subtitle">
			Your account and everything stored under it on sklonuj.com is deleted for good, including any
			classes you teach or have joined. Your progress stays on this phone.
		</p>
		{#if deleteProblem !== null}
			<p class="mt-3 text-sm font-semibold text-negative-stroke" role="alert">{deleteProblem}</p>
		{/if}
		<div class="mt-5 flex flex-col gap-2.5">
			<button
				type="button"
				onclick={() => void confirmDelete()}
				disabled={busy !== null}
				class="pressable h-14 w-full rounded-2xl bg-negative-stroke text-lg font-semibold text-text-inverted disabled:opacity-60"
			>
				{busy === 'delete' ? 'Deleting…' : 'Delete account'}
			</button>
			<button
				type="button"
				onclick={() => (confirmingDelete = false)}
				class="pressable h-14 w-full rounded-2xl bg-shaded-background text-lg font-semibold text-emphasis"
			>
				Keep it
			</button>
		</div>
	</Sheet>
{/if}
