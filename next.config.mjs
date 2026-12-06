import path from 'node:path';

export default {
  distDir: process.env.WWS_STAGE_BUILD === '1' ? 'data/.next-workflow-check' : '.next',
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ['@remotion/bundler', '@remotion/renderer', 'ffmpeg-static', 'ffprobe-static'],
  turbopack: {root: path.resolve(process.cwd())},
  async rewrites() {
    return {beforeFiles:[{source:'/cache/:file*',destination:'/api/media/:file*'}]};
  },
};
