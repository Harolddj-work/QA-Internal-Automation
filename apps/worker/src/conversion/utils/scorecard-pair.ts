// Compatibility for the original sandbox workbook. Only expand the pair together:
// the standalone tier smoke test must not unexpectedly start saving root causes.
const origin = "https://bankislamsupport1796967976.zendesk.com";
const settings = origin + "/qa/settings/reviews";
const scorecard = settings + "/scorecards/18733812284047";
const tier = "QA Auto Tier {{QA_RUN_ID}}";
const sub = "QA Auto Sub-tier {{QA_RUN_ID}}";
const cause = "QA Auto Root Cause {{QA_RUN_ID}}";
const path = `Root cause: ${tier}/${sub}/${cause}`;
// Selecting the only leaf can collapse the displayed selection to its parent tier.
const selected = `Wait for scorecard selection "${path}" or "Tier: ${tier}"`;
const numbered = (steps: string[]) => steps.map((step, index) => `${index + 1}. ${step}`).join("\n");
const clean = (text?: string | null) => text?.trim().replace(/\r\n/g, "\n");
type Row = { testCaseId: string; testSteps?: string | null | undefined; testData?: string | null | undefined; expectedOutput?: string | null | undefined };

export function scorecardPair(rows: readonly Row[], requires?: readonly { caseKey: string }[]) {
  const producer = rows.find(row => row.testCaseId === "REG-S5-003");
  const consumer = rows.find(row => row.testCaseId === "REG-S5-004");
  if (!producer || !consumer || !requires?.some(ref => ref.caseKey === producer.testCaseId)) return;
  const originalTier = [
    "Navigate to the URL in Test Data",
    'Wait for [data-testid="add-tier-btn"] to be visible',
    'Click [data-testid="add-tier-btn"]',
    'Wait for [data-testid="add-tier-input"] to be visible',
    'Fill [data-testid="add-tier-input"] with Tier Name from Test Data',
    'Click [data-testid="add-tier-save-btn"]',
  ];
  const originalCause = [
    'Wait for [data-testid="add-root-cause-btn"] to be visible',
    'Click [data-testid="add-root-cause-btn"]',
    'Wait for [data-testid="add-root-cause-input"] to be visible',
    'Fill [data-testid="add-root-cause-input"] with Root Cause Name from Test Data',
    'Wait for [data-testid="multilevel-select-trigger"] to be visible',
  ];
  if (clean(producer.testData) !== `URL: ${settings}/root-causes\nTier Name: QA Auto Tier\nRoot Cause Name: QA Auto Root Cause` ||
      clean(producer.testSteps) !== numbered([...originalTier, ...originalCause,
        'Click [data-testid="add-root-cause-cancel-btn"]', "Reload the page", originalTier[1]!]) ||
      clean(producer.expectedOutput) !== '[data-testid="add-tier-btn"] is visible\nThe text "QA Auto Tier" is displayed' ||
      clean(consumer.testData) || clean(consumer.testSteps) !== numbered([
        `Log in to Zendesk (${origin}) with your Admin account.`,
        "Use the product menu on the top left to switch to Quality assurance.",
        "Click your profile icon on the top right and choose Settings.",
        "Click Scorecards on the left panel and open the Scorecards tab.",
        "Open 'Default QA Framework' and go to the Root causes section of any item.",
        "Pick the Tier, Sub-tier and Root cause you created, then click Apply.",
      ]) || clean(consumer.expectedOutput) !== "The new Tier, Sub-tier and Root cause can be selected and the scorecard saves without errors.") return;

  return new Map([
    [producer.testCaseId, {
      testData: `URL: ${settings}/root-causes\nTier Name: ${tier}\nRoot Cause Name: ${cause}`,
      testSteps: numbered([
        ...originalTier.slice(0, -1),
        'Extract value "createdTierName" from [data-testid="add-tier-input"]',
        originalTier[5]!,
        `Click [data-testid="menu-button-trigger"] in row li[data-testid^="tier-"] matching "${tier}"`,
        'Click "Add sub-tier"',
        `Fill [data-testid="add-sub-tier-input"] with "${sub}"`,
        'Click [data-testid="add-sub-tier-save-btn"]',
        'Wait for [data-testid="add-sub-tier-input"] to be hidden',
        ...originalCause,
        'Click [data-testid="multilevel-select-trigger"]',
        `Click menuitem "${tier}"`,
        `Click menuitem "${sub}"`,
        'Click [data-testid="add-root-cause-save-btn"]',
        'Wait for [data-testid="add-root-cause-input"] to be hidden',
        "Reload the page",
        `Click "${tier}"`,
        `Click "${sub}"`,
      ]),
      expectedOutput: `The text "${cause}" is displayed`,
    }],
    [consumer.testCaseId, {
      testData: `URL: ${scorecard}`,
      testSteps: numbered([
        "Navigate to the URL in Test Data",
        'Wait for [data-testid="scorecard-name"] to be visible',
        'Click "VOICE - Greetings"',
        'Click "Select from the list or create a new root cause"',
        `Fill [data-testid="tiered-root-cause-search-input"] with "${cause}"`,
        `Click "${cause}"`,
        `Wait for checked label "${cause}"`,
        'Click "Weight"',
        selected,
        'Click [data-testid="apply-btn"]',
        'Wait for [data-testid="apply-btn"] to be hidden',
        'Click "VOICE - Greetings"',
        selected,
        'Click link "Cancel"',
        'Click button "Leave page"',
      ]),
      expectedOutput: 'The text "Default QA Framework" is displayed\n[data-testid="scorecard-editor"] is hidden',
    }],
  ]);
}
