import { DELETE as clearSession, GET as getSession, POST as startSession } from "../browser-account-session/[provider]/route";

export const runtime = "nodejs";
export const maxDuration = 240;

const instagram = { params: Promise.resolve({ provider: "instagram" }) };

export function GET(request: Request) {
  return getSession(request, instagram);
}

export function POST(request: Request) {
  return startSession(request, instagram);
}

export function DELETE(request: Request) {
  return clearSession(request, instagram);
}
