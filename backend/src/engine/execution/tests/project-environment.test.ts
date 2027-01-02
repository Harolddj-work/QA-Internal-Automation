import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Browser, Route } from "playwright";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import { readEnvironmentCredentials, sealEnvironmentCredentials } from "../../qa/project-environment-credentials.ts";
import { applyProjectEnvironment, projectEnvironmentRuntime, type RunEnvironment } from "../../qa/project-environment.ts";
import { writeQaWorkbook } from "../../qa/workbook.ts";
import { runWorkflow } from "../../workflow/workflow.ts";
import { executeAttempt, optionsFromEnv, type InstructionCase } from "../runner.ts";

const source = "https://sandbox.example.test";
const target = "https://uat.example.test";
const environment: RunEnvironment = {
    id: "uat",
    name: "UAT",
    base_url: `${target}/help`,
    sourceBaseUrl: `${source}/support`,
    auth_mode: "none",
    ticket_forms: { SUPPORT: { value: "456", original: "123" } },
};

const saved: QaCaseContent = {
    title: "Check support form",
    precondition: "Sandbox is available",
    steps: "1. Navigate to the URL in Test Data\n2. Select the option with value {{TICKET_FORM_SUPPORT}} in #form",
    testData: `URL: ${source}/support/new?ticket_form_id=123&return=1\nOther: https://unrelated.example.test/support`,
    expected: "URL contains {{BASE_URL}}/new?ticket_form_id={{TICKET_FORM_SUPPORT}}",
    method: "exact",
    assertionMethods: {},
    draft: false,
};

test("resolves legacy URLs and ticket forms and compiles the same case for two environments", () => {
    const original = structuredClone(saved);
    for (const variant of [environment, { ...environment, base_url: environment.sourceBaseUrl, ticket_forms: { SUPPORT: { value: "123", original: "123" } } }]) {
        const content = applyProjectEnvironment(saved, variant);
        const mapped = mapStrictBrowserCase({ testSteps: content.steps, testData: content.testData, expectedOutput: content.expected });
        const form = variant.ticket_forms.SUPPORT;
        assert.ok(form);
        const id = form.value;
        assert.deepEqual(mapped.clarificationQuestions, []);
        assert.equal(mapped.actions[0]?.url, `${variant.base_url}/new?ticket_form_id=${id}&return=1`);
        assert.equal(mapped.actions[1]?.value, id);
        assert.equal(mapped.assertions[0]?.expected, `${variant.base_url}/new?ticket_form_id=${id}`);
        assert.match(content.testData, /https:\/\/unrelated\.example\.test\/support/);
    }
    assert.deepEqual(saved, original);
    assert.throws(() => applyProjectEnvironment(saved, { ...environment, ticket_forms: {} }), /Set \{\{TICKET_FORM_SUPPORT\}\}/);
});

test("runs are restricted to the approved target and credentials are bound to that environment", () => {
    const env = { QA_ALLOWED_ORIGINS: `${source},${target}`, QA_STORAGE_STATE: "legacy.json", QA_ZENDESK_OAUTH_TOKEN: "legacy" };
    assert.deepEqual(projectEnvironmentRuntime(environment, {}, env), { QA_ALLOWED_ORIGINS: target, QA_TARGET_ENVIRONMENT: "UAT" });
    assert.throws(() => projectEnvironmentRuntime(environment, {}, { QA_ALLOWED_ORIGINS: source }), /must be in the server/);
    const auth = { ...environment, auth_mode: "login" as const };
    const credentials = { login: { username: "sandbox-user", password: "fixture-password" } };
    const envelope = sealEnvironmentCredentials(credentials, "fixture-key", "project-id", auth);
    assert.doesNotMatch(envelope, /fixture-password/);
    assert.deepEqual(readEnvironmentCredentials(envelope, "fixture-key", "project-id", auth), credentials);
    assert.deepEqual(readEnvironmentCredentials(envelope, "fixture-key", "PROJECT-ID", { ...auth, id: "UAT" }), credentials);
    assert.throws(() => readEnvironmentCredentials(envelope, "fixture-key", "other-project", auth), /credentials are unavailable/);
    assert.throws(() => readEnvironmentCredentials(envelope, "fixture-key", "project-id", { ...auth, base_url: source }), /credentials are unavailable/);
});

test("shared Facebook setup uses only approved origins for the selected environment", () => {
    const facebook = "https://www.facebook.com";
    const env = { QA_ALLOWED_ORIGINS: [target, facebook, source].join(",") };
    const content = { ...saved, socialSetup: { uat: { url: facebook + "/messages/t/123" } } };
    const selection = [{ caseId: "1", key: "FBM-01", version: 1, content }];
    assert.equal(projectEnvironmentRuntime(environment, {}, env, selection).QA_ALLOWED_ORIGINS, target + "," + facebook);
    assert.equal(projectEnvironmentRuntime(environment, {}, env).QA_ALLOWED_ORIGINS, target);
    assert.equal(projectEnvironmentRuntime(environment, {}, { QA_ALLOWED_ORIGINS: target }, selection).QA_ALLOWED_ORIGINS, target);
});

