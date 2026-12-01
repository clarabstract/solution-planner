Feature: report.what-went-out

The bookkeeper can see which reminders went out in a given week,
including a note when an email address was missing.

Example: A week with one bounce
Given these reminders were sent in the week of 3 March
  | invoice | outcome |
  | 1042    | sent    |
  | 1043    | bounced |
When the bookkeeper asks what went out that week
Then both invoices are listed with their outcome
And the note reads
  """
  1043: the address bounced <check it>
  """
