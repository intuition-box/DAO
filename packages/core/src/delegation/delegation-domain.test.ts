import type { Hex } from "viem";
import { describe, expect, it } from "vitest";

import { coversQuest, keepsOrNarrows, maxDepthFor } from "./delegation-domain";
import { MAX_PATH_HOPS } from "./quest-vote-enforcer";

// Placeholders: never the deployed ids.
const DAO: Hex = `0x${"da".repeat(32)}`;
const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const OTHER_QUEST: Hex = `0x${"0b".repeat(32)}`;
/** A term some user-created triple links to the quest, the collection or the DAO. */
const TOPIC: Hex = `0x${"70".repeat(32)}`;

const WITH_DAO = { daoId: DAO, collectionId: COLLECTION };
const NO_DAO = { daoId: null, collectionId: COLLECTION };

describe("coversQuest: what a link’s domain covers, as QuestVoteEnforcer checks it (ADRs 0031, 0112)", () => {
  it.each<[string, Hex, Hex, boolean]>([
    ["the DAO covers a quest", DAO, QUEST, true],
    ["the DAO covers any other quest", DAO, OTHER_QUEST, true],
    ["the quests collection covers a quest", COLLECTION, QUEST, true],
    [
      "the quests collection covers any other quest",
      COLLECTION,
      OTHER_QUEST,
      true,
    ],
    ["one quest covers itself", QUEST, QUEST, true],
    ["one quest does not cover another", QUEST, OTHER_QUEST, false],
    [
      "a term a user-created triple links to the quest covers nothing",
      TOPIC,
      QUEST,
      false,
    ],
  ])("with the DAO level: %s", (_label, domainId, questId, covers) => {
    expect(coversQuest(WITH_DAO, domainId, questId)).toBe(covers);
  });

  it.each<[string, Hex, Hex, boolean]>([
    ["the DAO’s id is any other term: it covers nothing", DAO, QUEST, false],
    ["the quests collection covers a quest", COLLECTION, QUEST, true],
    ["one quest covers itself", QUEST, QUEST, true],
    ["one quest does not cover another", QUEST, OTHER_QUEST, false],
  ])("with no DAO level: %s", (_label, domainId, questId, covers) => {
    expect(coversQuest(NO_DAO, domainId, questId)).toBe(covers);
  });

  it("compares term ids whatever their case: the manifest lowercases them, a link’s args may not", () => {
    expect(coversQuest(WITH_DAO, `0x${"DA".repeat(32)}`, QUEST)).toBe(true);
    expect(coversQuest(WITH_DAO, `0x${"C0".repeat(32)}`, QUEST)).toBe(true);
    expect(coversQuest(WITH_DAO, `0x${"0A".repeat(32)}`, QUEST)).toBe(true);
  });
});

describe("keepsOrNarrows: a relay keeps or narrows its parent’s domain, never widens it (ADR 0112)", () => {
  it.each<[string, Hex, Hex, boolean]>([
    ["the DAO stays the DAO", DAO, DAO, true],
    ["the DAO narrows to the quests collection", DAO, COLLECTION, true],
    ["the DAO narrows to one quest", DAO, QUEST, true],
    [
      "the quests collection stays the collection",
      COLLECTION,
      COLLECTION,
      true,
    ],
    ["the quests collection narrows to one quest", COLLECTION, QUEST, true],
    ["the quests collection never widens to the DAO", COLLECTION, DAO, false],
    ["one quest stays that quest", QUEST, QUEST, true],
    ["one quest never becomes another", QUEST, OTHER_QUEST, false],
    [
      "one quest never widens to the quests collection",
      QUEST,
      COLLECTION,
      false,
    ],
    ["one quest never widens to the DAO", QUEST, DAO, false],
  ])("with the DAO level: %s", (_label, parentId, domainId, allowed) => {
    expect(keepsOrNarrows(WITH_DAO, parentId, domainId)).toBe(allowed);
  });

  it.each<[string, Hex, Hex, boolean]>([
    [
      "the quests collection narrows to any one term, the DAO’s id too",
      COLLECTION,
      DAO,
      true,
    ],
    ["the quests collection narrows to one quest", COLLECTION, QUEST, true],
    ["one quest stays that quest", QUEST, QUEST, true],
    [
      "one quest never widens to the quests collection",
      QUEST,
      COLLECTION,
      false,
    ],
    ["the DAO’s id, one more term, never becomes another", DAO, QUEST, false],
  ])(
    "with no DAO level, as before it: %s",
    (_label, parentId, domainId, allowed) => {
      expect(keepsOrNarrows(NO_DAO, parentId, domainId)).toBe(allowed);
    },
  );

  it("compares term ids whatever their case", () => {
    expect(keepsOrNarrows(WITH_DAO, `0x${"DA".repeat(32)}`, COLLECTION)).toBe(
      true,
    );
    expect(keepsOrNarrows(WITH_DAO, QUEST, `0x${"0A".repeat(32)}`)).toBe(true);
    expect(keepsOrNarrows(WITH_DAO, COLLECTION, `0x${"DA".repeat(32)}`)).toBe(
      false,
    );
  });
});

describe("maxDepthFor: the depth the app signs until members choose one (ADR 0159)", () => {
  it("is MAX_PATH_HOPS on the quests collection: every quest, and whatever is filed under the quests", () => {
    expect(MAX_PATH_HOPS).toBe(8);
    expect(maxDepthFor(WITH_DAO, COLLECTION)).toBe(8n);
    expect(maxDepthFor(NO_DAO, COLLECTION)).toBe(8n);
  });

  it("is 0 on one quest: that quest alone", () => {
    expect(maxDepthFor(WITH_DAO, QUEST)).toBe(0n);
    expect(maxDepthFor(NO_DAO, QUEST)).toBe(0n);
  });

  it("is MAX_PATH_HOPS on the DAO, which the manager link names (ADRs 0152, 0153)", () => {
    expect(maxDepthFor(WITH_DAO, DAO)).toBe(8n);
  });

  it("compares term ids whatever their case", () => {
    expect(maxDepthFor(WITH_DAO, `0x${"C0".repeat(32)}`)).toBe(8n);
    expect(maxDepthFor(WITH_DAO, `0x${"DA".repeat(32)}`)).toBe(8n);
  });
});
