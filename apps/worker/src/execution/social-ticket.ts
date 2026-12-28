import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import { socialSearchReference } from "../conversion/utils/social-ticket.js";
import { resolveViewId, ticketInView, zendeskClient } from "./zendesk-ticket-check.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { facebookPageKey, facebookPost, isFacebookPostDestination } from "./facebook-page.js";
import { facebookMessagesUrl, facebookMessengerThreadId } from "./browser-account-session.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";

type Action = Extract<PlannedAction, { type: "socialTicket" }>;
type Check = Extract<PlannedAssertion, { type: "socialCheck" }>;
type RecordData = Record<string, unknown>;

function requireValue(value: unknown, detail: string): asserts value {
    if (!value) throw new SubmittedTicketLookupError(detail);
}

function record(value: unknown): RecordData {
    return value && typeof value === "object" ? value as RecordData : {};
}

function records(value: unknown): RecordData[] {
    return Array.isArray(value) ? value.map(record) : [];
}

function positiveId(value: unknown): number {
    const id = Number(value);
    requireValue(Number.isSafeInteger(id) && id > 0, "Zendesk did not provide a valid record ID.");
    return id;
}

function setting(action: Action, key: string): string {
    const value = action.data[key.toLowerCase()];
    requireValue(value, "Set " + key + " in Test Data for this workflow.");
    return value;
}

export function socialPreflight(action: Action, url: string, options: RunnerOptions): void {
    const search = new URL(action.searchUrl);
    assertApprovedUrl(search.href, options.origins);
    const reference = socialSearchReference(action.searchUrl);
    requireValue(reference,
        "Use an approved HTTPS Zendesk ticket search endpoint.");
    requireValue(action.data.url === url && (action.data.platform === "Facebook Post" || action.data.platform === "Facebook Messenger"),
        "Use the navigation URL and Facebook platform from Test Data.");
    requireValue(action.message.includes(reference),
        "Use the same unique reference in the customer message and Zendesk comment search.");
    requireValue(options.storageState || options.zendeskOAuthToken, "Connect the Zendesk test account for ticket verification.");
    if (options.zendeskSubdomain) {
        requireValue(search.hostname === options.zendeskSubdomain.toLowerCase() + ".zendesk.com",
            "The Zendesk connection and the ticket search must use the same test account.");
    }
    if (action.operation === "Post Facebook comment") {
        requireValue(options.browserAccountStorageStates?.facebook, "Connect the Facebook test customer account before posting.");
        requireValue(action.data.platform === "Facebook Post", "Select Facebook Post for a public comment.");
        requireValue(isFacebookPostDestination(url), "Use the Facebook test page URL or a direct test post link.");
    } else if (action.operation === "Send Messenger message" || action.operation === "Submit positive CSAT") {
        requireValue(action.data.platform === "Facebook Messenger" && facebookMessengerThreadId(url) && url.startsWith("https://"), "Use the direct Messenger test thread.");
    } else {
        const agent = new URL(url);
        requireValue(agent.origin === search.origin && agent.pathname === (action.operation === "Find social ticket" ? "/api/v2/users/me.json" : "/agent/"),
            "Use the Zendesk agent workspace or the account verification URL for the same test account.");
        if (action.operation !== "Find social ticket") {
            requireValue(options.storageState, "An agent browser session is required for this Zendesk action.");
        }
    }
}

type Client = Awaited<ReturnType<typeof zendeskClient>>;

type ReportProgress = (message: string) => Promise<void>;

function searchMatch(result: RecordData): number | undefined {
    const matches = records(result.results);
    requireValue((result.count === 0 && matches.length === 0) || (result.count === 1 && matches.length === 1),
        "The reference must match exactly one Zendesk ticket. Check for duplicate results.");
    return matches.length ? positiveId(matches[0]?.id) : undefined;
}

