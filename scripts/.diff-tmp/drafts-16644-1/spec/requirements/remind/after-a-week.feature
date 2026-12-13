Feature: remind.after-a-week

A client gets a reminder once an invoice is more than a week
overdue.

Background:
Given the round runs on a Monday

Scenario Outline: Reminder depends on days overdue
Given an invoice <days> days overdue with no reminders
When the round runs
Then the client gets <reminders> reminders

Examples: Around the threshold
  | days | reminders |
  | 6    | 0         |
  | 7    | 0         |
  | 8    | 1         |
  | 30   | 1         |
