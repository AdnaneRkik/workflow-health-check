# Workflow Health Check

Reads an n8n workflow export or a Make blueprint and lists what is likely to break, ranked by severity. It runs in the browser. The file is not uploaded, and there is no AI in it.

Live page: https://adnaneautomations.com/demos/workflow-health-check/

This is a public demo. The sample workflows and companies are made up.

## What it checks

| Severity | Check | n8n | Make |
|---|---|---|---|
| Critical | A password or key typed into a step | yes | yes |
| High | The same webhook event could be processed twice | yes | yes |
| High | Nobody is told when a run fails (no error workflow) | yes | |
| High | No step has an error handler | | yes |
| High | A step fails and the workflow carries on | yes | yes |
| Medium | Calls to other services are not retried | yes | yes |
| Medium | A list may be cut off after the first page | yes | yes |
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

## What it does not do

- It cannot see live runs, the data or the business rules. It reads the file only.
- It does not follow sub-workflows. Code steps are only searched for keys.
- Duplicate and paging findings are based on how a step is named and set up, so some need a person to judge.
- It does not prove a workflow is safe. A clean result means these rules found nothing.

## License

MIT
