import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import tailwind from '@tailwindcss/postcss';

export default defineConfig({
  root:fileURLToPath(new URL('.',import.meta.url)),
  base:'./',
  oxc:{jsx:{runtime:'automatic'}},
  css:{postcss:{plugins:[tailwind()]}},
  build:{
    chunkSizeWarningLimit:1000,
    outDir:fileURLToPath(new URL('../../dist-desktop/ui/',import.meta.url)),emptyOutDir:true,
    rolldownOptions:{onwarn(warning,report){
      // The shared React view retains Next.js's "use client" markers for web development.
      if(warning.code!=='MODULE_LEVEL_DIRECTIVE'||!warning.message.includes('"use client"')) report(warning);
    }},
  },
});
