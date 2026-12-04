function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function clamp8(v) {
  return clamp(Math.round(v), 0, 255);
}

function smoothstep01(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

function computeRecoveredAlpha01(pixel, target) {
  let a = 0;

  for (let i = 0; i < 3; i++) {
    const pv = pixel[i];
    const tv = target[i];
    let need = 0;

    if (pv > tv && tv < 255) {
      need = (pv - tv) / (255 - tv);
    } else if (pv < tv && tv > 0) {
      need = (tv - pv) / tv;
    }

    if (need > a) a = need;
  }

  return clamp(a, 0, 1);
}

function getToleranceMatch(pixel, targetRGB, tolerancePct) {
  const tol = clamp(Number(tolerancePct || 0), 0, 100);
  if (tol <= 0) return 0;

  const dist = Math.max(
    Math.abs(pixel[0] - targetRGB.r),
    Math.abs(pixel[1] - targetRGB.g),
    Math.abs(pixel[2] - targetRGB.b)
  );

  const radius = (tol / 100) * 255;
  if (radius <= 0 || dist >= radius) return 0;

  return smoothstep01(1 - (dist / radius));
}

function unmixFromTargetRGB(r, g, b, srcAlpha, targetRGB, options) {
  if (srcAlpha <= 0) {
    return { changed: false, rgb: [0, 0, 0], alpha: 0 };
  }

  const original = [r, g, b];
  const match = getToleranceMatch(original, targetRGB, options.tolerancePct);
  const effective = match > 0
    ? [
        r + (targetRGB.r - r) * match,
        g + (targetRGB.g - g) * match,
        b + (targetRGB.b - b) * match
      ]
    : original;

  const target = [targetRGB.r, targetRGB.g, targetRGB.b];
  const recoveredAlpha01 = computeRecoveredAlpha01(effective, target);

  if (recoveredAlpha01 <= 0) {
    return { changed: true, rgb: [0, 0, 0], alpha: 0 };
  }

  const nr = clamp8((effective[0] - target[0] * (1 - recoveredAlpha01)) / recoveredAlpha01);
  const ng = clamp8((effective[1] - target[1] * (1 - recoveredAlpha01)) / recoveredAlpha01);
  const nb = clamp8((effective[2] - target[2] * (1 - recoveredAlpha01)) / recoveredAlpha01);
  const na = clamp8(srcAlpha * recoveredAlpha01);

  if (na === 0) {
    return { changed: true, rgb: [0, 0, 0], alpha: 0 };
  }

  const changed = match > 0 || nr !== r || ng !== g || nb !== b || na !== srcAlpha;
  return { changed, rgb: [nr, ng, nb], alpha: na };
}

// Works in the same 8-bit RGB space as the recovered pixel. Alpha never enters this transform.
function shadowColorRGB(r, g, b, shadowColorPct) {
  const colorWeight = clamp(shadowColorPct, 0, 100) / 100;
  if (colorWeight === 1) return [r, g, b];

  const gray = (2126 * r + 7152 * g + 722 * b) / 10000;
  return [
    clamp8(gray + (r - gray) * colorWeight),
    clamp8(gray + (g - gray) * colorWeight),
    clamp8(gray + (b - gray) * colorWeight)
  ];
}

module.exports = { unmixFromTargetRGB, shadowColorRGB };
