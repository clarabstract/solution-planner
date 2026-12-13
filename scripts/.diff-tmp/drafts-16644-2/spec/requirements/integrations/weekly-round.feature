Feature: integrations.weekly-round

An overdue invoice leads to one reminder, which then shows in what
went out that week.

Example:
Given an invoice eight days overdue with no reminders
When the round runs
And the bookkeeper checks that week's reminders
Then exactly one reminder appears for it
