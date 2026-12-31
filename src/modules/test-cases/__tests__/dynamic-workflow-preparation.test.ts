import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";
import { detectCaseListAuthRequirements } from "../../workbooks/services/auth-requirements.ts";
import { isLikelyCreatorCase } from "../../../../apps/worker/src/conversion/utils/project-context.ts";
import { inferDynamicChannel } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow.ts";
import { buildSharedSetupUpdates, collectSharedSetupRows } from "../../../../apps/worker/src/qa/shared-setup.ts";
import { findMissingDynamicDependency } from "../services/dynamic-dependencies.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";

function makeCase(
  id: string,
  caseKey: string,
  fields: {
    channel: string;
    title: string;
    precondition?: string;
    testData?: string;
    steps: string;
    expected: string;
    sourceSheet?: string;
  },
): LibraryCase {
  return {
    id,
    case_key: caseKey,
    current_version: 1,
    retired: false,
    content: {
      title: fields.title,
      channel: fields.channel,
      precondition: fields.precondition ?? "",
      testData: fields.testData ?? "",
      steps: fields.steps,
      expected: fields.expected,
      method: "exact",
      assertionMethods: {},
      draft: false,
      ...(fields.sourceSheet ? { sourceSheet: fields.sourceSheet } : {}),
    },
  };
}

const FACEBOOK_POST_CREATOR = makeCase("fb-035", "REG-S1-3-035", {
  channel: "Facebook Post",
  title: "Auto-create ticket from Facebook Post",
  precondition: "Connected BIMB testing Facebook page (UAT-FB-01)",
  testData: "URL: https://www.facebook.com/permalink.php?story_fbid=123&id=456\nZendesk URL: https://bankislamsupport1796967976.zendesk.com",
  steps: "1. Customer posts a comment on the BIMB Facebook Post.",
  expected: "A new Zendesk ticket is automatically created with correct requester and Facebook Post channel.",
});

const FACEBOOK_MESSENGER_CREATOR = makeCase("fbm-047", "REG-S1-3-047", {
  channel: "Facebook Messenger",
  title: "Auto-create ticket from Facebook Messenger",
  precondition: "Connected BIMB testing Facebook page (UAT-FBM-01)",
  testData: "URL: https://www.facebook.com/messages/t/999888777\nZendesk URL: https://bankislamsupport1796967976.zendesk.com",
  steps: "1. Customer sends a Facebook Messenger message.",
  expected: "A new Zendesk ticket is automatically created with Facebook Messenger channel.",
});

