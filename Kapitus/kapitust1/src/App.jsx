import { useState } from 'react';
import { LineChart, XAxis, YAxis, CartesianGrid, Line, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import {
  CONFIDENCE_LEVELS,
  calculateTestDuration,
  durationByConfidence,
  validateDurationInputs,
  calculateSignificance,
  requiredConversions,
  sampleRatioCheck,
  validateTestData,
  familyWiseErrorRate,
  parseWholeNumber,
  parseDecimal,
} from './stats';

const MIN_VARIANTS = 2;
const MAX_VARIANTS = 5;
const DEFAULT_VARIANT = { visitors: '1000', conversions: '150' };

const formatSigned = (n) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}`;

function ErrorList({ title, errors }) {
  if (!errors.length) return null;
  return (
    <div
      role="alert"
      className="mt-8 mx-auto max-w-2xl bg-red-50 border border-red-200 text-red-700 rounded-lg p-4 text-sm"
    >
      <p className="font-semibold mb-1">{title}</p>
      <ul className="list-disc ml-6 space-y-1">
        {errors.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </div>
  );
}

export default function ABTestAnalyzer() {
  // Input state - Test parameters.
  // Text fields are kept as strings so people can clear and retype them freely;
  // they are parsed and validated when a calculation is requested.
  const [numVariants, setNumVariants] = useState(2);
  const [conversionRate, setConversionRate] = useState('15');
  const [expectedUplift, setExpectedUplift] = useState('10');
  const [dailyVisitors, setDailyVisitors] = useState('350');
  const [confidenceLevel, setConfidenceLevel] = useState(80);
  const [power, setPower] = useState(80);
  const [testType, setTestType] = useState('one_tailed');
  const [confidenceVsDurationData, setConfidenceVsDurationData] = useState([]);
  const [durationErrors, setDurationErrors] = useState([]);

  // Input state - Actual test data
  const [significanceLevel, setSignificanceLevel] = useState(95);
  const [useBonferroni, setUseBonferroni] = useState(false);
  const [controlData, setControlData] = useState({ visitors: '1000', conversions: '150' });
  const [variantData, setVariantData] = useState([
    { visitors: '1000', conversions: '180' },
    { visitors: '1000', conversions: '165' },
    { visitors: '1000', conversions: '155' },
  ]);
  const [analysisErrors, setAnalysisErrors] = useState([]);

  // Results state
  const [durationResults, setDurationResults] = useState(null);
  const [analysisResults, setAnalysisResults] = useState(null);
  const [showDurationSection, setShowDurationSection] = useState(true);
  const [showAnalysisSection, setShowAnalysisSection] = useState(false);

  const comparisonCount = numVariants - 1;

  // Handle the form submission for test duration
  const handleCalculateDuration = () => {
    const params = {
      numVariants,
      conversionRate: parseDecimal(conversionRate),
      expectedUplift: parseDecimal(expectedUplift),
      dailyVisitors: parseDecimal(dailyVisitors),
      confidenceLevel,
      power,
      testType,
    };

    const errors = validateDurationInputs(params);
    setDurationErrors(errors);
    if (errors.length > 0) {
      setDurationResults(null);
      setConfidenceVsDurationData([]);
      return;
    }

    setDurationResults({
      ...calculateTestDuration(params),
      // Remember the settings these numbers were calculated with, so the
      // "Statistical Parameters" panel never disagrees with the results.
      settings: { testType, confidenceLevel, power },
    });
    setConfidenceVsDurationData(durationByConfidence(params));
  };

  // Handle the form submission for test analysis
  const handleAnalyzeResults = () => {
    const groups = [
      {
        label: 'Control (A)',
        visitors: parseWholeNumber(controlData.visitors),
        conversions: parseWholeNumber(controlData.conversions),
      },
      ...Array.from({ length: comparisonCount }, (_, i) => ({
        label: `Variant ${String.fromCharCode(66 + i)}`,
        visitors: parseWholeNumber(variantData[i]?.visitors),
        conversions: parseWholeNumber(variantData[i]?.conversions),
      })),
    ];

    const errors = validateTestData(groups);
    setAnalysisErrors(errors);
    if (errors.length > 0) {
      setAnalysisResults(null);
      return;
    }

    const [control, ...variants] = groups;
    const correction = useBonferroni ? variants.length : 1;

    const results = variants.map((group, i) => {
      const stats = calculateSignificance({
        convA: control.conversions,
        nA: control.visitors,
        convB: group.conversions,
        nB: group.visitors,
        testType,
        confidenceLevel: significanceLevel,
        comparisons: correction,
      });

      // Conversions the variant would need (at its current visitor count)
      // for each confidence level, under the same test settings.
      const requiredConversionsTable = CONFIDENCE_LEVELS.map((level) => ({
        level,
        conversions: requiredConversions({
          convA: control.conversions,
          nA: control.visitors,
          nB: group.visitors,
          confidenceLevel: level,
          testType,
          comparisons: correction,
        }),
        current: group.conversions,
      }));

      const requiredForTarget = requiredConversionsTable.find((r) => r.level === significanceLevel)?.conversions;

      return {
        variant: String.fromCharCode(66 + i), // B, C, D...
        visitors: group.visitors,
        conversions: group.conversions,
        conversionRate: stats.variantRate,
        uplift: stats.uplift,
        confidence: stats.confidence,
        pValue: stats.pValue,
        adjustedPValue: stats.adjustedPValue,
        isSignificant: stats.isSignificant,
        isWinner: stats.isWinner,
        isLoser: stats.isLoser,
        ci: stats.ci,
        requiredConversionsTable,
        moreConversionsNeeded:
          requiredForTarget === null || requiredForTarget === undefined
            ? null
            : Math.max(0, requiredForTarget - group.conversions),
      };
    });

    setAnalysisResults({
      control: {
        variant: 'A',
        visitors: control.visitors,
        conversions: control.conversions,
        conversionRate: (control.conversions / control.visitors) * 100,
      },
      variants: results,
      srm: sampleRatioCheck(groups.map((g) => g.visitors)),
      // The settings these results were calculated with (shown in the insights footer)
      settings: { testType, significanceLevel, comparisons: variants.length, corrected: useBonferroni },
    });
  };

  // Update number of variants in the form
  const handleVariantCountChange = (value) => {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed)) return;
    const newCount = Math.min(MAX_VARIANTS, Math.max(MIN_VARIANTS, parsed));
    setNumVariants(newCount);

    // Ensure we have enough variant data objects
    setVariantData((prev) => {
      if (prev.length >= newCount - 1) return prev;
      const next = [...prev];
      while (next.length < newCount - 1) next.push({ ...DEFAULT_VARIANT });
      return next;
    });
  };

  // Update variant data
  const updateVariantData = (index, field, value) => {
    setVariantData((prev) => prev.map((v, i) => (i === index ? { ...v, [field]: value } : v)));
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-200 via-blue-100 to-white p-4 md:p-6">
      <div className="backdrop-blur-lg bg-white/20 border border-white/30 rounded-2xl shadow-2xl p-6 md:p-8 mb-8">
  {/* Header */}
  <h1 className="text-4xl md:text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 via-blue-500 to-cyan-400 mb-8 text-center tracking-tight drop-shadow-lg">
    A/B Test Analyzer & Calculator
  </h1>

  {/* Navigation Tabs */}
  <div className="flex flex-col md:flex-row justify-center gap-4">
    <button
  className={`w-full md:w-auto py-3 px-6 rounded-full font-semibold transition-all duration-300 ease-in-out cursor-pointer transform hover:scale-105 ${
    showDurationSection
      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-lg hover:shadow-xl hover:from-blue-700 hover:to-indigo-700'
      : 'bg-white/50 text-gray-700 border border-blue-300 hover:bg-blue-100 hover:border-blue-400 shadow-md hover:shadow-lg hover:text-blue-800'
  }`}
  onClick={() => {
    setShowDurationSection(true);
    setShowAnalysisSection(false);
  }}
>
  Test Duration Calculator
</button>

<button
  className={`w-full md:w-auto py-3 px-6 rounded-full font-semibold transition-all duration-300 ease-in-out cursor-pointer transform hover:scale-105 ${
    showAnalysisSection
      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-lg hover:shadow-xl hover:from-blue-700 hover:to-indigo-700'
      : 'bg-white/50 text-gray-700 border border-blue-300 hover:bg-blue-100 hover:border-blue-400 shadow-md hover:shadow-lg hover:text-blue-800'
  }`}
  onClick={() => {
    setShowDurationSection(false);
    setShowAnalysisSection(true);
  }}
>
  Significance Calculator
</button>
  </div>
</div>

      {/* Test Duration Calculator Section */}
      {showDurationSection && (
  <div className="mb-8">
    <div className="backdrop-blur-lg bg-white/20 border border-white/30 rounded-2xl shadow-2xl p-6 md:p-8 mb-8">
      <h2 className="text-3xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600 mb-6 text-center tracking-tight">
        Test Duration Calculator
      </h2>
      <p className="mb-8 text-gray-700 text-center max-w-2xl mx-auto">
        Quickly estimate how many days your A/B test should run based on traffic, baseline performance, and your expected uplift.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

        {/* Left Card - Test Parameters */}
        <div className="backdrop-blur-sm bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-lg transition duration-300">
          <h3 className="text-xl font-bold text-blue-700 mb-6">Test Parameters</h3>

          <div className="space-y-6">

            {/* Daily Visitors */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Daily Visitors (all variants)</label>
              <input
                type="number"
                id="input-daily-visitors"
                min="1"
                value={dailyVisitors}
                onChange={(e) => setDailyVisitors(e.target.value)}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              />
            </div>

            {/* Baseline Conversion Rate */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Baseline Conversion Rate (%)</label>
              <input
                type="number"
                id="input-cvr"
                min="0.1"
                max="100"
                step="0.1"
                value={conversionRate}
                onChange={(e) => setConversionRate(e.target.value)}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              />
            </div>

            {/* Minimum Detectable Uplift */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Minimum Detectable Effect (Expected Uplift %)</label>
              <input
                type="number"
                id="input-expected-uplift"
                min="0.1"
                max="100"
                step="0.1"
                value={expectedUplift}
                onChange={(e) => setExpectedUplift(e.target.value)}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              />
            </div>

            {/* Number of Variants */}
<div>
  <label className="block text-gray-700 mb-2 font-medium">Number of Variants (including Control)</label>

  <div className="flex items-center space-x-3">
  {/* Minus Button */}
  <button
    type="button"
    id="input-minus"
    onClick={() => handleVariantCountChange(Math.max(MIN_VARIANTS, numVariants - 1))}
    className="p-2 bg-blue-100 hover:bg-blue-200 text-blue-700 font-bold rounded-lg transition-all duration-200 ease-in-out cursor-pointer transform hover:scale-105 hover:shadow-md"
  >
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      className="transition-transform duration-200 ease-in-out hover:scale-110"
    >
      <path
        d="M5 12h14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  </button>

  {/* Number Display */}
  <input
    type="number"
    id="input-variants-count"
    min="2"
    max="5"
    value={numVariants}
    onChange={(e) => handleVariantCountChange(e.target.value)}
    className="w-20 text-center p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition-all duration-200 shadow-sm hover:shadow-md hover:border-blue-300 cursor-pointer"
  />

  {/* Plus Button */}
  <button
    type="button"
    id="plus-button"
    onClick={() => handleVariantCountChange(Math.min(MAX_VARIANTS, numVariants + 1))}
    className="p-2 bg-blue-100 hover:bg-blue-200 text-blue-700 font-bold rounded-lg transition-all duration-200 ease-in-out cursor-pointer transform hover:scale-105 hover:shadow-md"
  >
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      className="transition-transform duration-200 ease-in-out hover:scale-110"
    >
      <path
        d="M12 5v14m-7-7h14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  </button>
</div>

</div>

          </div>
        </div>

        {/* Right Card - Statistical Parameters */}
        <div className="backdrop-blur-sm bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-lg transition duration-300">
          <h3 className="text-xl font-bold text-blue-700 mb-6">Statistical Settings</h3>

          <div className="space-y-6">

            {/* Test Type */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Test Type</label>
              <select
                id="testtype"
                value={testType}
                onChange={(e) => setTestType(e.target.value)}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              >
                <option value="one_tailed" id="one-tailed-test">One-Tailed (Detect Improvements Only)</option>
                <option value="two_tailed" id="twotailed-test">Two-Tailed (Detect Any Difference)</option>
              </select>
              <p className="mt-1 text-xs text-gray-500">
                {testType === 'one_tailed'
                  ? "Best for optimization experiments aiming for improvements."
                  : "Use two-tailed if any difference (good or bad) matters."}
              </p>
            </div>

            {/* Confidence Level */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Confidence Level (%)</label>
              <select
                id="input-confidence"
                value={confidenceLevel}
                onChange={(e) => setConfidenceLevel(parseInt(e.target.value, 10))}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              >
                {CONFIDENCE_LEVELS.map((level) => (
                  <option key={level} value={level}>{level}%</option>
                ))}
              </select>
            </div>

            {/* Statistical Power */}
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Statistical Power (%)</label>
              <select
                id="input-stat-power"
                value={power}
                onChange={(e) => setPower(parseInt(e.target.value, 10))}
                className="w-full p-3 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-sm"
              >
                {CONFIDENCE_LEVELS.map((level) => (
                  <option key={level} value={level}>{level}%</option>
                ))}
              </select>
            </div>

          </div>

          {/* Expandable Formula Section */}
          <details id="duration-details" className="mt-8 bg-blue-50/70 p-4 rounded-lg backdrop-blur-sm shadow-inner cursor-pointer">
  <summary className="font-semibold text-blue-700 cursor-pointer">
    📈 View Test Duration Formula & Terms
  </summary>
  <div className="mt-4 text-sm text-blue-800 leading-relaxed space-y-4">

    {/* Formula */}
    <div>
      <p className="font-semibold mb-2">Test Duration (Days):</p>
      <p className="bg-blue-100 p-3 rounded-lg shadow-inner text-blue-900">
        (Variants × Confidence Constant × (√(CR × (1 - CR)) ÷ (CR × Uplift))²) ÷ Daily Visitors
      </p>
    </div>

    {/* Confidence Constant */}
    <div className="mt-6">
      <p className="font-semibold mb-2">Confidence Constant:</p>
      <p className="bg-blue-100 p-3 rounded-lg shadow-inner text-blue-900">
        Confidence Constant = 2 × (Zα + Zβ)²
      </p>
    </div>

    {/* Definitions */}
    <div className="mt-6">
      <p className="font-semibold mb-2">Where:</p>
      <ul className="list-disc ml-6 space-y-2">
        <li><strong>Variants</strong> — Number of groups including control</li>
        <li><strong>CR</strong> — Baseline Conversion Rate (expressed as decimal)</li>
        <li><strong>Uplift</strong> — Minimum detectable improvement (as decimal)</li>
        <li><strong>Zα</strong> — Z-Score corresponding to the selected Confidence Level</li>
        <li><strong>Zβ</strong> — Z-Score corresponding to the selected Statistical Power</li>
        <li><strong>Daily Visitors</strong> — Average number of users exposed daily to the test</li>
      </ul>
    </div>

    {/* Tip */}
    <div className="mt-8 p-4 bg-blue-100 rounded-xl text-blue-900">
      Higher confidence and lower minimum detectable uplift both require a longer test duration.
    </div>

  </div>
</details>

        </div>
      </div>

      <ErrorList title="Please fix the following before calculating:" errors={durationErrors} />

      {/* Calculate Button */}
      <div className="mt-8 flex justify-center">
        <button
  onClick={handleCalculateDuration}
  className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-indigo-600 hover:to-purple-600 text-white font-bold py-3 px-10 rounded-full shadow-lg hover:shadow-2xl transform hover:scale-105 transition-all duration-300 ease-in-out cursor-pointer group"
>
  <span className="inline-flex items-center space-x-2">
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      className="transition-transform duration-300 ease-in-out group-hover:translate-x-1"
    >
      <path
        d="M5 12h14m-7-7 7 7-7 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span>Calculate Test Duration</span>
  </span>
</button>
      </div>

    </div>
  </div>
)}

      {/* Test Analysis Section */}
      {showAnalysisSection && (
  <div className="mb-8">
    <div className="backdrop-blur-lg bg-white/20 border border-white/30 rounded-2xl shadow-2xl p-6 md:p-10 mb-10">

      {/* Section Header */}
      <h2 className="text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600 mb-8 text-center tracking-tight">
        Test Results Analyzer
      </h2>
      <p className="text-gray-700 text-center max-w-2xl mx-auto leading-relaxed mb-10">
        Enter your A/B test data to determine if the results are statistically significant.
      </p>

      {/* Test Settings Card */}
      <div className="backdrop-blur-md bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-2xl transition-all duration-300 mb-10">
        <h3 className="text-2xl font-bold text-blue-700 mb-6">Test Settings</h3>

        <div className="space-y-6">

          {/* Hypothesis Test Type */}
          <div>
            <label className="block text-gray-700 mb-2 font-semibold">Hypothesis Test Type</label>
            <select
              value={testType}
              onChange={(e) => setTestType(e.target.value)}
              className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
            >
              <option value="one_tailed">One-Tailed (Detect Improvements Only)</option>
              <option value="two_tailed">Two-Tailed (Detect Any Difference)</option>
            </select>
            <p className="mt-1 text-xs text-gray-500">
              {testType === 'one_tailed'
                ? "Use one-tailed if you only care about improvements. A variant that is worse than control can never be flagged as significant."
                : "Use two-tailed to detect any significant difference (positive or negative)."}
            </p>
          </div>

          {/* Confidence Level */}
          <div>
            <label className="block text-gray-700 mb-2 font-semibold">Target Confidence Level (%)</label>
            <select
              id="input-significance-confidence"
              value={significanceLevel}
              onChange={(e) => setSignificanceLevel(parseInt(e.target.value, 10))}
              className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
            >
              {CONFIDENCE_LEVELS.map((level) => (
                <option key={level} value={level}>{level}%</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-gray-500">
              A variant is called significant only when its confidence reaches this level.
            </p>
          </div>

          {/* Number of Variants */}
          <div>
  <label className="block text-gray-700 mb-2 font-semibold">Number of Variants (including Control)</label>

  <div className="flex items-center space-x-3">
    {/* Minus Button */}
    <button
  type="button"
  onClick={() => handleVariantCountChange(Math.max(MIN_VARIANTS, numVariants - 1))}
  className={`p-2 rounded-lg font-bold transition-all duration-200 ease-in-out transform ${
    numVariants <= MIN_VARIANTS
      ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
      : 'bg-blue-100 hover:bg-blue-200 text-blue-700 cursor-pointer hover:scale-105 hover:shadow-md'
  }`}
  disabled={numVariants <= MIN_VARIANTS}
>
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    className={`transition-transform duration-200 ease-in-out ${
      numVariants <= MIN_VARIANTS ? '' : 'hover:scale-110'
    }`}
  >
    <path
      d="M5 12h14"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
</button>

{/* Number Display */}
<input
  type="number"
  min="2"
  max="5"
  value={numVariants}
  onChange={(e) => handleVariantCountChange(e.target.value)}
  className="w-20 text-center p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition-all duration-200 shadow-md hover:shadow-lg hover:border-blue-300 cursor-pointer"
/>

{/* Plus Button */}
<button
  type="button"
  onClick={() => handleVariantCountChange(Math.min(MAX_VARIANTS, numVariants + 1))}
  className={`p-2 rounded-lg font-bold transition-all duration-200 ease-in-out transform ${
    numVariants >= MAX_VARIANTS
      ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
      : 'bg-blue-100 hover:bg-blue-200 text-blue-700 cursor-pointer hover:scale-105 hover:shadow-md'
  }`}
  disabled={numVariants >= MAX_VARIANTS}
>
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    className={`transition-transform duration-200 ease-in-out ${
      numVariants >= MAX_VARIANTS ? '' : 'hover:scale-110'
    }`}
  >
    <path
      d="M12 5v14m-7-7h14"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
</button>
  </div>

</div>

          {/* Multiple comparison correction (only relevant with 2+ variants vs control) */}
          {comparisonCount > 1 && (
            <div>
              <label className="flex items-start gap-3 text-gray-700 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  id="input-bonferroni"
                  checked={useBonferroni}
                  onChange={(e) => setUseBonferroni(e.target.checked)}
                  className="mt-1 h-4 w-4 cursor-pointer"
                />
                <span>Correct for multiple comparisons (Bonferroni)</span>
              </label>
              <p className="mt-1 ml-7 text-xs text-gray-500">
                You are comparing {comparisonCount} variants against the control. Without a correction, the chance of at least one false positive is about{' '}
                {(familyWiseErrorRate(significanceLevel, comparisonCount) * 100).toFixed(1)}% instead of {100 - significanceLevel}%.
              </p>
            </div>
          )}

        </div>

        {/* Expandable Statistical Info */}
<details className="mt-8 bg-blue-50/80 p-4 rounded-lg backdrop-blur-sm shadow-inner cursor-pointer">
  <summary className="font-semibold text-blue-700 cursor-pointer">
    📊 View Statistical Formula & Terms
  </summary>
  <div className="mt-4 text-sm text-blue-800 leading-relaxed space-y-4">

    {/* Formula */}
    <div>
      <p className="font-semibold mb-2">Test Statistic (Z-Score):</p>
      <p className="bg-blue-100 p-3 rounded-lg shadow-inner text-blue-900">
        Z = (pB - pA) ÷ √(pPool × (1 - pPool) × (1/nA + 1/nB))
      </p>
    </div>

    {/* Definitions */}
    <div>
      <p className="font-semibold mt-4 mb-2">Where:</p>
      <ul className="list-disc ml-6 space-y-2">
        <li><strong>pA</strong> — Conversion rate of Control group (A)</li>
        <li><strong>pB</strong> — Conversion rate of Variant group (B)</li>
        <li><strong>pPool</strong> — Combined conversion rate across A and B</li>
        <li><strong>nA</strong> — Number of visitors in Control group</li>
        <li><strong>nB</strong> — Number of visitors in Variant group</li>
      </ul>
    </div>

    {/* Key Metrics */}
    <div className="mt-6">
      <p className="font-semibold mb-2">Key Metrics:</p>
      <ul className="list-disc ml-6 space-y-2">
        <li><strong>p-value</strong>: How likely a difference at least this large would be if the variant and control truly performed the same.</li>
        <li><strong>Confidence %</strong>: (1 - p-value) × 100. This measures how surprising the data would be if there were no real effect. It is not the probability that the variant is better.</li>
        <li><strong>Uplift %</strong>: Relative improvement of the variant over the control.</li>
        <li><strong>Confidence interval</strong>: The likely range for the absolute difference in conversion rate, in percentage points.</li>
      </ul>
    </div>

    {/* Tip */}
    <div className="mt-8 p-4 bg-blue-100 rounded-xl text-blue-900">
      A p-value below 0.05 typically indicates a statistically significant result at the 95% confidence level.
    </div>

  </div>
</details>

      </div>

      {/* Test Data Card */}
      <div className="backdrop-blur-md bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-2xl transition-all duration-300 mb-10">
        <h3 className="text-2xl font-bold text-blue-700 mb-6">Test Data</h3>

        {/* Control Group */}
        <div className="mb-8 p-6 bg-white/40 rounded-xl shadow-inner backdrop-blur-sm">
          <h4 className="text-lg font-bold text-blue-600 mb-4">Control Group (A)</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Visitors</label>
              <input
                type="number"
                min="1"
                value={controlData.visitors}
                onChange={(e) => setControlData({ ...controlData, visitors: e.target.value })}
                className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
              />
            </div>
            <div>
              <label className="block text-gray-700 mb-2 font-medium">Conversions</label>
              <input
                type="number"
                min="0"
                value={controlData.conversions}
                onChange={(e) => setControlData({ ...controlData, conversions: e.target.value })}
                className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
              />
            </div>
          </div>
        </div>

        {/* Variant Groups */}
        {Array.from({ length: comparisonCount }).map((_, i) => (
  <div key={i} className="mb-8 p-6 bg-white/40 rounded-xl shadow-inner backdrop-blur-sm">
    <h4 className="text-lg font-bold text-blue-600 mb-4">
      Variant {String.fromCharCode(66 + i)}
    </h4>

    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

      {/* Visitors Input */}
      <div>
        <label className="block text-gray-700 mb-2 font-medium">Visitors</label>
        <input
          type="number"
          min="1"
          value={variantData[i]?.visitors ?? ''}
          onChange={(e) => updateVariantData(i, 'visitors', e.target.value)}
          placeholder="Enter Visitors"
          className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
        />
      </div>

      {/* Conversions Input */}
      <div>
        <label className="block text-gray-700 mb-2 font-medium">Conversions</label>
        <input
          type="number"
          min="0"
          value={variantData[i]?.conversions ?? ''}
          onChange={(e) => updateVariantData(i, 'conversions', e.target.value)}
          placeholder="Enter Conversions"
          className="w-full p-3 bg-white/80 border border-blue-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-transparent outline-none transition shadow-md"
        />
      </div>

    </div>
  </div>
))}

      </div>

      <ErrorList title="Please fix the following before analyzing:" errors={analysisErrors} />

      {/* Analyze Button */}
      <div className="mt-12 flex justify-center">
        <button
  onClick={handleAnalyzeResults}
  className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-indigo-600 hover:to-purple-600 text-white font-bold py-3 px-10 rounded-full shadow-lg hover:shadow-2xl transform hover:scale-105 transition-all duration-300 ease-in-out cursor-pointer group"
>
  <span className="inline-flex items-center space-x-2">
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      className="transition-transform duration-300 ease-in-out group-hover:scale-110"
    >
      <path
        d="M3 3v18h18"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9 9l4-4 4 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13 13l4 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span>Analyze Results</span>
  </span>
</button>
      </div>

    </div>
  </div>
)}

      {/* Results Section for Duration Calculator */}
      {durationResults && showDurationSection && (
  <div className="mb-8">
    <div className="backdrop-blur-lg bg-white/20 border border-white/30 rounded-2xl shadow-2xl p-6 md:p-10 mb-8">

      {/* Section Header */}
      <h2 className="text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600 mb-8 text-center tracking-tight">
        Test Duration Results
      </h2>

      {/* Flex Container for Results + Graphs */}
      <div className="flex flex-col lg:flex-row gap-8 items-center">

        {/* Left: Duration Analysis */}
        <div className="w-full lg:w-1/2 backdrop-blur-md bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-2xl transition duration-300">

          <h3 className="text-2xl font-bold text-blue-700 mb-6 text-center">Duration Analysis</h3>

          {/* Main Result */}
          <div className="relative bg-gradient-to-r from-blue-500 to-indigo-500 p-1 rounded-xl shadow-lg mb-6 overflow-hidden">

  <div className="relative bg-white/90 p-6 rounded-lg flex flex-col items-center">

    {/* Days */}
    <p className="text-4xl md:text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600 text-center mb-2">
      {durationResults.duration} days
    </p>

    {/* Weeks */}
    <p className="text-lg font-bold text-indigo-700 mb-1">
      (~{(durationResults.duration / 7).toFixed(1)} weeks)
    </p>

    {/* Full-week guidance */}
    <p className="text-sm text-gray-600 text-center mb-2">
      Plan for {durationResults.fullWeeks} full {durationResults.fullWeeks === 1 ? 'week' : 'weeks'} ({durationResults.fullWeeks * 7} days) so every day of the week is covered evenly.
    </p>

    {/* Caption */}
    <p className="text-center text-gray-600 font-medium">Recommended Test Duration</p>
  </div>

</div>

          {/* Samples Info */}
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-white/60 p-4 rounded-lg backdrop-blur-sm shadow-inner">
              <p className="font-semibold text-gray-700 mb-1">Total Sample Size</p>
              <p className="text-xl font-bold text-blue-600">{durationResults.samplesNeeded.toLocaleString()}</p>
              <p className="text-xs text-gray-500">visitors needed</p>
            </div>
            <div className="bg-white/60 p-4 rounded-lg backdrop-blur-sm shadow-inner">
              <p className="font-semibold text-gray-700 mb-1">Per Variant</p>
              <p className="text-xl font-bold text-blue-600">{durationResults.samplesPerVariant.toLocaleString()}</p>
              <p className="text-xs text-gray-500">visitors per variant</p>
            </div>
          </div>

          {/* Expandable Statistical Parameters */}
          <details className="mt-6 bg-blue-50/70 p-4 rounded-lg backdrop-blur-sm shadow-inner cursor-pointer">
            <summary className="font-semibold text-blue-700 cursor-pointer">
              📈 View Statistical Parameters
            </summary>
            <div className="mt-4 text-sm text-blue-800 leading-relaxed">
              <table className="w-full text-sm">
                <tbody>
                  <tr>
                    <td className="py-2 text-gray-600">Test Type:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.settings.testType === 'one_tailed' ? 'One-Tailed' : 'Two-Tailed'}</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-gray-600">Confidence Level:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.settings.confidenceLevel}%</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-gray-600">Statistical Power:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.settings.power}%</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-gray-600">Z-Alpha:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.zAlpha.toFixed(4)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-gray-600">Z-Beta:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.zBeta.toFixed(4)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-gray-600">Confidence Constant:</td>
                    <td className="py-2 font-medium text-gray-800">{durationResults.confidenceConstant.toFixed(4)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>

        </div>

        {/* Right: Graphs */}
        <div className="w-full lg:w-1/2 flex flex-col gap-8">

          {/* Graph 1: Duration vs Uplift */}
          <div className="backdrop-blur-md bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-2xl transition duration-300">
            <h3 className="text-xl font-bold text-blue-700 mb-4 text-center">Duration vs Uplift</h3>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={durationResults.chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#c7d2fe" />
                <XAxis dataKey="uplift" stroke="#6366f1" />
                <YAxis stroke="#6366f1" />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="days" stroke="#6366f1" strokeWidth={3} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Graph 2: Confidence vs Duration */}
          <div className="backdrop-blur-md bg-white/30 border border-white/40 p-6 rounded-2xl shadow-md hover:shadow-2xl transition duration-300">
            <h3 className="text-xl font-bold text-blue-700 mb-4 text-center">Confidence Level vs Duration</h3>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={confidenceVsDurationData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#c7d2fe" />
                <XAxis dataKey="confidenceLevel" stroke="#6366f1" />
                <YAxis stroke="#6366f1" />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="duration" stroke="#60a5fa" strokeWidth={3} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

        </div>

      </div>

    </div>
  </div>
)}

      {/* Test Results Analysis Section */}
      {analysisResults && showAnalysisSection && (
  <div className="mb-8">
    <div className="backdrop-blur-lg bg-white/20 border border-white/30 rounded-2xl shadow-2xl p-6 md:p-10 mb-8">

      {/* Section Header */}
      <h2 className="text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600 mb-8 text-center tracking-tight">
        Significance Analysis
      </h2>

      {/* Sample ratio mismatch warning */}
      {analysisResults.srm?.hasMismatch && (
        <div role="alert" className="mb-6 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg p-4 text-sm">
          ⚠️ Possible sample ratio mismatch (p {analysisResults.srm.pValue < 0.0001 ? '< 0.0001' : `= ${analysisResults.srm.pValue.toFixed(4)}`}). The visitor counts differ from an even split by more than chance explains. Check traffic allocation and tracking before trusting these results. This check assumes traffic was meant to be split evenly.
        </div>
      )}

      {/* Table Wrapper */}
      <div className="overflow-x-auto rounded-xl backdrop-blur-md bg-white/30 border border-white/40 p-6 shadow-lg hover:shadow-2xl transition duration-300">
        <table className="w-full text-sm text-gray-700">
          <thead className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white">
            <tr>
              <th className="px-4 py-3 text-left">Variant</th>
              <th className="px-4 py-3 text-left">Visitors</th>
              <th className="px-4 py-3 text-left">Conversions</th>
              <th className="px-4 py-3 text-left">Conversion Rate</th>
              <th className="px-4 py-3 text-left">Uplift</th>
              <th className="px-4 py-3 text-left">Confidence (1 − p)</th>
              <th className="px-4 py-3 text-left">{analysisResults.settings.significanceLevel}% CI (pp)</th>
              <th className="px-4 py-3 text-left">Significant?</th>
            </tr>
          </thead>
          <tbody>

            {/* Control Group */}
            <tr className="bg-white/80 border-b border-gray-200">
              <td className="px-4 py-4 font-semibold">Control (A)</td>
              <td className="px-4 py-4">{analysisResults.control.visitors}</td>
              <td className="px-4 py-4">{analysisResults.control.conversions}</td>
              <td className="px-4 py-4">{analysisResults.control.conversionRate.toFixed(2)}%</td>
              <td className="px-4 py-4 text-center">-</td>
              <td className="px-4 py-4 text-center">-</td>
              <td className="px-4 py-4 text-center">-</td>
              <td className="px-4 py-4 text-center">-</td>
            </tr>

            {/* Variant Groups */}
            {analysisResults.variants.map((v, idx) => (
              <tr key={`variant-${idx}`} className="hover:bg-blue-50 transition duration-300">
                <td className="px-4 py-4 font-semibold">Variant {v.variant}</td>
                <td className="px-4 py-4">{v.visitors}</td>
                <td className="px-4 py-4">{v.conversions}</td>
                <td className="px-4 py-4">{v.conversionRate.toFixed(2)}%</td>
                <td className="px-4 py-4">{v.uplift === null ? 'N/A' : `${v.uplift.toFixed(2)}%`}</td>
                <td className="px-4 py-4">{v.confidence.toFixed(2)}%</td>
                <td className="px-4 py-4 whitespace-nowrap">{formatSigned(v.ci.lower)} to {formatSigned(v.ci.upper)}</td>
                <td className="px-4 py-4">
                  <span className={`px-3 py-1 rounded-full text-white text-xs whitespace-nowrap ${
                    v.isWinner ? 'bg-green-500 animate-pulse' : v.isLoser ? 'bg-red-500' : 'bg-gray-400'
                  }`}>
                    {v.isWinner ? 'Yes' : v.isLoser ? 'Yes (worse)' : 'No'}
                  </span>
                </td>
              </tr>
            ))}

          </tbody>
        </table>

        <p className="mt-4 text-xs text-gray-500">
          Confidence is (1 − p-value) × 100{analysisResults.settings.corrected ? ' after Bonferroni correction' : ''}; it is not the probability that a variant is best. The confidence interval is two-sided and shows the absolute difference from control in percentage points, so a one-tailed result can still have an interval that touches 0.
        </p>

        {/* Expandable Required Conversions for each Variant */}
        {analysisResults.variants.map((v, idx) => (
          <div key={`required-${idx}`} className="mt-4 bg-blue-50/70 rounded-lg p-4 backdrop-blur-sm shadow-inner">
            <details>
              <summary className="font-semibold text-blue-700 cursor-pointer">
                📋 View Required Conversions for Variant {v.variant}
              </summary>
              <div className="mt-4">
                <p className="text-xs text-gray-500 mb-2">
                  Fewest conversions Variant {v.variant} needs, at its current visitor count, to be a significant improvement at each confidence level.
                </p>
                <table className="w-full text-sm">
                  <thead className="text-gray-600">
                    <tr>
                      <th className="text-left py-2 px-2">Confidence Level</th>
                      <th className="text-left py-2 px-2">Required Conversions</th>
                      <th className="text-left py-2 px-2">Current Conversions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {v.requiredConversionsTable.map((r, i) => (
                      <tr key={i}>
                        <td className="py-1 px-2">{r.level}%</td>
                        <td className="py-1 px-2">{r.conversions === null ? 'Not reachable' : r.conversions}</td>
                        <td className="py-1 px-2">{r.current}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        ))}

      </div>

      {/* Helpful Insights */}
<div className="mt-10 p-6 bg-gradient-to-br from-blue-100 to-indigo-100 rounded-2xl backdrop-blur-md shadow-2xl">
  <h3 className="text-xl font-bold text-blue-700 mb-6">🔍 Insights Summary</h3>

  <div className="space-y-6 text-gray-800 text-sm">

    {analysisResults.variants.map((variant, idx) => {
      const { testType: usedTestType, significanceLevel: usedLevel, comparisons, corrected } = analysisResults.settings;
      const isTrailing = !variant.isSignificant && variant.uplift !== null && variant.uplift < 0;
      return (
        <div key={idx} className="p-4 bg-white/60 rounded-xl backdrop-blur-sm shadow-inner">
          <h4 className="font-semibold text-blue-700 mb-3">Variant {variant.variant}</h4>

          {/* Insight Message */}
          <p className="mb-2">
            {variant.isWinner &&
              `🎯 Statistically significant improvement with ${variant.confidence.toFixed(2)}% confidence (target ${usedLevel}%).`}
            {variant.isLoser &&
              `🔻 Statistically significant decline versus control with ${variant.confidence.toFixed(2)}% confidence (target ${usedLevel}%).`}
            {!variant.isSignificant && isTrailing && usedTestType === 'one_tailed' &&
              '⚠️ This variant is converting below the control. A one-tailed test can only confirm improvements; switch to two-tailed to test whether it is significantly worse.'}
            {!variant.isSignificant && isTrailing && usedTestType === 'two_tailed' &&
              '⚠️ This variant is converting below the control, but the difference is not statistically significant yet.'}
            {!variant.isSignificant && !isTrailing &&
              `⚠️ Not enough evidence to declare a statistically significant ${usedTestType === 'one_tailed' ? 'improvement' : 'difference'}.`}
          </p>

          {/* Additional Guidance */}
          {!variant.isSignificant && !isTrailing && (
            <>
              {variant.moreConversionsNeeded !== null && (
                <p className="mb-1">⏳ At its current visitor count, this variant would need about {variant.moreConversionsNeeded} more conversions to reach {usedLevel}% confidence.</p>
              )}
              <p className="mb-1">📈 Current confidence: {variant.confidence.toFixed(2)}%.</p>
              <p className="mb-1">🔄 Consider extending test duration or increasing traffic.</p>
            </>
          )}

          {/* Divider */}
          <div className="border-t border-blue-200 mt-4 pt-4 text-xs text-gray-600">
            (Based on {usedTestType === 'one_tailed' ? 'One-Tailed' : 'Two-Tailed'} test at {usedLevel}% target confidence
            {corrected ? `, Bonferroni-corrected for ${comparisons} comparisons` : ''}.)
          </div>
        </div>
      );
    })}

    {/* Peeking reminder */}
    <div className="p-4 bg-white/60 rounded-xl backdrop-blur-sm shadow-inner text-xs text-gray-700">
      ⏱️ These results are only reliable if you read them once, at the sample size or duration you planned. Checking repeatedly and stopping at the first significant result raises the false-positive rate well above the confidence level you chose.
    </div>

  </div>
</div>

    </div>
  </div>
)}
    </div>
  );
}
