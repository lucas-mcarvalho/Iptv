const v = (n) => `rgb(var(--${n}) / <alpha-value>)`

/** Cores vêm de variáveis CSS: o tema de fundo e a cor de destaque (src/theme.ts) mudam na hora. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'), nav: v('nav'), surface: v('surface'), surface2: v('surface2'), line: v('line'), fg: v('fg'), muted: v('muted'),
        accent: { DEFAULT: v('accent'), text: v('accent-text') }, onaccent: v('on-accent'), live: '#e50914', bad: '#ef4444', good: '#22c55e',
      },
      fontFamily: { sans: ['Hanken Grotesk', 'system-ui', 'sans-serif'], display: ['Bricolage Grotesque', 'Hanken Grotesk', 'sans-serif'] },
      keyframes: { shimmer: { '100%': { transform: 'translateX(100%)' } } },
      animation: { shimmer: 'shimmer 1.6s infinite' },
    },
  },
  plugins: [],
}
