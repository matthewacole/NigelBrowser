/** Shared dictionary loading helpers for browser, workers, and Node scripts. */

export function parseWordList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(word => word.trim().toLowerCase())
    .filter(word => word.length > 0);
}

export function parseWordListUpper(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(word => word.trim().toUpperCase())
    .filter(word => word.length > 0);
}

export async function fetchWordListText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load dictionary (${response.status})`);
  return response.text();
}

/**
 * Node-only: read src/assets/twl06.txt.
 * Module names are kept in variables so Vite does not bundle Node built-ins.
 */
export async function readNodeWordListText(): Promise<string> {
  const fsName = 'node:fs';
  const pathName = 'node:path';
  const fs = await import(/* @vite-ignore */ fsName) as { readFileSync: (path: string, encoding: string) => string };
  const path = await import(/* @vite-ignore */ pathName) as { resolve: (...parts: string[]) => string };
  return fs.readFileSync(path.resolve(process.cwd(), 'src', 'assets', 'twl06.txt'), 'utf8');
}
