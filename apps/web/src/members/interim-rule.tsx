import { Link } from "react-router";

import {
  MEMBER_ORGS,
  MEMBER_PREDICATES,
} from "@intuition-box/core/quests/constants";
import { Triple } from "@intuition-box/ui/triple";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import { ChevronRight } from "lucide-react";
import { getAddress } from "viem";

import { shortAddress } from "@/components/account";
import { questAdmins } from "@/lib/constants";

/** Who approves members until the DAO agrees on a rule, folded to its first line. */
export function InterimRule() {
  const admins = questAdmins();
  return (
    <Collapsible className="rounded-lg border border-warning/25 bg-warning/5 text-sm leading-relaxed text-muted">
      <CollapsibleTrigger className="group/rule flex w-full items-start gap-2 rounded-lg px-4 py-3 text-left focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden">
        <ChevronRight
          aria-hidden
          className="mt-1 size-4 shrink-0 transition-transform duration-(--duration-sm) group-data-panel-open/rule:rotate-90"
        />
        <span>
          <span className="font-medium text-warning">Interim rule.</span> A
          small group of long-term contributors approves the members for now.
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="max-w-2xl space-y-2 pr-4 pb-4 pl-10">
          <p>
            It holds until we agree on clear membership rules. A member is
            approved when an approver stakes FOR on their claim. Everyone else’s
            FOR and AGAINST stakes don’t approve anyone on their own, but they
            show the group who the community wants.
          </p>
          <p>
            <Triple
              subject="account"
              predicate={MEMBER_PREDICATES[0]}
              object={MEMBER_ORGS[0]}
              subjectIsKind
            />
          </p>
          <p>
            {admins.length === 1
              ? "The approver is "
              : `The ${admins.length} approvers are `}
            {admins.map((admin, i) => {
              const address = getAddress(admin);
              return (
                <span key={address}>
                  {i > 0 && ", "}
                  <Link
                    to={`/members/${address}`}
                    title={address}
                    className="font-mono text-contrast underline-offset-4 hover:underline"
                  >
                    {shortAddress(address)}
                  </Link>
                </span>
              );
            })}
            .
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
