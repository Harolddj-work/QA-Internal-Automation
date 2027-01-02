import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { openMatchingInstagramDm } from "../zendesk-dm-view.ts";

test("the strict registry maps the Instagram view check using the shared message", () => {
    const message = "BIMB {{QA_RUN_ID}} - Test DM";
    const plan = mapStrictBrowserCase({
        testData: `URL: https://fixture.zendesk.com/agent\nMessage text: ${message}\nInstagram send case: UAT-IGM-01`,
        testSteps: "1. Navigate to the URL in Test Data\n2. Open matching Instagram DM ticket in Zendesk Views using Message text from Test Data",
        expectedOutput: `The text "${message}" is visible`,
    });
    assert.deepEqual(plan.clarificationQuestions, []);
    assert.match(JSON.stringify(plan.actions[1]), /openInstagramDmInZendesk/);
    assert.match(JSON.stringify(plan.actions[1]), /QA_RUN_ID/);
    assert.match(JSON.stringify(plan.actions[1]), /UAT-IGM-01/);
});

test("opens the ticket with the exact Instagram message from the New (DM) view", async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const origin = "https://fixture.zendesk.com";
        const paths: string[] = [];
        await page.route(`${origin}/**`, route => {
            const path = new URL(route.request().url()).pathname;
            paths.push(path);
            const channel = '<span data-test-id="omni-header-via-label">Via Instagram</span>';
            const documents: Record<string, string> = {
                "/agent": '<a href="/agent/filters">Views</a>',
                "/agent/filters": `
                    <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true'); nextElementSibling.hidden = false">Customer Care</button>
                    <section hidden>
                        <button aria-expanded="true">Contact Center</button>
                        <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true'); nextElementSibling.hidden = false">Social Media</button>
                        <a hidden href="/agent/filters/4">New (DM)</a>
                    </section>`,
                "/agent/filters/4": `<h1>New (DM)</h1><table id="views_views-ticket-table">
                    <tr aria-describedby="generic-table-row-7"><td>Ticket 7</td></tr>
                    <tr aria-describedby="generic-table-row-8"><td>Ticket 8</td></tr>
                    </table>`,
                "/agent/tickets/7": `${channel}<aside>BIMB QA-TEST - Test DM</aside><div role="log">Different message</div>`,
                "/agent/tickets/8": `${channel}<div role="log"><p>BIMB QA-TEST - Test DM</p></div>`,
            };
            return route.fulfill({ contentType: "text/html", body: documents[path] ?? "" });
        });
        await page.goto(`${origin}/agent`);
        await openMatchingInstagramDm(page, "BIMB QA-TEST - Test DM", new Set([origin]), 3000);
        assert.equal(page.url(), `${origin}/agent/tickets/8`);
        assert.deepEqual(paths.filter(path => path !== "/favicon.ico"), [
            "/agent", "/agent/filters", "/agent/filters/4", "/agent/tickets/7", "/agent/tickets/8", "/agent/tickets/8",
        ]);
    } finally {
        await browser.close();
    }
});
