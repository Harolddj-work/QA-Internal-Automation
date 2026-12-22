export const screenshotMaskCategories = [
    "Password", "Verification code", "Sign-in identifier", "Credential", "Sensitive area",
    "Personal information", "Financial or identity information", "Sensitive preview",
] as const;
export type ScreenshotMaskCategory = typeof screenshotMaskCategories[number];

interface RedactionMarkers {
    marker: string;
    overlay: string;
    checked: string;
    secrets: string[];
}

// Playwright serializes this function and runs it in the page. Keep its helpers local.
export function markScreenshotRedactions(root: Element, { marker, overlay, checked, secrets }: RedactionMarkers): ScreenshotMaskCategory[] {
    const categories = new Set<ScreenshotMaskCategory>();
    const doc = root.ownerDocument;
    const password = /\b(?:password|passphrase|passwd|pwd)\b/i;
    const code = /one[\s_-]*time[\s_-]*(?:code|password)|(?:verification|security|recovery|backup|authenticator|2fa|mfa)[\s_-]*code|\b(?:otp|totp|passcode|pin)\b/i;
    const credential = /(?:api|access|refresh|auth|session|id)[\s_-]*(?:key|token|secret)|(?:client|webhook)[\s_-]*secret|private[\s_-]*key|\b(?:authorization|session cookie|set-cookie|cookie)\b/i;
    const financial = /\b(?:card\s*(?:number|holder|expiry|expiration|security code)|(?:credit|debit)\s+card|bank\s+account|account\s+(?:number|holder)|routing\s+number|iban|swift\s+code|cvv|cvc|social\s+security|ssn|tax\s+id|passport|driver.?s?\s+licen[cs]e|government\s+id|national\s+id|security\s+(?:question|answer))\b/i;
    const personal = /\b(?:e-?mail|telephone|phone|mobile(?:\s+number)?|(?:street|mailing|billing|shipping|home|postal)\s+address|postal\s+code|zip\s+code|date\s+of\s+birth|birth\s*date|dob|(?:first|last|given|family|full|legal|customer|requester)\s+name)\b/i;
    const syntheticEmail = /^[^\s@]+@(?:[^\s@]+\.)?(?:(?:example\.(?:com|org|net))|[^\s@.]+\.(?:test|example|invalid)|localhost)$/i;
    const labelAndValue = /^\s*([\p{L}\d _-]{2,60})\s*[:=]\s*(\S.*)$/gmu;
    const patterns: readonly [RegExp, ScreenshotMaskCategory][] = [
        [/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "Personal information"],
        [/(?<![\w#])(?:\+\d{1,3}[ -]?)?(?:\(\d{3}\)|\d{3})[ -]\d{3}[ -]\d{4}(?![\w])/g, "Personal information"],
        [/\+\d{1,3}(?:[ -]\d{2,5}){2,5}\b/g, "Personal information"],
        [/\b(?:\d{4}[ -]){3}\d{4}\b|\b\d{3}-\d{2}-\d{4}\b/g, "Financial or identity information"],
        [/\b\d{1,6}\s+(?:[\p{L}][\p{L}.'-]*\s+){1,5}(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Lane|Court)\b/giu, "Personal information"],
        [/\b(?:Bearer|Basic)\s+[\w.+/~=-]{6,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi, "Credential"],
        [/https?:\/\/[^\s<>"']*(?:[?&#](?:access_token|refresh_token|token|code|key|secret|signature|sig|otp)=|\/(?:password[_-]?reset|reset[_-]?password|password\/reset|magic[_-]?link|one[_-]?time)[/?#])[^\s<>"']*/gi, "Credential"],
        [/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g, "Credential"],
    ];

    const redaction = {
        category(hint: string): ScreenshotMaskCategory | undefined {
            const label = hint.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
            if (code.test(label)) return "Verification code";
            if (password.test(label)) return "Password";
            if (credential.test(label)) return "Credential";
            if (financial.test(label)) return "Financial or identity information";
            if (personal.test(label) || /^(?:name|address|requester|customer)$/i.test(label.trim())) return "Personal information";
            if (/\b(?:username|user name|login identifier)\b/i.test(label)) return "Sign-in identifier";
        },
        ranges(text: string, synthetic: boolean) {
            const ranges: Array<{ start: number; length: number; category: ScreenshotMaskCategory }> = [];
            for (const secret of secrets) {
                if (secret.length < 4 && text.trim() !== secret) continue;
                for (let start = text.indexOf(secret); start !== -1; start = text.indexOf(secret, start + secret.length)) {
                    ranges.push({ start, length: secret.length, category: "Credential" });
                }
            }
            for (const [pattern, category] of patterns) {
                for (const match of text.matchAll(pattern)) {
                    if (category !== "Personal information" || (!synthetic && !syntheticEmail.test(match[0]))) {
                        ranges.push({ start: match.index, length: match[0].length, category });
                    }
                }
            }
            for (const match of text.matchAll(labelAndValue)) {
                const category = redaction.category(match[1]!);
                const value = match[2]!;
                if (!category) continue;
                const start = match.index + match[0].lastIndexOf(value);
                if (category === "Personal information") {
                    if (synthetic || syntheticEmail.test(value.trim().split(/[\s,;|]/, 1)[0] ?? "")) continue;
                    if (ranges.some(range => range.start === start && range.category === category)) continue;
                }
                ranges.push({ start, length: value.length, category });
            }
            return ranges;
        },
        maskText(text: Node, start: number, length: number, category: ScreenshotMaskCategory) {
            const range = doc.createRange();
            range.setStart(text, start);
            range.setEnd(text, start + length);
            for (const rect of range.getClientRects()) {
                if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) continue;
                const box = doc.createElement("div");
                box.setAttribute(overlay, "");
                box.setAttribute("aria-hidden", "true");
                Object.assign(box.style, { position: "fixed", pointerEvents: "none", zIndex: "2147483647", margin: "0", border: "0",
                    left: `${rect.left - 1}px`, top: `${rect.top - 1}px`, width: `${rect.width + 2}px`, height: `${rect.height + 2}px` });
                doc.documentElement.append(box);
                categories.add(category);
            }
        },
    };

    const trees: (Document | ShadowRoot)[] = [doc];
    for (const tree of trees) {
        for (const node of tree.querySelectorAll("*")) {
            if (node.shadowRoot) trees.push(node.shadowRoot);
            if (node.matches("html, body, head, script, style, template, noscript") || node.closest(`[${marker}]`)) continue;
            if (!node.getClientRects().length || getComputedStyle(node).visibility !== "visible") continue;
            const field = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement;
            const editor = node.matches('[contenteditable]:not([contenteditable="false"]), [role="textbox"]');
            const autocomplete = node.getAttribute("autocomplete") ?? "";
            const labels = field ? Array.from(node.labels ?? [], label => label.textContent ?? "") : [];
            const labelledBy = (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => tree.getElementById(id)?.textContent ?? "");
            const hint = [node.id, node.getAttribute("name"), node.getAttribute("aria-label"), node.getAttribute("placeholder"),
                node.getAttribute("data-test-id"), ...labels, ...labelledBy].join(" ").trim();
            const synthetic = Boolean(node.closest("[data-qa-synthetic]"));
            if (node.closest("[data-sensitive], [data-qa-sensitive]")) {
                node.setAttribute(marker, "");
                categories.add("Sensitive area");
            } else if (node.matches('img, svg, canvas, video, object, embed, iframe, [role="img"]') && (
                node.closest('[data-qa-attachment-preview], [data-test-id*="attachment-preview" i]') ||
                /attachment|qr[\s_-]*code|authenticator/i.test(`${hint} ${node.getAttribute("alt") ?? ""} ${node.getAttribute("title") ?? ""}`) ||
                /\/(?:attachments|attachment)\//i.test(node.getAttribute("src") ?? "")
            )) {
                node.setAttribute(marker, "");
                categories.add("Sensitive preview");
            } else if (field || editor) {
                const value = field ? node.value : node.textContent ?? "";
                const category = node instanceof HTMLInputElement && node.type === "password" || /(?:^|\s)(?:current|new)-password\b/i.test(autocomplete) ? "Password"
                    : /\bone-time-code\b/i.test(autocomplete) ? "Verification code"
                    : /\bcc-/i.test(autocomplete) ? "Financial or identity information"
                    : /\b(?:name|given-name|family-name|street-address|address-line\d|postal-code|bday(?:-\w+)?|email|tel(?:-\w+)?)\b/i.test(autocomplete) ? "Personal information"
                    : redaction.category(hint) ?? (node instanceof HTMLInputElement && /^(?:email|tel)$/.test(node.type) ? "Personal information" : undefined);
                const sensitiveField = category === "Personal information" && (synthetic || syntheticEmail.test(value.trim())) ? undefined : category;
                const match = redaction.ranges(value, synthetic)[0];
                if (sensitiveField || (field && match)) {
                    node.setAttribute(marker, "");
                    categories.add(sensitiveField ?? match!.category);
                }
            }
            if (node.hasAttribute(marker)) continue;
            const adjacentLabel = node.previousElementSibling;
            const adjacentHint = adjacentLabel?.matches('label, dt, th, [data-qa-field-label]')
                ? redaction.category((adjacentLabel.textContent ?? "").trim().replace(/:$/, "")) : undefined;
            const identityLink = node.closest('a[href*="/agent/users/"]');
            for (const child of node.childNodes) {
                if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue;
                const value = child.textContent;
                if (adjacentHint && (adjacentHint !== "Personal information" || (!synthetic && !syntheticEmail.test(value.trim())))) {
                    redaction.maskText(child, 0, value.length, adjacentHint);
                } else if (identityLink && !synthetic) {
                    redaction.maskText(child, 0, value.length, "Personal information");
                }
                for (const match of redaction.ranges(value, synthetic)) {
                    redaction.maskText(child, match.start, match.length, match.category);
                }
            }
        }
    }
    root.setAttribute(checked, "");
    return [...categories];
}