const ALL_17_FACEBOOK_CASES: LibraryCase[] = [
  FACEBOOK_POST_CREATOR,
  makeCase("fb-036", "REG-S1-3-036", {
    channel: "Facebook Post",
    title: "Omnichannel assignment for Social Media",
    precondition: "Agent A and Agent B configured",
    steps: "1. Set Agent A Online; Agent B Transfer only.\n2. Agent triggers new social ticket.",
    expected: "Ticket is assigned to eligible Online agent per capacity/skill rules and appears in the correct view.",
  }),
  makeCase("fb-042", "REG-S1-3-042", {
    channel: "Facebook Post",
    title: "Validate Brand field",
    precondition: "Ticket created in REG-S1-3-035",
    steps: "1. Check the Brand field in the left panel.",
    expected: "Brand should be Bank Islam.",
  }),
  makeCase("fb-044", "REG-S1-3-044", {
    channel: "Facebook Post",
    title: "SLA applies based on priority",
    precondition: "Ticket from UAT-FB-04 (REG-S1-3-035)",
    steps: "1. Agent validates SLA policy applied.",
    expected: "Correct SLA policy applies and SLA timers start tracking.",
  }),
  makeCase("fb-045", "REG-S1-3-045", {
    channel: "Facebook Post",
    title: "Escalation to On Hold",
    precondition: "Ticket from UAT-FB-04 (REG-S1-3-035)",
    steps: "1. Agents determine non-FCR.\n2. Agent fills Escalation Form fields.\n3. Agents sets ticket On Hold.",
    expected: "Escalation is saved and ticket moves to On Hold.",
  }),
  makeCase("fb-046", "REG-S1-3-046", {
    channel: "Facebook Post",
    title: "Auto-close after 3 working days",
    precondition: "Ticket from UAT-FB-04 (REG-S1-3-035)",
    steps: "1. Agent puts ticket in pending.\n2. No customer response for 3 working days.",
    expected: "Ticket auto-closes after 3 working days with no customer response.",
  }),
  FACEBOOK_MESSENGER_CREATOR,
  makeCase("fbm-048", "REG-S1-3-048", {
    channel: "Facebook Messenger",
    title: "Validate that Online agent status enables Omnichannel assignment.",
    steps: "1. Log in to Zendesk.\n2. Set agent status to Online\n3. Customer sends Facebook Messenger message\n4. Wait for Omnichannel notification\n5. Click Accept\n6. Open assigned conversation/ticket",
    expected: "Ticket is offered and assigned only to an Online eligible agent based on Omnichannel capacity, routing, and skill rules.",
  }),
  makeCase("fbm-049", "REG-S1-3-049", {
    channel: "Facebook Messenger",
    title: "Validate ticket auto assignment",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Check for the ticket that has been automatically opened",
    expected: "Ticket is automatically assigned to the eligible Online agent.",
  }),
  makeCase("fbm-054", "REG-S1-3-054", {
    channel: "Facebook Messenger",
    title: "Validate default group assignment.",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Check the Group/Assignee field in the left panel.",
    expected: "Ticket is assigned to the default Customer Care group.",
  }),
  makeCase("fbm-056", "REG-S1-3-056", {
    channel: "Facebook Messenger",
    title: "Validate Skills field.",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Check the Skills field in the left panel.",
    expected: "Configured skills are populated on the ticket.",
  }),
  makeCase("fbm-057", "REG-S1-3-057", {
    channel: "Facebook Messenger",
    title: "Validate FCR resolution using macro/template.",
    steps: "1. Open assigned ticket.\n2. Select applicable macro/interaction code.\n3. Choose applicable category.\n4. Send public reply.\n5. Set ticket status to Solved/Closed based on configured workflow.",
    expected: "Customer receives reply. Ticket updates successfully. Required fields remain consistent. Product, Type of Product, Customer Journey, Customer Issue, and Priority are updated based on selected category/macro.",
  }),
  makeCase("fbm-058", "REG-S1-3-058", {
    channel: "Facebook Messenger",
    title: "Validate Product, Type of Product, Customer Journey and Customer Issue dropdown field",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Check Required fields.",
    expected: "Product, Type of Product, Customer Journey, and Customer Issue fields are populated.",
  }),
  makeCase("fbm-059", "REG-S1-3-059", {
    channel: "Facebook Messenger",
    title: "Validate Priority dropdown field.",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Check Priority field in the left panel.",
    expected: "Priority is populated automatically and matching SLA timers start.",
  }),
  makeCase("fbm-060", "REG-S1-3-060", {
    channel: "Facebook Messenger",
    title: "Validate that agent can send first public response through Facebook Messenger.",
    steps: "1. Open assigned ticket.\n2. Type a public response.\n3. Send the reply.\n4. Check the customer's Facebook Messenger conversation.",
    expected: "Public reply is sent to the customer and visible in ticket audit and Messenger conversation.",
  }),
  makeCase("fbm-061", "REG-S1-3-061", {
    channel: "Facebook Messenger",
    title: "Validate FCR resolution using custom response.",
    steps: "1. Open assigned ticket.\n2. Type custom public response.\n3. Complete all required fields.\n4. Send reply.\n5. Set ticket status to Closed based on configured workflow.",
    expected: "Public reply is sent to customer. Ticket audit shows agent response. Ticket moves to Closed.",
  }),
  makeCase("fbm-062", "REG-S1-3-062", {
    channel: "Facebook Messenger",
    title: "Validate End Session",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. End session on the messaging conversation.",
    expected: "Session is terminated and CSAT is triggered.",
  }),
  makeCase("fbm-063", "REG-S1-3-063", {
    channel: "Facebook Messenger",
    title: "Validate CSAT",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. CSAT Received",
    expected: "Customer receives CSAT survey on Messenger after resolution.",
  }),
  makeCase("fbm-064", "REG-S1-3-064", {
    channel: "Facebook Messenger",
    title: "Validate customer can submit CSAT rating.",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Open CSAT request from customer side.\n2. Submit satisfaction rating.\n3. Add comment if applicable.\n4. Open related Zendesk ticket.",
    expected: "CSAT rating and comment are recorded on the Zendesk ticket.",
  }),
  makeCase("fbm-065", "REG-S1-3-065", {
    channel: "Facebook Messenger",
    title: "Validate CSAT result is visible in Ticket",
    precondition: "Ticket created in REG-S1-3-047",
    steps: "1. Open related ticket.\n2. Check satisfaction/CSAT section or ticket events.",
    expected: "CSAT rating is visible in the ticket satisfaction section and events.",
  }),
];

