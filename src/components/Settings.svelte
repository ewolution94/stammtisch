<!--
  Settings, the family's way (plans/settings-alignment.md): Folio's ewo-sheet, opened from the
  bar's ewo-settings-button, with General first. Stammtisch is light only, so General is the language
  alone; the game's own settings live in the lobby, with the host. During a game (`room` given) it
  opens with "This game" first: the host can end it for everyone, anyone can leave, each after a
  second tap that says what it does (development/plans/end-game.md). From Stichle's Settings.svelte.
-->
<script lang="ts">
  import { themeShift } from '../../vendor/ewo/elements/theme-shift.js';
  import { ApiError } from '../lib/api';
  import { defaultLang, errorText, i18n, setLanguage, t, type LangChoice } from '../lib/i18n.svelte';
  import type { Room } from '../lib/room.svelte';
  import { play, setSound, sound } from '../lib/sound.svelte';
  import { prefs, setHand, setSeats, setSize, type HandLayout, type Seating } from '../lib/prefs.svelte';
  import { screen } from '../lib/desk.svelte';
  import type { TableSize } from '../lib/table';
  import { actAt } from '../lib/waits';
  import { ui } from '../lib/ui.svelte';

  let {
    open,
    onclose,
    room = null,
    onleave,
  }: { open: boolean; onclose: () => void; room?: Room | null; onleave?: (from: Event) => Promise<void> } = $props();

  const view = $derived(room?.view ?? null);
  const isHost = $derived(Boolean(view && view.me === view.host));
  const hostName = $derived(view?.players.find((p) => p.id === view.host)?.name ?? '');
  let sure: 'end' | 'leave' | null = $state(null);
  /** "Yes, end it" stands where "End the game" was: the second tap of a double tap isn't an answer. */
  let asked = 0;
  $effect(() => {
    if (sure) asked = performance.now();
  });
  function tooSoon(event: Event) {
    if (performance.now() - asked < 500) event.stopPropagation();
  }
  let error = $state('');
  $effect(() => {
    if (!open) {
      sure = null;
      error = '';
    }
  });

  async function end(from: Event) {
    error = '';
    try {
      await actAt(room!, 'stop', undefined, from);
    } catch (e) {
      error = errorText(e instanceof ApiError ? e.code : 'other');
    }
  }

  async function leave(from: Event) {
    error = '';
    try {
      await onleave?.(from);
    } catch (e) {
      error = errorText(e instanceof ApiError ? e.code : 'other');
    }
  }

  let shown = $state(false);
  $effect(() => {
    if (open) shown = true;
  });
  function closed() {
    shown = false;
    onclose();
  }

  function pickLanguage(next: LangChoice) {
    if (next === i18n.choice) return;
    const shows = next === 'system' ? defaultLang() : next;
    if (shows === i18n.lang) setLanguage(next);
    else themeShift(() => setLanguage(next));
  }
</script>

