import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import { ensure } from "./zendesk-routing.ts";

export async function resolveSemanticTarget(page: Page, target: string, role?: string): Promise<Locator> {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactRegex = new RegExp(`^${escaped}$`, "i");
  const partialRegex = new RegExp(escaped, "i");

  if (role) {
    const byRole = page.getByRole(role as Parameters<Page["getByRole"]>[0], { name: exactRegex }).filter({ visible: true });
    if (await byRole.count() > 0) return byRole.first();
    const byRolePartial = page.getByRole(role as Parameters<Page["getByRole"]>[0], { name: partialRegex }).filter({ visible: true });
    if (await byRolePartial.count() > 0) return byRolePartial.first();
  }

  const byLabel = page.getByLabel(exactRegex).filter({ visible: true });
  if (await byLabel.count() > 0) return byLabel.first();

  const byPlaceholder = page.getByPlaceholder(partialRegex).filter({ visible: true });
  if (await byPlaceholder.count() > 0) return byPlaceholder.first();

  const byButton = page.getByRole("button", { name: exactRegex })
    .or(page.getByRole("link", { name: exactRegex }))
    .or(page.getByRole("tab", { name: exactRegex }))
    .or(page.getByRole("menuitem", { name: exactRegex }))
    .filter({ visible: true });
  if (await byButton.count() > 0) return byButton.first();

  const byText = page.getByText(exactRegex).filter({ visible: true });
  if (await byText.count() > 0) return byText.first();

  return page.getByText(partialRegex).filter({ visible: true }).first();
}

export async function scrollToCenter(locator: Locator): Promise<void> {
  await locator.evaluate(el => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
  }).catch(() => undefined);
}

export async function readZendeskFieldUiValue(control: Locator): Promise<string> {
  const tagName = await control.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return ((await control.inputValue().catch(() => "")) || "").trim();
  }
  return ((await control.innerText().catch(() => "")) || "").trim();
}

