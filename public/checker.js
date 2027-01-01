/* Workflow Health Check: fixed rules over an n8n or Make export. No AI, no network calls.
   Works in the browser (window.HealthCheck) and in Node (module.exports). */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(require("./n8n-defaults.js"));
  else root.HealthCheck = make(root.N8N_DEFAULTS);
})(typeof self !== "undefined" ? self : this, function (N8N_DEFAULTS) {
  "use strict";

  const RULES = {
    secret: {
      severity: "critical", title: "A password or key is typed into a step",
      why: "Anyone who can open or export this workflow can read it. Copies end up in backups, chats and version history.",
      fix: "Replace the key at the provider first, because this one should be treated as leaked. Then store the new one in the tool's credentials or connections area.",
    },
    duplicate: {
      severity: "high", title: "The same event could be processed twice",
      why: "Many services resend a webhook when they do not get a quick reply. Without a check, a resend creates a second order, invoice or message.",
      fix: "Look up the event or order ID before creating anything, use an update-or-create action, or send an idempotency key if the receiving service supports one.",
    },
    noErrorPath: {
      severity: "high", title: "Nobody is told when a run fails",
      why: "A failed run can sit in the history unseen until a customer or colleague notices the missing result.",
      fix: "n8n: set an error workflow in the workflow settings that sends an alert with the workflow name and the failed step.",
    },
    hiddenError: {
      severity: "high", title: "A step fails and the workflow carries on",
      why: "The run is marked as successful even though this step did not do its job, and later steps may work with missing data.",
      fix: "Connect the step's error output to an alert or a review list, or let the run stop.",
    },
    noHandler: {
      severity: "high", title: "No step has an error handler",
      why: "One bad record stops the run at that point. Depending on the settings, repeated errors can switch the whole scenario off.",
      fix: "Add an error route to the steps that call other services: retry it, or save the record for review and send an alert.",
    },
    noRetry: {
      severity: "medium", title: "Calls to other services are not retried",
      why: "Short outages and rate limits are normal. Without a retry, one brief failure loses the run.",
      fix: "Turn on retry with a wait between tries for steps that read data. For steps that create something, add duplicate protection first, then retry.",
    },
    deadRetry: {
      severity: "medium", title: "A retry that never starts",
      why: "This step is set to try again after a failure, but also to accept error answers. n8n then counts every answer as a success, so a short outage is never tried again.",
      fix: "Switch \"Never Error\" off, so that a failure counts as one. If you need the error answer, use the step's error output instead.",
    },
    paging: {
      severity: "medium", title: "A list may be cut off after the first page",
      why: "Most services return a limited number of records per request. The workflow looks fine in testing and quietly misses records once there is more data.",
      fix: "Turn on Return All or pagination, or loop until no next page is returned. If the limit is deliberate, write that in the step's note.",
    },
    softDuplicate: {
      severity: "low", title: "Two copies at the same moment can both pass",
      why: "Remove Duplicates stops a repeat that comes later. When the same event arrives twice within a moment, both runs look before either has saved anything, and both go on.",
      fix: "Save the event ID in a database with a unique key before you create anything, or send an Idempotency-Key if the receiving service supports one.",
    },
    disabled: {
      severity: "low", title: "Switched-off steps are still in the workflow",
      why: "The next person cannot tell whether the step was removed on purpose or switched off during a test and forgotten.",
      fix: "Delete the step, or add a note saying why it is off.",
    },
    unconnected: {
      severity: "low", title: "Steps that nothing leads to",
      why: "These steps never run. Someone reading the workflow may believe they do.",
      fix: "Connect or delete them.",
    },
    pinned: {
      severity: "low", title: "Saved test data is inside the export",
      why: "Pinned data is often copied from a real run, so sharing the file can share customer details.",
      fix: "Unpin the data before exporting or sharing the workflow.",
    },
  };
  const ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

  /* ---------- secrets ---------- */
  const SECRET_PATTERNS = [
    [/\b[sr]k_live_[A-Za-z0-9]{10,}/g, "Stripe live key"],
    [/\bsk-[A-Za-z0-9_-]{20,}/g, "AI provider key"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "AWS access key"],
    [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "GitHub token"],
    [/\bgithub_pat_[A-Za-z0-9_]{30,}/g, "GitHub token"],
    [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "Slack token"],
    [/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g, "Slack webhook address"],
    [/\bAIza[0-9A-Za-z_-]{30,}/g, "Google API key"],
    [/\bpat[A-Za-z0-9]{14}\.[a-f0-9]{40,}/g, "Airtable token"],
    [/\bshpat_[a-fA-F0-9]{20,}/g, "Shopify token"],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, "private key"],
    [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/g, "bearer token"],
    [/\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}/g, "basic login"],
    [/[?&](?:api[_-]?key|access[_-]?token|token|secret|key)=([A-Za-z0-9._-]{12,})/gi, "key in a web address"],
    [/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/g, "Discord webhook address"],
    [/\b\d{8,10}:AA[\w-]{30,}/g, "Telegram bot token"],
    [/\bSG\.[\w-]{16,}\.[\w-]{16,}/g, "SendGrid key"],
    [/\b[a-z][a-z0-9+]*:\/\/[^\s/:@"'{}]+:([^\s/@"'{}]{4,})@/gi, "password in a web address"],
    // const apiKey = "..." in a code step, or "password": "..." in a request body
    [/(?:api[_-]?key|token|secret|passw(?:or)?d)["']?\s*[:=]\s*["'`](?=[^"'`]*\d)([^"'`\s{}$]{8,})["'`]/gi, "key written in code or text"],
  ];
  const SECRET_NAME = /^(authorization|password|passwd|(client[-_]?|api[-_]?)?secret|(.+[-_ ])?(api[-_ ]?key|apikey|auth[-_]?key|subscription[-_]?key|access[-_]?token|auth[-_]?token|api[-_]?token|private[-_]?token))$/i;
  // YOUR_TOKEN, <api key>, __OPENAI_KEY__ and similar are blanks to fill in, not leaked keys
  const isPlaceholder = (v) => /your|replace|insert|change.?me|placeholder|example|x{5,}|\*{3,}/i.test(v) || /^[<[_{]/.test(v) || /^[A-Z]+([_-][A-Z]+)*$/.test(v);
  const isExpression = (v) => /^=/.test(v) || /\{\{.*\}\}/.test(v);
  const mask = (v) => (v.length < 16 ? v.slice(0, 2) + "****" : v.slice(0, 4) + "****" + v.slice(-2));

  function findSecrets(value, out = []) {
    if (typeof value === "string") {
      for (const [re, label] of SECRET_PATTERNS) {
        const real = [...value.matchAll(re)].map((m) => m[1] || m[0].replace(/^(Bearer|Basic)\s+/, "")).filter((v) => !isPlaceholder(v));
        if (!real.length) continue;
        out.push(label + " (" + mask(real[0]) + ")" + (real.length > 1 ? " and " + (real.length - 1) + " more" : ""));
        break;
      }
    } else if (Array.isArray(value)) {
      value.forEach((v) => findSecrets(v, out));
    } else if (value && typeof value === "object") {
      const n = value.name || value.key;
      const named = typeof n === "string" && SECRET_NAME.test(n) && typeof value.value === "string" ? [[n, value.value]] : [];
      const direct = Object.entries(value).filter(([k, v]) => SECRET_NAME.test(k) && typeof v === "string");
      const before = out.length;
      Object.values(value).forEach((v) => findSecrets(v, out));
      if (out.length === before) {
        for (const [k, v] of named.concat(direct)) {
          if (v.length >= 8 && !isExpression(v) && !isPlaceholder(v.replace(/^(Bearer|Basic)\s+/, ""))) out.push(k + " (" + mask(v) + ")");
        }
      }
    }
    return out;
  }

  // POST is also used to ask a question. These calls do not create a record.
  const ASKS_ONLY = /openai|anthropic|generativelanguage|ollama|openrouter|perplexity|mistral\.ai|groq|\/(completions|messages\/count|search|query|token|oauth2?|login|auth|graphql|generate|embeddings)\b/i;

  const LIST_HINT = /[?&](limit|per_page|page_size|pagesize|page|offset|maxresults)=/i;
  function looksLikeList(url) {
    if (typeof url !== "string") return false;
    if (LIST_HINT.test(url)) return true;
    const path = url.replace(/^=/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
    const last = path.split("/").pop() || "";
    return /^[a-z][a-z_-]*[^s\W]s(\.json)?$/i.test(last) && !/status$/i.test(last);
  }

  function collector() {
    const map = new Map();
    return {
      add(rule, step, detail) {
        if (!map.has(rule)) map.set(rule, []);
        map.get(rule).push({ step, detail: detail || "" });
      },
      list() {
        return [...map.entries()]
          .map(([rule, steps]) => ({ rule, ...RULES[rule], steps }))
          .sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
      },
    };
  }

  /* ---------- n8n ---------- */
  const N8N_INTERNAL = new Set(("set if switch filter merge code function functionItem noOp stickyNote splitInBatches splitOut aggregate " +
    "itemLists dateTime wait respondToWebhook executeWorkflow limit sort removeDuplicates summarize html markdown crypto xml " +
    "extractFromFile convertToFile compression editImage stopAndError renameKeys compareDatasets form executionData " +
    "readWriteFile debugHelper moveBinaryData spreadsheetFile start webhook jwt totp dataTable").split(" "));
  const SENDS_BY_DEFAULT = new Set(["slack", "gmail", "emailSend", "telegram", "discord", "microsoftTeams", "postgres", "mySql"]);
  const WRITE_OP = /^(create|append|insert|send|post|add|upload|sendAndWait|book|executeQuery)/i;
  const UPSERT_OP = /(upsert|appendOrUpdate|createOrUpdate)/i;
  const LOOKUP_OP = /^(get|getAll|search|read|find|lookup|select|rowExists|rowNotExists)/i;
  const shortType = (t) => String(t || "").split(".").pop();
  const isLangchain = (t) => /langchain/i.test(t || "");

  function checkN8n(wf) {
    const c = collector();
    const nodes = (wf.nodes || []).filter((n) => n && shortType(n.type) !== "stickyNote");
    const byName = new Map(nodes.map((n) => [n.name, n]));
    // some exports link steps by id instead of name
    const byId = new Map(nodes.map((n) => [n.id, n.name]));
    const nameOf = (k) => (byName.has(k) ? k : byId.get(k));
    const out = new Map(), incoming = new Set(), feedsAi = new Set();
    for (const [rawFrom, kinds] of Object.entries(wf.connections || {})) {
      const from = nameOf(rawFrom);
      for (const [kind, ports] of Object.entries(kinds || {})) {
        (ports || []).forEach((port, i) => (port || []).forEach((l) => {
          const to = l && nameOf(l.node);
          if (!to || !from) return;
          if (kind === "main") {
            if (!out.has(from)) out.set(from, []);
            out.get(from).push({ node: to, port: i });
            incoming.add(to);
          } else feedsAi.add(from);
        }));
      }
    }
    const live = nodes.filter((n) => !n.disabled);
    const t = (n) => shortType(n.type);
    const isTrigger = (n) => /trigger$/i.test(t(n)) || /^(webhook|start|cron|interval|emailReadImap)$/.test(t(n));
    const isManual = (n) => /^(manualTrigger|start)$/.test(t(n));
    const params = (n) => n.parameters || {};
    const op = (n) => {
      if (params(n).operation) return String(params(n).operation);
      const [resource, ops] = N8N_DEFAULTS[t(n)] || ["", {}];
      const r = String(params(n).resource || resource);
      return (Object.entries(ops).find(([, list]) => list.includes(r)) || [""])[0];
    };
    const method = (n) => String(params(n).method || params(n).requestMethod || "GET").toUpperCase();
    const isHttp = (n) => t(n) === "httpRequest";
    const isOutside = (n) => !isTrigger(n) && (isLangchain(n.type)
      ? /^(agent|chainLlm|openAi|anthropic|informationExtractor|textClassifier)$/.test(t(n))
      : !N8N_INTERNAL.has(t(n)));
    const hasIdempotency = (n) => /idempotency/i.test(JSON.stringify(params(n)));
    const isWrite = (n) => {
      if (hasIdempotency(n) || UPSERT_OP.test(op(n))) return false;
      if (isHttp(n)) return method(n) === "POST" && !ASKS_ONLY.test(params(n).url || "");
      if (!isOutside(n) || isLangchain(n.type)) return false;
      return op(n) ? WRITE_OP.test(op(n)) : (!params(n).resource && SENDS_BY_DEFAULT.has(t(n)));
    };
    const isLookup = (n) => (isHttp(n) ? method(n) === "GET" : (isOutside(n) || t(n) === "dataTable") && LOOKUP_OP.test(op(n)));

    // error alerts: a workflow that is itself the error handler, or only started by hand, needs none
    const automatic = live.some((n) => isTrigger(n) && !isManual(n) && t(n) !== "errorTrigger" && t(n) !== "executeWorkflowTrigger");
    // n8n: a workflow that holds an Error Trigger is its own error workflow by default
    const ownHandler = live.some((n) => t(n) === "errorTrigger");
    if (automatic && !ownHandler && !(wf.settings && wf.settings.errorWorkflow)) c.add("noErrorPath", "Workflow settings", "no error workflow is set");

    for (const n of nodes) {
      if (n.disabled) c.add("disabled", n.name);
      findSecrets(params(n)).forEach((s) => c.add("secret", n.name, s));
      if (!isTrigger(n) && !incoming.has(n.name) && !feedsAi.has(n.name)) c.add("unconnected", n.name);
    }
    for (const n of live) {
      const onError = n.onError || (n.continueOnFail ? "continueRegularOutput" : "");
      if (onError === "continueRegularOutput") c.add("hiddenError", n.name, "set to continue after an error");
      if (onError === "continueErrorOutput") {
        const links = wf.connections || {};
        const ports = (links[n.name] || links[n.id] || {}).main || [];
        const last = ports[ports.length - 1];
        if (ports.length < 2 || !last || !last.length) c.add("hiddenError", n.name, "has an error output that goes nowhere");
      }
      if (isOutside(n) && !n.retryOnFail) c.add("noRetry", n.name);
      if (isHttp(n) && n.retryOnFail && (((params(n).options || {}).response || {}).response || {}).neverError) c.add("deadRetry", n.name, "retry and \"Never Error\" are both on");
      if (isHttp(n)) {
        const opt = params(n).options || {};
        if (method(n) === "GET" && !opt.pagination && looksLikeList(params(n).url)) c.add("paging", n.name, "reads a list, no pagination set");
      } else if (isOutside(n) && /^getAll/i.test(op(n)) && params(n).returnAll !== true) {
        c.add("paging", n.name, "Return All is off, limit " + (params(n).limit || "left at the default"));
      }
    }

    // "save the event first, then ask whether it was new" is a check too, although the first step writes something
    const ASKS_IF_NEW = /\b409\b|\bfirst\b|\balready\b|duplicate|conflict|\bclaimed\b|\bis_?new\b/i;
    // the second way out of a step with "continue on error output" only runs when that step fails
    const errorWay = (n, l) => n.onError === "continueErrorOutput" && l.port > 0;
    const isClaim = (n) => {
      const next = (out.get(n.name) || []).filter((l) => !errorWay(n, l)).map((l) => byName.get(l.node)).filter(Boolean);
      return next.length > 0 && next.every((m) => /^(if|switch)$/.test(t(m)) && ASKS_IF_NEW.test(JSON.stringify(params(m))));
    };

    // duplicates: walk forward from each webhook-style trigger until a guard is met
    const hit = new Set(), soft = new Set();
    for (const start of live.filter((n) => t(n) === "webhook" || /^(stripe|shopify|woocommerce|typeform|calendly|jotform|github)Trigger$/i.test(t(n)))) {
      const seen = new Set(), queue = [[start.name, false, false]];
      while (queue.length) {
        const [name, looked, removed] = queue.pop();
        const key = name + "|" + looked + "|" + removed;
        if (seen.has(key)) continue;
        seen.add(key);
        const n = byName.get(name);
        if (!n) continue;
        let nowLooked = looked, nowRemoved = removed, claimed = false;
        if (!n.disabled) {
          if (t(n) === "removeDuplicates") nowRemoved = true;
          if (/^(if|filter|switch)$/.test(t(n)) && (looked || /\b409\b/.test(JSON.stringify(params(n))))) continue;
          if (isWrite(n)) {
            if (isClaim(n)) nowLooked = claimed = true;
            else (removed ? soft : hit).add(n.name);
          }
          if (isLookup(n)) nowLooked = true;
        }
        (out.get(name) || []).filter((l) => !(claimed && errorWay(n, l))).forEach((l) => queue.push([l.node, nowLooked, nowRemoved]));
      }
    }
    hit.forEach((name) => c.add("duplicate", name, "runs after a webhook with no duplicate check before it"));
    soft.forEach((name) => { if (!hit.has(name)) c.add("softDuplicate", name, "only Remove Duplicates stands before it"); });

    const pins = Object.keys(wf.pinData || {}).filter((k) => (wf.pinData[k] || []).length);
    pins.forEach((k) => c.add("pinned", k));
    return { tool: "n8n", name: wf.name || "Untitled workflow", stepCount: nodes.length, checks: 11, findings: c.list() };
  }

  /* ---------- Make ---------- */
  const MAKE_INTERNAL = /^(builtin|util|gateway|regexp|json|csv|xml|datastore|tools|code|scenario-service|placeholder|flow-control|math|markdown|archive|image)$/i;
  const actionOf = (m) => String(m.module || "").split(":").pop();
  const appOf = (m) => String(m.module || "").split(":")[0];

  function checkMake(bp) {
    const c = collector();
    const scenario = (bp.metadata && bp.metadata.scenario) || {};
    const all = [];
    const label = (m) => {
      const d = m.metadata && m.metadata.designer && m.metadata.designer.name;
      return (d || m.module || "step") + " [" + m.id + "]";
    };
    const isHttp = (m) => appOf(m) === "http";
    const method = (m) => String((m.mapper && m.mapper.method) || "get").toUpperCase();
    const outside = (m) => !MAKE_INTERNAL.test(appOf(m));
    const isWrite = (m) => {
      if (!outside(m) || /idempotency/i.test(JSON.stringify(m.mapper || {})) || /upsert|createorupdate/i.test(actionOf(m))) return false;
      if (/openai|gemini|anthropic|perplexity|mistral/i.test(appOf(m))) return false;
      return isHttp(m) ? method(m) === "POST" && !ASKS_ONLY.test((m.mapper || {}).url || "") : /^(action)?(create|add|send|insert|append|upload|post)/i.test(actionOf(m));
    };
    const isLookup = (m) => /^(action)?(search|find|get|exist|list|filter)/i.test(actionOf(m)) || (isHttp(m) && method(m) === "GET");

    // guard = a filter on a step after a lookup, or a filter on this step after a lookup
    (function walk(flow, st) {
      for (const m of flow || []) {
        all.push(m);
        const filtered = !!(m.filter && (m.filter.conditions || []).length);
        if (st.looked && filtered) st = { ...st, guarded: true };
        if (st.webhook && !st.guarded && isWrite(m)) c.add("duplicate", label(m), "runs after a webhook with no duplicate check before it");
        if (/webhook/i.test(m.module || "") && !/respond/i.test(m.module)) st = { ...st, webhook: true };
        if (isLookup(m)) st = { ...st, looked: true };
        (m.routes || []).forEach((r) => walk(r.flow, { ...st }));
      }
    })(bp.flow, { webhook: false, looked: false, guarded: false });

    const calls = all.filter(outside);
    const handled = all.some((m) => (m.onerror || []).length);
    if (calls.length && !handled) c.add("noHandler", "Whole scenario", scenario.dlq ? "" : "and incomplete runs are not kept");
    for (const m of all) {
      findSecrets([m.mapper, m.parameters]).forEach((s) => c.add("secret", label(m), s));
      const handlers = (m.onerror || []).map((h) => String(h.module || ""));
      if (handlers.some((h) => /builtin:(Ignore|Resume)$/i.test(h)) && m.onerror.length === 1) c.add("hiddenError", label(m), "errors are skipped without an alert");
      const retries = scenario.dlq === true || handlers.some((h) => /(Break|Retry)$/i.test(h));
      if (outside(m) && !retries) c.add("noRetry", label(m));
      const mp = m.mapper || {};
      if (isHttp(m) && method(m) === "GET" && looksLikeList(mp.url)) c.add("paging", label(m), "reads a list with a single request");
      else if (outside(m) && !isHttp(m) && /^(action)?(search|list|find)/i.test(actionOf(m))) {
        const lim = Number(mp.limit || mp.maxResults || (m.parameters || {}).limit);
        if (lim > 1 && lim <= 100) c.add("paging", label(m), "stops after " + lim + " records");
      }
    }
    const orphans = ((bp.metadata && bp.metadata.designer && bp.metadata.designer.orphans) || []).flat();
    orphans.forEach((m) => {
      if (!m) return;
      c.add("unconnected", label(m));
      findSecrets([m.mapper, m.parameters]).forEach((s) => c.add("secret", label(m), s));
    });
    return { tool: "Make", name: bp.name || "Untitled scenario", stepCount: all.length + orphans.length, checks: 7, findings: c.list() };
  }

  /* ---------- entry ---------- */
  function check(input) {
    let data = input;
    if (typeof input === "string") {
      try { data = JSON.parse(input.replace(/^\uFEFF/, "")); } catch (e) { throw new Error("This file is not valid JSON. Export the workflow again and drop in the .json file."); }
    }
    if (Array.isArray(data) && data.length === 1) data = data[0];
    if (data && data.blueprint) data = data.blueprint;
    const reader = data && Array.isArray(data.nodes) && data.nodes.length ? checkN8n : data && Array.isArray(data.flow) && data.flow.length ? checkMake : null;
    if (reader) {
      try { return reader(data); } catch (e) { throw new Error("This looks like a workflow export, but part of it is damaged or in a form this page does not know."); }
    }
    throw new Error("No steps found. This page reads n8n workflow exports and Make blueprints, one at a time.");
  }

  function toText(r) {
    const lines = ["Workflow Health Check", r.tool + ": " + r.name + " (" + r.stepCount + " steps)", ""];
    if (!r.findings.length) lines.push("None of the " + r.checks + " checks found a problem.");
    r.findings.forEach((f, i) => {
      lines.push((i + 1) + ". [" + f.severity.toUpperCase() + "] " + f.title);
      f.steps.forEach((s) => lines.push("   - " + s.step + (s.detail ? ": " + s.detail : "")));
      lines.push("   Why: " + f.why, "   Fix: " + f.fix, "");
    });
    lines.push("Automatic first pass with fixed rules. It reads the file only: it cannot see live runs, data or business rules.");
    return lines.join("\n");
  }
  return { check, toText, RULES };
});
