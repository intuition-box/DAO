import {
  index,
  prefix,
  route,
  type RouteConfig,
} from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"), // the DAO: what members decide, area by area
  route("login", "routes/login.tsx"), // connect a wallet
  route("docs/*", "routes/docs-page.tsx"), // the documentation, laid out by Fumadocs
  route("api/docs-search", "routes/resources/docs-search.ts"), // the documentation's search

  route("activity", "routes/activity.tsx"), // every quest's activity, live
  route("inbox", "routes/inbox.tsx"), // what happened to what is yours, and what you can still do
  route("delegations", "routes/delegations.tsx"), // who lends their voice to whom
  route("onboarding", "routes/onboarding.tsx"), // get started: pick your delegates
  route("profile", "routes/profile.tsx"), // your accounts, delegates and voices
  route("proposals", "routes/proposals-redirect.ts"), // the quests' first stage: on to /quests?stage=proposed
  route("propose", "routes/propose.tsx"), // moved into the composer: on to /?new=quest
  route("schedule", "routes/schedule-redirect.ts"), // done on the quest's page now: on to it, or to the proposals
  route("treasury", "routes/treasury.tsx"), // the DAO's two Safes on Ethereum
  route("vote-list", "routes/vote-list-redirect.ts"), // every claim to vote on, gone: on to the quests

  ...prefix("budget", [
    index("routes/budget.tsx"), // the monthly budget, and the lines members back
    route(":id", "routes/budget-line.tsx"), // one line, and staking on it
  ]),

  ...prefix("members", [
    index("routes/members.tsx"), // the members and the people nominated, by stage
    route(":address", "routes/member.tsx"), // one person, and staking on their membership
  ]),

  ...prefix("quests", [
    index("routes/quests.tsx"), // every quest by stage, from the proposals to the ended ones
    route(":id", "routes/quest.tsx"), // one quest: its brief, its entries and their vote, its results, its activity
    route(":id/:tab", "routes/quest-tab-redirect.ts"), // the four tabs it had, each on to its section
  ]),

  ...prefix("values", [
    index("routes/values.tsx"), // the values members propose and back
    route(":id", "routes/value.tsx"), // one value, and staking on it
  ]),

  route("app/*", "routes/app-redirect.ts"), // the old /app addresses, on to the new ones

  ...prefix("actions", [
    route("logout", "routes/actions/logout.ts"), // forget the connected wallet
  ]),

  ...prefix("resources", [
    route("eth-price", "routes/resources/eth-price.ts"), // the ETH price in USD
    route("get-vault-details", "routes/resources/get-vault-details.ts"), // a vault's state for a wallet
    route("pin-thing", "routes/resources/pin-thing.ts"), // pin an atom's metadata to IPFS
    route("publish-delegation", "routes/resources/publish-delegation.ts"), // the Quest publisher shares a delegation
    route("unpublish-delegations", "routes/resources/unpublish-delegations.ts"), // the Quest publisher withdraws revoked ones
  ]),
] satisfies RouteConfig;
