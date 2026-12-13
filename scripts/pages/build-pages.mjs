// Builds public/terms.html and public/support.html from the privacy policy's
// own frame (head, styles, header), so the three pages look the same.
//   node scripts/pages/build-pages.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const privacy = readFileSync(root + 'public/privacy.html', 'utf8').replace(/\r\n/g, '\n');
const cut = privacy.indexOf('</header>');
if (cut < 0) throw new Error('privacy.html has no </header>');
const frame = privacy.slice(0, cut + '</header>'.length);

const pages = {
  'terms.html': { title: 'Terms of Use · MacroForge', description: 'The terms for using MacroForge: what it is, what it isn’t, and what you agree to.' },
  'support.html': { title: 'Help and support · MacroForge', description: 'Get help with MacroForge: contact, connecting Claude or ChatGPT, removing an assistant, your sync code, and deleting your data.' },
};
for (const [file, p] of Object.entries(pages)) {
  const head = frame
    .replace(/<title>[^<]*<\/title>/, () => `<title>${p.title}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, () => `<meta name="description" content="${p.description}" />`);
  if (!head.includes(p.title) || !head.includes(p.description)) throw new Error(`${file}: head not replaced`);
  const body = readFileSync(root + `scripts/pages/${file.replace('.html', '.body.html')}`, 'utf8').replace(/\r\n/g, '\n');
  writeFileSync(root + 'public/' + file, `${head}\n\n${body.trimEnd()}\n\n</div>\n</body>\n</html>\n`, 'utf8');
  console.log('wrote public/' + file);
}
