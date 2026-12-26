import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";

/**
 * Quest claims only: proposals and quests (*, best of, Intuition.box Quest)
 * and entries (*, best of, <a quest>). Leaves out other apps' claims on the
 * same graph (e.g. BuildProof hackathons).
 */
export const QUEST_SCOPE = {
  predicate: { label: { _eq: BEST_OF } },
  _or: [
    { object: { label: { _eq: QUEST_COLLECTION } } },
    {
      object: {
        as_subject_triples: {
          predicate: { label: { _eq: BEST_OF } },
          object: { label: { _eq: QUEST_COLLECTION } },
        },
      },
    },
  ],
};
