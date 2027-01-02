import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import { browserAccountForDynamicChannel, type DynamicChannel } from "../conversion/utils/dynamic-workflow.js";
import { facebookMessagesUrl, facebookMessengerThreadId } from "./browser-account-session.js";
import { assertApprovedUrl } from "./browser.js";
import { sendEmailViaSmtp, waitForEmailReplyViaImap } from "./email.js";
import { facebookPost, isSameFacebookPost } from "./facebook-page.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SubmittedTicketLookupError(message);
}

async function withIsolatedChannelPage<T>(
  page: Page,
  channel: DynamicChannel,
  url: string,
  options: RunnerOptions,
  fn: (customerPage: Page) => Promise<T>,
): Promise<T> {
  assertApprovedUrl(url, options.origins);
  const provider = browserAccountForDynamicChannel(channel);
  const browser = page.context().browser();
  const storageState = provider ? options.browserAccountStorageStates?.[provider] : undefined;
  if (provider) {
    ensure(browser && storageState, `Connect the ${provider.charAt(0).toUpperCase() + provider.slice(1)} test customer account before running this workflow.`);
  }
  const context = browser
    ? await browser.newContext(storageState ? { storageState } : {})
    : page.context();
  const separateContext = context !== page.context();
  let customer: Page | undefined;
  try {
    customer = await context.newPage();
    await customer.route("**/*", route => {
      const req = route.request();
      if (req.isNavigationRequest() && !options.origins.has(new URL(req.url()).origin)) return route.abort();
      return route.continue();
    });
    await customer.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeout });
    return await fn(customer);
  } finally {
    if (separateContext) await context.close();
    else await customer?.close();
  }
}

async function dismissBlockingDialogOverlay(page: Page, timeout: number): Promise<void> {
  const closeButtons = page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true });
  const idx = await closeButtons.evaluateAll(elements => {
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]!;
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      if (el.closest('[role="banner"], header, nav')) continue;
      const dialog = el.closest('[role="dialog"], dialog');
      if (dialog && dialog.querySelector('[contenteditable="true"]')) continue;
      if (box.left >= -2 && box.left <= 12 && box.top >= -2 && box.top <= 12) return i;
    }
    return -1;
  }).catch(() => -1);
  if (idx >= 0) {
    await closeButtons.nth(idx).click({ timeout: Math.min(timeout, 2000) }).catch(() => undefined);
  }
}

