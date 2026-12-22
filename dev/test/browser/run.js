// Builds the extension and tests it in real browsers. Browsers that are not installed are skipped.
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const { findBrowser } = require('./helpers.js');

const start = (file, ...args) =>
  new Promise((resolve) => {
    spawn(process.execPath, [path.join(__dirname, file), ...args], { stdio: 'inherit' }).on('exit', resolve);
  });

const main = async () => {
  const build = spawnSync(process.execPath, [path.resolve(__dirname, '../../build.js')], { stdio: 'inherit' });
  if (build.status !== 0) process.exit(1);

  const chromium = findBrowser('CHROMIUM_BIN');
  const firefox = findBrowser('FIREFOX_BIN');
  console.log(`Chromium: ${chromium ?? 'not found, skipped (set CHROMIUM_BIN)'}`);
  console.log(`Firefox: ${firefox ?? 'not found, skipped (set FIREFOX_BIN)'}`);
  if (!chromium && !firefox) process.exit(1);

  const codes = await Promise.all([
    ...(chromium ? ['pages', 'settings', 'lifecycle'].map((section) => start('chromium.js', section)) : []),
    ...(firefox ? [start('firefox.js')] : []),
  ]);
  // Alone, so the other browsers do not distort the numbers
  if (chromium) codes.push(await start('chromium.js', 'speed'));
  const passed = codes.every((code) => code === 0);
  console.log(passed ? '✅ All browser checks passed' : '❌ Some browser checks failed');
  process.exit(passed ? 0 : 1);
};

main();
