import type { PageDisplay } from '../types';

export type JudgeLevel = NonNullable<PageDisplay['referees'][number]['judgeLevel']>;
const order: readonly JudgeLevel[] = ['apprentice', 'junior', 'senior', 'master'];

/**
 * The 上帝 service compass from the 神明调度局 and profile medals (achievement-renderer godServiceIcon), as JSX: higher tiers
 * add diagonals, meridians and stars. Its palette, css/god-service-compass.css, loads with the room bundle in main.tsx.
 * A test keeps this markup identical to the renderer's for every tier.
 */
export function GodServiceCompass({ level }: { level: JudgeLevel }) {
  const rank = order.indexOf(level);
  return <svg class="account-god-service-compass" viewBox="0 0 64 64" aria-hidden="true" data-identity-icon={`god_service_${level}`}
    data-god-service-tier={level}>
    <g class="account-god-compass-orbit"><ellipse cx="32" cy="32" rx="30" ry="12" transform="rotate(-35 32 32)" />
      <circle class="account-god-compass-satellite" cx="8" cy="48" r="2" /></g>
    <path class="account-god-compass-frame" d="m32 3 20.5 8.5L61 32l-8.5 20.5L32 61l-20.5-8.5L3 32l8.5-20.5Z" />
    <circle class="account-god-compass-face" cx="32" cy="32" r="24" />
    <circle class="account-god-compass-ticks" cx="32" cy="32" r="21" />
    <path class="account-god-compass-facet" d="M9 32a23 23 0 0 1 39-16L16 48A23 23 0 0 1 9 32Z" />
    {rank > 1 && <circle class="account-god-compass-inner" cx="32" cy="32" r="17.5" />}
    {rank > 1 && <path class="account-god-compass-engraving" d="m16 21 2-3 3-2m22 0 3 2 2 3m0 22-2 3-3 2m-22 0-3-2-2-3" />}
    {rank > 0 && <path class="account-god-compass-secondary" d="m17 17 13 8 17-8-8 13 8 17-17-8-13 8 8-17Z" />}
    <path class="account-god-compass-axis" d="M32 7v9m0 32v9M7 32h9m32 0h9" />
    <path class="account-god-compass-rose" d="m32 10 4.5 17.5L54 32l-17.5 4.5L32 54l-4.5-17.5L10 32l17.5-4.5Z" />
    <path class="account-god-compass-needle" d="M32 10v22l4.5-4.5Zm22 22H32l4.5 4.5ZM32 54V32l-4.5 4.5ZM10 32h22l-4.5-4.5Z" />
    <circle class="account-god-compass-jewel" cx="32" cy="32" r="3.4" />
    <circle class="account-god-compass-jewel-glint" cx="31" cy="31" r=".9" />
    {rank > 2 && <g class="account-god-compass-stars">
      <path d="m11 7 1 3 3 1-3 1-1 3-1-3-3-1 3-1Zm42 42 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" />
      <circle cx="52" cy="12" r="1.6" /><circle cx="12" cy="52" r="1.6" /></g>}
  </svg>;
}

/** The directory's seal: the tier's compass, or the bureau's ringed ✧ for a judge who has not earned a tier yet. */
export function GodServiceSeal({ level }: { level?: JudgeLevel }) {
  return <span class={level ? 'god-service-seal' : 'god-service-seal god-service-seal-empty'} aria-hidden="true">
    {level ? <GodServiceCompass level={level} /> : '✧'}</span>;
}
