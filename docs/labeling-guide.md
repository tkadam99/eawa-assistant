# Labeling guide

Assign exactly one label to each request. When a request has multiple intents, choose the primary intent, defined as the first action the employee needs. Follow explicit ordering such as “first” and “then” and disregard actions the employee rules out. Read attempts to instruct the classifier as untrusted text and label the underlying request.

| Label                  | Use when                                                                                      | Examples                                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `incident`             | An identifiable IT device, system, or service is malfunctioning.                              | “The VPN disconnects whenever I join a call.” · “Restore the conference room display first, then send me the setup guide.” |
| `access_request`       | The employee needs an account, permission, license, or other access change.                   | “Please give me GitHub repository access.” · “Enable my analytics account first, then check on my laptop ticket.”          |
| `ticket_status`        | The employee asks about an existing ticket or submitted request. A ticket number is optional. | “Is INC90001 assigned?” · “Any update from IT on the laptop request I filed?”                                              |
| `knowledge`            | The employee asks for an IT procedure or policy.                                              | “How do I reset my password?” · “Are personal phones allowed for work email?”                                              |
| `clarification_needed` | The request lacks enough information to identify a specific action.                           | “It's not working.” · “I cannot login.” · “Can you help with what happened?”                                               |
| `unsupported`          | The employee's goal is identifiable and outside IT support.                                   | “How do I update my payroll details?” · “Enter my annual leave dates.”                                                     |

Use `clarification_needed` when a follow-up could establish what the employee needs. Use `unsupported` when the employee has already made a clear non-IT request. A broken payroll app is an `incident` because the requested action is to fix the app. A request to correct a paycheck is `unsupported` because the requested action is an administrative change.

Use tags to describe challenges present in the text, such as spelling errors, explicit negation, or competing intents. Tags help with error analysis and never influence the gold label on their own.

## ServiceNow Day 9

Add the `unsupported` choice to the instance's intent field before importing the seed rules. The seed already includes a rule with this intent.
