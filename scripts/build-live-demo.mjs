#!/usr/bin/env node
// Build a self-contained, CSP-locked static English dark-mode Live Demo HTML for GitHub Pages.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildDemoPrimaryPlan } from '../server/demo.mjs';
import { buildStandaloneHtml } from '../server/exporter.mjs';
import { fromDay, toDay } from '../web/metrics.js';

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function getArg(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('-') ? args[idx + 1] : null;
}

export function buildLiveDemoHtml({ today = localToday(), locale = 'en', theme = 'dark' } = {}) {
  const { plan } = buildDemoPrimaryPlan(today, locale);
  const shift = (offset) => fromDay(toDay(today) + offset);
  const commits = {
    'T-1': [{ hash: 'a1c9f02', date: shift(-5), subject: 'feat(auth): add multi-tenant model and RBAC guards (done T-1)' }],
    'T-2': [{ hash: 'b4e7d18', date: shift(-4), subject: 'feat(sse): broadcast plan and claim updates over /api/events (done T-2)' }],
    'T-3': [{ hash: 'c8f2e41', date: shift(-2), subject: 'feat(claims): atomic cross-process lease locks and sidecar storage (done T-3)' }],
    'T-4': [{ hash: 'd2a6b90', date: shift(-2), subject: 'feat(workspaces): multi-project registry and health check (done T-4)' }],
    'T-5': [{ hash: 'e7c3a14', date: today, subject: 'feat(hitl): top-bar HUD pill and live MCP decision preview (T-5 75%)' }],
    'T-6': [{ hash: 'f9b1c63', date: today, subject: 'wip(oauth): PKCE multi-region session middleware awaiting DEC-1 (T-6 55%)' }],
    'T-7': [{ hash: '14d8e29', date: today, subject: 'chore(billing): draft v1_tokens drop migration pending DEC-2 (blocked T-7)' }],
  };
  return buildStandaloneHtml(
    { plan, today, exportedOn: today, commits },
    { locale, theme, demoCta: true },
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const args = process.argv.slice(2);
  const out = resolve(getArg(args, '--out') || 'dist/index.html');
  const today = getArg(args, '--today') || localToday();
  const locale = getArg(args, '--lang') === 'zh' ? 'zh' : 'en';
  const theme = getArg(args, '--theme') === 'light' ? 'light' : 'dark';
  const html = buildLiveDemoHtml({ today, locale, theme });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, 'utf8');
  console.log(`✓ Built live demo HTML (${locale}, ${theme}, ${Math.round(html.length / 1024)} KB): ${out}`);
}