test("ALL 17 reported Facebook Post & Messenger cases prepare to READY with zero manual IDs or selectors", async () => {
  const prepared = await prepareLibraryCases(
    ALL_17_FACEBOOK_CASES,
    "project-1",
    undefined,
    {
      deterministicOnly: true,
      projectContextCases: ALL_17_FACEBOOK_CASES,
      connectedZendeskSite: "bankislamsupport1796967976",
    },
  );

  for (const result of prepared) {
    const item = ALL_17_FACEBOOK_CASES.find(c => c.id === result.id)!;
    assert.equal(
      result.status,
      "READY",
      `${item.case_key} (${item.content.title}) was ${result.status}: ${JSON.stringify(result.reasons)}`,
    );
    assert.equal(result.browserQuestions, undefined, `${item.case_key} unexpectedly asked browser questions`);
  }
});

test("Instagram DM, Instagram Comment, Email, Web Form, and Ticket Events modules prepare dynamically to READY", async () => {
  const crossModuleCases: LibraryCase[] = [
    makeCase("ig-1", "REG-IG-001", {
      channel: "Instagram DM",
      title: "Auto-create ticket from Instagram DM",
      testData: "URL: https://www.instagram.com/bimb_test/\nZendesk URL: https://bankislamsupport1796967976.zendesk.com",
      steps: "1. Customer sends an Instagram DM.",
      expected: "Ticket is automatically created with Instagram DM channel.",
    }),
    makeCase("ig-2", "REG-IG-002", {
      channel: "Instagram DM",
      title: "Omnichannel assignment for Instagram DM",
      steps: "1. Set Agent A Online; Agent B Transfer only.\n2. Customer sends an Instagram DM.",
      expected: "Ticket is assigned to eligible Online agent per capacity/skill rules.",
    }),
    makeCase("ig-3", "REG-IG-003", {
      channel: "Instagram DM",
      title: "Validate Ticket Events (Schedule, Trigger, Tags)",
      precondition: "Ticket created in REG-IG-001",
      steps: "1. Open ticket events.\n2. Check Schedule, Trigger, and Tags.",
      expected: "Schedule is Non Voice Interaction, Trigger Assign tickets from Non-Voice Interaction fired, and Tags include non-voice, auto-routing.",
    }),
    makeCase("igc-1", "REG-IGC-001", {
      channel: "Instagram Comment",
      title: "Auto-create ticket from Instagram Post Comment",
      testData: "URL: https://www.instagram.com/p/DemoPost123/\nZendesk URL: https://bankislamsupport1796967976.zendesk.com",
      steps: "1. Customer posts a comment on the Instagram post.",
      expected: "Ticket is automatically created with Instagram Comment channel.",
    }),
    makeCase("igc-2", "REG-IGC-002", {
      channel: "Instagram Comment",
      title: "Escalation to On Hold for Instagram Comment",
      steps: "1. Agent determines non-FCR.\n2. Agent fills Escalation Form fields.\n3. Agent sets ticket On Hold.",
      expected: "Escalation is saved and ticket moves to On Hold.",
    }),
    makeCase("email-1", "REG-EM-001", {
      channel: "Email",
      title: "Auto-create ticket from Email inquiry",
      testData: "Recipient: support@bankislam.example.test\nZendesk URL: https://bankislamsupport1796967976.zendesk.com",
      steps: "1. Customer sends a new email inquiry.",
      expected: "Ticket is automatically created with Email channel.",
    }),
    makeCase("wf-1", "REG-WF-001", {
      channel: "Web Form",
      title: "Auto-create ticket from Help Center Web Form",
      testData: "URL: https://bankislamsupport1796967976.zendesk.com/hc/en-us/requests/new",
      steps: "1. Customer submits the web form inquiry.",
      expected: "Ticket is automatically created in Zendesk.",
    }),
  ];

  const prepared = await prepareLibraryCases(
    crossModuleCases,
    "project-2",
    undefined,
    {
      deterministicOnly: true,
      projectContextCases: crossModuleCases,
      connectedZendeskSite: "bankislamsupport1796967976",
    },
  );

  for (const result of prepared) {
    const item = crossModuleCases.find(c => c.id === result.id)!;
    assert.equal(
      result.status,
      "READY",
      `${item.case_key} (${item.content.channel}) was ${result.status}: ${JSON.stringify(result.reasons)}`,
    );
  }

  // Verify 2-agent Transfer Only detection works for Instagram as well as Facebook
  const authReq = detectCaseListAuthRequirements([crossModuleCases[1]!.content]);
  assert.equal(authReq.requiresZendeskTransferAgent, true);
  assert.equal(authReq.requiresStrictBrowserSession, true);
});

