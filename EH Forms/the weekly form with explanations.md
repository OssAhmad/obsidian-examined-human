---
EH form: false
---

# DEPRECATED — Examined Human Weekly Note

> **Deprecated in 0.9.9:** This form is preserved for historical reference only; new Weekly Form imports are no longer supported. Use commitments for planning and read-only reports for existing historical data.

#### EH Weekly Form
start date: <% moment().day(6 + (moment().day() >= 6 ? 7 : 0)).format('YYYY-MM-DD') %>
end date: <% moment().day(12 + (moment().day() >= 6 ? 7 : 0)).format('YYYY-MM-DD') %>

The end date must be exactly six days after the start date. Dates use `YYYY-MM-DD`.

- Main outcome:
- Important deadline:
- Constraint or risk:

Expected-time rows use `hours | engagement | goal`. Hours may be decimal. Use an existing canonical engagement name or alias.

##### Expected time per engagement


##### Not This Week


##### Weekly Review

- Actual sessions:
- Main source of drift:
- One adjustment for next week:

#### END