async function findTicket(get: Client, action: Action, options: RunnerOptions, report?: ReportProgress): Promise<number> {
    if (action.data["ticket id"]) return positiveId(action.data["ticket id"]);
    const reference = socialSearchReference(action.searchUrl)!;
    const create = action.operation === "Send Messenger message" || action.operation === "Post Facebook comment";
    const started = Date.now();
    const deadline = started + 180000;
    let nextRecentCheck = 0;
    for (;;) {
        const indexed = searchMatch(await get(action.searchUrl));
        if (indexed !== undefined) return indexed;

        // A new ticket can be readable before its comments appear in the search index.
        // Use the newest tickets' original descriptions only to identify candidates.
        // ticketData still verifies the exact requester comment and channel.
        if (Date.now() >= nextRecentCheck) {
            const seconds = Math.floor((Date.now() - started) / 1000);
            await report?.("Checking Zendesk search and recent tickets for " + reference + " (" + seconds + "s elapsed).");
            const recent = await get("/api/v2/tickets.json?page%5Bsize%5D=100&sort=-id");
            requireValue(Array.isArray(recent.tickets), "Zendesk did not return a recent ticket list.");
            const matches = records(recent.tickets).filter(t => typeof t.description === "string" && t.description.includes(reference));
            requireValue(matches.length <= 1, "More than one recent Zendesk ticket contains this reference.");
            if (matches.length === 1) return positiveId(matches[0]?.id);
            nextRecentCheck = Date.now() + 15000;
        }
        if (!create || Date.now() >= deadline) {
            throw new SubmittedTicketLookupError("Zendesk search and the latest 100 tickets returned no match for " + reference
                + ". Check whether the Facebook Page is connected to this Zendesk account and whether public comments create tickets.");
        }
        await delay(4000, undefined, { signal: options.signal });
    }
}

function verifyPostUrl(page: Page, action: Action) {
    const expected = facebookPost(setting(action, "URL"));
    const current = facebookPost(page.url());
    requireValue(expected && current && expected.owner === current.owner && expected.id === current.id,
        "Facebook did not open the selected test post.");
}

async function selectFacebookPost(page: Page, action: Action, options: RunnerOptions, report?: ReportProgress): Promise<Action> {
    const owner = facebookPageKey(setting(action, "URL"));
    if (!owner) return action;
    const origin = new URL(page.url()).origin;
    await report?.("Looking for a post on the Facebook test page.");
    const links = page.locator(':is([role="feed"], [role="article"], article, [data-pagelet^="FeedUnit_"]) a[href]:visible');
    const empty = page.getByText(/^(?:no posts(?: yet| to show| available)?|there are no posts(?: yet)?|this page has no posts)[.!]?$/i).filter({ visible: true });
    const deadline = Date.now() + Math.min(options.timeout, 15000);
    do {
        options.signal?.throwIfAborted();
        requireValue(facebookPageKey(page.url()) === owner, "Facebook did not open the configured test page. Check the page URL and sign-in.");
        const hrefs = await links.evaluateAll(elements => elements.map(element => (element as HTMLAnchorElement).href));
        for (const href of hrefs) {
            const post = facebookPost(href);
            if (!post || post.owner !== owner) continue;
            const target = new URL(post.url);
            // Facebook may render links on its www alias even when the page was opened without it.
            const url = origin + target.pathname + target.search;
            assertApprovedUrl(url, options.origins);
            await report?.("Selected Facebook post " + post.id + " on the test page.");
            await page.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeout });
            const selected = { ...action, data: { ...action.data, url } };
            verifyPostUrl(page, selected);
            return selected;
        }
        if (await empty.count()) break;
        await delay(250, undefined, { signal: options.signal });
    } while (Date.now() < deadline);
    const notice = "No visible posts were found on the Facebook test page. QA should publish a test post or check the page's visibility, then retry. No comment was sent.";
    await report?.(notice);
    throw new SubmittedTicketLookupError(notice);
}

