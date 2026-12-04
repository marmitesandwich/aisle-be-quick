import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const watch = process.argv.includes('--watch');
const root = process.cwd();
const distDir = resolve(root, 'dist');

function copyStatic() {
  mkdirSync(resolve(distDir, 'icons'), { recursive: true });
  cpSync(resolve(root, 'public/manifest.json'), resolve(distDir, 'manifest.json'));
  cpSync(resolve(root, 'public/icons/icon.svg'), resolve(distDir, 'icons/icon.svg'));
}

async function run() {
  if (!watch) {
    rmSync(distDir, { recursive: true, force: true });
  }
  copyStatic();

  const sharedOptions = {
    bundle: true,
    format: 'iife',
    target: ['firefox128'],
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  };

  const configs = [
    {
      ...sharedOptions,
      entryPoints: [resolve(root, 'src/entry/main-tap.ts')],
      outfile: resolve(distDir, 'main-tap.js'),
    },
    {
      ...sharedOptions,
      entryPoints: [resolve(root, 'src/entry/content-ui.tsx')],
      outfile: resolve(distDir, 'content-ui.js'),
      jsx: 'automatic',
      jsxImportSource: 'preact',
      loader: { '.css': 'text' },
    },
    {
      ...sharedOptions,
      entryPoints: [resolve(root, 'src/entry/background.ts')],
      outfile: resolve(distDir, 'background.js'),
    },
  ];

  if (watch) {
    const contexts = await Promise.all(configs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching for changes...');
  } else {
    await Promise.all(configs.map((cfg) => esbuild.build(cfg)));
    console.log('Built Tesco Fast Shim extension into dist/');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