test("findMissingDynamicDependency allows independent workflows isolated and blocks dependent cases with Complete run setup message", () => {
  // Independent workflows run isolated (no prompt)
  for (const independentKey of ["REG-S1-3-036", "REG-S1-3-045", "REG-S1-3-046", "REG-S1-3-048", "REG-S1-3-057", "REG-S1-3-060", "REG-S1-3-061"]) {
    const target = ALL_17_FACEBOOK_CASES.find(c => c.case_key === independentKey)!;
    const missing = findMissingDynamicDependency([target], ALL_17_FACEBOOK_CASES);
    assert.equal(missing, null, `Independent case ${independentKey} should run isolated, got: ${missing?.message}`);
  }

  // Dependent Facebook Post follow-ups MUST require REG-S1-3-035 when run isolated
  for (const depKey of ["REG-S1-3-042", "REG-S1-3-044"]) {
    const target = ALL_17_FACEBOOK_CASES.find(c => c.case_key === depKey)!;
    const missing = findMissingDynamicDependency([target], ALL_17_FACEBOOK_CASES);
    assert.equal(
      missing?.message,
      `Select REG-S1-3-035 together with ${depKey} to verify its ticket in the same run.`,
    );
    // And when selected together with REG-S1-3-035, it passes the guard!
    const together = findMissingDynamicDependency([FACEBOOK_POST_CREATOR, target], ALL_17_FACEBOOK_CASES);
    assert.equal(together, null);
  }

  // Dependent Facebook Messenger follow-ups MUST require REG-S1-3-047 when run isolated
  for (const depKey of ["REG-S1-3-049", "REG-S1-3-054", "REG-S1-3-056", "REG-S1-3-058", "REG-S1-3-059", "REG-S1-3-062", "REG-S1-3-063", "REG-S1-3-064", "REG-S1-3-065"]) {
    const target = ALL_17_FACEBOOK_CASES.find(c => c.case_key === depKey)!;
    const missing = findMissingDynamicDependency([target], ALL_17_FACEBOOK_CASES);
    assert.equal(
      missing?.message,
      `Select REG-S1-3-047 together with ${depKey} to verify its ticket in the same run.`,
    );
  }

  // Dependent Instagram follow-up MUST require REG-IG-001 when run isolated
  const igCreator = makeCase("ig-1", "REG-IG-001", {
    channel: "Instagram DM",
    title: "Create Instagram DM ticket",
    testData: "URL: https://www.instagram.com/bimb_test/",
    steps: "1. Customer sends an Instagram DM.",
    expected: "A new Zendesk ticket is automatically created.",
  });
  const igFollowUp = makeCase("ig-2", "REG-IG-002", {
    channel: "Instagram DM",
    title: "Validate Brand on Instagram DM ticket",
    precondition: "Ticket created in REG-IG-001",
    steps: "1. Check the Brand field in the left panel.",
    expected: "Brand should be Bank Islam.",
  });
  const igMissing = findMissingDynamicDependency([igFollowUp], [igCreator, igFollowUp]);
  assert.equal(igMissing?.message, "Select REG-IG-001 together with REG-IG-002 to verify its ticket in the same run.");
  assert.equal(findMissingDynamicDependency([igCreator, igFollowUp], [igCreator, igFollowUp]), null);

  // Verify universal ticket creator detection across all channels/modules (including abbreviated "IG comment" and future channels)
  const reg066 = {
    testCaseId: "REG-S1-3-066",
    channel: null,
    testScenario: "Auto-create ticket from IG comment",
    testSteps: "1. Customer leaves a comment on BIMB IG post.\n2. Agent validates Zendesk ticket creation.",
    expectedOutput: "Ticket is automatically created with correct requester/social handle, correct channel/source, and unique Ticket ID.",
  };
  assert.equal(inferDynamicChannel(reg066), "instagram_comment");
  assert.equal(isLikelyCreatorCase(reg066), true);

  assert.equal(isLikelyCreatorCase({
    testCaseId: "REG-S1-3-078",
    channel: "Instagram Direct Message",
    testScenario: "Validate auto-ticket creation from Instagram Direct Message.",
    testSteps: "1. Go to the BIMB testing Instagram Account.\n2. Message via Instagram Direct Message.",
    expectedOutput: "Ticket is automatically created with correct requester/Instagram profile, correct source/channel, and unique Ticket ID.",
  }), true);
  assert.equal(isLikelyCreatorCase({
    testCaseId: "REG-WA-001",
    channel: "WhatsApp",
    testScenario: "Auto-create ticket from WhatsApp message",
    testSteps: "1. Customer sends a WhatsApp message to BIMB support.",
    expectedOutput: "Ticket is automatically created in Zendesk.",
  }), true);
  assert.equal(isLikelyCreatorCase({
    testCaseId: "REG-EM-001",
    channel: "Email",
    testScenario: "Auto-create ticket from customer email",
    testSteps: "1. Send email using Test Data.",
    expectedOutput: "Ticket is created in Zendesk.",
  }), true);
  assert.equal(isLikelyCreatorCase({
    testCaseId: "REG-S1-3-081",
    channel: "Instagram Direct Message",
    testScenario: "Validate ticket appears in the correct Instagram view.",
    testSteps: "1. Open Views.\n2. Locate the Instagram ticket in New (DM) view.",
    expectedOutput: "Ticket appears in New (DM) view.",
  }), false);
});

