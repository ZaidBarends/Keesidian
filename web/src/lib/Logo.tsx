/** purple gem glyph – identical to public/favicon.svg */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="k-logo">
      <defs>
        <linearGradient id="kg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#b79cff" /><stop offset="1" stopColor="#6c31e3" /></linearGradient>
        <linearGradient id="kg2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2d6ff" /><stop offset="1" stopColor="#8b5cf6" /></linearGradient>
      </defs>
      <path d="M32 3 55 16 61 38 32 61 3 38 9 16Z" fill="url(#kg1)" />
      <path d="M32 3 20 22h24Z" fill="url(#kg2)" opacity=".95" />
      <path d="M9 16 20 22 3 38ZM55 16 44 22 61 38Z" fill="#a78bfa" opacity=".85" />
      <path d="M20 22h24L32 61Z" fill="#7c3aed" opacity=".9" />
      <path d="M20 22 3 38 32 61ZM44 22 61 38 32 61Z" fill="#5b21b6" opacity=".35" />
      <path d="M32 3 55 16 61 38 32 61 3 38 9 16Z" fill="none" stroke="#2e1065" strokeOpacity=".4" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