export async function setZendeskFieldInUi(
  page: Page,
  fieldTitle: string,
  value: string,
  timeout: number,
  signal?: AbortSignal,
  opts?: { skipIfPopulated?: boolean; allowFirstOption?: boolean },
): Promise<boolean> {
  const escaped = fieldTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const labelRegex = new RegExp(`^${escaped}\\s*\\*?$`, "i");
  const control = page.getByLabel(labelRegex)
    .or(page.locator(`[aria-label="${fieldTitle}" i]`))
    .filter({ visible: true })
    .first();

  if (!await control.isVisible({ timeout: Math.min(timeout, 2500) }).catch(() => false)) {
    return false;
  }

  // Center the field in the scrollable left panel so the sticky bottom "Apply macro" bar never covers it
  await scrollToCenter(control);
  await delay(150, undefined, { signal });

  if (opts?.skipIfPopulated) {
    const existingUi = await readZendeskFieldUiValue(control);
    if (existingUi && existingUi !== "-" && existingUi !== "--" && !/^select\b/i.test(existingUi)) {
      return false;
    }
  }

  const tagName = await control.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
  const roleAttr = (await control.getAttribute("role").catch(() => "")) ?? "";
  const inputType = (await control.getAttribute("type").catch(() => "")) ?? "";
  const hasPopup = await control.getAttribute("aria-haspopup").catch(() => null);

  if (tagName === "select") {
    await control.selectOption({ label: value }, { timeout: Math.min(timeout, 5000) }).catch(async () => {
      await control.selectOption(value, { timeout: Math.min(timeout, 5000) });
    });
    return true;
  }

  if (tagName === "input" && (inputType === "checkbox" || roleAttr === "checkbox")) {
    const desired = /^(?:true|yes|1|checked|on)$/i.test(value);
    const current = await control.isChecked().catch(() => false);
    if (desired !== current) await control.click({ timeout: Math.min(timeout, 5000) });
    return true;
  }

  const isDropdown = roleAttr === "combobox"
    || tagName === "button"
    || Boolean(hasPopup)
    || (tagName !== "input" && tagName !== "textarea");

  if (isDropdown) {
    const clicked = await control.click({ timeout: Math.min(timeout, 5000) }).then(() => true).catch(async () => {
      await scrollToCenter(control);
      return control.click({ force: true, timeout: Math.min(timeout, 4000) }).then(() => true).catch(() => false);
    });
    if (!clicked) return false;
    await delay(250, undefined, { signal });

    // Walk nested "::" Zendesk option paths segment-by-segment
    const segments = value.split("::").map(s => s.trim()).filter(Boolean);
    let selectedAny = false;
    for (const seg of segments) {
      const segRegex = new RegExp(`^${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
      const option = page.getByRole("option", { name: segRegex })
        .or(page.getByRole("menuitem", { name: segRegex }))
        .or(page.locator('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"]').filter({ hasText: segRegex }))
        .filter({ visible: true })
        .first();
      if (await option.isVisible({ timeout: 2000 }).catch(() => false)) {
        await option.click({ timeout: Math.min(timeout, 4000) });
        selectedAny = true;
        await delay(250, undefined, { signal });
      } else {
        selectedAny = false;
        break;
      }
    }

    if (selectedAny) return true;

    // Auto-pick fallback for required Zendesk dropdowns (walks nested submenus up to 4 levels)
    if (opts?.allowFirstOption) {
      for (let depth = 0; depth < 4; depth++) {
        const listbox = page.locator('[role="listbox"]:visible, [role="menu"]:visible').last();
        if (!await listbox.isVisible({ timeout: 1000 }).catch(() => false)) break;
        const candidates = listbox.locator('[role="option"]:visible, [role="menuitem"]:visible');
        const count = await candidates.count().catch(() => 0);
        let picked = false;
        for (let i = 0; i < Math.min(count, 12); i++) {
          const opt = candidates.nth(i);
          const txt = ((await opt.innerText().catch(() => "")) || "").trim();
          if (!txt || txt === "-" || txt === "--" || /^back$/i.test(txt)) continue;
          await opt.click({ timeout: Math.min(timeout, 4000) }).catch(() => undefined);
          picked = true;
          await delay(250, undefined, { signal });
          break;
        }
        if (!picked) break;
        // Stop once the dropdown closed (leaf option was selected)
        if (!await listbox.isVisible({ timeout: 400 }).catch(() => false)) {
          return true;
        }
      }
    }

    // Close menu so it never stays open blocking other controls
    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(150, undefined, { signal });
    return false;
  }

  await control.fill(value, { timeout: Math.min(timeout, 5000) });
  await delay(150, undefined, { signal });
  return true;
}

export async function switchComposerToPublicReply(
  page: Page,
  timeout: number,
  signal?: AbortSignal,
): Promise<boolean> {
  // Dismiss any lingering dropdown/macro popup before touching the composer switcher
  if (await page.locator('[role="listbox"]:visible, [role="menu"]:visible').first().isVisible({ timeout: 250 }).catch(() => false)) {
    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(200, undefined, { signal });
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const switcher = page.locator([
      '[data-test-id="omnicomposer-channel-switcher-button"]',
      '[data-test-id*="channel-switcher"]',
      'button[aria-label*="Internal note" i]',
      '[role="button"][aria-label*="Internal note" i]',
    ].join(", "))
      .or(page.getByRole("button", { name: /internal\s+note/i }))
      .or(page.getByText("Internal note", { exact: true }))
      .filter({ visible: true })
      .first();

    if (!await switcher.isVisible({ timeout: 2000 }).catch(() => false)) {
      // Check legacy Zendesk "Public reply" tab button if present
      const publicTab = page.getByRole("button", { name: /public\s+reply/i })
        .or(page.getByRole("tab", { name: /public\s+reply/i }))
        .filter({ visible: true })
        .first();
      if (await publicTab.isVisible({ timeout: 1000 }).catch(() => false)) {
        await publicTab.click({ timeout: Math.min(timeout, 4000) }).catch(() => undefined);
        await delay(250, undefined, { signal });
      }
      return true;
    }

    const currentLabel = (
      (await switcher.innerText().catch(() => ""))
      || (await switcher.getAttribute("aria-label").catch(() => ""))
      || ""
    ).trim();

    // Already on a public channel (not Internal note)
    if (currentLabel && !/internal\s+note/i.test(currentLabel)) {
      return true;
    }

    await scrollToCenter(switcher);
    await switcher.click({ timeout: Math.min(timeout, 5000) });
    await delay(350, undefined, { signal });

    // Pick ANY visible dropdown item that is NOT "Internal note" (universal across all channels!)
    const menuItems = page.locator([
      '[role="menu"]:visible [role="menuitem"]:visible',
      '[role="menu"]:visible [role="menuitemradio"]:visible',
      '[role="listbox"]:visible [role="option"]:visible',
      '[data-garden-id="dropdowns.menu"]:visible [data-garden-id="dropdowns.item"]:visible',
      '[data-garden-id="dropdowns.menu"]:visible li:visible',
      '[role="menu"]:visible li:visible',
    ].join(", "));

    const count = await menuItems.count().catch(() => 0);
    let chosenIdx = -1;
    let preferredIdx = -1;
    for (let i = 0; i < Math.min(count, 20); i++) {
      const text = ((await menuItems.nth(i).innerText().catch(() => "")) || "").trim();
      if (!text || /internal\s+note/i.test(text)) continue;
      if (chosenIdx < 0) chosenIdx = i;
      if (preferredIdx < 0 && /public\s+reply|facebook|messenger|instagram|email|messaging|chat|whatsapp|sms|twitter|web/i.test(text)) {
        preferredIdx = i;
      }
    }

    const targetIdx = preferredIdx >= 0 ? preferredIdx : chosenIdx;
    if (targetIdx >= 0) {
      await menuItems.nth(targetIdx).click({ timeout: Math.min(timeout, 4000) });
      await delay(350, undefined, { signal });
      return true;
    }

    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(200, undefined, { signal });
  }
  return false;
}

export async function fillVisibleAsteriskRequiredFields(
  page: Page,
  timeout: number,
  signal?: AbortSignal,
  overrides?: Record<string, string>,
): Promise<number> {
  const skipTitles = new Set(["assignee", "requester", "group", "status", "type", "subject", "description", "followers", "tags"]);
  let filled = 0;
  for (let pass = 0; pass < 3; pass++) {
    const labels = await page.locator('label:visible').evaluateAll(elements =>
      elements
        .map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter(text => text.endsWith("*") && text.length > 1 && text.length < 80),
    ).catch(() => [] as string[]);

    let filledThisPass = 0;
    for (const rawLabel of [...new Set(labels)]) {
      const title = rawLabel.replace(/\*+$/, "").trim();
      if (!title || skipTitles.has(title.toLowerCase())) continue;
      const overrideVal = overrides?.[title];
      const changed = await setZendeskFieldInUi(
        page,
        title,
        overrideVal || "QA Automated",
        timeout,
        signal,
        { skipIfPopulated: true, allowFirstOption: !overrideVal },
      );
      if (changed) {
        filled += 1;
        filledThisPass += 1;
      }
    }
    if (filledThisPass === 0) break;
    await delay(300, undefined, { signal });
  }
  return filled;
}

export async function extractMissingRequiredFieldFromBanner(page: Page): Promise<string | undefined> {
  const text = await page.locator('[role="alert"]:visible, [data-garden-id="notifications.alert"]:visible, [class*="error"]:visible, [class*="validation"]:visible')
    .evaluateAll(elements => elements.map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim()).join("\n"))
    .catch(() => "");
  const match = text.match(/["“]([^"”]{1,80})["”]\s*(?:needed|is\s+required|required)/i)
    ?? text.match(/\b([A-Za-z][A-Za-z0-9 /_-]{1,60})\s+(?:is\s+required|needed)\b/i);
  if (match?.[1]?.trim()) return match[1].trim();

  // Fallback: check any visible text matching `"<Field>" needed`
  const neededBanner = page.getByText(/["“][^"”]{1,80}["”]\s*needed/i).filter({ visible: true }).first();
  if (await neededBanner.isVisible({ timeout: 400 }).catch(() => false)) {
    const bannerText = ((await neededBanner.innerText().catch(() => "")) || "").trim();
    return bannerText.match(/["“]([^"”]{1,80})["”]\s*needed/i)?.[1]?.trim();
  }
  return undefined;
}

export async function submitZendeskTicketWithStatus(
  page: Page,
  desiredStatus: "new" | "open" | "pending" | "hold" | "solved" | "closed",
  timeout: number,
  signal?: AbortSignal,
): Promise<void> {
  const statusLabels: Record<typeof desiredStatus, RegExp> = {
    new: /submit as new/i,
    open: /submit as open/i,
    pending: /submit as pending/i,
    hold: /submit as on[- ]?hold/i,
    solved: /submit as solved/i,
    closed: /submit as closed/i,
  };
  const menuLabels: Record<typeof desiredStatus, RegExp> = {
    new: /^new$/i,
    open: /^open$/i,
    pending: /^pending$/i,
    hold: /^on[- ]?hold$/i,
    solved: /^solved$/i,
    closed: /^closed$/i,
  };

  const clickSubmitOnce = async () => {
    const directSubmit = page.getByRole("button", { name: statusLabels[desiredStatus] })
      .filter({ visible: true })
      .first();
    if (await directSubmit.isVisible({ timeout: 2000 }).catch(() => false)) {
      await directSubmit.click({ timeout });
      await delay(1200, undefined, { signal });
      return;
    }

    const splitToggle = page.locator([
      '[data-test-id="submit_button-menu-button"]',
      'button[aria-label*="Submit options" i]',
      'button[aria-label*="status" i][aria-haspopup="true"]',
    ].join(", "))
      .or(page.getByRole("button", { name: /submit as /i }).locator("xpath=following-sibling::button[1]"))
      .filter({ visible: true })
      .first();

    if (await splitToggle.isVisible({ timeout: 4000 }).catch(() => false)) {
      await splitToggle.click({ timeout });
      const menuItem = page.getByRole("menuitem", { name: menuLabels[desiredStatus] })
        .or(page.getByRole("option", { name: menuLabels[desiredStatus] }))
        .or(page.getByText(menuLabels[desiredStatus]))
        .filter({ visible: true })
        .first();

      if (await menuItem.isVisible({ timeout: 3000 }).catch(() => false)) {
        await menuItem.click({ timeout });
        await delay(1200, undefined, { signal });
        return;
      }

      if (desiredStatus === "closed") {
        const solvedItem = page.getByRole("menuitem", { name: /^solved$/i })
          .or(page.getByRole("option", { name: /^solved$/i }))
          .filter({ visible: true })
          .first();
        if (await solvedItem.isVisible({ timeout: 2000 }).catch(() => false)) {
          await solvedItem.click({ timeout });
          await delay(1200, undefined, { signal });
          return;
        }
      }
    }

    const fallbackSubmit = page.getByRole("button", { name: /^submit(?:\s+as\s+.+)?$/i })
      .filter({ visible: true })
      .first();
    await fallbackSubmit.waitFor({ state: "visible", timeout });
    await fallbackSubmit.click({ timeout });
    await delay(1200, undefined, { signal });
  };

  for (let submitAttempt = 0; submitAttempt < 4; submitAttempt++) {
    await clickSubmitOnce();
    const missingField = await extractMissingRequiredFieldFromBanner(page);
    if (!missingField) return;
    if (/^assignee$/i.test(missingField)) {
      const takeIt = page.getByRole("button", { name: /^take it$/i })
        .or(page.getByText("take it", { exact: true }))
        .filter({ visible: true })
        .first();
      if (await takeIt.isVisible({ timeout: 1500 }).catch(() => false)) {
        await scrollToCenter(takeIt);
        await takeIt.click({ timeout: 4000 }).catch(() => undefined);
        await delay(300, undefined, { signal });
        continue;
      }
    }
    const fixed = await setZendeskFieldInUi(page, missingField, "QA Automated", timeout, signal, {
      allowFirstOption: true,
    });
    if (!fixed) return;
  }
}