test("resolves credentials at browser fill time and withholds login screenshots", async () => {
    const auth: RunEnvironment = { ...environment, auth_mode: "login" };
    const input = applyProjectEnvironment({
        ...saved,
        steps: "1. Navigate to {{BASE_URL}}/login\n2. Fill #email with Email from Test Data\n3. Fill #password with Password from Test Data",
        testData: "Email: source-agent@example.test\nPassword: {{VAULT_CRED_012345abcdef}}",
        expected: "URL contains {{BASE_URL}}/login",
    }, auth, "source-agent@example.test");
    const mapping = mapStrictBrowserCase({ testSteps: input.steps, testData: input.testData, expectedOutput: input.expected });
    assert.deepEqual(mapping.clarificationQuestions, []);
    const instruction = {
        testCaseId: "INT04", sourceSheet: "QA", sourceRow: 2, actions: mapping.actions,
        assertions: mapping.assertions, status: "READY", defaultAssertionApplied: false,
    } as InstructionCase;
    const fills: [string, string][] = [];
    let url = "about:blank";
    const page = {
        goto: async (next: string) => { url = next; }, url: () => url,
        on() {}, off() {}, setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, isClosed: () => false,
        locator: (locator: string) => ({ fill: async (value: string) => { fills.push([locator, value]); } }),
    };
    const browser = {
        newContext: async () => ({ route: async () => {}, newPage: async () => page, pages: () => [page], close: async () => {} }),
    } as unknown as Browser;
    const options = optionsFromEnv({ QA_ALLOWED_ORIGINS: target });
    const result = await executeAttempt(browser, instruction, 1, {
        ...options,
        environmentLogin: { username: "uat-agent@example.test", password: "uat-fixture-password" },
        screenshotDirectory: "unused-fixture-path",
    });
    assert.equal(result.status, "PASS", JSON.stringify(result.errors));
    assert.equal(url, `${target}/help/login`);
    assert.deepEqual(fills, [["css=#email", "uat-agent@example.test"], ["css=#password", "uat-fixture-password"]]);
    assert.match(result.screenshotIssue ?? "", /withheld/);
    assert.doesNotMatch(JSON.stringify(result), /uat-fixture-password|uat-agent@example/);
});

test("Zendesk environment authorization stays on the selected origin when an API redirects", async () => {
    const origin = "https://sandbox.zendesk.com";
    const targetUrl = `${origin}/api/v2/tickets.json`;
    const mapping = mapStrictBrowserCase({ testSteps: `1. Navigate to ${targetUrl}`, expectedOutput: `URL is ${targetUrl}` });
    const instruction = {
        testCaseId: "INT04", sourceSheet: "QA", sourceRow: 2, actions: mapping.actions, assertions: mapping.assertions,
    } as InstructionCase;
    let handleRoute: ((route: Route) => Promise<void>) | undefined;
    let aborted = false;
    const page = {
        goto: async () => handleRoute?.({
            request: () => ({ frame: () => ({ parentFrame: () => null }), url: () => targetUrl, isNavigationRequest: () => true, headers: () => ({}) }),
            fetch: async (options: Parameters<Route["fetch"]>[0]) => {
                assert.equal(options?.maxRedirects, 0);
                assert.equal(options?.headers?.authorization, "Bearer synthetic-access-token");
                return { headers: () => ({ location: "https://other.zendesk.com/api/v2/tickets.json" }), status: () => 302 };
            },
            abort: async () => { aborted = true; },
        } as unknown as Route),
        locator: () => ({ first: () => ({ textContent: async () => null }) }),
        url: () => targetUrl, on() {}, setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, isClosed: () => false,
    };
    const browser = {
        newContext: async () => ({
            route: async (_pattern: string, callback: (route: Route) => Promise<void>) => { handleRoute = callback; },
            newPage: async () => page, pages: () => [page], close: async () => {},
        }),
    } as unknown as Browser;
    const options = optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ZENDESK_OAUTH_TOKEN: "synthetic-access-token" });
    const result = await executeAttempt(browser, instruction, 1, { ...options, managedEnvironment: true });
    assert.equal(aborted, true);
    assert.match(result.errors.join(), /approved-origin policy/);
});

