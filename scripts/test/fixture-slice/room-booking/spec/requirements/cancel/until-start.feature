Feature: cancel.until-start

A held or confirmed booking can be cancelled until it starts; after
that nothing can change it.

Scenario: case-text-5 must never be copied
  Given case-step-5
  Then case-outcome-5
