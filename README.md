# Workflow Health Check

[![Tests](https://github.com/AdnaneRkik/workflow-health-check/actions/workflows/tests.yml/badge.svg)](https://github.com/AdnaneRkik/workflow-health-check/actions/workflows/tests.yml)

Reads an n8n workflow export or a Make blueprint and lists what is likely to break, ranked by severity. It runs in the browser. The file is not uploaded, and there is no AI in it.

Live page: https://adnaneautomations.com/demos/workflow-health-check/

The workflows and companies in it are samples.

![The sample workflow in n8n. The check finds 8 problems in it](public/n8n-before.png)

## What it checks

| Severity | Check | n8n | Make |
|---|---|---|---|
| Critical | A password or key typed into a step | yes | yes |
| High | The same webhook event could be processed twice | yes | yes |
| High | Nobody is told when a run fails (no error workflow) | yes | |
| High | No step has an error handler | | yes |
| High | A step fails and the workflow carries on | yes | yes |
| Medium | Calls to other services are not retried | yes | yes |
| Medium | A retry that never starts, because error answers are accepted | yes | |
| Medium | A list may be cut off after the first page | yes | yes |
| Low | Only "Remove Duplicates" stands between a repeat and a write | yes | |
| Low | Switched-off steps | yes | |
| Low | Steps that nothing leads to | yes | yes |
| Low | Pinned test data inside the export | yes | |

## Run it

Open `public/index.html` in a browser. To use it from code:

```js
const { check, toText } = require("./public/checker.js");
console.log(toText(check(require("fs").readFileSync("workflow.json", "utf8"))));
```

## Tests

`npm test` needs Node 20 or later and installs nothing.

The tests start from a clean workflow that raises no findings, plant one fault at a time and expect exactly that finding. Every rule has at least one planted fault.

It was also run over 80 public exports found on GitHub: 75 were read, 3 were not valid JSON and 2 were not workflow exports. That run turned up false alarms (`YOUR_API_KEY` reported as a leaked key, calls to AI services counted as creating records, links written with step ids), which are now fixed and covered by tests. A sample of the findings was read by hand, not all of them, so there is no accuracy figure here.

Two rules came from another project, [Agent Repair](https://github.com/AdnaneRkik/agent-repair): the retry that never starts, and two copies of an email that both pass "Remove Duplicates". None of the 75 files has either of them.

What the current version finds in those 75 files (35 n8n, 40 Make). The files belong to other people, so they are not copied here.

| Check | Files with at least one finding |
|---|---|
| Calls to other services are not retried | 63 |
| The same webhook event could be processed twice | 38 |
| No error workflow (n8n) | 34 of 35 |
| No step has an error handler (Make) | 32 of 40 |
| A step fails and the workflow carries on | 8 |
| A list may be cut off | 5 |
| Steps that nothing leads to | 3 |
| A key typed into a step | 1 |
| Pinned test data | 1 |
| No finding at all | 3 |

Shared templates often leave out error handling on purpose, so these numbers say little about workflows in daily use.

## What it does not do

- It cannot see live runs, the data or the business rules. It reads the file only.
- A lookup followed by a filter or an IF step counts as a check for duplicates, and so does saving the event first and asking whether it was new. What runs when that first step fails is not looked at. The rules do not read whether the right thing is compared.
- An export does not store settings that are still at the default. For n8n, `public/n8n-defaults.js` fills in what a step does by default, read from one n8n version (n8n-nodes-base 2.50.18). Older steps can differ.
- It does not follow sub-workflows. Code steps are only searched for keys, so it does not see what a Code step sends out. Changes made with PUT or PATCH are not counted as creating something twice.
- Duplicate and paging findings are based on how a step is named and set up, so some need a person to judge.
- It does not prove a workflow is safe. A clean result means these rules found nothing.

## License

MIT
