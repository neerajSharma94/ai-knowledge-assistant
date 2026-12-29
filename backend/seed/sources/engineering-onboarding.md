# Engineering Onboarding Guide

Welcome to the engineering team! This guide walks you through your first two weeks.

## Before day one

Your manager assigns you an onboarding buddy, a peer from your team who answers questions during your first month. Your laptop ships to your home a week before your start date.

## Week one

On your first day, set up your laptop, enroll it in device management and register your hardware security key. Complete the security awareness training before the end of the week. By day three you should have the Relay development environment running locally using the dev container setup. Your first pull request should be merged by the end of week one; your buddy will help you find a good first issue labeled good-first-pr.

## Week two

In week two you pair with your buddy on a real feature or bug fix, read the architecture overview and attend the weekly reliability review. You also shadow an on-call engineer for at least one day. You will not join the on-call rotation until after your first 60 days.

## Development workflow

All changes go through pull requests that need one approving review, or two for changes to billing, authentication or data deletion code. Continuous integration must pass before merging. We deploy to production many times per day using progressive rollouts: 1% of traffic, then 10%, then 50%, then 100%, with automatic rollback if the error rate increases by more than 0.5 percentage points.

## Getting help

Ask questions in your team channel or in #eng-help. No question is too small during your first months.