async function facebookCommentBox(page: Page, timeout: number) {
    const editable = page.locator('[contenteditable="true"]:visible');
    const comment = page.getByRole("textbox", { name: /^(?:write|leave|add|type) a (?:public )?comment|^comment(?: as |$)/i })
        .or(page.locator('[aria-placeholder*="comment" i], [data-placeholder*="comment" i]'))
        .and(editable);
    const post = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: /post$/i }) });
    const scoped = post.locator('[contenteditable="true"]:visible:not([aria-label*="reply" i]):not([aria-placeholder*="reply" i])');
    const open = page.getByRole("button", { name: /^(?:Comment|Leave a comment)$/i }).filter({ visible: true });
    const deadline = Date.now() + timeout;
    let clicked = false;
    while (Date.now() < deadline) {
        // The permalink usually opens the post with its composer already expanded.
        const named = await comment.count();
        if (await scoped.and(comment).count() === 1) return scoped.and(comment);
        if (named === 1 && await post.count() === 0) return comment;
        if (named === 0 && await scoped.count() === 1) return scoped;
        requireValue(named < 2, "Facebook showed multiple comment boxes. The test needs one comment box in the post.");
        if (!clicked && await open.count() === 1) {
            await open.click({ timeout: Math.max(1, deadline - Date.now()) });
            clicked = true;
        }
        await delay(150);
    }
    throw new SubmittedTicketLookupError("Facebook did not show a unique comment box for the test post.");
}

async function sendCustomerMessage(page: Page, action: Action, options: RunnerOptions) {
    const post = action.operation === "Post Facebook comment";
    const timeout = options.timeout;
    let stage = "locating the comment box";
    try {
        if (post) verifyPostUrl(page, action);
        const composer = post
            ? await facebookCommentBox(page, timeout)
            : page.locator('[contenteditable="true"][role="textbox"]:visible');
        if (post) {
            stage = "waiting for the comment box to become clickable";
            // Wait for Facebook's overlay to clear. A trial click never submits a comment.
            const close = page.getByRole("button", { name: "Close", exact: true })
                .and(page.locator(':focus:not([role="dialog"] *)'));
            try {
                await composer.click({ trial: true, timeout: Math.min(2000, timeout) });
            } catch (error) {
                if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
                // A separate focused Close button can belong to a blocking overlay.
                // Never click the post dialog's own close control.
                if (await close.count() === 1) await close.click({ timeout });
                await composer.click({ trial: true, timeout });
            }
            verifyPostUrl(page, action);
            requireValue(!(await composer.innerText({ timeout })).trim(), "The Facebook comment box already contains a draft.");
        }
        stage = "entering the comment";
        await composer.fill(action.message, { timeout });
        if (post) {
            verifyPostUrl(page, action);
            requireValue((await composer.innerText({ timeout })).trim() === action.message, "The Facebook comment box did not retain the exact test message.");
        }
        if (!post) {
            requireValue(facebookMessengerThreadId(page.url()) === facebookMessengerThreadId(setting(action, "URL")),
                "The conversation changed before sending. No message was submitted.");
        }
        stage = "submitting the comment";
        await composer.press("Enter", { timeout });
        stage = "confirming the published comment";
        await page.getByText(action.message, { exact: true }).filter({ visible: true })
            .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *)')).waitFor({ timeout });
    } catch (error) {
        if (!post || error instanceof SubmittedTicketLookupError) throw error;
        const detail = stage === "confirming the published comment" || stage === "submitting the comment"
            ? " Check the post for the test reference before retrying."
            : stage === "waiting for the comment box to become clickable" ? " A Facebook overlay may be blocking the post." : "";
        throw new SubmittedTicketLookupError("Facebook stopped while " + stage + "." + detail);
    }
}

