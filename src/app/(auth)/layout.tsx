export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#eaf3fb] px-4 py-10 sm:px-6">
      {/* ── Full-bleed background photo ─────────────────────────────────
          Drop your industrial sheet-metal wall image at
          public/images/login-bg.jpg (jpg/png/webp — keep the filename).
          Large wide image (≥1920×1080) works best.                     */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/images/login-bg.jpg')" }}
      />

      {/* Soft white veil on the right so the form side stays airy even if
          the photo extends across the whole frame. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-full bg-gradient-to-r from-transparent via-white/30 to-white/70 sm:w-3/4 md:w-2/3"
      />

      {/* ── Right-side flowing blue curves (SVG overlay) ─────────────── */}
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full opacity-80 mix-blend-screen"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="authWave1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#cfe3f5" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#e8f2fb" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id="authWave2" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#bcd8ee" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#e8f2fb" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M 520 0 Q 780 180 700 420 T 980 900 L 1440 900 L 1440 0 Z"
          fill="url(#authWave1)"
        />
        <path
          d="M 760 0 Q 1020 240 940 520 T 1220 900 L 1440 900 L 1440 0 Z"
          fill="url(#authWave2)"
        />
      </svg>

      {/* ── Top-right dot grid ────────────────────────────────────────── */}
      <div
        aria-hidden
        className="pointer-events-none absolute right-12 top-12 hidden h-32 w-48 opacity-50 md:block"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgb(100 130 160 / 0.55) 1.2px, transparent 1.6px)',
          backgroundSize: '14px 14px',
        }}
      />

      {/* ── Card ──────────────────────────────────────────────────────── */}
      <div className="relative w-full max-w-xl animate-fade-in-up">{children}</div>
    </div>
  );
}
