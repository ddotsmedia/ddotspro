# Phase 0 backlog: design and foundations (months 1 to 3)

Each row can become a GitHub issue. Done means merged with its test passing in CI.

| # | Area | Deliverable | Done when |
| --- | --- | --- | --- |
| F01 | Platform | Monorepo, CI, local services | This pull request is merged and CI is green |
| F02 | Identity | Better Auth: email, Google, Apple, Microsoft, passkeys, two-step login | A member signs up, verifies email, signs in on two devices, and signs out everywhere |
| F03 | Identity | Age check adapter with sandbox provider | Pending, approved, rejected and appealed outcomes are stored without raw ID documents |
| F04 | Profiles | Profile editor with per-field audience and guest preview | Guest, member, connection and recruiter each see only their fields (API tests) |
| F05 | Network | Follow, connect, accept, decline, block, mute | A block cancels requests and hides both sides in feed, search and messages |
| F06 | Feed | Posts, replies, reactions, saves; Following and For you tabs with a reason line | 1,001 posts page with no duplicates; each For you item states why it is shown |
| F07 | Questions | "Selected by the asker" answer | Only the asker can select; removing the answer clears the label |
| F08 | Messaging | Consent-based one-to-one chat over WebSockets, stored before delivery | A retried send creates one message; a declined request delivers nothing |
| F09 | Notifications | In-app and email via the worker, digest settings | A retried job creates one notification; unsubscribed members get no digest |
| F10 | Search | OpenSearch index for people, posts, companies and jobs | Private and removed records never appear in results, counts or suggestions |
| F11 | Companies | Company pages, staff roles, employer verification flow | A removed staff member loses access on their next request |
| F12 | Jobs | Listings with pay, review of first posting, scam report | A closed job refuses applications on the server |
| F13 | Work samples | Create, version, preview, share one version with one job's reviewers, expire, revoke, sharing log | Second recruiter, second vacancy and second employer are all denied |
| F14 | Hiring suite | Applicant queue, assigned reviewers, stages, released status | Candidates see only released stages; employer notes stay private |
| F15 | Safety | Reports, moderation queue scoped by community, appeals, audit log | Removed content leaves feeds, search and queued emails |
| F16 | Design | Design system in code: tokens, components, light and dark, right-to-left | Every component has keyboard and screen-reader checks |
| F17 | Mobile | Expo app shell sharing the API client | Sign in, feed and messages run on iPhone and Android test builds |
| F18 | Hosting | AWS staging (UAE region), infrastructure as code, backups | A restore drill recovers staging data inside the agreed time |
| F19 | Quality | Playwright journeys, load test at 10x launch traffic | The release candidate passes the access matrix and the load test |
| F20 | Legal | Privacy notice, terms, age policy per launch country | Counsel signs off each launch country before real accounts |