async function ticketData(get: Client, id: number, action: Action) {
    const base = "/api/v2/tickets/" + id;
    const ticket = record((await get(base + ".json")).ticket);
    requireValue(ticket.id === id, "Zendesk returned a different ticket ID.");
    positiveId(ticket.requester_id);
    const comments = records((await get(base + "/comments.json")).comments);
    const incoming = comments.find(c => c.author_id === ticket.requester_id && String(c.body ?? "").trim() === action.message);
    requireValue(incoming, "The ticket has no exact incoming message from its requester.");
    const channel = record(ticket.via).channel;
    const post = action.data["platform"] === "Facebook Post";
    requireValue(post || action.data["platform"] === "Facebook Messenger", "Specify the Facebook channel in Test Data.");
    const channelMatches = action.data["channel value"] ? channel === action.data["channel value"]
        : post ? channel === "facebook" && record(incoming.via).channel === "facebook"
        : channel === "sunshine_conversations_facebook_messenger" || channel === "facebook" && ticket.from_messaging_channel === true;
    requireValue(channelMatches, "The Zendesk source does not match the selected Facebook channel.");
    return { ticket, incoming, comments, base, id };
}

type Ticket = Awaited<ReturnType<typeof ticketData>>;

function fieldValues(action: Action): RecordData {
    let fields: RecordData;
    try {
        fields = record(JSON.parse(setting(action, "Field values")));
    } catch {
        throw new SubmittedTicketLookupError("Set Field values in Test Data as a JSON object of Zendesk field IDs and expected values.");
    }
    requireValue(Object.keys(fields).length && Object.entries(fields).every(([key, value]) =>
        /^\d+$/.test(key) && typeof value === "string" && value.trim()), "Use numeric field IDs and non-empty string values.");
    return fields;
}

function checkFields(ticket: RecordData, fields: RecordData): boolean {
    return Object.entries(fields).every(([id, value]) =>
        records(ticket.custom_fields).some(field => String(field.id) === id && field.value === value));
}

