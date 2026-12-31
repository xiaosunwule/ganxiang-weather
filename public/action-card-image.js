/* 在浏览器本地把行动卡画成 PNG；不依赖第三方库，不上传用户内容。 */

const W = 1080;
const PAD = 64;
const CONTENT_W = W - PAD * 2;
const COLORS = {
  bg: '#EAF0F6',
  headerA: '#21578F',
  headerB: '#173E6B',
  paper: '#F7F9FC',
  ink: '#10151C',
  muted: '#4F5B69',
  accentOrange: '#CC4520',
  gold: '#FFD9C7',
  goldInk: '#92570C',
  line: '#D5DEE8',
  doBg: '#E2F2E9',
  doInk: '#185335',
  dontBg: '#AD3716',
  dontInk: '#FFFFFF',
  rememberBg: '#FFF2D9',
};
const FONT_BODY = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';
const FONT_DISPLAY = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif';

function font(weight, size, family = 'body') {
  return `${weight} ${size}px ${family === 'display' ? FONT_DISPLAY : FONT_BODY}`;
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth) {
  const chars = Array.from(String(text ?? '').replace(/\s+/g, ' ').trim());
  if (!chars.length) return [''];
  const closingPunctuation = '，。；：！？、）》」』】〕〉…—．,.!?;:%)]';
  const openingPunctuation = '（《「『【〔〈“‘';
  const lines = [];
  let line = '';
  for (const char of chars) {
    const next = line + char;
    if (line && ctx.measureText(next).width > maxWidth) {
      // 避免中文标点落在下一行开头，也避免开引号落在行尾。
      if (closingPunctuation.includes(char)) {
        lines.push(next);
        line = '';
      } else if (openingPunctuation.includes(line.slice(-1))) {
        const carry = line.slice(-1);
        lines.push(line.slice(0, -1));
        line = carry + char;
      } else {
        lines.push(line);
        line = char;
      }
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function measureLayout(ctx, card) {
  const headlineFont = font(700, 56, 'display');
  ctx.font = headlineFont;
  const headlineLines = wrapLines(ctx, card.headline, CONTENT_W);
  const headerHeight = 246 + headlineLines.length * 76 + 58;
  const boxes = [];
  let y = headerHeight + 54;
  const specs = [
    { key: 'actions', title: '现在就这样做', items: card.actions, bg: COLORS.doBg, ink: COLORS.doInk, mark: 'check' },
    { key: 'avoids', title: '这些事别做', items: card.avoids, bg: COLORS.dontBg, ink: COLORS.dontInk, bodyInk: COLORS.dontInk, border: '#84231e', emphasis: true, mark: 'ban' },
  ];
  for (const spec of specs) {
    if (!spec.items.length) continue;
    ctx.font = font(500, 31, 'body');
    const itemLayouts = spec.items.map((item) => wrapLines(ctx, item, CONTENT_W - 34 - 34 - 56));
    const height = 34 + 50 + 20 + itemLayouts.reduce((sum, lines) => sum + lines.length * 48, 0) + (itemLayouts.length - 1) * 18 + 36;
    boxes.push({ ...spec, y, height, itemLayouts });
    y += height + 26;
  }
  ctx.font = font(700, 38, 'display');
  const rememberLines = wrapLines(ctx, card.familyLine, CONTENT_W - 76);
  const rememberHeight = 30 + 40 + 12 + rememberLines.length * 55 + 34;
  const remember = { y, height: rememberHeight, lines: rememberLines };
  y += rememberHeight + 34;
  ctx.font = font(500, 25, 'body');
  const sourceLines = wrapLines(ctx, card.sourceLine, CONTENT_W);
  y += sourceLines.length * 38 + 14;
  ctx.font = font(600, 25, 'body');
  const boundaryLines = wrapLines(ctx, card.boundary, CONTENT_W);
  y += 48 + boundaryLines.length * 34 + 14;
  ctx.font = font(500, 24, 'body');
  const disclaimerLines = wrapLines(ctx, card.disclaimer, CONTENT_W);
  y += disclaimerLines.length * 36 + 34;
  const footerHeight = 84;
  const height = y + footerHeight;
  return { headlineLines, headerHeight, boxes, remember, sourceLines, boundaryLines, disclaimerLines, height, footerHeight };
}

function drawPaperGrain(ctx, height) {
  ctx.save();
  ctx.globalAlpha = 0.035;
  ctx.strokeStyle = '#6B7F95';
  ctx.lineWidth = 1;
  for (let y = 0; y < height; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBox(ctx, box) {
  roundRect(ctx, PAD, box.y, CONTENT_W, box.height, 28);
  ctx.fillStyle = box.bg;
  ctx.fill();
  ctx.save();
  ctx.strokeStyle = box.border || box.ink;
  ctx.globalAlpha = box.emphasis ? 0.9 : 0.18;
  ctx.lineWidth = box.emphasis ? 3 : 2;
  ctx.stroke();
  ctx.restore();

  // Heading icon
  const iconX = PAD + 34 + 22;
  const iconY = box.y + 34 + 24;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (box.mark === 'check') {
    ctx.beginPath();
    ctx.arc(iconX, iconY, 21, 0, Math.PI * 2);
    ctx.fillStyle = box.ink;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(iconX - 9, iconY + 1);
    ctx.lineTo(iconX - 2, iconY + 8);
    ctx.lineTo(iconX + 10, iconY - 7);
    ctx.stroke();
  } else {
    // 别做事项使用高对比度的标准禁止符号：加粗圆圈加斜杠，深红底米白符号。
    ctx.strokeStyle = box.ink;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(iconX, iconY, 17, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(iconX + 12, iconY - 12);
    ctx.lineTo(iconX - 12, iconY + 12);
    ctx.stroke();
  }
  ctx.restore();

  ctx.font = font(700, 34, 'body');
  ctx.fillStyle = box.ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(box.title, PAD + 34 + 56, iconY);

  let itemTop = box.y + 34 + 50 + 20;
  const textX = PAD + 34 + 56;
  const maxWidth = CONTENT_W - 34 - 34 - 56;
  box.items.forEach((item, index) => {
    const lines = box.itemLayouts[index];
    const markerX = PAD + 34 + 22;
    const markerY = itemTop + 24;
    ctx.beginPath();
    ctx.arc(markerX, markerY, 18, 0, Math.PI * 2);
    ctx.fillStyle = box.ink;
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.font = font(700, 24, 'body');
    ctx.fillStyle = box.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), markerX, markerY + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = font(500, 31, 'body');
    ctx.fillStyle = box.bodyInk || COLORS.ink;
    lines.forEach((line, lineIndex) => {
      ctx.fillText(line, textX, itemTop + lineIndex * 48 + 1);
    });
    itemTop += lines.length * 48 + 18;
  });
}

function drawCard(ctx, card, layout) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, layout.height);
  // 柔光底：暖桃与冷蓝两团光斑，与网页的玻璃主题一致。
  const warm = ctx.createRadialGradient(0, layout.headerHeight + 190, 0, 0, layout.headerHeight + 190, 820);
  warm.addColorStop(0, 'rgba(255, 217, 199, 0.78)');
  warm.addColorStop(0.55, 'rgba(255, 217, 199, 0.24)');
  warm.addColorStop(1, 'rgba(255, 217, 199, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, layout.headerHeight, W, layout.height - layout.headerHeight);
  const cool = ctx.createRadialGradient(W, layout.height * 0.74, 0, W, layout.height * 0.74, 860);
  cool.addColorStop(0, 'rgba(201, 226, 255, 0.88)');
  cool.addColorStop(0.58, 'rgba(201, 226, 255, 0.32)');
  cool.addColorStop(1, 'rgba(201, 226, 255, 0)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, layout.headerHeight, W, layout.height - layout.headerHeight);
  drawPaperGrain(ctx, layout.height);

  // Header band
  const gradient = ctx.createLinearGradient(0, 0, W, layout.headerHeight);
  gradient.addColorStop(0, COLORS.headerA);
  gradient.addColorStop(1, COLORS.headerB);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, layout.headerHeight);
  ctx.save();
  ctx.globalAlpha = 0.075;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(W - 80, 30, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(140, layout.headerHeight + 40, 160, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = COLORS.accentOrange;
  ctx.fillRect(0, layout.headerHeight - 5, W, 5);

  // Brand
  roundRect(ctx, PAD, 58, 64, 64, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.font = font(700, 38, 'display');
  ctx.fillStyle = COLORS.headerA;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('赣', PAD + 32, 91);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(700, 33, 'body');
  ctx.fillText('赣象卫士', PAD + 84, 91);
  ctx.fillStyle = 'rgba(255,255,255,0.74)';
  ctx.font = font(500, 22, 'body');
  ctx.fillText('GANXIANG WEATHER · 预警行动卡', PAD + 84, 124);

  // Role chip
  ctx.font = font(700, 28, 'body');
  const roleWidth = ctx.measureText(card.versionLabel).width + 46;
  roundRect(ctx, W - PAD - roleWidth, 56, roleWidth, 54, 27);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.fillStyle = COLORS.headerA;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(card.versionLabel, W - PAD - roleWidth / 2, 84);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Kicker / signal / city / headline
  ctx.fillStyle = '#FFD9C7';
  ctx.font = font(600, 27, 'body');
  ctx.fillText(card.kicker, PAD, 171);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(700, 36, 'body');
  ctx.fillText(card.signalLabel, PAD, 222);
  ctx.font = font(500, 27, 'body');
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillText(card.cityLabel, W - PAD, 221);
  ctx.textAlign = 'left';
  ctx.font = font(700, 56, 'display');
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'top';
  layout.headlineLines.forEach((line, index) => {
    ctx.fillText(line, PAD, 254 + index * 76);
  });

  layout.boxes.forEach((box) => drawBox(ctx, box));

  // Remember line
  const remember = layout.remember;
  roundRect(ctx, PAD, remember.y, CONTENT_W, remember.height, 26);
  ctx.fillStyle = COLORS.rememberBg;
  ctx.fill();
  ctx.fillStyle = COLORS.accentOrange;
  roundRect(ctx, PAD, remember.y, 10, remember.height, 5);
  ctx.fill();
  ctx.font = font(700, 27, 'body');
  ctx.fillStyle = COLORS.goldInk;
  ctx.textBaseline = 'top';
  ctx.fillText('一句话记牢', PAD + 38, remember.y + 30);
  ctx.font = font(700, 38, 'display');
  ctx.fillStyle = COLORS.ink;
  remember.lines.forEach((line, index) => {
    ctx.fillText(line, PAD + 38, remember.y + 82 + index * 55);
  });

  // Source + disclosures
  let y = remember.y + remember.height + 34;
  ctx.font = font(500, 25, 'body');
  ctx.fillStyle = COLORS.muted;
  layout.sourceLines.forEach((line, index) => {
    ctx.fillText(line, PAD, y + index * 38);
  });
  y += layout.sourceLines.length * 38 + 14;
  ctx.font = font(600, 25, 'body');
  ctx.fillStyle = COLORS.muted;
  ctx.fillText(`${card.modeLabel}  ·  生成时间：${card.generatedAt}`, PAD, y);
  y += 48;
  ctx.fillStyle = COLORS.goldInk;
  ctx.font = font(600, 25, 'body');
  layout.boundaryLines.forEach((line, index) => {
    ctx.fillText(line, PAD, y + index * 34);
  });
  y += layout.boundaryLines.length * 34 + 14;
  ctx.fillStyle = '#52667A';
  ctx.font = font(500, 24, 'body');
  layout.disclaimerLines.forEach((line, index) => {
    ctx.fillText(line, PAD, y + index * 36);
  });

  // Footer bar
  const footerY = layout.height - layout.footerHeight;
  ctx.fillStyle = COLORS.headerB;
  ctx.fillRect(0, footerY, W, layout.footerHeight);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(700, 26, 'body');
  ctx.textBaseline = 'middle';
  ctx.fillText('赣象卫士 · 看懂预警，知道怎么避险', PAD, footerY + layout.footerHeight / 2);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = font(500, 23, 'body');
  ctx.fillText('科普行动卡 · 不是官方通知', W - PAD, footerY + layout.footerHeight / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

export function drawActionCardToCanvas(canvas, card) {
  const scratch = document.createElement('canvas').getContext('2d');
  const layout = measureLayout(scratch, card);
  canvas.width = W;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  drawCard(ctx, card, layout);
  return { width: W, height: layout.height };
}

export async function actionCardBlob(card) {
  const canvas = document.createElement('canvas');
  drawActionCardToCanvas(canvas, card);
  return await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败'))), 'image/png');
  });
}

export function actionCardFilename(card) {
  const date = String(card.generatedAt || '').slice(0, 10) || 'card';
  return `赣象卫士-行动卡-${card.versionLabel}-${date}.png`;
}
