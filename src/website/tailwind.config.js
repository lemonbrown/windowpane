/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'Consolas', 'monospace'],
      },
      colors: {
        surface: {
          0: '#0d0d0f',
          1: '#161618',
          2: '#1e1e21',
          3: '#27272b',
          4: '#303035',
        },
        border: {
          DEFAULT: '#2e2e33',
          light: '#3e3e45',
        },
      },
    },
  },
  plugins: [],
}
