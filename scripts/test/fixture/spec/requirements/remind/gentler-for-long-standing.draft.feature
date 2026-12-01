Feature: remind.gentler-for-long-standing

Reminders to clients with a long record of paying on time are
worded more gently, and say how to reach the bookkeeper.

Example: Long-standing client
Given a client who has paid on time for two years
When their invoice is a week overdue
Then the reminder opens with a courtesy line
And the reminder names the bookkeeper's phone number