async function agentAction(page: Page, action: Action, data: Ticket, options: RunnerOptions) {
    const { operation } = action;
    const timeout = options.timeout;
    const origin = new URL(action.searchUrl).origin;
    const target = origin + "/agent/tickets/" + data.id;
    requireValue(new URL(page.url()).origin === origin, "Zendesk did not open the configured agent account.");
    const label = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true });
    const click = (name: string) => label(name).click({ timeout });
    const button = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout });
    if (operation === "Accept Omnichannel offer") {
        requireValue(data.ticket.assignee_id == null, "The ticket has already been assigned. A pending Omnichannel offer is required.");
        const offer = page.getByRole("alert").filter({ hasText: new RegExp("#" + data.id + "\\b") });
        await offer.getByRole("button", { name: "Accept", exact: true }).click({ timeout });
        return;
    }
    requireValue(!["closed", "solved"].includes(String(data.ticket.status)), "Use a dedicated, unresolved test ticket.");
    requireValue(!action.data["public reply"] || !data.comments.some(c => c.public && c.body === action.data["public reply"]), "This reply was already sent on the ticket.");
    const escalation = operation === "Escalate ticket";
    const macro = operation === "Apply FCR macro";
    const firstReply = operation === "Send first public reply";
    const reply = escalation ? "" : setting(action, "Public reply");
    if (!escalation) {
        setting(action, "Public composer");
        assertApprovedUrl(setting(action, "Customer URL"), options.origins);
        requireValue(options.browserAccountStorageStates?.facebook, "The test customer session is needed to verify the public reply.");
    }
    const fields = firstReply ? {} : fieldValues(action);
    const submit = setting(action, "Submit control");
    const macroName = macro ? setting(action, "Macro") : "";
    const form = escalation ? setting(action, "Escalation form") : "";
    if (firstReply) {
        requireValue(!data.comments.some(c => c.public && c.author_id !== data.ticket.requester_id),
            "The ticket already contains a public agent reply.");
    }
    await page.goto(target, { waitUntil: "domcontentloaded", timeout });
    requireValue(page.url().split(/[?#]/)[0] === target, "Zendesk did not open the selected ticket.");
    if (macro) {
        await click("Apply macro");
        await click(macroName);
    } else if (!firstReply) {
        if (escalation) {
            await click("Form");
            await click(form);
        }
        for (const [id, value] of Object.entries(fields)) {
            const name = setting(action, "Field " + id);
            const field = page.getByLabel(name, { exact: true }).filter({ visible: true });
            const display = action.data["option " + id];
            if (display) {
                await field.click({ timeout });
                await click(display);
            } else {
                await field.fill(String(value), { timeout });
            }
        }
    }
    if (!escalation) {
        const composer = page.getByLabel(setting(action, "Public composer"), { exact: true }).filter({ visible: true });
        await composer.fill(reply, { timeout });
    }
    await button(submit);
}

async function checkCustomerReply(page: Page, action: Action, options: RunnerOptions) {
    const url = facebookMessagesUrl(setting(action, "Customer URL"), options.origins);
    assertApprovedUrl(url, options.origins);
    const post = action.data["platform"] === "Facebook Post";
    const target = new URL(url);
    requireValue(post ? target.origin === "https://www.facebook.com" && target.pathname === "/permalink.php"
        : facebookMessengerThreadId(url), "Use the original Facebook post or Messenger thread for reply verification.");
    const browser = page.context().browser();
    const storageState = options.browserAccountStorageStates?.facebook;
    requireValue(browser && storageState, "The Facebook test customer session is required to verify the reply.");
    const context = await browser.newContext({ storageState });
    try {
        const customer = await context.newPage();
        await customer.route("**/*", route => {
            const req = route.request();
            if (req.isNavigationRequest() && !options.origins.has(new URL(req.url()).origin)) return route.abort();
            return route.continue();
        });
        await customer.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeout });
        requireValue(post ? new URL(customer.url()).searchParams.get("story_fbid") === target.searchParams.get("story_fbid")
            : facebookMessengerThreadId(customer.url()) === facebookMessengerThreadId(url), "The customer conversation changed.");
        const reply = setting(action, "Public reply");
        await customer.getByText(reply, { exact: true }).filter({ visible: true }).waitFor({ timeout: options.timeout });
    } finally {
        await context.close();
    }
}