<ewo-sheet {open} label={t('settings')} oncancel={onclose} onclose={closed}>
  <span slot="heading">{t('settings')}</span>
  {#if shown}
    {#if room && view?.phase === 'play'}
      <section class="game" onclickcapture={tooSoon}>
        <h3 class="label">{t('thisGame')}</h3>
        {#if sure === 'end'}
          <p class="sure">{t('endSure')}</p>
          <div class="pair">
            <button class="btn danger-fill" type="button" onclick={end}>{t('endYes')}</button>
            <button class="btn" type="button" onclick={() => (sure = null)}>{t('keepPlaying')}</button>
          </div>
        {:else if sure === 'leave'}
          <p class="sure">{isHost ? t('leaveSureHost') : t('leaveSure')}</p>
          <div class="pair">
            <button class="btn danger-fill" type="button" onclick={leave}>{t('leaveYes')}</button>
            <button class="btn" type="button" onclick={() => (sure = null)}>{t('keepPlaying')}</button>
          </div>
        {:else}
          <div class="pair">
            {#if isHost}
              <button class="btn" type="button" onclick={() => (sure = 'end')}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
                {t('stopGame')}
              </button>
            {/if}
            <button class="btn quiet" type="button" onclick={() => (sure = 'leave')}>{t('leaveGame')}</button>
          </div>
          {#if !isHost}<p class="hint">{t('endHint', { name: hostName })}</p>{/if}
        {/if}
        {#if view?.game}
          {@const id = view.game.id}
          <!-- The way to the rules mid-game, as Stichle's guide row: a book, the title, a chevron (plans/text-like-controls.md). -->
          <button class="guide" type="button" onclick={() => (onclose(), (ui.guide = id))}>
            <svg class="book" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="16" rx="2" /><path d="M10 9h4M10 13h4" /></svg>
            <span class="name"><b>{t('guideOf', { game: t(`game_${id}`) })}</b><small>{t('guideSteps')}</small></span>
            <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        {/if}
        {#if error}<p class="error" role="alert">{error}</p>{/if}
      </section>
    {/if}
    <section>
      <h3 class="label">{t('general')}</h3>
      <div class="row">
        <span class="name">{t('language')}</span>
        <ewo-segmented stretch value={i18n.choice} label={t('language')} onchange={(e) => pickLanguage(e.detail.value as LangChoice)}>
          <option value="system">{t('langSystem')}</option>
          <option value="de">Deutsch</option>
          <option value="en">English</option>
        </ewo-segmented>
      </div>
      <!-- Where the other players' place cards are (the user, 2026-10-15): round the table, or on a board. -->
      <div class="row">
        <span class="name">{t('seating')}</span>
        <ewo-segmented stretch value={prefs.seats} label={t('seating')} onchange={(e) => setSeats(e.detail.value as Seating)}>
          <option value="table">{t('seating_table')}</option>
          <option value="board">{t('seating_board')}</option>
        </ewo-segmented>
      </div>
      {#if screen.desk}
        <!-- The desktop table only (as in Stichle): the hand laid out flat, or the phone's fan. -->
        <div class="row">
          <span class="name">{t('handLayout')}</span>
          <ewo-segmented stretch value={prefs.hand} label={t('handLayout')} onchange={(e) => setHand(e.detail.value as HandLayout)}>
            <option value="flat">{t('hand_flat')}</option>
            <option value="fan">{t('hand_fan')}</option>
          </ewo-segmented>
        </div>
        <!-- How big the desktop table is drawn: Auto grows it with the window; the others hold one size. -->
        <div class="row">
          <span class="name">{t('tableSize')}</span>
          <ewo-segmented stretch value={prefs.size} label={t('tableSize')} onchange={(e) => setSize(e.detail.value as TableSize)}>
            <option value="auto">{t('size_auto')}</option>
            <option value="1">100 %</option>
            <option value="1.25">125 %</option>
            <option value="1.5">150 %</option>
          </ewo-segmented>
        </div>
      {/if}
      <div class="row">
        <span class="name">{t('soundsHint')}</span>
        <ewo-switch
          checked={sound.on}
          aria-label={t('sounds')}
          onchange={(e) => {
            setSound(e.detail.checked);
            if (e.detail.checked) play.won();
          }}
        ></ewo-switch>
      </div>
    </section>

    <!-- Bugs and ideas, to Dashboard; shows nothing until /_f.js has defined it. -->
    <section class="feedback">
      <ewo-feedback></ewo-feedback>
    </section>
  {/if}
</ewo-sheet>

<style>
  .feedback:has(ewo-feedback:not(:defined)) {
    display: none;
  }
  .guide {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--paper-2);
    color: var(--ink);
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  @media (hover: hover) {
    .guide:hover {
      background: color-mix(in srgb, var(--paper-2) 80%, var(--line));
    }
  }
  .guide .name {
    flex: 1;
    min-width: 0;
  }
  .guide b {
    font: 700 16px/1.2 var(--display);
    font-variant-numeric: lining-nums;
  }
  .guide .name small {
    font-size: 12px;
    color: var(--mute);
  }
  .guide .book {
    flex: none;
    width: 34px;
    height: 34px;
    padding: 6px;
    border-radius: 50%;
    background: var(--paper);
    fill: none;
    stroke: var(--ink);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .guide .chev {
    flex: none;
    width: 20px;
    height: 20px;
    fill: none;
    stroke: var(--mute);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-bottom: 8px;
  }
  section + section {
    padding-top: 20px;
    border-top: 1px solid var(--line);
  }
  h3 {
    margin: 0;
  }
  .game {
    padding-bottom: 16px;
    margin-bottom: 4px;
    border-bottom: 1.5px solid var(--line);
  }
  .game svg {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }
  .hint {
    margin: 0;
    font-size: 13px;
    color: var(--mute);
  }
  .error {
    margin: 0;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .name {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 14px;
  }
  ewo-segmented {
    flex: none;
    width: min(300px, 62%);
  }
  @media (max-width: 480px) {
    .row:has(ewo-segmented) {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
    }
    ewo-segmented {
      width: 100%;
    }
  }
</style>