test("missing dynamic channel destination URL produces an interactive browserQuestion input and clears once saved", async () => {
  const igDmRouting = makeCase("ig-dm-routing", "REG-S1-3-079", {
    channel: "Instagram Direct Message",
    title: "Validate that Online agent status enables Omnichannel assignment for Instagram DM",
    steps: "1. Set agent status to Online\n2. Customer sends Instagram Direct Message\n3. Wait for Omnichannel notification\n4. Open assigned ticket",
    expected: "Ticket is assigned to Online eligible agent per capacity and skill rules.",
  });

  const [needsUrl] = await prepareLibraryCases([igDmRouting], undefined, undefined, {
    deterministicOnly: true,
    connectedZendeskSite: "bankislam",
    projectContextCases: [igDmRouting],
  });
  assert.equal(needsUrl?.status, "NEEDS_CLARIFICATION");
  assert.deepEqual(needsUrl?.browserQuestions, [
    {
      field: "URL",
      prompt: "Enter the test destination URL for Instagram DM.",
      sharedKey: "channel:instagram_dm",
    },
  ]);

  const withUrl = {
    ...igDmRouting,
    current_version: 2,
    content: {
      ...igDmRouting.content,
      testData: "URL: https://www.instagram.com/direct/t/1784123456/",
    },
  };
  const [ready] = await prepareLibraryCases([withUrl], undefined, undefined, {
    deterministicOnly: true,
    connectedZendeskSite: "bankislam",
    projectContextCases: [withUrl],
  });
  assert.equal(ready?.status, "READY", JSON.stringify(ready?.reasons));
});

