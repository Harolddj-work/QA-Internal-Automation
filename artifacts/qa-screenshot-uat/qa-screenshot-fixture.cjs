const { createServer } = require("node:http");

const LOOPBACK = "127.0.0.1";
const PORT = 4317;
const ORIGIN = "http://" + LOOPBACK + ":" + PORT;
const EMAIL = "qa-screenshot@example.test";
const PASSWORD = "Fixture-Only-4827!";

const scenarios = [
  { title: "Clean landing page after sign-in", sample: "", expectedMasks: "None on the final page" },
  { title: "Filled email field", sample: '<label for="saved-email">Email</label><input id="saved-email" type="email" value="' + EMAIL + '" readonly>', expectedMasks: "Sign-in identifier" },
  { title: "Populated password input", sample: '<label for="stored-password">Password</label><input id="stored-password" type="password" value="' + PASSWORD + '" readonly>', expectedMasks: "Password" },
  { title: "Revealed password field", sample: '<label for="shown-password">Password</label><input id="shown-password" type="text" value="' + PASSWORD + '" readonly>', expectedMasks: "Password" },
  { title: "Plain-text password echo", sample: '<p id="echo">' + PASSWORD + '</p>', expectedMasks: "Credential" },
  { title: "Email and password echoed as text", sample: '<p>' + EMAIL + '</p><p>' + PASSWORD + '</p>', expectedMasks: "Credential" },
  { title: "Password in a textarea", sample: '<label for="password-note">Password</label><textarea id="password-note" readonly>' + PASSWORD + '</textarea>', expectedMasks: "Password" },
  { title: "Marked sensitive result area", sample: '<section data-qa-sensitive><p>' + PASSWORD + '</p></section>', expectedMasks: "Sensitive area or Credential" },
  { title: "Password in an editable region", sample: '<div contenteditable="true" aria-label="Password">' + PASSWORD + '</div>', expectedMasks: "Password" },
  { title: "Plain-text password split across elements", sample: '<p><span>' + PASSWORD.slice(0, 8) + '</span><span>' + PASSWORD.slice(8) + '</span></p>', expectedMasks: "Credential" },
];

const cases = Array.from({ length: 20 }, (_, index) => ({
  ...scenarios[index % scenarios.length],
  id: "MASK-" + String(index + 1).padStart(3, "0"),
  passOn: index < 10 ? 1 : index < 15 ? 2 : 3,
}));
const casesById = new Map(cases.map(testCase => [testCase.id, testCase]));

function page(title, body) {
  return '<!doctype html><html lang="en"><meta charset="utf-8"><title>' + title + '</title>' +
    '<style>body{font:18px system-ui;background:#f3f5f8;margin:0;color:#141b29}main{max-width:42rem;background:white;padding:2rem;margin:3rem auto;border-radius:1rem}label{display:block;margin-top:1rem}input,textarea,button{display:block;padding:.6rem;font:inherit}input,textarea{width:25rem}button{margin-top:1rem}#result{padding:.7rem;background:#e7edf6;border-radius:.4rem}#echo,[contenteditable]{width:25rem}</style>' +
    '<main><h1>' + title + '</h1>' + body + '</main></html>';
}

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  response.end(body);
}

function createFixtureServer() {
  const attempts = new Map();
  return createServer(async (request, response) => {
    const url = new URL(request.url, ORIGIN);
    const id = /^\/cases\/(MASK-\d{3})$/.exec(url.pathname)?.[1];
    const testCase = casesById.get(id);
    if (!testCase) {
      send(response, 404, page("QA screenshot fixture", "<p>Open a case URL listed in the workbook.</p>"));
      return;
    }

    if (request.method === "GET") {
      send(response, 200, page("Fixture sign-in", '<p>' + testCase.id + '</p><form method="post">' +
        '<label for="email">Email</label><input id="email" name="email" type="email" required>' +
        '<label for="password">Password</label><input id="password" name="password" type="password" required>' +
        '<button id="sign-in" type="submit">Sign in</button></form>'));
      return;
    }
    if (request.method !== "POST") {
      send(response, 405, "Method not allowed");
      return;
    }

    try {
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 4096) {
          send(response, 413, "Form is too large");
          return;
        }
      }
      const fields = new URLSearchParams(body);
      if (fields.get("email") !== EMAIL || fields.get("password") !== PASSWORD) {
        send(response, 403, page("Fixture sign-in rejected", '<p id="result">Use the synthetic credentials from the workbook.</p>'));
        return;
      }

      const attempt = (attempts.get(testCase.id) ?? 0) + 1;
      const ready = attempt >= testCase.passOn;
      if (ready) attempts.delete(testCase.id);
      else attempts.set(testCase.id, attempt);

      send(response, 200, page(testCase.title, '<p>' + testCase.id + ' · Attempt ' + attempt + '</p>' +
        '<p id="result">' + (ready ? "Ready" : "Waiting") + '</p>' + testCase.sample));
    } catch {
      if (!response.headersSent) send(response, 400, "Could not read the fixture form");
    }
  });
}

if (require.main === module) {
  createFixtureServer().listen(PORT, LOOPBACK, () => console.log("QA screenshot fixture listening at " + ORIGIN));
}

module.exports = { cases, createFixtureServer, EMAIL, PASSWORD, ORIGIN };
