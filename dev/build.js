const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const TARGETS = ['chrome', 'firefox'];

const buildManifest = (target) => {
  const base = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  const overridePath = path.join(srcDir, `manifest.${target}.json`);
  const override = fs.existsSync(overridePath) ? JSON.parse(fs.readFileSync(overridePath, 'utf8')) : {};
  const manifest = { ...base, ...override };
  if (target === 'firefox') delete manifest.minimum_chrome_version;
  return manifest;
};

const isOverrideManifest = (name) => /^manifest\.[a-z]+\.json$/.test(name);

const build = (target) => {
  const outDir = path.join(distDir, target);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(srcDir, outDir, {
    recursive: true,
    filter: (src) => !isOverrideManifest(path.basename(src)),
  });
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(buildManifest(target), null, 2)}\n`);
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(outDir, 'LICENSE.txt'));
  console.log(`✔ dist/${target}`);
};

const requested = process.argv.slice(2);
const targets = requested.length ? requested : TARGETS;
const unknown = targets.filter((t) => !TARGETS.includes(t));
if (unknown.length) {
  console.error(`Unknown target(s): ${unknown.join(', ')}. Use: ${TARGETS.join(', ')}`);
  process.exit(1);
}
targets.forEach(build);