test("dynamic shared setup configures Instagram DM, Instagram Comment, Email, and follow-up links once for all matching cases", async () => {
  const igDmCreator = makeCase("ig-dm-1", "REG-S1-3-078", {
    channel: "Instagram Direct Message",
    title: "Validate auto-ticket creation from Instagram Direct Message.",
    steps: "1. Go to the BIMB testing Instagram Account.\n2. Message via Instagram Direct Message.",
    expected: "Ticket is automatically created with correct requester/Instagram profile, correct source/channel, and unique Ticket ID.",
  });
  const igDmRouting = makeCase("ig-dm-2", "REG-S1-3-079", {
    channel: "Instagram Direct Message",
    title: "Validate Online agent status enables Omnichannel assignment for Instagram DM",
    steps: "1. Set agent status to Online\n2. Customer sends Instagram Direct Message\n3. Wait for Omnichannel notification\n4. Open assigned ticket",
    expected: "Ticket is assigned to Online eligible agent per capacity and skill rules.",
  });
  const igDmReply = makeCase("ig-dm-3", "REG-S1-3-091", {
    channel: "Instagram Direct Message",
    title: "Validate agent can send first public response through Instagram Direct Message",
    steps: "1. Open assigned ticket.\n2. Type a public response.\n3. Send the reply.\n4. Check customer Instagram DM conversation.",
    expected: "Public reply is sent to customer Instagram DM.",
  });
  const igDmBrand = makeCase("ig-dm-4", "REG-S1-3-082", {
    channel: "Instagram Direct Message",
    title: "Validate Brand field on Instagram DM ticket",
    precondition: "Ticket created in REG-S1-3-078",
    steps: "1. Check Brand field in the left panel.",
    expected: "Brand should be Bank Islam.",
  });
  const igCommentCreator = makeCase("ig-c-1", "REG-S1-3-066", {
    channel: "Instagram Comment",
    title: "Auto-create ticket from IG comment",
    steps: "1. Customer leaves a comment on BIMB IG post.\n2. Agent validates Zendesk ticket creation.",
    expected: "Ticket is automatically created with correct requester/social handle, correct channel/source, and unique Ticket ID.",
  });
  const emailCreator = makeCase("em-1", "REG-EM-001", {
    channel: "Email",
    title: "Auto-create ticket from customer email",
    steps: "1. Customer sends a new email to support.",
    expected: "Ticket is automatically created in Zendesk.",
  });

  const allCases = [igDmCreator, igDmRouting, igDmReply, igDmBrand, igCommentCreator, emailCreator];
  const rows = collectSharedSetupRows(allCases, "", "bankislam");

  const channelsWithDest = new Set(rows.filter(r => r.needsDestination !== null).map(r => r.channel));
  assert.ok(channelsWithDest.has("instagram_dm"), "instagram_dm should have shared destination");
  assert.ok(channelsWithDest.has("instagram_comment"), "instagram_comment should have shared destination");
  assert.ok(channelsWithDest.has("email"), "email should have shared destination");

  const igDmRows = rows.filter(r => r.channel === "instagram_dm" && r.needsDestination === "url");
  assert.deepEqual(igDmRows.map(r => r.item.case_key), ["REG-S1-3-078", "REG-S1-3-079", "REG-S1-3-091"]);

  const followUpRow = rows.find(r => r.item.case_key === "REG-S1-3-082");
  assert.equal(followUpRow?.isFollowUp, true);
  assert.equal(followUpRow?.currentSourceCase, "REG-S1-3-078");

  const { updates } = buildSharedSetupUpdates(rows, {
    zendeskUrl: "https://bankislam.zendesk.com",
    channelDestinations: {
      instagram_dm: "https://www.instagram.com/direct/t/1784123456/",
      instagram_comment: "https://www.instagram.com/p/BIMBPOST123/",
    },
    emailRecipient: "support-test@bankislam.example",
    messages: {},
    sources: { [igDmBrand.id]: "REG-S1-3-078" },
    overrides: {},
  });

  assert.ok(updates.has(igDmCreator.id));
  assert.ok(updates.has(igDmRouting.id));
  assert.ok(updates.has(igDmReply.id));
  assert.ok(updates.has(igCommentCreator.id));
  assert.ok(updates.has(emailCreator.id));

  const updatedCases = allCases.map(item => {
    const next = updates.get(item.id);
    return next ? { ...item, current_version: item.current_version + 1, content: next } : item;
  });

  const prepared = await prepareLibraryCases(updatedCases, undefined, undefined, {
    deterministicOnly: true,
    connectedZendeskSite: "bankislam",
    projectContextCases: updatedCases,
  });
  for (const result of prepared) {
    const item = updatedCases.find(c => c.id === result.id)!;
    assert.equal(result.status, "READY", `${item.case_key} was ${result.status}: ${JSON.stringify(result.reasons)}`);
  }
});

