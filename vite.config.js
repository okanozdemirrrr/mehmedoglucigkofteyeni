import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync } from 'node:fs'

// Android push yalnızca google-services.json varsa açık: yoksa
// PushNotifications.register() Firebase başlatılmadığı için uygulamayı çökertir.
const googleServicesPath = new URL('./android/app/google-services.json', import.meta.url)
const androidPushEnabled =
  existsSync(googleServicesPath) && readFileSync(googleServicesPath, 'utf8').trim().length > 0

export default defineConfig({
  define: {
    __ANDROID_PUSH_ENABLED__: JSON.stringify(androidPushEnabled),
  },
  // Web (Cloudflare Pages): mutlak '/' — /admin/... F5'te ./assets 404 olmasın
  // Capacitor: npm run build:mobile → vite --base ./ ile göreli yol
  base: '/',
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/jspdf') || id.includes('jspdf-autotable')) {
            return 'pdf'
          }
          if (id.includes('node_modules/html2canvas') || id.includes('node_modules/purify')) {
            return 'pdf-vendor'
          }
          if (id.includes('node_modules/@supabase')) {
            return 'supabase'
          }
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) {
            return 'react-vendor'
          }
          if (id.includes('node_modules/react/') || id.includes('node_modules\\react\\')) {
            return 'react-vendor'
          }
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
})
