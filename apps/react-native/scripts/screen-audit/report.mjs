#!/usr/bin/env node
// Rebuilds <out>/index.html from <out>/manifest.json, the PNGs in <out>/shots and the notes in notes.json.
//   node scripts/screen-audit/report.mjs [--out output/screen-audit]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { steps, AREAS } from './steps.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function buildReport(outDir) {
  const out = path.resolve(ROOT, outDir);
  const manifestPath = path.join(out, 'manifest.json');
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { shots: [] };
  const notes = JSON.parse(fs.readFileSync(path.join(HERE, 'notes.json'), 'utf8'));
  const files = new Set(fs.existsSync(path.join(out, 'shots')) ? fs.readdirSync(path.join(out, 'shots')) : []);
  const byId = new Map();
  for (const e of manifest.shots) {
    if (!byId.has(e.id)) byId.set(e.id, []);
    byId.get(e.id).push(e);
  }
  const areaOrder = [...AREAS, ...[...new Set(steps.map((s) => s.area))].filter((a) => !AREAS.includes(a)).sort()];
  const ok = manifest.shots.filter((e) => e.status === 'ok');
  const skipped = manifest.shots.filter((e) => e.status !== 'ok');
  const min = ((manifest.durationMs || 0) / 60000).toFixed(1);
  const html = [
    '<!doctype html><meta charset=utf-8><title>Comfy Portal screen audit</title><style>',
    'body{font:14px/1.45 -apple-system,system-ui,sans-serif;margin:0;background:#f2f2f2;color:#1a1a1a}',
    'header{padding:24px 32px;background:#1a1a1a;color:#eee}header a{color:#f90;margin-right:12px}',
    'h2{margin:32px 32px 8px;font-size:20px;border-bottom:2px solid #f60;padding-bottom:4px}',
    '.grid{display:flex;flex-wrap:wrap;gap:20px;padding:12px 32px}',
    '.card{background:#fff;border-radius:10px;padding:12px;width:460px;box-shadow:0 1px 3px #0002}',
    '.imgs{display:flex;gap:8px}.imgs a,.imgs .miss{flex:1}.imgs img{width:100%;border-radius:6px;border:1px solid #ddd}',
    '.miss{background:#eee;border-radius:6px;display:flex;align-items:center;justify-content:center;min-height:200px;color:#900;font-size:12px;padding:8px;text-align:center}',
    '.n{font:600 13px ui-monospace,monospace}.meta{color:#555;font-size:12px;margin:4px 0}',
    'ul{margin:6px 0 0 18px;padding:0}li{margin:2px 0}li.bug{color:#b00;font-weight:600}.warn{color:#a60}',
    '.list{padding:0 32px 32px}</style>',
    `<header><h1 style="margin:0 0 6px">Comfy Portal screen audit, ${esc(manifest.device || '')}, ${esc((manifest.startedAt || '').slice(0, 10))}</h1>`,
    `<div>${steps.length} steps, ${ok.length} shots captured, ${skipped.length} skipped, last full run took ${min} min${(manifest.runs || []).filter((r) => r.only).length ? `, plus ${(manifest.runs || []).filter((r) => r.only).length} partial re-run(s)` : ''}. Local examples. Notes are historical observations, separate from the current screenshots.</div><div style="margin-top:8px">`,
    ...areaOrder.map((a, i) => `<a href="#a${i}">${esc(a)}</a>`),
    '<a href="#skipped">Skipped</a><a href="#unreach">Unreachable</a></div></header>',
  ];
  areaOrder.forEach((area, i) => {
    const inArea = steps.filter((s) => s.area === area);
    if (!inArea.length) return;
    html.push(`<h2 id="a${i}">${esc(area)}</h2><div class=grid>`);
    for (const s of inArea) {
      const runs = byId.get(s.id) || [];
      const imgs = runs.map((e) =>
        e.status === 'ok' && files.has(e.file)
          ? `<a href="shots/${esc(e.file)}"><img loading=lazy src="shots/${esc(e.file)}" title="${esc(e.theme)}"></a>`
          : `<div class=miss>${esc(e.theme)}: skipped<br>${esc(e.reason || 'no file')}</div>`,
      );
      const themes = runs.map((e) => `${e.theme === 'dark' ? 'Dark' : 'Light'}${e.status === 'ok' ? '' : ' (skipped)'} ${(e.durationMs / 1000).toFixed(1)}s`).join(', ') || 'not run';
      const warn = runs.filter((e) => e.warning).map((e) => `<div class=warn>${esc(e.theme)}: ${esc(e.warning)}</div>`).join('');
      const probs = (notes[s.id]?.problems || []).map((p) => `<li class="${p.startsWith('BUG') ? 'bug' : ''}">${esc(p)}</li>`).join('');
      html.push(
        `<div class=card><div class=imgs>${imgs.join('') || '<div class=miss>not run</div>'}</div><div class=n>${esc(s.id)}</div>`,
        `<div class=meta><b>Route:</b> ${esc(s.route)}<br><b>Opened:</b> ${esc(s.how)}<br><b>Theme:</b> ${esc(themes)}</div>${warn}<ul>${probs}</ul></div>`,
      );
    }
    html.push('</div>');
  });
  html.push(`<h2 id="skipped">Skipped in this run (${skipped.length})</h2><div class=list><ul>`);
  html.push(...skipped.map((e) => `<li><b>${esc(e.id)}-${esc(e.theme)}</b>: ${esc(e.reason)}</li>`), '</ul></div>');
  html.push('<h2 id="unreach">Historical automation limits</h2><div class=list><ul>', ...(notes._unreachable || []).map((u) => `<li>${esc(u)}</li>`), '</ul></div>');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), html.join('\n'));
  return path.join(out, 'index.html');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  console.log(buildReport(i > 0 ? process.argv[i + 1] : 'output/screen-audit'));
}