export async function sendCustomerInteraction(
  page: Page,
  input: {
    channel: DynamicChannel;
    url?: string | undefined;
    message: string;
    reference?: string | undefined;
    recipient?: string | undefined;
    subject?: string | undefined;
  },
  options: RunnerOptions,
): Promise<string> {
  const { channel, message, reference, recipient, subject } = input;
  const timeout = options.timeout;

  if (channel === "email") {
    const recipientAddr = recipient?.trim() ?? "";
    ensure(recipientAddr, "Configure a test recipient email address in Test Data.");
    ensure(options.emailConfig, "Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before sending emails.");
    const emailSubject = subject?.trim()
      ? (reference && !subject.includes(reference) ? `${subject.trim()} ${reference}` : subject.trim())
      : `QA Automated Ticket ${reference ?? ""}`.trim();
    const sent = await sendEmailViaSmtp(options.emailConfig, {
      to: recipientAddr,
      subject: emailSubject,
      body: message,
      ...(options.allowedEmailRecipients ? { allowedRecipientsCsv: options.allowedEmailRecipients } : {}),
    });
    return `Sent email to ${recipientAddr} (${sent.messageId})`;
  }

  const rawUrl = input.url?.trim();
  ensure(rawUrl, `Provide a test destination URL for ${channel.replace(/_/g, " ")}.`);

  if (channel === "facebook_post") {
    ensure(facebookPost(rawUrl), "Enter a direct Facebook post permalink.");
    await withIsolatedChannelPage(page, channel, rawUrl, options, async customer => {
      await dismissBlockingDialogOverlay(customer, timeout);
      const editable = customer.locator('[contenteditable="true"]:visible');
      const composer = customer.getByRole("textbox", { name: /^(?:write|leave|add|type) a (?:public )?comment|^comment(?: as |$)/i })
        .or(customer.locator('[aria-placeholder*="comment" i], [data-placeholder*="comment" i]'))
        .and(editable)
        .first();
      if (!await composer.isVisible({ timeout: Math.min(timeout, 5000) }).catch(() => false)) {
        const openBtn = customer.getByRole("button", { name: /^(?:Comment(?: as .+)?|Leave a comment|Write a comment|Add a comment)$/i }).filter({ visible: true }).first();
        if (await openBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await dismissBlockingDialogOverlay(customer, timeout);
          await openBtn.click({ timeout });
        }
      }
      await composer.waitFor({ state: "visible", timeout });
      await dismissBlockingDialogOverlay(customer, timeout);
      await composer.fill(message, { timeout });
      await composer.press("Enter", { timeout });
      await customer.getByText(message, { exact: true }).filter({ visible: true })
        .and(customer.locator(':not([contenteditable="true"], [contenteditable="true"] *)'))
        .first()
        .waitFor({ state: "visible", timeout });
    });
    return "Posted Facebook comment";
  }

  if (channel === "facebook_messenger") {
    const threadUrl = facebookMessagesUrl(rawUrl, options.origins);
    ensure(facebookMessengerThreadId(threadUrl), "Enter a direct Facebook Messenger conversation URL.");
    await withIsolatedChannelPage(page, channel, threadUrl, options, async customer => {
      const composer = customer.locator('[contenteditable="true"][role="textbox"]:visible').first();
      await composer.waitFor({ state: "visible", timeout });
      await composer.fill(message, { timeout });
      await composer.press("Enter", { timeout });
      await customer.getByText(message, { exact: true }).filter({ visible: true })
        .and(customer.locator(':not([contenteditable="true"], [contenteditable="true"] *)'))
        .first()
        .waitFor({ state: "visible", timeout });
    });
    return "Sent Facebook Messenger message";
  }

  if (channel === "instagram_dm") {
    await withIsolatedChannelPage(page, channel, rawUrl, options, async customer => {
      const isDirect = /\/direct\/t\//i.test(customer.url());
      if (!isDirect) {
        const msgBtn = customer.getByRole("button", { name: /^message$/i })
          .or(customer.getByText("Message", { exact: true }))
          .filter({ visible: true })
          .first();
        if (await msgBtn.isVisible({ timeout: Math.min(timeout, 6000) }).catch(() => false)) {
          await msgBtn.click({ timeout });
        }
      }
      const notNow = customer.getByRole("button", { name: /^not now$/i }).filter({ visible: true }).first();
      if (await notNow.isVisible({ timeout: 2000 }).catch(() => false)) {
        await notNow.click({ timeout: 2000 }).catch(() => undefined);
      }
      const composer = customer.locator('[contenteditable="true"][role="textbox"]:visible, textarea[placeholder*="Message" i]:visible').first();
      await composer.waitFor({ state: "visible", timeout });
      await composer.fill(message, { timeout });
      await composer.press("Enter", { timeout });
      await customer.getByText(message, { exact: true }).filter({ visible: true })
        .and(customer.locator(':not([contenteditable="true"], [contenteditable="true"] *)'))
        .first()
        .waitFor({ state: "visible", timeout });
    });
    return "Sent Instagram DM";
  }

  if (channel === "instagram_comment") {
    await withIsolatedChannelPage(page, channel, rawUrl, options, async customer => {
      const composer = customer.locator('textarea[aria-label*="comment" i]:visible, textarea[placeholder*="comment" i]:visible, [contenteditable="true"][aria-label*="comment" i]:visible').first();
      await composer.waitFor({ state: "visible", timeout });
      await composer.click({ timeout });
      await composer.fill(message, { timeout });
      const postBtn = customer.getByRole("button", { name: /^post$/i }).filter({ visible: true }).first();
      if (await postBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await postBtn.click({ timeout });
      } else {
        await composer.press("Enter", { timeout });
      }
      await customer.getByText(message, { exact: true }).filter({ visible: true })
        .and(customer.locator(':not(textarea, [contenteditable="true"], [contenteditable="true"] *)'))
        .first()
        .waitFor({ state: "visible", timeout });
    });
    return "Posted Instagram comment";
  }

  if (channel === "web_form") {
    await withIsolatedChannelPage(page, channel, rawUrl, options, async customer => {
      const subjectField = customer.getByLabel(/subject/i).filter({ visible: true }).first();
      if (await subjectField.isVisible({ timeout: 3000 }).catch(() => false)) {
        await subjectField.fill(subject || message, { timeout });
      }
      const descField = customer.getByLabel(/description|message|details|inquiry/i)
        .or(customer.locator('textarea:visible, [contenteditable="true"][role="textbox"]:visible'))
        .filter({ visible: true })
        .first();
      await descField.waitFor({ state: "visible", timeout });
      await descField.fill(message, { timeout });
      const submitBtn = customer.getByRole("button", { name: /^(?:submit|send|create)$/i }).filter({ visible: true }).first();
      await submitBtn.click({ timeout });
      await delay(1000, undefined, { signal: options.signal });
    });
    return "Submitted web form";
  }

  // Generic web chat / browser fallback
  await withIsolatedChannelPage(page, channel, rawUrl, options, async customer => {
    const composer = customer.locator('textarea:visible, [contenteditable="true"][role="textbox"]:visible, input[type="text"]:visible').last();
    await composer.waitFor({ state: "visible", timeout });
    await composer.fill(message, { timeout });
    await composer.press("Enter", { timeout });
  });
  return `Submitted ${channel} interaction`;
}

