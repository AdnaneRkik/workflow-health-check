const test = require("node:test");
const assert = require("node:assert");
const { check, toText, RULES } = require("../public/checker.js");
const S = require("../public/samples.js");

const copy = (o) => JSON.parse(JSON.stringify(o));
const rules = (wf) => check(wf).findings.map((f) => f.rule).sort();
const node = (wf, name) => wf.nodes.find((n) => n.name === name);
// Start from a workflow with no findings, plant one fault, expect exactly that rule.
const plant = (base, fn) => { const w = copy(base); fn(w); return rules(w); };

test("clean n8n and Make workflows raise nothing", () => {
  assert.deepEqual(rules(S.clean), []);
  assert.deepEqual(rules(S.cleanMake), []);
});

const n8nFaults = {
  noErrorPath: (w) => { delete w.settings.errorWorkflow; },
  noRetry: (w) => { delete node(w, "Get customers").retryOnFail; },
  duplicate: (w) => { node(w, "Skip orders already seen").type = "n8n-nodes-base.noOp"; delete node(w, "Create invoice").parameters.headerParameters; },
  softDuplicate: (w) => { delete node(w, "Create invoice").parameters.headerParameters; },
  deadRetry: (w) => { node(w, "Get customers").parameters.options.response = { response: { neverError: true } }; },
  paging: (w) => { node(w, "Get customers").parameters.options = {}; },
  secret: (w) => { node(w, "Create invoice").parameters.headerParameters.parameters.push({ name: "X-API-Key", value: "abcd1234efgh5678" }); },
  hiddenError: (w) => { node(w, "Add or update order log").onError = "continueRegularOutput"; },
  disabled: (w) => { node(w, "Add or update order log").disabled = true; },
  unconnected: (w) => { w.nodes.push({ name: "Lost step", type: "n8n-nodes-base.set", parameters: {} }); },
  pinned: (w) => { w.pinData = { "New order webhook": [{ json: { email: "a@example.com" } }] }; },
};
for (const [rule, fn] of Object.entries(n8nFaults)) test("n8n fault: " + rule, () => assert.deepEqual(plant(S.clean, fn), [rule]));

const makeFaults = {
  noHandler: (w) => { w.flow.forEach((m) => delete m.onerror); },
  noRetry: (w) => { w.metadata.scenario.dlq = false; delete w.flow[1].onerror; },
  duplicate: (w) => { delete w.flow[2].filter; },
  paging: (w) => { w.flow[1].mapper.limit = 50; },
  secret: (w) => { w.flow[2].mapper.note = "xoxb-000000000000-demo"; },
  hiddenError: (w) => { w.flow[1].onerror = [{ id: 7, module: "builtin:Ignore" }]; },
  unconnected: (w) => { w.metadata.designer.orphans = [[{ id: 9, module: "slack:CreateMessage" }]]; },
};
for (const [rule, fn] of Object.entries(makeFaults)) test("Make fault: " + rule, () => assert.deepEqual(plant(S.cleanMake, fn), [rule]));

test("every rule has at least one planted fault", () => {
  assert.deepEqual([...new Set([...Object.keys(n8nFaults), ...Object.keys(makeFaults)])].sort(), Object.keys(RULES).sort());
});

test("things that look risky but are fine are left alone", () => {
  assert.deepEqual(plant(S.clean, (w) => { // key comes from an expression, not typed in
    node(w, "Create invoice").parameters.headerParameters.parameters.push({ name: "X-API-Key", value: "={{ $env.BILLING_KEY }}" });
  }), []);
  assert.deepEqual(plant(S.clean, (w) => { // one record, not a list
    const n = node(w, "Get customers"); n.parameters.options = {}; n.parameters.url = "=https://shop.example/api/customers/{{ $json.id }}";
  }), []);
  assert.deepEqual(plant(S.clean, (w) => { // an AI model feeds an agent, so it has no normal incoming line
    w.nodes.push({ name: "Agent", type: "@n8n/n8n-nodes-langchain.agent", parameters: {}, retryOnFail: true }, { name: "Model", type: "@n8n/n8n-nodes-langchain.lmChatAnthropic", parameters: {} });
    w.connections["Add or update order log"] = { main: [[{ node: "Agent", type: "main", index: 0 }]] };
    w.connections.Model = { ai_languageModel: [[{ node: "Agent", type: "ai_languageModel", index: 0 }]] };
  }), []);
});