test("reports rejected managed Zendesk OAuth navigation before a URL assertion can pass", async () => {
    const origin = "https://sandbox.zendesk.com";
    const attempts = [
        { status: 200, path: "/api/v2/tickets.json", managedEnvironment: true },
        { status: 401, path: "/api/v2/tickets.json", managedEnvironment: true, error: /rejected.*HTTP 401/ },
        { status: 403, path: "/api/v2/tickets.json", managedEnvironment: true, error: /denied access.*HTTP 403/ },
        { status: 401, path: "/hc/en-us/requests/new", managedEnvironment: true },
        { status: 401, path: "/api/v2/tickets.json", managedEnvironment: false },
    ];
    const options = optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ZENDESK_OAUTH_TOKEN: "synthetic-access-token" });
    for (const { status, path, managedEnvironment, error } of attempts) {
        const url = `${origin}${path}`;
        const mapping = mapStrictBrowserCase({ testSteps: `1. Navigate to ${url}`, expectedOutput: `URL is ${url}` });
        const instruction = {
            testCaseId: "INT04", sourceSheet: "QA", sourceRow: 2, actions: mapping.actions, assertions: mapping.assertions,
        } as InstructionCase;
        const page = {
            goto: async () => ({ url: () => url, status: () => status }),
            locator: () => ({ first: () => ({ textContent: async () => null }) }),
            url: () => url, on() {}, setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, isClosed: () => false,
        };
        const browser = {
            newContext: async () => ({ route: async () => {}, newPage: async () => page, pages: () => [page], close: async () => {} }),
        } as unknown as Browser;
        const result = await executeAttempt(browser, instruction, 1, { ...options, managedEnvironment });
        if (error) {
            assert.equal(result.status, "ERROR");
            assert.match(result.errors.join(), error);
            assert.equal(result.assertions.length, 0);
        } else {
            assert.equal(result.status, "PASS", JSON.stringify(result.errors));
        }
        assert.doesNotMatch(JSON.stringify(result), /synthetic-access-token/);
    }
});

test("the same workbook case runs against two environments in Chromium", async () => {
    const targets = [
        { name: "Sandbox", form: "123", username: "sandbox-agent", password: "sandbox-fixture-password" },
        { name: "UAT", form: "456", username: "uat-agent", password: "uat-fixture-password" },
    ];
    const origins: string[] = [];
    const visits: string[] = [];
    const servers = targets.map((target) => createServer((request, response) => {
        if (request.url !== `/request?ticket_form_id=${target.form}`) {
            response.writeHead(404).end();
            return;
        }
        visits.push(target.name);
        response.writeHead(200, { "Content-Type": "text/html" }).end(`<!DOCTYPE html>
            <input id="username"><input id="password" type="password"><button id="login">Sign in</button><p id="outcome">Waiting</p>
            <script>document.querySelector('#login').onclick = () => {
                if (document.querySelector('#username').value === '${target.username}' && document.querySelector('#password').value === '${target.password}') {
                    document.querySelector('#outcome').textContent = 'Ready';
                }
            };</script>`);
    }));
    const directory = await mkdtemp(path.join(os.tmpdir(), "qa-environment-test-"));
    try {
        for (const server of servers) {
            const listening = once(server, "listening");
            server.listen(0, "127.0.0.1");
            await listening;
            const address = server.address();
            assert.ok(address && typeof address === "object");
            origins.push(`http://127.0.0.1:${address.port}`);
        }
        const content: QaCaseContent = {
            ...saved,
            channel: "Web",
            steps: "1. Navigate to the URL in Test Data\n2. Fill #username with Username from Test Data\n3. Fill #password with Password from Test Data\n4. Click #login",
            testData: `URL: ${origins[0]}/request?ticket_form_id=123\nUsername: {{ENV_USERNAME}}\nPassword: {{ENV_PASSWORD}}`,
            expected: '#outcome displays "Ready"',
        };
        for (const [index, target] of targets.entries()) {
            const config: RunEnvironment = {
                ...environment, name: target.name, base_url: origins[index]!, sourceBaseUrl: origins[0]!, auth_mode: "login",
                ticket_forms: { SUPPORT: { value: target.form, original: "123" } },
            };
            const boundCase = applyProjectEnvironment(content, config);
            const original = path.join(directory, `${target.name}.xlsx`);
            await writeQaWorkbook(original, [{ key: "INT04-01", caseId: "case-id", version: 1, content: boundCase }]);
            const env = projectEnvironmentRuntime(config, {}, { QA_ALLOWED_ORIGINS: origins.join(","), QA_ALLOW_REPEAT: "1", QA_HEADLESS: "true" });
            const workflow = await runWorkflow({
                original, outputDir: directory, env,
                validation: { caseValidation: new Map([["INT04-01", boundCase]]), environmentLogin: target, managedEnvironment: true },
            });
            const rawResult = await readFile(workflow.executionResults, "utf8");
            const result = JSON.parse(rawResult);
            assert.equal(result.environment.environment, target.name);
            assert.equal(result.cases[0].status, "PASS", result.cases[0].remarks);
            assert.ok(!rawResult.includes(target.password));
        }
        assert.deepEqual(visits, ["Sandbox", "UAT"]);
        assert.match(content.testData, /ticket_form_id=123/);
        assert.match(content.testData, /\{\{ENV_PASSWORD\}\}/);
    } finally {
        await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
        await rm(directory, { recursive: true, force: true });
    }
});