async function expandVisiblePostReplies(
  customer: Page,
  channel: DynamicChannel,
  timeout: number,
  signal?: AbortSignal,
): Promise<void> {
  if (channel === "facebook_post") {
    // Switch Facebook comment filter from "Most relevant" -> "Newest" or "All comments"
    const filterBtn = customer.getByRole("button", { name: /^most relevant$/i })
      .or(customer.getByText("Most relevant", { exact: true }))
      .filter({ visible: true })
      .first();
    if (await filterBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await filterBtn.click({ timeout: Math.min(timeout, 3000) }).catch(() => undefined);
      await delay(300, undefined, { signal });
      const allOrNewest = customer.getByRole("menuitem", { name: /^(?:all comments|newest)$/i })
        .or(customer.getByRole("menuitemradio", { name: /^(?:all comments|newest)$/i }))
        .or(customer.getByText(/^(?:All comments|Newest)$/i))
        .filter({ visible: true })
        .first();
      if (await allOrNewest.isVisible({ timeout: 1500 }).catch(() => false)) {
        await allOrNewest.click({ timeout: Math.min(timeout, 3000) }).catch(() => undefined);
        await delay(700, undefined, { signal });
      }
    }

    // Expand collapsed comment replies ("View 1 reply", "View more replies", "2 replies", etc.)
    const replyExpanders = customer.getByRole("button", { name: /(?:view(?:\s+all)?(?:\s+\d+)?\s+(?:more\s+)?(?:repl(?:y|ies)|comments?)|\b\d+\s+repl(?:y|ies)\b|replied\s*·)/i })
      .or(customer.getByText(/^(?:View(?:\s+all)?(?:\s+\d+)?\s+(?:more\s+)?(?:repl(?:y|ies)|comments?)|\d+\s+repl(?:y|ies))$/i))
      .filter({ visible: true });
    const count = await replyExpanders.count().catch(() => 0);
    for (let i = 0; i < Math.min(count, 6); i++) {
      signal?.throwIfAborted();
      await replyExpanders.nth(i).click({ timeout: 2000 }).catch(() => undefined);
      await delay(350, undefined, { signal });
    }
  } else if (channel === "instagram_comment") {
    const replyExpanders = customer.getByRole("button", { name: /view(?:\s+all)?(?:\s+\d+)?\s+repl(?:y|ies)/i })
      .or(customer.getByText(/view(?:\s+all)?(?:\s+\d+)?\s+repl(?:y|ies)/i))
      .filter({ visible: true });
    const count = await replyExpanders.count().catch(() => 0);
    for (let i = 0; i < Math.min(count, 4); i++) {
      signal?.throwIfAborted();
      await replyExpanders.nth(i).click({ timeout: 2000 }).catch(() => undefined);
      await delay(350, undefined, { signal });
    }
  }
}

