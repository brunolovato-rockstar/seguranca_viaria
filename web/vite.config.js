import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Em desenvolvimento o Vite (porta 5173) repassa a API e o WebSocket para o Node (porta 3001)
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/media': 'http://localhost:3001',
      '/itscam': 'http://localhost:3001', // ITSCAM (Cliente REST) enviando pelo endereço do Vite
      '/ws': { target: 'ws://localhost:3001', ws: true },
      '/go2rtc': { target: 'http://localhost:3001', ws: true }, // player do vídeo ao vivo
    },
  },
});
