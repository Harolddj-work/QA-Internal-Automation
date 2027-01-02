import { createServer } from "node:http";
import { once } from "node:events";

const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>QA chat fixture</title>
<h1>QA chat fixture</h1>
<form id="chat"><label>Message <input id="message" data-qa-chat="input"></label><button id="send" data-qa-chat="send">Send</button></form>
<div id="replies" aria-live="polite"><p class="bot-reply" data-qa-chat="reply">Welcome to the QA fixture.</p></div>
<script>
  const message = document.querySelector('#message');
  let order;
  document.querySelector('#chat').addEventListener('submit', (event) => {
    event.preventDefault();
    const prompt = message.value;
    message.value = '';
    if (prompt === 'No reply') return;
    if (prompt === 'My order is QA-123') order = 'QA-123';
    const responses = {
      'Hello': 'Hello!',
      'What is the refund period?': 'Returns are accepted within 14 days.',
      'My order is QA-123': 'Order QA-123 received.',
      'Repeat my order number': order ? 'Order: ' + order : 'I do not have your order number.',
      'How long do I have to return it?': 'You have two weeks to return it.',
    };
    const reply = document.createElement('p');
    reply.className = 'bot-reply';
    reply.dataset.qaChat = 'reply';
    reply.textContent = responses[prompt] ?? 'Please ask a fixture question.';
    setTimeout(() => document.querySelector('#replies').append(reply), 20);
  });
</script></html>`;

export async function startConversationFixture(port = 0) {
  const server = createServer((request, response) => {
    if (request.url !== "/chat") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture failed to bind a loopback port.");
  return { server, url: `http://127.0.0.1:${address.port}/chat` };
}

if (import.meta.main) {
  const { url } = await startConversationFixture(4177);
  process.stdout.write(`QA chat fixture listening at ${url}\n`);
}
