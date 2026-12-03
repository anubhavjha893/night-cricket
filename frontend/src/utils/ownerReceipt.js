export const RECEIPT_WIDTH = 1080;
export const RECEIPT_HEIGHT = 1350;
export const OWNER_GROUND_ART = "/assets/owner-ground.svg";

const maroon = "#6f111a";
const ivory = "#fff2d8";

function rounded(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function fitFont(ctx, text, max, min, width, family = "Georgia") {
  let size = max;
  do {
    ctx.font = `bold ${size}px ${family}`;
    if (ctx.measureText(text).width <= width) return size;
    size -= 2;
  } while (size >= min);
  return min;
}

function wrapName(ctx, name, width) {
  const words = name.trim().split(/\s+/u);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > width) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  // A single long token can be split without dropping any characters.
  return lines.flatMap((part) => {
    if (ctx.measureText(part).width <= width) return [part];
    const chunks = [];
    let chunk = "";
    for (const char of Array.from(part)) {
      if (chunk && ctx.measureText(chunk + char).width > width) {
        chunks.push(chunk);
        chunk = char;
      } else chunk += char;
    }
    if (chunk) chunks.push(chunk);
    return chunks;
  });
}

function drawPaper(ctx) {
  const gradient = ctx.createLinearGradient(
    0,
    0,
    RECEIPT_WIDTH,
    RECEIPT_HEIGHT,
  );
  gradient.addColorStop(0, "#fff4de");
  gradient.addColorStop(0.5, "#f8eacd");
  gradient.addColorStop(1, "#f0dec0");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, RECEIPT_WIDTH, RECEIPT_HEIGHT);
  let seed = 29347;
  const random = () =>
    (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 16000; i++) {
    ctx.fillStyle = random() > 0.5 ? "#783d2813" : "#ffffff45";
    const x = random() * RECEIPT_WIDTH;
    const y = random() * RECEIPT_HEIGHT;
    ctx.fillRect(x, y, 1 + random() * 2, 1 + random() * 2);
  }
}

function drawBorder(ctx) {
  ctx.strokeStyle = maroon;
  ctx.lineWidth = 5;
  rounded(ctx, 13, 13, 1054, 1324, 24);
  ctx.stroke();
  ctx.lineWidth = 2;
  rounded(ctx, 23, 23, 1034, 1304, 18);
  ctx.stroke();
  ctx.lineWidth = 1;
  rounded(ctx, 31, 31, 1018, 1288, 13);
  ctx.stroke();
}

