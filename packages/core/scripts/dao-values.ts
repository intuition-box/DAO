/** The DAO's values as first proposed: seeded on testnet (`seed-values.ts`) and mainnet (`setup-mainnet.ts`). */
export const VALUES: { name: string; description: string }[] = [
  {
    name: "Members decide",
    // Seed scripts pin the atom from its name and description, and this text is
    // already on-chain; changing it would add a second atom and claim.
    description:
      "What intuition.box stands for, who is in it and where its money goes are decided by its members, not by a core team.",
  },
  {
    name: "Decisions on the graph",
    description:
      "Every decision is a public claim anyone can read, back or oppose. Nothing that binds the DAO is decided in a private chat.",
  },
  {
    name: "Delegate, don't abstain",
    description:
      "If you can't follow a subject, lend your voice to someone who does. A voice that is lent still counts; a voice that is silent does not.",
  },
  {
    name: "Change your mind in public",
    description:
      "A stake can be withdrawn and a vote changed. We would rather see someone update their position than defend one they no longer hold.",
  },
  {
    name: "Progressive decentralization",
    description:
      "We hand over one decision at a time, once the tool for it works. We don't claim to be more decentralized than we are.",
  },
  {
    name: "Open books",
    description:
      "What the DAO holds, who signs for it and every payment that leaves are visible to anyone, at any time.",
  },
  {
    name: "Pay for outcomes",
    description:
      "Rewards go to work that shipped and can be checked, not to promises, titles or time spent.",
  },
  {
    name: "Reward what already helped",
    description:
      "Work that proved useful before anyone asked for it deserves a reward as much as work that was commissioned.",
  },
  {
    name: "Spend to grow the ecosystem",
    description:
      "The budget exists to bring more builders and more use to Intuition. A payment that does neither needs a good reason.",
  },
  {
    name: "Open source by default",
    description:
      "What the DAO pays for is public and reusable, unless there is a compelling reason otherwise, stated in the open.",
  },
  {
    name: "Ship small, ship often",
    description:
      "A working first version this week beats a complete one next quarter. We learn from what people use.",
  },
  {
    name: "Build on Intuition",
    description:
      "We use the protocol for our own governance, reputation and records, so we find its limits before others do.",
  },
  {
    name: "Dogfood before we recommend",
    description:
      "We don't ask the ecosystem to adopt a tool or a practice we have not run ourselves.",
  },
  {
    name: "Document as you go",
    description:
      "A decision, a design or a mission is not finished until someone who wasn't there can understand why it was made.",
  },
  {
    name: "Contribution over status",
    description:
      "Influence comes from what you did for the DAO and how others judge it, not from seniority, holdings or who you know.",
  },
  {
    name: "Open door",
    description:
      "Anyone can propose, submit and take part before being a member. Membership recognizes people who already contribute.",
  },
  {
    name: "Feedback is a gift",
    description:
      "We review each other's work plainly and kindly, and we treat a clear critique as help, not as an attack.",
  },
  {
    name: "Credit the source",
    description:
      "We name the people and projects whose work we build on, on-chain where we can.",
  },
  {
    name: "Humans and agents, accountable together",
    description:
      "Members may act through AI agents, inside limits they set and can revoke. The member stays answerable for what their agent does.",
  },
  {
    name: "Own your data and your voice",
    description:
      "Your identity, your reputation and your votes belong to you. You can take them elsewhere, and nobody can cast them without your consent.",
  },
];