async function verify(get: Client, action: Action, data: Ticket, check: Check): Promise<boolean> {
    const { ticket, comments, incoming, base, id } = data;
    const expected = check.expected;
    const events = async (): Promise<RecordData[]> => records((await get(base + "/audits.json")).audits)
        .flatMap(audit => records(audit.events).map(event => ({ ...event, time: String(audit.created_at), actor: audit.author_id })));
    const field = (name: string, value: unknown) => (event: RecordData) => event.field_name === name && event.value === value;
    switch (check.check) {
        case "New ticket":
            return expected === "1" && comments[0] === incoming && !action.data["ticket id"];
        case "Requester": {
            const requester = record((await get("/api/v2/users/" + positiveId(ticket.requester_id) + ".json")).user);
            if (requester.id !== ticket.requester_id || (action.data["requester name"] && requester.name !== action.data["requester name"])) return false;
            if (action.data["requester id"]) return requester.id === positiveId(action.data["requester id"]);
            const sender = record(record(record(incoming.via).source).from).id;
            requireValue(sender, "Zendesk did not expose the Facebook sender ID. Set Requester ID in Test Data.");
            const identities = records((await get("/api/v2/users/" + positiveId(requester.id) + "/identities.json")).identities);
            return identities.some(identity => identity.type === "facebook" && String(identity.value) === String(sender));
        }
        case "Channel":
            return action.data["platform"] === expected;
        case "Assignment": {
            const assigned = positiveId(setting(action, "Agent ID"));
            if (action.data.platform === "Facebook Post") positiveId(setting(action, "Transfer agent ID"));
            const changes = (await events()).filter(e => e.field_name === "assignee_id" && e.value);
            return changes.length > 0 && Number(changes[0]?.value) === assigned && ticket.assignee_id === assigned
                && !changes.some(e => Number(e.value) === Number(action.data["transfer agent id"]));
        }
        case "Online offer": {
            const agent = positiveId(setting(action, "Agent ID"));
            const audit = await events();
            return ticket.assignee_id === agent && audit.some(e => e.actor === agent && e.type === setting(action, "Offer event"));
        }
        case "View": {
            const viewId = await resolveViewId(get, expected, action.data["view id"]);
            return ticketInView(get, viewId, id);
        }
        case "Brand":
            return record((await get("/api/v2/brands/" + positiveId(ticket.brand_id) + ".json")).brand).name === expected;
        case "Group":
            return record((await get("/api/v2/groups/" + positiveId(ticket.group_id) + ".json")).group).name === expected;
        case "Form":
            return record((await get("/api/v2/ticket_forms/" + positiveId(ticket.ticket_form_id) + ".json")).ticket_form).name === expected;
        case "Skills":
            return records(ticket.custom_fields).some(f => f.id === positiveId(setting(action, "Skills field ID"))
                && (f.value === expected || (Array.isArray(f.value) && f.value.includes(expected))));
        case "Public reply":
            const reply = setting(action, "Public reply");
            const comment = comments.find(c => c.public && c.author_id !== ticket.requester_id && c.body === reply);
            return Boolean(comment && (await events()).some(e => e.type === "Comment" && e.public
                && e.body === reply && e.author_id === comment.author_id));
        case "FCR fields":
            return checkFields(ticket, fieldValues(action));
        case "Priority":
            return ticket.priority === setting(action, "Priority");
        case "SLA": {
            const policyName = setting(action, "SLA policy");
            const target = Number(setting(action, "SLA minutes"));
            const policies = records((await get("/api/v2/slas/policies.json")).sla_policies);
            const policy = policies.find(p => p.title === policyName);
            const targets = records(policy?.policy_metrics).filter(m => m.priority === ticket.priority && m.target === target);
            const active = records((await get(base + "/slas/policy_metrics.json")).policy_metrics);
            return targets.some(t => active.some(m => m.metric === t.metric && m.stage === "active" && typeof m.breach_at === "string"));
        }
        case "Closed":
            return expected === "closed" && ticket.status === expected;
        case "Escalation":
            return ticket.status === "hold" && checkFields(ticket, fieldValues(action))
                && record((await get("/api/v2/ticket_forms/" + positiveId(ticket.ticket_form_id) + ".json")).ticket_form).name === setting(action, "Escalation form");
        case "Auto-close": {
            const audit = await events();
            const pending = audit.filter(field("status", "pending")).at(-1);
            const closed = audit.find(field("status", "closed"));
            if (!pending || !closed || ticket.status !== "closed") return false;
            const start = Date.parse(String(pending.time));
            const end = Date.parse(String(closed.time));
            const holidays = (action.data["holidays"] ?? "").split(",");
            let days = 0;
            for (let time = start + 86400000; time <= end && days < 3; time += 86400000) {
                const date = new Date(time + 8 * 3600000);
                if (![0, 6].includes(date.getUTCDay()) && !holidays.includes(date.toISOString().slice(0, 10))) days++;
            }
            return days === 3 && !comments.some(c => c.author_id === ticket.requester_id && Date.parse(String(c.created_at)) > start)
                && closed.actor === positiveId(setting(action, "Automation ID"));
        }
        case "Session ended":
            return (await events()).some(e => e.type === setting(action, "Session event"));
        case "CSAT sent": {
            const audit = await events();
            const resolution = audit.find(e => e.field_name === "status" && ["closed", "solved"].includes(String(e.value)));
            const dispatched = audit.find(e => e.type === setting(action, "CSAT event"));
            return Boolean(resolution && dispatched && Date.parse(String(dispatched.time)) >= Date.parse(String(resolution.time)));
        }
        case "CSAT rating":
            return record(ticket.satisfaction_rating).score === expected;
        case "CSAT feedback":
            return record(ticket.satisfaction_rating).comment === setting(action, "Feedback");
    }
}

