/**
 * Pure statistics helpers for Uplift Lab.
 * No React, no DOM: everything here can be unit-tested with `npm test`.
 */

export const CONFIDENCE_LEVELS = [80, 85, 90, 95, 99];

// Z-scores used for planning (test duration). Kept as lookup tables so the
// results stay identical to the team's Excel-based formula.
export const Z_SCORES = {
  one_tailed: { 80: 0.84, 85: 1.04, 90: 1.28, 95: 1.645, 99: 2.33 },
  two_tailed: { 80: 1.28, 85: 1.44, 90: 1.645, 95: 1.96, 99: 2.58 },
};

// Power is always one-sided (Z-beta). 95% power was 1.64 before; 1.645 is the
// correct value and matches the alpha table above.
export const POWER_Z_SCORES = { 80: 0.84, 85: 1.04, 90: 1.28, 95: 1.645, 99: 2.33 };

// Sample-ratio-mismatch alarm threshold.
export const SRM_ALPHA = 0.01;

const EPS = 1e-9;
// Math.ceil that ignores floating-point noise (14.000000000000002 -> 14, not 15).
const ceilSafe = (x) => Math.ceil(x - EPS);

/* ------------------------------------------------------------------ */
/* Input parsing                                                        */
/* ------------------------------------------------------------------ */

