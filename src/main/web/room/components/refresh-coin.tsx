/** The site's refresh-coin mark (js/refresh-coin.js, styled by css/refresh-coin.css), decorative only. */
export function RefreshCoin({ size = 'sm' }: { size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  return <span class={`refresh-coin refresh-coin--${size}`} aria-hidden="true">
    <svg class="refresh-coin-svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle class="refresh-coin-edge" cx="32" cy="33" r="29" />
      <circle class="refresh-coin-rim" cx="32" cy="31" r="28" />
      <circle class="refresh-coin-rim-line" cx="32" cy="31" r="26.2" />
      <circle class="refresh-coin-face" cx="32" cy="31" r="24.5" />
      <g class="refresh-coin-orbit">
        <path d="M13.8 25.2a19.1 19.1 0 0 1 32.7-6.4M50.2 36.8a19.1 19.1 0 0 1-32.7 6.4" />
        <path class="refresh-coin-arrow" d="m40.7 18 6.2.8-.1-6.2M23.3 44l-6.2-.8.1 6.2" />
      </g>
      <g class="refresh-coin-paw">
        <ellipse cx="23.5" cy="29" rx="2.8" ry="3.7" transform="rotate(-27 23.5 29)" />
        <ellipse cx="29" cy="24.6" rx="2.65" ry="3.7" transform="rotate(-10 29 24.6)" />
        <ellipse cx="35.2" cy="24.6" rx="2.65" ry="3.7" transform="rotate(10 35.2 24.6)" />
        <ellipse cx="40.7" cy="29" rx="2.8" ry="3.7" transform="rotate(27 40.7 29)" />
        <path d="M25.1 35.7c2.4-1.7 3.1-5.4 6.9-5.4s4.5 3.7 6.9 5.4c3.1 2.3 1.7 6.2-1.5 6.2-2.1 0-3.2-1.1-5.4-1.1s-3.3 1.1-5.4
          1.1c-3.2 0-4.6-3.9-1.5-6.2Z" />
      </g>
      <path class="refresh-coin-glint" d="M16.3 10.5A25.9 25.9 0 0 1 32 5.1" />
    </svg>
  </span>;
}