export async function runSocialTicket(page: Page, action: Action, checks: Check[], options: RunnerOptions, report?: ReportProgress) {
    socialPreflight(action, setting(action, "URL"), options);
    const destination = action.operation === "Post Facebook comment" ? await selectFacebookPost(page, action, options, report) : action;
    const get = await zendeskClient(page, new URL(action.searchUrl).origin, options);
    const expectedUrl = setting(action, "URL");
    if (action.operation === "Send Messenger message" || action.operation === "Submit positive CSAT") {
        requireValue(facebookMessengerThreadId(expectedUrl) === facebookMessengerThreadId(page.url()), "Messenger did not open the requested conversation.");
    }
    const { operation } = action;
    const create = operation === "Send Messenger message" || operation === "Post Facebook comment";
    const customer = operation === "Submit positive CSAT";
    if (action.data["dedicated ticket"] === "yes") {
        requireValue(action.data["ticket id"], "Set Ticket ID and the original customer message and reference for this sandbox scenario.");
    }
    if (create || customer) {
        const me = record((await get("/api/v2/users/me.json")).user);
        requireValue(me.role === "agent" || me.role === "admin", "Use an authorized Zendesk test agent account.");
    }
    if (create) {
        requireValue(!action.data["ticket id"], "A new ticket check cannot use a seeded ticket ID.");
        requireValue(searchMatch(await get(action.searchUrl)) === undefined, "The reference already exists. Use a fresh run reference.");
        await sendCustomerMessage(page, destination, options);
        await report?.("Facebook submission confirmed. Checking Zendesk for the matching ticket.");
    }
    const change = !create && operation !== "Find social ticket";
    if (change && operation !== "Accept Omnichannel offer") {
        requireValue(action.data["ticket id"], "Supply a dedicated sandbox Ticket ID before changing ticket state.");
    }
    const id = await findTicket(get, action, options, report);
    await report?.("Found Zendesk ticket #" + id + ". Verifying the original comment, requester and channel.");
    let data = await ticketData(get, id, action);
    if (change) {
        if (checks.some(check => check.check === "View")) positiveId(setting(action, "View ID"));
        if (checks.some(check => check.check === "Priority")) setting(action, "Priority");
        if (checks.some(check => check.check === "Online offer")) {
            positiveId(setting(action, "Agent ID"));
            setting(action, "Offer event");
        }
        if (customer) {
            requireValue(record(data.ticket.satisfaction_rating).score === "offered", "The ticket must have an unanswered CSAT request.");
            const label = setting(action, "Rating control");
            const submit = setting(action, "Rating submit");
            const feedback = setting(action, "Feedback");
            const field = setting(action, "Feedback control");
            await page.getByRole("button", { name: label, exact: true }).click({ timeout: options.timeout });
            await page.getByLabel(field, { exact: true }).fill(feedback, { timeout: options.timeout });
            await page.getByRole("button", { name: submit, exact: true }).click({ timeout: options.timeout });
        } else {
            await agentAction(page, action, data, options);
        }
    }
    const deadline = Date.now() + (change ? 30000 : 0);
    let outcomes: Observation[];
    for (;;) {
        outcomes = [];
        for (const check of checks) {
            const passed = await verify(get, action, data, check);
            outcomes.push({ passed, detail: "Zendesk ticket #" + id + " — " + check.check + (passed ? " matched." : " did not match.") });
        }
        if (outcomes.every(outcome => outcome.passed) || Date.now() >= deadline) break;
        await delay(2500, undefined, { signal: options.signal });
        data = await ticketData(get, id, action);
    }
    if (checks.some((c, i) => c.check === "Public reply" && outcomes[i]?.passed)) {
        await checkCustomerReply(page, action, options);
    }
    return { id, outcomes };
}

