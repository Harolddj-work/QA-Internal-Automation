import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { submitInstagramFcrReply, verifyClosedZendeskTicket, verifyInstagramFcrReply } from "../social-fcr.ts";
import { orderCasesBySubmissionDependency } from "../ticket-chaining.ts";
import { shouldRetryAttempt } from "../attempt-policy.ts";
import { executeAttempt, optionsFromEnv } from "../runner.ts";

const agent = "https://fixture.zendesk.com/agent/";
const ticketUrl = `${agent}tickets/12`;
const postUrl = "https://www.instagram.com/p/TestPost/";
const comment = "Example comment QA-ABCDEF";
const reply = "Hello from the Verification team.\n\nWe received your comment.";
const macro = ["Social Media", "English", "Verification", "Intro"];
const ticketFields = [
    { field: "Product", value: "TestProduct" },
    { field: "Type of Product", value: "TestTypeofProduct" },
    { field: "Customer Journey", value: "TestCustJourney" },
    { field: "Priority", value: "Low" },
    { field: "CIF Field", value: "Test" },
] as const;

test("the Social FCR grammar links both verifications to the reply and runs read-only ticket checks first", async () => {
    const open = "1. Navigate to the URL in Test Data\n2. Open matching Instagram post comment ticket in Zendesk Views using the linked sender";
    const cases = [
        ["B", `URL: ${postUrl}\nZendesk reply case: A`, "1. Navigate to the URL in Test Data\n2. Verify the linked Zendesk reply under the original Instagram comment", `URL is ${postUrl}`],
        ["C", `URL: ${agent}\nZendesk reply case: A`, "1. Navigate to the URL in Test Data\n2. Verify the linked Zendesk ticket is Closed", `URL contains ${agent}tickets/`],
        ["A", `URL: ${agent}\nInstagram send case: SENDER\nInstagram reply macro: ${macro.join(" > ")}\n${ticketFields.map(item => `${item.field}: ${item.value}`).join("\n")}`, `${open}\n3. Reply on Instagram using the macro in Test Data, fill the required ticket fields from Test Data, and submit as Closed`, `URL contains ${agent}tickets/`],
        ["CHANNEL", `URL: ${agent}\nInstagram send case: SENDER`, open, `URL contains ${agent}tickets/`],
        ["SENDER", `URL: ${postUrl}\nMessage text: ${comment}`, "1. Go to post URL.\n2. Leave a comment using Message text from Test Data", "The posted comment is visible"],
    ].map(([testCaseId, testData, testSteps, expectedOutput], index) => ({
        testCaseId, testData, testSteps, expectedOutput, sourceRow: index + 2, sourceSheet: "Cases", channel: "Web", classification: "READY_FOR_PLANNING",
    }));
    for (const browserMode of ["strict", "legacy"]) {
        const { instructions } = await convertPipelineData({ cases }, undefined, undefined, undefined, { deterministicOnly: true, browserMode });
        assert.equal(instructions.length, cases.length);
        assert.ok(instructions.every(plan => plan.status === "READY"), JSON.stringify(instructions.filter(plan => plan.status !== "READY")));
        assert.deepEqual(orderCasesBySubmissionDependency(instructions).map(plan => plan.testCaseId), ["SENDER", "CHANNEL", "A", "B", "C"]);
        const send = instructions.find(plan => plan.testCaseId === "A")?.actions[2];
        assert.deepEqual(send?.type === "submitInstagramFcrReply" && send.macro, macro);
        assert.deepEqual(send?.type === "submitInstagramFcrReply" && send.ticketFields, ticketFields);
        const submission = cases[2]!;
        const incomplete = { ...submission, testData: submission.testData?.replace("\nCIF Field: Test", "") };
        const oldWording = { ...incomplete, testSteps: submission.testSteps?.replace(", fill the required ticket fields from Test Data,", "") };
        const [current, previous] = await Promise.all([incomplete, oldWording].map(item =>
            convertPipelineData({ cases: [item] }, undefined, undefined, undefined, { deterministicOnly: true, browserMode }),
        ));
        assert.notEqual(current?.instructions[0]?.status, "READY");
        assert.equal(previous?.instructions[0]?.status, "READY");
    }
    assert.equal(shouldRetryAttempt({ status: "ERROR", runtime: { instagramFcrReplyAttempted: true }, transientError: true }, 1), false);
    assert.equal(shouldRetryAttempt({ status: "ERROR", runtime: { instagramFcrMacroAttempted: true }, transientError: true }, 1), false);
});