function drawLaurel(ctx, x, flip) {
  ctx.save();
  ctx.translate(x, 148);
  ctx.scale(flip, 1);
  ctx.strokeStyle = maroon;
  ctx.fillStyle = maroon;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 75);
  ctx.bezierCurveTo(-42, 22, -48, -42, -7, -92);
  ctx.stroke();
  for (let i = 0; i < 7; i++) {
    const y = 64 - i * 24;
    const x0 = -18 - Math.sin(i * 0.42) * 11;
    ctx.beginPath();
    ctx.ellipse(x0 - 13, y - 4, 18, 6, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x0 + 10, y - 13, 18, 6, 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawHeader(ctx) {
  ctx.fillStyle = maroon;
  ctx.textAlign = "center";
  fitFont(ctx, "Urmila Gupta Memorial", 51, 42, 745);
  ctx.fillText("Urmila Gupta Memorial", 540, 84);
  fitFont(ctx, "Cricket Tournament", 89, 70, 855);
  ctx.fillText("Cricket Tournament", 540, 171);
  drawLaurel(ctx, 106, 1);
  drawLaurel(ctx, 974, -1);
  ctx.strokeStyle = maroon;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(150, 208);
  ctx.lineTo(358, 208);
  ctx.moveTo(722, 208);
  ctx.lineTo(930, 208);
  ctx.stroke();
  ctx.fillStyle = maroon;
  ctx.beginPath();
  ctx.moveTo(368, 192);
  ctx.lineTo(712, 192);
  ctx.lineTo(735, 222);
  ctx.lineTo(712, 252);
  ctx.lineTo(368, 252);
  ctx.lineTo(345, 222);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ivory;
  ctx.font = "bold 49px Georgia";
  ctx.fillText("SEASON 2", 540, 236);
}

function drawPhoto(ctx, photo, name) {
  const frame = { x: 671, y: 362, w: 356, h: 528, r: 39 };
  ctx.fillStyle = maroon;
  rounded(ctx, frame.x, frame.y, frame.w, frame.h, frame.r);
  ctx.fill();
  ctx.fillStyle = ivory;
  rounded(
    ctx,
    frame.x + 6,
    frame.y + 6,
    frame.w - 12,
    frame.h - 12,
    frame.r - 5,
  );
  ctx.fill();
  ctx.save();
  rounded(
    ctx,
    frame.x + 12,
    frame.y + 12,
    frame.w - 24,
    frame.h - 24,
    frame.r - 8,
  );
  ctx.clip();
  const dx = frame.x + 12,
    dy = frame.y + 12,
    dw = frame.w - 24,
    dh = frame.h - 24;
  if (photo) {
    const scale = Math.max(dw / photo.naturalWidth, dh / photo.naturalHeight);
    const sw = dw / scale,
      sh = dh / scale;
    const sx = (photo.naturalWidth - sw) / 2;
    const sy = Math.max(0, (photo.naturalHeight - sh) * 0.24);
    ctx.drawImage(photo, sx, sy, sw, sh, dx, dy, dw, dh);
  } else {
    const fallback = ctx.createLinearGradient(dx, dy, dx + dw, dy + dh);
    fallback.addColorStop(0, "#b98270");
    fallback.addColorStop(1, maroon);
    ctx.fillStyle = fallback;
    ctx.fillRect(dx, dy, dw, dh);
    ctx.fillStyle = ivory;
    ctx.textAlign = "center";
    ctx.font = "bold 150px Georgia";
    const initials = name
      .trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => Array.from(word)[0] || "")
      .join("")
      .toUpperCase();
    ctx.fillText(initials || "?", dx + dw / 2, dy + dh / 2 + 53, dw - 30);
  }
  ctx.restore();
}

function drawMiddle(ctx, ground, photo, name, teamName) {
  ctx.fillStyle = maroon;
  rounded(ctx, 55, 274, 970, 65, 22);
  ctx.fill();
  ctx.fillStyle = ivory;
  ctx.textAlign = "center";
  fitFont(ctx, "TEAM OWNER REGISTRATION", 46, 32, 920);
  ctx.fillText("TEAM OWNER REGISTRATION", 540, 321);
  ctx.fillStyle = maroon;
  rounded(ctx, 57, 366, 596, 327, 54);
  ctx.fill();
  ctx.strokeStyle = ivory;
  ctx.lineWidth = 3;
  rounded(ctx, 65, 374, 580, 311, 47);
  ctx.stroke();
  // Crown, team name and abbreviation are drawn separately from the applicant photo.
  ctx.fillStyle = ivory;
  ctx.beginPath();
  ctx.moveTo(312, 405);
  ctx.lineTo(326, 445);
  ctx.lineTo(385, 445);
  ctx.lineTo(398, 405);
  ctx.lineTo(375, 425);
  ctx.lineTo(355, 391);
  ctx.lineTo(335, 425);
  ctx.closePath();
  ctx.fill();
  const title = (teamName || "Team owner").trim().toUpperCase();
  let size = 72;
  let lines;
  do {
    ctx.font = `bold ${size}px Georgia`;
    lines = wrapName(ctx, title, 540);
    if (lines.length * (size + 5) <= 150) break;
    size -= 2;
  } while (size > 18);
  ctx.textAlign = "center";
  const start = 530 - ((lines.length - 1) * (size + 5)) / 2 + size * 0.34;
  lines.forEach((line, index) =>
    ctx.fillText(line, 355, start + index * (size + 5)),
  );
  ctx.fillStyle = ivory;
  ctx.beginPath();
  ctx.moveTo(239, 623);
  ctx.lineTo(471, 623);
  ctx.lineTo(453, 647);
  ctx.lineTo(471, 671);
  ctx.lineTo(239, 671);
  ctx.lineTo(257, 647);
  ctx.closePath();
  ctx.fill();
  const initials = (teamName || "Team owner")
    .trim()
    .split(/\s+/u)
    .map((word) => Array.from(word)[0])
    .slice(0, 6)
    .join("")
    .toUpperCase();
  ctx.fillStyle = maroon;
  fitFont(ctx, initials, 43, 24, 196);
  ctx.fillText(initials, 355, 661);
  ctx.drawImage(ground, 50, 708, 600, 187);
  drawPhoto(ctx, photo, name);
}

function drawApplicant(ctx, name) {
  ctx.strokeStyle = maroon;
  ctx.lineWidth = 3;
  rounded(ctx, 50, 914, 980, 147, 19);
  ctx.stroke();
  ctx.fillStyle = maroon;
  ctx.beginPath();
  ctx.moveTo(55, 920);
  ctx.lineTo(359, 920);
  ctx.lineTo(383, 987);
  ctx.lineTo(359, 1055);
  ctx.lineTo(55, 1055);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ivory;
  ctx.font = "bold 53px Georgia";
  ctx.textAlign = "center";
  ctx.fillText("OWNER NAME", 207, 1007, 290);
  ctx.fillStyle = maroon;
  ctx.textAlign = "left";
  let size = 65,
    lines = [];
  while (size >= 26) {
    ctx.font = `bold ${size}px Georgia`;
    lines = wrapName(ctx, name, 605);
    if (lines.length * (size + 5) <= 130) break;
    size -= 2;
  }
  const height = size + 5;
  const firstBaseline = 987 - ((lines.length - 1) * height) / 2 + size * 0.34;
  lines.forEach((line, index) =>
    ctx.fillText(line, 408, firstBaseline + index * height),
  );
}

function drawFooter(ctx) {
  ctx.strokeStyle = maroon;
  ctx.fillStyle = maroon;
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 11]);
  ctx.beginPath();
  ctx.moveTo(52, 1092);
  ctx.lineTo(1028, 1092);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 6;
  rounded(ctx, 71, 1131, 79, 79, 13);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(89, 1168);
  ctx.lineTo(109, 1188);
  ctx.lineTo(157, 1133);
  ctx.stroke();
  ctx.textAlign = "left";
  fitFont(ctx, "Registration submitted", 67, 52, 854);
  ctx.fillText("Registration submitted", 173, 1191);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(53, 1231);
  ctx.lineTo(1027, 1231);
  ctx.stroke();
  ctx.fillStyle = maroon;
  ctx.beginPath();
  ctx.moveTo(56, 1242);
  ctx.lineTo(259, 1242);
  ctx.lineTo(280, 1275);
  ctx.lineTo(259, 1308);
  ctx.lineTo(56, 1308);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ivory;
  ctx.textAlign = "center";
  ctx.font = "bold 43px Georgia";
  ctx.fillText("Venue", 157, 1294);
  ctx.fillStyle = maroon;
  ctx.textAlign = "left";
  fitFont(ctx, "Tenughat Golden Jubilee Ground", 42, 30, 730);
  ctx.fillText("Tenughat Golden Jubilee Ground", 301, 1294);
}

export function drawOwnerReceipt(canvas, { name, teamName, photo, ground }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Receipt preview is unavailable in this browser.");
  canvas.width = RECEIPT_WIDTH;
  canvas.height = RECEIPT_HEIGHT;
  drawPaper(ctx);
  drawBorder(ctx);
  drawHeader(ctx);
  drawMiddle(ctx, ground, photo, name, teamName);
  drawApplicant(ctx, name);
  drawFooter(ctx);
}

export async function loadOwnerReceiptFonts() {
  if (!document.fonts) return;
  await document.fonts.load("bold 89px Georgia", "Cricket Tournament");
  await document.fonts.ready;
}
