---
EH form: <% "unimported" %>
---

# فرم روزانهٔ Examined Human — نسخهٔ خلاصه

#### EH Daily Form
date: <% tp.file.title %>

##### Daily Metrics

mood:
energy:
stress:

weight_kg:
notes:

##### Sessions

قالب:
`بازهٔ زمانی | فعالیت | یادداشت`
یا
`بازهٔ زمانی | نوع | فعالیت | یادداشت`

نوع‌های پیش‌فرض جلسه:
`authorship, chore, exercise, leisure, maintenance, meditation, reading, research, social, study, thinking, work, writing`

ENTRIES:


##### Meals

قالب:
`خوراکی | مقدار به گرم`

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

قالب:
`زمان (HH:mm) | دارو | مقدار | یادداشت`

حالت‌های ثبت:
`خالی | none | ردیف‌های مصرف`

ENTRIES:


###### Symptoms

قالب:
`زمان (HH:mm) | علامت | یادداشت`

حالت‌های ثبت:
`خالی | none | ردیف‌های علائم`

ENTRIES:


##### Financial

###### Transactions

قالب:
`مبلغ با علامت مثبت یا منفی | حساب | فعالیت | شرح`

ENTRIES:


###### Valuation Rates

قالب:
`واحد | ارزش مثبت بر حسب دارایی مرجع تنظیم‌شده`

ENTRIES:


##### Exercise Details

قالب:
`حرکت ورزشی | [ست۱, ست۲, ست۳, ...] | یادداشت`

ENTRIES:


##### Milestones

قالب:
`فعالیت | دستاورد | معیار | مقدار | بازهٔ زمانی جلسهٔ مرتبط`

ENTRIES:


##### Stoicism

score:
notes:


##### Commitments

قالب:
`نام تعهد یا #ID | زمان (HH:mm)`
فقط برای تعهد دارای شرط دستی؛ برای تعهدهای تمام‌خودکار خالی بگذارید.

ENTRIES:

##### Admin Events

قالب:
`فرمان | آرگومان‌ها`

قالب فرمان‌های تعهد و سلسله‌مراتب:
`COMMITMENT_CREATE | نام | YYYY-MM-DD..YYYY-MM-DD | دامنه | زمان‌بندی | شرط`
`COMMITMENT_UPDATE | تعهد | key=value`
`COMMITMENT_DISCONTINUE | تعهد | YYYY-MM-DD`
`COMMITMENT_SUPERSEDE | [نام‌های قدیمی] | inherit=true | نام تازه | YYYY-MM-DD..YYYY-MM-DD | دامنه | زمان‌بندی | شرط`
`ENGAGEMENT_CREATE | نام | type=course | parent=نام والد`
`ENGAGEMENT_UPDATE | فعالیت | key=value`

زمان‌بندی‌ها:
`once, daily, every Mon, Wed, Fri, weekly, monthly, seasonal, yearly, yearly on MM-DD`

دامنه‌ها:
`فعالیت`، `[فعالیت اول, فعالیت دوم]`، `recursive(نام والد)`

قالب فرمان‌های فهرست سلامت:
`MEASUREMENT_CREATE | نام | نوع_مقدار | واحد | [نام‌های جایگزین]`
`MEASUREMENT_UPDATE | سنجه | نام_جدید | نوع_مقدار | واحد | [نام‌های جایگزین]`
`MEDICATION_CREATE | نام | واحد_مصرف | [نام‌های جایگزین]`
`MEDICATION_UPDATE | دارو | نام_جدید | واحد_مصرف | [نام‌های جایگزین]`
`SYMPTOM_CREATE | نام | [نام‌های جایگزین]`
`SYMPTOM_UPDATE | علامت | نام_جدید | [نام‌های جایگزین]`
`PROCEDURE_CREATE | نام | [نام‌های جایگزین]`
`PROCEDURE_UPDATE | اقدام | نام_جدید | [نام‌های جایگزین]`

نوع‌های مقدار سنجه:
`number | qualitative | text`

ENTRIES:


#### END
