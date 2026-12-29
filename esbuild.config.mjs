import esbuild from 'esbuild';

const production = process.argv.includes('production');

const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  outfile: 'main.js',
  bundle: true,
  format: 'cjs',
  target: 'es2022',
  // Obsidian provides these at runtime; bundling a second copy would break the editor.
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  sourcemap: production ? false : 'inline',
  minify: production,
  treeShaking: true,
  logLevel: 'info',
  banner: { js: '/* Meridiem | MIT | https://github.com/shxrey/meridiem */' },
});

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
