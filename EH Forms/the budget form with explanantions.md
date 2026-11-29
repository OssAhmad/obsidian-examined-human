---
EH form: false
---

# DEPRECATED — Examined Human Budget Form

> **Deprecated in 0.9.9:** This form is preserved for historical reference only; new Budget Form imports are no longer supported. Record transactions in a Daily Form and use commitments or eh-analysis for financial intentions and reports.

#### EH Budget Form
period start:
period end:

##### Budget Targets

FORMAT:
`unit | signed amount | engagement`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`USD | -300 | Nutrition and Dietary Practices`
`USD | -120 | My Online Gear`
`TOMAN | -20000000 | Maintenance - Home`
`USD | 1000 | Freelance Work`

Negative targets are expected spending or liabilities; positive targets are expected income or assets. Use an existing canonical engagement name or alias.

ENTRIES:


##### Expected Movements

FORMAT:
`date | unit | signed amount | account | engagement | description`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`2026-09-05 | USD | -40 | Cash | Nutrition and Dietary Practices | groceries`
`2026-09-10 | USD | 1000 | Bank | Freelance Work | expected invoice payment`

The date must fall inside this budget period. Use an existing account and engagement name or alias. The unit must match the account's configured unit. Expected movements are plans only: they do not create transactions or reminders.

ENTRIES:


#### END
