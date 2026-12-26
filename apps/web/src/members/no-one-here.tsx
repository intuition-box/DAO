import { ButtonLink } from "@/components/button-link";
import { ViewNote } from "@/components/view";

/** In place of someone's page, when what stands for them is no wallet's address. */
export function NoOneHere() {
  return (
    <ViewNote title="No one at this address">
      <p>A wallet address is 0x followed by 40 characters.</p>
      <ButtonLink to="/members" variant="outline" className="mt-4">
        See the members
      </ButtonLink>
    </ViewNote>
  );
}
