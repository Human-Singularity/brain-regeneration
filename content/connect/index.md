---
title: "Connect your AI assistant"
description: "Add access to the Brain Regeneration database to Claude, ChatGPT or another AI assistant in two minutes."
date: 2026-12-03
draft: false
layout: connect

# Used by every copy box and command on the page (layouts/_default/connect.html)
mcp_url: "https://gregory-ai.brain-regeneration.com/mcp"
connector_name: "Brain Regeneration"

# Step 3. Each one is copied as written, so keep them complete on their own.
starter_questions:
  - label: "New research"
    text: "Using Brain Regeneration, find relevant papers on remyelination from the last 30 days. Group them by approach and include each paper's DOI link."
  - label: "Clinical trials"
    text: "Using Brain Regeneration, which phase 3 trials for Parkinson's disease are recruiting now? Show the country, the sponsor and a link to each registry page."
  - label: "Medicines"
    text: "Using Brain Regeneration, which medicines are approved for multiple sclerosis in the EU and in the US? Show the differences in a table."
---

## What you can look up

Your assistant picks the right tool for your question, so you can ask in plain language.

| Ask about | What your assistant can do |
| :-- | :-- |
| **Research papers** | Search by keyword, subject, topic, journal, date and relevance. |
| **Clinical trials** | Search by recruitment status, phase, country, sponsor, age, sex, registration date or registry number. |
| **Medicines** | Find medicines approved by the European Medicines Agency and the US Food and Drug Administration. |
| **Patents** | Search patent families by topic, applicant and date, and see the trials linked to them. |
| **Researchers and groups** | Find people by name, ORCID iD or country, and see which research groups work on a topic. |
| **Numbers** | Count papers and trials by subject. |

We cover multiple sclerosis, Alzheimer's disease, Parkinson's disease, myelin repair, neuroinflammation, neuroimmune interactions, cell reprogramming, and the use of AI in MS research.

## Get better answers

- **Name the subject.** "Multiple sclerosis" or "Alzheimer's disease" lets the assistant filter by it, instead of matching keywords across everything.
- **Ask for relevant papers.** Our curators and machine learning models flag the papers that matter most. This works best for multiple sclerosis, where we have the most reviewed papers. See [how the scores work](/relevancy-scores/).
- **Give a time frame.** "From the last 30 days" or "registered since 1 September" both work.
- **Go deeper on one result.** Ask the assistant to open a paper or a trial to get the full record.
- **Try again if nothing comes back.** Ask for a broader search. The database tells the assistant which filters were probably too strict.

## Keep up with new research

Some assistants can run scheduled tasks. Set one up with a question like this, and you'll hear about new trials automatically:

> Every Monday, use Brain Regeneration to find multiple sclerosis trials registered in the last 30 days. List the ones that are recruiting or about to start, and point out any you haven't shown me before.

If you'd rather get an email, [subscribe to our digests](/subscribe/).

## Ready-made prompts

The connection comes with four prompts, and in Claude they appear in the menu next to the connector.

- **Research a topic:** recent papers and trials on a topic you name.
- **Recent trials for a subject:** trials that are recruiting or were recently registered.
- **Author profile:** a researcher's affiliation and publications.
- **Research dossier:** the strongest papers, the trials and the main researchers for a compound or treatment.

## Good to know

- **It isn't medical advice.** Check a trial on its official registry page, and talk to your medical team before you decide anything.
- **It can only read.** Your assistant can't change anything in our database, and we don't ask who you are.
- **It covers what this site covers.** If a paper is missing, it may be outside our scope rather than not existant.
- **We learn from searches.** Your assistant can send a short description of what it's looking for, such as "recent remyelination trials". We use this information to understand what you need from us. We ask assistants to leave out personal details, and we store the descriptions separately from connection logs. We keep them for 30 days. See our [privacy policy](/privacy-policy/).
- **There's a rate limit,** please use the CSV export on our [search page](/search/) whenever you need to download a large number of results.

## What is MCP?

The Model Context Protocol (MCP) is an open standard that lets an AI assistant use outside tools and data. Without it, an assistant answers from what it learned in training, which can be out of date. With it, the assistant can look things up in our database while it answers you.

Our server runs on [GregoryAi](https://gregory-ai.com/), the open-source software behind this site.
