export const credentialReviewMarker = "{{CREDENTIAL_REVIEW_REQUIRED}}";

const reviewMarkerPattern = /\{\{\s*CREDENTIAL_REVIEW_REQUIRED\s*\}\}/gi;
const supportedPlaceholder = /^\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|2FA_CODE|OTP_CODE|OTP|MFA_CODE|CREDENTIAL_REVIEW_REQUIRED)\s*\}\}$/i;
const credentialAssignment = /((?:password|secret|api[_ -]?key|access[_ -]?token|otp[_ -]?code)\s*[:=])([^\r\n]*)/gi;
const credentialFill = /(\bfill[\t ]+[^\r\n]*?(?:password|otp|token|secret)[^\r\n]*?[\t ]+with[\t ]+)([^\r\n]+)/gi;
const bearerValue = /(\bBearer[\t ]+)[\w.+/~=-]{8,}/gi;

function unquote(input: string): string {
  return input.trim().replace(/^(?:"([^"]*)"|'([^']*)')[.]?$/, (_, double, single) => double ?? single);
}

export function reviewCredentialText(text: string): { text: string; needsReview: boolean; redacted: boolean } {
  const normalized = text.replace(reviewMarkerPattern, credentialReviewMarker);
  let redacted = false;
  const mark = () => {
    redacted = true;
    return credentialReviewMarker;
  };
  const assignments = normalized.replace(credentialAssignment, (_, label: string, input: string) => {
    const value = unquote(input);
    return `${label} ${supportedPlaceholder.test(value) ? value : mark()}`;
  });
  const fills = assignments.replace(credentialFill, (_, step: string, input: string) => {
    const value = unquote(input);
    if (supportedPlaceholder.test(value) || /^[\w -]+ from Test Data[.]?$/i.test(value)) return `${step}${input}`;
    return `${step}"${mark()}"`;
  });
  const clean = fills.replace(bearerValue, (_, prefix: string) => `${prefix}${mark()}`);
  return { text: clean, needsReview: clean.includes(credentialReviewMarker), redacted };
}