test("false alarms found by running public exports stay fixed", () => {
  const key = (v) => plant(S.clean, (w) => { node(w, "Create invoice").parameters.headerParameters.parameters.push({ name: "Authorization", value: v }); });
  for (const v of ["Bearer YOUR_API_KEY_HERE", "Bearer __OPENAI_API_KEY__", "user_token TOKEN_VALUE_YOUR", "REPLACE_WITH_KEY"]) assert.deepEqual(key(v), [], v);
  assert.deepEqual(key("Bearer 8f3kd02mfk39dkf02mdk"), ["secret"]);
  assert.deepEqual(plant(S.cleanMake, (w) => { // asking an AI service is not creating a record
    delete w.flow[2].filter; w.flow[2].module = "http:ActionSendData"; w.flow[2].mapper = { method: "post", url: "https://api.openai.com/v1/chat/completions" };
  }), []);
  assert.deepEqual(plant(S.clean, (w) => { w.nodes[0].type = "n8n-nodes-base.cron"; }), []);
  assert.deepEqual(plant(S.clean, (w) => { // links written with step ids
    const id = Object.fromEntries(w.nodes.map((n) => [n.name, n.id]));
    w.connections = JSON.parse(JSON.stringify(w.connections).replace(/"([^"]+)"/g, (m, k) => (id[k] ? '"' + id[k] + '"' : m)));
  }), []);
});

test("an error output that goes nowhere is reported", () => {
  assert.deepEqual(plant(S.clean, (w) => { w.connections["Create invoice"].main.pop(); }).includes("hiddenError"), true);
});

test("the report never prints a full secret", () => {
  const text = toText(check(S.orders));
  assert.ok(text.includes("CRITICAL"));
  assert.ok(!text.includes("NOTAREALKEY"));
});

test("a damaged export gives a readable message", () => {
  assert.throws(() => check({ ...S.clean, connections: { "New order webhook": { main: "broken" } } }), /damaged/);
  assert.throws(() => check({ ...S.cleanMake, flow: [null] }), /damaged/);
});

test("bad input gives a readable message", () => {
  assert.throws(() => check("not json"), /not valid JSON/);
  assert.throws(() => check("{}"), /No steps found/);
  assert.throws(() => check("null"), /No steps found/);
});

test("an operation left at its default is still understood", () => {
  // n8n leaves the operation out of the export when it is the default one
  const swap = (type, parameters) => plant(S.clean, (w) => { node(w, "Skip orders already seen").type = "n8n-nodes-base.noOp"; const n = node(w, "Create invoice"); n.type = type; n.parameters = parameters; });
  assert.ok(swap("n8n-nodes-base.jira", {}).includes("duplicate"));
  assert.ok(swap("n8n-nodes-base.notion", { resource: "databasePage" }).includes("duplicate"));
  assert.ok(swap("n8n-nodes-base.hubspot", { resource: "ticket" }).includes("duplicate"));
  assert.ok(!swap("n8n-nodes-base.hubspot", {}).includes("duplicate")); // the default for contacts is create or update
  assert.ok(!swap("n8n-nodes-base.airtable", {}).includes("duplicate")); // the default reads a record
  assert.ok(!swap("n8n-nodes-base.slack", { resource: "user" }).includes("duplicate"));
});