export async function verifyCustomerReply(
  page: Page,
  input: {
    channel: DynamicChannel;
    url?: string | undefined;
    expectedReply: string;
    subject?: string | undefined;
  },
  options: RunnerOptions,
): Promise<string> {
  const { channel, expectedReply, subject } = input;
  if (channel === "email") {
    ensure(options.emailConfig, "Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before checking replies.");
    const matched = await waitForEmailReplyViaImap(options.emailConfig, {
      subject: subject || expectedReply,
      sentAfterMs: Date.now() - 120_000,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const body = `${matched.subject}\n${matched.text}`;
    ensure(body.includes(expectedReply), "Email inbox reply did not contain the expected agent response.");
    return "Verified agent reply in customer email inbox";
  }

  const rawUrl = input.url?.trim();
  ensure(rawUrl, `Provide the original ${channel.replace(/_/g, " ")} URL to verify customer delivery.`);
  const url = channel === "facebook_messenger" ? facebookMessagesUrl(rawUrl, options.origins) : rawUrl;

  return withIsolatedChannelPage(page, channel, url, options, async customer => {
    if (channel === "facebook_post") {
      ensure(isSameFacebookPost(customer.url(), url), "Facebook post URL changed during reply verification.");
    }
    if (channel === "instagram_dm" && !/\/direct\/t\//i.test(customer.url())) {
      const msgBtn = customer.getByRole("button", { name: /^message$/i }).filter({ visible: true }).first();
      if (await msgBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
        await msgBtn.click({ timeout: options.timeout });
      }
    }

    const published = customer.getByText(expectedReply, { exact: false }).filter({ visible: true })
      .and(customer.locator(':not(textarea, [contenteditable="true"], [contenteditable="true"] *)'))
      .first();

    // Zendesk -> Facebook/Instagram outbound comment sync can take 15-45s and may sit behind
    // "Most relevant" or collapsed "View replies" toggles; poll with reload + expansion up to 60s.
    const deadline = Date.now() + Math.max(options.timeout, 60_000);
    for (let round = 0; ; round++) {
      options.signal?.throwIfAborted();
      await dismissBlockingDialogOverlay(customer, options.timeout);
      if (await published.isVisible({ timeout: 2500 }).catch(() => false)) {
        return `Visible on customer ${channel.replace(/_/g, " ")} thread`;
      }
      await expandVisiblePostReplies(customer, channel, options.timeout, options.signal);
      if (await published.isVisible({ timeout: 3000 }).catch(() => false)) {
        return `Visible on customer ${channel.replace(/_/g, " ")} thread`;
      }
      if (Date.now() >= deadline) {
        throw new SubmittedTicketLookupError(
          `Expected public reply "${expectedReply}" was not visible on customer ${channel.replace(/_/g, " ")} within 60s.`,
        );
      }
      await delay(Math.min(5000, Math.max(1, deadline - Date.now())), undefined, { signal: options.signal });
      if (Date.now() < deadline) {
        await customer.reload({ waitUntil: "domcontentloaded", timeout: options.timeout }).catch(() => undefined);
      }
    }
  });
}

export async function submitCustomerCsat(
  page: Page,
  input: {
    channel: DynamicChannel;
    url?: string | undefined;
    rating: "good" | "bad";
    comment?: string | undefined;
  },
  options: RunnerOptions,
): Promise<{ ratingClicked: string; commentSubmitted: boolean }> {
  const rawUrl = input.url?.trim();
  ensure(rawUrl, `Provide the customer ${input.channel.replace(/_/g, " ")} URL to submit CSAT.`);
  const url = input.channel === "facebook_messenger" ? facebookMessagesUrl(rawUrl, options.origins) : rawUrl;
  const pattern = input.rating === "bad"
    ? /^(?:bad|bad,\s*i['’]?m\s*unsatisfied|unsatisfied|poor|no|negative|👎|1(?:\s*star)?)$/i
    : /^(?:good|good,\s*i['’]?m\s*satisfied|satisfied|great|yes|positive|👍|5(?:\s*stars?)?)$/i;

  return withIsolatedChannelPage(page, input.channel, url, options, async customer => {
    const btn = customer.getByRole("button", { name: pattern })
      .or(customer.getByRole("link", { name: pattern }))
      .filter({ visible: true })
      .last();
    await btn.waitFor({ state: "visible", timeout: options.timeout });
    const label = ((await btn.innerText().catch(() => "")) || input.rating).trim();
    await btn.click({ timeout: options.timeout });

    let commentSubmitted = false;
    if (input.comment?.trim()) {
      const box = customer.getByRole("textbox", { name: /comment|feedback|reason|tell us|message/i })
        .or(customer.locator('textarea:visible, [contenteditable="true"][role="textbox"]:visible'))
        .filter({ visible: true })
        .last();
      if (await box.isVisible({ timeout: Math.min(options.timeout, 5000) }).catch(() => false)) {
        await box.fill(input.comment.trim(), { timeout: options.timeout });
        const submit = customer.getByRole("button", { name: /^(?:submit|send|save|done)$/i }).filter({ visible: true }).last();
        if (await submit.isVisible({ timeout: 2000 }).catch(() => false)) {
          await submit.click({ timeout: options.timeout });
        } else {
          await box.press("Enter", { timeout: options.timeout });
        }
        commentSubmitted = true;
      }
    }
    return { ratingClicked: label, commentSubmitted };
  });
}
