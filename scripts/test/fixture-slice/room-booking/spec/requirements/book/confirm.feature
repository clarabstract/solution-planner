Feature: book.confirm

A held booking can be confirmed; a confirmed or cancelled one can't
be.

Scenario: case-text-2 must never be copied
  Given case-step-2
  Then case-outcome-2