test("confirms a saved multiline reply even if the submit click times out", async (t) => {
    const browser = await chromium.launch();
    let submitted = 0;
    let replyOnOriginalComment = true;
    let macroPopulatesReply = false;
    let productControlMissing = false;
    let searchedProduct = false;
    let productOptionAvailable = true;
    try {
        const page = await browser.newPage();
        await page.route(ticketUrl, route => route.fulfill({ contentType: "text/html", body: submitted
            ? `<span data-test-id="ticket-status">Closed</span><section role="log">
                <div data-test-id="omni-log-message-content">${reply.split("\n\n").map(text => `<p>${text}</p>`).join("\n")}</div></section>`
            : `<button onclick="document.querySelector('#channel').hidden=false" id="mode">Internal note</button>
              <button hidden id="channel" onclick="this.hidden=true; document.querySelector('#mode').textContent='Reply on Instagram'">Reply on Instagram</button>
              <button onclick="document.querySelector('#social').hidden=false">Apply macro</button>
              <button hidden id="social" onclick="this.hidden=true; document.querySelector('#english').hidden=false">Social Media</button>
              <button hidden id="english" onclick="this.hidden=true; document.querySelector('#verification').hidden=false">English</button>
              <button hidden id="verification" onclick="this.hidden=true; document.querySelector('#intro').hidden=false">Verification</button>
              <button hidden id="intro">Intro</button>
              <div contenteditable="true" id="composer"></div>
              <section id="ticket-fields" style="height:130px;width:310px;overflow-y:auto">
              <div style="height:65px">Other ticket fields</div>
              <div style="min-height:90px"><span id="product-label">Product *</span>
                ${searchedProduct ? `<button id="product-control" aria-label="Product" aria-haspopup="listbox" style="width:150px">Choose product</button>` : `<button ${productControlMissing ? 'aria-label="Skills" onclick="this.dataset.clicked = true"' : 'onclick="throw new Error(\'The already selected Product must not be reopened\')"'} aria-haspopup="listbox" id="product-control">
                  <span data-garden-id="dropdowns.combobox.value" id="product-display">-</span>
                </button>`}<input type="hidden" data-required="Product">
              </div>
              <div><span>Type of Product *</span>
                <button aria-haspopup="listbox" aria-controls="product-type-menu" onclick="document.querySelector('#product-type-menu').hidden=false">
                  <span data-garden-id="dropdowns.combobox.value" id="type-display">-</span>
                </button><input type="hidden" data-required="Type of Product">
              </div>
              ${ticketFields.slice(2, 4).map(item => `<label>${item.field}<select required data-required="${item.field}"><option value=""></option><option>${item.value}</option></select></label>`).join("")}
              <div style="height:180px"><span>Skills</span><button aria-label="Skills" aria-haspopup="listbox">Bank Islam</button></div>
              <label>CIF Field<input required data-required="CIF Field"></label>
              </section>
              <div id="product-menu" style="position:fixed;height:100px;overflow-y:auto;background:white;z-index:20" hidden>
                <ul>${Array.from({ length: 90 }, (_, index) => `<li style="height:24px">Product option ${index + 1}</li>`).join("")}</ul>
              </div>
              <div id="product-type-menu" data-garden-id="dropdowns.menu" style="height:100px;overflow-y:auto" hidden>
                <div style="height:300px">Other options</div>
                <template>
                  <div data-garden-id="dropdowns.menu_item" onclick="document.querySelector('#type-display').textContent='TestTypeofProduct'; document.querySelector('[data-required=&quot;Type of Product&quot;]').value='TestTypeofProduct'; this.parentElement.hidden=true"><span>TestTypeofProduct</span></div>
                </template>
              </div>
              <div id="validation" hidden role="alert"></div>
              <aside style="position:absolute;left:600px;top:130px">
                <label>Product<select onchange="this.dataset.changed='yes'"><option>Unrelated</option></select></label>
                <label>Type of Product<select onchange="this.dataset.changed='yes'"><option>Unrelated</option></select></label>
              </aside>
              <span hidden id="optimistic" data-test-id="ticket-status">Closed</span>
              <button id="submit">Submit as Open</button>
              <button aria-label="Select ticket status" aria-controls="status-options" onclick="document.querySelector('#status-options').hidden=false">v</button>
              <div hidden id="status-options" role="menu"><button role="menuitemradio" onclick="this.parentElement.hidden=true; document.querySelector('#submit').textContent='Submit as Closed'">Closed</button></div>
              <aside>Interaction history <span>Closed</span></aside>
              <script>
              const sidebar = document.querySelector('#ticket-fields');
              sidebar.onscroll = () => {
                  if (sidebar.dataset.scrolledByMacro && sidebar.scrollTop === 0) sidebar.dataset.scrolledToTop = 'yes';
              };
              if (${searchedProduct}) {
                  const trigger = document.querySelector('#product-control');
                  const menu = document.querySelector('#product-menu');
                  trigger.onclick = () => {
                      if (sidebar.dataset.scrolledToTop !== 'yes') return;
                      const bounds = trigger.getBoundingClientRect();
                      const input = document.createElement('input');
                      input.setAttribute('role', 'combobox');
                      input.setAttribute('aria-labelledby', 'product-label');
                      const faux = document.createElement('div');
                      faux.dataset.gardenId = 'forms.faux_input';
                      faux.setAttribute('aria-expanded', 'true');
                      const select = document.createElement('div');
                      select.dataset.gardenId = 'dropdowns.select';
                      const selected = document.createElement('span');
                      selected.dataset.gardenId = 'typography.ellipsis';
                      select.append(selected, input);
                      faux.append(select);
                      trigger.replaceWith(faux);
                      menu.style.left = bounds.left + 'px';
                      menu.style.top = bounds.bottom + 'px';
                      menu.style.width = bounds.width + 'px';
                      menu.hidden = false;
                      input.focus();
                      menu.onscroll = () => {
                          if (menu.scrollTop + menu.clientHeight < menu.scrollHeight - 3
                              || input.value || !${productOptionAvailable} || menu.querySelector('#test-product')) return;
                          const option = document.createElement('li');
                          option.id = 'test-product';
                          option.textContent = 'TestProduct';
                          option.onclick = () => {
                              document.querySelector('[data-required="Product"]').value = option.textContent;
                              input.value = '';
                              selected.textContent = option.textContent;
                              faux.setAttribute('aria-expanded', 'false');
                              menu.hidden = true;
                          };
                          menu.querySelector('ul').append(option);
                      };
                  };
              }
              document.querySelector('#product-type-menu').onscroll = function () {
                  if (this.scrollTop < 120 || !this.querySelector('template')) return;
                  const template = this.querySelector('template');
                  template.replaceWith(template.content.cloneNode(true));
              };
              document.querySelector('#intro').onclick = function () {
                  this.hidden = true;
                  if (${macroPopulatesReply}) setTimeout(() => {
                      const editor = document.querySelector('#composer');
                      const replacement = editor.cloneNode();
                      replacement.innerText = ${JSON.stringify(reply)};
                      editor.replaceWith(replacement);
                      sidebar.dataset.scrolledByMacro = 'yes';
                      sidebar.scrollTop = 1000;
                  }, 450);
              };
              document.querySelector('#submit').onclick = () => {
                  if (document.querySelector('#mode').textContent !== 'Reply on Instagram' || document.querySelector('#submit').textContent !== 'Submit as Closed') return;
                  const missing = Array.from(document.querySelectorAll('[data-required]')).filter(element => !element.value);
                  if (missing.length) {
                      const validation = document.querySelector('#validation');
                      validation.textContent = missing.map(element => '"' + element.dataset.required + '" needed').join(String.fromCharCode(10));
                      validation.hidden = false;
                      document.querySelector('#optimistic').hidden = false;
                      return;
                  }
                  location.href = '/agent/after-submit';
              };</script>` }));
        await page.route(`${agent}after-submit`, route => {
            submitted += 1;
            return route.fulfill({ body: "Saved" });
        });
        await page.route(postUrl, route => route.fulfill({ contentType: "text/html", body: `
            <section><div><div><span>${comment}</span><button>Reply</button></div>
            <button onclick="this.nextElementSibling.hidden=false; this.innerText='Hide all replies'"><span>View 1 reply</span></button>
            <div hidden>${replyOnOriginalComment ? reply.split("\n").join("<br>") : "Unrelated reply"}</div></div>
            <div><div><span>Another comment QA-DEAD00</span><button>Reply</button></div>
            <button>View 1 reply</button><div>${reply}</div></div></section>` }));
        await page.goto(ticketUrl);
        let submitAttempts = 0;
        let macroAttempts = 0;
        const submit = () => submitInstagramFcrReply(page, ticketUrl, macro, 5000,
            () => { submitAttempts += 1; }, () => { macroAttempts += 1; });
        await page.locator("#composer").fill("Existing reply draft");
        await assert.rejects(submit, /already contains a draft/);
        assert.equal(macroAttempts, 0);
        assert.equal(submitAttempts, 0);
        await page.locator("#composer").fill("");
        await assert.rejects(submitInstagramFcrReply(page, ticketUrl, macro, 800, () => { submitAttempts += 1; }), /did not populate the public Instagram reply editor/);
        assert.equal(submitAttempts, 0);
        macroPopulatesReply = true;
        await page.goto(ticketUrl);
        await assert.rejects(submit, /Zendesk blocked submission\. Required fields: Product, Type of Product, Customer Journey, Priority, CIF Field/);
        assert.equal(submitted, 0);
        assert.equal(await page.locator("#optimistic").innerText(), "Closed");
        productControlMissing = true;
        await page.goto(ticketUrl);
        await assert.rejects(submitInstagramFcrReply(page, ticketUrl, macro, 5000,
            () => { submitAttempts += 1; }, undefined, undefined, ticketFields), /Could not identify the Product control/);
        assert.equal(await page.locator("#product-control").getAttribute("data-clicked"), null);
        assert.equal(await page.locator("aside select[data-changed]").count(), 0);
        productControlMissing = false;
        searchedProduct = true;
        productOptionAvailable = false;
        await page.goto(ticketUrl);
        await assert.rejects(submitInstagramFcrReply(page, ticketUrl, macro, 1800,
            () => { submitAttempts += 1; }, undefined, undefined, ticketFields), /Searched the Product dropdown for "TestProduct"/);
        assert.equal(submitAttempts, 1);
        productOptionAvailable = true;
        await page.goto(ticketUrl);
        const getByRole = page.getByRole.bind(page);
        t.mock.method(page, "getByRole", (...args: Parameters<typeof page.getByRole>) => {
            const locator = getByRole(...args);
            if (args[0] === "button" && args[1]?.name === "Submit as Closed") {
                const filter = locator.filter.bind(locator);
                t.mock.method(locator, "filter", (...filterArgs: Parameters<typeof locator.filter>) => {
                    const filtered = filter(...filterArgs);
                    const click = filtered.click.bind(filtered);
                    t.mock.method(filtered, "click", async (...clickArgs: Parameters<typeof filtered.click>) => {
                        await click(...clickArgs);
                        const error = new Error("Browser stopped waiting for the submit click after navigation.");
                        error.name = "TimeoutError";
                        throw error;
                    });
                    return filtered;
                });
            }
            return locator;
        });
        const posted = await submitInstagramFcrReply(page, ticketUrl, macro, 5000,
            () => { submitAttempts += 1; }, () => { macroAttempts += 1; }, undefined, ticketFields);
        assert.equal(posted, reply);
        assert.equal(macroAttempts, 2);
        assert.equal(submitAttempts, 2);
        assert.equal(submitted, 1);
        assert.equal(await (await verifyClosedZendeskTicket(page, ticketUrl, 5000)).innerText(), "Closed");
        const record = { ticketUrl, postUrl, comment, reply: posted };
        await page.goto(postUrl);
        const matched = await verifyInstagramFcrReply(page, record, 5000);
        assert.equal((await matched.reply.innerText()).replace(/\s+/g," "), reply.replace(/\s+/g," "));
        assert.equal(await page.getByRole("button", { name: "View 1 reply", exact: true }).count(), 1);
        replyOnOriginalComment = false;
        await page.goto(postUrl);
        await assert.rejects(verifyInstagramFcrReply(page, record, 400), /Timed out finding the exact Zendesk reply/);
        assert.equal(submitted, 1);
    } finally {
        await browser.close();
    }
});

