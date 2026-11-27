---
EH form: <% "unimported" %>
---

# Examined Human Weekly Note

> [!info] Using this template
> Create the note through Templater so `EH form` becomes `unimported`. Weekly Assessment imports the expected time per engagement. If source cleanup is enabled in Settings, a successful import removes only this bounded form block and preserves the rest of the note.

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