test("REG-S1-3-087 Validate Skills field prepares dynamically without Zendesk keyword in row and extracts 'Social Media' skill", async () => {
  const igCreator = makeCase("ig-078", "REG-S1-3-078", {
    channel: "Instagram Direct Message",
    title: "Validate auto-ticket creation from Instagram Direct Message.",
    testData: "URL: https://www.instagram.com/direct/t/1784123456/",
    steps: "1. Go to the BIMB testing Instagram Account.\n2. Message via Instagram Direct Message.",
    expected: "Ticket is automatically created with correct requester/Instagram profile, correct source/channel, and unique Ticket ID.",
  });
  // Exact wording from REG-S1-3-087 with NO "Zendesk" or "ticket" keyword in the row at all
  const reg087Unlinked = makeCase("ig-087", "REG-S1-3-087", {
    channel: "",
    title: "Validate Skills field.",
    steps: "1. Check the Skills field in the left panel.",
    expected: "Social Media skill is automatically added.",
  });

  // 1) When unlinked and no channel creator match, asks cleanly for Ticket reference (NOT bogus customer URL or legacy AI error)
  const [unlinked] = await prepareLibraryCases([reg087Unlinked], undefined, undefined, {
    deterministicOnly: true,
    connectedZendeskSite: "bankislam",
    projectContextCases: [reg087Unlinked],
  });
  assert.equal(unlinked?.status, "NEEDS_CLARIFICATION");
  assert.deepEqual(unlinked?.browserQuestions, [
    {
      field: "Ticket reference",
      prompt: "Enter the Zendesk ticket ID or select the case that created it.",
    },
  ]);

  // 2) Once linked to REG-S1-3-078, prepares to READY and asserts skills = "Social Media" (NOT "automatically added")
  const reg087Linked = {
    ...reg087Unlinked,
    current_version: 2,
    content: {
      ...reg087Unlinked.content,
      testData: "Ticket source case: REG-S1-3-078",
    },
  };
  const [ready] = await prepareLibraryCases([reg087Linked], undefined, undefined, {
    deterministicOnly: true,
    connectedZendeskSite: "bankislam",
    projectContextCases: [igCreator, reg087Linked],
  });
  assert.equal(ready?.status, "READY", JSON.stringify(ready?.reasons));
  assert.deepEqual(ready?.assertions, ["skills = Social Media"]);
  assert.ok(ready?.actions?.some(a => a.includes("Use verified ticket from REG-S1-3-078")));
});
