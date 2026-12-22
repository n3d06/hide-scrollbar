const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until `condition` holds; busy machines make fixed waits unreliable. */
const waitFor = async (label, condition) => {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const { LOCALAPPDATA = '', PROGRAMFILES = '', 'PROGRAMFILES(X86)': PROGRAMFILES_X86 = '' } = process.env;
const BROWSERS = {
  CHROMIUM_BIN: [
    path.join(PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    path.join(LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    path.join(PROGRAMFILES_X86, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(PROGRAMFILES, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ],
  FIREFOX_BIN: [
    path.join(PROGRAMFILES, 'Mozilla Firefox/firefox.exe'),
    path.join(PROGRAMFILES, 'Zen Browser/zen.exe'),
    '/Applications/Firefox.app/Contents/MacOS/firefox',
    '/usr/bin/firefox',
  ],
};

/** @param {'CHROMIUM_BIN' | 'FIREFOX_BIN'} name environment variable that overrides the usual paths */
const findBrowser = (name) => process.env[name] ?? BROWSERS[name].find((file) => fs.existsSync(file));

const makeProfile = () => fs.mkdtempSync(path.join(os.tmpdir(), 'scrollhide-test-'));

/** Stops a browser this test started and deletes its profile. */
const cleanUp = async (browser, profile) => {
  for (let i = 0; i < 30 && browser.exitCode === null; i++) await sleep(100);
  if (browser.exitCode === null) browser.kill();
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (_) {}
};

const createReport = (name) => {
  let failures = 0;
  return {
    check: (label, passed, details) => {
      if (!passed) failures++;
      const extra = details === undefined ? '' : ` ${JSON.stringify(details)}`;
      console.log(`${passed ? '✅ PASS' : '❌ FAIL'}: [${name}] ${label}${extra}`);
    },
    note: (label, details) => console.log(`ℹ️ [${name}] ${label} ${JSON.stringify(details)}`),
    failures: () => failures,
  };
};

const values = (widths) => (typeof widths === 'number' ? [widths] : Object.values(widths));
const allHidden = (...groups) => groups.flatMap(values).every((width) => width === 0);
const allShown = (...groups) => groups.flatMap(values).every((width) => width > 0);

module.exports = { allHidden, allShown, cleanUp, createReport, findBrowser, makeProfile, sleep, waitFor };
