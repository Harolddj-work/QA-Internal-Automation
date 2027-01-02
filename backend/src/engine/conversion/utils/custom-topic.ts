const frame = 'In frame iframe[data-testid="mountpoint-iframe"], ';
const nameField = '[data-testid="input_ticket_example_input_name"]';
const category = '[data-garden-id="dropdowns.combobox.trigger"]';
export const customTopicName = "QA Regression Custom Topic {{QA_RUN_ID}}";
const sandbox = "https://bankislamsupport1796967976.zendesk.com";
export const ticketUrl = sandbox + "/agent/tickets/new/1";
const submitSelector = '[data-test-id="submit_button-button"]';
const requester = "cenexkalix@gmail.com";
// Different names alone leave Zendesk with identical classification descriptions.
const kit = "Bank Islam replacement debit card activation kit {{QA_RUN_ID}}";
const description = `Customer needs help using the ${kit} after receiving a replacement for a damaged chip. They need the activation steps for this specific kit.`;
const subject = `How do I use the ${kit}?`;
const reply = `My debit card chip was damaged. I received a new card and the ${kit}. How do I activate the replacement using this kit?`;
const exampleValues = new Set([customTopicName, description, subject, reply]);
export function isTopicExample(value: string) {
  return exampleValues.has(value);
}

export function isTopicTicket(item: { testCaseId: string; actions: readonly {
  type: string; url?: string | undefined; locator?: { value: string } | undefined;
}[] }) {
  const last = item.actions.at(-1);
  return item.testCaseId === "REG-S5-008" && item.actions[0]?.url === ticketUrl
    && last?.type === "click" && last.locator?.value === submitSelector;
}

export function topicTicketPlan(row: Parameters<typeof customTopicPlan>[0], config: unknown) {
  const check = config as { source?: string; expectedField?: string } | undefined;
  if (row.testCaseId !== "REG-S5-008" || check?.source !== "zendesk_classification"
      || check.expectedField !== "assigned_topic"
      || row.expectedOutput?.trim() !== "The Topic under the ticket title matches the new topic."
      || row.testData?.trim().replace(/\r\n/g, "\n") !== [
        "URL: " + sandbox + "/agent/home/tickets",
        "Subject: Need to replace my debit card",
        "Description: My debit card chip is damaged and the ATM can't read it. How do I get a new one?",
      ].join("\n")
      || row.testSteps?.trim().replace(/\r\n/g, "\n") !== numbered([
        "Navigate to the URL in Test Data",
        "Click Add (top left) and choose Ticket.",
        "Fill in a Subject and Description that clearly match the new topic. Set the description as a public reply.",
        "Set the action next to Submit to 'Stay on ticket', then click 'Submit as New'.",
        "Wait a moment and check the Topic shown under the ticket title.",
      ])) return;
  return {
    testSteps: numbered([
      "Navigate to " + ticketUrl,
      `Fill input[placeholder="search name or contact info"] with "${requester}"`,
      `Click option "Kalix Cenex ${requester}"`,
      'Click [data-test-id="ticket-form-field-dropdown-field-18733832407055"]',
      'Click option "Product Inquiry/Information"',
      'Click [data-test-id="ticket-form-field-dropdown-field-18733851811599"]',
      'Click option "Medium"',
      'Fill [data-test-id="ticket-fields-text-field"] with "1234567890"',
      `Fill [data-test-id="omni-header-subject"] with "${subject}"`,
      'Click [data-test-id="omnichannel-channel-switcher-button"]',
      'Click [data-test-id="omnichannel-channel-switcher-menuitem-web"]',
      `Fill [data-test-id="omnicomposer-rich-text-ckeditor"][aria-label="Public reply composer"] with "${reply}"`,
      'Click [data-test-id="ticket-footer-post-save-actions-menu-button"]',
      'Click [data-test-action="stay_on_ticket"]',
      'Wait for "Submit as New" to be visible',
      'Click ' + submitSelector,
    ]),
    expectedOutput: "URL contains " + sandbox + "/agent/tickets/",
  };
}
const original = [
  "Navigate to the URL in Test Data",
  frame + 'Wait for [data-testid="button-create-topic-menu"] to be visible',
  frame + 'Click [data-testid="button-create-topic-menu"]',
  frame + 'Wait for [data-testid="menu-item-create-topic"] to be visible',
  frame + 'Click [data-testid="menu-item-create-topic"]',
  frame + `Wait for ${nameField} to be visible`,
  frame + `Fill ${nameField} with Topic Name from Test Data`,
  frame + 'Fill [data-testid="input_ticket_example_input_description"] with Topic Description from Test Data',
  frame + `Wait for ${category} to be visible`,
];
const numbered = (steps: string[]) => steps.map((step, i) => `${i + 1}. ${step}`).join("\n");

export function customTopicPlan(row: {
  testCaseId: string; testSteps?: string | null | undefined;
  testData?: string | null | undefined; expectedOutput?: string | null | undefined;
}) {
  // Only upgrade the original sandbox form check. Preserve edited cases.
  const data = row.testData?.trim().replace(/\r\n/g, "\n");
  if (row.testCaseId !== "REG-S5-007" ||
      !data?.startsWith("URL: https://bankislamsupport1796967976.zendesk.com/admin/ai/intelligent-triage/intent\nTopic Name: QA Regression Custom Topic\nTopic Description: ") ||
      row.testSteps?.trim().replace(/\r\n/g, "\n") !== numbered(original) ||
      row.expectedOutput?.trim().replace(/\r\n/g, "\n") !== [
        frame + '[data-testid="title"] displays "Create custom topic"',
        frame + nameField + ' has value "QA Regression Custom Topic"',
        frame + category + ' is visible',
      ].join("\n")) return;
  return {
    testData: data.replace("Topic Name: QA Regression Custom Topic", "Topic Name: " + customTopicName)
      .replace(/\nTopic Description: Customer asks about Bank Islam sandbox QA regression custom topic verification\.$/,
        "\nTopic Description: " + description),
    testSteps: numbered([
      ...original,
      frame + `Extract value "createdTopicName" from ${nameField}`,
      frame + `Click ${category}`,
      frame + 'Click option "Account"',
      frame + 'Click option "Account activation"',
      frame + `Press Enter in ${category}[aria-expanded="true"]`,
      frame + 'Click [data-testid="title"]',
      frame + 'Wait for "Account > Account activation" to be visible',
      'Click button "Create custom topic"',
      "Navigate to the URL in Test Data",
      frame + 'Wait for [data-testid="button-create-topic-menu"] to be visible',
      frame + 'Click [data-testid="clear-filter"]:visible',
      frame + 'Fill input[data-testid="search-input"]:visible with Topic Name from Test Data',
    ]),
    expectedOutput: frame + `The text "${customTopicName}" in tr[data-garden-id="tables.row"]:visible is displayed`,
  };
}
