import { defineConfig } from 'vite'
export default defineConfig({
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key}',
        '**/.git/**',
        '**/.secrets/**',
        '**/users.json',
        '**/data/**',
        '**/*.sqlite*',
        '**/server/**',
      ],
    },
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
})