test("evidence highlights the received reply and waits for the closed ticket's conversation", async (t) => {
    const browser = await chromium.launch();
    const screenshotDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fcr-evidence-"));
    const checks: Array<{ page: string; replyVisible: boolean; outlinedReply: boolean }> = [];
    const fixture = {
        newContext: async (...args: Parameters<Browser["newContext"]>) => {
            const context = await browser.newContext(...args);
            await context.route(postUrl, route => route.fulfill({ contentType: "text/html", body: `
                <section style="height:160px;overflow-y:auto">
                  <div><span>${comment}</span><button>Reply</button></div>
                  <div><div><span>Another comment QA-FEDCBA</span><button>Reply</button></div></div>
                </section>
                <script>
                  const original = document.querySelector('section > div');
                  const expansion = document.createElement('button');
                  expansion.textContent = 'View 1 reply';
                  expansion.onclick = () => {
                    expansion.textContent = 'Hide all replies';
                    original.insertAdjacentHTML('beforeend', '<div style="height:180px"></div><div id="received">Hello from the Verification team.<br><br>We received your comment.</div>');
                  };
                  original.append(expansion);
                </script>` }));
            await context.route(ticketUrl, route => route.fulfill({ contentType: "text/html", body: `
                <h1><span data-test-id="ticket-status">Closed</span> Ticket #12</h1>
                <div id="skeleton">Loading conversation</div>
                <section role="log" id="saved" hidden>Hello from the Verification team.<br><br>We received your comment.</section>
                <script>setTimeout(() => {
                  document.querySelector('#skeleton').remove();
                  document.querySelector('#saved').hidden = false;
                }, 1100);</script>` }));
            context.on("page", (page: Page) => {
                const screenshot = page.screenshot.bind(page);
                t.mock.method(page, "screenshot", async (...screenshotArgs: Parameters<Page["screenshot"]>) => {
                    checks.push(await page.evaluate(() => {
                        const reply = document.querySelector<HTMLElement>("#received, #saved");
                        const marker = [...document.body.children].find(node =>
                            node.getAttributeNames().some(attribute => attribute.startsWith("data-qa-checked-value-")));
                        const bounds = reply?.getBoundingClientRect();
                        const outline = marker?.getBoundingClientRect();
                        return {
                            page: location.hostname,
                            replyVisible: Boolean(bounds?.height),
                            outlinedReply: Boolean(bounds && outline && Math.abs(bounds.top - outline.top) < 5),
                        };
                    }));
                    return screenshot(...screenshotArgs);
                });
            });
            return context;
        },
    } as Browser;
    try {
        const record = { ticketUrl, postUrl, comment, reply };
        const definitions = [
            { testCaseId: "B", testData: `URL: ${postUrl}\nZendesk reply case: A`, testSteps: "1. Navigate to the URL in Test Data\n2. Verify the linked Zendesk reply under the original Instagram comment", expectedOutput: `URL is ${postUrl}` },
            { testCaseId: "C", testData: `URL: ${agent}\nZendesk reply case: A`, testSteps: "1. Navigate to the URL in Test Data\n2. Verify the linked Zendesk ticket is Closed", expectedOutput: `URL contains ${agent}tickets/` },
        ];
        const { instructions } = await convertPipelineData({
            cases: definitions.map((entry, index) => ({
                ...entry, sourceSheet: "Cases", sourceRow: index + 2, channel: "Web", classification: "READY_FOR_PLANNING",
            })),
        }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "strict" });
        const options = { ...optionsFromEnv({ QA_ALLOWED_ORIGINS: "https://www.instagram.com,https://fixture.zendesk.com" }), screenshotDirectory };
        for (const plan of instructions) {
            const result = await executeAttempt(fixture, plan, 1, options, undefined, { linkedFcrReply: record });
            assert.equal(result.status, "PASS", JSON.stringify(result.errors));
            assert.ok(result.screenshot, result.screenshotIssue);
            assert.equal(result.screenshotIssue, undefined);
        }
        assert.deepEqual(checks, [
            { page: "www.instagram.com", replyVisible: true, outlinedReply: true },
            { page: "fixture.zendesk.com", replyVisible: true, outlinedReply: false },
        ]);
    } finally {
        await browser.close();
        for (const name of await fs.readdir(screenshotDirectory)) await fs.unlink(path.join(screenshotDirectory, name));
        await fs.rmdir(screenshotDirectory);
    }
});