test("keys inside code, web addresses and request bodies are found", () => {
  const code = (jsCode) => plant(S.clean, (w) => { node(w, "Create invoice").parameters.note = jsCode; });
  for (const v of [
    'const apiKey = "a8f3k20dkf93";', "let dbPassword = 'winter2026!x';", '{"client_secret": "9f8e7d6c5b4a"}',
    "https://admin:s3cretpass@shop.example/api/orders.json", "postgres://app:hunter22@db.example:5432/shop",
    "https://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz", 'const a = "YOUR_API_KEY_1"; const token = "a8f3k20dkf93";',
  ]) assert.deepEqual(code(v), ["secret"], v);
  for (const v of [
    'const apiKey = $env.BILLING_KEY;', 'const apiKey = "YOUR_API_KEY_1";', 'const pageToken = "";', "const token = `${$json.token2}`;",
    "https://shop.example:8080/a@b", "https://{{ $json.user1 }}:{{ $json.pass1 }}@shop.example/", 'const label = "order 12345678";',
  ]) assert.deepEqual(code(v), [], v);
});

test("other common key headers are found, and an Error Trigger is its own error workflow", () => {
  for (const name of ["xi-api-key", "X-Api-Token", "X-Auth-Key", "X-Shopify-Access-Token", "Ocp-Apim-Subscription-Key", "PRIVATE-TOKEN"])
    assert.ok(plant(S.clean, (w) => { node(w, "Create invoice").parameters.headerParameters.parameters.push({ name, value: "abcd1234efgh5678" }); }).includes("secret"), name);
  assert.ok(!plant(S.clean, (w) => { delete w.settings.errorWorkflow; w.nodes.push({ name: "When a run fails", type: "n8n-nodes-base.errorTrigger", parameters: {} }); }).includes("noErrorPath"));
});

test("saving the event first and asking whether it was new counts as a duplicate check", () => {
  const claim = (condition) => plant(S.clean, (w) => {
    const n = node(w, "Skip orders already seen"); n.type = "n8n-nodes-base.httpRequest"; n.retryOnFail = true;
    n.parameters = { method: "POST", url: "https://shop.example/claims" };
    delete node(w, "Create invoice").parameters.headerParameters;
    w.nodes.push({ name: "Go on?", type: "n8n-nodes-base.if", parameters: { conditions: { conditions: [{ leftValue: condition, rightValue: true }] } } });
    w.connections["Go on?"] = w.connections["Skip orders already seen"];
    w.connections["Skip orders already seen"] = { main: [[{ node: "Go on?", type: "main", index: 0 }]] };
  });
  assert.deepEqual(claim("={{ $json.first }}"), []);
  assert.deepEqual(claim("={{ $json.statusCode !== 409 }}"), []);
  assert.deepEqual(claim("={{ $json.total > 100 }}"), ["duplicate"]); // an ordinary condition is no protection
});

test("a claim step may have its own way out for errors, for example to tell a person", () => {
  const build = (errorWay) => plant(S.clean, (w) => {
    const n = node(w, "Skip orders already seen"); n.type = "n8n-nodes-base.httpRequest"; n.retryOnFail = true; n.onError = errorWay ? "continueErrorOutput" : undefined;
    n.parameters = { method: "POST", url: "https://shop.example/claims" };
    delete node(w, "Create invoice").parameters.headerParameters;
    w.nodes.push({ name: "First time?", type: "n8n-nodes-base.if", parameters: { conditions: { conditions: [{ leftValue: "={{ $json.first }}", rightValue: true }] } } });
    w.nodes.push({ name: "Tell a person", type: "n8n-nodes-base.slack", retryOnFail: true, parameters: { text: "The list of handled orders does not answer" } });
    w.connections["First time?"] = w.connections["Skip orders already seen"];
    w.connections["Skip orders already seen"] = { main: [[{ node: "First time?", type: "main", index: 0 }], [{ node: "Tell a person", type: "main", index: 0 }]] };
  });
  assert.deepEqual(build(true), []);
  assert.deepEqual(build(false), ["duplicate"]); // two normal ways out: the second one is not protected
});

test("a file that starts with a byte order mark is read", () => {
  assert.equal(check("\uFEFF" + JSON.stringify(S.clean)).tool, "n8n");
});

test("the number of checks shown is the number of rules for that tool", () => {
  assert.equal(check(S.clean).checks, Object.keys(n8nFaults).length);
  assert.equal(check(S.cleanMake).checks, Object.keys(makeFaults).length);
});
