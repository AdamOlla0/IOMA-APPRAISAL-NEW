# IOM AI appraisal import format

The canonical document format is `iom-appraisal-1.0`. It is designed to preserve the parts of a paper appraisal form that matter to the application: section weights, KRA row weights, rating definitions, reviewer roles, narrative fields, and sign-offs.

Use one JSON object per appraisal form:

```json
{
  "formatVersion": "iom-appraisal-1.0",
  "name": "Data Entry - Finance",
  "department": "Finance",
  "role": "Finance Data Entry",
  "instructions": "...",
  "ratingScale": [
    { "score": 5, "range": "81 and above", "label": "Exemplary", "description": "..." }
  ],
  "reviewers": [
    { "id": "employee", "label": "Employee", "input": "self" },
    { "id": "supervisor", "label": "Supervisor", "input": "rating" },
    { "id": "next_line", "label": "Next line reviewer", "input": "rating" }
  ],
  "sections": [
    {
      "id": "key_accountabilities",
      "title": "Key Result Areas",
      "type": "kra",
      "weight": 30,
      "items": [
        {
          "id": "petty-cash-account-payment-reconciliation",
          "label": "Petty cash Account payment & Reconciliation",
          "description": "",
          "itemWeight": 35,
          "inputs": { "employee": "percentage", "supervisor": "rating", "nextLine": "rating" }
        }
      ]
    }
  ],
  "narrativeFields": [
    { "id": "employee_comments", "label": "Employee Comments", "owner": "employee", "input": "text", "required": false },
    { "id": "feedback_training", "label": "Feedback and Areas of Improvement & Identified Training Needs", "owner": "supervisor", "input": "text", "required": false }
  ],
  "signOffs": [
    { "role": "Employee", "dateRequired": true },
    { "role": "Line Manager", "dateRequired": true }
  ]
}
```

Rules for the AI:

- `section.weight` is the percentage of the final appraisal score. In these forms: KRA `30`, technical `40`, behavioural `30`.
- `itemWeight` is the percentage inside its section. Preserve it for KRA rows; omit it for technical and behavioural rows when the source form does not define it.
- Empty cells stay empty. Do not turn rating columns, totals, or headings into items.
- `description` contains only the row's KPI, definition, or explanatory text.
- `inputs.employee` describes self-appraisal input. `inputs.supervisor` and `inputs.nextLine` describe reviewer input.
- Comments and training feedback are narrative fields, not scored competencies.

The normalized examples extracted from the Finance and Stitchmaster documents are in [ai-appraisal-import-examples.json](./ai-appraisal-import-examples.json).
