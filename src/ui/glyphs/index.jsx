/**
 * Original bespoke Game Glyphs (24x24 grid, 1.75px stroke matching Lucide,
 * with subtle duotone accent fill).
 */

function GlyphSvg({ size = 24, className = '', children, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`game-glyph ${className}`.trim()}
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export function GlyphFarkle(props) {
  return (
    <GlyphSvg {...props}>
      <rect x="2.5" y="7.5" width="11" height="11" rx="2.5" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 18%, transparent))" />
      <circle cx="5.7" cy="10.7" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="8" cy="13" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="10.3" cy="15.3" r="0.85" fill="currentColor" stroke="none" />
      <rect x="11.5" y="3.5" width="10" height="10" rx="2.2" transform="rotate(14 16.5 8.5)" fill="var(--card, #221B16)" />
      <circle cx="15.3" cy="7.3" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="18.2" cy="9.9" r="0.8" fill="currentColor" stroke="none" />
    </GlyphSvg>
  )
}

export function GlyphBlitz(props) {
  return (
    <GlyphSvg {...props}>
      <rect x="4" y="2.5" width="16" height="19" rx="2.75" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 18%, transparent))" />
      <path d="M13 6.5L8.5 13h4l-1.5 4.5L15.5 11h-4L13 6.5Z" fill="var(--accent, currentColor)" stroke="currentColor" strokeWidth="1.4" />
    </GlyphSvg>
  )
}

export function GlyphThirteen(props) {
  return (
    <GlyphSvg {...props}>
      <rect x="3" y="6" width="10" height="14" rx="2" transform="rotate(-12 8 13)" fill="var(--card, #221B16)" />
      <rect x="11" y="6" width="10" height="14" rx="2" transform="rotate(12 16 13)" fill="var(--card, #221B16)" />
      <rect x="7" y="4" width="10" height="14.5" rx="2" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 22%, transparent))" />
      <path d="M12 8.2l1.2 2.4 2.6.4-1.9 1.8.45 2.6L12 14.2l-2.35 1.2.45-2.6-1.9-1.8 2.6-.4L12 8.2Z" fill="var(--accent, currentColor)" stroke="none" />
    </GlyphSvg>
  )
}

export function GlyphAnyGame(props) {
  return (
    <GlyphSvg {...props}>
      <circle cx="12" cy="7.5" r="3.2" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 22%, transparent))" />
      <path d="M8.4 13.5c0-1.6 1.6-2.5 3.6-2.5s3.6.9 3.6 2.5l1.4 5.2a1.5 1.5 0 0 1-1.45 1.8H8.45A1.5 1.5 0 0 1 7 18.7l1.4-5.2Z" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 16%, transparent))" />
      <path d="M6.5 20.5h11" />
    </GlyphSvg>
  )
}

export function GlyphYacht(props) {
  return (
    <GlyphSvg {...props}>
      <path d="M6 5h12l-1.4 12.2a2.5 2.5 0 0 1-2.5 2.2H9.9a2.5 2.5 0 0 1-2.5-2.2L6 5Z" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 18%, transparent))" />
      <ellipse cx="12" cy="5" rx="6" ry="2" />
      <circle cx="9.8" cy="11.5" r="0.95" fill="currentColor" stroke="none" />
      <circle cx="14.2" cy="11.5" r="0.95" fill="currentColor" stroke="none" />
      <circle cx="12" cy="15" r="0.95" fill="currentColor" stroke="none" />
    </GlyphSvg>
  )
}

export function GlyphHotDice(props) {
  return (
    <GlyphSvg {...props}>
      <path d="M12 2.5c2.2 2.8 5.5 5.4 5.5 9.8a5.5 5.5 0 1 1-11 0c0-2.1.9-3.9 2.2-5.4.1 1.6 1 2.7 2.2 3-.6-2.7.2-5.3 1.1-7.4Z" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 26%, transparent))" />
      <path d="M12 18a2.5 2.5 0 0 0 2.5-2.5c0-1.4-1.1-2.5-2.5-3.8-1.4 1.3-2.5 2.4-2.5 3.8A2.5 2.5 0 0 0 12 18Z" fill="var(--accent, currentColor)" stroke="none" />
    </GlyphSvg>
  )
}

export function GlyphWild(props) {
  return (
    <GlyphSvg {...props}>
      <rect x="4.5" y="2.5" width="15" height="19" rx="2.5" fill="var(--glyph-fill, color-mix(in srgb, var(--brass, #E2B04A) 22%, transparent))" />
      <path d="M12 7l1.45 3.1 3.35.45-2.45 2.35.6 3.35L12 14.6l-2.95 1.65.6-3.35L7.2 10.55l3.35-.45L12 7Z" fill="var(--brass, #E2B04A)" stroke="none" />
    </GlyphSvg>
  )
}

export function GlyphLaurel(props) {
  return (
    <GlyphSvg {...props}>
      <path d="M7.5 19.5C4.5 17 3.5 13 4.5 8.5c1 0 3 .8 3.6 2.5" />
      <path d="M16.5 19.5c3-2.5 4-6.5 3-11-1 0-3 .8-3.6 2.5" />
      <path d="M6.2 15.2c1.2-.2 2.4.4 3 1.4M17.8 15.2c-1.2-.2-2.4.4-3 1.4" />
      <circle cx="12" cy="9" r="3" fill="var(--glyph-fill, color-mix(in srgb, var(--brass, #E2B04A) 25%, transparent))" />
      <path d="M9.5 20.5h5" />
    </GlyphSvg>
  )
}

export function GlyphTable(props) {
  return (
    <GlyphSvg {...props}>
      <rect x="3" y="6.5" width="18" height="11" rx="5.5" fill="var(--glyph-fill, color-mix(in srgb, var(--accent) 20%, transparent))" />
      <circle cx="7.5" cy="4" r="1.4" />
      <circle cx="16.5" cy="4" r="1.4" />
      <circle cx="7.5" cy="20" r="1.4" />
      <circle cx="16.5" cy="20" r="1.4" />
    </GlyphSvg>
  )
}

const GAME_GLYPHS = {
  farkle: GlyphFarkle,
  'dutch-blitz': GlyphBlitz,
  'three-thirteen': GlyphThirteen,
  custom: GlyphAnyGame,
  yacht: GlyphYacht,
}

export function GameGlyph({ gameId, size = 24, className = '' }) {
  const Comp = GAME_GLYPHS[gameId] || GlyphAnyGame
  return <Comp size={size} className={className} />
}