/** "350" -> 350, anything else (empty, "1.5", "1e3", "abc") -> NaN */
export function parseWholeNumber(value) {
  const s = String(value ?? '').trim();
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

/** "12.5" -> 12.5, empty or non-numeric -> NaN */
export function parseDecimal(value) {
  const s = String(value ?? '').trim();
  if (s === '') return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/* ------------------------------------------------------------------ */
/* Normal distribution                                                  */
/* ------------------------------------------------------------------ */

/** Standard normal CDF (Abramowitz & Stegun 26.2.17, abs. error < 7.5e-8). */
export function normalCDF(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  let prob =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  if (x > 0) prob = 1 - prob;
  return prob;
}

/** Inverse standard normal CDF (Acklam's algorithm, rel. error < 1.2e-9). */
export function inverseNormalCDF(p) {
  if (!(p > 0 && p < 1)) throw new RangeError('p must be strictly between 0 and 1');

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return (
    -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/* ------------------------------------------------------------------ */
/* Chi-square (used by the sample ratio mismatch check)                 */
/* ------------------------------------------------------------------ */

function lnGamma(z) {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  const g = 7;
  const c = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531,
    -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6,
    1.5056327351493116e-7,
  ];
  const zz = z - 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i += 1) x += c[i] / (zz + i);
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Regularised upper incomplete gamma function Q(a, x). */
function gammaQ(a, x) {
  if (x <= 0) return 1;
  const front = Math.exp(-x + a * Math.log(x) - lnGamma(a));

  if (x < a + 1) {
    // Series expansion for P(a, x); Q = 1 - P
    let term = 1 / a;
    let sum = term;
    let n = a;
    for (let i = 0; i < 1000; i += 1) {
      n += 1;
      term *= x / n;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return Math.max(0, 1 - sum * front);
  }

  // Continued fraction (modified Lentz) for Q(a, x)
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 1000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.min(1, front * h);
}

export function chiSquarePValue(chiSquare, df) {
  return gammaQ(df / 2, chiSquare / 2);
}

/**
 * Sample ratio mismatch check: are the visitor counts consistent with an even split?
 * Returns null when it cannot be computed.
 */
export function sampleRatioCheck(visitorCounts) {
  if (
    !Array.isArray(visitorCounts) ||
    visitorCounts.length < 2 ||
    visitorCounts.some((v) => !Number.isFinite(v) || v < 0)
  ) {
    return null;
  }
  const total = visitorCounts.reduce((s, v) => s + v, 0);
  if (total <= 0) return null;

  const expected = total / visitorCounts.length;
  const chiSquare = visitorCounts.reduce((s, o) => s + (o - expected) ** 2 / expected, 0);
  const df = visitorCounts.length - 1;
  const pValue = chiSquarePValue(chiSquare, df);
  return { chiSquare, df, pValue, hasMismatch: pValue < SRM_ALPHA };
}

/* ------------------------------------------------------------------ */
/* Test duration                                                        */
/* ------------------------------------------------------------------ */

/**
 * Days = Variants x 2(Za+Zb)^2 x (sqrt(CR(1-CR)) / (CR x Uplift))^2 / DailyVisitors
 * `conversionRate` and `expectedUplift` are percentages (15 = 15%).
 */
function durationParts({
  numVariants,
  conversionRate,
  expectedUplift,
  dailyVisitors,
  confidenceLevel,
  power,
  testType,
}) {
  const zAlpha = Z_SCORES[testType][confidenceLevel];
  const zBeta = POWER_Z_SCORES[power];
  const confidenceConstant = 2 * (zAlpha + zBeta) ** 2;
  const cr = conversionRate / 100;
  const uplift = expectedUplift / 100;
  const totalSample = numVariants * confidenceConstant * (Math.sqrt(cr * (1 - cr)) / (cr * uplift)) ** 2;
  return { zAlpha, zBeta, confidenceConstant, totalSample, days: totalSample / dailyVisitors, cr };
}

export function calculateTestDuration(params) {
  const { zAlpha, zBeta, confidenceConstant, totalSample, days } = durationParts(params);
  const { numVariants, conversionRate } = params;

  const samplesNeeded = ceilSafe(totalSample);
  const samplesPerVariant = ceilSafe(samplesNeeded / numVariants);

  // Duration vs uplift chart. Skip uplift levels that would push the variant
  // past 100% conversion: they are impossible and would plot nonsense.
  const chartData = [5, 8, 10, 12.5, 15, 20, 25]
    .filter((u) => conversionRate * (1 + u / 100) < 100)
    .map((u) => ({
      uplift: `${u}%`,
      days: ceilSafe(durationParts({ ...params, expectedUplift: u }).days),
    }));

  const duration = ceilSafe(days);
  return {
    confidenceConstant,
    zAlpha,
    zBeta,
    duration,
    fullWeeks: Math.max(1, ceilSafe(days / 7)),
    samplesNeeded,
    samplesPerVariant,
    chartData,
  };
}

/** Duration at every supported confidence level (for the second chart). */
export function durationByConfidence(params) {
  return CONFIDENCE_LEVELS.map((level) => ({
    confidenceLevel: `${level}%`,
    duration: ceilSafe(durationParts({ ...params, confidenceLevel: level }).days),
  }));
}

export function validateDurationInputs({ dailyVisitors, conversionRate, expectedUplift, numVariants }) {
  const errors = [];
  if (!Number.isFinite(dailyVisitors) || dailyVisitors < 1) {
    errors.push('Daily visitors must be a number of at least 1.');
  }
  const crOk = Number.isFinite(conversionRate) && conversionRate > 0 && conversionRate < 100;
  if (!crOk) {
    errors.push('Baseline conversion rate must be greater than 0% and less than 100%.');
  }
  if (!Number.isFinite(expectedUplift) || expectedUplift <= 0) {
    errors.push('Minimum detectable effect must be greater than 0%.');
  } else if (crOk && conversionRate * (1 + expectedUplift / 100) >= 100) {
    errors.push(
      `A ${expectedUplift}% uplift on a ${conversionRate}% baseline would exceed 100% conversion. Lower the expected uplift.`
    );
  }
  if (!Number.isInteger(numVariants) || numVariants < 2 || numVariants > 5) {
    errors.push('Number of variants (including control) must be between 2 and 5.');
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* Significance                                                         */
/* ------------------------------------------------------------------ */

/**
 * Pooled two-proportion z-test of variant B against control A.
 *
 * - The z-statistic is SIGNED. A variant that is worse than control can never
 *   be reported as a significant improvement.
 * - one_tailed: tests "B is better than A".
 *   two_tailed: tests "B differs from A" (winner or loser).
 * - `comparisons` > 1 applies a Bonferroni correction (adjusted p = p x comparisons).
 * - `confidence` = (1 - adjusted p) x 100. It is NOT the probability that B is best.
 * - Significance uses the caller's `confidenceLevel` (default 95).
 */
export function calculateSignificance({
  convA,
  nA,
  convB,
  nB,
  testType = 'one_tailed',
  confidenceLevel = 95,
  comparisons = 1,
}) {
  const pA = convA / nA;
  const pB = convB / nB;
  const pPool = (convA + convB) / (nA + nB);

  const se = Math.sqrt(pPool * (1 - pPool) * (1 / nA + 1 / nB));
  // se === 0 when both groups are at 0% or 100%: no evidence either way.
  const z = se === 0 ? 0 : (pB - pA) / se;

  const pValue = testType === 'one_tailed' ? normalCDF(-z) : 2 * normalCDF(-Math.abs(z));
  const adjustedPValue = Math.min(1, pValue * comparisons);
  const confidence = (1 - adjustedPValue) * 100;

  const alpha = (100 - confidenceLevel) / 100;
  const meetsThreshold = adjustedPValue <= alpha;
  const isWinner = meetsThreshold && z > 0;
  const isLoser = meetsThreshold && z < 0 && testType === 'two_tailed';

  // Confidence interval for the absolute difference (pB - pA), two-sided,
  // at the same (Bonferroni-adjusted) level, in percentage points.
  const seDiff = Math.sqrt((pA * (1 - pA)) / nA + (pB * (1 - pB)) / nB);
  const alphaCI = alpha / comparisons;
  const zCI = inverseNormalCDF(1 - alphaCI / 2);
  const diff = (pB - pA) * 100;
  const ci = { lower: diff - zCI * seDiff * 100, upper: diff + zCI * seDiff * 100 };

  return {
    controlRate: pA * 100,
    variantRate: pB * 100,
    uplift: pA === 0 ? null : ((pB - pA) / pA) * 100, // relative %, null if control is 0%
    difference: diff, // absolute, percentage points
    z,
    pValue,
    adjustedPValue,
    confidence,
    isSignificant: isWinner || isLoser,
    isWinner,
    isLoser,
    ci,
  };
}

/**
 * Smallest number of variant conversions (at the variant's current visitor
 * count) that would be a significant improvement under the given settings.
 * Returns null if even 100% conversion would not be enough.
 */
export function requiredConversions({
  convA,
  nA,
  nB,
  confidenceLevel,
  testType,
  comparisons = 1,
}) {
  const meets = (c) =>
    calculateSignificance({ convA, nA, convB: c, nB, testType, confidenceLevel, comparisons }).isWinner;

  if (!meets(nB)) return null;

  // The z-statistic increases with convB, so binary search is safe.
  let lo = 0;
  let hi = nB;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (meets(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Chance of at least one false positive across `comparisons` uncorrected tests. */
export function familyWiseErrorRate(confidenceLevel, comparisons) {
  const alpha = (100 - confidenceLevel) / 100;
  return 1 - (1 - alpha) ** comparisons;
}

/**
 * groups: [{ label, visitors, conversions }] with already-parsed numbers.
 * Returns a list of human-readable problems (empty when the data is valid).
 */
export function validateTestData(groups) {
  const errors = [];
  groups.forEach(({ label, visitors, conversions }) => {
    if (!Number.isInteger(visitors) || visitors < 1) {
      errors.push(`${label}: visitors must be a whole number of at least 1.`);
    }
    if (!Number.isInteger(conversions) || conversions < 0) {
      errors.push(`${label}: conversions must be a whole number of 0 or more.`);
    } else if (Number.isInteger(visitors) && conversions > visitors) {
      errors.push(`${label}: conversions cannot be higher than visitors.`);
    }
  });
  return errors;
}
