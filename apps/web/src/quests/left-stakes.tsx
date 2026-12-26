import type { Stage } from "@intuition-box/core/dao/stage";
import type { AtomWithTriples } from "@intuition-box/core/intuition/queries";
import { META } from "@intuition-box/core/quests/constants";

import { fmtTrust } from "@/components/amount";
import { ItemProperty } from "@/components/item-page";
import { heldOn } from "@/voting/held-stake";
import { RedeemStake } from "@/voting/redeem-stake";
import { ClaimPosition } from "@/voting/types";

import { useQuestSupport } from "./use-quest-support";
import { useQuestTriples } from "./use-quest-triples";

export interface LeftStakesProps {
  quest: AtomWithTriples;
  stage: Stage;
  userAddress: string;
}

/**
 * What the visitor holds on a quest where its page has no vote for it any
 * more, and the way to take it back: on the quest itself, once it isn't a
 * proposal, and on its entries, when its dates were moved or withdrawn after
 * it had opened. A stake is its owner's for as long as they leave it there,
 * and nothing else in the app leads to these.
 */
export function LeftStakes({ quest, stage, userAddress }: LeftStakesProps) {
  const isProposal = stage === "proposed";
  const isOpen = stage === "live" || stage === "ended";
  const { claims } = useQuestSupport(userAddress);
  const hasHadDates = quest.as_subject_triples.some(
    ({ predicate }) => predicate?.label === META.startsOn,
  );
  const { triplesData: entries } = useQuestTriples({
    questId: !isOpen && hasHadDates ? quest.term_id : undefined,
    userAddress,
  });

  const left = [
    ...(isProposal ? [] : (claims?.triples ?? []))
      .filter((claim) => claim.subject?.term_id === quest.term_id)
      .map((claim) => ({
        claim,
        on: "the quest, as a proposal",
        note: "From when it was a proposal. It counts for nothing now.",
      })),
    ...(isOpen ? [] : (entries?.triples ?? [])).map((claim) => ({
      claim,
      on: claim.subject?.label ?? "an entry",
      note: `On ${claim.subject?.label ?? "an entry"}.`,
    })),
  ].flatMap(({ claim, ...words }) => {
    const stake = heldOn(claim);
    return stake ? [{ stake, ...words }] : [];
  });
  if (left.length === 0) return null;

  return (
    <ItemProperty label="Your stake">
      <ul className="space-y-3">
        {left.map(({ stake, on, note }) => (
          <li key={stake.termId}>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="tabular-nums">
                {fmtTrust(stake.wei)}{" "}
                {stake.side === ClaimPosition.claimFor ? "FOR" : "AGAINST"}
              </span>
              <RedeemStake stake={stake} userAddress={userAddress} on={on} />
            </span>
            <span className="mt-1 block text-muted">{note}</span>
          </li>
        ))}
      </ul>
    </ItemProperty>
  );
}
