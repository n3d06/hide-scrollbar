// Local test pages, one per way a scrollbar could slip through
const http = require('http');

const TALL = '<div style="height:5000px">tall</div>';
const BOX =
  '<div class="box" style="width:200px;height:100px;overflow:scroll"><div style="height:900px;width:900px">x</div></div>';
const script = (code) => `<script>${code}</script>`;

const PAGES = {
  '/long': () => ({ body: BOX + TALL }),
  '/csp': () => ({
    body: '<p>x</p>'.repeat(300),
    headers: { 'content-security-policy': "default-src 'none'; style-src 'none'" },
  }),
  '/fight': () => ({
    head: `<style>
      html body div.box, * { scrollbar-width: auto !important }
      .box::-webkit-scrollbar { width: 20px !important; display: block !important }
    </style>`,
    body: BOX + TALL,
  }),
  '/frames': (port) => ({
    body: `<iframe src="http://127.0.0.1:${port}/long"></iframe>
      <iframe id="srcdoc" srcdoc='${TALL}'></iframe>
      <iframe id="blank"></iframe>
      ${TALL}
      ${script(`blank.contentDocument.body.innerHTML = '${TALL}'`)}`,
  }),
  '/shadow': () => ({
    body: `<div id="a"></div><div id="b"></div><div id="c"></div><x-late id="d"></x-late>
      ${TALL}
      ${script(`
        window.roots = {};
        const add = (name, host, mode) => {
          roots[name] = host.attachShadow({ mode });
          roots[name].innerHTML = '${BOX}';
        };
        add('open', a, 'open');
        add('closed', b, 'closed');
        const outer = c.attachShadow({ mode: 'open' });
        outer.innerHTML = '<section></section>';
        add('nested', outer.firstChild, 'closed');
        setTimeout(() => {
          customElements.define('x-new', class extends HTMLElement {
            constructor() { super(); add('added', this, 'closed'); }
          });
          document.body.append(document.createElement('x-new'));
          const box = roots.added.firstChild;
          requestAnimationFrame(() => { window.addedFirstFrame = box.offsetWidth - box.clientWidth; });
        }, 300);
        setTimeout(() => add('late', d, 'open'), 700);
      `)}`,
  }),
  // Records the page scrollbar's width on each of the first 30 frames
  '/flash': () => ({
    head: script(`
      window.widths = [];
      const measure = () => {
        if (document.body?.scrollHeight > innerHeight) widths.push(innerWidth - document.documentElement.clientWidth);
        if (widths.length < 30) requestAnimationFrame(measure);
      };
      measure();
    `),
    body: TALL,
  }),
};

const servePages = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const page = PAGES[req.url.split('?')[0]]?.(server.address().port);
      if (!page) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...page.headers });
      res.end(`<!doctype html><html><head>${page.head ?? ''}</head><body>${page.body}</body></html>`);
    });
    server.listen(0, () => resolve(server));
  });

/** Expressions that measure scrollbar widths in those pages */
const MEASURE = {
  page: 'innerWidth - document.documentElement.clientWidth',
  box: '((b) => b.offsetWidth - b.clientWidth)(document.querySelector(".box"))',
  localFrames: `['srcdoc', 'blank'].map((id) => {
    const w = document.getElementById(id).contentWindow;
    return w.innerWidth - w.document.documentElement.clientWidth;
  })`,
  shadows: `Object.fromEntries(Object.entries(roots).map(([name, root]) => {
    const box = root.querySelector('.box');
    return [name, box.offsetWidth - box.clientWidth];
  }))`,
};

module.exports = { MEASURE, servePages };
