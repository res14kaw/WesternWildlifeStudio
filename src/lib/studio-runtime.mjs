import path from 'node:path';

// The installed application code and the writable project library have separate roots.
export function programFile(...parts) {
  return path.resolve(process.env.WWS_APP_ROOT || process.cwd(), ...parts);
}
