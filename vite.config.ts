import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the same build works on Netlify (root) and on
// GitHub Pages project sites (served from /<repo>/).
export default defineConfig({
  plugins: [react()],
  base: './',
});
