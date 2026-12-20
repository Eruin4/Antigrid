import { mkdir, copyFile } from 'node:fs/promises';
await mkdir(new URL('../extension/vendor/', import.meta.url), { recursive: true });
await copyFile(new URL('../node_modules/hls.js/dist/hls.min.js', import.meta.url), new URL('../extension/vendor/hls.min.js', import.meta.url));
await copyFile(new URL('../node_modules/hls.js/LICENSE', import.meta.url), new URL('../extension/vendor/hls.LICENSE', import.meta.url));
console.log('Extension ready: extension/');
