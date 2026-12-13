Feature: remind.at-most-weekly

A client gets at most one reminder per invoice per week.

Example:
Given a client with two overdue invoices
When the round runs
Then the client gets one reminder for each

Rule:
Background:
Given an invoice reminded on Monday

Example:
When the round runs again on Thursday
Then no reminder goes out

Example:
Given the invoice is still overdue
When the round runs the following Monday
Then one reminder goes out
