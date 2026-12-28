import type { PlannedAction } from "../types/conversion.types.ts";

export const instagramPostNavigation = /^Go to (?:the )?post URL\.?$/i;
export const instagramCommentStep = /^Leave a comment\s+(?:("(?:[^"\\\r\n]|\\.)*")|using Message text from Test Data)\.?$/i;
export const linkedInstagramCommentStep = /^Open matching Instagram post comment ticket in Zendesk Views using the linked sender\.?$/i;

export function instagramCommentActions(message: string): PlannedAction[] {
  const composer = {
    strategy: "css",
    value: 'textarea:is([aria-label="Add a comment…"],[placeholder="Add a comment…"],[aria-label="Add a comment..."],[placeholder="Add a comment..."]):visible',
  } as const;
  return [
    { type: "waitFor", locator: composer, state: "visible", description: "Wait for the Instagram comment box." },
    { type: "fill", locator: composer, value: message, description: "Enter the Instagram comment." },
    { type: "click", locator: { strategy: "role", value: "button", name: "Post", exact: true }, description: "Post the Instagram comment." },
  ];
}
