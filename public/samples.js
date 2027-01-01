/* Sample workflows. The keys below are sample and were never valid. */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.SAMPLES = make();
})(typeof self !== "undefined" ? self : this, function () {
  const link = (node) => [{ node, type: "main", index: 0 }];
  const sampleKey = ["sk", "live", "NOTAREALKEY000demo"].join("_");

  const orders = {
    name: "Order sync (sample)",
    nodes: [
      { id: "1", name: "New order webhook", type: "n8n-nodes-base.webhook", parameters: { path: "orders", httpMethod: "POST" } },
      { id: "2", name: "Get customers", type: "n8n-nodes-base.httpRequest", parameters: { url: "https://shop.example/api/customers" } },
      { id: "3", name: "Create invoice", type: "n8n-nodes-base.httpRequest", parameters: { method: "POST", url: "https://billing.example/v1/invoices", sendHeaders: true, headerParameters: { parameters: [{ name: "Authorization", value: "Bearer " + sampleKey }] } } },
      { id: "4", name: "Add row to order log", type: "n8n-nodes-base.googleSheets", parameters: { operation: "append" }, onError: "continueRegularOutput", retryOnFail: true },
      { id: "5", name: "Tell the warehouse", type: "n8n-nodes-base.slack", parameters: { text: "New order" }, disabled: true },
      { id: "6", name: "Old email step", type: "n8n-nodes-base.emailSend", parameters: { subject: "Order received" }, retryOnFail: true },
    ],
    connections: {
      "New order webhook": { main: [link("Get customers")] },
      "Get customers": { main: [link("Create invoice")] },
      "Create invoice": { main: [link("Add row to order log")] },
      "Add row to order log": { main: [link("Tell the warehouse")] },
    },
    settings: {},
  };

  const leads = {
    name: "Lead intake (sample)",
    flow: [
      { id: 1, module: "gateway:CustomWebHook", mapper: {}, metadata: { designer: { name: "Website form" } } },
      { id: 2, module: "hubspotcrm:searchContacts", mapper: { limit: 10 }, metadata: { designer: { name: "Search contacts" } } },
      { id: 3, module: "builtin:BasicRouter", mapper: null, metadata: { designer: { name: "Router" } }, routes: [
        { flow: [{ id: 4, module: "hubspotcrm:createContact", mapper: { email: "{{1.email}}" }, metadata: { designer: { name: "Create contact" } } }] },
        { flow: [{ id: 5, module: "slack:CreateMessage", mapper: { text: "New lead" }, metadata: { designer: { name: "Post to sales channel" } } }] },
      ] },
    ],
    metadata: { scenario: { dlq: false, maxErrors: 3, sequential: false }, designer: { orphans: [[{ id: 9, module: "google-sheets:addRow", mapper: {}, metadata: { designer: { name: "Old lead sheet" } } }]] } },
  };

  const clean = {
    name: "Order sync, repaired (sample)",
    nodes: [
      { id: "1", name: "New order webhook", type: "n8n-nodes-base.webhook", parameters: { path: "orders", httpMethod: "POST" } },
      { id: "2", name: "Skip orders already seen", type: "n8n-nodes-base.removeDuplicates", parameters: { operation: "removeItemsSeenInPreviousExecutions" } },
      { id: "3", name: "Get customers", type: "n8n-nodes-base.httpRequest", parameters: { url: "https://shop.example/api/customers", options: { pagination: { pagination: { paginationMode: "responseContainsNextURL" } } } }, retryOnFail: true },
      { id: "4", name: "Create invoice", type: "n8n-nodes-base.httpRequest", parameters: { method: "POST", url: "https://billing.example/v1/invoices", authentication: "genericCredentialType", sendHeaders: true, headerParameters: { parameters: [{ name: "Idempotency-Key", value: "=invoice-{{ $('New order webhook').item.json.body.id }}" }] } }, credentials: { httpHeaderAuth: { id: "1", name: "Billing" } }, retryOnFail: true, onError: "continueErrorOutput" },
      { id: "5", name: "Add or update order log", type: "n8n-nodes-base.googleSheets", parameters: { operation: "appendOrUpdate" }, retryOnFail: true },
      { id: "6", name: "Put on review list", type: "n8n-nodes-base.googleSheets", parameters: { operation: "appendOrUpdate" }, retryOnFail: true },
    ],
    connections: {
      "New order webhook": { main: [link("Skip orders already seen")] },
      "Skip orders already seen": { main: [link("Get customers")] },
      "Get customers": { main: [link("Create invoice")] },
      "Create invoice": { main: [link("Add or update order log"), link("Put on review list")] },
    },
    settings: { errorWorkflow: "alerts" },
  };

  const cleanMake = {
    name: "Lead intake, repaired (sample)",
    flow: [
      { id: 1, module: "gateway:CustomWebHook", mapper: {} },
      { id: 2, module: "hubspotcrm:searchContacts", mapper: { limit: 1 }, onerror: [{ id: 7, module: "builtin:Break", mapper: { count: 3, interval: 15 } }] },
      { id: 3, module: "hubspotcrm:createContact", mapper: { email: "{{1.email}}" }, filter: { name: "Not found", conditions: [[{ a: "{{2.id}}", o: "notexist" }]] }, onerror: [{ id: 8, module: "builtin:Break", mapper: { count: 3, interval: 15 } }] },
    ],
    metadata: { scenario: { dlq: true }, designer: { orphans: [] } },
  };
  return { orders, leads, clean, cleanMake };
});
