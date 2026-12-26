#!/usr/bin/env node
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const PRESETS = {
  compact: { overlayH: 196, blurSigma: 18, top: 58, padX: 26, barW: 4, barH: 13, eyebrow: 13, title: 27, subtitle: 14.5, eyebrowGap: 8, eyebrowMb: 5, titleMb: 5 },
  standard: { overlayH: 290, blurSigma: 21, top: 64, padX: 30, barW: 6, barH: 19, eyebrow: 19, title: 40, subtitle: 21, eyebrowGap: 10, eyebrowMb: 9, titleMb: 10 },
  large: { overlayH: 390, blurSigma: 24, top: 72, padX: 34, barW: 8, barH: 24, eyebrow: 24, title: 52, subtitle: 26, eyebrowGap: 12, eyebrowMb: 12, titleMb: 14 },
  xlarge: { overlayH: 460, blurSigma: 28, top: 76, padX: 36, barW: 9, barH: 28, eyebrow: 28, title: 60, subtitle: 30, eyebrowGap: 14, eyebrowMb: 14, titleMb: 16 },
};

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const key = k.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

function loadPlaywright(explicitPath) {
  const require = createRequire(import.meta.url);
  const candidates = [
    explicitPath,
    'playwright',
    'playwright-core',
    path.join(process.env.HOME || '', '.agents/skills/nano-banana-parallax/scripts/node_modules/playwright-core'),
  ].filter(Boolean);
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {}
  }
  throw new Error('Playwright not found. Install playwright-core or pass --playwright <path>.');
}

function findChrome(explicitPath) {
  const candidates = [
    explicitPath,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.config || !args.out) {
    console.error('Usage: node render_chapter_plates.mjs --config chapters.json --out plates_dir [--preset large] [--overlay-h N] [--title-size N] [--subtitle-size N] [--eyebrow-size N] [--accent #HEX]');
    process.exit(1);
  }

  const cfg = JSON.parse(fs.readFileSync(args.config, 'utf8'));
  const presetName = args.preset || cfg.preset || 'large';
  const base = PRESETS[presetName];
  if (!base) {
    throw new Error(`Unknown preset "${presetName}". Valid: ${Object.keys(PRESETS).join(', ')}`);
  }

  const W = Number(args.width || cfg.width || 720);
  const s = W / 720;
  const scaled = (v) => Math.round(v * s * 10) / 10;

  const H = Number(args['overlay-h'] || cfg.overlayH || scaled(base.overlayH));
  const top = Number(args.top || cfg.top || scaled(base.top));
  const padX = Number(cfg.padX || scaled(base.padX));
  const eyebrowSize = Number(args['eyebrow-size'] || cfg.eyebrowSize || scaled(base.eyebrow));
  const titleSize = Number(args['title-size'] || cfg.titleSize || scaled(base.title));
  const subtitleSize = Number(args['subtitle-size'] || cfg.subtitleSize || scaled(base.subtitle));
  const barW = Math.max(3, Math.round(base.barW * s));
  const barH = Math.round(base.barH * s * (eyebrowSize / scaled(base.eyebrow)));
  const eyebrowGap = scaled(base.eyebrowGap);
  const eyebrowMb = scaled(base.eyebrowMb);
  const titleMb = scaled(base.titleMb);
  const accent = args.accent || cfg.accent || '#D8FF2E';
  const chapters = cfg.chapters || [];
  if (!chapters.length) {
    throw new Error('chapters.json must contain a non-empty "chapters" array.');
  }

  fs.mkdirSync(args.out, { recursive: true });
  const { chromium } = loadPlaywright(args.playwright);
  const executablePath = findChrome(args.chrome);

  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

  // 1. Dark frosted scrim
  await page.setContent(`<!doctype html><html><head><style>
    html, body { margin: 0; padding: 0; width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
    .scrim {
      position: absolute; inset: 0;
      background: linear-gradient(
        to bottom,
        rgba(10, 11, 14, 0.88) 0%,
        rgba(10, 11, 14, 0.84) 56%,
        rgba(10, 11, 14, 0.62) 76%,
        rgba(10, 11, 14, 0.24) 90%,
        rgba(10, 11, 14, 0.0) 100%
      );
    }
  </style></head><body><div class="scrim"></div></body></html>`);
  await page.screenshot({ path: path.join(args.out, 'scrim.png'), omitBackground: true });

  // 2. Smooth vertical alpha mask for ffmpeg gblur
  await page.setContent(`<!doctype html><html><head><style>
    html, body { margin: 0; padding: 0; width: ${W}px; height: ${H}px; background: #000; overflow: hidden; }
    .mask {
      position: absolute; inset: 0;
      background: linear-gradient(
        to bottom,
        rgba(255, 255, 255, 1.0) 0%,
        rgba(255, 255, 255, 1.0) 64%,
        rgba(255, 255, 255, 0.65) 82%,
        rgba(255, 255, 255, 0.0) 100%
      );
    }
  </style></head><body><div class="mask"></div></body></html>`);
  await page.screenshot({ path: path.join(args.out, 'blur_mask.png'), omitBackground: false });

  // 3. Chapter plates
  for (const c of chapters) {
    const titleHtml = esc(c.title).replace(/\n/g, '<br>');
    await page.setContent(`<!doctype html><html><head><style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0; padding: 0; width: ${W}px; height: ${H}px;
        background: transparent; overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      .wrap { position: absolute; left: ${padX}px; right: ${padX}px; top: ${top}px; }
      .eyebrow {
        display: flex; align-items: center; gap: ${eyebrowGap}px;
        font-size: ${eyebrowSize}px; font-weight: 800; letter-spacing: 0.07em;
        color: rgba(255, 255, 255, 0.94);
        margin-bottom: ${eyebrowMb}px;
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
      }
      .bar {
        width: ${barW}px; height: ${barH}px; border-radius: ${Math.max(2, Math.round(barW / 2))}px;
        background: ${esc(accent)};
        box-shadow: 0 0 12px ${esc(accent)}99;
        flex-shrink: 0;
      }
      .title {
        font-size: ${titleSize}px; font-weight: 800; letter-spacing: -0.025em;
        line-height: 1.04; color: #FFFFFF;
        margin: 0 0 ${titleMb}px 0;
        text-shadow: 0 2px 14px rgba(0, 0, 0, 0.48);
      }
      .subtitle {
        font-size: ${subtitleSize}px; font-weight: 500; letter-spacing: -0.01em;
        line-height: 1.24; color: rgba(255, 255, 255, 0.92);
        margin: 0;
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.42);
      }
    </style></head><body>
      <div class="wrap">
        <div class="eyebrow"><span class="bar"></span><span>${esc(c.eyebrow)}</span></div>
        <div class="title">${titleHtml}</div>
        <div class="subtitle">${esc(c.subtitle || '')}</div>
      </div>
    </body></html>`);
    await page.screenshot({ path: path.join(args.out, `ch_${c.id}.png`), omitBackground: true });
  }

  await browser.close();
  console.log(`Rendered preset=${presetName} (${W}x${H}, title=${titleSize}px, subtitle=${subtitleSize}px) for ${chapters.length} chapters -> ${args.out}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
