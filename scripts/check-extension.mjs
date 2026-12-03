import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.argv[2] ?? fileURLToPath(new URL('../extension/', import.meta.url)));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const resources = new Set([
  manifest.background?.service_worker,
  manifest.options_page,
  ...(manifest.content_scripts ?? []).flatMap(entry => [...(entry.js ?? []), ...(entry.css ?? [])]),
  ...(manifest.declarative_net_request?.rule_resources ?? []).map(entry => entry.path),
  ...(manifest.web_accessible_resources ?? []).flatMap(entry => entry.resources),
].filter(Boolean));
const missing = [];

for (const name of resources) {
  const filename = path.resolve(root, name);
  const relative = path.relative(root, filename);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Extension resource escapes its directory: ${name}`);
  }
  try {
    if (!(await stat(filename)).isFile()) {
      missing.push(name);
      continue;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    missing.push(name);
    continue;
  }
  if (name.endsWith('.html')) {
    const html = await readFile(filename, 'utf8');
    for (const [, source] of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      if (/^(?:[a-z]+:|\/\/)/i.test(source)) continue;
      resources.add(source.startsWith('/') ? source.slice(1) : path.join(path.dirname(name), source));
    }
  }
}

if (missing.length) {
  console.error(`Incomplete Chrome extension. Missing files: ${missing.sort().join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('Chrome extension files are present.');
}
