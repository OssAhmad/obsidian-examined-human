---
EH form: <% "unimported" %>
---

# Examined Human Daily Form

#### EH Daily Form
date: <% tp.file.title %>

##### Daily Metrics

mood:
energy:
stress:

weight_kg:
notes:

##### Sessions

FORMAT:
`interval | engagement | notes`
or
`interval | type | engagement | notes`

BUILT-IN SESSION TYPES:
`authorship, chore, exercise, leisure, maintenance, meditation, reading, research, social, study, thinking, work, writing`

ENTRIES:


##### Meals

FORMAT:
`food | amount_g`

###### Breakfast
ENTRIES:


###### Lunch
ENTRIES:


###### Dinner
ENTRIES:


###### Snacks
ENTRIES:


##### Medical

###### Medication

FORMAT:
`time (hh:mm) | medication | amount | notes`

COLLECTION STATES:
`blank | none | intake rows`

ENTRIES:


###### Symptoms

FORMAT:
`time (hh:mm) | symptom | notes`

COLLECTION STATES:
`blank | none | symptom rows`

ENTRIES:


##### Financial

###### Transactions

FORMAT:
`signed amount | account | engagement | description`

ENTRIES:


###### Valuation Rates

FORMAT:
`unit | positive value in the configured reference asset class`

ENTRIES:


##### Exercise Details

FORMAT:
`exercise | [set1, set2, set3, ...] | notes`

ENTRIES:


##### Milestones

FORMAT:
`engagement | milestone | metric | value | owner session interval`

ENTRIES:


##### Stoicism

score:
notes:


##### Commitments

FORMAT:
`commitment name or #ID | time (HH:mm)`
Manual confirmations only; leave blank for fully automatic commitments.

ENTRIES:

##### Admin Events

FORMAT:
`command | arguments`

COMMITMENT AND HIERARCHY FORMATS:
`COMMITMENT_CREATE | name | YYYY-MM-DD..YYYY-MM-DD | scope | schedule | condition`
`COMMITMENT_UPDATE | commitment | key=value`
`COMMITMENT_DISCONTINUE | commitment | YYYY-MM-DD`
`COMMITMENT_SUPERSEDE | [old names] | inherit=true | new name | YYYY-MM-DD..YYYY-MM-DD | scope | schedule | condition`
`ENGAGEMENT_CREATE | name | type=course | parent=parent name`
`ENGAGEMENT_UPDATE | engagement | key=value`

SCHEDULES:
`once, daily, every Mon, Wed, Fri, weekly, monthly, seasonal, yearly, yearly on MM-DD`

SCOPES:
`engagement`, `[engagement one, engagement two]`, `recursive(parent name)`

HEALTH CATALOG FORMATS:
`MEASUREMENT_CREATE | name | value_type | unit | [aliases]`
`MEASUREMENT_UPDATE | measurement | new_name | value_type | unit | [aliases]`
`MEDICATION_CREATE | name | dose_unit | [aliases]`
`MEDICATION_UPDATE | medication | new_name | dose_unit | [aliases]`
`SYMPTOM_CREATE | name | [aliases]`
`SYMPTOM_UPDATE | symptom | new_name | [aliases]`
`PROCEDURE_CREATE | name | [aliases]`
`PROCEDURE_UPDATE | procedure | new_name | [aliases]`

MEASUREMENT VALUE TYPES:
`number | qualitative | text`

ENTRIES:


#### END
